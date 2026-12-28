import { describe, expect, it } from 'vitest';

import { INPUT_BUTTONS, neutralInput } from '../../src/types/input';
import type { ButtonState, InputButton, PlayerInputState } from '../../src/types/input';
import {
  INPUT_SOURCE_CODES,
  VIEW_YAW_STEPS,
  decodeButtons,
  dequantizeMoveAxes,
  dequantizePlayerInput,
  dequantizeViewYaw,
  encodeButtons,
  quantizeMoveAxes,
  quantizePlayerInput,
  quantizeViewYaw,
} from '../../src/net';

function angularError(a: number, b: number): number {
  const twoPi = Math.PI * 2;
  let diff = ((a - b + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (diff < -Math.PI) diff += twoPi;
  return Math.abs(diff);
}

describe('quantize（輸入與視角對稱量化）', () => {
  it('移動軸 255 個離散值（-127..127）於 X／Y 軸皆滿足 quantize ∘ dequantize 恆等', () => {
    for (let q = -127; q <= 127; q++) {
      const mX = dequantizeMoveAxes(q, 0);
      expect(quantizeMoveAxes(mX)).toEqual([q, 0]);
      expect(Math.abs(mX.x)).toBeLessThanOrEqual(1);

      const mY = dequantizeMoveAxes(0, q);
      expect(quantizeMoveAxes(mY)).toEqual([0, q]);
      expect(Math.abs(mY.y)).toBeLessThanOrEqual(1);
    }
  });

  it('移動軸處理非有限值歸 0、向量長度 > 1 等比縮至 1、不產生 -0', () => {
    expect(quantizeMoveAxes({ x: Number.NaN, y: Number.POSITIVE_INFINITY })).toEqual([0, 0]);
    expect(quantizeMoveAxes({ x: Number.NEGATIVE_INFINITY, y: -0 })).toEqual([0, 0]);
    expect(Object.is(quantizeMoveAxes({ x: -0, y: -0 })[0], 0)).toBe(true);
    expect(Object.is(dequantizeMoveAxes(-0, -0).x, 0)).toBe(true);

    // (3, 4) 長度 5 → 正規化為 (0.6, 0.8) → (76, 102)
    expect(quantizeMoveAxes({ x: 3, y: 4 })).toEqual([Math.round(0.6 * 127), Math.round(0.8 * 127)]);
    // (1, 1) 長度 √2 → 正規化為 (√2/2, √2/2) → (90, 90)
    const diag = quantizeMoveAxes({ x: 1, y: 1 });
    expect(diag).toEqual([90, 90]);
    const deqDiag = dequantizeMoveAxes(diag[0], diag[1]);
    expect(quantizeMoveAxes(deqDiag)).toEqual(diag);
  });

  it('viewYaw 全部 65,536 個離散值皆滿足 quantize ∘ dequantize 恆等且值域落於 [-π, π)', () => {
    expect(VIEW_YAW_STEPS).toBe(65536);
    for (let q = 0; q < VIEW_YAW_STEPS; q++) {
      const yaw = dequantizeViewYaw(q);
      expect(yaw).toBeGreaterThanOrEqual(-Math.PI);
      expect(yaw).toBeLessThan(Math.PI);
      expect(quantizeViewYaw(yaw)).toBe(q);
    }
    expect(quantizeViewYaw(0)).toBe(32768);
    expect(dequantizeViewYaw(32768)).toBe(0);
  });

  it('viewYaw 正確 wrap 邊界與大角度、非有限值視為 0，且量化誤差 ≤ π/65536', () => {
    expect(quantizeViewYaw(Math.PI)).toBe(0);
    expect(quantizeViewYaw(-Math.PI)).toBe(0);
    expect(quantizeViewYaw(3 * Math.PI)).toBe(0);
    expect(quantizeViewYaw(-3 * Math.PI)).toBe(0);
    expect(quantizeViewYaw(2 * Math.PI)).toBe(32768);
    expect(quantizeViewYaw(-2 * Math.PI)).toBe(32768);

    const wrappedNeg75 = quantizeViewYaw(-7.5);
    expect(wrappedNeg75).toBeGreaterThanOrEqual(0);
    expect(wrappedNeg75).toBeLessThan(VIEW_YAW_STEPS);
    expect(angularError(dequantizeViewYaw(wrappedNeg75), -7.5)).toBeLessThanOrEqual(Math.PI / VIEW_YAW_STEPS + 1e-12);

    // 非有限值視為 0 rad（碼值 32768）
    expect(quantizeViewYaw(Number.NaN)).toBe(32768);
    expect(quantizeViewYaw(Number.POSITIVE_INFINITY)).toBe(32768);
    expect(quantizeViewYaw(Number.NEGATIVE_INFINITY)).toBe(32768);

    // 抽樣 1,000 個任意角度驗證誤差上限
    const maxErr = Math.PI / VIEW_YAW_STEPS + 1e-12;
    for (let i = -500; i < 500; i++) {
      const yaw = i * 0.037123;
      const deq = dequantizeViewYaw(quantizeViewYaw(yaw));
      expect(deq).toBeGreaterThanOrEqual(-Math.PI);
      expect(deq).toBeLessThan(Math.PI);
      expect(angularError(deq, yaw)).toBeLessThanOrEqual(maxErr);
    }
  });

  it('9 個邏輯按鍵的 held × pressed × released 全 8 組合與 5 種來源皆無損往返，含輕點鎖存 pressed（held=false）', () => {
    expect(INPUT_SOURCE_CODES).toEqual(['none', 'keyboard', 'gamepad', 'touch', 'ai']);

    for (const source of INPUT_SOURCE_CODES) {
      for (let combo = 0; combo < 8; combo++) {
        const expectedState: ButtonState = {
          held: (combo & 1) !== 0,
          pressed: (combo & 2) !== 0,
          released: (combo & 4) !== 0,
        };
        for (const targetBtn of INPUT_BUTTONS) {
          const buttons = {} as Record<InputButton, ButtonState>;
          for (const b of INPUT_BUTTONS) {
            buttons[b] =
              b === targetBtn
                ? expectedState
                : { held: false, pressed: false, released: false };
          }
          const mask = encodeButtons(buttons, source);
          expect((mask & ~0x3fffffff) >>> 0).toBe(0);
          const decoded = decodeButtons(mask);
          expect(decoded.source).toBe(source);
          expect(decoded.buttons[targetBtn]).toEqual(expectedState);
          for (const other of INPUT_BUTTONS) {
            if (other !== targetBtn) {
              expect(decoded.buttons[other]).toEqual({ held: false, pressed: false, released: false });
            }
          }
        }
      }
    }

    // 輕點鎖存：held = false、pressed = true、released = false（不應從 held 推導）
    const base = neutralInput(10, 'touch');
    const latched: PlayerInputState = {
      tick: 10,
      move: { x: 0.5, y: -0.25 },
      buttons: {
        ...base.buttons,
        light: { held: false, pressed: true, released: false },
        dash: { held: false, pressed: true, released: true },
      },
      source: 'touch',
    };
    const q = quantizePlayerInput(latched);
    const restored = dequantizePlayerInput(q, 10);
    expect(restored.tick).toBe(10);
    expect(restored.source).toBe('touch');
    expect(restored.buttons.light).toEqual({ held: false, pressed: true, released: false });
    expect(restored.buttons.dash).toEqual({ held: false, pressed: true, released: true });
    expect(Object.isFrozen(restored.buttons.light)).toBe(true);
    // 共用凍結常數（同狀態物件參考相等）
    expect(restored.buttons.heavy).toBe(restored.buttons.guard);
  });
});
