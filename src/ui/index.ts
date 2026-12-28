/**
 * 遊戲 UI 總控制器（實作 src/game/contracts.ts 的 CreateGameUi）。
 *
 * 邊界規則：
 * - 不 import src/render/、src/audio/、src/game/、src/input/ 實作（僅 type-only 引用 contracts.ts）。
 * - UI 不自行切換主畫面，一律送出 UiIntent 等 game 呼叫 show(screen)。
 * - 戰鬥畫面（含暫停中）嚴禁攔截 Escape 或任何戰鬥鍵位。
 */

import '../styles/ui.css';
import type {
  Announcement,
  CreateGameUi,
  GameSettings,
  GameUi,
  HudModel,
  InputStatus,
  InstallUiState,
  LanLobbyModel,
  LanStatus,
  NormalizedRect,
  RenderNotice,
  ScreenModel,
  TouchUiBinding,
  UiIntent,
  ViewportBox,
} from '../game/contracts';
import type { FighterId, PlayerSlot } from '../types/combat';
import { button, clearElement, el } from './dom';
import { INITIAL_INSTALL_UI_STATE } from './installGuideModel';
import { createModalController, type GuideTabId } from './modals';
import { renderBattleHud, type BattleHudHandle } from './screens/battleHud';
import { renderCharacterSelectScreen, type CharacterSelectHandle } from './screens/characterSelect';
import { renderLanLobbyScreen, type LanLobbyHandle } from './screens/lanLobby';
import {
  renderLoadingScreen,
  renderModeSelectScreen,
  renderResultScreen,
  renderStageSelectScreen,
  renderTitleScreen,
  type InputAwareScreenHandle,
  type LoadingScreenHandle,
  type ResultScreenHandle,
  type StageSelectHandle,
  type TitleScreenHandle,
} from './screens/menuScreens';
import { createPortraitPrompt } from './screens/portraitPrompt';
import { createTouchControlsOverlay } from './screens/touchControls';
import {
  areNormalizedRectsEqual,
  computeShowroomViewportRect,
  formatRenderNotice,
  resolvePortraitPromptState,
  shouldShowTouchOverlay,
} from './touchModel';
import { installZoomGuard } from './zoomGuard';

const INITIAL_SETTINGS: GameSettings = {
  masterVolume: 0.8,
  muted: false,
  quality: 'medium',
  gamepadOrder: 'p1_first',
  touchControls: 'auto',
};

const INITIAL_INPUT_STATUS: InputStatus = {
  gamepads: [],
  players: [
    { controller: 'human', keyboardLayoutId: 'solo', gamepadIndex: null, label: '單人鍵盤' },
    { controller: 'ai', keyboardLayoutId: null, gamepadIndex: null, label: 'CPU' },
  ],
};

function createPortraitMediaQuery(): MediaQueryList | null {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(orientation: portrait)')
      : null;
  } catch {
    return null;
  }
}

function readIsPortrait(query: MediaQueryList | null): boolean {
  if (query) return query.matches;
  if (typeof window === 'undefined') return false;
  return window.innerHeight > window.innerWidth;
}

