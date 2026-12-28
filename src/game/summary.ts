/**
 * 戰鬥事件 → UI 宣告與賽後統計（純邏輯）。
 */

import type { DeepReadonly, MultiCombatEvent, MultiMatchState } from '../types/combat';
import type { Announcement, BattleRoomInfo, MatchSummary } from './contracts';

/** 把本幀事件轉成 UI 宣告（回合開始、FIGHT、KO、時間到、回合勝者、比賽勝者）。 */
export function announcementsFor(
  events: readonly MultiCombatEvent[],
  state: DeepReadonly<MultiMatchState>,
): Announcement[] {
  const out: Announcement[] = [];
  const toWin = state.config.rules.roundsToWin;
  for (const event of events) {
    switch (event.type) {
      case 'round_start':
        out.push({
          kind: 'round',
          round: event.round,
          final: toWin > 1 && (state.teamRoundWins ?? state.roundWins).every((wins) => wins === toWin - 1),
        });
        break;
      case 'round_fight':
        out.push({ kind: 'fight' });
        break;
      case 'ko':
        out.push({ kind: 'ko', winner: event.winner, winnerTeam: event.winnerTeam });
        break;
      case 'time_up':
        out.push({ kind: 'time_up' });
        break;
      case 'round_end':
        out.push({ kind: 'round_winner', winner: event.result.winner, round: event.result.round, winnerTeam: event.result.winnerTeam });
        break;
      case 'match_end':
        out.push({ kind: 'match_winner', winner: event.winner, winnerTeam: event.winnerTeam });
        break;
      case 'eliminated':
        out.push({ kind: 'eliminated', slot: event.slot, reason: event.reason, placement: event.placement, by: event.by });
        break;
      default:
        break;
    }
  }
  return out;
}

export interface MatchStats {
  maxCombo: number[];
  hitDamage: number[];
}

export function createMatchStats(fighterCount = 2): MatchStats {
  return { maxCombo: Array<number>(fighterCount).fill(0), hitDamage: Array<number>(fighterCount).fill(0) };
}

export function recordStats(stats: MatchStats, events: readonly MultiCombatEvent[]): void {
  for (const event of events) {
    if (event.type !== 'hit') continue;
    const slot = event.attacker;
    stats.maxCombo[slot] = Math.max(stats.maxCombo[slot] ?? 0, event.comboCount);
    stats.hitDamage[slot] = (stats.hitDamage[slot] ?? 0) + event.damage;
  }
}

export function buildMatchSummary(
  state: DeepReadonly<MultiMatchState>,
  stats: MatchStats,
  room?: BattleRoomInfo,
): MatchSummary {
  const damage = [...stats.hitDamage];
  if (state.fighters.length === 2 && !state.fighters.some((fighter) => fighter.elimination?.reason === 'disconnect')) {
    // Duel: round-end HP also accounts for area damage with no hit event.
    damage[0] = state.results.reduce((sum, result) => sum + Math.max(state.fighters[1].maxHp - result.remainingHp[1], 0), 0);
    damage[1] = state.results.reduce((sum, result) => sum + Math.max(state.fighters[0].maxHp - result.remainingHp[0], 0), 0);
  }
  const player = (fighter: DeepReadonly<MultiMatchState>['fighters'][number]) => ({
    fighterId: fighter.fighterId,
    controller: state.config.controllers[fighter.slot]!,
    roundWins: state.roundWins[fighter.slot]!,
    maxCombo: stats.maxCombo[fighter.slot] ?? 0,
    damageDealt: Math.round(damage[fighter.slot] ?? 0),
    ...(room ? {
      seat: room.slotSeats[fighter.slot]!,
      teamId: fighter.teamId ?? null,
      placement: state.placements?.[fighter.slot] ?? null,
      eliminated: fighter.elimination?.reason ?? null,
    } : {}),
  });
  return {
    mode: state.config.mode,
    aiDifficulty: state.config.aiDifficulty,
    stageId: state.config.stageId,
    winner: state.winner,
    players: [player(state.fighters[0]), player(state.fighters[1]), ...state.fighters.slice(2).map(player)],
    results: state.results.map((result) => ({
      ...result,
      remainingHp: [result.remainingHp[0], result.remainingHp[1], ...result.remainingHp.slice(2)],
      ...(result.placements ? {
        placements: [result.placements[0], result.placements[1], ...result.placements.slice(2)] as const,
      } : {}),
    })),
    ...(room ? { format: room.format, winnerTeam: state.winnerTeam ?? null } : {}),
  };
}
