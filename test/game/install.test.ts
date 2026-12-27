import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { InstallEnvironment, InstallUiState } from '../../src/game/contracts';
import {
  INSTALLED_RECORD_STORAGE_KEY,
  INSTALL_HINT_STORAGE_KEY,
  MANIFEST_MAX_ATTEMPTS,
  MANIFEST_RETRY_DELAYS_MS,
  buildInstallUiState,
  createInstallPromptController,
  createManifestLinker,
  installDebugSnapshot,
  isTitleHintEligible,
  loadInstallHintDismissed,
  loadInstalledRecord,
  saveInstallHintDismissed,
  saveInstalledRecord,
  type InstallPromptState,
  type ManifestLinkEnv,
} from '../../src/game/install';

const IOS_PHONE: InstallEnvironment = {
  os: 'ios',
  formFactor: 'phone',
  browser: 'safari',
  inAppBrowser: null,
  standalone: false,
  guidePlatform: 'ios',
  guide: 'ios_safari',
};
const ANDROID_TABLET: InstallEnvironment = { ...IOS_PHONE, os: 'android', formFactor: 'tablet', browser: 'chrome', guidePlatform: 'android', guide: 'android_menu' };
const DESKTOP: InstallEnvironment = { ...IOS_PHONE, os: 'other', formFactor: 'desktop', browser: 'chrome', guide: 'unsupported' };

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
  };
}

describe('標題提示持久化關閉（safeStorage）', () => {
  it('寫入後重新讀取仍為已關閉；未寫入時為未關閉', () => {
    const storage = memoryStorage();
    expect(loadInstallHintDismissed(storage)).toBe(false);
    expect(saveInstallHintDismissed(storage, true)).toBe(true);
    expect(storage.data.get(INSTALL_HINT_STORAGE_KEY)).toBe('dismissed');
    expect(loadInstallHintDismissed(storage)).toBe(true);
    saveInstallHintDismissed(storage, false);
    expect(loadInstallHintDismissed(storage)).toBe(false);
  });

  it('沒有 localStorage、讀寫丟錯（隱私模式／配額）或內容非法時不丟錯', () => {
    expect(loadInstallHintDismissed(null)).toBe(false);
    expect(saveInstallHintDismissed(null, true)).toBe(false);
    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(loadInstallHintDismissed(broken)).toBe(false);
    expect(saveInstallHintDismissed(broken, true)).toBe(false);
    expect(loadInstallHintDismissed(memoryStorage({ [INSTALL_HINT_STORAGE_KEY]: 'true' }))).toBe(false);
  });

  it('與設定共用命名空間但不同鍵（不覆寫 GameSettings）', () => {
    expect(INSTALL_HINT_STORAGE_KEY).toMatch(/^pro-arena-fighter\./);
    expect(INSTALL_HINT_STORAGE_KEY).not.toBe('pro-arena-fighter.settings.v1');
  });
});

describe('標題提示顯示條件', () => {
  it('手機／平板、iOS／Android、非 standalone、未關閉才顯示', () => {
    expect(isTitleHintEligible(IOS_PHONE, false)).toBe(true);
    expect(isTitleHintEligible(ANDROID_TABLET, false)).toBe(true);
    expect(isTitleHintEligible(IOS_PHONE, true)).toBe(false);
    expect(isTitleHintEligible({ ...IOS_PHONE, standalone: true }, false)).toBe(false);
    expect(isTitleHintEligible(DESKTOP, false)).toBe(false);
    expect(isTitleHintEligible({ ...ANDROID_TABLET, os: 'other', guide: 'unsupported' }, false)).toBe(false);
  });

  it('站內瀏覽器仍顯示（教學會先引導改用 Safari／Chrome）', () => {
    expect(isTitleHintEligible({ ...IOS_PHONE, browser: 'in_app', inAppBrowser: 'line', guide: 'ios_in_app' }, false)).toBe(true);
  });

  it('buildInstallUiState：安裝完成或 standalone 後不再提示也不提供一鍵安裝', () => {
    const available: InstallPromptState = { available: true, pending: false, lastOutcome: null };
    expect(buildInstallUiState(ANDROID_TABLET, false, available)).toMatchObject({ titleHint: true, promptAvailable: true });
    expect(buildInstallUiState(ANDROID_TABLET, false, { ...available, lastOutcome: 'installed' })).toMatchObject({
      titleHint: false,
      promptAvailable: false,
      lastOutcome: 'installed',
    });
    expect(buildInstallUiState({ ...ANDROID_TABLET, standalone: true }, false, available)).toMatchObject({
      titleHint: false,
      promptAvailable: false,
    });
    expect(buildInstallUiState(IOS_PHONE, true)).toEqual({
      environment: IOS_PHONE,
      titleHint: false,
      hintDismissed: true,
      promptAvailable: false,
      promptPending: false,
      lastOutcome: null,
    });
  });

  it('installDebugSnapshot：欄位為扁平唯讀複本（E2E 用）', () => {
    const state: InstallUiState = buildInstallUiState(IOS_PHONE, false);
    expect(installDebugSnapshot(state, 'skipped_csp')).toEqual({
      os: 'ios',
      formFactor: 'phone',
      browser: 'safari',
      inAppBrowser: null,
      standalone: false,
      guidePlatform: 'ios',
      guide: 'ios_safari',
      titleHint: true,
      hintDismissed: false,
      promptAvailable: false,
      promptPending: false,
      lastOutcome: null,
      manifestLink: 'skipped_csp',
    });
    expect(installDebugSnapshot(state).manifestLink).toBe('pending');
  });
});

