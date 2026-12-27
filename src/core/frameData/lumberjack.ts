/**
 * 伐木工（lumberjack）角色調校與 8 招幀數據（docs/expansion-12-spec.md §2.3.7）。
 * 機制 timber_momentum 巨木慣性：巨斧／鏈鋸命中 +12、霸體吸收 +8；≥ 50 時 heavy 霸體 8–22；
 * 滿值時下一次 skill_2 震波半徑 6.0m 並於出招後歸零。
 */

import type { AttackActionState } from '../../types/combat';
import { CORE_CONSTANTS } from '../constants';
import { HEAVY_HS, LIGHT_HS, SKILL_HS, arc, lockUltimate, sph } from './builders';
import type { FighterTuning, HitWindow, MoveFrameData } from './types';

export const LUMBERJACK_TUNING: FighterTuning = {
  maxHp: 1120,
  maxGuard: 115,
  walkSpeed: 3.7,
  dashDistance: 3.3,
  dashFrames: 20,
};

/** 巨木慣性 ≥ 50 時劈柴重斬的霸體區間（variants.ts 使用）。 */
export const LUMBERJACK_HEAVY_ARMOR: readonly [number, number] = [8, 22];

/** 巨木震地劈：斧劈 26–28 + 地面震波 30–34（y 0–0.6，跳躍可躲）。 */
export function lumberjackShockwaveWindows(enhanced: boolean): HitWindow[] {
  return [
    {
      start: 26,
      end: 28,
      shape: sph(1.4, 0.7),
      damage: 80,
      guardDamage: 25,
      hitstun: 24,
      blockstun: 16,
      reaction: 'knockdown',
      strength: 'heavy',
      hitstopFrames: SKILL_HS,
      knockback: 3,
    },
    {
      start: 30,
      end: 34,
      shape: arc(enhanced ? CORE_CONSTANTS.LUMBERJACK_ENHANCED_SHOCKWAVE_RADIUS : 4.0, 45, 0, 0.6),
      damage: 50,
      guardDamage: 15,
      hitstun: 24,
      blockstun: 12,
      reaction: 'knockdown',
      strength: 'heavy',
      hitstopFrames: SKILL_HS,
      knockback: 2.5,
    },
  ];
}

export const LUMBERJACK_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'lumberjack:light_1',
    startup: 9,
    totalFrames: 25,
    chainWindowEnd: 18,
    windows: [
      {
        start: 9,
        end: 10,
        shape: sph(1.3, 0.4),
        damage: 36,
        guardDamage: 8,
        hitstun: 17,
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
    moveId: 'lumberjack:light_2',
    startup: 11,
    totalFrames: 30,
    chainWindowEnd: 22,
    windows: [
      {
        start: 11,
        end: 13,
        shape: arc(2.2, 55),
        damage: 44,
        guardDamage: 10,
        hitstun: 18,
        blockstun: 11,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.8,
      },
    ],
    motion: [],
  },

  light_3: {
    moveId: 'lumberjack:light_3',
    startup: 13,
    totalFrames: 40,
    windows: [
      {
        start: 13,
        end: 16,
        shape: arc(2.3, 120),
        damage: 58,
        guardDamage: 12,
        hitstun: 24,
        blockstun: 12,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 6,
      },
    ],
    motion: [],
  },

  // 劈柴重斬：巨木慣性 ≥ 50 時改用霸體 8–22 變體（variants.ts）
  heavy: {
    moveId: 'lumberjack:heavy',
    startup: 22,
    totalFrames: 52,
    windows: [
      {
        start: 22,
        end: 24,
        shape: sph(1.5, 0.7, { yMin: 0, yMax: 2.2 }),
        damage: 115,
        guardDamage: 40,
        hitstun: 24,
        blockstun: 18,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 3,
      },
    ],
    motion: [],
  },

  // 鏈鋸連斬：每 7 幀 1 段 ×6，第 6 段 hit_heavy + guardBreak；active 期間前進 0.6m
  skill_1: {
    moveId: 'lumberjack:skill_1',
    startup: 14,
    totalFrames: 70,
    windows: [14, 21, 28, 35, 42, 49].map((start, i): HitWindow => {
      const isFinal = i === 5;
      return {
        start,
        end: isFinal ? 52 : start + 6,
        shape: sph(0.8, 0.45),
        damage: 13,
        guardDamage: 12,
        hitstun: isFinal ? 22 : 12,
        blockstun: 10,
        reaction: isFinal ? 'hit_heavy' : 'hit_light',
        strength: isFinal ? 'heavy' : 'light',
        hitstopFrames: isFinal ? SKILL_HS : LIGHT_HS,
        knockback: 1,
        ...(isFinal ? { guardBreak: true } : {}),
      };
    }),
    motion: [{ start: 14, end: 52, distance: 0.6, direction: 'forward' }],
  },

  skill_2: {
    moveId: 'lumberjack:skill_2',
    startup: 26,
    totalFrames: 62,
    windows: lumberjackShockwaveWindows(false),
    motion: [],
  },

  // 護林硬架：需巨木慣性 ≥ 20（扣 20）；霸體 0–40（傷害 ×0.6），吸收任一擊 → 跳到 44 反揮（算反擊）
  skill_3: {
    moveId: 'lumberjack:skill_3',
    startup: 48,
    totalFrames: 72,
    armor: [0, 40],
    armorDamageRatio: 0.6,
    armorCounterJumpTo: 44,
    windows: [
      {
        start: 48,
        end: 51,
        shape: arc(2.2, 100),
        damage: 80,
        guardDamage: 12,
        hitstun: 24,
        blockstun: 12,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 7,
      },
    ],
    motion: [],
  },

  // 崩山倒木・滿轉鏈鋸終結：40 + 35×5 + 95 = 310
  ultimate: lockUltimate({
    moveId: 'lumberjack:ultimate',
    totalFrames: 140,
    lock: [14, 22],
    lockDamage: 40,
    segments: [36, 46, 56, 66, 76],
    segmentDamage: 35,
    finalFrame: 100,
    finalDamage: 95,
    whiffJumpTo: 112,
    shape: sph(0.7, 0.5),
    motion: [{ start: 6, end: 18, distance: 2.2, direction: 'forward' }],
    invulnerable: [0, 10],
    armor: [0, 24],
  }),
};
