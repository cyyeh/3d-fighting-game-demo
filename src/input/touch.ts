/**
 * 行動多點觸控輸入：左側 360° 虛擬類比搖桿 + 右側 9 個戰鬥按鍵。
 *
 * 本檔不讀 PointerEvent：UI 覆層把 pointerId 與 CSS px 座標經 TouchControlsSink 傳進來，
 * 因此可在 Node 測試中直接驅動。
 *
 * 追蹤規則：
 * - 每個 pointerId 獨立追蹤，且同一時間只持有一樣東西（搖桿或一個按鍵）。先持有者優先：
 *   已持有搖桿的指頭不會再觸發按鍵，已持有按鍵的指頭不會搶走搖桿。
 * - 搖桿只屬於一個 pointerId；其他指頭的 stickStart 被忽略，同一指頭重複 stickStart 視為重新定錨。
 * - 同一 pointerId 改按另一個按鍵時，後者取代前者（指頭在按鍵間滑動）。
 * - held(button) = 任一指頭持有；由未按住變為按住時鎖存一次按下，兩次 poll 之間的短觸不漏。
 * - 停用（setEnabled(false)）、clearAll()、視窗 blur、頁面隱藏或 pagehide 時立即清空全部狀態防卡鍵。
 */

import { isFighterSlot } from '../types/combat';
import type { FighterSlot, TargetCycle } from '../types/combat';
import { DEFAULT_TOUCH_LAYOUT, INPUT_BUTTONS } from '../types/input';
import type {
  ButtonState,
  InputButton,
  MoveAxes,
  PlayerInputProvider,
  PlayerInputSource,
  PlayerInputState,
  TouchControlsSink,
  TouchControlsSnapshot,
} from '../types/input';
import { nextButtonState } from './edges';
import type { InputEventTarget } from './keyboard';

export interface TouchController extends TouchControlsSink {
  readonly enabled: boolean;
  /** false → 立即 clearAll()，之後忽略所有輸入直到再次啟用。 */
  setEnabled(enabled: boolean): void;
  readHeld(): Readonly<Record<InputButton, boolean>>;
  readStick(): MoveAxes;
  /** 取走兩次呼叫之間鎖存的按下並清空（provider 每個 tick 呼叫一次）。 */
  consumeLatched(): ReadonlySet<InputButton>;
  targetCycle(dir: TargetCycle): void;
  targetSelect(slot: FighterSlot): void;
  consumeTarget(): Pick<PlayerInputState, 'targetSelect' | 'targetCycle'>;
  /** 清空狀態並移除 env 的 blur / visibilitychange / pagehide 監聽。可重複呼叫。 */
  dispose(): void;
}

export interface TouchControllerEnv {
  /** 通常是 window：監聽 blur、pagehide。 */
  target?: InputEventTarget;
  /** 通常是 document：監聽 visibilitychange，hidden 時清空。 */
  document?: InputEventTarget & { readonly hidden?: boolean };
}

export interface TouchControllerOptions {
  /** 搖桿圓形死區（0–1）；預設 DEFAULT_TOUCH_LAYOUT.deadzone。 */
  deadzone?: number;
  /** 初始是否啟用；預設 true。 */
  enabled?: boolean;
  env?: TouchControllerEnv;
}

function isInputButton(value: unknown): value is InputButton {
  return typeof value === 'string' && (INPUT_BUTTONS as readonly string[]).includes(value);
}

function clampDeadzone(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_TOUCH_LAYOUT.deadzone;
  return Math.min(Math.max(value, 0), 0.95);
}

/**
 * 指頭相對搖桿中心的位移（CSS px，螢幕 y 向下）→ 螢幕相對 MoveAxes（x+ 右、y+ 上）。
 * 圓形死區內回傳 0；死區外把 [deadzone, 1] 重映射到 [0, 1]，超出半徑夾在 1，軸長不超過 1。
 */
export function stickAxesFromOffset(dx: number, dy: number, radiusPx: number, deadzone: number): MoveAxes {
  const radius = Number.isFinite(radiusPx) && radiusPx > 0 ? radiusPx : 1;
  const dead = clampDeadzone(deadzone);
  const nx = dx / radius;
  const ny = -dy / radius;
  const magnitude = Math.hypot(nx, ny);
  if (!Number.isFinite(magnitude) || magnitude <= dead || magnitude <= 1e-9) return { x: 0, y: 0 };
  const remapped = Math.min(1, (Math.min(1, magnitude) - dead) / (1 - dead));
  let x = (nx / magnitude) * remapped;
  let y = (ny / magnitude) * remapped;
  const length = Math.hypot(x, y);
  if (length > 1) {
    x /= length;
    y /= length;
  }
  // 「+ 0」把 -0 正規化成 0，讓快照比較與序列化穩定。
  return { x: x + 0, y: y + 0 };
}

interface StickState {
  pointerId: number;
  originX: number;
  originY: number;
  radius: number;
  x: number;
  y: number;
}

function emptyHeld(): Record<InputButton, boolean> {
  const held = {} as Record<InputButton, boolean>;
  for (const button of INPUT_BUTTONS) held[button] = false;
  return held;
}

