/**
 * 2–8 人星狀區網房間訊息協議型別與嚴格驗證編解碼（docs/lan-8p-spec.md §4.3）。
 * 維持鍵集合完全相符、整數範圍、列舉白名單、方向權限與 Lockstep 階段隔離。
 */

import {
  BATTLE_FORMATS,
  FIGHTER_IDS,
  MAX_ROOM_PLAYERS,
  ROOM_HOST_SEAT,
  STAGE_IDS,
  validateBattleLineup,
} from '../types/combat';
import type {
  BattleFormat,
  FighterId,
  FighterSlot,
  GuestSeatIndex,
  RoomRole,
  RoomSeatIndex,
  RoomSyncMode,
  StageId,
  TeamId,
} from '../types/combat';
import { NetError, err, ok } from './errors';
import type { NetResult } from './errors';
import type {
  HeartbeatAckMessage,
  HeartbeatMessage,
  InputFrameMessage,
  LeaveMessage,
  LeaveReason,
  PauseReason,
  PeerRole,
  ReturnScreen,
  StateHashMessage,
} from './protocol';
import { INPUT_SOURCE_CODES, VIEW_YAW_STEPS } from './quantize';

export const ROOM_PROTOCOL_VERSION = 1;
export const ROOM_MAX_MESSAGE_CHARS = 16384;

export const ROOM_PHASES = [
  'lobby',
  'character_select',
  'stage_select',
  'loading',
  'battle',
  'result',
] as const;
export type RoomPhase = (typeof ROOM_PHASES)[number];

export const ROOM_SEAT_EVENT_KINDS = ['joined', 'left', 'timeout', 'kicked'] as const;
export type RoomSeatEventKind = (typeof ROOM_SEAT_EVENT_KINDS)[number];

/** 0 = 無切換、1 = 下一位 (+1)、2 = 上一位 (-1)。 */
export type RoomTargetAction = 0 | 1 | 2;

export interface RoomRosterSeat {
  readonly occupied: boolean;
  readonly connected: boolean;
  readonly role: RoomRole;
  readonly team: TeamId | null;
  readonly fighterId: FighterId | null;
  readonly locked: boolean;
}

export type RoomRosterSeats = readonly [
  RoomRosterSeat,
  RoomRosterSeat,
  RoomRosterSeat,
  RoomRosterSeat,
  RoomRosterSeat,
  RoomRosterSeat,
  RoomRosterSeat,
  RoomRosterSeat,
];

export interface RoomHelloMessage {
  readonly type: 'room_hello';
  readonly protocol: number;
  readonly role: PeerRole;
  readonly build: string;
  /** 房主送指派席位 1..7；加入方送 -1。 */
  readonly seat: GuestSeatIndex | -1;
}

export interface RoomRosterMessage {
  readonly type: 'room_roster';
  readonly rev: number;
  readonly phase: RoomPhase;
  readonly format: BattleFormat;
  readonly seats: RoomRosterSeats;
}

export interface RoomSetRoleMessage {
  readonly type: 'room_set_role';
  readonly role: RoomRole;
}

export interface RoomSetTeamMessage {
  readonly type: 'room_set_team';
  readonly team: TeamId;
}

export interface RoomSelectMessage {
  readonly type: 'room_select';
  readonly fighterId: FighterId;
  readonly locked: boolean;
}

export interface RoomStageMessage {
  readonly type: 'room_stage';
  readonly stageId: StageId;
  readonly confirmed: boolean;
}

export interface RoomMatchRulesPayload {
  readonly roundsToWin: number;
  readonly roundTimeSeconds: number;
}

export interface RoomMatchStartMessage {
  readonly type: 'room_match_start';
  readonly matchId: number;
  readonly syncMode: RoomSyncMode;
  readonly format: BattleFormat;
  readonly fighters: readonly [FighterId, FighterId, ...FighterId[]];
  readonly teams: readonly [TeamId, TeamId, ...TeamId[]] | null;
  readonly slotSeats: readonly [RoomSeatIndex, RoomSeatIndex, ...RoomSeatIndex[]];
  readonly stageId: StageId;
  readonly seed: number;
  readonly rules: RoomMatchRulesPayload;
  readonly snapshotHz: number;
  readonly inputDelayFrames: number;
  readonly hashIntervalFrames: number;
}