export const createGameUi: CreateGameUi = (container, handlers): GameUi => {
  const root = el('div', { className: 'ui-root' });
  const screenLayer = el('div', { className: 'ui-screen-layer' });
  const renderNoticeNode = el('div', {
    className: 'ui-render-notice is-hidden',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });
  const toastNode = el('div', { className: 'ui-toast is-hidden', attrs: { role: 'status' } });
  const errorOverlay = el('div', { className: 'ui-error-overlay is-hidden', attrs: { role: 'alert' } });

  const portraitMedia = createPortraitMediaQuery();

  let settings: GameSettings = { ...INITIAL_SETTINGS };
  let inputStatus: InputStatus = INITIAL_INPUT_STATUS;
  let installState: InstallUiState = INITIAL_INSTALL_UI_STATE;
  let lanStatus: LanStatus | null = null;
  let knownGamepadCount = 0;
  let currentScreen: ScreenModel | null = null;
  let inputAwareHandle: InputAwareScreenHandle | null = null;
  let titleHandle: TitleScreenHandle | null = null;
  let lanLobbyHandle: LanLobbyHandle | null = null;
  let battleHandle: BattleHudHandle | null = null;
  let selectHandle: CharacterSelectHandle | null = null;
  let stageHandle: StageSelectHandle | null = null;
  let loadingHandle: LoadingScreenHandle | null = null;
  let resultHandle: ResultScreenHandle | null = null;
  let touchBinding: TouchUiBinding | null = null;
  let battlePaused = false;
  let hudSpectating = false;
  let renderContextLost = false;
  let isPortrait = readIsPortrait(portraitMedia);
  let portraitDismissedForMenu = false;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let renderNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  let showroomObserver: ResizeObserver | null = null;
  let showroomMeasureRaf: number | null = null;
  let lastShowroomViewport: NormalizedRect | null = null;
  let disposed = false;

  const emit = (intent: UiIntent): void => {
    if (disposed) return;
    handlers.onIntent(intent);
  };

  const getHighlightedFighters = (): readonly FighterId[] => {
    if (!currentScreen) return [];
    if (currentScreen.id === 'battle') return currentScreen.fighters;
    if (currentScreen.id === 'stage_select') return currentScreen.fighters;
    if (currentScreen.id === 'character_select' && selectHandle) {
      return selectHandle.getHighlightedFighters();
    }
    if (currentScreen.id === 'result') {
      return currentScreen.summary.players.map((p) => p.fighterId);
    }
    return [];
  };

  const getLocalSlot = (): PlayerSlot => {
    if (currentScreen && 'localSlot' in currentScreen) {
      return currentScreen.localSlot;
    }
    return lanStatus?.localSlot ?? 0;
  };

  const modals = createModalController({
    emit,
    getSettings: () => settings,
    getInputStatus: () => inputStatus,
    getHighlightedFighters,
    isTouchActive: () => touchBinding?.active === true,
    getInstallState: () => installState,
    getLocalSlot,
  });

  const touchOverlay = createTouchControlsOverlay();

  const syncPortraitAndTouch = (): void => {
    const touchDevice = touchBinding?.touchDevice === true;
    const touchActive = touchBinding?.active === true;
    const portraitBlocked = touchDevice && isPortrait;

    root.classList.toggle('is-portrait', isPortrait);
    root.classList.toggle('is-touch-device', touchDevice);
    root.classList.toggle('is-touch-active', touchActive);

    const promptState = resolvePortraitPromptState({
      touchDevice,
      portrait: isPortrait,
      screen: currentScreen?.id ?? null,
      dismissedForMenu: portraitDismissedForMenu,
    });
    portraitPrompt.update(promptState);

    const showTouch = shouldShowTouchOverlay({
      active: touchActive,
      screen: currentScreen?.id ?? null,
      paused: battlePaused,
      portraitBlocked,
      contextLost: renderContextLost,
      spectating: hudSpectating,
    });
    touchOverlay.setVisible(showTouch);
    const showTargetCycle =
      showTouch && battleHandle !== null && battleHandle.getLayout() === 'crowd';
    touchOverlay.setTargetCycleVisible(showTargetCycle);
  };

  const portraitPrompt = createPortraitPrompt(() => {
    portraitDismissedForMenu = true;
    emit({ type: 'ui_sound', cue: 'confirm' });
    syncPortraitAndTouch();
  });

  root.append(
    screenLayer,
    touchOverlay.element,
    modals.element,
    portraitPrompt.element,
    renderNoticeNode,
    toastNode,
    errorOverlay,
  );
  container.appendChild(root);

  const showToast = (message: string): void => {
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastNode.textContent = message;
    toastNode.classList.remove('is-hidden');
    toastTimer = setTimeout(() => {
      toastNode.classList.add('is-hidden');
      toastTimer = null;
    }, 3200);
  };

  // ---------------------------------------------------------------------------
  // 選角 3D 展示台可見區量測（.ui-showroom-window → showroom_viewport）
  // ---------------------------------------------------------------------------

  const publishShowroomViewport = (rect: NormalizedRect | null): void => {
    if (areNormalizedRectsEqual(rect, lastShowroomViewport)) return;
    lastShowroomViewport = rect;
    emit({ type: 'showroom_viewport', rect });
  };

  const detachShowroomObserver = (): void => {
    if (showroomObserver) {
      showroomObserver.disconnect();
      showroomObserver = null;
    }
    if (showroomMeasureRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(showroomMeasureRaf);
      showroomMeasureRaf = null;
    }
  };

  const measureShowroomViewportNow = (): void => {
    if (disposed) return;
    if (currentScreen?.id !== 'character_select') {
      publishShowroomViewport(null);
      return;
    }
    const windowEl = screenLayer.querySelector<HTMLElement>('.ui-showroom-window');
    if (!windowEl) {
      publishShowroomViewport(null);
      return;
    }
    const stageHost =
      (typeof document !== 'undefined' ? document.getElementById('stage-host') : null) ?? container;
    const stageRect = stageHost.getBoundingClientRect();
    const windowRect = windowEl.getBoundingClientRect();
    const platesEl = windowEl.querySelector<HTMLElement>('.ui-showroom-plates');
    const platesRect = platesEl?.getBoundingClientRect();
    const topExclusion =
      platesRect && platesRect.height > 0 ? platesRect.bottom + 6 : undefined;
    const normalized = computeShowroomViewportRect(stageRect, windowRect, topExclusion);
    publishShowroomViewport(normalized);
  };

  const scheduleShowroomMeasure = (): void => {
    if (disposed || currentScreen?.id !== 'character_select') return;
    if (typeof requestAnimationFrame !== 'function') {
      measureShowroomViewportNow();
      return;
    }
    if (showroomMeasureRaf !== null) return;
    showroomMeasureRaf = requestAnimationFrame(() => {
      showroomMeasureRaf = null;
      measureShowroomViewportNow();
    });
  };

  const attachShowroomObserver = (): void => {
    detachShowroomObserver();
    if (currentScreen?.id !== 'character_select') {
      publishShowroomViewport(null);
      return;
    }
    const windowEl = screenLayer.querySelector<HTMLElement>('.ui-showroom-window');
    const stageHost =
      (typeof document !== 'undefined' ? document.getElementById('stage-host') : null) ?? container;
    if (typeof ResizeObserver !== 'undefined' && windowEl) {
      showroomObserver = new ResizeObserver(() => scheduleShowroomMeasure());
      showroomObserver.observe(windowEl);
      if (stageHost && stageHost !== windowEl) {
        showroomObserver.observe(stageHost);
      }
    }
    measureShowroomViewportNow();
    scheduleShowroomMeasure();
  };

  // ---------------------------------------------------------------------------
  // 視窗鍵盤、方向與防縮放監聽
  // ---------------------------------------------------------------------------

  const applyOrientationAndViewport = (nextPortrait: boolean, measureImmediate = false): void => {
    if (disposed) return;
    if (!nextPortrait && isPortrait) {
      // 切回橫向時自動重置選單略過旗標
      portraitDismissedForMenu = false;
    }
    isPortrait = nextPortrait;
    syncPortraitAndTouch();
    if (currentScreen?.id === 'character_select') {
      if (measureImmediate) measureShowroomViewportNow();
      scheduleShowroomMeasure();
    }
  };

  const handlePortraitMediaChange = (): void => {
    applyOrientationAndViewport(readIsPortrait(portraitMedia));
  };

  const handleWindowKeyDown = (event: KeyboardEvent): void => {
    if (disposed || !currentScreen) return;

    // 戰鬥畫面（含暫停中）嚴禁攔截 Escape 或戰鬥鍵位，完全交給 game 層處理
    if (currentScreen.id === 'battle') {
      return;
    }

    if (modals.isOpen()) {
      if (event.code === 'Escape') {
        event.preventDefault();
        if (event.repeat) return;
        emit({ type: 'ui_sound', cue: 'back' });
        modals.close();
      }
      return;
    }

    if (event.code === 'Escape') {
      if (event.repeat) {
        event.preventDefault();
        return;
      }
      if (currentScreen.id === 'lan_lobby' && lanLobbyHandle?.handleEscape()) {
        event.preventDefault();
        return;
      }
      if (currentScreen.id === 'character_select' && selectHandle?.handleEscape()) {
        event.preventDefault();
        return;
      }
      if (
        currentScreen.id === 'mode_select' ||
        currentScreen.id === 'lan_lobby' ||
        currentScreen.id === 'character_select' ||
        currentScreen.id === 'stage_select'
      ) {
        event.preventDefault();
        emit({ type: 'ui_sound', cue: 'back' });
        emit({ type: 'back' });
      }
      return;
    }

    if (currentScreen.id === 'character_select' && selectHandle) {
      if (selectHandle.handleKeyDown(event)) {
        event.preventDefault();
      }
      return;
    }

    if (currentScreen.id === 'stage_select' && stageHandle) {
      if (stageHandle.handleKeyDown(event)) {
        event.preventDefault();
      }
    }
  };

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', handleWindowKeyDown);
  }
  portraitMedia?.addEventListener?.('change', handlePortraitMediaChange);
  const removeZoomGuard = typeof document !== 'undefined' ? installZoomGuard(document) : null;

  const menuCtx = {
    emit,
    openSettings: () => modals.openSettings(),
    openGuide: (tab?: GuideTabId, fighter?: FighterId) => modals.openGuide(tab, fighter),
    getInputStatus: () => inputStatus,
    getInstallState: () => installState,
    getLanStatus: () => lanStatus,
    onLayoutChange: () => scheduleShowroomMeasure(),
  };

  const renderCurrentScreen = (screen: ScreenModel): void => {
    detachShowroomObserver();
    lanLobbyHandle?.dispose();
    clearElement(screenLayer);
    inputAwareHandle = null;
    titleHandle = null;
    lanLobbyHandle = null;
    battleHandle = null;
    selectHandle = null;
    stageHandle = null;
    loadingHandle = null;
    resultHandle = null;
    battlePaused = false;
    hudSpectating = screen.id === 'battle' && screen.room?.localSlot === null;
    modals.close();
    root.dataset.screen = screen.id;

    switch (screen.id) {
      case 'title':
        titleHandle = renderTitleScreen(menuCtx);
        inputAwareHandle = titleHandle;
        screenLayer.appendChild(titleHandle.element);
        break;
      case 'mode_select':
        inputAwareHandle = renderModeSelectScreen(menuCtx);
        screenLayer.appendChild(inputAwareHandle.element);
        break;
      case 'lan_lobby':
        lanLobbyHandle = renderLanLobbyScreen(menuCtx, screen.lobby);
        screenLayer.appendChild(lanLobbyHandle.element);
        break;
      case 'character_select':
        selectHandle = renderCharacterSelectScreen(menuCtx, screen);
        screenLayer.appendChild(selectHandle.element);
        break;
      case 'stage_select':
        stageHandle = renderStageSelectScreen(menuCtx, screen);
        screenLayer.appendChild(stageHandle.element);
        break;
      case 'loading':
        loadingHandle = renderLoadingScreen(screen.label);
        screenLayer.appendChild(loadingHandle.element);
        break;
      case 'battle':
        battleHandle = renderBattleHud(menuCtx, screen);
        hudSpectating = battleHandle.getLayout() === 'spectator';
        screenLayer.appendChild(battleHandle.element);
        break;
      case 'result':
        resultHandle = renderResultScreen(menuCtx, screen.summary, screen.localSlot, screen.room);
        screenLayer.appendChild(resultHandle.element);
        break;
    }

    if (screen.id === 'character_select') {
      attachShowroomObserver();
    } else {
      publishShowroomViewport(null);
    }
    syncPortraitAndTouch();
  };

  syncPortraitAndTouch();

  return {
    root,
    show(screen) {
      if (disposed) return;
      currentScreen = screen;
      renderCurrentScreen(screen);
    },
    updateHud(hud: HudModel) {
      if (disposed || !battleHandle) return;
      const prevLayout = battleHandle.getLayout();
      const localMeterFull = battleHandle.update(hud);
      const nextLayout = battleHandle.getLayout();
      const nextSpectating = nextLayout === 'spectator';
      if (nextSpectating !== hudSpectating || nextLayout !== prevLayout) {
        hudSpectating = nextSpectating;
        syncPortraitAndTouch();
      }
      touchOverlay.sync(localMeterFull);
    },
    announce(announcement: Announcement) {
      if (disposed || !battleHandle) return;
      battleHandle.announce(announcement);
    },
    setPaused(paused: boolean) {
      if (disposed || !battleHandle) return;
      battlePaused = paused;
      if (!paused) {
        modals.close();
      }
      battleHandle.setPaused(paused);
      syncPortraitAndTouch();
    },
    setLoading(progress: number, label?: string) {
      if (disposed || !loadingHandle) return;
      loadingHandle.setProgress(progress, label);
    },
    setSettings(next: Readonly<GameSettings>) {
      if (disposed) return;
      settings = { ...next };
      modals.syncSettings(settings);
    },
    setInputStatus(status: InputStatus) {
      if (disposed) return;
      const prevCount = knownGamepadCount;
      const nextCount = status.gamepads.length;
      inputStatus = status;
      knownGamepadCount = nextCount;

      if (nextCount > prevCount) {
        const latest = status.gamepads[nextCount - 1];
        showToast(`遊戲手把已連線：${latest ? latest.id : `手把 #${nextCount}`}`);
      } else if (nextCount < prevCount) {
        showToast(
          touchBinding?.active
            ? '遊戲手把已中斷連線，可繼續以觸控或鍵盤操作'
            : '遊戲手把已中斷連線，已自動維持鍵盤操作',
        );
      }

      modals.syncInputStatus(status);
      battleHandle?.syncInputStatus(status);
      inputAwareHandle?.syncInputStatus(status);
    },
    setTouchControls(binding: TouchUiBinding) {
      if (disposed) return;
      touchBinding = binding;
      touchOverlay.setBinding(binding);
      modals.syncTouchState();
      syncPortraitAndTouch();
    },
    setRenderNotice(notice: RenderNotice) {
      if (disposed) return;
      if (renderNoticeTimer !== null) {
        clearTimeout(renderNoticeTimer);
        renderNoticeTimer = null;
      }
      renderContextLost = notice === 'context_lost';
      const view = formatRenderNotice(notice);
      if (!view) {
        renderNoticeNode.classList.add('is-hidden');
        clearElement(renderNoticeNode);
      } else {
        clearElement(renderNoticeNode);
        renderNoticeNode.dataset.tone = view.tone;
        renderNoticeNode.append(
          el('strong', { className: 'ui-render-notice-title', text: view.title }),
          el('span', { className: 'ui-render-notice-detail', text: view.detail }),
        );
        renderNoticeNode.classList.remove('is-hidden');
        if (view.autoHideMs !== null) {
          renderNoticeTimer = setTimeout(() => {
            renderNoticeNode.classList.add('is-hidden');
            renderNoticeTimer = null;
          }, view.autoHideMs);
        }
      }
      syncPortraitAndTouch();
    },
    syncViewport(box: ViewportBox) {
      if (disposed) return;
      applyOrientationAndViewport(!box.landscape, true);
    },
    setInstallState(next: InstallUiState) {
      if (disposed) return;
      installState = next;
      if (currentScreen?.id === 'title') {
        titleHandle?.syncInstallState(next);
      }
      modals.syncInstallState(next);
    },
    setLanStatus(next: LanStatus | null) {
      if (disposed) return;
      lanStatus = next;
      lanLobbyHandle?.syncLanStatus(next);
      selectHandle?.syncLanStatus(next);
      stageHandle?.syncLanStatus(next);
      battleHandle?.syncLanStatus(next);
      resultHandle?.syncLanStatus(next);
    },
    updateLanLobby(lobby: LanLobbyModel) {
      if (disposed) return;
      lanLobbyHandle?.update(lobby);
    },
    showError(message: string) {
      if (disposed) return;
      modals.close();
      clearElement(errorOverlay);
      errorOverlay.appendChild(
        el('div', {
          className: 'ui-error-card',
          children: [
            el('div', { className: 'ui-kicker', text: 'SYSTEM NOTICE' }),
            el('h2', { text: '無法繼續載入畫面' }),
            el('p', { text: message }),
            button('返回標題畫面', 'ui-btn ui-btn-primary', () => {
              errorOverlay.classList.add('is-hidden');
              emit({ type: 'ui_sound', cue: 'back' });
              emit({ type: 'to_title' });
            }),
          ],
        }),
      );
      errorOverlay.classList.remove('is-hidden');
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      detachShowroomObserver();
      removeZoomGuard?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', handleWindowKeyDown);
      }
      portraitMedia?.removeEventListener?.('change', handlePortraitMediaChange);
      if (toastTimer !== null) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      if (renderNoticeTimer !== null) {
        clearTimeout(renderNoticeTimer);
        renderNoticeTimer = null;
      }
      modals.close();
      lanLobbyHandle?.dispose();
      touchOverlay.dispose();
      inputAwareHandle = null;
      titleHandle = null;
      lanLobbyHandle = null;
      battleHandle = null;
      selectHandle = null;
      stageHandle = null;
      loadingHandle = null;
      resultHandle = null;
      root.remove();
    },
  };
};

