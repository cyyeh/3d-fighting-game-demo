import { describe, expect, it } from 'vitest';

import {
  BASE_FIGHTER_IDS,
  EXPANSION_FIGHTER_IDS,
  FIGHTER_IDS,
  type AIDifficulty,
  type AttackActionState,
  type FighterId,
  type MatchState,
  type PlayerSlot,
} from '../../src/types/combat';
import {
  INPUT_BUTTONS,
  neutralInput,
  screenMoveToWorld,
  type ButtonState,
  type InputButton,
  type PlayerInputState,
} from '../../src/types/input';
import {
  canStartMove,
  createCombatSimulation,
  createMatchConfig,
  worldToScreenMove,
} from '../../src/core';
import { createPveController } from '../../src/ai';

const VIEW_YAW = Math.PI;

interface AiMatchResult {
  winner: PlayerSlot | null;
  ticks: number;
  finished: boolean;
  invalidMoves: number;
  guards: [number, number];
  hitsTaken: [number, number];
}

function runAiMatch(
  f0: FighterId,
  d0: AIDifficulty,
  f1: FighterId,
  d1: AIDifficulty,
  seed: number,
  maxTicks = 30_000,
): AiMatchResult {
  const sim = createCombatSimulation(
    createMatchConfig({
      mode: 'pve',
      aiDifficulty: d1,
      controllers: ['ai', 'ai'],
      fighters: [f0, f1],
      seed,
    }),
  );
  const ai0 = createPveController(d0, seed);
  const ai1 = createPveController(d1, seed);
  let invalidMoves = 0;
  const guards: [number, number] = [0, 0];
  const hitsTaken: [number, number] = [0, 0];

  const checkCanStart = (input: PlayerInputState, slot: PlayerSlot): void => {
    const self = sim.state.fighters[slot];
    const checkSlot = (attackSlot: AttackActionState): void => {
      if (!canStartMove(self, attackSlot)) invalidMoves += 1;
    };
    if (input.buttons.light.pressed) {
      const nextLight: AttackActionState =
        self.action.state === 'light_1'
          ? 'light_2'
          : self.action.state === 'light_2'
            ? 'light_3'
            : 'light_1';
      checkSlot(nextLight);
    }
    if (input.buttons.heavy.pressed) checkSlot('heavy');
    if (input.buttons.skill_1.pressed) checkSlot('skill_1');
    if (input.buttons.skill_2.pressed) checkSlot('skill_2');
    if (input.buttons.skill_3.pressed) checkSlot('skill_3');
    if (input.buttons.ultimate.pressed) checkSlot('ultimate');
  };

  for (let t = 1; t <= maxTicks; t++) {
    const in0 = ai0.decide(sim.state, 0, VIEW_YAW);
    const in1 = ai1.decide(sim.state, 1, VIEW_YAW);
    expect(in0.source).toBe('ai');
    expect(in1.source).toBe('ai');
    checkCanStart(in0, 0);
    checkCanStart(in1, 1);

    const evs = sim.step({ tick: t, players: [in0, in1], viewYaw: VIEW_YAW });
    for (const e of evs) {
      if (e.type === 'guard') guards[e.defender] += 1;
      if (e.type === 'hit') hitsTaken[e.defender] += 1;
    }
    if (sim.state.phase === 'match_end') {
      return { winner: sim.state.winner, ticks: t, finished: true, invalidMoves, guards, hitsTaken };
    }
  }
  return { winner: sim.state.winner, ticks: maxTicks, finished: false, invalidMoves, guards, hitsTaken };
}

