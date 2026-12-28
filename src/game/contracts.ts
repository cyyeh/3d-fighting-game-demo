/**
 * 整合層跨模組契約（本工作緒私有，不屬於 src/types/ 共用契約）。
 *
 * 模組與擁有者：
 * - src/render/、src/vfx/、src/audio/ → 渲染特效工程師（實作下方 CreateGameRenderer、CreateBattleView、
 *   CreateShowroomView、CreateVfxSystem、CreateAudioSystem）
 * - src/ui/、src/styles/ → 介面流程工程師（實作 CreateGameUi）
 * - src/game/、src/main.ts、index.html、LICENSES.md → 整合架構師（主迴圈、流程狀態機、資源生命週期）
 *
 * 依賴方向：game → render / vfx / audio / ui / input；render → vfx；ui 與 render / audio / input 實作互不 import（一律經 game 轉接，
 * UI 只 import type 自本檔與 src/types/）。
 * 上游只透過三個 index 引用：src/core/index.ts、src/input/index.ts、src/ai/index.ts、
 * src/assets/characters/index.ts、src/stages/index.ts（唯讀，不得修改上游檔案）。
 * 實作計畫與每幀順序見同目錄 PLAN.md。
 */

import type { Camera, Object3D, PerspectiveCamera, Scene, WebGLRenderer } from 'three';
import type {
  AIDifficulty,
  AttackActionState,
  BattleFormat,
  BattleLineupIssue,
  CombatEvent,
  DeepReadonly,
  EliminationReason,
  FighterId,
  FighterSlot,
  GameMode,
  GuestSeatIndex,
  MatchState,
  PlayerSlot,
  RoomRole,
  RoomSeatIndex,
  RoomSyncMode,
  RoundResult,
  StageId,
  TargetCycle,
  TeamId,
} from '../types/combat';
import type { CharacterVariant, CrowdPerformanceProfile, CrowdTier, QualityTier } from '../types/assets';
import type { KeyboardLayoutId, TouchControlsSink } from '../types/input';
import type { StageSceneInstance } from '../types/stage';
import type { CharacterRigInstanceExt } from '../assets/characters';
import type { NetErrorCategory, NetErrorCode, RematchChoice, RoomPhase, RoomSeatEventKind } from '../net/index';

// ---------------------------------------------------------------------------
// 設定（game 持有並存 localStorage；UI 修改經 UiIntent 回報）
// ---------------------------------------------------------------------------

export interface GameSettings {
  /** 主音量 0–1。 */
  masterVolume: number;
  muted: boolean;
  /** 畫質；下一場戰鬥載入時生效。 */
  quality: QualityTier;
  /** 手把指派：p1_first = 第 1 支手把給 P1（PvP 第 2 支給 P2）；p2_first 反之。 */
  gamepadOrder: 'p1_first' | 'p2_first';
  /** 觸控介面：auto = 依 DeviceProfile.touch；on / off = 強制。 */
  touchControls: TouchControlsSetting;
}

export type TouchControlsSetting = 'auto' | 'on' | 'off';
export const TOUCH_CONTROLS_SETTINGS: readonly TouchControlsSetting[] = ['auto', 'on', 'off'];

/**
 * 桌機預設。行動裝置在 localStorage 尚無有效 quality 時改用 'low'
 *（src/game/settings.ts 的 defaultSettingsFor(device)）。
 */
export const DEFAULT_GAME_SETTINGS: Readonly<GameSettings> = {
  masterVolume: 0.8,
  muted: false,
  quality: 'medium',
  gamepadOrder: 'p1_first',
  touchControls: 'auto',
};

// ---------------------------------------------------------------------------
// 裝置特徵（src/game/device.ts 由 DeviceProbe 推得；純函式可在 Node 測試）
// ---------------------------------------------------------------------------

export interface DeviceProfile {
  /** 主要指標為觸控（pointer: coarse），或具觸控點且無精細指標。 */
  readonly touch: boolean;
  /** 手機／平板（含 iPadOS 桌面版 UA）：決定低負載預設畫質與行動渲染上限。 */
  readonly mobile: boolean;
}

// ---------------------------------------------------------------------------
// 加入主畫面（Add to Home Screen）安裝環境（src/game/device.ts 的 detectInstallEnvironment 純函式推得）
// ---------------------------------------------------------------------------

/** 作業系統；iPadOS 13+ 桌面版 UA（Macintosh＋maxTouchPoints > 1）歸為 ios。 */
export type InstallOs = 'ios' | 'android' | 'other';
export const INSTALL_OSES: readonly InstallOs[] = ['ios', 'android', 'other'];

/** 裝置形態：iPhone／Android 含 Mobile 為 phone；iPad（含桌面版 UA）／Android 無 Mobile 為 tablet。 */
export type InstallFormFactor = 'phone' | 'tablet' | 'desktop';

/**
 * 瀏覽器情境。iOS：CriOS → chrome、FxiOS → firefox、EdgiOS → edge、OPiOS／OPT → opera；
 * Android：SamsungBrowser → samsung、EdgA → edge、OPR → opera、Firefox → firefox、Chrome → chrome。
 * 站內瀏覽器（LINE／Facebook／Instagram／WeChat／TikTok／系統 WebView）一律為 in_app，細節見 inAppBrowser。
 */
export type InstallBrowser = 'safari' | 'chrome' | 'firefox' | 'edge' | 'samsung' | 'opera' | 'in_app' | 'other';

/**
 * 站內瀏覽器來源；webview = 其他或無品牌標記的站內瀏覽器：iOS WKWebView、Android「; wv)」，
 * 以及 Google App（GSA/）、KakaoTalk、NAVER、Snapchat、Pinterest、LinkedIn 等（device.ts 的 OTHER_IN_APP_UA）。
 */
export type InAppBrowserId = 'line' | 'facebook' | 'instagram' | 'wechat' | 'tiktok' | 'webview';

/** 教學可檢視的平台（教學視窗允許手動切換）。 */
export type InstallPlatform = 'ios' | 'android';
export const INSTALL_PLATFORMS: readonly InstallPlatform[] = ['ios', 'android'];

/**
 * 教學第 1 步的引導變體：
 * - ios_safari：Safari 分享鈕（iPhone 底部工具列／iPad 右上）→ 加入主畫面 → 新增。
 * - ios_other_browser：iOS Chrome／Firefox／Edge 等：改用網址列（右上）分享鈕（iOS 16.4+），或改以 Safari 開啟。
 * - ios_in_app：站內瀏覽器無法加入主畫面，先以右上「⋯」選單「在 Safari 開啟」。
 * - android_menu：右上「⋮」選單 → 加到主畫面／安裝應用程式 → 確認（可再搭配 beforeinstallprompt 一鍵安裝）。
 * - android_in_app：站內瀏覽器先以選單「在瀏覽器開啟」（Chrome）。
 * - unsupported：桌機或其他系統（標題提醒不顯示；教學彈窗仍可檢視兩平台）。
 */
