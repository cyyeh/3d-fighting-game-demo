/**
 * 輸入與鏡頭視角偏航角對稱量化（src/net/SPEC.md §4）。
 * 本機與遠端在套入 sim.step() 前一律經過相同的量化／還原，確保位元級一致。
 */

import { INPUT_BUTTONS } from '../types/input';
import type {
  ButtonState,
  InputButton,
  InputSourceKind,
  MoveAxes,
  PlayerInputState,
} from '../types/input';

export const VIEW_YAW_STEPS = 65536;
const TWO_PI = Math.PI * 2;
const VIEW_YAW_ZERO_CODE = VIEW_YAW_STEPS / 2;

export const INPUT_SOURCE_CODES = [
  'none',
  'keyboard',
  'gamepad',
  'touch',
  'ai',
] as const satisfies readonly InputSourceKind[];

const SOURCE_CODE_MAP: Readonly<Record<InputSourceKind, number>> = {
  none: 0,
  keyboard: 1,
  gamepad: 2,
  touch: 3,
  ai: 4,
};

/** 8 個凍結的 ButtonState 組合常數（held bit0、pressed bit1、released bit2），還原時零配置。 */
const FROZEN_BUTTON_STATES: readonly ButtonState[] = Array.from({ length: 8 }, (_, idx) =>
  Object.freeze({
    held: (idx & 1) !== 0,
    pressed: (idx & 2) !== 0,
    released: (idx & 4) !== 0,
  }),
);

export interface QuantizedPlayerInput {
  readonly move: readonly [number, number];
  readonly buttons: number;
}

function clampInt(v: number, min: number, max: number): number {
  if (v <= min) return min;
  if (v >= max) return max;
  return v === 0 ? 0 : v;
}

function wrapAngleMinusPiToPi(yaw: number): number {
  const shifted = (((yaw + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI;
  return shifted >= TWO_PI ? -Math.PI : shifted - Math.PI;
}

/** 移動軸量化為 Int8 定點（-127..127）：非有限值歸 0，長度超過 1 時等比縮至 1。 */
export function quantizeMoveAxes(move: MoveAxes): readonly [number, number] {
  let x = Number.isFinite(move.x) ? move.x : 0;
  let y = Number.isFinite(move.y) ? move.y : 0;
  const len = Math.hypot(x, y);
  if (len > 1) {
    x /= len;
    y /= len;
  }
  const qx = clampInt(Math.round(x * 127), -127, 127);
  const qy = clampInt(Math.round(y * 127), -127, 127);
  return [qx, qy];
}

/** 將 Int8 定點移動軸還原為 [-1, 1] 浮點。 */
export function dequantizeMoveAxes(qx: number, qy: number): MoveAxes {
  const cx = clampInt(Math.round(Number.isFinite(qx) ? qx : 0), -127, 127);
  const cy = clampInt(Math.round(Number.isFinite(qy) ? qy : 0), -127, 127);
  return {
    x: cx === 0 ? 0 : cx / 127,
    y: cy === 0 ? 0 : cy / 127,
  };
}

/** 將鏡頭水平朝向（弧度）量化為 Uint16（0..65535，涵蓋 [-π, π)）。非有限值視為 0。 */
export function quantizeViewYaw(yaw: number): number {
  if (!Number.isFinite(yaw)) return VIEW_YAW_ZERO_CODE;
  const wrapped = wrapAngleMinusPiToPi(yaw);
  const q = Math.round(((wrapped + Math.PI) * VIEW_YAW_STEPS) / TWO_PI);
  return ((q % VIEW_YAW_STEPS) + VIEW_YAW_STEPS) % VIEW_YAW_STEPS;
}

/** 將 Uint16 視角碼還原為 [-π, π) 弧度。 */
export function dequantizeViewYaw(q: number): number {
  const safe = Number.isFinite(q)
    ? ((Math.trunc(q) % VIEW_YAW_STEPS) + VIEW_YAW_STEPS) % VIEW_YAW_STEPS
    : VIEW_YAW_ZERO_CODE;
  return safe * (TWO_PI / VIEW_YAW_STEPS) - Math.PI;
}

/**
 * 將 9 個邏輯按鍵狀態與輸入來源編碼為 uint32（僅用 bit 0..29）：
 * - bit 0..8: held
 * - bit 9..17: pressed（獨立保留輕點鎖存，不可由 held 推導）
 * - bit 18..26: released
 * - bit 27..29: 輸入來源碼（0..4）
 */
export function encodeButtons(
  buttons: Readonly<Record<InputButton, ButtonState>>,
  source: InputSourceKind = 'none',
): number {
  let mask = 0;
  for (let i = 0; i < INPUT_BUTTONS.length; i++) {
    const btn = INPUT_BUTTONS[i]!;
    const state = buttons[btn];
    if (state.held) mask |= 1 << i;
    if (state.pressed) mask |= 1 << (9 + i);
    if (state.released) mask |= 1 << (18 + i);
  }
  const sourceCode = SOURCE_CODE_MAP[source] ?? 0;
  mask |= (sourceCode & 0x7) << 27;
  return mask >>> 0;
}

/** 將 uint32 按鍵位元遮罩還原為按鍵狀態表（共用凍結常數）與輸入來源。 */
export function decodeButtons(mask: number): {
  readonly buttons: Readonly<Record<InputButton, ButtonState>>;
  readonly source: InputSourceKind;
} {
  const m = mask >>> 0;
  const buttons = {} as Record<InputButton, ButtonState>;
  for (let i = 0; i < INPUT_BUTTONS.length; i++) {
    const btn = INPUT_BUTTONS[i]!;
    const idx = ((m >>> i) & 1) | (((m >>> (9 + i)) & 1) << 1) | (((m >>> (18 + i)) & 1) << 2);
    buttons[btn] = FROZEN_BUTTON_STATES[idx]!;
  }
  const sourceIdx = (m >>> 27) & 0x7;
  const source: InputSourceKind = INPUT_SOURCE_CODES[sourceIdx] ?? 'none';
  return { buttons, source };
}

/** 將完整 PlayerInputState 量化為定點移動軸與按鍵遮罩。 */
export function quantizePlayerInput(input: PlayerInputState): QuantizedPlayerInput {
  return {
    move: quantizeMoveAxes(input.move),
    buttons: encodeButtons(input.buttons, input.source),
  };
}

/** 將量化後的輸入還原為可傳入 sim.step() 的 PlayerInputState。 */
export function dequantizePlayerInput(quantized: QuantizedPlayerInput, tick: number): PlayerInputState {
  const move = dequantizeMoveAxes(quantized.move[0], quantized.move[1]);
  const { buttons, source } = decodeButtons(quantized.buttons);
  return {
    tick,
    move,
    buttons,
    source,
  };
}
