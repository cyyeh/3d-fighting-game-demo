/**
 * 2–8 人星狀拓撲 WebRTC 區網房間連線管理（docs/lan-8p-spec.md §4.1、§4.2、§4.8）。
 * - LanRoomHost：最多同時維護 7 條 RTCPeerConnection({ iceServers: [] })，逐席位獨立產生／套用／重配／釋放非 trickle 精簡連線碼。
 * - LanRoomGuest：單條往房主之連線；握手完成得知指派席位（1..7）。
 * - 單一非房主斷線或心跳逾時僅釋放該席位並通知房間，絕不影響其他席位（不炸房）。
 */

import { GUEST_SEAT_INDICES, ROOM_HOST_SEAT } from '../types/combat';
import type { GuestSeatIndex } from '../types/combat';
import { NetError, isNetError } from './errors';
import {
  DATA_CHANNEL_LABEL,
  PeerTransportCore,
  peekJsonMessageType,
  resolvePeerOptions,
  toWebRtcError,
} from './peer';
import type { LanCloseInfo, LanPeerOptions, LanPeerState } from './peer';
import {
  ROOM_PROTOCOL_VERSION,
  decodeRoomMessage,
  encodeRoomMessage,
  validateOutgoingRoomMessage,
} from './roomProtocol';
import type {
  RoomGuestMessage,
  RoomHostMessage,
  RoomProtocolContext,
} from './roomProtocol';
import type { RtcDataChannelLike, RtcPeerConnectionLike } from './rtc';
import {
  buildSdp,
  decodeConnectionCode,
  encodeConnectionCode,
  readSdpMid,
} from './sdpCodec';

export type LanRoomOptions = LanPeerOptions;
export type RoomSeatState = 'empty' | 'offering' | 'connecting' | 'open';
export type RoomSeatReleaseReason = 'kick' | 'regenerate' | 'user';

export interface LanRoomHostEventMap {
  seat_open: (seat: GuestSeatIndex) => void;
  seat_closed: (seat: GuestSeatIndex, info: LanCloseInfo) => void;
  message: (seat: GuestSeatIndex, msg: RoomGuestMessage) => void;
  rtt: (seat: GuestSeatIndex, ms: number) => void;
}

export interface LanRoomHost {
  readonly role: 'host';
  readonly seat: 0;
  readonly disposed: boolean;
  seatState(seat: GuestSeatIndex): RoomSeatState;
  seatRttMs(seat: GuestSeatIndex): number | null;
  openSeats(): GuestSeatIndex[];
  openSeat(seat: GuestSeatIndex): Promise<string>;
  acceptSeatAnswer(seat: GuestSeatIndex, answerCode: string): Promise<void>;
  regenerateSeat(seat: GuestSeatIndex): Promise<string>;
  releaseSeat(seat: GuestSeatIndex, reason?: RoomSeatReleaseReason): void;
  send(seat: GuestSeatIndex, msg: RoomHostMessage): boolean;
  broadcast(msg: RoomHostMessage, filter?: (seat: GuestSeatIndex) => boolean): number;
  on<K extends keyof LanRoomHostEventMap>(event: K, listener: LanRoomHostEventMap[K]): () => void;
  dispose(): void;
}

export interface LanRoomGuestEventMap {
  open: (seat: GuestSeatIndex) => void;
  message: (msg: RoomHostMessage) => void;
  rtt: (ms: number) => void;
  close: (info: LanCloseInfo) => void;
}

export interface LanRoomGuest {
  readonly role: 'guest';
  readonly localCode: string;
  readonly seat: GuestSeatIndex | null;
  readonly state: LanPeerState;
  readonly rttMs: number | null;
  waitForOpen(): Promise<GuestSeatIndex>;
  send(msg: RoomGuestMessage): boolean;
  on<K extends keyof LanRoomGuestEventMap>(event: K, listener: LanRoomGuestEventMap[K]): () => void;
  dispose(): void;
}

function assertValidGuestSeat(seat: number): asserts seat is GuestSeatIndex {
  if (!Number.isInteger(seat) || seat < 1 || seat > 7) {
    throw new NetError('room_seat_invalid', undefined, `invalid guest seat: ${String(seat)}`);
  }
}

