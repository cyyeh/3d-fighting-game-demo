import { describe, expect, it } from 'vitest';

import type { CombatEvent, CombatSimulation, MatchState } from '../../src/types/combat';
import {
  INPUT_BUTTONS,
  neutralInput,
  type ButtonState,
  type InputButton,
  type PlayerInputState,
} from '../../src/types/input';
import {
  CORE_CONSTANTS,
  createCombatSimulation,
  createMatchConfig,
} from '../../src/core';

const VIEW_YAW = Math.PI;

function press(tick: number, btn: InputButton): PlayerInputState {
  const buttons = {} as Record<InputButton, ButtonState>;
  for (const b of INPUT_BUTTONS) {
    buttons[b] = { held: b === btn, pressed: b === btn, released: false };
  }
  return { tick, move: { x: 0, y: 0 }, buttons, source: 'keyboard' };
}

function stepNeutral(sim: CombatSimulation, count: number): CombatEvent[] {
  const out: CombatEvent[] = [];
  for (let i = 0; i < count; i++) {
    const t = sim.state.tick + 1;
    out.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
  }
  return out;
}

describe('驗收 9：BO3 回合流程、KO 慢動作、時間到與雙 KO 平手', () => {
  it('KO → slow_motion (0.3) → round_end → 下一回合保留氣量重置 → 2 勝進 match_end', () => {
    const config = createMatchConfig({
      fighters: ['chef', 'worker'],
      rules: { roundsToWin: 2, roundTimeSeconds: 60 },
      seed: 10,
    });
    const sim = createCombatSimulation(config);

    // 開局 intro 90 幀
    const introEvs = stepNeutral(sim, CORE_CONSTANTS.ROUND_INTRO_FRAMES);
    expect(introEvs.some((e) => e.type === 'round_start' && e.round === 1)).toBe(true);
    expect(introEvs.some((e) => e.type === 'round_fight' && e.round === 1)).toBe(true);
    expect(sim.state.phase).toBe('fighting');

    const finishRoundWithP1Ko = (): CombatEvent[] => {
      const ms = sim.state as unknown as MatchState;
      ms.fighters[0].position.x = -0.5;
      ms.fighters[1].position.x = 0.5;
      ms.fighters[1].hp = 20;
      ms.fighters[0].meter = 55;
      const evs: CombatEvent[] = [];
      let t = sim.state.tick + 1;
      evs.push(...sim.step({ tick: t, players: [press(t, 'light'), neutralInput(t)], viewYaw: VIEW_YAW }));
      for (let i = 0; i < 15; i++) {
        t = sim.state.tick + 1;
        evs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
        if (sim.state.phase === 'ko') break;
      }
      return evs;
    };

    // 第 1 回合 KO
    const koEvs = finishRoundWithP1Ko();
    expect(sim.state.phase).toBe('ko');
    expect(sim.state.timeScale).toBe(CORE_CONSTANTS.KO_TIME_SCALE);
    expect(koEvs.some((e) => e.type === 'ko' && e.winner === 0 && e.loser === 1)).toBe(true);
    expect(
      koEvs.some(
        (e) =>
          e.type === 'slow_motion' &&
          e.timeScale === CORE_CONSTANTS.KO_TIME_SCALE &&
          e.durationFrames === CORE_CONSTANTS.KO_SLOWMO_FRAMES,
      ),
    ).toBe(true);

    // 45 幀慢動作結束後 timeScale 回到 1
    stepNeutral(sim, CORE_CONSTANTS.KO_SLOWMO_FRAMES);
    expect(sim.state.timeScale).toBe(1);
    expect(sim.state.phase).toBe('ko');

    // KO 剩餘幀數結束 → round_end
    const toRoundEnd = stepNeutral(sim, CORE_CONSTANTS.KO_FRAMES - CORE_CONSTANTS.KO_SLOWMO_FRAMES);
    expect(sim.state.phase).toBe('round_end');
    expect(toRoundEnd.some((e) => e.type === 'round_end')).toBe(true);
    expect(sim.state.roundWins).toEqual([1, 0]);
    expect(sim.state.fighters[0].action.state).toBe('victory');
    expect(sim.state.fighters[1].action.state).toBe('defeat');

    const meterBeforeR2 = sim.state.fighters[0].meter;
    expect(meterBeforeR2).toBeGreaterThanOrEqual(55);

    // round_end 結束 → 第 2 回合 round_intro（保留氣量，重置血量與位置）
    const toR2 = stepNeutral(sim, CORE_CONSTANTS.ROUND_END_FRAMES);
    expect(sim.state.phase).toBe('round_intro');
    expect(sim.state.round).toBe(2);
    expect(toR2.some((e) => e.type === 'round_start' && e.round === 2)).toBe(true);
    expect(sim.state.fighters[0].meter).toBe(meterBeforeR2);
    expect(sim.state.fighters[1].hp).toBe(sim.state.fighters[1].maxHp);
    expect(sim.state.fighters[0].position.x).toBe(-3.5);
    expect(sim.state.fighters[1].position.x).toBe(3.5);

    // 第 2 回合開打並讓 P1 再度 KO → match_end
    stepNeutral(sim, CORE_CONSTANTS.ROUND_INTRO_FRAMES);
    finishRoundWithP1Ko();
    stepNeutral(sim, CORE_CONSTANTS.KO_FRAMES);
    const toMatchEnd = stepNeutral(sim, CORE_CONSTANTS.ROUND_END_FRAMES);
    expect(sim.state.phase).toBe('match_end');
    expect(sim.state.winner).toBe(0);
    expect(sim.state.roundWins).toEqual([2, 0]);
    expect(toMatchEnd.some((e) => e.type === 'match_end' && e.winner === 0)).toBe(true);

    // reset() 完整重置
    sim.reset(config);
    expect(sim.state.tick).toBe(0);
    expect(sim.state.round).toBe(1);
    expect(sim.state.phase).toBe('round_intro');
    expect(sim.state.roundWins).toEqual([0, 0]);
    expect(sim.state.fighters[0].meter).toBe(0);
  });

  it('時間到依 hp / maxHp 比例判勝', () => {
    // surgeon maxHp = 950 vs worker maxHp = 1100
    const sim = createCombatSimulation(
      createMatchConfig({
        fighters: ['surgeon', 'worker'],
        rules: { roundsToWin: 2, roundTimeSeconds: 1 },
        seed: 20,
      }),
    );
    stepNeutral(sim, CORE_CONSTANTS.ROUND_INTRO_FRAMES);
    const ms = sim.state as unknown as MatchState;
    // surgeon: 855 / 950 = 0.90；worker: 880 / 1100 = 0.80（絕對血量較高但比例較低）
    ms.fighters[0].hp = 855;
    ms.fighters[1].hp = 880;

    const evs = stepNeutral(sim, 60);
    expect(evs.some((e) => e.type === 'time_up')).toBe(true);
    const re = evs.find((e) => e.type === 'round_end');
    expect(re).toBeDefined();
    if (re && re.type === 'round_end') {
      expect(re.result.reason).toBe('timeout');
      expect(re.result.winner).toBe(0); // surgeon 比例較高勝出
    }

    // 比例相同則平手，雙方各 +1 勝且皆進 defeat
    const simDraw = createCombatSimulation(
      createMatchConfig({
        fighters: ['chef', 'firefighter'],
        rules: { roundsToWin: 2, roundTimeSeconds: 1 },
        seed: 21,
      }),
    );
    stepNeutral(simDraw, CORE_CONSTANTS.ROUND_INTRO_FRAMES);
    const drawEvs = stepNeutral(simDraw, 60);
    const drawRe = drawEvs.find((e) => e.type === 'round_end');
    expect(drawRe).toBeDefined();
    if (drawRe && drawRe.type === 'round_end') {
      expect(drawRe.result.reason).toBe('timeout');
      expect(drawRe.result.winner).toBeNull();
    }
    expect(simDraw.state.roundWins).toEqual([1, 1]);
    expect(simDraw.state.fighters[0].action.state).toBe('defeat');
    expect(simDraw.state.fighters[1].action.state).toBe('defeat');
  });

  it('時間到後，victory / defeat 在回合重置前完整到達 normalized === 1（與 KO 路徑一致）', () => {
    const sim = createCombatSimulation(
      createMatchConfig({
        fighters: ['chef', 'worker'],
        rules: { roundsToWin: 2, roundTimeSeconds: 1 },
        seed: 22,
      }),
    );
    stepNeutral(sim, CORE_CONSTANTS.ROUND_INTRO_FRAMES);
    const ms = sim.state as unknown as MatchState;
    ms.fighters[1].hp = 500;

    // 第 60 幀時間到轉進 round_end
    stepNeutral(sim, 60);
    expect(sim.state.phase).toBe('round_end');
    expect(sim.state.fighters[0].action.state).toBe('victory');
    expect(sim.state.fighters[1].action.state).toBe('defeat');
    expect(sim.state.fighters[0].action.frame).toBe(1);
    expect(sim.state.fighters[0].action.normalized).toBeCloseTo(1 / CORE_CONSTANTS.ROUND_END_FRAMES, 9);

    // 經過 ROUND_END_FRAMES - 1（89）幀後，重置前最後一幀雙方皆到達 normalized === 1
    stepNeutral(sim, CORE_CONSTANTS.ROUND_END_FRAMES - 1);
    expect(sim.state.phase).toBe('round_end');
    expect(sim.state.fighters[0].action.frame).toBe(CORE_CONSTANTS.ROUND_END_FRAMES);
    expect(sim.state.fighters[0].action.normalized).toBe(1);
    expect(sim.state.fighters[1].action.frame).toBe(CORE_CONSTANTS.ROUND_END_FRAMES);
    expect(sim.state.fighters[1].action.normalized).toBe(1);

    // 再 1 幀即切進第 2 回合 round_intro
    stepNeutral(sim, 1);
    expect(sim.state.phase).toBe('round_intro');
    expect(sim.state.round).toBe(2);
  });

  it('double KO 平手規則：雙方各 +1 勝，雙方都進 defeat，同達 2 勝則 match_end winner = null', () => {
    const sim = createCombatSimulation(
      createMatchConfig({
        fighters: ['chef', 'chef'],
        rules: { roundsToWin: 2, roundTimeSeconds: 60 },
        seed: 30,
      }),
    );

    const triggerDoubleKo = (): CombatEvent[] => {
      stepNeutral(sim, CORE_CONSTANTS.ROUND_INTRO_FRAMES);
      const ms = sim.state as unknown as MatchState;
      ms.fighters[0].position.x = -0.5;
      ms.fighters[1].position.x = 0.5;
      ms.fighters[0].hp = 20;
      ms.fighters[1].hp = 20;
      const evs: CombatEvent[] = [];
      let t = sim.state.tick + 1;
      evs.push(...sim.step({ tick: t, players: [press(t, 'light'), press(t, 'light')], viewYaw: VIEW_YAW }));
      for (let i = 0; i < 15; i++) {
        t = sim.state.tick + 1;
        evs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
        if (sim.state.phase === 'ko') break;
      }
      return evs;
    };

    // 第 1 次 double KO
    const ko1 = triggerDoubleKo();
    expect(ko1.some((e) => e.type === 'ko' && e.winner === null && e.loser === null)).toBe(true);
    stepNeutral(sim, CORE_CONSTANTS.KO_FRAMES);
    expect(sim.state.roundWins).toEqual([1, 1]);
    expect(sim.state.fighters[0].action.state).toBe('defeat');
    expect(sim.state.fighters[1].action.state).toBe('defeat');
    expect(sim.state.results[0]?.reason).toBe('double_ko');

    // 第 2 次 double KO → 雙方同時達 2 勝 → match_end winner = null
    stepNeutral(sim, CORE_CONSTANTS.ROUND_END_FRAMES);
    triggerDoubleKo();
    stepNeutral(sim, CORE_CONSTANTS.KO_FRAMES);
    const endEvs = stepNeutral(sim, CORE_CONSTANTS.ROUND_END_FRAMES);
    expect(sim.state.phase).toBe('match_end');
    expect(sim.state.winner).toBeNull();
    expect(sim.state.roundWins).toEqual([2, 2]);
    expect(endEvs.some((e) => e.type === 'match_end' && e.winner === null)).toBe(true);
  });
});
