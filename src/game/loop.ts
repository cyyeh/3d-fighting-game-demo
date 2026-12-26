/**
 * 固定 60 Hz 步進時鐘（docs/architecture.md §5 accumulator 迴圈）。純邏輯，可在 Node 測試。
 */

import { FIXED_TIMESTEP_SECONDS } from '../types/combat';

/** 單一渲染幀最長秒數（分頁切回、除錯中斷時避免一次補太多 tick）。 */
export const MAX_FRAME_SECONDS = 0.1;
/** 單一渲染幀最多 step 次數（防止死亡螺旋）。 */
export const MAX_STEPS_PER_FRAME = 5;

const EPSILON = 1e-9;

export function clampFrameSeconds(seconds: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return Math.min(seconds, MAX_FRAME_SECONDS);
}

export interface FixedStepClock {
  /** 0–1：accumulator / step，供姿態插值。 */
  readonly alpha: number;
  readonly accumulator: number;
  /** 加入已乘上 timeScale 的呈現秒數，回傳本幀應執行的 step 次數。 */
  advance(scaledSeconds: number): number;
  reset(): void;
}

export function createFixedStepClock(
  stepSeconds: number = FIXED_TIMESTEP_SECONDS,
  maxSteps: number = MAX_STEPS_PER_FRAME,
): FixedStepClock {
  let accumulator = 0;
  return {
    get alpha() {
      return Math.min(Math.max(accumulator / stepSeconds, 0), 1);
    },
    get accumulator() {
      return accumulator;
    },
    advance(scaledSeconds) {
      if (Number.isFinite(scaledSeconds) && scaledSeconds > 0) accumulator += scaledSeconds;
      let steps = Math.floor((accumulator + EPSILON) / stepSeconds);
      if (steps > maxSteps) {
        steps = maxSteps;
        accumulator = 0;
      } else {
        accumulator = Math.max(accumulator - steps * stepSeconds, 0);
      }
      return steps;
    },
    reset() {
      accumulator = 0;
    },
  };
}
