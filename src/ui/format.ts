/**
 * UI 純邏輯格式化與靜態資料對照（無 DOM / Three.js 依賴，可直接於 Node 單元測試）。
 * 所有鍵位、職業、招式、幀數據均直接讀取自 src/types/、src/data/、src/core/。
 */

import { getMoveFrameData } from '../core';
import { ROSTER, ROSTER_ORDER } from '../data/roster';
import { STAGE_ORDER } from '../data/stages';
import {
  ATTACK_ACTION_STATES,
  SIMULATION_HZ,
  moveIdOf,
  type AttackActionState,
  type FighterId,
  type MoveTag,
  type RoundEndReason,
  type StatusEffectKind,
} from '../types/combat';
import {
  DEFAULT_GAMEPAD_LAYOUT,
  DEFAULT_KEYBOARD_LAYOUTS,
  INPUT_BUTTONS,
  STANDARD_GAMEPAD_BUTTON,
  type InputButton,
  type KeyboardLayoutId,
} from '../types/input';

// ---------------------------------------------------------------------------
// 鍵盤與手把按鍵標籤
// ---------------------------------------------------------------------------

const SPECIAL_KEY_LABELS: Readonly<Record<string, string>> = {
  Space: '空白鍵',
  ShiftLeft: '左 Shift',
  ShiftRight: '右 Shift',
  ControlLeft: '左 Ctrl',
  ControlRight: '右 Ctrl',
  AltLeft: '左 Alt',
  AltRight: '右 Alt',
  Enter: 'Enter',
  Escape: 'Esc',
  Backspace: 'Backspace',
  Tab: 'Tab',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Semicolon: ';',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
};

/** 將 KeyboardEvent.code 轉成介面顯示用短標籤。 */
export function formatKeyCode(code: string): string {
  const mapped = SPECIAL_KEY_LABELS[code];
  if (mapped !== undefined) return mapped;
  if (code.startsWith('Key') && code.length === 4) {
    return code.slice(3);
  }
  if (code.startsWith('Digit') && code.length === 6) {
    return code.slice(5);
  }
  if (code.startsWith('Numpad')) {
    return `Num ${code.slice(6)}`;
  }
  return code;
}

export function formatKeyList(codes: readonly string[]): string {
  if (codes.length === 0) return '—';
  return codes.map(formatKeyCode).join(' / ');
}

const GAMEPAD_BUTTON_LABELS: Readonly<Record<number, string>> = {
  [STANDARD_GAMEPAD_BUTTON.A]: 'A / ✕',
  [STANDARD_GAMEPAD_BUTTON.B]: 'B / ○',
  [STANDARD_GAMEPAD_BUTTON.X]: 'X / □',
  [STANDARD_GAMEPAD_BUTTON.Y]: 'Y / △',
  [STANDARD_GAMEPAD_BUTTON.LB]: 'LB / L1',
  [STANDARD_GAMEPAD_BUTTON.RB]: 'RB / R1',
  [STANDARD_GAMEPAD_BUTTON.LT]: 'LT / L2',
  [STANDARD_GAMEPAD_BUTTON.RT]: 'RT / R2',
  [STANDARD_GAMEPAD_BUTTON.BACK]: 'Back',
  [STANDARD_GAMEPAD_BUTTON.START]: 'Start',
  [STANDARD_GAMEPAD_BUTTON.LS]: 'L3',
  [STANDARD_GAMEPAD_BUTTON.RS]: 'R3',
  [STANDARD_GAMEPAD_BUTTON.DPAD_UP]: '十字鍵 ↑',
  [STANDARD_GAMEPAD_BUTTON.DPAD_DOWN]: '十字鍵 ↓',
  [STANDARD_GAMEPAD_BUTTON.DPAD_LEFT]: '十字鍵 ←',
  [STANDARD_GAMEPAD_BUTTON.DPAD_RIGHT]: '十字鍵 →',
  [STANDARD_GAMEPAD_BUTTON.HOME]: 'Home',
};

export function formatGamepadButton(index: number): string {
  return GAMEPAD_BUTTON_LABELS[index] ?? `Btn ${index}`;
}

export function formatGamepadButtonList(indices: readonly number[]): string {
  if (indices.length === 0) return '—';
  return indices.map(formatGamepadButton).join(' / ');
}

export const INPUT_BUTTON_LABELS: Readonly<Record<InputButton, string>> = {
  light: '輕攻擊',
  heavy: '重攻擊',
  guard: '防禦',
  jump: '跳躍',
  dash: '衝刺／閃避',
  skill_1: '技能一',
  skill_2: '技能二',
  skill_3: '技能三',
  ultimate: '必殺技（滿氣）',
};

