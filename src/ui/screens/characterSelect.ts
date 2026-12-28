/**
 * 多職業 3D 選角預覽與出招說明畫面（資料驅動 ROSTER_ORDER，完整支援 12 職業與 2–8 人區網房間）。
 * - 中央留出完全透明的 3D 展示台視窗（pointer-events: none），讓 ShowroomView 清楚顯示寫實角色與裝備。
 * - 2–8 人房間：3D 展示台僅呈現「本機＋焦點」共 2 具（觀戰者呈現焦點與另一位參戰者），絕不一次建立 8 具 rig。
 * - 觀戰者於選角畫面為唯讀檢視，並可透過 [data-lan-action="role-fighter"] 於開局前改切參戰。
 * - 底部 .ui-roster-cards 採高度受控的響應式設計，保留既有 DOM 節點與捲動位置，並以 revealInSnapRail 捲入視區。
 */

import { ROSTER, ROSTER_ORDER } from '../../data/roster';
import type {
  FighterPreview,
  InputStatus,
  LanRoomStatus,
  LanStatus,
  ShowroomPose,
  UiIntent,
} from '../../game/contracts';
import type {
  AIDifficulty,
  FighterId,
  GameMode,
  PlayerSlot,
  RoomRole,
  RoomSeatIndex,
} from '../../types/combat';
import type { KeyboardLayoutId } from '../../types/input';
import {
  button,
  clearElement,
  el,
  measureGridColumns,
  revealInSnapRail,
  scrollElementIntoView,
  setTextIfChanged,
} from '../dom';
import { buildFighterMoveRows, FIGHTER_STAT_LABELS } from '../format';
import {
  formatBattleFormatLabel,
  formatLanBadge,
  formatLineupIssue,
  formatTeamAttr,
  formatTeamLabel,
  resolveRoomSelectRoster,
} from '../lanModel';
import type { GuideTabId } from '../modals';
import {
  buildPreviewSelection,
  cancelSelectSlot,
  confirmSelectSlot,
  createCharacterSelectState,
  getConfirmedFighters,
  moveSelectCursorInGrid,
  pickRandomFighter,
  pickSelectFighter,
  type GridNavDirection,
} from '../selectState';

export interface CharacterSelectContext {
  emit(intent: UiIntent): void;
  openSettings(): void;
  openGuide(tab?: GuideTabId, fighter?: FighterId): void;
  getInputStatus(): InputStatus;
  getLanStatus(): LanStatus | null;
  onLayoutChange?: () => void;
}

export interface CharacterSelectHandle {
  readonly element: HTMLElement;
  handleKeyDown(event: KeyboardEvent): boolean;
  /** 處理 Esc 鍵：PvE 第 2 步先退回第 1 步；LAN 本機已鎖定則先解鎖；其餘交由外層返回／離開。 */
  handleEscape(): boolean;
  getHighlightedFighters(): readonly FighterId[];
  syncLanStatus(status: LanStatus | null): void;
}

/** 計算與選角畫面結構有關的名冊簽章（排除 rttMs 與 notice，避免 RTT 跳動重建 DOM）。 */
function roomSelectSignature(room: LanRoomStatus | null | undefined): string {
  if (!room) return '';
  const seatsKey = room.seats
    .map((s) => `${s.seat}:${s.state}:${s.role ?? ''}:${s.team ?? ''}:${s.fighterId ?? ''}:${s.locked ? 1 : 0}`)
    .join('|');
  return `${room.selfSeat}|${room.format}|${room.localRole}|${room.lineupIssue ?? ''}|${seatsKey}`;
}

