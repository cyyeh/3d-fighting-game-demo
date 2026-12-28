/**
 * 標題、模式選擇、場地選擇、載入與賽後結算畫面。
 */

import { ROSTER, ROSTER_ORDER } from '../../data/roster';
import { STAGES, STAGE_ORDER } from '../../data/stages';
import type {
  BattleRoomInfo,
  InputStatus,
  InstallUiState,
  LanRoomStatus,
  LanStatus,
  MatchSummary,
  UiIntent,
} from '../../game/contracts';
import type { FighterId, GameMode, PlayerSlot, StageId } from '../../types/combat';
import {
  button,
  clearElement,
  el,
  measureGridColumns,
  scrollElementIntoView,
  setTextIfChanged,
} from '../dom';
import { formatRoundEndReason, formatTitleSubtitle, LOADING_TIPS } from '../format';
import {
  resolveTitleInstallBannerCopy,
  shouldShowTitleInstallHint,
} from '../installGuideModel';
import { createInstallMiniIcon } from '../installGuideView';
import {
  buildResultStandings,
  formatBattleFormatLabel,
  formatLanBadge,
  formatLanVoteSummary,
  formatLineupIssue,
  formatTeamLabel,
} from '../lanModel';
import type { GuideTabId } from '../modals';
import { pickRandomStage, stepStageSelection, type GridNavDirection } from '../selectState';

const ARENA_COMBAT_RADIUS_METERS = 12;

export interface MenuScreenContext {
  emit(intent: UiIntent): void;
  openSettings(): void;
  openGuide(tab?: GuideTabId, fighter?: FighterId): void;
  getInputStatus(): InputStatus;
  getInstallState(): InstallUiState;
  getLanStatus(): LanStatus | null;
}

export interface InputAwareScreenHandle {
  readonly element: HTMLElement;
  syncInputStatus(status: InputStatus): void;
}

export interface TitleScreenHandle extends InputAwareScreenHandle {
  syncInstallState(state: InstallUiState): void;
}

export interface StageSelectHandle {
  readonly element: HTMLElement;
  handleKeyDown(event: KeyboardEvent): boolean;
  syncLanStatus(status: LanStatus | null): void;
}

export interface ResultScreenHandle {
  readonly element: HTMLElement;
  syncLanStatus(status: LanStatus | null): void;
}

export interface LoadingScreenHandle {
  readonly element: HTMLElement;
  setProgress(progress: number, label?: string): void;
}

function stageGradient(stageId: StageId): string {
  const palette = STAGES[stageId].palette;
  const c0 = palette[0] ?? '#1a2233';
  const c1 = palette[1] ?? '#2b2b2e';
  const c2 = palette[2] ?? '#ff7a1a';
  const c3 = palette[3] ?? '#22262f';
  return `linear-gradient(135deg, ${c0} 0%, ${c3} 45%, ${c1} 76%, ${c2} 100%)`;
}

