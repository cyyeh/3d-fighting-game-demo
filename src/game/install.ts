/**
 * 加入主畫面：標題提示持久化關閉、UI 狀態組裝與 beforeinstallprompt／appinstalled 控制器。
 * 純邏輯可在 Node 測試（EventTarget／Event 為 Node 內建）；不引入 Service Worker。
 */

import type { InstallDebugSnapshot, InstallEnvironment, InstallOutcome, InstallUiState } from './contracts';
import type { SettingsStorage } from './settings';

export const INSTALL_HINT_STORAGE_KEY = 'pro-arena-fighter.install-hint.v1';
const DISMISSED = 'dismissed';
const VISIBLE = 'visible';

/** localStorage 讀取失敗（隱私模式、配額）一律視為未關閉，不丟錯。 */
export function loadInstallHintDismissed(storage: Pick<SettingsStorage, 'getItem'> | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(INSTALL_HINT_STORAGE_KEY) === DISMISSED;
  } catch {
    return false;
  }
}

/** 寫入失敗時回傳 false（本次工作階段仍隱藏，下次啟動會再出現）。 */
export function saveInstallHintDismissed(storage: Pick<SettingsStorage, 'setItem'> | null, dismissed: boolean): boolean {
  if (!storage) return false;
  try {
    storage.setItem(INSTALL_HINT_STORAGE_KEY, dismissed ? DISMISSED : VISIBLE);
    return true;
  } catch {
    return false;
  }
}

/** Android appinstalled 後記錄已安裝（下次在瀏覽器分頁開啟不再提示）；與提示關閉分開存放。 */
export const INSTALLED_RECORD_STORAGE_KEY = 'pro-arena-fighter.installed.v1';
const INSTALLED = 'installed';

export function loadInstalledRecord(storage: Pick<SettingsStorage, 'getItem'> | null): boolean {
  if (!storage) return false;
  try {
    return storage.getItem(INSTALLED_RECORD_STORAGE_KEY) === INSTALLED;
  } catch {
    return false;
  }
}

/** installed = false 寫入空字串（解除安裝後 Chromium 會再次觸發 beforeinstallprompt）。寫入失敗回傳 false。 */
export function saveInstalledRecord(storage: Pick<SettingsStorage, 'setItem'> | null, installed: boolean): boolean {
  if (!storage) return false;
  try {
    storage.setItem(INSTALLED_RECORD_STORAGE_KEY, installed ? INSTALLED : '');
    return true;
  } catch {
    return false;
  }
}

/** 標題提示：手機／平板、iOS 或 Android、非 standalone、未關閉。桌機與 standalone 自動隱藏。 */
export function isTitleHintEligible(environment: InstallEnvironment, dismissed: boolean): boolean {
  return (
    !dismissed &&
    !environment.standalone &&
    environment.formFactor !== 'desktop' &&
    (environment.os === 'ios' || environment.os === 'android')
  );
}

export interface InstallPromptState {
  /** 已暫存 beforeinstallprompt。 */
  readonly available: boolean;
  /** prompt() 已呼叫、等待使用者選擇。 */
  readonly pending: boolean;
  readonly lastOutcome: InstallOutcome | null;
}

export const INITIAL_INSTALL_PROMPT_STATE: InstallPromptState = { available: false, pending: false, lastOutcome: null };

export function buildInstallUiState(
  environment: InstallEnvironment,
  dismissed: boolean,
  prompt: InstallPromptState = INITIAL_INSTALL_PROMPT_STATE,
): InstallUiState {
  // 安裝完成或已從主畫面開啟後不再提供一鍵安裝。
  const installed = environment.standalone || prompt.lastOutcome === 'installed';
  return {
    environment,
    titleHint: isTitleHintEligible(environment, dismissed) && prompt.lastOutcome !== 'installed',
    hintDismissed: dismissed,
    promptAvailable: prompt.available && !installed,
    promptPending: prompt.pending,
    lastOutcome: prompt.lastOutcome,
  };
}