function promptEvent(choice: { outcome: string } | null, options: { direct?: boolean; throws?: boolean } = {}) {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: ReturnType<typeof vi.fn>;
    userChoice?: Promise<unknown>;
  };
  event.prompt = vi.fn(() => {
    if (options.throws) throw new DOMException('not allowed', 'NotAllowedError');
    return Promise.resolve(options.direct ? choice : undefined);
  });
  if (!options.direct) event.userChoice = Promise.resolve(choice);
  return event;
}

describe('beforeinstallprompt／appinstalled 控制器', () => {
  it('攔截（preventDefault）並暫存；一鍵安裝在同一輪同步呼叫 prompt() 並回報 userChoice', async () => {
    const target = new EventTarget();
    const changes: InstallPromptState[] = [];
    const controller = createInstallPromptController(target, (state) => changes.push(state));
    const event = promptEvent({ outcome: 'accepted' });
    target.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(controller.state).toEqual({ available: true, pending: false, lastOutcome: null });

    const pending = controller.request();
    expect(event.prompt).toHaveBeenCalledTimes(1); // 同步呼叫（使用者手勢內）
    expect(controller.state).toMatchObject({ available: false, pending: true });
    await expect(pending).resolves.toBe('accepted');
    expect(controller.state).toEqual({ available: false, pending: false, lastOutcome: 'accepted' });
    // 事件只能使用一次
    await expect(controller.request()).resolves.toBeNull();
    expect(changes.map((s) => s.pending)).toEqual([false, true, false]);
    controller.dispose();
  });

  it('prompt() 直接回傳結果（新版 Chromium）與拒絕安裝', async () => {
    const target = new EventTarget();
    const controller = createInstallPromptController(target, () => {});
    target.dispatchEvent(promptEvent({ outcome: 'dismissed' }, { direct: true }));
    await expect(controller.request()).resolves.toBe('dismissed');
    controller.dispose();
  });

  it('prompt() 丟錯時不外拋，結果記為 dismissed；沒有暫存事件時 request 回傳 null', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const target = new EventTarget();
    const controller = createInstallPromptController(target, () => {});
    await expect(controller.request()).resolves.toBeNull();
    target.dispatchEvent(promptEvent(null, { throws: true }));
    await expect(controller.request()).resolves.toBe('dismissed');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
    controller.dispose();
  });

  it('沒有 prompt() 的同名事件忽略；appinstalled 清除暫存並記為 installed', () => {
    const target = new EventTarget();
    const controller = createInstallPromptController(target, () => {});
    const fake = new Event('beforeinstallprompt', { cancelable: true });
    target.dispatchEvent(fake);
    expect(fake.defaultPrevented).toBe(false);
    expect(controller.state.available).toBe(false);
    target.dispatchEvent(promptEvent({ outcome: 'accepted' }));
    target.dispatchEvent(new Event('appinstalled'));
    expect(controller.state).toEqual({ available: false, pending: false, lastOutcome: 'installed' });
    controller.dispose();
  });

  it('dispose 後移除監聽，不再通知', () => {
    const target = new EventTarget();
    const onChange = vi.fn();
    const controller = createInstallPromptController(target, onChange);
    controller.dispose();
    target.dispatchEvent(promptEvent({ outcome: 'accepted' }));
    target.dispatchEvent(new Event('appinstalled'));
    expect(onChange).not.toHaveBeenCalled();
    expect(controller.state.available).toBe(false);
  });
});

