import { describe, expect, it } from 'vitest';

import type { CombatEvent, CombatSimulation, FighterId, MatchState } from '../../src/types/combat';
import {
  INPUT_BUTTONS,
  neutralInput,
  type ButtonState,
  type InputButton,
  type MoveAxes,
  type PlayerInputState,
} from '../../src/types/input';
import {
  CORE_CONSTANTS,
  canStartMove,
  createCombatSimulation,
  createMatchConfig,
} from '../../src/core';

const VIEW_YAW = Math.PI;

function makeInput(
  tick: number,
  opts?: { move?: MoveAxes; pressed?: readonly InputButton[]; held?: readonly InputButton[] },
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
  return { tick, move: opts?.move ?? { x: 0, y: 0 }, buttons, source: 'keyboard' };
}

function startFighting(f0: FighterId, f1: FighterId, seed = 100): CombatSimulation {
  const sim = createCombatSimulation(createMatchConfig({ fighters: [f0, f1], seed }));
  while (sim.state.phase === 'round_intro') {
    const t = sim.state.tick + 1;
    sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
  }
  return sim;
}

function setPositions(sim: CombatSimulation, x0: number, x1: number): MatchState {
  const ms = sim.state as unknown as MatchState;
  ms.fighters[0].position.x = x0;
  ms.fighters[0].position.z = 0;
  ms.fighters[1].position.x = x1;
  ms.fighters[1].position.z = 0;
  return ms;
}