export function installDebugSnapshot(
  state: InstallUiState,
  manifestLink: InstallDebugSnapshot['manifestLink'] = 'pending',
): InstallDebugSnapshot {
  const env = state.environment;
  return {
    os: env.os,
    formFactor: env.formFactor,
    browser: env.browser,
    inAppBrowser: env.inAppBrowser,
    standalone: env.standalone,
    guidePlatform: env.guidePlatform,
    guide: env.guide,
    titleHint: state.titleHint,
    hintDismissed: state.hintDismissed,
    promptAvailable: state.promptAvailable,
    promptPending: state.promptPending,
    lastOutcome: state.lastOutcome,
    manifestLink,
  };
}

/** Chromium 的 BeforeInstallPromptEvent（非標準，lib.dom 未收錄）。 */
export interface BeforeInstallPromptLike extends Event {
  prompt(): Promise<unknown> | unknown;
  readonly userChoice?: Promise<unknown>;
}

type ListenerTarget = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;

export interface InstallPromptController {
  readonly state: InstallPromptState;
  /**
   * 呼叫暫存事件的 prompt()（必須在使用者手勢的同一輪同步呼叫，故 prompt() 之前不得 await）。
   * 沒有暫存事件或已在進行中時回傳 null；事件只能使用一次，之後清除暫存。
   */
  request(): Promise<InstallOutcome | null>;
  dispose(): void;
}

function isPromptEvent(event: Event): event is BeforeInstallPromptLike {
  return typeof (event as Partial<BeforeInstallPromptLike>).prompt === 'function';
}

function outcomeOf(choice: unknown): 'accepted' | 'dismissed' | null {
  if (!choice || typeof choice !== 'object') return null;
  const outcome = (choice as { outcome?: unknown }).outcome;
  return outcome === 'accepted' || outcome === 'dismissed' ? outcome : null;
}

/**
 * 監聽 beforeinstallprompt（preventDefault 並暫存，改由 UI 一鍵安裝按鈕觸發）與 appinstalled。
 * 狀態改變時呼叫 onChange（dispose 後不再呼叫）。
 * initialLastOutcome：前次工作階段已記錄安裝（loadInstalledRecord）時傳 'installed'；
 * 之後若收到 beforeinstallprompt（代表已解除安裝）會清回 null。
 */
export function createInstallPromptController(
  target: ListenerTarget,
  onChange: (state: InstallPromptState) => void,
  initialLastOutcome: InstallOutcome | null = null,
): InstallPromptController {
  let deferred: BeforeInstallPromptLike | null = null;
  let state: InstallPromptState = { ...INITIAL_INSTALL_PROMPT_STATE, lastOutcome: initialLastOutcome };
  let disposed = false;

  const update = (next: Partial<InstallPromptState>): void => {
    if (disposed) return;
    const merged: InstallPromptState = { ...state, ...next };
    if (merged.available === state.available && merged.pending === state.pending && merged.lastOutcome === state.lastOutcome) {
      return;
    }
    state = merged;
    onChange(state);
  };

  const onBeforeInstallPrompt = (event: Event): void => {
    if (!isPromptEvent(event)) return;
    event.preventDefault();
    deferred = event;
    // Chromium 只在尚未安裝時觸發：前次記錄的 installed 已失效（使用者解除安裝）。
    update({ available: true, lastOutcome: state.lastOutcome === 'installed' ? null : state.lastOutcome });
  };
  const onAppInstalled = (): void => {
    deferred = null;
    update({ available: false, pending: false, lastOutcome: 'installed' });
  };

  target.addEventListener('beforeinstallprompt', onBeforeInstallPrompt);
  target.addEventListener('appinstalled', onAppInstalled);

  return {
    get state() {
      return state;
    },
    async request() {
      const event = deferred;
      if (!event || state.pending || disposed) return null;
      deferred = null;
      update({ available: false, pending: true });
      let outcome: 'accepted' | 'dismissed' | null = null;
      try {
        const result = event.prompt();
        outcome = outcomeOf(await result);
        if (!outcome && event.userChoice) outcome = outcomeOf(await event.userChoice);
      } catch (error) {
        console.warn('[game] 一鍵安裝對話框無法開啟', error);
      }
      // appinstalled 可能先到：保留 installed。
      const final: InstallOutcome | null = state.lastOutcome === 'installed' ? 'installed' : (outcome ?? 'dismissed');
      update({ pending: false, lastOutcome: final });
      return disposed ? null : final;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      deferred = null;
      target.removeEventListener('beforeinstallprompt', onBeforeInstallPrompt);
      target.removeEventListener('appinstalled', onAppInstalled);
    },
  };
}

