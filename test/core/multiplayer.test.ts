import { describe, expect, it } from 'vitest';
import { createCombatSimulation, createMultiMatchConfig, CORE_CONSTANTS } from '../../src/core';
import type {
  BattleFormat,
  FighterId,
  FighterSlot,
  MultiCombatEvent,
  MultiCombatSimulation,
  MultiMatchState,
  MultiSimulationInput,
  TeamId,
  SlotTuple,
} from '../../src/types/combat';
import { INPUT_BUTTONS, neutralInput } from '../../src/types/input';
import type { InputButton, PlayerInputState } from '../../src/types/input';
import { arenaSpawnLayout, ARENA_GEOMETRY } from '../../src/types/stage';
import { makeInput, VIEW_YAW } from './expansionHelpers';

const roster: readonly FighterId[] = [
  'worker', 'firefighter', 'surgeon', 'chef', 'police', 'electrician', 'barista', 'scientist',
];
const teams4 = [0, 0, 1, 1] as const;

function step(
  sim: MultiCombatSimulation,
  inputs: Partial<Record<FighterSlot, Partial<PlayerInputState>>> = {},
  forfeits?: readonly FighterSlot[],
): readonly MultiCombatEvent[] {
  const tick = sim.state.tick + 1;
  const players: SlotTuple<PlayerInputState, FighterSlot> = [neutralInput(tick), neutralInput(tick)];
  for (let slot = 0; slot < sim.state.fighters.length; slot++) {
    players[slot] = { ...neutralInput(tick), ...inputs[slot as FighterSlot] };
  }
  return sim.step({ tick, players, forfeits, viewYaw: VIEW_YAW });
}

function run(sim: MultiCombatSimulation, ticks: number): MultiCombatEvent[] {
  const events: MultiCombatEvent[] = [];
  for (let i = 0; i < ticks; i++) events.push(...step(sim));
  return events;
}

function play(sim: MultiCombatSimulation, slot: FighterSlot, button: InputButton) {
  return step(sim, { [slot]: makeInput(sim.state.tick + 1, { pressed: [button] }) });
}

function fighting(ids: readonly FighterId[], format?: BattleFormat, teams?: readonly TeamId[]): MultiCombatSimulation {
  const sim = createCombatSimulation(createMultiMatchConfig({ fighters: ids, format, teams }));
  run(sim, CORE_CONSTANTS.ROUND_INTRO_FRAMES);
  return sim;
}

function stateOf(sim: MultiCombatSimulation): MultiMatchState {
  return sim.state as MultiMatchState;
}

function position(sim: MultiCombatSimulation, slot: FighterSlot, x: number, z = 0, y = 0): void {
  stateOf(sim).fighters[slot]!.position = { x, y, z };
}

function advanceTo(sim: MultiCombatSimulation, phase: MultiMatchState['phase']): MultiCombatEvent[] {
  const events: MultiCombatEvent[] = [];
  for (let i = 0; i < 500 && sim.state.phase !== phase; i++) events.push(...step(sim));
  expect(sim.state.phase).toBe(phase);
  return events;
}

