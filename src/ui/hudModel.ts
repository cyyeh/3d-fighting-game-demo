/**
 * 戰鬥 HUD 純邏輯狀態推進（延遲扣血條、連段淡出、宣告計時、百分比換算）。
 * 無 DOM 依賴，可直接於 Node 單元測試。
 */

import { ROSTER } from '../data/roster';
import type { Announcement, HudModel } from '../game/contracts';
import type {
  ComboState,
  DeepReadonly,
  FighterId,
  FighterState,
  PlayerSlot,
  StatusEffectKind,
} from '../types/combat';
import {
  formatCooldownSeconds,
  formatRoundTimer,
  STATUS_META,
  type RoundTimerDisplay,
  type StatusBadgeTone,
} from './format';

/** 延遲扣血條停頓秒數與追趕速率（每秒佔總血條比例）。 */
export const DAMAGE_TRAIL_HOLD_SECONDS = 0.35;
export const DAMAGE_TRAIL_DECAY_PER_SECOND = 0.55;

/** 連段歸零後的殘留顯示秒數。 */
export const COMBO_HOLD_SECONDS = 1.25;

export interface DamageTrailState {
  ratio: number;
  holdSeconds: number;
}

export interface ComboDisplayState {
  hits: number;
  damage: number;
  visible: boolean;
  /** 0–1 透明度，連段結束後緩慢淡出。 */
  opacity: number;
  holdSeconds: number;
}

export interface ActiveAnnouncement {
  readonly kind: Announcement['kind'];
  readonly headline: string;
  readonly subtext: string;
  readonly tone: 'neutral' | 'fight' | 'ko' | 'win';
  readonly durationSeconds: number;
  elapsedSeconds: number;
}

export interface HudTrackerState {
  trails: [DamageTrailState, DamageTrailState];
  combos: [ComboDisplayState, ComboDisplayState];
  announcement: ActiveAnnouncement | null;
  lastRound: number;
  /** 回合開始時即鎖定是否為決勝回合，避免第 3 回合 KO 後勝場數變動導致標題跳回 ROUND 3。 */
  isFinalRound: boolean;
}

export interface HudStatusPill {
  readonly kind: StatusEffectKind;
  readonly label: string;
  readonly short: string;
  readonly tone: StatusBadgeTone;
  readonly ratio: number;
  readonly remainingText: string;
}

export interface HudFighterSnapshot {
  readonly slot: PlayerSlot;
  readonly fighterId: FighterId;
  readonly name: string;
  readonly title: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly hpPct: number;
  readonly trailPct: number;
  readonly lowHp: boolean;
  readonly meter: number;
  readonly maxMeter: number;
  readonly meterPct: number;
  readonly meterFull: boolean;
  readonly guard: number;
  readonly maxGuard: number;
  readonly guardPct: number;
  readonly lowGuard: boolean;
  readonly guardBroken: boolean;
  readonly mechanicName: string;
  readonly mechanicPct: number;
  readonly mechanicActive: boolean;
  readonly mechanicCooldownText: string | null;
  readonly invulnerable: boolean;
  readonly statuses: readonly HudStatusPill[];
  readonly combo: ComboDisplayState;
}

export interface HudAnnouncementSnapshot {
  readonly kind: Announcement['kind'];
  readonly headline: string;
  readonly subtext: string;
  readonly tone: 'neutral' | 'fight' | 'ko' | 'win';
  readonly opacity: number;
  readonly letterbox: boolean;
}

