import { describe, expect, it } from 'vitest';
import { STATUS_EFFECT_KINDS, type StatusEffectKind } from '../../src/types/combat';
import { INPUT_BUTTONS, type InputButton, type TouchControlsSnapshot } from '../../src/types/input';
import {
  applyAnnouncementCached,
  applyBattleHudGlobalCached,
  applyFighterHudCached,
  applyMiniBarCached,
  applySpectatorBarCached,
  applyTouchOverlayCached,
  createBattleHudGlobalCache,
  createFighterHudWriteCache,
  createMiniBarWriteCache,
  createSpectatorBarWriteCache,
  createTouchOverlayWriteCache,
  resetStickVisualCached,
  setStickBasePositionCached,
  STICK_IDLE_TRANSFORM,
  type FighterHudDomTargets,
  type MiniBarDomTargets,
  type SpectatorBarDomTargets,
  type StatusPillDomLike,
  type TouchButtonNodeLike,
  type TouchOverlayDomTargets,
} from '../../src/ui/domCache';
import type { HudFighterSnapshot, HudMiniBarSnapshot, SpectatorBarView } from '../../src/ui/hudModel';

function createTrackedNode() {
  let text: string | null = '';
  const classes = new Set<string>();
  const styleState = { width: '', opacity: '', left: '', top: '', transform: '' };
  const datasetState: Record<string, string | undefined> = {};
  const attrs = new Map<string, string>();
  const counts = {
    text: 0,
    width: 0,
    opacity: 0,
    left: 0,
    top: 0,
    transform: 0,
    classToggle: 0,
    dataset: 0,
    attr: 0,
  };

  const style = {
    get width() {
      return styleState.width;
    },
    set width(v: string) {
      counts.width += 1;
      styleState.width = v;
    },
    get opacity() {
      return styleState.opacity;
    },
    set opacity(v: string) {
      counts.opacity += 1;
      styleState.opacity = v;
    },
    get left() {
      return styleState.left;
    },
    set left(v: string) {
      counts.left += 1;
      styleState.left = v;
    },
    get top() {
      return styleState.top;
    },
    set top(v: string) {
      counts.top += 1;
      styleState.top = v;
    },
    get transform() {
      return styleState.transform;
    },
    set transform(v: string) {
      counts.transform += 1;
      styleState.transform = v;
    },
  };

  const dataset = new Proxy(datasetState, {
    set(target, prop, value) {
      counts.dataset += 1;
      target[String(prop)] = value;
      return true;
    },
  });

  const node = {
    get textContent() {
      return text;
    },
    set textContent(v: string | null) {
      counts.text += 1;
      text = v;
    },
    style,
    dataset,
    classList: {
      toggle(token: string, force?: boolean) {
        counts.classToggle += 1;
        const next = force ?? !classes.has(token);
        if (next) classes.add(token);
        else classes.delete(token);
        return next;
      },
    },
    setAttribute(name: string, value: string) {
      counts.attr += 1;
      attrs.set(name, value);
    },
  };

  const totalWrites = () =>
    counts.text +
    counts.width +
    counts.opacity +
    counts.left +
    counts.top +
    counts.transform +
    counts.classToggle +
    counts.dataset +
    counts.attr;

  const resetCounts = () => {
    counts.text = 0;
    counts.width = 0;
    counts.opacity = 0;
    counts.left = 0;
    counts.top = 0;
    counts.transform = 0;
    counts.classToggle = 0;
    counts.dataset = 0;
    counts.attr = 0;
  };

  return { node, classes, styleState, datasetState, attrs, counts, totalWrites, resetCounts };
}

function makeFighterSnapshot(overrides?: Partial<HudFighterSnapshot>): HudFighterSnapshot {
  return {
    slot: 0,
    fighterId: 'chef',
    name: '中華主廚',
    title: '烈火鐵鍋大師',
    hp: 1000,
    maxHp: 1000,
    hpPct: 100,
    trailPct: 100,
    lowHp: false,
    meter: 25,
    maxMeter: 100,
    meterPct: 25,
    meterFull: false,
    guard: 100,
    maxGuard: 100,
    guardPct: 100,
    lowGuard: false,
    guardBroken: false,
    mechanicName: '火候',
    mechanicPct: 40,
    mechanicActive: false,
    mechanicCooldownText: null,
    invulnerable: false,
    statuses: [],
    combo: { hits: 0, damage: 0, visible: false, opacity: 0, holdSeconds: 0 },
    teamId: null,
    targetSlot: 1,
    eliminated: false,
    eliminationReason: null,
    placement: null,
    ...overrides,
  };
}

