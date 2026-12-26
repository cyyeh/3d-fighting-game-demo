/**
 * 遊戲應用程式：串接 UI、渲染器、展示台、BattleSession、音效與輸入，執行 rAF 主迴圈。
 * 流程轉移規則在 flow.ts（純邏輯），本檔只依前後狀態差異執行副作用與資源生命週期。
 */

import { createCombatSimulation, createMatchConfig } from '../core/index';
import { createInputProvider } from '../input/index';
import type { InputEnv } from '../input/index';
import { createPveController } from '../ai/index';
import { loadCharacterRig, preloadCharacterAssets, releaseCharacterCache } from '../assets/characters/index';
import { createStageScene } from '../stages/index';
import { createBattleView, createGameRenderer, createShowroomView } from '../render/index';
import { shadowMapSizeForQuality } from '../render/renderer';
import { createAudioSystem } from '../audio/index';
import { createGameUi } from '../ui/index';
import { FIGHTER_IDS, type DeepReadonly, type FighterId, type FighterState, type StageId } from '../types/combat';
import type {
  CreateAudioSystem,
  CreateBattleView,
  CreateGameRenderer,
  CreateGameUi,
  CreateShowroomView,
  FighterPreview,
  GameRenderer,
  GameSettings,
  ShowroomView,
  UiIntent,
} from './contracts';
import {
  INITIAL_FLOW,
  isBattleScreen,
  reduceFlow,
  screenModelFor,
  usesShowroom,
  type FlowEvent,
  type FlowState,
} from './flow';
import {
  combineProviders,
  createPadPauseWatcher,
  defaultInputConfig,
  describeInputStatus,
  listConnectedGamepads,
  planInputs,
  type SlotInput,
  type SlotInputPlan,
} from './input';
import { clampFrameSeconds } from './loop';
import { isAbortError, loadBattleSession, variantsFor, type BattleSession, type BattleSessionDeps } from './session';
import { loadSettings, sanitizeSettings, saveSettings, type SettingsStorage } from './settings';
import { announcementsFor, buildMatchSummary, createMatchStats, recordStats } from './summary';

// 編譯期確認各模組實作符合 contracts.ts。
const makeRenderer: CreateGameRenderer = createGameRenderer;
const makeBattleView: CreateBattleView = createBattleView;
const makeShowroom: CreateShowroomView = createShowroomView;
const makeAudio: CreateAudioSystem = createAudioSystem;
const makeUi: CreateGameUi = createGameUi;

/** match_end 後停留多久（秒）再進結算畫面，讓勝利動作與 KO 演出播完。 */
export const RESULT_DELAY_SECONDS = 2.5;

export interface GameAppHosts {
  /** 放 canvas 的容器（全螢幕底層）。 */
  canvasHost: HTMLElement;
  /** 放 UI 的容器。 */
  uiHost: HTMLElement;
}

export interface GameDebugSnapshot {
  screen: FlowState['screen'];
  paused: boolean;
  mode: FlowState['mode'];
  fighters: FlowState['fighters'];
  stageId: StageId | null;
  phase: string | null;
  round: number | null;
  roundWins: readonly [number, number] | null;
  hp: readonly [number, number] | null;
  fps: number;
  /** 以下為驗收用延伸欄位（唯讀，皆為複本）。 */
  tick: number | null;
  timeScale: number | null;
  timerFrames: number | null;
  fighterDetail: readonly [GameDebugFighter, GameDebugFighter] | null;
  /** 最近一次 renderer.render() 的 three.js 統計（renderer.info）。 */
  render: GameDebugRenderInfo | null;
}

export interface GameDebugFighter {
  x: number;
  y: number;
  z: number;
  action: string;
  meter: number;
  guard: number;
  invulnerableFrames: number;
  comboHits: number;
}

export interface GameDebugRenderInfo {
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
  pixelRatio: number;
  shadowMapSize: number;
}