/** 追蹤目前房間是否正處於 2P Lockstep 的 battle 階段，控制 input_frame / state_hash 接受範圍。 */
class LockstepModeTracker {
  private pendingMatchId: number | null = null;
  private activeSeat: GuestSeatIndex | null = null;
  private active = false;

  onHostMessage(msg: RoomHostMessage): void {
    if (msg.type === 'room_match_start') {
      if (msg.syncMode === 'lockstep') {
        this.pendingMatchId = msg.matchId;
        this.activeSeat = msg.slotSeats[1] as GuestSeatIndex;
        this.active = false;
      } else {
        this.reset();
      }
      return;
    }
    if (msg.type === 'room_go') {
      if (this.pendingMatchId !== null && msg.matchId === this.pendingMatchId) {
        this.active = true;
      }
      return;
    }
    if (msg.type === 'room_roster') {
      if (msg.phase === 'battle' && this.pendingMatchId !== null) {
        this.active = true;
      } else if (msg.phase !== 'battle' && msg.phase !== 'loading') {
        this.reset();
      }
      return;
    }
    if (msg.type === 'room_return_to') {
      this.reset();
    }
  }

  onSeatClosed(seat: GuestSeatIndex): void {
    if (this.activeSeat === seat) {
      this.reset();
    }
  }

  contextFor(seat?: GuestSeatIndex): RoomProtocolContext {
    if (!this.active) {
      return { syncMode: 'host_snapshot', phase: null };
    }
    if (seat !== undefined && this.activeSeat !== null && seat !== this.activeSeat) {
      return { syncMode: 'host_snapshot', phase: null };
    }
    return { syncMode: 'lockstep', phase: 'battle' };
  }

  reset(): void {
    this.pendingMatchId = null;
    this.activeSeat = null;
    this.active = false;
  }
}

interface VoidWaiter {
  readonly resolve: () => void;
  readonly reject: (err: NetError) => void;
}

interface SeatWaiter {
  readonly resolve: (seat: GuestSeatIndex) => void;
  readonly reject: (err: NetError) => void;
}

interface HostSeatEntry {
  readonly seat: GuestSeatIndex;
  readonly pc: RtcPeerConnectionLike;
  readonly transport: PeerTransportCore;
  state: Exclude<RoomSeatState, 'empty'>;
  gathering: boolean;
  answerAccepted: boolean;
  localOfferMid: string;
  localCode: string;
  emitCloseOnShutdown: boolean;
  readonly openWaiters: VoidWaiter[];
}

