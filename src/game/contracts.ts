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
  CombatEvent,
  DeepReadonly,
  FighterId,
  GameMode,
  MatchState,
  PlayerSlot,
  RoundResult,
  StageId,
} from '../types/combat';
import type { CharacterVariant, QualityTier } from '../types/assets';
import type { KeyboardLayoutId, TouchControlsSink } from '../types/input';
import type { StageSceneInstance } from '../types/stage';
import type { CharacterRigInstanceExt } from '../assets/characters';
import type { NetErrorCategory, NetErrorCode, RematchChoice } from '../net/index';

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

/** game 每個渲染幀交給 BattleView 的資料。 */
export interface BattleFrame {
  /** 核心即時狀態（唯讀；core 會原地修改，不要保存參照跨幀比較）。 */
  readonly state: DeepReadonly<MatchState>;
  /** 本渲染幀最後一次 step 之前的雙方姿態；插值 = lerp(prevPoses, state, alpha)，yaw 走最短角。 */
  readonly prevPoses: readonly [FighterPose, FighterPose];
  /** 0–1：accumulator / FIXED_TIMESTEP_SECONDS。 */
  readonly alpha: number;
  /** 真實渲染幀秒數（已夾限 ≤ 0.1）；暫停時 0。用於 rig 淡入淡出、鏡頭平滑。 */
  readonly dt: number;
  /** 呈現秒數 = dt × state.timeScale（KO 慢動作 < dt）；暫停時 0。用於粒子、場地動態、rig timestep。 */
  readonly scaledDt: number;
  /** 本渲染幀內所有 step 產生的事件（依 tick 先後）。暫停時為空。 */
  readonly events: readonly CombatEvent[];
  readonly paused: boolean;
}

export interface BattleViewOptions {
  gameRenderer: GameRenderer;
  stage: StageSceneInstance;
  /** 依 PlayerSlot 索引；鏡像戰 P2 已以 variant 'alternate' 載入。 */
  rigs: readonly [CharacterRigInstanceExt, CharacterRigInstanceExt];
  quality: QualityTier;
  initialState: DeepReadonly<MatchState>;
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
  resetRound(state: DeepReadonly<MatchState>): void;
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
  readonly state: DeepReadonly<MatchState>;
  readonly rigs: readonly [CharacterRigInstanceExt, CharacterRigInstanceExt];
  readonly camera: PerspectiveCamera;
}

export interface VfxStats {
  activeParticles: number;
  pooledObjects: number;
}

export interface VfxSystem {
  /** 加入戰鬥 scene 的根節點。 */
  readonly root: Object3D;
  handleEvent(event: CombatEvent, context: VfxContext): void;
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

export type CreateVfxSystem = (options: { quality: QualityTier }) => VfxSystem;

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
  handleEvents(events: readonly CombatEvent[], state: DeepReadonly<MatchState>): void;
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
 * 任何步驟不可恢復錯誤 → failed（error 非 null）；connected 後 game 隨即切 character_select。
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
  /** 結算投票（依 PlayerSlot）；每次 match_start／return_to 後清空。 */
  readonly votes: readonly [RematchChoice | null, RematchChoice | null];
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
}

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
}

export interface MatchSummary {
  mode: GameMode;
  aiDifficulty: AIDifficulty | null;
  stageId: StageId;
  /** null = 平手。 */
  winner: PlayerSlot | null;
  players: readonly [MatchSummaryPlayer, MatchSummaryPlayer];
  results: readonly RoundResult[];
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
      readonly fighters: readonly [FighterId, FighterId];
      readonly selected: StageId | null;
      /** LAN 加入方（1）唯讀：游標跟隨 LanStatus.stageCursor，確認鈕停用並顯示「等待房主開戰」。 */
      readonly localSlot: PlayerSlot;
    }
  | { readonly id: 'loading'; readonly label: string }
  | {
      readonly id: 'battle';
      readonly mode: GameMode;
      readonly aiDifficulty: AIDifficulty | null;
      readonly fighters: readonly [FighterId, FighterId];
      readonly stageId: StageId;
      /** HUD「你／對手」標示與 update() 回傳 fighters[localSlot].meterFull（觸控必殺鍵發光）。 */
      readonly localSlot: PlayerSlot;
    }
  | { readonly id: 'result'; readonly summary: MatchSummary; readonly localSlot: PlayerSlot };

export type ScreenId = ScreenModel['id'];

/** 戰鬥中由 game 依核心事件推送的宣告（UI 做大字演出）。 */
export type Announcement =
  | { readonly kind: 'round'; readonly round: number; readonly final: boolean }
  | { readonly kind: 'fight' }
  | { readonly kind: 'ko'; readonly winner: PlayerSlot | null }
  | { readonly kind: 'time_up' }
  | { readonly kind: 'round_winner'; readonly winner: PlayerSlot | null; readonly round: number }
  | { readonly kind: 'match_winner'; readonly winner: PlayerSlot | null };

/** battle 畫面每個渲染幀的 HUD 資料。延遲扣血條、連段淡出等動畫由 UI 自行以 dt 推進。 */
export interface HudModel {
  readonly state: DeepReadonly<MatchState>;
  readonly dt: number;
  readonly paused: boolean;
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
  | { readonly type: 'lan_stage_cursor'; readonly stageId: StageId };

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
