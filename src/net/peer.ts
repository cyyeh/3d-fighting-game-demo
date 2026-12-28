/**
 * 區網 WebRTC DataChannel 點對點會話管理（src/net/SPEC.md §9）。
 * 負責非 trickle ICE 收集、hello 握手、心跳／RTT 估計、斷線偵測與冪等釋放。
 */

import type { PlayerSlot } from '../types/combat';
import { NetError, isNetError } from './errors';
import type { NetErrorCode } from './errors';
import {
  NET_PROTOCOL_VERSION,
  decodeMessage,
  encodeMessage,
  validateOutgoingAppMessage,
} from './protocol';
import type { AppMessage, LeaveReason, PeerRole } from './protocol';
import { createBrowserRtcPeerFactory, createDefaultNetTimers } from './rtc';
import type {
  NetTimers,
  RtcDataChannelEventLike,
  RtcDataChannelLike,
  RtcIceCandidateEventLike,
  RtcMessageEventLike,
  RtcPeerConnectionLike,
  RtcPeerFactory,
} from './rtc';
import {
  buildSdp,
  decodeConnectionCode,
  encodeConnectionCode,
  extractSdpEssentials,
  readSdpMid,
} from './sdpCodec';
import type { SdpEssentials, SdpKind } from './sdpCodec';

export type LanPeerState = 'connecting' | 'open' | 'closed';

export interface LanCloseInfo {
  readonly code: NetErrorCode;
  readonly message: string;
  readonly remoteReason?: LeaveReason;
}

export interface LanPeerEventMap {
  open: () => void;
  message: (msg: AppMessage) => void;
  rtt: (ms: number) => void;
  close: (info: LanCloseInfo) => void;
}

export interface LanPeerOptions {
  readonly factory?: RtcPeerFactory;
  readonly timers?: NetTimers;
  readonly build?: string;
  readonly gatherSoftTimeoutMs?: number;
  readonly gatherHardTimeoutMs?: number;
  readonly connectTimeoutMs?: number;
  readonly answerWaitTimeoutMs?: number;
  readonly heartbeatIntervalMs?: number;
  readonly heartbeatTimeoutMs?: number;
  readonly iceDisconnectGraceMs?: number;
}

export const DEFAULT_LAN_PEER_OPTIONS = Object.freeze({
  build: '',
  gatherSoftTimeoutMs: 1500,
  gatherHardTimeoutMs: 5000,
  connectTimeoutMs: 15000,
  answerWaitTimeoutMs: 180000,
  heartbeatIntervalMs: 1000,
  heartbeatTimeoutMs: 6000,
  iceDisconnectGraceMs: 2500,
});

export interface LanPeer {
  readonly role: PeerRole;
  readonly localSlot: PlayerSlot;
  readonly state: LanPeerState;
  readonly localCode: string;
  readonly rttMs: number | null;
  send(msg: AppMessage): boolean;
  on<K extends keyof LanPeerEventMap>(event: K, listener: LanPeerEventMap[K]): () => void;
  dispose(): void;
}

export interface LanHostPeer extends LanPeer {
  readonly role: 'host';
  readonly localSlot: 0;
  acceptAnswer(code: string): Promise<void>;
}

export interface LanGuestPeer extends LanPeer {
  readonly role: 'guest';
  readonly localSlot: 1;
  waitForOpen(): Promise<void>;
}

interface ResolvedPeerOptions {
  readonly factory: RtcPeerFactory;
  readonly timers: NetTimers;
  readonly build: string;
  readonly gatherSoftTimeoutMs: number;
  readonly gatherHardTimeoutMs: number;
  readonly connectTimeoutMs: number;
  readonly answerWaitTimeoutMs: number;
  readonly heartbeatIntervalMs: number;
  readonly heartbeatTimeoutMs: number;
  readonly iceDisconnectGraceMs: number;
}

