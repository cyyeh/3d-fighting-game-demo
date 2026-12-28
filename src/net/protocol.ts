/**
 * 區網大廳與對局訊息協議型別與嚴格驗證編解碼（src/net/SPEC.md §5）。
 */

import { FIGHTER_IDS, STAGE_IDS } from '../types/combat';
import type { FighterId, StageId } from '../types/combat';
import { NetError, err, ok } from './errors';
import type { NetResult } from './errors';
import { INPUT_SOURCE_CODES, VIEW_YAW_STEPS } from './quantize';

export const NET_PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_CHARS = 2048;

export const HOST_ONLY_MESSAGE_TYPES = [
  'stage_cursor',
  'stage_confirm',
  'match_start',
  'return_to',
] as const;

export type PeerRole = 'host' | 'guest';
export type PauseReason = 'user' | 'hidden' | 'orientation' | 'context_lost';
export type RematchChoice = 'rematch' | 'character_select' | 'stage_select';
export type ReturnScreen = 'character_select' | 'stage_select' | 'lobby';
export type LeaveReason = 'user' | 'desync' | 'error';

export interface HelloMessage {
  readonly type: 'hello';
  readonly protocol: number;
  readonly role: PeerRole;
  readonly build: string;
}

export interface SelectCursorMessage {
  readonly type: 'select_cursor';
  readonly fighterId: FighterId;
}

export interface SelectLockMessage {
  readonly type: 'select_lock';
  readonly fighterId: FighterId;
  readonly locked: boolean;
}

export interface StageCursorMessage {
  readonly type: 'stage_cursor';
  readonly stageId: StageId;
}

export interface StageConfirmMessage {
  readonly type: 'stage_confirm';
  readonly stageId: StageId;
}

export interface MatchStartMessage {
  readonly type: 'match_start';
  readonly matchId: number;
  readonly fighters: readonly [FighterId, FighterId];
  readonly stageId: StageId;
  readonly seed: number;
  readonly inputDelayFrames: number;
  readonly hashIntervalFrames: number;
}

export interface MatchReadyMessage {
  readonly type: 'match_ready';
  readonly matchId: number;
}

export interface InputFrameMessage {
  readonly type: 'input_frame';
  readonly matchId: number;
  readonly frame: number;
  readonly move: readonly [number, number];
  readonly buttons: number;
  readonly viewYaw: number;
}

export interface StateHashMessage {
  readonly type: 'state_hash';
  readonly matchId: number;
  readonly frame: number;
  readonly hash: number;
}

export interface PauseStateMessage {
  readonly type: 'pause_state';
  readonly paused: boolean;
  readonly reason: PauseReason;
}

export interface RematchVoteMessage {
  readonly type: 'rematch_vote';
  readonly matchId: number;
  readonly choice: RematchChoice;
}

export interface ReturnToMessage {
  readonly type: 'return_to';
  readonly screen: ReturnScreen;
}

export interface HeartbeatMessage {
  readonly type: 'heartbeat';
  readonly seq: number;
  readonly sentAt: number;
}

export interface HeartbeatAckMessage {
  readonly type: 'heartbeat_ack';
  readonly seq: number;
  readonly sentAt: number;
}

export interface LeaveMessage {
  readonly type: 'leave';
  readonly reason: LeaveReason;
}

export type NetMessage =
  | HelloMessage
  | SelectCursorMessage
  | SelectLockMessage
  | StageCursorMessage
  | StageConfirmMessage
  | MatchStartMessage
  | MatchReadyMessage
  | InputFrameMessage
  | StateHashMessage
  | PauseStateMessage
  | RematchVoteMessage
  | ReturnToMessage
  | HeartbeatMessage
  | HeartbeatAckMessage
  | LeaveMessage;

export type NetMessageType = NetMessage['type'];

export type InternalMessage = HelloMessage | HeartbeatMessage | HeartbeatAckMessage | LeaveMessage;
export type AppMessage = Exclude<NetMessage, InternalMessage>;

export type NetMessageOf<T extends NetMessageType> = Extract<NetMessage, { type: T }>;

