/**
 * 裝置特徵偵測、加入主畫面安裝環境偵測與觸控介面啟用規則
 *（純函式；瀏覽器讀取集中在 readDeviceProbe／readInstallProbe）。
 */

import type {
  DeviceProfile,
  InAppBrowserId,
  InstallBrowser,
  InstallEnvironment,
  InstallFormFactor,
  InstallGuideVariant,
  InstallOs,
  ScreenId,
  TouchControlsSetting,
} from './contracts';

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

// ---------------------------------------------------------------------------
// 加入主畫面：作業系統／裝置形態／瀏覽器情境／standalone（純函式）
// ---------------------------------------------------------------------------

/** 已從主畫面獨立啟動的媒體查詢（app.ts 監聽其 change 事件）。 */
export const STANDALONE_MEDIA_QUERY = '(display-mode: standalone)';

/** 安裝環境的瀏覽器原始訊號。 */
export interface InstallProbe {
  userAgent: string;
  /** navigator.maxTouchPoints（iPadOS 桌面版 UA 辨識用）。 */
  maxTouchPoints: number;
  /** matchMedia('(display-mode: standalone)').matches。 */
  displayStandalone: boolean;
  /** navigator.standalone（iOS Safari 專有）；其他瀏覽器為 undefined。 */
  navigatorStandalone?: boolean;
}

/** Node／無瀏覽器環境的安全預設（桌機、非 standalone）。 */
export const DESKTOP_INSTALL_PROBE: Readonly<InstallProbe> = {
  userAgent: '',
  maxTouchPoints: 0,
  displayStandalone: false,
};

export function readInstallProbe(): InstallProbe {
  if (typeof navigator === 'undefined') return { ...DESKTOP_INSTALL_PROBE };
  const nav = navigator as Navigator & { standalone?: unknown };
  const maxTouchPoints = Number(nav.maxTouchPoints);
  const probe: InstallProbe = {
    userAgent: typeof nav.userAgent === 'string' ? nav.userAgent : '',
    maxTouchPoints: Number.isFinite(maxTouchPoints) && maxTouchPoints > 0 ? maxTouchPoints : 0,
    displayStandalone: mediaMatches(STANDALONE_MEDIA_QUERY),
  };
  if (typeof nav.standalone === 'boolean') probe.navigatorStandalone = nav.standalone;
  return probe;
}

/** 站內瀏覽器品牌標記（依序比對；Instagram 先於 Facebook，避免 Meta 系 UA 誤判）。 */
const IN_APP_MARKERS: readonly (readonly [InAppBrowserId, RegExp])[] = [
  ['line', /\bLine\/\d/i],
  ['instagram', /\bInstagram\b/i],
  ['facebook', /FBAN\/|FBAV\/|FB_IAB|FBIOS|FB4A|\bMessenger(ForiOS|Lite)?\b/i],
  ['wechat', /MicroMessenger|WeChat|wxwork/i],
  ['tiktok', /BytedanceWebview|musical_ly|\bTikTok\b|trill_|aweme/i],
];

/**
 * 其他已知站內瀏覽器（歸為 webview）：Google App（GSA/，iOS UA 仍含 Safari/，不能加入主畫面）、KakaoTalk、
 * NAVER App、Daum、Snapchat、Pinterest、LinkedIn、X（Android）、Yahoo! JAPAN App。
 * NAVER Whale（Whale/）是一般瀏覽器，不在此列。
 */
