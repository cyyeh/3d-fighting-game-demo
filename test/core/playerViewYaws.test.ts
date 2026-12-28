import { describe, expect, it } from 'vitest';

import {
  INPUT_BUTTONS,
  type ButtonState,
  type InputButton,
  type MoveAxes,
  type PlayerInputState,
} from '../../src/types/input';
import { createCombatSimulation, createMatchConfig, createRng } from '../../src/core';

function makeInput(
  tick: number,
  opts?: {
    move?: MoveAxes;
    pressed?: readonly InputButton[];
    held?: readonly InputButton[];
  },
): PlayerInputState {
  const buttons = {} as Record<InputButton, ButtonState>;
  const pressedSet = new Set(opts?.pressed ?? []);
  const heldSet = new Set([...(opts?.held ?? []), ...(opts?.pressed ?? [])]);
  for (const b of INPUT_BUTTONS) {
    buttons[b] = {
      held: heldSet.has(b),
      pressed: pressedSet.has(b),
      released: false,
    };
  }
  return {
    tick,
    move: opts?.move ?? { x: 0, y: 0 },
    buttons,
    source: 'keyboard',
  };
}

function scriptedPair(tick: number, rng: ReturnType<typeof createRng>): [PlayerInputState, PlayerInputState] {
  const btns: readonly InputButton[] = ['light', 'heavy', 'skill_1', 'skill_2', 'skill_3', 'guard', 'jump', 'dash'];
  const build = (): PlayerInputState => {
    const angle = rng.next() * Math.PI * 2;
    const mag = rng.next() < 0.75 ? 1 : 0;
    const pressed: InputButton[] = [];
    const held: InputButton[] = [];
    if (rng.next() < 0.14) pressed.push(btns[rng.int(btns.length)]!);
    if (rng.next() < 0.08) held.push('guard');
    return makeInput(tick, {
      move: { x: Math.cos(angle) * mag, y: Math.sin(angle) * mag },
      pressed,
      held,
    });
  };
  return [build(), build()];
}

describe('SimulationInput.playerViewYaws', () => {
  it('相容性：只傳 viewYaw、傳 [v, v] 與明確傳 undefined 逐幀 state 與事件完全相同（≥ 600 幀）', () => {
    const cfg = createMatchConfig({ mode: 'pvp', fighters: ['chef', 'police'], seed: 2026 });
    const simA = createCombatSimulation(cfg);
    const simB = createCombatSimulation(cfg);
    const simC = createCombatSimulation(cfg);

    const rng = createRng(777);
    let fightingFrames = 0;

    for (let tick = 1; tick <= 800; tick++) {
      const players = scriptedPair(tick, rng);
      const yaw = Math.PI * Math.sin(tick * 0.017);

      const evA = simA.step({ tick, players, viewYaw: yaw });
      const evB = simB.step({ tick, players, viewYaw: yaw, playerViewYaws: [yaw, yaw] });
      const evC = simC.step({ tick, players, viewYaw: yaw, playerViewYaws: undefined });

      expect(evB).toEqual(evA);
      expect(evC).toEqual(evA);
      expect(simB.state).toEqual(simA.state);
      expect(simC.state).toEqual(simA.state);

      if (simA.state.phase === 'fighting') fightingFrames += 1;
    }

    expect(fightingFrames).toBeGreaterThanOrEqual(600);
  });

  it('獨立性：P1 playerViewYaws[0] = π、P2 playerViewYaws[1] = 0 同推螢幕上，P1 朝 -Z、P2 朝 +Z，且相較 [π, π] 僅 P2 軌跡不同', () => {
    const cfg = createMatchConfig({ mode: 'pvp', fighters: ['chef', 'firefighter'], seed: 101 });
    const simSplit = createCombatSimulation(cfg);
    const simSame = createCombatSimulation(cfg);

    // 推進通過 round_intro 進入 fighting
    let tick = 0;
    while (simSplit.state.phase === 'round_intro') {
      tick += 1;
      const idle: [PlayerInputState, PlayerInputState] = [makeInput(tick), makeInput(tick)];
      simSplit.step({ tick, players: idle, viewYaw: Math.PI, playerViewYaws: [Math.PI, 0] });
      simSame.step({ tick, players: idle, viewYaw: Math.PI, playerViewYaws: [Math.PI, Math.PI] });
    }
    expect(simSplit.state.phase).toBe('fighting');

    const startP1Z = simSplit.state.fighters[0].position.z;
    const startP2Z = simSplit.state.fighters[1].position.z;

    for (let i = 0; i < 30; i++) {
      tick += 1;
      const upMove: MoveAxes = { x: 0, y: 1 };
      const players: [PlayerInputState, PlayerInputState] = [
        makeInput(tick, { move: upMove }),
        makeInput(tick, { move: upMove }),
      ];
      simSplit.step({ tick, players, viewYaw: Math.PI, playerViewYaws: [Math.PI, 0] });
      simSame.step({ tick, players, viewYaw: Math.PI, playerViewYaws: [Math.PI, Math.PI] });

      // P1 位置與 [π, π] 對照組逐幀完全一致
      expect(simSplit.state.fighters[0].position).toEqual(simSame.state.fighters[0].position);
      // P2 位置與對照組不同（朝相反 Z 方向移動）
      expect(simSplit.state.fighters[1].position.z).not.toEqual(simSame.state.fighters[1].position.z);
    }

    // P1 朝 -Z、P2 朝 +Z
    expect(simSplit.state.fighters[0].position.z).toBeLessThan(startP1Z - 0.5);
    expect(simSplit.state.fighters[1].position.z).toBeGreaterThan(startP2Z + 0.5);
    // 對照組 P2 亦朝 -Z
    expect(simSame.state.fighters[1].position.z).toBeLessThan(startP2Z - 0.5);
  });

  it('決定性：兩個模擬以相同但彼此不同的欄位 yaw 序列跑 1,200 幀，逐幀 state 與事件完全相等', () => {
    const cfg = createMatchConfig({ mode: 'pvp', fighters: ['courier', 'scientist'], seed: 4242 });
    const sim1 = createCombatSimulation(cfg);
    const sim2 = createCombatSimulation(cfg);

    const rng = createRng(314159);
    for (let tick = 1; tick <= 1200; tick++) {
      const players = scriptedPair(tick, rng);
      const yaw0 = Math.atan2(Math.sin(tick * 0.023), Math.cos(tick * 0.023));
      const yaw1 = Math.atan2(Math.sin(tick * 0.031 + 1.1), Math.cos(tick * 0.031 + 1.1));

      const ev1 = sim1.step({ tick, players, viewYaw: yaw0, playerViewYaws: [yaw0, yaw1] });
      const ev2 = sim2.step({ tick, players, viewYaw: yaw0, playerViewYaws: [yaw0, yaw1] });

      expect(ev2).toEqual(ev1);
      expect(sim2.state).toEqual(sim1.state);
    }
  });
});
