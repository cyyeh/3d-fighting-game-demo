/**
 * 2–8 人回合流程、淘汰名次與 KO 慢動作訊號。
 */

import { secondsToFrames } from '../types/combat';
import type {
  EliminationReason,
  FighterSlot,
  MultiCombatEvent as CombatEvent,
  MultiMatchState as MatchState,
  ReadonlySlotTuple,
  RoundResult,
  TeamId,
} from '../types/combat';
import type { SpawnPose } from '../types/stage';
import { enterAction, syncActionProgress } from './actions';
import { CORE_CONSTANTS } from './constants';
import { mapSlots, resetFighterForRound } from './fighter';
import type { InternalFighter } from './fighter';
import { clearInputBuffer } from './inputBuffer';
import { cloneVec3 } from './math';
import { syncSuperArmorStatus } from './status';
import { initializeTargets, updateTargets } from './targets';

type Lineup = ReadonlySlotTuple<InternalFighter, FighterSlot>;
type Result = RoundResult<FighterSlot> & Required<Pick<RoundResult<FighterSlot>, 'placements' | 'winnerTeam'>>;

export interface MatchFlowInternal {
  roundStartEmitted: boolean;
  pendingKoResult: Result | null;
  readonly forfeited: Set<FighterSlot>;
  readonly layout: readonly SpawnPose[];
}

export function createMatchFlowInternal(layout: readonly SpawnPose[]): MatchFlowInternal {
  return { roundStartEmitted: false, pendingKoResult: null, forfeited: new Set(), layout };
}

function transitionToRoundEnd(
  state: MatchState,
  fighters: Lineup,
  result: Result,
  events: CombatEvent[],
): void {
  const teamWins = state.teamRoundWins;
  if (teamWins) {
    if (result.winnerTeam !== 1) teamWins[0] += 1;
    if (result.winnerTeam !== 0) teamWins[1] += 1;
  }
  for (const internal of fighters) {
    const f = internal.state;
    if (result.placements[f.slot] === 1) state.roundWins[f.slot]! += 1;

    clearInputBuffer(internal.inputBuffer);
    internal.ultimateLockedTarget = null;
    if (f.eliminated) continue;
    f.hitstop.remainingFrames = 0;
    f.hitstop.totalFrames = 0;
    f.stunFrames = 0;
    f.velocity.x = 0;
    f.velocity.z = 0;
    // The duel timeline lands both fighters immediately when the round ends.
    if (fighters.length === 2) {
      f.velocity.y = 0;
      f.position.y = 0;
      f.grounded = true;
    }
    const won = teamWins ? result.winnerTeam !== null && f.teamId === result.winnerTeam : result.winner === f.slot;
    enterAction(internal, won ? 'victory' : 'defeat', null, CORE_CONSTANTS.ROUND_END_FRAMES);
    syncSuperArmorStatus(internal, state.tick, events);
  }
  state.results.push(result);
  state.phase = 'round_end';
  state.phaseFrame = 0;
  state.timeScale = 1;
  events.push({
    type: 'round_end',
    tick: state.tick,
    result: { ...result, remainingHp: [...result.remainingHp], placements: [...result.placements] },
  });
}

function competitionRanks(
  fighters: Lineup,
  compare: (a: FighterSlot, b: FighterSlot) => number,
  ties = 0,
) {
  const slots = fighters.map(({ state }) => state.slot).sort(compare);
  const ranks = mapSlots(fighters, () => 1);
  let leader = slots[0]!;
  let rank = 1;
  for (let i = 1; i < slots.length; i++) {
    const slot = slots[i]!;
    if (Math.abs(compare(slot, leader)) > ties) {
      leader = slot;
      rank = i + 1;
    }
    ranks[slot] = rank;
  }
  return ranks;
}

function finishMatch(
  state: MatchState,
  fighters: Lineup,
  events: CombatEvent[],
  winner: FighterSlot | null,
  winnerTeam: TeamId | null,
): void {
  state.phase = 'match_end';
  state.phaseFrame = 0;
  state.timeScale = 1;
  state.winner = winner;
  state.winnerTeam = winnerTeam;
  const lastRound = state.results.at(-1)!.placements!;
  state.placements = state.teamRoundWins
    ? mapSlots(fighters, ({ state: f }) => winnerTeam === null || f.teamId === winnerTeam ? 1 : 2)
    : competitionRanks(fighters, (a, b) =>
      state.roundWins[b]! - state.roundWins[a]! || lastRound[a]! - lastRound[b]!,
    );
  events.push({
    type: 'match_end',
    tick: state.tick,
    winner,
    roundWins: [...state.roundWins],
    placements: [...state.placements],
    winnerTeam,
  });
}

