/**
 * 玩家輸入規劃與合併：每位真人玩家 = 一個鍵盤分區 ∪ 指派的手把（可同時使用）；P1 另可合併行動觸控。
 * 手把 provider 對未連線的 index 回傳中立輸入，觸控 provider 在觸控停用時回傳中立輸入，
 * 因此插拔手把或切換觸控設定都不需重建。
 */

import {
  DEFAULT_GAMEPAD_LAYOUT,
  DEFAULT_KEYBOARD_LAYOUTS,
  DEFAULT_TOUCH_LAYOUT,
  INPUT_BUTTONS,
  type ButtonState,
  type InputButton,
  type InputConfig,
  type InputSourceKind,
  type KeyboardLayoutId,
  type PlayerInputSource,
  type PlayerInputState,
} from '../types/input';
import type { AIDifficulty, GameMode } from '../types/combat';
import type { GameSettings, InputStatus, PlayerBindingInfo } from './contracts';

export interface SlotInputPlan {
  readonly controller: 'human' | 'ai';
  readonly keyboard: KeyboardLayoutId | null;
  /** 合併使用的手把 index（依優先序）。 */
  readonly gamepads: readonly number[];
  /** 合併行動觸控（只會出現在 P1 真人；未規劃觸控時不存在此欄位）。 */
  readonly touch?: true;
}

export type InputPlans = readonly [SlotInputPlan, SlotInputPlan];

export interface PlanInputOptions {
  /** true = P1 真人另外合併觸控來源（觸控停用時該來源輸出中立，不影響鍵盤／手把）。 */
  touch?: boolean;
}

const AI_PLAN: SlotInputPlan = { controller: 'ai', keyboard: null, gamepads: [] };

export function planInputs(
  mode: GameMode,
  gamepadOrder: GameSettings['gamepadOrder'],
  options?: PlanInputOptions,
): InputPlans {
  const withTouch = (plan: SlotInputPlan): SlotInputPlan => (options?.touch === true ? { ...plan, touch: true } : plan);
  if (mode === 'pve') {
    return [withTouch({ controller: 'human', keyboard: 'solo', gamepads: [0, 1] }), AI_PLAN];
  }
  const [p1Pad, p2Pad] = gamepadOrder === 'p2_first' ? [1, 0] : [0, 1];
  return [
    withTouch({ controller: 'human', keyboard: 'split_p1', gamepads: [p1Pad] }),
    { controller: 'human', keyboard: 'split_p2', gamepads: [p2Pad] },
  ];
}

/**
 * 一個欄位要建立的輸入來源，依合併順序排列：鍵盤 → 手把 → 觸控。
 * 觸控固定排最後：全部來源都中立時 mergeInputStates 的 source 取第一個來源，桌機輸出因此不變。
 */
export function planSources(plan: SlotInputPlan): PlayerInputSource[] {
  if (plan.controller !== 'human') return [];
  const sources: PlayerInputSource[] = [];
  if (plan.keyboard) sources.push({ kind: 'keyboard', layoutId: plan.keyboard });
  for (const gamepadIndex of plan.gamepads) sources.push({ kind: 'gamepad', gamepadIndex });
  if (plan.touch) sources.push({ kind: 'touch' });
  return sources;
}

function describePlan(
  plan: SlotInputPlan,
  connected: ReadonlySet<number>,
  aiDifficulty: AIDifficulty | null,
  touchActive: boolean,
): PlayerBindingInfo {
  if (plan.controller === 'ai') {
    return {
      controller: 'ai',
      keyboardLayoutId: null,
      gamepadIndex: null,
      label: aiDifficulty === 'advanced' ? 'CPU（進階）' : 'CPU（基礎）',
    };
  }
  const gamepadIndex = plan.gamepads.find((index) => connected.has(index)) ?? null;
  const keyboardLabel = plan.keyboard ? DEFAULT_KEYBOARD_LAYOUTS[plan.keyboard].label : '';
  const touch = plan.touch === true && touchActive;
  const parts = [touch ? '觸控' : '', keyboardLabel, gamepadIndex !== null ? `手把 ${gamepadIndex + 1}` : ''].filter(
    (part) => part !== '',
  );
  const info: PlayerBindingInfo = {
    controller: 'human',
    keyboardLayoutId: plan.keyboard,
    gamepadIndex,
    label: parts.join('＋'),
  };
  return touch ? { ...info, touch: true } : info;
}

