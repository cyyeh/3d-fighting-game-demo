/**
 * 12-expansion：鎖定式必殺技（命中／被防／揮空）與 8 位新職業決定性重播。
 */

import { describe, expect, it } from 'vitest';

import type { CombatEvent, FighterId } from '../../src/types/combat';
import type { InputButton, PlayerInputState } from '../../src/types/input';
import { EXPANSION_FIGHTER_IDS } from '../../src/types/combat';
import { FIGHTER_TUNING, createCombatSimulation, createMatchConfig, createRng, getMoveFrameData } from '../../src/core';
import { ARENA_GEOMETRY } from '../../src/types/stage';
import { VIEW_YAW, eventsOf, fighter, hitsBy, makeInput, mutable, run, setPositions, startFighting, step } from './expansionHelpers';

type LockFighter = 'police' | 'mechanic' | 'courier' | 'boxer' | 'lumberjack';
const LOCK_FIGHTERS: readonly LockFighter[] = ['police', 'mechanic', 'courier', 'boxer', 'lumberjack'];

describe('鎖定式必殺技：命中全段、被防跳 whiffJumpTo、揮空跳 whiffJumpTo', () => {
  for (const id of LOCK_FIGHTERS) {
    const data = getMoveFrameData(`${id}:ultimate`);
    const whiff = data.whiffJumpTo!;

    it(`${id}:ultimate 命中 ${data.windows.length} 段、名目總傷 310、終段 ${data.windows.at(-1)!.reaction}`, () => {
      const sim = startFighting(id, 'chef');
      setPositions(sim, -0.6, 0.6);
      mutable(sim).fighters[0].meter = 100;
      const hp0 = fighter(sim, 1).hp;
      const evs = run(sim, data.totalFrames + 120, { pressed: ['ultimate'] });
      expect(eventsOf(evs, 'ultimate_start')).toHaveLength(1);
      const hits = hitsBy(evs, 0, `${id}:ultimate`);
      expect(hits).toHaveLength(data.windows.length);
      expect(hits.at(-1)?.reaction).toBe(data.windows.at(-1)!.reaction);
      // 幀數據名目總傷 310；實際傷害經連段補正，扣血 = 各段 hit 事件傷害總和
      expect(data.windows.reduce((a, w) => a + w.damage, 0)).toBe(310);
      expect(hp0 - fighter(sim, 1).hp).toBe(hits.reduce((a, h) => a + h.damage, 0));
      expect(fighter(sim, 0).meter).toBe(0);
    });

    it(`${id}:ultimate 被防禦：鎖定段被擋後跳至 ${whiff}，只削 10% 鎖定傷害`, () => {
      const sim = startFighting(id, 'chef');
      setPositions(sim, -0.6, 0.6);
      mutable(sim).fighters[0].meter = 100;
      const hp0 = fighter(sim, 1).hp;
      const evs: CombatEvent[] = [...step(sim, { pressed: ['ultimate'] }, { held: ['guard'] })];
      let jumped = false;
      for (let i = 0; i < 60 && !jumped; i++) {
        evs.push(...step(sim, undefined, { held: ['guard'] }));
        jumped = fighter(sim, 0).action.moveId === `${id}:ultimate` && fighter(sim, 0).action.frame >= whiff;
      }
      expect(jumped).toBe(true);
      expect(eventsOf(evs, 'guard')).toHaveLength(1);
      expect(hitsBy(evs, 0)).toHaveLength(0);
      expect(hp0 - fighter(sim, 1).hp).toBe(Math.round(data.windows[0]!.damage * 0.1));
    });

    it(`${id}:ultimate 揮空：鎖定窗結束後直接跳至 ${whiff}`, () => {
      const sim = startFighting(id, 'chef');
      setPositions(sim, -5, 5);
      mutable(sim).fighters[0].meter = 100;
      step(sim, { pressed: ['ultimate'] });
      const lockEnd = data.windows[0]!.end;
      let jumpedFrom = -1;
      for (let i = 0; i < 60 && jumpedFrom < 0; i++) {
        const prev = fighter(sim, 0).action.frame;
        step(sim);
        if (fighter(sim, 0).action.frame - prev > 1) jumpedFrom = prev;
      }
      expect(jumpedFrom).toBe(lockEnd);
      expect(fighter(sim, 0).action.frame).toBe(whiff);
    });
  }

  it('伐木工必殺 0–24 霸體、警員必殺 0–30 霸體：起手被打不中斷', () => {
    for (const id of ['lumberjack', 'police'] as const) {
      const sim = startFighting(id, 'chef');
      setPositions(sim, -0.6, 0.6);
      mutable(sim).fighters[0].meter = 100;
      const evs: CombatEvent[] = [];
      // 對手輕攻擊 active 落在必殺無敵結束後第 1 幀（霸體區間內）
      const inv = getMoveFrameData(`${id}:ultimate`).invulnerable![1];
      const startup = getMoveFrameData('chef:light_1').startup;
      evs.push(...step(sim, { pressed: ['ultimate'] }));
      while (fighter(sim, 0).action.frame < inv + 1 - startup) evs.push(...step(sim));
      evs.push(...run(sim, 140, undefined, { pressed: ['light'] }));
      expect(eventsOf(evs, 'super_armor_absorb').some((e) => e.slot === 0)).toBe(true);
      expect(hitsBy(evs, 1)).toHaveLength(0);
      expect(hitsBy(evs, 0, `${id}:ultimate`).length).toBeGreaterThan(0);
    }
  });
});

