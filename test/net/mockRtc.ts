/**
 * Node 測試用成對 Mock WebRTC（PC / DC）與手動虛擬時鐘（SPEC §11）。
 */

import type {
  NetTimers,
  RtcDataChannelEventLike,
  RtcDataChannelInitLike,
  RtcDataChannelLike,
  RtcDataChannelReadyState,
  RtcIceCandidateEventLike,
  RtcIceConnectionState,
  RtcIceGatheringState,
  RtcMessageEventLike,
  RtcPeerConnectionLike,
  RtcPeerConnectionState,
  RtcPeerFactory,
  RtcSessionDescriptionLike,
} from '../../src/net/rtc';
import { CHROME_OFFER_SDP, SAFARI_ANSWER_SDP } from './sdpFixtures';

interface ScheduledTask {
  readonly id: number;
  readonly dueAt: number;
  readonly callback: () => void;
}

/** 決定性手動時鐘：精確追蹤所有活躍計時器數量，供驗證零洩漏與逾時行為。 */
export class ManualClock implements NetTimers {
  private currentMs: number;
  private nextId = 1;
  private readonly tasks = new Map<number, ScheduledTask>();

  constructor(initialMs = 1000) {
    this.currentMs = initialMs;
  }

  get activeTimerCount(): number {
    return this.tasks.size;
  }

  now(): number {
    return this.currentMs;
  }

  setTimeout(callback: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.tasks.set(id, { id, dueAt: this.currentMs + ms, callback });
    return id;
  }

  clearTimeout(handle: unknown): void {
    if (typeof handle === 'number') {
      this.tasks.delete(handle);
    }
  }

  /** 前進 ms 毫秒，依到期順序觸發所有到期回呼（含期間新排程的計時器）。 */
  advance(ms: number): void {
    const target = this.currentMs + ms;
    while (true) {
      let nextTask: ScheduledTask | null = null;
      for (const task of this.tasks.values()) {
        if (task.dueAt <= target) {
          if (nextTask === null || task.dueAt < nextTask.dueAt || (task.dueAt === nextTask.dueAt && task.id < nextTask.id)) {
            nextTask = task;
          }
        }
      }
      if (nextTask === null) break;
      this.tasks.delete(nextTask.id);
      this.currentMs = nextTask.dueAt;
      nextTask.callback();
    }
    this.currentMs = target;
  }
}

export class MockDataChannel implements RtcDataChannelLike {
  readyState: RtcDataChannelReadyState = 'connecting';
  closeCount = 0;
  readonly sent: string[] = [];
  failNextSend = false;

  private readonly listeners = new Map<string, Set<(ev: unknown) => void>>();
  peer: MockDataChannel | null = null;
  deliveryDelayMs = 0;
  clock: ManualClock | null = null;
  dropOutbound = false;
  outboundTransform: ((data: string) => string | null) | null = null;

  get listenerCount(): number {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  send(data: string): void {
    if (this.failNextSend) {
      this.failNextSend = false;
      throw new Error('mock send failure');
    }
    if (this.readyState !== 'open') {
      throw new Error('DataChannel is not open');
    }
    this.sent.push(data);
    if (this.dropOutbound || !this.peer) return;

    const payload = this.outboundTransform ? this.outboundTransform(data) : data;
    if (payload === null) return;

    const target = this.peer;
    const deliver = (): void => {
      if (target.readyState !== 'open') return;
      target.emit('message', { data: payload } satisfies RtcMessageEventLike);
    };

    if (this.deliveryDelayMs > 0 && this.clock) {
      this.clock.setTimeout(deliver, this.deliveryDelayMs);
    } else {
      deliver();
    }
  }

  close(): void {
    this.closeCount += 1;
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
  }

  addEventListener(type: 'open' | 'close' | 'error', listener: (ev: unknown) => void): void;
  addEventListener(type: 'message', listener: (ev: RtcMessageEventLike) => void): void;
  addEventListener(type: string, listener: (ev: never) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener as (ev: unknown) => void);
  }