/** 建立 2–8 人星狀房間房主端控制器（同步建立、不預建任何 RTCPeerConnection）。 */
export function createLanRoomHost(options?: LanRoomOptions): LanRoomHost {
  const opts = resolvePeerOptions(options);
  const seats = new Map<GuestSeatIndex, HostSeatEntry>();
  const lockstepTracker = new LockstepModeTracker();

  let disposed = false;

  const seatOpenListeners = new Set<(seat: GuestSeatIndex) => void>();
  const seatClosedListeners = new Set<(seat: GuestSeatIndex, info: LanCloseInfo) => void>();
  const messageListeners = new Set<(seat: GuestSeatIndex, msg: RoomGuestMessage) => void>();
  const rttListeners = new Set<(seat: GuestSeatIndex, ms: number) => void>();

  const emitSeatOpen = (seat: GuestSeatIndex): void => {
    for (const handler of [...seatOpenListeners]) {
      if (disposed) break;
      handler(seat);
    }
  };

  const emitSeatClosed = (seat: GuestSeatIndex, info: LanCloseInfo): void => {
    for (const handler of [...seatClosedListeners]) {
      handler(seat, info);
    }
  };

  const emitMessage = (seat: GuestSeatIndex, msg: RoomGuestMessage): void => {
    for (const handler of [...messageListeners]) {
      if (disposed) break;
      handler(seat, msg);
    }
  };

  const emitRtt = (seat: GuestSeatIndex, ms: number): void => {
    for (const handler of [...rttListeners]) {
      if (disposed) break;
      handler(seat, ms);
    }
  };

  const waitForSeatOpen = (entry: HostSeatEntry): Promise<void> => {
    if (entry.state === 'open') return Promise.resolve();
    if (entry.transport.closed) return Promise.reject(entry.transport.closeError);
    return new Promise<void>((resolve, reject) => {
      entry.openWaiters.push({ resolve, reject });
    });
  };

  const createSeatEntry = (seat: GuestSeatIndex, pc: RtcPeerConnectionLike): HostSeatEntry => {
    let entryRef!: HostSeatEntry;

    const transport = new PeerTransportCore(opts, pc, {
      onChannelOpen: () => {
        transport.sendHandshakeRaw(
          encodeRoomMessage({
            type: 'room_hello',
            protocol: ROOM_PROTOCOL_VERSION,
            role: 'host',
            build: opts.build,
            seat,
          }),
          'room_hello',
        );
      },
      onRawMessage: (raw) => {
        if (transport.closed) return;

        // 房間端收到 2P hello → 以 room_protocol_mismatch 關閉該席位
        if (transport.state === 'connecting' && peekJsonMessageType(raw) === 'hello') {
          transport.shutdown(
            new NetError('room_protocol_mismatch', undefined, 'room host received 2P hello'),
          );
          return;
        }

        const decoded = decodeRoomMessage(raw, 'guest', lockstepTracker.contextFor(seat));
        if (!decoded.ok) {
          transport.shutdown(decoded.error);
          return;
        }

        const msg = decoded.value;

        if (transport.state === 'connecting') {
          if (msg.type !== 'room_hello') {
            transport.shutdown(
              new NetError('protocol_invalid_message', undefined, 'received message before room_hello'),
            );
            return;
          }
          if (msg.protocol !== ROOM_PROTOCOL_VERSION) {
            transport.shutdown(
              new NetError(
                'protocol_version_mismatch',
                undefined,
                `local=${ROOM_PROTOCOL_VERSION}, remote=${msg.protocol}`,
              ),
            );
            return;
          }
          if (msg.role !== 'guest') {
            transport.shutdown(
              new NetError('role_conflict', undefined, `expected remote role guest, got ${msg.role}`),
            );
            return;
          }
          if (opts.build !== '' && msg.build !== '' && opts.build !== msg.build) {
            transport.shutdown(
              new NetError('build_mismatch', undefined, `local=${opts.build}, remote=${msg.build}`),
            );
            return;
          }

          // 握手成功，該席位進入 open 狀態
          entryRef.state = 'open';
          transport.markOpen();

          const waiters = entryRef.openWaiters.splice(0, entryRef.openWaiters.length);
          for (const waiter of waiters) {
            waiter.resolve();
          }
          emitSeatOpen(seat);
          return;
        }

        // open 狀態下收到任何合法訊息皆重置該席位心跳逾時
        transport.resetPeerTimeout();

        if (msg.type === 'room_hello') {
          transport.shutdown(
            new NetError('protocol_invalid_message', undefined, 'unexpected duplicate room_hello'),
          );
          return;
        }

        if (msg.type === 'heartbeat') {
          transport.sendRaw(
            encodeRoomMessage({
              type: 'heartbeat_ack',
              seq: msg.seq,
              sentAt: msg.sentAt,
            }),
            'Failed to send heartbeat_ack',
          );
          return;
        }

        if (msg.type === 'heartbeat_ack') {
          const rtt = transport.recordHeartbeatAck(msg.sentAt);
          if (rtt !== null) {
            emitRtt(seat, rtt);
          }
          return;
        }

        if (msg.type === 'leave') {
          transport.shutdown(new NetError('peer_left'), msg.reason);
          return;
        }

        emitMessage(seat, msg as RoomGuestMessage);
      },
      onShutdown: (error, info) => {
        if (seats.get(seat) === entryRef) {
          seats.delete(seat);
        }
        lockstepTracker.onSeatClosed(seat);

        const waiters = entryRef.openWaiters.splice(0, entryRef.openWaiters.length);
        for (const waiter of waiters) {
          waiter.reject(error);
        }

        if (entryRef.emitCloseOnShutdown) {
          emitSeatClosed(seat, info);
        }
      },
      formatHeartbeat: (seq, sentAt) => encodeRoomMessage({ type: 'heartbeat', seq, sentAt }),
    });

    entryRef = {
      seat,
      pc,
      transport,
      state: 'offering',
      gathering: true,
      answerAccepted: false,
      localOfferMid: '0',
      localCode: '',
      emitCloseOnShutdown: false,
      openWaiters: [],
    };
    return entryRef;
  };

  const openSeat = async (seat: GuestSeatIndex): Promise<string> => {
    if (disposed) {
      throw new NetError('disposed');
    }
    assertValidGuestSeat(seat);
    if (seats.has(seat)) {
      throw new NetError('room_seat_busy', undefined, `seat ${seat} is already active`);
    }

    let pc: RtcPeerConnectionLike;
    try {
      pc = opts.factory.create({ iceServers: [] });
    } catch (cause) {
      throw toWebRtcError(cause, 'RTCPeerConnection');
    }

    const entry = createSeatEntry(seat, pc);
    // 同步佔位，避免並發重複 openSeat 超過 7 條 PC
    seats.set(seat, entry);

    try {
      let channel: RtcDataChannelLike;
      try {
        channel = pc.createDataChannel(DATA_CHANNEL_LABEL, { ordered: true });
      } catch (cause) {
        throw toWebRtcError(cause, 'createDataChannel');
      }
      entry.transport.attachDataChannel(channel);

      let offer;
      try {
        offer = await pc.createOffer();
      } catch (cause) {
        throw toWebRtcError(cause, 'createOffer');
      }
      if (entry.transport.closed) {
        throw entry.transport.closeError;
      }

      try {
        await pc.setLocalDescription(offer);
      } catch (cause) {
        throw toWebRtcError(cause, 'setLocalDescription');
      }
      if (entry.transport.closed) {
        throw entry.transport.closeError;
      }

      const essentials = await entry.transport.waitForIceGathering('offer');
      if (entry.transport.closed) {
        throw entry.transport.closeError;
      }

      entry.localOfferMid = readSdpMid(pc.localDescription?.sdp ?? offer.sdp) ?? '0';
      entry.localCode = encodeConnectionCode(essentials);
      entry.gathering = false;
      entry.emitCloseOnShutdown = true;
      entry.transport.attachConnectionListeners();
      // offering 席位不自動逾時；待 acceptSeatAnswer 才啟動 connectTimeoutMs
      return entry.localCode;
    } catch (cause) {
      const netErr = isNetError(cause) ? cause : toWebRtcError(cause, 'openSeat');
      entry.transport.shutdown(netErr);
      throw netErr;
    }
  };

  const acceptSeatAnswer = async (seat: GuestSeatIndex, answerCode: string): Promise<void> => {
    if (disposed) {
      throw new NetError('disposed');
    }
    assertValidGuestSeat(seat);

    const entry = seats.get(seat);
    if (!entry || entry.state !== 'offering' || entry.gathering || entry.answerAccepted) {
      throw new NetError('invalid_state', `Cannot accept answer for seat ${seat} in current state`);
    }

    // 連線碼錯誤僅 reject、不關閉該席位，允許重貼
    const decoded = decodeConnectionCode(answerCode, 'answer');
    if (!decoded.ok) {
      throw decoded.error;
    }

    entry.answerAccepted = true;
    entry.state = 'connecting';

    const answerSdp = buildSdp(decoded.value, { mid: entry.localOfferMid });
    try {
      await entry.pc.setRemoteDescription({ type: 'answer', sdp: answerSdp });
    } catch (cause) {
      const netErr = toWebRtcError(cause, 'setRemoteDescription');
      entry.transport.shutdown(netErr);
      throw netErr;
    }

    if (entry.transport.closed) {
      throw entry.transport.closeError;
    }

    if (entry.state === 'connecting') {
      entry.transport.startConnectTimeout(opts.connectTimeoutMs);
    }
    return waitForSeatOpen(entry);
  };

  const releaseSeat = (seat: GuestSeatIndex, reason: RoomSeatReleaseReason = 'user'): void => {
    assertValidGuestSeat(seat);
    const entry = seats.get(seat);
    if (!entry) return;

    seats.delete(seat);
    if (entry.state === 'open') {
      if (reason === 'kick') {
        entry.transport.bestEffortSend(
          encodeRoomMessage({ type: 'room_seat_event', seat, event: 'kicked' }),
        );
      }
      entry.transport.bestEffortSend(encodeRoomMessage({ type: 'leave', reason: 'user' }));
    }

    const err = reason === 'kick' ? new NetError('room_kicked') : new NetError('disposed');
    entry.transport.shutdown(err);
  };

  const regenerateSeat = async (seat: GuestSeatIndex): Promise<string> => {
    if (disposed) {
      throw new NetError('disposed');
    }
    assertValidGuestSeat(seat);
    releaseSeat(seat, 'regenerate');
    return openSeat(seat);
  };

  const send = (seat: GuestSeatIndex, msg: RoomHostMessage): boolean => {
    assertValidGuestSeat(seat);
    const validated = validateOutgoingRoomMessage(msg, 'host', lockstepTracker.contextFor(seat));
    if (!validated.ok) {
      throw validated.error;
    }
    const serialized = encodeRoomMessage(validated.value);
    if (disposed) return false;
    const entry = seats.get(seat);
    if (!entry || entry.state !== 'open') return false;
    const hostMsg = validated.value as RoomHostMessage;
    // 在送出前更新 lockstep 追蹤，避免 0ms 同步投遞下對方於回呼立即回傳 input_frame 時發生競態
    lockstepTracker.onHostMessage(hostMsg);
    return entry.transport.sendRaw(serialized);
  };

  const broadcast = (msg: RoomHostMessage, filter?: (seat: GuestSeatIndex) => boolean): number => {
    const validated = validateOutgoingRoomMessage(msg, 'host', lockstepTracker.contextFor());
    if (!validated.ok) {
      throw validated.error;
    }
    const serialized = encodeRoomMessage(validated.value);
    if (disposed) return 0;

    const hostMsg = validated.value as RoomHostMessage;
    const targets: HostSeatEntry[] = [];
    for (const seat of GUEST_SEAT_INDICES) {
      const entry = seats.get(seat);
      if (!entry || entry.state !== 'open') continue;
      if (filter && !filter(seat)) continue;
      targets.push(entry);
    }
    if (targets.length === 0) return 0;

    lockstepTracker.onHostMessage(hostMsg);
    let sentCount = 0;
    for (const entry of targets) {
      if (entry.transport.sendRaw(serialized)) {
        sentCount += 1;
      }
    }
    return sentCount;
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    lockstepTracker.reset();

    const activeEntries: HostSeatEntry[] = [];
    for (const seat of GUEST_SEAT_INDICES) {
      const entry = seats.get(seat);
      if (entry) {
        seats.delete(seat);
        activeEntries.push(entry);
      }
    }

    for (const entry of activeEntries) {
      if (entry.state === 'open') {
        entry.transport.bestEffortSend(encodeRoomMessage({ type: 'leave', reason: 'user' }));
      }
      entry.transport.shutdown(new NetError('disposed'));
    }

    seatOpenListeners.clear();
    seatClosedListeners.clear();
    messageListeners.clear();
    rttListeners.clear();
  };

  return {
    role: 'host',
    seat: ROOM_HOST_SEAT,
    get disposed(): boolean {
      return disposed;
    },
    seatState(seat: GuestSeatIndex): RoomSeatState {
      assertValidGuestSeat(seat);
      return seats.get(seat)?.state ?? 'empty';
    },
    seatRttMs(seat: GuestSeatIndex): number | null {
      assertValidGuestSeat(seat);
      return seats.get(seat)?.transport.rttMs ?? null;
    },
    openSeats(): GuestSeatIndex[] {
      const out: GuestSeatIndex[] = [];
      for (const seat of GUEST_SEAT_INDICES) {
        if (seats.get(seat)?.state === 'open') {
          out.push(seat);
        }
      }
      return out;
    },
    openSeat,
    acceptSeatAnswer,
    regenerateSeat,
    releaseSeat,
    send,
    broadcast,
    on<K extends keyof LanRoomHostEventMap>(event: K, listener: LanRoomHostEventMap[K]): () => void {
      if (disposed) return () => {};
      if (event === 'seat_open') {
        const fn = listener as (seat: GuestSeatIndex) => void;
        seatOpenListeners.add(fn);
        return () => {
          seatOpenListeners.delete(fn);
        };
      }
      if (event === 'seat_closed') {
        const fn = listener as (seat: GuestSeatIndex, info: LanCloseInfo) => void;
        seatClosedListeners.add(fn);
        return () => {
          seatClosedListeners.delete(fn);
        };
      }
      if (event === 'message') {
        const fn = listener as (seat: GuestSeatIndex, msg: RoomGuestMessage) => void;
        messageListeners.add(fn);
        return () => {
          messageListeners.delete(fn);
        };
      }
      const fn = listener as (seat: GuestSeatIndex, ms: number) => void;
      rttListeners.add(fn);
      return () => {
        rttListeners.delete(fn);
      };
    },
    dispose,
  };
}

