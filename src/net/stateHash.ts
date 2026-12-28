/**
 * MatchState 決定性 32-bit FNV-1a 狀態雜湊（src/net/SPEC.md §7）。
 * 涵蓋 MatchState 與雙角色 FighterState 全部欄位，數值先 ×4096 量化後以 LE 位元組餵入。
 */

import type {
  DeepReadonly,
  FighterState,
  MatchState,
  Vec3,
} from '../types/combat';

export const HASH_FLOAT_SCALE = 4096;

const FNV_OFFSET_BASIS = 2166136261;
const FNV_PRIME = 16777619;
const TWO_POW_32 = 4294967296;

const NULL_SENTINEL = 0xffffffff;
const NAN_SENTINEL_LO = 0x7fc00000;
const NAN_SENTINEL_HI = 0x7fc00001;
const POS_INF_SENTINEL_LO = 0x7f800000;
const POS_INF_SENTINEL_HI = 0x7f800001;
const NEG_INF_SENTINEL_LO = 0xff800000;
const NEG_INF_SENTINEL_HI = 0xff800001;

export const HASHED_MATCH_STATE_KEYS = [
  'config',
  'tick',
  'phase',
  'phaseFrame',
  'round',
  'roundTimerFrames',
  'roundWins',
  'results',
  'fighters',
  'winner',
  'timeScale',
] as const satisfies readonly (keyof MatchState)[];

export const HASHED_FIGHTER_STATE_KEYS = [
  'slot',
  'fighterId',
  'position',
  'velocity',
  'facingYaw',
  'grounded',
  'hp',
  'maxHp',
  'meter',
  'maxMeter',
  'guard',
  'maxGuard',
  'action',
  'hitstop',
  'stunFrames',
  'invulnerableFrames',
  'statusEffects',
  'mechanic',
  'zones',
  'projectiles',
  'combo',
] as const satisfies readonly (keyof FighterState)[];

function mixUint32(h: number, word: number): number {
  const w = word >>> 0;
  h ^= w & 0xff;
  h = Math.imul(h, FNV_PRIME);
  h ^= (w >>> 8) & 0xff;
  h = Math.imul(h, FNV_PRIME);
  h ^= (w >>> 16) & 0xff;
  h = Math.imul(h, FNV_PRIME);
  h ^= (w >>> 24) & 0xff;
  h = Math.imul(h, FNV_PRIME);
  return h;
}

function mixNumber(h: number, value: number): number {
  if (Number.isNaN(value)) {
    h = mixUint32(h, NAN_SENTINEL_LO);
    return mixUint32(h, NAN_SENTINEL_HI);
  }
  if (!Number.isFinite(value)) {
    if (value > 0) {
      h = mixUint32(h, POS_INF_SENTINEL_LO);
      return mixUint32(h, POS_INF_SENTINEL_HI);
    }
    h = mixUint32(h, NEG_INF_SENTINEL_LO);
    return mixUint32(h, NEG_INF_SENTINEL_HI);
  }
  const q = Math.round(value * HASH_FLOAT_SCALE);
  const lo = q >>> 0;
  const hi = Math.floor(q / TWO_POW_32) >>> 0;
  h = mixUint32(h, lo);
  return mixUint32(h, hi);
}

function mixBool(h: number, value: boolean): number {
  return mixUint32(h, value ? 1 : 0);
}

function mixString(h: number, value: string): number {
  h = mixUint32(h, value.length);
  for (let i = 0; i < value.length; i++) {
    h = mixUint32(h, value.charCodeAt(i));
  }
  return h;
}

function mixNullableString(h: number, value: string | null): number {
  if (value === null) return mixUint32(h, NULL_SENTINEL);
  return mixString(h, value);
}

function mixNullableNumber(h: number, value: number | null): number {
  if (value === null) return mixUint32(h, NULL_SENTINEL);
  return mixNumber(h, value);
}

function mixVec3(h: number, v: DeepReadonly<Vec3>): number {
  h = mixNumber(h, v.x);
  h = mixNumber(h, v.y);
  return mixNumber(h, v.z);
}

