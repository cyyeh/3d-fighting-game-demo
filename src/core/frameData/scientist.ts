/**
 * 化學研究員（scientist）角色調校與 8 招幀數據（docs/expansion-12-spec.md §2.3.8）。
 * 機制 cryo_gauge 低溫液氮槽：初始 100；60 幀未用液氮招式後每秒 +8；歸零 → 180 幀冷卻後才回充。
 */

import type { AttackActionState } from '../../types/combat';
import { CORE_CONSTANTS } from '../constants';
import { HEAVY_HS, LIGHT_HS, ULT_FINAL_HS, ULT_HIT_HS, arc, sph } from './builders';
import type { FighterTuning, HitWindow, MoveFrameData, MoveSpawn } from './types';

export const SCIENTIST_TUNING: FighterTuning = {
  maxHp: 940,
  maxGuard: 95,
  walkSpeed: 4.7,
  dashDistance: 4.6,
  dashFrames: 18,
};

/** 絕對零度：32、40、48、56 各 45（chill_slow 120 幀、0.4）+ 72–74 碎冰 130 = 310；液氮 < 50 時半徑 2.8m、傷害 ×0.6。 */
export function scientistUltimateWindows(weak: boolean): HitWindow[] {
  const radius = weak ? CORE_CONSTANTS.SCIENTIST_ULT_WEAK_RADIUS : 4.0;
  const mult = weak ? CORE_CONSTANTS.SCIENTIST_ULT_WEAK_DAMAGE : 1;
  return [
    ...[32, 40, 48, 56].map(
      (f): HitWindow => ({
        start: f,
        end: f,
        shape: arc(radius, 180, 0, 2),
        damage: Math.round(45 * mult),
        guardDamage: 15,
        hitstun: 18,
        blockstun: 12,
        reaction: 'hit_light',
        strength: 'ultimate',
        hitstopFrames: ULT_HIT_HS,
        knockback: 0,
        appliesStatus: { kind: 'chill_slow', durationFrames: 120, magnitude: 0.4 },
      }),
    ),
    {
      start: 72,
      end: 74,
      shape: arc(radius, 180, 0, 2),
      damage: Math.round(130 * mult),
      guardDamage: 0,
      hitstun: 24,
      blockstun: 16,
      reaction: 'launch',
      launchVy: 9,
      strength: 'ultimate',
      hitstopFrames: ULT_FINAL_HS,
      knockback: 3,
    },
  ];
}

/** 必殺第 32 幀以自身為中心生成 cryo_field（半徑 4.0m／弱化 2.8m、300 幀）。 */
export function scientistUltimateSpawns(weak: boolean): MoveSpawn[] {
  return [
    {
      frame: 32,
      zone: 'cryo_field',
      zoneRadius: weak ? CORE_CONSTANTS.SCIENTIST_ULT_WEAK_RADIUS : CORE_CONSTANTS.CRYO_FIELD_ULT_RADIUS,
      zoneDurationFrames: CORE_CONSTANTS.CRYO_FIELD_ULT_DURATION,
    },
  ];
}

export const SCIENTIST_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'scientist:light_1',
    startup: 6,
    totalFrames: 19,
    chainWindowEnd: 14,
    windows: [
      {
        start: 6,
        end: 7,
        shape: sph(1.0, 0.4),
        damage: 28,
        guardDamage: 5,
        hitstun: 15,
        blockstun: 9,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.2,
      },
    ],
    motion: [],
  },

  // 冷霧短噴：命中 chill_slow 45 幀、0.2
  light_2: {
    moveId: 'scientist:light_2',
    startup: 8,
    totalFrames: 24,
    chainWindowEnd: 18,
    windows: [
      {
        start: 8,
        end: 10,
        shape: arc(1.7, 45),
        damage: 30,
        guardDamage: 6,
        hitstun: 16,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.5,
        appliesStatus: { kind: 'chill_slow', durationFrames: 45, magnitude: 0.2 },
      },
    ],
    motion: [],
  },

  light_3: {
    moveId: 'scientist:light_3',
    startup: 10,
    totalFrames: 33,
    windows: [
      {
        start: 10,
        end: 12,
        shape: sph(1.05, 0.45),
        damage: 44,
        guardDamage: 8,
        hitstun: 22,
        blockstun: 12,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 5,
      },
    ],
    motion: [],
  },

  heavy: {
    moveId: 'scientist:heavy',
    startup: 18,
    totalFrames: 46,
    windows: [
      {
        start: 18,
        end: 20,
        shape: sph(1.1, 0.6),
        damage: 88,
        guardDamage: 30,
        hitstun: 24,
        blockstun: 16,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 3,
      },
    ],
    motion: [],
  },

  // 液態氮投擲：需液氮 ≥ 30（扣 30）；第 14 幀生成 cryo_flask，命中或落地生成 cryo_field
  skill_1: {
    moveId: 'scientist:skill_1',
    startup: 14,
    totalFrames: 38,
    windows: [],
    motion: [],
    spawns: [{ frame: 14, projectile: 'cryo_flask' }],
  },

  // 急凍噴流：扣液氮 25；不足 25 時射程減半
  skill_2: {
    moveId: 'scientist:skill_2',
    startup: 12,
    totalFrames: 50,
    windows: [],
    motion: [],
    spawns: [{ frame: 12, projectile: 'cryo_beam' }],
  },

  // 中和氣幕：需液氮 ≥ 15（扣 15）；3.2m 側後（4–16）、無敵 2–14；結束後 150 幀內下一次命中算反擊
  skill_3: {
    moveId: 'scientist:skill_3',
    startup: 4,
    totalFrames: 30,
    invulnerable: [2, 14],
    windows: [],
    motion: [{ start: 4, end: 16, distance: 3.2, direction: 'side_back' }],
    spawns: [{ frame: 4, counterBuffAfterEnd: CORE_CONSTANTS.SCIENTIST_VEIL_COUNTER_FRAMES }],
  },

  ultimate: {
    moveId: 'scientist:ultimate',
    startup: 32,
    totalFrames: 104,
    invulnerable: [0, 28],
    windows: scientistUltimateWindows(false),
    motion: [],
    spawns: scientistUltimateSpawns(false),
  },
};
