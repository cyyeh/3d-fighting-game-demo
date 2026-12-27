/**
 * 建築工人（worker）角色調校與 8 招幀數據（SPEC §5.1–§5.2）。
 */

import { CORE_CONSTANTS } from '../constants';
import type { FighterTuning, MoveFrameData } from './types';
import type { AttackActionState } from '../../types/combat';

export const WORKER_TUNING: FighterTuning = {
  maxHp: 1100,
  maxGuard: 120,
  walkSpeed: 3.8,
  dashDistance: 3.4,
  dashFrames: 20,
};

const LIGHT_HS = CORE_CONSTANTS.HITSTOP_LIGHT;
const HEAVY_HS = CORE_CONSTANTS.HITSTOP_HEAVY;
const SKILL_HS = CORE_CONSTANTS.HITSTOP_SKILL;
const ULT_HIT_HS = CORE_CONSTANTS.HITSTOP_ULTIMATE_HIT;
const ULT_FINAL_HS = CORE_CONSTANTS.HITSTOP_ULTIMATE_FINAL;

export const WORKER_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'worker:light_1',
    startup: 9,
    totalFrames: 25,
    chainWindowEnd: 18,
    windows: [
      {
        start: 9,
        end: 10,
        shape: { kind: 'sphere', forward: 1.2, up: 0.9, right: 0, radius: 0.4 },
        damage: 38,
        guardDamage: 8,
        hitstun: 17,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 2.0,
      },
    ],
    motion: [],
  },

  light_2: {
    moveId: 'worker:light_2',
    startup: 11,
    totalFrames: 30,
    chainWindowEnd: 22,
    windows: [
      {
        start: 11,
        end: 13,
        shape: { kind: 'arc', radius: 1.9, halfAngleDeg: 50, yMin: 0, yMax: 1.9 },
        damage: 45,
        guardDamage: 10,
        hitstun: 18,
        blockstun: 11,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 2.2,
      },
    ],
    motion: [],
  },

  light_3: {
    moveId: 'worker:light_3',
    startup: 12,
    totalFrames: 37,
    windows: [
      {
        start: 12,
        end: 14,
        shape: { kind: 'sphere', forward: 1.5, up: 0.9, right: 0, radius: 0.5 },
        damage: 55,
        guardDamage: 12,
        hitstun: 24,
        blockstun: 12,
        reaction: 'launch',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 2.5,
      },
    ],
    motion: [],
  },

  heavy: {
    moveId: 'worker:heavy',
    startup: 22,
    totalFrames: 51,
    windows: [
      {
        start: 22,
        end: 24,
        shape: { kind: 'sphere', forward: 1.4, up: 0.3, right: 0, radius: 1.1, yMin: 0, yMax: 0.6 },
        damage: 110,
        guardDamage: 35,
        hitstun: 24,
        blockstun: 18,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 3.5,
      },
    ],
    motion: [],
  },

  skill_1: {
    moveId: 'worker:skill_1',
    startup: 14,
    totalFrames: 61,
    armor: [0, 16],
    windows: [
      {
        start: 14,
        end: 18,
        shape: { kind: 'arc', radius: 2.4, halfAngleDeg: 180, yMin: 0, yMax: 1.9 },
        damage: 45,
        guardDamage: 15,
        hitstun: 22,
        blockstun: 12,
        reaction: 'hit_light',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 2.0,
      },
      {
        start: 32,
        end: 36,
        shape: { kind: 'arc', radius: 2.4, halfAngleDeg: 180, yMin: 0, yMax: 1.9 },
        damage: 55,
        guardDamage: 15,
        hitstun: 22,
        blockstun: 12,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 7,
      },
    ],
    motion: [],
  },

  skill_2: {
    moveId: 'worker:skill_2',
    startup: 12,
    totalFrames: 68,
    motion: [{ start: 12, end: 47, distance: 0.4, direction: 'forward' }],
    windows: [0, 1, 2, 3, 4, 5].map((i) => {
      const start = 12 + i * 6;
      const isFinal = i === 5;
      return {
        start,
        end: start + 5,
        shape: { kind: 'sphere', forward: 0.6, up: 0.9, right: 0, radius: 0.4 } as const,
        damage: 14,
        guardDamage: 12,
        hitstun: isFinal ? 20 : 12,
        blockstun: 10,
        reaction: isFinal ? ('hit_heavy' as const) : ('hit_light' as const),
        strength: isFinal ? ('heavy' as const) : ('light' as const),
        hitstopFrames: isFinal ? SKILL_HS : LIGHT_HS,
        knockback: 1,
        guardBreak: isFinal,
      };
    }),
  },

  skill_3: {
    moveId: 'worker:skill_3',
    startup: 78,
    totalFrames: 100,
    armor: [0, 71],
    armorDamageRatio: CORE_CONSTANTS.WORKER_HELMET_STANCE_DAMAGE_RATIO,
    armorCounterJumpTo: CORE_CONSTANTS.WORKER_HELMET_COUNTER_JUMP_FRAME,
    windows: [
      {
        start: 78,
        end: 81,
        shape: { kind: 'sphere', forward: 0.6, up: 0.9, right: 0, radius: 0.4 },
        damage: 70,
        guardDamage: 10,
        hitstun: 24,
        blockstun: 12,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 4.0,
      },
    ],
    motion: [],
  },

  ultimate: {
    moveId: 'worker:ultimate',
    startup: 50,
    totalFrames: 98,
    armor: [0, 97],
    armorIgnoresHelmet: true,
    airborne: [10, 50],
    motion: [{ start: 10, end: 50, distance: 2.0, direction: 'toward_target' }],
    windows: [
      {
        start: 50,
        end: 52,
        shape: { kind: 'sphere', forward: 0, up: 0.9, right: 0, radius: 1.2 },
        damage: 120,
        guardDamage: 25,
        hitstun: 24,
        blockstun: 18,
        reaction: 'launch',
        launchVy: 8,
        strength: 'ultimate',
        hitstopFrames: ULT_HIT_HS,
        knockback: 3.0,
      },
      {
        start: 54,
        end: 58,
        shape: { kind: 'arc', radius: 4.0, halfAngleDeg: 180, yMin: 0, yMax: 1.0 },
        damage: 150,
        guardDamage: 25,
        hitstun: 28,
        blockstun: 18,
        reaction: 'launch',
        launchVy: 9,
        strength: 'ultimate',
        hitstopFrames: ULT_FINAL_HS,
        knockback: 5.0,
      },
    ],
  },
};
