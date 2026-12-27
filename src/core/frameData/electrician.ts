/**
 * 高壓電工（electrician）角色調校與 8 招幀數據（docs/expansion-12-spec.md §2.3.3）。
 * 機制 voltage_grid 電容蓄電：每秒 +4、近戰命中 +6、絕緣閃步 +10；線圈 −30、拉弧 −25、必殺消耗全部。
 */

import type { AttackActionState } from '../../types/combat';
import { CORE_CONSTANTS } from '../constants';
import { HEAVY_HS, LIGHT_HS, ULT_FINAL_HS, ULT_HIT_HS, arc, sph } from './builders';
import type { FighterTuning, HitWindow, MoveFrameData } from './types';

export const ELECTRICIAN_TUNING: FighterTuning = {
  maxHp: 980,
  maxGuard: 100,
  walkSpeed: 4.5,
  dashDistance: 4.0,
  dashFrames: 18,
};

/** 變電過載・萬伏雷網：36、42、48、54 各 40 + 第 60 幀 140 = 300；電容 < 50 時半徑 3.0m、傷害 ×0.6。 */
export function electricianUltimateWindows(weak: boolean): HitWindow[] {
  const radius = weak ? CORE_CONSTANTS.ELECTRICIAN_ULT_WEAK_RADIUS : 4.5;
  const mult = weak ? CORE_CONSTANTS.ELECTRICIAN_ULT_WEAK_DAMAGE : 1;
  return [
    ...[36, 42, 48, 54].map(
      (f): HitWindow => ({
        start: f,
        end: f,
        shape: arc(radius, 180, 0, 2),
        damage: Math.round(40 * mult),
        guardDamage: 15,
        hitstun: 16,
        blockstun: 12,
        reaction: 'hit_light',
        strength: 'ultimate',
        hitstopFrames: ULT_HIT_HS,
        knockback: 0,
      }),
    ),
    {
      start: 60,
      end: 60,
      shape: arc(radius, 180, 0, 2),
      damage: Math.round(140 * mult),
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

export const ELECTRICIAN_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'electrician:light_1',
    startup: 8,
    totalFrames: 22,
    chainWindowEnd: 16,
    windows: [
      {
        start: 8,
        end: 9,
        shape: sph(1.6, 0.4),
        damage: 30,
        guardDamage: 6,
        hitstun: 16,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.5,
      },
    ],
    motion: [],
  },

  light_2: {
    moveId: 'electrician:light_2',
    startup: 10,
    totalFrames: 28,
    chainWindowEnd: 21,
    windows: [
      {
        start: 10,
        end: 12,
        shape: arc(2.1, 60),
        damage: 34,
        guardDamage: 8,
        hitstun: 16,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.8,
      },
    ],
    motion: [],
  },

  light_3: {
    moveId: 'electrician:light_3',
    startup: 12,
    totalFrames: 36,
    windows: [
      {
        start: 12,
        end: 14,
        shape: sph(1.7, 0.4),
        damage: 44,
        guardDamage: 10,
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
    moveId: 'electrician:heavy',
    startup: 19,
    totalFrames: 48,
    windows: [
      {
        start: 19,
        end: 22,
        shape: arc(2.2, 120),
        damage: 90,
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

  // 電弧線圈：需電容 ≥ 30（扣 30）；第 14 幀於前方 3.0m 生成 arc_coil
  skill_1: {
    moveId: 'electrician:skill_1',
    startup: 14,
    totalFrames: 38,
    windows: [],
    motion: [],
    spawns: [{ frame: 14, zone: 'arc_coil', zoneForward: 3.0 }],
  },

  // 高壓拉弧：扣電容 25；不足 25 時射程減半且無麻痺
  skill_2: {
    moveId: 'electrician:skill_2',
    startup: 16,
    totalFrames: 44,
    windows: [],
    motion: [],
    spawns: [{ frame: 16, projectile: 'arc_bolt' }],
  },

  // 絕緣閃步：3m 側後（4–16）、無敵 2–14；第 4 幀起步並電容 +10
  skill_3: {
    moveId: 'electrician:skill_3',
    startup: 4,
    totalFrames: 28,
    invulnerable: [2, 14],
    windows: [],
    motion: [{ start: 4, end: 16, distance: 3.0, direction: 'side_back' }],
    spawns: [{ frame: 4, mechanicDelta: CORE_CONSTANTS.ELECTRICIAN_VOLTAGE_STEP_GAIN }],
  },

  ultimate: {
    moveId: 'electrician:ultimate',
    startup: 36,
    totalFrames: 96,
    invulnerable: [0, 30],
    windows: electricianUltimateWindows(false),
    motion: [],
  },
};
