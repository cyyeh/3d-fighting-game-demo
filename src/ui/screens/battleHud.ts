/**
 * 2–8 人實戰 HUD、觀戰視角切換列、宣告覆層、區網狀態／等待提示與暫停選單。
 * - 2P（duel）：維持既有左右雙血條與雙氣條版面。
 * - 3–8 人參戰（crowd）：本機完整狀態條 [data-lan-local-panel]＋當前鎖定目標資訊 [data-lan-target-panel]
 *   ＋全體參戰者精簡迷你血條列 [data-lan-minibar="slot"]（標示淘汰／斷線／滿氣／分隊色，點擊即可鎖定目標）。
 * - 觀戰／本機淘汰後（spectator）：隱藏雙側狀態條與氣條，改顯示精簡計時＋全體迷你血條列＋底部觀戰視角切換列
 *   [data-lan-spectator-bar]（全場鳥瞰／角色跟隨／上一位／下一位／自動焦點）。
 * - 效能原則：所有 DOM 節點於進入 battle 畫面時一次性建立快取，updateHud 每幀僅做最小屬性／文字更新。
 * - 鍵盤原則：本畫面嚴禁監聽 Escape 或戰鬥鍵位（一律由 game 層處理）。
 */

import { ROSTER } from '../../data/roster';
import { STAGES } from '../../data/stages';
import type {
  Announcement,
  BattleRoomInfo,
  HudLayout,
  HudModel,
  InputStatus,
  LanStatus,
  SpectatorBarAction,
  UiIntent,
} from '../../game/contracts';
import type {
  AIDifficulty,
  FighterId,
  FighterSlot,
  GameMode,
  PlayerSlot,
  StatusEffectKind,
} from '../../types/combat';
import { button, clearElement, el, setTextIfChanged } from '../dom';
import {
  applyAnnouncementCached,
  applyBattleHudGlobalCached,
  applyFighterHudCached,
  applyMiniBarCached,
  applySpectatorBarCached,
  createBattleHudGlobalCache,
  createFighterHudWriteCache,
  createMiniBarWriteCache,
  createSpectatorBarWriteCache,
  type FighterHudDomTargets,
  type FighterHudWriteCache,
  type MiniBarDomTargets,
  type MiniBarWriteCache,
  type SpectatorBarDomTargets,
} from '../domCache';
import { formatUltimateReadyLabel, STATUS_META } from '../format';
import {
  formatBattleFormatLabel,
  formatBattleSlotTag,
  formatLanBadge,
  formatLanWaitText,
  formatRoomPausedBy,
  formatTeamLabel,
} from '../lanModel';
import type { GuideTabId } from '../modals';
import {
  buildMiniBarSnapshots,
  createActiveAnnouncement,
  createHudTracker,
  findNextTargetSlot,
  hudMarkerColor,
  resolveHudLayout,
  resolveSpectatorBarState,
  stepHudTracker,
  type HudFighterSnapshot,
  type HudSnapshot,
} from '../hudModel';

const HUD_STATUS_KINDS: readonly StatusEffectKind[] = [
  'burn_slow',
  'paralysis',
  'adrenaline',
  'super_armor',
  'chill_slow',
  'fortify',
];

export interface BattleHudContext {
  emit(intent: UiIntent): void;
  openSettings(): void;
  openGuide(tab?: GuideTabId, fighter?: FighterId): void;
  getInputStatus(): InputStatus;
  getLanStatus(): LanStatus | null;
}

export interface BattleHudHandle {
  readonly element: HTMLElement;
  /** 更新 HUD 並回傳本機欄位是否滿氣（觀戰者恆 false，供行動觸控必殺鍵高亮提示）。 */
  update(hud: HudModel): boolean;
  /** 目前生效的 HUD 版型（duel / crowd / spectator）。 */
  getLayout(): HudLayout;
  announce(announcement: Announcement): void;
  setPaused(paused: boolean): void;
  syncInputStatus(status: InputStatus): void;
  syncLanStatus(status: LanStatus | null): void;
}

interface CachedStatusPill {
  readonly root: HTMLElement;
  readonly timeNode: HTMLElement;
}

interface CachedFighterHud {
  readonly root: HTMLElement;
  readonly name: HTMLElement;
  readonly controllerTag: HTMLElement;
  readonly hpValue: HTMLElement;
  readonly hpFill: HTMLElement;
  readonly hpTrail: HTMLElement;
  readonly guardFill: HTMLElement;
  readonly guardAlert: HTMLElement;
  readonly mechName: HTMLElement;
  readonly mechFill: HTMLElement;
  readonly mechState: HTMLElement;
  readonly invulnPill: HTMLElement;
  readonly statusPills: Readonly<Record<StatusEffectKind, CachedStatusPill>>;
  readonly pipsRow: HTMLElement;
  readonly meterFill: HTMLElement;
  readonly meterValue: HTMLElement;
  readonly meterReady: HTMLElement;
  readonly comboBox: HTMLElement;
  readonly comboCount: HTMLElement;
  readonly comboDamage: HTMLElement;
  readonly targets: FighterHudDomTargets;
  readonly cache: FighterHudWriteCache;
  pipsCount: number;
}

