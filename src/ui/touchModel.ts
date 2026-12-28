/**
 * 行動觸控介面、直向橫屏引導、渲染狀態提示與 3D 展示台可見區計算（純邏輯，無 DOM 依賴）。
 * 僅引用契約型別與靜態常數，可直接於 Node 單元測試。
 */

import type {
  NormalizedRect,
  RenderNotice,
  ScreenId,
  TouchControlsSetting,
} from '../game/contracts';
import { DEFAULT_TOUCH_LAYOUT, type InputButton } from '../types/input';
import { INPUT_BUTTON_LABELS, TOUCH_BUTTON_SHORT_LABELS } from './format';

export type TouchButtonGroup = 'attack' | 'defense' | 'skill' | 'ultimate';

export interface TouchButtonMeta {
  readonly button: InputButton;
  /** 覆層按鍵上顯示的簡短標籤。 */
  readonly shortLabel: string;
  /** 完整動作名稱（對齊 INPUT_BUTTON_LABELS）。 */
  readonly label: string;
  /** 視覺色系分組。 */
  readonly group: TouchButtonGroup;
  /** 操作教學表顯示的畫面分區。 */
  readonly zone: string;
  /** 精簡操作說明。 */
  readonly hint: string;
}

export const TOUCH_BUTTON_META: Readonly<Record<InputButton, TouchButtonMeta>> = {
  light: {
    button: 'light',
    shortLabel: TOUCH_BUTTON_SHORT_LABELS.light,
    label: INPUT_BUTTON_LABELS.light,
    group: 'attack',
    zone: '右側下排・主攻',
    hint: '快速起手，連續點擊可打出三段輕連段',
  },
  heavy: {
    button: 'heavy',
    shortLabel: TOUCH_BUTTON_SHORT_LABELS.heavy,
    label: INPUT_BUTTON_LABELS.heavy,
    group: 'attack',
    zone: '右側下排・主攻',
    hint: '高傷重擊與連段收尾，部分職業具破防特性',
  },
  guard: {
    button: 'guard',
    shortLabel: TOUCH_BUTTON_SHORT_LABELS.guard,
    label: INPUT_BUTTON_LABELS.guard,
    group: 'defense',
    zone: '右側中排・身法',
    hint: '按住格擋正面攻擊（注意防禦耐久值）',
  },
  jump: {
    button: 'jump',
    shortLabel: TOUCH_BUTTON_SHORT_LABELS.jump,
    label: INPUT_BUTTON_LABELS.jump,
    group: 'defense',
    zone: '右側下排・身法',
    hint: '躍起閃避地面區域技與下段壓制',
  },
  dash: {
    button: 'dash',
    shortLabel: TOUCH_BUTTON_SHORT_LABELS.dash,
    label: INPUT_BUTTON_LABELS.dash,
    group: 'defense',
    zone: '右側中排・身法',
    hint: '搭配左搖桿方向進行 360° 突進或迴避',
  },
  skill_1: {
    button: 'skill_1',
    shortLabel: TOUCH_BUTTON_SHORT_LABELS.skill_1,
    label: INPUT_BUTTON_LABELS.skill_1,
    group: 'skill',
    zone: '右側上排・職業技',
    hint: '施放該職業專屬技能一',
  },
  skill_2: {
    button: 'skill_2',
    shortLabel: TOUCH_BUTTON_SHORT_LABELS.skill_2,
    label: INPUT_BUTTON_LABELS.skill_2,
    group: 'skill',
    zone: '右側上排・職業技',
    hint: '施放該職業專屬技能二',
  },
  skill_3: {
    button: 'skill_3',
    shortLabel: TOUCH_BUTTON_SHORT_LABELS.skill_3,
    label: INPUT_BUTTON_LABELS.skill_3,
    group: 'skill',
    zone: '右側上排・職業技',
    hint: '施放該職業專屬技能三',
  },
  ultimate: {
    button: 'ultimate',
    shortLabel: TOUCH_BUTTON_SHORT_LABELS.ultimate,
    label: INPUT_BUTTON_LABELS.ultimate,
    group: 'ultimate',
    zone: '右側中排・終結',
    hint: '氣條達 100% 滿氣時按鍵發光，點擊發動必殺技',
  },
};

