/**
 * 戰鬥 HUD 純邏輯狀態推進（延遲扣血條、連段淡出、宣告計時、百分比換算）。
 * 無 DOM 依賴，可直接於 Node 單元測試。
 */

import { ROSTER } from '../data/roster';
import type {
  Announcement,
  BattleCameraStatus,
  BattleRoomInfo,
  HudLayout,
  HudModel,
  SpectatorCameraMode,
} from '../game/contracts';
import type {
  ComboState,
  DeepReadonly,
  EliminationReason,
  FighterId,
  FighterSlot,
  FighterState,
  RoomSeatIndex,
  StatusEffectKind,
  TeamId,
} from '../types/combat';
import {
  formatCooldownSeconds,
  formatRoundTimer,
  STATUS_META,
  type RoundTimerDisplay,
  type StatusBadgeTone,
} from './format';

/** 2–8 人同職業辨識色（對齊 src/types/assets.ts FIGHTER_SLOT_COLORS，純資料避免執行期匯入）。 */
export const UI_FIGHTER_SLOT_COLORS = [
  '#e8473b',
  '#3b82e8',
  '#f2b705',
  '#2fb36b',
  '#a45ee5',
  '#f07c2a',
  '#2ec4c9',
  '#e85aa8',
] as const;

/** 分隊辨識色（A 紅、B 藍；對齊 src/types/assets.ts TEAM_COLORS）。 */
export const UI_TEAM_COLORS = ['#e8473b', '#3b82e8'] as const;

/** 依欄位與隊伍取得 HUD 標記色。 */
export function hudMarkerColor(slot: number, teamId?: TeamId | null): string {
  if (teamId === 0 || teamId === 1) return UI_TEAM_COLORS[teamId];
  return UI_FIGHTER_SLOT_COLORS[((slot % 8) + 8) % 8] ?? UI_FIGHTER_SLOT_COLORS[0];
}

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
  trails: DamageTrailState[];
  combos: ComboDisplayState[];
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
  readonly slot: FighterSlot;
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
  readonly teamId: TeamId | null;
  readonly targetSlot: FighterSlot | null;
  readonly eliminated: boolean;
  readonly eliminationReason: EliminationReason | null;
  readonly placement: number | null;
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
  readonly roundWins: readonly [number, number, ...number[]];
  readonly teamRoundWins: readonly [number, number] | null;
  readonly timer: RoundTimerDisplay;
  readonly fighters: readonly [HudFighterSnapshot, HudFighterSnapshot, ...HudFighterSnapshot[]];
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

function emptyTrail(): DamageTrailState {
  return { ratio: 1, holdSeconds: 0 };
}

function emptyCombo(): ComboDisplayState {
  return { hits: 0, damage: 0, visible: false, opacity: 0, holdSeconds: 0 };
}

export function createHudTracker(fighterCount = 2): HudTrackerState {
  const count = Math.max(2, Math.trunc(fighterCount));
  return {
    trails: Array.from({ length: count }, emptyTrail),
    combos: Array.from({ length: count }, emptyCombo),
    announcement: null,
    lastRound: 0,
    isFinalRound: false,
  };
}

export function resetHudTrackerForRound(
  tracker: HudTrackerState,
  round: number,
  isFinalRound = false,
  fighterCount = Math.max(2, tracker.trails.length),
): void {
  const count = Math.max(2, Math.trunc(fighterCount));
  tracker.trails = Array.from({ length: count }, emptyTrail);
  tracker.combos = Array.from({ length: count }, emptyCombo);
  tracker.lastRound = round;
  tracker.isFinalRound = isFinalRound;
}

function teamDisplayLabel(team: TeamId): string {
  return team === 0 ? 'A 隊' : 'B 隊';
}

