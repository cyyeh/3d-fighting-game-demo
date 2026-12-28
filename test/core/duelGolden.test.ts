import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

import { expect, it } from 'vitest';
import { createPveController } from '../../src/ai';
import { createCombatSimulation, createMatchConfig } from '../../src/core';
import type { FighterId, MatchConfig } from '../../src/types/combat';
import { neutralInput } from '../../src/types/input';
import { makeInput, mutable, VIEW_YAW } from './expansionHelpers';

const MULTIPLAYER_FIELDS = new Set([
  'targetSlot', 'teamId', 'eliminated', 'elimination', 'placements', 'teamRoundWins',
  'winnerTeam', 'format', 'teams',
]);
const legacyJson = (value: unknown): string =>
  JSON.stringify(value, (key, field: unknown) => MULTIPLAYER_FIELDS.has(key) ? undefined : Object.is(field, -0) ? { negativeZero: true } : field);
const digest = (json: string): string => createHash('sha256').update(json).digest('hex');
// Reference traces are recorded from the legacy engine on each CPU architecture.
const fixture = new URL(
  process.arch === 'x64' ? './fixtures/duelGolden.x64.json' : './fixtures/duelGolden.json',
  import.meta.url,
);
const pairs: readonly [FighterId, FighterId][] = [
  ['chef', 'firefighter'], ['surgeon', 'worker'], ['police', 'mechanic'],
  ['electrician', 'scientist'], ['courier', 'boxer'], ['barista', 'lumberjack'],
];

function trace(config: MatchConfig, ticks: number, script?: 'effects' | 'double_ko') {
  const sim = createCombatSimulation(config);
  const ai = [createPveController('advanced', config.seed), createPveController('advanced', config.seed)] as const;
  const states: string[] = [];
  const events: unknown[] = [];
  for (let tick = 1; tick <= ticks; tick++) {
    const state = mutable(sim);
    let p0 = neutralInput(tick);
    let p1 = neutralInput(tick);
    if (!script) {
      p0 = ai[0].decide(sim.state, 0, VIEW_YAW);
      p1 = ai[1].decide(sim.state, 1, VIEW_YAW);
    } else if (script === 'effects') {
      if (tick === 125) p0 = makeInput(tick, { pressed: ['skill_1'] });
      if (tick === 300) {
        state.fighters[1].meter = 100;
        p1 = makeInput(tick, { pressed: ['ultimate'] });
      }
    } else if (tick === 125) {
      state.fighters[0].hp = 0;
      state.fighters[1].hp = 0;
    }
    const emitted = sim.step({ tick, players: [p0, p1], viewYaw: VIEW_YAW });
    states.push(digest(legacyJson(sim.state)));
    if (emitted.length > 0) events.push([tick, JSON.parse(legacyJson(emitted))]);
  }
  return { states, events };
}

it('matches the legacy 2P state and event sequence at every tick', () => {
  const actual = {
    ...Object.fromEntries(pairs.map((fighters, index) => [
      fighters.join('/'), trace(createMatchConfig({ fighters, seed: 1000 + index }), 1800),
    ])),
    effects: trace(createMatchConfig({
      fighters: ['chef', 'firefighter'], rules: { roundTimeSeconds: 9, roundsToWin: 1 },
    }), 750, 'effects'),
    doubleKo: trace(createMatchConfig({
      fighters: ['chef', 'worker'], rules: { roundsToWin: 1 },
    }), 360, 'double_ko'),
  };
  expect(actual).toEqual(JSON.parse(readFileSync(fixture, 'utf8')));
}, 10_000);
