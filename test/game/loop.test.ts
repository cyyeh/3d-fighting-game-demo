import { describe, expect, it } from 'vitest';
import { FIXED_TIMESTEP_SECONDS } from '../../src/types/combat';
import { MAX_FRAME_SECONDS, MAX_STEPS_PER_FRAME, clampFrameSeconds, createFixedStepClock } from '../../src/game/loop';

describe('固定 60 Hz 步進時鐘', () => {
  it('60 FPS 渲染每幀剛好 1 step，累積誤差不漂移', () => {
    const clock = createFixedStepClock();
    let total = 0;
    for (let i = 0; i < 600; i += 1) total += clock.advance(FIXED_TIMESTEP_SECONDS);
    expect(total).toBe(600);
    expect(clock.alpha).toBeGreaterThanOrEqual(0);
    expect(clock.alpha).toBeLessThan(1);
  });

  it('144 Hz 渲染時多數幀 0 step，alpha 逐步上升供插值', () => {
    const clock = createFixedStepClock();
    const steps: number[] = [];
    for (let i = 0; i < 144; i += 1) steps.push(clock.advance(1 / 144));
    expect(steps.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(59);
    expect(steps.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(60);
    expect(steps.filter((n) => n === 0).length).toBeGreaterThan(70);
  });

  it('KO 慢動作 timeScale 0.3：真實 1 秒只推進約 18 tick', () => {
    const clock = createFixedStepClock();
    let total = 0;
    for (let i = 0; i < 60; i += 1) total += clock.advance(FIXED_TIMESTEP_SECONDS * 0.3);
    expect(total).toBe(18);
  });

  it('單幀最多 5 step，超出的時間直接丟棄（防死亡螺旋）', () => {
    const clock = createFixedStepClock();
    expect(clock.advance(1)).toBe(MAX_STEPS_PER_FRAME);
    expect(clock.accumulator).toBe(0);
  });

  it('暫停或異常 dt 不推進，dt 夾限 0.1 秒', () => {
    const clock = createFixedStepClock();
    expect(clock.advance(0)).toBe(0);
    expect(clock.advance(Number.NaN)).toBe(0);
    expect(clock.advance(-1)).toBe(0);
    expect(clampFrameSeconds(5)).toBe(MAX_FRAME_SECONDS);
    expect(clampFrameSeconds(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clampFrameSeconds(-0.2)).toBe(0);
  });
});
