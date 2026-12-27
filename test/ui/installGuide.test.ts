import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { InstallEnvironment, InstallUiState, ScreenId } from '../../src/game/contracts';
import {
  createInstallGuideState,
  formatInAppBrowserName,
  getInstallGuidePlatformContent,
  INITIAL_INSTALL_UI_STATE,
  INSTALL_GUIDE_STEP_COUNT,
  isGuideVariantInApp,
  normalizeStepIndex,
  resolveTitleInstallBannerCopy,
  selectInstallGuidePlatform,
  setInstallGuideStep,
  shouldShowTitleInstallHint,
  stepInstallGuide,
  syncInstallGuidePlatform,
  toggleInstallGuidePlaying,
} from '../../src/ui/installGuideModel';

const ROOT = path.resolve(__dirname, '../..');

function walkTsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walkTsFiles(full);
    return full.endsWith('.ts') ? [full] : [];
  });
}

function makeEnv(overrides: Partial<InstallEnvironment> = {}): InstallEnvironment {
  return {
    os: 'ios',
    formFactor: 'phone',
    browser: 'safari',
    inAppBrowser: null,
    standalone: false,
    guidePlatform: 'ios',
    guide: 'ios_safari',
    ...overrides,
  };
}

function makeInstallState(
  envOverrides: Partial<InstallEnvironment> = {},
  stateOverrides: Partial<Omit<InstallUiState, 'environment'>> = {},
): InstallUiState {
  const environment = makeEnv(envOverrides);
  const titleHint =
    stateOverrides.titleHint ??
    (!environment.standalone &&
      environment.formFactor !== 'desktop' &&
      (environment.os === 'ios' || environment.os === 'android'));
  return {
    environment,
    titleHint,
    hintDismissed: stateOverrides.hintDismissed ?? false,
    promptAvailable: stateOverrides.promptAvailable ?? false,
    promptPending: stateOverrides.promptPending ?? false,
    lastOutcome: stateOverrides.lastOutcome ?? null,
  };
}

describe('ui/installGuideModel — 狀態機、平台切換與步驟控制', () => {
  it('預設鎖定偵測到的平台，並尊重 reducedMotion 設定', () => {
    const iosState = createInstallGuideState(makeEnv({ os: 'ios', guidePlatform: 'ios' }));
    expect(iosState).toEqual({
      platform: 'ios',
      stepIndex: 0,
      playing: true,
      manualPlatform: false,
    });

    const androidState = createInstallGuideState(
      makeEnv({ os: 'android', browser: 'chrome', guidePlatform: 'android', guide: 'android_menu' }),
    );
    expect(androidState.platform).toBe('android');
    expect(androidState.playing).toBe(true);

    const reduced = createInstallGuideState(makeEnv(), { reducedMotion: true });
    expect(reduced.playing).toBe(false);
  });

  it('支援手動切換另一平台、保留手動偏好與自動同步環境', () => {
    const initial = createInstallGuideState(makeEnv({ os: 'ios', guidePlatform: 'ios' }));
    const step2 = setInstallGuideStep(initial, 2);
    expect(step2.stepIndex).toBe(2);

    // 未手動切換前，環境變成 android 會自動同步
    const synced = syncInstallGuidePlatform(
      step2,
      makeEnv({ os: 'android', guidePlatform: 'android', guide: 'android_menu' }),
    );
    expect(synced.platform).toBe('android');
    expect(synced.stepIndex).toBe(0);
    expect(synced.manualPlatform).toBe(false);

    // 手動切回 ios 後，即使環境再推 android 也保留使用者手動選擇
    const manualIos = selectInstallGuidePlatform(synced, 'ios');
    expect(manualIos.platform).toBe('ios');
    expect(manualIos.stepIndex).toBe(0);
    expect(manualIos.manualPlatform).toBe(true);

    const afterEnvPush = syncInstallGuidePlatform(
      manualIos,
      makeEnv({ os: 'android', guidePlatform: 'android', guide: 'android_menu' }),
    );
    expect(afterEnvPush.platform).toBe('ios');
    expect(afterEnvPush.manualPlatform).toBe(true);
  });

  it('步驟循環切換與暫停／播放切換正確無越界', () => {
    expect(INSTALL_GUIDE_STEP_COUNT).toBe(3);
    expect(normalizeStepIndex(-1)).toBe(2);
    expect(normalizeStepIndex(3)).toBe(0);
    expect(normalizeStepIndex(4)).toBe(1);

    let s = createInstallGuideState(makeEnv());
    s = stepInstallGuide(s, 1);
    expect(s.stepIndex).toBe(1);
    s = stepInstallGuide(s, 1);
    expect(s.stepIndex).toBe(2);
    s = stepInstallGuide(s, 1);
    expect(s.stepIndex).toBe(0);
    s = stepInstallGuide(s, -1);
    expect(s.stepIndex).toBe(2);

    s = toggleInstallGuidePlaying(s);
    expect(s.playing).toBe(false);
    s = toggleInstallGuidePlaying(s);
    expect(s.playing).toBe(true);
  });
});

