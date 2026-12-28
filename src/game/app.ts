/**
 * 遊戲應用程式：串接 UI、渲染器、展示台、BattleSession、音效與輸入，執行 rAF 主迴圈。
 * 流程轉移規則在 flow.ts（純邏輯），本檔只依前後狀態差異執行副作用與資源生命週期。
 */

import { createCombatSimulation, createMatchConfig } from '../core/index';
import { createInputProvider, createTouchController } from '../input/index';
import type { InputEnv } from '../input/index';
import { createPveController } from '../ai/index';
import { loadCharacterRig, preloadCharacterAssets, releaseCharacterCache } from '../assets/characters/index';
import { createStageScene } from '../stages/index';
import { createBattleView, createGameRenderer, createShowroomView } from '../render/index';
import { projectPointToCss } from '../render/battleView';
import { WEBGL_UNAVAILABLE_MESSAGE, shadowMapSizeForQuality } from '../render/renderer';
import { createViewportWatcher, viewportCssVars } from '../render/viewport';
import { AUDIO_UNLOCK_EVENTS, createAudioSystem } from '../audio/index';
import { createGameUi } from '../ui/index';
import { FIGHTER_IDS, type DeepReadonly, type FighterId, type MultiFighterState, type FighterSlot, type BattleFormat, type TeamId, type EliminationReason, type StageId } from '../types/combat';
import { INPUT_BUTTONS, type InputButton } from '../types/input';
import type {
  BattleCameraStatus,
  BattlePerfSnapshot,
  CreateAudioSystem,
  CreateBattleView,
  CreateGameRenderer,
  CreateGameUi,
  CreateShowroomView,
  DeviceProfile,
  FighterPreview,
  GameRenderer,
  GameSettings,
  InstallDebugSnapshot,
  InstallEnvironment,
  InstallUiState,
  LanDebugSnapshot,
  NormalizedRect,
  ShowroomView,
  UiIntent,
  ViewportBox,
} from './contracts';
import {
  STANDALONE_MEDIA_QUERY,
  detectDeviceProfile,
  detectInstallEnvironment,
  isTouchLive,
  readDeviceProbe,
  readInstallProbe,
  resolveTouchActive,
  shouldAutoPause,
} from './device';
import {
  buildInstallUiState,
  createInstallPromptController,
  createManifestLinker,
  installDebugSnapshot,
  loadInstallHintDismissed,
  loadInstalledRecord,
  saveInstallHintDismissed,
  saveInstalledRecord,
  type InstallPromptState,
  type ManifestLinker,
} from './install';
import {
  INITIAL_FLOW,
  isBattleScreen,
  isLanRoom,
  reduceFlow,
  screenModelFor,
  usesShowroom,
  type FlowEvent,
  type FlowState,
} from './flow';
import {
  combineProviders,
  createPadPauseWatcher,
  createTargetSelection,
  defaultInputConfig,
  describeInputStatus,
  listConnectedGamepads,
  planInputs,
  planRoomInput,
  planSources,
  type SlotInput,
  type SlotInputPlan,
} from './input';
import { createLanController, type LanController } from './lan';
import { clampFrameSeconds } from './loop';
import { isAbortError, loadBattleSession, variantsFor, type BattleSession, type BattleSessionDeps } from './session';
import { defaultSettingsFor, loadSettings, sanitizeSettings, saveSettings, type SettingsStorage } from './settings';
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
  /** 以下為行動版驗收用欄位。 */
  quality: GameSettings['quality'];
  device: DeviceProfile;
  touch: GameDebugTouch;
  /** WebGL context 遺失中。 */
  contextLost: boolean;
  /** AudioContext.state；沒有 Web Audio 時為 'unavailable'。 */
  audioState: string;
  /** 加入主畫面：OS／形態／瀏覽器情境／standalone、標題提示與一鍵安裝狀態（唯讀複本）。 */
  install: InstallDebugSnapshot;
  /** 區網對戰：連線、Lockstep 與暫停狀態（唯讀複本；非區網時 role 為 null、connectionState 為 'idle'）。 */
  lan: LanDebugSnapshot;
  crowd: BattlePerfSnapshot | null;
  camera: BattleCameraStatus | null;
  multi: GameDebugMulti | null;
}

export interface GameDebugMulti {
  fighterCount: number;
  format: BattleFormat;
  teams: readonly TeamId[] | null;
  localSlot: FighterSlot | null;
  hp: readonly number[];
  targetSlots: readonly (FighterSlot | null)[];
  eliminated: readonly (EliminationReason | null)[];
  placements: readonly number[] | null;
  winner: FighterSlot | null;
  winnerTeam: TeamId | null;
}