export const TOUCH_BUTTON_SHORT_LABELS: Readonly<Record<InputButton, string>> = {
  light: '輕攻',
  heavy: '重攻',
  guard: '防禦',
  jump: '跳躍',
  dash: '閃避',
  skill_1: '技 1',
  skill_2: '技 2',
  skill_3: '技 3',
  ultimate: '必殺',
};

export interface ControlBindingRow {
  readonly action: string;
  readonly solo: string;
  readonly splitP1: string;
  readonly splitP2: string;
  readonly gamepad: string;
}

/** 依契約常數 DEFAULT_KEYBOARD_LAYOUTS 與 DEFAULT_GAMEPAD_LAYOUT 產生操作對照表。 */
export function buildControlBindingRows(): readonly ControlBindingRow[] {
  const solo = DEFAULT_KEYBOARD_LAYOUTS.solo;
  const p1 = DEFAULT_KEYBOARD_LAYOUTS.split_p1;
  const p2 = DEFAULT_KEYBOARD_LAYOUTS.split_p2;
  const gp = DEFAULT_GAMEPAD_LAYOUT;

  const formatDir = (dir: typeof solo.move): string =>
    `${formatKeyList(dir.up)} ${formatKeyList(dir.left)} ${formatKeyList(dir.down)} ${formatKeyList(dir.right)}`;

  const rows: ControlBindingRow[] = [
    {
      action: '360° 移動',
      solo: formatDir(solo.move),
      splitP1: formatDir(p1.move),
      splitP2: formatDir(p2.move),
      gamepad: gp.dpadMoves ? '左搖桿 / 十字鍵' : '左搖桿',
    },
  ];

  const orderedButtons: readonly InputButton[] = [
    'light',
    'heavy',
    'guard',
    'jump',
    'dash',
    'skill_1',
    'skill_2',
    'skill_3',
    'ultimate',
  ];

  for (const button of orderedButtons) {
    rows.push({
      action: INPUT_BUTTON_LABELS[button],
      solo: formatKeyList(solo.buttons[button]),
      splitP1: formatKeyList(p1.buttons[button]),
      splitP2: formatKeyList(p2.buttons[button]),
      gamepad: formatGamepadButtonList(gp.buttons[button]),
    });
  }

  rows.push({
    action: '暫停／選單',
    solo: formatKeyList(solo.pause),
    splitP1: formatKeyList(p1.pause),
    splitP2: formatKeyList(p2.pause),
    gamepad: formatGamepadButtonList(gp.pause),
  });

  return rows;
}

/** 取得特定邏輯按鍵在指定鍵盤／手把／觸控配置下的顯示文字；null 時顯示預設手把按鍵。 */
export function getKeyHintForButton(
  button: InputButton,
  layoutId: KeyboardLayoutId | null,
  hasGamepad = false,
  hasTouch = false,
): string {
  const parts: string[] = [];
  if (hasTouch) {
    parts.push(`觸控「${TOUCH_BUTTON_SHORT_LABELS[button]}」`);
  }
  if (layoutId !== null) {
    parts.push(formatKeyList(DEFAULT_KEYBOARD_LAYOUTS[layoutId].buttons[button]));
  }
  if (hasGamepad || (layoutId === null && !hasTouch)) {
    parts.push(formatGamepadButtonList(DEFAULT_GAMEPAD_LAYOUT.buttons[button]));
  }
  return parts.join(' · ');
}

/** 格式化實戰 HUD 滿氣必殺提示標籤（支援鍵盤、手把、行動觸控與區網對手）。 */
export function formatUltimateReadyLabel(info: {
  readonly controller: 'human' | 'ai' | 'remote';
  readonly keyboardLayoutId: KeyboardLayoutId | null;
  readonly gamepadIndex: number | null;
  readonly touch?: boolean;
}): string {
  if (info.controller === 'ai' || info.controller === 'remote') return '必殺就緒 MAX';
  if (info.touch) {
    if (info.gamepadIndex !== null) {
      const gp = formatGamepadButtonList(DEFAULT_GAMEPAD_LAYOUT.buttons.ultimate);
      return `必殺就緒 · 必殺鍵 / ${gp}`;
    }
    return '必殺就緒 · 必殺鍵';
  }
  const ultKey = getKeyHintForButton('ultimate', info.keyboardLayoutId, info.gamepadIndex !== null);
  return ultKey ? `必殺就緒 · ${ultKey}` : '必殺就緒 MAX';
}

