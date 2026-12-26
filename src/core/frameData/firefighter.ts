/**
 * 消防員（firefighter）角色調校與 8 招幀數據（SPEC §5.1–§5.2）。
 */

import { CORE_CONSTANTS } from '../constants';
import type { FighterTuning, MoveFrameData } from './types';
import type { AttackActionState } from '../../types/combat';

export const FIREFIGHTER_TUNING: FighterTuning = {
  maxHp: 1000,
  maxGuard: 100,
  walkSpeed: 4.4,
  dashDistance: 3.8,
  dashFrames: 18,
};

const LIGHT_HS = CORE_CONSTANTS.HITSTOP_LIGHT;
const HEAVY_HS = CORE_CONSTANTS.HITSTOP_HEAVY;
const SKILL_HS = CORE_CONSTANTS.HITSTOP_SKILL;

export const FIREFIGHTER_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'firefighter:light_1',
    startup: 8,
    totalFrames: 22,
    chainWindowEnd: 16,
    windows: [
      {
        start: 8,
        end: 9,
        shape: { kind: 'sphere', forward: 1.3, up: 0.9, right: 0, radius: 0.4 },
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

  light_2: {
    moveId: 'firefighter:light_2',
    startup: 9,
    totalFrames: 26,
    chainWindowEnd: 20,
    windows: [
      {
        start: 9,
        end: 11,
        shape: { kind: 'arc', radius: 1.9, halfAngleDeg: 70, yMin: 0, yMax: 1.9 },
        damage: 35,
        guardDamage: 8,
        hitstun: 16,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 2.0,
      },
    ],
    motion: [],
  },

  light_3: {
    moveId: 'firefighter:light_3',
    startup: 10,
    totalFrames: 32,
    windows: [
      {
        start: 10,
        end: 13,
        shape: { kind: 'sphere', forward: 0.8, up: 0.9, right: 0, radius: 0.4 },
        damage: 45,
        guardDamage: 10,
        hitstun: 22,
        blockstun: 12,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 6,
      },
    ],
    motion: [{ start: 6, end: 14, distance: 1.0, direction: 'forward' }],
  },

  heavy: {
    moveId: 'firefighter:heavy',
    startup: 18,
    totalFrames: 46,
    windows: [
      {
        start: 18,
        end: 21,
        shape: { kind: 'arc', radius: 2.0, halfAngleDeg: 110, yMin: 0, yMax: 1.9 },
        damage: 95,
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
    moveId: 'firefighter:skill_1',
    startup: 12,
    totalFrames: 42,
    windows: [],
    motion: [],
    spawns: [{ frame: 12, projectile: 'water_jet' }],
  },

  skill_2: {
    moveId: 'firefighter:skill_2',
    startup: 26,
    totalFrames: 55,
    windows: [
      {
        start: 26,
        end: 28,
        shape: { kind: 'sphere', forward: 1.4, up: 1.0, right: 0, radius: 0.6, yMin: 0, yMax: 2.2 },
        damage: 110,
        guardDamage: 100,
        hitstun: 24,
        blockstun: 16,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 3.5,
        guardBreak: true,
      },
    ],
    motion: [],
  },

  skill_3: {
    moveId: 'firefighter:skill_3',
    startup: 4,
    totalFrames: 30,
    invulnerable: [2, 16],
    windows: [],
    motion: [{ start: 6, end: 20, distance: 3.5, direction: 'side_back' }],
    spawns: [{ frame: 4, zone: 'smoke_screen' }],
  },

  ultimate: {
    moveId: 'firefighter:ultimate',
    startup: 30,
    totalFrames: 80,
    invulnerable: [0, 20],
    windows: [],
    motion: [],
    spawns: [{ frame: 30, projectile: 'water_dragon' }],
  },
};