describe('8 位新職業決定性重播', () => {
  const BUTTONS: InputButton[] = ['light', 'heavy', 'skill_1', 'skill_2', 'skill_3', 'ultimate', 'guard', 'jump', 'dash'];

  const replay = (f0: FighterId, f1: FighterId, seed: number) => {
    const sim = createCombatSimulation(createMatchConfig({ fighters: [f0, f1], seed }));
    const rng = createRng(seed * 7 + 1);
    const events: CombatEvent[] = [];
    let maxRadius = 0;
    let mechanicInRange = true;
    for (let t = 1; t <= 3000; t++) {
      const random = (): PlayerInputState => {
        const angle = rng.next() * Math.PI * 2;
        const mag = rng.next() < 0.7 ? 1 : 0;
        const pressed: InputButton[] = [];
        const held: InputButton[] = [];
        if (rng.next() < 0.14) pressed.push(BUTTONS[rng.int(BUTTONS.length)]!);
        if (rng.next() < 0.1) held.push('guard');
        return makeInput(t, { move: { x: Math.cos(angle) * mag, y: Math.sin(angle) * mag }, pressed, held });
      };
      if (t % 500 === 0) {
        mutable(sim).fighters[0].meter = 100;
        mutable(sim).fighters[1].meter = 100;
      }
      events.push(...sim.step({ tick: t, players: [random(), random()], viewYaw: VIEW_YAW }));
      for (const f of sim.state.fighters) {
        maxRadius = Math.max(maxRadius, Math.hypot(f.position.x, f.position.z));
        if (f.mechanic.value < 0 || f.mechanic.value > 100 || Number.isNaN(f.mechanic.value)) mechanicInRange = false;
        if (f.hp < 0 || f.hp > FIGHTER_TUNING[f.fighterId].maxHp) mechanicInRange = false;
      }
    }
    return { state: JSON.stringify(sim.state), events: JSON.stringify(events), list: events, maxRadius, mechanicInRange };
  };

  EXPANSION_FIGHTER_IDS.forEach((id, i) => {
    const opponent = EXPANSION_FIGHTER_IDS[(i + 1) % EXPANSION_FIGHTER_IDS.length]!;
    it(`${id} vs ${opponent}：相同 seed 與腳本輸入跑 3000 tick 兩次完全相同`, () => {
      const a = replay(id, opponent, 2000 + i);
      const b = replay(id, opponent, 2000 + i);
      expect(a.state).toBe(b.state);
      expect(a.events).toBe(b.events);
      expect(a.maxRadius).toBeLessThanOrEqual(ARENA_GEOMETRY.combatRadius + 1e-6);
      expect(a.mechanicInRange).toBe(true);
      expect(a.list.some((e) => e.type === 'move_start' && e.moveId.startsWith(`${id}:`))).toBe(true);
    });
  });
});
