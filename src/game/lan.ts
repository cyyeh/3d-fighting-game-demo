/**
 * 區網雙人對戰控制器（LAN PvP）：唯一持有 LanPeer 與 LockstepSession 的地方。
 *
 * 職責：
 * - 大廳：建立房間／加入房間、連線碼擷取與驗證、可恢復的貼碼錯誤、重新產生、重設。
 * - 房間同步（連線後）：雙端選角游標與鎖定、房主權威換頁、房主選場地與 match_start、match_ready 握手、
 *   雙方各自的暫停旗標、結算投票（再戰／重新選角／更換場地）。
 * - 對戰：實作 BattleSession 用的 LanStepDriver（固定輸入延遲 Lockstep＋狀態雜湊比對）。
 * - 中止：斷線、心跳逾時、desync、同步錯誤 → 釋放 peer 與計時器，回大廳的 failed 面板。
 *
 * 邊界：本檔不碰 DOM、渲染與 BattleSession 實例；流程換頁一律透過 host.dispatch() 發 FlowEvent（flow.ts），
 * 對 UI 只輸出 contracts.ts 的 LanLobbyModel／LanStatus／LanDebugSnapshot。所有外部依賴以 deps 注入，
 * test/game/lan.test.ts 以 test/net 的 Mock WebRTC 讓兩個 controller 真實對接。
 */

import {
  DEFAULT_HASH_INTERVAL_FRAMES,
  DEFAULT_INPUT_DELAY_FRAMES,
  NET_ERROR_CATEGORY,
  NetError,
  createLockstepSession,
  decodeConnectionCode,
  extractConnectionCode,
  hashMatchState,
  isNetError,
  type AppMessage,
  type LanCloseInfo,
  type LanGuestPeer,
  type LanHostPeer,
  type LanPeer,
  type LanPeerOptions,
  type LockstepSession,
  type MatchStartMessage,
  type NetErrorCode,
  type PauseReason,
  type RematchChoice,
  type ReturnScreen,
  type SdpKind,
} from '../net/index';
import { FIGHTER_IDS, type FighterId, type PlayerSlot, type StageId } from '../types/combat';
import type {
  LanConnectionState,
  LanDataChannelState,
  LanDebugSnapshot,
  LanErrorInfo,
  LanLobbyModel,
  LanLobbyStep,
  LanPausedBy,
  LanRole,
  LanStatus,
  LanWaitReason,
  UiIntent,
} from './contracts';
import { isLanFlow, isLanRoom, type FlowEvent, type FlowState } from './flow';
import type { LanStepDriver } from './session';

/** 連續等待對手輸入達這個步數（約 200 ms）才顯示「等待對手」提示，避免單幀抖動閃爍。 */
export const LAN_WAIT_HINT_STEPS = 12;
/** match_start 之後雙方都要在這段時間內完成載入並送出 match_ready，否則視為連線逾時。 */
export const LAN_READY_TIMEOUT_MS = 60000;

export interface LanTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface LanControllerDeps {
  createHost(options: LanPeerOptions): Promise<LanHostPeer>;
  joinHost(offerCode: string, options: LanPeerOptions): Promise<LanGuestPeer>;
  /** 回傳非負數；取 `>>> 0` 作為房主分發的對局種子（不要求密碼學強度）。 */
  random(): number;
  /** 雙方不同會得到 build_mismatch；空字串 = 不檢查。長度上限 64。 */
  build: string;
  timers: LanTimers;
  /** 額外併入 createHost／joinHost 的選項（測試注入 factory 與手動時鐘）。 */
  peerOptions?: LanPeerOptions;
}

/** 控制器對外（app.ts）的回呼。 */
export interface LanControllerHost {
  getFlow(): FlowState;
  dispatch(event: FlowEvent): void;
  /** 大廳模型改變（任何時候都會通知；app 只在 lan_lobby 畫面轉給 UI）。 */
  onLobby(lobby: LanLobbyModel): void;
  /** 連線後狀態改變；離開房間時為 null。只在內容改變時呼叫。 */
  onStatus(status: LanStatus | null): void;
  /** 本機對戰目前可否暫停（已載入且不在 match_end 演出）。 */
  canPause(): boolean;
}

export interface LanController {
  readonly lobby: LanLobbyModel;
  /** 連線後的狀態（未連線為 null）。 */
  readonly status: LanStatus | null;
  /** DataChannel 已開通且仍在房間內。 */
  readonly connected: boolean;
  /** 本機暫停旗標（對手的暫停不算）。 */
  readonly localPaused: boolean;
  /** 目前對局（match_start 之後）的 Lockstep driver；沒有對局時為 null。 */
  readonly driver: LanStepDriver | null;
  /**
   * 處理 UI 意圖。回傳 true = 已由區網流程處理（app 不得再交給 flow reducer）；
   * false = 與區網無關或需照常處理（設定、音效、展示台、回標題、從大廳返回）。
   */
  handleIntent(intent: UiIntent): boolean;
  /** 本機 BattleSession 載入完成或再戰重置完成：送出 match_ready。 */
  notifyLocalReady(): void;
  /** 本機素材載入失敗：釋放連線（對手收到 leave）並回大廳顯示原因。 */
  notifyLoadFailed(): void;
  /** 本機要求暫停（Esc／手把 Start／觸控暫停鈕＝user；切頁＝hidden；直向＝orientation；WebGL＝context_lost）。 */
  requestPause(reason: PauseReason): void;
  /** Esc／手把 Start：本機已暫停則恢復，否則暫停。 */
  togglePause(): void;
  /** 進入對戰畫面後呼叫：把雙方暫停旗標套用到流程（對手在本機載入期間先暫停的情況）。 */
  syncPause(): void;
  /** app 每次流程轉移時呼叫（釋放資源階段）：離開區網流程時釋放 peer，離開對戰時清暫停旗標。 */
  onFlowChanged(prev: FlowState, next: FlowState): void;
  snapshot(): LanDebugSnapshot;
  /** 釋放 peer、對局與所有計時器。可重複呼叫。 */
  dispose(): void;
}

