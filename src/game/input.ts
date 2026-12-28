/**
 * 玩家輸入規劃與合併：本機真人玩家 = 單人鍵盤 ∪ 任一手把（可同時使用），另可合併行動觸控。
 * - PvE：P1 為本機真人、P2 為 AI。
 * - 區網對戰（mode 'pvp'）：每台裝置只操控自己的欄位（房主 P1 = 0、加入方 P2 = 1），鍵位與 PvE 相同；
 *   對手欄位為 'remote'，本機不建立任何輸入來源，輸入由 src/net Lockstep 供給。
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
import type { AIDifficulty, FighterSlot, GameMode, PlayerSlot } from '../types/combat';
import type { GameSettings, InputStatus, PlayerBindingInfo } from './contracts';

export interface SlotInputPlan {
  /** remote = 區網對手欄位（沒有本機來源）。 */
  readonly controller: 'human' | 'ai' | 'remote';
  readonly keyboard: KeyboardLayoutId | null;
  /** 合併使用的手把 index（依優先序）。 */
  readonly gamepads: readonly number[];
  /** 合併行動觸控（只會出現在本機真人欄位；未規劃觸控時不存在此欄位）。 */
  readonly touch?: true;
}

export type InputPlans = readonly [SlotInputPlan, SlotInputPlan];

export interface PlanInputOptions {
  /** true = 本機真人另外合併觸控來源（觸控停用時該來源輸出中立，不影響鍵盤／手把）。 */
  touch?: boolean;
  /** 區網對戰的本機欄位（預設 0）；PvE 忽略（本機固定為 P1）。 */
  localSlot?: PlayerSlot;
}

const AI_PLAN: SlotInputPlan = { controller: 'ai', keyboard: null, gamepads: [] };
const REMOTE_PLAN: SlotInputPlan = { controller: 'remote', keyboard: null, gamepads: [] };
/** 本機真人：單人鍵盤＋第 1、2 支手把皆可操作（誰先接上都能用）。 */
const LOCAL_HUMAN_PLAN: SlotInputPlan = { controller: 'human', keyboard: 'solo', gamepads: [0, 1] };

/** 區網對手欄位的顯示名稱（HUD 連線提示）。 */
export const REMOTE_PLAYER_LABEL = '區網對手';

/**
 * 依模式規劃雙方輸入來源。
 * gamepadOrder 是同機雙人時期的手把指派設定：PvE 與區網對戰的本機玩家都合併兩支手把，目前不影響結果
 *（保留參數以維持呼叫端與設定相容；split_p1／split_p2 鍵位只保留型別，不再被規劃）。
 */
export function planInputs(
  mode: GameMode,
  _gamepadOrder: GameSettings['gamepadOrder'],
  options?: PlanInputOptions,
): InputPlans {
  const local: SlotInputPlan = options?.touch === true ? { ...LOCAL_HUMAN_PLAN, touch: true } : LOCAL_HUMAN_PLAN;
  if (mode === 'pve') return [local, AI_PLAN];
  return options?.localSlot === 1 ? [REMOTE_PLAN, local] : [local, REMOTE_PLAN];
}

export function planRoomInput(localSlot: FighterSlot | null, touch: boolean): SlotInputPlan {
  if (localSlot === null) return REMOTE_PLAN;
  return touch ? { ...LOCAL_HUMAN_PLAN, touch: true } : LOCAL_HUMAN_PLAN;
}

/** 本機真人操控的欄位（PvE 與房主為 0、加入方為 1）；沒有真人欄位時回傳 null。 */
export function localSlotOf(plans: InputPlans): PlayerSlot | null {
  if (plans[0].controller === 'human') return 0;
  if (plans[1].controller === 'human') return 1;
  return null;
}

/**
 * 一個欄位要建立的輸入來源，依合併順序排列：鍵盤 → 手把 → 觸控。
 * 觸控固定排最後：全部來源都中立時 mergeInputStates 的 source 取第一個來源，桌機輸出因此不變。
 * AI 與區網對手欄位沒有來源。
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
  if (plan.controller === 'remote') {
    return { controller: 'remote', keyboardLayoutId: null, gamepadIndex: null, label: REMOTE_PLAYER_LABEL };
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
 * touchActive = 觸控介面啟用中（resolveTouchActive）。只有規劃了觸控的本機欄位會標示
 *（PvE 與房主為 P1、加入方為 P2），未啟用時輸出與桌機版完全相同（沒有 touch 欄位、label 不變）。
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
  const targetSelect = states.find((state) => state.targetSelect !== undefined)?.targetSelect;
  const targetCycle = states.find((state) => state.targetCycle !== undefined)?.targetCycle;
  return {
    tick, move, buttons, source,
    ...(targetSelect === undefined ? {} : { targetSelect }),
    ...(targetSelect !== undefined || targetCycle === undefined ? {} : { targetCycle }),
  };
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

/** A HUD selection is consumed by the next local combat poll, even on desktop. */
export function createTargetSelection() {
  let pending: FighterSlot | undefined;
  return {
    select(slot: FighterSlot) { pending = slot; },
    clear() { pending = undefined; },
    apply(input: PlayerInputState): PlayerInputState {
      if (pending === undefined) return input;
      const targetSelect = pending;
      pending = undefined;
      return { ...input, targetSelect };
    },
  };
}
