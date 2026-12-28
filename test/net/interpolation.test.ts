import { describe, expect, it } from 'vitest';

import { createCombatSimulation, createMultiMatchConfig } from '../../src/core';
import type { MultiCombatEvent, MultiMatchState } from '../../src/types/combat';
import {
  MAX_SNAPSHOT_BUFFER_SIZE,
  createSnapshotBuffer,
  lerpAngleShortest,
} from '../../src/net';
import type { DecodedRoomSnapshot } from '../../src/net';

function makeBaseState(tick: number): MultiMatchState {
  const cfg = createMultiMatchConfig({
    fighters: ['chef', 'firefighter', 'boxer'],
    format: 'ffa',
    seed: 11,
  });
  const sim = createCombatSimulation(cfg);
  const state = structuredClone(sim.state) as MultiMatchState;
  state.tick = tick;
  state.phase = 'fighting';
  return state;
}

describe('interpolation（加入方快照插值緩衝、最短弧 yaw、id 配對、斷流停格與事件恰好一次）', () => {
  it('預設 delayTicks：30 Hz = 4 tick、20 Hz = 6 tick；抖動自適應限制在 2..10 範圍', () => {
    const buf30 = createSnapshotBuffer({ snapshotHz: 30 });
    expect(buf30.delayTicks).toBe(4);

    const buf20 = createSnapshotBuffer({ snapshotHz: 20 });
    expect(buf20.delayTicks).toBe(6);

    // 連續注入大抖動到達時間，延遲自適應上限不超過 10
    let t = 1000;
    for (let seq = 1; seq <= 20; seq++) {
      t += seq % 2 === 0 ? 180 : 10;
      buf30.push({ seq, state: makeBaseState(seq * 2), events: [] }, t);
    }
    expect(buf30.delayTicks).toBeGreaterThanOrEqual(4);
    expect(buf30.delayTicks).toBeLessThanOrEqual(10);
  });

  it('push 依 seq 排序去重、最多保留 32 筆，且 renderTick 單調遞增', () => {
    const buf = createSnapshotBuffer({ snapshotHz: 30, delayTicks: 4 });
    // 亂序推入 + 重複推入
    expect(buf.push({ seq: 3, state: makeBaseState(6), events: [] }, 1100)).toBe(true);
    expect(buf.push({ seq: 1, state: makeBaseState(2), events: [] }, 1033)).toBe(true);
    expect(buf.push({ seq: 2, state: makeBaseState(4), events: [] }, 1066)).toBe(true);
    expect(buf.push({ seq: 2, state: makeBaseState(4), events: [] }, 1066)).toBe(false);
    expect(buf.size).toBe(3);

    // 推入超過 32 筆時上限維持 32 筆
    for (let seq = 4; seq <= 40; seq++) {
      buf.push({ seq, state: makeBaseState(seq * 2), events: [] }, 1000 + seq * 33.333);
    }
    expect(buf.size).toBe(MAX_SNAPSHOT_BUFFER_SIZE);
    // 已淘汰的舊 seq 不可重複推入
    expect(buf.push({ seq: 1, state: makeBaseState(2), events: [] }, 3000)).toBe(false);

    // 取樣時間往前推進時 renderTick 必單調不減
    let prevRenderTick = -Infinity;
    for (let ms = 2300; ms <= 2800; ms += 16.667) {
      const sampled = buf.sample(ms);
      expect(sampled).not.toBeNull();
      expect(sampled!.renderTick).toBeGreaterThanOrEqual(prevRenderTick);
      prevRenderTick = sampled!.renderTick;
    }
  });

  it('線性插值位置／速度、最短弧跨 ±π 插值 yaw、同 state+instanceId 才插值 action.frame', () => {
    // 驗證最短弧函式跨 ±π 兩個方向
    const midPosToNeg = lerpAngleShortest(3.0, -3.0, 0.5);
    expect(Math.abs(Math.abs(midPosToNeg) - Math.PI)).toBeLessThan(1e-6);
    const midNegToPos = lerpAngleShortest(-3.0, 3.0, 0.5);
    expect(Math.abs(Math.abs(midNegToPos) - Math.PI)).toBeLessThan(1e-6);

    const buf = createSnapshotBuffer({ snapshotHz: 30, delayTicks: 4 });

    const s10 = makeBaseState(10);
    s10.fighters[0].position = { x: 0, y: 0, z: 0 };
    s10.fighters[0].velocity = { x: 2, y: 0, z: 0 };
    s10.fighters[0].facingYaw = 3.0;
    s10.fighters[0].hp = 900;
    s10.fighters[0].action = {
      state: 'light_1',
      moveId: 'chef:light_1',
      instanceId: 5,
      frame: 4,
      totalFrames: 20,
      normalized: 0.2,
      phase: 'startup',
      loop: false,
    };
    // fighter[1] 之後將改變 instanceId，驗證不插值 action.frame
    s10.fighters[1].action = {
      state: 'light_1',
      moveId: 'firefighter:light_1',
      instanceId: 2,
      frame: 10,
      totalFrames: 20,
      normalized: 0.5,
      phase: 'active',
      loop: false,
    };

    const s14 = makeBaseState(14);
    s14.fighters[0].position = { x: 4, y: 2, z: -4 };
    s14.fighters[0].velocity = { x: 6, y: 0, z: 0 };
    s14.fighters[0].facingYaw = -3.0;
    s14.fighters[0].hp = 750; // 離散欄位在到達 tick 14 前應保持 900
    s14.fighters[0].action = {
      state: 'light_1',
      moveId: 'chef:light_1',
      instanceId: 5,
      frame: 8,
      totalFrames: 20,
      normalized: 0.4,
      phase: 'active',
      loop: false,
    };
    s14.fighters[1].action = {
      state: 'light_1',
      moveId: 'firefighter:light_1',
      instanceId: 3, // 新 instanceId！
      frame: 1,
      totalFrames: 20,
      normalized: 0.05,
      phase: 'startup',
      loop: false,
    };

    const s16 = makeBaseState(16);

    buf.push({ seq: 1, state: s10, events: [] }, 1000);
    buf.push({ seq: 2, state: s14, events: [] }, 1066.667);
    buf.push({ seq: 3, state: s16, events: [] }, 1100);

    // 在 1100 ms：renderTick = 16 + 0 - 4 = 12（s10 與 s14 的正中點 alpha = 0.5）
    const mid = buf.sample(1100)!;
    expect(mid.renderTick).toBeCloseTo(12, 4);
    expect(mid.state.fighters[0].position.x).toBeCloseTo(2, 4);
    expect(mid.state.fighters[0].position.y).toBeCloseTo(1, 4);
    expect(mid.state.fighters[0].position.z).toBeCloseTo(-2, 4);
    expect(mid.state.fighters[0].velocity.x).toBeCloseTo(4, 4);
    expect(Math.abs(Math.abs(mid.state.fighters[0].facingYaw) - Math.PI)).toBeLessThan(1e-4);
    // 離散欄位取較舊快照（900）
    expect(mid.state.fighters[0].hp).toBe(900);
    // 同 state + instanceId → frame 插值到 6、normalized 插值到 0.3
    expect(mid.state.fighters[0].action.frame).toBeCloseTo(6, 4);
    expect(mid.state.fighters[0].action.normalized).toBeCloseTo(0.3, 4);
    // 不同 instanceId → 維持較舊快照的 frame = 10
    expect(mid.state.fighters[1].action.frame).toBe(10);
    expect(mid.state.fighters[1].action.instanceId).toBe(2);
  });

  it('區域與投射物依 id 配對插值，單邊存在者於 renderTick 到達時出現或消失', () => {
    const buf = createSnapshotBuffer({ snapshotHz: 30, delayTicks: 4 });

    const s10 = makeBaseState(10);
    s10.fighters[0].zones = [
      { id: 1, kind: 'hot_oil', owner: 0, position: { x: 0, y: 0, z: 0 }, radius: 1.5, remainingFrames: 100, totalFrames: 120 },
      { id: 2, kind: 'smoke_screen', owner: 0, position: { x: 3, y: 0, z: 0 }, radius: 2, remainingFrames: 2, totalFrames: 120 },
    ];
    s10.fighters[0].projectiles = [
      { id: 10, kind: 'water_jet', owner: 0, position: { x: 1, y: 1, z: 0 }, velocity: { x: 10, y: 0, z: 0 }, radius: 0.4, remainingFrames: 20, hitsRemaining: 3 },
      { id: 11, kind: 'oil_splash', owner: 0, position: { x: -2, y: 1, z: 0 }, velocity: { x: -5, y: 0, z: 0 }, radius: 0.3, remainingFrames: 1, hitsRemaining: 1 },
    ];

    const s14 = makeBaseState(14);
    s14.fighters[0].zones = [
      // id 1 存在兩邊（位置平移）; id 2 消失; id 3 新出現
      { id: 1, kind: 'hot_oil', owner: 0, position: { x: 2, y: 0, z: 4 }, radius: 1.5, remainingFrames: 96, totalFrames: 120 },
      { id: 3, kind: 'cryo_field', owner: 0, position: { x: -3, y: 0, z: 1 }, radius: 1.8, remainingFrames: 120, totalFrames: 120 },
    ];
    s14.fighters[0].projectiles = [
      // id 10 存在兩邊; id 11 消失; id 12 新出現
      { id: 10, kind: 'water_jet', owner: 0, position: { x: 5, y: 1, z: 0 }, velocity: { x: 10, y: 0, z: 0 }, radius: 0.4, remainingFrames: 16, hitsRemaining: 3 },
      { id: 12, kind: 'arc_bolt', owner: 0, position: { x: 0, y: 1, z: 2 }, velocity: { x: 0, y: 0, z: 8 }, radius: 0.3, remainingFrames: 30, hitsRemaining: 1 },
    ];

    buf.push({ seq: 1, state: s10, events: [] }, 1000);
    buf.push({ seq: 2, state: s14, events: [] }, 1066.667);
    buf.push({ seq: 3, state: makeBaseState(16), events: [] }, 1100);

    // renderTick = 12 (midpoint between 10 and 14)
    const mid = buf.sample(1100)!;
    expect(mid.state.fighters[0].zones.map((z) => z.id)).toEqual([1, 2]);
    expect(mid.state.fighters[0].zones[0]!.position).toEqual({ x: 1, y: 0, z: 2 });
    expect(mid.state.fighters[0].projectiles.map((p) => p.id)).toEqual([10, 11]);
    expect(mid.state.fighters[0].projectiles[0]!.position.x).toBeCloseTo(3, 4);

    // renderTick = 14 (到達 s14)：id 2 / 11 消失，id 3 / 12 出現
    const at14 = buf.sample(1133.334)!;
    expect(at14.renderTick).toBeGreaterThanOrEqual(14);
    expect(at14.state.fighters[0].zones.map((z) => z.id)).toEqual([1, 3]);
    expect(at14.state.fighters[0].projectiles.map((p) => p.id)).toEqual([10, 12]);
  });

  it('斷流時最多外推 3 tick，之後完全停格；每個事件於 renderTick 越過時恰好放出一次', () => {
    const buf = createSnapshotBuffer({ snapshotHz: 30, delayTicks: 4 });

    const ev1: MultiCombatEvent = { type: 'jump', tick: 11, slot: 0, position: { x: 0, y: 0, z: 0 } };
    const ev2: MultiCombatEvent = { type: 'dash', tick: 13, slot: 1, position: { x: 1, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } };
    const ev3: MultiCombatEvent = {
      type: 'round_end',
      tick: 14,
      result: { round: 1, winner: 0, reason: 'ko', remainingHp: [800, 0, 0], placements: [1, 2, 3], winnerTeam: null },
    };

    const s10 = makeBaseState(10);
    const s14 = makeBaseState(14);
    s14.fighters[0].position = { x: 1, y: 0, z: 0 };
    s14.fighters[0].velocity = { x: 6, y: 0, z: 0 }; // 6 m/s → 3 ticks = 0.3 m

    const snap1: DecodedRoomSnapshot = { seq: 1, state: s10, events: [ev1] };
    const snap2: DecodedRoomSnapshot = { seq: 2, state: s14, events: [ev2, ev3] };

    buf.push(snap1, 1000);
    buf.push(snap2, 1066.667);
    // 重複 push 不得導致事件重複放出
    buf.push(snap2, 1066.667);

    const emitted: MultiCombatEvent[] = [];

    // t=1066.667 → renderTick = 14 - 4 = 10：ev1(11) 尚未到
    const r0 = buf.sample(1066.667)!;
    emitted.push(...r0.events);
    expect(r0.events).toHaveLength(0);

    // t=1100 (+2 tick) → renderTick = 12：只放出 ev1(11)
    const r1 = buf.sample(1100)!;
    emitted.push(...r1.events);
    expect(r1.events.map((e) => e.type)).toEqual(['jump']);

    // t=1133.334 (+4 tick) → renderTick = 14：放出 ev2(13) 與 ev3(14)，且 state.results 累積第 1 回合
    const r2 = buf.sample(1133.334)!;
    emitted.push(...r2.events);
    expect(r2.events.map((e) => e.type)).toEqual(['dash', 'round_end']);
    expect(r2.state.results).toHaveLength(1);
    expect(r2.state.results[0]!.winner).toBe(0);

    // 斷流外推：+3 tick 到達 renderTick = 17 (= 14 + 3)，位移 = 1 + 6 * (3/60) = 1.3 m
    const rExtrap = buf.sample(1183.334)!;
    emitted.push(...rExtrap.events);
    expect(rExtrap.renderTick).toBeCloseTo(17, 3);
    expect(rExtrap.state.fighters[0].position.x).toBeCloseTo(1.3, 3);

    // 持續斷流 2 秒後仍完全凍結於 renderTick = 17、位置 1.3 m，且無任何重複事件
    const rFrozen = buf.sample(3183.334)!;
    emitted.push(...rFrozen.events);
    expect(rFrozen.renderTick).toBeCloseTo(17, 3);
    expect(rFrozen.state.fighters[0].position.x).toBeCloseTo(1.3, 3);
    expect(emitted.map((e) => e.type)).toEqual(['jump', 'dash', 'round_end']);
  });
});