describe('ui/installGuideModel — 標題入口可見性與對戰絕不顯示保護', () => {
  it('僅在 title 畫面且 titleHint 為 true 時顯示標題提示，其他畫面與狀態一律隱藏', () => {
    const mobileEligible = makeInstallState({ os: 'ios', formFactor: 'phone', standalone: false });
    expect(shouldShowTitleInstallHint('title', mobileEligible)).toBe(true);

    const nonTitleScreens: readonly (ScreenId | null)[] = [
      null,
      'mode_select',
      'character_select',
      'stage_select',
      'loading',
      'battle',
      'result',
    ];
    for (const screen of nonTitleScreens) {
      expect(shouldShowTitleInstallHint(screen, mobileEligible), String(screen)).toBe(false);
    }

    // 桌機、standalone 與已永久關閉皆隱藏
    expect(shouldShowTitleInstallHint('title', INITIAL_INSTALL_UI_STATE)).toBe(false);
    expect(
      shouldShowTitleInstallHint('title', makeInstallState({ standalone: true }, { titleHint: false })),
    ).toBe(false);
    expect(
      shouldShowTitleInstallHint('title', makeInstallState({}, { titleHint: false, hintDismissed: true })),
    ).toBe(false);
  });

  it('依平台與 promptAvailable 產生標題提示文案', () => {
    const iosLine = resolveTitleInstallBannerCopy(
      makeInstallState({ os: 'ios', browser: 'in_app', inAppBrowser: 'line', guide: 'ios_in_app' }),
    );
    expect(iosLine.headline).toContain('LINE');
    expect(iosLine.headline).toContain('Safari');
    expect(iosLine.showOneTap).toBe(false);

    const ipadSafari = resolveTitleInstallBannerCopy(
      makeInstallState({ os: 'ios', formFactor: 'tablet', guide: 'ios_safari' }),
    );
    expect(ipadSafari.badge).toContain('iPad');
    expect(ipadSafari.detail).toContain('右上');

    const androidPrompt = resolveTitleInstallBannerCopy(
      makeInstallState(
        { os: 'android', browser: 'chrome', guidePlatform: 'android', guide: 'android_menu' },
        { promptAvailable: true },
      ),
    );
    expect(androidPrompt.showOneTap).toBe(true);
    expect(androidPrompt.oneTapDisabled).toBe(false);
    expect(androidPrompt.oneTapLabel).toBe('一鍵安裝');

    const androidPending = resolveTitleInstallBannerCopy(
      makeInstallState(
        { os: 'android', browser: 'chrome', guidePlatform: 'android', guide: 'android_menu' },
        { promptAvailable: false, promptPending: true },
      ),
    );
    expect(androidPending.showOneTap).toBe(true);
    expect(androidPending.oneTapDisabled).toBe(true);
  });
});

