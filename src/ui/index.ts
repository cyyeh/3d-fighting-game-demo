/**
 * 遊戲 UI 總控制器（實作 src/game/contracts.ts 的 CreateGameUi）。
 *
 * 邊界規則：
 * - 不 import src/render/、src/audio/、src/game/ 實作（僅 type-only 引用 contracts.ts）。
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
  ScreenModel,
  UiIntent,
} from '../game/contracts';
import type { FighterId } from '../types/combat';
import { button, clearElement, el } from './dom';
import { createModalController } from './modals';
import { renderBattleHud, type BattleHudHandle } from './screens/battleHud';
import { renderCharacterSelectScreen, type CharacterSelectHandle } from './screens/characterSelect';
import {
  renderLoadingScreen,
  renderModeSelectScreen,
  renderResultScreen,
  renderStageSelectScreen,
  renderTitleScreen,
  type InputAwareScreenHandle,
  type LoadingScreenHandle,
  type StageSelectHandle,
} from './screens/menuScreens';

const INITIAL_SETTINGS: GameSettings = {
  masterVolume: 0.8,
  muted: false,
  quality: 'medium',
  gamepadOrder: 'p1_first',
};

const INITIAL_INPUT_STATUS: InputStatus = {
  gamepads: [],
  players: [
    { controller: 'human', keyboardLayoutId: 'solo', gamepadIndex: null, label: '單人鍵盤' },
    { controller: 'ai', keyboardLayoutId: null, gamepadIndex: null, label: 'CPU' },
  ],
};

export const createGameUi: CreateGameUi = (container, handlers): GameUi => {
  const root = el('div', { className: 'ui-root' });
  const screenLayer = el('div', { className: 'ui-screen-layer' });
  const toastNode = el('div', { className: 'ui-toast is-hidden', attrs: { role: 'status' } });
  const errorOverlay = el('div', { className: 'ui-error-overlay is-hidden', attrs: { role: 'alert' } });

  let settings: GameSettings = { ...INITIAL_SETTINGS };
  let inputStatus: InputStatus = INITIAL_INPUT_STATUS;
  let knownGamepadCount = 0;
  let currentScreen: ScreenModel | null = null;
  let inputAwareHandle: InputAwareScreenHandle | null = null;
  let battleHandle: BattleHudHandle | null = null;
  let selectHandle: CharacterSelectHandle | null = null;
  let stageHandle: StageSelectHandle | null = null;
  let loadingHandle: LoadingScreenHandle | null = null;
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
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
      return [currentScreen.summary.players[0].fighterId, currentScreen.summary.players[1].fighterId];
    }
    return [];
  };

  const modals = createModalController({
    emit,
    getSettings: () => settings,
    getInputStatus: () => inputStatus,
    getHighlightedFighters,
  });

  root.append(screenLayer, modals.element, toastNode, errorOverlay);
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
      if (currentScreen.id === 'character_select' && selectHandle?.handleEscape()) {
        event.preventDefault();
        return;
      }
      if (
        currentScreen.id === 'mode_select' ||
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

  const menuCtx = {
    emit,
    openSettings: () => modals.openSettings(),
    openGuide: (tab?: 'controls' | 'moves' | 'rules', fighter?: FighterId) =>
      modals.openGuide(tab, fighter),
    getInputStatus: () => inputStatus,
  };

  const renderCurrentScreen = (screen: ScreenModel): void => {
    clearElement(screenLayer);
    inputAwareHandle = null;
    battleHandle = null;
    selectHandle = null;
    stageHandle = null;
    loadingHandle = null;
    modals.close();
    root.dataset.screen = screen.id;

    switch (screen.id) {
      case 'title':
        inputAwareHandle = renderTitleScreen(menuCtx);
        screenLayer.appendChild(inputAwareHandle.element);
        break;
      case 'mode_select':
        inputAwareHandle = renderModeSelectScreen(menuCtx);
        screenLayer.appendChild(inputAwareHandle.element);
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
        screenLayer.appendChild(battleHandle.element);
        break;
      case 'result':
        screenLayer.appendChild(renderResultScreen(menuCtx, screen.summary));
        break;
    }
  };

  return {
    root,
    show(screen) {
      if (disposed) return;
      currentScreen = screen;
      renderCurrentScreen(screen);
    },
    updateHud(hud: HudModel) {
      if (disposed || !battleHandle) return;
      battleHandle.update(hud);
    },
    announce(announcement: Announcement) {
      if (disposed || !battleHandle) return;
      battleHandle.announce(announcement);
    },
    setPaused(paused: boolean) {
      if (disposed || !battleHandle) return;
      if (!paused) {
        modals.close();
      }
      battleHandle.setPaused(paused);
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
        showToast('遊戲手把已中斷連線，已自動維持鍵盤操作');
      }

      modals.syncInputStatus(status);
      battleHandle?.syncInputStatus(status);
      inputAwareHandle?.syncInputStatus(status);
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
      if (typeof window !== 'undefined') {
        window.removeEventListener('keydown', handleWindowKeyDown);
      }
      if (toastTimer !== null) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      inputAwareHandle = null;
      battleHandle = null;
      selectHandle = null;
      stageHandle = null;
      loadingHandle = null;
      root.remove();
    },
  };
};

// 純邏輯匯出供測試與外部參考
export {
  buildControlBindingRows,
  buildFighterMoveRows,
  formatCooldownSeconds,
  formatGamepadButton,
  formatKeyCode,
  formatKeyList,
  formatRoundEndReason,
  formatRoundTimer,
  getKeyHintForButton,
} from './format';
export {
  createActiveAnnouncement,
  createHudTracker,
  stepComboDisplay,
  stepDamageTrail,
  stepHudTracker,
  updateDamageTrailForFighter,
} from './hudModel';
export {
  buildPreviewSelection,
  cancelSelectSlot,
  confirmSelectSlot,
  createCharacterSelectState,
  getConfirmedFighters,
  moveSelectCursor,
  pickRandomFighter,
  pickSelectFighter,
} from './selectState';
