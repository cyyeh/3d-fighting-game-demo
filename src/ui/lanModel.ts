/**
 * 區網雙人對戰（LAN PvP）UI 純邏輯狀態、文案與大廳視圖推導（無 DOM / Three.js / src/net 執行期依賴）。
 * 僅使用 import type 自 contracts.ts、types/combat.ts 與 net/index.ts，可直接於 Node 單元測試。
 */

import { ROSTER } from '../data/roster';
import type {
  BattleRoomInfo,
  LanErrorInfo,
  LanLobbyModel,
  LanLobbyStep,
  LanPausedBy,
  LanRoomStatus,
  LanSeatState,
  LanSeatView,
  LanStatus,
  LanWaitReason,
  MatchSummary,
} from '../game/contracts';
import type { RematchChoice } from '../net/index';
import type {
  AIDifficulty,
  BattleFormat,
  BattleLineupIssue,
  EliminationReason,
  FighterId,
  FighterSlot,
  GameMode,
  GuestSeatIndex,
  PlayerSlot,
  RoomRole,
  RoomSeatIndex,
  RoomSyncMode,
  TeamId,
} from '../types/combat';
import type { QrScanState } from './qr/scanner';

export interface LanTroubleshootTip {
  readonly title: string;
  readonly detail: string;
}

/** 區網大廳折疊式排錯提示（涵蓋規格要求的全部 6 個排查重點）。 */
export const LAN_TROUBLESHOOT_TIPS: readonly LanTroubleshootTip[] = [
  {
    title: '確認連線至同一 Wi-Fi／區域網路',
    detail: '本功能採瀏覽器原生 WebRTC 區網直連（零後端、零外部 STUN/TURN），兩台裝置須連到同一個路由器 Wi-Fi 或有線區網。',
  },
  {
    title: '避開訪客網路與 AP 隔離（Client Isolation）',
    detail: '公共 Wi-Fi、公司／學校網路或路由器的「訪客網路／用戶端隔離」會阻擋同網段裝置互通，請切換至一般家用 Wi-Fi 或同一手機熱點。',
  },
  {
    title: '允許瀏覽器區網與 mDNS 權限',
    detail: '若系統彈出「允許尋找與連線區域網路裝置」，請點選允許；部分裝置封鎖 mDNS 時，授權相機掃碼可協助瀏覽器提供區域 IP。',
  },
  {
    title: '檢查電腦 UDP 防火牆規則',
    detail: 'Windows Defender、macOS 防火牆或防毒軟體若封鎖瀏覽器的區網 UDP 封包，會導致連線逾時，請放行瀏覽器的私人網路權限。',
  },
  {
    title: '非 HTTPS 環境請使用複製貼上連線碼',
    detail: '瀏覽器安全限制僅在 HTTPS 或 localhost 開放相機掃碼；一般區網 HTTP 位址請直接點擊「一鍵複製」與「貼上」交換連線碼。',
  },
  {
    title: 'Answer 回覆碼請於 30 秒內套用',
    detail: '加入方產生 Answer 回覆碼後，房主建議於約 30 秒內掃描或貼上；若逾時未能連通，請點擊「重新產生連線碼」再交換一次。',
  },
];

export type LanLobbyPanelKind =
  | 'choose'
  | 'progress'
  | 'exchange'
  | 'room'
  | 'failed';

export interface LanLobbyViewModel {
  readonly step: LanLobbyStep;
  readonly panel: LanLobbyPanelKind;
  readonly roleBadge: string | null;
  readonly statusText: string;
  readonly showLocalCode: boolean;
  readonly localCodeLabel: string;
  readonly showRemoteInput: boolean;
  readonly inputLabel: string;
  readonly inputPlaceholder: string;
  readonly submitLabel: string;
  readonly showRegenerate: boolean;
  readonly regenerateLabel: string;
  readonly showReset: boolean;
  readonly resetLabel: string;
  readonly showClosePairing: boolean;
  readonly showRoomPanel: boolean;
  readonly pairingSeat: GuestSeatIndex | null;
  readonly recoverableError: string | null;
  readonly failureTitle: string | null;
  readonly failureDetail: string | null;
}