/** 情境化文案；其餘錯誤碼沿用 NetError 預設中文文案。 */
const LAN_ERROR_TEXT: Partial<Record<NetErrorCode, string>> = {
  code_empty: '請先貼上或掃描對方的連線碼。',
  code_malformed: '這不是有效的連線碼，請重新複製或掃描整段連線碼。',
  code_checksum_mismatch: '連線碼不完整（可能少複製了幾個字），請重新複製或掃描。',
  code_wrong_role: '連線碼貼反了：建立房間的一方要貼「加入方」的回覆碼，加入房間的一方要貼「房主」的連線碼。',
  code_no_candidates: '連線碼裡沒有區網位址，請確認對方裝置已連上 Wi-Fi 或區域網路後重新產生。',
  ice_no_host_candidates: '這台裝置沒有可用的區網位址，請確認已連上 Wi-Fi 或區域網路。',
  webrtc_unsupported: '這個瀏覽器不支援 WebRTC，無法使用區網對戰。',
  connect_timeout: '連線逾時：請確認兩台裝置在同一個 Wi-Fi／區域網路，再重新產生連線碼。',
  peer_timeout: '對手沒有回應（連線逾時），對戰已停止。',
  peer_left: '對手已離開房間。',
  build_mismatch: '雙方的遊戲版本不同，請兩台裝置都重新整理頁面後再試一次。',
  desync: '雙方的對戰狀態不同步，已安全停止對戰。',
};

const LOAD_FAILED_MESSAGE = '場地或角色素材載入失敗，已離開房間。';
const READY_TIMEOUT_MESSAGE = '等待對手載入逾時，對戰已停止。';

function lanErrorMessage(code: NetErrorCode): string {
  return LAN_ERROR_TEXT[code] ?? new NetError(code).message;
}

function errorCodeOf(cause: unknown): NetErrorCode {
  return isNetError(cause) ? cause.code : 'webrtc_failed';
}

export type SubmittedCode =
  | { readonly ok: true; readonly code: string }
  | { readonly ok: false; readonly error: NetErrorCode };

/**
 * 從掃描或貼上的原始文字取出連線碼並驗證格式、校驗碼與角色。
 * 先把整段文字當連線碼（容許被換行或空白切斷），不行再從網址／說明文字中擷取第一個 AR1O.／AR1A. 片段。
 */
export function resolveSubmittedCode(text: string, expected: SdpKind): SubmittedCode {
  const whole = decodeConnectionCode(text, expected);
  if (whole.ok) return { ok: true, code: text.replace(/\s+/g, '') };
  const extracted = extractConnectionCode(text);
  if (extracted === null) return { ok: false, error: whole.error.code };
  const picked = decodeConnectionCode(extracted, expected);
  return picked.ok ? { ok: true, code: extracted } : { ok: false, error: picked.error.code };
}

const REMATCH_CHOICE_OF: Partial<Record<UiIntent['type'], RematchChoice>> = {
  rematch: 'rematch',
  reselect_fighters: 'character_select',
  reselect_stage: 'stage_select',
};

/** 一場 match_start 對應的同步狀態。 */
interface MatchRuntime {
  readonly matchId: number;
  readonly lockstep: LockstepSession;
  localReady: boolean;
  remoteReady: boolean;
  /** 雙方皆 match_ready：driver 開始推進。 */
  started: boolean;
  /** 最近一次 advance() 連續 waitingRemote 的步數（ready 後歸零）。 */
  stalledSteps: number;
  /** 上一步為 hashDue 的幀號，等 afterStep 計算雜湊。 */
  pendingHashFrame: number | null;
  lastLocalHashFrame: number | null;
  lastRemoteHashFrame: number | null;
  readyTimer: unknown | null;
}