const FIGHTER_ID_SET: ReadonlySet<string> = new Set(FIGHTER_IDS);
const STAGE_ID_SET: ReadonlySet<string> = new Set(STAGE_IDS);
const HOST_ONLY_SET: ReadonlySet<string> = new Set(HOST_ONLY_MESSAGE_TYPES);
const INTERNAL_TYPES: ReadonlySet<string> = new Set(['hello', 'heartbeat', 'heartbeat_ack', 'leave']);
const PAUSE_REASONS: ReadonlySet<string> = new Set(['user', 'hidden', 'orientation', 'context_lost']);
const REMATCH_CHOICES: ReadonlySet<string> = new Set(['rematch', 'character_select', 'stage_select']);
const RETURN_SCREENS: ReadonlySet<string> = new Set(['character_select', 'stage_select', 'lobby']);
const LEAVE_REASONS: ReadonlySet<string> = new Set(['user', 'desync', 'error']);
const PEER_ROLES: ReadonlySet<string> = new Set(['host', 'guest']);

const MAX_UINT32 = 0xffffffff;
const MAX_FRAME = 0x7fffffff;
const VALID_BUTTONS_MASK = 0x3fffffff;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function hasExactKeys(obj: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(obj);
  if (keys.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (!Object.prototype.hasOwnProperty.call(obj, expected[i]!)) return false;
  }
  return true;
}

function isUint32(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= MAX_UINT32;
}

function isIntInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function isFighterId(v: unknown): v is FighterId {
  return typeof v === 'string' && FIGHTER_ID_SET.has(v);
}

function isStageId(v: unknown): v is StageId {
  return typeof v === 'string' && STAGE_ID_SET.has(v);
}

function invalidMsg(detail: string): NetResult<never> {
  return err('protocol_invalid_message', undefined, detail);
}

