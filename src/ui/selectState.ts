/**
 * 選角畫面純邏輯狀態機（PvE 兩段式選角 + PvP 雙人同步選角 + 鏡像戰 alternate 變體計算）。
 * 無 DOM 依賴，可直接於 Node 單元測試。
 */

import { ROSTER_ORDER } from '../data/roster';
import type { FighterPreview, ShowroomPose } from '../game/contracts';
import type { FighterId, GameMode, PlayerSlot } from '../types/combat';

export interface CharacterSelectState {
  readonly mode: GameMode;
  /** PvE: step 0 = 選 P1，step 1 = 選 CPU 對手。PvP 恆為 0（雙人同時選擇）。 */
  pveStep: 0 | 1;
  cursors: [FighterId, FighterId];
  locked: [boolean, boolean];
  /** 目前展開檢視出招表的玩家欄位（PvE 隨步驟切換；PvP 兩側皆可見）。 */
  focusedSlot: PlayerSlot;
  /** 最近試演招式（顯示「試演中」高亮）。 */
  activePose: [ShowroomPose, ShowroomPose];
}

function nextDifferentFighter(current: FighterId): FighterId {
  const index = ROSTER_ORDER.indexOf(current);
  const nextIndex = (index + 1) % ROSTER_ORDER.length;
  return ROSTER_ORDER[nextIndex] ?? 'firefighter';
}

export function createCharacterSelectState(
  mode: GameMode,
  initialSelection: readonly [FighterId | null, FighterId | null],
): CharacterSelectState {
  const p1 = initialSelection[0] ?? ROSTER_ORDER[0] ?? 'chef';
  const p2 = initialSelection[1] ?? nextDifferentFighter(p1);
  return {
    mode,
    pveStep: 0,
    cursors: [p1, p2],
    locked: [false, false],
    focusedSlot: 0,
    activePose: ['idle', 'idle'],
  };
}

/** 移動指定玩家的選角游標（若該欄已鎖定則忽略）。回傳是否有變更。 */
export function moveSelectCursor(
  state: CharacterSelectState,
  slot: PlayerSlot,
  delta: number,
): boolean {
  if (state.locked[slot]) return false;
  const current = state.cursors[slot];
  const idx = ROSTER_ORDER.indexOf(current);
  const len = ROSTER_ORDER.length;
  const nextIdx = (((idx < 0 ? 0 : idx) + delta) % len + len) % len;
  const next = ROSTER_ORDER[nextIdx];
  if (!next || next === current) return false;
  state.cursors[slot] = next;
  state.activePose[slot] = 'idle';
  state.focusedSlot = slot;
  return true;
}

/** 直接指定某欄的角色（滑鼠點擊角色卡）。 */
export function pickSelectFighter(
  state: CharacterSelectState,
  slot: PlayerSlot,
  fighterId: FighterId,
): boolean {
  if (state.locked[slot]) return false;
  const changed = state.cursors[slot] !== fighterId;
  state.cursors[slot] = fighterId;
  if (changed) {
    state.activePose[slot] = 'idle';
  }
  state.focusedSlot = slot;
  return changed;
}

/**
 * 確認指定欄位：
 * - PvE step 0：鎖定 P1 並切到 step 1（選 CPU 對手）。
 * - PvE step 1：鎖定 CPU，回傳 ready = true。
 * - PvP：鎖定該欄，兩欄皆鎖定時回傳 ready = true。
 */
export function confirmSelectSlot(
  state: CharacterSelectState,
  slot: PlayerSlot,
): { changed: boolean; ready: boolean } {
  if (state.mode === 'pve') {
    if (state.pveStep === 0) {
      state.locked[0] = true;
      state.pveStep = 1;
      state.focusedSlot = 1;
      state.activePose[0] = 'victory';
      return { changed: true, ready: false };
    }
    state.locked[0] = true;
    state.locked[1] = true;
    state.activePose[1] = 'victory';
    return { changed: true, ready: true };
  }

  if (state.locked[slot]) {
    return { changed: false, ready: state.locked[0] && state.locked[1] };
  }
  state.locked[slot] = true;
  state.activePose[slot] = 'victory';
  return { changed: true, ready: state.locked[0] && state.locked[1] };
}

/**
 * 取消鎖定：
 * - PvE step 1：退回 step 0 並解除 P1 鎖定（回傳 shouldBack = false）。
 * - PvE step 0：回傳 shouldBack = true（返回模式選擇）。
 * - PvP：若該欄已鎖定則解鎖；若未鎖定則不做返回（返回由明確返回按鈕或 Esc 處理）。
 */
export function cancelSelectSlot(
  state: CharacterSelectState,
  slot: PlayerSlot,
): { changed: boolean; shouldBack: boolean } {
  if (state.mode === 'pve') {
    if (state.pveStep === 1) {
      state.pveStep = 0;
      state.locked[0] = false;
      state.locked[1] = false;
      state.focusedSlot = 0;
      state.activePose[0] = 'idle';
      state.activePose[1] = 'idle';
      return { changed: true, shouldBack: false };
    }
    return { changed: false, shouldBack: true };
  }

  if (state.locked[slot]) {
    state.locked[slot] = false;
    state.activePose[slot] = 'idle';
    return { changed: true, shouldBack: false };
  }
  return { changed: false, shouldBack: false };
}

/** 決定性選取不同於目前角色的隨機對手（由呼叫端傳入 0..1 數值以便測試）。 */
export function pickRandomFighter(current: FighterId, unitRandom: number): FighterId {
  const candidates = ROSTER_ORDER.filter((id) => id !== current);
  if (candidates.length === 0) return current;
  const clamped = Math.min(0.999999, Math.max(0, Number.isFinite(unitRandom) ? unitRandom : 0));
  const idx = Math.floor(clamped * candidates.length);
  return candidates[idx] ?? candidates[0] ?? current;
}

/**
 * 產出送給 ShowroomView 的 3D 預覽配置：
 * - PvE step 0 僅顯示 P1（置中獨秀）
 * - PvE step 1 與 PvP 同時顯示 P1 左、P2 右
 * - 雙方同角色（鏡像戰）時，P2 自動使用 variant: 'alternate'
 * - 僅當明確傳入 poseOverride 時才附帶該欄的 pose，避免未操作欄位因游標移動而重複觸發 victory 動畫。
 */
export function buildPreviewSelection(
  state: CharacterSelectState,
  poseOverride?: { readonly slot: PlayerSlot; readonly pose: ShowroomPose },
): readonly [FighterPreview | null, FighterPreview | null] {
  const p1Id = state.cursors[0];
  const p2Id = state.cursors[1];

  const p1Preview: FighterPreview =
    poseOverride && poseOverride.slot === 0
      ? { fighterId: p1Id, variant: 'primary', pose: poseOverride.pose }
      : { fighterId: p1Id, variant: 'primary' };

  if (state.mode === 'pve' && state.pveStep === 0) {
    return [p1Preview, null];
  }

  const p2Variant = p2Id === p1Id ? 'alternate' : 'primary';
  const p2Preview: FighterPreview =
    poseOverride && poseOverride.slot === 1
      ? { fighterId: p2Id, variant: p2Variant, pose: poseOverride.pose }
      : { fighterId: p2Id, variant: p2Variant };

  return [p1Preview, p2Preview];
}

export function getConfirmedFighters(
  state: CharacterSelectState,
): readonly [FighterId, FighterId] | null {
  if (state.locked[0] && state.locked[1]) {
    return [state.cursors[0], state.cursors[1]];
  }
  return null;
}
