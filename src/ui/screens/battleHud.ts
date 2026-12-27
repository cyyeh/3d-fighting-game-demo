/**
 * BO3 實戰 HUD、宣告覆層與暫停選單。
 * 效能原則：DOM 節點於進入 battle 畫面時一次性建立快取，updateHud 每幀僅做最小屬性／文字更新。
 * 鍵盤原則：本畫面嚴禁監聽 Escape 或戰鬥鍵位（一律由 game 層處理）。
 */

import { ROSTER } from '../../data/roster';
import { STAGES } from '../../data/stages';
import type { Announcement, HudModel, InputStatus, UiIntent } from '../../game/contracts';
import {
  STATUS_EFFECT_KINDS,
  type AIDifficulty,
  type FighterId,
  type GameMode,
  type PlayerSlot,
  type StatusEffectKind,
} from '../../types/combat';
import { button, clearElement, el, setTextIfChanged } from '../dom';
import { formatUltimateReadyLabel, STATUS_META } from '../format';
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
}

export interface BattleHudHandle {
  readonly element: HTMLElement;
  /** 更新 HUD 並回傳 P1 是否滿氣（供行動觸控必殺鍵高亮提示）。 */
  update(hud: HudModel): boolean;
  announce(announcement: Announcement): void;
  setPaused(paused: boolean): void;
  syncInputStatus(status: InputStatus): void;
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
  pipsCount: number;
}

