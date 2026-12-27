/**
 * 鎮暴警員（police）角色調校與 8 招幀數據（docs/expansion-12-spec.md §2.3.1）。
 * 機制 riot_stance 防線韌性：盾擊命中 +5、成功防禦 +10；滿值時 skill_1 附 guardBreak、受到削防 ×0.5。
 */

import type { AttackActionState } from '../../types/combat';
import { HEAVY_HS, LIGHT_HS, SKILL_HS, arc, lockUltimate, sph } from './builders';
import type { FighterTuning, MoveFrameData } from './types';

export const POLICE_TUNING: FighterTuning = {
  maxHp: 1050,
  maxGuard: 120,
  walkSpeed: 4.2,
  dashDistance: 3.6,
  dashFrames: 19,
};

export const POLICE_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'police:light_1',
    startup: 8,
    totalFrames: 22,
    chainWindowEnd: 16,
    windows: [
      {
        start: 8,
        end: 9,
        shape: sph(1.1, 0.4),
        damage: 32,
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
    moveId: 'police:light_2',
    startup: 9,
    totalFrames: 26,
    chainWindowEnd: 20,
    windows: [
      {
        start: 9,
        end: 11,
        shape: arc(1.4, 70),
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
    moveId: 'police:light_3',
    startup: 11,
    totalFrames: 34,
    windows: [
      {
        start: 11,
        end: 13,
        shape: sph(1.2, 0.4),
        damage: 46,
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
    moveId: 'police:heavy',
    startup: 18,
    totalFrames: 46,
    windows: [
      {
        start: 18,
        end: 20,
        shape: sph(1.0, 0.5, { yMin: 0, yMax: 1.9 }),
        damage: 95,
        guardDamage: 35,
        hitstun: 24,
        blockstun: 16,
        reaction: 'knockdown',
        strength: 'heavy',
        hitstopFrames: HEAVY_HS,
        knockback: 3,
      },
    ],
    motion: [{ start: 10, end: 18, distance: 0.6, direction: 'forward' }],
  },

  // 盾牆衝撞：霸體 4–24（傷害 ×0.7）；防線韌性滿值時改用 guardBreak 變體（variants.ts）
  skill_1: {
    moveId: 'police:skill_1',
    startup: 12,
    totalFrames: 50,
    armor: [4, 24],
    armorDamageRatio: 0.7,
    windows: [
      {
        start: 12,
        end: 22,
        shape: sph(0.6, 0.6),
        damage: 80,
        guardDamage: 30,
        hitstun: 24,
        blockstun: 14,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 8,
      },
    ],
    motion: [{ start: 6, end: 22, distance: 3.0, direction: 'forward' }],
  },

  // 閃光震撼彈：第 16 幀生成 flashbang（拋物線，爆閃 paralysis 40）
  skill_2: {
    moveId: 'police:skill_2',
    startup: 16,
    totalFrames: 40,
    windows: [],
    motion: [],
    spawns: [{ frame: 16, projectile: 'flashbang' }],
  },

  // 防線反制：反制架式 4–40，被擊中不受傷 → fortify 300 幀並跳到 42 出盾擊（算反擊）
  skill_3: {
    moveId: 'police:skill_3',
    startup: 46,
    totalFrames: 64,
    counterStance: [4, 40],
    counterJumpTo: 42,
    windows: [
      {
        start: 46,
        end: 49,
        shape: sph(0.8, 0.5),
        damage: 70,
        guardDamage: 10,
        hitstun: 24,
        blockstun: 12,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 6,
      },
    ],
    motion: [{ start: 42, end: 46, distance: 0.5, direction: 'forward' }],
  },

  // 特勤鎮壓・鐵壁突圍：40 + 45×4 + 90 = 310
  ultimate: lockUltimate({
    moveId: 'police:ultimate',
    totalFrames: 130,
    lock: [14, 22],
    lockDamage: 40,
    segments: [40, 54, 68, 82],
    segmentDamage: 45,
    finalFrame: 100,
    finalDamage: 90,
    whiffJumpTo: 108,
    shape: sph(0.6, 0.6),
    motion: [{ start: 8, end: 20, distance: 2.6, direction: 'forward' }],
    invulnerable: [0, 12],
    armor: [0, 30],
  }),
};
