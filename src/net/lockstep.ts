/**
 * 固定輸入延遲 Lockstep 排程器與狀態雜湊比對（src/net/SPEC.md §8）。
 * 純資料邏輯：零傳輸依賴、零計時器，可與真實 CombatSimulation 直接串接。
 */

import type { PlayerSlot, SimulationInput } from '../types/combat';
import { neutralInput } from '../types/input';
import type { PlayerInputState } from '../types/input';
import { NetError, err, ok } from './errors';
import type { NetResult } from './errors';
import type { InputFrameMessage, StateHashMessage } from './protocol';
import {
  dequantizePlayerInput,
  dequantizeViewYaw,
  quantizePlayerInput,
  quantizeViewYaw,
} from './quantize';

export const DEFAULT_INPUT_DELAY_FRAMES = 3;
export const DEFAULT_HASH_INTERVAL_FRAMES = 30;

const MIN_INPUT_DELAY_FRAMES = 1;
const MAX_INPUT_DELAY_FRAMES = 10;
const MIN_HASH_INTERVAL_FRAMES = 1;
const MAX_HASH_INTERVAL_FRAMES = 600;
const MAX_PENDING_HASHES = 8;
const MAX_UINT32 = 0xffffffff;

export interface LockstepDesync {
  readonly frame: number;
  readonly localHash: number;
  readonly remoteHash: number;
}

export type LockstepStep =
  | {
      readonly status: 'ready';
      readonly frame: number;
      readonly input: SimulationInput;
      readonly hashDue: boolean;
    }
  | {
      readonly status: 'waitingRemote';
      readonly frame: number;
      readonly stalledSteps: number;
    }
  | {
      readonly status: 'desync';
      readonly frame: number;
      readonly localHash: number;
      readonly remoteHash: number;
    };

export interface LockstepSession {
  readonly localSlot: PlayerSlot;
  readonly matchId: number;
  readonly inputDelayFrames: number;
  readonly hashIntervalFrames: number;
  readonly nextFrame: number;
  readonly desync: LockstepDesync | null;
  canSubmitLocal(): boolean;
  submitLocal(input: PlayerInputState, viewYaw: number): InputFrameMessage | null;
  receive(msg: InputFrameMessage | StateHashMessage): NetResult<void>;
  advance(): LockstepStep;
  commitLocalHash(frame: number, hash: number): StateHashMessage;
}

export interface CreateLockstepOptions {
  readonly localSlot: PlayerSlot;
  readonly matchId: number;
  readonly inputDelayFrames?: number;
  readonly hashIntervalFrames?: number;
}

interface StoredFrame {
  readonly move: readonly [number, number];
  readonly buttons: number;
  readonly viewYaw: number;
}

const NEUTRAL_QUANTIZED = quantizePlayerInput(neutralInput(0));
const NEUTRAL_VIEW_YAW = quantizeViewYaw(0); // 32768 (0 rad)
const NEUTRAL_STORED: StoredFrame = Object.freeze({
  move: NEUTRAL_QUANTIZED.move,
  buttons: NEUTRAL_QUANTIZED.buttons,
  viewYaw: NEUTRAL_VIEW_YAW,
});

function sameStoredFrame(a: StoredFrame, b: StoredFrame): boolean {
  return (
    a.move[0] === b.move[0] &&
    a.move[1] === b.move[1] &&
    a.buttons === b.buttons &&
    a.viewYaw === b.viewYaw
  );
}

