/**
 * 鍵盤輸入提供者：支援單人與雙人同鍵盤分區、按下鎖存、斜向正規化與失焦清空（SPEC §8）。
 */

import { INPUT_BUTTONS } from '../types/input';
import type {
  ButtonState,
  InputButton,
  KeyCode,
  KeyboardLayout,
  PlayerInputProvider,
  PlayerInputSource,
  PlayerInputState,
} from '../types/input';
import { nextButtonState } from './edges';
import type { TouchController } from './touch';

export interface KeyboardEventLike {
  readonly code: string;
  readonly repeat?: boolean;
  preventDefault?(): void;
}

export interface InputEventTarget {
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeEventListener(type: string, listener: (event: Event) => void): void;
}

export interface GamepadButtonLike {
  readonly pressed: boolean;
  readonly value: number;
}

export interface GamepadLike {
  readonly connected: boolean;
  readonly mapping: string;
  readonly axes: readonly number[];
  readonly buttons: readonly GamepadButtonLike[];
}

export interface InputEnv {
  target: InputEventTarget;
  getGamepads: () => readonly (GamepadLike | null)[];
  /** 可選：瀏覽器 document，用於監聽 visibilitychange。若未提供亦會在 target 上監聽 visibilitychange。 */
  document?: InputEventTarget & { readonly hidden?: boolean };
  /** 可選：行動觸控控制器（app 持有單例）；來源為 { kind: 'touch' } 時必須提供。 */
  touch?: TouchController;
}

function isAnyPressed(codes: readonly KeyCode[], pressedCodes: ReadonlySet<KeyCode>): boolean {
  for (const code of codes) {
    if (pressedCodes.has(code)) return true;
  }
  return false;
}

export function createKeyboardProvider(
  source: Extract<PlayerInputSource, { kind: 'keyboard' }>,
  layout: KeyboardLayout,
  env: InputEnv,
): PlayerInputProvider {
  const boundKeys = new Set<KeyCode>([
    ...layout.move.up,
    ...layout.move.down,
    ...layout.move.left,
    ...layout.move.right,
    ...layout.pause,
  ]);

  const codeToButtons = new Map<KeyCode, InputButton[]>();
  for (const btn of INPUT_BUTTONS) {
    for (const code of layout.buttons[btn]) {
      boundKeys.add(code);
      const list = codeToButtons.get(code);
      if (list) {
        list.push(btn);
      } else {
        codeToButtons.set(code, [btn]);
      }
    }
  }

  const pressedCodes = new Set<KeyCode>();
  const latchedButtons = new Set<InputButton>();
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

  const onKeyDown = (rawEvent: Event): void => {
    const event = rawEvent as unknown as KeyboardEventLike;
    const code = event.code;
    if (typeof code !== 'string' || !boundKeys.has(code)) return;

    event.preventDefault?.();
    if (event.repeat) return;

    const buttons = codeToButtons.get(code);
    if (buttons) {
      for (const btn of buttons) {
        // 若該邏輯鍵目前未處於按住狀態，鎖存此次按下避免兩次 poll 間漏掉輕點
        if (!isAnyPressed(layout.buttons[btn], pressedCodes)) {
          latchedButtons.add(btn);
        }
      }
    }
    pressedCodes.add(code);
  };

  const onKeyUp = (rawEvent: Event): void => {
    const event = rawEvent as unknown as KeyboardEventLike;
    const code = event.code;
    if (typeof code !== 'string') return;
    pressedCodes.delete(code);
  };

  const clearAll = (): void => {
    pressedCodes.clear();
    latchedButtons.clear();
  };

  const onVisibilityChange = (rawEvent: Event): void => {
    const docHidden = env.document?.hidden;
    const targetHidden = (rawEvent.target as { hidden?: boolean } | null)?.hidden;
    if (docHidden === false || targetHidden === false) return;
    clearAll();
  };

  env.target.addEventListener('keydown', onKeyDown);
  env.target.addEventListener('keyup', onKeyUp);
  env.target.addEventListener('blur', clearAll);
  env.target.addEventListener('visibilitychange', onVisibilityChange);
  if (env.document && env.document !== env.target) {
    env.document.addEventListener('visibilitychange', onVisibilityChange);
  }

  let disposed = false;

  return {
    source,
    poll(tick: number): PlayerInputState {
      const up = isAnyPressed(layout.move.up, pressedCodes) ? 1 : 0;
      const down = isAnyPressed(layout.move.down, pressedCodes) ? 1 : 0;
      const right = isAnyPressed(layout.move.right, pressedCodes) ? 1 : 0;
      const left = isAnyPressed(layout.move.left, pressedCodes) ? 1 : 0;

      let mx = right - left;
      let my = up - down;
      if (mx !== 0 && my !== 0) {
        mx *= Math.SQRT1_2;
        my *= Math.SQRT1_2;
      }

      const buttons = {} as Record<InputButton, ButtonState>;
      for (const btn of INPUT_BUTTONS) {
        const nowHeld = isAnyPressed(layout.buttons[btn], pressedCodes);
        const latched = latchedButtons.has(btn);
        buttons[btn] = nextButtonState(prevHeld[btn], nowHeld, latched);
        prevHeld[btn] = nowHeld;
      }
      latchedButtons.clear();

      return {
        tick,
        move: { x: mx, y: my },
        buttons,
        source: 'keyboard',
      };
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      clearAll();
      env.target.removeEventListener('keydown', onKeyDown);
      env.target.removeEventListener('keyup', onKeyUp);
      env.target.removeEventListener('blur', clearAll);
      env.target.removeEventListener('visibilitychange', onVisibilityChange);
      if (env.document && env.document !== env.target) {
        env.document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    },
  };
}