describe('ui/installGuideModel — iOS / Android 3 步驟與瀏覽器情境文案', () => {
  it('iPhone Safari 顯示底部「分享」→「加入主畫面」→「新增」', () => {
    const content = getInstallGuidePlatformContent('ios', makeInstallState({ os: 'ios', formFactor: 'phone' }));
    expect(content.detectedMatch).toBe(true);
    expect(content.steps).toHaveLength(3);
    expect(content.steps[0].sceneId).toBe('ios-step-1-bottom');
    expect(content.steps[0].title).toContain('底部');
    expect(content.steps[0].title).toContain('分享');
    expect(content.steps[1].title).toContain('加入主畫面');
    expect(content.steps[2].title).toContain('新增');
    expect(content.oneTap.visible).toBe(false);
  });

  it('iPadOS Safari 第 1 步切換為右上角分享圖示與專屬場景', () => {
    const content = getInstallGuidePlatformContent(
      'ios',
      makeInstallState({ os: 'ios', formFactor: 'tablet', guide: 'ios_safari' }),
    );
    expect(content.steps[0].sceneId).toBe('ios-step-1-top');
    expect(content.steps[0].title).toContain('右上');
    expect(content.envBadge).toContain('iPadOS');
  });

  it('iOS Chrome 與站內瀏覽器明確引導改用 Safari 或網址列分享', () => {
    const iosChrome = getInstallGuidePlatformContent(
      'ios',
      makeInstallState({ os: 'ios', browser: 'chrome', guide: 'ios_other_browser' }),
    );
    expect(iosChrome.steps[0].sceneId).toBe('ios-step-1-top');
    expect(iosChrome.steps[0].description).toContain('Safari');
    expect(iosChrome.steps[0].description).toContain('網址列');
    expect(iosChrome.envNoticeTone).toBe('warn');

    const iosIg = getInstallGuidePlatformContent(
      'ios',
      makeInstallState({ os: 'ios', browser: 'in_app', inAppBrowser: 'instagram', guide: 'ios_in_app' }),
    );
    expect(iosIg.steps[0].sceneId).toBe('ios-step-1-in-app');
    expect(iosIg.steps[0].description).toContain('Instagram');
    expect(iosIg.steps[0].description).toContain('Safari');
    expect(isGuideVariantInApp('ios_in_app')).toBe(true);
    expect(formatInAppBrowserName('wechat')).toBe('WeChat');
  });

  it('Android 涵蓋右上「⋮」選單、一鍵安裝按鈕狀態與安裝確認三步驟', () => {
    const androidReady = getInstallGuidePlatformContent(
      'android',
      makeInstallState(
        { os: 'android', browser: 'chrome', guidePlatform: 'android', guide: 'android_menu' },
        { promptAvailable: true },
      ),
    );
    expect(androidReady.detectedMatch).toBe(true);
    expect(androidReady.oneTap.visible).toBe(true);
    expect(androidReady.oneTap.disabled).toBe(false);
    expect(androidReady.steps[0].sceneId).toBe('android-step-1-menu');
    expect(androidReady.steps[0].title).toContain('⋮');
    expect(androidReady.steps[1].title).toContain('安裝應用程式');
    expect(androidReady.steps[1].title).toContain('加到主畫面');
    expect(androidReady.steps[2].title).toContain('桌面');

    const androidNoPrompt = getInstallGuidePlatformContent(
      'android',
      makeInstallState(
        { os: 'android', browser: 'chrome', guidePlatform: 'android', guide: 'android_menu' },
        { promptAvailable: false, lastOutcome: 'dismissed' },
      ),
    );
    expect(androidNoPrompt.oneTap.visible).toBe(false);
    expect(androidNoPrompt.oneTap.statusText).toContain('取消');

    const androidInApp = getInstallGuidePlatformContent(
      'android',
      makeInstallState({
        os: 'android',
        browser: 'in_app',
        inAppBrowser: 'facebook',
        guidePlatform: 'android',
        guide: 'android_in_app',
      }),
    );
    expect(androidInApp.steps[0].sceneId).toBe('android-step-1-in-app');
    expect(androidInApp.steps[0].description).toContain('Facebook');
    expect(androidInApp.envNoticeTone).toBe('warn');

    const standalone = getInstallGuidePlatformContent(
      'android',
      makeInstallState(
        { os: 'android', standalone: true, guidePlatform: 'android', guide: 'android_menu' },
        { titleHint: false, promptAvailable: false },
      ),
    );
    expect(standalone.envNoticeTone).toBe('ok');
    expect(standalone.oneTap.visible).toBe(false);
  });
});