export interface GameApp {
  /** 唯讀狀態快照（供下游 e2e 驗收與除錯）。 */
  snapshot(): GameDebugSnapshot;
  dispose(): void;
}

function safeStorage(): SettingsStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readGamepads(): (Gamepad | null)[] {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return [];
  try {
    return Array.from(navigator.getGamepads());
  } catch {
    return [];
  }
}

function randomSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}

function debugFighter(fighter: DeepReadonly<FighterState>): GameDebugFighter {
  return {
    x: fighter.position.x,
    y: fighter.position.y,
    z: fighter.position.z,
    action: fighter.action.state,
    meter: fighter.meter,
    guard: fighter.guard,
    invulnerableFrames: fighter.invulnerableFrames,
    comboHits: fighter.combo.hits,
  };
}

function debugRenderInfo(gameRenderer: GameRenderer, quality: GameSettings['quality']): GameDebugRenderInfo {
  const { info } = gameRenderer.renderer;
  return {
    calls: info.render.calls,
    triangles: info.render.triangles,
    geometries: info.memory.geometries,
    textures: info.memory.textures,
    programs: info.programs?.length ?? 0,
    pixelRatio: gameRenderer.renderer.getPixelRatio(),
    shadowMapSize: shadowMapSizeForQuality(quality),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function startGameApp(hosts: GameAppHosts): GameApp {
  const storage = safeStorage();
  let settings: GameSettings = loadSettings(storage);
  let flow: FlowState = INITIAL_FLOW;
  let gameRenderer: GameRenderer | null = null;
  let showroom: ShowroomView | null = null;
  let session: BattleSession | null = null;
  let loadAbort: AbortController | null = null;
  let stats = createMatchStats();
  let matchEndSeconds = 0;
  let audioTimeScale = 1;
  let pendingPreview: readonly [FighterPreview | null, FighterPreview | null] | null = null;
  let releasePreload: (() => void) | null = null;
  let preloadToken = 0;
  let padSignature = '';
  let connectedPads: { index: number; id: string }[] = [];
  let fps = 60;
  let frameFailed = false;
  let disposed = false;

  const inputConfig = defaultInputConfig();
  const inputEnv: InputEnv = { target: window, getGamepads: readGamepads, document };
  const createSlotInput = (plan: SlotInputPlan): SlotInput => {
    const providers = [];
    if (plan.keyboard) providers.push(createInputProvider({ kind: 'keyboard', layoutId: plan.keyboard }, inputConfig, inputEnv));
    for (const gamepadIndex of plan.gamepads) {
      providers.push(createInputProvider({ kind: 'gamepad', gamepadIndex }, inputConfig, inputEnv));
    }
    return combineProviders(providers);
  };
  const sessionDeps: BattleSessionDeps = {
    loadCharacterRig,
    createStageScene,
    createBattleView: makeBattleView,
    createCombatSimulation,
    createPveController,
    createSlotInput,
  };

  const audio = makeAudio({ masterVolume: settings.masterVolume, muted: settings.muted });
  const ui = makeUi(hosts.uiHost, { onIntent: (intent) => handleIntent(intent) });
  ui.setSettings(settings);

  try {
    gameRenderer = makeRenderer(hosts.canvasHost, { quality: settings.quality });
  } catch (error) {
    ui.showError(errorMessage(error));
  }

  // ---------------------------------------------------------------------------
  // 輸入狀態與手把
  // ---------------------------------------------------------------------------

  const pushInputStatus = (): void => {
    const plans = planInputs(flow.mode, settings.gamepadOrder);
    ui.setInputStatus(describeInputStatus(plans, connectedPads, flow.mode === 'pve' ? flow.aiDifficulty : null));
  };

  const pauseWatcher = createPadPauseWatcher();
  const canTogglePause = (): boolean => flow.screen === 'battle' && !!session && session.state.phase !== 'match_end';

  const pollGamepads = (): void => {
    const pads = readGamepads();
    connectedPads = listConnectedGamepads(pads);
    const signature = connectedPads.map((pad) => `${pad.index}:${pad.id}`).join('|');
    if (signature !== padSignature) {
      padSignature = signature;
      pushInputStatus();
    }
    if (pauseWatcher.poll(pads) && canTogglePause()) dispatch({ type: 'toggle_pause' });
  };

  // ---------------------------------------------------------------------------
  // 展示台與預載
  // ---------------------------------------------------------------------------

  const previewFromFlow = (): readonly [FighterPreview | null, FighterPreview | null] => {
    const [a, b] = flow.fighters;
    const variants = a && b ? variantsFor([a, b]) : (['primary', 'primary'] as const);
    return [
      a ? { fighterId: a, variant: variants[0], pose: 'idle' } : null,
      b ? { fighterId: b, variant: variants[1], pose: 'idle' } : null,
    ];
  };

  const ensureShowroom = (): void => {
    if (showroom || !gameRenderer) return;
    showroom = makeShowroom({ gameRenderer, quality: settings.quality });
    showroom.setFighters(pendingPreview ?? previewFromFlow());
  };

  const disposeShowroom = (): void => {
    showroom?.dispose();
    showroom = null;
    pendingPreview = null;
  };

  const startPreload = (): void => {
    if (releasePreload) return;
    const token = ++preloadToken;
    preloadCharacterAssets(FIGHTER_IDS)
      .then((release) => {
        if (token !== preloadToken || disposed) release();
        else releasePreload = release;
      })
      .catch((error: unknown) => {
        console.warn('[game] 角色預載失敗（進入對戰時會重新載入）', error);
      });
  };

  const stopPreload = (): void => {
    preloadToken += 1;
    releasePreload?.();
    releasePreload = null;
  };

  // ---------------------------------------------------------------------------
  // BattleSession 生命週期
  // ---------------------------------------------------------------------------

  const disposeSession = (): void => {
    loadAbort?.abort();
    loadAbort = null;
    if (session) {
      session.dispose();
      session = null;
      audio.setAmbience(null);
    }
    if (audioTimeScale !== 1) {
      audioTimeScale = 1;
      audio.setTimeScale(1);
    }
    matchEndSeconds = 0;
  };

  const startLoading = (): void => {
    disposeSession();
    const [a, b] = flow.fighters;
    const stageId = flow.stageId;
    if (!gameRenderer || !a || !b || !stageId) {
      dispatch({ type: 'battle_load_failed' });
      ui.showError(
        gameRenderer
          ? '對戰設定不完整，請重新選擇角色與場地。'
          : '此瀏覽器無法建立 WebGL 環境，無法開始對戰。請改用支援 WebGL 2 的桌機瀏覽器。',
      );
      return;
    }
    const fighters: readonly [FighterId, FighterId] = [a, b];
    const controller = new AbortController();
    loadAbort = controller;
    const config = createMatchConfig({
      mode: flow.mode,
      aiDifficulty: flow.mode === 'pve' ? flow.aiDifficulty : null,
      fighters,
      stageId,
      seed: randomSeed(),
    });
    ui.setLoading(0, '載入場地與角色中…');
    loadBattleSession({
      config,
      quality: settings.quality,
      gameRenderer,
      plans: planInputs(flow.mode, settings.gamepadOrder),
      deps: sessionDeps,
      signal: controller.signal,
      onProgress: (progress) => {
        if (loadAbort === controller) ui.setLoading(progress);
      },
    })
      .then((loaded) => {
        if (loadAbort !== controller || controller.signal.aborted || disposed) {
          loaded.dispose();
          return;
        }
        loadAbort = null;
        session = loaded;
        stats = createMatchStats();
        matchEndSeconds = 0;
        audio.setAmbience(config.stageId);
        dispatch({ type: 'battle_loaded' });
      })
      .catch((error: unknown) => {
        if (isAbortError(error) || loadAbort !== controller) return;
        loadAbort = null;
        console.warn('[game] 對戰素材載入失敗', error);
        dispatch({ type: 'battle_load_failed' });
        ui.showError('場地或角色素材載入失敗，請重新選擇場地再試一次。');
      });
  };

  // ---------------------------------------------------------------------------
  // 流程
  // ---------------------------------------------------------------------------

  const showScreen = (state: FlowState): void => {
    if (state.screen === 'result') {
      if (session) ui.show({ id: 'result', summary: buildMatchSummary(session.state, stats) });
      return;
    }
    const model = screenModelFor(state);
    if (model) ui.show(model);
  };

  function applyTransition(prev: FlowState, next: FlowState, event: FlowEvent): void {
    // 1. 釋放不再需要的資源
    if (!isBattleScreen(next.screen)) disposeSession();
    if (!usesShowroom(next.screen)) disposeShowroom();
    if (next.screen === 'title') stopPreload();

    // 2. 暫停狀態
    if (next.paused !== prev.paused) {
      ui.setPaused(next.paused);
      audio.setPaused(next.paused);
      if (event.type === 'toggle_pause') audio.playUi(next.paused ? 'pause' : 'resume');
    }

    // 3. 展示台必須在 ui.show() 之前建立：選角畫面在 show() 內會同步送出 preview_fighters。
    if (usesShowroom(next.screen)) {
      if (next.screen === 'stage_select' && prev.screen !== 'stage_select') pendingPreview = previewFromFlow();
      if (showroom && pendingPreview) showroom.setFighters(pendingPreview);
      ensureShowroom();
    }

    // 4. 畫面
    const rematched = next.rematchId !== prev.rematchId;
    if (next.screen !== prev.screen || rematched) showScreen(next);
    if (next.mode !== prev.mode || next.aiDifficulty !== prev.aiDifficulty || next.screen === 'battle') pushInputStatus();

    // 5. 建立新資源
    if (next.screen === 'character_select') startPreload();
    if (next.battleId !== prev.battleId) startLoading();
    if (rematched && session) {
      session.rematch(randomSeed());
      stats = createMatchStats();
      matchEndSeconds = 0;
    }
  }

  function dispatch(event: FlowEvent): void {
    if (disposed) return;
    const prev = flow;
    const next = reduceFlow(prev, event);
    if (next === prev) return;
    flow = next;
    applyTransition(prev, next, event);
  }

  function handleIntent(intent: UiIntent): void {
    if (disposed) return;
    audio.unlock();
    switch (intent.type) {
      case 'ui_sound':
        audio.playUi(intent.cue);
        return;
      case 'preview_fighters':
        pendingPreview = intent.selection;
        showroom?.setFighters(intent.selection);
        return;
      case 'update_settings': {
        const previous = settings;
        settings = sanitizeSettings({ ...settings, ...intent.settings });
        saveSettings(storage, settings);
        audio.setSettings({ masterVolume: settings.masterVolume, muted: settings.muted });
        if (settings.quality !== previous.quality) gameRenderer?.setQuality(settings.quality);
        ui.setSettings(settings);
        // 手把指派只影響輸入狀態；其他設定不重推，避免 UI 無謂重繪。
        if (settings.gamepadOrder !== previous.gamepadOrder) pushInputStatus();
        return;
      }
      case 'pause':
        // 與 Esc／手把 Start 同一規則：match_end 演出期間不可暫停，避免結算被卡住。
        if (canTogglePause()) dispatch(intent);
        return;
      default:
        dispatch(intent);
    }
  }

  // ---------------------------------------------------------------------------
  // 視窗事件
  // ---------------------------------------------------------------------------

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.code !== 'Escape' || event.repeat || flow.screen !== 'battle') return;
    event.preventDefault();
    if (canTogglePause()) dispatch({ type: 'toggle_pause' });
  };
  const onGesture = (): void => audio.unlock();
  const onVisibility = (): void => {
    if (document.hidden && flow.screen === 'battle' && !flow.paused && canTogglePause()) dispatch({ type: 'pause' });
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('pointerdown', onGesture, { capture: true });
  window.addEventListener('keydown', onGesture, { capture: true });
  document.addEventListener('visibilitychange', onVisibility);

  // ---------------------------------------------------------------------------
  // 主迴圈
  // ---------------------------------------------------------------------------

  const failFrame = (error: unknown): void => {
    if (frameFailed) return;
    frameFailed = true;
    console.error('[game] 畫面更新失敗', error);
    dispatch({ type: 'to_title' });
    ui.showError(`畫面更新發生錯誤：${errorMessage(error)}`);
  };

  const renderFrame = (renderer: GameRenderer, dt: number): void => {
    switch (flow.screen) {
      case 'character_select':
      case 'stage_select':
        if (showroom) {
          showroom.update(dt);
          showroom.render();
        } else renderer.clear();
        return;
      case 'battle':
      case 'result': {
        const active = session;
        if (!active) {
          renderer.clear();
          return;
        }
        const paused = flow.paused;
        const events = active.frame(dt, paused);
        if (events.length > 0) {
          audio.handleEvents(events, active.state);
          recordStats(stats, events);
          if (flow.screen === 'battle') for (const announcement of announcementsFor(events, active.state)) ui.announce(announcement);
        }
        const timeScale = active.state.timeScale;
        if (timeScale !== audioTimeScale) {
          audioTimeScale = timeScale;
          audio.setTimeScale(timeScale);
        }
        active.render();
        if (flow.screen === 'battle') {
          ui.updateHud({ state: active.state, dt: paused ? 0 : dt, paused });
          if (!paused && active.state.phase === 'match_end') {
            matchEndSeconds += dt;
            if (matchEndSeconds >= RESULT_DELAY_SECONDS) dispatch({ type: 'match_finished' });
          }
        }
        return;
      }
      default:
        renderer.clear();
    }
  };

  let last = performance.now();
  let rafId = 0;
  const loop = (now: number): void => {
    if (disposed) return;
    rafId = requestAnimationFrame(loop);
    const dt = clampFrameSeconds((now - last) / 1000);
    last = now;
    if (dt > 0) fps = fps * 0.9 + (1 / dt) * 0.1;
    try {
      pollGamepads();
      if (gameRenderer) renderFrame(gameRenderer, dt);
      frameFailed = false;
    } catch (error) {
      failFrame(error);
    }
  };

  ui.show({ id: 'title' });
  pushInputStatus();
  rafId = requestAnimationFrame(loop);

  return {
    snapshot() {
      const state = session?.state ?? null;
      return {
        screen: flow.screen,
        paused: flow.paused,
        mode: flow.mode,
        fighters: flow.fighters,
        stageId: flow.stageId,
        phase: state?.phase ?? null,
        round: state?.round ?? null,
        roundWins: state ? [state.roundWins[0], state.roundWins[1]] : null,
        hp: state ? [state.fighters[0].hp, state.fighters[1].hp] : null,
        fps: Math.round(fps),
        tick: state?.tick ?? null,
        timeScale: state?.timeScale ?? null,
        timerFrames: state?.roundTimerFrames ?? null,
        fighterDetail: state ? [debugFighter(state.fighters[0]), debugFighter(state.fighters[1])] : null,
        render: gameRenderer ? debugRenderInfo(gameRenderer, settings.quality) : null,
      };
    },
    dispose() {
      if (disposed) return;
      disposeSession();
      disposeShowroom();
      stopPreload();
      disposed = true;
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onGesture, { capture: true });
      window.removeEventListener('keydown', onGesture, { capture: true });
      document.removeEventListener('visibilitychange', onVisibility);
      releaseCharacterCache();
      ui.dispose();
      audio.dispose();
      gameRenderer?.dispose();
      gameRenderer = null;
    },
  };
}
