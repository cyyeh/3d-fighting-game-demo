/**
 * 實戰 HUD 與行動觸控覆層之每幀 DOM 寫入快取（純邏輯，無全域 DOM 依賴）。
 * 所有 style.width / style.opacity / style.transform / style.left / style.top /
 * classList / dataset / aria-pressed / textContent 皆先與上次寫入值比對，未變動時完全不碰 DOM。
 */

import { STATUS_EFFECT_KINDS, type StatusEffectKind } from '../types/combat';
import { INPUT_BUTTONS, type InputButton, type TouchControlsSnapshot } from '../types/input';
import type {
  HudAnnouncementSnapshot,
  HudFighterSnapshot,
  HudMiniBarSnapshot,
  SpectatorBarView,
} from './hudModel';
import { computeStickKnobOffset } from './touchModel';

export interface ClassListLike {
  toggle(token: string, force?: boolean): boolean;
}

export interface TextNodeLike {
  textContent: string | null;
}

export interface StyleWidthNodeLike {
  readonly style: { width: string };
}

export interface StyleWidthClassNodeLike extends StyleWidthNodeLike {
  readonly classList: ClassListLike;
}

export interface ClassNodeLike {
  readonly classList: ClassListLike;
}

export interface ComboBoxNodeLike extends ClassNodeLike {
  readonly style: { opacity: string };
}

export interface AnnouncementBoxNodeLike extends ClassNodeLike {
  readonly style: { opacity: string };
  readonly dataset: Record<string, string | undefined>;
}

export interface StatusPillDomLike {
  readonly root: ClassNodeLike;
  readonly timeNode: TextNodeLike;
}

export interface FighterHudDomTargets {
  readonly hpValue: TextNodeLike;
  readonly hpFill: StyleWidthClassNodeLike;
  readonly hpTrail: StyleWidthNodeLike;
  readonly guardFill: StyleWidthClassNodeLike;
  readonly guardAlert: ClassNodeLike;
  readonly mechName: TextNodeLike;
  readonly mechFill: StyleWidthClassNodeLike;
  readonly mechState: TextNodeLike;
  readonly invulnPill: ClassNodeLike;
  readonly statusPills: Readonly<Record<StatusEffectKind, StatusPillDomLike>>;
  readonly meterFill: StyleWidthClassNodeLike;
  readonly meterValue: TextNodeLike;
  readonly meterReady: ClassNodeLike;
  readonly comboBox: ComboBoxNodeLike;
  readonly comboCount: TextNodeLike;
  readonly comboDamage: TextNodeLike;
  readonly getPipNodes: () => ArrayLike<ClassNodeLike | undefined>;
}

export interface FighterHudWriteCache {
  hpText: string | null;
  hpWidth: string | null;
  trailWidth: string | null;
  lowHp: boolean | null;
  guardWidth: string | null;
  lowGuard: boolean | null;
  guardBroken: boolean | null;
  mechName: string | null;
  mechWidth: string | null;
  mechActive: boolean | null;
  mechState: string | null;
  pipsWon: number;
  invulnerable: boolean | null;
  statusVisible: Record<StatusEffectKind, boolean | null>;
  statusTime: Record<StatusEffectKind, string | null>;
  meterWidth: string | null;
  meterFull: boolean | null;
  meterText: string | null;
  comboVisible: boolean | null;
  comboOpacity: string | null;
  comboCount: string | null;
  comboDamage: string | null;
}

export interface BattleHudGlobalCache {
  roundLabel: string | null;
  timerText: string | null;
  timerUrgent: boolean | null;
  cinematic: boolean | null;
  annVisible: boolean | null;
  annTone: string | null;
  annOpacity: string | null;
  annHeadline: string | null;
  annSubtext: string | null;
}

export interface AnnouncementDomTargets {
  readonly box: AnnouncementBoxNodeLike;
  readonly headline: TextNodeLike;
  readonly subtext: TextNodeLike;
}

