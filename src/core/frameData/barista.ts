/**
 * 精品咖啡師（barista）角色調校與 8 招幀數據（docs/expansion-12-spec.md §2.3.6）。
 * 機制 steam_bar 萃取蒸氣壓：45 幀未用蒸氣招式後每秒 +8；skill_1 −35、skill_2 −15、必殺消耗全部。
 */

import type { AttackActionState } from '../../types/combat';
import { CORE_CONSTANTS } from '../constants';
import { HEAVY_HS, LIGHT_HS, SKILL_HS, arc, sph } from './builders';
import type { FighterTuning, MoveFrameData } from './types';

export const BARISTA_TUNING: FighterTuning = {
  maxHp: 950,
  maxGuard: 95,
  walkSpeed: 4.8,
  dashDistance: 4.4,
  dashFrames: 18,
};

export const BARISTA_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'barista:light_1',
    startup: 6,
    totalFrames: 18,
    chainWindowEnd: 13,
    windows: [
      {
        start: 6,
        end: 7,
        shape: sph(0.9, 0.4),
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

  light_2: {
    moveId: 'barista:light_2',
    startup: 8,
    totalFrames: 23,
    chainWindowEnd: 17,
    windows: [
      {
        start: 8,
        end: 10,
        shape: arc(1.3, 60),
        damage: 32,
        guardDamage: 6,
        hitstun: 16,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.6,
      },
    ],
    motion: [],
  },

  light_3: {
    moveId: 'barista:light_3',
    startup: 10,
    totalFrames: 32,
    windows: [
      {
        start: 10,
        end: 12,
        shape: sph(1.0, 0.4),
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
    moveId: 'barista:heavy',
    startup: 17,
    totalFrames: 44,
    windows: [
      {
        start: 17,
        end: 20,
        shape: arc(1.6, 100),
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

  // 9 Bar 高壓蒸氣：扣蒸氣壓 35；第 12 幀生成 steam_blast，結束處生成 steam_cloud（弱化時不生成）
  skill_1: {
    moveId: 'barista:skill_1',
    startup: 12,
    totalFrames: 40,
    windows: [],
    motion: [],
    spawns: [{ frame: 12, projectile: 'steam_blast' }],
  },

  // 滾燙濃縮潑灑：需蒸氣壓 ≥ 15（扣 15）；命中 burn_slow 120 幀、0.3
  skill_2: {
    moveId: 'barista:skill_2',
    startup: 11,
    totalFrames: 36,
    windows: [
      {
        start: 11,
        end: 14,
        shape: arc(2.4, 40),
        damage: 45,
        guardDamage: 10,
        hitstun: 18,
        blockstun: 12,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: SKILL_HS,
        knockback: 2,
        appliesStatus: {
          kind: 'burn_slow',
          durationFrames: CORE_CONSTANTS.BARISTA_BURN_SLOW_FRAMES,
          magnitude: CORE_CONSTANTS.BARISTA_BURN_SLOW_MAGNITUDE,
        },
      },
    ],
    motion: [],
  },

  // 旋風打發：反制架式 2–22，被擊中不受傷並跳到 26；迴旋擊算反擊
  skill_3: {
    moveId: 'barista:skill_3',
    startup: 30,
    totalFrames: 54,
    counterStance: [2, 22],
    counterJumpTo: 26,
    windows: [
      {
        start: 30,
        end: 33,
        shape: arc(1.8, 180),
        damage: 70,
        guardDamage: 10,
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

  // 極致萃取・高壓蒸氣爆沖：無敵 0–24；第 28 幀生成必殺版 steam_blast（35×5 + 125 = 300）
  ultimate: {
    moveId: 'barista:ultimate',
    startup: 28,
    totalFrames: 84,
    invulnerable: [0, 24],
    windows: [],
    motion: [],
    spawns: [{ frame: 28, projectile: 'steam_blast' }],
  },
};