function createFighterHudDom(
  slot: PlayerSlot,
  fighterId: FighterId,
  controllerLabel: string,
): {
  readonly topCluster: HTMLElement;
  readonly meterCluster: HTMLElement;
  readonly comboBox: HTMLElement;
  readonly refs: CachedFighterHud;
} {
  const spec = ROSTER[fighterId];
  const side = slot === 0 ? 'is-left' : 'is-right';

  const name = el('span', { className: 'hud-fighter-name', text: spec.name });
  const controllerTag = el('span', {
    className: `hud-controller-tag is-p${slot + 1}`,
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
      children: [el('span', { text: meta.label }), timeNode],
    });
    statusPills[kind] = { root: pillRoot, timeNode };
    statusRow.appendChild(pillRoot);
  }

  const topCluster = el('div', {
    className: `hud-fighter-cluster ${side}`,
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
    className: `hud-meter-cluster ${side}`,
    children: [
      el('div', {
        className: 'hud-meter-head',
        children: [
          el('span', { className: 'hud-meter-title', text: `${slot === 0 ? 'P1' : controllerLabel} 氣量` }),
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
  },
): BattleHudHandle {
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });
  const tracker = createHudTracker();
  const prevHpRatios: [number, number] = [1, 1];
  const controllers: readonly ['human' | 'ai', 'human' | 'ai'] = [
    'human',
    data.mode === 'pve' ? 'ai' : 'human',
  ];

  const p2Tag =
    data.mode === 'pve'
      ? data.aiDifficulty === 'advanced'
        ? 'CPU 進階'
        : 'CPU 基礎'
      : 'P2';

  const f0Dom = createFighterHudDom(0, data.fighters[0], 'P1');
  const f1Dom = createFighterHudDom(1, data.fighters[1], p2Tag);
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
      event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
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
  const pauseOverlay = el('div', {
    className: 'ui-pause-overlay is-hidden',
    children: [
      el('div', {
        className: 'ui-pause-card',
        children: [
          el('div', { className: 'ui-kicker', text: `${stageName}｜BO3 實戰中` }),
          el('h2', { className: 'ui-pause-title', text: '遊戲暫停' }),
          pauseInputSummary,
          el('div', {
            className: 'ui-pause-actions',
            children: [
              button('繼續對戰', 'ui-btn ui-btn-primary', () => {
                ctx.emit({ type: 'ui_sound', cue: 'resume' });
                ctx.emit({ type: 'resume' });
              }, { onHover: hover }),
              button('操作教學與出招表', 'ui-btn ui-btn-secondary', () => {
                ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                ctx.openGuide('moves', data.fighters[0]);
              }, { onHover: hover }),
              button('系統設定', 'ui-btn ui-btn-secondary', () => {
                ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                ctx.openSettings();
              }, { onHover: hover }),
              button('再戰一場', 'ui-btn ui-btn-ghost', () => {
                ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                ctx.emit({ type: 'rematch' });
              }, { onHover: hover }),
              button('重新選角', 'ui-btn ui-btn-ghost', () => {
                ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                ctx.emit({ type: 'reselect_fighters' });
              }, { onHover: hover }),
              button('返回標題', 'ui-btn ui-btn-ghost', () => {
                ctx.emit({ type: 'ui_sound', cue: 'back' });
                ctx.emit({ type: 'to_title' });
              }, { onHover: hover }),
            ],
          }),
          el('div', {
            className: 'ui-pause-hint',
            text: '提示：點擊「繼續對戰」，或按 Esc／手把 Start 即可恢復對戰',
          }),
        ],
      }),
    ],
  });

  const root = el('section', {
    className: 'ui-screen ui-screen-battle',
    children: [
      letterboxTop,
      letterboxBottom,
      topBar,
      f0Dom.comboBox,
      f1Dom.comboBox,
      annBox,
      bottomBar,
      pauseOverlay,
    ],
  });

  const updateInputLabels = (status: InputStatus): void => {
    const gpText =
      status.gamepads.length > 0 ? `・手把 ×${status.gamepads.length}` : '';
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

    // 更新滿氣必殺提示按鍵（支援鍵盤、手把與行動觸控）
    for (const slot of [0, 1] as const) {
      const info = status.players[slot];
      setTextIfChanged(fightersDom[slot].meterReady, formatUltimateReadyLabel(info));
    }
  };

  updateInputLabels(ctx.getInputStatus());

  const applyFighter = (
    dom: CachedFighterHud,
    snap: HudFighterSnapshot,
    wins: number,
    roundsToWin: number,
  ): void => {
    setTextIfChanged(dom.hpValue, `${snap.hp} / ${snap.maxHp}`);
    dom.hpFill.style.width = `${snap.hpPct.toFixed(2)}%`;
    dom.hpTrail.style.width = `${snap.trailPct.toFixed(2)}%`;
    dom.hpFill.classList.toggle('is-low', snap.lowHp);

    dom.guardFill.style.width = `${snap.guardPct.toFixed(2)}%`;
    dom.guardFill.classList.toggle('is-low', snap.lowGuard);
    dom.guardAlert.classList.toggle('is-hidden', !snap.guardBroken);

    setTextIfChanged(dom.mechName, snap.mechanicName);
    dom.mechFill.style.width = `${snap.mechanicPct.toFixed(2)}%`;
    dom.mechFill.classList.toggle('is-active', snap.mechanicActive);
    const mechText = snap.mechanicCooldownText
      ? `冷卻 ${snap.mechanicCooldownText}`
      : snap.mechanicActive
        ? '強化啟動'
        : `${Math.round(snap.mechanicPct)}%`;
    setTextIfChanged(dom.mechState, mechText);

    // BO3 勝場燈
    if (dom.pipsCount !== roundsToWin) {
      clearElement(dom.pipsRow);
      for (let i = 0; i < roundsToWin; i += 1) {
        dom.pipsRow.appendChild(el('span', { className: 'hud-win-pip' }));
      }
      dom.pipsCount = roundsToWin;
    }
    const pipNodes = dom.pipsRow.children;
    for (let i = 0; i < pipNodes.length; i += 1) {
      pipNodes[i]?.classList.toggle('is-won', i < wins);
    }

    // 狀態圖示（就地切換預先快取節點，戰鬥中零 DOM 重建）
    dom.invulnPill.classList.toggle('is-hidden', !snap.invulnerable);
    for (const kind of STATUS_EFFECT_KINDS) {
      const pill = dom.statusPills[kind];
      const active = snap.statuses.find((s) => s.kind === kind);
      if (active) {
        pill.root.classList.remove('is-hidden');
        setTextIfChanged(pill.timeNode, active.remainingText);
      } else {
        pill.root.classList.add('is-hidden');
      }
    }

    // 氣條
    dom.meterFill.style.width = `${snap.meterPct.toFixed(2)}%`;
    dom.meterFill.classList.toggle('is-full', snap.meterFull);
    dom.meterReady.classList.toggle('is-hidden', !snap.meterFull);
    setTextIfChanged(dom.meterValue, `${Math.round(snap.meterPct)}%`);

    // 連段計數
    if (snap.combo.visible) {
      dom.comboBox.classList.remove('is-hidden');
      dom.comboBox.style.opacity = snap.combo.opacity.toFixed(2);
      setTextIfChanged(dom.comboCount, `${snap.combo.hits} HITS`);
      setTextIfChanged(dom.comboDamage, `${snap.combo.damage} DMG`);
    } else {
      dom.comboBox.classList.add('is-hidden');
    }
  };

  return {
    element: root,
    update(hud) {
      const snap = stepHudTracker(tracker, hud, prevHpRatios);
      setTextIfChanged(
        roundLabel,
        snap.isFinalRound ? 'FINAL ROUND' : `ROUND ${snap.round}`,
      );
      setTextIfChanged(timerValue, snap.timer.text);
      timerValue.classList.toggle('is-urgent', snap.timer.urgent);

      applyFighter(fightersDom[0], snap.fighters[0], snap.roundWins[0], snap.roundsToWin);
      applyFighter(fightersDom[1], snap.fighters[1], snap.roundWins[1], snap.roundsToWin);

      const showLetterbox = snap.slowMotion || (snap.announcement?.letterbox ?? false);
      root.classList.toggle('is-cinematic', showLetterbox);

      if (snap.announcement) {
        annBox.classList.remove('is-hidden');
        annBox.dataset.tone = snap.announcement.tone;
        annBox.style.opacity = snap.announcement.opacity.toFixed(2);
        setTextIfChanged(annHeadline, snap.announcement.headline);
        setTextIfChanged(annSubtext, snap.announcement.subtext);
      } else {
        annBox.classList.add('is-hidden');
      }
      return snap.fighters[0].meterFull;
    },
    announce(announcement) {
      tracker.announcement = createActiveAnnouncement(announcement, data.fighters, controllers);
      annBox.classList.remove('is-hidden');
      annBox.dataset.tone = tracker.announcement.tone;
      annBox.style.opacity = '1';
      setTextIfChanged(annHeadline, tracker.announcement.headline);
      setTextIfChanged(annSubtext, tracker.announcement.subtext);
    },
    setPaused(paused) {
      pauseOverlay.classList.toggle('is-hidden', !paused);
    },
    syncInputStatus(status) {
      updateInputLabels(status);
    },
  };
}
