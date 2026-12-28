/**
 * 2–8 人房主權威狀態快照壓縮二進位編解碼（docs/lan-8p-spec.md §4.6）。
 * 使用 DataView 小端序二進位與既有 encoding.ts Base64url 轉換；零例外解碼失敗回傳 snapshot_invalid。
 */

import {
  ACTION_STATES,
  ATTACK_ACTION_STATES,
  FIGHTER_IDS,
  FIGHTER_MECHANIC_KINDS,
  GROUND_ZONE_KINDS,
  MAX_BATTLE_FIGHTERS,
  MIN_BATTLE_FIGHTERS,
  PROJECTILE_KINDS,
  STATUS_EFFECT_KINDS,
  isAttackAction,
  isLoopingAction,
  moveIdOf,
} from '../types/combat';
import type {
  ActionState,
  AttackActionState,
  CombatEventType,
  DeepReadonly,
  EliminationInfo,
  EliminationReason,
  FighterId,
  FighterMechanicKind,
  FighterSlot,
  GroundZoneKind,
  GroundZoneState,
  HitReaction,
  HitSource,
  ImpactFeedback,
  ImpactStrength,
  MatchPhase,
  MoveId,
  MovePhase,
  MultiCombatEvent,
  MultiFighterState,
  MultiMatchConfig,
  MultiMatchState,
  ProjectileKind,
  ProjectileState,
  RoundEndReason,
  RoundResult,
  StatusEffectKind,
  StatusEffectState,
  TeamId,
  Vec3,
} from '../types/combat';
import { decodeBase64Url, encodeBase64Url } from './encoding';
import { NetError, err, ok } from './errors';
import type { NetResult } from './errors';
import { dequantizeViewYaw, quantizeViewYaw } from './quantize';
import { ROOM_MAX_MESSAGE_CHARS } from './roomProtocol';

export const SNAPSHOT_VERSION = 1;
/** 預留 room_snapshot JSON 外殼位元組後的預設 data 字串上限（≤ ROOM_MAX_MESSAGE_CHARS）。 */
export const DEFAULT_SNAPSHOT_MAX_DATA_CHARS = ROOM_MAX_MESSAGE_CHARS - 128;

const NULL_U8 = 255;
const UNDEF_U8 = 254;

const POS_SCALE = 1000; // 1 mm
const VEL_SCALE = 256; // 1/256 m/s
const DIR_SCALE = 4096; // 1/4096 單位向量精度
const HP_SCALE = 16; // 1/16
const METER_SCALE = 256; // 1/256
const MECHANIC_SCALE = 64; // 1/64
const MAG_SCALE = 1000; // 1/1000
const TIME_SCALE = 1000; // 1/1000
const RADIUS_SCALE = 1000; // 1 mm

const MATCH_PHASES: readonly MatchPhase[] = [
  'round_intro',
  'fighting',
  'ko',
  'round_end',
  'match_end',
];
const MOVE_PHASES: readonly MovePhase[] = ['none', 'startup', 'active', 'recovery'];
const ELIMINATION_REASONS: readonly EliminationReason[] = ['ko', 'disconnect'];
const HIT_SOURCES: readonly HitSource[] = ['melee', 'projectile', 'zone'];
const HIT_REACTIONS: readonly HitReaction[] = ['hit_light', 'hit_heavy', 'knockdown', 'launch'];
const IMPACT_STRENGTHS: readonly ImpactStrength[] = ['light', 'heavy', 'ultimate'];
const PROJECTILE_END_REASONS = ['hit', 'guarded', 'expired', 'boundary'] as const;
const MECHANIC_CHANGES = ['full', 'depleted', 'activated', 'deactivated'] as const;
const ROUND_END_REASONS: readonly RoundEndReason[] = ['ko', 'double_ko', 'timeout'];
const TARGET_CHANGE_REASONS = ['auto', 'manual'] as const;

const EVENT_TYPES: readonly CombatEventType[] = [
  'move_start',
  'attack_active',
  'hit',
  'guard',
  'guard_break',
  'super_armor_absorb',
  'knockdown',
  'wakeup',
  'dash',
  'jump',
  'land',
  'boundary_impact',
  'projectile_spawn',
  'projectile_end',
  'zone_spawn',
  'zone_end',
  'status_applied',
  'status_ended',
  'mechanic',
  'meter_full',
  'ultimate_start',
  'round_start',
  'round_fight',
  'ko',
  'time_up',
  'slow_motion',
  'round_end',
  'match_end',
  'eliminated',
  'target_changed',
];

function makeIndexMap<T extends string>(items: readonly T[]): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    map.set(items[i]!, i);
  }
  return map;
}

const MATCH_PHASE_IDX = makeIndexMap(MATCH_PHASES);
const ACTION_STATE_IDX = makeIndexMap(ACTION_STATES);
const ATTACK_ACTION_IDX = makeIndexMap(ATTACK_ACTION_STATES);
const FIGHTER_ID_IDX = makeIndexMap(FIGHTER_IDS);
const MOVE_PHASE_IDX = makeIndexMap(MOVE_PHASES);
const MECHANIC_KIND_IDX = makeIndexMap(FIGHTER_MECHANIC_KINDS);
const STATUS_KIND_IDX = makeIndexMap(STATUS_EFFECT_KINDS);
const ZONE_KIND_IDX = makeIndexMap(GROUND_ZONE_KINDS);
const PROJ_KIND_IDX = makeIndexMap(PROJECTILE_KINDS);
const ELIM_REASON_IDX = makeIndexMap(ELIMINATION_REASONS);
const HIT_SOURCE_IDX = makeIndexMap(HIT_SOURCES);
const HIT_REACTION_IDX = makeIndexMap(HIT_REACTIONS);
const IMPACT_STRENGTH_IDX = makeIndexMap(IMPACT_STRENGTHS);
const PROJ_END_REASON_IDX = makeIndexMap(PROJECTILE_END_REASONS);
const MECHANIC_CHANGE_IDX = makeIndexMap(MECHANIC_CHANGES);
const ROUND_END_REASON_IDX = makeIndexMap(ROUND_END_REASONS);
const TARGET_CHANGE_REASON_IDX = makeIndexMap(TARGET_CHANGE_REASONS);
const EVENT_TYPE_IDX = makeIndexMap(EVENT_TYPES);

// 編譯期守衛：確認 EVENT_TYPES 涵蓋全部 CombatEventType
const _EVENT_EXHAUSTIVE_GUARD: Record<CombatEventType, true> = {
  move_start: true,
  attack_active: true,
  hit: true,
  guard: true,
  guard_break: true,
  super_armor_absorb: true,
  knockdown: true,
  wakeup: true,
  dash: true,
  jump: true,
  land: true,
  boundary_impact: true,
  projectile_spawn: true,
  projectile_end: true,
  zone_spawn: true,
  zone_end: true,
  status_applied: true,
  status_ended: true,
  mechanic: true,
  meter_full: true,
  ultimate_start: true,
  round_start: true,
  round_fight: true,
  ko: true,
  time_up: true,
  slow_motion: true,
  round_end: true,
  match_end: true,
  eliminated: true,
  target_changed: true,
};
void _EVENT_EXHAUSTIVE_GUARD;

function clampInt(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return 0;
  const r = Math.round(v);
  if (r <= min) return min;
  if (r >= max) return max;
  return r === 0 ? 0 : r;
}

function quantizeI16(value: number, scale: number): number {
  return clampInt(value * scale, -32768, 32767);
}

function quantizeU16(value: number, scale: number): number {
  return clampInt(value * scale, 0, 65535);
}

function quantizeU8(value: number): number {
  return clampInt(value, 0, 255);
}

function quantizeU32(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 0xffffffff) return 0xffffffff;
  return Math.round(value) >>> 0;
}

function encodeMoveIdByte(moveId: MoveId | null): number {
  if (moveId === null) return NULL_U8;
  const sep = moveId.indexOf(':');
  if (sep <= 0) return NULL_U8;
  const fIdx = FIGHTER_ID_IDX.get(moveId.slice(0, sep));
  const aIdx = ATTACK_ACTION_IDX.get(moveId.slice(sep + 1));
  if (fIdx === undefined || aIdx === undefined) return NULL_U8;
  return (fIdx << 3) | aIdx;
}