/** 驗證已解析物件並依發送方角色檢查權限，回傳乾淨的型別化訊息物件。 */
export function validateNetMessage(parsed: unknown, from: PeerRole): NetResult<NetMessage> {
  if (!isPlainObject(parsed)) {
    return invalidMsg('message is not a plain object');
  }
  const type = parsed.type;
  if (typeof type !== 'string') {
    return invalidMsg('missing or non-string type');
  }
  if (from === 'guest' && HOST_ONLY_SET.has(type)) {
    return invalidMsg(`guest is not allowed to send ${type}`);
  }

  switch (type) {
    case 'hello': {
      if (!hasExactKeys(parsed, ['type', 'protocol', 'role', 'build'])) {
        return invalidMsg('hello key mismatch');
      }
      const { protocol, role, build } = parsed;
      if (!isIntInRange(protocol, 1, Number.MAX_SAFE_INTEGER)) {
        return invalidMsg('hello.protocol out of range');
      }
      if (typeof role !== 'string' || !PEER_ROLES.has(role)) {
        return invalidMsg('hello.role invalid');
      }
      if (typeof build !== 'string' || build.length > 64) {
        return invalidMsg('hello.build invalid');
      }
      return ok({ type: 'hello', protocol, role: role as PeerRole, build });
    }

    case 'select_cursor': {
      if (!hasExactKeys(parsed, ['type', 'fighterId'])) {
        return invalidMsg('select_cursor key mismatch');
      }
      if (!isFighterId(parsed.fighterId)) {
        return invalidMsg('select_cursor.fighterId invalid');
      }
      return ok({ type: 'select_cursor', fighterId: parsed.fighterId });
    }

    case 'select_lock': {
      if (!hasExactKeys(parsed, ['type', 'fighterId', 'locked'])) {
        return invalidMsg('select_lock key mismatch');
      }
      if (!isFighterId(parsed.fighterId) || typeof parsed.locked !== 'boolean') {
        return invalidMsg('select_lock field invalid');
      }
      return ok({ type: 'select_lock', fighterId: parsed.fighterId, locked: parsed.locked });
    }

    case 'stage_cursor': {
      if (!hasExactKeys(parsed, ['type', 'stageId'])) {
        return invalidMsg('stage_cursor key mismatch');
      }
      if (!isStageId(parsed.stageId)) {
        return invalidMsg('stage_cursor.stageId invalid');
      }
      return ok({ type: 'stage_cursor', stageId: parsed.stageId });
    }

    case 'stage_confirm': {
      if (!hasExactKeys(parsed, ['type', 'stageId'])) {
        return invalidMsg('stage_confirm key mismatch');
      }
      if (!isStageId(parsed.stageId)) {
        return invalidMsg('stage_confirm.stageId invalid');
      }
      return ok({ type: 'stage_confirm', stageId: parsed.stageId });
    }

    case 'match_start': {
      if (
        !hasExactKeys(parsed, [
          'type',
          'matchId',
          'fighters',
          'stageId',
          'seed',
          'inputDelayFrames',
          'hashIntervalFrames',
        ])
      ) {
        return invalidMsg('match_start key mismatch');
      }
      const { matchId, fighters, stageId, seed, inputDelayFrames, hashIntervalFrames } = parsed;
      if (!isUint32(matchId)) return invalidMsg('match_start.matchId invalid');
      if (!Array.isArray(fighters) || fighters.length !== 2 || !isFighterId(fighters[0]) || !isFighterId(fighters[1])) {
        return invalidMsg('match_start.fighters invalid');
      }
      if (!isStageId(stageId)) return invalidMsg('match_start.stageId invalid');
      if (!isUint32(seed)) return invalidMsg('match_start.seed invalid');
      if (!isIntInRange(inputDelayFrames, 1, 10)) {
        return invalidMsg('match_start.inputDelayFrames out of range');
      }
      if (!isIntInRange(hashIntervalFrames, 1, 600)) {
        return invalidMsg('match_start.hashIntervalFrames out of range');
      }
      return ok({
        type: 'match_start',
        matchId,
        fighters: [fighters[0], fighters[1]],
        stageId,
        seed,
        inputDelayFrames,
        hashIntervalFrames,
      });
    }

    case 'match_ready': {
      if (!hasExactKeys(parsed, ['type', 'matchId'])) {
        return invalidMsg('match_ready key mismatch');
      }
      if (!isUint32(parsed.matchId)) {
        return invalidMsg('match_ready.matchId invalid');
      }
      return ok({ type: 'match_ready', matchId: parsed.matchId });
    }

    case 'input_frame': {
      if (!hasExactKeys(parsed, ['type', 'matchId', 'frame', 'move', 'buttons', 'viewYaw'])) {
        return invalidMsg('input_frame key mismatch');
      }
      const { matchId, frame, move, buttons, viewYaw } = parsed;
      if (!isUint32(matchId)) return invalidMsg('input_frame.matchId invalid');
      if (!isIntInRange(frame, 1, MAX_FRAME)) return invalidMsg('input_frame.frame out of range');
      if (
        !Array.isArray(move) ||
        move.length !== 2 ||
        !isIntInRange(move[0], -127, 127) ||
        !isIntInRange(move[1], -127, 127)
      ) {
        return invalidMsg('input_frame.move invalid');
      }
      if (!isUint32(buttons) || (buttons & ~VALID_BUTTONS_MASK) !== 0) {
        return invalidMsg('input_frame.buttons invalid');
      }
      const sourceCode = (buttons >>> 27) & 0x7;
      if (sourceCode >= INPUT_SOURCE_CODES.length) {
        return invalidMsg('input_frame.buttons source code out of range');
      }
      if (!isIntInRange(viewYaw, 0, VIEW_YAW_STEPS - 1)) {
        return invalidMsg('input_frame.viewYaw out of range');
      }
      return ok({
        type: 'input_frame',
        matchId,
        frame,
        move: [move[0], move[1]],
        buttons,
        viewYaw,
      });
    }

    case 'state_hash': {
      if (!hasExactKeys(parsed, ['type', 'matchId', 'frame', 'hash'])) {
        return invalidMsg('state_hash key mismatch');
      }
      const { matchId, frame, hash } = parsed;
      if (!isUint32(matchId)) return invalidMsg('state_hash.matchId invalid');
      if (!isIntInRange(frame, 1, MAX_FRAME)) return invalidMsg('state_hash.frame out of range');
      if (!isUint32(hash)) return invalidMsg('state_hash.hash invalid');
      return ok({ type: 'state_hash', matchId, frame, hash });
    }

    case 'pause_state': {
      if (!hasExactKeys(parsed, ['type', 'paused', 'reason'])) {
        return invalidMsg('pause_state key mismatch');
      }
      const { paused, reason } = parsed;
      if (typeof paused !== 'boolean') return invalidMsg('pause_state.paused invalid');
      if (typeof reason !== 'string' || !PAUSE_REASONS.has(reason)) {
        return invalidMsg('pause_state.reason invalid');
      }
      return ok({ type: 'pause_state', paused, reason: reason as PauseReason });
    }

    case 'rematch_vote': {
      if (!hasExactKeys(parsed, ['type', 'matchId', 'choice'])) {
        return invalidMsg('rematch_vote key mismatch');
      }
      const { matchId, choice } = parsed;
      if (!isUint32(matchId)) return invalidMsg('rematch_vote.matchId invalid');
      if (typeof choice !== 'string' || !REMATCH_CHOICES.has(choice)) {
        return invalidMsg('rematch_vote.choice invalid');
      }
      return ok({ type: 'rematch_vote', matchId, choice: choice as RematchChoice });
    }

    case 'return_to': {
      if (!hasExactKeys(parsed, ['type', 'screen'])) {
        return invalidMsg('return_to key mismatch');
      }
      const { screen } = parsed;
      if (typeof screen !== 'string' || !RETURN_SCREENS.has(screen)) {
        return invalidMsg('return_to.screen invalid');
      }
      return ok({ type: 'return_to', screen: screen as ReturnScreen });
    }

    case 'heartbeat': {
      if (!hasExactKeys(parsed, ['type', 'seq', 'sentAt'])) {
        return invalidMsg('heartbeat key mismatch');
      }
      const { seq, sentAt } = parsed;
      if (!isUint32(seq)) return invalidMsg('heartbeat.seq invalid');
      if (typeof sentAt !== 'number' || !Number.isFinite(sentAt) || sentAt < 0) {
        return invalidMsg('heartbeat.sentAt invalid');
      }
      return ok({ type: 'heartbeat', seq, sentAt });
    }

    case 'heartbeat_ack': {
      if (!hasExactKeys(parsed, ['type', 'seq', 'sentAt'])) {
        return invalidMsg('heartbeat_ack key mismatch');
      }
      const { seq, sentAt } = parsed;
      if (!isUint32(seq)) return invalidMsg('heartbeat_ack.seq invalid');
      if (typeof sentAt !== 'number' || !Number.isFinite(sentAt) || sentAt < 0) {
        return invalidMsg('heartbeat_ack.sentAt invalid');
      }
      return ok({ type: 'heartbeat_ack', seq, sentAt });
    }

    case 'leave': {
      if (!hasExactKeys(parsed, ['type', 'reason'])) {
        return invalidMsg('leave key mismatch');
      }
      const { reason } = parsed;
      if (typeof reason !== 'string' || !LEAVE_REASONS.has(reason)) {
        return invalidMsg('leave.reason invalid');
      }
      return ok({ type: 'leave', reason: reason as LeaveReason });
    }

    default:
      return invalidMsg(`unknown message type: ${type}`);
  }
}

