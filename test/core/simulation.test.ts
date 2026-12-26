import { describe, expect, it } from 'vitest';

import {
  LOOPING_ACTION_STATES,
  type CombatEvent,
  type CombatSimulation,
  type FighterId,
  type MatchState,
} from '../../src/types/combat';
import {
  INPUT_BUTTONS,
  neutralInput,
  type ButtonState,
  type InputButton,
  type MoveAxes,
  type PlayerInputState,
} from '../../src/types/input';
import { ARENA_GEOMETRY } from '../../src/types/stage';
import {
  CORE_CONSTANTS,
  createCombatSimulation,
  createMatchConfig,
  createRng,
  horizontalDistance,
  worldToScreenMove,
} from '../../src/core';

const VIEW_YAW = Math.PI; // 鏡頭朝 -Z：螢幕右 = +X，螢幕上 = -Z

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

function advanceToFighting(sim: CombatSimulation): CombatEvent[] {
  const all: CombatEvent[] = [];
  while (sim.state.phase === 'round_intro') {
    all.push(
      ...sim.step({
        tick: sim.state.tick + 1,
        players: [neutralInput(sim.state.tick + 1), neutralInput(sim.state.tick + 1)],
        viewYaw: VIEW_YAW,
      }),
    );
  }
  return all;
}

