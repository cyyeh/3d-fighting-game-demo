/**
 * 外科醫師（surgeon）角色調校與 8 招幀數據（SPEC §5.1–§5.2）。
 */

import { CORE_CONSTANTS } from '../constants';
import type { FighterTuning, MoveFrameData } from './types';
import type { AttackActionState } from '../../types/combat';

export const SURGEON_TUNING: FighterTuning = {
  maxHp: 950,
  maxGuard: 90,
  walkSpeed: 5.2,
  dashDistance: 4.5,
  dashFrames: 18,
};

const LIGHT_HS = CORE_CONSTANTS.HITSTOP_LIGHT;
const HEAVY_HS = CORE_CONSTANTS.HITSTOP_HEAVY;
const SKILL_HS = CORE_CONSTANTS.HITSTOP_SKILL;
const ULT_HIT_HS = CORE_CONSTANTS.HITSTOP_ULTIMATE_HIT;
const ULT_FINAL_HS = CORE_CONSTANTS.HITSTOP_ULTIMATE_FINAL;

export const SURGEON_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'surgeon:light_1',
    startup: 5,
    totalFrames: 16,
    chainWindowEnd: 12,
    windows: [
      {
        start: 5,
        end: 6,
        shape: { kind: 'sphere', forward: 0.85, up: 0.9, right: 0, radius: 0.35 },
        damage: 26,
        guardDamage: 5,
        hitstun: 15,
        blockstun: 9,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.4,
      },
    ],
    motion: [],
  },

  light_2: {
    moveId: 'surgeon:light_2',
    startup: 6,
    totalFrames: 19,
    chainWindowEnd: 14,
    windows: [
      {
        start: 6,
        end: 7,
        shape: { kind: 'arc', radius: 1.2, halfAngleDeg: 55, yMin: 0, yMax: 1.9 },
        damage: 28,
        guardDamage: 5,
        hitstun: 15,
        blockstun: 9,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.6,
      },
    ],
    motion: [],
  },

  light_3: {
    moveId: 'surgeon:light_3',
    startup: 9,
    totalFrames: 28,
    windows: [
      {
        start: 9,
        end: 11,
        shape: { kind: 'sphere', forward: 0.95, up: 0.9, right: 0, radius: 0.35 },
        damage: 42,
        guardDamage: 8,
        hitstun: 20,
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
    moveId: 'surgeon:heavy',
    startup: 14,
    totalFrames: 37,
    windows: [
      {
        start: 14,
        end: 16,
        shape: { kind: 'sphere', forward: 0.75, up: 0.9, right: 0, radius: 0.35 },
        damage: 85,
        guardDamage: 30,
        hitstun: 24,
        blockstun: 16,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 3.5,
      },
    ],
    motion: [],
  },

  skill_1: {
    moveId: 'surgeon:skill_1',
    startup: 7,
    totalFrames: 28,
    motion: [{ start: 2, end: 10, distance: 2.7, direction: 'forward' }],
    windows: [
      {
        start: 7,
        end: 10,
        shape: { kind: 'sphere', forward: 0.45, up: 0.9, right: 0, radius: 0.35 },
        damage: 55,
        guardDamage: 10,
        hitstun: 22,
        blockstun: 10,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 3.0,
      },
    ],
  },

  skill_2: {
    moveId: 'surgeon:skill_2',
    startup: 12,
    totalFrames: 39,
    windows: [
      {
        start: 12,
        end: 14,
        shape: { kind: 'sphere', forward: 0.65, up: 0.9, right: 0, radius: 0.35 },
        damage: 60,
        guardDamage: 45,
        hitstun: CORE_CONSTANTS.SURGEON_AED_PARALYSIS_FRAMES,
        blockstun: 16,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 1.5,
        appliesStatus: {
          kind: 'paralysis',
          durationFrames: CORE_CONSTANTS.SURGEON_AED_PARALYSIS_FRAMES,
          magnitude: 1,
        },
      },
    ],
    motion: [],
  },

  skill_3: {
    moveId: 'surgeon:skill_3',
    startup: 10,
    totalFrames: 24,
    windows: [],
    motion: [],
    spawns: [{ frame: 10, status: 'adrenaline' }],
  },

  ultimate: {
    moveId: 'surgeon:ultimate',
    startup: 25,
    totalFrames: 140,
    counterStance: [0, 20],
    whiffJumpTo: 120,
    motion: [{ start: 21, end: 33, distance: 3.0, direction: 'forward' }],
    windows: [
      {
        start: 25,
        end: 33,
        shape: { kind: 'sphere', forward: 0.6, up: 0.9, right: 0, radius: 0.4 },
        damage: 50,
        guardDamage: 15,
        hitstun: 30,
        blockstun: 16,
        reaction: 'hit_heavy',
        strength: 'ultimate',
        hitstopFrames: ULT_HIT_HS,
        knockback: 0,
        lockTrigger: true,
      },
      ...[50, 66, 82].map((f) => ({
        start: f,
        end: f,
        shape: { kind: 'sphere', forward: 0.6, up: 0.9, right: 0, radius: 0.4 } as const,
        damage: 50,
        guardDamage: 0,
        hitstun: 30,
        blockstun: 0,
        reaction: 'hit_heavy' as const,
        strength: 'ultimate' as const,
        hitstopFrames: ULT_HIT_HS,
        knockback: 0,
        requiresLock: true,
      })),
      {
        start: 104,
        end: 104,
        shape: { kind: 'sphere', forward: 0.6, up: 0.9, right: 0, radius: 0.4 },
        damage: 110,
        guardDamage: 0,
        hitstun: 30,
        blockstun: 0,
        reaction: 'knockdown',
        strength: 'ultimate',
        hitstopFrames: ULT_FINAL_HS,
        knockback: 3.0,
        requiresLock: true,
        appliesStatus: {
          kind: 'paralysis',
          durationFrames: CORE_CONSTANTS.SURGEON_ULT_PARALYSIS_FRAMES,
          magnitude: 1,
        },
      },
    ],
  },
};