interface CachedMiniBar {
  readonly root: HTMLButtonElement;
  readonly targets: MiniBarDomTargets;
  readonly cache: MiniBarWriteCache;
}

function createFighterHudDom(
  sideIndex: 0 | 1,
  fighterId: FighterId,
  controllerLabel: string,
  meterTitle: string,
  isLocal: boolean,
  extraRootAttrs?: Record<string, string>,
): {
  readonly topCluster: HTMLElement;
  readonly meterCluster: HTMLElement;
  readonly comboBox: HTMLElement;
  readonly refs: CachedFighterHud;
} {
  const spec = ROSTER[fighterId];
  const side = sideIndex === 0 ? 'is-left' : 'is-right';
  const localClass = isLocal ? ' is-local' : '';

  const name = el('span', { className: 'hud-fighter-name', text: spec.name });
  const controllerTag = el('span', {
    className: `hud-controller-tag is-p${sideIndex + 1}${localClass}`,
    text: controllerLabel,
  });
  const hpValue = el('span', { className: 'hud-hp-num ui-mono-value', text: '1000 / 1000' });
  const pipsRow = el('div', { className: 'hud-win-pips' });

  const hpTrail = el('div', { className: 'hud-hp-trail' });
  const hpFill = el('div', { className: 'hud-hp-fill' });
  const hpBar = el('div', {
    className: 'hud-hp-track',
    children: [hpTrail, hpFill],
  });

  const guardFill = el('div', { className: 'hud-guard-fill' });
  const guardAlert = el('span', { className: 'hud-guard-alert is-hidden', text: '破防 GUARD BREAK' });
  const guardRow = el('div', {
    className: 'hud-subbar-group',
    children: [
      el('div', {
        className: 'hud-subbar-label',
        children: [el('span', { text: '防禦耐久' }), guardAlert],
      }),
      el('div', { className: 'hud-guard-track', children: [guardFill] }),
    ],
  });

  const mechName = el('span', { text: spec.mechanic.name });
  const mechState = el('span', { className: 'hud-mech-state ui-mono-value' });
  const mechFill = el('div', { className: 'hud-mech-fill' });
  const mechRow = el('div', {
    className: 'hud-subbar-group',
    children: [
      el('div', {
        className: 'hud-subbar-label',
        children: [mechName, mechState],
      }),
      el('div', { className: 'hud-mech-track', children: [mechFill] }),
    ],
  });

  const invulnPill = el('span', { className: 'hud-status-pill is-invuln is-hidden', text: '無敵' });
  const statusPills = {} as Record<StatusEffectKind, CachedStatusPill>;
  const statusRow = el('div', { className: 'hud-status-row', children: [invulnPill] });
  for (const kind of HUD_STATUS_KINDS) {
    const meta = STATUS_META[kind];
    const timeNode = el('span', { className: 'hud-status-time ui-mono-value', text: '0.0s' });
    const pillRoot = el('span', {
      className: `hud-status-pill is-${meta.tone} is-hidden`,
      dataset: { status: kind },
      children: [el('span', { text: meta.label }), timeNode],
    });
    statusPills[kind] = { root: pillRoot, timeNode };
    statusRow.appendChild(pillRoot);
  }

  const topCluster = el('div', {
    className: `hud-fighter-cluster ${side}${localClass}`,
    attrs: {
      style: `--hud-accent: ${spec.visual.palette.accent}`,
      ...(extraRootAttrs ?? {}),
    },
    children: [
      el('div', {
        className: 'hud-fighter-meta',
        children: [
          el('div', { className: 'hud-name-wrap', children: [controllerTag, name] }),
          el('div', { className: 'hud-meta-right', children: [hpValue, pipsRow] }),
        ],
      }),
      hpBar,
      el('div', { className: 'hud-subbars', children: [guardRow, mechRow] }),
      statusRow,
    ],
  });

  const meterFill = el('div', { className: 'hud-meter-fill' });
  const meterValue = el('span', { className: 'hud-meter-num ui-mono-value', text: '0%' });
  const meterReady = el('span', { className: 'hud-meter-ready is-hidden', text: '必殺就緒 MAX' });

  const meterCluster = el('div', {
    className: `hud-meter-cluster ${side}${localClass}`,
    children: [
      el('div', {
        className: 'hud-meter-head',
        children: [
          el('span', { className: 'hud-meter-title', text: meterTitle }),
          meterReady,
          meterValue,
        ],
      }),
      el('div', { className: 'hud-meter-track', children: [meterFill] }),
    ],
  });

  const comboCount = el('div', { className: 'hud-combo-hits ui-mono-value', text: '2 HITS' });
  const comboDamage = el('div', { className: 'hud-combo-dmg ui-mono-value', text: '0 DMG' });
  const comboBox = el('div', {
    className: `hud-combo ${side} is-hidden`,
    children: [comboCount, comboDamage],
  });

  const targets: FighterHudDomTargets = {
    hpValue,
    hpFill,
    hpTrail,
    guardFill,
    guardAlert,
    mechName,
    mechFill,
    mechState,
    invulnPill,
    statusPills,
    meterFill,
    meterValue,
    meterReady,
    comboBox,
    comboCount,
    comboDamage,
    getPipNodes: () => pipsRow.children,
  };

  return {
    topCluster,
    meterCluster,
    comboBox,
    refs: {
      root: topCluster,
      name,
      controllerTag,
      hpValue,
      hpFill,
      hpTrail,
      guardFill,
      guardAlert,
      mechName,
      mechFill,
      mechState,
      invulnPill,
      statusPills,
      pipsRow,
      meterFill,
      meterValue,
      meterReady,
      comboBox,
      comboCount,
      comboDamage,
      targets,
      cache: createFighterHudWriteCache(),
      pipsCount: 0,
    },
  };
}

