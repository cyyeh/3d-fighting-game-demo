import { describe, expect, it } from 'vitest';

import { createCombatSimulation, createMatchConfig } from '../../src/core';
import { createRng } from '../../src/core/rng';
import { AI_PROFILES } from '../../src/ai/profiles';
import { createStrategyMemory, decideIntent, type AIIntent } from '../../src/ai/strategies';
import type { AIObservation } from '../../src/ai/perception';
import { createPveController } from '../../src/ai';
import { neutralInput } from '../../src/types/input';
import type { AttackActionState } from '../../src/types/combat';

const VIEW_YAW = Math.PI;

const ALL_AVAILABLE: Record<AttackActionState, boolean> = {
  light_1: true,
  light_2: true,
  light_3: true,
  heavy: true,
  skill_1: true,
  skill_2: true,
  skill_3: true,
  ultimate: false,
};

function observation(
  partial: Partial<Omit<AIObservation, 'available'>> & { available?: Partial<AIObservation['available']> } = {},
): AIObservation {
  const base: AIObservation = {
    tick: 120,
    phase: 'fighting',
    selfId: 'surgeon',
    oppId: 'worker',
    selfX: 0,
    selfZ: 0,
    oppX: 3,
    oppZ: 0,
    distance: 3,
    toOppX: 1,
    toOppZ: 0,
    relativeAngle: 0,
    selfAction: 'idle',
    selfActionPhase: 'startup',
    selfActionFrame: 0,
    selfActionInstance: 1,
    selfGrounded: true,
    selfHpRatio: 1,
    selfMeter: 0,
    selfGuard: 100,
    selfMechanicValue: 20,
    selfMechanicActive: false,
    selfMechanicCooldown: 0,
    selfHasAdrenaline: false,
    selfHasHotOilZone: false,
    oppAction: 'idle',
    oppActionPhase: 'startup',
    oppActionFrame: 0,
    oppActionInstance: 4,
    oppGrounded: true,
    oppHpRatio: 1,
    oppMeter: 0,
    oppGuard: 100,
    oppHasSuperArmor: false,
    oppInSmoke: false,
    oppMoveId: null,
    oppMoveReach: 0,
    oppMoveGuardBreak: false,
    oppMoveUnblockable: false,
    oppMoveGroundShockwave: false,
    oppMoveIsUltimate: false,
    incomingProjectile: null,
    inEnemyHotOil: false,
    escapeOilDirX: 0,
    escapeOilDirZ: 0,
    available: ALL_AVAILABLE,
  };
  return {
    ...base,
    ...partial,
    available: { ...ALL_AVAILABLE, ...partial.available },
  };
}

function intentKey(intent: AIIntent): string {
  if (intent.kind === 'attack') return `attack:${intent.slot}`;
  if (intent.kind === 'combo') return `combo:${intent.slots.join('+')}`;
  return intent.kind;
}

