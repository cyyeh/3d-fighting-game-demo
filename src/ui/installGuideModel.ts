/**
 * 加入主畫面教學純邏輯狀態機與文案模型（與 DOM 解耦，可在 Node 完整測試）。
 * 僅使用 type-only import 自 ../game/contracts。
 */

import type {
  InAppBrowserId,
  InstallEnvironment,
  InstallGuideVariant,
  InstallOutcome,
  InstallPlatform,
  InstallUiState,
  ScreenId,
} from '../game/contracts';

export type InstallGuideStepIndex = 0 | 1 | 2;
export const INSTALL_GUIDE_STEP_COUNT = 3;
export const INSTALL_GUIDE_AUTO_ADVANCE_MS = 4200;

export type InstallSceneId =
  | 'ios-step-1-bottom'
  | 'ios-step-1-top'
  | 'ios-step-1-in-app'
  | 'ios-step-2'
  | 'ios-step-3'
  | 'android-step-1-menu'
  | 'android-step-1-in-app'
  | 'android-step-2'
  | 'android-step-3';

export interface InstallGuideState {
  readonly platform: InstallPlatform;
  readonly stepIndex: InstallGuideStepIndex;
  readonly playing: boolean;
  readonly manualPlatform: boolean;
}

export interface InstallGuideStepContent {
  readonly index: InstallGuideStepIndex;
  readonly stepNumber: 1 | 2 | 3;
  readonly title: string;
  readonly badge: string;
  readonly description: string;
  readonly hint: string;
  readonly sceneId: InstallSceneId;
}

export interface InstallOneTapState {
  readonly visible: boolean;
  readonly disabled: boolean;
  readonly buttonLabel: string;
  readonly statusTone: 'ready' | 'pending' | 'ok' | 'muted' | null;
  readonly statusText: string | null;
}

export interface InstallGuidePlatformContent {
  readonly platform: InstallPlatform;
  readonly platformLabel: string;
  readonly detectedMatch: boolean;
  readonly envBadge: string;
  readonly envNotice: string;
  readonly envNoticeTone: 'info' | 'warn' | 'ok';
  readonly oneTap: InstallOneTapState;
  readonly steps: readonly [InstallGuideStepContent, InstallGuideStepContent, InstallGuideStepContent];
}

export interface TitleInstallBannerCopy {
  readonly badge: string;
  readonly headline: string;
  readonly detail: string;
  readonly guideButtonLabel: string;
  readonly showOneTap: boolean;
  readonly oneTapLabel: string;
  readonly oneTapDisabled: boolean;
}

export const INITIAL_INSTALL_ENVIRONMENT: InstallEnvironment = {
  os: 'other',
  formFactor: 'desktop',
  browser: 'other',
  inAppBrowser: null,
  standalone: false,
  guidePlatform: 'ios',
  guide: 'unsupported',
};

export const INITIAL_INSTALL_UI_STATE: InstallUiState = {
  environment: INITIAL_INSTALL_ENVIRONMENT,
  titleHint: false,
  hintDismissed: false,
  promptAvailable: false,
  promptPending: false,
  lastOutcome: null,
};

const IN_APP_BROWSER_NAMES: Readonly<Record<InAppBrowserId, string>> = {
  line: 'LINE',
  facebook: 'Facebook',
  instagram: 'Instagram',
  wechat: 'WeChat',
  tiktok: 'TikTok',
  webview: '站內瀏覽器',
};

export function formatInAppBrowserName(id: InAppBrowserId | null): string {
  if (!id) return '站內瀏覽器';
  return IN_APP_BROWSER_NAMES[id] ?? '站內瀏覽器';
}

export function createInstallGuideState(
  environment: InstallEnvironment,
  options?: { readonly reducedMotion?: boolean },
): InstallGuideState {
  return {
    platform: environment.guidePlatform,
    stepIndex: 0,
    playing: options?.reducedMotion === true ? false : true,
    manualPlatform: false,
  };
}

export function selectInstallGuidePlatform(
  state: InstallGuideState,
  platform: InstallPlatform,
): InstallGuideState {
  if (state.platform === platform && state.manualPlatform) {
    return state;
  }
  return {
    ...state,
    platform,
    stepIndex: 0,
    manualPlatform: true,
  };
}