export function renderBattleHud(
  ctx: BattleHudContext,
  data: {
    readonly mode: GameMode;
    readonly aiDifficulty: AIDifficulty | null;
    readonly fighters: readonly [FighterId, FighterId, ...FighterId[]];
    readonly stageId: string;
    readonly localSlot: PlayerSlot;
    readonly room?: BattleRoomInfo;
  },
): BattleHudHandle {
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });
  const fighterCount = data.fighters.length;
  const tracker = createHudTracker(fighterCount);
  const prevHpRatios: number[] = Array.from({ length: fighterCount }, () => 1);
  const isLan = data.mode === 'pvp';
  const roomInfo = data.room ?? null;
  const localSlot: PlayerSlot = data.localSlot;
  const remoteSlot: PlayerSlot = localSlot === 0 ? 1 : 0;
  const roomLocalSlot: FighterSlot | null = roomInfo ? roomInfo.localSlot : localSlot;
  const isCrowdMatch = fighterCount >= 3;

  let currentLayout: HudLayout = resolveHudLayout(fighterCount, roomInfo, null);
  let lastSnap: HudSnapshot | null = null;
  let lastTargetSlotDisplayed: FighterSlot | null = null;

  const controllers: readonly ('human' | 'ai')[] = data.fighters.map((_, idx) =>
    data.mode === 'pve' && idx === 1 ? 'ai' : 'human',
  );

  // ---------------------------------------------------------------------------
  // Duel / Crowd Left & Right Fighter Clusters
  // - Duel: f0Dom = slot 0 (left), f1Dom = slot 1 (right)
  // - Crowd: f0Dom = local fighter ([data-lan-local-panel]), f1Dom = locked target ([data-lan-target-panel])
  // ---------------------------------------------------------------------------
  const leftFighterIdx: FighterSlot = isCrowdMatch && roomLocalSlot !== null ? roomLocalSlot : 0;
  const rightFighterIdx: FighterSlot = isCrowdMatch ? (leftFighterIdx === 0 ? 1 : 0) : 1;

  const formatCrowdTag = (slot: FighterSlot): string => {
    const seat = roomInfo?.slotSeats[slot];
    const team = roomInfo?.teams?.[slot];
    const prefix = seat !== undefined ? `席 ${seat}` : `P${slot + 1}`;
    const teamSuffix = team === 0 || team === 1 ? ` · ${formatTeamLabel(team)}` : '';
    return slot === roomLocalSlot ? `你 (${prefix}${teamSuffix})` : `鎖定 (${prefix}${teamSuffix})`;
  };

  const p1Tag = isCrowdMatch
    ? formatCrowdTag(leftFighterIdx)
    : formatBattleSlotTag(0, data.mode, data.aiDifficulty, localSlot);
  const p2Tag = isCrowdMatch
    ? formatCrowdTag(rightFighterIdx)
    : formatBattleSlotTag(1, data.mode, data.aiDifficulty, localSlot);

  const f0Dom = createFighterHudDom(
    0,
    data.fighters[leftFighterIdx] ?? data.fighters[0],
    p1Tag,
    isCrowdMatch ? '本機氣量' : `${p1Tag} 氣量`,
    isCrowdMatch ? roomLocalSlot !== null : isLan ? localSlot === 0 : true,
    isCrowdMatch ? { 'data-lan-local-panel': '' } : undefined,
  );
  const f1Dom = createFighterHudDom(
    1,
    data.fighters[rightFighterIdx] ?? data.fighters[1],
    p2Tag,
    isCrowdMatch ? '目標氣量' : `${p2Tag} 氣量`,
    isCrowdMatch ? false : isLan ? localSlot === 1 : false,
    isCrowdMatch ? { 'data-lan-target-panel': '' } : undefined,
  );
  const fightersDom: readonly [CachedFighterHud, CachedFighterHud] = [f0Dom.refs, f1Dom.refs];

  // Desktop quick target-cycle button inside target panel (hidden on touch active where touch button is shown)
  const desktopTargetCycleBtn = isCrowdMatch
    ? button(
        '切換目標 (E)',
        'ui-btn ui-btn-ghost ui-btn-xs hud-desktop-target-btn',
        () => {
          if (roomLocalSlot === null || !lastSnap) return;
          const currentTarget = lastSnap.fighters[roomLocalSlot]?.targetSlot ?? null;
          const next = findNextTargetSlot(lastSnap.fighters, roomLocalSlot, currentTarget, roomInfo?.teams);
          if (next !== null) {
            ctx.emit({ type: 'ui_sound', cue: 'hover' });
            ctx.emit({ type: 'target_select', slot: next });
          }
        },
        { onHover: hover, attrs: { title: '鎖定下一位敵方參戰者（鍵盤 E／Q）' } },
      )
    : null;
  if (desktopTargetCycleBtn) {
    f1Dom.topCluster.appendChild(desktopTargetCycleBtn);
  }

  // Center timer + pause button directly underneath (zero overlap with fighter names)
  const roundLabel = el('div', { className: 'hud-round-label', text: 'ROUND 1' });
  const timerValue = el('div', { className: 'hud-timer-value ui-mono-value', text: '60' });
  const centerClock = el('div', {
    className: 'hud-clock',
    children: [roundLabel, timerValue],
  });
  const requestPause = (): void => {
    ctx.emit({ type: 'ui_sound', cue: 'pause' });
    ctx.emit({ type: 'pause' });
  };
  // 觸控：左手按住搖桿時以另一指點暫停，瀏覽器不會為多指手勢合成 click，
  // 因此觸控指頭改由 pointerup（放開點仍在按鈕上）觸發，並吞掉隨後可能補發的 click。
  let pauseTouchId: number | null = null;
  let pauseTouchAt = Number.NEGATIVE_INFINITY;
  const pauseTrigger = button(
    '暫停',
    'ui-btn ui-btn-ghost ui-btn-xs hud-pause-trigger',
    () => {
      if (performance.now() - pauseTouchAt < 700) return;
      requestPause();
    },
    {
      onHover: hover,
      attrs: { title: '暫停對戰／開啟選單' },
      children: [
        el('span', { className: 'hud-pause-label', text: '暫停' }),
        el('span', { className: 'hud-pause-key', text: 'Esc' }),
      ],
    },
  );
  pauseTrigger.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'touch') pauseTouchId = event.pointerId;
  });
  pauseTrigger.addEventListener('pointerup', (event) => {
    if (event.pointerType !== 'touch' || event.pointerId !== pauseTouchId) return;
    pauseTouchId = null;
    const rect = pauseTrigger.getBoundingClientRect();
    const inside =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;
    if (!inside) return;
    pauseTouchAt = performance.now();
    requestPause();
  });
  pauseTrigger.addEventListener('pointercancel', () => {
    pauseTouchId = null;
  });
  const centerCol = el('div', {
    className: 'hud-center-col',
    children: [centerClock, pauseTrigger],
  });

  const topBar = el('div', {
    className: 'hud-top-bar',
    children: [f0Dom.topCluster, centerCol, f1Dom.topCluster],
  });

  // ---------------------------------------------------------------------------
  // All-Fighters Mini HP Bar Strip (3–8P Crowd & Spectator HUD)
  // ---------------------------------------------------------------------------
  const miniBars: CachedMiniBar[] = [];
  const miniBarStrip = el('div', {
    className: 'hud-minibar-strip is-hidden',
    attrs: { role: 'list', 'aria-label': '全體參戰者狀態列' },
  });

  for (let i = 0; i < fighterCount; i += 1) {
    const slot = i as FighterSlot;
    const fighterId = data.fighters[slot]!;
    const spec = ROSTER[fighterId];
    const teamId = roomInfo?.teams?.[slot] ?? null;
    const teamAttr = teamId === 0 ? 'a' : teamId === 1 ? 'b' : '';
    const seat = roomInfo?.slotSeats[slot];
    const isSelf = roomLocalSlot === slot;
    const tagText = isSelf
      ? `你${seat !== undefined ? `·席${seat}` : ''}`
      : seat !== undefined
        ? `席${seat}`
        : `P${slot + 1}`;
    const color = hudMarkerColor(slot, teamId);

    const hpFill = el('div', { className: 'hud-minibar-fill' });
    const hpText = el('span', { className: 'hud-minibar-hp ui-mono-value', text: '100%' });
    const stateBadge = el('span', { className: 'hud-minibar-state is-hidden', text: '' });
    const meterDot = el('span', { className: 'hud-minibar-max is-hidden', text: 'MAX' });

    const btn = el('button', {
      className: `hud-minibar${isSelf ? ' is-self' : ''}`,
      attrs: {
        type: 'button',
        role: 'listitem',
        'data-lan-minibar': String(slot),
        'data-state': 'alive',
        'data-target': 'false',
        'data-team': teamAttr,
        'data-meter-full': 'false',
        style: `--mb-color: ${color}`,
        title: `${tagText} ${spec.name}`,
      },
      children: [
        el('div', {
          className: 'hud-minibar-head',
          children: [
            el('span', { className: 'hud-minibar-swatch' }),
            el('span', { className: 'hud-minibar-tag', text: tagText }),
            el('span', { className: 'hud-minibar-name', text: spec.name }),
            meterDot,
            stateBadge,
            hpText,
          ],
        }),
        el('div', { className: 'hud-minibar-track', children: [hpFill] }),
      ],
    });

    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      ctx.emit({ type: 'ui_sound', cue: 'hover' });
      ctx.emit({ type: 'target_select', slot });
    });

    miniBarStrip.appendChild(btn);
    miniBars.push({
      root: btn,
      targets: { root: btn, hpFill, hpText, stateBadge, meterDot },
      cache: createMiniBarWriteCache(),
    });
  }

  // LAN Status Badge & Wait Hint Strip (hidden in PvE; zero overlap across all 6 viewports)
  const lanBadgeNode = el('span', {
    className: 'hud-lan-badge ui-mono-value',
    attrs: { 'data-lan-badge': '' },
  });
  const lanWaitNode = el('span', {
    className: 'hud-lan-wait is-hidden',
    attrs: { role: 'status', 'aria-live': 'polite', 'data-lan-wait': '' },
  });
  const lanStrip = el('div', {
    className: `hud-lan-strip${isLan ? '' : ' is-hidden'}`,
    children: [lanBadgeNode, lanWaitNode],
  });

  const topStack = el('div', {
    className: 'hud-top-stack',
    children: [topBar, miniBarStrip, lanStrip],
  });

  // ---------------------------------------------------------------------------
  // Spectator Camera Bar (Spectator & Eliminated Local Fighter)
  // ---------------------------------------------------------------------------
  const emitSpectator = (action: SpectatorBarAction): void => {
    ctx.emit({ type: 'ui_sound', cue: 'confirm' });
    ctx.emit({ type: 'spectator_view', action });
  };

  const specSummaryNode = el('div', {
    className: 'hud-spectator-summary',
    text: '觀戰中 · 自動焦點',
  });
  const specOverviewBtn = button(
    '全場鳥瞰',
    'ui-btn ui-btn-ghost ui-btn-xs hud-spec-btn',
    () => emitSpectator('overview'),
    { onHover: hover, attrs: { 'data-lan-action': 'spectate-overview', 'aria-pressed': 'false' } },
  );
  const specFollowBtn = button(
    '角色跟隨',
    'ui-btn ui-btn-ghost ui-btn-xs hud-spec-btn',
    () => emitSpectator('follow'),
    { onHover: hover, attrs: { 'data-lan-action': 'spectate-follow', 'aria-pressed': 'false' } },
  );
  const specPrevBtn = button(
    '◀ 上一位',
    'ui-btn ui-btn-ghost ui-btn-xs hud-spec-btn',
    () => emitSpectator('prev'),
    { onHover: hover, attrs: { 'data-lan-action': 'spectate-prev' } },
  );
  const specNextBtn = button(
    '下一位 ▶',
    'ui-btn ui-btn-ghost ui-btn-xs hud-spec-btn',
    () => emitSpectator('next'),
    { onHover: hover, attrs: { 'data-lan-action': 'spectate-next' } },
  );
  const specAutoBtn = button(
    '自動焦點',
    'ui-btn ui-btn-ghost ui-btn-xs hud-spec-btn is-active',
    () => emitSpectator('auto'),
    { onHover: hover, attrs: { 'data-lan-action': 'spectate-auto', 'aria-pressed': 'true' } },
  );

  const spectatorBar = el('div', {
    className: 'hud-spectator-bar is-hidden',
    attrs: {
      role: 'toolbar',
      'aria-label': '觀戰視角切換列',
      'data-lan-spectator-bar': '',
      'data-mode': 'auto',
      'data-follow': '',
    },
    children: [
      specSummaryNode,
      el('div', {
        className: 'hud-spectator-actions',
        children: [specOverviewBtn, specFollowBtn, specPrevBtn, specNextBtn, specAutoBtn],
      }),
    ],
  });

  const specDomTargets: SpectatorBarDomTargets = {
    root: spectatorBar,
    summary: specSummaryNode,
    overviewBtn: specOverviewBtn,
    followBtn: specFollowBtn,
    autoBtn: specAutoBtn,
  };
  const specCache = createSpectatorBarWriteCache();

  // Bottom bar (meters + input status pill)
  const inputPill = el('div', { className: 'hud-input-pill' });
  const bottomBar = el('div', {
    className: 'hud-bottom-bar',
    children: [f0Dom.meterCluster, inputPill, f1Dom.meterCluster],
  });

  // Cinematic letterbox (KO / slow motion)
  const letterboxTop = el('div', { className: 'hud-letterbox is-top' });
  const letterboxBottom = el('div', { className: 'hud-letterbox is-bottom' });

  // Center Announcement
  const annHeadline = el('div', { className: 'hud-ann-headline' });
  const annSubtext = el('div', { className: 'hud-ann-subtext' });
  const annBox = el('div', {
    className: 'hud-announcement is-hidden',
    children: [annHeadline, annSubtext],
  });

  // Pause overlay
  const stageName = STAGES[data.stageId as keyof typeof STAGES]?.name ?? '';
  const pauseInputSummary = el('div', { className: 'ui-pause-input-summary' });
  const pausedByNode = el('div', {
    className: `ui-pause-lan-by${isLan ? '' : ' is-hidden'}`,
    attrs: { 'data-lan-paused-by': '' },
  });

  const resumeBtn = button(
    '繼續對戰',
    'ui-btn ui-btn-primary',
    () => {
      if (resumeBtn.disabled) return;
      ctx.emit({ type: 'ui_sound', cue: 'resume' });
      ctx.emit({ type: 'resume' });
    },
    { onHover: hover },
  );

  const guideFocusFighter: FighterId =
    (roomLocalSlot !== null ? data.fighters[roomLocalSlot] : data.fighters[0]) ?? data.fighters[0];

  const pauseActionChildren: HTMLElement[] = [
    resumeBtn,
    button(
      '操作教學與出招表',
      'ui-btn ui-btn-secondary',
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        ctx.openGuide('moves', guideFocusFighter);
      },
      { onHover: hover },
    ),
    button(
      '系統設定',
      'ui-btn ui-btn-secondary',
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        ctx.openSettings();
      },
      { onHover: hover },
    ),
  ];

  if (isLan) {
    pauseActionChildren.push(
      button(
        '離開房間',
        'ui-btn ui-btn-ghost',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'back' });
          ctx.emit({ type: 'lan_leave' });
        },
        { onHover: hover, attrs: { 'data-lan-action': 'leave' } },
      ),
    );
  } else {
    pauseActionChildren.push(
      button(
        '再戰一場',
        'ui-btn ui-btn-ghost',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.emit({ type: 'rematch' });
        },
        { onHover: hover },
      ),
      button(
        '重新選角',
        'ui-btn ui-btn-ghost',
        () => {
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          ctx.emit({ type: 'reselect_fighters' });
        },
        { onHover: hover },
      ),
    );
  }

  pauseActionChildren.push(
    button(
      '返回標題',
      'ui-btn ui-btn-ghost',
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'back' });
        ctx.emit({ type: 'to_title' });
      },
      { onHover: hover },
    ),
  );

  const modeKicker = isLan
    ? roomInfo
      ? `區網・${formatBattleFormatLabel(roomInfo.format)}（${fighterCount} 參戰）`
      : '區網 BO3 實戰中'
    : 'BO3 實戰中';

  const pauseOverlay = el('div', {
    className: 'ui-pause-overlay is-hidden',
    children: [
      el('div', {
        className: 'ui-pause-card',
        children: [
          el('div', { className: 'ui-kicker', text: `${stageName}｜${modeKicker}` }),
          el('h2', { className: 'ui-pause-title', text: '遊戲暫停' }),
          pausedByNode,
          pauseInputSummary,
          el('div', {
            className: 'ui-pause-actions',
            children: pauseActionChildren,
          }),
          el('div', {
            className: 'ui-pause-hint',
            text: isLan
              ? '提示：房主暫停會同步暫停全場；加入方暫停只開啟本機選單，離開房間將中斷區網連線'
              : '提示：點擊「繼續對戰」，或按 Esc／手把 Start 即可恢復對戰',
          }),
        ],
      }),
    ],
  });

  const root = el('section', {
    className: `ui-screen ui-screen-battle${isLan ? ' is-lan' : ''}`,
    attrs: { 'data-lan-hud-layout': currentLayout },
    children: [
      letterboxTop,
      letterboxBottom,
      topStack,
      f0Dom.comboBox,
      f1Dom.comboBox,
      annBox,
      spectatorBar,
      bottomBar,
      pauseOverlay,
    ],
  });

  const applyLayoutVisibility = (layout: HudLayout): void => {
    currentLayout = layout;
    root.dataset.lanHudLayout = layout;
    const isDuel = layout === 'duel';
    const isCrowd = layout === 'crowd';
    const isSpec = layout === 'spectator';

    topBar.classList.toggle('is-crowd', isCrowd);
    topBar.classList.toggle('is-spectator', isSpec);
    f0Dom.topCluster.classList.toggle('is-hidden', isSpec);
    f1Dom.topCluster.classList.toggle('is-hidden', isSpec);
    miniBarStrip.classList.toggle('is-hidden', isDuel);

    bottomBar.classList.toggle('is-hidden', isSpec);
    bottomBar.classList.toggle('is-crowd', isCrowd);
    f1Dom.meterCluster.classList.toggle('is-hidden', isCrowd || isSpec);
    f1Dom.comboBox.classList.toggle('is-hidden', isCrowd || isSpec);
    if (isSpec) {
      f0Dom.comboBox.classList.add('is-hidden');
    }

    spectatorBar.classList.toggle('is-hidden', !isSpec);
  };

  applyLayoutVisibility(currentLayout);

  const updateInputLabels = (status: InputStatus): void => {
    const gpText = status.gamepads.length > 0 ? `・手把 ×${status.gamepads.length}` : '';
    if (isCrowdMatch) {
      setTextIfChanged(
        inputPill,
        `本機：${status.players[localSlot].label} ｜ 切換目標：Q / E 或點上方血條${gpText}`,
      );
      setTextIfChanged(
        pauseInputSummary,
        `${formatBattleFormatLabel(roomInfo?.format ?? 'ffa')}・${fighterCount} 位參戰者（${status.players[localSlot].label}）`,
      );
    } else if (isLan) {
      setTextIfChanged(
        inputPill,
        `你 (P${localSlot + 1}): ${status.players[localSlot].label} ｜ 對手 (P${remoteSlot + 1}): ${
          status.players[remoteSlot].label
        }${gpText}`,
      );
      setTextIfChanged(
        pauseInputSummary,
        `${p1Tag} ${ROSTER[data.fighters[0]].name}（${status.players[0].label}） VS ${p2Tag} ${
          ROSTER[data.fighters[1]].name
        }（${status.players[1].label}）`,
      );
    } else {
      setTextIfChanged(
        inputPill,
        `P1: ${status.players[0].label} ｜ P2: ${status.players[1].label}${gpText}`,
      );
      setTextIfChanged(
        pauseInputSummary,
        `P1 ${ROSTER[data.fighters[0]].name}（${status.players[0].label}） VS ${p2Tag} ${
          ROSTER[data.fighters[1]].name
        }（${status.players[1].label}）`,
      );
    }

    // 更新滿氣必殺提示按鍵（支援鍵盤、手把、行動觸控與區網對手）
    if (isCrowdMatch) {
      setTextIfChanged(fightersDom[0].meterReady, formatUltimateReadyLabel(status.players[localSlot]));
      setTextIfChanged(fightersDom[1].meterReady, '必殺就緒 MAX');
    } else {
      for (const slot of [0, 1] as const) {
        const info = status.players[slot];
        setTextIfChanged(fightersDom[slot].meterReady, formatUltimateReadyLabel(info));
      }
    }
  };

  const applyLanStatus = (status: LanStatus | null): void => {
    if (!isLan) return;
    if (!status) {
      setTextIfChanged(lanBadgeNode, '區網 · 連線中');
      lanWaitNode.classList.add('is-hidden');
      setTextIfChanged(lanWaitNode, '');
      setTextIfChanged(pausedByNode, '');
      resumeBtn.disabled = false;
      return;
    }

    setTextIfChanged(lanBadgeNode, formatLanBadge(status));

    const waitText = formatLanWaitText(status.wait);
    lanWaitNode.classList.toggle('is-hidden', waitText.length === 0);
    setTextIfChanged(lanWaitNode, waitText);

    const pauseView = formatRoomPausedBy(status.pausedBy, localSlot, status.room);
    pausedByNode.classList.toggle('is-hidden', pauseView.label.length === 0);
    setTextIfChanged(pausedByNode, pauseView.label);
    resumeBtn.disabled = !pauseView.canResume;
    setTextIfChanged(resumeBtn, pauseView.canResume ? '繼續對戰' : '等待房主恢復…');
  };

  updateInputLabels(ctx.getInputStatus());
  applyLanStatus(ctx.getLanStatus());

  const hudGlobalCache = createBattleHudGlobalCache();
  const annTargets = { box: annBox, headline: annHeadline, subtext: annSubtext };
  const globalTargets = {
    root,
    roundLabel,
    timerValue,
    announcement: annTargets,
  };

  const applyFighter = (
    dom: CachedFighterHud,
    snap: HudFighterSnapshot,
    wins: number,
    roundsToWin: number,
  ): void => {
    let pipsRebuilt = false;
    if (dom.pipsCount !== roundsToWin) {
      clearElement(dom.pipsRow);
      for (let i = 0; i < roundsToWin; i += 1) {
        dom.pipsRow.appendChild(el('span', { className: 'hud-win-pip' }));
      }
      dom.pipsCount = roundsToWin;
      pipsRebuilt = true;
    }
    applyFighterHudCached(dom.targets, dom.cache, snap, wins, pipsRebuilt);
  };

  const syncCrowdTargetHeader = (targetSnap: HudFighterSnapshot | null): void => {
    const nextSlot = targetSnap?.slot ?? null;
    if (nextSlot === lastTargetSlotDisplayed) return;
    lastTargetSlotDisplayed = nextSlot;
    if (!targetSnap) {
      setTextIfChanged(f1Dom.refs.controllerTag, '未鎖定');
      setTextIfChanged(f1Dom.refs.name, '無鎖定目標');
      return;
    }
    const spec = ROSTER[targetSnap.fighterId];
    f1Dom.refs.root.style.setProperty('--hud-accent', spec.visual.palette.accent);
    setTextIfChanged(f1Dom.refs.controllerTag, formatCrowdTag(targetSnap.slot));
    setTextIfChanged(f1Dom.refs.name, spec.name);
  };

  return {
    element: root,
    getLayout: () => currentLayout,
    update(hud) {
      const snap = stepHudTracker(tracker, hud, prevHpRatios);
      lastSnap = snap;

      const nextLayout = resolveHudLayout(snap.fighters.length, roomInfo, hud.camera);
      if (nextLayout !== currentLayout) {
        applyLayoutVisibility(nextLayout);
      }

      if (nextLayout === 'duel') {
        applyFighter(fightersDom[0], snap.fighters[0], snap.roundWins[0], snap.roundsToWin);
        applyFighter(fightersDom[1], snap.fighters[1], snap.roundWins[1], snap.roundsToWin);
      } else if (nextLayout === 'crowd' && roomLocalSlot !== null) {
        const localSnap = snap.fighters[roomLocalSlot] ?? snap.fighters[0];
        const localWins =
          snap.teamRoundWins && localSnap.teamId !== null
            ? snap.teamRoundWins[localSnap.teamId]
            : (snap.roundWins[localSnap.slot] ?? 0);
        applyFighter(fightersDom[0], localSnap, localWins, snap.roundsToWin);

        const targetSlot = localSnap.targetSlot;
        const targetSnap = targetSlot !== null ? (snap.fighters[targetSlot] ?? null) : null;
        syncCrowdTargetHeader(targetSnap);
        f1Dom.topCluster.classList.toggle('is-no-target', targetSnap === null);
        if (targetSnap) {
          const targetWins =
            snap.teamRoundWins && targetSnap.teamId !== null
              ? snap.teamRoundWins[targetSnap.teamId]
              : (snap.roundWins[targetSnap.slot] ?? 0);
          applyFighter(fightersDom[1], targetSnap, targetWins, snap.roundsToWin);
        }

        const miniSnaps = buildMiniBarSnapshots(snap, {
          localSlot: roomLocalSlot,
          targetSlot,
          followSlot: null,
          slotSeats: roomInfo?.slotSeats,
          teams: roomInfo?.teams,
        });
        for (let i = 0; i < miniSnaps.length && i < miniBars.length; i += 1) {
          applyMiniBarCached(miniBars[i]!.targets, miniBars[i]!.cache, miniSnaps[i]!);
        }
      } else {
        // Spectator (pure spectator or eliminated local fighter)
        const specView = resolveSpectatorBarState(hud.camera, snap.fighters, roomInfo?.slotSeats);
        applySpectatorBarCached(specDomTargets, specCache, specView);

        const miniSnaps = buildMiniBarSnapshots(snap, {
          localSlot: null,
          targetSlot: null,
          followSlot: specView.followSlot,
          slotSeats: roomInfo?.slotSeats,
          teams: roomInfo?.teams,
        });
        for (let i = 0; i < miniSnaps.length && i < miniBars.length; i += 1) {
          applyMiniBarCached(miniBars[i]!.targets, miniBars[i]!.cache, miniSnaps[i]!);
        }
      }

      const showLetterbox = snap.slowMotion || (snap.announcement?.letterbox ?? false);
      const roundText =
        snap.isFinalRound
          ? 'FINAL ROUND'
          : snap.roundsToWin === 1 && isCrowdMatch
            ? 'FREE FOR ALL'
            : `ROUND ${snap.round}`;
      applyBattleHudGlobalCached(globalTargets, hudGlobalCache, {
        roundText,
        timerText: snap.timer.text,
        timerUrgent: snap.timer.urgent,
        cinematic: showLetterbox,
        announcement: snap.announcement,
      });

      if (nextLayout === 'spectator' || roomLocalSlot === null) {
        return false;
      }
      return (snap.fighters[roomLocalSlot] ?? snap.fighters[localSlot]).meterFull;
    },
    announce(announcement) {
      tracker.announcement = createActiveAnnouncement(
        announcement,
        data.fighters,
        controllers,
        roomInfo?.slotSeats,
      );
      applyAnnouncementCached(annTargets, hudGlobalCache, {
        headline: tracker.announcement.headline,
        subtext: tracker.announcement.subtext,
        tone: tracker.announcement.tone,
        opacity: 1,
      });
    },
    setPaused(paused) {
      pauseOverlay.classList.toggle('is-hidden', !paused);
    },
    syncInputStatus(status) {
      updateInputLabels(status);
    },
    syncLanStatus(status) {
      applyLanStatus(status);
    },
  };
}