function measureGuardRateAgainstHeavy(
  attacker: FighterId,
  defender: FighterId,
  distance: number,
  difficulty: AIDifficulty,
  trials = 20,
  seedBase = 9000,
): number {
  let guardedCount = 0;
  for (let trial = 0; trial < trials; trial++) {
    const sim = createCombatSimulation(
      createMatchConfig({ fighters: [attacker, defender], seed: seedBase + trial }),
    );
    const ai = createPveController(difficulty, seedBase + trial);
    while (sim.state.phase === 'round_intro') {
      const t = sim.state.tick + 1;
      sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
    }

    const half = distance / 2;
    const ms = sim.state as unknown as MatchState;
    ms.fighters[0].position.x = -half;
    ms.fighters[1].position.x = half;

    for (let i = 0; i < 25; i++) {
      const t = sim.state.tick + 1;
      ai.decide(sim.state, 1, VIEW_YAW);
      sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
    }

    // 重置站位與空閒狀態，測單次重擊反應
    ms.fighters[0].position.x = -half;
    ms.fighters[1].position.x = half;
    ms.fighters[1].action.state = 'idle';
    ms.fighters[1].action.loop = true;
    ms.fighters[1].action.totalFrames = 0;

    let blocked = false;
    for (let f = 0; f < 34; f++) {
      const t = sim.state.tick + 1;
      const aiIn = ai.decide(sim.state, 1, VIEW_YAW);
      const buttons = {} as Record<InputButton, ButtonState>;
      for (const b of INPUT_BUTTONS) {
        buttons[b] = {
          held: f === 0 && b === 'heavy',
          pressed: f === 0 && b === 'heavy',
          released: false,
        };
      }
      const p1In: PlayerInputState = { tick: t, move: { x: 0, y: 0 }, buttons, source: 'keyboard' };
      const evs = sim.step({ tick: t, players: [p1In, aiIn], viewYaw: VIEW_YAW });
      if (evs.some((e) => e.type === 'guard' && e.defender === 1)) {
        blocked = true;
        break;
      }
      if (evs.some((e) => e.type === 'hit' && e.defender === 1)) {
        break;
      }
    }
    if (blocked) guardedCount += 1;
  }
  return guardedCount / trials;
}