// ---------------------------------------------------------------------------
// Web App Manifest 連結（依文件 CSP 決定，避免網頁預覽 CSP 的 manifest-src 違規）
// ---------------------------------------------------------------------------

/** index.html 內 inert <template> 的 id（內含 <link rel="manifest" href="./manifest.webmanifest" />）。 */
export const MANIFEST_TEMPLATE_ID = 'app-manifest-link';
export const MANIFEST_HREF = './manifest.webmanifest';

/**
 * pending：檢查中；linked：已加入 <head>；skipped_csp：CSP 不允許同源 manifest（例：default-src 'none' 且無 manifest-src）；
 * skipped_error：無法取得文件回應（離線、file://）或沒有 DOM，保守不連結。
 */
export type ManifestLinkStatus = InstallDebugSnapshot['manifestLink'];

function sourceAllows(token: string, origin: string): boolean {
  const value = token.toLowerCase();
  if (value === "'self'" || value === '*') return true;
  if (!origin) return false;
  const lowerOrigin = origin.toLowerCase();
  const scheme = lowerOrigin.slice(0, lowerOrigin.indexOf(':') + 1);
  if (scheme && value === scheme) return true;
  return value === lowerOrigin || value === `${lowerOrigin}/`;
}

/**
 * 純函式：所有 CSP 政策（Headers.get 以「, 」串接多個標頭；<meta> 政策另列）都允許載入同源 manifest 才回傳 true。
 * 每個政策依 manifest-src，沒有時退回 default-src；兩者都沒有視為允許。'none' 或來源清單不含 'self'／*／同源即不允許。
 */
export function cspAllowsSameOriginManifest(policies: readonly (string | null | undefined)[], origin = ''): boolean {
  for (const raw of policies) {
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    for (const policy of raw.split(',')) {
      const directives = new Map<string, string[]>();
      for (const part of policy.split(';')) {
        const tokens = part.trim().split(/\s+/).filter(Boolean);
        const name = tokens.shift()?.toLowerCase();
        // 重複的指令以第一次出現為準（CSP 規範）。
        if (name && !directives.has(name)) directives.set(name, tokens);
      }
      const sources = directives.get('manifest-src') ?? directives.get('default-src');
      if (!sources) continue;
      if (!sources.some((token) => sourceAllows(token, origin))) return false;
    }
  }
  return true;
}

export interface ManifestLinkEnv {
  document: Pick<Document, 'getElementById' | 'createElement' | 'querySelector' | 'querySelectorAll' | 'head' | 'URL'>;
  fetch: (input: string, init?: RequestInit) => Promise<Pick<Response, 'headers' | 'ok' | 'status'>>;
  origin: string;
}

function metaPolicies(doc: ManifestLinkEnv['document']): string[] {
  try {
    return Array.from(doc.querySelectorAll('meta[http-equiv]'))
      .filter((meta) => meta.getAttribute('http-equiv')?.toLowerCase() === 'content-security-policy')
      .map((meta) => meta.getAttribute('content') ?? '');
  } catch {
    return [];
  }
}

/**
 * 以同源 HEAD 請求讀取文件回應的 Content-Security-Policy（預覽代理對 fetch 也回傳同一 CSP；GitHub Pages 無 CSP），
 * 允許時把 index.html <template id="app-manifest-link"> 內的 manifest 連結複製到 <head>。已存在則不重複加入。
 * 非 2xx（例：預覽代理併發上限 429、5xx）的回應不代表文件的 CSP，一律回傳 skipped_error（由 createManifestLinker 重試）；
 * 伺服器不支援 HEAD（405／501）時改用 GET 再讀一次。
 */
