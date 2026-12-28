import { describe, expect, it } from 'vitest';
import { enterAction } from '../../src/core/actions';
import { resolveCombatHits } from '../../src/core/combat';
import { CORE_CONSTANTS, getMoveFrameData } from '../../src/core';
import { createInternalFighter } from '../../src/core/fighter';
import type { HitReaction, MultiCombatEvent } from '../../src/types/combat';

function setup(secondReaction: HitReaction) {
  const fighters = [
    createInternalFighter(0, 'worker', { position: { x: -1.5, y: 0, z: 0 }, facingYaw: Math.PI / 2 }, null),
    createInternalFighter(1, 'worker', { position: { x: 1.5, y: 0, z: 0 }, facingYaw: -Math.PI / 2 }, null),
    createInternalFighter(2, 'chef', { position: { x: 0, y: 0, z: 0 }, facingYaw: 0 }, null),
    createInternalFighter(3, 'chef', { position: { x: 0, y: 0, z: 8 }, facingYaw: 0 }, null),
  ] as const;
  const template = getMoveFrameData('worker:skill_1');
  for (const [slot, reaction] of [[0, 'launch'], [1, secondReaction]] as const) {
    const hitstopFrames = slot === 0 ? 3 : 7;
    const move = { ...template, windows: [{ ...template.windows[0]!, reaction, hitstopFrames }] };
    enterAction(fighters[slot], 'skill_1', move.moveId, move.totalFrames, move);
    fighters[slot].state.action.frame = move.windows[0]!.start;
  }
  const events: MultiCombatEvent[] = [];
  const allocator = { nextProjectileId: () => 1, nextZoneId: () => 1 };
  return { fighters, events, resolve: () => resolveCombatHits(fighters, allocator, 1, events) };
}

describe('multiplayer simultaneous hits', () => {
  it.each(['hit_heavy', 'launch'] as const)('keeps the first launch over a later %s and takes the largest hitstop', (secondReaction) => {
    const { fighters, events, resolve } = setup(secondReaction);
    const defender = fighters[2].state;
    resolve();
    const hits = events.filter((event) => event.type === 'hit');
    expect(hits.map((hit) => [hit.attacker, hit.defender])).toEqual([[0, 2], [1, 2]]);
    expect(defender.hp).toBe(defender.maxHp - hits[0]!.damage - hits[1]!.damage);
    expect(defender.velocity.x).toBeGreaterThan(0);
    expect(defender.velocity.y).toBeGreaterThan(0);
    expect(defender.action.state).toBe('knockdown');
    expect(fighters.map(({ state }) => state.hitstop.remainingFrames)).toEqual([3, 7, 7, 0]);
  });

  it('shares the juggle limit across attackers even when both contacts happen in the same tick', () => {
    const { fighters, events, resolve } = setup('hit_light');
    const defender = fighters[2];
    enterAction(defender, 'knockdown', null, CORE_CONSTANTS.KNOCKDOWN_TOTAL_FRAMES);
    defender.state.grounded = false;
    defender.state.position.y = 0.2;
    defender.juggleCount = CORE_CONSTANTS.JUGGLE_LIMIT - 1;

    resolve();

    expect(defender.juggleCount).toBe(CORE_CONSTANTS.JUGGLE_LIMIT);
    expect(defender.juggleInvulnerable).toBe(true);
    expect(events.filter((event) => event.type === 'hit').map((event) => event.attacker)).toEqual([0]);
  });
});