// ---------------------------------------------------------------------------
// 計時、狀態與招式表資料
// ---------------------------------------------------------------------------

export interface RoundTimerDisplay {
  readonly seconds: number;
  readonly text: string;
  readonly urgent: boolean;
}

/** 將剩餘幀數轉成回合倒數秒數顯示（向上取整，≤ 10 秒標示緊急）。 */
export function formatRoundTimer(roundTimerFrames: number): RoundTimerDisplay {
  const clampedFrames = Math.max(0, Number.isFinite(roundTimerFrames) ? roundTimerFrames : 0);
  const seconds = Math.min(99, Math.ceil(clampedFrames / SIMULATION_HZ));
  return {
    seconds,
    text: String(seconds).padStart(2, '0'),
    urgent: seconds <= 10,
  };
}

export function formatCooldownSeconds(frames: number): string {
  const clamped = Math.max(0, Number.isFinite(frames) ? frames : 0);
  return `${(clamped / SIMULATION_HZ).toFixed(1)}s`;
}

export function formatRoundEndReason(reason: RoundEndReason): string {
  switch (reason) {
    case 'ko':
      return 'K.O.';
    case 'double_ko':
      return '雙方同時 K.O.';
    case 'timeout':
      return '時間到判定';
  }
}

export type StatusBadgeTone =
  | 'burn'
  | 'paralysis'
  | 'adrenaline'
  | 'armor'
  | 'chill'
  | 'fortify';

export interface StatusBadgeMeta {
  readonly label: string;
  readonly short: string;
  readonly tone: StatusBadgeTone;
}

export const STATUS_META: Readonly<Record<StatusEffectKind, StatusBadgeMeta>> = {
  burn_slow: { label: '灼傷緩速', short: '灼傷', tone: 'burn' },
  paralysis: { label: '麻痺硬直', short: '麻痺', tone: 'paralysis' },
  adrenaline: { label: '腎上腺素', short: '加速', tone: 'adrenaline' },
  super_armor: { label: '霸體', short: '霸體', tone: 'armor' },
  chill_slow: { label: '低溫緩速', short: '緩速', tone: 'chill' },
  fortify: { label: '防禦強化', short: '減傷', tone: 'fortify' },
};

/** 標題頁副標文案（動態讀取職業與場地總數）。 */
export function formatTitleSubtitle(
  fighterCount: number = ROSTER_ORDER.length,
  stageCount: number = STAGE_ORDER.length,
): string {
  return `${fighterCount} 位現實職業專家化身格鬥家，在 ${stageCount} 張寫實主題場地展開 360° 自由鎖定近身攻防。`;
}

/** 出招表彈窗分頁標籤（動態讀取職業總數）。 */
export function formatMoveListTabLabel(fighterCount: number = ROSTER_ORDER.length): string {
  return `${fighterCount} 職業出招表與機制`;
}

/** 建置載入畫面提示清單（動態讀取總數並涵蓋全部 12 位職業重點）。 */
export function buildLoadingTips(
  fighterCount: number = ROSTER_ORDER.length,
  stageCount: number = STAGE_ORDER.length,
): readonly string[] {
  return [
    `共有 ${fighterCount} 位現實職業格鬥家與 ${stageCount} 張寫實主題競技場，每位角色都擁有專屬主場與獨立機制量表。`,
    '按住防禦鍵可擋下正面連段，但注意防禦耐久歸零會觸發破防硬直。',
    '中華主廚的「熱油潑灑」會在地面留下灼傷緩速區，累積滿火候能強化猛火翻炒。',
    '消防員的「消防斧重劈」命中防禦中的對手可直接破防，搭配高壓水柱控場效果極佳。',
    '外科醫師的「腎上腺素」能提升攻速與移速，並允許輕攻擊直接取消至職業技能。',
    '建築工人的「安全帽硬抗」附帶霸體減傷，硬吃攻擊後可立刻派生頭槌反打。',
    '鎮暴警員累積滿值防線韌性時「盾牆衝撞」附帶破防，施放「防線反制」可獲防禦強化減傷並盾擊反推。',
    '汽修技師滿載扭力增壓進入超載後，「氣動渦輪突刺」第 4 段可直接破防；「潤滑機油漬」能有效牽制走位。',
    '高壓電工可佈設「電弧線圈」搭配「高壓拉弧」遠距麻痺對手，並以「絕緣閃步」拉開距離同時蓄電。',
    '城市外送員高速移動累積滿值準點動能時，「極速甩尾」將解鎖第 3 段浮空追擊，搭配「保溫箱重砸」破防突襲。',
    '職業拳擊手連擊命中累積滿值連擊節奏後，「重砲肝臟擊」可直接破防，配合「搖閃上鉤拳」與「巔峰步法」掌控貼身戰。',
    '精品咖啡師的「9 Bar 高壓蒸氣」會在終點留下蒸氣幕遮蔽對手鎖定，搭配「滾燙濃縮潑灑」與「旋風打發」主導中距。',
    '伐木工累積滿值巨木慣性可將「巨木震地劈」震波半徑擴大至 6m，「鏈鋸連斬」能連續鋸破固守防線。',
    '化學研究員的「液態氮投擲」與「急凍噴流」可層層施加低溫緩速，留意低溫液氮槽容量避免歸零冷卻。',
    '氣條集滿 100% 時施放滿氣必殺技，享有專屬高張力特寫演出與高爆發傷害。',
  ];
}