describe('2–8 person simulation', () => {
  it.each([
    [2, 'ffa'], [3, 'ffa'], [4, 'ffa'], [5, 'ffa'], [8, 'ffa'],
    [4, 'team_2v2'], [6, 'team_3v3'], [8, 'team_4v4'],
  ] as const)('spawns %i fighters in the %s layout facing inward', (count, format) => {
    const teams = format === 'ffa' ? undefined
      : Array.from({ length: count }, (_, index): TeamId => index % 2 === 0 ? 0 : 1);
    const config = createMultiMatchConfig({ fighters: roster.slice(0, count), format, teams });
    const sim = createCombatSimulation(config);
    expect(sim.state.fighters.map(({ position, facingYaw }) => ({ position, facingYaw })))
      .toEqual(arenaSpawnLayout(count, teams));
    expect(sim.state.fighters.map((f) => f.teamId)).toEqual(teams ?? Array(count).fill(null));
    for (const f of sim.state.fighters) {
      expect(Math.sin(f.facingYaw) * f.position.x + Math.cos(f.facingYaw) * f.position.z)
        .toBeCloseTo(-Math.hypot(f.position.x, f.position.z), 5);
      const rivals = sim.state.fighters.filter((other) => other.slot !== f.slot &&
        (f.teamId === null || other.teamId !== f.teamId));
      const distance = (other: typeof f) => Math.hypot(f.position.x - other.position.x, f.position.z - other.position.z);
      const closest = [...rivals].sort((a, b) => distance(a) - distance(b))[0]!;
      expect(distance(sim.state.fighters[f.targetSlot!]!)).toBeCloseTo(distance(closest), 10);
    }
    expect(config.rules).toEqual({ roundsToWin: count === 2 || teams ? 2 : 1, roundTimeSeconds: count === 2 ? 60 : 99 });
  });

  it('validates creates, resets and step sizes, and resets to a different count', () => {
    expect(() => createMultiMatchConfig({ fighters: ['chef'] })).toThrow(RangeError);
    expect(() => createMultiMatchConfig({ fighters: [...roster, 'chef'] })).toThrow(RangeError);
    expect(() => createMultiMatchConfig({ fighters: roster, format: 'team_4v4' })).toThrow(RangeError);
    expect(() => createMultiMatchConfig({ fighters: roster, controllers: ['human'] })).toThrow(RangeError);
    const config = createMultiMatchConfig({ fighters: roster });
    const sim = createCombatSimulation(config);
    expect(() => sim.reset({ ...config, controllers: ['ai', 'ai'] })).toThrow(RangeError);
    expect(() => createCombatSimulation({ ...config, format: 'team_2v2' })).toThrow(RangeError);
    expect(() => sim.step({ tick: 1, players: [neutralInput(1), neutralInput(1)], viewYaw: 0 })).toThrow(RangeError);
    expect(sim.state.tick).toBe(0);
    expect(sim.state.fighters).toHaveLength(8);
    sim.reset(createMultiMatchConfig({ fighters: roster.slice(0, 2) }));
    expect(sim.state.fighters).toHaveLength(2);
    expect(() => step(sim)).not.toThrow();
  });

  it('cycles by slot, skips allies and eliminated opponents, and gives direct selection priority', () => {
    const teams = [0, 1, 0, 1, 0, 1] as const;
    const sim = fighting(roster.slice(0, 6), 'team_3v3', teams);
    position(sim, 0, 0);
    position(sim, 1, 1.5);
    position(sim, 3, -1.5);
    position(sim, 5, 4);
    stateOf(sim).fighters[0].targetSlot = null;
    expect(step(sim)).toContainEqual(expect.objectContaining({ type: 'target_changed', slot: 0, target: 1, reason: 'auto' }));
    expect(step(sim, { 0: { targetCycle: 1 } })).toContainEqual(expect.objectContaining({ type: 'target_changed', slot: 0, target: 3, reason: 'manual' }));
    expect(step(sim, { 0: { targetCycle: -1, targetSelect: 5 } })).toContainEqual(expect.objectContaining({ type: 'target_changed', slot: 0, target: 5, reason: 'manual' }));
    step(sim, { 0: { targetSelect: 2, targetCycle: -1 } });
    expect(sim.state.fighters[0].targetSlot).toBe(5);
    step(sim, {}, [3]);
    step(sim, { 0: { targetCycle: -1 } });
    expect(sim.state.fighters[0].targetSlot).toBe(1);
    stateOf(sim).fighters[1].hp = 0;
    expect(step(sim)).toContainEqual(expect.objectContaining({ type: 'target_changed', slot: 0, target: 5, reason: 'auto' }));
    stateOf(sim).fighters[5]!.hp = 0;
    step(sim);
    expect(sim.state.fighters[0].targetSlot).toBeNull();
  });

  it.each(['smoke_screen', 'steam_cloud'] as const)('relocks away from %s owned by the target or its teammate', (kind) => {
    const sim = fighting(roster.slice(0, 4), 'team_2v2', teams4);
    const fighters = stateOf(sim).fighters;
    position(sim, 0, 0);
    position(sim, 2, 1);
    position(sim, 3, 2);
    step(sim, { 0: { targetSelect: 2 } });
    const owner = kind === 'steam_cloud' ? 3 : 2;
    fighters[owner]!.zones.push({
      id: 1, kind, owner, position: { x: 1, y: 0, z: 0 }, radius: 0.3,
      remainingFrames: 60, totalFrames: 60,
    });
    expect(step(sim)).toContainEqual(expect.objectContaining({ type: 'target_changed', slot: 0, target: 3, reason: 'auto' }));
    fighters[owner]!.zones.length = 0;
    step(sim);
    expect(sim.state.fighters[0].targetSlot).toBe(3);
  });

  it('keeps facing when every candidate is concealed, and Duel ignores target input', () => {
    const sim = fighting(roster.slice(0, 3));
    position(sim, 1, 1);
    position(sim, 2, -1);
    step(sim, { 0: { targetSelect: 1 } });
    const lockedYaw = sim.state.fighters[0].facingYaw;
    for (const slot of [1, 2] as const) {
      const f = stateOf(sim).fighters[slot]!;
      f.zones.push({
        id: slot, kind: 'smoke_screen', owner: slot, position: { ...f.position }, radius: 12,
        remainingFrames: 60, totalFrames: 60,
      });
    }
    step(sim, { 0: { targetSelect: 2 } });
    expect(sim.state.fighters[0].targetSlot).toBe(1);
    expect(sim.state.fighters[0].facingYaw).toBe(lockedYaw);
    const duel = fighting(roster.slice(0, 2));
    expect(step(duel, { 0: { targetCycle: 1, targetSelect: 0 } }))
      .not.toContainEqual(expect.objectContaining({ type: 'target_changed' }));
    expect(duel.state.fighters.map((f) => f.targetSlot)).toEqual([1, 0]);
  });

  it.each(['ffa', 'team_2v2'] as const)('hits each eligible body once per melee window in %s', (format) => {
    const sim = fighting(roster.slice(0, 4), format, format === 'ffa' ? undefined : teams4);
    position(sim, 0, 0);
    position(sim, 1, 1);
    position(sim, 2, 0, 1);
    position(sim, 3, 0, -1);
    const hp = sim.state.fighters[1].hp;
    const events = [...play(sim, 0, 'skill_1'), ...run(sim, 25)];
    expect(events.filter((event) => event.type === 'hit' && event.moveId === 'worker:skill_1')
      .map((event) => event.type === 'hit' && event.defender))
      .toEqual(format === 'ffa' ? [1, 2, 3] : [2, 3]);
    expect(events.filter((event) => event.type === 'attack_active' && event.slot === 0)).toHaveLength(1);
    if (format !== 'ffa') expect(sim.state.fighters[1].hp).toBe(hp);
  });

  it('decrements a piercing projectile once per shared segment and re-hits each body on the next segment', () => {
    const sim = fighting(['barista', 'firefighter', 'surgeon', 'chef']);
    const f = stateOf(sim).fighters[0];
    f.meter = f.maxMeter;
    f.mechanic.value = f.mechanic.max;
    position(sim, 0, 0);
    for (const slot of [1, 2, 3] as const) position(sim, slot, 8, slot * 0.9);
    play(sim, 0, 'ultimate');
    for (let i = 0; i < 100 && !f.projectiles.length; i++) step(sim);
    const projectile = f.projectiles[0]!;
    expect(projectile.kind).toBe('steam_blast');
    const remaining = projectile.hitsRemaining;
    const hits = [];
    for (let tick = 0; tick < 12; tick++) {
      projectile.position = { x: 3, y: 1, z: 0 };
      projectile.velocity = { x: 0, y: 0, z: 0 };
      for (const slot of [1, 2, 3] as const) {
        position(sim, slot, 3, (slot - 2) * 0.85);
        stateOf(sim).fighters[slot]!.velocity = { x: 0, y: 0, z: 0 };
      }
      const tickHits = step(sim).filter((event) => event.type === 'hit' && event.source === 'projectile');
      if (tickHits.length) hits.push(tickHits.map((event) => event.type === 'hit' && event.defender));
      if (hits.length === 2) break;
    }
    expect(hits).toEqual([[1, 2, 3], [1, 2, 3]]);
    expect(projectile.hitsRemaining).toBe(remaining - 2);
  });

  it('selects the nearest eligible defender for a single projectile, with allies ignored', () => {
    const sim = fighting(['electrician', 'firefighter', 'surgeon', 'chef'], 'team_2v2', teams4);
    const f = stateOf(sim).fighters[0];
    play(sim, 0, 'skill_2');
    for (let i = 0; i < 50 && !f.projectiles.length; i++) step(sim);
    const projectile = f.projectiles[0]!;
    expect(projectile.kind).toBe('arc_bolt');
    projectile.position = { x: 0, y: 1.1, z: 0 };
    projectile.velocity = { x: 0, y: 0, z: 0 };
    position(sim, 1, 0, -0.1);
    position(sim, 2, -0.8);
    position(sim, 3, 0.65);
    const events = step(sim);
    expect(events.filter((event) => event.type === 'hit')).toEqual([
      expect.objectContaining({ type: 'hit', source: 'projectile', defender: 3 }),
    ]);
    expect(f.projectiles).toHaveLength(0);
  });

  it('detonates a flashbang on contact and hits both opposing bodies once', () => {
    const sim = fighting(['police', 'worker', 'surgeon', 'chef'], 'team_2v2', teams4);
    const f = stateOf(sim).fighters[0];
    play(sim, 0, 'skill_2');
    for (let i = 0; i < 50 && !f.projectiles.length; i++) step(sim);
    const projectile = f.projectiles[0]!;
    expect(projectile.kind).toBe('flashbang');
    projectile.position = { x: 0, y: 1.1, z: 0 };
    projectile.velocity = { x: 0, y: 0, z: 0 };
    position(sim, 1, 0, 1);
    position(sim, 2, 0, 0);
    position(sim, 3, 1);
    const events = [...step(sim), ...run(sim, 5)];
    expect(events.filter((event) => event.type === 'hit')).toEqual([
      expect.objectContaining({ type: 'hit', source: 'projectile', defender: 2 }),
      expect.objectContaining({ type: 'hit', source: 'projectile', defender: 3 }),
    ]);
    expect(events.filter((event) => event.type === 'projectile_end')).toHaveLength(1);
  });

  it('tracks separate zone exposure per defender and credits zone damage after the owner is KO', () => {
    const sim = fighting(['chef', 'worker', 'surgeon', 'firefighter'], 'team_2v2', teams4);
    const fighters = stateOf(sim).fighters;
    play(sim, 0, 'skill_1');
    for (let i = 0; i < 60 && !fighters[0].zones.length; i++) step(sim);
    const zone = fighters[0].zones[0]!;
    expect(zone.kind).toBe('hot_oil');
    const { x, z } = zone.position;
    position(sim, 1, x, z - 0.9);
    position(sim, 2, x, z);
    position(sim, 3, x, z + 3);
    const allyHp = fighters[1].hp;
    fighters[0].hp = 0;
    fighters[2]!.hp = 1;
    const enteringLate = 4;
    const interval = CORE_CONSTANTS.HOT_OIL_DAMAGE_INTERVAL;
    const events = run(sim, enteringLate);
    position(sim, 3, x, z + 0.9);
    const otherHp = fighters[3]!.hp;
    events.push(...run(sim, interval - enteringLate));
    expect(fighters[2]!.elimination).toMatchObject({ reason: 'ko', by: 0 });
    expect(fighters[3]!.hp).toBe(otherHp);
    events.push(...run(sim, enteringLate));
    expect(fighters[3]!.hp).toBeLessThan(otherHp);
    expect(fighters[1].hp).toBe(allyHp);
    expect(fighters[1].statusEffects).toHaveLength(0);
    expect(events.some((event) => event.type === 'hit')).toBe(false);
  });

  it.each([0, 12])('separates an eight-person pile in one tick at x=%i and ignores defeated bodies', (x) => {
    const sim = fighting(roster);
    const fighters = stateOf(sim).fighters;
    fighters[7]!.hp = 0;
    step(sim);
    for (const { slot } of fighters) position(sim, slot, x);
    const anchor = fighters[0];
    anchor.hitstop.remainingFrames = 1;
    step(sim);
    expect(anchor.position.x).toBe(x);
    expect(fighters[7]!.position.x).toBe(x);
    expect(fighters[7]!.position.z).toBe(0);
    for (const f of fighters) {
      expect(Math.hypot(f.position.x, f.position.z)).toBeLessThanOrEqual(ARENA_GEOMETRY.combatRadius + 1e-9);
      if (!f.eliminated) {
        for (const other of fighters) {
          if (other.eliminated || f.slot >= other.slot) continue;
          expect(Math.hypot(f.position.x - other.position.x, f.position.z - other.position.z))
            .toBeGreaterThanOrEqual(CORE_CONSTANTS.PUSH_MIN_DISTANCE - 1e-6);
        }
      }
    }
    run(sim, CORE_CONSTANTS.KNOCKDOWN_TOTAL_FRAMES + 1);
    expect(sim.state.fighters[7]!.action).toMatchObject({
      state: 'knockdown', frame: CORE_CONSTANTS.KNOCKDOWN_TOTAL_FRAMES, normalized: 1,
    });
  });

  it('ranks simultaneous KOs and times out by remaining HP ratio with competition ties', () => {
    const sim = fighting(roster);
    const state = stateOf(sim);
    state.fighters[6]!.hp = 0;
    state.fighters[7]!.hp = 0;
    expect(step(sim).filter((event) => event.type === 'eliminated')).toEqual([
      expect.objectContaining({ slot: 6, placement: 7 }),
      expect.objectContaining({ slot: 7, placement: 7 }),
    ]);
    expect(sim.state.phase).toBe('fighting');
    const ratios = [0.25, 0.9, 0.9, 0.6, 0.5, 0.5];
    for (let i = 0; i < ratios.length; i++) state.fighters[i]!.hp = state.fighters[i]!.maxHp * ratios[i]!;
    state.roundTimerFrames = 1;
    step(sim);
    expect(sim.state.results[0]).toMatchObject({
      winner: null, reason: 'timeout', placements: [6, 1, 1, 3, 4, 4, 7, 7],
    });
    const ended = advanceTo(sim, 'match_end');
    expect(ended.at(-1)).toMatchObject({ type: 'match_end', winner: null, placements: [6, 1, 1, 3, 4, 4, 7, 7] });
  });

  it('in a final simultaneous KO only the final survivors share first place', () => {
    const sim = fighting(roster.slice(0, 3));
    const fighters = stateOf(sim).fighters;
    fighters[2]!.hp = 0;
    step(sim);
    fighters[0].hp = 0;
    fighters[1].hp = 0;
    const outcome = step(sim).filter((event) =>
      event.type === 'eliminated' || event.type === 'ko' || event.type === 'slow_motion');
    expect(outcome.map((event) => event.type)).toEqual(['eliminated', 'eliminated', 'ko', 'slow_motion']);
    advanceTo(sim, 'match_end');
    expect(sim.state.results[0]).toMatchObject({ winner: null, reason: 'double_ko', placements: [1, 1, 3] });
    expect(sim.state.roundWins).toEqual([1, 1, 0]);
  });

  it('queues intro disconnects, skips duplicate slots and immediately ends a three-person FFA at one connection', () => {
    const sim = createCombatSimulation(createMultiMatchConfig({ fighters: roster.slice(0, 3), rules: { roundsToWin: 2 } }));
    expect(step(sim, {}, [2, 2]).map((event) => event.type)).toEqual(['round_start']);
    expect(sim.state.fighters[2]!.eliminated).toBe(false);
    const start = advanceTo(sim, 'fighting');
    expect(start.filter((event) => event.type === 'eliminated')).toEqual([
      expect.objectContaining({ slot: 2, reason: 'disconnect', placement: 3, by: null }),
    ]);
    expect(step(sim, {}, [2])).toEqual([]);
    const finish = step(sim, {}, [1, 2, 1]);
    expect(finish.filter((event) => event.type === 'eliminated')).toEqual([
      expect.objectContaining({ slot: 1, reason: 'disconnect', placement: 2, by: null }),
    ]);
    expect(finish.at(-1)).toMatchObject({ type: 'match_end', winner: 0, roundWins: [1, 0, 0] });
    expect(sim.state.placements).toEqual([1, 2, 3]);
    expect(step(sim, {}, [1]).filter((event) => event.type === 'eliminated')).toEqual([]);
  });

  it('ties simultaneous disconnect and KO in one placement and closes a later round with one living player', () => {
    const sim = fighting(roster.slice(0, 4));
    stateOf(sim).fighters[3]!.hp = 0;
    const first = step(sim, {}, [2]);
    expect(first.filter((event) => event.type === 'eliminated')).toEqual([
      expect.objectContaining({ slot: 2, placement: 3, reason: 'disconnect' }),
      expect.objectContaining({ slot: 3, placement: 3, reason: 'ko' }),
    ]);
    expect(sim.state.fighters[2]!.elimination?.placement).toBe(3);
    const second = step(sim, {}, [1]);
    expect(second).toContainEqual(expect.objectContaining({ type: 'ko', winner: 0 }));
    expect(sim.state.phase).toBe('ko');
    advanceTo(sim, 'match_end');
    expect(sim.state.placements).toEqual([1, 2, 3, 3]);
  });

  it('carries forfeits through a team BO3, resets other fighters and ends when only one team stays connected', () => {
    const sim = fighting(roster.slice(0, 4), 'team_2v2', teams4);
    const fighters = stateOf(sim).fighters;
    const meter = 47;
    fighters[1].meter = meter;
    step(sim, {}, [3]);
    fighters[2]!.hp = 0;
    step(sim);
    advanceTo(sim, 'round_end');
    expect(sim.state.teamRoundWins).toEqual([1, 0]);
    expect(sim.state.results[0]).toMatchObject({ winner: null, winnerTeam: 0, placements: [1, 1, 2, 2] });
    advanceTo(sim, 'round_intro');
    expect(sim.state.fighters[1].meter).toBe(meter);
    expect(sim.state.fighters[2]!.eliminated).toBe(false);
    expect(sim.state.fighters[3]!.eliminated).toBe(true);
    const nextFight = advanceTo(sim, 'fighting');
    expect(nextFight.filter((event) => event.type === 'eliminated')).toEqual([
      expect.objectContaining({ slot: 3, reason: 'disconnect', placement: 4 }),
    ]);
    const finish = step(sim, {}, [2]);
    expect(finish.at(-1)).toMatchObject({ type: 'match_end', winner: null, winnerTeam: 0 });
    expect(sim.state.teamRoundWins).toEqual([2, 0]);
  });

  it('sums team HP ratios on timeout and keeps individual victory and defeat poses', () => {
    const sim = fighting(roster.slice(0, 4), 'team_2v2', teams4);
    const state = stateOf(sim);
    const ratios = [0.7, 0.7, 0.95, 0.3];
    for (const f of state.fighters) f.hp = f.maxHp * ratios[f.slot]!;
    state.roundTimerFrames = 1;
    step(sim);
    expect(state.results[0]).toMatchObject({ reason: 'timeout', winner: null, winnerTeam: 0, placements: [1, 1, 2, 2] });
    expect(state.fighters.map((f) => f.action.state)).toEqual(['victory', 'victory', 'defeat', 'defeat']);
  });

  it('ends a disconnected 2P match immediately without spending the remaining round wins', () => {
    const sim = fighting(roster.slice(0, 2));
    const events = step(sim, {}, [1]);
    expect(events.at(-1)).toMatchObject({ type: 'match_end', winner: 0, roundWins: [1, 0], placements: [1, 2] });
    expect(sim.state.fighters[1].elimination).toMatchObject({ reason: 'disconnect', placement: 2 });
  });

  it.each(['ffa', 'team_4v4'] as const)('replays 3,600 %s ticks deterministically within the CPU budget', (format) => {
    const config = createMultiMatchConfig({
      fighters: roster,
      format,
      teams: format === 'ffa' ? null : [0, 1, 0, 1, 0, 1, 0, 1],
      seed: 351,
    });
    let seed = config.seed;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 0x100000000;
    };
    const slots: readonly FighterSlot[] = [0, 1, 2, 3, 4, 5, 6, 7];
    const inputs: MultiSimulationInput[] = Array.from({ length: 3600 }, (_, index) => {
      const tick = index + 1;
      const players: SlotTuple<PlayerInputState, FighterSlot> = [neutralInput(tick), neutralInput(tick)];
      for (const slot of slots) {
        const angle = random() * Math.PI * 2;
        const pressed = random() < 0.1 ? [INPUT_BUTTONS[Math.floor(random() * INPUT_BUTTONS.length)]!] : [];
        players[slot] = makeInput(tick, { move: { x: Math.sin(angle), y: Math.cos(angle) }, pressed });
        if (random() < 0.03) players[slot]!.targetCycle = random() < 0.5 ? -1 : 1;
      }
      return { tick, players, viewYaw: VIEW_YAW };
    });

    const sim = createCombatSimulation(config);
    const replay = createCombatSimulation(config);
    const start = performance.now();
    for (const input of inputs) sim.step(input);
    expect(performance.now() - start).toBeLessThan(1500);

    sim.reset(config);
    for (const input of inputs) {
      const original = sim.step(input);
      const repeated = replay.step(input);
      expect(JSON.stringify([sim.state, original])).toBe(JSON.stringify([replay.state, repeated]));
    }
  }, 10_000);
});
