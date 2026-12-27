/**
 * 輸入系統公開匯出（SPEC §1, §8）。
 */

export { createInputProvider } from './factory';
export { nextButtonState } from './edges';
export { createKeyboardProvider } from './keyboard';
export type {
  GamepadButtonLike,
  GamepadLike,
  InputEnv,
  InputEventTarget,
  KeyboardEventLike,
} from './keyboard';
export { createGamepadProvider } from './gamepad';
export { createTouchController, createTouchProvider, stickAxesFromOffset } from './touch';
export type { TouchController, TouchControllerEnv, TouchControllerOptions } from './touch';