const DATA_CHANNEL_LABEL = 'arena';
const RTT_EWMA_ALPHA = 0.25;

function isPositiveFinite(v: number): boolean {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

function resolveOptions(options?: LanPeerOptions): ResolvedPeerOptions {
  const build = options?.build ?? DEFAULT_LAN_PEER_OPTIONS.build;
  if (typeof build !== 'string' || build.length > 64) {
    throw new NetError('invalid_state', undefined, 'build must be a string with length <= 64');
  }

  const gatherSoftTimeoutMs = options?.gatherSoftTimeoutMs ?? DEFAULT_LAN_PEER_OPTIONS.gatherSoftTimeoutMs;
  const gatherHardTimeoutMs = options?.gatherHardTimeoutMs ?? DEFAULT_LAN_PEER_OPTIONS.gatherHardTimeoutMs;
  const connectTimeoutMs = options?.connectTimeoutMs ?? DEFAULT_LAN_PEER_OPTIONS.connectTimeoutMs;
  const answerWaitTimeoutMs = options?.answerWaitTimeoutMs ?? DEFAULT_LAN_PEER_OPTIONS.answerWaitTimeoutMs;
  const heartbeatIntervalMs = options?.heartbeatIntervalMs ?? DEFAULT_LAN_PEER_OPTIONS.heartbeatIntervalMs;
  const heartbeatTimeoutMs = options?.heartbeatTimeoutMs ?? DEFAULT_LAN_PEER_OPTIONS.heartbeatTimeoutMs;
  const iceDisconnectGraceMs = options?.iceDisconnectGraceMs ?? DEFAULT_LAN_PEER_OPTIONS.iceDisconnectGraceMs;

  const durations = [
    ['gatherSoftTimeoutMs', gatherSoftTimeoutMs],
    ['gatherHardTimeoutMs', gatherHardTimeoutMs],
    ['connectTimeoutMs', connectTimeoutMs],
    ['answerWaitTimeoutMs', answerWaitTimeoutMs],
    ['heartbeatIntervalMs', heartbeatIntervalMs],
    ['heartbeatTimeoutMs', heartbeatTimeoutMs],
    ['iceDisconnectGraceMs', iceDisconnectGraceMs],
  ] as const;

  for (const [name, value] of durations) {
    if (!isPositiveFinite(value)) {
      throw new NetError('invalid_state', undefined, `${name} must be a positive finite number`);
    }
  }

  const factory = options?.factory ?? createBrowserRtcPeerFactory();
  const timers = options?.timers ?? createDefaultNetTimers();

  return {
    factory,
    timers,
    build,
    gatherSoftTimeoutMs,
    gatherHardTimeoutMs,
    connectTimeoutMs,
    answerWaitTimeoutMs,
    heartbeatIntervalMs,
    heartbeatTimeoutMs,
    iceDisconnectGraceMs,
  };
}

function toWebRtcError(cause: unknown, action: string): NetError {
  if (isNetError(cause)) return cause;
  const detail = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
  return new NetError('webrtc_failed', `WebRTC ${action} failed`, detail);
}

interface PendingWaiter {
  readonly resolve: () => void;
  readonly reject: (err: NetError) => void;
}

/** 內部連線控制器：統一管理 PC/DC 生命週期、計時器、監聽器與事件。 */
class LanPeerRuntime {
  readonly role: PeerRole;
  readonly localSlot: PlayerSlot;
  readonly remoteRole: PeerRole;
  readonly opts: ResolvedPeerOptions;
  readonly pc: RtcPeerConnectionLike;

  dc: RtcDataChannelLike | null = null;
  localCode = '';
  state: LanPeerState = 'connecting';
  rttMs: number | null = null;

  private closed = false;
  private closeError: NetError = new NetError('disposed');
  private pcClosed = false;
  private dcClosed = false;
  private helloSent = false;
  private heartbeatSeq = 0;

  private readonly activeTimers = new Set<unknown>();
  private readonly activeCleanups = new Set<() => void>();
  private readonly openWaiters: PendingWaiter[] = [];

  private connectTimer: unknown | null = null;
  private heartbeatTimer: unknown | null = null;
  private peerTimeoutTimer: unknown | null = null;
  private iceDisconnectTimer: unknown | null = null;

  private readonly openListeners = new Set<() => void>();
  private readonly messageListeners = new Set<(msg: AppMessage) => void>();
  private readonly rttListeners = new Set<(ms: number) => void>();
  private readonly closeListeners = new Set<(info: LanCloseInfo) => void>();

  constructor(role: PeerRole, opts: ResolvedPeerOptions, pc: RtcPeerConnectionLike) {
    this.role = role;
    this.localSlot = role === 'host' ? 0 : 1;
    this.remoteRole = role === 'host' ? 'guest' : 'host';
    this.opts = opts;
    this.pc = pc;
  }

  scheduleTimer(callback: () => void, ms: number): unknown {
    if (this.closed) return null;
    let handle: unknown = null;
    handle = this.opts.timers.setTimeout(() => {
      this.activeTimers.delete(handle);
      if (this.closed) return;
      callback();
    }, ms);
    this.activeTimers.add(handle);
    return handle;
  }

  cancelTimer(handle: unknown | null): void {
    if (handle === null || handle === undefined) return;
    this.opts.timers.clearTimeout(handle);
    this.activeTimers.delete(handle);
  }

  registerCleanup(cleanup: () => void): () => void {
    let removed = false;
    const off = (): void => {
      if (removed) return;
      removed = true;
      this.activeCleanups.delete(off);
      cleanup();
    };
    this.activeCleanups.add(off);
    return off;
  }

  /** 非 trickle 收集：等待 iceGatheringState === 'complete' 或軟／硬逾時。 */
  waitForIceGathering(kind: SdpKind): Promise<SdpEssentials> {
    const tryExtract = () => {
      const sdp = this.pc.localDescription?.sdp ?? '';
      return extractSdpEssentials(sdp, kind);
    };

    if (this.pc.iceGatheringState === 'complete') {
      const immediate = tryExtract();
      return immediate.ok ? Promise.resolve(immediate.value) : Promise.reject(immediate.error);
    }

    return new Promise<SdpEssentials>((resolve, reject) => {
      let settled = false;
      let softExpired = false;
      let softTimer: unknown | null = null;
      let hardTimer: unknown | null = null;

      let offGatherState: () => void = () => {};
      let offIceCandidate: () => void = () => {};

      const cleanupGather = (): void => {
        this.cancelTimer(softTimer);
        this.cancelTimer(hardTimer);
        softTimer = null;
        hardTimer = null;
        offGatherState();
        offIceCandidate();
      };

      const finishOk = (value: SdpEssentials): void => {
        if (settled) return;
        settled = true;
        cleanupGather();
        resolve(value);
      };

      const finishErr = (error: NetError): void => {
        if (settled) return;
        settled = true;
        cleanupGather();
        reject(error);
      };

      const onGatheringStateChange = (): void => {
        if (settled) return;
        if (this.pc.iceGatheringState === 'complete') {
          const res = tryExtract();
          if (res.ok) finishOk(res.value);
          else finishErr(res.error);
        }
      };

      const onIceCandidate = (ev: RtcIceCandidateEventLike): void => {
        if (settled) return;
        if (ev.candidate === null) {
          const res = tryExtract();
          if (res.ok) finishOk(res.value);
          else finishErr(res.error);
          return;
        }
        if (softExpired) {
          const res = tryExtract();
          if (res.ok) finishOk(res.value);
        }
      };

      this.pc.addEventListener('icegatheringstatechange', onGatheringStateChange);
      offGatherState = this.registerCleanup(() => {
        this.pc.removeEventListener('icegatheringstatechange', onGatheringStateChange);
      });

      this.pc.addEventListener('icecandidate', onIceCandidate);
      offIceCandidate = this.registerCleanup(() => {
        this.pc.removeEventListener('icecandidate', onIceCandidate);
      });

      const effectiveSoftMs = Math.min(this.opts.gatherSoftTimeoutMs, this.opts.gatherHardTimeoutMs);
      softTimer = this.scheduleTimer(() => {
        if (settled) return;
        softExpired = true;
        const res = tryExtract();
        if (res.ok) finishOk(res.value);
      }, effectiveSoftMs);

      hardTimer = this.scheduleTimer(() => {
        if (settled) return;
        const res = tryExtract();
        if (res.ok) finishOk(res.value);
        else finishErr(res.error);
      }, this.opts.gatherHardTimeoutMs);
    });
  }

  attachConnectionListeners(): void {
    const onIceConnChange = (): void => {
      if (this.closed) return;
      const iceState = this.pc.iceConnectionState;
      if (iceState === 'failed') {
        this.shutdown(new NetError('ice_failed'));
        return;
      }
      if (iceState === 'closed') {
        this.shutdown(new NetError('channel_closed', 'ICE connection closed'));
        return;
      }
      if (iceState === 'disconnected') {
        this.startIceDisconnectGrace();
        return;
      }
      if (iceState === 'connected' || iceState === 'completed') {
        this.clearIceDisconnectGrace();
      }
    };

    const onConnStateChange = (): void => {
      if (this.closed) return;
      const connState = this.pc.connectionState;
      if (connState === 'failed') {
        this.shutdown(new NetError('ice_failed'));
        return;
      }
      if (connState === 'closed') {
        this.shutdown(new NetError('channel_closed', 'PeerConnection closed'));
        return;
      }
      if (connState === 'disconnected') {
        this.startIceDisconnectGrace();
        return;
      }
      if (
        connState === 'connected' &&
        (this.pc.iceConnectionState === 'connected' || this.pc.iceConnectionState === 'completed')
      ) {
        this.clearIceDisconnectGrace();
      }
    };

    this.pc.addEventListener('iceconnectionstatechange', onIceConnChange);
    this.registerCleanup(() => {
      this.pc.removeEventListener('iceconnectionstatechange', onIceConnChange);
    });

    this.pc.addEventListener('connectionstatechange', onConnStateChange);
    this.registerCleanup(() => {
      this.pc.removeEventListener('connectionstatechange', onConnStateChange);
    });
  }

  attachIncomingDataChannelListener(): void {
    const onDataChannel = (ev: RtcDataChannelEventLike): void => {
      if (this.closed) return;
      if (this.dc !== null) return;
      this.attachDataChannel(ev.channel);
    };
    this.pc.addEventListener('datachannel', onDataChannel);
    this.registerCleanup(() => {
      this.pc.removeEventListener('datachannel', onDataChannel);
    });
  }

  attachDataChannel(channel: RtcDataChannelLike): void {
    this.dc = channel;

    const onOpen = (): void => {
      this.handleChannelOpen();
    };
    const onMessage = (ev: RtcMessageEventLike): void => {
      this.handleRawMessage(ev.data);
    };
    const onClose = (): void => {
      if (this.closed) return;
      this.shutdown(new NetError('channel_closed'));
    };
    const onError = (): void => {
      if (this.closed) return;
      this.shutdown(new NetError('channel_error'));
    };

    channel.addEventListener('open', onOpen);
    this.registerCleanup(() => channel.removeEventListener('open', onOpen));

    channel.addEventListener('message', onMessage);
    this.registerCleanup(() => channel.removeEventListener('message', onMessage));

    channel.addEventListener('close', onClose);
    this.registerCleanup(() => channel.removeEventListener('close', onClose));

    channel.addEventListener('error', onError);
    this.registerCleanup(() => channel.removeEventListener('error', onError));

    if (channel.readyState === 'open') {
      this.handleChannelOpen();
    }
  }

  startConnectTimeout(ms: number): void {
    this.cancelTimer(this.connectTimer);
    this.connectTimer = this.scheduleTimer(() => {
      this.connectTimer = null;
      if (this.state === 'connecting') {
        this.shutdown(new NetError('connect_timeout'));
      }
    }, ms);
  }

  waitForOpen(): Promise<void> {
    if (this.state === 'open') return Promise.resolve();
    if (this.state === 'closed') return Promise.reject(this.closeError);
    return new Promise<void>((resolve, reject) => {
      this.openWaiters.push({ resolve, reject });
    });
  }

  send(msg: AppMessage): boolean {
    const validated = validateOutgoingAppMessage(msg, this.role);
    if (!validated.ok) {
      throw validated.error;
    }
    const serialized = encodeMessage(validated.value);
    if (this.state !== 'open' || !this.dc || this.dc.readyState !== 'open') {
      return false;
    }
    try {
      this.dc.send(serialized);
      return true;
    } catch (cause) {
      const detail = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
      this.shutdown(new NetError('channel_error', 'DataChannel send failed', detail));
      return false;
    }
  }

  on<K extends keyof LanPeerEventMap>(event: K, listener: LanPeerEventMap[K]): () => void {
    if (this.closed) {
      return () => {};
    }
    if (event === 'open') {
      const fn = listener as () => void;
      this.openListeners.add(fn);
      return () => {
        this.openListeners.delete(fn);
      };
    }
    if (event === 'message') {
      const fn = listener as (msg: AppMessage) => void;
      this.messageListeners.add(fn);
      return () => {
        this.messageListeners.delete(fn);
      };
    }
    if (event === 'rtt') {
      const fn = listener as (ms: number) => void;
      this.rttListeners.add(fn);
      return () => {
        this.rttListeners.delete(fn);
      };
    }
    const fn = listener as (info: LanCloseInfo) => void;
    this.closeListeners.add(fn);
    return () => {
      this.closeListeners.delete(fn);
    };
  }

  dispose(): void {
    if (this.closed) return;
    if (this.state === 'open' && this.dc && this.dc.readyState === 'open') {
      try {
        this.dc.send(encodeMessage({ type: 'leave', reason: 'user' }));
      } catch {
        // 釋放時盡力通知即可，不阻斷關閉
      }
    }
    this.shutdown(new NetError('disposed'));
  }

  shutdown(error: NetError, remoteReason?: LeaveReason): void {
    if (this.closed) return;
    this.closed = true;
    this.closeError = error;

    // 1. 清除全部計時器
    for (const handle of this.activeTimers) {
      this.opts.timers.clearTimeout(handle);
    }
    this.activeTimers.clear();
    this.connectTimer = null;
    this.heartbeatTimer = null;
    this.peerTimeoutTimer = null;
    this.iceDisconnectTimer = null;

    // 2. 移除全部 PC / DC 監聽器
    const cleanups = [...this.activeCleanups];
    this.activeCleanups.clear();
    for (const off of cleanups) {
      off();
    }

    // 3. 關閉 DC 與 PC 各至多一次
    if (this.dc && !this.dcClosed) {
      this.dcClosed = true;
      try {
        this.dc.close();
      } catch {
        // 忽略關閉例外
      }
    }
    if (!this.pcClosed) {
      this.pcClosed = true;
      try {
        this.pc.close();
      } catch {
        // 忽略關閉例外
      }
    }

    // 4. 更新狀態
    this.state = 'closed';

    // 5. Reject 所有 pending promise
    const waiters = this.openWaiters.splice(0, this.openWaiters.length);
    for (const waiter of waiters) {
      waiter.reject(error);
    }

    // 6. 觸發一次 close 事件並清空所有本機監聽器
    const closeHandlers = [...this.closeListeners];
    this.openListeners.clear();
    this.messageListeners.clear();
    this.rttListeners.clear();
    this.closeListeners.clear();

    const info: LanCloseInfo =
      remoteReason !== undefined
        ? { code: error.code, message: error.message, remoteReason }
        : { code: error.code, message: error.message };

    for (const handler of closeHandlers) {
      handler(info);
    }
  }

  private handleChannelOpen(): void {
    if (this.closed || this.helloSent || !this.dc) return;
    this.helloSent = true;
    try {
      this.dc.send(
        encodeMessage({
          type: 'hello',
          protocol: NET_PROTOCOL_VERSION,
          role: this.role,
          build: this.opts.build,
        }),
      );
    } catch (cause) {
      const detail = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
      this.shutdown(new NetError('channel_error', 'Failed to send hello', detail));
    }
  }

  private handleRawMessage(raw: unknown): void {
    if (this.closed) return;
    const decoded = decodeMessage(raw, this.remoteRole);
    if (!decoded.ok) {
      this.shutdown(decoded.error);
      return;
    }

    const msg = decoded.value;

    if (this.state === 'connecting') {
      if (msg.type !== 'hello') {
        this.shutdown(new NetError('protocol_invalid_message', undefined, 'received message before hello'));
        return;
      }
      if (msg.protocol !== NET_PROTOCOL_VERSION) {
        this.shutdown(
          new NetError(
            'protocol_version_mismatch',
            undefined,
            `local=${NET_PROTOCOL_VERSION}, remote=${msg.protocol}`,
          ),
        );
        return;
      }
      if (msg.role !== this.remoteRole) {
        this.shutdown(
          new NetError('role_conflict', undefined, `expected remote role ${this.remoteRole}, got ${msg.role}`),
        );
        return;
      }
      if (this.opts.build !== '' && msg.build !== '' && this.opts.build !== msg.build) {
        this.shutdown(new NetError('build_mismatch', undefined, `local=${this.opts.build}, remote=${msg.build}`));
        return;
      }

      // 握手成功，進入 open 並啟動心跳
      this.cancelTimer(this.connectTimer);
      this.connectTimer = null;
      this.state = 'open';
      this.resetPeerTimeout();
      this.scheduleNextHeartbeat();

      const waiters = this.openWaiters.splice(0, this.openWaiters.length);
      for (const waiter of waiters) {
        waiter.resolve();
      }
      for (const handler of [...this.openListeners]) {
        if (this.closed) break;
        handler();
      }
      return;
    }

    // open 狀態下收到任何合法訊息皆重置心跳逾時
    this.resetPeerTimeout();

    if (msg.type === 'hello') {
      this.shutdown(new NetError('protocol_invalid_message', undefined, 'unexpected duplicate hello'));
      return;
    }

    if (msg.type === 'heartbeat') {
      if (!this.dc || this.dc.readyState !== 'open') return;
      try {
        this.dc.send(
          encodeMessage({
            type: 'heartbeat_ack',
            seq: msg.seq,
            sentAt: msg.sentAt,
          }),
        );
      } catch (cause) {
        const detail = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
        this.shutdown(new NetError('channel_error', 'Failed to send heartbeat_ack', detail));
      }
      return;
    }

    if (msg.type === 'heartbeat_ack') {
      const sample = this.opts.timers.now() - msg.sentAt;
      if (Number.isFinite(sample) && sample >= 0) {
        this.rttMs = this.rttMs === null ? sample : this.rttMs * (1 - RTT_EWMA_ALPHA) + sample * RTT_EWMA_ALPHA;
        const currentRtt = this.rttMs;
        for (const handler of [...this.rttListeners]) {
          if (this.closed) break;
          handler(currentRtt);
        }
      }
      return;
    }

    if (msg.type === 'leave') {
      this.shutdown(new NetError('peer_left'), msg.reason);
      return;
    }

    // 應用層訊息（AppMessage）
    for (const handler of [...this.messageListeners]) {
      if (this.closed) break;
      handler(msg);
    }
  }

  private scheduleNextHeartbeat(): void {
    this.cancelTimer(this.heartbeatTimer);
    this.heartbeatTimer = this.scheduleTimer(() => {
      this.heartbeatTimer = null;
      if (this.state !== 'open' || !this.dc || this.dc.readyState !== 'open') return;
      this.heartbeatSeq = (this.heartbeatSeq + 1) >>> 0;
      try {
        this.dc.send(
          encodeMessage({
            type: 'heartbeat',
            seq: this.heartbeatSeq,
            sentAt: this.opts.timers.now(),
          }),
        );
      } catch (cause) {
        const detail = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
        this.shutdown(new NetError('channel_error', 'Failed to send heartbeat', detail));
        return;
      }
      if (!this.closed && this.state === 'open') {
        this.scheduleNextHeartbeat();
      }
    }, this.opts.heartbeatIntervalMs);
  }

  private resetPeerTimeout(): void {
    this.cancelTimer(this.peerTimeoutTimer);
    this.peerTimeoutTimer = this.scheduleTimer(() => {
      this.peerTimeoutTimer = null;
      if (this.state === 'open') {
        this.shutdown(new NetError('peer_timeout'));
      }
    }, this.opts.heartbeatTimeoutMs);
  }

  private startIceDisconnectGrace(): void {
    if (this.iceDisconnectTimer !== null) return;
    this.iceDisconnectTimer = this.scheduleTimer(() => {
      this.iceDisconnectTimer = null;
      if (this.closed) return;
      const iceRecovered =
        this.pc.iceConnectionState === 'connected' || this.pc.iceConnectionState === 'completed';
      const connDisconnected = this.pc.connectionState === 'disconnected';
      if (!iceRecovered || connDisconnected) {
        this.shutdown(new NetError('ice_disconnected'));
      }
    }, this.opts.iceDisconnectGraceMs);
  }

  private clearIceDisconnectGrace(): void {
    this.cancelTimer(this.iceDisconnectTimer);
    this.iceDisconnectTimer = null;
  }
}

/** 建立區網房主（P1，slot 0）：建立 Offer 並完成非 trickle host 候選收集。 */
export async function createLanHost(options?: LanPeerOptions): Promise<LanHostPeer> {
  const opts = resolveOptions(options);
  let pc: RtcPeerConnectionLike;
  try {
    pc = opts.factory.create({ iceServers: [] });
  } catch (cause) {
    throw toWebRtcError(cause, 'RTCPeerConnection');
  }
  const runtime = new LanPeerRuntime('host', opts, pc);

  let localOfferMid = '0';
  try {
    let channel: RtcDataChannelLike;
    try {
      channel = pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true });
    } catch (cause) {
      throw toWebRtcError(cause, 'createDataChannel');
    }
    runtime.attachDataChannel(channel);

    let offer;
    try {
      offer = await pc.createOffer();
    } catch (cause) {
      throw toWebRtcError(cause, 'createOffer');
    }

    try {
      await pc.setLocalDescription(offer);
    } catch (cause) {
      throw toWebRtcError(cause, 'setLocalDescription');
    }

    const essentials = await runtime.waitForIceGathering('offer');
    localOfferMid = readSdpMid(pc.localDescription?.sdp ?? offer.sdp) ?? '0';
    runtime.localCode = encodeConnectionCode(essentials);
    runtime.attachConnectionListeners();
  } catch (cause) {
    const netErr = isNetError(cause) ? cause : toWebRtcError(cause, 'createLanHost');
    runtime.shutdown(netErr);
    throw netErr;
  }

  let answerAccepted = false;

  const hostPeer: LanHostPeer = {
    role: 'host',
    localSlot: 0,
    get state(): LanPeerState {
      return runtime.state;
    },
    get localCode(): string {
      return runtime.localCode;
    },
    get rttMs(): number | null {
      return runtime.rttMs;
    },
    async acceptAnswer(code: string): Promise<void> {
      if (runtime.state !== 'connecting' || answerAccepted) {
        throw new NetError('invalid_state', 'Cannot accept answer in current state');
      }
      // 連線碼錯誤僅 reject、不關閉 peer，讓使用者重貼
      const decoded = decodeConnectionCode(code, 'answer');
      if (!decoded.ok) {
        throw decoded.error;
      }

      answerAccepted = true;
      const answerSdp = buildSdp(decoded.value, { mid: localOfferMid });
      try {
        await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
      } catch (cause) {
        const netErr = toWebRtcError(cause, 'setRemoteDescription');
        runtime.shutdown(netErr);
        throw netErr;
      }

      if (runtime.state === 'connecting') {
        runtime.startConnectTimeout(opts.connectTimeoutMs);
      }
      return runtime.waitForOpen();
    },
    send(msg: AppMessage): boolean {
      return runtime.send(msg);
    },
    on<K extends keyof LanPeerEventMap>(event: K, listener: LanPeerEventMap[K]): () => void {
      return runtime.on(event, listener);
    },
    dispose(): void {
      runtime.dispose();
    },
  };

  return hostPeer;
}

