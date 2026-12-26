import { describe, expect, it } from 'vitest';
import { burstsForEvent, particleCount } from '../../src/vfx/recipes';
import type { CombatEvent } from '../../src/types/combat';

const point = { x: 1, y: 1, z: 0 };

describe('事件特效對照', () => {
  it('命中分輕重、格擋與破防有波紋、職業重擊帶主題粒子', () => {
    const light = burstsForEvent({
      type: 'hit',
      tick: 1,
      attacker: 0,
      defender: 1,
      moveId: 'chef:light_1',
      source: 'melee',
      position: point,
      direction: { x: 1, y: 0, z: 0 },
      damage: 4,
      counter: false,
      comboCount: 1,
      reaction: 'hit_light',
      feedback: { strength: 'light', hitstopFrames: 4, shake: null },
    });
    expect(light.map((item) => item.kind)).toEqual(['spark_light']);
    expect(particleCount('spark_light')).toBeGreaterThan(0);

    const heavy = burstsForEvent({
      type: 'hit',
      tick: 2,
      attacker: 0,
      defender: 1,
      moveId: 'chef:heavy',
      source: 'melee',
      position: point,
      direction: { x: 1, y: 0, z: 0 },
      damage: 20,
      counter: false,
      comboCount: 2,
      reaction: 'hit_heavy',
      feedback: { strength: 'heavy', hitstopFrames: 8, shake: { amplitude: 0.05, durationFrames: 10 } },
    });
    expect(heavy.map((item) => item.kind)).toContain('spark_heavy');
    expect(heavy.map((item) => item.kind)).toContain('flame');

    expect(burstsForEvent({ type: 'guard', tick: 3, attacker: 0, defender: 1, moveId: null, position: point, guardDamage: 8, chipDamage: 1, feedback: { strength: 'light', hitstopFrames: 3, shake: null } }).map((item) => item.kind)).toEqual(['guard_ring']);
    expect(burstsForEvent({ type: 'guard_break', tick: 4, slot: 1, position: point, feedback: { strength: 'heavy', hitstopFrames: 12, shake: { amplitude: 0.08, durationFrames: 12 } } }).map((item) => item.kind)).toContain('break_ring');
  });

  it('起身事件沒有座標，仍產生地面波紋', () => {
    const event = { type: 'wakeup', tick: 5, slot: 0, invulnerableFrames: 30 } as CombatEvent;
    expect(burstsForEvent(event).map((item) => item.kind)).toEqual(['wakeup_ring']);
  });

  it('衝刺同時有塵煙與殘影', () => {
    const kinds = burstsForEvent({
      type: 'dash',
      tick: 1,
      slot: 0,
      position: { x: 0, y: 0, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
    }).map((item) => item.kind);
    expect(kinds).toContain('dash');
    expect(kinds).toContain('afterimage');
    expect(particleCount('afterimage')).toBeGreaterThan(0);
  });
});