/** 讓 P1 走向 P2 直到距離 <= targetDist（不修改唯讀 state，純以輸入驅動）。 */
function walkTogether(sim: CombatSimulation, targetDist: number, maxTicks = 240): void {
  for (let i = 0; i < maxTicks; i++) {
    const f0 = sim.state.fighters[0];
    const f1 = sim.state.fighters[1];
    if (horizontalDistance(f0.position, f1.position) <= targetDist) return;
    const dx = f1.position.x - f0.position.x;
    const dz = f1.position.z - f0.position.z;
    const len = Math.hypot(dx, dz) || 1;
    const move0 = worldToScreenMove({ x: dx / len, z: dz / len }, VIEW_YAW);
    sim.step({
      tick: sim.state.tick + 1,
      players: [makeInput(sim.state.tick + 1, { move: move0 }), neutralInput(sim.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
  }
}

function createSim(f0: FighterId = 'chef', f1: FighterId = 'firefighter', seed = 42): CombatSimulation {
  const sim = createCombatSimulation(createMatchConfig({ fighters: [f0, f1], seed }));
  advanceToFighting(sim);
  return sim;
}

describe('驗收 2：決定性模擬', () => {
  it('相同 seed 與腳本輸入跑 3000 tick 兩次，state 與事件完全相同', () => {
    const runOnce = (): { finalState: string; events: string } => {
      const sim = createCombatSimulation(
        createMatchConfig({ fighters: ['chef', 'worker'], seed: 12345 }),
      );
      const rng = createRng(999);
      const allEvents: CombatEvent[] = [];
      const btns: InputButton[] = ['light', 'heavy', 'skill_1', 'skill_2', 'skill_3', 'guard', 'jump', 'dash'];

      for (let t = 1; t <= 3000; t++) {
        const makeRandom = (): PlayerInputState => {
          const angle = rng.next() * Math.PI * 2;
          const mag = rng.next() < 0.7 ? 1 : 0;
          const pressed: InputButton[] = [];
          const held: InputButton[] = [];
          if (rng.next() < 0.12) pressed.push(btns[rng.int(btns.length)]!);
          if (rng.next() < 0.1) held.push('guard');
          return makeInput(t, {
            move: { x: Math.cos(angle) * mag, y: Math.sin(angle) * mag },
            pressed,
            held,
          });
        };
        const ev = sim.step({ tick: t, players: [makeRandom(), makeRandom()], viewYaw: VIEW_YAW });
        allEvents.push(...ev);
      }

      return { finalState: JSON.stringify(sim.state), events: JSON.stringify(allEvents) };
    };

    const a = runOnce();
    const b = runOnce();
    expect(a.finalState).toBe(b.finalState);
    expect(a.events).toBe(b.events);
  });
});

describe('驗收 3：動作狀態機、循環動作、頓幀與輸入緩衝', () => {
  it('循環動作（idle / move / guard）totalFrames = 0、normalized = 0、loop = true', () => {
    const sim = createSim('chef', 'chef');
    expect(LOOPING_ACTION_STATES).toEqual(['idle', 'move', 'guard']);

    // idle
    expect(sim.state.fighters[0].action.state).toBe('idle');
    expect(sim.state.fighters[0].action.totalFrames).toBe(0);
    expect(sim.state.fighters[0].action.normalized).toBe(0);
    expect(sim.state.fighters[0].action.loop).toBe(true);

    // move
    sim.step({
      tick: sim.state.tick + 1,
      players: [makeInput(sim.state.tick + 1, { move: { x: 1, y: 0 } }), neutralInput(sim.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
    expect(sim.state.fighters[0].action.state).toBe('move');
    expect(sim.state.fighters[0].action.totalFrames).toBe(0);
    expect(sim.state.fighters[0].action.normalized).toBe(0);
    expect(sim.state.fighters[0].action.loop).toBe(true);

    // guard
    sim.step({
      tick: sim.state.tick + 1,
      players: [makeInput(sim.state.tick + 1, { held: ['guard'] }), neutralInput(sim.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
    expect(sim.state.fighters[0].action.state).toBe('guard');
    expect(sim.state.fighters[0].action.totalFrames).toBe(0);
    expect(sim.state.fighters[0].action.normalized).toBe(0);
    expect(sim.state.fighters[0].action.loop).toBe(true);
  });

  it('連按 light_1 時 instanceId 遞增，且頓幀期間 action.frame 不前進', () => {
    const sim = createSim('chef', 'worker');
    walkTogether(sim, 1.1);

    // 第一次 light_1
    sim.step({
      tick: sim.state.tick + 1,
      players: [makeInput(sim.state.tick + 1, { pressed: ['light'] }), neutralInput(sim.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
    const inst1 = sim.state.fighters[0].action.instanceId;
    expect(sim.state.fighters[0].action.state).toBe('light_1');

    // 跑到命中並檢查頓幀期間 frame 凍結
    let sawHitstop = false;
    let frozenTicks = 0;
    for (let i = 0; i < 40; i++) {
      const prevFrame = sim.state.fighters[0].action.frame;
      const wasHitstop = sim.state.fighters[0].hitstop.remainingFrames > 0;
      sim.step({
        tick: sim.state.tick + 1,
        players: [neutralInput(sim.state.tick + 1), neutralInput(sim.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
      if (wasHitstop) {
        sawHitstop = true;
        frozenTicks += 1;
        expect(sim.state.fighters[0].action.frame).toBe(prevFrame);
      }
      if (sim.state.fighters[0].action.state === 'idle') break;
    }
    expect(sawHitstop).toBe(true);
    expect(frozenTicks).toBe(CORE_CONSTANTS.HITSTOP_LIGHT);

    // 等回 idle 後再按一次 light_1
    while (sim.state.fighters[0].action.state !== 'idle') {
      sim.step({
        tick: sim.state.tick + 1,
        players: [neutralInput(sim.state.tick + 1), neutralInput(sim.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
    }
    sim.step({
      tick: sim.state.tick + 1,
      players: [makeInput(sim.state.tick + 1, { pressed: ['light'] }), neutralInput(sim.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
    expect(sim.state.fighters[0].action.state).toBe('light_1');
    expect(sim.state.fighters[0].action.instanceId).toBeGreaterThan(inst1);
  });

  it('輸入緩衝在 6 幀內有效、第 7 幀失效', () => {
    const testBufferLead = (leadFrames: number): string => {
      const sim = createSim('chef', 'worker');
      // 施放 chef:heavy（totalFrames = 41，揮空無命中不能取消）
      sim.step({
        tick: sim.state.tick + 1,
        players: [makeInput(sim.state.tick + 1, { pressed: ['heavy'] }), neutralInput(sim.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
      expect(sim.state.fighters[0].action.state).toBe('heavy');
      // heavy 共 41 幀，在 frame === 41 - leadFrames 時按 light
      for (let f = 1; f <= 41; f++) {
        const shouldPress = f === 41 - leadFrames;
        sim.step({
          tick: sim.state.tick + 1,
          players: [
            shouldPress ? makeInput(sim.state.tick + 1, { pressed: ['light'] }) : neutralInput(sim.state.tick + 1),
            neutralInput(sim.state.tick + 1),
          ],
          viewYaw: VIEW_YAW,
        });
      }
      return sim.state.fighters[0].action.state;
    };

    expect(testBufferLead(6)).toBe('light_1');
    expect(testBufferLead(7)).toBe('idle');
  });

  it('canStartMove 為 false 的高優先緩衝招式直接丟棄，不改走其他低優先鍵', () => {
    const sim = createSim('surgeon', 'worker');
    const ms = sim.state as unknown as MatchState;
    ms.fighters[0].mechanic.value = 10; // AED < 50，skill_2 不可用
    const t = sim.state.tick + 1;
    // 同幀同時按 skill_2（優先較高但不可用）與 light（優先較低但可用）
    sim.step({
      tick: t,
      players: [makeInput(t, { pressed: ['skill_2', 'light'] }), neutralInput(t)],
      viewYaw: VIEW_YAW,
    });
    expect(sim.state.fighters[0].action.state).toBe('idle');
  });

  it('dash 在第 12 幀起可取消至攻擊，第 11 幀前不可取消', () => {
    const sim = createSim('chef', 'worker');
    let t = sim.state.tick + 1;
    sim.step({ tick: t, players: [makeInput(t, { pressed: ['dash'] }), neutralInput(t)], viewYaw: VIEW_YAW });
    expect(sim.state.fighters[0].action.state).toBe('dash');

    // 前進到第 5 幀按 light（不在取消窗內，等待到第 12 幀才應觸發或過期）
    for (let f = 1; f <= 10; f++) {
      t = sim.state.tick + 1;
      sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
    }
    expect(sim.state.fighters[0].action.state).toBe('dash');
    expect(sim.state.fighters[0].action.frame).toBe(10);

    // 第 11 幀按 light（尚未達 12 幀，緩衝到第 12 幀立即取消進入 light_1）
    t = sim.state.tick + 1;
    sim.step({ tick: t, players: [makeInput(t, { pressed: ['light'] }), neutralInput(t)], viewYaw: VIEW_YAW });
    expect(sim.state.fighters[0].action.state).toBe('dash');
    t = sim.state.tick + 1;
    sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
    expect(sim.state.fighters[0].action.state).toBe('light_1');
  });
});

describe('驗收 4：3D 判定、弧形角度、正背防禦與跳躍躲震波', () => {
  it('觸及內命中、超出 reach + 0.4 未命中', () => {
    // chef:light_1 reach = 1.3，加上 hurtbox 0.4 = 1.7m
    const simFar = createSim('chef', 'worker');
    // 出生點相距 7m，遠超過 1.7m
    let hitFar = false;
    simFar.step({
      tick: simFar.state.tick + 1,
      players: [makeInput(simFar.state.tick + 1, { pressed: ['light'] }), neutralInput(simFar.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
    for (let i = 0; i < 18; i++) {
      const ev = simFar.step({
        tick: simFar.state.tick + 1,
        players: [neutralInput(simFar.state.tick + 1), neutralInput(simFar.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
      if (ev.some((e) => e.type === 'hit')) hitFar = true;
    }
    expect(hitFar).toBe(false);

    // 走到 1.5m 內必中
    const simClose = createSim('chef', 'worker');
    walkTogether(simClose, 1.5);
    let hitClose = false;
    simClose.step({
      tick: simClose.state.tick + 1,
      players: [makeInput(simClose.state.tick + 1, { pressed: ['light'] }), neutralInput(simClose.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
    for (let i = 0; i < 12; i++) {
      const ev = simClose.step({
        tick: simClose.state.tick + 1,
        players: [neutralInput(simClose.state.tick + 1), neutralInput(simClose.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
      if (ev.some((e) => e.type === 'hit')) hitClose = true;
    }
    expect(hitClose).toBe(true);
  });

  it('arc 角度邊界：角度內命中、超過 ±halfAngleDeg + asin(0.4/d) 揮空', () => {
    // chef:light_2 為 arc(1.4, ±60°)，透過 light_1 → light_2 或直接測試 worker:light_2 (arc 1.9, ±50°)
    // 利用消防員煙霧使攻方不追蹤面向，擺放守方在攻方側面 110°（遠超過 50°+asin(0.4/1.5)≈65.5°）與 30°（角度內）
    const runArcAtAngle = (angleDeg: number): boolean => {
      const sim = createSim('worker', 'firefighter');
      const ms = sim.state as unknown as MatchState;
      // 讓 firefighter 處於自家濃煙中以停止 worker 自動轉向
      const rad = (angleDeg * Math.PI) / 180;
      const dist = 1.5;
      ms.fighters[0].position.x = 0;
      ms.fighters[0].position.z = 0;
      ms.fighters[0].facingYaw = 0; // 面向 +Z
      ms.fighters[1].position.x = Math.sin(rad) * dist;
      ms.fighters[1].position.z = Math.cos(rad) * dist;
      ms.fighters[1].zones = [
        {
          id: 50,
          kind: 'smoke_screen',
          owner: 1,
          position: { x: ms.fighters[1].position.x, y: 0, z: ms.fighters[1].position.z },
          radius: 2.5,
          remainingFrames: 120,
          totalFrames: 240,
        },
      ];
      let hitOnLight2 = false;
      // 先揮空 light_1 接 light_2（arc 1.9, ±50°）
      for (let f = 0; f < 40; f++) {
        const t = sim.state.tick + 1;
        const f0 = sim.state.fighters[0];
        const pressLight = f === 0 || (f0.action.state === 'light_1' && f0.action.frame === 10);
        const evs = sim.step({
          tick: t,
          players: [pressLight ? makeInput(t, { pressed: ['light'] }) : neutralInput(t), neutralInput(t)],
          viewYaw: VIEW_YAW,
        });
        if (evs.some((e) => e.type === 'hit' && e.moveId === 'worker:light_2')) {
          hitOnLight2 = true;
        }
      }
      return hitOnLight2;
    };

    expect(runArcAtAngle(30)).toBe(true);
    expect(runArcAtAngle(110)).toBe(false);
  });

  it('正面防禦擋住攻擊、背後攻擊穿透防禦', () => {
    const simFront = createSim('chef', 'worker');
    walkTogether(simFront, 1.2);
    const eventsFront: CombatEvent[] = [];
    simFront.step({
      tick: simFront.state.tick + 1,
      players: [
        makeInput(simFront.state.tick + 1, { pressed: ['light'] }),
        makeInput(simFront.state.tick + 1, { held: ['guard'] }),
      ],
      viewYaw: VIEW_YAW,
    });
    for (let i = 0; i < 12; i++) {
      eventsFront.push(
        ...simFront.step({
          tick: simFront.state.tick + 1,
          players: [
            neutralInput(simFront.state.tick + 1),
            makeInput(simFront.state.tick + 1, { held: ['guard'] }),
          ],
          viewYaw: VIEW_YAW,
        }),
      );
    }
    expect(eventsFront.some((e) => e.type === 'guard')).toBe(true);
    expect(eventsFront.some((e) => e.type === 'hit')).toBe(false);

    // 測試背後受擊：讓 P2 處於面向 +X（背對在左側的 P1）且在 guard 狀態（利用濃煙鎖定遺失或直接轉向驗證）
    const simBack = createSim('firefighter', 'worker');
    walkTogether(simBack, 1.4);
    // 讓 P1 放濃煙（P2 失去自動鎖定），然後 P1 繞到 P2 背後出拳同時 P2 按住防禦
    simBack.step({
      tick: simBack.state.tick + 1,
      players: [
        makeInput(simBack.state.tick + 1, { pressed: ['skill_3'] }),
        neutralInput(simBack.state.tick + 1),
      ],
      viewYaw: VIEW_YAW,
    });
    for (let i = 0; i < 32; i++) {
      simBack.step({
        tick: simBack.state.tick + 1,
        players: [neutralInput(simBack.state.tick + 1), neutralInput(simBack.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
    }
    // 透過 mutable reference 驗證背後防禦（僅測試內部夾角邏輯：P1 在 P2 背後且 P2 朝 +X 防禦）
    const mutableState = simBack.state as unknown as MatchState;
    mutableState.fighters[0].position.x = 0;
    mutableState.fighters[0].position.z = 0;
    mutableState.fighters[0].facingYaw = Math.PI / 2; // 朝 +X
    mutableState.fighters[1].position.x = 1.2;
    mutableState.fighters[1].position.z = 0;
    mutableState.fighters[1].facingYaw = Math.PI / 2; // 亦朝 +X（背對 P1！）
    // 讓 P1 處於自身濃煙內使 P2 不自動轉身
    mutableState.fighters[0].zones = [
      {
        id: 99,
        kind: 'smoke_screen',
        owner: 0,
        position: { x: 0, y: 0, z: 0 },
        radius: 2.5,
        remainingFrames: 120,
        totalFrames: 240,
      },
    ];
    const eventsBack: CombatEvent[] = [];
    simBack.step({
      tick: simBack.state.tick + 1,
      players: [
        makeInput(simBack.state.tick + 1, { pressed: ['light'] }),
        makeInput(simBack.state.tick + 1, { held: ['guard'] }),
      ],
      viewYaw: VIEW_YAW,
    });
    for (let i = 0; i < 12; i++) {
      eventsBack.push(
        ...simBack.step({
          tick: simBack.state.tick + 1,
          players: [
            neutralInput(simBack.state.tick + 1),
            makeInput(simBack.state.tick + 1, { held: ['guard'] }),
          ],
          viewYaw: VIEW_YAW,
        }),
      );
    }
    expect(eventsBack.some((e) => e.type === 'hit')).toBe(true);
    expect(eventsBack.some((e) => e.type === 'guard')).toBe(false);
  });

  it('跳躍可躲過建築工人打樁重砸（heavy）與爆破重錘墜擊（ultimate）衝擊波', () => {
    // 1. worker:heavy（startup 22, active 22-24, yMax 0.6）
    const simHeavy = createSim('worker', 'chef');
    walkTogether(simHeavy, 2.0);
    simHeavy.step({
      tick: simHeavy.state.tick + 1,
      players: [makeInput(simHeavy.state.tick + 1, { pressed: ['heavy'] }), neutralInput(simHeavy.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
    let hitHeavy = false;
    for (let f = 1; f <= 30; f++) {
      const p2 = f === 10 ? makeInput(simHeavy.state.tick + 1, { pressed: ['jump'] }) : neutralInput(simHeavy.state.tick + 1);
      const ev = simHeavy.step({
        tick: simHeavy.state.tick + 1,
        players: [neutralInput(simHeavy.state.tick + 1), p2],
        viewYaw: VIEW_YAW,
      });
      if (ev.some((e) => e.type === 'hit')) hitHeavy = true;
    }
    expect(hitHeavy).toBe(false);

    // 2. worker:ultimate 第 2 段衝擊波（active 54-58, arc r=4.0, yMax 1.0）
    const simUlt = createSim('worker', 'chef');
    const ms = simUlt.state as unknown as MatchState;
    ms.fighters[0].meter = 100;
    ms.fighters[0].position.x = -2.0;
    ms.fighters[1].position.x = 3.0; // 相距 5.0m：worker 跳近 2m 後在 0.0，P2 在 3.0 → 避開段 1（r=1.2），落在段 2 衝擊波（r=4.0）內
    simUlt.step({
      tick: simUlt.state.tick + 1,
      players: [makeInput(simUlt.state.tick + 1, { pressed: ['ultimate'] }), neutralInput(simUlt.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
    let hitShockwave = false;
    for (let f = 1; f <= 62; f++) {
      // 在第 39 幀起跳，使第 54-58 幀位於頂點 y ≈ 1.2m > 1.0m
      const p2 = f === 39 ? makeInput(simUlt.state.tick + 1, { pressed: ['jump'] }) : neutralInput(simUlt.state.tick + 1);
      const ev = simUlt.step({
        tick: simUlt.state.tick + 1,
        players: [neutralInput(simUlt.state.tick + 1), p2],
        viewYaw: VIEW_YAW,
      });
      if (ev.some((e) => e.type === 'hit')) hitShockwave = true;
    }
    expect(hitShockwave).toBe(false);
  });
});

describe('驗收 5：攻防、破防、削血、反擊、連段補正與氣量', () => {
  it('消防斧重劈與電鑽第 6 段直接破防，技能被防扣 10% 削血，guard_break 結束後防禦回滿', () => {
    // 消防斧重劈
    const simAxe = createSim('firefighter', 'chef');
    walkTogether(simAxe, 1.5);
    const startHp = simAxe.state.fighters[1].hp;
    const evs: CombatEvent[] = [];
    simAxe.step({
      tick: simAxe.state.tick + 1,
      players: [
        makeInput(simAxe.state.tick + 1, { pressed: ['skill_2'] }),
        makeInput(simAxe.state.tick + 1, { held: ['guard'] }),
      ],
      viewYaw: VIEW_YAW,
    });
    for (let i = 0; i < 35; i++) {
      evs.push(
        ...simAxe.step({
          tick: simAxe.state.tick + 1,
          players: [
            neutralInput(simAxe.state.tick + 1),
            makeInput(simAxe.state.tick + 1, { held: ['guard'] }),
          ],
          viewYaw: VIEW_YAW,
        }),
      );
    }
    expect(evs.some((e) => e.type === 'guard')).toBe(true);
    expect(evs.some((e) => e.type === 'guard_break')).toBe(true);
    // 110 * 0.1 = 11 削血
    expect(simAxe.state.fighters[1].hp).toBe(startHp - 11);
    expect(simAxe.state.fighters[1].action.state).toBe('guard_break');

    // 等 50 幀破防結束後防禦值回滿
    for (let i = 0; i < 65; i++) {
      simAxe.step({
        tick: simAxe.state.tick + 1,
        players: [neutralInput(simAxe.state.tick + 1), neutralInput(simAxe.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
    }
    expect(simAxe.state.fighters[1].guard).toBe(simAxe.state.fighters[1].maxGuard);

    // 建築工人衝擊電鑽（第 6 段直接破防）
    const simDrill = createSim('worker', 'worker'); // worker maxGuard = 120 > 6 * 12 = 72，確保是第 6 段 guardBreak 旗標觸發！
    walkTogether(simDrill, 0.9);
    const drillEvs: CombatEvent[] = [];
    simDrill.step({
      tick: simDrill.state.tick + 1,
      players: [
        makeInput(simDrill.state.tick + 1, { pressed: ['skill_2'] }),
        makeInput(simDrill.state.tick + 1, { held: ['guard'] }),
      ],
      viewYaw: VIEW_YAW,
    });
    for (let i = 0; i < 110; i++) {
      drillEvs.push(
        ...simDrill.step({
          tick: simDrill.state.tick + 1,
          players: [
            neutralInput(simDrill.state.tick + 1),
            makeInput(simDrill.state.tick + 1, { held: ['guard'] }),
          ],
          viewYaw: VIEW_YAW,
        }),
      );
    }
    const guards = drillEvs.filter((e) => e.type === 'guard');
    expect(guards.length).toBe(6);
    expect(drillEvs.some((e) => e.type === 'guard_break')).toBe(true);
  });

  it('反擊傷害 ×1.2、連段補正與滿氣 meter_full 事件', () => {
    // 反擊：P1 chef:light_1（startup 6）打在 P2 worker:heavy（startup 22）起手上
    const simCounter = createSim('chef', 'worker');
    walkTogether(simCounter, 1.1);
    const evs: CombatEvent[] = [];
    simCounter.step({
      tick: simCounter.state.tick + 1,
      players: [
        makeInput(simCounter.state.tick + 1, { pressed: ['light'] }),
        makeInput(simCounter.state.tick + 1, { pressed: ['heavy'] }),
      ],
      viewYaw: VIEW_YAW,
    });
    for (let i = 0; i < 10; i++) {
      evs.push(
        ...simCounter.step({
          tick: simCounter.state.tick + 1,
          players: [neutralInput(simCounter.state.tick + 1), neutralInput(simCounter.state.tick + 1)],
          viewYaw: VIEW_YAW,
        }),
      );
    }
    const hit = evs.find((e) => e.type === 'hit');
    expect(hit).toBeDefined();
    if (hit && hit.type === 'hit') {
      expect(hit.counter).toBe(true);
      expect(hit.damage).toBe(Math.round(30 * 1.2)); // 36
    }

    // 連段補正：主廚 light_1 -> light_2 -> light_3（共 4 段：30, 32, 25*0.9=23, 35*0.8=28）
    const simCombo = createSim('chef', 'worker');
    walkTogether(simCombo, 1.0);
    const ms = simCombo.state as unknown as MatchState;
    ms.fighters[0].meter = 95;
    const comboEvs: CombatEvent[] = [];
    for (let i = 0; i < 90; i++) {
      const f0 = simCombo.state.fighters[0];
      const pressLight =
        i === 0 ||
        (f0.action.state === 'light_1' && f0.action.frame === 7) ||
        (f0.action.state === 'light_2' && f0.action.frame === 9);
      comboEvs.push(
        ...simCombo.step({
          tick: simCombo.state.tick + 1,
          players: [
            pressLight ? makeInput(simCombo.state.tick + 1, { pressed: ['light'] }) : neutralInput(simCombo.state.tick + 1),
            neutralInput(simCombo.state.tick + 1),
          ],
          viewYaw: VIEW_YAW,
        }),
      );
    }
    const hits = comboEvs.filter((e) => e.type === 'hit');
    expect(hits.length).toBe(4);
    expect(hits[0]!.damage).toBe(30);
    expect(hits[1]!.damage).toBe(32);
    expect(hits[2]!.damage).toBe(Math.round(25 * 0.9));
    expect(hits[3]!.damage).toBe(Math.round(35 * 0.8));
    expect(comboEvs.some((e) => e.type === 'meter_full' && e.slot === 0)).toBe(true);
  });

  it('防禦值被一般重擊削減至 0 觸發破防，且輕／重攻擊被防不扣削血', () => {
    const sim = createSim('chef', 'chef'); // chef:heavy guardDamage = 40，chef maxGuard = 100 → 3 次破防
    walkTogether(sim, 1.1);
    const startHp = sim.state.fighters[1].hp;
    const evs: CombatEvent[] = [];

    for (let hitIdx = 0; hitIdx < 3; hitIdx++) {
      // 保持貼近防禦重擊
      const ms = sim.state as unknown as MatchState;
      ms.fighters[0].position.x = ms.fighters[1].position.x - 1.0;
      let t = sim.state.tick + 1;
      evs.push(
        ...sim.step({
          tick: t,
          players: [makeInput(t, { pressed: ['heavy'] }), makeInput(t, { held: ['guard'] })],
          viewYaw: VIEW_YAW,
        }),
      );
      for (let i = 0; i < 55; i++) {
        t = sim.state.tick + 1;
        evs.push(
          ...sim.step({
            tick: t,
            players: [neutralInput(t), makeInput(t, { held: ['guard'] })],
            viewYaw: VIEW_YAW,
          }),
        );
        if (sim.state.fighters[0].action.state === 'idle') break;
      }
    }

    expect(sim.state.fighters[1].hp).toBe(startHp); // 重攻擊被防削血為 0
    expect(evs.filter((e) => e.type === 'guard').length).toBe(3);
    expect(evs.some((e) => e.type === 'guard_break' && e.slot === 1)).toBe(true);
  });

  it('雙方同 tick 互相命中允許互換傷害（trade）', () => {
    const sim = createSim('chef', 'chef');
    const ms = sim.state as unknown as MatchState;
    ms.fighters[0].position.x = -0.5;
    ms.fighters[1].position.x = 0.5;
    const hp0 = sim.state.fighters[0].hp;
    const hp1 = sim.state.fighters[1].hp;

    let t = sim.state.tick + 1;
    sim.step({
      tick: t,
      players: [makeInput(t, { pressed: ['light'] }), makeInput(t, { pressed: ['light'] })],
      viewYaw: VIEW_YAW,
    });
    const evs: CombatEvent[] = [];
    for (let i = 0; i < 10; i++) {
      t = sim.state.tick + 1;
      evs.push(...sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW }));
    }
    expect(evs.some((e) => e.type === 'hit' && e.attacker === 0 && e.defender === 1)).toBe(true);
    expect(evs.some((e) => e.type === 'hit' && e.attacker === 1 && e.defender === 0)).toBe(true);
    expect(sim.state.fighters[0].hp).toBeLessThan(hp0);
    expect(sim.state.fighters[1].hp).toBeLessThan(hp1);
  });
});

describe('驗收 6：倒地、起身無敵 30 幀與浮空追打上限 3 段', () => {
  it('launch → knockdown → wakeup，起身 30 幀無敵內不受傷', () => {
    const sim = createSim('chef', 'worker');
    walkTogether(sim, 1.0);
    const evs: CombatEvent[] = [];
    // chef:skill_3 翻鍋衝天（launch）
    sim.step({
      tick: sim.state.tick + 1,
      players: [makeInput(sim.state.tick + 1, { pressed: ['skill_3'] }), neutralInput(sim.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });

    let wakeupTick = -1;
    let sawLandHard = false;
    let sawKnockdownEv = false;
    let sawAirborneKnockdown = false;

    for (let i = 0; i < 200; i++) {
      const ev = sim.step({
        tick: sim.state.tick + 1,
        players: [neutralInput(sim.state.tick + 1), neutralInput(sim.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
      evs.push(...ev);
      if (sim.state.fighters[1].action.state === 'knockdown' && !sim.state.fighters[1].grounded) {
        sawAirborneKnockdown = true;
      }
      if (ev.some((e) => e.type === 'land' && e.slot === 1 && e.hard)) sawLandHard = true;
      if (ev.some((e) => e.type === 'knockdown' && e.slot === 1)) sawKnockdownEv = true;
      const wu = ev.find((e) => e.type === 'wakeup' && e.slot === 1);
      if (wu && wu.type === 'wakeup') {
        wakeupTick = wu.tick;
        expect(wu.invulnerableFrames).toBe(30);
        break;
      }
    }

    expect(sawAirborneKnockdown).toBe(true);
    expect(sawLandHard).toBe(true);
    expect(sawKnockdownEv).toBe(true);
    expect(wakeupTick).toBeGreaterThan(0);

    // 起身無敵期間靠近持續攻擊不應命中
    const hpAtWakeup = sim.state.fighters[1].hp;
    const ms = sim.state as unknown as MatchState;
    ms.fighters[0].position.x = ms.fighters[1].position.x - 0.9;
    ms.fighters[0].position.z = ms.fighters[1].position.z;
    for (let f = 0; f < 25; f++) {
      const ev = sim.step({
        tick: sim.state.tick + 1,
        players: [
          f % 7 === 0 ? makeInput(sim.state.tick + 1, { pressed: ['light'] }) : neutralInput(sim.state.tick + 1),
          neutralInput(sim.state.tick + 1),
        ],
        viewYaw: VIEW_YAW,
      });
      expect(ev.some((e) => e.type === 'hit' && e.defender === 1)).toBe(false);
    }
    expect(sim.state.fighters[1].hp).toBe(hpAtWakeup);
  });

  it('浮空追打上限 3 段，第 4 段落地前無敵', () => {
    const sim = createSim('chef', 'worker');
    walkTogether(sim, 0.9);

    // 用 chef:skill_3 起手把 P2 打飛
    sim.step({
      tick: sim.state.tick + 1,
      players: [makeInput(sim.state.tick + 1, { pressed: ['skill_3'] }), neutralInput(sim.state.tick + 1)],
      viewYaw: VIEW_YAW,
    });
    // 等待浮空命中且頓幀結束
    for (let i = 0; i < 45; i++) {
      sim.step({
        tick: sim.state.tick + 1,
        players: [neutralInput(sim.state.tick + 1), neutralInput(sim.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
      if (sim.state.fighters[1].action.state === 'knockdown' && sim.state.fighters[0].action.state === 'idle') {
        break;
      }
    }

    // 持續用 chef:skill_3（launchVy = 9）追打浮空中的 P2，記錄落地前實際浮空命中次數
    const ms = sim.state as unknown as MatchState;
    let airJuggleHits = 0;
    for (let attempt = 0; attempt < 5; attempt++) {
      // 保持貼近且把 P2 維持在可觸及低空以便測試追打上限
      if (ms.fighters[1].grounded) break;
      ms.fighters[0].position.x = ms.fighters[1].position.x - 0.85;
      ms.fighters[1].position.y = 0.8;
      ms.fighters[1].velocity.y = 6;
      ms.fighters[0].action.state = 'idle';
      ms.fighters[0].action.loop = true;
      ms.fighters[0].action.totalFrames = 0;

      sim.step({
        tick: sim.state.tick + 1,
        players: [makeInput(sim.state.tick + 1, { pressed: ['skill_3'] }), neutralInput(sim.state.tick + 1)],
        viewYaw: VIEW_YAW,
      });
      for (let t = 0; t < 24; t++) {
        const ev = sim.step({
          tick: sim.state.tick + 1,
          players: [neutralInput(sim.state.tick + 1), neutralInput(sim.state.tick + 1)],
          viewYaw: VIEW_YAW,
        });
        if (ev.some((e) => e.type === 'hit' && e.defender === 1)) {
          airJuggleHits += 1;
          break;
        }
      }
      // 跳過頓幀
      while (sim.state.fighters[0].hitstop.remainingFrames > 0) {
        sim.step({
          tick: sim.state.tick + 1,
          players: [neutralInput(sim.state.tick + 1), neutralInput(sim.state.tick + 1)],
          viewYaw: VIEW_YAW,
        });
      }
    }

    expect(airJuggleHits).toBe(CORE_CONSTANTS.JUGGLE_LIMIT);
  });
});

describe('驗收 8：競技場半徑與地面最小間距不變量（10,000 tick）', () => {
  it('seed 隨機輸入跑 10,000 tick，全程 r ≤ 12 + 1e-6 且雙地距離 ≥ 0.8 − 1e-6', () => {
    const sim = createCombatSimulation(
      createMatchConfig({
        fighters: ['chef', 'firefighter'],
        rules: { roundsToWin: 99, roundTimeSeconds: 600 },
        seed: 2026,
      }),
    );
    const rng = createRng(777);
    const btns: InputButton[] = ['light', 'heavy', 'skill_1', 'skill_2', 'skill_3', 'guard', 'jump', 'dash', 'ultimate'];

    for (let t = 1; t <= 10_000; t++) {
      const randInput = (): PlayerInputState => {
        const a = rng.next() * Math.PI * 2;
        const pressed: InputButton[] = rng.next() < 0.15 ? [btns[rng.int(btns.length)]!] : [];
        return makeInput(t, { move: { x: Math.cos(a), y: Math.sin(a) }, pressed });
      };
      sim.step({ tick: t, players: [randInput(), randInput()], viewYaw: VIEW_YAW });

      const f0 = sim.state.fighters[0];
      const f1 = sim.state.fighters[1];
      const r0 = Math.hypot(f0.position.x, f0.position.z);
      const r1 = Math.hypot(f1.position.x, f1.position.z);
      expect(r0).toBeLessThanOrEqual(ARENA_GEOMETRY.combatRadius + 1e-6);
      expect(r1).toBeLessThanOrEqual(ARENA_GEOMETRY.combatRadius + 1e-6);

      if (f0.grounded && f1.grounded) {
        const d = horizontalDistance(f0.position, f1.position);
        expect(d).toBeGreaterThanOrEqual(CORE_CONSTANTS.PUSH_MIN_DISTANCE - 1e-6);
      }
    }
  });
});

describe('核心次要修正回歸測試（頓幀推擠／回復、同幀防禦快照）', () => {
  it('頓幀中強制重疊時，頓幀角色座標不變（單方頓幀由另一方承擔全部分離，雙方頓幀雙方不動）', () => {
    // 1. 單方頓幀（場地中央）：消防員水柱命中僅對守方（P2）施加頓幀
    const simSingle = createSim('firefighter', 'worker');
    const msSingle = simSingle.state as unknown as MatchState;
    msSingle.fighters[0].position.x = -1.5;
    msSingle.fighters[1].position.x = 1.0;

    let t = simSingle.state.tick + 1;
    simSingle.step({ tick: t, players: [makeInput(t, { pressed: ['skill_1'] }), neutralInput(t)], viewYaw: VIEW_YAW });
    for (let i = 0; i < 30; i++) {
      t = simSingle.state.tick + 1;
      simSingle.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      if (simSingle.state.fighters[1].hitstop.remainingFrames > 0) break;
    }
    expect(simSingle.state.fighters[1].hitstop.remainingFrames).toBeGreaterThan(0);
    expect(simSingle.state.fighters[0].hitstop.remainingFrames).toBe(0);

    // 將未頓幀的 P1 強制疊到頓幀中的 P2 旁 0.2m
    msSingle.fighters[1].position.x = 0;
    msSingle.fighters[1].position.z = 0;
    msSingle.fighters[0].position.x = 0.2;
    msSingle.fighters[0].position.z = 0;
    t = simSingle.state.tick + 1;
    simSingle.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });

    // 頓幀中的 P2 座標完全不變，未頓幀的 P1 承擔全部分離位移並維持距離 ≥ 0.8m、半徑 ≤ 12m
    expect(simSingle.state.fighters[1].position.x).toBe(0);
    expect(simSingle.state.fighters[1].position.z).toBe(0);
    expect(
      horizontalDistance(simSingle.state.fighters[0].position, simSingle.state.fighters[1].position),
    ).toBeGreaterThanOrEqual(CORE_CONSTANTS.PUSH_MIN_DISTANCE - 1e-6);
    expect(Math.hypot(simSingle.state.fighters[0].position.x, simSingle.state.fighters[0].position.z)).toBeLessThanOrEqual(
      ARENA_GEOMETRY.combatRadius + 1e-6,
    );

    // 2. 單方頓幀貼近 12m 邊界：頓幀方（P2）在 (11.9, 0)，未頓幀方（P1）在 (12.0, 0) → P2 不動、P1 往內推到 (11.1, 0)
    msSingle.fighters[1].hitstop.remainingFrames = 3;
    msSingle.fighters[0].hitstop.remainingFrames = 0;
    msSingle.fighters[1].position.x = 11.9;
    msSingle.fighters[1].position.z = 0;
    msSingle.fighters[0].position.x = 12.0;
    msSingle.fighters[0].position.z = 0;
    t = simSingle.state.tick + 1;
    simSingle.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
    expect(simSingle.state.fighters[1].position.x).toBe(11.9);
    expect(simSingle.state.fighters[1].position.z).toBe(0);
    expect(Math.hypot(simSingle.state.fighters[0].position.x, simSingle.state.fighters[0].position.z)).toBeLessThanOrEqual(
      ARENA_GEOMETRY.combatRadius + 1e-6,
    );
    expect(
      horizontalDistance(simSingle.state.fighters[0].position, simSingle.state.fighters[1].position),
    ).toBeGreaterThanOrEqual(CORE_CONSTANTS.PUSH_MIN_DISTANCE - 1e-6);

    // 3. 雙方皆在頓幀（近戰命中）：強制重疊到 0.2m，本幀雙方皆不位移
    const simBoth = createSim('chef', 'worker');
    walkTogether(simBoth, 1.0);
    t = simBoth.state.tick + 1;
    simBoth.step({ tick: t, players: [makeInput(t, { pressed: ['heavy'] }), neutralInput(t)], viewYaw: VIEW_YAW });
    for (let i = 0; i < 25; i++) {
      t = simBoth.state.tick + 1;
      simBoth.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      if (
        simBoth.state.fighters[0].hitstop.remainingFrames > 0 &&
        simBoth.state.fighters[1].hitstop.remainingFrames > 0
      ) {
        break;
      }
    }
    expect(simBoth.state.fighters[0].hitstop.remainingFrames).toBeGreaterThan(0);
    expect(simBoth.state.fighters[1].hitstop.remainingFrames).toBeGreaterThan(0);

    const msBoth = simBoth.state as unknown as MatchState;
    msBoth.fighters[0].position.x = 0;
    msBoth.fighters[0].position.z = 0;
    msBoth.fighters[1].position.x = 0.2;
    msBoth.fighters[1].position.z = 0;
    t = simBoth.state.tick + 1;
    simBoth.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
    expect(simBoth.state.fighters[0].position.x).toBe(0);
    expect(simBoth.state.fighters[1].position.x).toBe(0.2);
  });

  it('頓幀期間火候、水壓、AED 與防禦值仍每幀推進（同時 action.frame 維持凍結）', () => {
    // 1. 消防員（水壓回復）vs 外科醫師（AED 回復與防禦值回復）
    const sim1 = createSim('firefighter', 'surgeon');
    const ms1 = sim1.state as unknown as MatchState;
    // 先讓消防員噴一次水消耗水壓並讓外科醫師格擋一次削防
    ms1.fighters[0].position.x = -2.0;
    ms1.fighters[1].position.x = 1.0;
    let t = sim1.state.tick + 1;
    sim1.step({
      tick: t,
      players: [makeInput(t, { pressed: ['skill_1'] }), makeInput(t, { held: ['guard'] })],
      viewYaw: VIEW_YAW,
    });
    // 等待水柱結束且超過防禦回復延遲（90 幀）與水壓回復延遲（30 幀）
    for (let i = 0; i < 160; i++) {
      t = sim1.state.tick + 1;
      sim1.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
    }
    // 調整數值低於上限，確保回復空間充足
    ms1.fighters[0].mechanic.value = 50;
    ms1.fighters[1].mechanic.value = 50;
    ms1.fighters[1].guard = 50;
    ms1.fighters[0].position.x = -0.8;
    ms1.fighters[1].position.x = 0.8;

    // 消防員以重擊（10 幀頓幀）命中外科醫師
    t = sim1.state.tick + 1;
    sim1.step({ tick: t, players: [makeInput(t, { pressed: ['heavy'] }), neutralInput(t)], viewYaw: VIEW_YAW });
    for (let i = 0; i < 25; i++) {
      t = sim1.state.tick + 1;
      sim1.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      if (sim1.state.fighters[0].hitstop.remainingFrames > 0) break;
    }
    expect(sim1.state.fighters[0].hitstop.remainingFrames).toBe(CORE_CONSTANTS.HITSTOP_HEAVY);

    // 連續驗證頓幀中的每幀變化
    for (let stepIdx = 0; stepIdx < 5; stepIdx++) {
      const f0FrameBefore = sim1.state.fighters[0].action.frame;
      const f1FrameBefore = sim1.state.fighters[1].action.frame;
      const waterBefore = sim1.state.fighters[0].mechanic.value;
      const aedBefore = sim1.state.fighters[1].mechanic.value;
      const guardBefore = sim1.state.fighters[1].guard;

      t = sim1.state.tick + 1;
      sim1.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });

      expect(sim1.state.fighters[0].action.frame).toBe(f0FrameBefore);
      expect(sim1.state.fighters[1].action.frame).toBe(f1FrameBefore);
      expect(sim1.state.fighters[0].mechanic.value).toBeCloseTo(
        waterBefore + CORE_CONSTANTS.FIREFIGHTER_WATER_REGEN_PER_SEC / 60,
        9,
      );
      expect(sim1.state.fighters[1].mechanic.value).toBeCloseTo(
        aedBefore + CORE_CONSTANTS.SURGEON_AED_REGEN_PER_SEC / 60,
        9,
      );
      expect(sim1.state.fighters[1].guard).toBeCloseTo(
        guardBefore + CORE_CONSTANTS.GUARD_REGEN_PER_SEC / 60,
        9,
      );
    }

    // 2. 主廚火候降溫於頓幀期間照常推進
    const sim2 = createSim('chef', 'worker');
    const ms2 = sim2.state as unknown as MatchState;
    ms2.fighters[0].mechanic.value = 80;
    // 閒置超過 180 幀啟動火候衰減
    for (let i = 0; i < 190; i++) {
      t = sim2.state.tick + 1;
      sim2.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
    }
    ms2.fighters[0].position.x = -0.8;
    ms2.fighters[1].position.x = 0.8;
    // 由 P2（worker）出重擊讓雙方進頓幀（P1 主廚未命中對手，保持降溫狀態）
    t = sim2.state.tick + 1;
    sim2.step({ tick: t, players: [neutralInput(t), makeInput(t, { pressed: ['heavy'] })], viewYaw: VIEW_YAW });
    for (let i = 0; i < 30; i++) {
      t = sim2.state.tick + 1;
      sim2.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      if (sim2.state.fighters[0].hitstop.remainingFrames > 0) break;
    }
    expect(sim2.state.fighters[0].hitstop.remainingFrames).toBe(CORE_CONSTANTS.HITSTOP_HEAVY);

    const heatBefore = sim2.state.fighters[0].mechanic.value;
    const chefFrameBefore = sim2.state.fighters[0].action.frame;
    t = sim2.state.tick + 1;
    sim2.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
    expect(sim2.state.fighters[0].action.frame).toBe(chefFrameBefore);
    expect(sim2.state.fighters[0].mechanic.value).toBeCloseTo(
      heatBefore - CORE_CONSTANTS.CHEF_HEAT_DECAY_PER_SEC / 60,
      9,
    );
  });

  it('同幀兩次命中且第一擊 guardBreak 時，第二擊仍沿用結算前的防禦快照且不重複發 guard_break', () => {
    const sim = createSim('firefighter', 'chef');
    const ms = sim.state as unknown as MatchState;
    ms.fighters[0].position.x = -4.0;
    ms.fighters[1].position.x = 4.0;

    // 1. 先透過正常模擬流程施放 skill_1 生成具合法 projectileMeta 的 water_jet
    let t = sim.state.tick + 1;
    sim.step({ tick: t, players: [makeInput(t, { pressed: ['skill_1'] }), neutralInput(t)], viewYaw: VIEW_YAW });
    for (let i = 0; i < 42; i++) {
      t = sim.state.tick + 1;
      sim.step({ tick: t, players: [neutralInput(t), neutralInput(t)], viewYaw: VIEW_YAW });
      // 在尚未抵達目標前延長投射物壽命，確保可與下一招 skill_2（startup 26）同幀抵達
      const wj = ms.fighters[0].projectiles[0];
      if (wj) {
        wj.position.x = -6.0;
        wj.remainingFrames = 60;
      }
    }
    expect(sim.state.fighters[0].action.state).toBe('idle');
    expect(sim.state.fighters[0].projectiles).toHaveLength(1);

    // 2. 將雙方拉近至消防斧重劈（skill_2，startup 26，guardBreak: true）觸及內，P2 全程防禦
    ms.fighters[0].position.x = -0.6;
    ms.fighters[1].position.x = 0.6;
    const hpBefore = ms.fighters[1].hp;

    t = sim.state.tick + 1;
    sim.step({
      tick: t,
      players: [makeInput(t, { pressed: ['skill_2'] }), makeInput(t, { held: ['guard'] })],
      viewYaw: VIEW_YAW,
    });

    // 推進到 frame 25（下 1 tick 即為 skill_2 首次 active 幀 26），把水柱放到恰好下 1 tick 撞上 P2 的位置
    for (let f = 1; f <= 25; f++) {
      const wj = ms.fighters[0].projectiles[0]!;
      wj.position.x = -6.0;
      wj.remainingFrames = 30;
      t = sim.state.tick + 1;
      sim.step({
        tick: t,
        players: [neutralInput(t), makeInput(t, { held: ['guard'] })],
        viewYaw: VIEW_YAW,
      });
    }
    expect(sim.state.fighters[0].action.frame).toBe(25);
    expect(sim.state.fighters[1].action.state).toBe('guard');

    // water_jet 速度 12 m/s（每 tick +0.2m），放到 x = 0.4 → 下 1 tick 移到 0.6 與 P2（0.6）重疊
    const wj = ms.fighters[0].projectiles[0]!;
    wj.position.x = 0.4;
    wj.position.y = 1.0;
    wj.position.z = 0;

    t = sim.state.tick + 1;
    const sameTickEvents = sim.step({
      tick: t,
      players: [neutralInput(t), makeInput(t, { held: ['guard'] })],
      viewYaw: VIEW_YAW,
    });

    const guardEvents = sameTickEvents.filter((e) => e.type === 'guard' && e.defender === 1);
    const guardBreakEvents = sameTickEvents.filter((e) => e.type === 'guard_break' && e.slot === 1);
    const hitEvents = sameTickEvents.filter((e) => e.type === 'hit' && e.defender === 1);

    // 兩次皆走防禦快照（skill_2 削血 11 + water_jet 削血 1 = 12），只發 1 次 guard_break，零次乾淨命中
    expect(guardEvents).toHaveLength(2);
    expect(guardBreakEvents).toHaveLength(1);
    expect(hitEvents).toHaveLength(0);
    expect(sim.state.fighters[1].action.state).toBe('guard_break');
    expect(sim.state.fighters[1].stunFrames).toBe(CORE_CONSTANTS.GUARD_BREAK_FRAMES);
    expect(sim.state.fighters[1].hp).toBe(hpBefore - Math.round(110 * 0.1) - Math.round(12 * 0.1));
  });
});