function makeTouchSnapshot(overrides?: {
  enabled?: boolean;
  stick?: { active: boolean; x: number; y: number };
  held?: Partial<Record<InputButton, boolean>>;
}): TouchControlsSnapshot {
  const held = {} as Record<InputButton, boolean>;
  for (const btn of INPUT_BUTTONS) {
    held[btn] = overrides?.held?.[btn] === true;
  }
  return {
    enabled: overrides?.enabled ?? true,
    stick: overrides?.stick ?? { active: false, x: 0, y: 0 },
    held,
  };
}

describe('ui/domCache — battleHud write caching', () => {
  it('writes fighter HUD DOM only when values actually change', () => {
    const hpValue = createTrackedNode();
    const hpFill = createTrackedNode();
    const hpTrail = createTrackedNode();
    const guardFill = createTrackedNode();
    const guardAlert = createTrackedNode();
    const mechName = createTrackedNode();
    const mechFill = createTrackedNode();
    const mechState = createTrackedNode();
    const invulnPill = createTrackedNode();
    const meterFill = createTrackedNode();
    const meterValue = createTrackedNode();
    const meterReady = createTrackedNode();
    const comboBox = createTrackedNode();
    const comboCount = createTrackedNode();
    const comboDamage = createTrackedNode();
    const pips = [createTrackedNode(), createTrackedNode()];

    const statusPills = {} as Record<StatusEffectKind, StatusPillDomLike>;
    const trackedStatuses: ReturnType<typeof createTrackedNode>[] = [];
    for (const kind of STATUS_EFFECT_KINDS) {
      const root = createTrackedNode();
      const timeNode = createTrackedNode();
      trackedStatuses.push(root, timeNode);
      statusPills[kind] = { root: root.node, timeNode: timeNode.node };
    }

    const allTracked = [
      hpValue,
      hpFill,
      hpTrail,
      guardFill,
      guardAlert,
      mechName,
      mechFill,
      mechState,
      invulnPill,
      meterFill,
      meterValue,
      meterReady,
      comboBox,
      comboCount,
      comboDamage,
      ...pips,
      ...trackedStatuses,
    ];
    const sumWrites = () => allTracked.reduce((acc, item) => acc + item.totalWrites(), 0);
    const resetAll = () => allTracked.forEach((item) => item.resetCounts());

    const dom: FighterHudDomTargets = {
      hpValue: hpValue.node,
      hpFill: hpFill.node,
      hpTrail: hpTrail.node,
      guardFill: guardFill.node,
      guardAlert: guardAlert.node,
      mechName: mechName.node,
      mechFill: mechFill.node,
      mechState: mechState.node,
      invulnPill: invulnPill.node,
      statusPills,
      meterFill: meterFill.node,
      meterValue: meterValue.node,
      meterReady: meterReady.node,
      comboBox: comboBox.node,
      comboCount: comboCount.node,
      comboDamage: comboDamage.node,
      getPipNodes: () => pips.map((p) => p.node),
    };

    const cache = createFighterHudWriteCache();
    const snap = makeFighterSnapshot();

    // Frame 1: initial sync populates DOM
    applyFighterHudCached(dom, cache, snap, 0, true);
    expect(sumWrites()).toBeGreaterThan(0);
    expect(hpFill.styleState.width).toBe('100.00%');
    expect(meterFill.styleState.width).toBe('25.00%');
    expect(pips[0]!.classes.has('is-won')).toBe(false);

    // Frame 2: identical snapshot must cause ZERO DOM writes
    resetAll();
    applyFighterHudCached(dom, cache, snap, 0, false);
    expect(sumWrites()).toBe(0);

    // Frame 3: only HP & trail change -> only HP nodes write
    resetAll();
    const damaged = makeFighterSnapshot({ hp: 780, hpPct: 78, trailPct: 92 });
    applyFighterHudCached(dom, cache, damaged, 0, false);
    expect(hpValue.counts.text).toBe(1);
    expect(hpFill.counts.width).toBe(1);
    expect(hpTrail.counts.width).toBe(1);
    expect(guardFill.totalWrites()).toBe(0);
    expect(mechFill.totalWrites()).toBe(0);
    expect(meterFill.totalWrites()).toBe(0);
    expect(pips[0]!.totalWrites()).toBe(0);
    expect(sumWrites()).toBe(3);

    // Frame 4: combo appears + burn status + win pip increments
    resetAll();
    const comboSnap = makeFighterSnapshot({
      hp: 780,
      hpPct: 78,
      trailPct: 92,
      statuses: [
        { kind: 'burn_slow', label: '灼傷', short: '灼', tone: 'burn', ratio: 0.8, remainingText: '2.4s' },
      ],
      combo: { hits: 4, damage: 220, visible: true, opacity: 1, holdSeconds: 1.2 },
    });
    applyFighterHudCached(dom, cache, comboSnap, 1, false);
    expect(comboBox.classes.has('is-hidden')).toBe(false);
    expect(comboBox.styleState.opacity).toBe('1.00');
    expect(pips[0]!.classes.has('is-won')).toBe(true);
    expect(pips[1]!.classes.has('is-won')).toBe(false);

    // Frame 5: repeat identical combo/status frame -> ZERO DOM writes
    resetAll();
    applyFighterHudCached(dom, cache, comboSnap, 1, false);
    expect(sumWrites()).toBe(0);

    // Frame 6: switch to chill_slow & fortify statuses -> only changed status pills write
    resetAll();
    const expansionStatusSnap = makeFighterSnapshot({
      hp: 780,
      hpPct: 78,
      trailPct: 92,
      statuses: [
        { kind: 'chill_slow', label: '低溫緩速', short: '緩速', tone: 'chill', ratio: 0.75, remainingText: '0.8s' },
        { kind: 'fortify', label: '防禦強化', short: '減傷', tone: 'fortify', ratio: 0.9, remainingText: '4.5s' },
      ],
      combo: { hits: 4, damage: 220, visible: true, opacity: 1, holdSeconds: 1.2 },
    });
    applyFighterHudCached(dom, cache, expansionStatusSnap, 1, false);
    expect(sumWrites()).toBeGreaterThan(0);

    // Frame 7: steady chill_slow & fortify frame -> ZERO DOM writes
    resetAll();
    applyFighterHudCached(dom, cache, expansionStatusSnap, 1, false);
    expect(sumWrites()).toBe(0);
  });

  it('caches global HUD timer, cinematic letterbox and announcement dataset/opacity writes', () => {
    const root = createTrackedNode();
    const roundLabel = createTrackedNode();
    const timerValue = createTrackedNode();
    const annBox = createTrackedNode();
    const annHeadline = createTrackedNode();
    const annSubtext = createTrackedNode();
    const all = [root, roundLabel, timerValue, annBox, annHeadline, annSubtext];
    const sum = () => all.reduce((acc, n) => acc + n.totalWrites(), 0);
    const reset = () => all.forEach((n) => n.resetCounts());

    const cache = createBattleHudGlobalCache();
    const dom = {
      root: root.node,
      roundLabel: roundLabel.node,
      timerValue: timerValue.node,
      announcement: { box: annBox.node, headline: annHeadline.node, subtext: annSubtext.node },
    };

    const payload = {
      roundText: 'ROUND 1',
      timerText: '59',
      timerUrgent: false,
      cinematic: false,
      announcement: { tone: 'fight' as const, opacity: 1, headline: 'FIGHT!', subtext: '戰鬥開始' },
    };

    applyBattleHudGlobalCached(dom, cache, payload);
    expect(annBox.datasetState.tone).toBe('fight');
    expect(annBox.styleState.opacity).toBe('1.00');
    expect(sum()).toBeGreaterThan(0);

    // Identical next frame: zero writes
    reset();
    applyBattleHudGlobalCached(dom, cache, payload);
    expect(sum()).toBe(0);

    // Announcement opacity fades: only annBox.style.opacity writes
    reset();
    applyBattleHudGlobalCached(dom, cache, {
      ...payload,
      announcement: { ...payload.announcement, opacity: 0.65 },
    });
    expect(annBox.counts.opacity).toBe(1);
    expect(annBox.counts.dataset).toBe(0);
    expect(sum()).toBe(1);

    // Direct announce() keeps cache synchronized
    reset();
    applyAnnouncementCached(dom.announcement, cache, {
      tone: 'ko',
      opacity: 1,
      headline: 'K.O.!',
      subtext: 'P1 獲勝',
    });
    expect(annBox.datasetState.tone).toBe('ko');
    reset();
    applyAnnouncementCached(dom.announcement, cache, {
      tone: 'ko',
      opacity: 1,
      headline: 'K.O.!',
      subtext: 'P1 獲勝',
    });
    expect(sum()).toBe(0);
  });
});

