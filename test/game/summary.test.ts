import { describe, expect, it } from 'vitest';
import { createCombatSimulation, createMatchConfig } from '../../src/core/index';
import type { CombatEvent } from '../../src/types/combat';
import { announcementsFor, buildMatchSummary, createMatchStats, recordStats } from '../../src/game/summary';

const sim = createCombatSimulation(createMatchConfig({ fighters: ['chef', 'firefighter'], seed: 7 }));

describe('宣告與賽後統計', () => {
  it('核心流程事件轉成 UI 宣告', () => {
    const events: CombatEvent[] = [
      { type: 'round_start', tick: 1, round: 1 },
      { type: 'round_fight', tick: 91, round: 1 },
      { type: 'ko', tick: 500, round: 1, winner: 0, loser: 1, position: { x: 0, y: 0, z: 0 } },
      { type: 'time_up', tick: 600, round: 2 },
      { type: 'round_end', tick: 620, result: { round: 1, winner: 0, reason: 'ko', remainingHp: [500, 0] } },
      { type: 'match_end', tick: 900, winner: 0, roundWins: [2, 0] },
      { type: 'jump', tick: 3, slot: 0, position: { x: 0, y: 0, z: 0 } },
    ];
    expect(announcementsFor(events, sim.state).map((a) => a.kind)).toEqual([
      'round',
      'fight',
      'ko',
      'time_up',
      'round_winner',
      'match_winner',
    ]);
    expect(announcementsFor(events, sim.state)[0]).toEqual({ kind: 'round', round: 1, final: false });
  });

  it('最大連段取 hit 事件 comboCount 最大值；總傷害由每回合剩餘血量計算', () => {
    const stats = createMatchStats();
    const hit = (attacker: 0 | 1, comboCount: number): CombatEvent => ({
      type: 'hit',
      tick: 1,
      attacker,
      defender: attacker === 0 ? 1 : 0,
      moveId: null,
      source: 'melee',
      position: { x: 0, y: 1, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
      damage: 10,
      counter: false,
      comboCount,
      reaction: 'hit_light',
      feedback: { strength: 'light', hitstopFrames: 4, shake: null },
    });
    recordStats(stats, [hit(0, 3), hit(0, 5), hit(1, 2), hit(0, 1)]);
    expect(stats.maxCombo).toEqual([5, 2]);
    const summary = buildMatchSummary(sim.state, stats);
    expect(summary.players[0]).toMatchObject({ fighterId: 'chef', controller: 'human', maxCombo: 5, damageDealt: 0 });
    expect(summary.players[1]).toMatchObject({ fighterId: 'firefighter', controller: 'ai' });
    expect(summary.mode).toBe('pve');
  });
});