export interface HudSnapshot {
  readonly round: number;
  readonly roundsToWin: number;
  readonly isFinalRound: boolean;
  readonly roundWins: readonly [number, number];
  readonly timer: RoundTimerDisplay;
  readonly fighters: readonly [HudFighterSnapshot, HudFighterSnapshot];
  readonly announcement: HudAnnouncementSnapshot | null;
  readonly slowMotion: boolean;
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function safeRatio(value: number, max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 0;
  return clamp01(value / max);
}

/** 推進延遲扣血條：血量下降時先停留再平滑追趕，回血／新回合立刻貼齊。 */
export function stepDamageTrail(
  currentRatio: number,
  prev: DamageTrailState,
  dt: number,
): DamageTrailState {
  const target = clamp01(currentRatio);
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;

  if (target >= prev.ratio) {
    return { ratio: target, holdSeconds: 0 };
  }

  // 若剛受擊（原本貼齊或先前已無停頓且差距剛擴大），進入停頓期
  let hold = prev.holdSeconds;
  if (prev.ratio - target > 0.001 && hold <= 0 && prev.holdSeconds === 0 && safeDt === 0) {
    return { ratio: prev.ratio, holdSeconds: DAMAGE_TRAIL_HOLD_SECONDS };
  }

  // 當血條仍在目標上方，先扣停頓時間，剩餘時間再以固定速率追趕
  let remainingDt = safeDt;
  if (hold > 0) {
    if (remainingDt < hold) {
      return { ratio: prev.ratio, holdSeconds: hold - remainingDt };
    }
    remainingDt -= hold;
    hold = 0;
  }

  const nextRatio = Math.max(target, prev.ratio - DAMAGE_TRAIL_DECAY_PER_SECOND * remainingDt);
  return { ratio: nextRatio, holdSeconds: hold };
}

/** 當偵測到新扣血時，重置停頓計時器，讓連段期間殘影維持可見直到連段結束。 */
export function updateDamageTrailForFighter(
  hpRatio: number,
  prev: DamageTrailState,
  prevHpRatio: number,
  dt: number,
): DamageTrailState {
  const target = clamp01(hpRatio);
  if (target >= prev.ratio) {
    return { ratio: target, holdSeconds: 0 };
  }
  const justDamaged = target < prevHpRatio - 1e-4;
  const base: DamageTrailState = justDamaged
    ? { ratio: prev.ratio, holdSeconds: DAMAGE_TRAIL_HOLD_SECONDS }
    : prev;
  return stepDamageTrail(target, base, dt);
}

/** 推進連段計數顯示（hits ≥ 2 顯示；連段結束後短暫停留淡出）。 */
export function stepComboDisplay(
  combo: DeepReadonly<ComboState>,
  prev: ComboDisplayState,
  dt: number,
): ComboDisplayState {
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (combo.hits >= 2) {
    return {
      hits: combo.hits,
      damage: Math.round(combo.damage),
      visible: true,
      opacity: 1,
      holdSeconds: COMBO_HOLD_SECONDS,
    };
  }
  if (!prev.visible || prev.holdSeconds <= 0) {
    return { hits: 0, damage: 0, visible: false, opacity: 0, holdSeconds: 0 };
  }
  const nextHold = Math.max(0, prev.holdSeconds - safeDt);
  if (nextHold <= 0) {
    return { hits: 0, damage: 0, visible: false, opacity: 0, holdSeconds: 0 };
  }
  const fadeWindow = 0.45;
  const opacity = nextHold < fadeWindow ? clamp01(nextHold / fadeWindow) : 1;
  return {
    hits: prev.hits,
    damage: prev.damage,
    visible: true,
    opacity,
    holdSeconds: nextHold,
  };
}

export function createHudTracker(): HudTrackerState {
  return {
    trails: [
      { ratio: 1, holdSeconds: 0 },
      { ratio: 1, holdSeconds: 0 },
    ],
    combos: [
      { hits: 0, damage: 0, visible: false, opacity: 0, holdSeconds: 0 },
      { hits: 0, damage: 0, visible: false, opacity: 0, holdSeconds: 0 },
    ],
    announcement: null,
    lastRound: 0,
    isFinalRound: false,
  };
}

export function resetHudTrackerForRound(
  tracker: HudTrackerState,
  round: number,
  isFinalRound = false,
): void {
  tracker.trails = [
    { ratio: 1, holdSeconds: 0 },
    { ratio: 1, holdSeconds: 0 },
  ];
  tracker.combos = [
    { hits: 0, damage: 0, visible: false, opacity: 0, holdSeconds: 0 },
    { hits: 0, damage: 0, visible: false, opacity: 0, holdSeconds: 0 },
  ];
  tracker.lastRound = round;
  tracker.isFinalRound = isFinalRound;
}

/** 格式化戰鬥宣告文案與演出時長。 */
export function createActiveAnnouncement(
  announcement: Announcement,
  fighters: readonly [FighterId, FighterId],
  controllers?: readonly ['human' | 'ai', 'human' | 'ai'],
): ActiveAnnouncement {
  const winnerLabel = (slot: PlayerSlot): string => {
    const tag = slot === 0 ? 'P1' : controllers?.[1] === 'ai' ? 'CPU' : 'P2';
    return `${tag}・${ROSTER[fighters[slot]].name}`;
  };

  switch (announcement.kind) {
    case 'round':
      return {
        kind: 'round',
        headline: announcement.final ? 'FINAL ROUND' : `ROUND ${announcement.round}`,
        subtext: announcement.final ? '決勝回合・一戰定勝負' : '準備迎戰',
        tone: 'neutral',
        durationSeconds: 1.45,
        elapsedSeconds: 0,
      };
    case 'fight':
      return {
        kind: 'fight',
        headline: 'FIGHT!',
        subtext: '戰鬥開始',
        tone: 'fight',
        durationSeconds: 0.95,
        elapsedSeconds: 0,
      };
    case 'ko':
      return {
        kind: 'ko',
        headline: announcement.winner === null ? 'DOUBLE K.O.!' : 'K.O.!',
        subtext:
          announcement.winner === null
            ? '雙方同時倒下'
            : `${winnerLabel(announcement.winner)} 終結對手`,
        tone: 'ko',
        durationSeconds: 2.1,
        elapsedSeconds: 0,
      };
    case 'time_up':
      return {
        kind: 'time_up',
        headline: 'TIME UP',
        subtext: '回合時間結束・依剩餘體力判定',
        tone: 'neutral',
        durationSeconds: 1.6,
        elapsedSeconds: 0,
      };
    case 'round_winner':
      return {
        kind: 'round_winner',
        headline: announcement.winner === null ? 'DRAW' : `${winnerLabel(announcement.winner)} 獲勝`,
        subtext: `第 ${announcement.round} 回合結束`,
        tone: 'win',
        durationSeconds: 1.5,
        elapsedSeconds: 0,
      };
    case 'match_winner':
      return {
        kind: 'match_winner',
        headline:
          announcement.winner === null ? 'MATCH DRAW' : `${winnerLabel(announcement.winner)} 稱霸競技場`,
        subtext: '對戰結束・進入結算',
        tone: 'win',
        durationSeconds: 2.4,
        elapsedSeconds: 0,
      };
  }
}

export function stepAnnouncement(
  current: ActiveAnnouncement | null,
  dt: number,
): { next: ActiveAnnouncement | null; snapshot: HudAnnouncementSnapshot | null } {
  if (!current) return { next: null, snapshot: null };
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const elapsed = current.elapsedSeconds + safeDt;
  if (elapsed >= current.durationSeconds) {
    return { next: null, snapshot: null };
  }
  current.elapsedSeconds = elapsed;
  const fadeOut = 0.25;
  const remaining = current.durationSeconds - elapsed;
  const opacity = remaining < fadeOut ? clamp01(remaining / fadeOut) : 1;
  return {
    next: current,
    snapshot: {
      kind: current.kind,
      headline: current.headline,
      subtext: current.subtext,
      tone: current.tone,
      opacity,
      letterbox: current.kind === 'ko' || current.kind === 'match_winner',
    },
  };
}

function buildFighterSnapshot(
  fighter: DeepReadonly<FighterState>,
  trail: DamageTrailState,
  combo: ComboDisplayState,
): HudFighterSnapshot {
  const spec = ROSTER[fighter.fighterId];
  const hpRatio = safeRatio(fighter.hp, fighter.maxHp);
  const meterRatio = safeRatio(fighter.meter, fighter.maxMeter);
  const guardRatio = safeRatio(fighter.guard, fighter.maxGuard);
  const mechanicRatio = safeRatio(fighter.mechanic.value, fighter.mechanic.max);

  const statuses: HudStatusPill[] = fighter.statusEffects.map((effect) => {
    const meta = STATUS_META[effect.kind];
    return {
      kind: effect.kind,
      label: meta.label,
      short: meta.short,
      tone: meta.tone,
      ratio: safeRatio(effect.remainingFrames, effect.totalFrames),
      remainingText: formatCooldownSeconds(effect.remainingFrames),
    };
  });

  return {
    slot: fighter.slot,
    fighterId: fighter.fighterId,
    name: spec.name,
    title: spec.title,
    hp: Math.max(0, Math.ceil(fighter.hp)),
    maxHp: Math.max(1, Math.round(fighter.maxHp)),
    hpPct: hpRatio * 100,
    trailPct: clamp01(trail.ratio) * 100,
    lowHp: hpRatio <= 0.25,
    meter: Math.max(0, Math.floor(fighter.meter)),
    maxMeter: Math.max(1, Math.round(fighter.maxMeter)),
    meterPct: meterRatio * 100,
    meterFull: fighter.meter >= fighter.maxMeter && fighter.maxMeter > 0,
    guard: Math.max(0, Math.ceil(fighter.guard)),
    maxGuard: Math.max(1, Math.round(fighter.maxGuard)),
    guardPct: guardRatio * 100,
    lowGuard: guardRatio <= 0.3,
    guardBroken: fighter.action.state === 'guard_break',
    mechanicName: spec.mechanic.name,
    mechanicPct: mechanicRatio * 100,
    mechanicActive: fighter.mechanic.active,
    mechanicCooldownText:
      fighter.mechanic.cooldownFrames > 0
        ? formatCooldownSeconds(fighter.mechanic.cooldownFrames)
        : null,
    invulnerable: fighter.invulnerableFrames > 0,
    statuses,
    combo,
  };
}

/**
 * 推進整個 HUD 追蹤狀態並輸出當幀快照。
 * prevHpRatios 由外部（或追蹤器前幀）維護；此處以額外欄位支援無狀態傳遞或內建追蹤。
 */
export function stepHudTracker(
  tracker: HudTrackerState,
  hud: HudModel,
  prevHpRatios: [number, number],
): HudSnapshot {
  const { state, dt, paused } = hud;
  const effectiveDt = paused ? 0 : Math.max(0, Number.isFinite(dt) ? dt : 0);

  const roundsToWin = state.config.rules.roundsToWin;
  if (state.round !== tracker.lastRound) {
    const finalAtRoundStart =
      state.roundWins[0] === roundsToWin - 1 && state.roundWins[1] === roundsToWin - 1;
    resetHudTrackerForRound(tracker, state.round, finalAtRoundStart);
    prevHpRatios[0] = safeRatio(state.fighters[0].hp, state.fighters[0].maxHp);
    prevHpRatios[1] = safeRatio(state.fighters[1].hp, state.fighters[1].maxHp);
    tracker.trails[0].ratio = prevHpRatios[0];
    tracker.trails[1].ratio = prevHpRatios[1];
  }

  const f0 = state.fighters[0];
  const f1 = state.fighters[1];
  const hp0 = safeRatio(f0.hp, f0.maxHp);
  const hp1 = safeRatio(f1.hp, f1.maxHp);

  tracker.trails[0] = updateDamageTrailForFighter(hp0, tracker.trails[0], prevHpRatios[0], effectiveDt);
  tracker.trails[1] = updateDamageTrailForFighter(hp1, tracker.trails[1], prevHpRatios[1], effectiveDt);
  prevHpRatios[0] = hp0;
  prevHpRatios[1] = hp1;

  tracker.combos[0] = stepComboDisplay(f0.combo, tracker.combos[0], effectiveDt);
  tracker.combos[1] = stepComboDisplay(f1.combo, tracker.combos[1], effectiveDt);

  const ann = stepAnnouncement(tracker.announcement, effectiveDt);
  tracker.announcement = ann.next;

  return {
    round: state.round,
    roundsToWin,
    isFinalRound: tracker.isFinalRound,
    roundWins: [state.roundWins[0], state.roundWins[1]],
    timer: formatRoundTimer(state.roundTimerFrames),
    fighters: [
      buildFighterSnapshot(f0, tracker.trails[0], tracker.combos[0]),
      buildFighterSnapshot(f1, tracker.trails[1], tracker.combos[1]),
    ],
    announcement: ann.snapshot,
    slowMotion: state.timeScale < 0.85,
  };
}