  removeEventListener(type: 'open' | 'close' | 'error', listener: (ev: unknown) => void): void;
  removeEventListener(type: 'message', listener: (ev: RtcMessageEventLike) => void): void;
  removeEventListener(type: string, listener: (ev: never) => void): void {
    this.listeners.get(type)?.delete(listener as (ev: unknown) => void);
  }

  emit(type: string, ev: unknown = {}): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) fn(ev);
  }

  open(): void {
    if (this.readyState === 'open') return;
    this.readyState = 'open';
    this.emit('open', {});
  }

  emitRemoteClose(): void {
    this.readyState = 'closed';
    this.emit('close', {});
  }

  emitError(): void {
    this.emit('error', { message: 'mock error' });
  }

  injectIncoming(data: unknown): void {
    this.emit('message', { data } satisfies RtcMessageEventLike);
  }
}

export interface MockPcBehavior {
  offerSdp?: string;
  answerSdp?: string;
  /** 'immediate' = setLocal 時立即完成收集；'manual' = 停在 gathering 等測試推動。 */
  gatheringMode?: 'immediate' | 'manual';
  failOn?: 'createDataChannel' | 'createOffer' | 'createAnswer' | 'setLocalDescription' | 'setRemoteDescription';
  onSetRemoteDescription?: (pc: MockPeerConnection, desc: RtcSessionDescriptionLike) => void;
}

export class MockPeerConnection implements RtcPeerConnectionLike {
  localDescription: RtcSessionDescriptionLike | null = null;
  remoteDescription: RtcSessionDescriptionLike | null = null;
  iceGatheringState: RtcIceGatheringState = 'new';
  iceConnectionState: RtcIceConnectionState = 'new';
  connectionState: RtcPeerConnectionState = 'new';

  closeCount = 0;
  readonly createdWithConfig: { iceServers: [] };
  dataChannel: MockDataChannel | null = null;
  readonly behavior: MockPcBehavior;

  private readonly listeners = new Map<string, Set<(ev: unknown) => void>>();

  constructor(config: { iceServers: [] }, behavior: MockPcBehavior = {}) {
    this.createdWithConfig = config;
    this.behavior = behavior;
  }

  get listenerCount(): number {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }

  createDataChannel(_label: string, _init?: RtcDataChannelInitLike): RtcDataChannelLike {
    if (this.behavior.failOn === 'createDataChannel') {
      throw new Error('mock createDataChannel failed');
    }
    const dc = new MockDataChannel();
    this.dataChannel = dc;
    return dc;
  }

  async createOffer(): Promise<RtcSessionDescriptionLike> {
    if (this.behavior.failOn === 'createOffer') {
      throw new Error('mock createOffer failed');
    }
    return { type: 'offer', sdp: this.behavior.offerSdp ?? CHROME_OFFER_SDP };
  }

  async createAnswer(): Promise<RtcSessionDescriptionLike> {
    if (this.behavior.failOn === 'createAnswer') {
      throw new Error('mock createAnswer failed');
    }
    return { type: 'answer', sdp: this.behavior.answerSdp ?? SAFARI_ANSWER_SDP };
  }

  async setLocalDescription(description: RtcSessionDescriptionLike): Promise<void> {
    if (this.behavior.failOn === 'setLocalDescription') {
      throw new Error('mock setLocalDescription failed');
    }
    this.localDescription = description;
    if ((this.behavior.gatheringMode ?? 'immediate') === 'immediate') {
      this.iceGatheringState = 'complete';
    } else {
      this.iceGatheringState = 'gathering';
    }
  }

  async setRemoteDescription(description: RtcSessionDescriptionLike): Promise<void> {
    if (this.behavior.failOn === 'setRemoteDescription') {
      throw new Error('mock setRemoteDescription failed');
    }
    this.remoteDescription = description;
    this.behavior.onSetRemoteDescription?.(this, description);
  }

