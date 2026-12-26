/**
 * 中華主廚（chef）角色調校與 8 招幀數據（SPEC §5.1–§5.2）。
 */

import { CORE_CONSTANTS } from '../constants';
import type { FighterTuning, MoveFrameData } from './types';
import type { AttackActionState } from '../../types/combat';

export const CHEF_TUNING: FighterTuning = {
  maxHp: 1000,
  maxGuard: 100,
  walkSpeed: 5.0,
  dashDistance: 4.2,
  dashFrames: 18,
};

const LIGHT_HS = CORE_CONSTANTS.HITSTOP_LIGHT;
const HEAVY_HS = CORE_CONSTANTS.HITSTOP_HEAVY;
const SKILL_HS = CORE_CONSTANTS.HITSTOP_SKILL;
const ULT_HIT_HS = CORE_CONSTANTS.HITSTOP_ULTIMATE_HIT;
const ULT_FINAL_HS = CORE_CONSTANTS.HITSTOP_ULTIMATE_FINAL;

export const CHEF_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'chef:light_1',
    startup: 6,
    totalFrames: 18,
    chainWindowEnd: 14,
    windows: [
      {
        start: 6,
        end: 7,
        shape: { kind: 'sphere', forward: 0.9, up: 0.9, right: 0, radius: 0.4 },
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
    moveId: 'chef:light_2',
    startup: 7,
    totalFrames: 22,
    chainWindowEnd: 17,
    windows: [
      {
        start: 7,
        end: 9,
        shape: { kind: 'arc', radius: 1.4, halfAngleDeg: 60, yMin: 0, yMax: 1.9 },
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
    moveId: 'chef:light_3',
    startup: 7,
    totalFrames: 32,
    windows: [
      {
        start: 7,
        end: 8,
        shape: { kind: 'sphere', forward: 1.1, up: 0.9, right: 0, radius: 0.4 },
        damage: 25,
        guardDamage: 8,
        hitstun: 20,
        blockstun: 12,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.2,
      },
      {
        start: 14,
        end: 15,
        shape: { kind: 'sphere', forward: 1.1, up: 0.9, right: 0, radius: 0.4 },
        damage: 35,
        guardDamage: 8,
        hitstun: 20,
        blockstun: 12,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 4,
      },
    ],
    motion: [],
  },

  heavy: {
    moveId: 'chef:heavy',
    startup: 16,
    totalFrames: 41,
    windows: [
      {
        start: 16,
        end: 18,
        shape: { kind: 'sphere', forward: 1.1, up: 0.9, right: 0, radius: 0.4, yMin: 0, yMax: 1.8 },
        damage: 90,
        guardDamage: 40,
        hitstun: 24,
        blockstun: 16,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 3.0,
      },
    ],
    motion: [],
  },

  skill_1: {
    moveId: 'chef:skill_1',
    startup: 14,
    totalFrames: 34,
    windows: [],
    motion: [],
    spawns: [{ frame: 14, projectile: 'oil_splash' }],
  },

  skill_2: {
    moveId: 'chef:skill_2',
    startup: 12,
    totalFrames: 70,
    windows: [
      {
        start: 12,
        end: 15,
        shape: { kind: 'sphere', forward: 0.7, up: 0.9, right: 0, radius: 0.5 },
        damage: 30,
        guardDamage: 8,
        hitstun: 20,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: SKILL_HS,
        knockback: 1.5,
      },
      {
        start: 26,
        end: 29,
        shape: { kind: 'sphere', forward: 0.7, up: 0.9, right: 0, radius: 0.5 },
        damage: 30,
        guardDamage: 8,
        hitstun: 20,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: SKILL_HS,
        knockback: 1.5,
      },
      {
        start: 40,
        end: 43,
        shape: { kind: 'sphere', forward: 0.7, up: 0.9, right: 0, radius: 0.5 },
        damage: 40,
        guardDamage: 8,
        hitstun: 20,
        blockstun: 10,
        reaction: 'launch',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 2.5,
      },
      {
        start: 52,
        end: 55,
        shape: { kind: 'sphere', forward: 0.7, up: 0.9, right: 0, radius: 0.5 },
        damage: 45,
        guardDamage: 8,
        hitstun: 20,
        blockstun: 10,
        reaction: 'launch',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 2.5,
        requiresHeatEnhanced: true,
      },
    ],
    motion: [
      { start: 8, end: 16, distance: 1.1, direction: 'forward', trackDegPerFrame: 12 },
      { start: 22, end: 30, distance: 1.1, direction: 'forward', trackDegPerFrame: 12 },
      { start: 36, end: 44, distance: 1.1, direction: 'forward', trackDegPerFrame: 12 },
    ],
  },

  skill_3: {
    moveId: 'chef:skill_3',
    startup: 8,
    totalFrames: 37,
    invulnerable: [0, 9],
    windows: [
      {
        start: 8,
        end: 12,
        shape: { kind: 'sphere', forward: 0.7, up: 1.6, right: 0, radius: 0.7 },
        damage: 70,
        guardDamage: 10,
        hitstun: 24,
        blockstun: 14,
        reaction: 'launch',
        launchVy: 9,
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 2.5,
      },
    ],
    motion: [],
  },

  ultimate: {
    moveId: 'chef:ultimate',
    startup: 10,
    totalFrames: 150,
    invulnerable: [0, 14],
    whiffJumpTo: 126,
    motion: [{ start: 6, end: 20, distance: 2.0, direction: 'forward' }],
    windows: [
      {
        start: 10,
        end: 20,
        shape: { kind: 'sphere', forward: 0.6, up: 0.9, right: 0, radius: 0.4 },
        damage: 40,
        guardDamage: 15,
        hitstun: 30,
        blockstun: 16,
        reaction: 'hit_heavy',
        strength: 'ultimate',
        hitstopFrames: ULT_HIT_HS,
        knockback: 0,
        lockTrigger: true,
      },
      ...[32, 42, 52, 62, 72, 82].map((f) => ({
        start: f,
        end: f,
        shape: { kind: 'sphere', forward: 0.6, up: 0.9, right: 0, radius: 0.4 } as const,
        damage: 30,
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
        start: 96,
        end: 96,
        shape: { kind: 'sphere', forward: 0.6, up: 0.9, right: 0, radius: 0.4 },
        damage: 90,
        guardDamage: 0,
        hitstun: 30,
        blockstun: 0,
        reaction: 'launch',
        launchVy: 9,
        strength: 'ultimate',
        hitstopFrames: ULT_FINAL_HS,
        knockback: 4.0,
        requiresLock: true,
      },
    ],
  },
};
