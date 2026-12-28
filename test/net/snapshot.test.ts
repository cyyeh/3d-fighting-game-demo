import { describe, expect, it } from 'vitest';

import {
  createCombatSimulation,
  createMultiMatchConfig,
} from '../../src/core';
import type {
  FighterId,
  MultiCombatEvent,
  MultiMatchState,
} from '../../src/types/combat';
import { INPUT_BUTTONS, neutralInput } from '../../src/types/input';
import type { ButtonState, InputButton, PlayerInputState } from '../../src/types/input';
import {
  NetError,
  decodeRoomSnapshot,
  encodeRoomSnapshot,
} from '../../src/net';
import { decodeBase64Url, encodeBase64Url } from '../../src/net/encoding';

function makeDeterministicInput(tick: number, slot: number, lcgNext: () => number): PlayerInputState {
  const buttons = {} as Record<InputButton, ButtonState>;
  const r = lcgNext();
  const activeBtnIdx = r % 20;
  for (let i = 0; i < INPUT_BUTTONS.length; i++) {
    const b = INPUT_BUTTONS[i]!;
    const hit = i === activeBtnIdx;
    buttons[b] = { held: hit, pressed: hit && tick % 3 === 0, released: false };
  }
  const angle = ((r >>> 8) % 360) * (Math.PI / 180);
  const mag = (r & 1) === 0 ? 1 : 0.5;
  return {
    tick,
    move: { x: Math.cos(angle) * mag, y: Math.sin(angle) * mag },
    buttons,
    source: 'keyboard',
    ...(tick % 97 === slot * 7 ? { targetCycle: 1 as const } : {}),
  };
}

function makeLcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state;
  };
}

function shortestAngleDiff(a: number, b: number): number {
  const twoPi = Math.PI * 2;
  return Math.abs(((((b - a + Math.PI) % twoPi) + twoPi) % twoPi) - Math.PI);
}

function assertEq<T>(actual: T, expected: T, label: string): void {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function assertClose(actual: number, expected: number, tol: number, label: string): void {
  if (Math.abs(actual - expected) > tol) {
    throw new Error(`${label}: |${actual} - ${expected}| > ${tol}`);
  }
}

function assertArrayEq(a: readonly number[] | null | undefined, b: readonly number[] | null | undefined, label: string): void {
  if (a == null && b == null) return;
  if (a == null || b == null || a.length !== b.length) {
    throw new Error(`${label}: array mismatch ${String(a)} vs ${String(b)}`);
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) throw new Error(`${label}[${i}]: expected ${b[i]}, got ${a[i]}`);
  }
}

