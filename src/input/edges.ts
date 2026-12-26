/**
 * 輸入按鍵邊緣觸發計算（SPEC §8）。
 */

import type { ButtonState } from '../types/input';

/**
 * 依前一 tick 按住狀態、本 tick 按住狀態與兩次 poll 之間的按下鎖存計算 ButtonState。
 * - latchedPress = true 代表兩次 poll 之間曾觸發過按下事件，即使在 poll 前已放開也不漏輕點。
 */
export function nextButtonState(
  prevHeld: boolean,
  nowHeld: boolean,
  latchedPress: boolean,
): ButtonState {
  return {
    held: nowHeld,
    pressed: (!prevHeld && nowHeld) || latchedPress,
    released: prevHeld && !nowHeld,
  };
}