export function createLanController(deps: LanControllerDeps, host: LanControllerHost): LanController {
  let disposed = false;
  /** 每次換 peer 或重設遞增：淘汰仍在途中的 createHost／joinHost 結果。 */
  let generation = 0;

  // --- 大廳 ---
  let role: LanRole | null = null;
  let step: LanLobbyStep = 'choose';
  let error: LanErrorInfo | null = null;
  let lastError: NetErrorCode | null = null;
  let peer: LanPeer | null = null;
  let hostPeer: LanHostPeer | null = null;
  /** 加入方目前使用的 Offer（重新產生 Answer 時沿用）。 */
  let offerCode: string | null = null;
  let listeners: (() => void)[] = [];
  let connected = false;
  /** failed 之前是否曾建立過 peer（供除錯快照的 dataChannelState）。 */
  let peerClosed = false;

  // --- 房間（連線後） ---
  let localSlot: PlayerSlot = 0;
  let localCursor: FighterId | null = null;
  let localLocked = false;
  let remoteCursor: FighterId | null = null;
  let remoteLocked = false;
  let stageCursor: StageId | null = null;
  let votes: [RematchChoice | null, RematchChoice | null] = [null, null];
  /** 房主遞增的對局編號（同一條連線內不重複）。 */
  let matchCounter = 0;
  let match: MatchRuntime | null = null;
  let matchDriver: LanStepDriver | null = null;
  let localPaused = false;
  let remotePaused = false;
  let lastSyncedTick: number | null = null;

  let status: LanStatus | null = null;
  let statusKey = '';
  let waitShown: LanWaitReason = 'none';

  // ---------------------------------------------------------------------------
  // 對外模型
  // ---------------------------------------------------------------------------

  const lobbyModel = (): LanLobbyModel => ({
    step,
    role,
    localCode: (step === 'host_offer' || step === 'guest_answer') && peer ? peer.localCode : null,
    expects: step === 'host_offer' ? 'answer' : step === 'guest_scan' ? 'offer' : null,
    error,
  });

  const emitLobby = (): void => {
    if (!disposed) host.onLobby(lobbyModel());
  };

  const pausedBy = (): LanPausedBy => {
    if (localPaused && remotePaused) return 'both';
    if (localPaused) return localSlot;
    if (remotePaused) return localSlot === 0 ? 1 : 0;
    return null;
  };

  const waitReason = (): LanWaitReason => {
    const current = match;
    if (!current) return 'none';
    if (!current.started) return current.localReady ? 'loading' : 'none';
    return current.stalledSteps >= LAN_WAIT_HINT_STEPS ? 'input' : 'none';
  };

  const buildStatus = (): LanStatus | null => {
    if (!connected || !role) return null;
    const rtt = peer?.rttMs ?? null;
    return {
      role,
      localSlot,
      connection: 'open',
      rttMs: rtt === null ? null : Math.round(rtt),
      inputDelayFrames: match?.lockstep.inputDelayFrames ?? DEFAULT_INPUT_DELAY_FRAMES,
      remoteSelect: { cursor: remoteCursor, locked: remoteLocked },
      stageCursor,
      wait: waitReason(),
      pausedBy: pausedBy(),
      votes: [votes[0], votes[1]],
    };
  };

  const keyOf = (value: LanStatus | null): string =>
    value === null
      ? ''
      : [
          value.role,
          value.rttMs,
          value.inputDelayFrames,
          value.remoteSelect.cursor,
          value.remoteSelect.locked,
          value.stageCursor,
          value.wait,
          value.pausedBy,
          value.votes[0],
          value.votes[1],
        ].join('|');

  /** 內容有變才通知 UI。 */
  const pushStatus = (): void => {
    if (disposed) return;
    const next = buildStatus();
    const key = keyOf(next);
    waitShown = next?.wait ?? 'none';
    if (key === statusKey) return;
    statusKey = key;
    status = next;
    host.onStatus(next);
  };

  // ---------------------------------------------------------------------------
  // peer 與對局的釋放
  // ---------------------------------------------------------------------------

  const clearReadyTimer = (current: MatchRuntime): void => {
    if (current.readyTimer === null) return;
    deps.timers.clearTimeout(current.readyTimer);
    current.readyTimer = null;
  };

  /** 結束目前對局的同步（driver 之後一律回 'halt'）；不影響連線。 */
  const endMatch = (): void => {
    if (!match) return;
    clearReadyTimer(match);
    match = null;
    matchDriver = null;
  };

  /** 先移除本控制器的監聽再 dispose：自己發起的釋放不會回頭觸發 close 流程。對手會收到 leave。 */
  const releasePeer = (): void => {
    generation += 1;
    for (const off of listeners) off();
    listeners = [];
    const current = peer;
    peer = null;
    hostPeer = null;
    connected = false;
    current?.dispose();
  };

  const resetRoom = (): void => {
    localCursor = null;
    localLocked = false;
    remoteCursor = null;
    remoteLocked = false;
    stageCursor = null;
    votes = [null, null];
    localPaused = false;
    remotePaused = false;
  };

  /** 回到大廳起點（choose），釋放一切；不發流程事件。 */
  const resetToChoose = (): void => {
    releasePeer();
    endMatch();
    resetRoom();
    role = null;
    step = 'choose';
    error = null;
    lastError = null;
    offerCode = null;
    peerClosed = false;
    matchCounter = 0;
    lastSyncedTick = null;
    localSlot = 0;
    pushStatus();
    emitLobby();
  };

  /**
   * 不可恢復的失敗：釋放 peer 與對局，大廳進入 failed。連線後（phase 'match'）另發 lan_exit 讓 app 停戰、
   * 清空輸入並釋放 BattleSession／展示台。
   */
  const failWith = (code: NetErrorCode, phase: LanErrorInfo['phase'], message?: string): void => {
    if (disposed) return;
    const hadPeer = peer !== null;
    releasePeer();
    endMatch();
    resetRoom();
    lastError = code;
    error = {
      code,
      category: NET_ERROR_CATEGORY[code],
      message: message ?? lanErrorMessage(code),
      recoverable: false,
      phase,
    };
    step = 'failed';
    peerClosed = hadPeer;
    pushStatus();
    emitLobby();
    if (phase === 'match') host.dispatch({ type: 'lan_exit' });
  };

  /** 連線碼貼錯／掃錯：步驟與房間都保留，可直接重貼。 */
  const reportCodeError = (code: NetErrorCode): void => {
    lastError = code;
    error = {
      code,
      category: NET_ERROR_CATEGORY[code],
      message: lanErrorMessage(code),
      recoverable: NET_ERROR_CATEGORY[code] === 'code',
      phase: 'lobby',
    };
    emitLobby();
  };

  // ---------------------------------------------------------------------------
  // 傳送
  // ---------------------------------------------------------------------------

  /** 送出失敗（通道已關）回傳 false；peer 會自行觸發 close。 */
  const send = (message: AppMessage): boolean => {
    const target = peer;
    if (!target || !connected) return false;
    try {
      return target.send(message);
    } catch (cause) {
      console.warn('[lan] 訊息未送出', message.type, cause);
      return false;
    }
  };

  // ---------------------------------------------------------------------------
  // 對局：match_start、match_ready 握手與 Lockstep driver
  // ---------------------------------------------------------------------------

  const updateSyncedTick = (current: MatchRuntime): void => {
    if (current.lockstep.desync !== null) return;
    if (current.lastLocalHashFrame === null || current.lastRemoteHashFrame === null) return;
    lastSyncedTick = Math.min(current.lastLocalHashFrame, current.lastRemoteHashFrame);
  };

  const noteStall = (current: MatchRuntime, stalledSteps: number): void => {
    current.stalledSteps = stalledSteps;
    if (waitReason() !== waitShown) pushStatus();
  };

  const createDriver = (current: MatchRuntime): LanStepDriver => ({
    localSlot,
    step(pollLocal, viewYaw) {
      if (match !== current) return 'halt';
      if (!current.started) return 'wait';
      const lockstep = current.lockstep;
      // 只在 Lockstep 收得下時才讀本機輸入：視窗已滿還去 poll 會把鎖存的輕點吃掉。
      if (lockstep.canSubmitLocal()) {
        const frame = lockstep.submitLocal(pollLocal(lockstep.nextFrame + lockstep.inputDelayFrames), viewYaw);
        if (frame) send(frame);
        // 送出失敗會同步關閉連線並結束對局。
        if (match !== current) return 'halt';
      }
      const result = lockstep.advance();
      if (result.status === 'ready') {
        current.pendingHashFrame = result.hashDue ? result.frame : null;
        if (current.stalledSteps !== 0) noteStall(current, 0);
        return result.input;
      }
      if (result.status === 'waitingRemote') {
        noteStall(current, result.stalledSteps);
        return 'wait';
      }
      failWith('desync', 'match');
      return 'halt';
    },
    afterStep(state) {
      if (match !== current) return;
      const frame = current.pendingHashFrame;
      if (frame === null) return;
      current.pendingHashFrame = null;
      // 先把本機雜湊送出再處理不一致：對手才能靠這筆雜湊同樣判定為「不同步」而不是「對手離開」。
      const message = current.lockstep.commitLocalHash(frame, hashMatchState(state));
      current.lastLocalHashFrame = frame;
      send(message);
      if (match !== current) return;
      if (current.lockstep.desync !== null) {
        failWith('desync', 'match');
        return;
      }
      updateSyncedTick(current);
    },
  });

  const maybeStart = (current: MatchRuntime): void => {
    if (current.started || !current.localReady || !current.remoteReady) {
      pushStatus();
      return;
    }
    current.started = true;
    clearReadyTimer(current);
    pushStatus();
    // 首次開局：loading → battle。再戰時畫面已是 battle，這個事件不改變流程，driver 由 'wait' 轉為可推進。
    host.dispatch({ type: 'battle_loaded' });
  };

  /** 雙端共用：依 match_start 建立 Lockstep 與 driver（尚未通知流程）。失敗時已進入 failed 並回傳 false。 */
  const prepareMatch = (message: MatchStartMessage): boolean => {
    endMatch();
    let lockstep: LockstepSession;
    try {
      lockstep = createLockstepSession({
        localSlot,
        matchId: message.matchId,
        inputDelayFrames: message.inputDelayFrames,
        hashIntervalFrames: message.hashIntervalFrames,
      });
    } catch (cause) {
      failWith(errorCodeOf(cause), 'match');
      return false;
    }
    votes = [null, null];
    localPaused = false;
    remotePaused = false;
    lastSyncedTick = null;
    stageCursor = message.stageId;
    const current: MatchRuntime = {
      matchId: message.matchId,
      lockstep,
      localReady: false,
      remoteReady: false,
      started: false,
      stalledSteps: 0,
      pendingHashFrame: null,
      lastLocalHashFrame: null,
      lastRemoteHashFrame: null,
      readyTimer: null,
    };
    current.readyTimer = deps.timers.setTimeout(() => {
      current.readyTimer = null;
      if (match === current && !current.started) failWith('peer_timeout', 'match', READY_TIMEOUT_MESSAGE);
    }, LAN_READY_TIMEOUT_MS);
    match = current;
    matchDriver = createDriver(current);
    return true;
  };

  /** 通知流程載入（或同組合再戰）；app 載入／重置完成後呼叫 notifyLocalReady()。 */
  const launchMatch = (message: MatchStartMessage): void => {
    pushStatus();
    host.dispatch({
      type: 'lan_match_start',
      fighters: message.fighters,
      stageId: message.stageId,
      seed: message.seed,
    });
  };

  const hostStartMatch = (fighters: readonly [FighterId, FighterId], stageId: StageId): void => {
    matchCounter += 1;
    const message: MatchStartMessage = {
      type: 'match_start',
      matchId: matchCounter,
      fighters: [fighters[0], fighters[1]],
      stageId,
      seed: deps.random() >>> 0,
      inputDelayFrames: DEFAULT_INPUT_DELAY_FRAMES,
      hashIntervalFrames: DEFAULT_HASH_INTERVAL_FRAMES,
    };
    // 先建立本機對局再送出：對手的 match_ready 無論多快回來都對得上這場 matchId。
    if (!prepareMatch(message)) return;
    send(message);
    if (match?.matchId === message.matchId) launchMatch(message);
  };

  // ---------------------------------------------------------------------------
  // 房間換頁（房主權威）
  // ---------------------------------------------------------------------------

  const fightersBySlot = (): readonly [FighterId, FighterId] | null => {
    if (!localCursor || !remoteCursor) return null;
    return localSlot === 0 ? [localCursor, remoteCursor] : [remoteCursor, localCursor];
  };

  /** 雙端共用：實際切到選角／選場地。進選角時雙方鎖定一律清除（重新鎖定才會再進選場地）。 */
  const enterScreen = (
    screen: 'character_select' | 'stage_select',
    fighters?: readonly [FighterId, FighterId],
  ): void => {
    endMatch();
    votes = [null, null];
    localPaused = false;
    remotePaused = false;
    if (screen === 'character_select') {
      localLocked = false;
      remoteLocked = false;
      stageCursor = null;
    }
    pushStatus();
    host.dispatch(fighters ? { type: 'lan_goto', screen, fighters } : { type: 'lan_goto', screen });
  };

  /**
   * 房主先完成本機換頁再通知對手：加入方若在同一刻解除鎖定而回送 unlock，房主此時已在選場地，
   * 能正確退回選角（不論訊息多快送達）。
   */
  const hostGoto = (
    screen: 'character_select' | 'stage_select',
    fighters?: readonly [FighterId, FighterId],
  ): void => {
    enterScreen(screen, fighters);
    if (connected && host.getFlow().screen === screen) send({ type: 'return_to', screen });
  };

  const hostAdvanceIfBothLocked = (): void => {
    if (role !== 'host' || host.getFlow().screen !== 'character_select') return;
    const fighters = fightersBySlot();
    if (localLocked && remoteLocked && fighters) hostGoto('stage_select', fighters);
  };

  /** 加入方請求退回選角（選場地按返回，或選角時搶在房主換頁前解除鎖定）。 */
  const guestRequestUnlock = (): void => {
    const flow = host.getFlow();
    const fighterId = localCursor ?? flow.fighters[localSlot] ?? remoteCursor ?? FIGHTER_IDS[0];
    send({ type: 'select_lock', fighterId, locked: false });
  };

  const handleReturnTo = (screen: ReturnScreen): void => {
    const flow = host.getFlow();
    if (screen === 'lobby') {
      failWith('peer_left', 'match');
      return;
    }
    if (screen === 'character_select') {
      // 房主回到選角＝房主的鎖定已清除。本機若已在選角（搶先解除後又重新鎖定）則保留自己的鎖定。
      remoteLocked = false;
      if (flow.screen === 'character_select') {
        pushStatus();
        return;
      }
      // 本機因換頁而清除鎖定時明確告知房主：房主可能在退回選角之後才收到本機較早送出的鎖定，
      // 不補這一筆的話房主會以為加入方仍鎖定。
      if (localLocked) guestRequestUnlock();
      enterScreen('character_select');
      return;
    }
    if (flow.screen === 'character_select') {
      const fighters = fightersBySlot();
      // 只有本機仍鎖定才跟進；剛好在此刻解除的話，再送一次解除讓房主退回選角，兩端最終一致。
      if (localLocked && remoteLocked && fighters) enterScreen('stage_select', fighters);
      else guestRequestUnlock();
      return;
    }
    if (flow.screen !== 'stage_select') enterScreen('stage_select');
  };

  // ---------------------------------------------------------------------------
  // 暫停（雙方各一個旗標；只有暫停方能恢復）
  // ---------------------------------------------------------------------------

  const syncPause = (): void => {
    if (disposed || !connected) return;
    pushStatus();
    const flow = host.getFlow();
    if (flow.screen !== 'battle') return;
    const want = localPaused || remotePaused;
    if (want !== flow.paused) host.dispatch({ type: want ? 'pause' : 'resume' });
  };

  const requestPause = (reason: PauseReason): void => {
    if (disposed || !connected || localPaused) return;
    if (host.getFlow().screen !== 'battle' || !host.canPause()) return;
    localPaused = true;
    send({ type: 'pause_state', paused: true, reason });
    syncPause();
  };

  const resumeLocal = (): void => {
    if (disposed || !connected || !localPaused) return;
    localPaused = false;
    send({ type: 'pause_state', paused: false, reason: 'user' });
    syncPause();
  };

  // ---------------------------------------------------------------------------
  // 結算投票
  // ---------------------------------------------------------------------------

  /** 房主決議：重新選角 > 更換場地（任一方提出即執行）> 再戰（需雙方同意）。 */
  const evaluateVotes = (): void => {
    if (role !== 'host' || !match) return;
    const flow = host.getFlow();
    if (flow.screen !== 'result' && flow.screen !== 'battle') return;
    if (votes.includes('character_select')) {
      hostGoto('character_select');
      return;
    }
    if (votes.includes('stage_select')) {
      hostGoto('stage_select');
      return;
    }
    const [a, b] = flow.fighters;
    if (votes[0] === 'rematch' && votes[1] === 'rematch' && a && b && flow.stageId) {
      hostStartMatch([a, b], flow.stageId);
    }
  };

  const castVote = (choice: RematchChoice): void => {
    const current = match;
    if (!current || host.getFlow().screen !== 'result') return;
    votes[localSlot] = choice;
    send({ type: 'rematch_vote', matchId: current.matchId, choice });
    pushStatus();
    evaluateVotes();
  };

  // ---------------------------------------------------------------------------
  // 對手訊息
  // ---------------------------------------------------------------------------

  const handleMessage = (message: AppMessage): void => {
    if (disposed || !connected) return;
    switch (message.type) {
      case 'select_cursor':
        remoteCursor = message.fighterId;
        pushStatus();
        return;
      case 'select_lock': {
        remoteCursor = message.fighterId;
        remoteLocked = message.locked;
        pushStatus();
        if (role !== 'host') return;
        // 選場地時加入方解除鎖定＝要求退回選角；載入或對戰中收到則忽略（match_start 的角色為最終值）。
        if (!message.locked && host.getFlow().screen === 'stage_select') hostGoto('character_select');
        else hostAdvanceIfBothLocked();
        return;
      }
      case 'stage_cursor':
      case 'stage_confirm':
        if (role !== 'guest') return;
        stageCursor = message.stageId;
        pushStatus();
        return;
      case 'match_start':
        if (role === 'guest' && prepareMatch(message)) launchMatch(message);
        return;
      case 'match_ready': {
        const current = match;
        if (!current || message.matchId !== current.matchId) return;
        current.remoteReady = true;
        maybeStart(current);
        return;
      }
      case 'input_frame':
      case 'state_hash': {
        const current = match;
        if (!current) return;
        // 舊對局（matchId 不符）的殘留訊息由 Lockstep 靜默忽略。
        const received = current.lockstep.receive(message);
        if (!received.ok) {
          failWith(received.error.code, 'match');
          return;
        }
        if (message.type !== 'state_hash' || message.matchId !== current.matchId) return;
        if (current.lockstep.desync !== null) {
          failWith('desync', 'match');
          return;
        }
        current.lastRemoteHashFrame = Math.max(current.lastRemoteHashFrame ?? 0, message.frame);
        updateSyncedTick(current);
        return;
      }
      case 'pause_state':
        remotePaused = message.paused;
        syncPause();
        return;
      case 'rematch_vote': {
        const current = match;
        if (!current || message.matchId !== current.matchId) return;
        votes[localSlot === 0 ? 1 : 0] = message.choice;
        pushStatus();
        evaluateVotes();
        return;
      }
      case 'return_to':
        if (role === 'guest') handleReturnTo(message.screen);
        return;
    }
  };

  // ---------------------------------------------------------------------------
  // 連線生命週期
  // ---------------------------------------------------------------------------

  const handleOpen = (): void => {
    const current = peer;
    if (disposed || connected || !current) return;
    connected = true;
    lastError = null;
    localSlot = current.localSlot;
    resetRoom();
    matchCounter = 0;
    step = 'connected';
    error = null;
    emitLobby();
    // 先推狀態再換頁：UI 建立選角畫面時已知道本機角色與對手初始狀態。
    pushStatus();
    host.dispatch({ type: 'lan_connected', localSlot });
  };

  const handleClose = (info: LanCloseInfo): void => {
    if (disposed) return;
    // 先看本機 Lockstep 的 desync 旗標（receive／commit 當下同步設定）：對手先比對出不一致而離開時，
    // 本機同樣顯示「不同步」而不是「對手已離開」。
    const desynced = match?.lockstep.desync != null || info.remoteReason === 'desync';
    failWith(desynced ? 'desync' : info.code, connected ? 'match' : 'lobby');
  };

  const attach = (created: LanPeer): void => {
    peer = created;
    peerClosed = false;
    listeners = [
      created.on('open', handleOpen),
      created.on('message', handleMessage),
      created.on('rtt', () => pushStatus()),
      created.on('close', handleClose),
    ];
    if (created.state === 'open') handleOpen();
  };

  const peerOptions = (): LanPeerOptions => ({ ...deps.peerOptions, build: deps.build });

  const startHost = (): void => {
    releasePeer();
    endMatch();
    role = 'host';
    step = 'host_gathering';
    error = null;
    lastError = null;
    offerCode = null;
    peerClosed = false;
    emitLobby();
    const token = generation;
    let pending: Promise<LanHostPeer>;
    try {
      pending = deps.createHost(peerOptions());
    } catch (cause) {
      pending = Promise.reject(cause);
    }
    pending.then(
      (created) => {
        if (disposed || token !== generation) {
          created.dispose();
          return;
        }
        attach(created);
        hostPeer = created;
        if (connected) return;
        step = 'host_offer';
        emitLobby();
      },
      (cause: unknown) => {
        if (disposed || token !== generation) return;
        failWith(errorCodeOf(cause), 'lobby');
      },
    );
  };

  const startGuestJoin = (code: string): void => {
    releasePeer();
    endMatch();
    role = 'guest';
    offerCode = code;
    step = 'guest_gathering';
    error = null;
    emitLobby();
    const token = generation;
    let pending: Promise<LanGuestPeer>;
    try {
      pending = deps.joinHost(code, peerOptions());
    } catch (cause) {
      pending = Promise.reject(cause);
    }
    pending.then(
      (created) => {
        if (disposed || token !== generation) {
          created.dispose();
          return;
        }
        attach(created);
        if (connected) return;
        // 之後由 open／close 事件接手（等房主套用 Answer）。
        step = 'guest_answer';
        emitLobby();
      },
      (cause: unknown) => {
        if (disposed || token !== generation) return;
        const code = errorCodeOf(cause);
        if (NET_ERROR_CATEGORY[code] === 'code') {
          step = 'guest_scan';
          offerCode = null;
          reportCodeError(code);
        } else failWith(code, 'lobby');
      },
    );
  };

  const submitCode = (text: string): void => {
    if (role === 'host' && step === 'host_offer' && hostPeer) {
      const resolved = resolveSubmittedCode(text, 'answer');
      if (!resolved.ok) {
        reportCodeError(resolved.error);
        return;
      }
      const target = hostPeer;
      const token = generation;
      error = null;
      step = 'host_connecting';
      emitLobby();
      target.acceptAnswer(resolved.code).catch((cause: unknown) => {
        if (disposed || token !== generation || peer !== target) return;
        // 連線已關閉的失敗由 close 事件處理；這裡只剩「連線還在但這組碼不被接受」。
        if (target.state === 'closed') return;
        step = 'host_offer';
        reportCodeError(errorCodeOf(cause));
      });
      return;
    }
    if (role === 'guest' && step === 'guest_scan') {
      const resolved = resolveSubmittedCode(text, 'offer');
      if (!resolved.ok) {
        reportCodeError(resolved.error);
        return;
      }
      startGuestJoin(resolved.code);
    }
  };

  const regenerate = (): void => {
    if (role === 'host' && (step === 'host_offer' || step === 'host_connecting' || step === 'failed')) {
      startHost();
      return;
    }
    if (role !== 'guest') return;
    if (step === 'guest_answer' && offerCode) {
      startGuestJoin(offerCode);
      return;
    }
    if (step === 'failed') {
      // 舊 Offer 多半已失效：回到等待房主新連線碼。
      releasePeer();
      step = 'guest_scan';
      error = null;
      offerCode = null;
      peerClosed = false;
      emitLobby();
    }
  };

  /** 連線後主動離開：對手收到 leave；本機回大廳起點。 */
  const leaveRoom = (): void => {
    const inRoom = isLanRoom(host.getFlow());
    resetToChoose();
    if (inRoom) host.dispatch({ type: 'lan_exit' });
  };

  // ---------------------------------------------------------------------------
  // UI 意圖
  // ---------------------------------------------------------------------------

  const handleLobbyIntent = (intent: UiIntent): boolean => {
    switch (intent.type) {
      case 'lan_create':
        startHost();
        return true;
      case 'lan_join':
        releasePeer();
        endMatch();
        role = 'guest';
        step = 'guest_scan';
        error = null;
        lastError = null;
        offerCode = null;
        peerClosed = false;
        emitLobby();
        return true;
      case 'lan_submit_code':
        submitCode(intent.text);
        return true;
      case 'lan_regenerate':
        regenerate();
        return true;
      case 'lan_reset':
      case 'lan_leave':
        resetToChoose();
        return true;
      case 'lan_select_cursor':
      case 'lan_select_lock':
      case 'lan_stage_cursor':
        return true;
      default:
        // back（回模式選擇）與 to_title 照常交給流程；peer 在 onFlowChanged 釋放。
        return false;
    }
  };

  const handleRoomIntent = (intent: UiIntent, flow: FlowState): boolean => {
    switch (intent.type) {
      case 'lan_select_cursor':
        if (flow.screen !== 'character_select' || localLocked) return true;
        localCursor = intent.fighterId;
        send({ type: 'select_cursor', fighterId: intent.fighterId });
        return true;
      case 'lan_select_lock':
        if (flow.screen !== 'character_select') return true;
        localCursor = intent.fighterId;
        localLocked = intent.locked;
        send({ type: 'select_lock', fighterId: intent.fighterId, locked: intent.locked });
        hostAdvanceIfBothLocked();
        return true;
      case 'lan_stage_cursor':
        if (role !== 'host' || flow.screen !== 'stage_select') return true;
        stageCursor = intent.stageId;
        send({ type: 'stage_cursor', stageId: intent.stageId });
        pushStatus();
        return true;
      case 'confirm_stage': {
        if (role !== 'host' || flow.screen !== 'stage_select') return true;
        const [a, b] = flow.fighters;
        if (!a || !b) return true;
        send({ type: 'stage_confirm', stageId: intent.stageId });
        hostStartMatch([a, b], intent.stageId);
        return true;
      }
      case 'confirm_fighters':
        // 區網選角以 lan_select_lock 雙方鎖定推進，不接受單機的一次確認。
        return true;
      case 'back':
        if (flow.screen === 'character_select') leaveRoom();
        else if (flow.screen === 'stage_select') {
          if (role === 'host') hostGoto('character_select');
          else guestRequestUnlock();
        }
        return true;
      case 'pause':
        requestPause('user');
        return true;
      case 'resume':
        resumeLocal();
        return true;
      case 'rematch':
      case 'reselect_fighters':
      case 'reselect_stage': {
        // 暫停選單不提供這三項（只有結算畫面可投票）。
        const choice = REMATCH_CHOICE_OF[intent.type];
        if (choice) castVote(choice);
        return true;
      }
      case 'lan_leave':
      case 'lan_reset':
        leaveRoom();
        return true;
      case 'lan_create':
      case 'lan_join':
      case 'lan_submit_code':
      case 'lan_regenerate':
        return true;
      default:
        // to_title、設定、音效、展示台預覽等照常處理；回標題時 peer 在 onFlowChanged 釋放。
        return false;
    }
  };

  // ---------------------------------------------------------------------------
  // 除錯快照
  // ---------------------------------------------------------------------------

  const connectionState = (): LanConnectionState => {
    switch (step) {
      case 'host_gathering':
      case 'guest_gathering':
        return 'gathering';
      case 'host_offer':
        return 'awaiting_answer';
      case 'host_connecting':
      case 'guest_answer':
        return 'connecting';
      case 'connected':
        return 'open';
      case 'failed':
        return 'closed';
      default:
        return 'idle';
    }
  };

  const dataChannelState = (): LanDataChannelState => {
    if (peer) return peer.state;
    return step === 'failed' && peerClosed ? 'closed' : 'none';
  };

  return {
    get lobby() {
      return lobbyModel();
    },
    get status() {
      return status;
    },
    get connected() {
      return connected;
    },
    get localPaused() {
      return localPaused;
    },
    get driver() {
      return matchDriver;
    },
    handleIntent(intent) {
      if (disposed) return false;
      const flow = host.getFlow();
      if (flow.screen === 'lan_lobby') return handleLobbyIntent(intent);
      if (isLanRoom(flow) && connected) return handleRoomIntent(intent, flow);
      // 非區網流程：lan_* 意圖一律吞掉，其餘照常。
      return intent.type.startsWith('lan_');
    },
    notifyLocalReady() {
      const current = match;
      if (disposed || !current || current.localReady) return;
      current.localReady = true;
      send({ type: 'match_ready', matchId: current.matchId });
      if (match === current) maybeStart(current);
    },
    notifyLoadFailed() {
      if (disposed || !connected) return;
      failWith('invalid_state', 'match', LOAD_FAILED_MESSAGE);
    },
    requestPause,
    togglePause() {
      if (localPaused) resumeLocal();
      else requestPause('user');
    },
    syncPause,
    onFlowChanged(prev, next) {
      if (disposed) return;
      if (!isLanFlow(next)) {
        // 回標題／模式選擇：釋放連線（對手收到 leave）。
        if (peer || role || step !== 'choose' || match) resetToChoose();
        return;
      }
      // 從模式選擇重新進大廳：一律是新房間。
      if (next.screen === 'lan_lobby' && prev.screen === 'mode_select' && (peer || role || step !== 'choose')) {
        resetToChoose();
        return;
      }
      if (prev.screen === 'battle' && next.screen !== 'battle' && (localPaused || remotePaused)) {
        localPaused = false;
        remotePaused = false;
        pushStatus();
      }
    },
    snapshot() {
      const rtt = peer?.rttMs ?? null;
      const current = match;
      return {
        role,
        localSlot,
        connectionState: connectionState(),
        dataChannelState: dataChannelState(),
        rttMs: rtt === null ? null : Math.round(rtt),
        inputDelayFrames: current?.lockstep.inputDelayFrames ?? DEFAULT_INPUT_DELAY_FRAMES,
        waitingRemote: current ? (current.started ? current.stalledSteps > 0 : current.localReady) : false,
        desynced: lastError === 'desync' || current?.lockstep.desync != null,
        pausedBy: pausedBy(),
        lastSyncedTick,
        lobbyStep: step,
        localCode: lobbyModel().localCode,
        matchId: current?.matchId ?? null,
        lastError,
      };
    },
    dispose() {
      if (disposed) return;
      releasePeer();
      endMatch();
      disposed = true;
    },
  };
}