/** 格式化戰鬥宣告文案與演出時長（支援 2–8 人、分隊勝隊與中途淘汰）。 */
export function createActiveAnnouncement(
  announcement: Announcement,
  fighters: readonly [FighterId, FighterId, ...FighterId[]],
  controllers?: readonly ('human' | 'ai')[],
  slotSeats?: readonly RoomSeatIndex[],
): ActiveAnnouncement {
  const fighterLabel = (slot: FighterSlot): string => {
    const fighterId = fighters[slot];
    const name = fighterId ? ROSTER[fighterId].name : `P${slot + 1}`;
    if (fighters.length <= 2) {
      const tag = slot === 0 ? 'P1' : controllers?.[1] === 'ai' ? 'CPU' : 'P2';
      return `${tag}・${name}`;
    }
    const seat = slotSeats?.[slot];
    const tag = seat !== undefined ? `席 ${seat}` : `P${slot + 1}`;
    return `${tag}・${name}`;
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
    case 'eliminated': {
      const victim = fighterLabel(announcement.slot);
      const isDc = announcement.reason === 'disconnect';
      const byLabel = announcement.by !== null ? fighterLabel(announcement.by) : null;
      return {
        kind: 'eliminated',
        headline: isDc ? '斷線淘汰' : 'ELIMINATED',
        subtext: isDc
          ? `${victim} 已斷線離場・第 ${announcement.placement} 名`
          : byLabel
            ? `${victim} 遭 ${byLabel} 擊倒・第 ${announcement.placement} 名`
            : `${victim} 淘汰離場・第 ${announcement.placement} 名`,
        tone: 'ko',
        durationSeconds: 1.55,
        elapsedSeconds: 0,
      };
    }
    case 'ko': {
      const teamWin = announcement.winnerTeam;
      return {
        kind: 'ko',
        headline:
          announcement.winner === null && (teamWin === null || teamWin === undefined)
            ? 'DOUBLE K.O.!'
            : 'K.O.!',
        subtext:
          teamWin === 0 || teamWin === 1
            ? `${teamDisplayLabel(teamWin)} 殲滅敵隊`
            : announcement.winner === null
              ? '雙方同時倒下'
              : `${fighterLabel(announcement.winner)} 終結對手`,
        tone: 'ko',
        durationSeconds: 2.1,
        elapsedSeconds: 0,
      };
    }
    case 'time_up':
      return {
        kind: 'time_up',
        headline: 'TIME UP',
        subtext: '回合時間結束・依剩餘體力判定',
        tone: 'neutral',
        durationSeconds: 1.6,
        elapsedSeconds: 0,
      };
    case 'round_winner': {
      const teamWin = announcement.winnerTeam;
      return {
        kind: 'round_winner',
        headline:
          teamWin === 0 || teamWin === 1
            ? `${teamDisplayLabel(teamWin)} 獲勝`
            : announcement.winner === null
              ? 'DRAW'
              : `${fighterLabel(announcement.winner)} 獲勝`,
        subtext: `第 ${announcement.round} 回合結束`,
        tone: 'win',
        durationSeconds: 1.5,
        elapsedSeconds: 0,
      };
    }
    case 'match_winner': {
      const teamWin = announcement.winnerTeam;
      return {
        kind: 'match_winner',
        headline:
          teamWin === 0 || teamWin === 1
            ? `${teamDisplayLabel(teamWin)} 稱霸競技場`
            : announcement.winner === null
              ? 'MATCH DRAW'
              : `${fighterLabel(announcement.winner)} 稱霸競技場`,
        subtext: '對戰結束・進入結算',
        tone: 'win',
        durationSeconds: 2.4,
        elapsedSeconds: 0,
      };
    }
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
  fighter: DeepReadonly<FighterState<FighterSlot>>,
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

  const elimination = fighter.elimination ?? null;
  const eliminated = fighter.eliminated === true || elimination !== null;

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
    teamId: fighter.teamId ?? null,
    targetSlot: fighter.targetSlot ?? null,
    eliminated,
    eliminationReason: elimination?.reason ?? null,
    placement: elimination?.placement ?? null,
  };
}

/**
 * 推進整個 HUD 追蹤狀態並輸出當幀快照（完整支援 2–8 人）。
 * prevHpRatios 由外部（或追蹤器前幀）維護，會自動補齊至參戰人數長度。
 */
