import { describe, expect, it } from 'vitest';

import {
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

function runAiMatch(
  f0: FighterId,
  d0: AIDifficulty,
  f1: FighterId,
  d1: AIDifficulty,
  seed: number,
  maxTicks = 30_000,
): { winner: PlayerSlot | null; ticks: number; finished: boolean; invalidMoves: number } {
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

    sim.step({ tick: t, players: [in0, in1], viewYaw: VIEW_YAW });
    if (sim.state.phase === 'match_end') {
      return { winner: sim.state.winner, ticks: t, finished: true, invalidMoves };
    }
  }
  return { winner: sim.state.winner, ticks: maxTicks, finished: false, invalidMoves };
}

describe('驗收 11：PvE AI 決定性、可用性、完賽、強弱差與螢幕軸反轉換', () => {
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

  it('相同 seed 的 AI 輸出序列完全相同（含 reset）', () => {
    const runSeq = (): string => {
      const sim = createCombatSimulation(
        createMatchConfig({ fighters: ['surgeon', 'chef'], seed: 555 }),
      );
      const ai0 = createPveController('advanced', 555);
      const ai1 = createPveController('basic', 555);
      const seq: PlayerInputState[] = [];
      for (let t = 1; t <= 400; t++) {
        const i0 = ai0.decide(sim.state, 0, VIEW_YAW);
        const i1 = ai1.decide(sim.state, 1, VIEW_YAW);
        seq.push(i0, i1);
        sim.step({ tick: t, players: [i0, i1], viewYaw: VIEW_YAW });
      }
      return JSON.stringify(seq);
    };

    expect(runSeq()).toBe(runSeq());
  });

  it('4 職業 AI 對 AI 皆只出 canStartMove 為真的招，且都在 30,000 tick 內打到 match_end', () => {
    const pairs: readonly [FighterId, FighterId][] = [
      ['chef', 'firefighter'],
      ['surgeon', 'worker'],
      ['firefighter', 'surgeon'],
      ['worker', 'chef'],
    ];

    for (let i = 0; i < pairs.length; i++) {
      const [f0, f1] = pairs[i]!;
      const res = runAiMatch(f0, 'advanced', f1, 'advanced', 1000 + i, 30_000);
      expect(res.finished, `${f0} vs ${f1} should finish within 30,000 ticks`).toBe(true);
      expect(res.invalidMoves, `${f0} vs ${f1} should never attempt unavailable moves`).toBe(0);
    }
  });

  it('advanced 對 basic 打 10 場固定 seed 比賽，至少贏 7 場', () => {
    let advancedWins = 0;
    for (let i = 0; i < 10; i++) {
      const f0 = FIGHTER_IDS[i % 4]!;
      const f1 = FIGHTER_IDS[(i + 1) % 4]!;
      // slot 0 = advanced, slot 1 = basic
      const res = runAiMatch(f0, 'advanced', f1, 'basic', 5000 + i * 17, 30_000);
      expect(res.finished).toBe(true);
      expect(res.invalidMoves).toBe(0);
      if (res.winner === 0) advancedWins += 1;
    }
    expect(advancedWins).toBeGreaterThanOrEqual(7);
  });

  it('面對同一組腳本攻擊，advanced 的防禦率高於 basic', () => {
    const measureGuards = (difficulty: AIDifficulty): number => {
      let guardedCount = 0;
      for (let trial = 0; trial < 20; trial++) {
        const sim = createCombatSimulation(
          createMatchConfig({ fighters: ['firefighter', 'chef'], seed: 9000 + trial }),
        );
        const ai = createPveController(difficulty, 9000 + trial);
        while (sim.state.phase === 'round_intro') {
          const t = sim.state.tick + 1;
          sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
        }

        // 將雙方置於消防員重擊（startup 18, arc r=2.0 + 0.4 = 2.4m）觸及內但超出主廚快拳立即打斷距離
        const ms = sim.state as unknown as MatchState;
        ms.fighters[0].position.x = -1.05;
        ms.fighters[1].position.x = 1.05; // 距離 2.1m

        for (let i = 0; i < 25; i++) {
          const t = sim.state.tick + 1;
          ai.decide(sim.state, 1, VIEW_YAW);
          sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
        }

        // 讓 P1 先施放 heavy（startup 18）；給 AI 自由回應（排除 AI 提早衝刺或出招打斷前的站位）
        ms.fighters[0].position.x = -1.05;
        ms.fighters[1].position.x = 1.05;
        ms.fighters[1].action.state = 'idle';
        ms.fighters[1].action.loop = true;
        ms.fighters[1].action.totalFrames = 0;

        let blocked = false;
        for (let f = 0; f < 30; f++) {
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
      return guardedCount / 20;
    };

    const basicRate = measureGuards('basic');
    const advancedRate = measureGuards('advanced');
    expect(advancedRate).toBeGreaterThan(basicRate);
    expect(advancedRate).toBeGreaterThanOrEqual(0.5);
  });
});