export function syncInstallGuidePlatform(
  state: InstallGuideState,
  environment: InstallEnvironment,
): InstallGuideState {
  if (state.manualPlatform || state.platform === environment.guidePlatform) {
    return state;
  }
  return {
    ...state,
    platform: environment.guidePlatform,
    stepIndex: 0,
  };
}

export function normalizeStepIndex(raw: number): InstallGuideStepIndex {
  const mod = ((Math.trunc(raw) % INSTALL_GUIDE_STEP_COUNT) + INSTALL_GUIDE_STEP_COUNT) % INSTALL_GUIDE_STEP_COUNT;
  return mod as InstallGuideStepIndex;
}

export function setInstallGuideStep(
  state: InstallGuideState,
  stepIndex: number,
): InstallGuideState {
  const normalized = normalizeStepIndex(stepIndex);
  if (normalized === state.stepIndex) return state;
  return { ...state, stepIndex: normalized };
}

export function stepInstallGuide(
  state: InstallGuideState,
  delta: 1 | -1,
): InstallGuideState {
  return {
    ...state,
    stepIndex: normalizeStepIndex(state.stepIndex + delta),
  };
}

export function toggleInstallGuidePlaying(state: InstallGuideState): InstallGuideState {
  return { ...state, playing: !state.playing };
}

/**
 * 標題頁非阻塞入口顯示條件：
 * 嚴格限定目前為標題畫面（screen === 'title'）且 game 推送 titleHint === true。
 * 對戰畫面與其他選單、桌機、standalone 獨立視窗、已持久化關閉者一律隱藏。
 */
export function shouldShowTitleInstallHint(
  screen: ScreenId | null,
  install: InstallUiState,
): boolean {
  return screen === 'title' && install.titleHint === true;
}

export function resolveTitleInstallBannerCopy(install: InstallUiState): TitleInstallBannerCopy {
  const env = install.environment;
  const isTablet = env.formFactor === 'tablet';
  const showOneTap = install.promptAvailable || install.promptPending;

  if (env.os === 'ios') {
    if (env.guide === 'ios_in_app') {
      const appName = formatInAppBrowserName(env.inAppBrowser);
      return {
        badge: '全螢幕 App',
        headline: `從 ${appName} 改用 Safari 加入主畫面`,
        detail: '先點右上選單「在 Safari 開啟」，即可收藏至桌面享受全螢幕對戰。',
        guideButtonLabel: '查看 3 步驟',
        showOneTap: false,
        oneTapLabel: '一鍵安裝',
        oneTapDisabled: false,
      };
    }
    if (env.guide === 'ios_other_browser') {
      return {
        badge: '全螢幕 App',
        headline: '加入主畫面・全螢幕暢玩',
        detail: '點擊右上網址列「分享」圖示，或改以 Safari 開啟即可加入桌面。',
        guideButtonLabel: '查看 3 步驟',
        showOneTap: false,
        oneTapLabel: '一鍵安裝',
        oneTapDisabled: false,
      };
    }
    return {
      badge: isTablet ? 'iPad 全螢幕' : 'iOS 全螢幕',
      headline: '加入主畫面・隱藏網址列暢玩',
      detail: isTablet
        ? '點擊 Safari 右上「分享」→「加入主畫面」→「新增」。'
        : '點擊 Safari 底部「分享」→「加入主畫面」→「新增」。',
      guideButtonLabel: '動畫教學',
      showOneTap: false,
      oneTapLabel: '一鍵安裝',
      oneTapDisabled: false,
    };
  }

  if (env.os === 'android') {
    if (env.guide === 'android_in_app') {
      const appName = formatInAppBrowserName(env.inAppBrowser);
      return {
        badge: '全螢幕 App',
        headline: `從 ${appName} 改用瀏覽器安裝至桌面`,
        detail: '先點選單「在瀏覽器開啟」，即可將本遊戲安裝至主畫面。',
        guideButtonLabel: '查看 3 步驟',
        showOneTap: false,
        oneTapLabel: '一鍵安裝',
        oneTapDisabled: false,
      };
    }
    return {
      badge: 'Android App',
      headline: showOneTap ? '一鍵安裝至主畫面・全螢幕暢玩' : '加入主畫面・全螢幕暢玩',
      detail: showOneTap
        ? '支援直接安裝為桌面圖示，啟動即全螢幕無網址列。'
        : '點擊右上「⋮」選單 →「安裝應用程式／加到主畫面」。',
      guideButtonLabel: '動畫教學',
      showOneTap,
      oneTapLabel: install.promptPending ? '開啟中…' : '一鍵安裝',
      oneTapDisabled: install.promptPending,
    };
  }

  return {
    badge: '主畫面體驗',
    headline: '加入主畫面・全螢幕暢玩',
    detail: '查看 iOS 與 Android 3 步驟動畫安裝教學。',
    guideButtonLabel: '動畫教學',
    showOneTap,
    oneTapLabel: install.promptPending ? '開啟中…' : '一鍵安裝',
    oneTapDisabled: install.promptPending,
  };
}

