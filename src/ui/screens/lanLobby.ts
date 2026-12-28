/**
 * 同區網 2–8 人星狀房間大廳（lan_lobby）：
 * - 建立房間（房主席 0，逐席配對席 1–7）與加入房間（加入方）雙流程。
 * - 8 席名冊：即時顯示連線狀態、參戰／觀戰切換、FFA 與 2v2／3v3／4v4 分隊設定、RTT、人數統計、≥ 2 人檢查與席位提示。
 * - 純前端內嵌 SVG QR Code（createQrSvgElement）、一鍵複製（三層降級）、貼上、HTTPS 後置鏡頭掃碼與 5 種自動降級文案。
 * - 支援就地 update(lobby) 與 syncLanStatus(status)（不重建 DOM、保留輸入框內容與進行中的掃碼器）。
 * - 保留全大廳唯一 [data-lan-action="reset"] 與唯一 [data-lan-error] 規則；離開畫面或 dispose() 保證停止相機軌道。
 */

import type {
  LanLobbyModel,
  LanLobbyStep,
  LanRoomStatus,
  LanStatus,
  UiIntent,
} from '../../game/contracts';
import type {
  BattleFormat,
  FighterId,
  GuestSeatIndex,
  RoomSeatIndex,
} from '../../types/combat';
import { button, clearElement, el, setTextIfChanged } from '../dom';
import {
  BATTLE_FORMAT_OPTIONS,
  formatLineupIssue,
  formatQrScanState,
  formatRoomSyncModeLabel,
  formatSeatNotice,
  LAN_TROUBLESHOOT_TIPS,
  resolveLanLobbyView,
  resolveSeatViewModel,
} from '../lanModel';
import type { GuideTabId } from '../modals';
import { createQrSvgElement } from '../qr/qrSvg';
import {
  createQrCameraScanner,
  probeQrScannerSupport,
  type QrCameraScanner,
  type QrScanState,
} from '../qr/scanner';

export interface LanLobbyContext {
  emit(intent: UiIntent): void;
  openSettings(): void;
  openGuide(tab?: GuideTabId, fighter?: FighterId): void;
  getLanStatus(): LanStatus | null;
}

export interface LanLobbyHandle {
  readonly element: HTMLElement;
  update(lobby: LanLobbyModel): void;
  syncLanStatus(status: LanStatus | null): void;
  /** 若相機掃碼開啟中先關閉掃碼；若房主有成員且配對面板開啟中先收起配對面板；否則交由外層返回。 */
  handleEscape(): boolean;
  dispose(): void;
}

const SEAT_INDICES: readonly RoomSeatIndex[] = [0, 1, 2, 3, 4, 5, 6, 7];

async function copyTextWithFallback(text: string): Promise<'copied' | 'manual'> {
  if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch {
      // 繼續嘗試 execCommand 回退
    }
  }

  if (typeof document !== 'undefined' && document.body) {
    const temp = document.createElement('textarea');
    temp.value = text;
    temp.setAttribute('readonly', '');
    temp.style.position = 'fixed';
    temp.style.top = '-9999px';
    temp.style.left = '-9999px';
    temp.style.opacity = '0';
    document.body.appendChild(temp);
    try {
      temp.focus();
      temp.select();
      temp.setSelectionRange(0, text.length);
      const ok = typeof document.execCommand === 'function' && document.execCommand('copy');
      if (ok) return 'copied';
    } catch {
      // 交給手動長按複製引導
    } finally {
      temp.remove();
    }
  }

  return 'manual';
}

function selectNodeText(node: HTMLElement): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  try {
    const range = document.createRange();
    range.selectNodeContents(node);
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  } catch {
    // 忽略受限環境的選取失敗
  }
}

interface SeatRowRefs {
  readonly row: HTMLElement;
  readonly seatTag: HTMLElement;
  readonly selfPill: HTMLElement;
  readonly statePill: HTMLElement;
  readonly rttNode: HTMLElement;
  readonly roleSlot: HTMLElement;
  readonly roleBadge: HTMLElement;
  readonly teamSlot: HTMLElement;
  readonly teamBadge: HTMLElement;
  readonly teamSwitch: HTMLElement;
  readonly teamABtn: HTMLButtonElement;
  readonly teamBBtn: HTMLButtonElement;
  readonly openSeatBtn: HTMLButtonElement | null;
  readonly releaseSeatBtn: HTMLButtonElement | null;
}