export const LOADING_TIPS: readonly string[] = buildLoadingTips();

export const MOVE_TAG_LABELS: Readonly<Record<MoveTag, string>> = {
  combo_starter: '起手',
  combo_ender: '收尾',
  launcher: '浮空',
  knockback: '擊退',
  knockdown: '擊倒',
  guard_break: '破防',
  guard_crush: '削防',
  multi_hit: '多段',
  dash_in: '突進',
  evasive: '位移閃避',
  anti_air: '對空',
  wide_arc: '廣域',
  area: '範圍',
  projectile: '遠距',
  ground_zone: '地面區域',
  status: '異常狀態',
  buff: '強化',
  counter: '反擊',
  super_armor: '霸體',
  invulnerable_startup: '起手無敵',
  cinematic: '必殺演出',
};

export const FIGHTER_STAT_LABELS: readonly { readonly key: keyof typeof ROSTER.chef.stats; readonly label: string }[] =
  [
    { key: 'power', label: '威力' },
    { key: 'speed', label: '速度' },
    { key: 'range', label: '距離' },
    { key: 'defense', label: '防禦' },
    { key: 'difficulty', label: '上手難度' },
  ];

const SLOT_TO_INPUT_BUTTON: Readonly<Record<AttackActionState, InputButton>> = {
  light_1: 'light',
  light_2: 'light',
  light_3: 'light',
  heavy: 'heavy',
  skill_1: 'skill_1',
  skill_2: 'skill_2',
  skill_3: 'skill_3',
  ultimate: 'ultimate',
};

export interface MoveDisplayRow {
  readonly slot: AttackActionState;
  readonly name: string;
  readonly command: string;
  readonly keyHint: string;
  readonly description: string;
  readonly startupFrames: number;
  readonly totalFrames: number;
  readonly hitCount: number;
  readonly reachMeters: number;
  readonly meterCost: number;
  readonly tagLabels: readonly string[];
  readonly isUltimate: boolean;
}

/** 組合靜態招式規格與核心幀數據，產出選角／出招表用的顯示清單。 */
export function buildFighterMoveRows(
  fighterId: FighterId,
  layoutId: KeyboardLayoutId | null = 'solo',
  hasGamepad = false,
  hasTouch = false,
): readonly MoveDisplayRow[] {
  const spec = ROSTER[fighterId];
  return ATTACK_ACTION_STATES.map((slot) => {
    const move = spec.moves[slot];
    const frameData = getMoveFrameData(moveIdOf(fighterId, slot));
    const button = SLOT_TO_INPUT_BUTTON[slot];
    const rawKey = getKeyHintForButton(button, layoutId, hasGamepad, hasTouch);
    const keyHint =
      slot === 'light_2' ? `${rawKey} ×2` : slot === 'light_3' ? `${rawKey} ×3` : rawKey;

    return {
      slot,
      name: move.name,
      command: move.command,
      keyHint,
      description: move.description,
      startupFrames: frameData.startup,
      totalFrames: frameData.totalFrames,
      hitCount: move.hitCount,
      reachMeters: move.reachMeters,
      meterCost: move.meterCost,
      tagLabels: move.tags.map((tag) => MOVE_TAG_LABELS[tag]),
      isUltimate: slot === 'ultimate',
    };
  });
}

/** 確認 INPUT_BUTTONS 常數涵蓋量（供測試驗證與資料完整性檢查）。 */
export const ALL_INPUT_BUTTONS: readonly InputButton[] = INPUT_BUTTONS;