/** 加入 2–8 人星狀房間（先驗證 Offer 碼，失敗不建 PC）：產生 Answer 碼並等待房主指派席位。 */
export async function joinLanRoom(offerCode: string, options?: LanRoomOptions): Promise<LanRoomGuest> {
  const decoded = decodeConnectionCode(offerCode, 'offer');
  if (!decoded.ok) {
    throw decoded.error;
  }

  const opts = resolvePeerOptions(options);
  let pc: RtcPeerConnectionLike;
  try {
    pc = opts.factory.create({ iceServers: [] });
  } catch (cause) {
    throw toWebRtcError(cause, 'RTCPeerConnection');
  }

  const lockstepTracker = new LockstepModeTracker();
  let assignedSeat: GuestSeatIndex | null = null;
  let localCode = '';
  let kickedReceived = false;

  const openWaiters: SeatWaiter[] = [];
  const openListeners = new Set<(seat: GuestSeatIndex) => void>();
  const messageListeners = new Set<(msg: RoomHostMessage) => void>();
  const rttListeners = new Set<(ms: number) => void>();
  const closeListeners = new Set<(info: LanCloseInfo) => void>();

  const transport = new PeerTransportCore(opts, pc, {
    onChannelOpen: () => {
      transport.sendHandshakeRaw(
        encodeRoomMessage({
          type: 'room_hello',
          protocol: ROOM_PROTOCOL_VERSION,
          role: 'guest',
          build: opts.build,
          seat: -1,
        }),
        'room_hello',
      );
    },
    onRawMessage: (raw) => {
      if (transport.closed) return;

      // 加入方收到 2P hello → 以 room_protocol_mismatch 關閉
      if (transport.state === 'connecting' && peekJsonMessageType(raw) === 'hello') {
        transport.shutdown(
          new NetError('room_protocol_mismatch', undefined, 'room guest received 2P hello'),
        );
        return;
      }

      const res = decodeRoomMessage(raw, 'host', lockstepTracker.contextFor());
      if (!res.ok) {
        transport.shutdown(res.error);
        return;
      }

      const msg = res.value;

      if (transport.state === 'connecting') {
        if (msg.type !== 'room_hello') {
          transport.shutdown(
            new NetError('protocol_invalid_message', undefined, 'received message before room_hello'),
          );
          return;
        }
        if (msg.protocol !== ROOM_PROTOCOL_VERSION) {
          transport.shutdown(
            new NetError(
              'protocol_version_mismatch',
              undefined,
              `local=${ROOM_PROTOCOL_VERSION}, remote=${msg.protocol}`,
            ),
          );
          return;
        }
        if (msg.role !== 'host') {
          transport.shutdown(
            new NetError('role_conflict', undefined, `expected remote role host, got ${msg.role}`),
          );
          return;
        }
        if (msg.seat === -1 || msg.seat < 1 || msg.seat > 7) {
          transport.shutdown(
            new NetError('protocol_invalid_message', undefined, `invalid assigned seat ${msg.seat}`),
          );
          return;
        }
        if (opts.build !== '' && msg.build !== '' && opts.build !== msg.build) {
          transport.shutdown(
            new NetError('build_mismatch', undefined, `local=${opts.build}, remote=${msg.build}`),
          );
          return;
        }

        const seat: GuestSeatIndex = msg.seat;
        assignedSeat = seat;
        transport.markOpen();

        const waiters = openWaiters.splice(0, openWaiters.length);
        for (const waiter of waiters) {
          waiter.resolve(seat);
        }
        for (const handler of [...openListeners]) {
          if (transport.closed) break;
          handler(seat);
        }
        return;
      }

      transport.resetPeerTimeout();

      if (msg.type === 'room_hello') {
        transport.shutdown(
          new NetError('protocol_invalid_message', undefined, 'unexpected duplicate room_hello'),
        );
        return;
      }

      if (msg.type === 'heartbeat') {
        transport.sendRaw(
          encodeRoomMessage({
            type: 'heartbeat_ack',
            seq: msg.seq,
            sentAt: msg.sentAt,
          }),
          'Failed to send heartbeat_ack',
        );
        return;
      }

      if (msg.type === 'heartbeat_ack') {
        const rtt = transport.recordHeartbeatAck(msg.sentAt);
        if (rtt !== null) {
          for (const handler of [...rttListeners]) {
            if (transport.closed) break;
            handler(rtt);
          }
        }
        return;
      }

      if (msg.type === 'leave') {
        const err = kickedReceived ? new NetError('room_kicked') : new NetError('room_host_left');
        transport.shutdown(err, msg.reason);
        return;
      }

      const hostMsg = msg as RoomHostMessage;
      lockstepTracker.onHostMessage(hostMsg);
      if (
        hostMsg.type === 'room_seat_event' &&
        assignedSeat !== null &&
        hostMsg.seat === assignedSeat &&
        hostMsg.event === 'kicked'
      ) {
        kickedReceived = true;
      }

      for (const handler of [...messageListeners]) {
        if (transport.closed) break;
        handler(hostMsg);
      }
    },
    onShutdown: (error, info) => {
      lockstepTracker.reset();
      const waiters = openWaiters.splice(0, openWaiters.length);
      for (const waiter of waiters) {
        waiter.reject(error);
      }

      const closeHandlers = [...closeListeners];
      openListeners.clear();
      messageListeners.clear();
      rttListeners.clear();
      closeListeners.clear();

      for (const handler of closeHandlers) {
        handler(info);
      }
    },
    formatHeartbeat: (seq, sentAt) => encodeRoomMessage({ type: 'heartbeat', seq, sentAt }),
  });

  transport.attachIncomingDataChannelListener();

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

    const essentials = await transport.waitForIceGathering('answer');
    localCode = encodeConnectionCode(essentials);
    transport.attachConnectionListeners();

    if (transport.state === 'connecting') {
      transport.startConnectTimeout(opts.answerWaitTimeoutMs);
    }
  } catch (cause) {
    const netErr = isNetError(cause) ? cause : toWebRtcError(cause, 'joinLanRoom');
    transport.shutdown(netErr);
    throw netErr;
  }

  return {
    role: 'guest',
    get localCode(): string {
      return localCode;
    },
    get seat(): GuestSeatIndex | null {
      return assignedSeat;
    },
    get state(): LanPeerState {
      return transport.state;
    },
    get rttMs(): number | null {
      return transport.rttMs;
    },
    waitForOpen(): Promise<GuestSeatIndex> {
      if (transport.state === 'open' && assignedSeat !== null) {
        return Promise.resolve(assignedSeat);
      }
      if (transport.state === 'closed') {
        return Promise.reject(transport.closeError);
      }
      return new Promise<GuestSeatIndex>((resolve, reject) => {
        openWaiters.push({ resolve, reject });
      });
    },
    send(msg: RoomGuestMessage): boolean {
      const validated = validateOutgoingRoomMessage(msg, 'guest', lockstepTracker.contextFor());
      if (!validated.ok) {
        throw validated.error;
      }
      const serialized = encodeRoomMessage(validated.value);
      return transport.sendRaw(serialized);
    },
    on<K extends keyof LanRoomGuestEventMap>(event: K, listener: LanRoomGuestEventMap[K]): () => void {
      if (transport.closed) return () => {};
      if (event === 'open') {
        const fn = listener as (seat: GuestSeatIndex) => void;
        openListeners.add(fn);
        return () => {
          openListeners.delete(fn);
        };
      }
      if (event === 'message') {
        const fn = listener as (msg: RoomHostMessage) => void;
        messageListeners.add(fn);
        return () => {
          messageListeners.delete(fn);
        };
      }
      if (event === 'rtt') {
        const fn = listener as (ms: number) => void;
        rttListeners.add(fn);
        return () => {
          rttListeners.delete(fn);
        };
      }
      const fn = listener as (info: LanCloseInfo) => void;
      closeListeners.add(fn);
      return () => {
        closeListeners.delete(fn);
      };
    },
    dispose(): void {
      if (transport.closed) return;
      transport.bestEffortSend(encodeRoomMessage({ type: 'leave', reason: 'user' }));
      transport.shutdown(new NetError('disposed'));
    },
  };
}