// 純邏輯匯出供測試與外部參考
export {
  buildControlBindingRows,
  buildFighterMoveRows,
  buildLoadingTips,
  formatCooldownSeconds,
  formatGamepadButton,
  formatKeyCode,
  formatKeyList,
  formatMoveListTabLabel,
  formatRoundEndReason,
  formatRoundTimer,
  formatTitleSubtitle,
  formatUltimateReadyLabel,
  getKeyHintForButton,
  LOADING_TIPS,
  STATUS_META,
  TOUCH_BUTTON_SHORT_LABELS,
} from './format';
export {
  buildMiniBarSnapshots,
  createActiveAnnouncement,
  createHudTracker,
  findNextTargetSlot,
  hudMarkerColor,
  resolveHudLayout,
  resolveSpectatorBarState,
  stepComboDisplay,
  stepDamageTrail,
  stepHudTracker,
  UI_FIGHTER_SLOT_COLORS,
  UI_TEAM_COLORS,
  updateDamageTrailForFighter,
} from './hudModel';
export {
  buildPreviewSelection,
  cancelSelectSlot,
  confirmSelectSlot,
  createCharacterSelectState,
  getConfirmedFighters,
  moveSelectCursor,
  moveSelectCursorInGrid,
  pickRandomFighter,
  pickRandomStage,
  pickSelectFighter,
  stepGridIndex,
  stepStageSelection,
} from './selectState';
export {
  areNormalizedRectsEqual,
  buildTouchControlRows,
  computeShowroomViewportRect,
  computeStickKnobOffset,
  formatRenderNotice,
  formatTouchControlsSetting,
  getOrderedTouchButtons,
  resolvePortraitPromptState,
  shouldShowTouchOverlay,
  TOUCH_BUTTON_META,
} from './touchModel';
export {
  installZoomGuard,
  shouldPreventTouchZoom,
  ZOOM_GUARD_GESTURE_EVENTS,
  ZOOM_GUARD_TOUCH_EVENTS,
} from './zoomGuard';
export {
  createInstallGuideState,
  formatInAppBrowserName,
  getInstallGuidePlatformContent,
  INITIAL_INSTALL_ENVIRONMENT,
  INITIAL_INSTALL_UI_STATE,
  INSTALL_GUIDE_AUTO_ADVANCE_MS,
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
} from './installGuideModel';
export {
  BATTLE_FORMAT_OPTIONS,
  buildResultStandings,
  formatBattleFormatLabel,
  formatBattleSlotTag,
  formatEliminationReason,
  formatLanBadge,
  formatLanPausedBy,
  formatLanVoteSummary,
  formatLanWaitText,
  formatLineupIssue,
  formatQrScanState,
  formatRematchChoice,
  formatRoomPausedBy,
  formatRoomSyncModeLabel,
  formatSeatNotice,
  formatSeatStateLabel,
  formatTeamAttr,
  formatTeamLabel,
  LAN_TROUBLESHOOT_TIPS,
  resolveLanFailureTitle,
  resolveLanLobbyView,
  resolveRoomSelectRoster,
  resolveSeatViewModel,
} from './lanModel';
