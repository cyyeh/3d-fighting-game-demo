/**
 * 輸入契約：單鍵盤雙人分區、單人鍵盤、瀏覽器 Gamepad API（standard mapping）與行動多點觸控。
 *
 * 規則：本檔不得 import `three` 或其他契約檔的執行期內容；DOM 事件的讀取由 `src/input/` 實作，
 * 本檔只定義「邏輯按鍵」、輸入快照與鍵位設定結構，讓 AI 與真人輸出完全相同的格式。
 *
 * 鍵盤一律使用 `KeyboardEvent.code`（實體鍵位，與鍵盤語系無關）。
 * 觸控只定義純數值契約（pointerId、CSS px 座標）；PointerEvent 的讀取由 src/ui/ 覆層負責。
 */

import type { FighterSlot, TargetCycle } from './combat';

// ---------------------------------------------------------------------------
// 邏輯按鍵與輸入快照
// ---------------------------------------------------------------------------

export const INPUT_BUTTONS = [
  'light',
  'heavy',
  'skill_1',
  'skill_2',
  'skill_3',
  'ultimate',
  'guard',
  'jump',
  'dash',
] as const;
/** 戰鬥邏輯按鍵。skill_1~3 / ultimate 與 ActionState 同名以便對照。 */
export type InputButton = (typeof INPUT_BUTTONS)[number];

/** 選單用按鍵（UI 使用；確認 = light、取消 = heavy 的鍵位亦可使用）。 */
export const MENU_BUTTONS = ['confirm', 'cancel', 'pause'] as const;
export type MenuButton = (typeof MENU_BUTTONS)[number];

export interface ButtonState {
  /** 本 tick 是否按住。 */
  held: boolean;
  /** 本 tick 由放開變為按下（邊緣觸發）。 */
  pressed: boolean;
  /** 本 tick 由按下變為放開。 */
  released: boolean;
}

/**
 * 螢幕相對移動軸（-1..1，類比搖桿可為中間值，長度不超過 1）：
 * x+ = 螢幕右、y+ = 螢幕上（遠離鏡頭）。由核心以 SimulationInput.viewYaw 轉為世界方向
 * （見 screenMoveToWorld）。
 */
export interface MoveAxes {
  x: number;
  y: number;
}

export type InputSourceKind = 'keyboard' | 'gamepad' | 'touch' | 'ai' | 'none';

/** 單一玩家於單一模擬 tick 的輸入快照（真人與 AI 共用）。 */
export interface PlayerInputState {
  tick: number;
  move: MoveAxes;
  buttons: Readonly<Record<InputButton, ButtonState>>;
  source: InputSourceKind;
  /**
   * 2–8 人（選用，邊緣觸發）：本 tick 手動切換鎖定目標，+1 下一位／-1 上一位。
   * 省略 = 不切換；2 人對局核心忽略。見 docs/lan-8p-spec.md §3.2。
   */
  targetCycle?: TargetCycle;
  /** 2–8 人（選用，邊緣觸發）：本 tick 直接指定鎖定目標（觸控點選迷你血條）；優先於 targetCycle，無效目標忽略。 */
  targetSelect?: FighterSlot;
}

const RELEASED: ButtonState = Object.freeze({ held: false, pressed: false, released: false });

/** 建立全放開的輸入快照（AI 預設、斷線手把、測試用）。 */
export function neutralInput(tick: number, source: InputSourceKind = 'none'): PlayerInputState {
  const buttons = {} as Record<InputButton, ButtonState>;
  for (const button of INPUT_BUTTONS) buttons[button] = RELEASED;
  return { tick, move: { x: 0, y: 0 }, buttons, source };
}

/**
 * 螢幕相對移動 → 世界 XZ 平面方向（不正規化；長度與輸入相同）。
 * 鏡頭前方 f = (sin(viewYaw), 0, cos(viewYaw))，螢幕右方 r = (-cos(viewYaw), 0, sin(viewYaw))。
 * 例：viewYaw = π（鏡頭朝 -Z 看）時，螢幕右 = +X、螢幕上 = -Z。
 */
export function screenMoveToWorld(move: MoveAxes, viewYaw: number): { x: number; z: number } {
  const sin = Math.sin(viewYaw);
  const cos = Math.cos(viewYaw);
  return {
    x: move.y * sin - move.x * cos,
    z: move.y * cos + move.x * sin,
  };
}

// ---------------------------------------------------------------------------
// 鍵盤鍵位
// ---------------------------------------------------------------------------

/** `KeyboardEvent.code`，例：'KeyW'、'ArrowUp'、'Space'、'ShiftLeft'。 */
export type KeyCode = string;

