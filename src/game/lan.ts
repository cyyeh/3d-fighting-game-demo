/** 星狀房間控制器。房主擁有名冊、場地及場次，畫面轉移由 flow reducer 處理。 */
import {
  DEFAULT_HASH_INTERVAL_FRAMES, DEFAULT_INPUT_DELAY_FRAMES, NET_ERROR_CATEGORY, NetError,
  createLanRoomHost, joinLanRoom, decodeConnectionCode, extractConnectionCode, isNetError,
  type LanCloseInfo, type LanRoomGuest, type LanRoomHost, type LanRoomOptions,
  type NetErrorCode, type PauseReason, type ReturnScreen, type RoomGuestMessage, type RoomHostMessage,
  type RoomMatchStartMessage, type RoomPhase, type RoomRosterSeat, type RoomRosterSeats,
  type SdpKind,
} from '../net';
import {
  GUEST_SEAT_INDICES, ROOM_SEAT_INDICES, defaultMatchRulesFor, roomSyncModeFor, validateBattleLineup,
  type BattleFormat, type FighterId, type GuestSeatIndex, type PlayerSlot, type RoomSeatIndex,
  type RoomRole, type StageId, type TeamId,
} from '../types/combat';
import type {
  LanConnectionState, LanDebugSnapshot, LanErrorInfo, LanLobbyModel, LanLobbyStep, LanRole,
  LanRoomStatus, LanSeatView, LanStatus, UiIntent,
} from './contracts';
import { isLanFlow, type FlowEvent, type FlowState } from './flow';
import { createRoomMatch, LAN_WAIT_HINT_STEPS, type RoomMatch } from './roomMatch';

export { LAN_WAIT_HINT_STEPS };
export const LAN_READY_TIMEOUT_MS = 20_000;

