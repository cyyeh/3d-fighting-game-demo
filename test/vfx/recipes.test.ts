import { describe, expect, it } from 'vitest';
import { burstsForEvent, particleCount, type BurstKind } from '../../src/vfx/recipes';
import { FIGHTER_IDS, type CombatEvent } from '../../src/types/combat';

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

  it('八個新職業的重擊與技能帶各自主題粒子', () => {
    const heavy = (moveId: string) =>
      burstsForEvent({
        type: 'hit',
        tick: 1,
        attacker: 0,
        defender: 1,
        moveId,
        source: 'melee',
        position: point,
        direction: { x: 0, y: 0, z: 1 },
        damage: 16,
        counter: false,
        comboCount: 1,
        reaction: 'hit_heavy',
        feedback: { strength: 'heavy', hitstopFrames: 8, shake: null },
      } as CombatEvent).map((item) => item.kind);

    expect(heavy('police:heavy')).toContain('shield');
    expect(heavy('mechanic:heavy')).toContain('wrench');
    expect(heavy('electrician:skill_2')).toContain('arc');
    expect(heavy('courier:skill_1')).toContain('wind');
    expect(heavy('boxer:heavy')).toContain('fist');
    expect(heavy('barista:skill_1')).toContain('steam');
    expect(heavy('lumberjack:skill_2')).toContain('wood');
    expect(heavy('scientist:ultimate')).toContain('cryo');
    expect(particleCount('wood')).toBeGreaterThan(0);
    expect(particleCount('shield_ring')).toBe(0);
  });

  it('12 職業的重擊都帶主題粒子，輕擊只有火花', () => {
    const theme: Record<(typeof FIGHTER_IDS)[number], BurstKind> = {
      chef: 'flame',
      firefighter: 'water',
      surgeon: 'shock',
      worker: 'metal',
      police: 'shield',
      mechanic: 'wrench',
      electrician: 'arc',
      courier: 'wind',
      boxer: 'fist',
      barista: 'steam',
      lumberjack: 'wood',
      scientist: 'cryo',
    };
    const hit = (moveId: string, strength: 'light' | 'heavy') =>
      burstsForEvent({
        type: 'hit',
        tick: 1,
        attacker: 0,
        defender: 1,
        moveId,
        source: 'melee',
        position: point,
        direction: { x: 1, y: 0, z: 0 },
        damage: strength === 'light' ? 4 : 18,
        counter: false,
        comboCount: 1,
        reaction: strength === 'light' ? 'hit_light' : 'hit_heavy',
        feedback: { strength, hitstopFrames: 4, shake: null },
      } as CombatEvent).map((item) => item.kind);

    expect(FIGHTER_IDS).toHaveLength(12);
    for (const id of FIGHTER_IDS) {
      expect(hit(`${id}:heavy`, 'heavy')).toContain(theme[id]);
      expect(hit(`${id}:light_1`, 'light')).toEqual(['spark_light']);
      expect(particleCount(theme[id])).toBeGreaterThan(0);
    }
  });

  it('新區域、投射物與狀態有對應的一次性特效', () => {
    const zone = (kind: 'oil_slick' | 'arc_coil' | 'steam_cloud' | 'cryo_field') =>
      burstsForEvent({
        type: 'zone_spawn',
        tick: 1,
        zoneId: 1,
        owner: 0,
        kind,
        position: point,
        radius: 2,
        durationFrames: 300,
      }).map((item) => item.kind);
    expect(zone('oil_slick')).toEqual(['wrench']);
    expect(zone('arc_coil')).toEqual(['arc']);
    expect(zone('steam_cloud')).toEqual(['steam']);
    expect(zone('cryo_field')).toEqual(['cryo']);

    const end = burstsForEvent({
      type: 'projectile_end',
      tick: 2,
      projectileId: 4,
      owner: 0,
      kind: 'flashbang',
      position: point,
      reason: 'expired',
    }).map((item) => item.kind);
    expect(end).toContain('shield_ring');
    expect(end).toContain('spark_ultimate');

    expect(
      burstsForEvent({
        type: 'status_applied',
        tick: 3,
        slot: 1,
        status: 'chill_slow',
        durationFrames: 60,
        source: 0,
      }).map((item) => item.kind),
    ).toContain('cryo_ring');
    expect(
      burstsForEvent({
        type: 'status_applied',
        tick: 4,
        slot: 0,
        status: 'fortify',
        durationFrames: 300,
        source: 0,
      }).map((item) => item.kind),
    ).toEqual(['shield_ring']);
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