describe('ui/domCache — touchControls write caching', () => {
  it('skips DOM and aria-pressed writes on steady frames and updates only changed controls', () => {
    const stickBase = createTrackedNode();
    const stickKnob = createTrackedNode();
    const buttons = new Map<InputButton, ReturnType<typeof createTrackedNode>>();
    const buttonTargets = new Map<InputButton, TouchButtonNodeLike>();
    for (const btn of INPUT_BUTTONS) {
      const tracked = createTrackedNode();
      buttons.set(btn, tracked);
      buttonTargets.set(btn, tracked.node);
    }

    const all = [stickBase, stickKnob, ...buttons.values()];
    const sum = () => all.reduce((acc, n) => acc + n.totalWrites(), 0);
    const reset = () => all.forEach((n) => n.resetCounts());

    const dom: TouchOverlayDomTargets = {
      stickBase: stickBase.node,
      stickKnob: stickKnob.node,
      buttons: buttonTargets,
    };
    const cache = createTouchOverlayWriteCache();

    // Idle enabled frame matches initial DOM -> ZERO writes
    applyTouchOverlayCached(dom, cache, makeTouchSnapshot(), false, 36);
    expect(sum()).toBe(0);

    // Activate stick + hold light attack + full meter
    const activeSnap = makeTouchSnapshot({
      stick: { active: true, x: 0.5, y: 0 },
      held: { light: true },
    });
    applyTouchOverlayCached(dom, cache, activeSnap, true, 36);
    expect(stickBase.classes.has('is-active')).toBe(true);
    expect(stickKnob.styleState.transform).toBe('translate3d(18.0px, 0.0px, 0)');
    expect(buttons.get('light')!.classes.has('is-held')).toBe(true);
    expect(buttons.get('light')!.attrs.get('aria-pressed')).toBe('true');
    expect(buttons.get('ultimate')!.classes.has('is-ready')).toBe(true);
    expect(buttons.get('heavy')!.totalWrites()).toBe(0);

    // Repeat identical active frame (even with sub-0.05px stick jitter) -> ZERO writes
    reset();
    const jitterSnap = makeTouchSnapshot({
      stick: { active: true, x: 0.5002, y: 0 },
      held: { light: true },
    });
    applyTouchOverlayCached(dom, cache, jitterSnap, true, 36);
    expect(sum()).toBe(0);

    // Press heavy while keeping light & stick unchanged -> only heavy writes (class + aria-pressed)
    reset();
    applyTouchOverlayCached(
      dom,
      cache,
      makeTouchSnapshot({
        stick: { active: true, x: 0.5, y: 0 },
        held: { light: true, heavy: true },
      }),
      true,
      36,
    );
    expect(buttons.get('heavy')!.counts.classToggle).toBe(1);
    expect(buttons.get('heavy')!.counts.attr).toBe(1);
    expect(buttons.get('light')!.totalWrites()).toBe(0);
    expect(stickKnob.totalWrites()).toBe(0);
    expect(sum()).toBe(2);

    // Position stick base dynamically -> caches left/top strings
    reset();
    setStickBasePositionCached(stickBase.node, cache, '64.5px', '72.0px');
    expect(stickBase.counts.left).toBe(1);
    expect(stickBase.counts.top).toBe(1);
    reset();
    setStickBasePositionCached(stickBase.node, cache, '64.5px', '72.0px');
    expect(stickBase.totalWrites()).toBe(0);

    // Reset stick & disable overlay -> clears active stick and held buttons once, then steady
    reset();
    applyTouchOverlayCached(dom, cache, makeTouchSnapshot({ enabled: false }), false, 36);
    expect(stickBase.classes.has('is-active')).toBe(false);
    expect(stickBase.styleState.left).toBe('');
    expect(stickBase.styleState.top).toBe('');
    expect(stickKnob.styleState.transform).toBe(STICK_IDLE_TRANSFORM);
    expect(buttons.get('light')!.attrs.get('aria-pressed')).toBe('false');
    expect(buttons.get('heavy')!.attrs.get('aria-pressed')).toBe('false');
    expect(buttons.get('ultimate')!.classes.has('is-ready')).toBe(false);

    reset();
    applyTouchOverlayCached(dom, cache, null, false, 36);
    resetStickVisualCached(dom, cache);
    expect(sum()).toBe(0);
  });
});

