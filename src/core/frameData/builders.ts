/**
 * 12-expansion 幀數據共用建構輔助（docs/expansion-12-spec.md §2.0 形狀記法）。
 * 純函式、零執行期依賴；只在模組載入時建表一次。
 */

import type { HitReaction, MoveId } from '../../types/combat';
import { CORE_CONSTANTS } from '../constants';
import type { HitWindow, HitboxShape, MotionSegment, MoveFrameData } from './types';

export const LIGHT_HS = CORE_CONSTANTS.HITSTOP_LIGHT;
export const HEAVY_HS = CORE_CONSTANTS.HITSTOP_HEAVY;
export const SKILL_HS = CORE_CONSTANTS.HITSTOP_SKILL;
export const ULT_HIT_HS = CORE_CONSTANTS.HITSTOP_ULTIMATE_HIT;
export const ULT_FINAL_HS = CORE_CONSTANTS.HITSTOP_ULTIMATE_FINAL;

/** `sph(f, r)`：前方 f 公尺、半徑 r、高度 up（預設 0.9），可選高度裁切。 */
export function sph(
  forward: number,
  radius: number,
  opts?: { up?: number; yMin?: number; yMax?: number },
): HitboxShape {
  const shape: { kind: 'sphere'; forward: number; up: number; right: number; radius: number; yMin?: number; yMax?: number } = {
    kind: 'sphere',
    forward,
    up: opts?.up ?? 0.9,
    right: 0,
    radius,
  };
  if (opts?.yMin !== undefined) shape.yMin = opts.yMin;
  if (opts?.yMax !== undefined) shape.yMax = opts.yMax;
  return shape;
}

/** `arc(R, ±θ)`：以腳底為圓心，預設 y 0–1.9。 */
export function arc(radius: number, halfAngleDeg: number, yMin = 0, yMax = 1.9): HitboxShape {
  return { kind: 'arc', radius, halfAngleDeg, yMin, yMax };
}

export interface LockUltimateSpec {
  readonly moveId: MoveId;
  readonly totalFrames: number;
  /** lockTrigger 判定窗（含首尾）。 */
  readonly lock: readonly [number, number];
  readonly lockDamage: number;
  /** requiresLock 鎖定段幀（不含最終段）。 */
  readonly segments: readonly number[];
  readonly segmentDamage: number;
  readonly finalFrame: number;
  readonly finalDamage: number;
  readonly finalReaction?: HitReaction;
  readonly finalKnockback?: number;
  readonly whiffJumpTo: number;
  readonly shape: HitboxShape;
  readonly motion: readonly MotionSegment[];
  readonly invulnerable?: readonly [number, number];
  readonly armor?: readonly [number, number];
}

/** 鎖定型必殺（SPEC §5.3）：lockTrigger 命中即鎖定，requiresLock 段自動命中；被防或揮空跳 whiffJumpTo。 */
export function lockUltimate(spec: LockUltimateSpec): MoveFrameData {
  const windows: HitWindow[] = [
    {
      start: spec.lock[0],
      end: spec.lock[1],
      shape: spec.shape,
      damage: spec.lockDamage,
      guardDamage: 15,
      hitstun: 30,
      blockstun: 16,
      reaction: 'hit_heavy',
      strength: 'ultimate',
      hitstopFrames: ULT_HIT_HS,
      knockback: 0,
      lockTrigger: true,
    },
    ...spec.segments.map(
      (f): HitWindow => ({
        start: f,
        end: f,
        shape: spec.shape,
        damage: spec.segmentDamage,
        guardDamage: 0,
        hitstun: 30,
        blockstun: 0,
        reaction: 'hit_heavy',
        strength: 'ultimate',
        hitstopFrames: ULT_HIT_HS,
        knockback: 0,
        requiresLock: true,
      }),
    ),
    {
      start: spec.finalFrame,
      end: spec.finalFrame,
      shape: spec.shape,
      damage: spec.finalDamage,
      guardDamage: 0,
      hitstun: 30,
      blockstun: 0,
      reaction: spec.finalReaction ?? 'knockdown',
      strength: 'ultimate',
      hitstopFrames: ULT_FINAL_HS,
      knockback: spec.finalKnockback ?? 4,
      requiresLock: true,
    },
  ];
  const data: {
    -readonly [K in keyof MoveFrameData]: MoveFrameData[K];
  } = {
    moveId: spec.moveId,
    startup: spec.lock[0],
    totalFrames: spec.totalFrames,
    whiffJumpTo: spec.whiffJumpTo,
    motion: spec.motion,
    windows,
  };
  if (spec.invulnerable) data.invulnerable = spec.invulnerable;
  if (spec.armor) data.armor = spec.armor;
  return data;
}