/** 驗證發送端傳入的應用層訊息（排除內部訊息並檢查發送角色權限）。 */
export function validateOutgoingAppMessage(msg: unknown, from: PeerRole): NetResult<AppMessage> {
  if (!isPlainObject(msg) || typeof msg.type !== 'string') {
    return invalidMsg('outgoing message is not a valid object');
  }
  if (INTERNAL_TYPES.has(msg.type)) {
    return invalidMsg(`internal message type ${msg.type} cannot be sent via peer.send`);
  }
  const validated = validateNetMessage(msg, from);
  if (!validated.ok) return validated;
  return ok(validated.value as AppMessage);
}

/** 將已型別化之網路訊息序列化為 JSON 字串；驗證失敗或超出長度上限時拋出 NetError。 */
export function encodeMessage(msg: NetMessage): string {
  const checked = validateNetMessage(msg, 'host');
  if (!checked.ok) {
    throw checked.error;
  }
  const serialized = JSON.stringify(checked.value);
  if (serialized.length > MAX_MESSAGE_CHARS) {
    throw new NetError('protocol_invalid_message', undefined, `encoded message exceeds ${MAX_MESSAGE_CHARS} chars`);
  }
  return serialized;
}

/** 嚴格解碼並驗證來自遠端之原始訊息字串。 */
export function decodeMessage(raw: unknown, from: PeerRole): NetResult<NetMessage> {
  if (typeof raw !== 'string') {
    return invalidMsg('raw payload is not a string');
  }
  if (raw.length === 0 || raw.length > MAX_MESSAGE_CHARS) {
    return invalidMsg(`raw payload length ${raw.length} out of range`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return invalidMsg('malformed JSON');
  }
  return validateNetMessage(parsed, from);
}