/** 加入區網房間（P2，slot 1）：驗證 Offer 連線碼後建立 Answer 並完成非 trickle 收集。 */
export async function joinLanHost(offerCode: string, options?: LanPeerOptions): Promise<LanGuestPeer> {
  // 先驗證 Offer 連線碼，失敗時不建立 PC 亦不觸碰瀏覽器 RTCPeerConnection
  const decoded = decodeConnectionCode(offerCode, 'offer');
  if (!decoded.ok) {
    throw decoded.error;
  }

  const opts = resolveOptions(options);
  let pc: RtcPeerConnectionLike;
  try {
    pc = opts.factory.create({ iceServers: [] });
  } catch (cause) {
    throw toWebRtcError(cause, 'RTCPeerConnection');
  }
  const runtime = new LanPeerRuntime('guest', opts, pc);
  runtime.attachIncomingDataChannelListener();

  try {
    const offerSdp = buildSdp(decoded.value, { mid: '0' });
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: offerSdp });
    } catch (cause) {
      throw toWebRtcError(cause, 'setRemoteDescription');
    }

    let answer;
    try {
      answer = await pc.createAnswer();
    } catch (cause) {
      throw toWebRtcError(cause, 'createAnswer');
    }

    try {
      await pc.setLocalDescription(answer);
    } catch (cause) {
      throw toWebRtcError(cause, 'setLocalDescription');
    }

    const essentials = await runtime.waitForIceGathering('answer');
    runtime.localCode = encodeConnectionCode(essentials);
    runtime.attachConnectionListeners();

    if (runtime.state === 'connecting') {
      runtime.startConnectTimeout(opts.answerWaitTimeoutMs);
    }
  } catch (cause) {
    const netErr = isNetError(cause) ? cause : toWebRtcError(cause, 'joinLanHost');
    runtime.shutdown(netErr);
    throw netErr;
  }

  const guestPeer: LanGuestPeer = {
    role: 'guest',
    localSlot: 1,
    get state(): LanPeerState {
      return runtime.state;
    },
    get localCode(): string {
      return runtime.localCode;
    },
    get rttMs(): number | null {
      return runtime.rttMs;
    },
    waitForOpen(): Promise<void> {
      return runtime.waitForOpen();
    },
    send(msg: AppMessage): boolean {
      return runtime.send(msg);
    },
    on<K extends keyof LanPeerEventMap>(event: K, listener: LanPeerEventMap[K]): () => void {
      return runtime.on(event, listener);
    },
    dispose(): void {
      runtime.dispose();
    },
  };

  return guestPeer;
}