/** 依契約 DEFAULT_TOUCH_LAYOUT.buttons 順序取得全部 9 個觸控按鍵定義。 */
export function getOrderedTouchButtons(): readonly TouchButtonMeta[] {
  return DEFAULT_TOUCH_LAYOUT.buttons.map((button) => TOUCH_BUTTON_META[button]);
}

export interface TouchControlGuideRow {
  readonly action: string;
  readonly control: string;
  readonly zone: string;
  readonly hint: string;
}

/** 建立操作教學「行動觸控操作」分頁的對照表（搖桿 + 9 戰鬥鍵 + 暫停鈕）。 */
export function buildTouchControlRows(): readonly TouchControlGuideRow[] {
  const rows: TouchControlGuideRow[] = [
    {
      action: '360° 移動',
      control: '虛擬類比搖桿',
      zone: '左下角搖桿區',
      hint: '任意處按下即動態定錨，往各方向拖曳自由走位（含圓形死區）',
    },
  ];

  for (const meta of getOrderedTouchButtons()) {
    rows.push({
      action: meta.label,
      control: meta.shortLabel,
      zone: meta.zone,
      hint: meta.hint,
    });
  }

  rows.push({
    action: '暫停／選單',
    control: '暫停鈕',
    zone: '頂部中央計時下方',
    hint: '點擊暫停對戰並開啟出招表、設定或重新選角',
  });

  return rows;
}

export function formatTouchControlsSetting(setting: TouchControlsSetting): string {
  switch (setting) {
    case 'auto':
      return '自動';
    case 'on':
      return '開啟';
    case 'off':
      return '關閉';
  }
}

// ---------------------------------------------------------------------------
// 觸控覆層與直向橫屏引導顯示判斷
// ---------------------------------------------------------------------------

export interface TouchOverlayVisibilityInput {
  readonly active: boolean;
  readonly screen: ScreenId | null;
  readonly paused: boolean;
  readonly portraitBlocked: boolean;
  readonly contextLost: boolean;
  /** 2–8 人房間觀戰中（純觀戰或本機淘汰後轉觀戰）：完全隱藏搖桿與 9 鍵。 */
  readonly spectating?: boolean;
}

/**
 * 觸控覆層顯示條件：只在對戰畫面、未暫停、觸控啟用、非直向阻擋、非觀戰且 WebGL 正常時顯示。
 */
export function shouldShowTouchOverlay(input: TouchOverlayVisibilityInput): boolean {
  return (
    input.active &&
    input.screen === 'battle' &&
    !input.paused &&
    !input.portraitBlocked &&
    !input.contextLost &&
    input.spectating !== true
  );
}

export interface PortraitPromptInput {
  readonly touchDevice: boolean;
  readonly portrait: boolean;
  readonly screen: ScreenId | null;
  readonly dismissedForMenu: boolean;
}

export interface PortraitPromptState {
  readonly visible: boolean;
  /** true = 對戰中直向：不可手動關閉，須旋轉回橫向（app 已自動暫停並清空觸控）。 */
  readonly blocking: boolean;
  /** true = 非對戰選單直向：提供「仍以直向繼續」按鈕避免卡死。 */
  readonly canDismiss: boolean;
}

/** 計算行動觸控裝置直向橫屏引導覆層的顯示狀態。 */
export function resolvePortraitPromptState(input: PortraitPromptInput): PortraitPromptState {
  if (!input.touchDevice || !input.portrait) {
    return { visible: false, blocking: false, canDismiss: false };
  }
  if (input.screen === 'battle') {
    return { visible: true, blocking: true, canDismiss: false };
  }
  if (input.dismissedForMenu) {
    return { visible: false, blocking: false, canDismiss: false };
  }
  return { visible: true, blocking: false, canDismiss: true };
}

// ---------------------------------------------------------------------------
// 虛擬搖桿視覺偏移與 3D 展示台比例矩形換算
// ---------------------------------------------------------------------------