export interface RoomReadyMessage {
  readonly type: 'room_ready';
  readonly matchId: number;
}

export interface RoomGoMessage {
  readonly type: 'room_go';
  readonly matchId: number;
}

export interface RoomInputMessage {
  readonly type: 'room_input';
  readonly matchId: number;
  readonly seq: number;
  readonly move: readonly [number, number];
  readonly buttons: number;
  readonly viewYaw: number;
  readonly target: RoomTargetAction;
  readonly select: FighterSlot | -1;
}

export interface RoomSnapshotMessage {
  readonly type: 'room_snapshot';
  readonly matchId: number;
  readonly seq: number;
  readonly data: string;
}

export interface RoomPauseMessage {
  readonly type: 'room_pause';
  readonly paused: boolean;
  readonly reason: PauseReason;
}

export interface RoomSeatEventMessage {
  readonly type: 'room_seat_event';
  readonly seat: RoomSeatIndex;
  readonly event: RoomSeatEventKind;
}

export interface RoomReturnToMessage {
  readonly type: 'room_return_to';
  readonly screen: ReturnScreen;
}

export type RoomInternalMessage =
  | RoomHelloMessage
  | HeartbeatMessage
  | HeartbeatAckMessage
  | LeaveMessage;

export type RoomLockstepMessage = InputFrameMessage | StateHashMessage;

export type RoomHostMessage =
  | RoomRosterMessage
  | RoomStageMessage
  | RoomMatchStartMessage
  | RoomGoMessage
  | RoomSnapshotMessage
  | RoomPauseMessage
  | RoomSeatEventMessage
  | RoomReturnToMessage
  | RoomLockstepMessage;

export type RoomGuestMessage =
  | RoomSetRoleMessage
  | RoomSetTeamMessage
  | RoomSelectMessage
  | RoomReadyMessage
  | RoomInputMessage
  | RoomLockstepMessage;

export type RoomAppMessage = RoomHostMessage | RoomGuestMessage;
export type RoomMessage = RoomInternalMessage | RoomAppMessage;
export type RoomMessageType = RoomMessage['type'];
export type RoomMessageOf<T extends RoomMessageType> = Extract<RoomMessage, { type: T }>;

export const ROOM_HOST_ONLY_MESSAGE_TYPES = [
  'room_roster',
  'room_stage',
  'room_match_start',
  'room_go',
  'room_snapshot',
  'room_pause',
  'room_seat_event',
  'room_return_to',
] as const;

export const ROOM_GUEST_ONLY_MESSAGE_TYPES = [
  'room_set_role',
  'room_set_team',
  'room_select',
  'room_ready',
  'room_input',
] as const;

export const ROOM_LOCKSTEP_MESSAGE_TYPES = ['input_frame', 'state_hash'] as const;

export interface RoomProtocolContext {
  /** 同步模式；僅 'lockstep' 且（若提供 phase）phase === 'battle' 時接受 input_frame / state_hash。 */
  readonly syncMode?: RoomSyncMode | null;
  readonly phase?: RoomPhase | null;
}

const FIGHTER_ID_SET: ReadonlySet<string> = new Set(FIGHTER_IDS);
const STAGE_ID_SET: ReadonlySet<string> = new Set(STAGE_IDS);
const BATTLE_FORMAT_SET: ReadonlySet<string> = new Set(BATTLE_FORMATS);
const ROOM_PHASE_SET: ReadonlySet<string> = new Set(ROOM_PHASES);
const ROOM_ROLE_SET: ReadonlySet<string> = new Set(['fighter', 'spectator']);
const SYNC_MODE_SET: ReadonlySet<string> = new Set(['lockstep', 'host_snapshot']);
const SEAT_EVENT_SET: ReadonlySet<string> = new Set(ROOM_SEAT_EVENT_KINDS);
const PAUSE_REASONS: ReadonlySet<string> = new Set(['user', 'hidden', 'orientation', 'context_lost']);
const RETURN_SCREENS: ReadonlySet<string> = new Set(['lobby', 'character_select', 'stage_select']);
const LEAVE_REASONS: ReadonlySet<string> = new Set(['user', 'desync', 'error']);
const PEER_ROLES: ReadonlySet<string> = new Set(['host', 'guest']);

