/**
 * 戰鬥事件 → UI 宣告與賽後統計（純邏輯）。
 */

import type { CombatEvent, DeepReadonly, MatchState, PlayerSlot } from '../types/combat';
import type { Announcement, MatchSummary } from './contracts';

/** 把本幀事件轉成 UI 宣告（回合開始、FIGHT、KO、時間到、回合勝者、比賽勝者）。 */
export function announcementsFor(
  events: readonly CombatEvent[],
  state: DeepReadonly<MatchState>,
): Announcement[] {
  const out: Announcement[] = [];
  const toWin = state.config.rules.roundsToWin;
  for (const event of events) {
    switch (event.type) {
      case 'round_start':
        out.push({
          kind: 'round',
          round: event.round,
          final: state.roundWins[0] === toWin - 1 && state.roundWins[1] === toWin - 1,
        });
        break;
      case 'round_fight':
        out.push({ kind: 'fight' });
        break;
      case 'ko':
        out.push({ kind: 'ko', winner: event.winner });
        break;
      case 'time_up':
        out.push({ kind: 'time_up' });
        break;
      case 'round_end':
        out.push({ kind: 'round_winner', winner: event.result.winner, round: event.result.round });
        break;
      case 'match_end':
        out.push({ kind: 'match_winner', winner: event.winner });
        break;
      default:
        break;
    }
  }
  return out;
}

export interface MatchStats {
  maxCombo: [number, number];
}

export function createMatchStats(): MatchStats {
  return { maxCombo: [0, 0] };
}

export function recordStats(stats: MatchStats, events: readonly CombatEvent[]): void {
  for (const event of events) {
    if (event.type !== 'hit') continue;
    const slot: PlayerSlot = event.attacker;
    stats.maxCombo[slot] = Math.max(stats.maxCombo[slot], event.comboCount);
  }
}

/**
 * 賽後摘要。總傷害以每回合結束時對手剩餘血量計算（含熱油等不發 hit 事件的區域傷害）。
 */
export function buildMatchSummary(state: DeepReadonly<MatchState>, stats: MatchStats): MatchSummary {
  const damage: [number, number] = [0, 0];
  for (const result of state.results) {
    damage[0] += Math.max(state.fighters[1].maxHp - result.remainingHp[1], 0);
    damage[1] += Math.max(state.fighters[0].maxHp - result.remainingHp[0], 0);
  }
  const player = (slot: PlayerSlot) => ({
    fighterId: state.config.fighters[slot],
    controller: state.config.controllers[slot],
    roundWins: state.roundWins[slot],
    maxCombo: stats.maxCombo[slot],
    damageDealt: Math.round(damage[slot]),
  });
  return {
    mode: state.config.mode,
    aiDifficulty: state.config.aiDifficulty,
    stageId: state.config.stageId,
    winner: state.winner,
    players: [player(0), player(1)],
    results: state.results.map((result) => ({
      round: result.round,
      winner: result.winner,
      reason: result.reason,
      remainingHp: [result.remainingHp[0], result.remainingHp[1]] as const,
    })),
  };
}