function expectStateClose(actual: MultiMatchState, expected: MultiMatchState): void {
  assertEq(actual.tick, expected.tick, 'tick');
  assertEq(actual.phase, expected.phase, 'phase');
  assertEq(actual.phaseFrame, expected.phaseFrame, 'phaseFrame');
  assertEq(actual.round, expected.round, 'round');
  assertEq(actual.roundTimerFrames, expected.roundTimerFrames, 'roundTimerFrames');
  assertArrayEq(actual.roundWins, expected.roundWins, 'roundWins');
  assertEq(actual.winner, expected.winner, 'winner');
  assertEq(actual.winnerTeam ?? null, expected.winnerTeam ?? null, 'winnerTeam');
  assertArrayEq(actual.placements ?? null, expected.placements ?? null, 'placements');
  assertArrayEq(actual.teamRoundWins ?? null, expected.teamRoundWins ?? null, 'teamRoundWins');
  assertClose(actual.timeScale, expected.timeScale, 0.0005 + 1e-9, 'timeScale');
  assertEq(actual.fighters.length, expected.fighters.length, 'fighters.length');

  for (let i = 0; i < expected.fighters.length; i++) {
    const a = actual.fighters[i]!;
    const e = expected.fighters[i]!;
    const p = `f[${i}]`;
    assertEq(a.slot, e.slot, `${p}.slot`);
    assertEq(a.fighterId, e.fighterId, `${p}.fighterId`);
    assertClose(a.position.x, e.position.x, 0.0005 + 1e-9, `${p}.pos.x`);
    assertClose(a.position.y, e.position.y, 0.0005 + 1e-9, `${p}.pos.y`);
    assertClose(a.position.z, e.position.z, 0.0005 + 1e-9, `${p}.pos.z`);
    assertClose(a.velocity.x, e.velocity.x, 1 / 512 + 1e-9, `${p}.vel.x`);
    assertClose(a.velocity.y, e.velocity.y, 1 / 512 + 1e-9, `${p}.vel.y`);
    assertClose(a.velocity.z, e.velocity.z, 1 / 512 + 1e-9, `${p}.vel.z`);
    if (shortestAngleDiff(a.facingYaw, e.facingYaw) > Math.PI / 65536 + 1e-9) {
      throw new Error(`${p}.facingYaw diff exceeded half step`);
    }
    assertEq(a.grounded, e.grounded, `${p}.grounded`);
    assertClose(a.hp, e.hp, 1 / 32 + 1e-9, `${p}.hp`);
    assertClose(a.maxHp, e.maxHp, 1 / 32 + 1e-9, `${p}.maxHp`);
    assertClose(a.meter, e.meter, 1 / 512 + 1e-9, `${p}.meter`);
    assertClose(a.maxMeter, e.maxMeter, 1 / 512 + 1e-9, `${p}.maxMeter`);
    assertClose(a.guard, e.guard, 1 / 512 + 1e-9, `${p}.guard`);
    assertClose(a.maxGuard, e.maxGuard, 1 / 512 + 1e-9, `${p}.maxGuard`);
    assertEq(a.action.state, e.action.state, `${p}.action.state`);
    assertEq(a.action.moveId, e.action.moveId, `${p}.action.moveId`);
    assertEq(a.action.instanceId, e.action.instanceId, `${p}.action.instanceId`);
    assertEq(a.action.frame, e.action.frame, `${p}.action.frame`);
    assertEq(a.action.totalFrames, e.action.totalFrames, `${p}.action.totalFrames`);
    assertEq(a.action.phase, e.action.phase, `${p}.action.phase`);
    assertEq(a.action.loop, e.action.loop, `${p}.action.loop`);
    assertClose(a.action.normalized, e.action.normalized, 1e-9, `${p}.action.normalized`);
    assertEq(a.hitstop.remainingFrames, e.hitstop.remainingFrames, `${p}.hitstop.rem`);
    assertEq(a.hitstop.totalFrames, e.hitstop.totalFrames, `${p}.hitstop.tot`);
    assertEq(a.hitstop.isDefender, e.hitstop.isDefender, `${p}.hitstop.def`);
    assertEq(a.stunFrames, e.stunFrames, `${p}.stunFrames`);
    assertEq(a.invulnerableFrames, e.invulnerableFrames, `${p}.invulnFrames`);
    assertEq(a.mechanic.kind, e.mechanic.kind, `${p}.mechanic.kind`);
    assertClose(a.mechanic.value, e.mechanic.value, 1 / 128 + 1e-9, `${p}.mechanic.value`);
    assertClose(a.mechanic.max, e.mechanic.max, 1 / 128 + 1e-9, `${p}.mechanic.max`);
    assertEq(a.mechanic.active, e.mechanic.active, `${p}.mechanic.active`);
    assertEq(a.mechanic.cooldownFrames, e.mechanic.cooldownFrames, `${p}.mechanic.cd`);
    assertEq(a.combo.hits, e.combo.hits, `${p}.combo.hits`);
    assertClose(a.combo.damage, e.combo.damage, 1 / 32 + 1e-9, `${p}.combo.damage`);
    assertEq(a.targetSlot ?? null, e.targetSlot ?? null, `${p}.targetSlot`);
    assertEq(a.teamId ?? null, e.teamId ?? null, `${p}.teamId`);
    assertEq(a.eliminated ?? false, e.eliminated ?? false, `${p}.eliminated`);
    if (a.elimination == null || e.elimination == null) {
      assertEq(a.elimination ?? null, e.elimination ?? null, `${p}.elimination`);
    } else {
      assertEq(a.elimination.tick, e.elimination.tick, `${p}.elim.tick`);
      assertEq(a.elimination.reason, e.elimination.reason, `${p}.elim.reason`);
      assertEq(a.elimination.placement, e.elimination.placement, `${p}.elim.placement`);
      assertEq(a.elimination.by, e.elimination.by, `${p}.elim.by`);
    }

    assertEq(a.statusEffects.length, e.statusEffects.length, `${p}.status.len`);
    for (let j = 0; j < e.statusEffects.length; j++) {
      const as = a.statusEffects[j]!;
      const es = e.statusEffects[j]!;
      assertEq(as.kind, es.kind, `${p}.status[${j}].kind`);
      assertEq(as.remainingFrames, es.remainingFrames, `${p}.status[${j}].rem`);
      assertEq(as.totalFrames, es.totalFrames, `${p}.status[${j}].tot`);
      assertEq(as.source, es.source, `${p}.status[${j}].source`);
      assertClose(as.magnitude, es.magnitude, 0.0005 + 1e-9, `${p}.status[${j}].mag`);
    }

    assertEq(a.zones.length, e.zones.length, `${p}.zones.len`);
    for (let j = 0; j < e.zones.length; j++) {
      const az = a.zones[j]!;
      const ez = e.zones[j]!;
      assertEq(az.id, ez.id, `${p}.zones[${j}].id`);
      assertEq(az.kind, ez.kind, `${p}.zones[${j}].kind`);
      assertEq(az.owner, ez.owner, `${p}.zones[${j}].owner`);
      assertClose(az.position.x, ez.position.x, 0.0005 + 1e-9, `${p}.zones[${j}].x`);
      assertClose(az.position.y, ez.position.y, 0.0005 + 1e-9, `${p}.zones[${j}].y`);
      assertClose(az.position.z, ez.position.z, 0.0005 + 1e-9, `${p}.zones[${j}].z`);
      assertClose(az.radius, ez.radius, 0.0005 + 1e-9, `${p}.zones[${j}].radius`);
      assertEq(az.remainingFrames, ez.remainingFrames, `${p}.zones[${j}].rem`);
      assertEq(az.totalFrames, ez.totalFrames, `${p}.zones[${j}].tot`);
    }

    assertEq(a.projectiles.length, e.projectiles.length, `${p}.proj.len`);
    for (let j = 0; j < e.projectiles.length; j++) {
      const ap = a.projectiles[j]!;
      const ep = e.projectiles[j]!;
      assertEq(ap.id, ep.id, `${p}.proj[${j}].id`);
      assertEq(ap.kind, ep.kind, `${p}.proj[${j}].kind`);
      assertEq(ap.owner, ep.owner, `${p}.proj[${j}].owner`);
      assertClose(ap.position.x, ep.position.x, 0.0005 + 1e-9, `${p}.proj[${j}].px`);
      assertClose(ap.position.y, ep.position.y, 0.0005 + 1e-9, `${p}.proj[${j}].py`);
      assertClose(ap.position.z, ep.position.z, 0.0005 + 1e-9, `${p}.proj[${j}].pz`);
      assertClose(ap.velocity.x, ep.velocity.x, 1 / 512 + 1e-9, `${p}.proj[${j}].vx`);
      assertClose(ap.velocity.y, ep.velocity.y, 1 / 512 + 1e-9, `${p}.proj[${j}].vy`);
      assertClose(ap.velocity.z, ep.velocity.z, 1 / 512 + 1e-9, `${p}.proj[${j}].vz`);
      assertClose(ap.radius, ep.radius, 0.0005 + 1e-9, `${p}.proj[${j}].r`);
      assertEq(ap.remainingFrames, ep.remainingFrames, `${p}.proj[${j}].rem`);
      assertEq(ap.hitsRemaining, ep.hitsRemaining, `${p}.proj[${j}].hits`);
    }
  }
}