export const KEYBOARD_LAYOUT_IDS = ['solo', 'split_p1', 'split_p2'] as const;
/** solo = 單人（PvE）舒適配置；split_p1 / split_p2 = 單鍵盤雙人左右分區。 */
export type KeyboardLayoutId = (typeof KEYBOARD_LAYOUT_IDS)[number];

export interface DirectionalKeys {
  up: readonly KeyCode[];
  down: readonly KeyCode[];
  left: readonly KeyCode[];
  right: readonly KeyCode[];
}

export interface KeyboardLayout {
  id: KeyboardLayoutId;
  /** 出招表／操作教學顯示名稱。 */
  label: string;
  move: DirectionalKeys;
  /** 每個邏輯按鍵可綁定多個實體鍵（任一按下即視為按下）。 */
  buttons: Readonly<Record<InputButton, readonly KeyCode[]>>;
  /** 暫停鍵（雙人分區共用 Escape，不列入分區衝突檢查）。 */
  pause: readonly KeyCode[];
}

/**
 * 單鍵盤雙人分區（筆電無數字鍵盤亦可用）：
 * - P1 左區：左手 WASD + Space/左 Shift，右手 R T Y / F G H / B
 * - P2 右區：右手方向鍵，左手 I O P / K L ; / , . /
 * 兩區之間以 U J M 欄為緩衝，互不重疊（test/smoke.test.ts 驗證）。
 */
export const DEFAULT_KEYBOARD_LAYOUTS: Readonly<Record<KeyboardLayoutId, KeyboardLayout>> = {
  solo: {
    id: 'solo',
    label: '單人鍵盤',
    move: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'] },
    buttons: {
      light: ['KeyJ'],
      heavy: ['KeyK'],
      guard: ['KeyL'],
      skill_1: ['KeyU'],
      skill_2: ['KeyI'],
      skill_3: ['KeyO'],
      ultimate: ['Semicolon'],
      jump: ['Space'],
      dash: ['ShiftLeft'],
    },
    pause: ['Escape'],
  },
  split_p1: {
    id: 'split_p1',
    label: '雙人鍵盤・P1（左區）',
    move: { up: ['KeyW'], down: ['KeyS'], left: ['KeyA'], right: ['KeyD'] },
    buttons: {
      light: ['KeyF'],
      heavy: ['KeyG'],
      guard: ['KeyH'],
      skill_1: ['KeyR'],
      skill_2: ['KeyT'],
      skill_3: ['KeyY'],
      ultimate: ['KeyB'],
      jump: ['Space'],
      dash: ['ShiftLeft'],
    },
    pause: ['Escape'],
  },
  split_p2: {
    id: 'split_p2',
    label: '雙人鍵盤・P2（右區）',
    move: { up: ['ArrowUp'], down: ['ArrowDown'], left: ['ArrowLeft'], right: ['ArrowRight'] },
    buttons: {
      light: ['KeyK'],
      heavy: ['KeyL'],
      guard: ['Semicolon'],
      skill_1: ['KeyI'],
      skill_2: ['KeyO'],
      skill_3: ['KeyP'],
      ultimate: ['Comma'],
      jump: ['Slash'],
      dash: ['Period'],
    },
    pause: ['Escape'],
  },
};

// ---------------------------------------------------------------------------
// 手把（Gamepad API，mapping === 'standard'）
// ---------------------------------------------------------------------------

/** W3C standard gamepad 按鍵索引。 */
export const STANDARD_GAMEPAD_BUTTON = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  BACK: 8,
  START: 9,
  LS: 10,
  RS: 11,
  DPAD_UP: 12,
  DPAD_DOWN: 13,
  DPAD_LEFT: 14,
  DPAD_RIGHT: 15,
  HOME: 16,
} as const;

/** W3C standard gamepad 軸索引（搖桿上推為負值；轉為 MoveAxes 時乘上 GamepadLayout.moveAxisSign）。 */
export const STANDARD_GAMEPAD_AXIS = {
  LEFT_X: 0,
  LEFT_Y: 1,
  RIGHT_X: 2,
  RIGHT_Y: 3,
} as const;