function tally(make: (index: number) => AIObservation, trials = 120): Record<string, number> {
  const counts: Record<string, number> = {};
  for (let i = 0; i < trials; i += 1) {
    const intent = decideIntent(
      make(i),
      { kind: 'wait' },
      AI_PROFILES.advanced,
      createStrategyMemory(),
      createRng(4000 + i * 17),
      0,
    );
    const key = intentKey(intent);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

describe('進階外科醫師：精準突刺不佔用中立，觸及內仍格擋', () => {
  it('理想距離且對手發呆時不放 skill_1，低頻逼近、其餘走位', () => {
    const counts = tally(() => observation({ distance: 3 }));
    expect(counts['attack:skill_1'] ?? 0).toBe(0);
    const approach = counts.approach ?? 0;
    const strafe = (counts.strafe_l ?? 0) + (counts.strafe_r ?? 0);
    expect(approach / 120).toBeGreaterThanOrEqual(0.05);
    expect(approach / 120).toBeLessThanOrEqual(0.3);
    expect(strafe + approach).toBe(120);
  });

  it('對手起手但打不到時，多數決策是精準突刺', () => {
    const counts = tally(() =>
      observation({
        distance: 3.1,
        oppAction: 'heavy',
        oppActionPhase: 'startup',
        oppMoveId: 'worker:heavy',
        oppMoveReach: 1.1,
      }),
    );
    expect((counts['attack:skill_1'] ?? 0) / 120).toBeGreaterThanOrEqual(0.55);
  });

  it('對手起手且招式已進入觸及內時，格擋率接近 guardChance，skill_1 不是主反應', () => {
    const counts = tally(() =>
      observation({
        distance: 2,
        oppAction: 'heavy',
        oppActionPhase: 'startup',
        oppMoveId: 'worker:heavy',
        oppMoveReach: 2.4,
      }),
    );
    expect((counts.hold_guard ?? 0) / 120).toBeGreaterThanOrEqual(0.65);
    expect((counts['attack:skill_1'] ?? 0) / 120).toBeLessThanOrEqual(0.2);
  });

  it('4m 內的觸及外突刺只記 poke 實例，不覆寫威脅記憶', () => {
    const memory = createStrategyMemory();
    decideIntent(
      observation({
        distance: 3.1,
        oppAction: 'heavy',
        oppActionPhase: 'startup',
        oppActionInstance: 42,
        oppMoveId: 'worker:heavy',
        oppMoveReach: 1.1,
      }),
      { kind: 'wait' },
      AI_PROFILES.advanced,
      memory,
      createRng(1),
      0,
    );
    expect(memory.lastEvaluatedThreatInstance).toBe(-1);
    expect(memory.lastEvaluatedPokeInstance).toBe(42);
  });

  it('遠於 4m 的起手不寫入任何去重記憶，突進進觸及後仍格擋或側閃', () => {
    let defended = 0;
    const trials = 80;
    for (let i = 0; i < trials; i += 1) {
      const memory = createStrategyMemory();
      const rng = createRng(7000 + i * 13);
      const first = decideIntent(
        observation({
          distance: 4.5,
          oppAction: 'skill_1',
          oppActionPhase: 'startup',
          oppActionInstance: 99,
          oppMoveId: 'worker:skill_1',
          oppMoveReach: 2.0,
          oppMoveUnblockable: true,
        }),
        { kind: 'wait' },
        AI_PROFILES.advanced,
        memory,
        rng,
        0,
      );
      expect(memory.lastEvaluatedThreatInstance).toBe(-1);
      expect(memory.lastEvaluatedPokeInstance).toBe(-1);
      const second = decideIntent(
        observation({
          tick: 124,
          distance: 1.8,
          oppAction: 'skill_1',
          oppActionPhase: 'startup',
          oppActionInstance: 99,
          oppMoveId: 'worker:skill_1',
          oppMoveReach: 2.0,
          oppMoveUnblockable: true,
        }),
        first,
        AI_PROFILES.advanced,
        memory,
        rng,
        0,
      );
      if (second.kind === 'hold_guard' || second.kind === 'evade_dash') defended += 1;
    }
    expect(defended / trials).toBeGreaterThanOrEqual(0.75);
  });

  it('滿氣面對破防時，懲罰優先必殺而不是 skill_1', () => {
    const counts = tally(
      () =>
        observation({
          distance: 2.5,
          oppAction: 'guard_break',
          available: { ultimate: true },
        }),
      100,
    );
    expect((counts['attack:ultimate'] ?? 0) / 100).toBeGreaterThanOrEqual(0.7);
    expect((counts['attack:skill_1'] ?? 0) / 100).toBe(0);
  });

  it('貼身揮空仍走輕連段，不滿氣必殺或突刺把連段吃掉', () => {
    const counts = tally(() =>
      observation({
        distance: 1.3,
        oppAction: 'heavy',
        oppActionPhase: 'recovery',
        oppMoveId: 'worker:heavy',
        oppMoveReach: 2.2,
        available: { ultimate: true },
      }),
    );
    const combos = Object.entries(counts)
      .filter(([key]) => key.startsWith('combo:'))
      .reduce((sum, [, n]) => sum + n, 0);
    expect(combos / 120).toBeGreaterThanOrEqual(0.9);
    expect(counts['attack:ultimate'] ?? 0).toBe(0);
    expect(counts['attack:skill_1'] ?? 0).toBe(0);
  });

  it('對手揮空且距離在突刺範圍時，懲罰優先 skill_1', () => {
    const counts = tally(() =>
      observation({
        distance: 2.8,
        oppAction: 'heavy',
        oppActionPhase: 'recovery',
        oppMoveId: 'worker:heavy',
        oppMoveReach: 2.2,
      }),
    );
    expect((counts['attack:skill_1'] ?? 0) / 120).toBeGreaterThanOrEqual(0.6);
  });

  it('對發呆對手不會 0 攻擊僵持，且 skill_1 佔時仍低於一成', () => {
    const sim = createCombatSimulation(
      createMatchConfig({
        mode: 'pve',
        aiDifficulty: 'advanced',
        fighters: ['worker', 'surgeon'],
        seed: 42,
      }),
    );
    const ai = createPveController('advanced', 42);
    let fighting = 0;
    let skill1 = 0;
    let offense = 0;
    let minHp = sim.state.fighters[0].hp;
    const offenseStates = new Set(['light_1', 'light_2', 'light_3', 'heavy', 'skill_1', 'skill_2', 'ultimate']);
    for (let t = 1; t <= 1800; t += 1) {
      const aiIn = ai.decide(sim.state, 1, VIEW_YAW);
      sim.step({ tick: t, players: [neutralInput(t), aiIn], viewYaw: VIEW_YAW });
      if (sim.state.phase !== 'fighting') continue;
      fighting += 1;
      const action = sim.state.fighters[1].action.state;
      if (action === 'skill_1') skill1 += 1;
      if (offenseStates.has(action)) offense += 1;
      minHp = Math.min(minHp, sim.state.fighters[0].hp);
    }
    expect(fighting).toBeGreaterThan(800);
    expect(offense).toBeGreaterThan(0);
    expect(minHp).toBeLessThan(1100);
    expect(skill1 / fighting).toBeLessThan(0.1);
  });
});