export interface LanTimers {
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface LanControllerDeps {
  createHost?: typeof createLanRoomHost;
  joinRoom?: typeof joinLanRoom;
  random(): number;
  now?(): number;
  build: string;
  timers: LanTimers;
  peerOptions?: LanRoomOptions;
}

export interface LanControllerHost {
  getFlow(): FlowState;
  dispatch(event: FlowEvent): void;
  onLobby(lobby: LanLobbyModel): void;
  onStatus(status: LanStatus | null): void;
  canPause(): boolean;
}

export type LanController = ReturnType<typeof createLanController>;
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
const READY_TIMEOUT_MESSAGE = '房主載入對戰逾時，房間已關閉。';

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

const EMPTY_SEAT: RoomRosterSeat = {
  occupied: false, connected: false, role: 'fighter', team: null, fighterId: null, locked: false,
};

function emptyRoster(): RoomRosterSeats {
  return [EMPTY_SEAT, EMPTY_SEAT, EMPTY_SEAT, EMPTY_SEAT, EMPTY_SEAT, EMPTY_SEAT, EMPTY_SEAT, EMPTY_SEAT];
}

function lineup<T>(values: readonly T[]): [T, T, ...T[]] {
  return [values[0]!, values[1]!, ...values.slice(2)];
}

export function createLanController(deps: LanControllerDeps, host: LanControllerHost) {
  let disposed = false;
  let generation = 0;
  let roomHost: LanRoomHost | null = null;
  let guest: LanRoomGuest | null = null;
  let role: LanRole | null = null;
  let selfSeat: RoomSeatIndex | null = null;
  let step: LanLobbyStep = 'choose';
  let error: LanErrorInfo | null = null;
  let lastError: NetErrorCode | null = null;
  let status: LanStatus | null = null;
  let statusKey = '';
  let lobbyKey = '';
  let lastSyncedBeforeExit: number | null = null;
  let roster = emptyRoster();
  let revision = -1;
  let phase: RoomPhase = 'lobby';
  let format: BattleFormat = 'ffa';
  let stageCursor: StageId | null = null;
  let pairingSeat: GuestSeatIndex | null = null;
  let offerBySeat = new Map<GuestSeatIndex, string | null>();
  const pendingOffers = new Map<GuestSeatIndex, Promise<string>>();
  let submittedOffer: string | null = null;
  let notice: LanRoomStatus['notice'] = null;
  let noticeTimer: unknown = null;
  let readyTimer: unknown = null;
  let match: RoomMatch | null = null;
  let matchCounter = 0;
  let guestFinished = false;
  let paused = false;
  let guestMenu = false;
  const expired = new Set<RoomSeatIndex>();
  const peerOptions = { ...deps.peerOptions, build: deps.build };
  const now = deps.now ?? (() => performance.now());

  const legacySlot = (): PlayerSlot => role === 'guest' ? 1 : 0;
  const fighterSeats = (): RoomSeatIndex[] =>
    ROOM_SEAT_INDICES.filter((seat) => roster[seat].connected && roster[seat].role === 'fighter');
  const teamList = (seats: readonly RoomSeatIndex[]): TeamId[] | null =>
    format !== 'ffa' && seats.every((seat) => roster[seat].team !== null)
      ? seats.map((seat) => roster[seat].team!) : null;
  const lockedFighters = () => {
    const seats = fighterSeats();
    if (validateBattleLineup(format, seats.length, teamList(seats))) return null;
    const ids = seats.map((seat) => roster[seat].locked ? roster[seat].fighterId : null);
    return ids.every((id) => id !== null) ? lineup(ids) : null;
  };

  const rtt = (seat: RoomSeatIndex): number | null => {
    const ms = roomHost && seat !== 0 ? roomHost.seatRttMs(seat)
      : guest && seat === selfSeat ? guest.rttMs : null;
    return ms === null ? null : Math.round(ms);
  };

  const roomStatus = (): LanRoomStatus | null => {
    if (selfSeat === null) return null;
    const local = selfSeat;
    const seats: LanSeatView[] = ROOM_SEAT_INDICES.map((seat) => {
      const member = roster[seat];
      const slot = match?.start.slotSeats.indexOf(seat) ?? -1;
      return {
        seat,
        self: seat === local,
        state: member.connected ? 'open' : member.occupied ? 'closed'
          : (seat !== 0 ? roomHost?.seatState(seat) : undefined) ?? 'empty',
        role: member.occupied ? member.role : null,
        team: member.team,
        fighterId: member.fighterId,
        locked: member.locked,
        rttMs: rtt(seat),
        fighterSlot: slot < 0 ? null : slot as LanSeatView['fighterSlot'],
      };
    });
    const fighters = fighterSeats();
    const memberCount = roster.filter((seat) => seat.connected).length;
    const lineupIssue = validateBattleLineup(format, fighters.length, teamList(fighters));
    return {
      selfSeat: local, isHost: role === 'host', phase, format, seats, memberCount,
      fighterCount: fighters.length, spectatorCount: memberCount - fighters.length,
      lineupIssue, canStart: role === 'host' && lineupIssue === null,
      syncMode: match?.start.syncMode ?? roomSyncModeFor(memberCount, fighters),
      localRole: roster[local].role, localFighterSlot: match?.info.localSlot ?? null,
      pairingSeat, notice: notice ? { ...notice } : null,
    };
  };

  const connected = (): boolean => !!roomHost || (!!guest && guest.state === 'open' && selfSeat !== null);

  const connection = (): LanConnectionState => {
    switch (step) {
      case 'host_gathering':
      case 'guest_gathering': return 'gathering';
      case 'host_offer': return 'awaiting_answer';
      case 'host_connecting':
      case 'guest_answer': return 'connecting';
      case 'failed': return 'closed';
      case 'room': return 'open';
      default: return 'idle';
    }
  };

  const lobbyModel = (): LanLobbyModel => ({
    step, role, error,
    localCode: step === 'host_offer' && pairingSeat !== null ? offerBySeat.get(pairingSeat) ?? null
      : step === 'guest_answer' ? guest?.localCode ?? null : null,
    expects: step === 'host_offer' ? 'answer' : step === 'guest_scan' ? 'offer' : null,
  });

  const emit = (): void => {
    const room = roomStatus();
    const remote = role === 'host' ? room?.seats.find((seat) => !seat.self && seat.state === 'open')?.seat : 0;
    const remoteSeat = remote === undefined ? EMPTY_SEAT : roster[remote];
    const next: LanStatus | null = room && role ? {
      role, localSlot: legacySlot(), connection: connection(),
      rttMs: role === 'guest' ? rtt(room.selfSeat) : remote === undefined ? null : rtt(remote),
      inputDelayFrames: match?.start.inputDelayFrames ?? DEFAULT_INPUT_DELAY_FRAMES,
      remoteSelect: { cursor: remoteSeat.fighterId, locked: remoteSeat.locked },
      stageCursor,
      wait: match?.ready.has(room.selfSeat) && !match.started ? 'loading'
        : (match?.waitingSteps ?? 0) >= LAN_WAIT_HINT_STEPS ? 'input' : 'none',
      pausedBy: paused ? 0 : null,
      votes: [null, null], room,
    } : null;
    const key = JSON.stringify(next);
    if (key !== statusKey) {
      status = next;
      statusKey = key;
      host.onStatus(status);
    }
    const lobby = lobbyModel();
    const nextLobbyKey = JSON.stringify(lobby);
    if (nextLobbyKey !== lobbyKey) {
      lobbyKey = nextLobbyKey;
      host.onLobby(lobby);
    }
  };

  function publish(): void {
    roomHost?.broadcast({ type: 'room_roster', rev: ++revision, phase, format, seats: roster });
    emit();
  }

  function note(seat: RoomSeatIndex, event: NonNullable<LanRoomStatus['notice']>['event']): void {
    if (noticeTimer !== null) deps.timers.clearTimeout(noticeTimer);
    notice = { seat, event };
    noticeTimer = deps.timers.setTimeout(() => {
      noticeTimer = null;
      notice = null;
      emit();
    }, 4_000);
  }

  function publishNotice(seat: RoomSeatIndex, event: NonNullable<LanRoomStatus['notice']>['event']): void {
    note(seat, event);
    roomHost?.broadcast({ type: 'room_seat_event', seat, event });
  }

  function setSeat(seat: RoomSeatIndex, member: RoomRosterSeat): void {
    const next = [...roster] as [...RoomRosterSeats];
    next[seat] = member;
    roster = next;
  }

  function clearReadyTimer(): void {
    if (readyTimer === null) return;
    deps.timers.clearTimeout(readyTimer);
    readyTimer = null;
  }

  function clearMatch(): void {
    clearReadyTimer();
    match?.dispose();
    match = null;
    guestFinished = false;
    paused = false;
    guestMenu = false;
    expired.clear();
  }

  function reset(): void {
    generation++;
    const oldHost = roomHost;
    const oldGuest = guest;
    roomHost = null;
    guest = null;
    clearMatch();
    if (noticeTimer !== null) deps.timers.clearTimeout(noticeTimer);
    noticeTimer = null;
    notice = null;
    role = null;
    selfSeat = null;
    step = 'choose';
    error = null;
    lastError = null;
    lastSyncedBeforeExit = null;
    pairingSeat = null;
    offerBySeat = new Map();
    pendingOffers.clear();
    submittedOffer = null;
    roster = emptyRoster();
    revision = -1;
    phase = 'lobby';
    format = 'ffa';
    stageCursor = null;
    oldHost?.dispose();
    oldGuest?.dispose();
  }

  function fail(code: NetErrorCode, errorPhase: LanErrorInfo['phase'] = selfSeat === null ? 'lobby' : 'match', message?: string): void {
    const lastRole = role;
    const lastSyncedTick = match?.lastSyncedTick ?? null;
    reset();
    lastSyncedBeforeExit = lastSyncedTick;
    role = lastRole;
    step = 'failed';
    lastError = code;
    error = { code, category: NET_ERROR_CATEGORY[code], message: message ?? lanErrorMessage(code), recoverable: false, phase: errorPhase };
    emit();
    host.dispatch({ type: 'lan_exit' });
  }

  function roomScreen(screen: 'lan_lobby' | 'character_select' | 'stage_select'): void {
    const local = selfSeat === null ? null : roster[selfSeat].fighterId;
    const remote = ROOM_SEAT_INDICES.find((seat) => seat !== selfSeat && roster[seat].connected && roster[seat].role === 'fighter');
    const other = remote === undefined ? null : roster[remote].fighterId;
    const fighters = screen === 'stage_select' ? lockedFighters() ?? undefined : undefined;
    if (screen === 'stage_select' && !fighters) return;
    host.dispatch({
      type: 'lan_room_screen', screen, localSlot: legacySlot(),
      selection: role === 'host' ? [local, other] : [other, local],
      fighters, stageId: stageCursor,
    });
  }

  function editSelectionPhase(): void {
    if (phase !== 'character_select' && phase !== 'stage_select') {
      publish();
      return;
    }
    const target = lockedFighters() ? 'stage_select' : 'character_select';
    const changed = target !== phase;
    phase = target;
    publish();
    if (changed) roomScreen(target);
  }

  function closePairing(): void {
    pairingSeat = null;
    step = 'room';
    error = null;
    lastError = null;
  }

  function seatOpened(seat: GuestSeatIndex): void {
    offerBySeat.delete(seat);
    if (pairingSeat === seat) closePairing();
    setSeat(seat, { ...EMPTY_SEAT, occupied: true, connected: true });
    publish();
    publishNotice(seat, 'joined');
    emit();
  }

  function seatClosed(seat: GuestSeatIndex, info: LanCloseInfo): void {
    offerBySeat.delete(seat);
    if (pairingSeat === seat) {
      closePairing();
      if (info.code !== 'disposed') {
        lastError = info.code;
        error = { code: info.code, category: NET_ERROR_CATEGORY[info.code], message: lanErrorMessage(info.code), phase: 'lobby', recoverable: false };
        if (!roster[seat].connected && roomHost?.openSeats().length === 0) step = 'failed';
      }
    }
    if (!roster[seat].connected) {
      emit();
      return;
    }

    const keep = match?.start.slotSeats.includes(seat) && phase !== 'lobby';
    setSeat(seat, keep ? { ...roster[seat], connected: false } : EMPTY_SEAT);
    match?.drop(seat);
    const event = expired.has(seat) || info.code === 'peer_timeout' ? 'timeout'
      : info.code === 'room_kicked' ? 'kicked' : 'left';
    publishNotice(seat, event);
    if (keep && paused && phase === 'battle') setPause(false, 'user');
    if (phase === 'loading') maybeGo();
    maybeResult();
    editSelectionPhase();
  }

  function openSeat(seat: GuestSeatIndex, regenerate = false): void {
    const owner = roomHost;
    if (!owner || phase !== 'lobby' || owner.seatState(seat) === 'open') return;
    pairingSeat = seat;
    error = null;
    const current = offerBySeat.get(seat);
    if (!regenerate && offerBySeat.has(seat)) {
      step = owner.seatState(seat) === 'connecting' ? 'host_connecting' : current ? 'host_offer' : 'host_gathering';
      emit();
      return;
    }
    // Release first so the old entry's close callback cannot clear the new offer.
    if (regenerate) {
      pairingSeat = null;
      owner.releaseSeat(seat, 'regenerate');
      pairingSeat = seat;
    }
    const book = offerBySeat;
    book.set(seat, null);
    step = 'host_gathering';
    emit();
    const operation = owner.openSeat(seat);
    pendingOffers.set(seat, operation);
    operation.then((code) => {
      if (offerBySeat !== book || pendingOffers.get(seat) !== operation) return;
      pendingOffers.delete(seat);
      book.set(seat, code);
      if (pairingSeat === seat) step = 'host_offer';
      emit();
    }, (cause: unknown) => {
      if (offerBySeat !== book || pendingOffers.get(seat) !== operation) return;
      pendingOffers.delete(seat);
      book.delete(seat);
      if (pairingSeat === seat) pairingFailure(errorCodeOf(cause));
    });
  }

  function pairingFailure(code: NetErrorCode): void {
    lastError = code;
    error = { code, category: NET_ERROR_CATEGORY[code], message: lanErrorMessage(code), recoverable: false, phase: 'lobby' };
    step = roomHost?.openSeats().length ? 'room' : 'failed';
    pairingSeat = null;
    emit();
  }

  function startHost(): void {
    reset();
    role = 'host';
    try {
      const owner = (deps.createHost ?? createLanRoomHost)(peerOptions);
      roomHost = owner;
      selfSeat = 0;
      setSeat(0, { ...EMPTY_SEAT, occupied: true, connected: true });
      owner.on('seat_open', (seat) => { if (roomHost === owner) seatOpened(seat); });
      owner.on('seat_closed', (seat, info) => { if (roomHost === owner) seatClosed(seat, info); });
      owner.on('message', (seat, msg) => { if (roomHost === owner) receiveGuest(seat, msg); });
      owner.on('rtt', () => { if (roomHost === owner) emit(); });
      openSeat(1);
    } catch (cause) {
      fail(errorCodeOf(cause), 'lobby');
    }
  }

  function join(code: string): void {
    const attempt = ++generation;
    const previous = guest;
    guest = null;
    previous?.dispose();
    submittedOffer = code;
    error = null;
    lastError = null;
    step = 'guest_gathering';
    emit();
    const close = (info: LanCloseInfo): void => {
      if (generation !== attempt) return;
      const kicked = notice?.seat === selfSeat && notice?.event === 'kicked';
      const code = kicked ? 'room_kicked'
        : selfSeat !== null && NET_ERROR_CATEGORY[info.code] === 'network' && info.code !== 'room_kicked'
          ? 'room_host_left' : info.code;
      fail(code);
    };
    (deps.joinRoom ?? joinLanRoom)(code, peerOptions).then((created) => {
      if (generation !== attempt || disposed) {
        created.dispose();
        return;
      }
      guest = created;
      created.on('message', receiveHost);
      created.on('close', close);
      created.on('rtt', emit);
      step = 'guest_answer';
      emit();
      // A transport may already have closed before the listener was installed.
      void created.waitForOpen().catch((cause: unknown) => {
        if (generation === attempt) fail(errorCodeOf(cause), 'lobby');
      });
    }, (cause: unknown) => {
      if (generation === attempt) fail(errorCodeOf(cause), 'lobby');
    });
  }

  function submit(text: string): void {
    const expected = lobbyModel().expects;
    if (!expected) return;
    const code = resolveSubmittedCode(text, expected);
    if (!code.ok) {
      lastError = code.error;
      error = { code: code.error, category: NET_ERROR_CATEGORY[code.error], message: lanErrorMessage(code.error), recoverable: true, phase: 'lobby' };
      emit();
      return;
    }
    if (expected === 'offer') {
      join(code.code);
      return;
    }
    const owner = roomHost;
    const seat = pairingSeat;
    if (!owner || seat === null) return;
    const offer = offerBySeat.get(seat);
    lastError = null;
    step = 'host_connecting';
    error = null;
    emit();
    void owner.acceptSeatAnswer(seat, code.code).catch((cause: unknown) => {
      if (roomHost === owner && pairingSeat === seat && offerBySeat.get(seat) === offer) {
        pairingFailure(errorCodeOf(cause));
      }
    });
  }

  function sendMatch(message: RoomGuestMessage | RoomHostMessage): void {
    if (message.type === 'room_input') guest?.send(message);
    else if (message.type === 'room_snapshot') roomHost?.broadcast(message);
    else if (message.type === 'input_frame' || message.type === 'state_hash') {
      const seat = match?.start.slotSeats[1];
      if (roomHost && seat) roomHost.send(seat, message);
      else guest?.send(message);
    }
  }

  function prepare(start: RoomMatchStartMessage): void {
    if (selfSeat === null) return;
    clearMatch();
    match = createRoomMatch(start, {
      selfSeat, now, send: sendMatch, onWaitChanged: emit, fail: (code) => fail(code, 'match'),
    });
    stageCursor = start.stageId;
    phase = 'loading';
  }

  function load(start: RoomMatchStartMessage): void {
    if (!match || match.start !== start) return;
    emit();
    host.dispatch({ type: 'lan_match_start', fighters: start.fighters, stageId: start.stageId, seed: start.seed, room: match.info });
  }

  function startMatch(stageId: StageId): void {
    if (!roomHost) return;
    const fighters = lockedFighters();
    if (!fighters) return;
    const seats = fighterSeats();
    const teams = teamList(seats);
    const start: RoomMatchStartMessage = {
      type: 'room_match_start', matchId: ++matchCounter, fighters, stageId, format,
      syncMode: roomSyncModeFor(roster.filter((seat) => seat.connected).length, seats),
      slotSeats: lineup(seats), teams: teams ? lineup(teams) : null,
      seed: deps.random() >>> 0, rules: defaultMatchRulesFor(format, fighters.length),
      snapshotHz: 30, inputDelayFrames: DEFAULT_INPUT_DELAY_FRAMES, hashIntervalFrames: DEFAULT_HASH_INTERVAL_FRAMES,
    };
    prepare(start);
    const current = match;
    readyTimer = deps.timers.setTimeout(() => {
      readyTimer = null;
      if (match !== current || !current || !roomHost) return;
      if (!current.ready.has(0)) {
        fail('peer_timeout', 'match', READY_TIMEOUT_MESSAGE);
        return;
      }
      for (const seat of current.start.slotSeats) {
        if (seat !== 0 && roster[seat].connected && !current.ready.has(seat)) expired.add(seat);
      }
      for (const seat of expired) if (seat !== 0) roomHost.releaseSeat(seat, 'kick');
      maybeGo();
    }, LAN_READY_TIMEOUT_MS);
    publish();
    roomHost.broadcast(start);
    load(start);
  }

  function maybeGo(): void {
    const current = match;
    if (!roomHost || !current || current.started || !current.ready.has(0)) return;
    if (current.start.slotSeats.some((seat) => roster[seat].connected && !current.ready.has(seat))) return;
    clearReadyTimer();
    current.go();
    phase = 'battle';
    roomHost.broadcast({ type: 'room_go', matchId: current.start.matchId });
    publish();
    host.dispatch({ type: 'battle_loaded' });
  }

  function maybeResult(): void {
    if (!roomHost || !match?.localFinished || phase !== 'battle') return;
    // Wait for the guest's result acknowledgement on the ordered channel before
    // changing the transport phase, so in-flight lockstep frames remain valid.
    if (match.lockstepDriver && !guestFinished && roster[match.start.slotSeats[1]].connected) return;
    phase = 'result';
    publish();
  }

  function notifyLocalReady(): void {
    const current = match;
    if (!current || selfSeat === null || current.ready.has(selfSeat)) return;
    current.ready.add(selfSeat);
    if (roomHost) maybeGo();
    else {
      if (current.info.localSlot !== null) guest?.send({ type: 'room_ready', matchId: current.start.matchId });
      if (match === current && current.started) host.dispatch({ type: 'battle_loaded' });
    }
    emit();
  }

  function receiveHost(message: RoomHostMessage): void {
    switch (message.type) {
      case 'room_roster': {
        if (message.rev <= revision || guest?.seat == null) return;
        revision = message.rev;
        const previous = phase;
        selfSeat = guest.seat;
        phase = message.phase;
        format = message.format;
        roster = message.seats;
        step = 'room';
        error = null;
        if (phase !== previous && (phase === 'lobby' || phase === 'stage_select' || phase === 'character_select')) {
          clearMatch();
          emit();
          roomScreen(phase === 'lobby' ? 'lan_lobby' : phase);
        } else emit();
        return;
      }
      case 'room_stage':
        stageCursor = message.stageId;
        emit();
        return;
      case 'room_match_start':
        prepare(message);
        load(message);
        return;
      case 'room_go':
        if (match?.start.matchId !== message.matchId || match.started) return;
        match.go();
        phase = 'battle';
        emit();
        if (selfSeat !== null && match.ready.has(selfSeat)) host.dispatch({ type: 'battle_loaded' });
        return;
      case 'room_snapshot':
        match?.receiveSnapshot(message);
        return;
      case 'room_pause':
        paused = message.paused;
        syncPause();
        emit();
        return;
      case 'room_seat_event':
        note(message.seat, message.event);
        emit();
        return;
      case 'room_return_to':
        // The roster that follows carries the new phase and seat assignments.
        return;
      case 'input_frame':
      case 'state_hash':
        match?.receiveLockstep(message);
        return;
    }
  }

  const canChangeRole = (): boolean => phase === 'lobby' || phase === 'character_select' || phase === 'result';
  const canChangeTeam = (): boolean => canChangeRole() || phase === 'stage_select';

  function changeRole(seat: RoomSeatIndex, next: RoomRole): void {
    if (!canChangeRole() || !roster[seat].connected || roster[seat].role === next) return;
    const member = roster[seat];
    setSeat(seat, { ...member, role: next, team: null, locked: false });
    editSelectionPhase();
  }

  function changeTeam(seat: RoomSeatIndex, team: TeamId): void {
    if (!canChangeTeam() || format === 'ffa' || !roster[seat].connected || roster[seat].role !== 'fighter') return;
    setSeat(seat, { ...roster[seat], team });
    editSelectionPhase();
  }

  function select(seat: RoomSeatIndex, fighterId: FighterId, locked: boolean): void {
    const member = roster[seat];
    if (!member.connected || member.role !== 'fighter') return;
    if (phase !== 'character_select' && !(phase === 'stage_select' && member.locked && !locked)) return;
    if (member.locked && (locked || fighterId !== member.fighterId)) return;
    setSeat(seat, { ...member, fighterId, locked });
    editSelectionPhase();
  }

  function receiveGuest(seat: GuestSeatIndex, message: RoomGuestMessage): void {
    switch (message.type) {
      case 'room_set_role':
        changeRole(seat, message.role);
        return;
      case 'room_set_team':
        changeTeam(seat, message.team);
        return;
      case 'room_select':
        select(seat, message.fighterId, message.locked);
        return;
      case 'room_ready':
        if (message.matchId !== match?.start.matchId || !match.start.slotSeats.includes(seat)) return;
        if (!match.started) {
          match.ready.add(seat);
          maybeGo();
        } else if (match.lockstepDriver) {
          guestFinished = true;
          maybeResult();
        }
        return;
      case 'room_input':
        match?.receiveInput(seat, message);
        return;
      case 'input_frame':
      case 'state_hash':
        if (match?.start.slotSeats[1] === seat) match.receiveLockstep(message);
        return;
    }
  }

  function finish(): void {
    if (!match || match.localFinished) return;
    match.finish();
    paused = false;
    guestMenu = false;
    if (roomHost) maybeResult();
    else if (match.lockstepDriver) guest?.send({ type: 'room_ready', matchId: match.start.matchId });
    emit();
  }

  function returnTo(screen: ReturnScreen): void {
    if (!roomHost) return;
    clearMatch();
    for (const seat of ROOM_SEAT_INDICES) {
      const member = roster[seat];
      if (!member.connected) setSeat(seat, EMPTY_SEAT);
      else if (screen !== 'stage_select') setSeat(seat, { ...member, locked: false });
    }
    phase = screen;
    roomHost.broadcast({ type: 'room_return_to', screen });
    publish();
    roomScreen(screen === 'lobby' ? 'lan_lobby' : screen);
  }

  function startSelect(): void {
    if (!roomHost || phase !== 'lobby' || !roomStatus()?.canStart) return;
    for (const seat of GUEST_SEAT_INDICES) {
      if (roomHost.seatState(seat) !== 'open') {
        pendingOffers.delete(seat);
        roomHost.releaseSeat(seat, 'user');
      }
    }
    offerBySeat.clear();
    closePairing();
    returnTo('character_select');
  }

  function leave(): void {
    reset();
    emit();
    host.dispatch({ type: 'lan_exit' });
  }

  function syncPause(): void {
    if (host.getFlow().screen === 'battle') host.dispatch({ type: paused ? 'pause' : 'resume' });
  }

  function setPause(value: boolean, reason: PauseReason): void {
    if (!roomHost || phase !== 'battle' || paused === value) return;
    paused = value;
    roomHost.broadcast({ type: 'room_pause', paused, reason });
    syncPause();
    emit();
  }

  function requestPause(reason: PauseReason): void {
    if (host.canPause()) setPause(true, reason);
  }

  function togglePause(): void {
    if (!host.canPause()) return;
    if (roomHost) setPause(!paused, 'user');
    else if (guest && !paused) {
      guestMenu = !guestMenu;
      emit();
    }
  }

  return {
    get lobby() { return lobbyModel(); },
    get status() { return status; },
    get connected() { return connected(); },
    get localPaused() { return roomHost ? paused : guestMenu; },
    get driver() { return match?.lockstepDriver ?? null; },
    get roomDriver() { return match?.driver ?? null; },
    get matchConfig() { return match?.config ?? null; },
    notifyLocalReady,
    notifyLoadFailed() { fail('webrtc_failed', 'match', LOAD_FAILED_MESSAGE); },
    requestPause,
    togglePause,
    syncPause,
    handleIntent(intent: UiIntent): boolean {
      if (disposed || !isLanFlow(host.getFlow())) return false;
      const inLobby = host.getFlow().screen === 'lan_lobby';
      switch (intent.type) {
        case 'lan_create':
          if (inLobby && !connected()) startHost();
          return true;
        case 'lan_join':
          if (inLobby && !connected()) {
            reset();
            role = 'guest';
            step = 'guest_scan';
            emit();
          }
          return true;
        case 'lan_submit_code':
          if (inLobby) submit(intent.text);
          return true;
        case 'lan_regenerate':
          if (inLobby && pairingSeat !== null) openSeat(pairingSeat, true);
          else if (inLobby && submittedOffer && !connected()) join(submittedOffer);
          return true;
        case 'lan_reset':
        case 'lan_leave':
          leave();
          return true;
        case 'lan_close_pairing':
          if (roomHost && pairingSeat !== null) {
            closePairing();
            emit();
          }
          return true;
        case 'lan_open_seat':
          openSeat(intent.seat);
          return true;
        case 'lan_release_seat':
          if (roomHost && phase !== 'battle' && phase !== 'loading') {
            pendingOffers.delete(intent.seat);
            roomHost.releaseSeat(intent.seat, 'kick');
            offerBySeat.delete(intent.seat);
            if (pairingSeat === intent.seat) closePairing();
            if (!roster[intent.seat].connected) setSeat(intent.seat, EMPTY_SEAT);
            publish();
          }
          return true;
        case 'lan_start_select':
          startSelect();
          return true;
        case 'lan_return_room':
          if (phase === 'result') returnTo('lobby');
          return true;
        case 'lan_set_format':
          if (roomHost && (canChangeRole() || phase === 'stage_select') && format !== intent.format) {
            format = intent.format;
            for (const seat of ROOM_SEAT_INDICES) setSeat(seat, { ...roster[seat], team: null });
            editSelectionPhase();
          }
          return true;
        case 'lan_set_role':
          if (roomHost) changeRole(0, intent.role);
          else if (canChangeRole()) guest?.send({ type: 'room_set_role', role: intent.role });
          return true;
        case 'lan_set_team':
          if (roomHost) changeTeam(intent.seat ?? 0, intent.team);
          else if (canChangeTeam() && (intent.seat === undefined || intent.seat === selfSeat)) {
            guest?.send({ type: 'room_set_team', team: intent.team });
          }
          return true;
        case 'lan_select_cursor':
        case 'lan_select_lock': {
          const locked = intent.type === 'lan_select_lock' && intent.locked;
          const member = selfSeat === null ? null : roster[selfSeat];
          if (member?.role !== 'fighter' || (intent.type === 'lan_select_cursor' && member.locked)) return true;
          if (roomHost) select(0, intent.fighterId, locked);
          else if (phase === 'character_select' || (phase === 'stage_select' && !locked)) {
            guest?.send({ type: 'room_select', fighterId: intent.fighterId, locked });
          }
          return true;
        }
        case 'confirm_fighters':
          return true;
        case 'lan_stage_cursor':
          if (roomHost && phase === 'stage_select') {
            stageCursor = intent.stageId;
            roomHost.broadcast({ type: 'room_stage', stageId: intent.stageId, confirmed: false });
            emit();
          }
          return true;
        case 'confirm_stage':
          if (phase === 'stage_select') startMatch(intent.stageId);
          return true;
        case 'pause':
          if (roomHost) requestPause('user');
          else if (!guestMenu) togglePause();
          return true;
        case 'resume':
          if (roomHost) setPause(false, 'user');
          else if (guestMenu) {
            guestMenu = false;
            emit();
          }
          return true;
        case 'rematch':
          if (phase === 'result' && stageCursor) {
            if (lockedFighters()) startMatch(stageCursor);
            else returnTo('character_select');
          }
          return true;
        case 'reselect_fighters':
          if (phase === 'result') returnTo('character_select');
          return true;
        case 'reselect_stage':
          if (phase === 'result') returnTo(lockedFighters() ? 'stage_select' : 'character_select');
          return true;
        case 'back':
          if (inLobby) return false;
          if (phase === 'stage_select' && roomHost) returnTo('character_select');
          else if (phase === 'character_select') leave();
          return true;
        default:
          return false;
      }
    },
    onFlowChanged(prev: FlowState, next: FlowState) {
      if (isLanFlow(prev) && !isLanFlow(next)) {
        reset();
        emit();
      } else if (prev.screen === 'battle' && next.screen === 'result') finish();
    },
    snapshot(): LanDebugSnapshot {
      const room = roomStatus();
      const dataChannelState = step === 'failed' ? 'closed' : guest?.state ?? (
        roomHost?.openSeats().length ? 'open' : roomHost ? 'connecting' : 'none'
      );
      return {
        role, localSlot: legacySlot(), connectionState: connection(), dataChannelState,
        rttMs: status?.rttMs ?? null, inputDelayFrames: match?.start.inputDelayFrames ?? DEFAULT_INPUT_DELAY_FRAMES,
        waitingRemote: status?.wait === 'loading' || (match?.waitingSteps ?? 0) > 0,
        desynced: lastError === 'desync', pausedBy: paused ? 0 : null, lastSyncedTick: match?.lastSyncedTick ?? lastSyncedBeforeExit,
        lobbyStep: step, localCode: lobbyModel().localCode, matchId: match?.start.matchId ?? null, lastError,
        room: room ? { ...room, snapshotSeq: match?.snapshotSeq ?? null, interpDelayTicks: match?.interpDelayTicks ?? null } : null,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      reset();
      pendingOffers.clear();
      status = null;
    },
  };
}