export function stepHudTracker(
  tracker: HudTrackerState,
  hud: HudModel,
  prevHpRatios: number[],
): HudSnapshot {
  const { state, dt, paused } = hud;
  const effectiveDt = paused ? 0 : Math.max(0, Number.isFinite(dt) ? dt : 0);
  const count = state.fighters.length;
  const roundsToWin = state.config.rules.roundsToWin;

  while (tracker.trails.length < count) tracker.trails.push(emptyTrail());
  while (tracker.combos.length < count) tracker.combos.push(emptyCombo());
  while (prevHpRatios.length < count) prevHpRatios.push(1);

  if (state.round !== tracker.lastRound) {
    const scoreBoard = state.teamRoundWins ?? state.roundWins;
    const atMatchPoint = scoreBoard.filter((wins) => wins === roundsToWin - 1).length;
    const finalAtRoundStart = roundsToWin > 1 && atMatchPoint >= 2;
    resetHudTrackerForRound(tracker, state.round, finalAtRoundStart, count);
    for (let i = 0; i < count; i += 1) {
      const f = state.fighters[i]!;
      const ratio = safeRatio(f.hp, f.maxHp);
      prevHpRatios[i] = ratio;
      tracker.trails[i]!.ratio = ratio;
    }
  }

  const fighterSnaps: HudFighterSnapshot[] = [];
  for (let i = 0; i < count; i += 1) {
    const f = state.fighters[i]!;
    const hpRatio = safeRatio(f.hp, f.maxHp);
    const nextTrail = updateDamageTrailForFighter(
      hpRatio,
      tracker.trails[i]!,
      prevHpRatios[i] ?? hpRatio,
      effectiveDt,
    );
    tracker.trails[i] = nextTrail;
    prevHpRatios[i] = hpRatio;

    const nextCombo = stepComboDisplay(f.combo, tracker.combos[i]!, effectiveDt);
    tracker.combos[i] = nextCombo;

    fighterSnaps.push(buildFighterSnapshot(f, nextTrail, nextCombo));
  }

  const ann = stepAnnouncement(tracker.announcement, effectiveDt);
  tracker.announcement = ann.next;

  const roundWinsTuple: [number, number, ...number[]] = [
    state.roundWins[0],
    state.roundWins[1],
    ...state.roundWins.slice(2),
  ];
  const fightersTuple: [HudFighterSnapshot, HudFighterSnapshot, ...HudFighterSnapshot[]] = [
    fighterSnaps[0]!,
    fighterSnaps[1]!,
    ...fighterSnaps.slice(2),
  ];

  return {
    round: state.round,
    roundsToWin,
    isFinalRound: tracker.isFinalRound,
    roundWins: roundWinsTuple,
    teamRoundWins: state.teamRoundWins ? [state.teamRoundWins[0], state.teamRoundWins[1]] : null,
    timer: formatRoundTimer(state.roundTimerFrames),
    fighters: fightersTuple,
    announcement: ann.snapshot,
    slowMotion: state.timeScale < 0.85,
  };
}

// ---------------------------------------------------------------------------
// 2–8 人版型推導、迷你血條列與觀戰視角列純邏輯
// ---------------------------------------------------------------------------

/** 依參戰人數、房間本機欄位與鏡頭狀態推導 HUD 版型（duel / crowd / spectator）。 */
export function resolveHudLayout(
  fighterCount: number,
  room?: BattleRoomInfo | null,
  camera?: Readonly<BattleCameraStatus> | null,
): HudLayout {
  if (room?.localSlot === null) return 'spectator';
  if (camera && (camera.role === 'spectator' || camera.localEliminated)) return 'spectator';
  return fighterCount <= 2 ? 'duel' : 'crowd';
}

export type MiniBarHealthState = 'alive' | 'ko' | 'disconnect';

export interface HudMiniBarSnapshot {
  readonly slot: FighterSlot;
  readonly seat: RoomSeatIndex | null;
  readonly fighterId: FighterId;
  readonly name: string;
  readonly tag: string;
  readonly hp: number;
  readonly maxHp: number;
  readonly hpPct: number;
  readonly meterFull: boolean;
  readonly state: MiniBarHealthState;
  readonly team: '' | 'a' | 'b';
  readonly color: string;
  readonly isLocal: boolean;
  readonly isTarget: boolean;
  readonly isFollowed: boolean;
  readonly clickableTarget: boolean;
}

