/**
 * 2–8 人房主權威模式輸入上行量化與房主端逐 tick 合併器（docs/lan-8p-spec.md §4.4）。
 */

import {
  MAX_ROOM_PLAYERS,
  ROOM_HOST_SEAT,
  isFighterSlot,
} from '../types/combat';
import type {
  FighterSlot,
  MultiSimulationInput,
  RoomSeatIndex,
  TargetCycle,
} from '../types/combat';
import { neutralInput } from '../types/input';
import type { PlayerInputState } from '../types/input';
import { NetError } from './errors';
import {
  dequantizePlayerInput,
  dequantizeViewYaw,
  quantizePlayerInput,
  quantizeViewYaw,
} from './quantize';
import type { RoomInputMessage, RoomTargetAction } from './roomProtocol';

export const DEFAULT_INPUT_STALE_MS = 250;

const HELD_MASK = 0x1ff; // bit 0..8
const PRESSED_MASK = 0x1ff << 9; // bit 9..17
const RELEASED_MASK = 0x1ff << 18; // bit 18..26
const NEUTRAL_VIEW_YAW_CODE = quantizeViewYaw(0); // 32768 (0 rad)

export function encodeTargetAction(targetCycle?: TargetCycle): RoomTargetAction {
  if (targetCycle === 1) return 1;
  if (targetCycle === -1) return 2;
  return 0;
}

export function decodeTargetAction(target: RoomTargetAction): TargetCycle | undefined {
  if (target === 1) return 1;
  if (target === 2) return -1;
  return undefined;
}

/** 加入方將本機 60 Hz 輸入與視角量化為 room_input 訊息。 */
export function buildRoomInputMessage(
  matchId: number,
  seq: number,
  input: PlayerInputState,
  viewYaw: number,
): RoomInputMessage {
  const quantized = quantizePlayerInput(input);
  return {
    type: 'room_input',
    matchId: matchId >>> 0,
    seq: seq >>> 0,
    move: quantized.move,
    buttons: quantized.buttons,
    viewYaw: quantizeViewYaw(viewYaw),
    target: encodeTargetAction(input.targetCycle),
    select: input.targetSelect !== undefined && isFighterSlot(input.targetSelect) ? input.targetSelect : -1,
  };
}

export interface RoomInputMergerOptions {
  readonly matchId: number;
  /** 依 FighterSlot 索引的參戰席位清單（長度 2..8，與 room_match_start.slotSeats 一致）。 */
  readonly slotSeats: readonly [RoomSeatIndex, RoomSeatIndex, ...RoomSeatIndex[]];
  /** 超過此毫秒數未收到新輸入即視為過期並退回 neutralInput（預設 250 ms）。 */
  readonly inputStaleMs?: number;
}

export interface LocalHostSlotInput {
  readonly input: PlayerInputState;
  readonly viewYaw: number;
}

export interface RoomInputMerger {
  readonly matchId: number;
  readonly slotSeats: readonly [RoomSeatIndex, RoomSeatIndex, ...RoomSeatIndex[]];
  readonly inputStaleMs: number;
  /** 寫入來自遠端席位的一筆 room_input；場次不符、非參戰席位或過舊 seq 忽略並回傳 false。 */
  push(seat: RoomSeatIndex, msg: RoomInputMessage, nowMs: number): boolean;
  /** 清除指定席位之暫存輸入（例如斷線時）。 */
  clearSeat(seat: RoomSeatIndex): void;
  /** 取出指定模擬 tick 的合併後 MultiSimulationInput。 */
  consume(
    tick: number,
    nowMs: number,
    localHost?: LocalHostSlotInput,
    forfeits?: readonly FighterSlot[],
  ): MultiSimulationInput;
  /** 重置全部席位暫存狀態。 */
  reset(): void;
}

interface SeatInputState {
  lastSeq: number | null;
  lastReceivedMs: number | null;
  hasPending: boolean;
  latestMove: [number, number];
  latestHeldMask: number;
  latestSourceCode: number;
  latestViewYaw: number;
  pendingPressedMask: number;
  pendingReleasedMask: number;
  pendingTarget: RoomTargetAction;
  pendingSelect: FighterSlot | -1;
}