export function renderTitleScreen(ctx: MenuScreenContext): TitleScreenHandle {
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });
  const inputStatus = ctx.getInputStatus();

  const rosterPreview = el('div', {
    className: 'ui-title-roster-strip',
    attrs: { role: 'list', 'aria-label': `全部 ${ROSTER_ORDER.length} 位職業角色` },
    children: ROSTER_ORDER.map((id) => {
      const f = ROSTER[id];
      const home = STAGES[f.homeStage];
      return el('div', {
        className: 'ui-title-crest',
        attrs: { role: 'listitem', style: `--crest-accent: ${f.visual.palette.accent}` },
        dataset: { fighterId: id },
        children: [
          el('span', { className: 'ui-crest-role', text: f.role }),
          el('strong', { className: 'ui-crest-name', text: f.name }),
          el('span', { className: 'ui-crest-stage', text: home.name }),
        ],
      });
    }),
  });

  const primaryActions = el('div', {
    className: 'ui-title-actions',
    children: [
      button(
        '開始對戰',
        'ui-btn ui-btn-primary ui-btn-lg',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.emit({ type: 'open_mode_select' });
        },
        { onHover: hover },
      ),
      button(
        '操作教學與出招表',
        'ui-btn ui-btn-secondary ui-btn-lg',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.openGuide('controls');
        },
        { onHover: hover },
      ),
      button(
        '系統設定',
        'ui-btn ui-btn-ghost ui-btn-lg',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.openSettings();
        },
        { onHover: hover },
      ),
    ],
  });

  const formatTitleGp = (status: InputStatus): string => {
    const hasTouch = Boolean(status.players[0].touch);
    if (status.gamepads.length > 0) {
      return hasTouch
        ? `觸控就緒・已連線手把 ${status.gamepads.length} 支`
        : `已連線手把：${status.gamepads.length} 支`;
    }
    return hasTouch
      ? '觸控介面就緒・支援橫向多點觸控'
      : '鍵盤就緒・可隨時接入手把';
  };

  const gpPill = el('span', {
    className: 'ui-gp-pill',
    text: formatTitleGp(inputStatus),
  });

  const footer = el('div', {
    className: 'ui-title-footer',
    children: [
      el('span', { text: '三戰兩勝 BO3｜全 3D 鎖定競技場｜鍵盤・手把・行動觸控' }),
      gpPill,
    ],
  });

  const installBadge = el('span', { className: 'ui-install-banner-badge' });
  const installHeadline = el('strong', { className: 'ui-install-banner-title' });
  const installDetail = el('span', { className: 'ui-install-banner-detail' });

  const installOneTapBtn = button(
    '一鍵安裝',
    'ui-btn ui-btn-primary ui-btn-xs ui-install-banner-onetap is-hidden',
    () => {
      // 同步送出以保留瀏覽器 user gesture 上下文
      ctx.emit({ type: 'request_install' });
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
    },
    { onHover: hover, attrs: { 'data-install-action': 'one-tap' } },
  );

  const installGuideBtn = button(
    '動畫教學',
    'ui-btn ui-btn-accent ui-btn-xs ui-install-banner-guide',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.openGuide('install');
    },
    { onHover: hover, attrs: { 'data-install-action': 'open-guide' } },
  );

  const installDismissBtn = button(
    '不再顯示',
    'ui-btn ui-btn-ghost ui-btn-xs ui-install-banner-dismiss',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'back' });
      ctx.emit({ type: 'dismiss_install_hint' });
    },
    {
      onHover: hover,
      attrs: {
        'data-install-action': 'dismiss-hint',
        'aria-label': '永久關閉加入主畫面提示',
      },
    },
  );

  const installBanner = el('aside', {
    className: 'ui-install-banner is-hidden',
    attrs: {
      role: 'region',
      'aria-label': '加入主畫面快捷提示',
    },
    dataset: {
      installBanner: 'title',
      installVisible: 'false',
    },
    children: [
      el('div', {
        className: 'ui-install-banner-lead',
        children: [
          el('span', {
            className: 'ui-install-banner-icon',
            attrs: { 'aria-hidden': 'true' },
            children: [createInstallMiniIcon()],
          }),
          el('div', {
            className: 'ui-install-banner-copy',
            children: [
              el('div', {
                className: 'ui-install-banner-head',
                children: [installBadge, installHeadline],
              }),
              installDetail,
            ],
          }),
        ],
      }),
      el('div', {
        className: 'ui-install-banner-actions',
        children: [installOneTapBtn, installGuideBtn, installDismissBtn],
      }),
    ],
  });

  const applyInstallState = (state: InstallUiState): void => {
    const visible = shouldShowTitleInstallHint('title', state);
    installBanner.classList.toggle('is-hidden', !visible);
    installBanner.dataset.installVisible = String(visible);
    installBanner.dataset.installOs = state.environment.os;
    installBanner.dataset.installGuide = state.environment.guide;
    installBanner.dataset.promptAvailable = String(state.promptAvailable);
    if (!visible) return;

    const copy = resolveTitleInstallBannerCopy(state);
    setTextIfChanged(installBadge, copy.badge);
    setTextIfChanged(installHeadline, copy.headline);
    setTextIfChanged(installDetail, copy.detail);
    setTextIfChanged(installGuideBtn, copy.guideButtonLabel);

    installOneTapBtn.classList.toggle('is-hidden', !copy.showOneTap);
    installOneTapBtn.disabled = copy.oneTapDisabled;
    setTextIfChanged(installOneTapBtn, copy.oneTapLabel);
  };

  applyInstallState(ctx.getInstallState());

  const element = el('section', {
    className: 'ui-screen ui-screen-title',
    children: [
      el('div', {
        className: 'ui-title-hero',
        children: [
          el('div', { className: 'ui-kicker', text: '3D REALISTIC OCCUPATIONAL ARENA FIGHTER' }),
          el('h1', { className: 'ui-title-heading', text: '職業競技場 3D 格鬥' }),
          el('p', {
            className: 'ui-title-sub',
            text: formatTitleSubtitle(),
          }),
          primaryActions,
          installBanner,
        ],
      }),
      rosterPreview,
      footer,
    ],
  });

  return {
    element,
    syncInputStatus(status) {
      setTextIfChanged(gpPill, formatTitleGp(status));
    },
    syncInstallState(state) {
      applyInstallState(state);
    },
  };
}