describe('ui/installGuide — 模組邊界、SVG 安全建構與樣式紅線保護', () => {
  it('src/ui/ 全域不使用 innerHTML，且 SVG 一律以 createElementNS(SVG_NS) 建構', () => {
    const uiFiles = walkTsFiles(path.join(ROOT, 'src/ui'));
    for (const file of uiFiles) {
      const content = readFileSync(file, 'utf8');
      const rel = path.relative(ROOT, file);
      expect(content, `${rel} must not use innerHTML`).not.toMatch(/\.innerHTML\s*=/);
      expect(content, `${rel} must not use outerHTML`).not.toMatch(/\.outerHTML\s*=/);
      expect(content, `${rel} must not use insertAdjacentHTML`).not.toContain('insertAdjacentHTML');
    }

    const viewSrc = readFileSync(path.join(ROOT, 'src/ui/installGuideView.ts'), 'utf8');
    expect(viewSrc).toContain("const SVG_NS = 'http://www.w3.org/2000/svg'");
    expect(viewSrc).toContain('document.createElementNS(SVG_NS');
    // request_install 必須於點擊處理函式同步送出（不經 setTimeout / await）
    expect(viewSrc).toContain("options.emit({ type: 'request_install' })");
  });

  it('ui.css 確保彈窗層級低於 .ui-portrait-overlay (55)、零行動 backdrop-filter 與 prefers-reduced-motion 支援', () => {
    const css = readFileSync(path.join(ROOT, 'src/styles/ui.css'), 'utf8');

    const modalZMatch = css.match(/\.ui-modal-backdrop\s*\{[^}]*z-index:\s*(\d+)/s);
    const portraitZMatch = css.match(/\.ui-portrait-overlay\s*\{[^}]*z-index:\s*(\d+)/s);
    expect(modalZMatch).not.toBeNull();
    expect(portraitZMatch).not.toBeNull();
    expect(Number(modalZMatch![1])).toBeLessThan(Number(portraitZMatch![1]));
    expect(Number(portraitZMatch![1])).toBe(55);

    // 安裝元件明確宣告 -webkit-backdrop-filter: none; backdrop-filter: none;
    expect(css).toMatch(/\.ui-install-banner\s*\{[^}]*-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/s);
    expect(css).toContain('.ui-root.is-touch-device .ui-install-banner');
    expect(css).toContain('.ui-root.is-touch-device .ui-install-stage');
    expect(css).toContain('.ui-root.is-touch-device .ui-install-step-card');

    // prefers-reduced-motion 必須停用全部 SVG 動畫類別
    const reducedSection = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));
    expect(reducedSection).toContain('.ig-pulse-ring');
    expect(reducedSection).toContain('.ig-sheet-slide');
    expect(reducedSection).toContain('.ig-dropdown-pop');
    expect(reducedSection).toContain('.ig-app-launch');
    expect(reducedSection).toContain('animation: none !important;');

    // 暫停狀態透過 animation-play-state: paused 控制
    expect(css).toContain('.ui-install-guide.is-paused');
    expect(css).toContain('animation-play-state: paused;');

    // L1/L5 回歸：播放控制列禁止折行，提示條關閉鍵與教學鍵保有獨立安全間距
    expect(css).toMatch(/\.ui-install-controls\s*\{[^}]*flex-wrap:\s*nowrap/s);
    expect(css).toMatch(/\.ui-install-banner-dismiss\s*\{[^}]*margin-left:/s);
  });

  it('R2 / L2 / L3 / L4 / L6 回歸：不遮目標符號、無空 text、圖示對齊原創圓環雙刃、補齊 tabpanel 與 ARIA 語意', () => {
    const viewSrc = readFileSync(path.join(ROOT, 'src/ui/installGuideView.ts'), 'utf8');
    const modalSrc = readFileSync(path.join(ROOT, 'src/ui/modals.ts'), 'utf8');

    // R2: ig-tap-dot 移至目標外緣 (dotX/dotY)，不再直接置於 (cx, cy) 遮蓋「⋮」「新增」「安裝」
    expect(viewSrc).toContain('cx: dotX');
    expect(viewSrc).toContain('cy: dotY');
    // L3: 不再以空字串呼叫 buildDeviceFrame
    expect(viewSrc).not.toMatch(/buildDeviceFrame\([^)]*,\s*['"]['"]\s*\)/);
    // L4: App 圖示對齊原創橘色競技場圓環＋交錯雙刃配色
    expect(viewSrc).toContain('#f2672a');
    expect(viewSrc).toContain('#ffc145');
    expect(viewSrc).toContain('#f4f1ea');
    // L6: 移除 aria-current="false" 與 role="list" 直接包按鈕
    expect(viewSrc).not.toContain("setAttribute('aria-current', active ? 'step' : 'false')");
    expect(viewSrc).toContain("removeAttribute('aria-current')");
    expect(viewSrc).not.toContain("role: 'list'");
    // L2 + L6: modals 補齊 tabpanel 關聯與開啟分頁自動捲入可視區
    expect(modalSrc).toContain("role', 'tabpanel'");
    expect(modalSrc).toContain("'aria-controls': 'ui-guide-tabpanel'");
    expect(modalSrc).toContain('scrollElementIntoView(targetTab');
  });
});