function formatOutcomeFeedback(
  outcome: InstallOutcome | null,
  standalone: boolean,
): { readonly tone: 'ok' | 'muted' | null; readonly text: string | null } {
  if (standalone || outcome === 'installed') {
    return { tone: 'ok', text: '已完成安裝！往後可直接從主畫面圖示以全螢幕啟動。' };
  }
  if (outcome === 'accepted') {
    return { tone: 'ok', text: '已確認安裝請求，系統正在將圖示建立至主畫面。' };
  }
  if (outcome === 'dismissed') {
    return { tone: 'muted', text: '已取消系統安裝視窗，仍可依下方 3 步驟隨時手動加入。' };
  }
  return { tone: null, text: null };
}

function resolveIosStep1(env: InstallEnvironment): InstallGuideStepContent {
  const isIpad = env.os === 'ios' && env.formFactor === 'tablet';

  if (env.os === 'ios' && env.guide === 'ios_in_app') {
    const appName = formatInAppBrowserName(env.inAppBrowser);
    return {
      index: 0,
      stepNumber: 1,
      title: `改用 Safari 開啟後點「分享」`,
      badge: `${appName} 站內瀏覽器`,
      description: `偵測到目前在 ${appName} 內開啟。請先點右上「⋯」選擇「在 Safari 開啟」，再點擊 Safari ${isIpad ? '右上角' : '底部'}工具列的「分享」圖示（方框＋向上箭頭）。`,
      hint: '站內瀏覽器不提供加入主畫面功能，切回 Safari 即可完整支援全螢幕圖示。',
      sceneId: 'ios-step-1-in-app',
    };
  }

  if (env.os === 'ios' && env.guide === 'ios_other_browser') {
    const browserLabel =
      env.browser === 'chrome'
        ? 'iOS Chrome'
        : env.browser === 'firefox'
          ? 'iOS Firefox'
          : env.browser === 'edge'
            ? 'iOS Edge'
            : '非 Safari 瀏覽器';
    return {
      index: 0,
      stepNumber: 1,
      title: '點網址列右上「分享」或改用 Safari',
      badge: browserLabel,
      description: `偵測為 ${browserLabel}：請點擊右上角網址列旁的「分享」圖示（方框＋向上箭頭，iOS 16.4+ 支援），若選單未出現項目則複製網址改以 Safari 開啟。`,
      hint: 'Safari 與新版 iOS Chrome 皆可透過分享圖示將本遊戲加入桌面。',
      sceneId: 'ios-step-1-top',
    };
  }

  if (isIpad) {
    return {
      index: 0,
      stepNumber: 1,
      title: '點擊右上角 Safari「分享」圖示',
      badge: 'iPadOS Safari',
      description: '點擊 iPad Safari 右上角網址列旁的「分享」圖示（方框＋向上箭頭）開啟系統分享面板。',
      hint: 'iPad 的分享按鈕位於螢幕右上角工具列（iPhone 則位於底部中央）。',
      sceneId: 'ios-step-1-top',
    };
  }

  return {
    index: 0,
    stepNumber: 1,
    title: '點擊底部 Safari「分享」圖示',
    badge: 'iOS Safari',
    description: '點擊螢幕底部工具列中央的「分享」圖示（方框＋向上箭頭）；若使用 iPad 則在右上角網址列旁。',
    hint: '若目前在 iOS Chrome 或站內瀏覽器，請使用網址列右上分享鈕或改以 Safari 開啟。',
    sceneId: 'ios-step-1-bottom',
  };
}

