/**
 * 裝置特徵偵測與觸控介面啟用規則（純函式；瀏覽器讀取集中在 readDeviceProbe）。
 */

import type { DeviceProfile, ScreenId, TouchControlsSetting } from './contracts';

/** 瀏覽器原始訊號。 */
export interface DeviceProbe {
  userAgent: string;
  /** navigator.maxTouchPoints。 */
  maxTouchPoints: number;
  /** matchMedia('(pointer: coarse)')：主要指標為觸控。 */
  coarsePointer: boolean;
  /** matchMedia('(pointer: fine)')：主要指標為滑鼠／觸控板。 */
  finePointer: boolean;
}

/** Node／無瀏覽器環境的安全預設（視為桌機）。 */
export const DESKTOP_PROBE: Readonly<DeviceProbe> = {
  userAgent: '',
  maxTouchPoints: 0,
  coarsePointer: false,
  finePointer: true,
};

function mediaMatches(query: string): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

export function readDeviceProbe(): DeviceProbe {
  if (typeof navigator === 'undefined') return { ...DESKTOP_PROBE };
  const maxTouchPoints = Number(navigator.maxTouchPoints);
  return {
    userAgent: typeof navigator.userAgent === 'string' ? navigator.userAgent : '',
    maxTouchPoints: Number.isFinite(maxTouchPoints) && maxTouchPoints > 0 ? maxTouchPoints : 0,
    coarsePointer: mediaMatches('(pointer: coarse)'),
    finePointer: mediaMatches('(pointer: fine)'),
  };
}

const MOBILE_UA = /Android|iPhone|iPad|iPod|Windows Phone|IEMobile|BlackBerry|Opera Mini|webOS|Silk|Kindle|HarmonyOS|Mobile/i;

/**
 * - mobile：手機／平板 UA；iPadOS 13+ 預設送桌面版 UA（Macintosh），以多點觸控辨識。
 * - touch：主要指標為觸控，或具觸控點且沒有精細指標；行動裝置只要有觸控點也算。
 *   觸控筆電（主要指標是觸控板）不算，需要時可在設定把觸控介面改成「開啟」。
 */
export function detectDeviceProfile(probe: DeviceProbe): DeviceProfile {
  const userAgent = typeof probe.userAgent === 'string' ? probe.userAgent : '';
  const touchPoints = Number.isFinite(probe.maxTouchPoints) ? Math.max(0, probe.maxTouchPoints) : 0;
  const iPadDesktopUa = /Macintosh/i.test(userAgent) && touchPoints > 1;
  const mobile = MOBILE_UA.test(userAgent) || iPadDesktopUa;
  const touch =
    probe.coarsePointer === true || (touchPoints > 0 && probe.finePointer !== true) || (mobile && touchPoints > 0);
  return { touch, mobile };
}

/** 觸控介面是否啟用：on / off 強制，auto 依裝置。 */
export function resolveTouchActive(setting: TouchControlsSetting, device: DeviceProfile): boolean {
  if (setting === 'on') return true;
  if (setting === 'off') return false;
  return device.touch;
}

export interface TouchLiveInput {
  /** resolveTouchActive 的結果。 */
  active: boolean;
  screen: ScreenId;
  paused: boolean;
  /** 觸控裝置處於直向（橫屏引導遮罩顯示中）。 */
  portrait: boolean;
  contextLost: boolean;
}

/**
 * 觸控控制器此刻是否接受輸入：只在對戰畫面、未暫停、非直向引導且 WebGL 正常時為 true。
 * 其餘情況 app 會 setEnabled(false)，控制器立即清空搖桿與按壓（防卡鍵）。
 */
export function isTouchLive(input: TouchLiveInput): boolean {
  return input.active && input.screen === 'battle' && !input.paused && !input.portrait && !input.contextLost;
}

export interface AutoPauseInput {
  screen: ScreenId;
  paused: boolean;
  /** 觸控裝置處於直向（橫屏引導遮罩顯示中）。 */
  portrait: boolean;
  contextLost: boolean;
  /** 目前允許暫停（對戰已載入且不在 match_end 演出）。 */
  canPause: boolean;
}

/**
 * 是否要由系統強制暫停：對戰進行中遇到直向引導或 WebGL context 遺失。
 * 進入對戰、再戰、恢復遊戲後條件仍成立時會再次暫停，避免看不到畫面時對戰繼續進行。
 */
export function shouldAutoPause(input: AutoPauseInput): boolean {
  return input.screen === 'battle' && !input.paused && input.canPause && (input.portrait || input.contextLost);
}