/** 依失敗階段與錯誤碼決定失敗面板標題。 */
export function resolveLanFailureTitle(error: LanErrorInfo | null): string {
  if (!error) return '無法連線';
  if (error.code === 'desync') return '對戰不同步';
  if (error.code === 'room_host_left') return '房主已離開房間';
  if (error.code === 'room_kicked') return '已被房主移出房間';
  if (error.phase === 'match') return '連線已中斷';
  return '無法連線';
}

/** 將 LanLobbyModel（與選用之 LanRoomStatus）轉換成大廳畫面各區塊的顯示狀態與文案。 */
export function resolveLanLobbyView(
  lobby: LanLobbyModel,
  room: LanRoomStatus | null = null,
): LanLobbyViewModel {
  const roleBadge = room
    ? room.isHost
      ? '房主 · 席 0'
      : `加入方 · 席 ${room.selfSeat}`
    : lobby.role === 'host'
      ? '房主 P1'
      : lobby.role === 'guest'
        ? '加入方 P2'
        : null;
  const recoverableError = lobby.error?.recoverable ? lobby.error.message : null;
  const pairingSeat = room?.isHost ? room.pairingSeat : null;
  const hasJoinedPeers = Boolean(room && room.memberCount >= 2);
  const hostRoomActive = Boolean(room?.isHost);
  const seatTag = pairingSeat !== null ? `席 ${pairingSeat}` : '加入方（P2）';

  switch (lobby.step) {
    case 'choose':
      return {
        step: lobby.step,
        panel: 'choose',
        roleBadge,
        statusText: '選擇建立房間（房主，支援 2–8 人）或加入房間（加入方），免伺服器即可同區網直連。',
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: false,
        regenerateLabel: '重新產生連線碼',
        showReset: false,
        resetLabel: '重設角色',
        showClosePairing: false,
        showRoomPanel: false,
        pairingSeat: null,
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'host_gathering':
      return {
        step: lobby.step,
        panel: 'progress',
        roleBadge: roleBadge ?? '房主 P1',
        statusText:
          pairingSeat !== null
            ? `正在為席 ${pairingSeat} 收集本機區網候選並產生 Offer 連線碼…`
            : '正在收集本機區網候選並產生 Offer 連線碼…',
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: false,
        regenerateLabel: '重新產生連線碼',
        showReset: true,
        resetLabel: hasJoinedPeers ? '解散房間' : '取消並重選',
        showClosePairing: hostRoomActive && pairingSeat !== null,
        showRoomPanel: hostRoomActive,
        pairingSeat,
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'host_offer':
      return {
        step: lobby.step,
        panel: 'exchange',
        roleBadge: roleBadge ?? '房主 P1',
        statusText:
          pairingSeat !== null
            ? `席 ${pairingSeat} 配對中：讓加入方掃描或複製左側 Offer 連線碼，再掃描或貼上對方的 Answer 回覆碼。`
            : '步驟 1/2：讓加入方掃描或複製左側 Offer 連線碼，再掃描或貼上對手的 Answer 回覆碼。',
        showLocalCode: Boolean(lobby.localCode),
        localCodeLabel:
          pairingSeat !== null
            ? `席 ${pairingSeat} Offer 連線碼（讓加入方掃描或複製）`
            : '房主 Offer 連線碼（讓對手掃描或複製）',
        showRemoteInput: true,
        inputLabel: `步驟 2/2：掃描或貼上${seatTag}的 Answer 回覆碼`,
        inputPlaceholder: '貼上對手提供的 AR1A.… 回覆碼',
        submitLabel: '套用回覆碼並連線',
        showRegenerate: true,
        regenerateLabel: '重新產生連線碼',
        showReset: true,
        resetLabel: hasJoinedPeers ? '解散房間' : '重設角色',
        showClosePairing: hostRoomActive && pairingSeat !== null,
        showRoomPanel: hostRoomActive,
        pairingSeat,
        recoverableError,
        failureTitle: null,
        failureDetail: null,
      };

    case 'host_connecting':
      return {
        step: lobby.step,
        panel: 'progress',
        roleBadge: roleBadge ?? '房主 P1',
        statusText:
          pairingSeat !== null
            ? `已套用席 ${pairingSeat} 回覆碼，正在建立區網 WebRTC 通道…`
            : '已套用回覆碼，正在建立區網 WebRTC 點對點通道…',
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: true,
        regenerateLabel: '重新產生連線碼',
        showReset: true,
        resetLabel: hasJoinedPeers ? '解散房間' : '取消並重選',
        showClosePairing: hostRoomActive && pairingSeat !== null,
        showRoomPanel: hostRoomActive,
        pairingSeat,
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'guest_scan':
      return {
        step: lobby.step,
        panel: 'exchange',
        roleBadge: roleBadge ?? '加入方 P2',
        statusText: '步驟 1/2：掃描房主畫面上的 QR Code，或貼上房主的 Offer 連線碼。',
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: true,
        inputLabel: '掃描或貼上房主（席 0）的 Offer 連線碼',
        inputPlaceholder: '貼上房主提供的 AR1O.… 連線碼',
        submitLabel: '產生我的回覆碼',
        showRegenerate: false,
        regenerateLabel: '重新產生回覆碼',
        showReset: true,
        resetLabel: '重設角色',
        showClosePairing: false,
        showRoomPanel: false,
        pairingSeat: null,
        recoverableError,
        failureTitle: null,
        failureDetail: null,
      };

    case 'guest_gathering':
      return {
        step: lobby.step,
        panel: 'progress',
        roleBadge: roleBadge ?? '加入方 P2',
        statusText: '已讀取房主連線碼，正在收集本機區網位址並產生 Answer 回覆碼…',
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: false,
        regenerateLabel: '重新產生回覆碼',
        showReset: true,
        resetLabel: '取消並重選',
        showClosePairing: false,
        showRoomPanel: false,
        pairingSeat: null,
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'guest_answer':
      return {
        step: lobby.step,
        panel: 'exchange',
        roleBadge: roleBadge ?? '加入方 P2',
        statusText: '步驟 2/2：讓房主掃描或複製下方 Answer 回覆碼（建議 30 秒內套用），通道建立後自動進入房間名冊。',
        showLocalCode: Boolean(lobby.localCode),
        localCodeLabel: '加入方 Answer 回覆碼（讓房主掃描或複製）',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: true,
        regenerateLabel: '重新產生回覆碼',
        showReset: true,
        resetLabel: '重設角色',
        showClosePairing: false,
        showRoomPanel: false,
        pairingSeat: null,
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'room': {
      const statusText = room?.isHost
        ? room.canStart
          ? '成員就緒！可繼續為空席產生配對碼（最多 8 人），或直接點擊「開始選角」。'
          : formatLineupIssue(room.lineupIssue, room.format) || '請配對至少 2 位參戰者後再開始選角。'
        : '已連線至房間名冊：可自由切換參戰／觀戰（分隊時可選 A／B 隊），等待房主開始選角。';
      return {
        step: lobby.step,
        panel: 'room',
        roleBadge: roleBadge ?? '房間名冊',
        statusText,
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: false,
        regenerateLabel: '重新產生連線碼',
        showReset: true,
        resetLabel: room?.isHost ? '解散房間' : '離開房間',
        showClosePairing: false,
        showRoomPanel: true,
        pairingSeat: null,
        recoverableError,
        failureTitle: null,
        failureDetail: null,
      };
    }

    case 'connected':
      return {
        step: lobby.step,
        panel: 'progress',
        roleBadge,
        statusText: '區網點對點通道已建立！正在進入雙端同步選角…',
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: false,
        regenerateLabel: '重新產生連線碼',
        showReset: false,
        resetLabel: '重設角色',
        showClosePairing: false,
        showRoomPanel: false,
        pairingSeat: null,
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'failed': {
      const title = resolveLanFailureTitle(lobby.error);
      const detail = lobby.error?.message ?? '區網連線已終止，請返回大廳重新建立或加入房間。';
      return {
        step: lobby.step,
        panel: 'failed',
        roleBadge,
        statusText: title,
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: false,
        regenerateLabel: '重新產生連線碼',
        showReset: true,
        resetLabel: '返回大廳',
        showClosePairing: false,
        showRoomPanel: false,
        pairingSeat: null,
        recoverableError: null,
        failureTitle: title,
        failureDetail: detail,
      };
    }
  }
}

export interface QrScanStateView {
  readonly state: QrScanState;
  readonly text: string;
  readonly tone: 'neutral' | 'info' | 'ok' | 'warn';
  readonly degraded: boolean;
}

/** 格式化相機掃碼狀態與自動降級引導文案。 */
export function formatQrScanState(state: QrScanState): QrScanStateView {
  switch (state) {
    case 'idle':
      return {
        state,
        text: '可點「相機掃碼」對準對方 QR Code，或直接貼上精簡連線碼。',
        tone: 'neutral',
        degraded: false,
      };
    case 'requesting':
      return {
        state,
        text: '正在請求後置鏡頭權限，請在瀏覽器提示中點選「允許」…',
        tone: 'info',
        degraded: false,
      };
    case 'scanning':
      return {
        state,
        text: '相機掃描中：請將對方的連線碼 QR Code 置於取景框內。',
        tone: 'ok',
        degraded: false,
      };
    case 'insecure':
      return {
        state,
        text: '目前非 HTTPS 安全連線，瀏覽器無法啟用相機；已自動切換為複製貼上連線碼。',
        tone: 'warn',
        degraded: true,
      };
    case 'unsupported':
      return {
        state,
        text: '目前瀏覽器或預覽沙盒未開放相機存取；已自動切換為複製貼上連線碼。',
        tone: 'warn',
        degraded: true,
      };
    case 'denied':
      return {
        state,
        text: '相機權限已被拒絕；可於瀏覽器設定重新授權，或改用複製貼上連線碼。',
        tone: 'warn',
        degraded: true,
      };
    case 'no_camera':
      return {
        state,
        text: '未偵測到可用鏡頭；請改用「一鍵複製」與「貼上」交換連線碼。',
        tone: 'warn',
        degraded: true,
      };
    case 'error':
      return {
        state,
        text: '鏡頭啟動失敗或正被其他程式使用；請直接改用複製貼上連線碼。',
        tone: 'warn',
        degraded: true,
      };
  }
}

// ---------------------------------------------------------------------------
// 連線後共用文案（選角／選場地／實戰 HUD／暫停／結算投票）
// ---------------------------------------------------------------------------

/** 格式化實戰 HUD 區網狀態徽章。 */
export function formatLanBadge(
  status: Pick<LanStatus, 'rttMs' | 'inputDelayFrames'> & { readonly room?: LanRoomStatus },
): string {
  const rttPart = status.rttMs !== null ? `${Math.max(0, Math.round(status.rttMs))} ms` : '測速中';
  if (status.room && status.room.syncMode === 'host_snapshot') {
    if (status.room.isHost) {
      return `房主權威 · ${status.room.fighterCount} 參戰${status.room.spectatorCount > 0 ? ` · ${status.room.spectatorCount} 觀戰` : ''}`;
    }
    return `區網 · ${rttPart} · 快照同步`;
  }
  return `區網 · ${rttPart} · 延遲 ${status.inputDelayFrames} 幀`;
}

/** 格式化區網同步等待提示文案（'none' 回傳空字串）。 */
export function formatLanWaitText(wait: LanWaitReason): string {
  switch (wait) {
    case 'input':
      return '等待對手回應…';
    case 'loading':
      return '等待對手載入完成…';
    case 'none':
      return '';
  }
}

export interface LanPauseView {
  readonly label: string;
  readonly canResume: boolean;
}

/** 依 pausedBy 與 localSlot 推算暫停來源說明與本機是否可按下恢復鈕。 */
export function formatLanPausedBy(pausedBy: LanPausedBy, localSlot: PlayerSlot): LanPauseView {
  if (pausedBy === null) {
    return { label: '', canResume: true };
  }
  if (pausedBy === 'both') {
    return {
      label: '雙方皆已暫停（你可先解除本機暫停，等待對手恢復）',
      canResume: true,
    };
  }
  if (pausedBy === localSlot) {
    return {
      label: `由你（P${localSlot + 1}）暫停對戰`,
      canResume: true,
    };
  }
  return {
    label: `對手（P${pausedBy + 1}）已暫停，等待對手恢復`,
    canResume: false,
  };
}

/** 格式化實戰 HUD 角色名牌與氣量標籤（區網模式明確標示你／對手）。 */
export function formatBattleSlotTag(
  slot: PlayerSlot,
  mode: GameMode,
  aiDifficulty: AIDifficulty | null,
  localSlot: PlayerSlot,
): string {
  if (mode === 'pve') {
    if (slot === 0) return 'P1';
    return aiDifficulty === 'advanced' ? 'CPU 進階' : 'CPU 基礎';
  }
  return slot === localSlot ? `你 (P${slot + 1})` : `對手 (P${slot + 1})`;
}

const REMATCH_CHOICE_LABELS: Readonly<Record<RematchChoice, string>> = {
  rematch: '再戰一場',
  character_select: '重新選角',
  stage_select: '更換場地',
};

export function formatRematchChoice(choice: RematchChoice | null): string {
  return choice ? REMATCH_CHOICE_LABELS[choice] : '尚未選擇';
}

/** 格式化區網結算畫面的雙方投票狀態提示。 */
export function formatLanVoteSummary(
  votes: readonly [RematchChoice | null, RematchChoice | null],
  localSlot: PlayerSlot,
): string {
  const remoteSlot: PlayerSlot = localSlot === 0 ? 1 : 0;
  const mine = votes[localSlot];
  const theirs = votes[remoteSlot];

  if (mine === null && theirs === null) {
    return '雙端同意「再戰一場」即重新開戰；任一方點選「重新選角」或「更換場地」將由房主同步切換。';
  }
  if (mine === 'rematch' && theirs === null) {
    return '你已確認「再戰一場」，等待對手確認…';
  }
  if (mine === null && theirs === 'rematch') {
    return '對手已確認「再戰一場」，點擊「再戰一場」即可開戰！';
  }
  return `你（P${localSlot + 1}）：${formatRematchChoice(mine)} ｜ 對手（P${remoteSlot + 1}）：${formatRematchChoice(theirs)}`;
}

// ---------------------------------------------------------------------------
// 2–8 人星狀房間名冊、格式、選角名冊、暫停權限與結算名次表（純邏輯）
// ---------------------------------------------------------------------------

export interface BattleFormatOption {
  readonly value: BattleFormat;
  readonly label: string;
  readonly shortLabel: string;
  readonly teamSize: number | null;
}

export const BATTLE_FORMAT_OPTIONS: readonly BattleFormatOption[] = [
  { value: 'ffa', label: '自由大亂鬥 (2–8人)', shortLabel: '自由大亂鬥', teamSize: null },
  { value: 'team_2v2', label: '2v2 分隊', shortLabel: '2v2', teamSize: 2 },
  { value: 'team_3v3', label: '3v3 分隊', shortLabel: '3v3', teamSize: 3 },
  { value: 'team_4v4', label: '4v4 分隊', shortLabel: '4v4', teamSize: 4 },
];

export function formatBattleFormatLabel(format: BattleFormat): string {
  return BATTLE_FORMAT_OPTIONS.find((opt) => opt.value === format)?.label ?? '自由大亂鬥';
}

export function formatTeamAttr(team: TeamId | null | undefined): '' | 'a' | 'b' {
  if (team === 0) return 'a';
  if (team === 1) return 'b';
  return '';
}

export function formatTeamLabel(team: TeamId | null | undefined): string {
  if (team === 0) return 'A 隊';
  if (team === 1) return 'B 隊';
  return '未分隊';
}

export function formatRoomSyncModeLabel(syncMode: RoomSyncMode): string {
  return syncMode === 'lockstep' ? '2P 鎖步同步' : '房主權威快照';
}

export function formatSeatStateLabel(state: LanSeatState): string {
  switch (state) {
    case 'empty':
      return '空席';
    case 'offering':
      return '待配對';
    case 'connecting':
      return '連線中';
    case 'open':
      return '已連線';
    case 'closed':
      return '已斷線';
  }
}

export function formatLineupIssue(
  issue: BattleLineupIssue | null,
  format: BattleFormat,
): string {
  if (issue === null) return '';
  const opt = BATTLE_FORMAT_OPTIONS.find((item) => item.value === format);
  const teamSize = opt?.teamSize ?? null;
  switch (issue) {
    case 'too_few_fighters':
      return teamSize !== null
        ? `參戰人數不足：${opt?.shortLabel ?? format} 需要 A／B 隊各 ${teamSize} 人（共 ${teamSize * 2} 人）`
        : '至少需要 2 位參戰者才可開始對戰';
    case 'too_many_fighters':
      return teamSize !== null
        ? `參戰人數超過 ${opt?.shortLabel ?? format} 上限（需共 ${teamSize * 2} 人，其餘請切為觀戰或更換格式）`
        : '參戰人數超過上限（最多 8 人）';
    case 'teams_required':
      return '分隊模式中，每位參戰者皆須選擇 A 隊或 B 隊';
    case 'teams_unexpected':
      return '自由大亂鬥不需分隊設定';
    case 'team_size_mismatch':
      return teamSize !== null
        ? `兩隊人數尚未平衡：${opt?.shortLabel ?? format} 需 A 隊與 B 隊各 ${teamSize} 人`
        : '兩隊人數尚未平衡';
  }
}

export function formatSeatNotice(notice: LanRoomStatus['notice']): string {
  if (!notice) return '';
  const seatLabel = notice.seat === 0 ? '房主（席 0）' : `席 ${notice.seat}`;
  switch (notice.event) {
    case 'joined':
      return `${seatLabel} 已加入房間`;
    case 'left':
      return `${seatLabel} 已離開房間`;
    case 'timeout':
      return `${seatLabel} 連線逾時`;
    case 'kicked':
      return `${seatLabel} 已被移出房間`;
  }
}

/** 2–8 人房間暫停提示：房主可暫停全場，加入方開啟暫停選單時僅為本機選單。 */
export function formatRoomPausedBy(
  pausedBy: LanPausedBy,
  localSlot: PlayerSlot,
  room: LanRoomStatus | null | undefined,
): LanPauseView {
  if (!room) {
    return formatLanPausedBy(pausedBy, localSlot);
  }
  if (pausedBy === 0) {
    return room.isHost
      ? { label: '由你（房主）暫停對戰', canResume: true }
      : { label: '房主已暫停對戰，等待房主恢復', canResume: false };
  }
  if (pausedBy === null && !room.isHost) {
    return { label: '本機選單（對戰持續於背景進行）', canResume: true };
  }
  return formatLanPausedBy(pausedBy, localSlot);
}

export interface LanSeatRowViewModel {
  readonly seat: RoomSeatIndex;
  readonly label: string;
  readonly state: LanSeatState;
  readonly stateLabel: string;
  readonly role: RoomRole | null;
  readonly roleLabel: string;
  readonly teamAttr: '' | 'a' | 'b';
  readonly teamLabel: string;
  readonly rttText: string;
  readonly self: boolean;
  readonly isPairing: boolean;
  readonly canOpenSeat: boolean;
  readonly openSeatLabel: string;
  readonly canReleaseSeat: boolean;
  readonly releaseSeatLabel: string;
  readonly canToggleRole: boolean;
  readonly canAssignTeam: boolean;
}

/** 推導 8 席名冊中單一席位列的顯示資訊與可操作權限。 */
export function resolveSeatViewModel(
  seat: LanSeatView,
  room: LanRoomStatus,
): LanSeatRowViewModel {
  const isHostSeat = seat.seat === 0;
  const isOpen = seat.state === 'open';
  const roleAllowedPhase =
    room.phase === 'lobby' || room.phase === 'character_select' || room.phase === 'result';
  const teamAllowedPhase = roleAllowedPhase || room.phase === 'stage_select';

  const rttText = isHostSeat
    ? seat.self
      ? '房主本機'
      : '房主'
    : seat.rttMs !== null
      ? `${Math.max(0, Math.round(seat.rttMs))} ms`
      : isOpen
        ? '測速中'
        : '—';

  const canOpenSeat =
    room.isHost &&
    room.phase === 'lobby' &&
    !isHostSeat &&
    (seat.state === 'empty' || seat.state === 'offering');

  const canReleaseSeat =
    room.isHost &&
    room.phase !== 'battle' &&
    room.phase !== 'loading' &&
    !isHostSeat &&
    seat.state !== 'empty';

  const canToggleRole = seat.self && isOpen && roleAllowedPhase;

  const canAssignTeam =
    room.format !== 'ffa' &&
    isOpen &&
    seat.role === 'fighter' &&
    (seat.self || room.isHost) &&
    teamAllowedPhase;

  return {
    seat: seat.seat,
    label: isHostSeat ? '席 0 · 房主' : `席 ${seat.seat}`,
    state: seat.state,
    stateLabel: formatSeatStateLabel(seat.state),
    role: seat.role,
    roleLabel: seat.role === 'fighter' ? '參戰' : seat.role === 'spectator' ? '觀戰' : '—',
    teamAttr: formatTeamAttr(seat.team),
    teamLabel: formatTeamLabel(seat.team),
    rttText,
    self: seat.self,
    isPairing: room.pairingSeat === seat.seat,
    canOpenSeat,
    openSeatLabel: seat.state === 'offering' ? '檢視配對碼' : '產生配對碼',
    canReleaseSeat,
    releaseSeatLabel: isOpen ? '移除' : '取消',
    canToggleRole,
    canAssignTeam,
  };
}

export interface RoomSelectRosterView {
  readonly occupiedSeats: readonly LanSeatView[];
  readonly fighterSeats: readonly LanSeatView[];
  readonly spectatorSeats: readonly LanSeatView[];
  readonly localSeat: LanSeatView | null;
  readonly localRole: RoomRole;
  readonly focusSeat: RoomSeatIndex | null;
  /** 3D 展示台最多呈現 2 具（本機＋焦點，或觀戰前兩位參戰者），絕不一次建立 8 具。 */
  readonly previewSeats: readonly [LanSeatView | null, LanSeatView | null];
  readonly lockedFighterCount: number;
  readonly totalFighterCount: number;
  readonly allFightersLocked: boolean;
}

/** 推導 2–8 人選角名冊、焦點角色與 2 具 3D 展示台配對。 */
export function resolveRoomSelectRoster(
  room: LanRoomStatus,
  preferredFocusSeat: RoomSeatIndex | null,
): RoomSelectRosterView {
  const occupiedSeats = room.seats.filter((seat) => seat.state === 'open');
  const fighterSeats = occupiedSeats.filter((seat) => seat.role === 'fighter');
  const spectatorSeats = occupiedSeats.filter((seat) => seat.role === 'spectator');
  const localSeat = room.seats[room.selfSeat] ?? null;

  let focusSeat: RoomSeatIndex | null = null;
  let previewLeft: LanSeatView | null = null;
  let previewRight: LanSeatView | null = null;

  if (room.localRole === 'fighter' && localSeat) {
    previewLeft = localSeat;
    const otherFighters = fighterSeats.filter((seat) => seat.seat !== localSeat.seat);
    const chosen =
      (preferredFocusSeat !== null
        ? otherFighters.find((seat) => seat.seat === preferredFocusSeat)
        : undefined) ??
      otherFighters.find((seat) => seat.fighterId !== null) ??
      otherFighters[0] ??
      null;
    previewRight = chosen;
    focusSeat = chosen?.seat ?? null;
  } else {
    // 觀戰者：展示焦點參戰者與另一位參戰者（最多 2 具）
    const primary =
      (preferredFocusSeat !== null
        ? fighterSeats.find((seat) => seat.seat === preferredFocusSeat)
        : undefined) ??
      fighterSeats.find((seat) => seat.fighterId !== null) ??
      fighterSeats[0] ??
      null;
    const secondary = fighterSeats.find((seat) => seat.seat !== primary?.seat) ?? null;
    previewLeft = primary;
    previewRight = secondary;
    focusSeat = primary?.seat ?? null;
  }

  const lockedFighterCount = fighterSeats.filter((seat) => seat.locked).length;
  const totalFighterCount = fighterSeats.length;

  return {
    occupiedSeats,
    fighterSeats,
    spectatorSeats,
    localSeat,
    localRole: room.localRole,
    focusSeat,
    previewSeats: [previewLeft, previewRight],
    lockedFighterCount,
    totalFighterCount,
    allFightersLocked: totalFighterCount >= 2 && lockedFighterCount === totalFighterCount && room.lineupIssue === null,
  };
}

export function formatEliminationReason(reason: EliminationReason | null | undefined): string {
  if (reason === 'ko') return 'K.O. 淘汰';
  if (reason === 'disconnect') return '斷線淘汰';
  return '存活完賽';
}

export interface ResultStandingRow {
  readonly slot: FighterSlot;
  readonly seat: RoomSeatIndex | null;
  readonly fighterId: FighterId;
  readonly name: string;
  readonly roleTitle: string;
  readonly tag: string;
  readonly teamId: TeamId | null;
  readonly teamAttr: '' | 'a' | 'b';
  readonly teamLabel: string;
  readonly placement: number;
  readonly eliminated: EliminationReason | null;
  readonly reasonAttr: '' | EliminationReason;
  readonly statusLabel: string;
  readonly roundWins: number;
  readonly maxCombo: number;
  readonly damageDealt: number;
  readonly isLocal: boolean;
  readonly isWinner: boolean;
}

/** 建立完整 2–8 人結算名次表（依名次升冪、勝場降冪、傷害降冪、欄位升冪排序）。 */
export function buildResultStandings(
  summary: MatchSummary,
  room: BattleRoomInfo | null | undefined = null,
  localSlot: PlayerSlot = 0,
): readonly ResultStandingRow[] {
  const isTeam = summary.format !== undefined && summary.format !== 'ffa';
  const effectiveLocal: FighterSlot | null = room ? room.localSlot : localSlot;

  const rows: ResultStandingRow[] = summary.players.map((player, idx) => {
    const slot = idx as FighterSlot;
    const spec = ROSTER[player.fighterId];
    const seat = player.seat ?? room?.slotSeats[slot] ?? null;
    const teamId = player.teamId ?? room?.teams?.[slot] ?? null;
    const isLocal = effectiveLocal === slot;
    const isWinner = isTeam
      ? summary.winnerTeam !== null && summary.winnerTeam !== undefined && teamId === summary.winnerTeam
      : summary.winner === slot;

    let placement = player.placement ?? null;
    if (placement === null) {
      if (isWinner) placement = 1;
      else if (isTeam) placement = summary.winnerTeam === null ? 1 : 2;
      else if (summary.winner !== null) placement = 2;
      else placement = 1;
    }

    const eliminated = player.eliminated ?? null;
    let tag: string;
    if (summary.mode === 'pve') {
      tag = slot === 0 ? 'P1' : player.controller === 'ai' ? 'CPU' : 'P2';
    } else if (room && summary.players.length > 2) {
      const seatPrefix = seat !== null ? `席 ${seat}` : `P${slot + 1}`;
      tag = isLocal ? `你 (${seatPrefix})` : seatPrefix;
    } else {
      tag = isLocal ? `你 (P${slot + 1})` : `對手 (P${slot + 1})`;
    }

    return {
      slot,
      seat,
      fighterId: player.fighterId,
      name: spec.name,
      roleTitle: `${spec.title}・${spec.role}`,
      tag,
      teamId,
      teamAttr: formatTeamAttr(teamId),
      teamLabel: formatTeamLabel(teamId),
      placement,
      eliminated,
      reasonAttr: eliminated ?? '',
      statusLabel: formatEliminationReason(eliminated),
      roundWins: player.roundWins,
      maxCombo: player.maxCombo,
      damageDealt: Math.round(player.damageDealt),
      isLocal,
      isWinner,
    };
  });

  rows.sort((a, b) => {
    if (a.placement !== b.placement) return a.placement - b.placement;
    if (a.roundWins !== b.roundWins) return b.roundWins - a.roundWins;
    if (a.damageDealt !== b.damageDealt) return b.damageDealt - a.damageDealt;
    return a.slot - b.slot;
  });

  return rows;
}