export interface GameDebugTouch {
  /** 觸控介面啟用（設定 on，或 auto 且為觸控裝置）。 */
  active: boolean;
  /** 控制器此刻接受輸入（對戰中、未暫停、非直向引導、WebGL 正常）。 */
  live: boolean;
  stick: { active: boolean; x: number; y: number };
  /** 目前按住的戰鬥鍵。 */
  held: InputButton[];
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
  /** 角色胸口（y + 1.15 m）投影至畫布 CSS 座標（供開局構圖與按鍵遮擋驗收）。 */
  chestScreen: { x: number; y: number; inFront: boolean } | null;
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

/** 區網房主分發的對局種子（uint32）。 */
function randomUint32(): number {
  return Math.floor(Math.random() * 0x100000000);
}

/**
 * 區網握手用的版本識別：本模組所在 chunk 的檔名（正式建置含內容雜湊；開發伺服器為原始檔名）。
 * 雙方載入的建置不同時 src/net 會回報 build_mismatch，避免不同版本的模擬互連後才 desync。
 */
function lanBuildId(): string {
  try {
    const name = new URL(import.meta.url).pathname.split('/').pop() ?? '';
    return name.slice(0, 64);
  } catch {
    return '';
  }
}

const DEBUG_CHEST_HEIGHT = 1.15;

function debugFighter(
  fighter: DeepReadonly<MultiFighterState>,
  view: BattleSession['view'] | null,
  canvas: HTMLCanvasElement | null,
): GameDebugFighter {
  const chestScreen =
    view && canvas
      ? projectPointToCss(
          view.camera,
          { x: fighter.position.x, y: fighter.position.y + DEBUG_CHEST_HEIGHT, z: fighter.position.z },
          canvas.clientWidth || 0,
          canvas.clientHeight || 0,
        )
      : null;
  return {
    x: fighter.position.x,
    y: fighter.position.y,
    z: fighter.position.z,
    action: fighter.action.state,
    meter: fighter.meter,
    guard: fighter.guard,
    invulnerableFrames: fighter.invulnerableFrames,
    comboHits: fighter.combo.hits,
    chestScreen,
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
    shadowMapSize: shadowMapSizeForQuality(quality, gameRenderer.mobile),
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function mediaQuery(query: string): MediaQueryList | null {
  try {
    return typeof window.matchMedia === 'function' ? window.matchMedia(query) : null;
  } catch {
    return null;
  }
}

/** 觸控裝置直向時顯示橫屏引導；沒有 matchMedia 的環境一律視為橫向。 */
function portraitQuery(): MediaQueryList | null {
  return mediaQuery('(orientation: portrait)');
}

export function startGameApp(hosts: GameAppHosts): GameApp {
  const storage = safeStorage();
  const device: DeviceProfile = detectDeviceProfile(readDeviceProbe());
  const settingDefaults = defaultSettingsFor(device);
  let settings: GameSettings = loadSettings(storage, settingDefaults);
  let flow: FlowState = INITIAL_FLOW;
  let gameRenderer: GameRenderer | null = null;
  let showroom: ShowroomView | null = null;
  let session: BattleSession | null = null;
  let loadAbort: AbortController | null = null;
  let stats = createMatchStats();
  let matchEndSeconds = 0;
  let audioTimeScale = 1;
  let pendingPreview: readonly [FighterPreview | null, FighterPreview | null] | null = null;
  let pendingViewport: NormalizedRect | null = null;
  let releasePreload: (() => void) | null = null;
  let preloadToken = 0;
  let padSignature = '';
  let connectedPads: { index: number; id: string }[] = [];
  let fps = 60;
  let frameFailed = false;
  let disposed = false;
  let viewportBox: ViewportBox | null = null;
  /** 最近一次 ui.show() 的畫面（updateLanLobby 只能在大廳畫面顯示中呼叫）。 */
  let shownScreen: FlowState['screen'] | null = null;

  const inputConfig = defaultInputConfig();
  // 觸控控制器全程一個：UI 覆層寫入、P1 的觸控 provider 讀取。先停用，由 syncTouch() 依畫面狀態開關。
  const touch = createTouchController({
    deadzone: inputConfig.touch?.deadzone,
    enabled: false,
    env: { target: window, document },
  });
  const inputEnv: InputEnv = { target: window, getGamepads: readGamepads, document, touch };
  const targetSelection = createTargetSelection();
  const createSlotInput = (plan: SlotInputPlan): SlotInput => {
    const inputs = combineProviders(planSources(plan).map((source) => createInputProvider(source, inputConfig, inputEnv)));
    return { poll: (tick) => targetSelection.apply(inputs.poll(tick)), dispose: () => inputs.dispose() };
  };
  const portraitMedia = portraitQuery();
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

  // ---------------------------------------------------------------------------
  // 區網對戰：LanPeer 與 Lockstep 只由 lan 控制器持有；本檔依它發出的流程事件載入／釋放資源
  // ---------------------------------------------------------------------------

  const lan: LanController = createLanController(
    {
      random: randomUint32,
      build: lanBuildId(),
      timers: {
        setTimeout: (callback, ms) => window.setTimeout(callback, ms),
        clearTimeout: (handle) => window.clearTimeout(handle as number),
      },
    },
    {
      getFlow: () => flow,
      dispatch: (event) => dispatch(event),
      onLobby: (lobby) => {
        if (!disposed && shownScreen === 'lan_lobby' && flow.screen === 'lan_lobby') ui.updateLanLobby(lobby);
      },
      onStatus: (status) => {
        if (disposed) return;
        ui.setLanStatus(status);
        // 本機已載入完成、還在等對手：沿用載入畫面顯示等待文字。
        if (status?.wait === 'loading' && flow.screen === 'loading') ui.setLoading(1, '等待參戰者載入完成…');
      },
      canPause: () => canTogglePause(),
    },
  );
  /** 區網房間內（已連線）：暫停、再戰與換頁都走 lan 控制器。 */
  const lanRoom = (): boolean => lan.connected && isLanRoom(flow);

  // ---------------------------------------------------------------------------
  // 加入主畫面：安裝環境、標題提示持久化關閉、beforeinstallprompt／appinstalled、display-mode 變化
  // ---------------------------------------------------------------------------

  let installEnv: InstallEnvironment = detectInstallEnvironment(readInstallProbe());
  let installHintDismissed = loadInstallHintDismissed(storage);
  const installUiState = (): InstallUiState =>
    buildInstallUiState(installEnv, installHintDismissed, installPrompt.state);
  const pushInstallState = (): void => {
    if (!disposed) ui.setInstallState(installUiState());
  };
  /** appinstalled 記錄跨工作階段保存；解除安裝後收到 beforeinstallprompt 會清除。 */
  let installedRecorded = loadInstalledRecord(storage);
  const onInstallPromptChange = (state: InstallPromptState): void => {
    const installed = state.lastOutcome === 'installed';
    if (installed !== installedRecorded) {
      installedRecorded = installed;
      saveInstalledRecord(storage, installed);
    }
    pushInstallState();
  };
  const installPrompt = createInstallPromptController(window, onInstallPromptChange, installedRecorded ? 'installed' : null);
  const standaloneMedia = mediaQuery(STANDALONE_MEDIA_QUERY);
  /** 從分頁切到獨立視窗（Android 安裝後在原分頁開啟 App）或反向時重新偵測。 */
  const refreshInstallEnvironment = (): void => {
    if (disposed) return;
    const next = detectInstallEnvironment(readInstallProbe());
    if (next.standalone === installEnv.standalone && next.browser === installEnv.browser && next.os === installEnv.os) return;
    installEnv = next;
    pushInstallState();
  };
  ui.setInstallState(installUiState());
  // manifest 連結依文件 CSP 決定（網頁預覽 CSP 無 manifest-src → 略過）；取不到回應時退避重試，恢復連線時再試。
  const manifestLinker: ManifestLinker | null =
    typeof fetch === 'function' && typeof document !== 'undefined'
      ? createManifestLinker({ document, fetch: (input, init) => fetch(input, init), origin: location.origin })
      : null;
  const manifestLink = (): InstallDebugSnapshot['manifestLink'] => manifestLinker?.status ?? 'skipped_error';
  const onOnline = (): void => manifestLinker?.retryNow();

  try {
    gameRenderer = makeRenderer(hosts.canvasHost, { quality: settings.quality, mobile: device.mobile });
  } catch (error) {
    ui.showError(errorMessage(error));
  }

  // ---------------------------------------------------------------------------
  // 輸入狀態、觸控與手把
  // ---------------------------------------------------------------------------

  /**
   * 本機欄位一律規劃觸控來源（PvE 與房主為 P1、加入方為 P2）：觸控停用時該來源輸出中立，
   * 切換設定不需重建 BattleSession。區網對手欄位沒有本機來源。
   */
  const currentPlans = () => {
    if (lan.status?.room?.localRole === 'spectator' && (!flow.room || flow.room.localSlot === null)) {
      const observer = planRoomInput(null, false);
      return [observer, observer] as const;
    }
    return planInputs(flow.mode, settings.gamepadOrder, { touch: true, localSlot: flow.localSlot });
  };
  const touchActive = (): boolean => resolveTouchActive(settings.touchControls, device);
  /** 觸控裝置處於直向：UI 顯示橫屏引導，對戰自動暫停且不接受觸控輸入。 */
  const portraitBlocked = (): boolean =>
    device.touch && (viewportBox ? !viewportBox.landscape : portraitMedia?.matches === true);
  const isSpectating = (): boolean =>
    flow.room?.localSlot === null || session?.view.cameraStatus.role === 'spectator';
  const guestMenuOpen = (): boolean => lan.status?.role === 'guest' && lan.localPaused;
  const touchLive = (): boolean =>
    !isSpectating() && !guestMenuOpen() && isTouchLive({
      active: touchActive(),
      screen: flow.screen,
      paused: flow.paused,
      portrait: portraitBlocked(),
      contextLost: gameRenderer?.contextLost ?? true,
    });

  const pushInputStatus = (): void => {
    ui.setInputStatus(
      describeInputStatus(currentPlans(), connectedPads, flow.mode === 'pve' ? flow.aiDifficulty : null, touchActive()),
    );
  };

  /**
   * 每次轉場、暫停、設定、方向或 WebGL context 改變後呼叫。
   * 離開對戰、暫停、轉成直向或 context 遺失時 setEnabled(false) 會立即清空搖桿與按壓（防卡鍵）。
   */
  const syncTouch = (): void => {
    const live = touchLive();
    touch.setEnabled(live);
    if (!live && (flow.screen !== 'battle' || flow.paused || guestMenuOpen() || isSpectating())) targetSelection.clear();
    session?.view.setTouchFraming(!isSpectating() && touchActive() && flow.screen === 'battle');
  };
  const syncPauseMenu = (): void => {
    ui.setPaused(flow.paused || guestMenuOpen());
    syncTouch();
  };
  const pushTouchBinding = (): void => {
    ui.setTouchControls({ controls: touch, active: touchActive() && !isSpectating(), touchDevice: device.touch });
  };

  const pauseWatcher = createPadPauseWatcher();
  const canTogglePause = (): boolean => flow.screen === 'battle' && !!session && session.state.phase !== 'match_end';
  /** Esc／手把 Start。區網：只切換本機的暫停旗標（對手暫停時本機不能代為恢復）。 */
  const togglePause = (): void => {
    if (!lanRoom()) {
      dispatch({ type: 'toggle_pause' });
      return;
    }
    const before = lan.localPaused;
    lan.togglePause();
    if (lan.localPaused !== before) {
      syncPauseMenu();
      audio.playUi(lan.localPaused ? 'pause' : 'resume');
    }
  };
  /** 直向引導或 context 遺失期間對戰不得繼續：尚未暫停就暫停（區網：本機尚未暫停就送出暫停）。 */
  const enforcePause = (): void => {
    const portrait = portraitBlocked();
    const contextLost = gameRenderer?.contextLost === true;
    const inRoom = lanRoom();
    const hold = shouldAutoPause({
      screen: flow.screen,
      paused: inRoom ? lan.localPaused : flow.paused,
      portrait,
      contextLost,
      canPause: canTogglePause(),
    });
    if (!hold) return;
    if (inRoom) lan.requestPause(contextLost ? 'context_lost' : 'orientation');
    else dispatch({ type: 'pause' });
  };

  const pollGamepads = (): void => {
    const pads = readGamepads();
    connectedPads = listConnectedGamepads(pads);
    const signature = connectedPads.map((pad) => `${pad.index}:${pad.id}`).join('|');
    if (signature !== padSignature) {
      padSignature = signature;
      pushInputStatus();
    }
    if (pauseWatcher.poll(pads) && canTogglePause()) togglePause();
  };

  // ---------------------------------------------------------------------------
  // 展示台與預載
  // ---------------------------------------------------------------------------

  const previewFromFlow = (): readonly [FighterPreview | null, FighterPreview | null] => {
    const lineup = flow.roomFighters;
    const self = lan.status?.room?.seats.find((seat) => seat.self && seat.role === 'fighter');
    const local = self?.fighterId ?? lineup?.[0];
    const opponent = lan.status?.room?.seats.find((seat) =>
      !seat.self && seat.role === 'fighter' && seat.state === 'open' && seat.fighterId,
    );
    const [a, b] = lineup && local
      ? [local, self ? opponent?.fighterId ?? null : lineup[1]]
      : flow.fighters;
    const variants = a && b ? variantsFor([a, b]) : (['primary', 'primary'] as const);
    return [
      a ? { fighterId: a, variant: variants[0], pose: 'idle' } : null,
      b ? { fighterId: b, variant: variants[1], pose: 'idle' } : null,
    ];
  };

  const ensureShowroom = (): void => {
    if (showroom || !gameRenderer) return;
    showroom = makeShowroom({ gameRenderer, quality: settings.quality });
    showroom.setViewport(pendingViewport);
    showroom.setFighters(pendingPreview ?? previewFromFlow());
  };

  /** context 恢復後展示台的環境貼圖（PMREM）已失效：保留目前預覽與可見區，整個重建。 */
  const rebuildShowroom = (): void => {
    if (!showroom) return;
    const preview = pendingPreview;
    showroom.dispose();
    showroom = null;
    pendingPreview = preview;
    ensureShowroom();
  };

  const disposeShowroom = (): void => {
    showroom?.dispose();
    showroom = null;
    pendingPreview = null;
  };

  const startPreload = (): void => {
    if (releasePreload) return;
    const token = ++preloadToken;
    preloadCharacterAssets(FIGHTER_IDS, { quality: settings.quality })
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
    targetSelection.clear();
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

  const startLoading = (previous: FlowState): void => {
    const [a, b] = flow.fighters;
    const stageId = flow.stageId;
    const inRoom = lanRoom();
    const lockstep = inRoom ? lan.driver : null;
    const roomDriver = inRoom ? lan.roomDriver : null;
    const roomConfig = inRoom ? lan.matchConfig : null;
    if (session && lockstep && roomConfig && previous.room?.syncMode === 'lockstep' &&
      previous.room.localSlot === lockstep.localSlot && previous.stageId === stageId &&
      previous.fighters[0] === a && previous.fighters[1] === b) {
      targetSelection.clear();
      session.rematch(roomConfig.seed, lockstep);
      stats = createMatchStats();
      matchEndSeconds = 0;
      lan.notifyLocalReady();
      return;
    }
    disposeSession();
    const lanUnready = inRoom && (!roomConfig || (!lockstep && !roomDriver));
    if (!gameRenderer || !a || !b || !stageId || lanUnready) {
      if (inRoom) {
        // 區網無法單方面退回選場地：釋放連線並回大廳顯示原因（對手收到 leave）。
        lan.notifyLoadFailed();
        return;
      }
      dispatch({ type: 'battle_load_failed' });
      ui.showError(
        gameRenderer ? '對戰設定不完整，請重新選擇角色與場地。' : `無法開始對戰：${WEBGL_UNAVAILABLE_MESSAGE}`,
      );
      return;
    }
    const fighters: readonly [FighterId, FighterId] = [a, b];
    const controller = new AbortController();
    loadAbort = controller;
    const config = roomConfig ?? createMatchConfig({
      mode: flow.mode,
      aiDifficulty: flow.mode === 'pve' ? flow.aiDifficulty : null,
      fighters,
      stageId,
      seed: inRoom && flow.matchSeed !== null ? flow.matchSeed : randomSeed(),
    });
    ui.setLoading(0, '載入場地與角色中…');
    loadBattleSession({
      config,
      quality: settings.quality,
      gameRenderer,
      plans: currentPlans(),
      deps: sessionDeps,
      signal: controller.signal,
      onProgress: (progress) => {
        if (loadAbort === controller) ui.setLoading(progress);
      },
      ...(lockstep ? { lockstep } : {}),
      ...(roomDriver ? { room: roomDriver } : {}),
    })
      .then((loaded) => {
        if (loadAbort !== controller || controller.signal.aborted || disposed) {
          loaded.dispose();
          return;
        }
        loadAbort = null;
        session = loaded;
        stats = createMatchStats(config.fighters.length);
        matchEndSeconds = 0;
        audio.setAmbience(config.stageId);
        // 區網：送出 match_ready，等雙方都就緒後由 lan 控制器發 battle_loaded 同步開打。
        if (inRoom) lan.notifyLocalReady();
        else dispatch({ type: 'battle_loaded' });
      })
      .catch((error: unknown) => {
        if (isAbortError(error) || loadAbort !== controller) return;
        loadAbort = null;
        console.warn('[game] 對戰素材載入失敗', error);
        if (inRoom) {
          lan.notifyLoadFailed();
          return;
        }
        dispatch({ type: 'battle_load_failed' });
        ui.showError('場地或角色素材載入失敗，請重新選擇場地再試一次。');
      });
  };

  // ---------------------------------------------------------------------------
  // 流程
  // ---------------------------------------------------------------------------

  const showScreen = (state: FlowState): void => {
    if (state.screen === 'result') {
      if (!session) return;
      shownScreen = 'result';
      ui.show({
        id: 'result', summary: buildMatchSummary(session.state, stats, state.room), localSlot: state.localSlot,
        ...(state.room ? { room: state.room } : {}),
      });
      return;
    }
    if (state.screen === 'lan_lobby') {
      shownScreen = 'lan_lobby';
      ui.show({ id: 'lan_lobby', lobby: lan.lobby });
      return;
    }
    const model = screenModelFor(state);
    if (!model) return;
    shownScreen = model.id;
    ui.show(model);
  };

  function applyTransition(prev: FlowState, next: FlowState, event: FlowEvent): void {
    // 1. 釋放不再需要的資源（區網：離開區網流程時釋放 peer；回大廳時對戰資源與預載一併釋放）
    lan.onFlowChanged(prev, next);
    if (!isBattleScreen(next.screen)) disposeSession();
    if (!usesShowroom(next.screen)) disposeShowroom();
    if (next.screen === 'title' || next.screen === 'lan_lobby') stopPreload();

    // 2. 暫停狀態
    if (next.paused !== prev.paused) {
      ui.setPaused(next.paused || guestMenuOpen());
      if (next.paused) targetSelection.clear();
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
    if (
      next.mode !== prev.mode ||
      next.aiDifficulty !== prev.aiDifficulty ||
      next.localSlot !== prev.localSlot ||
      next.screen === 'battle'
    ) {
      pushInputStatus();
    }

    // 5. 建立新資源
    if (next.screen === 'character_select') startPreload();
    if (next.battleId !== prev.battleId) startLoading(prev);
    if (rematched && session) {
      session.rematch(randomSeed());
      stats = createMatchStats();
      matchEndSeconds = 0;
    }

    // 6. 觸控與房主暫停狀態。
    if (next.screen !== prev.screen && (next.room || prev.room)) pushTouchBinding();
    syncTouch();
    if (next.screen === 'battle' && prev.screen !== 'battle') lan.syncPause();
    enforcePause();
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
    if (intent.type === 'showroom_viewport') {
      // 版面量測（ResizeObserver）不是使用者手勢：不觸發音效解鎖。
      pendingViewport = intent.rect;
      showroom?.setViewport(intent.rect);
      return;
    }
    audio.unlock();
    // 區網流程中的換頁、選角同步、暫停、再戰與離開由 lan 控制器處理（送訊息並改發 lan_* 流程事件）。
    const beforeMenu = guestMenuOpen();
    if (lan.handleIntent(intent)) {
      if (beforeMenu !== guestMenuOpen()) syncPauseMenu();
      return;
    }
    switch (intent.type) {
      case 'target_select':
        if (flow.screen === 'battle' && !flow.paused && !guestMenuOpen() && !isSpectating() &&
          flow.room && flow.room.localSlot !== intent.slot && session?.state.fighters[intent.slot]) {
          targetSelection.select(intent.slot);
        }
        return;
      case 'spectator_view':
        if (flow.screen === 'battle' && session && isSpectating()) {
          if (intent.action === 'prev' || intent.action === 'next') {
            session.view.cycleFollow(intent.action === 'prev' ? -1 : 1);
          } else session.view.setSpectatorMode(intent.action);
        }
        return;
      case 'ui_sound':
        audio.playUi(intent.cue);
        return;
      case 'preview_fighters':
        pendingPreview = intent.selection;
        showroom?.setFighters(intent.selection);
        return;
      case 'update_settings': {
        const previous = settings;
        settings = sanitizeSettings({ ...settings, ...intent.settings }, settingDefaults);
        saveSettings(storage, settings);
        audio.setSettings({ masterVolume: settings.masterVolume, muted: settings.muted });
        if (settings.quality !== previous.quality) gameRenderer?.setQuality(settings.quality);
        ui.setSettings(settings);
        const touchChanged = settings.touchControls !== previous.touchControls;
        if (touchChanged) {
          pushTouchBinding();
          syncTouch();
        }
        // 手把指派與觸控介面只影響輸入狀態；其他設定不重推，避免 UI 無謂重繪。
        if (settings.gamepadOrder !== previous.gamepadOrder || touchChanged) pushInputStatus();
        return;
      }
      case 'dismiss_install_hint':
        if (!installHintDismissed) {
          installHintDismissed = true;
          saveInstallHintDismissed(storage, true);
          pushInstallState();
        }
        return;
      case 'request_install':
        // 須在點擊事件同一輪同步呼叫 prompt()（使用者手勢），故不在此 await。
        void installPrompt.request();
        return;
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
    if (canTogglePause()) togglePause();
  };
  // 音效解鎖：iOS Safari 的 AudioContext 會停在 'suspended' 或 'interrupted'，
  // 必須在使用者手勢內 resume；回到前景（visibilitychange / pageshow）時也再試一次。
  const onGesture = (): void => audio.unlock();
  const gestureOptions: AddEventListenerOptions = { capture: true, passive: true };
  const onVisibility = (): void => {
    if (document.hidden) {
      if (flow.screen !== 'battle' || !canTogglePause()) return;
      // 區網：切到背景時 rAF 停擺，先告知對手本機暫停，對手才不會只看到「等待對手」。
      if (lanRoom()) lan.requestPause('hidden');
      else if (!flow.paused) dispatch({ type: 'pause' });
      return;
    }
    audio.unlock();
  };
  const onPageHide = (): void => {
    lan.handleIntent({ type: 'lan_leave' });
  };
  const onPageShow = (): void => {
    audio.unlock();
    refreshInstallEnvironment();
  };

  const applyViewportCssVars = (box: ViewportBox): void => {
    const rootStyle = typeof document !== 'undefined' ? document.documentElement?.style : null;
    if (!rootStyle) return;
    const vars = viewportCssVars(box);
    rootStyle.setProperty('--app-vv-width', vars['--app-vv-width']);
    rootStyle.setProperty('--app-vv-height', vars['--app-vv-height']);
    rootStyle.setProperty('--app-vv-left', vars['--app-vv-left']);
    rootStyle.setProperty('--app-vv-top', vars['--app-vv-top']);
  };

  const clearViewportCssVars = (): void => {
    const rootStyle = typeof document !== 'undefined' ? document.documentElement?.style : null;
    if (!rootStyle) return;
    rootStyle.removeProperty('--app-vv-width');
    rootStyle.removeProperty('--app-vv-height');
    rootStyle.removeProperty('--app-vv-left');
    rootStyle.removeProperty('--app-vv-top');
  };

  const applyViewport = (box: ViewportBox): void => {
    viewportBox = box;
    applyViewportCssVars(box);
    if (!box.zoomed && (box.offsetTop > 0 || box.offsetLeft > 0 || window.scrollY !== 0 || window.scrollX !== 0)) {
      try {
        window.scrollTo(0, 0);
      } catch {
        // 受限環境忽略 scrollTo 失敗
      }
    }
    gameRenderer?.syncViewport();
    ui.syncViewport(box);
    enforcePause();
    syncTouch();
  };

  const viewportWatcher = createViewportWatcher(window, (box) => {
    if (disposed) return;
    applyViewport(box);
  });

  const onPortraitMediaChange = (): void => {
    if (disposed) return;
    viewportWatcher.refresh();
    enforcePause();
    syncTouch();
  };

  window.addEventListener('keydown', onKeyDown);
  for (const type of AUDIO_UNLOCK_EVENTS) window.addEventListener(type, onGesture, gestureOptions);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('pagehide', onPageHide);
  document.addEventListener('visibilitychange', onVisibility);
  portraitMedia?.addEventListener?.('change', onPortraitMediaChange);
  standaloneMedia?.addEventListener?.('change', refreshInstallEnvironment);
  window.addEventListener('online', onOnline);

  // WebGL context 遺失／恢復（行動瀏覽器切到背景或記憶體吃緊時常見）。
  const offContextChange = gameRenderer?.onContextChange((status) => {
    if (disposed) return;
    if (status === 'lost') {
      enforcePause();
      syncTouch();
      ui.setRenderNotice('context_lost');
      return;
    }
    viewportWatcher.refresh();
    if (usesShowroom(flow.screen)) rebuildShowroom();
    if (isBattleScreen(flow.screen)) session?.view.handleContextRestored();
    gameRenderer?.syncViewport();
    if (viewportBox) ui.syncViewport(viewportBox);
    syncTouch();
    ui.setRenderNotice('context_restored');
  });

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
        const wasSpectating = isSpectating();
        const blockLocal = guestMenuOpen() || (lan.status?.role === 'guest' && portraitBlocked());
        const events = active.frame(dt, paused, blockLocal);
        // 區網：推進途中偵測到 desync 或斷線會同步回大廳並釋放這個 session。
        if (session !== active) return;
        if (wasSpectating !== isSpectating()) {
          pushTouchBinding();
          syncTouch();
        }
        if (events.length > 0) {
          audio.handleEvents(events, active.state, active.view.cameraStatus.focusSlots);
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
          const camera = active.view.cameraStatus;
          ui.updateHud({
            state: active.state, dt: paused ? 0 : dt, paused,
            ...(flow.room ? { camera: { ...camera, focusSlots: [...camera.focusSlots] } } : {}),
          });
          if (!paused && active.state.phase === 'match_end') {
            matchEndSeconds += dt;
            // One render frame can carry several simulation steps. Match the
            // forfeiture to the terminal event, before any later steps advanced the tick.
            const matchEnd = events.find((event) => event.type === 'match_end');
            const endedByDisconnect = matchEnd !== undefined && events.some((event) =>
              event.type === 'eliminated' && event.reason === 'disconnect' && event.tick === matchEnd.tick,
            );
            if (endedByDisconnect || matchEndSeconds >= RESULT_DELAY_SECONDS) dispatch({ type: 'match_finished' });
          }
        }
        return;
      }
      default:
        renderer.clear();
    }
  };

  const debugTouch = (): GameDebugTouch => {
    const snapshot = touch.snapshot();
    return {
      active: touchActive(),
      live: snapshot.enabled,
      stick: { active: snapshot.stick.active, x: snapshot.stick.x, y: snapshot.stick.y },
      held: INPUT_BUTTONS.filter((button) => snapshot.held[button]),
    };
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

  applyViewport(viewportWatcher.box);
  pushTouchBinding();
  syncTouch();
  shownScreen = 'title';
  ui.show({ id: 'title' });
  pushInputStatus();
  rafId = requestAnimationFrame(loop);

  return {
    snapshot() {
      const state = session?.state ?? null;
      const view = isBattleScreen(flow.screen) && flow.screen !== 'loading' ? session?.view : null;
      const perf = view?.perf;
      const camera = view?.cameraStatus;
      return {
        screen: flow.screen,
        paused: flow.paused,
        mode: flow.mode,
        fighters: [flow.fighters[0], flow.fighters[1]],
        stageId: flow.stageId,
        phase: state?.phase ?? null,
        round: state?.round ?? null,
        roundWins: state ? [state.roundWins[0], state.roundWins[1]] : null,
        hp: state ? [state.fighters[0].hp, state.fighters[1].hp] : null,
        fps: Math.round(fps),
        tick: state?.tick ?? null,
        timeScale: state?.timeScale ?? null,
        timerFrames: state?.roundTimerFrames ?? null,
        fighterDetail: state
          ? [
              debugFighter(state.fighters[0], session?.view ?? null, gameRenderer?.canvas ?? null),
              debugFighter(state.fighters[1], session?.view ?? null, gameRenderer?.canvas ?? null),
            ]
          : null,
        render: gameRenderer ? debugRenderInfo(gameRenderer, settings.quality) : null,
        quality: settings.quality,
        device: { touch: device.touch, mobile: device.mobile },
        touch: debugTouch(),
        contextLost: gameRenderer?.contextLost ?? false,
        audioState: audio.state,
        install: installDebugSnapshot(installUiState(), manifestLink()),
        lan: lan.snapshot(),
        crowd: perf ? { ...perf, profile: { ...perf.profile }, vfx: { ...perf.vfx } } : null,
        camera: camera ? { ...camera, focusSlots: [...camera.focusSlots] } : null,
        multi: state && view ? {
          fighterCount: state.fighters.length,
          format: state.config.format ?? 'ffa',
          teams: state.config.teams ? [...state.config.teams] : null,
          localSlot: flow.room ? flow.room.localSlot : flow.localSlot,
          hp: state.fighters.map((fighter) => fighter.hp),
          targetSlots: state.fighters.map((fighter) => fighter.targetSlot ?? null),
          eliminated: state.fighters.map((fighter) => fighter.elimination?.reason ?? null),
          placements: state.placements ? [...state.placements] : null,
          winner: state.winner,
          winnerTeam: state.winnerTeam ?? null,
        } : null,
      };
    },
    dispose() {
      if (disposed) return;
      // 先釋放連線（對手收到 leave）與 Lockstep，再釋放對戰資源。
      lan.dispose();
      disposeSession();
      disposeShowroom();
      stopPreload();
      disposed = true;
      cancelAnimationFrame(rafId);
      viewportWatcher.dispose();
      clearViewportCssVars();
      window.removeEventListener('keydown', onKeyDown);
      for (const type of AUDIO_UNLOCK_EVENTS) window.removeEventListener(type, onGesture, gestureOptions);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
      portraitMedia?.removeEventListener?.('change', onPortraitMediaChange);
      standaloneMedia?.removeEventListener?.('change', refreshInstallEnvironment);
      installPrompt.dispose();
      manifestLinker?.dispose();
      window.removeEventListener('online', onOnline);
      offContextChange?.();
      touch.dispose();
      releaseCharacterCache();
      ui.dispose();
      audio.dispose();
      gameRenderer?.dispose();
      gameRenderer = null;
    },
  };
}
