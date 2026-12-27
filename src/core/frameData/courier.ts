/**
 * 城市外送員（courier）角色調校與 8 招幀數據（docs/expansion-12-spec.md §2.3.4）。
 * 機制 delivery_combo 準點動能：高速移動每秒 +10、命中 +8、受擊 −20；滿值時走速 ×1.15、極速甩尾第 3 段生效。
 */

import type { AttackActionState } from '../../types/combat';
import { HEAVY_HS, LIGHT_HS, SKILL_HS, arc, lockUltimate, sph } from './builders';
import type { FighterTuning, MoveFrameData } from './types';

export const COURIER_TUNING: FighterTuning = {
  maxHp: 920,
  maxGuard: 90,
  walkSpeed: 5.6,
  dashDistance: 5.0,
  dashFrames: 16,
};

export const COURIER_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'courier:light_1',
    startup: 5,
    totalFrames: 17,
    chainWindowEnd: 12,
    windows: [
      {
        start: 5,
        end: 6,
        shape: sph(0.85, 0.35),
        damage: 26,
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

  light_2: {
    moveId: 'courier:light_2',
    startup: 8,
    totalFrames: 24,
    chainWindowEnd: 18,
    windows: [
      {
        start: 8,
        end: 10,
        shape: arc(1.9, 55),
        damage: 32,
        guardDamage: 6,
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
    moveId: 'courier:light_3',
    startup: 9,
    totalFrames: 34,
    windows: [
      {
        start: 9,
        end: 10,
        shape: arc(1.9, 90),
        damage: 22,
        guardDamage: 6,
        hitstun: 18,
        blockstun: 11,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.2,
      },
      {
        start: 15,
        end: 17,
        shape: arc(1.9, 90),
        damage: 34,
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
    moveId: 'courier:heavy',
    startup: 15,
    totalFrames: 40,
    windows: [
      {
        start: 15,
        end: 17,
        shape: sph(0.8, 0.4),
        damage: 85,
        guardDamage: 28,
        hitstun: 24,
        blockstun: 16,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 3,
      },
    ],
    motion: [{ start: 8, end: 15, distance: 0.5, direction: 'forward' }],
  },

  // 極速甩尾：3.6m 追向對手（3–15、追蹤 10°/幀）、無敵 3–9；第 3 段只在準點動能強化中生效
  skill_1: {
    moveId: 'courier:skill_1',
    startup: 10,
    totalFrames: 44,
    invulnerable: [3, 9],
    windows: [
      {
        start: 10,
        end: 13,
        shape: sph(0.6, 0.5),
        damage: 30,
        guardDamage: 8,
        hitstun: 18,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: SKILL_HS,
        knockback: 1.5,
      },
      {
        start: 18,
        end: 21,
        shape: sph(0.6, 0.5),
        damage: 40,
        guardDamage: 10,
        hitstun: 22,
        blockstun: 12,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 6,
      },
      {
        start: 26,
        end: 28,
        shape: sph(0.6, 0.5),
        damage: 30,
        guardDamage: 8,
        hitstun: 24,
        blockstun: 12,
        reaction: 'launch',
        launchVy: 8.5,
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 2.5,
        requiresEnhanced: true,
      },
    ],
    motion: [{ start: 3, end: 15, distance: 3.6, direction: 'forward', trackDegPerFrame: 10 }],
  },

  // 保溫箱重砸：guardBreak
  skill_2: {
    moveId: 'courier:skill_2',
    startup: 22,
    totalFrames: 52,
    windows: [
      {
        start: 22,
        end: 24,
        shape: sph(0.9, 0.6, { yMin: 0, yMax: 2 }),
        damage: 100,
        guardDamage: 0,
        hitstun: 24,
        blockstun: 16,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 3,
        guardBreak: true,
      },
    ],
    motion: [{ start: 10, end: 20, distance: 1.0, direction: 'forward' }],
  },

  // 急煞滑踢：下段判定 y 0–0.6（跳躍可躲）
  skill_3: {
    moveId: 'courier:skill_3',
    startup: 8,
    totalFrames: 42,
    windows: [
      {
        start: 8,
        end: 18,
        shape: sph(0.5, 0.5, { up: 0.3, yMin: 0, yMax: 0.6 }),
        damage: 60,
        guardDamage: 12,
        hitstun: 24,
        blockstun: 14,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 3,
      },
    ],
    motion: [{ start: 4, end: 16, distance: 3.0, direction: 'forward' }],
  },

  // 五星好評・極速連環快遞：35 + 30×6 + 95 = 310
  ultimate: lockUltimate({
    moveId: 'courier:ultimate',
    totalFrames: 130,
    lock: [8, 18],
    lockDamage: 35,
    segments: [30, 38, 46, 54, 62, 70],
    segmentDamage: 30,
    finalFrame: 90,
    finalDamage: 95,
    whiffJumpTo: 104,
    shape: sph(0.6, 0.4),
    motion: [{ start: 4, end: 16, distance: 3.4, direction: 'forward' }],
    invulnerable: [0, 12],
  }),
};