export function renderLanLobbyScreen(
  ctx: LanLobbyContext,
  initialLobby: LanLobbyModel,
): LanLobbyHandle {
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });

  let currentLobby: LanLobbyModel = initialLobby;
  let currentRoom: LanRoomStatus | null = ctx.getLanStatus()?.room ?? null;
  let renderedQrCode: string | null = null;
  let lastStep: LanLobbyStep | null = null;
  let lastPairingSeat: GuestSeatIndex | null = null;
  let copyFeedbackTimer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;

  // ---------------------------------------------------------------------------
  // Header Topbar
  // ---------------------------------------------------------------------------
  const header = el('header', {
    className: 'ui-topbar',
    children: [
      el('div', {
        className: 'ui-topbar-left',
        children: [
          button(
            '← 返回模式',
            'ui-btn ui-btn-ghost ui-btn-sm',
            () => {
              ctx.emit({ type: 'ui_sound', cue: 'back' });
              ctx.emit({ type: 'back' });
            },
            { onHover: hover, attrs: { 'data-lan-action': 'back' } },
          ),
          el('div', {
            children: [
              el('div', { className: 'ui-kicker', text: 'LAN 2–8P STAR ROOM · ZERO SERVER' }),
              el('h2', { className: 'ui-page-title', text: '同區網對戰房間大廳（2–8 人）' }),
            ],
          }),
        ],
      }),
      el('div', {
        className: 'ui-topbar-right',
        children: [
          button('操作教學', 'ui-btn ui-btn-secondary ui-btn-sm', () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            ctx.openGuide('controls');
          }, { onHover: hover }),
          button('設定', 'ui-btn ui-btn-ghost ui-btn-sm', () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            ctx.openSettings();
          }, { onHover: hover }),
        ],
      }),
    ],
  });

  // ---------------------------------------------------------------------------
  // Status Bar & Single Shared Reset / Regenerate / Close-Pairing / Error Nodes
  // ---------------------------------------------------------------------------
  const roleBadgeNode = el('span', { className: 'ui-slot-badge is-p1 is-hidden' });
  const statusTextNode = el('span', { className: 'ui-lan-status-text' });

  const closePairingBtn = button(
    '收起配對面板',
    'ui-btn ui-btn-secondary ui-btn-sm is-hidden',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'back' });
      scanner.stop(initialScanState());
      ctx.emit({ type: 'lan_close_pairing' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'close-pairing' } },
  );

  const regenerateBtn = button(
    '重新產生連線碼',
    'ui-btn ui-btn-secondary ui-btn-sm is-hidden',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      scanner.stop(initialScanState());
      ctx.emit({ type: 'lan_regenerate' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'regenerate' } },
  );

  // 全大廳唯一 [data-lan-action="reset"]：進行中／名冊放在狀態列，失敗時移入失敗面板操作列
  const resetBtn = button(
    '重設角色',
    'ui-btn ui-btn-ghost ui-btn-sm is-hidden',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'back' });
      scanner.stop(initialScanState());
      ctx.emit({ type: 'lan_reset' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'reset' } },
  );

  const statusActions = el('div', {
    className: 'ui-lan-status-actions',
    children: [closePairingBtn, regenerateBtn, resetBtn],
  });

  const statusBar = el('div', {
    className: 'ui-lan-status-bar',
    children: [
      el('div', {
        className: 'ui-lan-status-lead',
        children: [roleBadgeNode, statusTextNode],
      }),
      statusActions,
    ],
  });

  // 全大廳唯一 [data-lan-error]：可恢復錯誤放於交換區上方，不可恢復失敗移入失敗面板
  const errorNode = el('div', {
    className: 'ui-lan-error is-hidden',
    attrs: { role: 'alert', 'data-lan-error': '' },
  });
  const inlineErrorSlot = el('div', { className: 'ui-lan-inline-error-slot' });

  // ---------------------------------------------------------------------------
  // Panel 1: Choose Role (Host / Guest)
  // ---------------------------------------------------------------------------
  const choosePanel = el('div', {
    className: 'ui-lan-choose-grid',
    children: [
      button(
        '建立房間（房主・2–8 人）',
        'ui-lan-role-card is-host',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.emit({ type: 'lan_create' });
        },
        {
          onHover: hover,
          attrs: { 'data-lan-action': 'create' },
          children: [
            el('span', { className: 'ui-slot-badge is-p1', text: 'HOST · 席 0' }),
            el('h3', { className: 'ui-lan-role-title', text: '建立房間（房主・最多 8 人）' }),
            el('p', {
              className: 'ui-lan-role-desc',
              text: '建立星狀區網房間並逐席產生 QR Code 與連線碼，支援 2 人鎖步、3–8 人大亂鬥、2v2／3v3／4v4 分隊與觀戰。',
            }),
            el('ul', {
              className: 'ui-lan-role-bullets',
              children: [
                el('li', { text: '房主佔席 0，可自由切換參戰或觀戰、設定對戰格式與場地' }),
                el('li', { text: '每位加入方獨立以單人鍵盤、手把或行動觸控操作' }),
              ],
            }),
            el('span', { className: 'ui-mode-cta', text: '建立房間並產生配對碼 →' }),
          ],
        },
      ),
      button(
        '加入房間（加入方）',
        'ui-lan-role-card is-guest',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.emit({ type: 'lan_join' });
        },
        {
          onHover: hover,
          attrs: { 'data-lan-action': 'join' },
          children: [
            el('span', { className: 'ui-slot-badge is-p2', text: 'GUEST · 席 1–7' }),
            el('h3', { className: 'ui-lan-role-title', text: '加入房間（加入方）' }),
            el('p', {
              className: 'ui-lan-role-desc',
              text: '掃描或貼上房主為該席產生的 Offer 連線碼，產生 Answer 回覆碼讓房主套用後立即進入 8 席房間名冊。',
            }),
            el('ul', {
              className: 'ui-lan-role-bullets',
              children: [
                el('li', { text: '開局前與賽後可不斷線自由切換「參戰」或「觀戰」' }),
                el('li', { text: '觀戰可切換全場鳥瞰、角色跟隨與自動焦點鏡頭' }),
              ],
            }),
            el('span', { className: 'ui-mode-cta', text: '加入房間並輸入連線碼 →' }),
          ],
        },
      ),
    ],
  });

  // ---------------------------------------------------------------------------
  // Panel 2: Gathering / Connecting Progress
  // ---------------------------------------------------------------------------
  const progressTitle = el('h3', { className: 'ui-lan-progress-title' });
  const progressDetail = el('p', { className: 'ui-lan-progress-detail' });
  const progressPanel = el('div', {
    className: 'ui-lan-progress-card is-hidden',
    children: [
      el('div', { className: 'ui-lan-spinner', attrs: { 'aria-hidden': 'true' } }),
      progressTitle,
      progressDetail,
    ],
  });

  // ---------------------------------------------------------------------------
  // Panel 3: Exchange (Left: Local QR + Code + Copy; Right: Remote Input + Scan)
  // ---------------------------------------------------------------------------
  const localCardTitle = el('h3', { className: 'ui-lan-card-title' });
  const qrBox = el('div', {
    className: 'ui-lan-qr-box',
    attrs: { 'data-lan-qr': '' },
  });
  const localCodeNode = el('code', {
    className: 'ui-lan-code-text ui-mono-value',
    attrs: { 'data-lan-local-code': '' },
  });
  const copyFeedbackNode = el('span', {
    className: 'ui-lan-feedback',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });

  const setFeedback = (msg: string): void => {
    if (copyFeedbackTimer !== null) clearTimeout(copyFeedbackTimer);
    setTextIfChanged(copyFeedbackNode, msg);
    copyFeedbackTimer = setTimeout(() => {
      if (!disposed) setTextIfChanged(copyFeedbackNode, '');
      copyFeedbackTimer = null;
    }, 3500);
  };

  const copyBtn = button(
    '一鍵複製連線碼',
    'ui-btn ui-btn-primary ui-btn-sm',
    () => {
      const code = currentLobby.localCode;
      if (!code) return;
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      void copyTextWithFallback(code)
        .then((result) => {
          if (disposed) return;
          if (result === 'copied') {
            setFeedback('已複製連線碼！可傳送給同區網成員貼上');
          } else {
            selectNodeText(localCodeNode);
            setFeedback('自動複製受限，請長按上方連線碼手動複製');
          }
        })
        .catch(() => {
          if (disposed) return;
          selectNodeText(localCodeNode);
          setFeedback('自動複製受限，請長按上方連線碼手動複製');
        });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'copy' } },
  );

  const localCodeCard = el('div', {
    className: 'ui-lan-card ui-lan-local-card is-hidden',
    children: [
      localCardTitle,
      el('div', {
        className: 'ui-lan-qr-wrap',
        children: [qrBox],
      }),
      el('div', {
        className: 'ui-lan-code-box',
        children: [localCodeNode],
      }),
      el('div', {
        className: 'ui-lan-card-actions',
        children: [copyBtn, copyFeedbackNode],
      }),
    ],
  });

  // Remote Input Card
  const remoteCardTitle = el('h3', { className: 'ui-lan-card-title' });
  const codeInput = el('textarea', {
    className: 'ui-lan-code-input ui-mono-value',
    attrs: {
      rows: '3',
      spellcheck: 'false',
      autocomplete: 'off',
      autocapitalize: 'off',
      'data-lan-code-input': '',
      'aria-label': '對方連線碼輸入框',
    },
  });
  const pasteFeedbackNode = el('span', {
    className: 'ui-lan-feedback',
    attrs: { role: 'status', 'aria-live': 'polite' },
  });

  const submitCurrentCode = (): void => {
    ctx.emit({ type: 'ui_sound', cue: 'confirm' });
    ctx.emit({ type: 'lan_submit_code', text: codeInput.value });
  };

  codeInput.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      submitCurrentCode();
    }
  });

  const pasteBtn = button(
    '貼上連線碼',
    'ui-btn ui-btn-secondary ui-btn-sm',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.readText === 'function'
      ) {
        void navigator.clipboard
          .readText()
          .then((text) => {
            if (disposed) return;
            if (text.trim().length > 0) {
              codeInput.value = text.trim();
              codeInput.focus();
              setTextIfChanged(pasteFeedbackNode, '已貼上剪貼簿內容，請點擊送出');
            } else {
              codeInput.focus();
              setTextIfChanged(pasteFeedbackNode, '剪貼簿為空，請手動長按或 Ctrl+V 貼上');
            }
          })
          .catch(() => {
            if (disposed) return;
            codeInput.focus();
            setTextIfChanged(pasteFeedbackNode, '瀏覽器未開放自動貼上，請直接在上方輸入框長按貼上或 Ctrl+V');
          });
      } else {
        codeInput.focus();
        setTextIfChanged(pasteFeedbackNode, '請直接在上方輸入框長按貼上或按 Ctrl+V / ⌘V');
      }
    },
    { onHover: hover, attrs: { 'data-lan-action': 'paste' } },
  );

  // Camera Scanner Area
  const scanVideo = el('video', {
    className: 'ui-lan-scan-video',
    attrs: { muted: '', playsinline: '', autoplay: '' },
  });
  scanVideo.muted = true;
  scanVideo.playsInline = true;

  const scanStateNode = el('div', {
    className: 'ui-lan-scan-state',
    attrs: { role: 'status', 'aria-live': 'polite', 'data-lan-scan-state': 'idle' },
  });

  const scanCloseBtn = button(
    '關閉鏡頭',
    'ui-btn ui-btn-ghost ui-btn-xs',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'back' });
      scanner.stop(initialScanState());
    },
    { onHover: hover, attrs: { 'data-lan-action': 'scan-close' } },
  );

  const scanViewport = el('div', {
    className: 'ui-lan-scan-viewport is-hidden',
    children: [
      scanVideo,
      el('div', { className: 'ui-lan-scan-reticle', attrs: { 'aria-hidden': 'true' } }),
      el('div', { className: 'ui-lan-scan-bar', children: [scanCloseBtn] }),
    ],
  });

  const initialScanState = (): QrScanState => {
    const probe = probeQrScannerSupport();
    return probe === 'ready' ? 'idle' : probe;
  };

  let scanBtn: HTMLButtonElement;

  const applyScanStateUi = (state: QrScanState): void => {
    const view = formatQrScanState(state);
    scanStateNode.dataset.lanScanState = state;
    scanStateNode.dataset.tone = view.tone;
    setTextIfChanged(scanStateNode, view.text);

    const activeVideo = state === 'requesting' || state === 'scanning';
    scanViewport.classList.toggle('is-hidden', !activeVideo);

    if (scanBtn) {
      setTextIfChanged(scanBtn, activeVideo ? '停止掃碼' : '相機掃碼');
      scanBtn.classList.toggle('ui-btn-accent', activeVideo);
      scanBtn.classList.toggle('ui-btn-secondary', !activeVideo);
    }
  };

  const scanner: QrCameraScanner = createQrCameraScanner({
    video: scanVideo,
    onStateChange(nextState) {
      if (disposed) return;
      applyScanStateUi(nextState);
      if (
        nextState === 'insecure' ||
        nextState === 'unsupported' ||
        nextState === 'denied' ||
        nextState === 'no_camera' ||
        nextState === 'error'
      ) {
        codeInput.focus();
      }
    },
    onDetect(rawText) {
      if (disposed) return;
      codeInput.value = rawText;
      setTextIfChanged(pasteFeedbackNode, '已掃描到連線碼，正在驗證…');
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'lan_submit_code', text: rawText });
    },
  });

  scanBtn = button(
    '相機掃碼',
    'ui-btn ui-btn-secondary ui-btn-sm',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      if (scanner.state === 'requesting' || scanner.state === 'scanning') {
        scanner.stop(initialScanState());
        return;
      }
      void scanner.start().catch(() => {
        if (!disposed) applyScanStateUi('error');
      });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'scan' } },
  );

  const submitBtn = button(
    '送出連線碼',
    'ui-btn ui-btn-primary ui-btn-sm',
    submitCurrentCode,
    { onHover: hover, attrs: { 'data-lan-action': 'submit' } },
  );

  applyScanStateUi(initialScanState());

  const remoteInputCard = el('div', {
    className: 'ui-lan-card ui-lan-remote-card is-hidden',
    children: [
      remoteCardTitle,
      codeInput,
      el('div', {
        className: 'ui-lan-card-actions',
        children: [pasteBtn, scanBtn, submitBtn],
      }),
      pasteFeedbackNode,
      scanStateNode,
      scanViewport,
    ],
  });

  const exchangeGrid = el('div', {
    className: 'ui-lan-exchange-grid is-hidden',
    attrs: { 'data-lan-pairing-seat': '' },
    children: [localCodeCard, remoteInputCard],
  });

  // ---------------------------------------------------------------------------
  // Panel 4: 8-Seat Room Roster Panel
  // ---------------------------------------------------------------------------
  const countsNode = el('div', {
    className: 'ui-lan-room-counts ui-mono-value',
    attrs: { 'data-lan-counts': '', 'data-fighters': '0', 'data-spectators': '0' },
  });
  const syncModeBadge = el('span', { className: 'ui-badge ui-lan-sync-badge' });

  const formatButtons = new Map<BattleFormat, HTMLButtonElement>();
  const formatGroup = el('div', {
    className: 'ui-lan-format-group',
    attrs: { role: 'group', 'aria-label': '對戰格式設定' },
    children: BATTLE_FORMAT_OPTIONS.map((opt) => {
      const btn = button(
        opt.shortLabel,
        'ui-lan-format-btn',
        () => {
          if (!currentRoom?.isHost) return;
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.emit({ type: 'lan_set_format', format: opt.value });
        },
        {
          onHover: hover,
          attrs: {
            'data-lan-format': opt.value,
            'aria-pressed': 'false',
            title: opt.label,
          },
        },
      );
      formatButtons.set(opt.value, btn);
      return btn;
    }),
  });

  const seatNoticeNode = el('div', {
    className: 'ui-lan-seat-notice is-hidden',
    attrs: { role: 'status', 'aria-live': 'polite', 'data-lan-seat-notice': '' },
  });

  const lineupIssueNode = el('div', {
    className: 'ui-lan-lineup-issue is-hidden',
    attrs: { role: 'status', 'aria-live': 'polite', 'data-lan-lineup-issue': '' },
  });

  const seatRowRefs = new Map<RoomSeatIndex, SeatRowRefs>();
  const rosterGrid = el('div', {
    className: 'ui-lan-roster-grid',
    attrs: { 'data-lan-roster': '', role: 'list', 'aria-label': '8 席房間名冊' },
  });

  // 全大廳唯一本機身分切換器（移入本機席位列，避免多席隱藏按鈕干擾定位）
  const selfRoleFighterBtn = button(
    '參戰',
    'ui-lan-seg-btn',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'lan_set_role', role: 'fighter' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'role-fighter', 'aria-pressed': 'false' } },
  );
  const selfRoleSpectatorBtn = button(
    '觀戰',
    'ui-lan-seg-btn',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'lan_set_role', role: 'spectator' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'role-spectator', 'aria-pressed': 'false' } },
  );
  const selfRoleSwitch = el('div', {
    className: 'ui-lan-seat-seg',
    children: [selfRoleFighterBtn, selfRoleSpectatorBtn],
  });

  for (const seat of SEAT_INDICES) {
    const isGuestSeat = seat !== 0;
    const seatTag = el('span', {
      className: `ui-lan-seat-tag${seat === 0 ? ' is-host' : ''}`,
      text: seat === 0 ? '席 0 · 房主' : `席 ${seat}`,
    });
    const selfPill = el('span', { className: 'ui-lan-self-pill is-hidden', text: '你' });
    const statePill = el('span', { className: 'ui-lan-seat-state', text: '空席' });
    const rttNode = el('span', {
      className: 'ui-lan-seat-rtt ui-mono-value',
      attrs: { 'data-lan-seat-rtt': '' },
      text: '—',
    });

    const roleSlot = el('div', { className: 'ui-lan-seat-role-slot' });
    const roleBadge = el('span', { className: 'ui-lan-seat-role-badge is-hidden', text: '參戰' });

    const teamSlot = el('div', { className: 'ui-lan-seat-team-slot' });
    const teamBadge = el('span', { className: 'ui-lan-seat-team-badge is-hidden', text: '未分隊' });
    const teamABtn = button(
      'A 隊',
      'ui-lan-seg-btn is-team-a',
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        ctx.emit({ type: 'lan_set_team', team: 0, seat });
      },
      { onHover: hover, attrs: { 'data-lan-action': 'team-a', 'aria-pressed': 'false' } },
    );
    const teamBBtn = button(
      'B 隊',
      'ui-lan-seg-btn is-team-b',
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        ctx.emit({ type: 'lan_set_team', team: 1, seat });
      },
      { onHover: hover, attrs: { 'data-lan-action': 'team-b', 'aria-pressed': 'false' } },
    );
    const teamSwitch = el('div', {
      className: 'ui-lan-seat-seg',
      children: [teamABtn, teamBBtn],
    });

    const openSeatBtn = isGuestSeat
      ? button(
          '產生配對碼',
          'ui-btn ui-btn-secondary ui-btn-xs is-hidden',
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            ctx.emit({ type: 'lan_open_seat', seat: seat as GuestSeatIndex });
          },
          { onHover: hover, attrs: { 'data-lan-action': 'open-seat' } },
        )
      : null;

    const releaseSeatBtn = isGuestSeat
      ? button(
          '移除',
          'ui-btn ui-btn-ghost ui-btn-xs is-hidden',
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'back' });
            ctx.emit({ type: 'lan_release_seat', seat: seat as GuestSeatIndex });
          },
          { onHover: hover, attrs: { 'data-lan-action': 'release-seat' } },
        )
      : null;

    const row = el('div', {
      className: 'ui-lan-seat-row',
      attrs: {
        role: 'listitem',
        'data-lan-seat': String(seat),
        'data-lan-seat-state': 'empty',
        'data-lan-role': '',
        'data-lan-team': '',
        'data-lan-self': 'false',
      },
      children: [
        el('div', {
          className: 'ui-lan-seat-head',
          children: [
            el('div', { className: 'ui-lan-seat-id', children: [seatTag, selfPill] }),
            el('div', { className: 'ui-lan-seat-meta', children: [statePill, rttNode] }),
          ],
        }),
        el('div', {
          className: 'ui-lan-seat-controls',
          children: [
            roleBadge,
            roleSlot,
            teamBadge,
            teamSlot,
            openSeatBtn,
            releaseSeatBtn,
          ],
        }),
      ],
    });

    rosterGrid.appendChild(row);
    seatRowRefs.set(seat, {
      row,
      seatTag,
      selfPill,
      statePill,
      rttNode,
      roleSlot,
      roleBadge,
      teamSlot,
      teamBadge,
      teamSwitch,
      teamABtn,
      teamBBtn,
      openSeatBtn,
      releaseSeatBtn,
    });
  }

  const startSelectBtn = button(
    '開始選角 →',
    'ui-btn ui-btn-primary',
    () => {
      if (!currentRoom?.canStart) return;
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      scanner.stop(initialScanState());
      ctx.emit({ type: 'lan_start_select' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'start-select' } },
  );

  const guestRoomWaitNote = el('span', {
    className: 'ui-lan-guest-wait-note is-hidden',
    text: '等待房主按下「開始選角」…',
  });

  const roomPanel = el('div', {
    className: 'ui-lan-room-panel is-hidden',
    children: [
      el('div', {
        className: 'ui-lan-room-toolbar',
        children: [
          el('div', {
            className: 'ui-lan-room-summary',
            children: [countsNode, syncModeBadge],
          }),
          formatGroup,
        ],
      }),
      seatNoticeNode,
      lineupIssueNode,
      el('div', {
        className: 'ui-lan-room-footer',
        children: [guestRoomWaitNote, startSelectBtn],
      }),
      rosterGrid,
    ],
  });

  // ---------------------------------------------------------------------------
  // Panel 5: Failed (Disconnected / Desync / Host Left / Kicked / Lobby Failure)
  // ---------------------------------------------------------------------------
  const failedTitle = el('h3', { className: 'ui-lan-failed-title' });
  const failedErrorSlot = el('div', { className: 'ui-lan-failed-error-slot' });
  const failedToTitleBtn = button(
    '返回標題畫面',
    'ui-btn ui-btn-ghost',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'back' });
      ctx.emit({ type: 'to_title' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'to-title' } },
  );
  const failedActions = el('div', {
    className: 'ui-lan-failed-actions',
    children: [failedToTitleBtn],
  });
  const failedPanel = el('div', {
    className: 'ui-lan-failed-card is-hidden',
    children: [
      el('div', { className: 'ui-kicker', text: 'LAN CONNECTION NOTICE' }),
      failedTitle,
      failedErrorSlot,
      failedActions,
    ],
  });

  // ---------------------------------------------------------------------------
  // Collapsible LAN Troubleshooting Tips (<details>)
  // ---------------------------------------------------------------------------
  const troubleshoot = el('details', {
    className: 'ui-lan-troubleshoot',
    children: [
      el('summary', {
        className: 'ui-lan-troubleshoot-summary',
        text: '區網連線排錯與使用提示（無法連通或無法掃碼時點此展開）',
      }),
      el('ul', {
        className: 'ui-lan-troubleshoot-list',
        children: LAN_TROUBLESHOOT_TIPS.map((tip) =>
          el('li', {
            children: [
              el('strong', { text: `${tip.title}：` }),
              el('span', { text: tip.detail }),
            ],
          }),
        ),
      }),
    ],
  });

  const body = el('div', {
    className: 'ui-lan-body',
    children: [
      statusBar,
      inlineErrorSlot,
      choosePanel,
      progressPanel,
      exchangeGrid,
      roomPanel,
      failedPanel,
      troubleshoot,
    ],
  });

  const root = el('section', {
    className: 'ui-screen ui-screen-lan',
    children: [header, body],
  });

  // ---------------------------------------------------------------------------
  // In-place Room Roster Sync
  // ---------------------------------------------------------------------------
  const applyRoomPanel = (room: LanRoomStatus | null, showRoomPanel: boolean): void => {
    const visible = showRoomPanel && room !== null;
    roomPanel.classList.toggle('is-hidden', !visible);
    if (!visible || !room) return;

    countsNode.dataset.fighters = String(room.fighterCount);
    countsNode.dataset.spectators = String(room.spectatorCount);
    setTextIfChanged(
      countsNode,
      `成員 ${room.memberCount}/8 ｜ 參戰 ${room.fighterCount} ｜ 觀戰 ${room.spectatorCount}`,
    );
    setTextIfChanged(syncModeBadge, formatRoomSyncModeLabel(room.syncMode));

    for (const [fmt, btn] of formatButtons) {
      const active = room.format === fmt;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.disabled = !room.isHost;
    }

    const noticeText = formatSeatNotice(room.notice);
    seatNoticeNode.classList.toggle('is-hidden', noticeText.length === 0);
    setTextIfChanged(seatNoticeNode, noticeText);

    const issueText = formatLineupIssue(room.lineupIssue, room.format);
    lineupIssueNode.dataset.lanLineupIssue = room.lineupIssue ?? '';
    lineupIssueNode.classList.toggle('is-hidden', room.lineupIssue === null);
    setTextIfChanged(lineupIssueNode, issueText);

    for (const seat of room.seats) {
      const refs = seatRowRefs.get(seat.seat);
      if (!refs) continue;
      const vm = resolveSeatViewModel(seat, room);

      refs.row.dataset.lanSeatState = vm.state;
      refs.row.dataset.lanRole = vm.role ?? '';
      refs.row.dataset.lanTeam = vm.teamAttr;
      refs.row.dataset.lanSelf = String(vm.self);
      refs.row.classList.toggle('is-self', vm.self);
      refs.row.classList.toggle('is-open', vm.state === 'open');
      refs.row.classList.toggle('is-pairing', vm.isPairing);
      refs.row.classList.toggle('is-closed', vm.state === 'closed');

      setTextIfChanged(refs.seatTag, vm.label);
      refs.selfPill.classList.toggle('is-hidden', !vm.self);
      setTextIfChanged(refs.statePill, vm.stateLabel);
      setTextIfChanged(refs.rttNode, vm.rttText);

      // Role controls (single shared selfRoleSwitch mounted into self seat; others show badge)
      if (vm.canToggleRole) {
        if (selfRoleSwitch.parentElement !== refs.roleSlot) {
          refs.roleSlot.appendChild(selfRoleSwitch);
        }
        const isF = vm.role === 'fighter';
        const isS = vm.role === 'spectator';
        selfRoleFighterBtn.classList.toggle('is-active', isF);
        selfRoleFighterBtn.setAttribute('aria-pressed', String(isF));
        selfRoleSpectatorBtn.classList.toggle('is-active', isS);
        selfRoleSpectatorBtn.setAttribute('aria-pressed', String(isS));
      } else if (selfRoleSwitch.parentElement === refs.roleSlot) {
        selfRoleSwitch.remove();
      }
      const showRoleBadge = !vm.canToggleRole && vm.role !== null;
      refs.roleBadge.classList.toggle('is-hidden', !showRoleBadge);
      if (showRoleBadge) {
        refs.roleBadge.classList.toggle('is-spectator', vm.role === 'spectator');
        setTextIfChanged(refs.roleBadge, vm.roleLabel);
      }

      // Team controls (mounted only when seat can assign team, keeping DOM locators clean)
      if (vm.canAssignTeam) {
        if (refs.teamSwitch.parentElement !== refs.teamSlot) {
          refs.teamSlot.appendChild(refs.teamSwitch);
        }
        const isA = vm.teamAttr === 'a';
        const isB = vm.teamAttr === 'b';
        refs.teamABtn.classList.toggle('is-active', isA);
        refs.teamABtn.setAttribute('aria-pressed', String(isA));
        refs.teamBBtn.classList.toggle('is-active', isB);
        refs.teamBBtn.setAttribute('aria-pressed', String(isB));
      } else if (refs.teamSwitch.parentElement === refs.teamSlot) {
        refs.teamSwitch.remove();
      }
      const showTeamBadge =
        !vm.canAssignTeam && room.format !== 'ffa' && vm.state === 'open' && vm.role === 'fighter';
      refs.teamBadge.classList.toggle('is-hidden', !showTeamBadge);
      if (showTeamBadge) {
        refs.teamBadge.dataset.team = vm.teamAttr;
        setTextIfChanged(refs.teamBadge, vm.teamLabel);
      }

      // Host seat pairing / release actions
      if (refs.openSeatBtn) {
        refs.openSeatBtn.classList.toggle('is-hidden', !vm.canOpenSeat);
        setTextIfChanged(refs.openSeatBtn, vm.openSeatLabel);
      }
      if (refs.releaseSeatBtn) {
        refs.releaseSeatBtn.classList.toggle('is-hidden', !vm.canReleaseSeat);
        setTextIfChanged(refs.releaseSeatBtn, vm.releaseSeatLabel);
      }
    }

    startSelectBtn.classList.toggle('is-hidden', !room.isHost);
    startSelectBtn.disabled = !room.canStart;
    guestRoomWaitNote.classList.toggle('is-hidden', room.isHost);
  };

  // ---------------------------------------------------------------------------
  // In-place Update
  // ---------------------------------------------------------------------------
  const applyView = (lobby: LanLobbyModel, room: LanRoomStatus | null): void => {
    const prevStep = lastStep;
    const prevPairing = lastPairingSeat;
    currentLobby = lobby;
    currentRoom = room;
    lastStep = lobby.step;
    const nextPairing = room?.isHost ? room.pairingSeat : null;
    lastPairingSeat = nextPairing;

    const view = resolveLanLobbyView(lobby, room);

    // 步驟改變且不再等待對方連線碼時，立即關閉相機並清舊輸入框
    if (lobby.expects === null) {
      if (scanner.state === 'requesting' || scanner.state === 'scanning') {
        scanner.stop(initialScanState());
      }
      if (prevStep !== lobby.step) {
        codeInput.value = '';
        setTextIfChanged(pasteFeedbackNode, '');
      }
    } else if (
      (prevStep !== null && prevStep !== lobby.step) ||
      (prevPairing !== null && nextPairing !== null && prevPairing !== nextPairing)
    ) {
      // 剛進入 host_offer / guest_scan 或切換配對席位時清空上一次輸入，並重測相機狀態
      codeInput.value = '';
      setTextIfChanged(pasteFeedbackNode, '');
      if (scanner.state !== 'requesting' && scanner.state !== 'scanning') {
        applyScanStateUi(initialScanState());
      }
    }

    // Status bar
    roleBadgeNode.classList.toggle('is-hidden', view.roleBadge === null);
    if (view.roleBadge !== null) {
      setTextIfChanged(roleBadgeNode, view.roleBadge);
      roleBadgeNode.classList.toggle('is-p1', lobby.role === 'host' || room?.isHost === true);
      roleBadgeNode.classList.toggle('is-p2', lobby.role === 'guest' && !room?.isHost);
    }
    setTextIfChanged(statusTextNode, view.statusText);

    closePairingBtn.classList.toggle('is-hidden', !view.showClosePairing);
    regenerateBtn.classList.toggle('is-hidden', !view.showRegenerate);
    setTextIfChanged(regenerateBtn, view.regenerateLabel);

    // 單一 reset 鈕依步驟放於狀態列或失敗面板
    resetBtn.classList.toggle('is-hidden', !view.showReset);
    setTextIfChanged(resetBtn, view.resetLabel);
    if (view.panel === 'failed') {
      resetBtn.className = 'ui-btn ui-btn-primary';
      if (resetBtn.parentElement !== failedActions) {
        failedActions.insertBefore(resetBtn, failedToTitleBtn);
      }
    } else {
      resetBtn.className = `ui-btn ui-btn-ghost ui-btn-sm${view.showReset ? '' : ' is-hidden'}`;
      if (resetBtn.parentElement !== statusActions) {
        statusActions.appendChild(resetBtn);
      }
    }

    // Panels visibility
    choosePanel.classList.toggle('is-hidden', view.panel !== 'choose');
    progressPanel.classList.toggle('is-hidden', view.panel !== 'progress');
    exchangeGrid.classList.toggle('is-hidden', view.panel !== 'exchange');
    failedPanel.classList.toggle('is-hidden', view.panel !== 'failed');

    exchangeGrid.dataset.lanPairingSeat = view.pairingSeat !== null ? String(view.pairingSeat) : '';

    if (view.panel === 'progress') {
      setTextIfChanged(
        progressTitle,
        lobby.step === 'connected'
          ? '連線建立成功'
          : view.pairingSeat !== null
            ? `席 ${view.pairingSeat} 連線建立中`
            : '正在建立區網連線',
      );
      setTextIfChanged(progressDetail, view.statusText);
    }

    // Exchange panels
    localCodeCard.classList.toggle('is-hidden', !view.showLocalCode);
    remoteInputCard.classList.toggle('is-hidden', !view.showRemoteInput);
    exchangeGrid.classList.toggle(
      'is-single-col',
      view.showLocalCode !== view.showRemoteInput,
    );

    if (view.showLocalCode && lobby.localCode) {
      setTextIfChanged(localCardTitle, view.localCodeLabel);
      setTextIfChanged(localCodeNode, lobby.localCode);
      if (renderedQrCode !== lobby.localCode) {
        renderedQrCode = lobby.localCode;
        clearElement(qrBox);
        try {
          qrBox.appendChild(
            createQrSvgElement(
              lobby.localCode,
              lobby.role === 'host' ? '房主 Offer 連線碼 QR Code' : '加入方 Answer 回覆碼 QR Code',
            ),
          );
        } catch {
          qrBox.appendChild(
            el('div', { className: 'ui-lan-qr-fallback', text: 'QR 產生失敗，請直接複製下方連線碼' }),
          );
        }
      }
    } else if (!lobby.localCode) {
      renderedQrCode = null;
      clearElement(qrBox);
      setTextIfChanged(localCodeNode, '');
    }

    if (view.showRemoteInput) {
      setTextIfChanged(remoteCardTitle, view.inputLabel);
      codeInput.placeholder = view.inputPlaceholder;
      setTextIfChanged(submitBtn, view.submitLabel);
    }

    // 8-seat room panel
    applyRoomPanel(room, view.showRoomPanel);

    // Error node (single element moved between inline slot & failed card)
    if (view.panel === 'failed') {
      setTextIfChanged(failedTitle, view.failureTitle ?? '無法連線');
      errorNode.dataset.lanError = lobby.error?.code ?? 'failed';
      errorNode.dataset.severity = 'fatal';
      setTextIfChanged(errorNode, view.failureDetail ?? '');
      errorNode.classList.remove('is-hidden');
      if (errorNode.parentElement !== failedErrorSlot) {
        failedErrorSlot.appendChild(errorNode);
      }
    } else if (view.recoverableError) {
      errorNode.dataset.lanError = lobby.error?.code ?? 'code_malformed';
      errorNode.dataset.severity = 'recoverable';
      setTextIfChanged(errorNode, view.recoverableError);
      errorNode.classList.remove('is-hidden');
      if (errorNode.parentElement !== inlineErrorSlot) {
        inlineErrorSlot.appendChild(errorNode);
      }
    } else {
      errorNode.dataset.lanError = '';
      errorNode.classList.add('is-hidden');
      setTextIfChanged(errorNode, '');
    }

    // Pairing can be opened from a scrolled seat near the bottom of the roster.
    if (prevStep !== lobby.step && (view.panel === 'exchange' || lobby.step === 'room')) {
      body.scrollTop = 0;
    }
  };

  applyView(initialLobby, currentRoom);

  return {
    element: root,
    update(lobby) {
      if (disposed) return;
      applyView(lobby, currentRoom);
    },
    syncLanStatus(status) {
      if (disposed) return;
      const nextRoom = status?.room ?? null;
      applyView(currentLobby, nextRoom);
    },
    handleEscape() {
      if (scanner.state === 'requesting' || scanner.state === 'scanning') {
        ctx.emit({ type: 'ui_sound', cue: 'back' });
        scanner.stop(initialScanState());
        return true;
      }
      if (currentRoom?.isHost && currentRoom.pairingSeat !== null && currentRoom.memberCount >= 2) {
        ctx.emit({ type: 'ui_sound', cue: 'back' });
        ctx.emit({ type: 'lan_close_pairing' });
        return true;
      }
      return false;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (copyFeedbackTimer !== null) {
        clearTimeout(copyFeedbackTimer);
        copyFeedbackTimer = null;
      }
      scanner.dispose();
    },
  };
}