/** 步驟 1：推進階段計時與 phase 轉移。 */
export function advanceMatchPhaseStart(
  state: MatchState,
  flow: MatchFlowInternal,
  fighters: Lineup,
  events: CombatEvent[],
): void {
  const tick = state.tick;
  switch (state.phase) {
    case 'round_intro':
      if (!flow.roundStartEmitted) {
        flow.roundStartEmitted = true;
        events.push({ type: 'round_start', tick, round: state.round });
      }
      state.phaseFrame += 1;
      if (state.phaseFrame >= CORE_CONSTANTS.ROUND_INTRO_FRAMES) {
        state.phase = 'fighting';
        state.phaseFrame = 0;
        events.push({ type: 'round_fight', tick, round: state.round });
      }
      break;

    case 'fighting':
      state.phaseFrame += 1;
      if (state.roundTimerFrames > 0) state.roundTimerFrames -= 1;
      break;

    case 'ko':
      state.phaseFrame += 1;
      if (state.phaseFrame >= CORE_CONSTANTS.KO_SLOWMO_FRAMES) state.timeScale = 1;
      if (state.phaseFrame >= CORE_CONSTANTS.KO_FRAMES) {
        transitionToRoundEnd(state, fighters, flow.pendingKoResult!, events);
        flow.pendingKoResult = null;
      }
      break;

    case 'round_end':
      state.phaseFrame += 1;
      if (state.phaseFrame >= CORE_CONSTANTS.ROUND_END_FRAMES) {
        const target = state.config.rules.roundsToWin;
        if (state.teamRoundWins) {
          const [a, b] = state.teamRoundWins;
          if (a >= target || b >= target) {
            finishMatch(state, fighters, events, null, a >= target && b >= target ? null : a >= target ? 0 : 1);
            break;
          }
        } else {
          const winners = fighters.filter(({ state: f }) => state.roundWins[f.slot]! >= target);
          if (winners.length > 0) {
            finishMatch(state, fighters, events, winners.length === 1 ? winners[0]!.state.slot : null, null);
            break;
          }
        }

        state.round += 1;
        state.phase = 'round_intro';
        state.phaseFrame = 0;
        state.roundTimerFrames = secondsToFrames(state.config.rules.roundTimeSeconds);
        state.timeScale = 1;
        for (const fighter of fighters) {
          const f = fighter.state;
          resetFighterForRound(fighter, flow.layout[f.slot]!);
          if (flow.forfeited.has(f.slot)) {
            f.hp = 0;
            f.eliminated = true;
            enterAction(fighter, 'knockdown', null, CORE_CONSTANTS.KNOCKDOWN_TOTAL_FRAMES);
            f.action.frame = f.action.totalFrames;
            syncActionProgress(fighter);
          }
        }
        initializeTargets(fighters);
        events.push({ type: 'round_start', tick, round: state.round });
      }
      break;

    case 'match_end':
      state.phaseFrame += 1;
      break;
  }
}

function eliminate(
  state: MatchState,
  fighters: Lineup,
  batch: readonly InternalFighter[],
  reason: EliminationReason,
  events: CombatEvent[],
): void {
  const tick = state.tick;
  const placement = fighters.filter(({ state: f }) => f.elimination == null).length - batch.length + 1;
  // Disconnect and KO are applied in different steps, but all eliminations in the tick tie.
  for (const { state: f } of fighters) {
    if (f.elimination?.tick === tick) f.elimination.placement = placement;
  }
  for (const event of events) {
    if (event.type === 'eliminated') event.placement = placement;
  }
  for (const fighter of batch) {
    const f = fighter.state;
    const by = reason === 'disconnect' ? null : fighter.lastDamagedBy;
    f.hp = 0;
    f.eliminated = true;
    f.elimination = { tick, reason, placement, by };
    if (fighters.length > 2) f.targetSlot = null;
    clearInputBuffer(fighter.inputBuffer);
    fighter.ultimateLockedTarget = null;
    for (const other of fighters) {
      if (other.ultimateLockedTarget === f.slot) other.ultimateLockedTarget = null;
    }
    if (f.action.state !== 'knockdown') {
      enterAction(fighter, 'knockdown', null, CORE_CONSTANTS.KNOCKDOWN_TOTAL_FRAMES);
      if (f.grounded) {
        f.action.frame = CORE_CONSTANTS.KNOCKDOWN_FALL_FRAMES;
        syncActionProgress(fighter);
      }
      syncSuperArmorStatus(fighter, tick, events);
    }
    if (reason === 'disconnect' && f.grounded) {
      events.push({ type: 'knockdown', tick, slot: f.slot, position: cloneVec3(f.position) });
    }
    events.push({ type: 'eliminated', tick, slot: f.slot, reason, placement, by, position: cloneVec3(f.position) });
  }
}

