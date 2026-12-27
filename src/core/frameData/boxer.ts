/**
 * 職業拳擊手（boxer）角色調校與 8 招幀數據（docs/expansion-12-spec.md §2.3.5）。
 * 機制 ring_rhythm 連擊節奏：45 幀內連續命中 +12、否則 +6；滿值時 skill_2 附 guardBreak、輕攻擊擊中硬直 +4。
 */

import type { AttackActionState } from '../../types/combat';
import { CORE_CONSTANTS } from '../constants';
import { HEAVY_HS, LIGHT_HS, SKILL_HS, arc, lockUltimate, sph } from './builders';
import type { FighterTuning, MoveFrameData } from './types';

export const BOXER_TUNING: FighterTuning = {
  maxHp: 1000,
  maxGuard: 110,
  walkSpeed: 5.0,
  dashDistance: 4.0,
  dashFrames: 16,
};

export const BOXER_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'boxer:light_1',
    startup: 4,
    totalFrames: 15,
    chainWindowEnd: 11,
    windows: [
      {
        start: 4,
        end: 5,
        shape: sph(0.75, 0.35),
        damage: 22,
        guardDamage: 4,
        hitstun: 14,
        blockstun: 9,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.0,
      },
    ],
    motion: [],
  },

  light_2: {
    moveId: 'boxer:light_2',
    startup: 6,
    totalFrames: 19,
    chainWindowEnd: 14,
    windows: [
      {
        start: 6,
        end: 7,
        shape: sph(0.85, 0.35),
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

  light_3: {
    moveId: 'boxer:light_3',
    startup: 7,
    totalFrames: 30,
    windows: [
      {
        start: 7,
        end: 8,
        shape: arc(1.2, 70),
        damage: 22,
        guardDamage: 5,
        hitstun: 17,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.0,
      },
      {
        start: 13,
        end: 14,
        shape: arc(1.2, 70),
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
    moveId: 'boxer:heavy',
    startup: 14,
    totalFrames: 38,
    windows: [
      {
        start: 14,
        end: 16,
        shape: sph(0.8, 0.4),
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
    motion: [{ start: 6, end: 14, distance: 0.6, direction: 'forward' }],
  },

  // 搖閃上鉤拳：無敵 0–10（搖閃）
  skill_1: {
    moveId: 'boxer:skill_1',
    startup: 10,
    totalFrames: 40,
    invulnerable: [0, 10],
    windows: [
      {
        start: 10,
        end: 13,
        shape: sph(0.65, 0.55, { up: 1.3 }),
        damage: 75,
        guardDamage: 12,
        hitstun: 24,
        blockstun: 14,
        reaction: 'launch',
        launchVy: 9,
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 2.5,
      },
    ],
    motion: [{ start: 2, end: 10, distance: 0.5, direction: 'forward' }],
  },

  // 重砲肝臟擊：gd 55；連擊節奏強化中改用 guardBreak 變體（variants.ts）
  skill_2: {
    moveId: 'boxer:skill_2',
    startup: 16,
    totalFrames: 46,
    windows: [
      {
        start: 16,
        end: 18,
        shape: sph(0.7, 0.4),
        damage: 95,
        guardDamage: 55,
        hitstun: 30,
        blockstun: 18,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 3,
      },
    ],
    motion: [{ start: 6, end: 16, distance: 1.2, direction: 'forward' }],
  },

  // 巔峰步法：需連擊節奏 ≥ 30（扣 30）；第 8 幀 adrenaline 360 幀、0.2
  skill_3: {
    moveId: 'boxer:skill_3',
    startup: 8,
    totalFrames: 26,
    windows: [],
    motion: [],
    spawns: [
      {
        frame: 8,
        status: 'adrenaline',
        statusFrames: CORE_CONSTANTS.BOXER_ADRENALINE_FRAMES,
        statusMagnitude: CORE_CONSTANTS.BOXER_ADRENALINE_MAGNITUDE,
      },
    ],
  },

  // 十秒讀秒・冠軍連打終結：30 + 22×8 + 104 = 310
  ultimate: lockUltimate({
    moveId: 'boxer:ultimate',
    totalFrames: 136,
    lock: [8, 16],
    lockDamage: 30,
    segments: [26, 32, 38, 44, 50, 56, 62, 68],
    segmentDamage: 22,
    finalFrame: 96,
    finalDamage: 104,
    whiffJumpTo: 108,
    shape: sph(0.6, 0.4),
    motion: [{ start: 4, end: 14, distance: 2.4, direction: 'forward' }],
    invulnerable: [0, 10],
  }),
};