describe('ui/domCache — 3–8P mini-bar and spectator bar write caching', () => {
  it('caches mini-bar HP/state/target/meterFull writes and skips steady frames', () => {
    const rootTracked = createTrackedNode();
    let disabled = false;
    let disabledWrites = 0;
    const rootNode = {
      ...rootTracked.node,
      get disabled() {
        return disabled;
      },
      set disabled(v: boolean) {
        disabledWrites += 1;
        disabled = v;
      },
    };
    const hpFill = createTrackedNode();
    const hpText = createTrackedNode();
    const stateBadge = createTrackedNode();
    const meterDot = createTrackedNode();
    const all = [rootTracked, hpFill, hpText, stateBadge, meterDot];
    const sum = () => all.reduce((acc, n) => acc + n.totalWrites(), 0) + disabledWrites;
    const reset = () => {
      all.forEach((n) => n.resetCounts());
      disabledWrites = 0;
    };

    const dom: MiniBarDomTargets = {
      root: rootNode,
      hpFill: hpFill.node,
      hpText: hpText.node,
      stateBadge: stateBadge.node,
      meterDot: meterDot.node,
    };
    const cache = createMiniBarWriteCache();

    const snap: HudMiniBarSnapshot = {
      slot: 2,
      seat: 2,
      fighterId: 'police',
      name: '鎮暴警員',
      tag: '席 2',
      hp: 800,
      maxHp: 1000,
      hpPct: 80,
      meterFull: false,
      state: 'alive',
      team: 'b',
      color: '#3b82e8',
      isLocal: false,
      isTarget: true,
      isFollowed: false,
      clickableTarget: true,
    };

    applyMiniBarCached(dom, cache, snap);
    expect(rootTracked.datasetState.state).toBe('alive');
    expect(rootTracked.datasetState.target).toBe('true');
    expect(rootTracked.datasetState.team).toBe('b');
    expect(rootTracked.datasetState.meterFull).toBe('false');
    expect(disabled).toBe(false);
    expect(sum()).toBeGreaterThan(0);

    // Steady frame: ZERO DOM writes
    reset();
    applyMiniBarCached(dom, cache, snap);
    expect(sum()).toBe(0);

    // Disconnect elimination: updates state, disables button, sets HP 0
    reset();
    applyMiniBarCached(dom, cache, {
      ...snap,
      hp: 0,
      hpPct: 0,
      state: 'disconnect',
      isTarget: false,
      clickableTarget: false,
    });
    expect(rootTracked.datasetState.state).toBe('disconnect');
    expect(rootTracked.datasetState.target).toBe('false');
    expect(stateBadge.node.textContent).toBe('斷線');
    expect(disabled).toBe(true);
    expect(sum()).toBeGreaterThan(0);

    reset();
    applyMiniBarCached(dom, cache, {
      ...snap,
      hp: 0,
      hpPct: 0,
      state: 'disconnect',
      isTarget: false,
      clickableTarget: false,
    });
    expect(sum()).toBe(0);
  });

  it('caches spectator bar mode/follow/summary writes', () => {
    const root = createTrackedNode();
    const summary = createTrackedNode();
    const overviewBtn = createTrackedNode();
    const followBtn = createTrackedNode();
    const autoBtn = createTrackedNode();
    const all = [root, summary, overviewBtn, followBtn, autoBtn];
    const sum = () => all.reduce((acc, n) => acc + n.totalWrites(), 0);
    const reset = () => all.forEach((n) => n.resetCounts());

    const dom: SpectatorBarDomTargets = {
      root: root.node,
      summary: summary.node,
      overviewBtn: overviewBtn.node,
      followBtn: followBtn.node,
      autoBtn: autoBtn.node,
    };
    const cache = createSpectatorBarWriteCache();

    const view: SpectatorBarView = {
      mode: 'follow',
      followSlot: 3,
      followAttr: '3',
      summaryText: '觀戰中 · 角色跟隨：席 3 建築工人（存活 4/4）',
      aliveCount: 4,
      totalCount: 4,
      localEliminated: false,
    };

    applySpectatorBarCached(dom, cache, view);
    expect(root.datasetState.mode).toBe('follow');
    expect(root.datasetState.follow).toBe('3');
    expect(followBtn.attrs.get('aria-pressed')).toBe('true');
    expect(overviewBtn.attrs.get('aria-pressed')).toBe('false');

    reset();
    applySpectatorBarCached(dom, cache, view);
    expect(sum()).toBe(0);
  });
});