export type InstallGuideVariant =
  | 'ios_safari'
  | 'ios_other_browser'
  | 'ios_in_app'
  | 'android_menu'
  | 'android_in_app'
  | 'unsupported';

export interface InstallEnvironment {
  readonly os: InstallOs;
  readonly formFactor: InstallFormFactor;
  readonly browser: InstallBrowser;
  /** browser 為 in_app 時的來源，其餘為 null。 */
  readonly inAppBrowser: InAppBrowserId | null;
  /** 已從主畫面獨立啟動：matchMedia('(display-mode: standalone)') 或 navigator.standalone === true。 */
  readonly standalone: boolean;
  /** 教學預設鎖定的平台：android → 'android'，其餘（含 other）→ 'ios'。 */
  readonly guidePlatform: InstallPlatform;
  readonly guide: InstallGuideVariant;
}

/** 一鍵安裝（beforeinstallprompt.prompt()）或系統安裝事件的最近結果。 */
export type InstallOutcome = 'accepted' | 'dismissed' | 'installed';

/** game → UI 的安裝狀態（啟動時與任何欄位改變時以 GameUi.setInstallState 推送完整新物件）。 */
export interface InstallUiState {
  readonly environment: InstallEnvironment;
  /**
   * 標題頁非阻塞提示是否可顯示：phone／tablet、os 為 ios／android、非 standalone、未持久化關閉。
   * UI 只在 title 畫面顯示；對戰、選單其他畫面一律不顯示。
   */
  readonly titleHint: boolean;
  /** 使用者已永久關閉標題提示（localStorage；操作教學彈窗分頁仍常駐可重看）。 */
  readonly hintDismissed: boolean;
  /** 已攔截 beforeinstallprompt（Android Chromium 系）：可顯示「一鍵安裝」按鈕。 */
  readonly promptAvailable: boolean;
  /** 一鍵安裝對話框進行中（等待 userChoice）；期間按鈕應停用。 */
  readonly promptPending: boolean;
  readonly lastOutcome: InstallOutcome | null;
}

/** window.__ARENA__.snapshot().install（唯讀複本，供 E2E 檢核）。 */
export interface InstallDebugSnapshot {
  readonly os: InstallOs;
  readonly formFactor: InstallFormFactor;
  readonly browser: InstallBrowser;
  readonly inAppBrowser: InAppBrowserId | null;
  readonly standalone: boolean;
  readonly guidePlatform: InstallPlatform;
  readonly guide: InstallGuideVariant;
  readonly titleHint: boolean;
  readonly hintDismissed: boolean;
  readonly promptAvailable: boolean;
  readonly promptPending: boolean;
  readonly lastOutcome: InstallOutcome | null;
  /**
   * manifest 連結狀態（src/game/install.ts 的 linkManifestWhenAllowed）：GitHub Pages 應為 'linked'；
   * 網頁預覽 CSP（default-src 'none'、無 manifest-src）為 'skipped_csp'；啟動初期為 'pending'。
   */
  readonly manifestLink: 'pending' | 'linked' | 'skipped_csp' | 'skipped_error';
}

/** 畫布比例座標的矩形（0–1，原點左上）。 */
export interface NormalizedRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * 應用外殼（#app／#stage-host／#ui-host）應佔的可視範圍，由 src/render/viewport.ts 的純函式
 * resolveViewportBox() 依 innerWidth/innerHeight 與 window.visualViewport 推得（CSS px）。
 * 唯一監聽者是 src/game/app.ts 的 createViewportWatcher()：寫入 CSS 變數後依序通知
 * GameRenderer.syncViewport() 與 GameUi.syncViewport()。
 */
export interface ViewportBox {
  readonly width: number;
  readonly height: number;
  /** 相對 layout viewport 的位移（visualViewport.offsetLeft/Top）；zoomed 時為 0。 */
  readonly offsetLeft: number;
  readonly offsetTop: number;
  /** visualViewport.scale；不支援時為 1。 */
  readonly scale: number;
  /** scale > 1.01：防縮放失守，外殼維持 layout 尺寸、不追隨縮放後的可視區。 */
  readonly zoomed: boolean;
  readonly landscape: boolean;
}

// ---------------------------------------------------------------------------
// 渲染器（src/render/renderer.ts）— 全程只有一個 WebGLRenderer / canvas
// ---------------------------------------------------------------------------

export interface GameRenderer {
  readonly renderer: WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  /** 目前畫布 CSS 寬 / 高。 */
  readonly aspect: number;
  /** 建立時的行動旗標：DPR 上限、陰影貼圖與 antialias 改用行動低負載表（renderProfileFor）。 */
  readonly mobile: boolean;
  /** WebGL context 遺失中（render / clear 為 no-op）。 */
  readonly contextLost: boolean;
  /**
   * 'lost'：webglcontextlost 已 preventDefault()。'restored'：已重套尺寸／DPR 並標記陰影貼圖重建。
   * 回傳取消函式。
   */
  onContextChange(listener: (status: 'lost' | 'restored') => void): () => void;
  /** 依 RENDER_CONVENTIONS 與畫質調整 pixel ratio（≤ 2）、陰影貼圖大小。 */
  setQuality(quality: QualityTier): void;
  /** 畫布尺寸改變時通知（內部用 ResizeObserver）；回傳取消函式。 */
  onResize(listener: (width: number, height: number, aspect: number) => void): () => void;
  /**
   * 視口監聽（visualViewport resize/scroll、orientationchange 回穩）寫入外殼 CSS 變數後由 game 呼叫：
   * 立即重量測容器尺寸與 DPR（不等 ResizeObserver），尺寸有變才通知 onResize。dispose 後 no-op。
   */
  syncViewport(): void;
  /**
   * 套用或清除場地環境：scene.environment / background / fog，
   * renderer.toneMappingExposure = RENDER_CONVENTIONS.toneMappingExposure × stage.exposure。
   * 傳 null：三者設回 null、曝光回基準值。
   */
  applyStage(scene: Scene, stage: StageSceneInstance | null): void;
  render(scene: Scene, camera: Camera): void;
  /** 清成背景色（選單畫面沒有 3D 內容時）。 */
  clear(): void;
  dispose(): void;
}

/** 無法建立 WebGL 時丟出 Error（game 顯示 fatal 訊息）。 */
export type CreateGameRenderer = (container: HTMLElement, options: { quality: QualityTier; mobile?: boolean }) => GameRenderer;

// ---------------------------------------------------------------------------
// 戰鬥畫面（src/render/battleView.ts + camera.ts + fighterView.ts + occlusion.ts，內含 VFX）
// ---------------------------------------------------------------------------