function roundResult(
  state: MatchState,
  fighters: Lineup,
  reason: Result['reason'],
  winner: FighterSlot | null,
  winnerTeam: TeamId | null,
  placements: Result['placements'],
): Result {
  return {
    round: state.round,
    winner,
    reason,
    remainingHp: mapSlots(fighters, ({ state: f }) => f.hp),
    placements,
    winnerTeam,
  };
}

function teamPlacements(fighters: Lineup, winnerTeam: TeamId | null): Result['placements'] {
  return mapSlots(fighters, ({ state: f }) => winnerTeam === null || f.teamId === winnerTeam ? 1 : 2);
}

function applyForfeits(
  state: MatchState,
  flow: MatchFlowInternal,
  fighters: Lineup,
  events: CombatEvent[],
): boolean {
  const batch = fighters.filter(({ state: f }) => flow.forfeited.has(f.slot) && f.elimination == null);
  if (batch.length === 0) return false;
  eliminate(state, fighters, batch, 'disconnect', events);
  const connected = fighters.filter(({ state: f }) => !flow.forfeited.has(f.slot));
  const team = connected[0]?.state.teamId ?? null;
  if (connected.length >= 2 && (team === null || connected.some(({ state: f }) => f.teamId !== team))) {
    return false;
  }

  const winner = team === null ? connected[0]?.state.slot ?? null : null;
  const placements = state.teamRoundWins
    ? teamPlacements(fighters, team)
    : mapSlots(fighters, ({ state: f }) => f.slot === winner ? 1 : f.elimination?.placement ?? 1);
  if (fighters.length > 2) updateTargets(fighters, undefined, state.tick, events);
  events.push({
    type: 'ko',
    tick: state.tick,
    round: state.round,
    winner,
    winnerTeam: team,
    loser: batch.length === 1 ? batch[0]!.state.slot : null,
    position: knockoutPosition(batch),
  });
  transitionToRoundEnd(state, fighters, roundResult(state, fighters, 'ko', winner, team, placements), events);
  finishMatch(state, fighters, events, winner, team);
  return true;
}

/** 步驟 1.5：非 fighting 階段保留待處理的斷線欄位。 */
export function recordForfeits(
  state: MatchState,
  flow: MatchFlowInternal,
  fighters: Lineup,
  forfeits: readonly FighterSlot[] | undefined,
  events: CombatEvent[],
): boolean {
  if (state.phase === 'match_end') return false;
  for (const slot of forfeits ?? []) {
    if (fighters[slot]) flow.forfeited.add(slot);
  }
  return state.phase === 'fighting' && flow.forfeited.size > 0 && applyForfeits(state, flow, fighters, events);
}

function knockoutPosition(losers: readonly InternalFighter[]) {
  const position = cloneVec3(losers[0]!.state.position);
  if (losers.length > 1) {
    for (const { state: f } of losers.slice(1)) {
      position.x += f.position.x;
      position.y += f.position.y;
      position.z += f.position.z;
    }
    position.x /= losers.length;
    position.y /= losers.length;
    position.z /= losers.length;
  }
  return position;
}