export function formatPctWidth(pct: number): string {
  return `${pct.toFixed(2)}%`;
}

export function formatOpacityValue(opacity: number): string {
  return opacity.toFixed(2);
}

export function formatStickTransform(dx: number, dy: number): string {
  return `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
}

export function createFighterHudWriteCache(): FighterHudWriteCache {
  const statusVisible = {} as Record<StatusEffectKind, boolean | null>;
  const statusTime = {} as Record<StatusEffectKind, string | null>;
  for (const kind of STATUS_EFFECT_KINDS) {
    statusVisible[kind] = null;
    statusTime[kind] = null;
  }
  return {
    hpText: null,
    hpWidth: null,
    trailWidth: null,
    lowHp: null,
    guardWidth: null,
    lowGuard: null,
    guardBroken: null,
    mechName: null,
    mechWidth: null,
    mechActive: null,
    mechState: null,
    pipsWon: -1,
    invulnerable: null,
    statusVisible,
    statusTime,
    meterWidth: null,
    meterFull: null,
    meterText: null,
    comboVisible: null,
    comboOpacity: null,
    comboCount: null,
    comboDamage: null,
  };
}

export function createBattleHudGlobalCache(): BattleHudGlobalCache {
  return {
    roundLabel: null,
    timerText: null,
    timerUrgent: null,
    cinematic: null,
    annVisible: null,
    annTone: null,
    annOpacity: null,
    annHeadline: null,
    annSubtext: null,
  };
}

export function applyFighterHudCached(
  dom: FighterHudDomTargets,
  cache: FighterHudWriteCache,
  snap: HudFighterSnapshot,
  wins: number,
  pipsRebuilt: boolean,
): void {
  const hpText = `${snap.hp} / ${snap.maxHp}`;
  if (cache.hpText !== hpText) {
    cache.hpText = hpText;
    dom.hpValue.textContent = hpText;
  }

  const hpWidth = formatPctWidth(snap.hpPct);
  if (cache.hpWidth !== hpWidth) {
    cache.hpWidth = hpWidth;
    dom.hpFill.style.width = hpWidth;
  }

  const trailWidth = formatPctWidth(snap.trailPct);
  if (cache.trailWidth !== trailWidth) {
    cache.trailWidth = trailWidth;
    dom.hpTrail.style.width = trailWidth;
  }

  if (cache.lowHp !== snap.lowHp) {
    cache.lowHp = snap.lowHp;
    dom.hpFill.classList.toggle('is-low', snap.lowHp);
  }

  const guardWidth = formatPctWidth(snap.guardPct);
  if (cache.guardWidth !== guardWidth) {
    cache.guardWidth = guardWidth;
    dom.guardFill.style.width = guardWidth;
  }

  if (cache.lowGuard !== snap.lowGuard) {
    cache.lowGuard = snap.lowGuard;
    dom.guardFill.classList.toggle('is-low', snap.lowGuard);
  }

  if (cache.guardBroken !== snap.guardBroken) {
    cache.guardBroken = snap.guardBroken;
    dom.guardAlert.classList.toggle('is-hidden', !snap.guardBroken);
  }

  if (cache.mechName !== snap.mechanicName) {
    cache.mechName = snap.mechanicName;
    dom.mechName.textContent = snap.mechanicName;
  }

  const mechWidth = formatPctWidth(snap.mechanicPct);
  if (cache.mechWidth !== mechWidth) {
    cache.mechWidth = mechWidth;
    dom.mechFill.style.width = mechWidth;
  }

  if (cache.mechActive !== snap.mechanicActive) {
    cache.mechActive = snap.mechanicActive;
    dom.mechFill.classList.toggle('is-active', snap.mechanicActive);
  }

  const mechState = snap.mechanicCooldownText
    ? `冷卻 ${snap.mechanicCooldownText}`
    : snap.mechanicActive
      ? '強化啟動'
      : `${Math.round(snap.mechanicPct)}%`;
  if (cache.mechState !== mechState) {
    cache.mechState = mechState;
    dom.mechState.textContent = mechState;
  }

  if (pipsRebuilt) {
    cache.pipsWon = -1;
  }
  if (cache.pipsWon !== wins) {
    cache.pipsWon = wins;
    const pipNodes = dom.getPipNodes();
    for (let i = 0; i < pipNodes.length; i += 1) {
      pipNodes[i]?.classList.toggle('is-won', i < wins);
    }
  }

  if (cache.invulnerable !== snap.invulnerable) {
    cache.invulnerable = snap.invulnerable;
    dom.invulnPill.classList.toggle('is-hidden', !snap.invulnerable);
  }

  for (let k = 0; k < STATUS_EFFECT_KINDS.length; k += 1) {
    const kind = STATUS_EFFECT_KINDS[k]!;
    const pill = dom.statusPills[kind];
    let remainingText: string | null = null;
    for (let i = 0; i < snap.statuses.length; i += 1) {
      const status = snap.statuses[i]!;
      if (status.kind === kind) {
        remainingText = status.remainingText;
        break;
      }
    }
    const visible = remainingText !== null;
    if (cache.statusVisible[kind] !== visible) {
      cache.statusVisible[kind] = visible;
      pill.root.classList.toggle('is-hidden', !visible);
    }
    if (visible && remainingText !== null && cache.statusTime[kind] !== remainingText) {
      cache.statusTime[kind] = remainingText;
      pill.timeNode.textContent = remainingText;
    }
  }

  const meterWidth = formatPctWidth(snap.meterPct);
  if (cache.meterWidth !== meterWidth) {
    cache.meterWidth = meterWidth;
    dom.meterFill.style.width = meterWidth;
  }

  if (cache.meterFull !== snap.meterFull) {
    cache.meterFull = snap.meterFull;
    dom.meterFill.classList.toggle('is-full', snap.meterFull);
    dom.meterReady.classList.toggle('is-hidden', !snap.meterFull);
  }

  const meterText = `${Math.round(snap.meterPct)}%`;
  if (cache.meterText !== meterText) {
    cache.meterText = meterText;
    dom.meterValue.textContent = meterText;
  }

  if (cache.comboVisible !== snap.combo.visible) {
    cache.comboVisible = snap.combo.visible;
    dom.comboBox.classList.toggle('is-hidden', !snap.combo.visible);
  }
  if (snap.combo.visible) {
    const comboOpacity = formatOpacityValue(snap.combo.opacity);
    if (cache.comboOpacity !== comboOpacity) {
      cache.comboOpacity = comboOpacity;
      dom.comboBox.style.opacity = comboOpacity;
    }
    const comboCount = `${snap.combo.hits} HITS`;
    if (cache.comboCount !== comboCount) {
      cache.comboCount = comboCount;
      dom.comboCount.textContent = comboCount;
    }
    const comboDamage = `${snap.combo.damage} DMG`;
    if (cache.comboDamage !== comboDamage) {
      cache.comboDamage = comboDamage;
      dom.comboDamage.textContent = comboDamage;
    }
  }
}

export function applyBattleHudGlobalCached(
  dom: {
    readonly root: ClassNodeLike;
    readonly roundLabel: TextNodeLike;
    readonly timerValue: TextNodeLike & ClassNodeLike;
    readonly announcement: AnnouncementDomTargets;
  },
  cache: BattleHudGlobalCache,
  data: {
    readonly roundText: string;
    readonly timerText: string;
    readonly timerUrgent: boolean;
    readonly cinematic: boolean;
    readonly announcement: Pick<HudAnnouncementSnapshot, 'tone' | 'opacity' | 'headline' | 'subtext'> | null;
  },
): void {
  if (cache.roundLabel !== data.roundText) {
    cache.roundLabel = data.roundText;
    dom.roundLabel.textContent = data.roundText;
  }
  if (cache.timerText !== data.timerText) {
    cache.timerText = data.timerText;
    dom.timerValue.textContent = data.timerText;
  }
  if (cache.timerUrgent !== data.timerUrgent) {
    cache.timerUrgent = data.timerUrgent;
    dom.timerValue.classList.toggle('is-urgent', data.timerUrgent);
  }
  if (cache.cinematic !== data.cinematic) {
    cache.cinematic = data.cinematic;
    dom.root.classList.toggle('is-cinematic', data.cinematic);
  }
  applyAnnouncementCached(dom.announcement, cache, data.announcement);
}

export function applyAnnouncementCached(
  dom: AnnouncementDomTargets,
  cache: BattleHudGlobalCache,
  announcement: Pick<HudAnnouncementSnapshot, 'tone' | 'opacity' | 'headline' | 'subtext'> | null,
): void {
  const visible = announcement !== null;
  if (cache.annVisible !== visible) {
    cache.annVisible = visible;
    dom.box.classList.toggle('is-hidden', !visible);
  }
  if (!announcement) return;

  if (cache.annTone !== announcement.tone) {
    cache.annTone = announcement.tone;
    dom.box.dataset.tone = announcement.tone;
  }
  const opacity = formatOpacityValue(announcement.opacity);
  if (cache.annOpacity !== opacity) {
    cache.annOpacity = opacity;
    dom.box.style.opacity = opacity;
  }
  if (cache.annHeadline !== announcement.headline) {
    cache.annHeadline = announcement.headline;
    dom.headline.textContent = announcement.headline;
  }
  if (cache.annSubtext !== announcement.subtext) {
    cache.annSubtext = announcement.subtext;
    dom.subtext.textContent = announcement.subtext;
  }
}

// ---------------------------------------------------------------------------
// 行動觸控覆層 DOM 寫入快取（搖桿 active/座標字串、9 鍵 held/aria-pressed、p1MeterFull）
// ---------------------------------------------------------------------------

export interface TouchStickBaseNodeLike extends ClassNodeLike {
  readonly style: { left: string; top: string };
}

export interface TouchStickKnobNodeLike {
  readonly style: { transform: string };
}

export interface TouchButtonNodeLike extends ClassNodeLike {
  setAttribute(name: string, value: string): void;
}

export interface TouchOverlayDomTargets {
  readonly stickBase: TouchStickBaseNodeLike;
  readonly stickKnob: TouchStickKnobNodeLike;
  readonly buttons: ReadonlyMap<InputButton, TouchButtonNodeLike>;
}

export interface TouchOverlayWriteCache {
  stickActive: boolean;
  stickLeft: string;
  stickTop: string;
  stickTransform: string;
  held: Record<InputButton, boolean>;
  meterFull: boolean;
}

export const STICK_IDLE_TRANSFORM = 'translate3d(0px, 0px, 0)';

export function createTouchOverlayWriteCache(): TouchOverlayWriteCache {
  const held = {} as Record<InputButton, boolean>;
  for (const btn of INPUT_BUTTONS) {
    held[btn] = false;
  }
  return {
    stickActive: false,
    stickLeft: '',
    stickTop: '',
    stickTransform: STICK_IDLE_TRANSFORM,
    held,
    meterFull: false,
  };
}

export function setStickBasePositionCached(
  stickBase: TouchStickBaseNodeLike,
  cache: TouchOverlayWriteCache,
  left: string,
  top: string,
): void {
  if (cache.stickLeft !== left) {
    cache.stickLeft = left;
    stickBase.style.left = left;
  }
  if (cache.stickTop !== top) {
    cache.stickTop = top;
    stickBase.style.top = top;
  }
}

export function setStickActiveCached(
  stickBase: TouchStickBaseNodeLike,
  cache: TouchOverlayWriteCache,
  active: boolean,
): void {
  if (cache.stickActive !== active) {
    cache.stickActive = active;
    stickBase.classList.toggle('is-active', active);
  }
}

export function resetStickVisualCached(
  dom: Pick<TouchOverlayDomTargets, 'stickBase' | 'stickKnob'>,
  cache: TouchOverlayWriteCache,
): void {
  setStickActiveCached(dom.stickBase, cache, false);
  setStickBasePositionCached(dom.stickBase, cache, '', '');
  if (cache.stickTransform !== STICK_IDLE_TRANSFORM) {
    cache.stickTransform = STICK_IDLE_TRANSFORM;
    dom.stickKnob.style.transform = STICK_IDLE_TRANSFORM;
  }
}

export function applyTouchOverlayCached(
  dom: TouchOverlayDomTargets,
  cache: TouchOverlayWriteCache,
  snapshot: TouchControlsSnapshot | null,
  p1MeterFull: boolean,
  stickTravelPx: number,
): boolean {
  const enabled = Boolean(snapshot && snapshot.enabled);
  let stickReset = false;

  if (!enabled || !snapshot?.stick.active) {
    resetStickVisualCached(dom, cache);
    stickReset = true;
  } else {
    setStickActiveCached(dom.stickBase, cache, true);
    const { dx, dy } = computeStickKnobOffset(snapshot.stick, stickTravelPx);
    const transform = formatStickTransform(dx, dy);
    if (cache.stickTransform !== transform) {
      cache.stickTransform = transform;
      dom.stickKnob.style.transform = transform;
    }
  }

  for (const [btn, btnNode] of dom.buttons) {
    const nextHeld = enabled && snapshot?.held[btn] === true;
    if (cache.held[btn] !== nextHeld) {
      cache.held[btn] = nextHeld;
      btnNode.classList.toggle('is-held', nextHeld);
      btnNode.setAttribute('aria-pressed', nextHeld ? 'true' : 'false');
    }
  }

  if (cache.meterFull !== p1MeterFull) {
    cache.meterFull = p1MeterFull;
    const ultBtn = dom.buttons.get('ultimate');
    if (ultBtn) {
      ultBtn.classList.toggle('is-ready', p1MeterFull);
    }
  }

  return stickReset;
}

// ---------------------------------------------------------------------------
// 3–8 人迷你血條列與觀戰視角列之每幀 DOM 寫入快取
// ---------------------------------------------------------------------------

export interface MiniBarDomTargets {
  readonly root: ClassNodeLike & {
    readonly dataset: Record<string, string | undefined>;
    disabled: boolean;
  };
  readonly hpFill: StyleWidthClassNodeLike;
  readonly hpText: TextNodeLike;
  readonly stateBadge: TextNodeLike & ClassNodeLike;
  readonly meterDot: ClassNodeLike;
}

export interface MiniBarWriteCache {
  hpWidth: string | null;
  lowHp: boolean | null;
  hpText: string | null;
  state: string | null;
  target: string | null;
  followed: boolean | null;
  meterFull: string | null;
  team: string | null;
  disabled: boolean | null;
}

export function createMiniBarWriteCache(): MiniBarWriteCache {
  return {
    hpWidth: null,
    lowHp: null,
    hpText: null,
    state: null,
    target: null,
    followed: null,
    meterFull: null,
    team: null,
    disabled: null,
  };
}

export function applyMiniBarCached(
  dom: MiniBarDomTargets,
  cache: MiniBarWriteCache,
  snap: HudMiniBarSnapshot,
): void {
  const hpWidth = formatPctWidth(snap.hpPct);
  if (cache.hpWidth !== hpWidth) {
    cache.hpWidth = hpWidth;
    dom.hpFill.style.width = hpWidth;
  }

  const lowHp = snap.state === 'alive' && snap.hpPct <= 25;
  if (cache.lowHp !== lowHp) {
    cache.lowHp = lowHp;
    dom.hpFill.classList.toggle('is-low', lowHp);
  }

  const hpText = snap.state === 'alive' ? `${Math.round(snap.hpPct)}%` : snap.state === 'disconnect' ? '斷線' : 'KO';
  if (cache.hpText !== hpText) {
    cache.hpText = hpText;
    dom.hpText.textContent = hpText;
  }

  if (cache.state !== snap.state) {
    cache.state = snap.state;
    dom.root.dataset.state = snap.state;
    dom.root.classList.toggle('is-out', snap.state !== 'alive');
    dom.root.classList.toggle('is-disconnect', snap.state === 'disconnect');
    const showBadge = snap.state !== 'alive';
    dom.stateBadge.classList.toggle('is-hidden', !showBadge);
    dom.stateBadge.textContent = snap.state === 'disconnect' ? '斷線' : snap.state === 'ko' ? '淘汰' : '';
  }

  const targetStr = String(snap.isTarget);
  if (cache.target !== targetStr) {
    cache.target = targetStr;
    dom.root.dataset.target = targetStr;
    dom.root.classList.toggle('is-target', snap.isTarget);
  }

  if (cache.followed !== snap.isFollowed) {
    cache.followed = snap.isFollowed;
    dom.root.classList.toggle('is-followed', snap.isFollowed);
  }

  const meterFullStr = String(snap.meterFull);
  if (cache.meterFull !== meterFullStr) {
    cache.meterFull = meterFullStr;
    dom.root.dataset.meterFull = meterFullStr;
    dom.meterDot.classList.toggle('is-hidden', !snap.meterFull);
  }

  if (cache.team !== snap.team) {
    cache.team = snap.team;
    dom.root.dataset.team = snap.team;
  }

  const disabled = !snap.clickableTarget;
  if (cache.disabled !== disabled) {
    cache.disabled = disabled;
    dom.root.disabled = disabled;
    dom.root.classList.toggle('is-selectable', snap.clickableTarget);
  }
}

export interface SpectatorBarDomTargets {
  readonly root: { readonly dataset: Record<string, string | undefined> };
  readonly summary: TextNodeLike;
  readonly overviewBtn: ClassNodeLike & { setAttribute(name: string, value: string): void };
  readonly followBtn: ClassNodeLike & { setAttribute(name: string, value: string): void };
  readonly autoBtn: ClassNodeLike & { setAttribute(name: string, value: string): void };
}

export interface SpectatorBarWriteCache {
  mode: string | null;
  follow: string | null;
  summary: string | null;
}

export function createSpectatorBarWriteCache(): SpectatorBarWriteCache {
  return { mode: null, follow: null, summary: null };
}

export function applySpectatorBarCached(
  dom: SpectatorBarDomTargets,
  cache: SpectatorBarWriteCache,
  view: SpectatorBarView,
): void {
  if (cache.mode !== view.mode) {
    cache.mode = view.mode;
    dom.root.dataset.mode = view.mode;
    const isOv = view.mode === 'overview';
    const isFl = view.mode === 'follow';
    const isAu = view.mode === 'auto';
    dom.overviewBtn.classList.toggle('is-active', isOv);
    dom.overviewBtn.setAttribute('aria-pressed', String(isOv));
    dom.followBtn.classList.toggle('is-active', isFl);
    dom.followBtn.setAttribute('aria-pressed', String(isFl));
    dom.autoBtn.classList.toggle('is-active', isAu);
    dom.autoBtn.setAttribute('aria-pressed', String(isAu));
  }
  if (cache.follow !== view.followAttr) {
    cache.follow = view.followAttr;
    dom.root.dataset.follow = view.followAttr;
  }
  if (cache.summary !== view.summaryText) {
    cache.summary = view.summaryText;
    dom.summary.textContent = view.summaryText;
  }
}