/** 角色姿態（插值用快照）。 */
export interface FighterPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** game 每個渲染幀交給 BattleView 的資料。2–8 人（docs/lan-8p-spec.md §5.1）：2P 狀態／事件可直接傳入（協變）。 */
export interface BattleFrame {
  /** 核心即時狀態（唯讀；core 會原地修改，不要保存參照跨幀比較）。加入方／觀戰為 createSnapshotBuffer 插值結果。 */
  readonly state: DeepReadonly<MatchState<FighterSlot>>;
  /**
   * 本渲染幀最後一次 step 之前的各欄位姿態（依 FighterSlot，長度 = state.fighters.length）；
   * 插值 = lerp(prevPoses, state, alpha)，yaw 走最短角。
   */
  readonly prevPoses: readonly [FighterPose, FighterPose, ...FighterPose[]];
  /** 0–1：accumulator / FIXED_TIMESTEP_SECONDS。 */
  readonly alpha: number;
  /** 真實渲染幀秒數（已夾限 ≤ 0.1）；暫停時 0。用於 rig 淡入淡出、鏡頭平滑。 */
  readonly dt: number;
  /** 呈現秒數 = dt × state.timeScale（KO 慢動作 < dt）；暫停時 0。用於粒子、場地動態、rig timestep。 */
  readonly scaledDt: number;
  /** 本渲染幀內所有 step 產生的事件（依 tick 先後；快照模式每個事件只送一次）。暫停時為空。 */
  readonly events: readonly CombatEvent<FighterSlot>[];
  readonly paused: boolean;
}

/** 觀戰視角：overview = 全場鳥瞰框住全體存活者；follow = 跟隨指定角色；auto = 依近期 hit／eliminated／必殺自動焦點。 */
export const SPECTATOR_CAMERA_MODES = ['overview', 'follow', 'auto'] as const;
export type SpectatorCameraMode = (typeof SPECTATOR_CAMERA_MODES)[number];

/**
 * 鏡頭角色：duel = 既有 2P 鎖定鏡頭（localSlot 省略且 2 人）；fighter = 本機參戰者框住「本機 + targetSlot」；
 * spectator = 觀戰（localSlot 為 null，或本機參戰者已淘汰）。
 */
export type BattleCameraRole = 'duel' | 'fighter' | 'spectator';

export interface BattleCameraStatus {
  readonly role: BattleCameraRole;
  /** role 為 spectator 時的視角；其餘為 null。 */
  readonly spectatorMode: SpectatorCameraMode | null;
  /** follow／auto 目前跟隨的欄位；overview 或非觀戰為 null。 */
  readonly followSlot: FighterSlot | null;
  /** 60 Hz 骨架、遮擋射線、VFX 優先與音效全音量的焦點欄位（≤ 3；本機、鎖定目標或跟隨對象與其目標）。 */
  readonly focusSlots: readonly FighterSlot[];
  /** 本機參戰者已淘汰（自動轉為 spectator／follow，inputYaw 凍結為淘汰前的值）。 */
  readonly localEliminated: boolean;
}

/** 降載除錯快照（每幀原地更新；game 可直接併入 GameDebugSnapshot，E2E 效能預算讀這裡）。 */
export interface BattlePerfSnapshot {
  readonly tier: CrowdTier;
  /** 實際生效的檔位（crowdPerformanceProfile(fighterCount, { mobile, quality })）。 */
  readonly profile: CrowdPerformanceProfile;
  readonly fighterCount: number;
  /** 上一幀實際呼叫 rig.playState 的骨架數（焦點 + 交錯的非焦點）。 */
  readonly skeletonUpdates: number;
  /** 腳底假陰影 InstancedMesh 的實例數（duel 恆 0，未建立）。 */
  readonly blobShadowInstances: number;
  /** 欄位／隊伍辨識環的實例數（duel 恆 0，未建立）。 */
  readonly markerInstances: number;
  /** 上一幀遮擋射線條數（≤ profile.maxOcclusionRays）。 */
  readonly occlusionRays: number;
  /** 套用 reducedDetail 的骨架數。 */
  readonly reducedDetailRigs: number;
  readonly vfx: Readonly<VfxStats>;
}

export interface BattleViewOptions {
  gameRenderer: GameRenderer;
  stage: StageSceneInstance;
  /**
   * 依 FighterSlot 索引（長度 = 參戰人數 2–8）。材質變體已依 characterVariantForSlot(fighters, slot) 載入
   * （2 人時等同既有鏡像戰 P2 alternate 規則）。
   */
  rigs: readonly [CharacterRigInstanceExt, CharacterRigInstanceExt, ...CharacterRigInstanceExt[]];
  quality: QualityTier;
  initialState: DeepReadonly<MatchState<FighterSlot>>;
  /**
   * 本機參戰欄位。省略（undefined）= 既有 2P 行為（鎖定鏡頭框住 P1／P2，PvE、本機 2P、區網 Lockstep 皆同）；
   * FighterSlot = 本機參戰者（3+ 人框住本機 + targetSlot）；null = 觀戰者。
   */
  localSlot?: FighterSlot | null;
  /** 降載檔位的行動旗標；省略 = gameRenderer.mobile。 */
  mobile?: boolean;
  /** 觀戰初始視角（省略 = 'auto'）。 */
  spectatorMode?: SpectatorCameraMode;
}

export interface BattleView {
  readonly scene: Scene;
  readonly camera: PerspectiveCamera;
  /**
   * 送入 SimulationInput.viewYaw 的值：yawFromDirection(玩法鏡頭水平前方)。
   * 必殺技演出、KO 特寫等運鏡期間凍結為進入演出前的玩法鏡頭朝向，避免操作方向突變。
   */
  readonly inputYaw: number;
  /**
   * 每個渲染幀呼叫一次（順序見 PLAN.md §3）：事件分派（鏡頭、VFX、rig.pulseReaction、stage.onCombatEvent）
   * → 姿態插值 → setVisualFlags → playState → stage.update → VFX.update → 遮擋淡出 → 鏡頭更新。
   */
  update(frame: BattleFrame): void;
  render(): void;
  /** round_intro 開始（含再戰 reset 後）：清除 VFX 與暫態、鏡頭立即對準雙方（不平滑）。 */
  resetRound(state: BattleFrame['state']): void;
  /**
   * 觸控覆層顯示中（game 依 TouchUiBinding.active 且畫面為 battle 呼叫）：低高度橫屏改用觸控安全構圖，
   * 只做投影偏移（camera.setViewOffset）與取景寬度收窄，不改鏡頭位置規則（CAMERA_CLEARANCE）與 inputYaw。
   * false（預設）＝桌機原構圖、clearViewOffset()。冪等。
   */
  setTouchFraming(active: boolean): void;
  /**
   * GameRenderer 'restored' 通知後由 game 呼叫：stage.rebuildEnvironment(renderer) 重新烘焙 envMap，
   * 再 gameRenderer.applyStage(scene, stage) 重套 environment／background／fog／曝光／陰影，並重置遮擋材質狀態。
   * context 仍遺失或已 dispose 時 no-op。
   */
  handleContextRestored(): void;
  /**
   * 只釋放 view 自建資源（VFX 池、輔助物件、遮擋材質還原）；從 scene 移除 stage.root 與 rig.root，
   * 並 gameRenderer.applyStage(scene, null)。不 dispose stage 與 rigs（由 game 的 BattleSession 釋放）。可重複呼叫。
   */
  dispose(): void;