describe('驗收 7：四職業專屬招式、職業機制與必殺技', () => {
  describe('中華主廚（chef）', () => {
    it('熱油潑灑生成 hot_oil 區域、施加 burn_slow 且持續扣血不發 hit 事件', () => {
      const sim = startFighting('chef', 'worker');
      setPositions(sim, -2.0, 1.5); // 距離 3.5m，熱油飛到 1.4m 落地形成半徑 1.8m 熱油區涵蓋 P2
      const evs: CombatEvent[] = [];

      let t = sim.state.tick + 1;
      evs.push(...sim.step({ tick: t, players: [makeInput(t, { pressed: ['skill_1'] }), neutralInput(t)], viewYaw: VIEW_YAW }));
      for (let i = 0; i < 65; i++) {
        t = sim.state.tick + 1;
        evs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }

      expect(evs.some((e) => e.type === 'projectile_spawn' && e.kind === 'oil_splash')).toBe(true);
      expect(evs.some((e) => e.type === 'zone_spawn' && e.kind === 'hot_oil')).toBe(true);
      expect(sim.state.fighters[1].statusEffects.some((s) => s.kind === 'burn_slow')).toBe(true);

      // 確認在區域內持續 30 幀會扣血但不發任何 hit 事件
      const hpBefore = sim.state.fighters[1].hp;
      const heatBefore = sim.state.fighters[0].mechanic.value;
      const dotEvs: CombatEvent[] = [];
      for (let i = 0; i < 32; i++) {
        t = sim.state.tick + 1;
        dotEvs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }
      expect(sim.state.fighters[1].hp).toBeLessThan(hpBefore);
      expect(sim.state.fighters[0].mechanic.value).toBeGreaterThan(heatBefore);
      expect(dotEvs.some((e) => e.type === 'hit')).toBe(false);

      // 滿火候時熱油區半徑擴大至 2.7m，且 180 幀未命中後開始降溫
      const simHot = startFighting('chef', 'worker');
      const msHot = setPositions(simHot, -2.0, 2.0);
      msHot.fighters[0].mechanic.value = 100;
      msHot.fighters[0].mechanic.active = true;
      t = simHot.state.tick + 1;
      simHot.step({ tick: t, players: [makeInput(t, { pressed: ['skill_1'] }), neutralInput(t)], viewYaw: VIEW_YAW });
      for (let i = 0; i < 40; i++) {
        t = simHot.state.tick + 1;
        simHot.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      }
      const hotOil = simHot.state.fighters[0].zones.find((z) => z.kind === 'hot_oil');
      expect(hotOil?.radius).toBe(CORE_CONSTANTS.HOT_OIL_ENHANCED_RADIUS);

      // 遠離熱油區 200 幀無命中 → 火候降溫並取消 active
      msHot.fighters[1].position.x = 8.0;
      for (let i = 0; i < 200; i++) {
        t = simHot.state.tick + 1;
        simHot.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      }
      expect(simHot.state.fighters[0].mechanic.value).toBeLessThan(100);
      expect(simHot.state.fighters[0].mechanic.active).toBe(false);
    });

    it('火候滿時猛火翻炒（skill_2）第 4 段生效並消耗火候；未強化時只有 3 段', () => {
      const runSkill2 = (fullHeat: boolean): number => {
        const sim = startFighting('chef', 'worker');
        const ms = setPositions(sim, -1.0, 0.2);
        if (fullHeat) {
          ms.fighters[0].mechanic.value = 100;
          ms.fighters[0].mechanic.active = true;
        }
        const evs: CombatEvent[] = [];
        let t = sim.state.tick + 1;
        evs.push(...sim.step({ tick: t, players: [makeInput(t, { pressed: ['skill_2'] }), neutralInput(t)], viewYaw: VIEW_YAW }));
        for (let i = 0; i < 140; i++) {
          t = sim.state.tick + 1;
          evs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
        }
        if (fullHeat) {
          expect(sim.state.fighters[0].mechanic.active).toBe(false);
        }
        return evs.filter((e) => e.type === 'hit' && e.attacker === 0).length;
      };

      expect(runSkill2(false)).toBe(3);
      expect(runSkill2(true)).toBe(4);
    });

    it('烈火爆炒連斬（ultimate）：鎖定命中 8 段，揮空跳至 whiffJumpTo (126)', () => {
      // 鎖定路徑
      const simHit = startFighting('chef', 'worker');
      const msHit = setPositions(simHit, -1.0, 1.0);
      msHit.fighters[0].meter = 100;
      const hitEvs: CombatEvent[] = [];
      let t = simHit.state.tick + 1;
      hitEvs.push(...simHit.step({ tick: t, players: [makeInput(t, { pressed: ['ultimate'] }), neutralInput(t)], viewYaw: VIEW_YAW }));
      for (let i = 0; i < 260; i++) {
        t = simHit.state.tick + 1;
        hitEvs.push(...simHit.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }
      expect(hitEvs.some((e) => e.type === 'ultimate_start')).toBe(true);
      expect(hitEvs.filter((e) => e.type === 'hit' && e.attacker === 0).length).toBe(8);
      // 必殺技命中攻方不回氣（SPEC §3）
      expect(simHit.state.fighters[0].meter).toBe(0);

      // 被防禦路徑：同樣跳至 whiffJumpTo (126) 並扣 10% 削血
      const simGuard = startFighting('chef', 'worker');
      const msGuard = setPositions(simGuard, -0.8, 0.8);
      msGuard.fighters[0].meter = 100;
      const gStartHp = simGuard.state.fighters[1].hp;
      t = simGuard.state.tick + 1;
      simGuard.step({
        tick: t,
        players: [makeInput(t, { pressed: ['ultimate'] }), makeInput(t, { held: ['guard'] })],
        viewYaw: VIEW_YAW,
      });
      let jumpedOnGuard = false;
      for (let i = 0; i < 25; i++) {
        t = simGuard.state.tick + 1;
        simGuard.step({
          tick: t,
          players: [neutralInput(t), makeInput(t, { held: ['guard'] })],
          viewYaw: VIEW_YAW,
        });
        if (simGuard.state.fighters[0].action.frame >= 126) {
          jumpedOnGuard = true;
          break;
        }
      }
      expect(jumpedOnGuard).toBe(true);
      expect(simGuard.state.fighters[1].hp).toBe(gStartHp - Math.round(40 * 0.1));

      // 揮空路徑
      const simWhiff = startFighting('chef', 'worker');
      const msWhiff = setPositions(simWhiff, -5.0, 5.0);
      msWhiff.fighters[0].meter = 100;
      t = simWhiff.state.tick + 1;
      simWhiff.step({ tick: t, players: [makeInput(t, { pressed: ['ultimate'] }), neutralInput(t)], viewYaw: VIEW_YAW });
      let jumped = false;
      for (let i = 0; i < 30; i++) {
        const prev = simWhiff.state.fighters[0].action.frame;
        t = simWhiff.state.tick + 1;
        simWhiff.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
        const now = simWhiff.state.fighters[0].action.frame;
        if (now - prev > 50 && now >= 126) {
          jumped = true;
          break;
        }
      }
      expect(jumped).toBe(true);
    });
  });

  describe('消防員（firefighter）', () => {
    it('高壓水柱最多命中 5 段、消耗水壓 30 並於停止噴水後回復', () => {
      const sim = startFighting('firefighter', 'worker');
      setPositions(sim, -2.0, 1.0);
      const evs: CombatEvent[] = [];
      let t = sim.state.tick + 1;
      evs.push(...sim.step({ tick: t, players: [makeInput(t, { pressed: ['skill_1'] }), neutralInput(t)], viewYaw: VIEW_YAW }));
      expect(sim.state.fighters[0].mechanic.value).toBe(70);

      for (let i = 0; i < 120; i++) {
        t = sim.state.tick + 1;
        evs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }
      const waterHits = evs.filter((e) => e.type === 'hit' && e.source === 'projectile');
      expect(waterHits.length).toBeGreaterThanOrEqual(4);
      expect(waterHits.length).toBeLessThanOrEqual(5);
      // 經過噴水停止與 30 幀延遲後水壓應開始回復
      expect(sim.state.fighters[0].mechanic.value).toBeGreaterThan(70);

      // 水壓不足（< 30）時水柱壽命減半為 18 幀；防禦中亦會被推離
      const simWeak = startFighting('firefighter', 'worker');
      const msW = setPositions(simWeak, -2.0, 0.5);
      msW.fighters[0].mechanic.value = 20;
      const startX1 = msW.fighters[1].position.x;
      t = simWeak.state.tick + 1;
      simWeak.step({
        tick: t,
        players: [makeInput(t, { pressed: ['skill_1'] }), makeInput(t, { held: ['guard'] })],
        viewYaw: VIEW_YAW,
      });
      let sawWeakLifetime = false;
      for (let i = 0; i < 40; i++) {
        t = simWeak.state.tick + 1;
        simWeak.step({
          tick: t,
          players: [neutralInput(t), makeInput(t, { held: ['guard'] })],
          viewYaw: VIEW_YAW,
        });
        const wj = simWeak.state.fighters[0].projectiles.find((p) => p.kind === 'water_jet');
        if (wj && wj.remainingFrames <= 18) sawWeakLifetime = true;
      }
      expect(sawWeakLifetime).toBe(true);
      expect(simWeak.state.fighters[1].position.x).toBeGreaterThan(startX1);
    });

    it('濃煙掩護使對手失去面向追蹤，且有濃煙存在時不可再次施放', () => {
      const sim = startFighting('firefighter', 'chef');
      setPositions(sim, -1.5, 1.5);
      let t = sim.state.tick + 1;
      sim.step({ tick: t, players: [makeInput(t, { pressed: ['skill_3'] }), neutralInput(t)], viewYaw: VIEW_YAW });
      for (let i = 0; i < 32; i++) {
        t = sim.state.tick + 1;
        sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      }
      expect(sim.state.fighters[0].zones.some((z) => z.kind === 'smoke_screen')).toBe(true);
      expect(canStartMove(sim.state.fighters[0], 'skill_3')).toBe(false);

      // 將消防員置於自家煙霧中心內，讓主廚往旁邊移動，驗證主廚面向維持鎖死
      const ms = sim.state as unknown as MatchState;
      const zone = ms.fighters[0].zones[0]!;
      ms.fighters[0].position.x = zone.position.x;
      ms.fighters[0].position.z = zone.position.z;
      const yawBefore = sim.state.fighters[1].facingYaw;
      for (let i = 0; i < 15; i++) {
        t = sim.state.tick + 1;
        sim.step({
          tick: t,
          players: [neutralInput(t), makeInput(t, { move: { x: 0, y: 1 } })],
          viewYaw: VIEW_YAW,
        });
      }
      expect(sim.state.fighters[1].facingYaw).toBe(yawBefore);

      // 放煙後 180 幀內下一次命中算反擊
      ms.fighters[0].position.x = ms.fighters[1].position.x - 1.2;
      ms.fighters[0].position.z = ms.fighters[1].position.z;
      const smokeHitEvs: CombatEvent[] = [];
      t = sim.state.tick + 1;
      smokeHitEvs.push(...sim.step({ tick: t, players: [makeInput(t, { pressed: ['light'] }), neutralInput(t)], viewYaw: VIEW_YAW }));
      for (let i = 0; i < 12; i++) {
        t = sim.state.tick + 1;
        smokeHitEvs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }
      const smokeHit = smokeHitEvs.find((e) => e.type === 'hit' && e.attacker === 0);
      expect(smokeHit).toBeDefined();
      if (smokeHit && smokeHit.type === 'hit') {
        expect(smokeHit.counter).toBe(true);
      }
    });

    it('水龍破壁（ultimate）撞上競技場邊界觸發 boundary_impact 並消耗全部水壓', () => {
      const sim = startFighting('firefighter', 'worker');
      const ms = setPositions(sim, -2.0, 4.5);
      ms.fighters[0].meter = 100;
      const evs: CombatEvent[] = [];
      let t = sim.state.tick + 1;
      evs.push(...sim.step({ tick: t, players: [makeInput(t, { pressed: ['ultimate'] }), neutralInput(t)], viewYaw: VIEW_YAW }));
      expect(sim.state.fighters[0].mechanic.value).toBe(0);

      for (let i = 0; i < 150; i++) {
        t = sim.state.tick + 1;
        evs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }
      expect(evs.some((e) => e.type === 'projectile_spawn' && e.kind === 'water_dragon')).toBe(true);
      expect(evs.some((e) => e.type === 'boundary_impact' && e.slot === 1)).toBe(true);
    });
  });

  describe('外科醫師（surgeon）', () => {
    it('AED < 50 不可施放去顫電擊；AED ≥ 50 命中造成 60 幀麻痺（hit_heavy + paralysis）', () => {
      const sim = startFighting('surgeon', 'worker');
      const ms = setPositions(sim, -0.5, 0.5);
      ms.fighters[0].mechanic.value = 40;
      expect(canStartMove(sim.state.fighters[0], 'skill_2')).toBe(false);

      // 嘗試按 skill_2 被拒絕
      let t = sim.state.tick + 1;
      sim.step({ tick: t, players: [makeInput(t, { pressed: ['skill_2'] }), neutralInput(t)], viewYaw: VIEW_YAW });
      expect(sim.state.fighters[0].action.state).toBe('idle');

      // 充到 50 後施放
      ms.fighters[0].mechanic.value = 50;
      expect(canStartMove(sim.state.fighters[0], 'skill_2')).toBe(true);
      const evs: CombatEvent[] = [];
      t = sim.state.tick + 1;
      evs.push(...sim.step({ tick: t, players: [makeInput(t, { pressed: ['skill_2'] }), neutralInput(t)], viewYaw: VIEW_YAW }));
      expect(sim.state.fighters[0].action.state).toBe('skill_2');
      // 扣除 50 後同 tick 步驟 9 自動回充 4/60
      expect(evs.some((e) => e.type === 'mechanic' && e.slot === 0 && e.change === 'depleted')).toBe(true);
      expect(sim.state.fighters[0].mechanic.value).toBeCloseTo(4 / 60, 6);

      for (let i = 0; i < 20; i++) {
        t = sim.state.tick + 1;
        evs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }
      expect(sim.state.fighters[1].action.state).toBe('hit_heavy');
      const para = sim.state.fighters[1].statusEffects.find((s) => s.kind === 'paralysis');
      expect(para).toBeDefined();
      expect(para!.totalFrames).toBe(CORE_CONSTANTS.SURGEON_AED_PARALYSIS_FRAMES);
    });

    it('腎上腺素（skill_3）縮短後續招式 startup，且生效中不可重複施放', () => {
      const sim = startFighting('surgeon', 'worker');
      let t = sim.state.tick + 1;
      sim.step({ tick: t, players: [makeInput(t, { pressed: ['skill_3'] }), neutralInput(t)], viewYaw: VIEW_YAW });
      for (let i = 0; i < 26; i++) {
        t = sim.state.tick + 1;
        sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      }
      expect(sim.state.fighters[0].statusEffects.some((s) => s.kind === 'adrenaline')).toBe(true);
      expect(canStartMove(sim.state.fighters[0], 'skill_3')).toBe(false);

      // 出 heavy（原 startup 14 → 縮短為 12）
      t = sim.state.tick + 1;
      sim.step({ tick: t, players: [makeInput(t, { pressed: ['heavy'] }), neutralInput(t)], viewYaw: VIEW_YAW });
      let activeFrame = -1;
      for (let i = 1; i <= 15; i++) {
        t = sim.state.tick + 1;
        sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
        if (sim.state.fighters[0].action.phase === 'active') {
          activeFrame = sim.state.fighters[0].action.frame;
          break;
        }
      }
      expect(activeFrame).toBe(12);

      // 精準突刺反擊命中：傷害 ×1.5（round(55 * 1.5) = 83）且回充 AED +25
      const simStab = startFighting('surgeon', 'worker');
      const msS = setPositions(simStab, -1.0, 1.0);
      msS.fighters[0].mechanic.value = 20;
      const stabEvs: CombatEvent[] = [];
      t = simStab.state.tick + 1;
      stabEvs.push(
        ...simStab.step({
          tick: t,
          players: [makeInput(t, { pressed: ['skill_1'] }), makeInput(t, { pressed: ['heavy'] })],
          viewYaw: VIEW_YAW,
        }),
      );
      for (let i = 0; i < 15; i++) {
        t = simStab.state.tick + 1;
        stabEvs.push(...simStab.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }
      const stabHit = stabEvs.find((e) => e.type === 'hit' && e.attacker === 0);
      expect(stabHit).toBeDefined();
      if (stabHit && stabHit.type === 'hit') {
        expect(stabHit.counter).toBe(true);
        expect(stabHit.damage).toBe(Math.round(55 * 1.5));
      }
      expect(simStab.state.fighters[0].mechanic.value).toBeGreaterThanOrEqual(45);
    });

    it('緊急電擊・心律歸零（ultimate）：反制架式免傷並轉不可防禦反擊、鎖定 4 段；揮空跳至 120', () => {
      // 反制架式觸發路徑：P2 防禦前先出一拳打到外科醫師反制架式，隨後外科醫師前衝變為不可防禦且算反擊
      const simCounter = startFighting('surgeon', 'chef');
      const ms = setPositions(simCounter, -0.6, 0.6);
      ms.fighters[0].meter = 100;
      const evs: CombatEvent[] = [];
      let t = simCounter.state.tick + 1;
      evs.push(
        ...simCounter.step({
          tick: t,
          players: [
            makeInput(t, { pressed: ['ultimate'] }),
            makeInput(t, { pressed: ['light'] }),
          ],
          viewYaw: VIEW_YAW,
        }),
      );
      const hpStart = simCounter.state.fighters[0].hp;
      for (let i = 0; i < 220; i++) {
        t = simCounter.state.tick + 1;
        evs.push(
          ...simCounter.step({
            tick: t,
            players: [neutralInput(t), makeInput(t, { held: ['guard'] })],
            viewYaw: VIEW_YAW,
          }),
        );
      }
      // 反制架式不受傷
      expect(simCounter.state.fighters[0].hp).toBe(hpStart);
      const ultHits = evs.filter(
        (e): e is Extract<CombatEvent, { type: 'hit' }> => e.type === 'hit' && e.attacker === 0,
      );
      // 依 SPEC §5.2：lockTrigger(50) + 鎖定 3 段(50×3) + 最終段(110) = 5 段共 310 原始傷害
      expect(ultHits.length).toBe(5);
      expect(ultHits[0]!.counter).toBe(true);
      expect(evs.some((e) => e.type === 'status_applied' && e.slot === 1 && e.status === 'paralysis')).toBe(true);

      // 揮空路徑
      const simWhiff = startFighting('surgeon', 'chef');
      const msW = setPositions(simWhiff, -6.0, 6.0);
      msW.fighters[0].meter = 100;
      t = simWhiff.state.tick + 1;
      simWhiff.step({ tick: t, players: [makeInput(t, { pressed: ['ultimate'] }), neutralInput(t)], viewYaw: VIEW_YAW });
      let jumped = false;
      for (let i = 0; i < 40; i++) {
        const prev = simWhiff.state.fighters[0].action.frame;
        t = simWhiff.state.tick + 1;
        simWhiff.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
        const now = simWhiff.state.fighters[0].action.frame;
        if (now - prev > 50 && now >= 120) {
          jumped = true;
          break;
        }
      }
      expect(jumped).toBe(true);
    });
  });

  describe('建築工人（worker）', () => {
    it('安全帽硬抗吸收攻擊（×0.5 傷害）並立刻跳至第 72 幀反擊頭槌；耐久耗盡進入 300 幀冷卻', () => {
      // 1. 吸收並跳到第 72 幀派生反擊頭槌
      const sim = startFighting('worker', 'chef');
      setPositions(sim, -0.5, 0.5);
      const hpStart = sim.state.fighters[0].hp;
      const evs: CombatEvent[] = [];
      let t = sim.state.tick + 1;
      evs.push(
        ...sim.step({
          tick: t,
          players: [
            makeInput(t, { pressed: ['skill_3'] }),
            makeInput(t, { pressed: ['light'] }),
          ],
          viewYaw: VIEW_YAW,
        }),
      );
      let jumpedTo72 = false;
      for (let i = 0; i < 50; i++) {
        t = sim.state.tick + 1;
        const stepEvs = sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
        evs.push(...stepEvs);
        if (stepEvs.some((e) => e.type === 'super_armor_absorb' && e.slot === 0)) {
          if (sim.state.fighters[0].action.frame === 72) jumpedTo72 = true;
        }
      }
      expect(jumpedTo72).toBe(true);
      // chef:light_1 原始 30，安全帽硬抗 ×0.5 = 15，耐久扣 30 × 0.6 = 18
      expect(sim.state.fighters[0].hp).toBe(hpStart - 15);
      expect(sim.state.fighters[0].mechanic.value).toBeLessThan(100);
      const headbutt = evs.find((e) => e.type === 'hit' && e.attacker === 0 && e.moveId === 'worker:skill_3');
      expect(headbutt).toBeDefined();
      if (headbutt && headbutt.type === 'hit') {
        expect(headbutt.counter).toBe(true);
        expect(headbutt.damage).toBe(Math.round(70 * 1.2));
      }

      // 2. 耐久不足吸收 → 耗盡、霸體立即失效、該擊照常結算並進入 300 幀冷卻
      const simBreak = startFighting('worker', 'chef');
      const msB = setPositions(simBreak, -0.5, 0.5);
      msB.fighters[0].mechanic.value = 10; // chef:light_1 需消耗 18 > 10 → 歸零破霸體
      const breakEvs: CombatEvent[] = [];
      t = simBreak.state.tick + 1;
      breakEvs.push(
        ...simBreak.step({
          tick: t,
          players: [
            makeInput(t, { pressed: ['skill_3'] }),
            makeInput(t, { pressed: ['light'] }),
          ],
          viewYaw: VIEW_YAW,
        }),
      );
      for (let i = 0; i < 12; i++) {
        t = simBreak.state.tick + 1;
        breakEvs.push(...simBreak.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }
      expect(breakEvs.some((e) => e.type === 'mechanic' && e.slot === 0 && e.change === 'depleted')).toBe(true);
      expect(breakEvs.some((e) => e.type === 'hit' && e.defender === 0)).toBe(true);
      expect(simBreak.state.fighters[0].mechanic.cooldownFrames).toBeGreaterThan(280);
      expect(canStartMove(simBreak.state.fighters[0], 'skill_3')).toBe(false);

      // 經過冷卻 300 幀後安全帽回復至 50
      for (let i = 0; i < 310; i++) {
        t = simBreak.state.tick + 1;
        simBreak.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      }
      expect(simBreak.state.fighters[0].mechanic.cooldownFrames).toBe(0);
      expect(simBreak.state.fighters[0].mechanic.value).toBeGreaterThanOrEqual(
        CORE_CONSTANTS.WORKER_HELMET_RECOVER_VALUE,
      );
      expect(canStartMove(simBreak.state.fighters[0], 'skill_3')).toBe(true);
    });

    it('必殺技可擊破霸體（主廚必殺打穿工人安全帽硬抗）', () => {
      const sim = startFighting('chef', 'worker');
      const ms = setPositions(sim, -0.5, 0.5);
      ms.fighters[0].meter = 100;
      const evs: CombatEvent[] = [];
      let t = sim.state.tick + 1;
      evs.push(
        ...sim.step({
          tick: t,
          players: [
            makeInput(t, { pressed: ['ultimate'] }),
            makeInput(t, { pressed: ['skill_3'] }),
          ],
          viewYaw: VIEW_YAW,
        }),
      );
      for (let i = 0; i < 25; i++) {
        t = sim.state.tick + 1;
        evs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
      }
      expect(evs.some((e) => e.type === 'super_armor_absorb')).toBe(false);
      expect(evs.some((e) => e.type === 'hit' && e.attacker === 0 && e.moveId === 'chef:ultimate')).toBe(true);

      // 建築工人必殺技：躍起達 5m 頂點，且即便安全帽冷卻中仍享有霸體
      const simWU = startFighting('worker', 'chef');
      const msWU = setPositions(simWU, -1.0, 1.0);
      msWU.fighters[0].meter = 100;
      msWU.fighters[0].mechanic.value = 0;
      msWU.fighters[0].mechanic.cooldownFrames = 200;
      t = simWU.state.tick + 1;
      simWU.step({ tick: t, players: [makeInput(t, { pressed: ['ultimate'] }), neutralInput(t)], viewYaw: VIEW_YAW });
      expect(simWU.state.fighters[0].statusEffects.some((s) => s.kind === 'super_armor')).toBe(true);
      let maxY = 0;
      for (let i = 0; i < 60; i++) {
        t = simWU.state.tick + 1;
        simWU.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
        if (simWU.state.fighters[0].position.y > maxY) maxY = simWU.state.fighters[0].position.y;
      }
      expect(maxY).toBeCloseTo(CORE_CONSTANTS.WORKER_ULT_APEX_HEIGHT, 1);
    });
  });
});
