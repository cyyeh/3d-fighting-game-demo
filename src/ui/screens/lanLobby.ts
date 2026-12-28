/**
 * 同區網雙人對戰大廳（lan_lobby）：
 * - 建立房間（房主 P1）與加入房間（加入方 P2）雙流程。
 * - 純前端內嵌 SVG QR Code（createQrSvgElement）、一鍵複製（含 Clipboard / execCommand / 長按三層降級）、
 *   貼上、HTTPS 後置鏡頭掃碼（BarcodeDetector 優先＋動態 import('qr/decode.js') 回退）與自動降級引導。
 * - 支援就地 update(lobby)（不重建 DOM、保留輸入框內容與進行中的掃碼器）。
 * - 折疊式區網排錯提示與斷線／不同步失敗面板。
 * - 離開畫面或 dispose() 時保證停止所有相機 MediaStreamTrack。
 */

import type { LanLobbyModel, LanLobbyStep, UiIntent } from '../../game/contracts';
import type { FighterId } from '../../types/combat';
import { button, clearElement, el, setTextIfChanged } from '../dom';
import {
  formatQrScanState,
  LAN_TROUBLESHOOT_TIPS,
  resolveLanLobbyView,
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
}

export interface LanLobbyHandle {
  readonly element: HTMLElement;
  update(lobby: LanLobbyModel): void;
  /** 若相機掃碼開啟中，Esc 先關閉掃碼並回傳 true；否則交由外層返回模式選擇。 */
  handleEscape(): boolean;
  dispose(): void;
}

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

export function renderLanLobbyScreen(
  ctx: LanLobbyContext,
  initialLobby: LanLobbyModel,
): LanLobbyHandle {
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });

  let currentLobby: LanLobbyModel = initialLobby;
  let renderedQrCode: string | null = null;
  let lastStep: LanLobbyStep | null = null;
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
              el('div', { className: 'ui-kicker', text: 'LAN P2P MULTIPLAYER · ZERO SERVER' }),
              el('h2', { className: 'ui-page-title', text: '同區網雙人對戰大廳' }),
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
  // Status Bar & Single Shared Reset / Regenerate / Error Nodes
  // ---------------------------------------------------------------------------
  const roleBadgeNode = el('span', { className: 'ui-slot-badge is-p1 is-hidden' });
  const statusTextNode = el('span', { className: 'ui-lan-status-text' });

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

  // 全大廳唯一 [data-lan-action="reset"]：進行中放在狀態列，失敗時移入失敗面板操作列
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
    children: [regenerateBtn, resetBtn],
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
  // Panel 1: Choose Role (Host P1 / Guest P2)
  // ---------------------------------------------------------------------------
  const choosePanel = el('div', {
    className: 'ui-lan-choose-grid',
    children: [
      button(
        '建立房間（房主 P1）',
        'ui-lan-role-card is-host',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.emit({ type: 'lan_create' });
        },
        {
          onHover: hover,
          attrs: { 'data-lan-action': 'create' },
          children: [
            el('span', { className: 'ui-slot-badge is-p1', text: 'HOST · P1' }),
            el('h3', { className: 'ui-lan-role-title', text: '建立房間（房主 P1）' }),
            el('p', {
              className: 'ui-lan-role-desc',
              text: '產生 Offer 連線碼與 QR Code 供對手掃描或複製，再讀取加入方的回覆碼即可連線。',
            }),
            el('ul', {
              className: 'ui-lan-role-bullets',
              children: [
                el('li', { text: '操控 P1（可使用本機鍵盤、手把或行動觸控）' }),
                el('li', { text: '雙端選角完成後由房主挑選對戰場地與開戰' }),
              ],
            }),
            el('span', { className: 'ui-mode-cta', text: '建立房間並產生連線碼 →' }),
          ],
        },
      ),
      button(
        '加入房間（加入方 P2）',
        'ui-lan-role-card is-guest',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.emit({ type: 'lan_join' });
        },
        {
          onHover: hover,
          attrs: { 'data-lan-action': 'join' },
          children: [
            el('span', { className: 'ui-slot-badge is-p2', text: 'GUEST · P2' }),
            el('h3', { className: 'ui-lan-role-title', text: '加入房間（加入方 P2）' }),
            el('p', {
              className: 'ui-lan-role-desc',
              text: '掃描或貼上房主的 Offer 連線碼，產生 Answer 回覆碼讓房主掃描或貼上後自動連通。',
            }),
            el('ul', {
              className: 'ui-lan-role-bullets',
              children: [
                el('li', { text: '操控 P2（各自獨立單人鍵盤、手把或行動觸控）' }),
                el('li', { text: '與房主即時同步 3D 選角展示台、選場地與對戰' }),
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
            setFeedback('已複製連線碼！可傳送給同區網對手貼上');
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
    children: [localCodeCard, remoteInputCard],
  });

  // ---------------------------------------------------------------------------
  // Panel 4: Failed (Disconnected / Desync / Lobby Failure)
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
      failedPanel,
      troubleshoot,
    ],
  });

  const root = el('section', {
    className: 'ui-screen ui-screen-lan',
    children: [header, body],
  });

  // ---------------------------------------------------------------------------
  // In-place Update
  // ---------------------------------------------------------------------------
  const applyLobby = (lobby: LanLobbyModel): void => {
    const prevStep = lastStep;
    currentLobby = lobby;
    lastStep = lobby.step;

    const view = resolveLanLobbyView(lobby);

    // 步驟改變且不再等待對方連線碼時，立即關閉相機並清舊輸入框
    if (lobby.expects === null) {
      if (scanner.state === 'requesting' || scanner.state === 'scanning') {
        scanner.stop(initialScanState());
      }
      if (prevStep !== lobby.step) {
        codeInput.value = '';
        setTextIfChanged(pasteFeedbackNode, '');
      }
    } else if (prevStep !== null && prevStep !== lobby.step) {
      // 剛進入 host_offer 或 guest_scan 時清空上一次輸入，並重測相機狀態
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
      roleBadgeNode.classList.toggle('is-p1', lobby.role === 'host');
      roleBadgeNode.classList.toggle('is-p2', lobby.role === 'guest');
    }
    setTextIfChanged(statusTextNode, view.statusText);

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

    if (view.panel === 'progress') {
      setTextIfChanged(
        progressTitle,
        lobby.step === 'connected' ? '連線建立成功' : '正在建立區網連線',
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
  };

  applyLobby(initialLobby);

  return {
    element: root,
    update(lobby) {
      if (disposed) return;
      applyLobby(lobby);
    },
    handleEscape() {
      if (scanner.state === 'requesting' || scanner.state === 'scanning') {
        ctx.emit({ type: 'ui_sound', cue: 'back' });
        scanner.stop(initialScanState());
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