  // ---- 2–8 人（docs/lan-8p-spec.md §5.1）：2P 呼叫端可完全忽略以下成員 ----

  /** 建立時的 localSlot（undefined = 既有 2P）。 */
  readonly localSlot: FighterSlot | null | undefined;
  /** 目前鏡頭角色、觀戰視角、跟隨與焦點欄位（每幀原地更新的唯讀檢視；需保存請複製）。 */
  readonly cameraStatus: Readonly<BattleCameraStatus>;
  /** 降載檔位與每幀統計（原地更新的唯讀檢視）。 */
  readonly perf: Readonly<BattlePerfSnapshot>;
  /**
   * 切換觀戰視角（role 為 spectator 時立即生效、平滑過渡；參戰中先記住，淘汰後套用）。
   * 'follow' 且尚未指定跟隨對象時，跟隨最小欄位的存活者。冪等。
   */
  setSpectatorMode(mode: SpectatorCameraMode): void;
  /**
   * 跟隨上一位（-1）／下一位（+1）存活參戰者（依欄位循環、略過已淘汰），並切到 'follow'。
   * 回傳新的跟隨欄位；非觀戰或沒有存活者時回傳 null 且不改變。
   */
  cycleFollow(dir: TargetCycle): FighterSlot | null;
  /** 跟隨指定欄位並切到 'follow'；欄位不存在或已淘汰回傳 false 且不改變。 */
  followSlot(slot: FighterSlot): boolean;
}

export type CreateBattleView = (options: BattleViewOptions) => BattleView;

// ---------------------------------------------------------------------------
// 選角 3D 展示台（src/render/showroom.ts）
// ---------------------------------------------------------------------------

/** 展示台試演：idle 循環、victory、或指定攻擊招式（播一次後回 idle，供出招表預覽）。 */
export type ShowroomPose = 'idle' | 'victory' | AttackActionState;

export interface FighterPreview {
  fighterId: FighterId;
  variant: CharacterVariant;
  pose?: ShowroomPose;
}

export interface ShowroomView {
  /**
   * 顯示 0–2 位角色（PvE 只用 [0]；PvP 雙人同時選，P1 左、P2 右）。
   * 內部以 loadCharacterRig 載入並快取；同一欄換角時 dispose 舊實例；過期的非同步載入結果必須丟棄並 dispose。
   */
  setFighters(selection: readonly [FighterPreview | null, FighterPreview | null]): void;
  /** 只改某欄的試演動作（不重新載入 rig）。 */
  setPose(slot: PlayerSlot, pose: ShowroomPose): void;
  /**
   * 展示台在畫布中的可見區（UI 的 .ui-showroom-window）；null = 全畫布。
   * 單／雙人角色須置中並完整入鏡於此區（solveShowroomFraming + camera.setViewOffset）。
   */
  setViewport(rect: NormalizedRect | null): void;
  update(dt: number): void;
  render(): void;
  /** 釋放所有 rig、燈光、環境貼圖與幾何。可重複呼叫。 */
  dispose(): void;
}

export type CreateShowroomView = (options: { gameRenderer: GameRenderer; quality: QualityTier }) => ShowroomView;

// ---------------------------------------------------------------------------
// VFX（src/vfx/）— 由 BattleView 建立與驅動
// ---------------------------------------------------------------------------

export interface VfxContext {
  readonly state: DeepReadonly<MatchState<FighterSlot>>;
  /** 依 FighterSlot 索引（2–8 具）。 */
  readonly rigs: readonly [CharacterRigInstanceExt, CharacterRigInstanceExt, ...CharacterRigInstanceExt[]];
  readonly camera: PerspectiveCamera;
  /** 焦點欄位（BattleCameraStatus.focusSlots）：總池滿時優先保留；省略 = 全部視為焦點（既有 2P 行為）。 */
  readonly focusSlots?: readonly FighterSlot[];
}

export interface VfxStats {
  activeParticles: number;
  pooledObjects: number;
  /** 2–8 人：目前顯示的地面區域／光束（含水柱）數，皆 ≤ 固定池上限。 */
  activeZones?: number;
  activeBeams?: number;
  /** 2–8 人：因總活躍粒子硬上限而略過的噴發次數（累計，clear() 歸零）。 */
  cappedEmissions?: number;
}

export interface VfxSystem {
  /** 加入戰鬥 scene 的根節點。 */
  readonly root: Object3D;
  handleEvent(event: CombatEvent<FighterSlot>, context: VfxContext): void;
  /**
   * dt = BattleFrame.scaledDt。地面區域（熱油池、濃煙）與投射物（油花、水柱、水龍）
   * 建議每幀依 state.fighters[i].zones / projectiles 的 id 對帳生成／回收，而非只靠事件。
   */
  update(context: VfxContext, dt: number): void;
  /** 回合切換：全部效果立即回收到池。 */
  clear(): void;
  readonly stats: VfxStats;
  dispose(): void;
}

export type CreateVfxSystem = (options: {
  quality: QualityTier;
  /**
   * 2–8 人降載檔位（vfxEmissionScale、總活躍粒子硬上限、非焦點持續噴發減頻）。
   * 省略 = duel（既有 2P 行為與池上限完全不變）。池上限恆不隨人數成長。
   */
  crowd?: CrowdPerformanceProfile;
}) => VfxSystem;

// ---------------------------------------------------------------------------
// 音效（src/audio/）— Web Audio 程序化合成，全程一個實例
// ---------------------------------------------------------------------------

export type UiSoundCue = 'hover' | 'confirm' | 'back' | 'pause' | 'resume' | 'error';

export interface AudioSettings {
  masterVolume: number;
  muted: boolean;
}