const OTHER_IN_APP_UA = /\bGSA\/|KAKAOTALK|NAVER\(inapp|DaumApps|Snapchat|\bPinterest(?:\/|\b)|LinkedInApp|TwitterAndroid|YJApp-/i;

const WINDOWS_PHONE_UA = /Windows Phone|IEMobile/i;
/** Chrome／Chromium（含無頭模式的「HeadlessChrome/」）。 */
const CHROMIUM_UA = /(?:\b|Headless)Chrome\/|\bChromium\//;
const OTHER_TABLET_UA = /Tablet|Kindle|Silk|PlayBook/i;

function normalizedProbe(probe: InstallProbe): { userAgent: string; touchPoints: number } {
  const userAgent = typeof probe.userAgent === 'string' ? probe.userAgent : '';
  const touchPoints = Number.isFinite(probe.maxTouchPoints) ? Math.max(0, probe.maxTouchPoints) : 0;
  return { userAgent, touchPoints };
}

/** iPadOS 13+ 預設送桌面版 Safari UA（Macintosh），只能以多點觸控辨識。 */
function isIpadDesktopUa(userAgent: string, touchPoints: number): boolean {
  return /Macintosh/i.test(userAgent) && touchPoints > 1;
}

export function detectInstallOs(probe: InstallProbe): InstallOs {
  const { userAgent, touchPoints } = normalizedProbe(probe);
  if (WINDOWS_PHONE_UA.test(userAgent)) return 'other';
  if (/iPhone|iPad|iPod/i.test(userAgent) || isIpadDesktopUa(userAgent, touchPoints)) return 'ios';
  if (/Android/i.test(userAgent)) return 'android';
  return 'other';
}

/** 與 detectDeviceProfile().mobile 一致：formFactor !== 'desktop' ⇔ mobile。 */
export function detectFormFactor(probe: InstallProbe, os: InstallOs = detectInstallOs(probe)): InstallFormFactor {
  const { userAgent, touchPoints } = normalizedProbe(probe);
  if (os === 'ios') return /iPhone|iPod/i.test(userAgent) ? 'phone' : 'tablet';
  if (os === 'android') return /Mobile/i.test(userAgent) ? 'phone' : 'tablet';
  if (!MOBILE_UA.test(userAgent) && !isIpadDesktopUa(userAgent, touchPoints)) return 'desktop';
  return OTHER_TABLET_UA.test(userAgent) ? 'tablet' : 'phone';
}

export function detectInAppBrowser(userAgent: string): InAppBrowserId | null {
  const ua = typeof userAgent === 'string' ? userAgent : '';
  for (const [id, pattern] of IN_APP_MARKERS) if (pattern.test(ua)) return id;
  return OTHER_IN_APP_UA.test(ua) ? 'webview' : null;
}

export interface BrowserContext {
  browser: InstallBrowser;
  inAppBrowser: InAppBrowserId | null;
}

/**
 * 瀏覽器情境。iOS 主畫面獨立啟動時 UA 不含「Safari/」：standalone 視為 Safari，
 * 非 standalone 又沒有品牌與 Safari 標記者視為站內 WKWebView。
 */
export function detectBrowserContext(probe: InstallProbe, os: InstallOs = detectInstallOs(probe), standalone = false): BrowserContext {
  const { userAgent: ua } = normalizedProbe(probe);
  const brand = detectInAppBrowser(ua);
  if (brand) return { browser: 'in_app', inAppBrowser: brand };
  const browser = (value: InstallBrowser): BrowserContext => ({ browser: value, inAppBrowser: null });
  if (os === 'ios') {
    if (/EdgiOS|\bEdg\//.test(ua)) return browser('edge');
    if (/CriOS|\bChrome\//.test(ua)) return browser('chrome');
    if (/FxiOS|\bFirefox\//.test(ua)) return browser('firefox');
    if (/OPiOS|\bOPT\//.test(ua)) return browser('opera');
    if (/\bSafari\//.test(ua) || standalone) return browser('safari');
    return { browser: 'in_app', inAppBrowser: 'webview' };
  }
  if (os === 'android') {
    if (/;\s*wv\)/.test(ua)) return { browser: 'in_app', inAppBrowser: 'webview' };
    if (/SamsungBrowser/i.test(ua)) return browser('samsung');
    if (/\bEdgA?\//.test(ua)) return browser('edge');
    if (/\bOPR\//.test(ua)) return browser('opera');
    if (/UCBrowser|MiuiBrowser|HuaweiBrowser|VivoBrowser|HeyTapBrowser|YaBrowser|Opera Mini/i.test(ua)) return browser('other');
    if (/\bFirefox\//.test(ua)) return browser('firefox');
    if (CHROMIUM_UA.test(ua)) return browser('chrome');
    return browser('other');
  }
  if (/\bEdg(e|A|iOS)?\//.test(ua)) return browser('edge');
  if (/\bOPR\//.test(ua)) return browser('opera');
  if (/\bFirefox\//.test(ua)) return browser('firefox');
  if (CHROMIUM_UA.test(ua)) return browser('chrome');
  if (/\bSafari\//.test(ua)) return browser('safari');
  return browser('other');
}

export function isStandaloneProbe(probe: InstallProbe): boolean {
  return probe.displayStandalone === true || probe.navigatorStandalone === true;
}

export function resolveInstallGuide(os: InstallOs, browser: InstallBrowser): InstallGuideVariant {
  if (os === 'ios') {
    if (browser === 'in_app') return 'ios_in_app';
    return browser === 'safari' ? 'ios_safari' : 'ios_other_browser';
  }
  if (os === 'android') return browser === 'in_app' ? 'android_in_app' : 'android_menu';
  return 'unsupported';
}

/** 安裝環境（純函式）：作業系統、裝置形態、瀏覽器情境、standalone 與教學預設平台／引導變體。 */
export function detectInstallEnvironment(probe: InstallProbe): InstallEnvironment {
  const os = detectInstallOs(probe);
  const standalone = isStandaloneProbe(probe);
  const { browser, inAppBrowser } = detectBrowserContext(probe, os, standalone);
  return {
    os,
    formFactor: detectFormFactor(probe, os),
    browser,
    inAppBrowser,
    standalone,
    guidePlatform: os === 'android' ? 'android' : 'ios',
    guide: resolveInstallGuide(os, browser),
  };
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