export interface GamepadLayout {
  id: 'standard';
  label: string;
  /** 以左搖桿移動。 */
  moveAxes: { x: number; y: number };
  /**
   * 原始軸值轉為 MoveAxes 時的符號：`move.x = raw[x] * sign.x`、`move.y = raw[y] * sign.y`。
   * standard mapping 上推為負，故預設 y = -1（上推 → MoveAxes.y = +1 = 螢幕上）。
   */
  moveAxisSign: { x: 1 | -1; y: 1 | -1 };
  /** 十字鍵亦可移動。 */
  dpadMoves: boolean;
  /** 圓形死區半徑（0–1）。 */
  deadzone: number;
  /** 類比扳機（LT/RT）視為按下的門檻。 */
  triggerThreshold: number;
  buttons: Readonly<Record<InputButton, readonly number[]>>;
  pause: readonly number[];
  menu: Readonly<Record<Exclude<MenuButton, 'pause'>, readonly number[]>>;
}

const GP = STANDARD_GAMEPAD_BUTTON;

export const DEFAULT_GAMEPAD_LAYOUT: Readonly<GamepadLayout> = {
  id: 'standard',
  label: '手把（標準配置）',
  moveAxes: { x: STANDARD_GAMEPAD_AXIS.LEFT_X, y: STANDARD_GAMEPAD_AXIS.LEFT_Y },
  moveAxisSign: { x: 1, y: -1 },
  dpadMoves: true,
  deadzone: 0.2,
  triggerThreshold: 0.5,
  buttons: {
    light: [GP.X],
    heavy: [GP.Y],
    jump: [GP.A],
    dash: [GP.B],
    guard: [GP.RB],
    skill_1: [GP.LB],
    skill_2: [GP.LT],
    skill_3: [GP.RT],
    ultimate: [GP.RS],
  },
  pause: [GP.START],
  menu: { confirm: [GP.A], cancel: [GP.B] },
};

// ---------------------------------------------------------------------------
// 行動多點觸控（左 360° 虛擬類比搖桿 + 右 9 個戰鬥按鍵）
// ---------------------------------------------------------------------------

export interface TouchLayout {
  /** 搖桿圓形死區（0–1，相對搖桿滿刻度半徑）；死區外重映射到 0–1，軸長 ≤ 1。 */
  deadzone: number;
  /** 右側戰鬥按鍵（UI 依此順序排列；恰好涵蓋 INPUT_BUTTONS 各一次）。 */
  buttons: readonly InputButton[];
}

export const DEFAULT_TOUCH_LAYOUT: Readonly<TouchLayout> = {
  deadzone: 0.18,
  buttons: ['light', 'heavy', 'guard', 'jump', 'dash', 'skill_1', 'skill_2', 'skill_3', 'ultimate'],
};

/** 觸控即時顯示狀態（UI 每幀讀取以繪製搖桿頭與按下回饋）。 */
export interface TouchControlsSnapshot {
  /** false = 觸控停用（未啟用、非對戰、暫停、直向、WebGL 遺失）；此時所有輸入被忽略。 */
  readonly enabled: boolean;
  /** 已套用死區與歸一化的螢幕相對軸（x+ 右、y+ 上，長度 ≤ 1）。 */
  readonly stick: { readonly active: boolean; readonly x: number; readonly y: number };
  readonly held: Readonly<Record<InputButton, boolean>>;
}

/**
 * UI 觸控覆層 → 輸入管線的純數值介面。座標一律為 CSS px（PointerEvent.clientX / clientY）。
 * 實作：src/input/touch.ts 的 createTouchController；UI 只依本型別呼叫（由 game 經 GameUi.setTouchControls 注入）。
 * 每個 pointerId 獨立追蹤：一指推搖桿的同時其他指可各自按住不同按鍵。
 */
export interface TouchControlsSink {
  /** 搖桿區 pointerdown：以 (originX, originY) 為中心、radiusPx 為滿刻度。已有搖桿指頭或停用時忽略。 */
  stickStart(pointerId: number, originX: number, originY: number, radiusPx: number): void;
  /** 只接受目前持有搖桿的 pointerId；螢幕 y 向下，轉成 MoveAxes 時反號（y+ = 上）。 */
  stickMove(pointerId: number, x: number, y: number): void;
  /** 戰鬥鍵 pointerdown。同一 pointerId 只持有一個按鍵（後者取代前者）；按下即鎖存，兩次 poll 間的短觸不漏。 */
  buttonDown(pointerId: number, button: InputButton): void;
  /** pointerup / pointercancel / lostpointercapture：釋放該 pointerId 持有的搖桿或按鍵；未知 id 忽略。 */
  release(pointerId: number): void;
  /** 立即清空所有搖桿、按壓與鎖存（防卡鍵）。 */
  clearAll(): void;
  snapshot(): TouchControlsSnapshot;
  /** 2–8 人（選用）：目標切換鈕；鎖存到下一次 poll 輸出 targetCycle。 */
  targetCycle?(direction: TargetCycle): void;
  /** 2–8 人（選用）：點選迷你血條直接鎖定；鎖存到下一次 poll 輸出 targetSelect。 */
  targetSelect?(slot: FighterSlot): void;
}