function mixFighterState(h: number, f: DeepReadonly<FighterState>): number {
  h = mixNumber(h, f.slot);
  h = mixString(h, f.fighterId);
  h = mixVec3(h, f.position);
  h = mixVec3(h, f.velocity);
  h = mixNumber(h, f.facingYaw);
  h = mixBool(h, f.grounded);
  h = mixNumber(h, f.hp);
  h = mixNumber(h, f.maxHp);
  h = mixNumber(h, f.meter);
  h = mixNumber(h, f.maxMeter);
  h = mixNumber(h, f.guard);
  h = mixNumber(h, f.maxGuard);

  // action (8 欄)
  const a = f.action;
  h = mixString(h, a.state);
  h = mixNullableString(h, a.moveId);
  h = mixNumber(h, a.instanceId);
  h = mixNumber(h, a.frame);
  h = mixNumber(h, a.totalFrames);
  h = mixNumber(h, a.normalized);
  h = mixString(h, a.phase);
  h = mixBool(h, a.loop);

  // hitstop (3 欄)
  h = mixNumber(h, f.hitstop.remainingFrames);
  h = mixNumber(h, f.hitstop.totalFrames);
  h = mixBool(h, f.hitstop.isDefender);

  h = mixNumber(h, f.stunFrames);
  h = mixNumber(h, f.invulnerableFrames);

  // statusEffects (逐筆 5 欄)
  h = mixUint32(h, f.statusEffects.length);
  for (let i = 0; i < f.statusEffects.length; i++) {
    const s = f.statusEffects[i]!;
    h = mixString(h, s.kind);
    h = mixNumber(h, s.remainingFrames);
    h = mixNumber(h, s.totalFrames);
    h = mixNumber(h, s.magnitude);
    h = mixNumber(h, s.source);
  }

  // mechanic (5 欄)
  h = mixString(h, f.mechanic.kind);
  h = mixNumber(h, f.mechanic.value);
  h = mixNumber(h, f.mechanic.max);
  h = mixBool(h, f.mechanic.active);
  h = mixNumber(h, f.mechanic.cooldownFrames);

  // zones (逐筆全欄含 position x/y/z)
  h = mixUint32(h, f.zones.length);
  for (let i = 0; i < f.zones.length; i++) {
    const z = f.zones[i]!;
    h = mixNumber(h, z.id);
    h = mixString(h, z.kind);
    h = mixNumber(h, z.owner);
    h = mixVec3(h, z.position);
    h = mixNumber(h, z.radius);
    h = mixNumber(h, z.remainingFrames);
    h = mixNumber(h, z.totalFrames);
  }

  // projectiles (逐筆全欄含 position/velocity x/y/z)
  h = mixUint32(h, f.projectiles.length);
  for (let i = 0; i < f.projectiles.length; i++) {
    const p = f.projectiles[i]!;
    h = mixNumber(h, p.id);
    h = mixString(h, p.kind);
    h = mixNumber(h, p.owner);
    h = mixVec3(h, p.position);
    h = mixVec3(h, p.velocity);
    h = mixNumber(h, p.radius);
    h = mixNumber(h, p.remainingFrames);
    h = mixNumber(h, p.hitsRemaining);
  }

  // combo (2 欄)
  h = mixNumber(h, f.combo.hits);
  h = mixNumber(h, f.combo.damage);

  return h;
}

/** 對 MatchState 計算決定性無號 32-bit FNV-1a 雜湊（純函式，不修改輸入）。 */
export function hashMatchState(state: DeepReadonly<MatchState>): number {
  let h = FNV_OFFSET_BASIS;

  // config
  const c = state.config;
  h = mixString(h, c.mode);
  h = mixNullableString(h, c.aiDifficulty);
  h = mixUint32(h, c.controllers.length);
  h = mixString(h, c.controllers[0]);
  h = mixString(h, c.controllers[1]);
  h = mixUint32(h, c.fighters.length);
  h = mixString(h, c.fighters[0]);
  h = mixString(h, c.fighters[1]);
  h = mixString(h, c.stageId);
  h = mixNumber(h, c.rules.roundsToWin);
  h = mixNumber(h, c.rules.roundTimeSeconds);
  h = mixNumber(h, c.seed);

  // match 頂層欄位
  h = mixNumber(h, state.tick);
  h = mixString(h, state.phase);
  h = mixNumber(h, state.phaseFrame);
  h = mixNumber(h, state.round);
  h = mixNumber(h, state.roundTimerFrames);
  h = mixUint32(h, state.roundWins.length);
  h = mixNumber(h, state.roundWins[0]);
  h = mixNumber(h, state.roundWins[1]);

  // results
  h = mixUint32(h, state.results.length);
  for (let i = 0; i < state.results.length; i++) {
    const r = state.results[i]!;
    h = mixNumber(h, r.round);
    h = mixNullableNumber(h, r.winner);
    h = mixString(h, r.reason);
    h = mixUint32(h, r.remainingHp.length);
    h = mixNumber(h, r.remainingHp[0]);
    h = mixNumber(h, r.remainingHp[1]);
  }

  h = mixNullableNumber(h, state.winner);
  h = mixNumber(h, state.timeScale);

  // fighters[0], fighters[1]
  h = mixUint32(h, state.fighters.length);
  h = mixFighterState(h, state.fighters[0]);
  h = mixFighterState(h, state.fighters[1]);

  return h >>> 0;
}