export function buildMiniBarSnapshots(
  snap: HudSnapshot,
  opts: {
    readonly localSlot: FighterSlot | null;
    readonly targetSlot: FighterSlot | null;
    readonly followSlot: FighterSlot | null;
    readonly slotSeats?: readonly RoomSeatIndex[];
    readonly teams?: readonly TeamId[] | null;
  },
): readonly HudMiniBarSnapshot[] {
  const localTeam: TeamId | null =
    opts.localSlot !== null
      ? (opts.teams?.[opts.localSlot] ?? snap.fighters[opts.localSlot]?.teamId ?? null)
      : null;

  return snap.fighters.map((fighter) => {
    const slot = fighter.slot;
    const seat = opts.slotSeats?.[slot] ?? null;
    const teamId = opts.teams?.[slot] ?? fighter.teamId;
    const team: '' | 'a' | 'b' = teamId === 0 ? 'a' : teamId === 1 ? 'b' : '';
    const state: MiniBarHealthState = fighter.eliminated
      ? fighter.eliminationReason === 'disconnect'
        ? 'disconnect'
        : 'ko'
      : 'alive';
    const isLocal = opts.localSlot === slot;
    const isTarget = opts.localSlot !== null && opts.targetSlot === slot && state === 'alive';
    const isFollowed = opts.followSlot === slot;
    const isTeammate = localTeam !== null && teamId === localTeam;
    const clickableTarget = opts.localSlot !== null && !isLocal && state === 'alive' && !isTeammate;
    const seatPrefix = seat !== null ? `席 ${seat}` : `P${slot + 1}`;
    const tag = isLocal ? `你 · ${seatPrefix}` : seatPrefix;

    return {
      slot,
      seat,
      fighterId: fighter.fighterId,
      name: fighter.name,
      tag,
      hp: fighter.hp,
      maxHp: fighter.maxHp,
      hpPct: state === 'alive' ? fighter.hpPct : 0,
      meterFull: state === 'alive' && fighter.meterFull,
      state,
      team,
      color: hudMarkerColor(slot, teamId),
      isLocal,
      isTarget,
      isFollowed,
      clickableTarget,
    };
  });
}

/** 尋找下一位可鎖定的存活敵方欄位（桌面點「切換目標」時使用）。 */
export function findNextTargetSlot(
  fighters: readonly HudFighterSnapshot[],
  localSlot: FighterSlot,
  currentTargetSlot: FighterSlot | null,
  teams?: readonly TeamId[] | null,
): FighterSlot | null {
  const localTeam = teams?.[localSlot] ?? fighters[localSlot]?.teamId ?? null;
  const candidates = fighters
    .filter((f) => {
      if (f.slot === localSlot || f.eliminated) return false;
      const fTeam = teams?.[f.slot] ?? f.teamId;
      if (localTeam !== null && fTeam === localTeam) return false;
      return true;
    })
    .map((f) => f.slot);

  if (candidates.length === 0) return null;
  if (currentTargetSlot === null) return candidates[0] ?? null;
  const idx = candidates.indexOf(currentTargetSlot);
  if (idx < 0) return candidates[0] ?? null;
  return candidates[(idx + 1) % candidates.length] ?? null;
}

export interface SpectatorBarView {
  readonly mode: '' | SpectatorCameraMode;
  readonly followSlot: FighterSlot | null;
  readonly followAttr: string;
  readonly summaryText: string;
  readonly aliveCount: number;
  readonly totalCount: number;
  readonly localEliminated: boolean;
}

export function resolveSpectatorBarState(
  camera: Readonly<BattleCameraStatus> | null | undefined,
  fighters: readonly HudFighterSnapshot[],
  slotSeats?: readonly RoomSeatIndex[],
): SpectatorBarView {
  const aliveCount = fighters.filter((f) => !f.eliminated).length;
  const totalCount = fighters.length;
  const mode: '' | SpectatorCameraMode = camera?.spectatorMode ?? 'auto';
  const followSlot = camera?.followSlot ?? null;
  const localEliminated = camera?.localEliminated === true;

  let modeLabel: string;
  if (mode === 'overview') {
    modeLabel = '全場鳥瞰';
  } else {
    const followed = followSlot !== null ? fighters[followSlot] : undefined;
    const prefix = mode === 'auto' ? '自動焦點' : '角色跟隨';
    if (followed) {
      const seat = slotSeats?.[followed.slot];
      const who = seat !== undefined ? `席 ${seat} ${followed.name}` : `P${followed.slot + 1} ${followed.name}`;
      modeLabel = `${prefix}：${who}`;
    } else {
      modeLabel = `${prefix}：全場`;
    }
  }

  return {
    mode,
    followSlot,
    followAttr: followSlot !== null ? String(followSlot) : '',
    summaryText: `${localEliminated ? '已淘汰觀戰' : '觀戰中'} · ${modeLabel}（存活 ${aliveCount}/${totalCount}）`,
    aliveCount,
    totalCount,
    localEliminated,
  };
}