const HOST_ONLY_SET: ReadonlySet<string> = new Set(ROOM_HOST_ONLY_MESSAGE_TYPES);
const GUEST_ONLY_SET: ReadonlySet<string> = new Set(ROOM_GUEST_ONLY_MESSAGE_TYPES);
const LOCKSTEP_ONLY_SET: ReadonlySet<string> = new Set(ROOM_LOCKSTEP_MESSAGE_TYPES);
const INTERNAL_TYPES: ReadonlySet<string> = new Set(['room_hello', 'heartbeat', 'heartbeat_ack', 'leave']);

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

function isTeamId(v: unknown): v is TeamId {
  return v === 0 || v === 1;
}

function isButtonsValid(buttons: unknown): buttons is number {
  if (!isUint32(buttons) || (buttons & ~VALID_BUTTONS_MASK) !== 0) return false;
  const sourceCode = (buttons >>> 27) & 0x7;
  return sourceCode < INPUT_SOURCE_CODES.length;
}

function isMoveValid(move: unknown): move is readonly [number, number] {
  return (
    Array.isArray(move) &&
    move.length === 2 &&
    isIntInRange(move[0], -127, 127) &&
    isIntInRange(move[1], -127, 127)
  );
}

function isLockstepAllowed(ctx?: RoomProtocolContext): boolean {
  if (!ctx || ctx.syncMode !== 'lockstep') return false;
  if (ctx.phase !== undefined && ctx.phase !== null && ctx.phase !== 'battle') return false;
  return true;
}

function invalidMsg(detail: string): NetResult<never> {
  return err('protocol_invalid_message', undefined, detail);
}

function validateRosterSeat(raw: unknown, idx: number): NetResult<RoomRosterSeat> {
  if (!isPlainObject(raw)) {
    return invalidMsg(`room_roster.seats[${idx}] is not an object`);
  }
  if (!hasExactKeys(raw, ['occupied', 'connected', 'role', 'team', 'fighterId', 'locked'])) {
    return invalidMsg(`room_roster.seats[${idx}] key mismatch`);
  }
  const { occupied, connected, role, team, fighterId, locked } = raw;
  if (typeof occupied !== 'boolean' || typeof connected !== 'boolean' || typeof locked !== 'boolean') {
    return invalidMsg(`room_roster.seats[${idx}] boolean field invalid`);
  }
  if (typeof role !== 'string' || !ROOM_ROLE_SET.has(role)) {
    return invalidMsg(`room_roster.seats[${idx}].role invalid`);
  }
  if (team !== null && !isTeamId(team)) {
    return invalidMsg(`room_roster.seats[${idx}].team invalid`);
  }
  if (fighterId !== null && !isFighterId(fighterId)) {
    return invalidMsg(`room_roster.seats[${idx}].fighterId invalid`);
  }
  return ok({
    occupied,
    connected,
    role: role as RoomRole,
    team,
    fighterId,
    locked,
  });
}

