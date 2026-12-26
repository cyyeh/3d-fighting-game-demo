/**
 * 輸入契約：單鍵盤雙人分區、單人鍵盤與瀏覽器 Gamepad API（standard mapping）。
 *
 * 規則：本檔不得 import `three` 或其他契約檔的執行期內容；DOM 事件的讀取由 `src/input/` 實作，
 * 本檔只定義「邏輯按鍵」、輸入快照與鍵位設定結構，讓 AI 與真人輸出完全相同的格式。
 *
 * 鍵盤一律使用 `KeyboardEvent.code`（實體鍵位，與鍵盤語系無關）。
 */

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

export type InputSourceKind = 'keyboard' | 'gamepad' | 'ai' | 'none';

/** 單一玩家於單一模擬 tick 的輸入快照（真人與 AI 共用）。 */
export interface PlayerInputState {
  tick: number;
  move: MoveAxes;
  buttons: Readonly<Record<InputButton, ButtonState>>;
  source: InputSourceKind;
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
// 玩家輸入來源與整體設定
// ---------------------------------------------------------------------------

export type PlayerInputSource =
  | { kind: 'keyboard'; layoutId: KeyboardLayoutId }
  | { kind: 'gamepad'; gamepadIndex: number }
  | { kind: 'ai' }
  | { kind: 'none' };

export interface InputConfig {
  /** 依 PlayerSlot（0 = P1、1 = P2）索引。 */
  players: readonly [PlayerInputSource, PlayerInputSource];
  keyboardLayouts: Readonly<Record<KeyboardLayoutId, KeyboardLayout>>;
  gamepad: Readonly<GamepadLayout>;
  /** 指令緩衝幀數（提早按下的攻擊在此幀數內仍會觸發）。 */
  inputBufferFrames: number;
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

/** 產生/輪詢單一玩家輸入的提供者（`src/input/` 實作鍵盤與手把；AI 另見 PveController）。 */
export interface PlayerInputProvider {
  readonly source: PlayerInputSource;
  /** 每個模擬 tick 呼叫一次，回傳含邊緣觸發的快照。 */
  poll(tick: number): PlayerInputState;
  dispose(): void;
}
