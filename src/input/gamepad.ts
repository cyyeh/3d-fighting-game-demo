/**
 * 瀏覽器 Gamepad API 輸入提供者（W3C standard mapping，SPEC §8）。
 */

import {
  DEFAULT_TARGET_SWITCH_BINDINGS,
  INPUT_BUTTONS,
  STANDARD_GAMEPAD_BUTTON,
  neutralInput,
} from '../types/input';
import type {
  ButtonState,
  GamepadLayout,
  InputButton,
  PlayerInputProvider,
  PlayerInputSource,
  PlayerInputState,
  TargetSwitchBindings,
} from '../types/input';
import { nextButtonState } from './edges';
import type { GamepadButtonLike, InputEnv } from './keyboard';

function isTriggerIndex(index: number): boolean {
  return index === STANDARD_GAMEPAD_BUTTON.LT || index === STANDARD_GAMEPAD_BUTTON.RT;
}

function isGamepadButtonDown(
  btn: GamepadButtonLike | undefined,
  index: number,
  triggerThreshold: number,
): boolean {
  if (!btn) return false;
  if (isTriggerIndex(index)) {
    return btn.value >= triggerThreshold;
  }
  return btn.pressed || btn.value >= 0.5;
}

export function createGamepadProvider(
  source: Extract<PlayerInputSource, { kind: 'gamepad' }>,
  layout: GamepadLayout,
  env: InputEnv,
  targetSwitch: TargetSwitchBindings['gamepad'] = DEFAULT_TARGET_SWITCH_BINDINGS.gamepad,
): PlayerInputProvider {
  const prevHeld: Record<InputButton, boolean> = {
    light: false,
    heavy: false,
    skill_1: false,
    skill_2: false,
    skill_3: false,
    ultimate: false,
    guard: false,
    jump: false,
    dash: false,
  };

  let previousNext = false;
  let previousPrev = false;
  let stickArmed = true;
  const resetPrevHeld = (): void => {
    previousNext = false;
    previousPrev = false;
    stickArmed = true;
    for (const btn of INPUT_BUTTONS) {
      prevHeld[btn] = false;
    }
  };

  return {
    source,
    poll(tick: number): PlayerInputState {
      const pads = env.getGamepads();
      const gp = pads[source.gamepadIndex];

      if (!gp || !gp.connected || gp.mapping !== 'standard') {
        resetPrevHeld();
        return neutralInput(tick, 'gamepad');
      }

      // 類比左搖桿 + moveAxisSign + 圓形死區重映射
      const rawX = gp.axes[layout.moveAxes.x] ?? 0;
      const rawY = gp.axes[layout.moveAxes.y] ?? 0;
      const sx = rawX * layout.moveAxisSign.x;
      const sy = rawY * layout.moveAxisSign.y;
      const mag = Math.hypot(sx, sy);
      const deadzone = layout.deadzone;

      let mx = 0;
      let my = 0;
      if (mag > deadzone) {
        const clampedMag = Math.min(1, mag);
        const remapped = deadzone < 1 ? Math.min(1, (clampedMag - deadzone) / (1 - deadzone)) : 0;
        mx = (sx / mag) * remapped;
        my = (sy / mag) * remapped;
      }

      // 十字鍵移動（若啟用）
      if (layout.dpadMoves) {
        const up = isGamepadButtonDown(gp.buttons[STANDARD_GAMEPAD_BUTTON.DPAD_UP], STANDARD_GAMEPAD_BUTTON.DPAD_UP, layout.triggerThreshold) ? 1 : 0;
        const down = isGamepadButtonDown(gp.buttons[STANDARD_GAMEPAD_BUTTON.DPAD_DOWN], STANDARD_GAMEPAD_BUTTON.DPAD_DOWN, layout.triggerThreshold) ? 1 : 0;
        const left = isGamepadButtonDown(gp.buttons[STANDARD_GAMEPAD_BUTTON.DPAD_LEFT], STANDARD_GAMEPAD_BUTTON.DPAD_LEFT, layout.triggerThreshold) ? 1 : 0;
        const right = isGamepadButtonDown(gp.buttons[STANDARD_GAMEPAD_BUTTON.DPAD_RIGHT], STANDARD_GAMEPAD_BUTTON.DPAD_RIGHT, layout.triggerThreshold) ? 1 : 0;
        mx += right - left;
        my += up - down;
      }

      // 夾限總長度不超過 1
      const totalMag = Math.hypot(mx, my);
      if (totalMag > 1) {
        mx /= totalMag;
        my /= totalMag;
      }

      const buttons = {} as Record<InputButton, ButtonState>;
      for (const btn of INPUT_BUTTONS) {
        const indices = layout.buttons[btn];
        let nowHeld = false;
        for (const idx of indices) {
          if (isGamepadButtonDown(gp.buttons[idx], idx, layout.triggerThreshold)) {
            nowHeld = true;
            break;
          }
        }
        buttons[btn] = nextButtonState(prevHeld[btn], nowHeld, false);
        prevHeld[btn] = nowHeld;
      }

      const axis = gp.axes[targetSwitch.stickAxis] ?? 0;
      const next = targetSwitch.next.some((idx) => isGamepadButtonDown(gp.buttons[idx], idx, layout.triggerThreshold));
      const prev = targetSwitch.prev.some((idx) => isGamepadButtonDown(gp.buttons[idx], idx, layout.triggerThreshold));
      if (Math.abs(axis) <= targetSwitch.stickRelease) stickArmed = true;
      const flicked = stickArmed && Math.abs(axis) >= targetSwitch.stickThreshold;
      if (flicked) stickArmed = false;
      const targetCycle = next && !previousNext ? 1
        : prev && !previousPrev ? -1
        : flicked ? axis > 0 ? 1 : -1
        : undefined;
      previousNext = next;
      previousPrev = prev;

      return {
        tick,
        move: { x: mx, y: my },
        buttons,
        source: 'gamepad',
        ...(targetCycle === undefined ? {} : { targetCycle }),
      };
    },
    dispose(): void {
      resetPrevHeld();
    },
  };
}