/**
 * touchActive = 觸控介面啟用中（resolveTouchActive）。只有規劃了觸控的欄位（P1）會標示，
 * 未啟用時輸出與桌機版完全相同（沒有 touch 欄位、label 不變）。
 */
export function describeInputStatus(
  plans: InputPlans,
  gamepads: readonly { index: number; id: string }[],
  aiDifficulty: AIDifficulty | null,
  touchActive = false,
): InputStatus {
  const connected = new Set(gamepads.map((pad) => pad.index));
  return {
    gamepads,
    players: [
      describePlan(plans[0], connected, aiDifficulty, touchActive),
      describePlan(plans[1], connected, aiDifficulty, touchActive),
    ],
  };
}

/** 連線中手把清單（navigator.getGamepads 的非 null 且 connected 項）。 */
export function listConnectedGamepads(
  pads: readonly ({ index: number; id: string; connected: boolean } | null)[],
): { index: number; id: string }[] {
  const out: { index: number; id: string }[] = [];
  for (const pad of pads) {
    if (pad && pad.connected) out.push({ index: pad.index, id: pad.id });
  }
  return out;
}

function mergeButton(states: readonly PlayerInputState[], button: InputButton): ButtonState {
  let held = false;
  let pressed = false;
  let released = false;
  for (const state of states) {
    const value = state.buttons[button];
    held ||= value.held;
    pressed ||= value.pressed;
    released ||= value.released;
  }
  return { held, pressed, released: released && !held };
}

/**
 * 合併多個來源：按鍵取聯集（任一 held 即 held，released 只在全部放開時成立），
 * 移動軸取幅度最大的來源（避免鍵盤、手把與觸控搖桿相加超過 1）。
 * 中立的來源（未連線手把、停用的觸控）不改變結果，也不改變 source。
 */
export function mergeInputStates(tick: number, states: readonly PlayerInputState[]): PlayerInputState {
  let move = { x: 0, y: 0 };
  let best = 0;
  let source: InputSourceKind = states[0]?.source ?? 'none';
  for (const state of states) {
    const magnitude = Math.hypot(state.move.x, state.move.y);
    if (magnitude > best) {
      best = magnitude;
      move = { x: state.move.x, y: state.move.y };
      source = state.source;
    }
  }
  const buttons = {} as Record<InputButton, ButtonState>;
  for (const button of INPUT_BUTTONS) buttons[button] = mergeButton(states, button);
  if (best === 0) {
    const active = states.find((state) => INPUT_BUTTONS.some((button) => state.buttons[button].held));
    if (active) source = active.source;
  }
  return { tick, move, buttons, source };
}

export interface SlotInput {
  poll(tick: number): PlayerInputState;
  dispose(): void;
}

export interface PollableProvider {
  poll(tick: number): PlayerInputState;
  dispose(): void;
}

/** 由多個 provider 組成單一玩家輸入。 */
export function combineProviders(providers: readonly PollableProvider[]): SlotInput {
  let disposed = false;
  return {
    poll(tick) {
      return mergeInputStates(
        tick,
        providers.map((provider) => provider.poll(tick)),
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const provider of providers) provider.dispose();
    },
  };
}

/** createInputProvider 查鍵位用的 InputConfig（players 欄位不使用，來源由 SlotInputPlan 決定）。 */
export function defaultInputConfig(): InputConfig {
  return {
    players: [{ kind: 'none' }, { kind: 'none' }],
    keyboardLayouts: DEFAULT_KEYBOARD_LAYOUTS,
    gamepad: DEFAULT_GAMEPAD_LAYOUT,
    touch: DEFAULT_TOUCH_LAYOUT,
    inputBufferFrames: 6,
  };
}

export interface PadLike {
  readonly connected: boolean;
  readonly buttons: readonly { readonly pressed: boolean; readonly value: number }[];
}

/** 偵測任一手把 Start（DEFAULT_GAMEPAD_LAYOUT.pause）的按下邊緣。 */
export function createPadPauseWatcher(pauseButtons: readonly number[] = DEFAULT_GAMEPAD_LAYOUT.pause) {
  const previous = new Map<number, boolean>();
  return {
    /** 回傳本次是否有手把剛按下暫停鍵。 */
    poll(pads: readonly (PadLike | null)[]): boolean {
      let triggered = false;
      pads.forEach((pad, index) => {
        const down = !!pad && pad.connected && pauseButtons.some((button) => pad.buttons[button]?.pressed === true);
        if (down && !previous.get(index)) triggered = true;
        previous.set(index, down);
      });
      return triggered;
    },
    reset(): void {
      previous.clear();
    },
  };
}