function validateRoomMessageCore(
  parsed: unknown,
  from: PeerRole | 'any',
  ctx?: RoomProtocolContext,
): NetResult<RoomMessage> {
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
  if (from === 'host' && GUEST_ONLY_SET.has(type)) {
    return invalidMsg(`host is not allowed to send ${type}`);
  }
  if (LOCKSTEP_ONLY_SET.has(type) && !isLockstepAllowed(ctx)) {
    return invalidMsg(`${type} is only allowed during lockstep battle`);
  }

  switch (type) {
    case 'room_hello': {
      if (!hasExactKeys(parsed, ['type', 'protocol', 'role', 'build', 'seat'])) {
        return invalidMsg('room_hello key mismatch');
      }
      const { protocol, role, build, seat } = parsed;
      if (!isIntInRange(protocol, 1, Number.MAX_SAFE_INTEGER)) {
        return invalidMsg('room_hello.protocol out of range');
      }
      if (typeof role !== 'string' || !PEER_ROLES.has(role)) {
        return invalidMsg('room_hello.role invalid');
      }
      if (typeof build !== 'string' || build.length > 64) {
        return invalidMsg('room_hello.build invalid');
      }
      if (role === 'host') {
        if (!isIntInRange(seat, 1, 7)) {
          return invalidMsg('room_hello.seat from host must be 1..7');
        }
      } else {
        if (seat !== -1) {
          return invalidMsg('room_hello.seat from guest must be -1');
        }
      }
      return ok({
        type: 'room_hello',
        protocol,
        role: role as PeerRole,
        build,
        seat: seat as GuestSeatIndex | -1,
      });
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

    case 'room_roster': {
      if (!hasExactKeys(parsed, ['type', 'rev', 'phase', 'format', 'seats'])) {
        return invalidMsg('room_roster key mismatch');
      }
      const { rev, phase, format, seats } = parsed;
      if (!isUint32(rev)) return invalidMsg('room_roster.rev invalid');
      if (typeof phase !== 'string' || !ROOM_PHASE_SET.has(phase)) {
        return invalidMsg('room_roster.phase invalid');
      }
      if (typeof format !== 'string' || !BATTLE_FORMAT_SET.has(format)) {
        return invalidMsg('room_roster.format invalid');
      }
      if (!Array.isArray(seats) || seats.length !== MAX_ROOM_PLAYERS) {
        return invalidMsg('room_roster.seats must have 8 entries');
      }
      const validatedSeats: RoomRosterSeat[] = [];
      for (let i = 0; i < MAX_ROOM_PLAYERS; i++) {
        const res = validateRosterSeat(seats[i], i);
        if (!res.ok) return res;
        validatedSeats.push(res.value);
      }
      return ok({
        type: 'room_roster',
        rev,
        phase: phase as RoomPhase,
        format: format as BattleFormat,
        seats: validatedSeats as unknown as RoomRosterSeats,
      });
    }

    case 'room_set_role': {
      if (!hasExactKeys(parsed, ['type', 'role'])) {
        return invalidMsg('room_set_role key mismatch');
      }
      const { role } = parsed;
      if (typeof role !== 'string' || !ROOM_ROLE_SET.has(role)) {
        return invalidMsg('room_set_role.role invalid');
      }
      return ok({ type: 'room_set_role', role: role as RoomRole });
    }

    case 'room_set_team': {
      if (!hasExactKeys(parsed, ['type', 'team'])) {
        return invalidMsg('room_set_team key mismatch');
      }
      const { team } = parsed;
      if (!isTeamId(team)) {
        return invalidMsg('room_set_team.team invalid');
      }
      return ok({ type: 'room_set_team', team });
    }

    case 'room_select': {
      if (!hasExactKeys(parsed, ['type', 'fighterId', 'locked'])) {
        return invalidMsg('room_select key mismatch');
      }
      const { fighterId, locked } = parsed;
      if (!isFighterId(fighterId) || typeof locked !== 'boolean') {
        return invalidMsg('room_select field invalid');
      }
      return ok({ type: 'room_select', fighterId, locked });
    }

    case 'room_stage': {
      if (!hasExactKeys(parsed, ['type', 'stageId', 'confirmed'])) {
        return invalidMsg('room_stage key mismatch');
      }
      const { stageId, confirmed } = parsed;
      if (!isStageId(stageId) || typeof confirmed !== 'boolean') {
        return invalidMsg('room_stage field invalid');
      }
      return ok({ type: 'room_stage', stageId, confirmed });
    }

    case 'room_match_start': {
      if (
        !hasExactKeys(parsed, [
          'type',
          'matchId',
          'syncMode',
          'format',
          'fighters',
          'teams',
          'slotSeats',
          'stageId',
          'seed',
          'rules',
          'snapshotHz',
          'inputDelayFrames',
          'hashIntervalFrames',
        ])
      ) {
        return invalidMsg('room_match_start key mismatch');
      }
      const {
        matchId,
        syncMode,
        format,
        fighters,
        teams,
        slotSeats,
        stageId,
        seed,
        rules,
        snapshotHz,
        inputDelayFrames,
        hashIntervalFrames,
      } = parsed;

      if (!isUint32(matchId)) return invalidMsg('room_match_start.matchId invalid');
      if (typeof syncMode !== 'string' || !SYNC_MODE_SET.has(syncMode)) {
        return invalidMsg('room_match_start.syncMode invalid');
      }
      if (typeof format !== 'string' || !BATTLE_FORMAT_SET.has(format)) {
        return invalidMsg('room_match_start.format invalid');
      }
      if (!Array.isArray(fighters) || fighters.length < 2 || fighters.length > MAX_ROOM_PLAYERS) {
        return invalidMsg('room_match_start.fighters length out of range');
      }
      const cleanFighters: FighterId[] = [];
      for (let i = 0; i < fighters.length; i++) {
        if (!isFighterId(fighters[i])) {
          return invalidMsg(`room_match_start.fighters[${i}] invalid`);
        }
        cleanFighters.push(fighters[i] as FighterId);
      }

      let cleanTeams: [TeamId, TeamId, ...TeamId[]] | null = null;
      if (teams !== null) {
        if (!Array.isArray(teams) || teams.length !== cleanFighters.length) {
          return invalidMsg('room_match_start.teams length mismatch');
        }
        const tArr: TeamId[] = [];
        for (let i = 0; i < teams.length; i++) {
          if (!isTeamId(teams[i])) {
            return invalidMsg(`room_match_start.teams[${i}] invalid`);
          }
          tArr.push(teams[i] as TeamId);
        }
        cleanTeams = [tArr[0]!, tArr[1]!, ...tArr.slice(2)];
      }

      const lineupIssue = validateBattleLineup(format as BattleFormat, cleanFighters.length, cleanTeams);
      if (lineupIssue !== null) {
        return invalidMsg(`room_match_start lineup invalid: ${lineupIssue}`);
      }

      if (!Array.isArray(slotSeats) || slotSeats.length !== cleanFighters.length) {
        return invalidMsg('room_match_start.slotSeats length mismatch');
      }
      const cleanSeats: RoomSeatIndex[] = [];
      for (let i = 0; i < slotSeats.length; i++) {
        const s = slotSeats[i];
        if (!isIntInRange(s, 0, MAX_ROOM_PLAYERS - 1)) {
          return invalidMsg(`room_match_start.slotSeats[${i}] out of range`);
        }
        if (i > 0 && s <= cleanSeats[i - 1]!) {
          return invalidMsg('room_match_start.slotSeats must be strictly ascending');
        }
        cleanSeats.push(s as RoomSeatIndex);
      }

      if (syncMode === 'lockstep') {
        if (cleanFighters.length !== 2 || cleanSeats[0] !== ROOM_HOST_SEAT) {
          return invalidMsg('lockstep requires exactly 2 fighters including host seat 0');
        }
      }

      if (!isStageId(stageId)) return invalidMsg('room_match_start.stageId invalid');
      if (!isUint32(seed)) return invalidMsg('room_match_start.seed invalid');
      if (!isPlainObject(rules) || !hasExactKeys(rules, ['roundsToWin', 'roundTimeSeconds'])) {
        return invalidMsg('room_match_start.rules invalid');
      }
      if (!isIntInRange(rules.roundsToWin, 1, 5)) {
        return invalidMsg('room_match_start.rules.roundsToWin out of range');
      }
      if (!isIntInRange(rules.roundTimeSeconds, 30, 300)) {
        return invalidMsg('room_match_start.rules.roundTimeSeconds out of range');
      }
      if (!isIntInRange(snapshotHz, 20, 30)) {
        return invalidMsg('room_match_start.snapshotHz out of range');
      }
      if (!isIntInRange(inputDelayFrames, 1, 10)) {
        return invalidMsg('room_match_start.inputDelayFrames out of range');
      }
      if (!isIntInRange(hashIntervalFrames, 1, 600)) {
        return invalidMsg('room_match_start.hashIntervalFrames out of range');
      }

      return ok({
        type: 'room_match_start',
        matchId,
        syncMode: syncMode as RoomSyncMode,
        format: format as BattleFormat,
        fighters: [cleanFighters[0]!, cleanFighters[1]!, ...cleanFighters.slice(2)],
        teams: cleanTeams,
        slotSeats: [cleanSeats[0]!, cleanSeats[1]!, ...cleanSeats.slice(2)],
        stageId,
        seed,
        rules: {
          roundsToWin: rules.roundsToWin,
          roundTimeSeconds: rules.roundTimeSeconds,
        },
        snapshotHz,
        inputDelayFrames,
        hashIntervalFrames,
      });
    }

    case 'room_ready': {
      if (!hasExactKeys(parsed, ['type', 'matchId'])) {
        return invalidMsg('room_ready key mismatch');
      }
      if (!isUint32(parsed.matchId)) return invalidMsg('room_ready.matchId invalid');
      return ok({ type: 'room_ready', matchId: parsed.matchId });
    }

    case 'room_go': {
      if (!hasExactKeys(parsed, ['type', 'matchId'])) {
        return invalidMsg('room_go key mismatch');
      }
      if (!isUint32(parsed.matchId)) return invalidMsg('room_go.matchId invalid');
      return ok({ type: 'room_go', matchId: parsed.matchId });
    }

    case 'room_input': {
      if (!hasExactKeys(parsed, ['type', 'matchId', 'seq', 'move', 'buttons', 'viewYaw', 'target', 'select'])) {
        return invalidMsg('room_input key mismatch');
      }
      const { matchId, seq, move, buttons, viewYaw, target, select } = parsed;
      if (!isUint32(matchId)) return invalidMsg('room_input.matchId invalid');
      if (!isUint32(seq)) return invalidMsg('room_input.seq invalid');
      if (!isMoveValid(move)) return invalidMsg('room_input.move invalid');
      if (!isButtonsValid(buttons)) return invalidMsg('room_input.buttons invalid');
      if (!isIntInRange(viewYaw, 0, VIEW_YAW_STEPS - 1)) {
        return invalidMsg('room_input.viewYaw out of range');
      }
      if (target !== 0 && target !== 1 && target !== 2) {
        return invalidMsg('room_input.target invalid');
      }
      if (!isIntInRange(select, -1, MAX_ROOM_PLAYERS - 1)) {
        return invalidMsg('room_input.select out of range');
      }
      return ok({
        type: 'room_input',
        matchId,
        seq,
        move: [move[0], move[1]],
        buttons,
        viewYaw,
        target,
        select: select as FighterSlot | -1,
      });
    }

    case 'room_snapshot': {
      if (!hasExactKeys(parsed, ['type', 'matchId', 'seq', 'data'])) {
        return invalidMsg('room_snapshot key mismatch');
      }
      const { matchId, seq, data } = parsed;
      if (!isUint32(matchId)) return invalidMsg('room_snapshot.matchId invalid');
      if (!isUint32(seq)) return invalidMsg('room_snapshot.seq invalid');
      if (typeof data !== 'string' || data.length === 0 || data.length > ROOM_MAX_MESSAGE_CHARS) {
        return invalidMsg('room_snapshot.data invalid');
      }
      return ok({ type: 'room_snapshot', matchId, seq, data });
    }

    case 'room_pause': {
      if (!hasExactKeys(parsed, ['type', 'paused', 'reason'])) {
        return invalidMsg('room_pause key mismatch');
      }
      const { paused, reason } = parsed;
      if (typeof paused !== 'boolean') return invalidMsg('room_pause.paused invalid');
      if (typeof reason !== 'string' || !PAUSE_REASONS.has(reason)) {
        return invalidMsg('room_pause.reason invalid');
      }
      return ok({ type: 'room_pause', paused, reason: reason as PauseReason });
    }

    case 'room_seat_event': {
      if (!hasExactKeys(parsed, ['type', 'seat', 'event'])) {
        return invalidMsg('room_seat_event key mismatch');
      }
      const { seat, event } = parsed;
      if (!isIntInRange(seat, 0, MAX_ROOM_PLAYERS - 1)) {
        return invalidMsg('room_seat_event.seat out of range');
      }
      if (typeof event !== 'string' || !SEAT_EVENT_SET.has(event)) {
        return invalidMsg('room_seat_event.event invalid');
      }
      return ok({
        type: 'room_seat_event',
        seat: seat as RoomSeatIndex,
        event: event as RoomSeatEventKind,
      });
    }

    case 'room_return_to': {
      if (!hasExactKeys(parsed, ['type', 'screen'])) {
        return invalidMsg('room_return_to key mismatch');
      }
      const { screen } = parsed;
      if (typeof screen !== 'string' || !RETURN_SCREENS.has(screen)) {
        return invalidMsg('room_return_to.screen invalid');
      }
      return ok({ type: 'room_return_to', screen: screen as ReturnScreen });
    }

    case 'input_frame': {
      if (!hasExactKeys(parsed, ['type', 'matchId', 'frame', 'move', 'buttons', 'viewYaw'])) {
        return invalidMsg('input_frame key mismatch');
      }
      const { matchId, frame, move, buttons, viewYaw } = parsed;
      if (!isUint32(matchId)) return invalidMsg('input_frame.matchId invalid');
      if (!isIntInRange(frame, 1, MAX_FRAME)) return invalidMsg('input_frame.frame out of range');
      if (!isMoveValid(move)) return invalidMsg('input_frame.move invalid');
      if (!isButtonsValid(buttons)) return invalidMsg('input_frame.buttons invalid');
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

    default:
      return invalidMsg(`unknown room message type: ${type}`);
  }
}

/** 驗證已解析物件並依發送角色與同步模式檢查權限。 */
export function validateRoomMessage(
  parsed: unknown,
  from: PeerRole,
  ctx?: RoomProtocolContext,
): NetResult<RoomMessage> {
  return validateRoomMessageCore(parsed, from, ctx);
}

/** 驗證送出端應用層房間訊息（禁止發送內部訊息，強制檢查方向與 lockstep 狀態）。 */
export function validateOutgoingRoomMessage(
  msg: unknown,
  from: PeerRole,
  ctx?: RoomProtocolContext,
): NetResult<RoomAppMessage> {
  if (!isPlainObject(msg) || typeof msg.type !== 'string') {
    return invalidMsg('outgoing room message is not a valid object');
  }
  if (INTERNAL_TYPES.has(msg.type)) {
    return invalidMsg(`internal message type ${msg.type} cannot be sent via room send`);
  }
  const validated = validateRoomMessageCore(msg, from, ctx);
  if (!validated.ok) return validated;
  return ok(validated.value as RoomAppMessage);
}

/** 將房間訊息序列化為 JSON 字串；驗證失敗或超出 ROOM_MAX_MESSAGE_CHARS 時拋出 NetError。 */
export function encodeRoomMessage(msg: RoomMessage): string {
  const checked = validateRoomMessageCore(msg, 'any', { syncMode: 'lockstep', phase: 'battle' });
  if (!checked.ok) {
    throw checked.error;
  }
  const serialized = JSON.stringify(checked.value);
  if (serialized.length > ROOM_MAX_MESSAGE_CHARS) {
    throw new NetError(
      'protocol_invalid_message',
      undefined,
      `encoded room message exceeds ${ROOM_MAX_MESSAGE_CHARS} chars`,
    );
  }
  return serialized;
}

/** 嚴格解碼並驗證來自遠端之房間訊息原始字串。 */
export function decodeRoomMessage(
  raw: unknown,
  from: PeerRole,
  ctx?: RoomProtocolContext,
): NetResult<RoomMessage> {
  if (typeof raw !== 'string') {
    return invalidMsg('raw payload is not a string');
  }
  if (raw.length === 0 || raw.length > ROOM_MAX_MESSAGE_CHARS) {
    return invalidMsg(`raw payload length ${raw.length} out of range`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return invalidMsg('malformed JSON');
  }
  return validateRoomMessageCore(parsed, from, ctx);
}