  addEventListener(
    type: 'icegatheringstatechange' | 'iceconnectionstatechange' | 'connectionstatechange',
    listener: (ev: unknown) => void,
  ): void;
  addEventListener(type: 'icecandidate', listener: (ev: RtcIceCandidateEventLike) => void): void;
  addEventListener(type: 'datachannel', listener: (ev: RtcDataChannelEventLike) => void): void;
  addEventListener(type: string, listener: (ev: never) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener as (ev: unknown) => void);
  }

  removeEventListener(
    type: 'icegatheringstatechange' | 'iceconnectionstatechange' | 'connectionstatechange',
    listener: (ev: unknown) => void,
  ): void;
  removeEventListener(type: 'icecandidate', listener: (ev: RtcIceCandidateEventLike) => void): void;
  removeEventListener(type: 'datachannel', listener: (ev: RtcDataChannelEventLike) => void): void;
  removeEventListener(type: string, listener: (ev: never) => void): void {
    this.listeners.get(type)?.delete(listener as (ev: unknown) => void);
  }

  close(): void {
    this.closeCount += 1;
    this.iceConnectionState = 'closed';
    this.connectionState = 'closed';
  }

  emit(type: string, ev: unknown = {}): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of [...set]) fn(ev);
  }

  updateLocalSdpAndEmitCandidate(sdp: string, candidate: unknown = { candidate: 'host' }): void {
    if (this.localDescription) {
      this.localDescription = { type: this.localDescription.type, sdp };
    }
    this.emit('icecandidate', { candidate } satisfies RtcIceCandidateEventLike);
  }

  completeGathering(): void {
    this.iceGatheringState = 'complete';
    this.emit('icegatheringstatechange', {});
  }

  setIceConnectionState(state: RtcIceConnectionState): void {
    this.iceConnectionState = state;
    this.emit('iceconnectionstatechange', {});
  }

  setConnectionState(state: RtcPeerConnectionState): void {
    this.connectionState = state;
    this.emit('connectionstatechange', {});
  }

  deliverIncomingChannel(channel: MockDataChannel): void {
    this.dataChannel = channel;
    this.emit('datachannel', { channel } satisfies RtcDataChannelEventLike);
  }
}

export interface MockRtcHarness {
  readonly clock: ManualClock;
  readonly configs: Array<{ iceServers: [] }>;
  readonly pcs: MockPeerConnection[];
  createFactory(behavior?: MockPcBehavior | (() => MockPcBehavior)): RtcPeerFactory;
  linkPeers(hostPc: MockPeerConnection, guestPc: MockPeerConnection, opts?: { delayMs?: number }): {
    hostDc: MockDataChannel;
    guestDc: MockDataChannel;
  };
}

export function createMockRtcHarness(initialMs = 1000): MockRtcHarness {
  const clock = new ManualClock(initialMs);
  const configs: Array<{ iceServers: [] }> = [];
  const pcs: MockPeerConnection[] = [];

  return {
    clock,
    configs,
    pcs,
    createFactory(behavior?: MockPcBehavior | (() => MockPcBehavior)): RtcPeerFactory {
      return {
        create(config: { iceServers: [] }): RtcPeerConnectionLike {
          configs.push(config);
          const resolved = typeof behavior === 'function' ? behavior() : behavior;
          const pc = new MockPeerConnection(config, resolved);
          pcs.push(pc);
          return pc;
        },
      };
    },
    linkPeers(hostPc, guestPc, opts) {
      const hostDc = hostPc.dataChannel;
      if (!hostDc) throw new Error('hostPc missing dataChannel');
      const guestDc = new MockDataChannel();
      hostDc.peer = guestDc;
      guestDc.peer = hostDc;
      hostDc.clock = clock;
      guestDc.clock = clock;
      hostDc.deliveryDelayMs = opts?.delayMs ?? 0;
      guestDc.deliveryDelayMs = opts?.delayMs ?? 0;

      hostPc.iceConnectionState = 'connected';
      hostPc.connectionState = 'connected';
      guestPc.iceConnectionState = 'connected';
      guestPc.connectionState = 'connected';

      guestPc.deliverIncomingChannel(guestDc);
      // 兩端先進入 open 狀態再觸發 open 事件，避免 0ms 同步投遞時對方通道尚未 open 而掉包
      hostDc.readyState = 'open';
      guestDc.readyState = 'open';
      hostDc.emit('open', {});
      guestDc.emit('open', {});

      return { hostDc, guestDc };
    },
  };
}
