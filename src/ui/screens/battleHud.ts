/**
 * BO3 實戰 HUD、宣告覆層、區網狀態／等待提示與暫停選單。
 * 效能原則：DOM 節點於進入 battle 畫面時一次性建立快取，updateHud 每幀僅做最小屬性／文字更新。
 * 鍵盤原則：本畫面嚴禁監聽 Escape 或戰鬥鍵位（一律由 game 層處理）。
 * localSlot 原則：update() 回傳 snap.fighters[localSlot].meterFull，確保 LAN P2 行動觸控滿氣必殺鍵發光。
 */

import { ROSTER } from '../../data/roster';
import { STAGES } from '../../data/stages';
import type { Announcement, HudModel, InputStatus, LanStatus, UiIntent } from '../../game/contracts';
import {
  STATUS_EFFECT_KINDS,
  type AIDifficulty,
  type FighterId,
  type GameMode,
  type PlayerSlot,
  type StatusEffectKind,
} from '../../types/combat';
import { button, clearElement, el, setTextIfChanged } from '../dom';
import {
  applyAnnouncementCached,
  applyBattleHudGlobalCached,
  applyFighterHudCached,
  createBattleHudGlobalCache,
  createFighterHudWriteCache,
  type FighterHudDomTargets,
  type FighterHudWriteCache,
} from '../domCache';
import { formatUltimateReadyLabel, STATUS_META } from '../format';
import {
  formatBattleSlotTag,
  formatLanBadge,
  formatLanPausedBy,
  formatLanWaitText,
} from '../lanModel';
import type { GuideTabId } from '../modals';
import {
  createActiveAnnouncement,
  createHudTracker,
  stepHudTracker,
  type HudFighterSnapshot,
} from '../hudModel';

export interface BattleHudContext {
  emit(intent: UiIntent): void;
  openSettings(): void;
  openGuide(tab?: GuideTabId, fighter?: FighterId): void;
  getInputStatus(): InputStatus;
  getLanStatus(): LanStatus | null;
}

export interface BattleHudHandle {
  readonly element: HTMLElement;
  /** 更新 HUD 並回傳本機欄位（localSlot）是否滿氣（供行動觸控必殺鍵高亮提示）。 */
  update(hud: HudModel): boolean;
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

function createFighterHudDom(
  slot: PlayerSlot,
  fighterId: FighterId,
  controllerLabel: string,
  meterTitle: string,
  isLocal: boolean,
): {
  readonly topCluster: HTMLElement;
  readonly meterCluster: HTMLElement;
  readonly comboBox: HTMLElement;
  readonly refs: CachedFighterHud;
} {
  const spec = ROSTER[fighterId];
  const side = slot === 0 ? 'is-left' : 'is-right';
  const localClass = isLocal ? ' is-local' : '';

  const name = el('span', { className: 'hud-fighter-name', text: spec.name });
  const controllerTag = el('span', {
    className: `hud-controller-tag is-p${slot + 1}${localClass}`,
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
  for (const kind of STATUS_EFFECT_KINDS) {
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
    attrs: { style: `--hud-accent: ${spec.visual.palette.accent}` },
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
    readonly fighters: readonly [FighterId, FighterId];
    readonly stageId: string;
    readonly localSlot: PlayerSlot;
  },
): BattleHudHandle {
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });
  const tracker = createHudTracker();
  const prevHpRatios: [number, number] = [1, 1];
  const isLan = data.mode === 'pvp';
  const localSlot: PlayerSlot = data.localSlot;
  const remoteSlot: PlayerSlot = localSlot === 0 ? 1 : 0;

  const controllers: readonly ['human' | 'ai', 'human' | 'ai'] = [
    'human',
    data.mode === 'pve' ? 'ai' : 'human',
  ];

  const p1Tag = formatBattleSlotTag(0, data.mode, data.aiDifficulty, localSlot);
  const p2Tag = formatBattleSlotTag(1, data.mode, data.aiDifficulty, localSlot);

  const f0Dom = createFighterHudDom(
    0,
    data.fighters[0],
    p1Tag,
    `${p1Tag} 氣量`,
    isLan ? localSlot === 0 : true,
  );
  const f1Dom = createFighterHudDom(
    1,
    data.fighters[1],
    p2Tag,
    `${p2Tag} 氣量`,
    isLan ? localSlot === 1 : false,
  );
  const fightersDom: readonly [CachedFighterHud, CachedFighterHud] = [f0Dom.refs, f1Dom.refs];

  // Center timer + pause button directly underneath (zero overlap with P1/P2 names)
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
      attrs: { title: '暫停對戰' },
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
    children: [topBar, lanStrip],
  });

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

  const pauseActionChildren: HTMLElement[] = [
    resumeBtn,
    button(
      '操作教學與出招表',
      'ui-btn ui-btn-secondary',
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        ctx.openGuide('moves', data.fighters[localSlot]);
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

  const pauseOverlay = el('div', {
    className: 'ui-pause-overlay is-hidden',
    children: [
      el('div', {
        className: 'ui-pause-card',
        children: [
          el('div', {
            className: 'ui-kicker',
            text: `${stageName}｜${isLan ? '區網 BO3 實戰中' : 'BO3 實戰中'}`,
          }),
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
              ? '提示：只有暫停的一方能恢復對戰；離開房間將立即中斷區網連線'
              : '提示：點擊「繼續對戰」，或按 Esc／手把 Start 即可恢復對戰',
          }),
        ],
      }),
    ],
  });

  const root = el('section', {
    className: `ui-screen ui-screen-battle${isLan ? ' is-lan' : ''}`,
    children: [
      letterboxTop,
      letterboxBottom,
      topStack,
      f0Dom.comboBox,
      f1Dom.comboBox,
      annBox,
      bottomBar,
      pauseOverlay,
    ],
  });

  const updateInputLabels = (status: InputStatus): void => {
    const gpText = status.gamepads.length > 0 ? `・手把 ×${status.gamepads.length}` : '';
    if (isLan) {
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
    for (const slot of [0, 1] as const) {
      const info = status.players[slot];
      setTextIfChanged(fightersDom[slot].meterReady, formatUltimateReadyLabel(info));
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

    const pauseView = formatLanPausedBy(status.pausedBy, localSlot);
    pausedByNode.classList.toggle('is-hidden', pauseView.label.length === 0);
    setTextIfChanged(pausedByNode, pauseView.label);
    resumeBtn.disabled = !pauseView.canResume;
    setTextIfChanged(resumeBtn, pauseView.canResume ? '繼續對戰' : '等待對手恢復…');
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

  return {
    element: root,
    update(hud) {
      const snap = stepHudTracker(tracker, hud, prevHpRatios);
      applyFighter(fightersDom[0], snap.fighters[0], snap.roundWins[0], snap.roundsToWin);
      applyFighter(fightersDom[1], snap.fighters[1], snap.roundWins[1], snap.roundsToWin);

      const showLetterbox = snap.slowMotion || (snap.announcement?.letterbox ?? false);
      applyBattleHudGlobalCached(globalTargets, hudGlobalCache, {
        roundText: snap.isFinalRound ? 'FINAL ROUND' : `ROUND ${snap.round}`,
        timerText: snap.timer.text,
        timerUrgent: snap.timer.urgent,
        cinematic: showLetterbox,
        announcement: snap.announcement,
      });
      return snap.fighters[localSlot].meterFull;
    },
    announce(announcement) {
      tracker.announcement = createActiveAnnouncement(announcement, data.fighters, controllers);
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
