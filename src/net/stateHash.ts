/**
 * MatchState 決定性 32-bit FNV-1a 狀態雜湊（src/net/SPEC.md §7、docs/lan-8p-spec.md §2.2 / §4.9）。
 * 涵蓋 2–8 人 MatchState 與全部 FighterState 欄位（含 2–8 人擴充欄位），數值先 ×4096 量化後以 LE 位元組餵入。
 */

import type {
  DeepReadonly,
  FighterSlot,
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
  'placements',
  'teamRoundWins',
  'winnerTeam',
] as const satisfies readonly (keyof MatchState<FighterSlot>)[];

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
  'targetSlot',
  'teamId',
  'eliminated',
  'elimination',
] as const satisfies readonly (keyof FighterState<FighterSlot>)[];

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

function mixFighterState(h: number, f: DeepReadonly<FighterState<FighterSlot>>): number {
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

  // 2–8 人擴充欄位 (4 欄)
  h = mixNullableNumber(h, f.targetSlot ?? null);
  h = mixNullableNumber(h, f.teamId ?? null);
  h = mixBool(h, f.eliminated ?? false);
  const elim = f.elimination ?? null;
  if (elim === null) {
    h = mixUint32(h, NULL_SENTINEL);
  } else {
    h = mixNumber(h, elim.tick);
    h = mixString(h, elim.reason);
    h = mixNumber(h, elim.placement);
    h = mixNullableNumber(h, elim.by);
  }

  return h;
}

/** 對 2–8 人 MatchState 計算決定性無號 32-bit FNV-1a 雜湊（純函式，不修改輸入）。 */
export function hashMatchState(state: DeepReadonly<MatchState<FighterSlot>>): number {
  let h = FNV_OFFSET_BASIS;

  // config
  const c = state.config;
  h = mixString(h, c.mode);
  h = mixNullableString(h, c.aiDifficulty);
  h = mixUint32(h, c.controllers.length);
  for (let i = 0; i < c.controllers.length; i++) {
    h = mixString(h, c.controllers[i]!);
  }
  h = mixUint32(h, c.fighters.length);
  for (let i = 0; i < c.fighters.length; i++) {
    h = mixString(h, c.fighters[i]!);
  }
  h = mixString(h, c.stageId);
  h = mixNumber(h, c.rules.roundsToWin);
  h = mixNumber(h, c.rules.roundTimeSeconds);
  h = mixNumber(h, c.seed);
  h = mixString(h, c.format ?? 'ffa');
  const teams = c.teams ?? null;
  if (teams === null) {
    h = mixUint32(h, NULL_SENTINEL);
  } else {
    h = mixUint32(h, teams.length);
    for (let i = 0; i < teams.length; i++) {
      h = mixNumber(h, teams[i]!);
    }
  }

  // match 頂層欄位
  h = mixNumber(h, state.tick);
  h = mixString(h, state.phase);
  h = mixNumber(h, state.phaseFrame);
  h = mixNumber(h, state.round);
  h = mixNumber(h, state.roundTimerFrames);
  h = mixUint32(h, state.roundWins.length);
  for (let i = 0; i < state.roundWins.length; i++) {
    h = mixNumber(h, state.roundWins[i]!);
  }

  // results
  h = mixUint32(h, state.results.length);
  for (let i = 0; i < state.results.length; i++) {
    const r = state.results[i]!;
    h = mixNumber(h, r.round);
    h = mixNullableNumber(h, r.winner);
    h = mixString(h, r.reason);
    h = mixUint32(h, r.remainingHp.length);
    for (let j = 0; j < r.remainingHp.length; j++) {
      h = mixNumber(h, r.remainingHp[j]!);
    }
    const rPlace = r.placements ?? null;
    if (rPlace === null) {
      h = mixUint32(h, NULL_SENTINEL);
    } else {
      h = mixUint32(h, rPlace.length);
      for (let j = 0; j < rPlace.length; j++) {
        h = mixNumber(h, rPlace[j]!);
      }
    }
    h = mixNullableNumber(h, r.winnerTeam ?? null);
  }

  h = mixNullableNumber(h, state.winner);
  h = mixNumber(h, state.timeScale);

  // 2–8 人頂層擴充欄位
  const placements = state.placements ?? null;
  if (placements === null) {
    h = mixUint32(h, NULL_SENTINEL);
  } else {
    h = mixUint32(h, placements.length);
    for (let i = 0; i < placements.length; i++) {
      h = mixNumber(h, placements[i]!);
    }
  }
  const teamRoundWins = state.teamRoundWins ?? null;
  if (teamRoundWins === null) {
    h = mixUint32(h, NULL_SENTINEL);
  } else {
    h = mixNumber(h, teamRoundWins[0]);
    h = mixNumber(h, teamRoundWins[1]);
  }
  h = mixNullableNumber(h, state.winnerTeam ?? null);

  // fighters[0..n-1]
  h = mixUint32(h, state.fighters.length);
  for (let i = 0; i < state.fighters.length; i++) {
    h = mixFighterState(h, state.fighters[i]!);
  }

  return h >>> 0;
}