export interface AudioSystem {
  /**
   * 使用者手勢（touchstart / touchend / pointerdown / keydown）與回到前景時呼叫；可重複呼叫、不得丟錯。
   * 狀態為 'suspended' 或 iOS 'interrupted' 時 resume()，並在尚未暖機或剛恢復時播放極短靜音緩衝區。
   */
  unlock(): void;
  /** AudioContext.state（'running' | 'suspended' | 'interrupted' | 'closed'）；no-op 實作為 'unavailable'。 */
  readonly state: string;
  readonly settings: Readonly<AudioSettings>;
  setSettings(settings: Partial<AudioSettings>): void;
  playUi(cue: UiSoundCue): void;
  /**
   * 戰鬥事件 → SFX：打擊（依 strength）、格擋、破防、4 職業招式（依 moveId / projectile / zone kind）、
   * 回合宣告／FIGHT／KO／時間到／勝負的程序化提示音（不做真人語音）。
   */
  handleEvents(
    events: readonly CombatEvent<FighterSlot>[],
    state: DeepReadonly<MatchState<FighterSlot>>,
    /**
     * 2–8 人（選用）：BattleView.cameraStatus.focusSlots。非焦點角色的 cue 音量 ×0.6、同 cue 節流間隔 ×2。
     * 省略 = 全部視為焦點。同時發聲 ≤ maxConcurrentVoices；同 cue 最短間隔依
     * crowdPerformanceProfile(state.fighters.length).sameCueMinIntervalMs（2 人為 0 = 不節流）。
     */
    focusSlots?: readonly FighterSlot[],
  ): void;
  /** KO 慢動作：依倍率壓低音高或加低通。1 = 正常。 */
  setTimeScale(scale: number): void;
  /** 場地環境音（低音量循環）；null 停止。 */
  setAmbience(stageId: StageId | null): void;
  /** 暫停時淡出環境音並停止新的戰鬥音。 */
  setPaused(paused: boolean): void;
  dispose(): void;
}

/** 環境沒有 AudioContext（Node 測試、舊瀏覽器）時必須回傳安全的 no-op 實作，不得丟錯。 */
export type CreateAudioSystem = (initial: AudioSettings) => AudioSystem;

// ---------------------------------------------------------------------------
// 區網雙人對戰（LAN PvP）— src/game/lan.ts 擁有 LanPeer 與 LockstepSession；UI 只經以下型別互動
//（src/ui/ 對本檔與 src/net 一律 import type；規格見 docs/lan-integration-plan.md）
// ---------------------------------------------------------------------------

export type LanRole = 'host' | 'guest';

/**
 * 大廳步驟（game 推導）：
 * choose → host_gathering → host_offer（顯示 Offer QR＋複製，收 Answer）→ host_connecting → connected；
 * choose → guest_scan（收 Offer）→ guest_gathering → guest_answer（顯示 Answer QR＋複製，等 open）→ connected；
 * 任何步驟不可恢復錯誤 → failed（error 非 null）。
 * 2–8 人房間（src/game/LAN8_PLAN.md §2）：一律走星狀房間協議；首位加入方連通後雙方停在 room（名冊），
 * 由房主按「開始選角」才進 character_select。房主在 room 為空席產生配對碼時回到 host_gathering → host_offer
 * → host_connecting → room（LanRoomStatus.pairingSeat = 該席；其他已連線成員不受影響）。
 * connected 僅保留給舊 2P 路徑相容（新控制器不再使用）。
 */
export type LanLobbyStep =
  | 'choose'
  | 'host_gathering'
  | 'host_offer'
  | 'host_connecting'
  | 'guest_scan'
  | 'guest_gathering'
  | 'guest_answer'
  | 'connected'
  | 'room'
  | 'failed';

/** idle = 沒有 peer；awaiting_answer = 房主已出 Offer 等 Answer；connecting = 已交換碼等 DataChannel open＋hello。 */
export type LanConnectionState = 'idle' | 'gathering' | 'awaiting_answer' | 'connecting' | 'open' | 'closed';
/** 由 LanPeer.state 推得：無 peer = none、connecting、open、closed。 */
export type LanDataChannelState = 'none' | 'connecting' | 'open' | 'closed';

export interface LanErrorInfo {
  readonly code: NetErrorCode;
  readonly category: NetErrorCategory;
  /** 中文文案（NetError 預設文案，game 可補充情境）。 */
  readonly message: string;
  /** true = 連線碼貼錯／掃錯（code_* 類），房間保留、可直接重貼；false = 需重設或返回。 */
  readonly recoverable: boolean;
  /** lobby = 連線建立前；match = 連線後中斷（UI 標題用「連線已中斷」；code 'desync' 用「對戰不同步」）。 */
  readonly phase: 'lobby' | 'match';
}

export interface LanLobbyModel {
  readonly step: LanLobbyStep;
  readonly role: LanRole | null;
  /** host_offer = Offer（AR1O.…）、guest_answer = Answer（AR1A.…），其餘 null；UI 生成 SVG QR 與複製鈕。 */
  readonly localCode: string | null;
  /** 需要掃描／貼上的對方連線碼：host_offer → 'answer'、guest_scan → 'offer'，其餘 null。 */
  readonly expects: 'offer' | 'answer' | null;
  readonly error: LanErrorInfo | null;
}

/** 對戰等待：loading = 等對手 match_ready；input = Lockstep 連續 waitingRemote ≥ LAN_WAIT_HINT_STEPS。 */
export type LanWaitReason = 'none' | 'loading' | 'input';
/** 暫停者：只有暫停方能恢復；雙方都暫停為 'both'。 */
export type LanPausedBy = PlayerSlot | 'both' | null;

export interface LanRemoteSelection {
  /** 對手選角游標；尚未收到為 null。 */
  readonly cursor: FighterId | null;
  readonly locked: boolean;
}

/** game → UI（GameUi.setLanStatus）：連線後任何 LAN 畫面；只在內容改變時推送（rttMs 取整數）。 */
export interface LanStatus {
  readonly role: LanRole;
  readonly localSlot: PlayerSlot;
  readonly connection: LanConnectionState;
  readonly rttMs: number | null;
  readonly inputDelayFrames: number;
  readonly remoteSelect: LanRemoteSelection;
  /** 房主場地游標（加入方即時預覽）；未選為 null。 */
  readonly stageCursor: StageId | null;
  readonly wait: LanWaitReason;
  readonly pausedBy: LanPausedBy;
  /** 結算投票（依 PlayerSlot）；每次 match_start／return_to 後清空。房間協議改由房主決定，恆為 [null, null]。 */
  readonly votes: readonly [RematchChoice | null, RematchChoice | null];
  /**
   * 2–8 人房間名冊（新房間控制器恆填寫；選用只為相容既有 fixture）。
   * 房間內 localSlot（PlayerSlot）語意 = 房主 0／加入方 1，只供既有 2P 介面；多人一律看 room.selfSeat／localFighterSlot。
   */
  readonly room?: LanRoomStatus;
}

/** window.__ARENA__.snapshot().lan（恆存在；非 LAN 時 role null、connectionState 'idle'）。 */
export interface LanDebugSnapshot {
  readonly role: LanRole | null;
  readonly localSlot: PlayerSlot;
  readonly connectionState: LanConnectionState;
  readonly dataChannelState: LanDataChannelState;
  readonly rttMs: number | null;
  /** 目前對局的值；尚未開局為 DEFAULT_INPUT_DELAY_FRAMES。 */
  readonly inputDelayFrames: number;
  /** 最近一次推進結果為 waitingRemote，或已載入完成在等對手 match_ready（未去抖動的原始值）。 */
  readonly waitingRemote: boolean;
  readonly desynced: boolean;
  readonly pausedBy: LanPausedBy;
  /** 最近一次雙方雜湊皆已比對且一致的幀（= sim tick）；尚未比對為 null。 */
  readonly lastSyncedTick: number | null;
  readonly lobbyStep: LanLobbyStep;
  /** 供雙頁 E2E 交換連線碼（連線碼僅含區網候選，非機密）。 */
  readonly localCode: string | null;
  readonly matchId: number | null;
  readonly lastError: NetErrorCode | null;
  /** 2–8 人房間（新房間控制器恆填寫；未在房間為 null）。 */
  readonly room?: LanRoomDebugSnapshot | null;
}

