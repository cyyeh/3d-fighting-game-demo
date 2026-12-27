/**
 * 汽修技師（mechanic）角色調校與 8 招幀數據（docs/expansion-12-spec.md §2.3.2）。
 * 機制 torque_charge 扭力增壓：近戰命中 +10、被防 +4；滿 100 進入 300 幀超載（削防 ×1.5、skill_1 第 4 段 guardBreak）。
 */

import type { AttackActionState } from '../../types/combat';
import { HEAVY_HS, LIGHT_HS, SKILL_HS, arc, lockUltimate, sph } from './builders';
import type { FighterTuning, HitWindow, MoveFrameData } from './types';

export const MECHANIC_TUNING: FighterTuning = {
  maxHp: 1000,
  maxGuard: 100,
  walkSpeed: 4.8,
  dashDistance: 4.2,
  dashFrames: 18,
};

/** 氣動渦輪突刺 4 段（每 5 幀一段，第 4 段 hit_heavy）。 */
function turboWindows(overdrive: boolean): HitWindow[] {
  return [12, 17, 22, 27].map((start, i): HitWindow => {
    const isFinal = i === 3;
    return {
      start,
      end: isFinal ? 27 : start + 4,
      shape: sph(0.6, 0.4),
      damage: 18,
      guardDamage: 12,
      hitstun: isFinal ? 20 : 14,
      blockstun: 10,
      reaction: isFinal ? 'hit_heavy' : 'hit_light',
      strength: isFinal ? 'heavy' : 'light',
      hitstopFrames: isFinal ? SKILL_HS : LIGHT_HS,
      knockback: isFinal ? 4 : 1,
      ...(isFinal && overdrive ? { guardBreak: true } : {}),
    };
  });
}

/** 扭力超載中第 4 段 guardBreak（variants.ts 使用）。 */
export const MECHANIC_SKILL1_OVERDRIVE_WINDOWS: readonly HitWindow[] = turboWindows(true);

export const MECHANIC_FRAME_DATA: Readonly<Record<AttackActionState, MoveFrameData>> = {
  light_1: {
    moveId: 'mechanic:light_1',
    startup: 7,
    totalFrames: 20,
    chainWindowEnd: 15,
    windows: [
      {
        start: 7,
        end: 8,
        shape: sph(1.2, 0.4),
        damage: 30,
        guardDamage: 7,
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
    moveId: 'mechanic:light_2',
    startup: 8,
    totalFrames: 24,
    chainWindowEnd: 18,
    windows: [
      {
        start: 8,
        end: 10,
        shape: arc(1.6, 65),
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
    moveId: 'mechanic:light_3',
    startup: 10,
    totalFrames: 36,
    windows: [
      {
        start: 10,
        end: 11,
        shape: sph(1.2, 0.4),
        damage: 24,
        guardDamage: 7,
        hitstun: 18,
        blockstun: 11,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: LIGHT_HS,
        knockback: 1.2,
      },
      {
        start: 16,
        end: 17,
        shape: sph(1.2, 0.4),
        damage: 36,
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
    moveId: 'mechanic:heavy',
    startup: 19,
    totalFrames: 48,
    windows: [
      {
        start: 19,
        end: 21,
        shape: sph(1.3, 0.5, { yMin: 0, yMax: 2 }),
        damage: 100,
        guardDamage: 40,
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

  skill_1: {
    moveId: 'mechanic:skill_1',
    startup: 12,
    totalFrames: 52,
    windows: turboWindows(false),
    motion: [{ start: 4, end: 14, distance: 2.8, direction: 'forward' }],
  },

  // 潤滑機油漬：第 14 幀於前方 2.5m 生成 oil_slick；本招無直接判定
  skill_2: {
    moveId: 'mechanic:skill_2',
    startup: 14,
    totalFrames: 36,
    windows: [],
    motion: [],
    spawns: [{ frame: 14, zone: 'oil_slick', zoneForward: 2.5 }],
  },

  skill_3: {
    moveId: 'mechanic:skill_3',
    startup: 9,
    totalFrames: 40,
    invulnerable: [0, 10],
    windows: [
      {
        start: 9,
        end: 13,
        shape: sph(0.7, 0.7, { up: 1.5 }),
        damage: 72,
        guardDamage: 12,
        hitstun: 24,
        blockstun: 14,
        reaction: 'launch',
        launchVy: 9.5,
        strength: 'heavy',
        hitstopFrames: SKILL_HS,
        knockback: 2.5,
      },
    ],
    motion: [],
  },

  // 全缸超載・極限扭力連擊：40 + 30×6 + 90 = 310
  ultimate: lockUltimate({
    moveId: 'mechanic:ultimate',
    totalFrames: 140,
    lock: [12, 20],
    lockDamage: 40,
    segments: [34, 44, 54, 64, 74, 84],
    segmentDamage: 30,
    finalFrame: 102,
    finalDamage: 90,
    whiffJumpTo: 116,
    shape: sph(0.6, 0.4),
    motion: [{ start: 6, end: 18, distance: 2.2, direction: 'forward' }],
    invulnerable: [0, 14],
  }),
};
