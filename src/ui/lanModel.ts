/**
 * 區網雙人對戰（LAN PvP）UI 純邏輯狀態、文案與大廳視圖推導（無 DOM / Three.js / src/net 執行期依賴）。
 * 僅使用 import type 自 contracts.ts、types/combat.ts 與 net/index.ts，可直接於 Node 單元測試。
 */

import type {
  LanErrorInfo,
  LanLobbyModel,
  LanLobbyStep,
  LanPausedBy,
  LanStatus,
  LanWaitReason,
} from '../game/contracts';
import type { RematchChoice } from '../net/index';
import type { AIDifficulty, GameMode, PlayerSlot } from '../types/combat';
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
  readonly recoverableError: string | null;
  readonly failureTitle: string | null;
  readonly failureDetail: string | null;
}

/** 依失敗階段與錯誤碼決定失敗面板標題。 */
export function resolveLanFailureTitle(error: LanErrorInfo | null): string {
  if (!error) return '無法連線';
  if (error.code === 'desync') return '對戰不同步';
  if (error.phase === 'match') return '連線已中斷';
  return '無法連線';
}

/** 將 LanLobbyModel 轉換成大廳畫面各區塊的顯示狀態與文案。 */
export function resolveLanLobbyView(lobby: LanLobbyModel): LanLobbyViewModel {
  const roleBadge =
    lobby.role === 'host' ? '房主 P1' : lobby.role === 'guest' ? '加入方 P2' : null;
  const recoverableError = lobby.error?.recoverable ? lobby.error.message : null;

  switch (lobby.step) {
    case 'choose':
      return {
        step: lobby.step,
        panel: 'choose',
        roleBadge,
        statusText: '選擇建立房間（房主 P1）或加入房間（加入方 P2），不需伺服器即可同區網直連。',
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
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'host_gathering':
      return {
        step: lobby.step,
        panel: 'progress',
        roleBadge: roleBadge ?? '房主 P1',
        statusText: '正在收集本機區網候選並產生 Offer 連線碼…',
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: false,
        regenerateLabel: '重新產生連線碼',
        showReset: true,
        resetLabel: '取消並重選',
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'host_offer':
      return {
        step: lobby.step,
        panel: 'exchange',
        roleBadge: roleBadge ?? '房主 P1',
        statusText: '步驟 1/2：讓加入方掃描或複製左側 Offer 連線碼，再掃描或貼上對手的 Answer 回覆碼。',
        showLocalCode: Boolean(lobby.localCode),
        localCodeLabel: '房主 Offer 連線碼（讓對手掃描或複製）',
        showRemoteInput: true,
        inputLabel: '步驟 2/2：掃描或貼上加入方（P2）的 Answer 回覆碼',
        inputPlaceholder: '貼上對手提供的 AR1A.… 回覆碼',
        submitLabel: '套用回覆碼並連線',
        showRegenerate: true,
        regenerateLabel: '重新產生連線碼',
        showReset: true,
        resetLabel: '重設角色',
        recoverableError,
        failureTitle: null,
        failureDetail: null,
      };

    case 'host_connecting':
      return {
        step: lobby.step,
        panel: 'progress',
        roleBadge: roleBadge ?? '房主 P1',
        statusText: '已套用回覆碼，正在建立區網 WebRTC 點對點通道…',
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: false,
        inputLabel: '',
        inputPlaceholder: '',
        submitLabel: '',
        showRegenerate: true,
        regenerateLabel: '重新產生連線碼',
        showReset: true,
        resetLabel: '取消並重選',
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'guest_scan':
      return {
        step: lobby.step,
        panel: 'exchange',
        roleBadge: roleBadge ?? '加入方 P2',
        statusText: '步驟 1/2：掃描房主（P1）畫面上的 QR Code，或貼上房主的 Offer 連線碼。',
        showLocalCode: false,
        localCodeLabel: '',
        showRemoteInput: true,
        inputLabel: '掃描或貼上房主（P1）的 Offer 連線碼',
        inputPlaceholder: '貼上房主提供的 AR1O.… 連線碼',
        submitLabel: '產生我的回覆碼',
        showRegenerate: false,
        regenerateLabel: '重新產生回覆碼',
        showReset: true,
        resetLabel: '重設角色',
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
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

    case 'guest_answer':
      return {
        step: lobby.step,
        panel: 'exchange',
        roleBadge: roleBadge ?? '加入方 P2',
        statusText: '步驟 2/2：讓房主掃描或複製下方 Answer 回覆碼（建議 30 秒內套用），通道建立後自動進入選角。',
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
        recoverableError: null,
        failureTitle: null,
        failureDetail: null,
      };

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
export function formatLanBadge(status: Pick<LanStatus, 'rttMs' | 'inputDelayFrames'>): string {
  const rttPart = status.rttMs !== null ? `${Math.max(0, Math.round(status.rttMs))} ms` : '測速中';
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