export function createTouchController(options: TouchControllerOptions = {}): TouchController {
  const deadzone = clampDeadzone(options.deadzone);
  const env = options.env;
  let enabled = options.enabled ?? true;
  let stick: StickState | null = null;
  /** pointerId → 該指頭持有的按鍵。 */
  const buttonPointers = new Map<number, InputButton>();
  const latched = new Set<InputButton>();
  let cycle: TargetCycle | undefined;
  let select: FighterSlot | undefined;
  let disposed = false;

  const isHeld = (button: InputButton): boolean => {
    for (const held of buttonPointers.values()) {
      if (held === button) return true;
    }
    return false;
  };

  const clearAll = (): void => {
    stick = null;
    buttonPointers.clear();
    latched.clear();
    cycle = undefined;
    select = undefined;
  };

  const onBlur = (): void => clearAll();
  const onVisibilityChange = (rawEvent: Event): void => {
    const docHidden = env?.document?.hidden;
    const targetHidden = (rawEvent?.target as { hidden?: boolean } | null | undefined)?.hidden;
    if (docHidden === false || targetHidden === false) return;
    clearAll();
  };

  env?.target?.addEventListener('blur', onBlur);
  env?.target?.addEventListener('pagehide', onBlur);
  env?.target?.addEventListener('visibilitychange', onVisibilityChange);
  if (env?.document && env.document !== env.target) {
    env.document.addEventListener('visibilitychange', onVisibilityChange);
  }

  return {
    get enabled() {
      return enabled;
    },
    setEnabled(next) {
      if (disposed) return;
      const value = next === true;
      if (!value) clearAll();
      enabled = value;
    },
    stickStart(pointerId, originX, originY, radiusPx) {
      if (!enabled || disposed) return;
      if (buttonPointers.has(pointerId)) return;
      if (stick && stick.pointerId !== pointerId) return;
      if (!Number.isFinite(originX) || !Number.isFinite(originY)) return;
      stick = {
        pointerId,
        originX,
        originY,
        radius: Number.isFinite(radiusPx) && radiusPx > 0 ? radiusPx : 1,
        x: 0,
        y: 0,
      };
    },
    stickMove(pointerId, x, y) {
      if (!enabled || disposed || !stick || stick.pointerId !== pointerId) return;
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      const axes = stickAxesFromOffset(x - stick.originX, y - stick.originY, stick.radius, deadzone);
      stick.x = axes.x;
      stick.y = axes.y;
    },
    buttonDown(pointerId, button) {
      if (!enabled || disposed || !isInputButton(button)) return;
      if (stick && stick.pointerId === pointerId) return;
      if (buttonPointers.get(pointerId) === button) return;
      const wasHeld = isHeld(button);
      buttonPointers.set(pointerId, button);
      if (!wasHeld) latched.add(button);
    },
    release(pointerId) {
      if (stick && stick.pointerId === pointerId) {
        stick = null;
        return;
      }
      buttonPointers.delete(pointerId);
    },
    clearAll,
    snapshot(): TouchControlsSnapshot {
      const held = emptyHeld();
      for (const button of buttonPointers.values()) held[button] = true;
      return {
        enabled,
        stick: stick ? { active: true, x: stick.x, y: stick.y } : { active: false, x: 0, y: 0 },
        held,
      };
    },
    readHeld() {
      const held = emptyHeld();
      for (const button of buttonPointers.values()) held[button] = true;
      return held;
    },
    readStick() {
      return stick ? { x: stick.x, y: stick.y } : { x: 0, y: 0 };
    },
    targetCycle(dir) {
      if (enabled && !disposed && (dir === 1 || dir === -1)) cycle = dir;
    },
    targetSelect(slot) {
      if (enabled && !disposed && isFighterSlot(slot)) select = slot;
    },
    consumeTarget() {
      const target = select !== undefined ? { targetSelect: select }
        : cycle !== undefined ? { targetCycle: cycle }
        : {};
      select = undefined;
      cycle = undefined;
      return target;
    },
    consumeLatched() {
      const taken = new Set(latched);
      latched.clear();
      return taken;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      enabled = false;
      clearAll();
      env?.target?.removeEventListener('blur', onBlur);
      env?.target?.removeEventListener('pagehide', onBlur);
      env?.target?.removeEventListener('visibilitychange', onVisibilityChange);
      if (env?.document && env.document !== env.target) {
        env.document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    },
  };
}

const TOUCH_SOURCE: Extract<PlayerInputSource, { kind: 'touch' }> = Object.freeze({ kind: 'touch' });

/**
 * 觸控控制器 → PlayerInputProvider。控制器停用或沒有指頭時輸出中立（source 仍為 'touch'，
 * 合併時不會蓋過鍵盤／手把）。控制器由 app 持有，provider 的 dispose 不會釋放它。
 */
export function createTouchProvider(controller: TouchController): PlayerInputProvider {
  const prevHeld = emptyHeld();
  return {
    source: TOUCH_SOURCE,
    poll(tick: number): PlayerInputState {
      const held = controller.readHeld();
      const latched = controller.consumeLatched();
      const buttons = {} as Record<InputButton, ButtonState>;
      for (const button of INPUT_BUTTONS) {
        const nowHeld = held[button];
        buttons[button] = nextButtonState(prevHeld[button], nowHeld, latched.has(button));
        prevHeld[button] = nowHeld;
      }
      return { tick, move: controller.readStick(), buttons, source: 'touch', ...controller.consumeTarget() };
    },
    dispose(): void {
      for (const button of INPUT_BUTTONS) prevHeld[button] = false;
    },
  };
}