// ---------------------------------------------------------------------------
// 2–8 人鎖定目標切換（鍵盤／手把；觸控見 TouchControlsSink.targetCycle）
// ---------------------------------------------------------------------------

/**
 * 目標切換綁定（不屬於 INPUT_BUTTONS，不影響既有 9 鍵配置與分區不重疊檢查）：
 * - 鍵盤：E = 下一位、Q = 上一位（solo 配置未使用，WASD 左手可及）。
 * - 手把：右搖桿水平撥動（越過 stickThreshold 觸發一次，回到 stickRelease 內才可再觸發）、
 *   L3 = 下一位、Back／Select = 上一位（standard mapping 8 個主要按鍵已用完，R3 為必殺）。
 */
export interface TargetSwitchBindings {
  keyboard: { readonly next: readonly KeyCode[]; readonly prev: readonly KeyCode[] };
  gamepad: {
    readonly next: readonly number[];
    readonly prev: readonly number[];
    /** 右搖桿水平軸索引；正值 = 下一位。 */
    readonly stickAxis: number;
    readonly stickThreshold: number;
    readonly stickRelease: number;
  };
}

export const DEFAULT_TARGET_SWITCH_BINDINGS: Readonly<TargetSwitchBindings> = {
  keyboard: { next: ['KeyE'], prev: ['KeyQ'] },
  gamepad: {
    next: [STANDARD_GAMEPAD_BUTTON.LS],
    prev: [STANDARD_GAMEPAD_BUTTON.BACK],
    stickAxis: STANDARD_GAMEPAD_AXIS.RIGHT_X,
    stickThreshold: 0.6,
    stickRelease: 0.3,
  },
};

// ---------------------------------------------------------------------------
// 玩家輸入來源與整體設定
// ---------------------------------------------------------------------------

export type PlayerInputSource =
  | { kind: 'keyboard'; layoutId: KeyboardLayoutId }
  | { kind: 'gamepad'; gamepadIndex: number }
  /** 行動多點觸控（僅 P1；控制器由 src/input/touch.ts 建立並經 InputEnv.touch 注入）。 */
  | { kind: 'touch' }
  | { kind: 'ai' }
  | { kind: 'none' };

export interface InputConfig {
  /** 依 PlayerSlot（0 = P1、1 = P2）索引。 */
  players: readonly [PlayerInputSource, PlayerInputSource];
  keyboardLayouts: Readonly<Record<KeyboardLayoutId, KeyboardLayout>>;
  gamepad: Readonly<GamepadLayout>;
  /** 觸控配置；省略時使用 DEFAULT_TOUCH_LAYOUT。 */
  touch?: Readonly<TouchLayout>;
  /** 指令緩衝幀數（提早按下的攻擊在此幀數內仍會觸發）。 */
  inputBufferFrames: number;
  /** 2–8 人目標切換綁定；省略時使用 DEFAULT_TARGET_SWITCH_BINDINGS。 */
  targetSwitch?: Readonly<TargetSwitchBindings>;
}

/** PvE 預設：P1 單人鍵盤，P2 由 AI 控制。 */
export const DEFAULT_PVE_INPUT: Readonly<InputConfig> = {
  players: [{ kind: 'keyboard', layoutId: 'solo' }, { kind: 'ai' }],
  keyboardLayouts: DEFAULT_KEYBOARD_LAYOUTS,
  gamepad: DEFAULT_GAMEPAD_LAYOUT,
  inputBufferFrames: 6,
};

/** Local PvP 預設：單鍵盤左右分區；偵測到手把時由 UI 改指派為 gamepad。 */
export const DEFAULT_PVP_INPUT: Readonly<InputConfig> = {
  players: [
    { kind: 'keyboard', layoutId: 'split_p1' },
    { kind: 'keyboard', layoutId: 'split_p2' },
  ],
  keyboardLayouts: DEFAULT_KEYBOARD_LAYOUTS,
  gamepad: DEFAULT_GAMEPAD_LAYOUT,
  inputBufferFrames: 6,
};

/** 產生/輪詢單一玩家輸入的提供者（`src/input/` 實作鍵盤、手把與觸控；AI 另見 PveController）。 */
export interface PlayerInputProvider {
  readonly source: PlayerInputSource;
  /** 每個模擬 tick 呼叫一次，回傳含邊緣觸發的快照。 */
  poll(tick: number): PlayerInputState;
  dispose(): void;
}