describe('驗收 11：PvE AI 12 職業決定性、可用性、完賽、強弱差與螢幕軸反轉換', () => {
  it('螢幕軸轉換 screenMoveToWorld 與 worldToScreenMove 往返誤差 < 1e-9', () => {
    const angles = [0, Math.PI / 6, Math.PI / 2, Math.PI, -Math.PI * 0.75, 2.345];
    const vecs = [
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: -0.6, y: 0.8 },
      { x: 0.35, y: -0.9 },
      { x: 0, y: 0 },
    ];
    for (const yaw of angles) {
      for (const v of vecs) {
        const world = screenMoveToWorld(v, yaw);
        const back = worldToScreenMove(world, yaw);
        expect(Math.abs(back.x - v.x)).toBeLessThan(1e-9);
        expect(Math.abs(back.y - v.y)).toBeLessThan(1e-9);

        const worldAgain = screenMoveToWorld(back, yaw);
        expect(Math.abs(worldAgain.x - world.x)).toBeLessThan(1e-9);
        expect(Math.abs(worldAgain.z - world.z)).toBeLessThan(1e-9);
      }
    }
  });

  it('相同 seed 的 AI 輸出序列完全相同（含首版與新增職業及 reset）', () => {
    const runSeq = (f0: FighterId, f1: FighterId, seed: number): string => {
      const sim = createCombatSimulation(createMatchConfig({ fighters: [f0, f1], seed }));
      const ai0 = createPveController('advanced', seed);
      const ai1 = createPveController('basic', seed);
      // 先跑一段再 reset，驗證 reset 後狀態完全歸零
      for (let t = 1; t <= 40; t++) {
        const i0 = ai0.decide(sim.state, 0, VIEW_YAW);
        const i1 = ai1.decide(sim.state, 1, VIEW_YAW);
        sim.step({ tick: t, players: [i0, i1], viewYaw: VIEW_YAW });
      }
      const sim2 = createCombatSimulation(createMatchConfig({ fighters: [f0, f1], seed }));
      ai0.reset(seed);
      ai1.reset(seed);
      const seq: PlayerInputState[] = [];
      for (let t = 1; t <= 400; t++) {
        const i0 = ai0.decide(sim2.state, 0, VIEW_YAW);
        const i1 = ai1.decide(sim2.state, 1, VIEW_YAW);
        seq.push(i0, i1);
        sim2.step({ tick: t, players: [i0, i1], viewYaw: VIEW_YAW });
      }
      return JSON.stringify(seq);
    };

    expect(runSeq('surgeon', 'chef', 555)).toBe(runSeq('surgeon', 'chef', 555));
    expect(runSeq('electrician', 'scientist', 777)).toBe(runSeq('electrician', 'scientist', 777));
    expect(runSeq('police', 'barista', 888)).toBe(runSeq('police', 'barista', 888));
  });

  // 共模擬 18 場對局，為全套併行執行時的 CPU 競爭預留時間。
  it('全 12 職業 AI 對 AI（含 basic 與 advanced）皆只出 canStartMove 為真的招，且在 30,000 tick 內決定性打到 match_end', () => {
    const pairs: readonly [FighterId, FighterId][] = [
      ['chef', 'firefighter'],
      ['surgeon', 'worker'],
      ['police', 'mechanic'],
      ['electrician', 'scientist'],
      ['courier', 'boxer'],
      ['barista', 'lumberjack'],
    ];

    const covered = new Set<FighterId>();
    for (let i = 0; i < pairs.length; i++) {
      const [f0, f1] = pairs[i]!;
      covered.add(f0);
      covered.add(f1);

      const advA = runAiMatch(f0, 'advanced', f1, 'advanced', 1000 + i, 30_000);
      expect(advA.finished, `adv ${f0} vs ${f1} should finish within 30,000 ticks`).toBe(true);
      expect(advA.invalidMoves, `adv ${f0} vs ${f1} should never attempt unavailable moves`).toBe(0);
      expect(advA.winner).not.toBeNull();

      // 同 seed 重跑決定性一致
      const advB = runAiMatch(f0, 'advanced', f1, 'advanced', 1000 + i, 30_000);
      expect(advB).toEqual(advA);

      // basic 對 basic 亦能於時限內完賽且無非法出招
      const basicRes = runAiMatch(f0, 'basic', f1, 'basic', 2000 + i, 30_000);
      expect(basicRes.finished, `basic ${f0} vs ${f1} should finish within 30,000 ticks`).toBe(true);
      expect(basicRes.invalidMoves, `basic ${f0} vs ${f1} should never attempt unavailable moves`).toBe(0);
    }
    expect(covered.size).toBe(FIGHTER_IDS.length);
  }, 15_000);

  it('首版 4 職業 advanced 對 basic 打 10 場固定 seed 比賽，至少贏 7 場', () => {
    let advancedWins = 0;
    for (let i = 0; i < 10; i++) {
      const f0 = BASE_FIGHTER_IDS[i % BASE_FIGHTER_IDS.length]!;
      const f1 = BASE_FIGHTER_IDS[(i + 1) % BASE_FIGHTER_IDS.length]!;
      const res = runAiMatch(f0, 'advanced', f1, 'basic', 5000 + i * 17, 30_000);
      expect(res.finished).toBe(true);
      expect(res.invalidMoves).toBe(0);
      if (res.winner === 0) advancedWins += 1;
    }
    expect(advancedWins).toBeGreaterThanOrEqual(7);
  });

  it('全 12 職業 advanced 對 basic（含新增 8 職業鏡像與交叉對局）維持顯著勝率與實戰防禦率優勢', () => {
    let mirrorWins = 0;
    let advGuards = 0;
    let advHits = 0;
    let basicGuards = 0;
    let basicHits = 0;

    // 12 場鏡像對局（涵蓋全部 12 職業，排除職業剋制干擾）
    for (let i = 0; i < FIGHTER_IDS.length; i++) {
      const f = FIGHTER_IDS[i]!;
      const res = runAiMatch(f, 'advanced', f, 'basic', 6100 + i * 31, 30_000);
      expect(res.finished, `mirror ${f} should finish`).toBe(true);
      expect(res.invalidMoves, `mirror ${f} invalidMoves`).toBe(0);
      if (res.winner === 0) mirrorWins += 1;
      advGuards += res.guards[0];
      advHits += res.hitsTaken[0];
      basicGuards += res.guards[1];
      basicHits += res.hitsTaken[1];
    }

    // 8 場新增職業交叉對局（全 8 位新職業皆出戰）
    let crossWins = 0;
    for (let i = 0; i < EXPANSION_FIGHTER_IDS.length; i++) {
      const f0 = EXPANSION_FIGHTER_IDS[i]!;
      const f1 = EXPANSION_FIGHTER_IDS[(i + 3) % EXPANSION_FIGHTER_IDS.length]!;
      const res = runAiMatch(f0, 'advanced', f1, 'basic', 7200 + i * 29, 30_000);
      expect(res.finished, `cross ${f0} vs ${f1} should finish`).toBe(true);
      expect(res.invalidMoves, `cross ${f0} vs ${f1} invalidMoves`).toBe(0);
      if (res.winner === 0) crossWins += 1;
      advGuards += res.guards[0];
      advHits += res.hitsTaken[0];
      basicGuards += res.guards[1];
      basicHits += res.hitsTaken[1];
    }

    const totalWins = mirrorWins + crossWins;
    const advGuardRate = advGuards / Math.max(1, advGuards + advHits);
    const basicGuardRate = basicGuards / Math.max(1, basicGuards + basicHits);

    expect(mirrorWins).toBeGreaterThanOrEqual(9);
    expect(crossWins).toBeGreaterThanOrEqual(6);
    expect(totalWins / 20).toBeGreaterThanOrEqual(0.75);
    expect(advGuardRate).toBeGreaterThan(basicGuardRate * 2);
  });

  it('面對同一組腳本重擊，advanced 的防禦率於首版與新增職業皆顯著高於 basic', () => {
    // 首版基準：firefighter heavy（startup 18, reach 2.4m）於 2.1m 對 chef
    const baseBasic = measureGuardRateAgainstHeavy('firefighter', 'chef', 2.1, 'basic', 20, 9000);
    const baseAdv = measureGuardRateAgainstHeavy('firefighter', 'chef', 2.1, 'advanced', 20, 9000);
    expect(baseAdv).toBeGreaterThan(baseBasic);
    expect(baseAdv).toBeGreaterThanOrEqual(0.5);

    // 新增職業：lumberjack heavy（startup 22, reach 2.6m，無破防／震波）於 2.35m 對多組新職業
    const expDefenders: readonly FighterId[] = ['police', 'mechanic', 'boxer', 'lumberjack'];
    let expBasicSum = 0;
    let expAdvSum = 0;
    for (let i = 0; i < expDefenders.length; i++) {
      const def = expDefenders[i]!;
      const b = measureGuardRateAgainstHeavy('lumberjack', def, 2.35, 'basic', 15, 9300 + i * 50);
      const a = measureGuardRateAgainstHeavy('lumberjack', def, 2.35, 'advanced', 15, 9300 + i * 50);
      expect(a, `${def} advanced guard rate should exceed basic`).toBeGreaterThan(b);
      expBasicSum += b;
      expAdvSum += a;
    }
    const expBasicAvg = expBasicSum / expDefenders.length;
    const expAdvAvg = expAdvSum / expDefenders.length;
    expect(expAdvAvg).toBeGreaterThan(expBasicAvg + 0.3);
    expect(expAdvAvg).toBeGreaterThanOrEqual(0.6);
  });
});