/** 建立單場對局的固定延遲 Lockstep 排程器。選項超出範圍時拋出 NetError('invalid_state')。 */
export function createLockstepSession(options: CreateLockstepOptions): LockstepSession {
  const { localSlot, matchId } = options;
  const inputDelayFrames = options.inputDelayFrames ?? DEFAULT_INPUT_DELAY_FRAMES;
  const hashIntervalFrames = options.hashIntervalFrames ?? DEFAULT_HASH_INTERVAL_FRAMES;

  if (localSlot !== 0 && localSlot !== 1) {
    throw new NetError('invalid_state', undefined, `invalid localSlot: ${String(localSlot)}`);
  }
  if (!Number.isInteger(matchId) || matchId < 0 || matchId > MAX_UINT32) {
    throw new NetError('invalid_state', undefined, `invalid matchId: ${String(matchId)}`);
  }
  if (
    !Number.isInteger(inputDelayFrames) ||
    inputDelayFrames < MIN_INPUT_DELAY_FRAMES ||
    inputDelayFrames > MAX_INPUT_DELAY_FRAMES
  ) {
    throw new NetError(
      'invalid_state',
      undefined,
      `inputDelayFrames must be ${MIN_INPUT_DELAY_FRAMES}..${MAX_INPUT_DELAY_FRAMES}`,
    );
  }
  if (
    !Number.isInteger(hashIntervalFrames) ||
    hashIntervalFrames < MIN_HASH_INTERVAL_FRAMES ||
    hashIntervalFrames > MAX_HASH_INTERVAL_FRAMES
  ) {
    throw new NetError(
      'invalid_state',
      undefined,
      `hashIntervalFrames must be ${MIN_HASH_INTERVAL_FRAMES}..${MAX_HASH_INTERVAL_FRAMES}`,
    );
  }

  const localFrames = new Map<number, StoredFrame>();
  const remoteFrames = new Map<number, StoredFrame>();
  const localHashes = new Map<number, number>();
  const remoteHashes = new Map<number, number>();

  // 預填第 1..D 幀中立輸入與 0 rad 視角
  for (let f = 1; f <= inputDelayFrames; f++) {
    localFrames.set(f, NEUTRAL_STORED);
    remoteFrames.set(f, NEUTRAL_STORED);
  }

  let nextFrame = 1;
  let localScheduledUpTo = inputDelayFrames;
  let stalledSteps = 0;
  let desync: LockstepDesync | null = null;

  const canSubmitLocal = (): boolean => {
    return desync === null && localScheduledUpTo < nextFrame + inputDelayFrames;
  };

  const submitLocal = (input: PlayerInputState, viewYaw: number): InputFrameMessage | null => {
    if (!canSubmitLocal()) return null;
    const frame = localScheduledUpTo + 1;
    const quantized = quantizePlayerInput(input);
    const qYaw = quantizeViewYaw(viewYaw);
    const stored: StoredFrame = {
      move: quantized.move,
      buttons: quantized.buttons,
      viewYaw: qYaw,
    };
    localFrames.set(frame, stored);
    localScheduledUpTo = frame;
    return {
      type: 'input_frame',
      matchId,
      frame,
      move: quantized.move,
      buttons: quantized.buttons,
      viewYaw: qYaw,
    };
  };

  const receive = (msg: InputFrameMessage | StateHashMessage): NetResult<void> => {
    // 舊場次或其他場次訊息靜默忽略
    if (msg.matchId !== matchId) {
      return ok(undefined);
    }

    if (msg.type === 'input_frame') {
      const maxAccepted = nextFrame + 2 * inputDelayFrames + 1;
      if (msg.frame < nextFrame || msg.frame > maxAccepted) {
        return err(
          'lockstep_frame_out_of_window',
          undefined,
          `input_frame ${msg.frame} outside [${nextFrame}, ${maxAccepted}]`,
        );
      }

      const incoming: StoredFrame = {
        move: [msg.move[0], msg.move[1]],
        buttons: msg.buttons,
        viewYaw: msg.viewYaw,
      };
      const existing = remoteFrames.get(msg.frame);
      if (existing) {
        if (sameStoredFrame(existing, incoming)) {
          return ok(undefined);
        }
        return err(
          'lockstep_input_conflict',
          undefined,
          `conflicting input_frame for frame ${msg.frame}`,
        );
      }

      remoteFrames.set(msg.frame, incoming);
      return ok(undefined);
    }

    // state_hash
    const frame = msg.frame;
    const remoteHash = msg.hash >>> 0;

    const existingLocalHash = localHashes.get(frame);
    if (existingLocalHash !== undefined) {
      localHashes.delete(frame);
      if (existingLocalHash !== remoteHash && desync === null) {
        desync = { frame, localHash: existingLocalHash, remoteHash };
      }
      return ok(undefined);
    }

    const hashSpan = MAX_PENDING_HASHES * hashIntervalFrames + 2 * inputDelayFrames;
    const minAccepted = Math.max(1, nextFrame - hashSpan);
    const maxAccepted = nextFrame + hashSpan;
    if (frame < minAccepted || frame > maxAccepted) {
      return err(
        'lockstep_frame_out_of_window',
        undefined,
        `state_hash frame ${frame} outside [${minAccepted}, ${maxAccepted}]`,
      );
    }

    const existingRemoteHash = remoteHashes.get(frame);
    if (existingRemoteHash !== undefined) {
      if (existingRemoteHash === remoteHash) {
        return ok(undefined);
      }
      return err(
        'lockstep_input_conflict',
        undefined,
        `conflicting state_hash for frame ${frame}`,
      );
    }

    if (remoteHashes.size >= MAX_PENDING_HASHES) {
      return err(
        'lockstep_frame_out_of_window',
        undefined,
        `pending remote state hashes exceed limit ${MAX_PENDING_HASHES}`,
      );
    }

    remoteHashes.set(frame, remoteHash);
    return ok(undefined);
  };

  const advance = (): LockstepStep => {
    if (desync !== null) {
      return {
        status: 'desync',
        frame: desync.frame,
        localHash: desync.localHash,
        remoteHash: desync.remoteHash,
      };
    }

    const localEntry = localFrames.get(nextFrame);
    const remoteEntry = remoteFrames.get(nextFrame);
    if (!localEntry || !remoteEntry) {
      stalledSteps += 1;
      return {
        status: 'waitingRemote',
        frame: nextFrame,
        stalledSteps,
      };
    }

    const frame = nextFrame;
    localFrames.delete(frame);
    remoteFrames.delete(frame);
    nextFrame += 1;
    stalledSteps = 0;

    const slot0Entry = localSlot === 0 ? localEntry : remoteEntry;
    const slot1Entry = localSlot === 1 ? localEntry : remoteEntry;

    const p0 = dequantizePlayerInput(slot0Entry, frame);
    const p1 = dequantizePlayerInput(slot1Entry, frame);
    const y0 = dequantizeViewYaw(slot0Entry.viewYaw);
    const y1 = dequantizeViewYaw(slot1Entry.viewYaw);

    const input: SimulationInput = {
      tick: frame,
      players: [p0, p1],
      playerViewYaws: [y0, y1],
      viewYaw: y0,
    };

    return {
      status: 'ready',
      frame,
      input,
      hashDue: frame % hashIntervalFrames === 0,
    };
  };

  const commitLocalHash = (frame: number, hash: number): StateHashMessage => {
    const localHash = hash >>> 0;
    const existingRemoteHash = remoteHashes.get(frame);
    if (existingRemoteHash !== undefined) {
      remoteHashes.delete(frame);
      if (existingRemoteHash !== localHash && desync === null) {
        desync = { frame, localHash, remoteHash: existingRemoteHash };
      }
    } else {
      if (localHashes.size >= MAX_PENDING_HASHES) {
        const oldestKey = localHashes.keys().next().value;
        if (oldestKey !== undefined) {
          localHashes.delete(oldestKey);
        }
      }
      localHashes.set(frame, localHash);
    }

    return {
      type: 'state_hash',
      matchId,
      frame,
      hash: localHash,
    };
  };

  return {
    localSlot,
    matchId,
    inputDelayFrames,
    hashIntervalFrames,
    get nextFrame(): number {
      return nextFrame;
    },
    get desync(): LockstepDesync | null {
      return desync;
    },
    canSubmitLocal,
    submitLocal,
    receive,
    advance,
    commitLocalHash,
  };
}
