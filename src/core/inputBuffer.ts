/**
 * 6 幀指令緩衝與優先序（SPEC §4.2）。
 */

import { CORE_CONSTANTS } from './constants';
import type { InputButton, PlayerInputState } from '../types/input';

/** 指令緩衝優先序（guard 僅讀 held，不進入緩衝）。 */
export const BUFFER_BUTTON_PRIORITY = [
  'ultimate',
  'skill_3',
  'skill_2',
  'skill_1',
  'heavy',
  'light',
  'dash',
  'jump',
] as const satisfies readonly Exclude<InputButton, 'guard'>[];

export type BufferedButton = (typeof BUFFER_BUTTON_PRIORITY)[number];

export interface InputBuffer {
  /** 各按鍵最近一次 pressed 的模擬 tick（-Infinity 表示無紀錄）。 */
  pressedTick: Record<BufferedButton, number>;
}

export function createInputBuffer(): InputBuffer {
  return {
    pressedTick: {
      ultimate: -Infinity,
      skill_3: -Infinity,
      skill_2: -Infinity,
      skill_1: -Infinity,
      heavy: -Infinity,
      light: -Infinity,
      dash: -Infinity,
      jump: -Infinity,
    },
  };
}

export function clearInputBuffer(buffer: InputBuffer): void {
  for (const btn of BUFFER_BUTTON_PRIORITY) {
    buffer.pressedTick[btn] = -Infinity;
  }
}

export function clearBufferedButton(buffer: InputBuffer, button: BufferedButton): void {
  buffer.pressedTick[button] = -Infinity;
}

/** 將本 tick 按下的按鍵寫入緩衝（頓幀中亦照常呼叫）。 */
export function recordInputToBuffer(
  buffer: InputBuffer,
  input: PlayerInputState,
  currentTick: number,
): void {
  for (const btn of BUFFER_BUTTON_PRIORITY) {
    if (input.buttons[btn].pressed) {
      buffer.pressedTick[btn] = currentTick;
    }
  }
}

/** 該按鍵目前是否仍在 6 幀緩衝有效期內（tick - pressedTick <= 6）。 */
export function isButtonBuffered(
  buffer: InputBuffer,
  button: BufferedButton,
  currentTick: number,
  windowFrames: number = CORE_CONSTANTS.INPUT_BUFFER_FRAMES,
): boolean {
  const recorded = buffer.pressedTick[button];
  return Number.isFinite(recorded) && currentTick - recorded <= windowFrames;
}
