/**
 * 12-expansion 核心測試共用輔助（非測試檔）：腳本輸入、開打、定位與事件收集。
 */

import type {
  CombatEvent,
  CombatEventOf,
  CombatEventType,
  CombatSimulation,
  FighterId,
  FighterState,
  MatchState,
  PlayerSlot,
  StatusEffectKind,
} from '../../src/types/combat';
import {
  INPUT_BUTTONS,
  neutralInput,
  type ButtonState,
  type InputButton,
  type MoveAxes,
  type PlayerInputState,
} from '../../src/types/input';
import { createCombatSimulation, createMatchConfig } from '../../src/core';

export const VIEW_YAW = Math.PI; // 鏡頭朝 -Z：螢幕右 = +X，螢幕上 = -Z

export interface InputSpec {
  move?: MoveAxes;
  pressed?: readonly InputButton[];
  held?: readonly InputButton[];
}

export function makeInput(tick: number, opts?: InputSpec): PlayerInputState {
  const buttons = {} as Record<InputButton, ButtonState>;
  const pressedSet = new Set(opts?.pressed ?? []);
  const heldSet = new Set([...(opts?.held ?? []), ...(opts?.pressed ?? [])]);
  for (const b of INPUT_BUTTONS) {
    buttons[b] = { held: heldSet.has(b), pressed: pressedSet.has(b), released: false };
  }
  return { tick, move: opts?.move ?? { x: 0, y: 0 }, buttons, source: 'keyboard' };
}

/** 建立對局並推進到 fighting 階段。 */
export function startFighting(f0: FighterId, f1: FighterId, seed = 100): CombatSimulation {
  const sim = createCombatSimulation(createMatchConfig({ fighters: [f0, f1], seed }));
  while (sim.state.phase === 'round_intro') {
    const t = sim.state.tick + 1;
    sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
  }
  return sim;
}

/** 測試用可變狀態（僅測試調整初始條件）。 */
export function mutable(sim: CombatSimulation): MatchState {
  return sim.state as unknown as MatchState;
}

export function fighter(sim: CombatSimulation, slot: PlayerSlot): FighterState {
  return mutable(sim).fighters[slot];
}

/** 將雙方放在 x 軸上（z = 0）。 */
export function setPositions(sim: CombatSimulation, x0: number, x1: number, z0 = 0, z1 = 0): MatchState {
  const ms = mutable(sim);
  ms.fighters[0].position.x = x0;
  ms.fighters[0].position.z = z0;
  ms.fighters[1].position.x = x1;
  ms.fighters[1].position.z = z1;
  return ms;
}

/** 推進 1 tick；回傳本 tick 事件。 */
export function step(sim: CombatSimulation, p0?: InputSpec, p1?: InputSpec): readonly CombatEvent[] {
  const t = sim.state.tick + 1;
  return sim.step({
    tick: t,
    players: [p0 ? makeInput(t, p0) : neutralInput(t), p1 ? makeInput(t, p1) : neutralInput(t)],
    viewYaw: VIEW_YAW,
  });
}

/** 推進 n tick（輸入保持不變但 pressed 只在第一 tick 生效）。 */
export function run(
  sim: CombatSimulation,
  n: number,
  p0?: InputSpec,
  p1?: InputSpec,
  out: CombatEvent[] = [],
): CombatEvent[] {
  for (let i = 0; i < n; i++) {
    const first = i === 0;
    out.push(
      ...step(
        sim,
        p0 ? { move: p0.move, held: p0.held, pressed: first ? p0.pressed : undefined } : undefined,
        p1 ? { move: p1.move, held: p1.held, pressed: first ? p1.pressed : undefined } : undefined,
      ),
    );
  }
  return out;
}

export function eventsOf<T extends CombatEventType>(evs: readonly CombatEvent[], type: T): CombatEventOf<T>[] {
  return evs.filter((e): e is CombatEventOf<T> => e.type === type);
}

export function hitsBy(evs: readonly CombatEvent[], attacker: PlayerSlot, moveId?: string): CombatEventOf<'hit'>[] {
  return eventsOf(evs, 'hit').filter((e) => e.attacker === attacker && (moveId === undefined || e.moveId === moveId));
}

export function statusOf(f: FighterState, kind: StatusEffectKind) {
  return f.statusEffects.find((s) => s.kind === kind);
}

/** 設定機制數值與 active（測試初始條件）。 */
export function setMechanic(sim: CombatSimulation, slot: PlayerSlot, value: number, active = false): void {
  const m = fighter(sim, slot).mechanic;
  m.value = value;
  m.active = active;
}