function resolveAndroidStep1(
  env: InstallEnvironment,
  promptAvailable: boolean,
): InstallGuideStepContent {
  if (env.os === 'android' && env.guide === 'android_in_app') {
    const appName = formatInAppBrowserName(env.inAppBrowser);
    return {
      index: 0,
      stepNumber: 1,
      title: '改以系統瀏覽器開啟後點「⋮」',
      badge: `${appName} 站內瀏覽器`,
      description: `偵測到目前在 ${appName} 內開啟。請先點選單「在瀏覽器開啟（Chrome）」，再點擊右上角「⋮」更多選單。`,
      hint: '切換至 Chrome、Edge 或 Samsung Internet 後即可安裝至桌面。',
      sceneId: 'android-step-1-in-app',
    };
  }

  return {
    index: 0,
    stepNumber: 1,
    title: '點擊右上角「⋮」瀏覽器選單',
    badge: promptAvailable ? '支援一鍵安裝' : 'Android 瀏覽器',
    description: promptAvailable
      ? '可直接點擊上方「一鍵安裝」按鈕立即加入桌面，或點擊瀏覽器右上角「⋮」開啟選單手動安裝。'
      : '點擊瀏覽器右上角（部分瀏覽器於右下角）的「⋮」選單圖示展開安裝選項。',
    hint: 'Chrome、Edge、Samsung Internet 等行動瀏覽器皆支援主畫面全螢幕模式。',
    sceneId: 'android-step-1-menu',
  };
}

function resolveEnvNotice(
  platform: InstallPlatform,
  env: InstallEnvironment,
): { readonly badge: string; readonly text: string; readonly tone: 'info' | 'warn' | 'ok' } {
  if (env.standalone) {
    return {
      badge: '獨立全螢幕模式',
      text: '已偵測為從主畫面啟動的獨立全螢幕模式！本頁教學隨時可供重溫或檢視其他平台。',
      tone: 'ok',
    };
  }

  const detectedMatch = env.os === platform;
  if (platform === 'ios') {
    if (detectedMatch && env.guide === 'ios_in_app') {
      const appName = formatInAppBrowserName(env.inAppBrowser);
      return {
        badge: `已偵測：iOS・${appName}`,
        text: `${appName} 站內瀏覽器無法直接加入主畫面，請先點「⋯」選擇「在 Safari 開啟」。`,
        tone: 'warn',
      };
    }
    if (detectedMatch && env.guide === 'ios_other_browser') {
      return {
        badge: `已偵測：iOS・${env.browser === 'chrome' ? 'Chrome' : '其他瀏覽器'}`,
        text: '建議點擊右上網址列「分享」按鈕（iOS 16.4+），或改用 Safari 開啟以取得最佳相容性。',
        tone: 'warn',
      };
    }
    if (detectedMatch) {
      return {
        badge: env.formFactor === 'tablet' ? '已偵測：iPadOS Safari' : '已偵測：iOS Safari',
        text:
          env.formFactor === 'tablet'
            ? '已鎖定 iPadOS 步驟：分享按鈕位於右上角，3 步驟即可從桌面全螢幕遊玩。'
            : '已鎖定 iOS Safari 步驟：依下方 3 步驟加入桌面，啟動後自動隱藏瀏覽器工具列。',
        tone: 'info',
      };
    }
    return {
      badge: env.os === 'other' ? '桌機預覽・iOS 步驟' : '手動切換・iOS 步驟',
      text: '目前正預覽 iOS（iPhone / iPad）加入主畫面教學，可隨時切回 Android 檢視。',
      tone: 'info',
    };
  }

  // Android
  if (detectedMatch && env.guide === 'android_in_app') {
    const appName = formatInAppBrowserName(env.inAppBrowser);
    return {
      badge: `已偵測：Android・${appName}`,
      text: `${appName} 站內瀏覽器需先點右上選單「在瀏覽器開啟（Chrome）」才能安裝至桌面。`,
      tone: 'warn',
    };
  }
  if (detectedMatch) {
    return {
      badge: env.formFactor === 'tablet' ? '已偵測：Android 平板' : '已偵測：Android',
      text: '已鎖定 Android 安裝步驟：從桌面啟動將以橫向全螢幕呈現，視野更完整。',
      tone: 'info',
    };
  }
  return {
    badge: env.os === 'other' ? '桌機預覽・Android 步驟' : '手動切換・Android 步驟',
    text: '目前正預覽 Android 加入主畫面教學，可隨時切回 iOS 檢視。',
    tone: 'info',
  };
}