function createEmptySeatInputState(): SeatInputState {
  return {
    lastSeq: null,
    lastReceivedMs: null,
    hasPending: false,
    latestMove: [0, 0],
    latestHeldMask: 0,
    latestSourceCode: 0,
    latestViewYaw: NEUTRAL_VIEW_YAW_CODE,
    pendingPressedMask: 0,
    pendingReleasedMask: 0,
    pendingTarget: 0,
    pendingSelect: -1,
  };
}

function resetSeatInputState(entry: SeatInputState): void {
  entry.lastSeq = null;
  entry.lastReceivedMs = null;
  entry.hasPending = false;
  entry.latestMove[0] = 0;
  entry.latestMove[1] = 0;
  entry.latestHeldMask = 0;
  entry.latestSourceCode = 0;
  entry.latestViewYaw = NEUTRAL_VIEW_YAW_CODE;
  entry.pendingPressedMask = 0;
  entry.pendingReleasedMask = 0;
  entry.pendingTarget = 0;
  entry.pendingSelect = -1;
}

/** 建立房主端多席位輸入合併器（docs/lan-8p-spec.md §4.4）。 */
export function createRoomInputMerger(options: RoomInputMergerOptions): RoomInputMerger {
  const { matchId } = options;
  if (!Number.isInteger(matchId) || matchId < 0 || matchId > 0xffffffff) {
    throw new NetError('invalid_state', undefined, `invalid matchId: ${String(matchId)}`);
  }

  const inputStaleMs = options.inputStaleMs ?? DEFAULT_INPUT_STALE_MS;
  if (typeof inputStaleMs !== 'number' || !Number.isFinite(inputStaleMs) || inputStaleMs <= 0) {
    throw new NetError('invalid_state', undefined, 'inputStaleMs must be a positive finite number');
  }

  const rawSeats = options.slotSeats;
  if (rawSeats.length < 2 || rawSeats.length > MAX_ROOM_PLAYERS) {
    throw new NetError('invalid_state', undefined, 'slotSeats length must be 2..8');
  }

  const slotSeatsCopy: [RoomSeatIndex, RoomSeatIndex, ...RoomSeatIndex[]] = [
    rawSeats[0],
    rawSeats[1],
    ...rawSeats.slice(2),
  ];
  const seatToSlot = new Map<RoomSeatIndex, FighterSlot>();
  for (let i = 0; i < slotSeatsCopy.length; i++) {
    const s = slotSeatsCopy[i]!;
    if (!Number.isInteger(s) || s < 0 || s >= MAX_ROOM_PLAYERS) {
      throw new NetError('invalid_state', undefined, `invalid seat in slotSeats: ${String(s)}`);
    }
    if (seatToSlot.has(s)) {
      throw new NetError('invalid_state', undefined, `duplicate seat in slotSeats: ${s}`);
    }
    seatToSlot.set(s, i as FighterSlot);
  }

  const entries: SeatInputState[] = slotSeatsCopy.map(() => createEmptySeatInputState());

  const push = (seat: RoomSeatIndex, msg: RoomInputMessage, nowMs: number): boolean => {
    if (msg.matchId !== matchId) return false;
    const slot = seatToSlot.get(seat);
    if (slot === undefined) return false;
    const entry = entries[slot]!;
    if (entry.lastSeq !== null && msg.seq <= entry.lastSeq) return false;

    entry.lastSeq = msg.seq;
    entry.lastReceivedMs = nowMs;
    entry.latestMove[0] = msg.move[0];
    entry.latestMove[1] = msg.move[1];
    entry.latestHeldMask = msg.buttons & HELD_MASK;
    entry.latestSourceCode = (msg.buttons >>> 27) & 0x7;
    entry.latestViewYaw = msg.viewYaw;

    // 上一個 tick 之後收到的所有訊息對 pressed / released 做 OR，保留輕點鎖存
    entry.pendingPressedMask |= msg.buttons & PRESSED_MASK;
    entry.pendingReleasedMask |= msg.buttons & RELEASED_MASK;

    // targetCycle / targetSelect 取第一個有效值（select 0 為合法欄位 0，-1 為無）
    if (entry.pendingTarget === 0 && msg.target !== 0) {
      entry.pendingTarget = msg.target;
    }
    if (entry.pendingSelect === -1 && msg.select !== -1) {
      entry.pendingSelect = msg.select;
    }
    entry.hasPending = true;
    return true;
  };

  const clearSeat = (seat: RoomSeatIndex): void => {
    const slot = seatToSlot.get(seat);
    if (slot === undefined) return;
    resetSeatInputState(entries[slot]!);
  };

  const reset = (): void => {
    for (let i = 0; i < entries.length; i++) {
      resetSeatInputState(entries[i]!);
    }
  };

  const consume = (
    tick: number,
    nowMs: number,
    localHost?: LocalHostSlotInput,
    forfeits?: readonly FighterSlot[],
  ): MultiSimulationInput => {
    const players: PlayerInputState[] = new Array(slotSeatsCopy.length);
    const playerViewYaws: number[] = new Array(slotSeatsCopy.length);

    for (let slot = 0; slot < slotSeatsCopy.length; slot++) {
      const seat = slotSeatsCopy[slot]!;
      const entry = entries[slot]!;

      if (seat === ROOM_HOST_SEAT && localHost !== undefined) {
        players[slot] = localHost.input;
        playerViewYaws[slot] = dequantizeViewYaw(quantizeViewYaw(localHost.viewYaw));
        continue;
      }

      const stale = entry.lastReceivedMs === null || nowMs - entry.lastReceivedMs > inputStaleMs;
      if (stale) {
        entry.hasPending = false;
        entry.pendingPressedMask = 0;
        entry.pendingReleasedMask = 0;
        entry.pendingTarget = 0;
        entry.pendingSelect = -1;
        players[slot] = neutralInput(tick);
        playerViewYaws[slot] = dequantizeViewYaw(entry.latestViewYaw);
        continue;
      }

      const mask = (
        entry.latestHeldMask |
        (entry.hasPending ? entry.pendingPressedMask | entry.pendingReleasedMask : 0) |
        (entry.latestSourceCode << 27)
      ) >>> 0;

      const decoded = dequantizePlayerInput(
        { move: [entry.latestMove[0], entry.latestMove[1]], buttons: mask },
        tick,
      );
      const targetCycle = entry.hasPending ? decodeTargetAction(entry.pendingTarget) : undefined;
      const targetSelect =
        entry.hasPending && entry.pendingSelect !== -1 ? entry.pendingSelect : undefined;

      if (targetCycle !== undefined || targetSelect !== undefined) {
        players[slot] = {
          ...decoded,
          ...(targetCycle !== undefined ? { targetCycle } : {}),
          ...(targetSelect !== undefined ? { targetSelect } : {}),
        };
      } else {
        players[slot] = decoded;
      }
      playerViewYaws[slot] = dequantizeViewYaw(entry.latestViewYaw);

      // 邊緣事件與鎖存只作用於本 tick，下個 tick 沒新訊息時僅沿用 held 與 move
      entry.hasPending = false;
      entry.pendingPressedMask = 0;
      entry.pendingReleasedMask = 0;
      entry.pendingTarget = 0;
      entry.pendingSelect = -1;
    }

    const playerTuple: [PlayerInputState, PlayerInputState, ...PlayerInputState[]] = [
      players[0]!,
      players[1]!,
      ...players.slice(2),
    ];
    const yawTuple: [number, number, ...number[]] = [
      playerViewYaws[0]!,
      playerViewYaws[1]!,
      ...playerViewYaws.slice(2),
    ];

    return {
      tick,
      players: playerTuple,
      playerViewYaws: yawTuple,
      viewYaw: yawTuple[0],
      ...(forfeits && forfeits.length > 0 ? { forfeits } : {}),
    };
  };

  return {
    matchId,
    slotSeats: slotSeatsCopy,
    inputStaleMs,
    push,
    clearSeat,
    consume,
    reset,
  };
}