function enterKo(
  state: MatchState,
  flow: MatchFlowInternal,
  fighters: Lineup,
  losers: readonly InternalFighter[],
  result: Result,
  events: CombatEvent[],
): void {
  const tick = state.tick;
  for (const internal of fighters) {
    internal.ultimateLockedTarget = null;
    clearInputBuffer(internal.inputBuffer);
    if (fighters.length === 2 && internal.state.hp <= 0 && internal.state.action.state !== 'knockdown') {
      enterAction(internal, 'knockdown', null, CORE_CONSTANTS.KNOCKDOWN_TOTAL_FRAMES);
      internal.state.grounded = false;
      internal.state.velocity.y = Math.max(internal.state.velocity.y, CORE_CONSTANTS.KNOCKDOWN_VY);
      syncSuperArmorStatus(internal, tick, events);
    }
  }
  state.phase = 'ko';
  state.phaseFrame = 0;
  state.timeScale = CORE_CONSTANTS.KO_TIME_SCALE;
  flow.pendingKoResult = result;
  events.push({
    type: 'ko', tick, round: state.round, winner: result.winner, winnerTeam: result.winnerTeam,
    loser: losers.length === 1 ? losers[0]!.state.slot : null, position: knockoutPosition(losers),
  }, {
    type: 'slow_motion', tick, timeScale: CORE_CONSTANTS.KO_TIME_SCALE,
    durationFrames: CORE_CONSTANTS.KO_SLOWMO_FRAMES,
  });
}

function timeoutResult(state: MatchState, fighters: Lineup): Result {
  const ratios = mapSlots(fighters, ({ state: f }) => f.eliminated ? 0 : f.hp / f.maxHp);
  const epsilon = 1e-9;
  if (state.teamRoundWins) {
    const sum: [number, number] = [0, 0];
    for (const { state: f } of fighters) sum[f.teamId!] += ratios[f.slot]!;
    const winnerTeam = Math.abs(sum[0] - sum[1]) <= epsilon ? null : sum[0] > sum[1] ? 0 : 1;
    return roundResult(state, fighters, 'timeout', null, winnerTeam, teamPlacements(fighters, winnerTeam));
  }
  const placements = competitionRanks(fighters, (a, b) => {
    const aPlace = fighters[a]!.state.elimination?.placement ?? 0;
    const bPlace = fighters[b]!.state.elimination?.placement ?? 0;
    if (aPlace || bPlace) return aPlace - bPlace;
    return ratios[b]! - ratios[a]!;
  }, epsilon);
  for (const { state: f } of fighters) {
    if (f.elimination) placements[f.slot] = f.elimination.placement;
  }
  const leaders = fighters.filter(({ state: f }) => placements[f.slot] === 1);
  const winner = leaders.length === 1 ? leaders[0]!.state.slot : null;
  return roundResult(state, fighters, 'timeout', winner, null, placements);
}

/** 步驟 10：KO、多名淘汰、時間到。 */
export function evaluateRoundOutcome(
  state: MatchState,
  flow: MatchFlowInternal,
  fighters: Lineup,
  events: CombatEvent[],
): void {
  if (state.phase !== 'fighting') return;
  const losers = fighters.filter(({ state: f }) => f.hp <= 0 && !f.eliminated);
  const duel = fighters.length === 2;
  if (!duel && losers.length) {
    eliminate(state, fighters, losers, 'ko', events);
    updateTargets(fighters, undefined, state.tick, events);
  }
  const outs = duel ? losers : fighters.filter(({ state: f }) => f.elimination?.tick === state.tick);
  if (outs.length) {
    const live = fighters.filter(({ state: f }) => f.hp > 0 && !f.eliminated);
    const team = live[0]?.state.teamId ?? null;
    if (live.length <= 1 || (team !== null && live.every(({ state: f }) => f.teamId === team))) {
      const winner = team === null ? live[0]?.state.slot ?? null : null;
      const placements = state.teamRoundWins
        ? teamPlacements(fighters, team)
        : mapSlots(fighters, ({ state: f }) => f.elimination?.placement ?? (winner === null || f.slot === winner ? 1 : 2));
      const result = roundResult(state, fighters, live.length ? 'ko' : 'double_ko', winner, team, placements);
      enterKo(state, flow, fighters, outs, result, events);
      return;
    }
  }

  if (state.roundTimerFrames > 0) return;
  events.push({ type: 'time_up', tick: state.tick, round: state.round });
  transitionToRoundEnd(state, fighters, timeoutResult(state, fighters), events);
  // 時間到在動作推進後才轉進 round_end，補齊勝負動作第 1 幀。
  for (const internal of fighters) {
    if (internal.state.eliminated) continue;
    internal.state.action.frame = 1;
    syncActionProgress(internal);
  }
}