describe('snapshot（2–8 人房主權威二進位快照編解碼、30 種事件、體積預算與事件順延）', () => {
  it('真實 8 人 FFA 與 4v4 分隊各跑 600 tick，每筆快照編解碼誤差皆於半個量化步長內', () => {
    const roster8: FighterId[] = [
      'chef',
      'firefighter',
      'surgeon',
      'worker',
      'police',
      'mechanic',
      'electrician',
      'scientist',
    ];

    const configs = [
      createMultiMatchConfig({ fighters: roster8, format: 'ffa', seed: 101 }),
      createMultiMatchConfig({
        fighters: roster8,
        format: 'team_4v4',
        teams: [0, 0, 0, 0, 1, 1, 1, 1],
        seed: 202,
      }),
    ];

    for (const cfg of configs) {
      const sim = createCombatSimulation(cfg);
      const lcg = makeLcg(cfg.seed);
      let seq = 0;
      let accEvents: MultiCombatEvent[] = [];

      for (let t = 1; t <= 600; t++) {
        const players = roster8.map((_, slot) => makeDeterministicInput(t, slot, lcg)) as [
          PlayerInputState,
          PlayerInputState,
          ...PlayerInputState[],
        ];
        const stepEvents = sim.step({ tick: t, players, viewYaw: Math.PI });
        accEvents.push(...stepEvents);

        // 每 2 tick（30 Hz）檢查一次編解碼往返
        if (t % 2 === 0) {
          seq += 1;
          const encoded = encodeRoomSnapshot(sim.state, accEvents, seq);
          expect(encoded.carried).toBe(0);
          const decoded = decodeRoomSnapshot(encoded.data, cfg);
          expect(decoded.ok).toBe(true);
          if (decoded.ok) {
            expect(decoded.value.seq).toBe(seq);
            expectStateClose(decoded.value.state, sim.state as MultiMatchState);
            expect(decoded.value.events.map((e) => [e.type, e.tick])).toEqual(
              accEvents.map((e) => [e.type, e.tick]),
            );
          }
          accEvents = [];
        }
      }
    }
  });

  it('全部 30 種 CombatEvent 皆可完整無損（於量化誤差內）往返', () => {
    const cfg = createMultiMatchConfig({
      fighters: ['chef', 'firefighter', 'surgeon', 'worker'],
      format: 'team_2v2',
      teams: [0, 0, 1, 1],
      seed: 1,
    });
    const sim = createCombatSimulation(cfg);

    const all30Events: MultiCombatEvent[] = [
      { type: 'move_start', tick: 10, slot: 0, moveId: 'chef:light_1' },
      { type: 'attack_active', tick: 11, slot: 1, moveId: 'firefighter:skill_2', position: { x: 1.25, y: 0.5, z: -2.5 } },
      {
        type: 'hit',
        tick: 12,
        attacker: 0,
        defender: 2,
        moveId: 'chef:heavy',
        source: 'melee',
        position: { x: 0.5, y: 1.0, z: -0.25 },
        direction: { x: 0.707, y: 0, z: -0.707 },
        damage: 85.5,
        counter: true,
        comboCount: 3,
        reaction: 'launch',
        feedback: { strength: 'heavy', hitstopFrames: 6, shake: { amplitude: 0.18, durationFrames: 8 } },
      },
      {
        type: 'guard',
        tick: 13,
        attacker: 3,
        defender: 1,
        moveId: null,
        position: { x: -1, y: 1.2, z: 0.3 },
        guardDamage: 22.5,
        chipDamage: 4.25,
        feedback: { strength: 'light', hitstopFrames: 3, shake: null },
      },
      {
        type: 'guard_break',
        tick: 14,
        slot: 1,
        position: { x: -1, y: 0, z: 0.3 },
        feedback: { strength: 'heavy', hitstopFrames: 10, shake: { amplitude: 0.25, durationFrames: 12 } },
      },
      { type: 'super_armor_absorb', tick: 15, slot: 3, position: { x: 2, y: 0.8, z: 1 }, damage: 30 },
      { type: 'knockdown', tick: 16, slot: 2, position: { x: 3, y: 0, z: -1 } },
      { type: 'wakeup', tick: 17, slot: 2, invulnerableFrames: 30 },
      { type: 'dash', tick: 18, slot: 0, position: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } },
      { type: 'jump', tick: 19, slot: 1, position: { x: -2, y: 0, z: 2 } },
      { type: 'land', tick: 20, slot: 1, position: { x: -2, y: 0, z: 2 }, hard: true },
      {
        type: 'boundary_impact',
        tick: 21,
        slot: 2,
        position: { x: 12, y: 1, z: 0 },
        normal: { x: -1, y: 0, z: 0 },
        feedback: { strength: 'heavy', hitstopFrames: 8, shake: { amplitude: 0.3, durationFrames: 10 } },
      },
      {
        type: 'projectile_spawn',
        tick: 22,
        projectileId: 99,
        owner: 1,
        kind: 'water_dragon',
        position: { x: -1, y: 1, z: 0 },
        direction: { x: 1, y: 0, z: 0 },
      },
      {
        type: 'projectile_end',
        tick: 23,
        projectileId: 99,
        owner: 1,
        kind: 'water_dragon',
        position: { x: 5, y: 1, z: 0 },
        reason: 'boundary',
      },
      {
        type: 'zone_spawn',
        tick: 24,
        zoneId: 42,
        owner: 0,
        kind: 'hot_oil',
        position: { x: 1.5, y: 0, z: -1.5 },
        radius: 2.25,
        durationFrames: 300,
      },
      { type: 'zone_end', tick: 25, zoneId: 42, owner: 0, kind: 'hot_oil' },
      { type: 'status_applied', tick: 26, slot: 2, status: 'burn_slow', durationFrames: 180, source: 0 },
      { type: 'status_ended', tick: 27, slot: 2, status: 'burn_slow' },
      { type: 'mechanic', tick: 28, slot: 0, mechanic: 'heat', change: 'activated' },
      { type: 'meter_full', tick: 29, slot: 0 },
      { type: 'ultimate_start', tick: 30, slot: 0, moveId: 'chef:ultimate', cinematicFrames: 45 },
      { type: 'round_start', tick: 1, round: 1 },
      { type: 'round_fight', tick: 45, round: 1 },
      { type: 'ko', tick: 31, round: 1, winner: null, loser: 2, position: { x: 4, y: 0, z: 0 }, winnerTeam: 0 },
      { type: 'time_up', tick: 32, round: 1 },
      { type: 'slow_motion', tick: 33, timeScale: 0.25, durationFrames: 36 },
      {
        type: 'round_end',
        tick: 34,
        result: {
          round: 1,
          winner: null,
          reason: 'ko',
          remainingHp: [720.5, 450, 0, 0],
          placements: [1, 1, 2, 2],
          winnerTeam: 0,
        },
      },
      {
        type: 'match_end',
        tick: 35,
        winner: null,
        roundWins: [2, 2, 0, 0],
        placements: [1, 1, 2, 2],
        winnerTeam: 0,
      },
      { type: 'eliminated', tick: 36, slot: 3, reason: 'disconnect', placement: 4, by: null, position: { x: 3, y: 0, z: 2 } },
      { type: 'target_changed', tick: 37, slot: 0, target: 3, reason: 'manual' },
    ];

    expect(new Set(all30Events.map((e) => e.type)).size).toBe(30);

    const encoded = encodeRoomSnapshot(sim.state, all30Events, 77);
    expect(encoded.carried).toBe(0);

    const decoded = decodeRoomSnapshot(encoded.data, cfg);
    expect(decoded.ok).toBe(true);
    if (!decoded.ok) return;

    expect(decoded.value.events).toHaveLength(30);
    for (let i = 0; i < all30Events.length; i++) {
      const a = decoded.value.events[i]!;
      const e = all30Events[i]!;
      expect(a.type).toBe(e.type);
      expect(a.tick).toBe(e.tick);
    }

    // 抽查代表性細節（含 direction / feedback / round_end / match_end / eliminated / target_changed）
    const hitDecoded = decoded.value.events[2]!;
    expect(hitDecoded.type).toBe('hit');
    if (hitDecoded.type === 'hit') {
      expect(hitDecoded.counter).toBe(true);
      expect(hitDecoded.reaction).toBe('launch');
      expect(hitDecoded.moveId).toBe('chef:heavy');
      expect(hitDecoded.damage).toBe(85.5);
      expect(hitDecoded.feedback.shake?.amplitude).toBeCloseTo(0.18, 3);
      expect(hitDecoded.feedback.shake?.durationFrames).toBe(8);
    }

    const roundEndDecoded = decoded.value.events[26]!;
    expect(roundEndDecoded).toEqual(all30Events[26]);
    const matchEndDecoded = decoded.value.events[27]!;
    expect(matchEndDecoded).toEqual(all30Events[27]);
    const elimDecoded = decoded.value.events[28]!;
    expect(elimDecoded).toEqual(all30Events[28]);
    const targetDecoded = decoded.value.events[29]!;
    expect(targetDecoded).toEqual(all30Events[29]);
  });

  it('體積預算（§4.6）：2 人 ≤ 400 bytes、典型 8 人（16 狀態／6 區域／6 投射物／12 事件）≤ 1,536 bytes、30 Hz×7 席 ≤ 400 KB/s', () => {
    // 2 人典型狀態
    const cfg2 = createMultiMatchConfig({ fighters: ['chef', 'boxer'], format: 'ffa', seed: 1 });
    const sim2 = createCombatSimulation(cfg2);
    sim2.step({ tick: 1, players: [neutralInput(1), neutralInput(1)], viewYaw: Math.PI });
    const enc2 = encodeRoomSnapshot(sim2.state, [], 1);
    const bytes2 = decodeBase64Url(enc2.data)!.length;
    expect(bytes2).toBeLessThanOrEqual(400);

    // 4 人典型狀態（每人 1 狀態、全場 2 區域、2 投射物、4 事件）
    const cfg4 = createMultiMatchConfig({
      fighters: ['chef', 'firefighter', 'surgeon', 'worker'],
      format: 'team_2v2',
      teams: [0, 0, 1, 1],
      seed: 2,
    });
    const sim4 = createCombatSimulation(cfg4);
    const s4 = structuredClone(sim4.state) as MultiMatchState;
    for (let i = 0; i < 4; i++) {
      s4.fighters[i]!.statusEffects.push({
        kind: 'burn_slow',
        remainingFrames: 100,
        totalFrames: 180,
        magnitude: 0.25,
        source: ((i + 1) % 4) as 0 | 1 | 2 | 3,
      });
    }
    s4.fighters[0].zones.push(
      { id: 1, kind: 'hot_oil', owner: 0, position: { x: 1, y: 0, z: 1 }, radius: 1.5, remainingFrames: 150, totalFrames: 300 },
      { id: 2, kind: 'smoke_screen', owner: 1, position: { x: -2, y: 0, z: 1 }, radius: 2.0, remainingFrames: 120, totalFrames: 240 },
    );
    s4.fighters[1].projectiles.push(
      { id: 10, kind: 'water_jet', owner: 1, position: { x: 2, y: 1, z: 0 }, velocity: { x: 10, y: 0, z: 0 }, radius: 0.4, remainingFrames: 20, hitsRemaining: 3 },
      { id: 11, kind: 'arc_bolt', owner: 2, position: { x: -1, y: 1, z: 2 }, velocity: { x: 0, y: 0, z: 8 }, radius: 0.3, remainingFrames: 15, hitsRemaining: 1 },
    );
    const events4: MultiCombatEvent[] = [
      { type: 'move_start', tick: 100, slot: 0, moveId: 'chef:light_1' },
      { type: 'dash', tick: 100, slot: 1, position: { x: 1, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } },
      {
        type: 'hit',
        tick: 101,
        attacker: 0,
        defender: 2,
        moveId: 'chef:light_1',
        source: 'melee',
        position: { x: 0.5, y: 1, z: 0 },
        direction: { x: 1, y: 0, z: 0 },
        damage: 45,
        counter: false,
        comboCount: 2,
        reaction: 'hit_light',
        feedback: { strength: 'light', hitstopFrames: 3, shake: null },
      },
      { type: 'target_changed', tick: 101, slot: 3, target: 0, reason: 'manual' },
    ];
    const enc4 = encodeRoomSnapshot(s4, events4, 50);
    const bytes4 = decodeBase64Url(enc4.data)!.length;
    expect(bytes4).toBeLessThanOrEqual(800);

    // 8 人規格基準狀態（每人 2 狀態、全場 6 區域、6 投射物、12 事件）
    const cfg8 = createMultiMatchConfig({
      fighters: ['chef', 'firefighter', 'surgeon', 'worker', 'police', 'mechanic', 'electrician', 'scientist'],
      format: 'ffa',
      seed: 3,
    });
    const sim8 = createCombatSimulation(cfg8);
    const s8 = structuredClone(sim8.state) as MultiMatchState;
    for (let i = 0; i < 8; i++) {
      const f = s8.fighters[i]!;
      f.statusEffects.push(
        { kind: 'burn_slow', remainingFrames: 120, totalFrames: 180, magnitude: 0.25, source: ((i + 1) % 8) as 0 },
        { kind: 'adrenaline', remainingFrames: 90, totalFrames: 180, magnitude: 0.2, source: i as 0 },
      );
      if (i < 6) {
        f.zones.push({
          id: i + 1,
          kind: 'hot_oil',
          owner: i as 0,
          position: { x: i - 3, y: 0, z: 1.5 },
          radius: 1.75,
          remainingFrames: 180,
          totalFrames: 300,
        });
        f.projectiles.push({
          id: i + 100,
          kind: 'water_jet',
          owner: i as 0,
          position: { x: i - 3, y: 1.1, z: -1 },
          velocity: { x: 8, y: 0, z: 2 },
          radius: 0.4,
          remainingFrames: 30,
          hitsRemaining: 3,
        });
      }
    }
    const events12: MultiCombatEvent[] = Array.from({ length: 12 }, (_, idx) =>
      idx % 2 === 0
        ? {
            type: 'hit' as const,
            tick: 200 + (idx % 2),
            attacker: (idx % 8) as 0,
            defender: ((idx + 1) % 8) as 1,
            moveId: 'chef:skill_1' as const,
            source: 'melee' as const,
            position: { x: 1, y: 1, z: 1 },
            direction: { x: 1, y: 0, z: 0 },
            damage: 60,
            counter: false,
            comboCount: 2,
            reaction: 'hit_heavy' as const,
            feedback: { strength: 'heavy' as const, hitstopFrames: 6, shake: { amplitude: 0.15, durationFrames: 6 } },
          }
        : {
            type: 'dash' as const,
            tick: 200 + (idx % 2),
            slot: (idx % 8) as 0,
            position: { x: -2, y: 0, z: 2 },
            direction: { x: 0, y: 0, z: 1 },
          },
    );

    const enc8 = encodeRoomSnapshot(s8, events12, 100);
    expect(enc8.carried).toBe(0);
    const bytes8 = decodeBase64Url(enc8.data)!.length;
    expect(bytes8).toBeLessThanOrEqual(1536);

    // 30 Hz × 7 席含 JSON 外殼之房主總上行頻寬 ≤ 400 KB/s
    const wireMsg = JSON.stringify({ type: 'room_snapshot', matchId: 1, seq: 100, data: enc8.data });
    const hostUplinkBytesPerSec = wireMsg.length * 30 * 7;
    expect(hostUplinkBytesPerSec).toBeLessThanOrEqual(400 * 1024);
  });

  it('壞資料回傳 snapshot_invalid 不丟例外；事件溢位依序順延不遺失；狀態超限拋 snapshot_too_large', () => {
    const cfg = createMultiMatchConfig({ fighters: ['chef', 'boxer', 'worker'], format: 'ffa', seed: 1 });
    const sim = createCombatSimulation(cfg);
    const enc = encodeRoomSnapshot(sim.state, [], 1);
    const rawBytes = decodeBase64Url(enc.data)!;

    // 1. 各種損毀輸入均回 snapshot_invalid
    const corruptCases: string[] = [
      '',
      '!!!not-base64!!!',
      enc.data.slice(0, 10), // 截斷
      encodeBase64Url(new Uint8Array([99, ...rawBytes.slice(1)])), // 錯誤版本
      encodeBase64Url(new Uint8Array([...rawBytes, 0])), // 尾端多餘位元組
      encodeBase64Url(rawBytes.subarray(0, rawBytes.length - 1)), // 少 1 位元組
    ];
    for (const bad of corruptCases) {
      const res = decodeRoomSnapshot(bad, cfg);
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe('snapshot_invalid');
    }

    // config 人數不符亦回 snapshot_invalid
    const cfg2 = createMultiMatchConfig({ fighters: ['chef', 'boxer'], format: 'ffa', seed: 1 });
    const wrongCount = decodeRoomSnapshot(enc.data, cfg2);
    expect(wrongCount.ok).toBe(false);
    if (!wrongCount.ok) expect(wrongCount.error.code).toBe('snapshot_invalid');

    // 2. 事件溢位順延：刻意以大量事件觸發預設 16,256 字元上限，並驗證兩筆快照可完整無遺失、依序收齊
    const manyEvents: MultiCombatEvent[] = Array.from({ length: 600 }, (_, i) => ({
      type: 'hit',
      tick: 100 + i,
      attacker: 0,
      defender: 1,
      moveId: 'chef:light_1',
      source: 'melee',
      position: { x: 0.5, y: 1, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
      damage: 40,
      counter: false,
      comboCount: 1,
      reaction: 'hit_light',
      feedback: { strength: 'light', hitstopFrames: 4, shake: { amplitude: 0.1, durationFrames: 5 } },
    }));

    const first = encodeRoomSnapshot(sim.state, manyEvents, 1);
    expect(first.carried).toBeGreaterThan(0);
    expect(first.data.length).toBeLessThanOrEqual(16256);

    const remaining = manyEvents.slice(manyEvents.length - first.carried);
    const second = encodeRoomSnapshot(sim.state, remaining, 2);
    expect(second.carried).toBe(0);

    const d1 = decodeRoomSnapshot(first.data, cfg);
    const d2 = decodeRoomSnapshot(second.data, cfg);
    expect(d1.ok && d2.ok).toBe(true);
    if (d1.ok && d2.ok) {
      const combinedTicks = [...d1.value.events, ...d2.value.events].map((e) => e.tick);
      expect(combinedTicks).toEqual(manyEvents.map((e) => e.tick));
    }

    // 3. maxDataChars 小於純狀態所需位元組 → 拋出 snapshot_too_large
    expect(() => encodeRoomSnapshot(sim.state, [], 1, { maxDataChars: 64 })).toThrowError(NetError);
    try {
      encodeRoomSnapshot(sim.state, [], 1, { maxDataChars: 64 });
    } catch (e) {
      expect((e as NetError).code).toBe('snapshot_too_large');
    }
  });
});