// ---------------------------------------------------------------------------
// 2–8 人星狀區網房間（docs/lan-8p-spec.md §5.2；實作計畫 src/game/LAN8_PLAN.md）
// 房主（席位 0）是名冊唯一真相；UI 只讀以下型別並以 UiIntent 回報操作。
// ---------------------------------------------------------------------------

/** 席位連線：offering = 已出配對碼等回覆；closed = 對局中斷線（保留名次，回房間大廳後轉 empty）。 */
export type LanSeatState = 'empty' | 'offering' | 'connecting' | 'open' | 'closed';

export interface LanSeatView {
  readonly seat: RoomSeatIndex;
  readonly state: LanSeatState;
  /** 本機所在席位。 */
  readonly self: boolean;
  /** 未佔用（empty／offering／connecting）為 null。 */
  readonly role: RoomRole | null;
  /** 分隊格式的參戰者為 0｜1；ffa 或觀戰為 null。 */
  readonly team: TeamId | null;
  readonly fighterId: FighterId | null;
  readonly locked: boolean;
  /** 整數 ms。房主端各席 seatRttMs（席位 0 = null）；加入方只有自己席位（往房主 RTT），其餘 null。 */
  readonly rttMs: number | null;
  /** 本場對局的參戰欄位（seatsByFighterSlot）；尚未開局或觀戰為 null。 */
  readonly fighterSlot: FighterSlot | null;
}

export interface LanRoomStatus {
  readonly selfSeat: RoomSeatIndex;
  readonly isHost: boolean;
  /** 名冊階段（room_roster.phase）。 */
  readonly phase: RoomPhase;
  readonly format: BattleFormat;
  /** 長度恆為 8，依席位索引。 */
  readonly seats: readonly LanSeatView[];
  readonly memberCount: number;
  readonly fighterCount: number;
  readonly spectatorCount: number;
  /** validateBattleLineup(format, fighterCount, teams)；null = 合法。 */
  readonly lineupIssue: BattleLineupIssue | null;
  /** 房主且 lineupIssue 為 null（「開始選角」與選場地「開戰」鈕的啟用條件）。 */
  readonly canStart: boolean;
  /** 名冊推算（roomSyncModeFor）；對局中為本場實際值。 */
  readonly syncMode: RoomSyncMode;
  readonly localRole: RoomRole;
  /** 本場本機參戰欄位；觀戰或尚未開局為 null。 */
  readonly localFighterSlot: FighterSlot | null;
  /** 房主正在顯示配對面板的席位；無則 null（加入方恆 null）。 */
  readonly pairingSeat: GuestSeatIndex | null;
  /** 最近一則席位提示（room_seat_event），約 4 s 後清為 null。 */
  readonly notice: { readonly seat: RoomSeatIndex; readonly event: RoomSeatEventKind } | null;
}

/** window.__ARENA__.snapshot().lan.room（唯讀複本；seats 為 8 筆複本）。 */
export interface LanRoomDebugSnapshot extends LanRoomStatus {
  /** host_snapshot：房主最近廣播／加入方最近收到的快照 seq；lockstep 或未開局為 null。 */
  readonly snapshotSeq: number | null;
  /** 加入方插值延遲（SnapshotBuffer.delayTicks）；房主與 lockstep 為 null。 */
  readonly interpDelayTicks: number | null;
}

/** 對戰／結算畫面的房間資訊（ScreenModel.battle／result 的 room；PvE 與舊 2P 省略）。 */
export interface BattleRoomInfo {
  /** 本機參戰欄位；null = 觀戰者。 */
  readonly localSlot: FighterSlot | null;
  readonly format: BattleFormat;
  /** 依 FighterSlot；ffa 為 null。 */
  readonly teams: readonly TeamId[] | null;
  /** FighterSlot → 席位。 */
  readonly slotSeats: readonly RoomSeatIndex[];
  readonly syncMode: RoomSyncMode;
  readonly isHost: boolean;
}

/** 觀戰視角列的 5 個按鈕：overview／follow／auto → setSpectatorMode；prev／next → cycleFollow(-1｜1)。 */
export const SPECTATOR_BAR_ACTIONS = ['overview', 'follow', 'prev', 'next', 'auto'] as const;
export type SpectatorBarAction = (typeof SPECTATOR_BAR_ACTIONS)[number];

/** HUD 版型（src/ui 純函式依 fighters 數、room.localSlot 與 camera.role 推得）。 */
export type HudLayout = 'duel' | 'crowd' | 'spectator';

// ---------------------------------------------------------------------------
// UI（src/ui/、src/styles/）— DOM 疊在 canvas 上；不 import render / audio / game 實作
// ---------------------------------------------------------------------------

export interface PlayerBindingInfo {
  /** remote = LAN PvP 對手欄位（輸入由 src/net Lockstep 供給，本機不建立任何輸入來源）。 */
  controller: 'human' | 'ai' | 'remote';
  /** 鍵盤分區；AI 為 null。 */
  keyboardLayoutId: KeyboardLayoutId | null;
  /** 合併使用的手把 index；沒有接手把時為 null。 */
  gamepadIndex: number | null;
  /** 例：「觸控＋單人鍵盤」「鍵盤左區＋手把 1」「CPU（進階）」。 */
  label: string;
  /** 本欄合併觸控且觸控介面啟用中（只會出現在本機欄位：PvE 與房主為 P1、加入方為 P2）。 */
  touch?: boolean;
}

export interface InputStatus {
  /** 目前連線中的手把（navigator.getGamepads 的非 null 項）。 */
  gamepads: readonly { index: number; id: string }[];
  /** 依目前模式（或選單中預設 PvE）推算的雙方輸入來源。 */
  players: readonly [PlayerBindingInfo, PlayerBindingInfo];
}

export interface MatchSummaryPlayer {
  fighterId: FighterId;
  controller: 'human' | 'ai';
  roundWins: number;
  maxCombo: number;
  damageDealt: number;
  /** 2–8 人房間（房間對局恆填寫）：席位、隊伍、整場名次（MatchState.placements）、淘汰原因（未淘汰 null）。 */
  seat?: RoomSeatIndex;
  teamId?: TeamId | null;
  placement?: number | null;
  eliminated?: EliminationReason | null;
}