export async function linkManifestWhenAllowed(env: ManifestLinkEnv): Promise<ManifestLinkStatus> {
  const doc = env.document;
  if (!doc?.head) return 'skipped_error';
  if (doc.querySelector('head link[rel="manifest"]')) return 'linked';
  let headerPolicy: string | null;
  try {
    const init: RequestInit = { method: 'HEAD', cache: 'no-store', credentials: 'same-origin' };
    let response = await env.fetch(doc.URL, init);
    if (response.status === 405 || response.status === 501) response = await env.fetch(doc.URL, { ...init, method: 'GET' });
    if (!response.ok) return 'skipped_error';
    headerPolicy = response.headers.get('content-security-policy');
  } catch {
    return 'skipped_error';
  }
  if (!cspAllowsSameOriginManifest([headerPolicy, ...metaPolicies(doc)], env.origin)) return 'skipped_csp';
  if (doc.querySelector('head link[rel="manifest"]')) return 'linked';
  const template = doc.getElementById(MANIFEST_TEMPLATE_ID) as HTMLTemplateElement | null;
  const fromTemplate = template?.content?.querySelector?.('link[rel="manifest"]');
  const link = (fromTemplate?.cloneNode(true) as HTMLLinkElement | undefined) ?? (doc.createElement('link') as HTMLLinkElement);
  if (!fromTemplate) {
    link.rel = 'manifest';
    link.setAttribute('href', MANIFEST_HREF);
  }
  doc.head.appendChild(link);
  return 'linked';
}

// ---------------------------------------------------------------------------
// manifest 連結重試（skipped_error 時：短暫退避重試，並可由 online 事件觸發）
// ---------------------------------------------------------------------------

export const MANIFEST_RETRY_DELAYS_MS: readonly number[] = [2000, 8000];
/** 含首次嘗試的總次數上限（計時重試與 retryNow 共用）。 */
export const MANIFEST_MAX_ATTEMPTS = 5;

export interface ManifestLinkerOptions {
  retryDelaysMs?: readonly number[];
  maxAttempts?: number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
  onStatus?: (status: ManifestLinkStatus) => void;
}

export interface ManifestLinker {
  readonly status: ManifestLinkStatus;
  /** 已執行的嘗試次數（含進行中）。 */
  readonly attempts: number;
  /** 目前為 skipped_error、沒有進行中的嘗試且未達上限時立即重試（app 在 online 事件呼叫）。 */
  retryNow(): void;
  dispose(): void;
}

/**
 * 立即嘗試一次 linkManifestWhenAllowed；結果為 skipped_error 時依 retryDelaysMs 退避重試。
 * linked／skipped_csp 為最終結果，不再重試。
 */
export function createManifestLinker(env: ManifestLinkEnv, options: ManifestLinkerOptions = {}): ManifestLinker {
  const delays = options.retryDelaysMs ?? MANIFEST_RETRY_DELAYS_MS;
  const maxAttempts = Math.max(1, options.maxAttempts ?? MANIFEST_MAX_ATTEMPTS);
  const setTimer = options.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const clearTimer = options.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let status: ManifestLinkStatus = 'pending';
  let attempts = 0;
  let inFlight = false;
  let timer: unknown = null;
  let disposed = false;

  const setStatus = (next: ManifestLinkStatus): void => {
    status = next;
    options.onStatus?.(next);
  };
  const cancelTimer = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const attempt = (): void => {
    if (disposed || inFlight || attempts >= maxAttempts) return;
    cancelTimer();
    attempts += 1;
    inFlight = true;
    linkManifestWhenAllowed(env)
      .catch((): ManifestLinkStatus => 'skipped_error')
      .then((result) => {
        inFlight = false;
        if (disposed) return;
        setStatus(result);
        const delay = delays[attempts - 1];
        if (result === 'skipped_error' && delay !== undefined && attempts < maxAttempts) timer = setTimer(attempt, delay);
      });
  };

  attempt();
  return {
    get status() {
      return status;
    },
    get attempts() {
      return attempts;
    },
    retryNow() {
      if (status === 'skipped_error') attempt();
    },
    dispose() {
      disposed = true;
      cancelTimer();
    },
  };
}