function decodeMoveIdByte(code: number): { readonly ok: true; readonly value: MoveId | null } | { readonly ok: false } {
  if (code === NULL_U8) return { ok: true, value: null };
  const fIdx = code >>> 3;
  const aIdx = code & 0x7;
  const fighterId = FIGHTER_IDS[fIdx];
  const attack = ATTACK_ACTION_STATES[aIdx];
  if (fighterId === undefined || attack === undefined) return { ok: false };
  return { ok: true, value: moveIdOf(fighterId as FighterId, attack as AttackActionState) };
}

// ---------------------------------------------------------------------------
// Little-Endian ByteWriter / ByteReader
// ---------------------------------------------------------------------------

class ByteWriter {
  private buf: Uint8Array;
  private view: DataView;
  offset = 0;

  constructor(initialCapacity = 2048) {
    this.buf = new Uint8Array(initialCapacity);
    this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
  }

  private ensure(extra: number): void {
    const needed = this.offset + extra;
    if (needed <= this.buf.length) return;
    let nextCap = this.buf.length * 2;
    while (nextCap < needed) nextCap *= 2;
    const next = new Uint8Array(nextCap);
    next.set(this.buf.subarray(0, this.offset));
    this.buf = next;
    this.view = new DataView(this.buf.buffer, this.buf.byteOffset, this.buf.byteLength);
  }

  writeU8(v: number): void {
    this.ensure(1);
    this.view.setUint8(this.offset, v & 0xff);
    this.offset += 1;
  }

  writeU16(v: number): void {
    this.ensure(2);
    this.view.setUint16(this.offset, v & 0xffff, true);
    this.offset += 2;
  }

  writeI16(v: number): void {
    this.ensure(2);
    this.view.setInt16(this.offset, v, true);
    this.offset += 2;
  }

  writeU32(v: number): void {
    this.ensure(4);
    this.view.setUint32(this.offset, v >>> 0, true);
    this.offset += 4;
  }

  patchU16(at: number, v: number): void {
    this.view.setUint16(at, v & 0xffff, true);
  }

  writeVec3(v: DeepReadonly<Vec3>, scale: number): void {
    this.ensure(6);
    this.view.setInt16(this.offset, quantizeI16(v.x, scale), true);
    this.view.setInt16(this.offset + 2, quantizeI16(v.y, scale), true);
    this.view.setInt16(this.offset + 4, quantizeI16(v.z, scale), true);
    this.offset += 6;
  }

  writeBytes(src: Uint8Array): void {
    this.ensure(src.length);
    this.buf.set(src, this.offset);
    this.offset += src.length;
  }

  toUint8Array(): Uint8Array {
    return this.buf.subarray(0, this.offset);
  }
}

class ByteReader {
  private readonly view: DataView;
  private readonly len: number;
  offset = 0;

  constructor(bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.len = bytes.length;
  }

  get remaining(): number {
    return this.len - this.offset;
  }

  readU8(): number | null {
    if (this.offset + 1 > this.len) return null;
    const v = this.view.getUint8(this.offset);
    this.offset += 1;
    return v;
  }