export function renderModeSelectScreen(ctx: MenuScreenContext): InputAwareScreenHandle {
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });
  const inputStatus = ctx.getInputStatus();

  const header = el('header', {
    className: 'ui-topbar',
    children: [
      el('div', {
        className: 'ui-topbar-left',
        children: [
          button('← 返回標題', 'ui-btn ui-btn-ghost ui-btn-sm', () => {
            ctx.emit({ type: 'ui_sound', cue: 'back' });
            ctx.emit({ type: 'back' });
          }, { onHover: hover }),
          el('div', {
            children: [
              el('div', { className: 'ui-kicker', text: 'SELECT MODE' }),
              el('h2', { className: 'ui-page-title', text: '選擇對戰模式' }),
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

  const makeModeCard = (opts: {
    readonly tag: string;
    readonly title: string;
    readonly desc: string;
    readonly bullets: readonly string[];
    readonly cta?: string;
    readonly tone: 'pve-basic' | 'pve-adv' | 'pvp';
    readonly onSelect: () => void;
  }): HTMLButtonElement =>
    button(
      opts.title,
      `ui-mode-card is-${opts.tone}`,
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        opts.onSelect();
      },
      {
        onHover: hover,
        children: [
          el('span', { className: 'ui-mode-tag', text: opts.tag }),
          el('h3', { className: 'ui-mode-title', text: opts.title }),
          el('p', { className: 'ui-mode-desc', text: opts.desc }),
          el('ul', {
            className: 'ui-mode-bullets',
            children: opts.bullets.map((b) => el('li', { text: b })),
          }),
          el('span', { className: 'ui-mode-cta', text: opts.cta ?? '進入選角 →' }),
        ],
      },
    );

  const cards = el('div', {
    className: 'ui-mode-grid',
    children: [
      makeModeCard({
        tag: 'SINGLE PLAYER · PvE',
        title: '單人對戰・基礎 AI',
        desc: '與穩定節奏的職業對手切磋，適合熟悉 360° 走位、連段節奏與各職業專屬機制。',
        bullets: ['支援單人鍵盤、遊戲手把與行動多點觸控', '自由選擇對手職業或隨機應戰', 'BO3 三戰兩勝制'],
        tone: 'pve-basic',
        onSelect: () => ctx.emit({ type: 'select_mode', mode: 'pve', aiDifficulty: 'basic' }),
      }),
      makeModeCard({
        tag: 'SINGLE PLAYER · PvE HARD',
        title: '單人對戰・進階 AI',
        desc: '高強度實戰對抗：AI 會進行距離控管、防禦反擊、閃避與職業技能應對。',
        bullets: ['主動判斷射程、破防與反制時機', '對異常狀態與滿氣必殺積極應對', '檢驗連段與立回實力'],
        tone: 'pve-adv',
        onSelect: () => ctx.emit({ type: 'select_mode', mode: 'pve', aiDifficulty: 'advanced' }),
      }),
      makeModeCard({
        tag: 'LAN 2–8P STAR ROOM · PvP',
        title: '同區網雙人／多人房間（2–8 人）',
        desc: '支援經典同區網雙人對戰，以及 3–8 人大亂鬥、2v2／3v3／4v4 分隊與即時觀戰！純前端 WebRTC 直連免伺服器，不做分割畫面。',
        bullets: [
          '逐席 QR Code 掃碼與連線碼複製貼上，最多容納 8 席（2–8 參戰＋最多 6 觀戰）',
          '各端獨立使用單人鍵盤、手把或行動多點觸控，支援多目標切換與觀戰視角',
          '2 人鎖步同步／3–8 人房主權威 60 Hz 快照，開局前與賽後可不斷線自由切換身分',
        ],
        cta: '進入區網房間大廳 →',
        tone: 'pvp',
        onSelect: () => ctx.emit({ type: 'select_mode', mode: 'pvp', aiDifficulty: null }),
      }),
    ],
  });

  const formatDeviceText = (status: InputStatus): string =>
    `目前裝置：P1 ${status.players[0].label}｜P2 ${status.players[1].label}`;
  const formatModeGpText = (status: InputStatus): string => {
    if (status.gamepads.length > 0) {
      return `已連線手把 ${status.gamepads.length} 支（自動對應本機玩家）`;
    }
    return status.players[0].touch
      ? '提示：支援橫向多點觸控，亦可外接手把或鍵盤'
      : '提示：插上手把並按任意鍵即可自動啟用';
  };

  const deviceSpan = el('span', { text: formatDeviceText(inputStatus) });
  const gpSpan = el('span', { text: formatModeGpText(inputStatus) });

  const inputStrip = el('div', {
    className: 'ui-mode-footer',
    children: [deviceSpan, gpSpan],
  });

  const element = el('section', {
    className: 'ui-screen ui-screen-mode',
    children: [header, cards, inputStrip],
  });

  return {
    element,
    syncInputStatus(status) {
      setTextIfChanged(deviceSpan, formatDeviceText(status));
      setTextIfChanged(gpSpan, formatModeGpText(status));
    },
  };
}

export function renderStageSelectScreen(
  ctx: MenuScreenContext,
  data: {
    readonly mode: GameMode;
    readonly fighters: readonly [FighterId, FighterId, ...FighterId[]];
    readonly selected: StageId | null;
    readonly localSlot: PlayerSlot;
  },
): StageSelectHandle {
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });
  const isLan = data.mode === 'pvp';
  let latestLan = isLan ? ctx.getLanStatus() : null;
  const isHost = !isLan || (latestLan?.room ? latestLan.room.isHost : data.localSlot === 0);
  const isGuest = isLan && !isHost;
  let selectedId: StageId =
    (isGuest ? latestLan?.stageCursor : null) ?? data.selected ?? ROSTER[data.fighters[0]].homeStage;

  const root = el('section', { className: `ui-screen ui-screen-stage${isGuest ? ' is-lan-guest' : ''}` });
  const cardsContainer = el('div', { className: 'ui-stage-grid' });
  const detailPanel = el('aside', { className: 'ui-stage-detail' });

  const lanPill = isLan
    ? el('span', {
        className: 'ui-lan-header-pill ui-mono-value',
        text: latestLan ? formatLanBadge(latestLan) : '區網連線中',
      })
    : null;

  const matchupPill =
    data.fighters.length <= 2
      ? el('div', {
          className: 'ui-matchup-pill',
          children: [
            el('span', {
              className: 'is-p1',
              text: isLan
                ? `${data.localSlot === 0 ? '你' : '對手'} (P1) ${ROSTER[data.fighters[0]].name}`
                : `P1 ${ROSTER[data.fighters[0]].name}`,
            }),
            el('span', { className: 'ui-vs', text: 'VS' }),
            el('span', {
              className: 'is-p2',
              text: isLan
                ? `${data.localSlot === 1 ? '你' : '對手'} (P2) ${ROSTER[data.fighters[1]].name}`
                : `CPU ${ROSTER[data.fighters[1]].name}`,
            }),
          ],
        })
      : el('div', {
          className: 'ui-matchup-pill is-multi',
          attrs: {
            title: data.fighters.map((id, i) => `P${i + 1} ${ROSTER[id].name}`).join(' / '),
          },
          children: [
            el('span', {
              className: 'is-p1',
              text: `${formatBattleFormatLabel(latestLan?.room?.format ?? 'ffa')}`,
            }),
            el('span', { className: 'ui-vs', text: '·' }),
            el('span', {
              className: 'is-p2',
              text: `${data.fighters.length} 位參戰${
                latestLan?.room && latestLan.room.spectatorCount > 0
                  ? ` + ${latestLan.room.spectatorCount} 觀戰`
                  : ''
              }`,
            }),
          ],
        });

  const header = el('header', {
    className: 'ui-topbar',
    children: [
      el('div', {
        className: 'ui-topbar-left',
        children: [
          !isGuest
            ? button(
                '← 返回選角',
                'ui-btn ui-btn-ghost ui-btn-sm',
                () => {
                  ctx.emit({ type: 'ui_sound', cue: 'back' });
                  ctx.emit({ type: 'back' });
                },
                { onHover: hover },
              )
            : null,
          el('div', {
            children: [
              el('div', {
                className: 'ui-kicker',
                text: isGuest
                  ? `LAN 成員 · 跟隨房主即時預覽（${STAGE_ORDER.length} 張場地）`
                  : `SELECT ARENA · ${STAGE_ORDER.length}`,
              }),
              el('h2', {
                className: 'ui-page-title',
                text: isGuest ? '檢視房主選擇場地' : '選擇對戰場地',
              }),
            ],
          }),
        ],
      }),
      matchupPill,
      el('div', {
        className: 'ui-topbar-right',
        children: [
          lanPill,
          isLan
            ? button(
                '離開房間',
                'ui-btn ui-btn-ghost ui-btn-sm',
                () => {
                  ctx.emit({ type: 'ui_sound', cue: 'back' });
                  ctx.emit({ type: 'lan_leave' });
                },
                { onHover: hover, attrs: { 'data-lan-action': 'leave' } },
              )
            : null,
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

  const stageCardMap = new Map<StageId, HTMLButtonElement>();

  const scrollSelectedCard = (instant = false): void => {
    scrollElementIntoView(stageCardMap.get(selectedId), {
      block: instant ? 'center' : 'nearest',
      inline: 'nearest',
      instant,
    });
  };

  const emitHostStageCursor = (): void => {
    if (isLan && !isGuest) {
      ctx.emit({ type: 'lan_stage_cursor', stageId: selectedId });
    }
  };

  const renderDetail = (): void => {
    clearElement(detailPanel);
    const stage = STAGES[selectedId];
    const home = ROSTER[stage.homeFighter];
    const room = latestLan?.room ?? null;
    const canHostStart = !isLan || !room || room.canStart;
    const lineupWarning =
      isLan && !isGuest && room && !room.canStart
        ? formatLineupIssue(room.lineupIssue, room.format)
        : '';

    const detailBody = el('div', {
      className: 'ui-stage-detail-body',
      children: [
        el('div', {
          className: 'ui-stage-detail-hero',
          attrs: { style: `background: ${stageGradient(selectedId)}` },
          children: [
            el('span', { className: 'ui-badge', text: `代表職業：${home.name}（${home.role}）` }),
            el('h3', { text: stage.name }),
          ],
        }),
        el('p', { className: 'ui-stage-detail-desc', text: stage.description }),
        el('div', {
          className: 'ui-stage-specs',
          children: [
            el('div', {
              className: 'ui-spec-item',
              children: [
                el('span', { className: 'ui-spec-label', text: '競技場規格' }),
                el('span', {
                  text: `半徑 ${ARENA_COMBAT_RADIUS_METERS}m 平坦圓形戰鬥區｜${stage.boundaryMarker}`,
                }),
              ],
            }),
            el('div', {
              className: 'ui-spec-item',
              children: [
                el('span', { className: 'ui-spec-label', text: '地面材質' }),
                el('span', { text: stage.floor }),
              ],
            }),
            el('div', {
              className: 'ui-spec-item',
              children: [
                el('span', { className: 'ui-spec-label', text: '光影氛圍' }),
                el('span', { text: stage.lighting.key.description }),
              ],
            }),
          ],
        }),
        el('div', {
          className: 'ui-stage-chips-block',
          children: [
            el('div', { className: 'ui-spec-label', text: '環境動態細節' }),
            el('div', {
              className: 'ui-chip-list',
              children: stage.dynamicDetails.map((d) => el('span', { className: 'ui-tag', text: d })),
            }),
          ],
        }),
      ],
    });

    const actionChildren: HTMLElement[] = isGuest
      ? [
          el('span', { className: 'ui-lan-guest-wait-note', text: '由房主（席 0）決定場地並開戰' }),
          button('等待房主開戰…', 'ui-btn ui-btn-secondary', () => {}, { disabled: true }),
        ]
      : [
          ...(lineupWarning
            ? [el('span', { className: 'ui-lan-lineup-inline', text: lineupWarning })]
            : []),
          button(
            '隨機場地',
            'ui-btn ui-btn-secondary',
            () => {
              selectedId = pickRandomStage(selectedId, Math.random());
              ctx.emit({ type: 'ui_sound', cue: 'confirm' });
              emitHostStageCursor();
              syncSelection(true);
            },
            { onHover: hover },
          ),
          button(
            '進入競技場開戰',
            'ui-btn ui-btn-primary',
            () => {
              if (!canHostStart) return;
              ctx.emit({ type: 'ui_sound', cue: 'confirm' });
              ctx.emit({ type: 'confirm_stage', stageId: selectedId });
            },
            { onHover: hover, disabled: !canHostStart },
          ),
        ];

    detailPanel.append(
      detailBody,
      el('div', {
        className: 'ui-stage-actions',
        children: actionChildren,
      }),
    );
    detailBody.scrollTop = 0;
  };

  const syncSelection = (shouldScroll: boolean, instant = false): void => {
    for (const [id, card] of stageCardMap) {
      const isSelected = id === selectedId;
      card.classList.toggle('is-selected', isSelected);
      card.setAttribute('aria-pressed', String(isSelected));
    }
    renderDetail();
    if (shouldScroll) {
      scrollSelectedCard(instant);
    }
  };

  // 一次性建立全部 12 張場地卡，保留捲動位置並於選取／鍵盤導覽時自動捲入視區
  for (const id of STAGE_ORDER) {
    const stage = STAGES[id];
    const home = ROSTER[stage.homeFighter];
    const isSelected = id === selectedId;
    const card = button(
      stage.name,
      `ui-stage-card ${isSelected ? 'is-selected' : ''}${isGuest ? ' is-readonly' : ''}`,
      () => {
        if (isGuest) return;
        if (selectedId !== id) {
          selectedId = id;
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          emitHostStageCursor();
          syncSelection(true);
        }
      },
      {
        onHover: isGuest ? undefined : hover,
        attrs: {
          'aria-pressed': String(isSelected),
          ...(isGuest ? { 'aria-disabled': 'true' } : {}),
        },
        children: [
          el('div', {
            className: `ui-stage-banner is-${id}`,
            attrs: { style: `background: ${stageGradient(id)}` },
            children: [
              el('span', { className: 'ui-stage-home-tag', text: `主場・${home.name}` }),
              el('div', {
                className: 'ui-stage-swatches',
                children: stage.palette.map((hex) =>
                  el('span', { className: 'ui-swatch', attrs: { style: `background:${hex}` } }),
                ),
              }),
            ],
          }),
          el('div', {
            className: 'ui-stage-card-body',
            children: [
              el('h3', { text: stage.name }),
              el('p', { text: stage.description }),
            ],
          }),
        ],
      },
    );
    card.dataset.stageId = id;
    stageCardMap.set(id, card);
    cardsContainer.appendChild(card);
  }

  renderDetail();
  emitHostStageCursor();

  const layout = el('div', {
    className: 'ui-stage-layout',
    children: [cardsContainer, detailPanel],
  });
  root.append(header, layout);

  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => scrollSelectedCard(true));
  }

  const navigateStage = (direction: GridNavDirection): void => {
    if (isGuest) return;
    const cols = measureGridColumns(cardsContainer);
    const next = stepStageSelection(selectedId, direction, cols);
    if (next !== selectedId) {
      selectedId = next;
      ctx.emit({ type: 'ui_sound', cue: 'hover' });
      emitHostStageCursor();
      syncSelection(true);
    }
  };

  return {
    element: root,
    syncLanStatus(status) {
      if (!isLan) return;
      const prevCanStart = latestLan?.room?.canStart;
      latestLan = status;
      if (lanPill) {
        setTextIfChanged(lanPill, status ? formatLanBadge(status) : '區網連線中');
      }
      if (isGuest && status?.stageCursor && status.stageCursor !== selectedId) {
        selectedId = status.stageCursor;
        syncSelection(true);
        return;
      }
      if (!isGuest && status?.room?.canStart !== prevCanStart) {
        renderDetail();
      }
    },
    handleKeyDown(event) {
      if (isGuest) return false;
      if (event.code === 'ArrowRight' || event.code === 'KeyD') {
        navigateStage('right');
        return true;
      }
      if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
        navigateStage('left');
        return true;
      }
      if (event.code === 'ArrowDown' || event.code === 'KeyS') {
        navigateStage('down');
        return true;
      }
      if (event.code === 'ArrowUp' || event.code === 'KeyW') {
        navigateStage('up');
        return true;
      }
      if (event.code === 'KeyR') {
        if (event.repeat) return true;
        selectedId = pickRandomStage(selectedId, Math.random());
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        emitHostStageCursor();
        syncSelection(true);
        return true;
      }
      if (event.code === 'Enter' || event.code === 'Space') {
        if (event.repeat) return true;
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        ctx.emit({ type: 'confirm_stage', stageId: selectedId });
        return true;
      }
      return false;
    },
  };
}

export function renderLoadingScreen(initialLabel: string): LoadingScreenHandle {
  const labelNode = el('div', { className: 'ui-loading-label', text: initialLabel });
  const pctNode = el('span', { className: 'ui-mono-value', text: '0%' });
  const fillNode = el('div', { className: 'ui-loading-fill' });
  const tip = LOADING_TIPS[Math.floor(Math.random() * LOADING_TIPS.length)] ?? LOADING_TIPS[0] ?? '';

  const root = el('section', {
    className: 'ui-screen ui-screen-loading',
    children: [
      el('div', {
        className: 'ui-loading-card',
        children: [
          el('div', { className: 'ui-kicker', text: 'PREPARING ARENA' }),
          el('h2', { className: 'ui-loading-title', text: '正在載入 3D 寫實競技場' }),
          el('div', {
            className: 'ui-loading-meta',
            children: [labelNode, pctNode],
          }),
          el('div', { className: 'ui-loading-track', children: [fillNode] }),
          el('p', { className: 'ui-loading-tip', text: `戰鬥提示：${tip}` }),
        ],
      }),
    ],
  });

  return {
    element: root,
    setProgress(progress, label) {
      const clamped = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
      const pct = Math.round(clamped * 100);
      fillNode.style.width = `${pct}%`;
      pctNode.textContent = `${pct}%`;
      if (label !== undefined) labelNode.textContent = label;
    },
  };
}

export function renderResultScreen(
  ctx: MenuScreenContext,
  summary: MatchSummary,
  localSlot: PlayerSlot = 0,
  room?: BattleRoomInfo,
): ResultScreenHandle {
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });
  const p1 = summary.players[0];
  const p2 = summary.players[1];
  const p1Spec = ROSTER[p1.fighterId];
  const p2Spec = ROSTER[p2.fighterId];
  const stage = STAGES[summary.stageId];
  const isLan = summary.mode === 'pvp';
  const format = summary.format ?? room?.format ?? 'ffa';
  const isTeam = format !== 'ffa';
  const isMulti = summary.players.length > 2 || isTeam;
  const standings = buildResultStandings(summary, room, localSlot);

  const p2Tag = isLan
    ? localSlot === 1
      ? '你 (P2)'
      : '對手 (P2)'
    : p2.controller === 'ai'
      ? 'CPU'
      : 'P2';
  const modeLabel = isLan
    ? room || isMulti
      ? `區網房間・${formatBattleFormatLabel(format)}`
      : '區網對戰'
    : `PvE 單人對戰・${summary.aiDifficulty === 'advanced' ? '進階 AI' : '基礎 AI'}`;

  const winnerRow = summary.winner !== null ? standings.find((r) => r.slot === summary.winner) : undefined;
  let headline: string;
  if (isTeam) {
    headline =
      summary.winnerTeam === 0
        ? 'A 隊獲得勝利'
        : summary.winnerTeam === 1
          ? 'B 隊獲得勝利'
          : '平手・兩隊勢均力敵';
  } else if (!winnerRow) {
    headline = '平手・勢均力敵';
  } else if (isMulti) {
    headline = `${winnerRow.tag} ${winnerRow.name} 獲得第 1 名`;
  } else if (isLan) {
    headline = winnerRow.isLocal
      ? `你（P${winnerRow.slot + 1} ${winnerRow.name}）獲得勝利`
      : `對手（P${winnerRow.slot + 1} ${winnerRow.name}）獲得勝利`;
  } else {
    headline = winnerRow.slot === 0 ? `P1 ${p1Spec.name} 獲得勝利` : `${p2Tag} ${p2Spec.name} 獲得勝利`;
  }

  const teamAWins = isTeam ? summary.results.filter((r) => r.winnerTeam === 0).length : 0;
  const teamBWins = isTeam ? summary.results.filter((r) => r.winnerTeam === 1).length : 0;
  const scoreText = isTeam
    ? `A 隊 ${teamAWins}  —  ${teamBWins} B 隊`
    : summary.players.length > 2
      ? `${summary.players.length} 人對戰・共 ${summary.results.length} 回合`
      : `${p1.roundWins}  —  ${p2.roundWins}`;

  const winnerTeamAttr = isTeam
    ? summary.winnerTeam === 0
      ? 'a'
      : summary.winnerTeam === 1
        ? 'b'
        : 'draw'
    : '';
  const winnerTeamBanner = el('div', {
    className: `ui-result-winner-team${isTeam ? '' : ' is-hidden'}`,
    attrs: { 'data-lan-winner-team': winnerTeamAttr },
    text:
      winnerTeamAttr === 'a'
        ? '勝隊：A 隊'
        : winnerTeamAttr === 'b'
          ? '勝隊：B 隊'
          : winnerTeamAttr === 'draw'
            ? '兩隊平手'
            : '',
  });

  const makeTwoPlayerCard = (row: (typeof standings)[number]): HTMLElement =>
    el('div', {
      className: `ui-result-player ${row.isWinner ? 'is-winner' : ''}`,
      attrs: {
        'data-lan-standing': String(row.slot),
        'data-placement': String(row.placement),
        'data-reason': row.reasonAttr,
      },
      children: [
        el('div', {
          className: 'ui-result-player-head',
          children: [
            el('span', { className: `ui-slot-badge is-p${row.slot + 1}`, text: row.tag }),
            el('div', {
              className: 'ui-result-badges',
              children: [
                row.eliminated === 'disconnect'
                  ? el('span', { className: 'ui-tag is-warn', text: '斷線淘汰' })
                  : null,
                row.isWinner ? el('span', { className: 'ui-winner-badge', text: 'WINNER' }) : null,
              ],
            }),
          ],
        }),
        el('h3', { text: row.name }),
        el('div', { className: 'ui-result-role', text: row.roleTitle }),
        el('div', {
          className: 'ui-result-metrics',
          children: [
            el('div', {
              className: 'ui-metric',
              children: [
                el('span', { className: 'ui-metric-label', text: '勝場' }),
                el('strong', { className: 'ui-mono-value', text: String(row.roundWins) }),
              ],
            }),
            el('div', {
              className: 'ui-metric',
              children: [
                el('span', { className: 'ui-metric-label', text: '最大連段' }),
                el('strong', { className: 'ui-mono-value', text: `${row.maxCombo} HITS` }),
              ],
            }),
            el('div', {
              className: 'ui-metric',
              children: [
                el('span', { className: 'ui-metric-label', text: '累計傷害' }),
                el('strong', { className: 'ui-mono-value', text: String(row.damageDealt) }),
              ],
            }),
          ],
        }),
      ],
    });

  const standingsSection =
    summary.players.length <= 2 && !isTeam
      ? el('div', {
          className: 'ui-result-grid',
          attrs: { 'data-lan-standings': '' },
          children: [0, 1].map((slot) => {
            const row = standings.find((r) => r.slot === slot) ?? standings[slot]!;
            return makeTwoPlayerCard(row);
          }),
        })
      : el('div', {
          className: 'ui-standings-list',
          attrs: { 'data-lan-standings': '', role: 'list', 'aria-label': '完整名次與戰績表' },
          children: standings.map((row) =>
            el('div', {
              className: `ui-standing-row${row.isWinner ? ' is-winner' : ''}${row.isLocal ? ' is-local' : ''}${
                row.eliminated === 'disconnect' ? ' is-dc' : ''
              }`,
              attrs: {
                role: 'listitem',
                'data-lan-standing': String(row.slot),
                'data-placement': String(row.placement),
                'data-reason': row.reasonAttr,
                'data-team': row.teamAttr,
              },
              children: [
                el('span', { className: 'ui-standing-rank ui-mono-value', text: `#${row.placement}` }),
                el('div', {
                  className: 'ui-standing-identity',
                  children: [
                    el('div', {
                      className: 'ui-standing-tags',
                      children: [
                        el('span', { className: 'ui-standing-slot', text: row.tag }),
                        row.teamAttr
                          ? el('span', {
                              className: `ui-select-seat-team is-${row.teamAttr}`,
                              text: formatTeamLabel(row.teamId),
                            })
                          : null,
                        el('strong', { className: 'ui-standing-name', text: row.name }),
                      ],
                    }),
                    el('span', {
                      className: `ui-standing-status${row.eliminated ? ' is-out' : ''}`,
                      text: row.statusLabel,
                    }),
                  ],
                }),
                el('div', {
                  className: 'ui-standing-stats ui-mono-value',
                  children: [
                    el('span', { text: `勝 ${row.roundWins}` }),
                    el('span', { text: `連段 ${row.maxCombo}` }),
                    el('span', { text: `傷害 ${row.damageDealt}` }),
                  ],
                }),
              ],
            }),
          ),
        });

  const roundsList = el('div', {
    className: 'ui-round-history',
    children: summary.results.map((r) => {
      let roundWinnerText: string;
      if (isTeam) {
        roundWinnerText =
          r.winnerTeam === 0 ? 'A 隊勝' : r.winnerTeam === 1 ? 'B 隊勝' : '平手';
      } else if (r.winner === null) {
        roundWinnerText = '平手';
      } else {
        const wRow = standings.find((s) => s.slot === r.winner);
        roundWinnerText = wRow ? `${wRow.tag} ${wRow.name}` : `P${r.winner + 1}`;
      }
      const hpSummary =
        r.remainingHp.length <= 2
          ? `剩餘 HP ${Math.ceil(r.remainingHp[0])} : ${Math.ceil(r.remainingHp[1])}`
          : `存活 ${r.remainingHp.filter((hp) => hp > 0).length}/${r.remainingHp.length} 人`;
      return el('div', {
        className: 'ui-round-row',
        children: [
          el('span', { className: 'ui-round-num', text: `ROUND ${r.round}` }),
          el('strong', { text: roundWinnerText }),
          el('span', { className: 'ui-tag', text: formatRoundEndReason(r.reason) }),
          el('span', { className: 'ui-mono-value ui-round-hp', text: hpSummary }),
        ],
      });
    }),
  });

  // 賽後不斷線身分切換列（僅區網房間顯示）
  const postMatchCounts = el('span', { className: 'ui-result-room-counts ui-mono-value' });
  const postMatchLineup = el('span', { className: 'ui-lan-lineup-inline is-hidden' });
  const postRoleFighterBtn = button(
    '參戰',
    'ui-lan-seg-btn',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'lan_set_role', role: 'fighter' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'role-fighter', 'aria-pressed': 'false' } },
  );
  const postRoleSpectatorBtn = button(
    '觀戰',
    'ui-lan-seg-btn',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'lan_set_role', role: 'spectator' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'role-spectator', 'aria-pressed': 'false' } },
  );
  const postTeamABtn = button(
    'A 隊',
    'ui-lan-seg-btn is-team-a',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'lan_set_team', team: 0 });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'team-a', 'aria-pressed': 'false' } },
  );
  const postTeamBBtn = button(
    'B 隊',
    'ui-lan-seg-btn is-team-b',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'lan_set_team', team: 1 });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'team-b', 'aria-pressed': 'false' } },
  );
  const postTeamSlot = el('div', { className: 'ui-result-team-slot' });
  const postTeamSwitch = el('div', {
    className: 'ui-lan-seat-seg',
    children: [postTeamABtn, postTeamBBtn],
  });
  const postRoleSlot = el('div', { className: 'ui-result-role-slot' });
  const postRoleSwitch = el('div', {
    className: 'ui-lan-seat-seg',
    children: [postRoleFighterBtn, postRoleSpectatorBtn],
  });

  const postMatchRoomBar = el('div', {
    className: 'ui-result-room-bar is-hidden',
    children: [
      el('div', {
        className: 'ui-result-room-meta',
        children: [
          el('span', { className: 'ui-result-room-title', text: '賽後身分切換（不斷線）' }),
          postMatchCounts,
          postMatchLineup,
        ],
      }),
      el('div', {
        className: 'ui-result-room-switches',
        children: [postRoleSlot, postTeamSlot],
      }),
    ],
  });

  const voteBanner = el('div', {
    className: `ui-lan-vote-banner${isLan ? '' : ' is-hidden'}`,
    attrs: { role: 'status', 'aria-live': 'polite' },
  });

  const rematchBtn = button(
    '再戰一場',
    'ui-btn ui-btn-primary ui-btn-lg',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'rematch' });
    },
    { onHover: hover },
  );
  const reselectFightersBtn = button(
    '重新選角',
    'ui-btn ui-btn-secondary ui-btn-lg',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'reselect_fighters' });
    },
    { onHover: hover },
  );
  const reselectStageBtn = button(
    '更換場地',
    'ui-btn ui-btn-secondary ui-btn-lg',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'reselect_stage' });
    },
    { onHover: hover },
  );
  const returnRoomBtn = button(
    '回房間大廳',
    'ui-btn ui-btn-secondary ui-btn-lg is-hidden',
    () => {
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      ctx.emit({ type: 'lan_return_room' });
    },
    { onHover: hover, attrs: { 'data-lan-action': 'return-room' } },
  );

  const actionChildren: HTMLElement[] = [
    rematchBtn,
    reselectFightersBtn,
    reselectStageBtn,
    returnRoomBtn,
  ];
  if (isLan) {
    actionChildren.push(
      button(
        '離開房間',
        'ui-btn ui-btn-ghost ui-btn-lg',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'back' });
          ctx.emit({ type: 'lan_leave' });
        },
        { onHover: hover, attrs: { 'data-lan-action': 'leave' } },
      ),
    );
  }
  actionChildren.push(
    button(
      '返回標題',
      'ui-btn ui-btn-ghost ui-btn-lg',
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'back' });
        ctx.emit({ type: 'to_title' });
      },
      { onHover: hover },
    ),
  );

  const actions = el('div', {
    className: 'ui-result-actions',
    children: actionChildren,
  });

  const applyRoomControls = (roomState: LanRoomStatus): void => {
    postMatchRoomBar.classList.remove('is-hidden');
    if (postRoleSwitch.parentElement !== postRoleSlot) {
      postRoleSlot.appendChild(postRoleSwitch);
    }
    const isF = roomState.localRole === 'fighter';
    const isS = roomState.localRole === 'spectator';
    postRoleFighterBtn.classList.toggle('is-active', isF);
    postRoleFighterBtn.setAttribute('aria-pressed', String(isF));
    postRoleSpectatorBtn.classList.toggle('is-active', isS);
    postRoleSpectatorBtn.setAttribute('aria-pressed', String(isS));

    const selfSeat = roomState.seats[roomState.selfSeat];
    const showTeam = roomState.format !== 'ffa' && isF;
    if (showTeam) {
      if (postTeamSwitch.parentElement !== postTeamSlot) {
        postTeamSlot.appendChild(postTeamSwitch);
      }
      const isA = selfSeat?.team === 0;
      const isB = selfSeat?.team === 1;
      postTeamABtn.classList.toggle('is-active', isA);
      postTeamABtn.setAttribute('aria-pressed', String(isA));
      postTeamBBtn.classList.toggle('is-active', isB);
      postTeamBBtn.setAttribute('aria-pressed', String(isB));
    } else if (postTeamSwitch.parentElement === postTeamSlot) {
      postTeamSwitch.remove();
    }

    setTextIfChanged(
      postMatchCounts,
      `成員 ${roomState.memberCount}/8 ｜ 參戰 ${roomState.fighterCount} ｜ 觀戰 ${roomState.spectatorCount}`,
    );
    const issueText = formatLineupIssue(roomState.lineupIssue, roomState.format);
    postMatchLineup.classList.toggle('is-hidden', issueText.length === 0);
    setTextIfChanged(postMatchLineup, issueText);

    const host = roomState.isHost;
    rematchBtn.classList.toggle('is-hidden', !host);
    reselectFightersBtn.classList.toggle('is-hidden', !host);
    reselectStageBtn.classList.toggle('is-hidden', !host);
    returnRoomBtn.classList.toggle('is-hidden', !host);
    rematchBtn.disabled = !roomState.canStart;
    rematchBtn.classList.remove('is-voted');
    reselectFightersBtn.classList.remove('is-voted');
    reselectStageBtn.classList.remove('is-voted');

    setTextIfChanged(
      voteBanner,
      host
        ? roomState.canStart
          ? '房主可直接發起「再戰一場」、「重新選角」、「更換場地」或「回房間大廳」（連線不中斷）。'
          : '目前名單尚未達開戰條件，請調整參戰／觀戰身分或回房間大廳重新安排。'
        : '你可自由切換參戰／觀戰（連線不中斷）；等待房主操作再戰、重新選角、換場地或回房間大廳…',
    );
  };

  const applyLanStatus = (status: LanStatus | null): void => {
    if (!isLan) return;
    if (status?.room) {
      applyRoomControls(status.room);
      return;
    }
    postMatchRoomBar.classList.add('is-hidden');
    if (postRoleSwitch.parentElement === postRoleSlot) postRoleSwitch.remove();
    if (postTeamSwitch.parentElement === postTeamSlot) postTeamSwitch.remove();
    const isHostFallback = room ? room.isHost : true;
    returnRoomBtn.classList.toggle('is-hidden', !room || !isHostFallback);
    if (room && !isHostFallback) {
      rematchBtn.classList.add('is-hidden');
      reselectFightersBtn.classList.add('is-hidden');
      reselectStageBtn.classList.add('is-hidden');
      setTextIfChanged(voteBanner, '等待房主操作再戰、重新選角、換場地或回房間大廳…');
      return;
    }
    const votes = status?.votes ?? [null, null];
    setTextIfChanged(voteBanner, formatLanVoteSummary(votes, localSlot));
    const myVote = votes[localSlot];
    rematchBtn.classList.toggle('is-voted', myVote === 'rematch');
    reselectFightersBtn.classList.toggle('is-voted', myVote === 'character_select');
    reselectStageBtn.classList.toggle('is-voted', myVote === 'stage_select');
  };

  applyLanStatus(ctx.getLanStatus());

  const element = el('section', {
    className: 'ui-screen ui-screen-result',
    children: [
      el('div', {
        className: 'ui-result-panel',
        children: [
          el('div', {
            className: 'ui-result-header',
            children: [
              el('div', { className: 'ui-kicker', text: `${modeLabel}｜${stage.name}` }),
              el('h2', { className: 'ui-result-headline', text: headline }),
              winnerTeamBanner,
              el('div', {
                className: 'ui-result-score ui-mono-value',
                text: scoreText,
              }),
            ],
          }),
          standingsSection,
          roundsList,
          postMatchRoomBar,
          voteBanner,
          actions,
        ],
      }),
    ],
  });

  return {
    element,
    syncLanStatus: applyLanStatus,
  };
}