export interface MatchSummary {
  mode: GameMode;
  aiDifficulty: AIDifficulty | null;
  stageId: StageId;
  /** null = 平手（分隊恆 null，看 winnerTeam）。 */
  winner: FighterSlot | null;
  /** 依 FighterSlot（2–8）。 */
  players: readonly [MatchSummaryPlayer, MatchSummaryPlayer, ...MatchSummaryPlayer[]];
  results: readonly RoundResult<FighterSlot>[];
  /** 2–8 人：對戰格式與勝隊（ffa 為 null）。 */
  format?: BattleFormat;
  winnerTeam?: TeamId | null;
}

/**
 * game 指示 UI 顯示的畫面（帶入畫面需要的資料）。
 * localSlot：本機玩家欄位（PvE 與 LAN 房主 = 0、LAN 加入方 = 1）；mode 'pvp' 一律為 LAN（同機雙人已非目標）。
 */
export type ScreenModel =
  | { readonly id: 'title' }
  | { readonly id: 'mode_select' }
  /** LAN 大廳：初值；之後以 GameUi.updateLanLobby() 就地更新（不重建 DOM、不清空輸入框）。 */
  | { readonly id: 'lan_lobby'; readonly lobby: LanLobbyModel }
  | {
      readonly id: 'character_select';
      readonly mode: GameMode;
      readonly aiDifficulty: AIDifficulty | null;
      /** 初始選擇（重新選角時帶回上一場）；PvE 的 [1] 是 CPU 對手。 */
      readonly selection: readonly [FighterId | null, FighterId | null];
      /** LAN：只可移動／鎖定此欄；另一欄由 LanStatus.remoteSelect 驅動。 */
      readonly localSlot: PlayerSlot;
    }
  | {
      readonly id: 'stage_select';
      readonly mode: GameMode;
      /** 依 FighterSlot（房間 2–8 人）。 */
      readonly fighters: readonly [FighterId, FighterId, ...FighterId[]];
      readonly selected: StageId | null;
      /** LAN 加入方（1）唯讀：游標跟隨 LanStatus.stageCursor，確認鈕停用並顯示「等待房主開戰」。 */
      readonly localSlot: PlayerSlot;
    }
  | { readonly id: 'loading'; readonly label: string }
  | {
      readonly id: 'battle';
      readonly mode: GameMode;
      readonly aiDifficulty: AIDifficulty | null;
      /** 依 FighterSlot（房間 2–8 人）。 */
      readonly fighters: readonly [FighterId, FighterId, ...FighterId[]];
      readonly stageId: StageId;
      /** HUD「你／對手」標示與 update() 回傳 fighters[localSlot].meterFull（觸控必殺鍵發光）。房間內以 room.localSlot 為準。 */
      readonly localSlot: PlayerSlot;
      /** 房間對局（lockstep 與 host_snapshot 皆填）；PvE 省略。 */
      readonly room?: BattleRoomInfo;
    }
  | {
      readonly id: 'result';
      readonly summary: MatchSummary;
      readonly localSlot: PlayerSlot;
      readonly room?: BattleRoomInfo;
    };

export type ScreenId = ScreenModel['id'];

/** 戰鬥中由 game 依核心事件推送的宣告（UI 做大字演出）。 */
export type Announcement =
  | { readonly kind: 'round'; readonly round: number; readonly final: boolean }
  | { readonly kind: 'fight' }
  | { readonly kind: 'ko'; readonly winner: FighterSlot | null; readonly winnerTeam?: TeamId | null }
  | { readonly kind: 'time_up' }
  | {
      readonly kind: 'round_winner';
      readonly winner: FighterSlot | null;
      readonly round: number;
      readonly winnerTeam?: TeamId | null;
    }
  | { readonly kind: 'match_winner'; readonly winner: FighterSlot | null; readonly winnerTeam?: TeamId | null }
  /** 3–8 人中途淘汰（EliminatedEvent；決勝那次之後照常接 ko）。 */
  | {
      readonly kind: 'eliminated';
      readonly slot: FighterSlot;
      readonly reason: EliminationReason;
      readonly placement: number;
      readonly by: FighterSlot | null;
    };

/** battle 畫面每個渲染幀的 HUD 資料。延遲扣血條、連段淡出等動畫由 UI 自行以 dt 推進。 */
export interface HudModel {
  /** 2–8 人；加入方／觀戰為插值狀態。 */
  readonly state: DeepReadonly<MatchState<FighterSlot>>;
  readonly dt: number;
  readonly paused: boolean;
  /** 房間對局：BattleView.cameraStatus 複本（HUD 版型、觀戰列高亮、本機淘汰轉觀戰）；PvE 省略。 */
  readonly camera?: Readonly<BattleCameraStatus>;
}