describe('app.ts 接線（靜態檢查：瀏覽器專屬程式無法在 Node 執行）', () => {
  const app = readFileSync(new URL('../../src/game/app.ts', import.meta.url), 'utf8');

  it('監聽 beforeinstallprompt／appinstalled（經控制器）、display-mode 變化與 pageshow，並於 dispose 解除', () => {
    expect(app).toMatch(/createInstallPromptController\(window,/);
    expect(app).toMatch(/mediaQuery\(STANDALONE_MEDIA_QUERY\)/);
    expect(app).toMatch(/standaloneMedia\?\.addEventListener\?\.\('change', refreshInstallEnvironment\)/);
    expect(app).toMatch(/standaloneMedia\?\.removeEventListener\?\.\('change', refreshInstallEnvironment\)/);
    expect(app).toMatch(/installPrompt\.dispose\(\)/);
  });

  it('處理 dismiss_install_hint（safeStorage 持久化）與 request_install，並推送 setInstallState', () => {
    expect(app).toMatch(/case 'dismiss_install_hint':[\s\S]*?saveInstallHintDismissed\(storage, true\)/);
    expect(app).toMatch(/case 'request_install':[\s\S]*?installPrompt\.request\(\)/);
    expect(app).toMatch(/loadInstallHintDismissed\(storage\)/);
    expect(app).toMatch(/ui\.setInstallState\(/);
  });

  it('snapshot() 曝露 install 欄位與 manifest 連結狀態', () => {
    expect(app).toMatch(/install: installDebugSnapshot\(installUiState\(\), manifestLink\(\)\)/);
    expect(app).toMatch(/createManifestLinker\(/);
    expect(app).toMatch(/addEventListener\('online', onOnline\)/);
    expect(app).toMatch(/removeEventListener\('online', onOnline\)/);
    expect(app).toMatch(/manifestLinker\?\.dispose\(\)/);
  });

  it('appinstalled 記錄跨工作階段保存（loadInstalledRecord → 控制器初始 installed；狀態改變時寫回）', () => {
    expect(app).toMatch(/loadInstalledRecord\(storage\)/);
    expect(app).toMatch(/saveInstalledRecord\(storage, installed\)/);
    expect(app).toMatch(/createInstallPromptController\(window, onInstallPromptChange, installedRecorded \? 'installed' : null\)/);
  });
});

describe('appinstalled 跨工作階段記錄（L10）', () => {
  it('寫入後讀回為已安裝；解除記錄、讀寫丟錯或無 storage 時為未安裝', () => {
    const storage = memoryStorage();
    expect(loadInstalledRecord(storage)).toBe(false);
    expect(saveInstalledRecord(storage, true)).toBe(true);
    expect(storage.data.get(INSTALLED_RECORD_STORAGE_KEY)).toBe('installed');
    expect(loadInstalledRecord(storage)).toBe(true);
    saveInstalledRecord(storage, false);
    expect(loadInstalledRecord(storage)).toBe(false);
    expect(loadInstalledRecord(null)).toBe(false);
    expect(saveInstalledRecord(null, true)).toBe(false);
    const broken = {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    expect(loadInstalledRecord(broken)).toBe(false);
    expect(saveInstalledRecord(broken, true)).toBe(false);
    expect(INSTALLED_RECORD_STORAGE_KEY).not.toBe(INSTALL_HINT_STORAGE_KEY);
  });

  it('前次已安裝：控制器初始 lastOutcome = installed → 標題提示與一鍵安裝皆隱藏', () => {
    const controller = createInstallPromptController(new EventTarget(), () => {}, 'installed');
    expect(controller.state).toEqual({ available: false, pending: false, lastOutcome: 'installed' });
    expect(buildInstallUiState(ANDROID_TABLET, false, controller.state)).toMatchObject({ titleHint: false, promptAvailable: false });
    controller.dispose();
  });

  it('解除安裝後再次收到 beforeinstallprompt：清除 installed，恢復提示與一鍵安裝', () => {
    const target = new EventTarget();
    const changes: InstallPromptState[] = [];
    const controller = createInstallPromptController(target, (state) => changes.push(state), 'installed');
    target.dispatchEvent(promptEvent({ outcome: 'accepted' }));
    expect(controller.state).toEqual({ available: true, pending: false, lastOutcome: null });
    expect(changes.at(-1)?.lastOutcome).toBeNull();
    expect(buildInstallUiState(ANDROID_TABLET, false, controller.state)).toMatchObject({ titleHint: true, promptAvailable: true });
    controller.dispose();
  });
});

describe('manifest 連結重試（L7／L8）', () => {
  function linkEnv(responses: (number | Error)[]) {
    const appended: unknown[] = [];
    let calls = 0;
    const env: ManifestLinkEnv = {
      document: {
        URL: 'https://cyyeh.github.io/3d-fighting-game-demo/',
        head: { appendChild: (node: unknown) => appended.push(node) },
        getElementById: () => null,
        createElement: () => ({ rel: '', setAttribute: () => {} }),
        querySelector: () => (appended.length > 0 ? {} : null),
        querySelectorAll: () => [],
      } as unknown as ManifestLinkEnv['document'],
      fetch: async () => {
        const next = responses[Math.min(calls, responses.length - 1)];
        calls += 1;
        if (next instanceof Error) throw next;
        const status = next ?? 0;
        return { ok: status >= 200 && status < 300, status, headers: new Headers() };
      },
      origin: 'https://cyyeh.github.io',
    };
    return { env, appended, calls: () => calls };
  }

  function manualTimers() {
    const queue: { callback: () => void; ms: number }[] = [];
    return {
      queue,
      setTimer: (callback: () => void, ms: number) => {
        queue.push({ callback, ms });
        return queue.length;
      },
      clearTimer: () => {},
      fireNext: () => queue.shift()?.callback(),
    };
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('預設退避 2s／8s，總嘗試上限 5', () => {
    expect(MANIFEST_RETRY_DELAYS_MS).toEqual([2000, 8000]);
    expect(MANIFEST_MAX_ATTEMPTS).toBe(5);
  });

  it('429 → 2s 後重試 → 200 無 CSP：linked（首次啟動即嘗試，不需等待）', async () => {
    const { env, appended } = linkEnv([429, 200]);
    const timers = manualTimers();
    const statuses: string[] = [];
    const linker = createManifestLinker(env, { ...timers, onStatus: (s) => statuses.push(s) });
    expect(linker.status).toBe('pending');
    expect(linker.attempts).toBe(1);
    await flush();
    expect(linker.status).toBe('skipped_error');
    expect(timers.queue.map((t) => t.ms)).toEqual([2000]);
    timers.fireNext();
    await flush();
    expect(linker.status).toBe('linked');
    expect(linker.attempts).toBe(2);
    expect(appended).toHaveLength(1);
    expect(timers.queue).toEqual([]);
    expect(statuses).toEqual(['skipped_error', 'linked']);
    linker.dispose();
  });

  it('持續失敗：只依延遲表重試兩次，之後停在 skipped_error；online 事件（retryNow）可再試直到上限', async () => {
    const { env, calls } = linkEnv([new TypeError('Failed to fetch')]);
    const timers = manualTimers();
    const linker = createManifestLinker(env, timers);
    await flush();
    timers.fireNext();
    await flush();
    timers.fireNext();
    await flush();
    expect(calls()).toBe(3);
    expect(timers.queue).toEqual([]);
    expect(linker.status).toBe('skipped_error');
    linker.retryNow();
    await flush();
    linker.retryNow();
    await flush();
    linker.retryNow(); // 已達上限 5，不再請求
    await flush();
    expect(calls()).toBe(MANIFEST_MAX_ATTEMPTS);
    linker.dispose();
  });

  it('skipped_csp 為最終結果：不排程重試，retryNow 也不再請求', async () => {
    const { env, calls } = linkEnv([200]);
    env.fetch = async () => ({ ok: true, status: 200, headers: new Headers({ 'content-security-policy': "default-src 'none'" }) });
    const timers = manualTimers();
    const linker = createManifestLinker(env, timers);
    await flush();
    expect(linker.status).toBe('skipped_csp');
    linker.retryNow();
    await flush();
    expect(timers.queue).toEqual([]);
    expect(linker.attempts).toBe(1);
    expect(calls()).toBe(0);
    linker.dispose();
  });

  it('dispose 後進行中的結果不再回報、不再排程', async () => {
    const { env } = linkEnv([503]);
    const timers = manualTimers();
    const onStatus = vi.fn();
    const linker = createManifestLinker(env, { ...timers, onStatus });
    linker.dispose();
    await flush();
    expect(onStatus).not.toHaveBeenCalled();
    expect(timers.queue).toEqual([]);
    expect(linker.status).toBe('pending');
  });
});