export function renderCharacterSelectScreen(
  ctx: CharacterSelectContext,
  data: {
    readonly mode: GameMode;
    readonly aiDifficulty: AIDifficulty | null;
    readonly selection: readonly [FighterId | null, FighterId | null];
    readonly localSlot: PlayerSlot;
  },
): CharacterSelectHandle {
  const isLan = data.mode === 'pvp';
  const localSlot: PlayerSlot = isLan ? data.localSlot : 0;
  const remoteSlot: PlayerSlot = localSlot === 0 ? 1 : 0;
  const state = createCharacterSelectState(data.mode, data.selection);
  state.focusedSlot = localSlot;

  let latestLanStatus: LanStatus | null = isLan ? ctx.getLanStatus() : null;
  let lastRoomSig = roomSelectSignature(latestLanStatus?.room);
  let lastLocalRole: RoomRole | null = latestLanStatus?.room?.localRole ?? null;
  let preferredFocusSeat: RoomSeatIndex | null = null;

  const isMultiRoom = (): boolean => {
    const room = latestLanStatus?.room;
    return Boolean(isLan && room && (room.memberCount > 2 || room.spectatorCount > 0 || room.format !== 'ffa'));
  };

  const isLocalSpectator = (): boolean =>
    Boolean(isLan && latestLanStatus?.room?.localRole === 'spectator');

  // 若進入畫面時已收到對手的 LanStatus，先同步對手欄位（與房間本機鎖定態）
  if (isLan && latestLanStatus) {
    if (latestLanStatus.remoteSelect.cursor) {
      state.cursors[remoteSlot] = latestLanStatus.remoteSelect.cursor;
    }
    state.locked[remoteSlot] = latestLanStatus.remoteSelect.locked;
    const selfSeat = latestLanStatus.room?.seats[latestLanStatus.room.selfSeat];
    if (selfSeat && selfSeat.role === 'fighter') {
      if (selfSeat.fighterId) state.cursors[localSlot] = selfSeat.fighterId;
      state.locked[localSlot] = selfSeat.locked;
    }
  }

  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });

  const root = el('section', { className: 'ui-screen ui-screen-select' });
  const headerBar = el('header', { className: 'ui-topbar ui-select-topbar' });
  const roomRosterBar = el('div', { className: 'ui-select-room-bar is-hidden' });
  const leftPanel = el('aside', { className: 'ui-dossier ui-dossier-left' });
  const centerStage = el('div', { className: 'ui-showroom-window' });
  const rightPanel = el('aside', { className: 'ui-dossier ui-dossier-right' });
  const bottomDock = el('div', { className: 'ui-select-dock' });
  const cardsRail = el('div', {
    className: `ui-roster-cards${isLan ? ' is-pvp' : ''}`,
    attrs: { role: 'listbox', 'aria-label': `職業角色列（共 ${ROSTER_ORDER.length} 位）` },
  });
  const dockActions = el('div', { className: 'ui-select-actions' });
  bottomDock.append(cardsRail, dockActions);

  // 持久節點：延遲（rttMs）推送時僅就地更新文字，不重建選角 DOM 與操作按鈕
  const lanPill = isLan
    ? el('span', {
        className: `ui-lan-header-pill ui-mono-value${latestLanStatus ? '' : ' is-hidden'}`,
        text: latestLanStatus ? formatLanBadge(latestLanStatus) : '',
      })
    : null;

  const syncLanPillInPlace = (status: LanStatus | null): void => {
    if (!lanPill) return;
    lanPill.classList.toggle('is-hidden', status === null);
    if (status) {
      setTextIfChanged(lanPill, formatLanBadge(status));
    }
  };

  interface RosterCardRefs {
    readonly card: HTMLElement;
    readonly p1Tag: HTMLElement;
    readonly p2Tag: HTMLElement;
  }

  const cardRefs = new Map<FighterId, RosterCardRefs>();

  const getActiveSlot = (): PlayerSlot => (isLan ? localSlot : state.pveStep);

  const scrollSlotCardIntoView = (
    slot: PlayerSlot,
    inline: ScrollLogicalPosition = 'center',
    instant = false,
  ): void => {
    const ref = cardRefs.get(state.cursors[slot]);
    if (!ref) return;
    // 行動單排橫滑軌道（scroll-snap）：nearest 改用吸附點感知的捲入，避免半露卡片被吸回原位
    if (inline === 'nearest' && revealInSnapRail(cardsRail, ref.card)) return;
    scrollElementIntoView(ref.card, { block: 'nearest', inline, instant });
  };

  /**
   * 建構 3D 展示台預覽（嚴格最多 2 具 rig：2P 維持 P1 左 / P2 右；3–8 人或觀戰僅呈現本機＋焦點角色）。
   */
  const computeRoomPreviewPair = (
    poseOverride?: { readonly slot: PlayerSlot; readonly pose: ShowroomPose },
  ): readonly [FighterPreview | null, FighterPreview | null] => {
    const room = latestLanStatus?.room;
    if (!isMultiRoom() || !room) {
      return buildPreviewSelection(state, poseOverride);
    }
    const rosterView = resolveRoomSelectRoster(room, preferredFocusSeat);
    const [leftSeat, rightSeat] = rosterView.previewSeats;
    const leftId: FighterId | null =
      room.localRole === 'fighter'
        ? state.cursors[localSlot]
        : (leftSeat?.fighterId ?? null);
    const rightId: FighterId | null = rightSeat?.fighterId ?? null;

    const leftPreview: FighterPreview | null = leftId
      ? poseOverride && poseOverride.slot === 0
        ? { fighterId: leftId, variant: 'primary', pose: poseOverride.pose }
        : { fighterId: leftId, variant: 'primary' }
      : null;

    const rightVariant = rightId && leftId && rightId === leftId ? 'alternate' : 'primary';
    const rightPreview: FighterPreview | null = rightId
      ? poseOverride && poseOverride.slot === 1
        ? { fighterId: rightId, variant: rightVariant, pose: poseOverride.pose }
        : { fighterId: rightId, variant: rightVariant }
      : null;

    return [leftPreview, rightPreview];
  };

  const emitPreview = (poseOverride?: { readonly slot: PlayerSlot; readonly pose: ShowroomPose }): void => {
    ctx.emit({
      type: 'preview_fighters',
      selection: computeRoomPreviewPair(poseOverride),
    });
  };

  const emitLanCursor = (): void => {
    if (!isLan || isLocalSpectator()) return;
    ctx.emit({ type: 'lan_select_cursor', fighterId: state.cursors[localSlot] });
  };

  const emitLanLock = (locked: boolean): void => {
    if (!isLan || isLocalSpectator()) return;
    ctx.emit({ type: 'lan_select_lock', fighterId: state.cursors[localSlot], locked });
  };

  const confirmAndProceed = (): void => {
    if (isLan) return;
    const confirmed = getConfirmedFighters(state);
    if (!confirmed) return;
    ctx.emit({ type: 'confirm_fighters', fighters: confirmed });
  };

  const getSlotLayout = (slot: PlayerSlot): KeyboardLayoutId | null => {
    if (isLan) {
      if (slot === localSlot) {
        return ctx.getInputStatus().players[localSlot].keyboardLayoutId ?? 'solo';
      }
      return 'solo';
    }
    const info = ctx.getInputStatus().players[slot];
    if (info.keyboardLayoutId) return info.keyboardLayoutId;
    return slot === 0 ? 'solo' : null;
  };

  const renderStatBars = (fighterId: FighterId): HTMLElement => {
    const spec = ROSTER[fighterId];
    return el('div', {
      className: 'ui-stat-list',
      children: FIGHTER_STAT_LABELS.map((item) => {
        const val = spec.stats[item.key];
        return el('div', {
          className: 'ui-stat-row',
          children: [
            el('span', { className: 'ui-stat-name', text: item.label }),
            el('div', {
              className: 'ui-stat-pips',
              children: [1, 2, 3, 4, 5].map((n) =>
                el('span', { className: `ui-stat-pip ${n <= val ? 'is-filled' : ''}` }),
              ),
            }),
          ],
        });
      }),
    });
  };

  const renderMoveList = (
    fighterId: FighterId,
    slot: PlayerSlot,
    previewSlot: PlayerSlot,
    compact: boolean,
  ): HTMLElement => {
    const layout = getSlotLayout(slot);
    const slotInfo = ctx.getInputStatus().players[isLan ? localSlot : slot];
    const hasGp = slotInfo.gamepadIndex !== null;
    const hasTouch = Boolean(slotInfo.touch);
    const moves = buildFighterMoveRows(fighterId, layout, hasGp, hasTouch);
    const activePose = state.activePose[previewSlot];

    return el('div', {
      className: `ui-select-movelist ${compact ? 'is-compact' : ''}`,
      children: moves.map((m) => {
        const isPreviewing = activePose === m.slot;
        return button(
          m.name,
          `ui-select-move-row ${m.isUltimate ? 'is-ultimate' : ''} ${isPreviewing ? 'is-previewing' : ''}`,
          () => {
            state.activePose[previewSlot] = m.slot;
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            emitPreview({ slot: previewSlot, pose: m.slot });
            renderAll();
          },
          {
            onHover: hover,
            attrs: { title: '點擊於中央 3D 展示台試演此招式' },
            children: [
              el('div', {
                className: 'ui-move-row-head',
                children: [
                  el('span', { className: 'ui-move-row-name', text: m.name }),
                  el('span', {
                    className: 'ui-move-row-frame ui-mono-value',
                    text: `${m.startupFrames}f`,
                  }),
                ],
              }),
              el('div', {
                className: 'ui-move-row-sub',
                children: [
                  el('span', { className: 'ui-move-row-cmd', text: m.command }),
                  el('span', { className: 'ui-move-row-preview', text: isPreviewing ? '3D 試演中' : '▶ 試演' }),
                ],
              }),
              el('p', { className: 'ui-move-row-desc', text: m.description }),
            ],
          },
        );
      }),
    });
  };

  const renderFighterProfileBlock = (
    fighterId: FighterId,
    slot: PlayerSlot,
    previewSlot: PlayerSlot,
    label: string,
    includeMoves: boolean,
    lockedOverride?: boolean,
    mirrorAltOverride?: boolean,
  ): DocumentFragment => {
    const frag = document.createDocumentFragment();
    const spec = ROSTER[fighterId];
    const isLocked = lockedOverride ?? state.locked[slot];
    const isMirrorAlt =
      mirrorAltOverride ??
      (slot === 1 && !(data.mode === 'pve' && state.pveStep === 0) && state.cursors[0] === state.cursors[1]);

    frag.append(
      el('div', {
        className: 'ui-dossier-head',
        attrs: { style: `--fighter-accent: ${spec.visual.palette.accent}` },
        children: [
          el('div', {
            className: 'ui-dossier-badges',
            children: [
              el('span', { className: `ui-slot-badge is-p${previewSlot + 1}`, text: label }),
              el('span', { className: 'ui-badge', text: spec.role }),
              isLocked ? el('span', { className: 'ui-lock-badge', text: '已鎖定' }) : null,
              isMirrorAlt ? el('span', { className: 'ui-alt-badge', text: '異色塗裝' }) : null,
            ],
          }),
          el('h3', { className: 'ui-dossier-name', text: spec.name }),
          el('div', { className: 'ui-dossier-title', text: spec.title }),
        ],
      }),
      el('p', { className: 'ui-dossier-desc', text: spec.description }),
      renderStatBars(fighterId),
      el('div', {
        className: 'ui-mechanic-box',
        children: [
          el('div', { className: 'ui-mechanic-head', text: `專屬機制｜${spec.mechanic.name}` }),
          el('p', { text: spec.mechanic.description }),
        ],
      }),
    );

    if (includeMoves) {
      frag.append(
        el('div', { className: 'ui-section-caption', text: '招式表與滿氣必殺（點擊即時 3D 試演）' }),
        renderMoveList(fighterId, slot, previewSlot, true),
      );
    }

    return frag;
  };

  const lanSlotLabel = (slot: PlayerSlot): string => {
    const roleName = slot === 0 ? 'P1 房主' : 'P2 加入方';
    return slot === localSlot ? `你（${roleName}）` : `對手（${roleName}）`;
  };

  const lanPlateTag = (slot: PlayerSlot, mirrorAlt: boolean): string => {
    const who = slot === localSlot ? '你' : '對手';
    const ready = state.locked[slot] ? ' · READY' : '';
    const alt = mirrorAlt ? ' · 異色' : '';
    return `${who} P${slot + 1}${ready}${alt}`;
  };

  const toggleLocalLanLock = (): void => {
    if (!isLan || isLocalSpectator()) return;
    if (state.locked[localSlot]) {
      cancelSelectSlot(state, localSlot);
      ctx.emit({ type: 'ui_sound', cue: 'back' });
      emitLanLock(false);
      emitPreview();
    } else {
      confirmSelectSlot(state, localSlot);
      ctx.emit({ type: 'ui_sound', cue: 'confirm' });
      const previewSlot: PlayerSlot = isMultiRoom() ? 0 : localSlot;
      emitPreview({ slot: previewSlot, pose: 'victory' });
      emitLanLock(true);
    }
    renderAll();
  };

  const renderRoomRosterBar = (room: LanRoomStatus | null): void => {
    clearElement(roomRosterBar);
    if (!isLan || !room) {
      roomRosterBar.classList.add('is-hidden');
      return;
    }
    roomRosterBar.classList.remove('is-hidden');

    const rosterView = resolveRoomSelectRoster(room, preferredFocusSeat);
    const activeFocusSeat = rosterView.focusSeat;

    const chips = rosterView.occupiedSeats.map((seat) => {
      const fighterName = seat.fighterId ? ROSTER[seat.fighterId].name : '選角中';
      const isFocused = seat.seat === activeFocusSeat && !seat.self;
      const teamAttr = formatTeamAttr(seat.team);
      const seatLabel = seat.self ? `席 ${seat.seat} (你)` : `席 ${seat.seat}`;
      const statusText =
        seat.role === 'spectator'
          ? '觀戰'
          : seat.locked
            ? `${fighterName} ✓`
            : fighterName;

      const chip = button(
        `${seatLabel} ${statusText}`,
        `ui-select-seat-chip${seat.self ? ' is-self' : ''}${seat.locked ? ' is-locked' : ''}${
          seat.role === 'spectator' ? ' is-spectator' : ''
        }${isFocused ? ' is-focus' : ''}`,
        () => {
          if (seat.role !== 'fighter' || (room.localRole === 'fighter' && seat.self)) return;
          preferredFocusSeat = seat.seat;
          ctx.emit({ type: 'ui_sound', cue: 'hover' });
          emitPreview();
          renderAll();
        },
        {
          onHover: hover,
          attrs: {
            'data-lan-select-seat': String(seat.seat),
            'data-locked': String(seat.locked),
            'data-role': seat.role ?? '',
            'data-team': teamAttr,
            'data-self': String(seat.self),
            title:
              seat.role === 'fighter' && !seat.self
                ? '點擊切換中央 3D 展示台焦點檢視'
                : seatLabel,
          },
          children: [
            el('span', { className: 'ui-select-seat-id', text: seatLabel }),
            teamAttr
              ? el('span', {
                  className: `ui-select-seat-team is-${teamAttr}`,
                  text: formatTeamLabel(seat.team),
                })
              : null,
            el('span', { className: 'ui-select-seat-fighter', text: statusText }),
          ],
        },
      );
      return chip;
    });

    const isFighter = room.localRole === 'fighter';
    const isSpec = room.localRole === 'spectator';

    const roleControls = el('div', {
      className: 'ui-select-role-controls',
      children: [
        el('span', {
          className: 'ui-select-format-badge',
          text: `${formatBattleFormatLabel(room.format)} · 已鎖定 ${rosterView.lockedFighterCount}/${rosterView.totalFighterCount}`,
        }),
        el('div', {
          className: 'ui-lan-seat-seg',
          children: [
            button(
              '參戰',
              `ui-lan-seg-btn${isFighter ? ' is-active' : ''}`,
              () => {
                if (isFighter) return;
                ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                ctx.emit({ type: 'lan_set_role', role: 'fighter' });
              },
              { onHover: hover, attrs: { 'data-lan-action': 'role-fighter', 'aria-pressed': String(isFighter) } },
            ),
            button(
              '觀戰',
              `ui-lan-seg-btn${isSpec ? ' is-active' : ''}`,
              () => {
                if (isSpec) return;
                ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                ctx.emit({ type: 'lan_set_role', role: 'spectator' });
              },
              { onHover: hover, attrs: { 'data-lan-action': 'role-spectator', 'aria-pressed': String(isSpec) } },
            ),
          ],
        }),
        room.format !== 'ffa' && isFighter
          ? el('div', {
              className: 'ui-lan-seat-seg',
              children: [
                button(
                  'A 隊',
                  `ui-lan-seg-btn is-team-a${rosterView.localSeat?.team === 0 ? ' is-active' : ''}`,
                  () => {
                    ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                    ctx.emit({ type: 'lan_set_team', team: 0 });
                  },
                  {
                    onHover: hover,
                    attrs: {
                      'data-lan-action': 'team-a',
                      'aria-pressed': String(rosterView.localSeat?.team === 0),
                    },
                  },
                ),
                button(
                  'B 隊',
                  `ui-lan-seg-btn is-team-b${rosterView.localSeat?.team === 1 ? ' is-active' : ''}`,
                  () => {
                    ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                    ctx.emit({ type: 'lan_set_team', team: 1 });
                  },
                  {
                    onHover: hover,
                    attrs: {
                      'data-lan-action': 'team-b',
                      'aria-pressed': String(rosterView.localSeat?.team === 1),
                    },
                  },
                ),
              ],
            })
          : null,
      ],
    });

    roomRosterBar.append(
      el('div', {
        className: 'ui-select-roster-strip',
        attrs: { 'data-lan-select-roster': '', role: 'list', 'aria-label': '房間選角名冊' },
        children: chips,
      }),
      roleControls,
    );
  };

  const renderAll = (): void => {
    const room = latestLanStatus?.room ?? null;
    const multi = isMultiRoom();
    const spectator = isLocalSpectator();
    const rosterView = room ? resolveRoomSelectRoster(room, preferredFocusSeat) : null;

    // 1. Header
    clearElement(headerBar);
    const modeDesc = isLan
      ? spectator
        ? `LAN 觀戰（席 ${room?.selfSeat ?? 0}）・唯讀檢視中，可隨時切回「參戰」`
        : room && multi
          ? `LAN ${formatBattleFormatLabel(room.format)}・席 ${room.selfSeat}（WASD／方向鍵選角・F 鎖定・G 解除）`
          : `LAN PvP・你是 ${localSlot === 0 ? 'P1 房主' : 'P2 加入方'}（WASD／方向鍵選角・F 鎖定・G 解除）`
      : state.pveStep === 0
        ? `PvE ${data.aiDifficulty === 'advanced' ? '進階 AI' : '基礎 AI'}・步驟 1/2：選擇你的職業`
        : `PvE ${data.aiDifficulty === 'advanced' ? '進階 AI' : '基礎 AI'}・步驟 2/2：選擇 CPU 對手`;

    syncLanPillInPlace(latestLanStatus);

    headerBar.append(
      el('div', {
        className: 'ui-topbar-left',
        children: [
          isLan
            ? button(
                '← 離開房間',
                'ui-btn ui-btn-ghost ui-btn-sm',
                () => {
                  ctx.emit({ type: 'ui_sound', cue: 'back' });
                  ctx.emit({ type: 'lan_leave' });
                },
                { onHover: hover, attrs: { 'data-lan-action': 'leave' } },
              )
            : button(
                state.pveStep === 1 ? '← 重選自己' : '← 返回模式',
                'ui-btn ui-btn-ghost ui-btn-sm',
                () => {
                  ctx.emit({ type: 'ui_sound', cue: 'back' });
                  if (state.pveStep === 1) {
                    cancelSelectSlot(state, 1);
                    emitPreview();
                    renderAll();
                  } else {
                    ctx.emit({ type: 'back' });
                  }
                },
                { onHover: hover },
              ),
          el('div', {
            children: [
              el('div', { className: 'ui-kicker', text: modeDesc }),
              el('h2', { className: 'ui-page-title', text: '選擇職業與 3D 裝備預覽' }),
            ],
          }),
        ],
      }),
      el('div', {
        className: 'ui-topbar-right',
        children: [
          lanPill,
          button('完整出招表', 'ui-btn ui-btn-secondary ui-btn-sm', () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            ctx.openGuide('moves', state.cursors[isLan ? localSlot : state.focusedSlot]);
          }, { onHover: hover }),
          button('設定', 'ui-btn ui-btn-ghost ui-btn-sm', () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            ctx.openSettings();
          }, { onHover: hover }),
        ],
      }),
    );

    // 1.5 Room Roster Bar (2–8P LAN)
    renderRoomRosterBar(room);

    // 2. Left & Right Dossiers
    clearElement(leftPanel);
    clearElement(rightPanel);

    if (data.mode === 'pve' && state.pveStep === 0) {
      leftPanel.appendChild(renderFighterProfileBlock(state.cursors[0], 0, 0, 'P1 玩家', false));
      const p1Spec = ROSTER[state.cursors[0]];
      rightPanel.append(
        el('div', {
          className: 'ui-dossier-head',
          children: [
            el('div', { className: 'ui-kicker', text: 'INTERACTIVE 3D MOVE PREVIEW' }),
            el('h3', { className: 'ui-dossier-name', text: `${p1Spec.name}・招式與必殺技` }),
            el('div', { className: 'ui-dossier-title', text: '點擊任一招式即可在中央舞台播放 3D 動作' }),
          ],
        }),
        renderMoveList(state.cursors[0], 0, 0, false),
      );
    } else if (multi && room && rosterView) {
      const [leftSeat, rightSeat] = rosterView.previewSeats;
      const leftFighterId = spectator ? (leftSeat?.fighterId ?? null) : state.cursors[localSlot];
      const rightFighterId = rightSeat?.fighterId ?? null;
      const mirrorAlt = Boolean(leftFighterId && rightFighterId && leftFighterId === rightFighterId);

      if (leftFighterId) {
        const leftLabel = spectator
          ? `焦點（席 ${leftSeat?.seat ?? 0}）`
          : `你（席 ${room.selfSeat}）`;
        leftPanel.appendChild(
          renderFighterProfileBlock(
            leftFighterId,
            localSlot,
            0,
            leftLabel,
            true,
            spectator ? Boolean(leftSeat?.locked) : state.locked[localSlot],
            false,
          ),
        );
      } else {
        leftPanel.appendChild(
          el('div', {
            className: 'ui-dossier-empty',
            children: [
              el('h3', { className: 'ui-dossier-name', text: '觀戰預覽' }),
              el('p', { className: 'ui-dossier-desc', text: '等待參戰者選擇職業中，可點擊上方「參戰」於開局前加入對戰。' }),
            ],
          }),
        );
      }

      if (rightFighterId && rightSeat) {
        const rightLabel = `焦點（席 ${rightSeat.seat}）`;
        rightPanel.appendChild(
          renderFighterProfileBlock(
            rightFighterId,
            remoteSlot,
            1,
            rightLabel,
            true,
            rightSeat.locked,
            mirrorAlt,
          ),
        );
      } else {
        rightPanel.appendChild(
          el('div', {
            className: 'ui-dossier-empty',
            children: [
              el('h3', { className: 'ui-dossier-name', text: '等待其他參戰者選角' }),
              el('p', { className: 'ui-dossier-desc', text: '3D 展示台僅呈現本機與單一焦點角色（點擊上方名冊可切換焦點）。' }),
            ],
          }),
        );
      }
    } else if (isLan) {
      leftPanel.appendChild(renderFighterProfileBlock(state.cursors[0], 0, 0, lanSlotLabel(0), true));
      rightPanel.appendChild(renderFighterProfileBlock(state.cursors[1], 1, 1, lanSlotLabel(1), true));
    } else {
      leftPanel.appendChild(renderFighterProfileBlock(state.cursors[0], 0, 0, 'P1 玩家', true));
      rightPanel.appendChild(renderFighterProfileBlock(state.cursors[1], 1, 1, 'CPU 對手', true));
    }

    // 3. Center Transparent 3D Showroom Window
    clearElement(centerStage);
    const soloView = data.mode === 'pve' && state.pveStep === 0;
    if (multi && room && rosterView) {
      const [leftSeat, rightSeat] = rosterView.previewSeats;
      const leftId = spectator ? (leftSeat?.fighterId ?? null) : state.cursors[localSlot];
      const rightId = rightSeat?.fighterId ?? null;
      const mirrorMatch = Boolean(leftId && rightId && leftId === rightId);
      const hasRight = rightId !== null;
      const stagePlates = el('div', {
        className: `ui-showroom-plates ${hasRight ? 'is-dual' : 'is-solo'}`,
        children: [
          leftId
            ? el('div', {
                className: `ui-stage-plate is-p1 ${(spectator ? leftSeat?.locked : state.locked[localSlot]) ? 'is-locked' : ''}`,
                children: [
                  el('span', {
                    className: 'ui-plate-tag',
                    text: `${spectator ? `席 ${leftSeat?.seat ?? 0}` : `你 · 席 ${room.selfSeat}`}${
                      (spectator ? leftSeat?.locked : state.locked[localSlot]) ? ' · READY' : ''
                    }`,
                  }),
                  el('strong', { text: ROSTER[leftId].name }),
                ],
              })
            : el('div', {
                className: 'ui-stage-plate is-p1',
                children: [
                  el('span', { className: 'ui-plate-tag', text: '觀戰模式' }),
                  el('strong', { text: '等待參戰者選角' }),
                ],
              }),
          hasRight && rightSeat
            ? el('div', {
                className: `ui-stage-plate is-p2 ${rightSeat.locked ? 'is-locked' : ''}`,
                children: [
                  el('span', {
                    className: 'ui-plate-tag',
                    text: `席 ${rightSeat.seat}${rightSeat.locked ? ' · READY' : ''}${mirrorMatch ? ' · 異色' : ''}`,
                  }),
                  el('strong', { text: ROSTER[rightId].name }),
                ],
              })
            : null,
        ],
      });
      centerStage.appendChild(stagePlates);
    } else {
      const p1Spec = ROSTER[state.cursors[0]];
      const p2Spec = ROSTER[state.cursors[1]];
      const mirrorMatch = !soloView && state.cursors[0] === state.cursors[1];

      const stagePlates = el('div', {
        className: `ui-showroom-plates ${soloView ? 'is-solo' : 'is-dual'}`,
        children: [
          el('div', {
            className: `ui-stage-plate is-p1 ${state.locked[0] ? 'is-locked' : ''}`,
            children: [
              el('span', {
                className: 'ui-plate-tag',
                text: isLan ? lanPlateTag(0, false) : state.locked[0] ? 'P1 · READY' : 'P1',
              }),
              el('strong', { text: p1Spec.name }),
            ],
          }),
          !soloView
            ? el('div', {
                className: `ui-stage-plate is-p2 ${state.locked[1] ? 'is-locked' : ''}`,
                children: [
                  el('span', {
                    className: 'ui-plate-tag',
                    text: isLan
                      ? lanPlateTag(1, mirrorMatch)
                      : `CPU${state.locked[1] ? ' · READY' : ''}${mirrorMatch ? ' · 異色' : ''}`,
                  }),
                  el('strong', { text: p2Spec.name }),
                ],
              })
            : null,
        ],
      });
      centerStage.appendChild(stagePlates);
    }

    // 4. Bottom Roster Dock + Actions
    cardsRail.classList.toggle('is-readonly', spectator);
    const syncRosterCards = (): void => {
      const focusFighterId =
        multi && rosterView ? rosterView.previewSeats[1]?.fighterId ?? null : null;

      for (const id of ROSTER_ORDER) {
        const ref = cardRefs.get(id);
        if (!ref) continue;

        if (multi && room) {
          const isSelfCard = !spectator && state.cursors[localSlot] === id;
          const isFocusCard = focusFighterId === id;
          ref.card.classList.toggle('is-p1', isSelfCard);
          ref.card.classList.toggle('is-p2', isFocusCard);
          ref.card.setAttribute('aria-selected', String(isSelfCard));

          ref.p1Tag.classList.toggle('is-hidden', !isSelfCard);
          ref.p1Tag.classList.toggle('is-locked', state.locked[localSlot]);
          setTextIfChanged(ref.p1Tag, state.locked[localSlot] ? '你 ✓' : '你');

          ref.p2Tag.classList.toggle('is-hidden', !isFocusCard);
          const focusLocked = Boolean(rosterView?.previewSeats[1]?.locked);
          ref.p2Tag.classList.toggle('is-locked', focusLocked);
          const focusSeatNum = rosterView?.previewSeats[1]?.seat;
          const fLabel = focusSeatNum !== undefined ? `席 ${focusSeatNum}` : '焦點';
          setTextIfChanged(ref.p2Tag, focusLocked ? `${fLabel} ✓` : fLabel);
        } else {
          const isP1 = state.cursors[0] === id;
          const isP2 = !soloView && state.cursors[1] === id;

          ref.card.classList.toggle('is-p1', isP1);
          ref.card.classList.toggle('is-p2', isP2);
          ref.card.setAttribute('aria-selected', String(isLan ? state.cursors[localSlot] === id : isP1 || isP2));

          ref.p1Tag.classList.toggle('is-hidden', !isP1);
          ref.p1Tag.classList.toggle('is-locked', state.locked[0]);
          const p1Label = isLan ? (localSlot === 0 ? '你' : '對手') : 'P1';
          setTextIfChanged(ref.p1Tag, state.locked[0] ? `${p1Label} ✓` : p1Label);

          ref.p2Tag.classList.toggle('is-hidden', !isP2);
          ref.p2Tag.classList.toggle('is-locked', state.locked[1]);
          const p2Label = isLan ? (localSlot === 1 ? '你' : '對手') : 'CPU';
          setTextIfChanged(ref.p2Tag, state.locked[1] ? `${p2Label} ✓` : p2Label);
        }
      }
    };

    syncRosterCards();

    clearElement(dockActions);
    const totalFighters = ROSTER_ORDER.length;
    const p1Idx = ROSTER_ORDER.indexOf(state.cursors[0]) + 1;
    const p2Idx = ROSTER_ORDER.indexOf(state.cursors[1]) + 1;
    const localIdx = ROSTER_ORDER.indexOf(state.cursors[localSlot]) + 1;
    const counterText = multi && room && rosterView
      ? spectator
        ? `觀戰中 · 已鎖定 ${rosterView.lockedFighterCount}/${rosterView.totalFighterCount} 位參戰者`
        : `你 (席 ${room.selfSeat}) ${localIdx}/${totalFighters}・已鎖定 ${rosterView.lockedFighterCount}/${rosterView.totalFighterCount}`
      : isLan
        ? `${localSlot === 0 ? '你' : '對手'} P1 ${p1Idx}/${totalFighters} · ${
            localSlot === 1 ? '你' : '對手'
          } P2 ${p2Idx}/${totalFighters}`
        : state.pveStep === 0
          ? `P1 ${p1Idx}/${totalFighters}・${ROSTER[state.cursors[0]].name}`
          : `CPU ${p2Idx}/${totalFighters}・${ROSTER[state.cursors[1]].name}`;
    dockActions.appendChild(el('span', { className: 'ui-roster-counter ui-mono-value', text: counterText }));

    if (data.mode === 'pve' && state.pveStep === 0) {
      dockActions.append(
        button(
          '鎖定職業・選擇對手 →',
          'ui-btn ui-btn-primary',
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            confirmSelectSlot(state, 0);
            emitPreview({ slot: 0, pose: 'victory' });
            renderAll();
            scrollSlotCardIntoView(1, 'center');
          },
          { onHover: hover },
        ),
      );
    } else if (data.mode === 'pve' && state.pveStep === 1) {
      dockActions.append(
        button(
          '隨機對手',
          'ui-btn ui-btn-secondary',
          () => {
            const picked = pickRandomFighter(state.cursors[1], Math.random());
            pickSelectFighter(state, 1, picked);
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            emitPreview();
            renderAll();
            scrollSlotCardIntoView(1, 'center');
          },
          { onHover: hover },
        ),
        button(
          '確認陣容・前往選場地 →',
          'ui-btn ui-btn-primary',
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            confirmSelectSlot(state, 1);
            confirmAndProceed();
          },
          { onHover: hover },
        ),
      );
    } else if (spectator) {
      const lineupMsg = room?.lineupIssue ? formatLineupIssue(room.lineupIssue, room.format) : null;
      dockActions.append(
        el('span', {
          className: 'ui-lan-sync-hint',
          text:
            lineupMsg ??
            `觀戰者唯讀檢視中（已鎖定 ${rosterView?.lockedFighterCount ?? 0}/${rosterView?.totalFighterCount ?? 0} 位參戰者）`,
        }),
      );
    } else {
      // LAN 參戰者：本機只操作自己欄位，全體參戰者鎖定且陣容合法後由房主推進至選場地
      const localLocked = state.locked[localSlot];
      const lineupMsg = room?.lineupIssue ? formatLineupIssue(room.lineupIssue, room.format) : null;
      let syncHint: string;
      if (lineupMsg) {
        syncHint = lineupMsg;
      } else if (multi && rosterView) {
        syncHint = rosterView.allFightersLocked
          ? '全體參戰者已鎖定，即將進入選場地…'
          : localLocked
            ? `已鎖定，等待其餘參戰者鎖定（${rosterView.lockedFighterCount}/${rosterView.totalFighterCount}）…`
            : '請選擇職業並鎖定';
      } else {
        const remoteLocked = state.locked[remoteSlot];
        syncHint =
          localLocked && remoteLocked
            ? '雙方已鎖定，即將進入選場地…'
            : localLocked
              ? '已鎖定，等待對手鎖定…'
              : remoteLocked
                ? '對手已鎖定，請鎖定你的職業'
                : '請選擇職業並鎖定';
      }

      dockActions.append(
        el('span', { className: 'ui-lan-sync-hint', text: syncHint }),
        button(
          '隨機職業',
          'ui-btn ui-btn-secondary',
          () => {
            if (state.locked[localSlot]) return;
            const picked = pickRandomFighter(state.cursors[localSlot], Math.random());
            pickSelectFighter(state, localSlot, picked);
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            emitLanCursor();
            emitPreview();
            renderAll();
            scrollSlotCardIntoView(localSlot, 'center');
          },
          { onHover: hover, disabled: localLocked },
        ),
        button(
          localLocked ? '解除鎖定 (G)' : '鎖定我的職業 (F)',
          `ui-btn ${localLocked ? 'ui-btn-secondary' : 'ui-btn-primary'}`,
          toggleLocalLanLock,
          { onHover: hover },
        ),
      );
    }

    ctx.onLayoutChange?.();
  };

  // 一次性建立全部 12 張職業卡，保留橫向捲動位置並避免點擊重繪造成閃爍
  for (const id of ROSTER_ORDER) {
    const spec = ROSTER[id];
    const p1Tag = el('span', { className: 'ui-cursor-tag is-p1 is-hidden', text: 'P1' });
    const p2Tag = el('span', {
      className: 'ui-cursor-tag is-p2 is-hidden',
      text: isLan ? 'P2' : 'CPU',
    });

    const card = el('div', {
      className: 'ui-roster-card',
      attrs: {
        role: 'option',
        'aria-selected': 'false',
        style: `--card-accent: ${spec.visual.palette.accent}`,
      },
      dataset: { fighterId: id },
      children: [
        el('div', {
          className: 'ui-roster-card-top',
          children: [
            el('strong', { text: spec.name }),
            el('div', {
              className: 'ui-cursor-markers',
              children: [p1Tag, p2Tag],
            }),
          ],
        }),
        el('div', {
          className: 'ui-roster-card-bottom',
          children: [
            el('span', { className: 'ui-roster-card-role', text: spec.role }),
          ],
        }),
      ],
    });

    card.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('button')) return;
      if (isLocalSpectator()) return;
      const slot = getActiveSlot();
      if (pickSelectFighter(state, slot, id)) {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        if (isLan) emitLanCursor();
        emitPreview();
        renderAll();
        scrollSlotCardIntoView(slot, 'nearest');
      }
    });
    card.addEventListener('mouseenter', hover);

    cardsRail.appendChild(card);
    cardRefs.set(id, { card, p1Tag, p2Tag });
  }

  const middle = el('div', {
    className: 'ui-select-middle',
    children: [leftPanel, centerStage, rightPanel],
  });
  root.append(headerBar, roomRosterBar, middle, bottomDock);

  // 初始化即送出本機游標（LAN 參戰者）與 3D 展示台預覽，並將預設焦點角色捲入可視範圍
  if (isLan && !isLocalSpectator()) emitLanCursor();
  emitPreview();
  renderAll();
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => scrollSlotCardIntoView(getActiveSlot(), 'center', true));
  }

  const navigateSlot = (slot: PlayerSlot, direction: GridNavDirection): void => {
    if (isLocalSpectator()) return;
    const cols = measureGridColumns(cardsRail);
    if (moveSelectCursorInGrid(state, slot, direction, cols)) {
      ctx.emit({ type: 'ui_sound', cue: 'hover' });
      if (isLan) emitLanCursor();
      emitPreview();
      renderAll();
      scrollSlotCardIntoView(slot, 'center');
    }
  };

  return {
    element: root,
    getHighlightedFighters: () => {
      const room = latestLanStatus?.room;
      if (isMultiRoom() && room) {
        const ids = room.seats
          .filter((s) => s.state === 'open' && s.role === 'fighter' && s.fighterId !== null)
          .map((s) => s.fighterId!);
        if (ids.length > 0) return ids;
      }
      return data.mode === 'pve' && state.pveStep === 0
        ? [state.cursors[0]]
        : [state.cursors[0], state.cursors[1]];
    },
    handleEscape() {
      if (data.mode === 'pve' && state.pveStep === 1) {
        ctx.emit({ type: 'ui_sound', cue: 'back' });
        cancelSelectSlot(state, 1);
        emitPreview();
        renderAll();
        scrollSlotCardIntoView(0, 'center');
        return true;
      }
      if (isLan && !isLocalSpectator() && state.locked[localSlot]) {
        ctx.emit({ type: 'ui_sound', cue: 'back' });
        cancelSelectSlot(state, localSlot);
        emitLanLock(false);
        emitPreview();
        renderAll();
        return true;
      }
      return false;
    },
    syncLanStatus(status) {
      if (!isLan) return;
      latestLanStatus = status;
      syncLanPillInPlace(status);
      if (!status) return;

      const remote = status.remoteSelect;
      const prevCursor = state.cursors[remoteSlot];
      const prevLocked = state.locked[remoteSlot];

      let cursorChanged = false;
      if (remote.cursor !== null && remote.cursor !== prevCursor) {
        state.cursors[remoteSlot] = remote.cursor;
        state.activePose[remoteSlot] = 'idle';
        cursorChanged = true;
      }
      const lockChanged = remote.locked !== prevLocked;
      state.locked[remoteSlot] = remote.locked;

      // 同步房間內本機身分切換（觀戰 ⇄ 參戰）與名冊結構變化（忽略純 RTT 跳動）
      const room = status.room ?? null;
      const nextRoomSig = roomSelectSignature(room);
      const roomChanged = nextRoomSig !== lastRoomSig;
      lastRoomSig = nextRoomSig;

      const nextRole = room?.localRole ?? null;
      const switchedToFighter = lastLocalRole === 'spectator' && nextRole === 'fighter';
      lastLocalRole = nextRole;

      if (room) {
        const selfSeat = room.seats[room.selfSeat];
        if (selfSeat && selfSeat.role === 'fighter') {
          if (selfSeat.fighterId && selfSeat.locked) {
            state.cursors[localSlot] = selfSeat.fighterId;
          }
          state.locked[localSlot] = selfSeat.locked;
        } else {
          state.locked[localSlot] = false;
        }
      }

      if (switchedToFighter) {
        emitLanCursor();
      }

      // 僅遠端游標、鎖定或名冊結構真的改變才重建選角面板，避免 RTT 跳動沖掉點擊中的按鈕
      if (cursorChanged || lockChanged || roomChanged) {
        const justLocked = !prevLocked && remote.locked && !isMultiRoom();
        emitPreview(justLocked ? { slot: remoteSlot, pose: 'victory' } : undefined);
        renderAll();
      }
    },
    handleKeyDown(event) {
      if (isLocalSpectator()) return false;
      const code = event.code;
      const slot: PlayerSlot = isLan ? localSlot : state.pveStep;

      if (code === 'ArrowRight' || code === 'KeyD') {
        navigateSlot(slot, 'right');
        return true;
      }
      if (code === 'ArrowLeft' || code === 'KeyA') {
        navigateSlot(slot, 'left');
        return true;
      }
      if (code === 'ArrowDown' || code === 'KeyS') {
        navigateSlot(slot, 'down');
        return true;
      }
      if (code === 'ArrowUp' || code === 'KeyW') {
        navigateSlot(slot, 'up');
        return true;
      }

      if (isLan) {
        if (code === 'KeyR') {
          if (event.repeat || state.locked[localSlot]) return true;
          const picked = pickRandomFighter(state.cursors[localSlot], Math.random());
          pickSelectFighter(state, localSlot, picked);
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          emitLanCursor();
          emitPreview();
          renderAll();
          scrollSlotCardIntoView(localSlot, 'center');
          return true;
        }
        if (code === 'KeyF' || code === 'Enter' || code === 'Space' || code === 'KeyJ') {
          if (event.repeat) return true;
          if (!state.locked[localSlot]) {
            toggleLocalLanLock();
          }
          return true;
        }
        if (code === 'KeyG' || code === 'Backspace') {
          if (event.repeat) return true;
          if (state.locked[localSlot]) {
            toggleLocalLanLock();
          }
          return true;
        }
        return false;
      }

      // PvE
      if (code === 'KeyR' && state.pveStep === 1) {
        if (event.repeat) return true;
        const picked = pickRandomFighter(state.cursors[1], Math.random());
        pickSelectFighter(state, 1, picked);
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        emitPreview();
        renderAll();
        scrollSlotCardIntoView(1, 'center');
        return true;
      }
      if (code === 'Enter' || code === 'Space' || code === 'KeyF' || code === 'KeyJ') {
        if (event.repeat) return true;
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        const res = confirmSelectSlot(state, slot);
        if (res.ready) {
          confirmAndProceed();
        } else {
          emitPreview({ slot, pose: 'victory' });
          renderAll();
          scrollSlotCardIntoView(1, 'center');
        }
        return true;
      }
      if (code === 'KeyG' || code === 'Backspace') {
        if (event.repeat) return true;
        const res = cancelSelectSlot(state, slot);
        ctx.emit({ type: 'ui_sound', cue: 'back' });
        if (res.shouldBack) {
          ctx.emit({ type: 'back' });
        } else {
          emitPreview();
          renderAll();
          scrollSlotCardIntoView(0, 'center');
        }
        return true;
      }
      return false;
    },
  };
}