/** 將歸一化搖桿軸（x+ 右、y+ 上，長度 ≤ 1）轉成 DOM 搖桿頭 CSS 像素位移（y 向下）。 */
export function computeStickKnobOffset(
  stick: { readonly active: boolean; readonly x: number; readonly y: number },
  maxTravelPx: number,
): { readonly dx: number; readonly dy: number } {
  if (!stick.active || !Number.isFinite(maxTravelPx) || maxTravelPx <= 0) {
    return { dx: 0, dy: 0 };
  }
  const rawX = Number.isFinite(stick.x) ? stick.x : 0;
  const rawY = Number.isFinite(stick.y) ? stick.y : 0;
  const len = Math.hypot(rawX, rawY);
  const scale = len > 1 ? 1 / len : 1;
  const dx = rawX * scale * maxTravelPx;
  const dy = -rawY * scale * maxTravelPx;
  return { dx: dx + 0, dy: dy + 0 };
}

export interface RectLike {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

const MIN_VIEWPORT_SPAN = 0.04;

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/**
 * 將 .ui-showroom-window（扣除頂部名牌區後）的像素矩形換算為相對畫布的 0–1 NormalizedRect。
 * 任一邊小於 4% 或尺寸無效時回傳 null（交由 ShowroomView 退回全畫布取景）。
 */
export function computeShowroomViewportRect(
  stageRect: RectLike,
  windowRect: RectLike,
  topExclusionBottomPx?: number,
): NormalizedRect | null {
  if (
    !Number.isFinite(stageRect.left) ||
    !Number.isFinite(stageRect.top) ||
    !Number.isFinite(stageRect.width) ||
    !Number.isFinite(stageRect.height) ||
    stageRect.width <= 0 ||
    stageRect.height <= 0
  ) {
    return null;
  }
  if (
    !Number.isFinite(windowRect.left) ||
    !Number.isFinite(windowRect.top) ||
    !Number.isFinite(windowRect.width) ||
    !Number.isFinite(windowRect.height) ||
    windowRect.width <= 0 ||
    windowRect.height <= 0
  ) {
    return null;
  }

  const effectiveTop =
    topExclusionBottomPx !== undefined && Number.isFinite(topExclusionBottomPx)
      ? Math.max(windowRect.top, topExclusionBottomPx)
      : windowRect.top;

  const leftPx = Math.max(stageRect.left, windowRect.left);
  const topPx = Math.max(stageRect.top, effectiveTop);
  const rightPx = Math.min(stageRect.left + stageRect.width, windowRect.left + windowRect.width);
  const bottomPx = Math.min(stageRect.top + stageRect.height, windowRect.top + windowRect.height);

  const widthPx = rightPx - leftPx;
  const heightPx = bottomPx - topPx;
  if (widthPx <= 0 || heightPx <= 0) return null;

  const x = round4(clamp01((leftPx - stageRect.left) / stageRect.width));
  const y = round4(clamp01((topPx - stageRect.top) / stageRect.height));
  const width = round4(clamp01(widthPx / stageRect.width));
  const height = round4(clamp01(heightPx / stageRect.height));

  if (width < MIN_VIEWPORT_SPAN || height < MIN_VIEWPORT_SPAN) {
    return null;
  }
  return { x, y, width, height };
}

export function areNormalizedRectsEqual(
  a: NormalizedRect | null,
  b: NormalizedRect | null,
  eps = 0.002,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.x - b.x) <= eps &&
    Math.abs(a.y - b.y) <= eps &&
    Math.abs(a.width - b.width) <= eps &&
    Math.abs(a.height - b.height) <= eps
  );
}

// ---------------------------------------------------------------------------
// 渲染提示文案（WebGL context lost / restored）
// ---------------------------------------------------------------------------

export interface RenderNoticeView {
  readonly title: string;
  readonly detail: string;
  readonly tone: 'warn' | 'ok';
  readonly autoHideMs: number | null;
}

export function formatRenderNotice(notice: RenderNotice): RenderNoticeView | null {
  switch (notice) {
    case 'context_lost':
      return {
        title: '3D 繪圖環境暫時中斷',
        detail: 'WebGL 連線暫時遺失，對戰已自動暫停，正等待瀏覽器恢復畫面…',
        tone: 'warn',
        autoHideMs: null,
      };
    case 'context_restored':
      return {
        title: '3D 繪圖環境已恢復',
        detail: '畫面已重新建立；若對戰中已暫停，點擊「繼續對戰」即可接續戰鬥。',
        tone: 'ok',
        autoHideMs: 4000,
      };
    case null:
      return null;
  }
}