/** UI → game 的意圖。UI 不自行切換畫面，一律等 game 呼叫 show()。 */
export type UiIntent =
  | { readonly type: 'open_mode_select' }
  | { readonly type: 'select_mode'; readonly mode: GameMode; readonly aiDifficulty: AIDifficulty | null }
  /** 選角游標移動或試演招式時更新 3D 展示台。 */
  | { readonly type: 'preview_fighters'; readonly selection: readonly [FighterPreview | null, FighterPreview | null] }
  | { readonly type: 'confirm_fighters'; readonly fighters: readonly [FighterId, FighterId] }
  | { readonly type: 'confirm_stage'; readonly stageId: StageId }
  /** 回上一個畫面（stage_select → character_select → mode_select → title）。 */
  | { readonly type: 'back' }
  | { readonly type: 'pause' }
  | { readonly type: 'resume' }
  /** 同角色同場地再戰一場（結算或暫停選單）。 */
  | { readonly type: 'rematch' }
  /** 重新選角（之後接場地選擇）。 */
  | { readonly type: 'reselect_fighters' }
  /** 保留角色、只換場地。 */
  | { readonly type: 'reselect_stage' }
  | { readonly type: 'to_title' }
  | { readonly type: 'update_settings'; readonly settings: Partial<GameSettings> }
  /** 選角／場地畫面：.ui-showroom-window 相對畫布的比例矩形（版面或尺寸改變時重送；離開時送 null）。 */
  | { readonly type: 'showroom_viewport'; readonly rect: NormalizedRect | null }
  | { readonly type: 'ui_sound'; readonly cue: UiSoundCue }
  /** 標題頁加入主畫面提示「不再顯示」：game 寫入 localStorage 並推送 titleHint = false。 */
  | { readonly type: 'dismiss_install_hint' }
  /** Android 一鍵安裝：promptAvailable 為 true 時呼叫暫存的 beforeinstallprompt.prompt()；否則忽略。 */
  | { readonly type: 'request_install' }
  // --- LAN PvP（docs/lan-integration-plan.md §3）。暫停／恢復沿用 pause／resume；房主開戰沿用 confirm_stage；
  // 結算的 rematch／reselect_fighters／reselect_stage 在 LAN 下由 game 轉成 rematch_vote。
  /** 大廳：建立房間（房主 P1）。 */
  | { readonly type: 'lan_create' }
  /** 大廳：加入房間（加入方 P2，進入 guest_scan）。 */
  | { readonly type: 'lan_join' }
  /** 掃描或貼上的原始文字（可含網址／空白）；game 以 extractConnectionCode() 擷取並驗證。 */
  | { readonly type: 'lan_submit_code'; readonly text: string }
  /** 重新產生本機連線碼（房主：新 Offer；加入方：以同一 Offer 重新產生 Answer）。 */
  | { readonly type: 'lan_regenerate' }
  /** 回到 choose 並釋放 peer。 */
  | { readonly type: 'lan_reset' }
  /** 連線後離開房間（送 leave、釋放 peer 與對戰資源）→ lan_lobby（choose）。 */
  | { readonly type: 'lan_leave' }
  /** 選角：本機游標移動（只送本機欄位）。 */
  | { readonly type: 'lan_select_cursor'; readonly fighterId: FighterId }
  /** 選角：本機鎖定／解除（雙方皆鎖定後由房主推進到 stage_select）。 */
  | { readonly type: 'lan_select_lock'; readonly fighterId: FighterId; readonly locked: boolean }
  /** 選場地：房主游標移動（加入方送出會被忽略）。 */
  | { readonly type: 'lan_stage_cursor'; readonly stageId: StageId }
  // --- 2–8 人房間（LAN8_PLAN.md §2）。非房主送出房主專用意圖一律忽略。
  /** 房主：為空席產生配對碼（→ host_offer、pairingSeat = seat）；對 offering 席位 = 重新顯示原碼。 */
  | { readonly type: 'lan_open_seat'; readonly seat: GuestSeatIndex }
  /** 房主：取消配對（offering／connecting）或移除成員（open → 對方 room_kicked）。冪等。 */
  | { readonly type: 'lan_release_seat'; readonly seat: GuestSeatIndex }
  /** 房主：收起配對面板回名冊（offering 席位的碼仍有效）。 */
  | { readonly type: 'lan_close_pairing' }
  /** 本機切換參戰／觀戰（lobby、character_select、result 階段；房主也可）。 */
  | { readonly type: 'lan_set_role'; readonly role: RoomRole }
  /** 分隊格式選隊：省略 seat = 本機；房主可帶 seat 調整他人。 */
  | { readonly type: 'lan_set_team'; readonly team: TeamId; readonly seat?: RoomSeatIndex }
  /** 房主：對戰格式（ffa／team_2v2／team_3v3／team_4v4）。 */
  | { readonly type: 'lan_set_format'; readonly format: BattleFormat }
  /** 房主：名冊 → 選角（canStart 才有效）。 */
  | { readonly type: 'lan_start_select' }
  /** 房主賽後：回房間大廳（room_return_to lobby，所有連線保留）。 */
  | { readonly type: 'lan_return_room' }
  /** 3–8 人對戰：點選迷你血條鎖定目標（併入本機下一筆輸入的 targetSelect）。 */
  | { readonly type: 'target_select'; readonly slot: FighterSlot }
  /** 觀戰視角列（觀戰者或本機已淘汰時有效）。 */
  | { readonly type: 'spectator_view'; readonly action: SpectatorBarAction };

/** game → UI 的觸控綁定。 */
export interface TouchUiBinding {
  /** 觸控控制器（UI 只呼叫型別方法，不 import src/input 實作）。 */
  readonly controls: TouchControlsSink;
  /** 觸控介面是否啟用（resolveTouchActive(settings.touchControls, device)）。 */
  readonly active: boolean;
  /** 觸控裝置：決定直向橫屏引導與行動版型（touchControls = off 時仍可為 true）。 */
  readonly touchDevice: boolean;
}

/** 非致命渲染提示：context_lost = 對戰已暫停並等待恢復；context_restored = 已恢復（數秒後自動隱藏）。 */
export type RenderNotice = 'context_lost' | 'context_restored' | null;

export interface GameUiHandlers {
  onIntent(intent: UiIntent): void;
}

export interface GameUi {
  readonly root: HTMLElement;
  show(screen: ScreenModel): void;
  /** 只在 battle 畫面呼叫。 */
  updateHud(hud: HudModel): void;
  announce(announcement: Announcement): void;
  /** 戰鬥暫停選單開關（Esc／手把 Start 由 game 偵測後呼叫）。 */
  setPaused(paused: boolean): void;
  /** loading 畫面進度 0–1。 */
  setLoading(progress: number, label?: string): void;
  setSettings(settings: Readonly<GameSettings>): void;
  /** 手把連線變化時呼叫（任何畫面）；battle 畫面顯示連線提示。 */
  setInputStatus(status: InputStatus): void;
  /**
   * 啟動時與設定／裝置改變時呼叫。觸控覆層只在 battle、未暫停且 active 時顯示；
   * 每次 updateHud 讀 controls.snapshot() 繪製搖桿頭、按下回饋與滿氣必殺提示。
   */
  setTouchControls(binding: TouchUiBinding): void;
  setRenderNotice(notice: RenderNotice): void;
  /**
   * 視口改變（含旋轉回穩）後由 game 在 GameRenderer.syncViewport() 之後呼叫：重算直向／觸控旗標，
   * 選角畫面重量測 .ui-showroom-window 並在比例矩形改變時重送 showroom_viewport。
   */
  syncViewport(box: ViewportBox): void;
  /**
   * 加入主畫面狀態：啟動時（首次 show 之前）與 beforeinstallprompt／appinstalled／display-mode 變化、
   * 提示關閉、一鍵安裝結果後呼叫。標題提示依 titleHint 顯示；操作教學彈窗「加入主畫面」分頁依
   * environment.guidePlatform 預設平台、guide 決定第 1 步引導、promptAvailable 決定一鍵安裝按鈕。
   */
  setInstallState(state: InstallUiState): void;
  /**
   * LAN 狀態：連線後（含選角、選場地、載入、對戰、結算）內容改變時呼叫；離開 LAN 或 PvE 時傳 null。
   * 選角：remoteSelect 驅動對手游標／鎖定（並重送 preview_fighters 讓展示台雙人預覽）；
   * 選場地：加入方跟隨 stageCursor；對戰：延遲／狀態徽章、wait 提示、pausedBy 決定恢復鈕可否按；結算：votes。
   */
  setLanStatus(status: LanStatus | null): void;
  /** 只在 lan_lobby 畫面呼叫：就地更新步驟、QR、錯誤（掃碼覆層與輸入框內容保留）。 */
  updateLanLobby(lobby: LanLobbyModel): void;
  /** 顯示無法恢復的錯誤（WebGL 失敗、素材載入失敗），提供返回標題。 */
  showError(message: string): void;
  dispose(): void;
}

export type CreateGameUi = (container: HTMLElement, handlers: GameUiHandlers) => GameUi;