export function getInstallGuidePlatformContent(
  platform: InstallPlatform,
  install: InstallUiState,
): InstallGuidePlatformContent {
  const env = install.environment;
  const notice = resolveEnvNotice(platform, env);
  const outcome = formatOutcomeFeedback(install.lastOutcome, env.standalone);

  if (platform === 'ios') {
    const step1 = resolveIosStep1(env);
    return {
      platform: 'ios',
      platformLabel: 'iOS（iPhone / iPad）',
      detectedMatch: env.os === 'ios',
      envBadge: notice.badge,
      envNotice: notice.text,
      envNoticeTone: notice.tone,
      oneTap: {
        visible: false,
        disabled: false,
        buttonLabel: '一鍵安裝',
        statusTone: outcome.tone,
        statusText: outcome.text,
      },
      steps: [
        step1,
        {
          index: 1,
          stepNumber: 2,
          title: '上滑選單點選「加入主畫面」',
          badge: '步驟 2 / 3',
          description: '將底部彈出的分享面板往上滑動，找到帶有「＋」圖示的「加入主畫面」選項並點擊。',
          hint: '若初次未看到，可繼續往下滑至選單下半部找到「加入主畫面」。',
          sceneId: 'ios-step-2',
        },
        {
          index: 2,
          stepNumber: 3,
          title: '點選「新增」並從桌面啟動',
          badge: '步驟 3 / 3',
          description: '確認「職業競技場」名稱與圖示後，點擊右上角「新增」；回到主畫面點選圖示即可以獨立全螢幕啟動。',
          hint: '從桌面圖示進入後會自動隱藏網址列，並自動收起標題頁安裝提示。',
          sceneId: 'ios-step-3',
        },
      ],
    };
  }

  // Android
  const showOneTapButton = install.promptAvailable || install.promptPending;
  const step1 = resolveAndroidStep1(env, install.promptAvailable);

  return {
    platform: 'android',
    platformLabel: 'Android',
    detectedMatch: env.os === 'android',
    envBadge: notice.badge,
    envNotice: notice.text,
    envNoticeTone: notice.tone,
    oneTap: {
      visible: showOneTapButton,
      disabled: install.promptPending,
      buttonLabel: install.promptPending ? '等待系統確認…' : '一鍵安裝至主畫面',
      statusTone: install.promptPending
        ? 'pending'
        : install.promptAvailable
          ? 'ready'
          : outcome.tone,
      statusText: install.promptPending
        ? '已開啟系統安裝視窗，請於對話框確認。'
        : install.promptAvailable
          ? '瀏覽器已就緒，可點擊「一鍵安裝」免開選單立即加入主畫面。'
          : outcome.text,
    },
    steps: [
      step1,
      {
        index: 1,
        stepNumber: 2,
        title: '點選「安裝應用程式」或「加到主畫面」',
        badge: '步驟 2 / 3',
        description: '在展開的選單清單中，點選「安裝應用程式」或「加到主畫面」選項。',
        hint: '不同 Android 瀏覽器文案可能略有差異，兩者皆會建立獨立全螢幕桌面圖示。',
        sceneId: 'android-step-2',
      },
      {
        index: 2,
        stepNumber: 3,
        title: '確認安裝並從桌面圖示啟動',
        badge: '步驟 3 / 3',
        description: '於彈出確認對話框點選「安裝」或「新增」，待圖示建立於桌面後點擊開啟即可進入全螢幕體驗。',
        hint: '下次直接從桌面圖示開啟將自動以橫向獨立視窗運行，不再顯示安裝提醒。',
        sceneId: 'android-step-3',
      },
    ],
  };
}

export function isGuideVariantInApp(variant: InstallGuideVariant): boolean {
  return variant === 'ios_in_app' || variant === 'android_in_app';
}