  readU16(): number | null {
    if (this.offset + 2 > this.len) return null;
    const v = this.view.getUint16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readI16(): number | null {
    if (this.offset + 2 > this.len) return null;
    const v = this.view.getInt16(this.offset, true);
    this.offset += 2;
    return v;
  }

  readU32(): number | null {
    if (this.offset + 4 > this.len) return null;
    const v = this.view.getUint32(this.offset, true);
    this.offset += 4;
    return v;
  }

  readVec3(scale: number): Vec3 | null {
    if (this.offset + 6 > this.len) return null;
    const x = this.view.getInt16(this.offset, true) / scale;
    const y = this.view.getInt16(this.offset + 2, true) / scale;
    const z = this.view.getInt16(this.offset + 4, true) / scale;
    this.offset += 6;
    return { x, y, z };
  }
}

// ---------------------------------------------------------------------------
// ImpactFeedback 編解碼
// ---------------------------------------------------------------------------

function writeImpactFeedback(w: ByteWriter, fb: DeepReadonly<ImpactFeedback>): void {
  const sIdx = IMPACT_STRENGTH_IDX.get(fb.strength) ?? 0;
  const hasShake = fb.shake !== null ? 1 : 0;
  w.writeU8((hasShake << 2) | sIdx);
  w.writeU16(quantizeU16(fb.hitstopFrames, 1));
  if (fb.shake !== null) {
    w.writeU16(quantizeU16(fb.shake.amplitude, POS_SCALE));
    w.writeU16(quantizeU16(fb.shake.durationFrames, 1));
  }
}

function readImpactFeedback(r: ByteReader): ImpactFeedback | null {
  const header = r.readU8();
  if (header === null) return null;
  if ((header & ~0x07) !== 0) return null;
  const strength = IMPACT_STRENGTHS[header & 0x03];
  if (strength === undefined) return null;
  const hasShake = (header & 0x04) !== 0;
  const hitstopFrames = r.readU16();
  if (hitstopFrames === null) return null;
  if (!hasShake) {
    return { strength, hitstopFrames, shake: null };
  }
  const ampRaw = r.readU16();
  const dur = r.readU16();
  if (ampRaw === null || dur === null) return null;
  return {
    strength,
    hitstopFrames,
    shake: { amplitude: ampRaw / POS_SCALE, durationFrames: dur },
  };
}

// ---------------------------------------------------------------------------
// 單筆事件編解碼（涵蓋全部 30 種 CombatEvent）
// ---------------------------------------------------------------------------

function writeEvent(w: ByteWriter, ev: DeepReadonly<MultiCombatEvent>): void {
  const typeIdx = EVENT_TYPE_IDX.get(ev.type);
  if (typeIdx === undefined) {
    throw new NetError('snapshot_invalid', undefined, `unknown event type: ${String((ev as { type?: unknown }).type)}`);
  }
  w.writeU8(typeIdx);
  w.writeU32(quantizeU32(ev.tick));

  switch (ev.type) {
    case 'move_start':
      w.writeU8(ev.slot);
      w.writeU8(encodeMoveIdByte(ev.moveId));
      break;

    case 'attack_active':
      w.writeU8(ev.slot);
      w.writeU8(encodeMoveIdByte(ev.moveId));
      w.writeVec3(ev.position, POS_SCALE);
      break;

    case 'hit': {
      w.writeU8(ev.attacker);
      w.writeU8(ev.defender);
      w.writeU8(encodeMoveIdByte(ev.moveId));
      const srcIdx = HIT_SOURCE_IDX.get(ev.source) ?? 0;
      const reactIdx = HIT_REACTION_IDX.get(ev.reaction) ?? 0;
      const packed = (ev.counter ? 0x20 : 0) | ((reactIdx & 0x07) << 2) | (srcIdx & 0x03);
      w.writeU8(packed);
      w.writeVec3(ev.position, POS_SCALE);
      w.writeVec3(ev.direction, DIR_SCALE);
      w.writeU16(quantizeU16(ev.damage, HP_SCALE));
      w.writeU16(quantizeU16(ev.comboCount, 1));
      writeImpactFeedback(w, ev.feedback);
      break;
    }

    case 'guard':
      w.writeU8(ev.attacker);
      w.writeU8(ev.defender);
      w.writeU8(encodeMoveIdByte(ev.moveId));
      w.writeVec3(ev.position, POS_SCALE);
      w.writeU16(quantizeU16(ev.guardDamage, HP_SCALE));
      w.writeU16(quantizeU16(ev.chipDamage, HP_SCALE));
      writeImpactFeedback(w, ev.feedback);
      break;

    case 'guard_break':
      w.writeU8(ev.slot);
      w.writeVec3(ev.position, POS_SCALE);
      writeImpactFeedback(w, ev.feedback);
      break;

    case 'super_armor_absorb':
      w.writeU8(ev.slot);
      w.writeVec3(ev.position, POS_SCALE);
      w.writeU16(quantizeU16(ev.damage, HP_SCALE));
      break;

    case 'knockdown':
      w.writeU8(ev.slot);
      w.writeVec3(ev.position, POS_SCALE);
      break;

    case 'wakeup':
      w.writeU8(ev.slot);
      w.writeU16(quantizeU16(ev.invulnerableFrames, 1));
      break;

    case 'dash':
      w.writeU8(ev.slot);
      w.writeVec3(ev.position, POS_SCALE);
      w.writeVec3(ev.direction, DIR_SCALE);
      break;

    case 'jump':
      w.writeU8(ev.slot);
      w.writeVec3(ev.position, POS_SCALE);
      break;

    case 'land':
      w.writeU8(ev.slot);
      w.writeVec3(ev.position, POS_SCALE);
      w.writeU8(ev.hard ? 1 : 0);
      break;

    case 'boundary_impact':
      w.writeU8(ev.slot);
      w.writeVec3(ev.position, POS_SCALE);
      w.writeVec3(ev.normal, DIR_SCALE);
      writeImpactFeedback(w, ev.feedback);
      break;

    case 'projectile_spawn':
      w.writeU32(quantizeU32(ev.projectileId));
      w.writeU8(ev.owner);
      w.writeU8(PROJ_KIND_IDX.get(ev.kind) ?? 0);
      w.writeVec3(ev.position, POS_SCALE);
      w.writeVec3(ev.direction, DIR_SCALE);
      break;

    case 'projectile_end':
      w.writeU32(quantizeU32(ev.projectileId));
      w.writeU8(ev.owner);
      w.writeU8(PROJ_KIND_IDX.get(ev.kind) ?? 0);
      w.writeVec3(ev.position, POS_SCALE);
      w.writeU8(PROJ_END_REASON_IDX.get(ev.reason) ?? 0);
      break;

    case 'zone_spawn':
      w.writeU32(quantizeU32(ev.zoneId));
      w.writeU8(ev.owner);
      w.writeU8(ZONE_KIND_IDX.get(ev.kind) ?? 0);
      w.writeVec3(ev.position, POS_SCALE);
      w.writeU16(quantizeU16(ev.radius, RADIUS_SCALE));
      w.writeU16(quantizeU16(ev.durationFrames, 1));
      break;

    case 'zone_end':
      w.writeU32(quantizeU32(ev.zoneId));
      w.writeU8(ev.owner);
      w.writeU8(ZONE_KIND_IDX.get(ev.kind) ?? 0);
      break;

    case 'status_applied':
      w.writeU8(ev.slot);
      w.writeU8(STATUS_KIND_IDX.get(ev.status) ?? 0);
      w.writeU16(quantizeU16(ev.durationFrames, 1));
      w.writeU8(ev.source);
      break;

    case 'status_ended':
      w.writeU8(ev.slot);
      w.writeU8(STATUS_KIND_IDX.get(ev.status) ?? 0);
      break;

    case 'mechanic':
      w.writeU8(ev.slot);
      w.writeU8(MECHANIC_KIND_IDX.get(ev.mechanic) ?? 0);
      w.writeU8(MECHANIC_CHANGE_IDX.get(ev.change) ?? 0);
      break;

    case 'meter_full':
      w.writeU8(ev.slot);
      break;

    case 'ultimate_start':
      w.writeU8(ev.slot);
      w.writeU8(encodeMoveIdByte(ev.moveId));
      w.writeU16(quantizeU16(ev.cinematicFrames, 1));
      break;

    case 'round_start':
      w.writeU8(quantizeU8(ev.round));
      break;

    case 'round_fight':
      w.writeU8(quantizeU8(ev.round));
      break;

    case 'ko':
      w.writeU8(quantizeU8(ev.round));
      w.writeU8(ev.winner === null ? NULL_U8 : ev.winner);
      w.writeU8(ev.loser === null ? NULL_U8 : ev.loser);
      w.writeVec3(ev.position, POS_SCALE);
      w.writeU8(ev.winnerTeam === undefined ? UNDEF_U8 : ev.winnerTeam === null ? NULL_U8 : ev.winnerTeam);
      break;

    case 'time_up':
      w.writeU8(quantizeU8(ev.round));
      break;

    case 'slow_motion':
      w.writeU16(quantizeU16(ev.timeScale, TIME_SCALE));
      w.writeU16(quantizeU16(ev.durationFrames, 1));
      break;

    case 'round_end': {
      const res = ev.result;
      const count = res.remainingHp.length;
      w.writeU8(quantizeU8(res.round));
      w.writeU8(res.winner === null ? NULL_U8 : res.winner);
      w.writeU8(ROUND_END_REASON_IDX.get(res.reason) ?? 0);
      w.writeU8(count);
      for (let i = 0; i < count; i++) {
        w.writeU16(quantizeU16(res.remainingHp[i]!, HP_SCALE));
      }
      const hasPlacements = res.placements !== undefined ? 1 : 0;
      const hasWinnerTeam = res.winnerTeam !== undefined ? 2 : 0;
      w.writeU8(hasPlacements | hasWinnerTeam);
      if (res.placements !== undefined) {
        for (let i = 0; i < count; i++) {
          w.writeU8(quantizeU8(res.placements[i]!));
        }
      }
      if (res.winnerTeam !== undefined) {
        w.writeU8(res.winnerTeam === null ? NULL_U8 : res.winnerTeam);
      }
      break;
    }

    case 'match_end': {
      const count = ev.roundWins.length;
      w.writeU8(ev.winner === null ? NULL_U8 : ev.winner);
      w.writeU8(count);
      for (let i = 0; i < count; i++) {
        w.writeU8(quantizeU8(ev.roundWins[i]!));
      }
      const hasPlacements = ev.placements !== undefined ? 1 : 0;
      const hasWinnerTeam = ev.winnerTeam !== undefined ? 2 : 0;
      w.writeU8(hasPlacements | hasWinnerTeam);
      if (ev.placements !== undefined) {
        for (let i = 0; i < count; i++) {
          w.writeU8(quantizeU8(ev.placements[i]!));
        }
      }
      if (ev.winnerTeam !== undefined) {
        w.writeU8(ev.winnerTeam === null ? NULL_U8 : ev.winnerTeam);
      }
      break;
    }

    case 'eliminated':
      w.writeU8(ev.slot);
      w.writeU8(ELIM_REASON_IDX.get(ev.reason) ?? 0);
      w.writeU8(quantizeU8(ev.placement));
      w.writeU8(ev.by === null ? NULL_U8 : ev.by);
      w.writeVec3(ev.position, POS_SCALE);
      break;

    case 'target_changed':
      w.writeU8(ev.slot);
      w.writeU8(ev.target === null ? NULL_U8 : ev.target);
      w.writeU8(TARGET_CHANGE_REASON_IDX.get(ev.reason) ?? 0);
      break;

    default: {
      const _exhaustive: never = ev;
      throw new NetError('snapshot_invalid', undefined, `unhandled event ${String(_exhaustive)}`);
    }
  }
}

function readSlot(r: ByteReader, fighterCount: number): FighterSlot | null {
  const v = r.readU8();
  if (v === null || v >= fighterCount) return null;
  return v as FighterSlot;
}

function readNullableSlot(
  r: ByteReader,
  fighterCount: number,
): { readonly ok: true; readonly value: FighterSlot | null } | { readonly ok: false } {
  const v = r.readU8();
  if (v === null) return { ok: false };
  if (v === NULL_U8) return { ok: true, value: null };
  if (v >= fighterCount) return { ok: false };
  return { ok: true, value: v as FighterSlot };
}

function readNullableTeam(
  r: ByteReader,
): { readonly ok: true; readonly value: TeamId | null } | { readonly ok: false } {
  const v = r.readU8();
  if (v === null) return { ok: false };
  if (v === NULL_U8) return { ok: true, value: null };
  if (v === 0 || v === 1) return { ok: true, value: v };
  return { ok: false };
}

function readOptionalTeam(
  r: ByteReader,
): { readonly ok: true; readonly value: TeamId | null | undefined } | { readonly ok: false } {
  const v = r.readU8();
  if (v === null) return { ok: false };
  if (v === UNDEF_U8) return { ok: true, value: undefined };
  if (v === NULL_U8) return { ok: true, value: null };
  if (v === 0 || v === 1) return { ok: true, value: v };
  return { ok: false };
}

function readEvent(r: ByteReader, fighterCount: number): MultiCombatEvent | null {
  const typeIdx = r.readU8();
  if (typeIdx === null) return null;
  const type = EVENT_TYPES[typeIdx];
  if (type === undefined) return null;
  const tick = r.readU32();
  if (tick === null) return null;

  switch (type) {
    case 'move_start': {
      const slot = readSlot(r, fighterCount);
      const moveByte = r.readU8();
      if (slot === null || moveByte === null) return null;
      const mv = decodeMoveIdByte(moveByte);
      if (!mv.ok || mv.value === null) return null;
      return { type: 'move_start', tick, slot, moveId: mv.value };
    }

    case 'attack_active': {
      const slot = readSlot(r, fighterCount);
      const moveByte = r.readU8();
      const position = r.readVec3(POS_SCALE);
      if (slot === null || moveByte === null || position === null) return null;
      const mv = decodeMoveIdByte(moveByte);
      if (!mv.ok || mv.value === null) return null;
      return { type: 'attack_active', tick, slot, moveId: mv.value, position };
    }

    case 'hit': {
      const attacker = readSlot(r, fighterCount);
      const defender = readSlot(r, fighterCount);
      const moveByte = r.readU8();
      const packed = r.readU8();
      const position = r.readVec3(POS_SCALE);
      const direction = r.readVec3(DIR_SCALE);
      const dmgRaw = r.readU16();
      const comboCount = r.readU16();
      const feedback = readImpactFeedback(r);
      if (
        attacker === null ||
        defender === null ||
        moveByte === null ||
        packed === null ||
        position === null ||
        direction === null ||
        dmgRaw === null ||
        comboCount === null ||
        feedback === null
      ) {
        return null;
      }
      if ((packed & ~0x3f) !== 0) return null;
      const mv = decodeMoveIdByte(moveByte);
      const source = HIT_SOURCES[packed & 0x03];
      const reaction = HIT_REACTIONS[(packed >>> 2) & 0x07];
      if (!mv.ok || source === undefined || reaction === undefined) return null;
      return {
        type: 'hit',
        tick,
        attacker,
        defender,
        moveId: mv.value,
        source,
        position,
        direction,
        damage: dmgRaw / HP_SCALE,
        counter: (packed & 0x20) !== 0,
        comboCount,
        reaction,
        feedback,
      };
    }

    case 'guard': {
      const attacker = readSlot(r, fighterCount);
      const defender = readSlot(r, fighterCount);
      const moveByte = r.readU8();
      const position = r.readVec3(POS_SCALE);
      const guardRaw = r.readU16();
      const chipRaw = r.readU16();
      const feedback = readImpactFeedback(r);
      if (
        attacker === null ||
        defender === null ||
        moveByte === null ||
        position === null ||
        guardRaw === null ||
        chipRaw === null ||
        feedback === null
      ) {
        return null;
      }
      const mv = decodeMoveIdByte(moveByte);
      if (!mv.ok) return null;
      return {
        type: 'guard',
        tick,
        attacker,
        defender,
        moveId: mv.value,
        position,
        guardDamage: guardRaw / HP_SCALE,
        chipDamage: chipRaw / HP_SCALE,
        feedback,
      };
    }

    case 'guard_break': {
      const slot = readSlot(r, fighterCount);
      const position = r.readVec3(POS_SCALE);
      const feedback = readImpactFeedback(r);
      if (slot === null || position === null || feedback === null) return null;
      return { type: 'guard_break', tick, slot, position, feedback };
    }

    case 'super_armor_absorb': {
      const slot = readSlot(r, fighterCount);
      const position = r.readVec3(POS_SCALE);
      const dmgRaw = r.readU16();
      if (slot === null || position === null || dmgRaw === null) return null;
      return { type: 'super_armor_absorb', tick, slot, position, damage: dmgRaw / HP_SCALE };
    }

    case 'knockdown': {
      const slot = readSlot(r, fighterCount);
      const position = r.readVec3(POS_SCALE);
      if (slot === null || position === null) return null;
      return { type: 'knockdown', tick, slot, position };
    }

    case 'wakeup': {
      const slot = readSlot(r, fighterCount);
      const invulnerableFrames = r.readU16();
      if (slot === null || invulnerableFrames === null) return null;
      return { type: 'wakeup', tick, slot, invulnerableFrames };
    }

    case 'dash': {
      const slot = readSlot(r, fighterCount);
      const position = r.readVec3(POS_SCALE);
      const direction = r.readVec3(DIR_SCALE);
      if (slot === null || position === null || direction === null) return null;
      return { type: 'dash', tick, slot, position, direction };
    }

    case 'jump': {
      const slot = readSlot(r, fighterCount);
      const position = r.readVec3(POS_SCALE);
      if (slot === null || position === null) return null;
      return { type: 'jump', tick, slot, position };
    }

    case 'land': {
      const slot = readSlot(r, fighterCount);
      const position = r.readVec3(POS_SCALE);
      const hardByte = r.readU8();
      if (slot === null || position === null || hardByte === null || (hardByte !== 0 && hardByte !== 1)) {
        return null;
      }
      return { type: 'land', tick, slot, position, hard: hardByte === 1 };
    }

    case 'boundary_impact': {
      const slot = readSlot(r, fighterCount);
      const position = r.readVec3(POS_SCALE);
      const normal = r.readVec3(DIR_SCALE);
      const feedback = readImpactFeedback(r);
      if (slot === null || position === null || normal === null || feedback === null) return null;
      return { type: 'boundary_impact', tick, slot, position, normal, feedback };
    }

    case 'projectile_spawn': {
      const projectileId = r.readU32();
      const owner = readSlot(r, fighterCount);
      const kindIdx = r.readU8();
      const position = r.readVec3(POS_SCALE);
      const direction = r.readVec3(DIR_SCALE);
      if (projectileId === null || owner === null || kindIdx === null || position === null || direction === null) {
        return null;
      }
      const kind = PROJECTILE_KINDS[kindIdx];
      if (kind === undefined) return null;
      return { type: 'projectile_spawn', tick, projectileId, owner, kind, position, direction };
    }

    case 'projectile_end': {
      const projectileId = r.readU32();
      const owner = readSlot(r, fighterCount);
      const kindIdx = r.readU8();
      const position = r.readVec3(POS_SCALE);
      const reasonIdx = r.readU8();
      if (projectileId === null || owner === null || kindIdx === null || position === null || reasonIdx === null) {
        return null;
      }
      const kind = PROJECTILE_KINDS[kindIdx];
      const reason = PROJECTILE_END_REASONS[reasonIdx];
      if (kind === undefined || reason === undefined) return null;
      return { type: 'projectile_end', tick, projectileId, owner, kind, position, reason };
    }

    case 'zone_spawn': {
      const zoneId = r.readU32();
      const owner = readSlot(r, fighterCount);
      const kindIdx = r.readU8();
      const position = r.readVec3(POS_SCALE);
      const radiusRaw = r.readU16();
      const durationFrames = r.readU16();
      if (
        zoneId === null ||
        owner === null ||
        kindIdx === null ||
        position === null ||
        radiusRaw === null ||
        durationFrames === null
      ) {
        return null;
      }
      const kind = GROUND_ZONE_KINDS[kindIdx];
      if (kind === undefined) return null;
      return {
        type: 'zone_spawn',
        tick,
        zoneId,
        owner,
        kind,
        position,
        radius: radiusRaw / RADIUS_SCALE,
        durationFrames,
      };
    }

    case 'zone_end': {
      const zoneId = r.readU32();
      const owner = readSlot(r, fighterCount);
      const kindIdx = r.readU8();
      if (zoneId === null || owner === null || kindIdx === null) return null;
      const kind = GROUND_ZONE_KINDS[kindIdx];
      if (kind === undefined) return null;
      return { type: 'zone_end', tick, zoneId, owner, kind };
    }

    case 'status_applied': {
      const slot = readSlot(r, fighterCount);
      const statusIdx = r.readU8();
      const durationFrames = r.readU16();
      const source = readSlot(r, fighterCount);
      if (slot === null || statusIdx === null || durationFrames === null || source === null) return null;
      const status = STATUS_EFFECT_KINDS[statusIdx];
      if (status === undefined) return null;
      return { type: 'status_applied', tick, slot, status, durationFrames, source };
    }

    case 'status_ended': {
      const slot = readSlot(r, fighterCount);
      const statusIdx = r.readU8();
      if (slot === null || statusIdx === null) return null;
      const status = STATUS_EFFECT_KINDS[statusIdx];
      if (status === undefined) return null;
      return { type: 'status_ended', tick, slot, status };
    }

    case 'mechanic': {
      const slot = readSlot(r, fighterCount);
      const mechIdx = r.readU8();
      const changeIdx = r.readU8();
      if (slot === null || mechIdx === null || changeIdx === null) return null;
      const mechanic = FIGHTER_MECHANIC_KINDS[mechIdx];
      const change = MECHANIC_CHANGES[changeIdx];
      if (mechanic === undefined || change === undefined) return null;
      return { type: 'mechanic', tick, slot, mechanic, change };
    }

    case 'meter_full': {
      const slot = readSlot(r, fighterCount);
      if (slot === null) return null;
      return { type: 'meter_full', tick, slot };
    }

    case 'ultimate_start': {
      const slot = readSlot(r, fighterCount);
      const moveByte = r.readU8();
      const cinematicFrames = r.readU16();
      if (slot === null || moveByte === null || cinematicFrames === null) return null;
      const mv = decodeMoveIdByte(moveByte);
      if (!mv.ok || mv.value === null) return null;
      return { type: 'ultimate_start', tick, slot, moveId: mv.value, cinematicFrames };
    }

    case 'round_start': {
      const round = r.readU8();
      if (round === null) return null;
      return { type: 'round_start', tick, round };
    }

    case 'round_fight': {
      const round = r.readU8();
      if (round === null) return null;
      return { type: 'round_fight', tick, round };
    }

    case 'ko': {
      const round = r.readU8();
      const winnerRes = readNullableSlot(r, fighterCount);
      const loserRes = readNullableSlot(r, fighterCount);
      const position = r.readVec3(POS_SCALE);
      const wtRes = readOptionalTeam(r);
      if (round === null || !winnerRes.ok || !loserRes.ok || position === null || !wtRes.ok) return null;
      return {
        type: 'ko',
        tick,
        round,
        winner: winnerRes.value,
        loser: loserRes.value,
        position,
        ...(wtRes.value !== undefined ? { winnerTeam: wtRes.value } : {}),
      };
    }

    case 'time_up': {
      const round = r.readU8();
      if (round === null) return null;
      return { type: 'time_up', tick, round };
    }

    case 'slow_motion': {
      const tsRaw = r.readU16();
      const durationFrames = r.readU16();
      if (tsRaw === null || durationFrames === null) return null;
      return { type: 'slow_motion', tick, timeScale: tsRaw / TIME_SCALE, durationFrames };
    }

    case 'round_end': {
      const round = r.readU8();
      const winnerRes = readNullableSlot(r, fighterCount);
      const reasonIdx = r.readU8();
      const count = r.readU8();
      if (round === null || !winnerRes.ok || reasonIdx === null || count === null || count !== fighterCount) {
        return null;
      }
      const reason = ROUND_END_REASONS[reasonIdx];
      if (reason === undefined) return null;
      const remainingHp: number[] = [];
      for (let i = 0; i < count; i++) {
        const rawHp = r.readU16();
        if (rawHp === null) return null;
        remainingHp.push(rawHp / HP_SCALE);
      }
      const flags = r.readU8();
      if (flags === null || (flags & ~0x03) !== 0) return null;
      let placements: [number, number, ...number[]] | undefined;
      if ((flags & 0x01) !== 0) {
        const pArr: number[] = [];
        for (let i = 0; i < count; i++) {
          const p = r.readU8();
          if (p === null || p === 0) return null;
          pArr.push(p);
        }
        placements = [pArr[0]!, pArr[1]!, ...pArr.slice(2)];
      }
      let winnerTeam: TeamId | null | undefined;
      if ((flags & 0x02) !== 0) {
        const wt = readNullableTeam(r);
        if (!wt.ok) return null;
        winnerTeam = wt.value;
      }
      const result: RoundResult<FighterSlot> = {
        round,
        winner: winnerRes.value,
        reason,
        remainingHp: [remainingHp[0]!, remainingHp[1]!, ...remainingHp.slice(2)],
        ...(placements !== undefined ? { placements } : {}),
        ...(winnerTeam !== undefined ? { winnerTeam } : {}),
      };
      return { type: 'round_end', tick, result };
    }

    case 'match_end': {
      const winnerRes = readNullableSlot(r, fighterCount);
      const count = r.readU8();
      if (!winnerRes.ok || count === null || count !== fighterCount) return null;
      const roundWins: number[] = [];
      for (let i = 0; i < count; i++) {
        const rw = r.readU8();
        if (rw === null) return null;
        roundWins.push(rw);
      }
      const flags = r.readU8();
      if (flags === null || (flags & ~0x03) !== 0) return null;
      let placements: [number, number, ...number[]] | undefined;
      if ((flags & 0x01) !== 0) {
        const pArr: number[] = [];
        for (let i = 0; i < count; i++) {
          const p = r.readU8();
          if (p === null || p === 0) return null;
          pArr.push(p);
        }
        placements = [pArr[0]!, pArr[1]!, ...pArr.slice(2)];
      }
      let winnerTeam: TeamId | null | undefined;
      if ((flags & 0x02) !== 0) {
        const wt = readNullableTeam(r);
        if (!wt.ok) return null;
        winnerTeam = wt.value;
      }
      return {
        type: 'match_end',
        tick,
        winner: winnerRes.value,
        roundWins: [roundWins[0]!, roundWins[1]!, ...roundWins.slice(2)],
        ...(placements !== undefined ? { placements } : {}),
        ...(winnerTeam !== undefined ? { winnerTeam } : {}),
      };
    }

    case 'eliminated': {
      const slot = readSlot(r, fighterCount);
      const reasonIdx = r.readU8();
      const placement = r.readU8();
      const byRes = readNullableSlot(r, fighterCount);
      const position = r.readVec3(POS_SCALE);
      if (slot === null || reasonIdx === null || placement === null || placement === 0 || !byRes.ok || position === null) {
        return null;
      }
      const reason = ELIMINATION_REASONS[reasonIdx];
      if (reason === undefined) return null;
      return { type: 'eliminated', tick, slot, reason, placement, by: byRes.value, position };
    }

    case 'target_changed': {
      const slot = readSlot(r, fighterCount);
      const targetRes = readNullableSlot(r, fighterCount);
      const reasonIdx = r.readU8();
      if (slot === null || !targetRes.ok || reasonIdx === null) return null;
      const reason = TARGET_CHANGE_REASONS[reasonIdx];
      if (reason === undefined) return null;
      return { type: 'target_changed', tick, slot, target: targetRes.value, reason };
    }
  }
}

// ---------------------------------------------------------------------------
// 單一 FighterState 編解碼
// ---------------------------------------------------------------------------

function writeFighter(w: ByteWriter, f: DeepReadonly<MultiFighterState>): void {
  w.writeVec3(f.position, POS_SCALE);
  w.writeVec3(f.velocity, VEL_SCALE);
  w.writeU16(quantizeViewYaw(f.facingYaw));

  const hasElim = f.elimination != null;
  const hasHitstop = f.hitstop.remainingFrames > 0 || f.hitstop.totalFrames > 0;
  const hasCombo = f.combo.hits > 0 || f.combo.damage > 0;
  const hasStunOrInvuln = f.stunFrames > 0 || f.invulnerableFrames > 0;

  let flags = 0;
  if (f.grounded) flags |= 0x01;
  if (f.hitstop.isDefender) flags |= 0x02;
  if (f.mechanic.active) flags |= 0x04;
  if (f.eliminated) flags |= 0x08;
  if (hasElim) flags |= 0x10;
  if (hasHitstop) flags |= 0x20;
  if (hasCombo) flags |= 0x40;
  if (hasStunOrInvuln) flags |= 0x80;
  w.writeU8(flags);

  w.writeU16(quantizeU16(f.hp, HP_SCALE));
  w.writeU16(quantizeU16(f.maxHp, HP_SCALE));
  w.writeU16(quantizeU16(f.meter, METER_SCALE));
  w.writeU16(quantizeU16(f.maxMeter, METER_SCALE));
  w.writeU16(quantizeU16(f.guard, METER_SCALE));
  w.writeU16(quantizeU16(f.maxGuard, METER_SCALE));

  // action（moveId 與 loop、normalized 由 state/fighterId/frame/totalFrames 推導）
  const stateIdx = ACTION_STATE_IDX.get(f.action.state) ?? 0;
  const phaseIdx = MOVE_PHASE_IDX.get(f.action.phase) ?? 0;
  w.writeU8(((phaseIdx & 0x03) << 5) | (stateIdx & 0x1f));
  w.writeU32(quantizeU32(f.action.instanceId));
  w.writeU16(quantizeU16(f.action.frame, 1));
  w.writeU16(quantizeU16(f.action.totalFrames, 1));

  if (hasHitstop) {
    w.writeU16(quantizeU16(f.hitstop.remainingFrames, 1));
    w.writeU16(quantizeU16(f.hitstop.totalFrames, 1));
  }
  if (hasStunOrInvuln) {
    w.writeU16(quantizeU16(f.stunFrames, 1));
    w.writeU16(quantizeU16(f.invulnerableFrames, 1));
  }

  // mechanic
  w.writeU8(MECHANIC_KIND_IDX.get(f.mechanic.kind) ?? 0);
  w.writeU16(quantizeU16(f.mechanic.value, MECHANIC_SCALE));
  w.writeU16(quantizeU16(f.mechanic.max, MECHANIC_SCALE));
  w.writeU16(quantizeU16(f.mechanic.cooldownFrames, 1));

  if (hasCombo) {
    w.writeU16(quantizeU16(f.combo.hits, 1));
    w.writeU16(quantizeU16(f.combo.damage, HP_SCALE));
  }

  // 2–8 人欄位：targetSlot、teamId、elimination
  w.writeU8(f.targetSlot == null ? NULL_U8 : f.targetSlot);
  w.writeU8(f.teamId == null ? NULL_U8 : f.teamId);

  if (hasElim) {
    const elim = f.elimination!;
    w.writeU32(quantizeU32(elim.tick));
    w.writeU8(ELIM_REASON_IDX.get(elim.reason) ?? 0);
    w.writeU8(quantizeU8(elim.placement));
    w.writeU8(elim.by === null ? NULL_U8 : elim.by);
  }

  // statusEffects
  const statusCount = Math.min(255, f.statusEffects.length);
  w.writeU8(statusCount);
  for (let i = 0; i < statusCount; i++) {
    const s = f.statusEffects[i]!;
    const kindIdx = STATUS_KIND_IDX.get(s.kind) ?? 0;
    w.writeU8(((s.source & 0x0f) << 4) | (kindIdx & 0x0f));
    w.writeU16(quantizeU16(s.remainingFrames, 1));
    w.writeU16(quantizeU16(s.totalFrames, 1));
    w.writeU16(quantizeU16(s.magnitude, MAG_SCALE));
  }

  // zones
  const zoneCount = Math.min(255, f.zones.length);
  w.writeU8(zoneCount);
  for (let i = 0; i < zoneCount; i++) {
    const z = f.zones[i]!;
    const kindIdx = ZONE_KIND_IDX.get(z.kind) ?? 0;
    w.writeU32(quantizeU32(z.id));
    w.writeU8(((z.owner & 0x0f) << 4) | (kindIdx & 0x0f));
    w.writeVec3(z.position, POS_SCALE);
    w.writeU16(quantizeU16(z.radius, RADIUS_SCALE));
    w.writeU16(quantizeU16(z.remainingFrames, 1));
    w.writeU16(quantizeU16(z.totalFrames, 1));
  }

  // projectiles
  const projCount = Math.min(255, f.projectiles.length);
  w.writeU8(projCount);
  for (let i = 0; i < projCount; i++) {
    const p = f.projectiles[i]!;
    const kindIdx = PROJ_KIND_IDX.get(p.kind) ?? 0;
    w.writeU32(quantizeU32(p.id));
    w.writeU8(((p.owner & 0x0f) << 4) | (kindIdx & 0x0f));
    w.writeVec3(p.position, POS_SCALE);
    w.writeVec3(p.velocity, VEL_SCALE);
    w.writeU16(quantizeU16(p.radius, RADIUS_SCALE));
    w.writeU16(quantizeU16(p.remainingFrames, 1));
    w.writeU8(quantizeU8(p.hitsRemaining));
  }
}

function readFighter(
  r: ByteReader,
  slot: FighterSlot,
  fighterId: FighterId,
  fighterCount: number,
): MultiFighterState | null {
  const position = r.readVec3(POS_SCALE);
  const velocity = r.readVec3(VEL_SCALE);
  const yawCode = r.readU16();
  const flags = r.readU8();
  const hpRaw = r.readU16();
  const maxHpRaw = r.readU16();
  const meterRaw = r.readU16();
  const maxMeterRaw = r.readU16();
  const guardRaw = r.readU16();
  const maxGuardRaw = r.readU16();
  const actionByte = r.readU8();
  const instanceId = r.readU32();
  const actionFrame = r.readU16();
  const actionTotalFrames = r.readU16();

  if (
    position === null ||
    velocity === null ||
    yawCode === null ||
    flags === null ||
    hpRaw === null ||
    maxHpRaw === null ||
    meterRaw === null ||
    maxMeterRaw === null ||
    guardRaw === null ||
    maxGuardRaw === null ||
    actionByte === null ||
    instanceId === null ||
    actionFrame === null ||
    actionTotalFrames === null
  ) {
    return null;
  }

  if ((actionByte & 0x80) !== 0) return null;
  const actionState = ACTION_STATES[actionByte & 0x1f] as ActionState | undefined;
  const actionPhase = MOVE_PHASES[(actionByte >>> 5) & 0x03];
  if (actionState === undefined || actionPhase === undefined) return null;

  const grounded = (flags & 0x01) !== 0;
  const isDefender = (flags & 0x02) !== 0;
  const mechanicActive = (flags & 0x04) !== 0;
  const eliminated = (flags & 0x08) !== 0;
  const hasElim = (flags & 0x10) !== 0;
  const hasHitstop = (flags & 0x20) !== 0;
  const hasCombo = (flags & 0x40) !== 0;
  const hasStunOrInvuln = (flags & 0x80) !== 0;

  let hitstopRemaining = 0;
  let hitstopTotal = 0;
  if (hasHitstop) {
    const hr = r.readU16();
    const ht = r.readU16();
    if (hr === null || ht === null) return null;
    hitstopRemaining = hr;
    hitstopTotal = ht;
  }

  let stunFrames = 0;
  let invulnerableFrames = 0;
  if (hasStunOrInvuln) {
    const st = r.readU16();
    const inv = r.readU16();
    if (st === null || inv === null) return null;
    stunFrames = st;
    invulnerableFrames = inv;
  }

  const mechKindIdx = r.readU8();
  const mechValRaw = r.readU16();
  const mechMaxRaw = r.readU16();
  const mechCooldown = r.readU16();
  if (mechKindIdx === null || mechValRaw === null || mechMaxRaw === null || mechCooldown === null) {
    return null;
  }
  const mechKind = FIGHTER_MECHANIC_KINDS[mechKindIdx] as FighterMechanicKind | undefined;
  if (mechKind === undefined) return null;

  let comboHits = 0;
  let comboDamage = 0;
  if (hasCombo) {
    const ch = r.readU16();
    const cd = r.readU16();
    if (ch === null || cd === null) return null;
    comboHits = ch;
    comboDamage = cd / HP_SCALE;
  }

  const targetRes = readNullableSlot(r, fighterCount);
  const teamRes = readNullableTeam(r);
  if (!targetRes.ok || !teamRes.ok) return null;

  let elimination: EliminationInfo<FighterSlot> | null = null;
  if (hasElim) {
    const elimTick = r.readU32();
    const elimReasonIdx = r.readU8();
    const elimPlacement = r.readU8();
    const elimByRes = readNullableSlot(r, fighterCount);
    if (elimTick === null || elimReasonIdx === null || elimPlacement === null || elimPlacement === 0 || !elimByRes.ok) {
      return null;
    }
    const elimReason = ELIMINATION_REASONS[elimReasonIdx];
    if (elimReason === undefined) return null;
    elimination = {
      tick: elimTick,
      reason: elimReason,
      placement: elimPlacement,
      by: elimByRes.value,
    };
  }

  // statusEffects
  const statusCount = r.readU8();
  if (statusCount === null) return null;
  const statusEffects: StatusEffectState<FighterSlot>[] = [];
  for (let i = 0; i < statusCount; i++) {
    const packed = r.readU8();
    const rem = r.readU16();
    const tot = r.readU16();
    const magRaw = r.readU16();
    if (packed === null || rem === null || tot === null || magRaw === null) return null;
    const kind = STATUS_EFFECT_KINDS[packed & 0x0f] as StatusEffectKind | undefined;
    const source = packed >>> 4;
    if (kind === undefined || source >= fighterCount) return null;
    statusEffects.push({
      kind,
      remainingFrames: rem,
      totalFrames: tot,
      magnitude: magRaw / MAG_SCALE,
      source: source as FighterSlot,
    });
  }

  // zones
  const zoneCount = r.readU8();
  if (zoneCount === null) return null;
  const zones: GroundZoneState<FighterSlot>[] = [];
  for (let i = 0; i < zoneCount; i++) {
    const id = r.readU32();
    const packed = r.readU8();
    const zPos = r.readVec3(POS_SCALE);
    const radiusRaw = r.readU16();
    const rem = r.readU16();
    const tot = r.readU16();
    if (id === null || packed === null || zPos === null || radiusRaw === null || rem === null || tot === null) {
      return null;
    }
    const kind = GROUND_ZONE_KINDS[packed & 0x0f] as GroundZoneKind | undefined;
    const owner = packed >>> 4;
    if (kind === undefined || owner >= fighterCount) return null;
    zones.push({
      id,
      kind,
      owner: owner as FighterSlot,
      position: zPos,
      radius: radiusRaw / RADIUS_SCALE,
      remainingFrames: rem,
      totalFrames: tot,
    });
  }

  // projectiles
  const projCount = r.readU8();
  if (projCount === null) return null;
  const projectiles: ProjectileState<FighterSlot>[] = [];
  for (let i = 0; i < projCount; i++) {
    const id = r.readU32();
    const packed = r.readU8();
    const pPos = r.readVec3(POS_SCALE);
    const pVel = r.readVec3(VEL_SCALE);
    const radiusRaw = r.readU16();
    const rem = r.readU16();
    const hitsRemaining = r.readU8();
    if (
      id === null ||
      packed === null ||
      pPos === null ||
      pVel === null ||
      radiusRaw === null ||
      rem === null ||
      hitsRemaining === null
    ) {
      return null;
    }
    const kind = PROJECTILE_KINDS[packed & 0x0f] as ProjectileKind | undefined;
    const owner = packed >>> 4;
    if (kind === undefined || owner >= fighterCount) return null;
    projectiles.push({
      id,
      kind,
      owner: owner as FighterSlot,
      position: pPos,
      velocity: pVel,
      radius: radiusRaw / RADIUS_SCALE,
      remainingFrames: rem,
      hitsRemaining,
    });
  }

  const loop = isLoopingAction(actionState);
  const moveId = isAttackAction(actionState) ? moveIdOf(fighterId, actionState) : null;
  const normalized = loop ? 0 : actionTotalFrames > 0 ? Math.min(1, actionFrame / actionTotalFrames) : 1;

  return {
    slot,
    fighterId,
    position,
    velocity,
    facingYaw: dequantizeViewYaw(yawCode),
    grounded,
    hp: hpRaw / HP_SCALE,
    maxHp: maxHpRaw / HP_SCALE,
    meter: meterRaw / METER_SCALE,
    maxMeter: maxMeterRaw / METER_SCALE,
    guard: guardRaw / METER_SCALE,
    maxGuard: maxGuardRaw / METER_SCALE,
    action: {
      state: actionState,
      moveId,
      instanceId,
      frame: actionFrame,
      totalFrames: loop ? 0 : actionTotalFrames,
      normalized,
      phase: actionPhase,
      loop,
    },
    hitstop: {
      remainingFrames: hitstopRemaining,
      totalFrames: hitstopTotal,
      isDefender,
    },
    stunFrames,
    invulnerableFrames,
    statusEffects,
    mechanic: {
      kind: mechKind,
      value: mechValRaw / MECHANIC_SCALE,
      max: mechMaxRaw / MECHANIC_SCALE,
      active: mechanicActive,
      cooldownFrames: mechCooldown,
    },
    zones,
    projectiles,
    combo: {
      hits: comboHits,
      damage: comboDamage,
    },
    targetSlot: targetRes.value,
    teamId: teamRes.value,
    eliminated,
    elimination,
  };
}

// ---------------------------------------------------------------------------
// 公開 API：encodeRoomSnapshot / decodeRoomSnapshot
// ---------------------------------------------------------------------------

export interface EncodeRoomSnapshotOptions {
  /** base64url data 字串長度上限（預設 DEFAULT_SNAPSHOT_MAX_DATA_CHARS = 16256）。 */
  readonly maxDataChars?: number;
}

export interface EncodedRoomSnapshot {
  readonly data: string;
  /** 因超出單一訊息上限而順延至下一筆快照之事件筆數（0 = 全部納入）。 */
  readonly carried: number;
}

export interface DecodedRoomSnapshot {
  readonly seq: number;
  readonly state: MultiMatchState;
  readonly events: MultiCombatEvent[];
}

/**
 * 將 2–8 人房主權威狀態與事件流壓縮為 Base64url 快照字串。
 * 若事件過多超出訊息上限，依原序截斷並回傳 carried 筆數，供呼叫端順延至下一筆快照。
 */
export function encodeRoomSnapshot(
  state: DeepReadonly<MultiMatchState>,
  events: readonly MultiCombatEvent[],
  seq: number,
  options?: EncodeRoomSnapshotOptions,
): EncodedRoomSnapshot {
  const maxDataChars = options?.maxDataChars ?? DEFAULT_SNAPSHOT_MAX_DATA_CHARS;
  if (!Number.isInteger(maxDataChars) || maxDataChars < 16 || maxDataChars > ROOM_MAX_MESSAGE_CHARS) {
    throw new NetError('invalid_state', undefined, `invalid maxDataChars: ${String(maxDataChars)}`);
  }
  const maxBinaryBytes = Math.floor((maxDataChars * 3) / 4);

  const fighterCount = state.fighters.length;
  if (fighterCount < MIN_BATTLE_FIGHTERS || fighterCount > MAX_BATTLE_FIGHTERS) {
    throw new NetError('snapshot_invalid', undefined, `fighterCount ${fighterCount} out of range`);
  }

  const w = new ByteWriter(2048);

  // Header
  w.writeU8(SNAPSHOT_VERSION);
  const totalLenPos = w.offset;
  w.writeU16(0); // totalByteLength placeholder
  w.writeU32(quantizeU32(seq));
  w.writeU32(quantizeU32(state.tick));
  w.writeU8(MATCH_PHASE_IDX.get(state.phase) ?? 0);
  w.writeU16(quantizeU16(state.phaseFrame, 1));
  w.writeU8(quantizeU8(state.round));
  w.writeU16(quantizeU16(state.roundTimerFrames, 1));
  w.writeU8(state.winner === null ? NULL_U8 : state.winner);
  w.writeU8(state.winnerTeam == null ? NULL_U8 : state.winnerTeam);
  w.writeU16(quantizeU16(state.timeScale, TIME_SCALE));
  w.writeU8(fighterCount);

  const hasPlacements = state.placements != null ? 1 : 0;
  const hasTeamRoundWins = state.teamRoundWins != null ? 2 : 0;
  w.writeU8(hasPlacements | hasTeamRoundWins);

  for (let i = 0; i < fighterCount; i++) {
    w.writeU8(quantizeU8(state.roundWins[i]!));
  }
  if (state.placements != null) {
    for (let i = 0; i < fighterCount; i++) {
      w.writeU8(quantizeU8(state.placements[i]!));
    }
  }
  if (state.teamRoundWins != null) {
    w.writeU8(quantizeU8(state.teamRoundWins[0]));
    w.writeU8(quantizeU8(state.teamRoundWins[1]));
  }

  // Fighters
  for (let i = 0; i < fighterCount; i++) {
    writeFighter(w, state.fighters[i]!);
  }

  // Events count placeholder
  const eventCountPos = w.offset;
  w.writeU16(0);

  if (w.offset > maxBinaryBytes) {
    throw new NetError(
      'snapshot_too_large',
      undefined,
      `snapshot state alone (${w.offset} bytes) exceeds limit (${maxBinaryBytes} bytes)`,
    );
  }

  // 逐筆寫入事件；一旦下一筆會超過 maxBinaryBytes 立即停止，維持嚴格事件順序
  let included = 0;
  const maxEvents = Math.min(events.length, 65535);
  for (let i = 0; i < maxEvents; i++) {
    const evWriter = new ByteWriter(64);
    writeEvent(evWriter, events[i]!);
    const evBytes = evWriter.toUint8Array();
    if (w.offset + evBytes.length > maxBinaryBytes) {
      break;
    }
    w.writeBytes(evBytes);
    included += 1;
  }

  w.patchU16(eventCountPos, included);
  w.patchU16(totalLenPos, w.offset);

  const bytes = w.toUint8Array();
  return {
    data: encodeBase64Url(bytes),
    carried: events.length - included,
  };
}

function invalidSnapshot(detail: string): NetResult<never> {
  return err('snapshot_invalid', undefined, detail);
}

/**
 * 解碼 Base64url 快照為完整的 MultiMatchState 與 MultiCombatEvent[]。
 * 任何損毀、截斷、版本不符或越界資料一律回傳 NetResult 錯誤（snapshot_invalid），不拋例外。
 */
export function decodeRoomSnapshot(
  data: string,
  config: MultiMatchConfig,
): NetResult<DecodedRoomSnapshot> {
  if (typeof data !== 'string' || data.length === 0 || data.length > ROOM_MAX_MESSAGE_CHARS) {
    return invalidSnapshot('snapshot data empty or exceeds max chars');
  }
  const bytes = decodeBase64Url(data);
  if (bytes === null || bytes.length < 23) {
    return invalidSnapshot('snapshot base64url invalid or truncated');
  }

  const r = new ByteReader(bytes);
  const version = r.readU8();
  const totalLen = r.readU16();
  if (version !== SNAPSHOT_VERSION) {
    return invalidSnapshot(`unsupported snapshot version: ${String(version)}`);
  }
  if (totalLen !== bytes.length) {
    return invalidSnapshot(`snapshot length mismatch: header=${String(totalLen)}, actual=${bytes.length}`);
  }

  const seq = r.readU32();
  const tick = r.readU32();
  const phaseIdx = r.readU8();
  const phaseFrame = r.readU16();
  const round = r.readU8();
  const roundTimerFrames = r.readU16();
  const winnerByte = r.readU8();
  const winnerTeamByte = r.readU8();
  const timeScaleRaw = r.readU16();
  const fighterCount = r.readU8();
  const headerFlags = r.readU8();

  if (
    seq === null ||
    tick === null ||
    phaseIdx === null ||
    phaseFrame === null ||
    round === null ||
    roundTimerFrames === null ||
    winnerByte === null ||
    winnerTeamByte === null ||
    timeScaleRaw === null ||
    fighterCount === null ||
    headerFlags === null
  ) {
    return invalidSnapshot('truncated snapshot header');
  }

  if (
    fighterCount < MIN_BATTLE_FIGHTERS ||
    fighterCount > MAX_BATTLE_FIGHTERS ||
    fighterCount !== config.fighters.length
  ) {
    return invalidSnapshot(`fighterCount ${fighterCount} mismatches config (${config.fighters.length})`);
  }
  if ((headerFlags & ~0x03) !== 0) {
    return invalidSnapshot('invalid header flags');
  }

  const phase = MATCH_PHASES[phaseIdx];
  if (phase === undefined) {
    return invalidSnapshot(`invalid match phase index: ${phaseIdx}`);
  }

  let winner: FighterSlot | null;
  if (winnerByte === NULL_U8) {
    winner = null;
  } else if (winnerByte < fighterCount) {
    winner = winnerByte as FighterSlot;
  } else {
    return invalidSnapshot(`invalid winner slot: ${winnerByte}`);
  }

  let winnerTeam: TeamId | null;
  if (winnerTeamByte === NULL_U8) {
    winnerTeam = null;
  } else if (winnerTeamByte === 0 || winnerTeamByte === 1) {
    winnerTeam = winnerTeamByte;
  } else {
    return invalidSnapshot(`invalid winnerTeam: ${winnerTeamByte}`);
  }

  const roundWinsArr: number[] = [];
  for (let i = 0; i < fighterCount; i++) {
    const rw = r.readU8();
    if (rw === null) return invalidSnapshot('truncated roundWins');
    roundWinsArr.push(rw);
  }

  let placements: [number, number, ...number[]] | null = null;
  if ((headerFlags & 0x01) !== 0) {
    const pArr: number[] = [];
    for (let i = 0; i < fighterCount; i++) {
      const p = r.readU8();
      if (p === null || p === 0) return invalidSnapshot('invalid placements');
      pArr.push(p);
    }
    placements = [pArr[0]!, pArr[1]!, ...pArr.slice(2)];
  }

  let teamRoundWins: [number, number] | null = null;
  if ((headerFlags & 0x02) !== 0) {
    const a = r.readU8();
    const b = r.readU8();
    if (a === null || b === null) return invalidSnapshot('truncated teamRoundWins');
    teamRoundWins = [a, b];
  }

  const fightersArr: MultiFighterState[] = [];
  for (let i = 0; i < fighterCount; i++) {
    const fighter = readFighter(r, i as FighterSlot, config.fighters[i]!, fighterCount);
    if (fighter === null) {
      return invalidSnapshot(`invalid fighter[${i}] data`);
    }
    fightersArr.push(fighter);
  }

  const eventCount = r.readU16();
  if (eventCount === null) return invalidSnapshot('truncated eventCount');
  const events: MultiCombatEvent[] = [];
  for (let i = 0; i < eventCount; i++) {
    const ev = readEvent(r, fighterCount);
    if (ev === null) {
      return invalidSnapshot(`invalid event[${i}] data`);
    }
    events.push(ev);
  }

  if (r.remaining !== 0) {
    return invalidSnapshot(`trailing unconsumed bytes: ${r.remaining}`);
  }

  const state: MultiMatchState = {
    config,
    tick,
    phase,
    phaseFrame,
    round,
    roundTimerFrames,
    roundWins: [roundWinsArr[0]!, roundWinsArr[1]!, ...roundWinsArr.slice(2)],
    results: [],
    fighters: [fightersArr[0]!, fightersArr[1]!, ...fightersArr.slice(2)],
    winner,
    timeScale: timeScaleRaw / TIME_SCALE,
    placements,
    teamRoundWins,
    winnerTeam,
  };

  return ok({ seq, state, events });
}
