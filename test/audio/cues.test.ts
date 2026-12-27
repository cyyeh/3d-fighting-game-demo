import { describe, expect, it } from 'vitest';
import { ambienceFor, createAudioSystem } from '../../src/audio/system';
import { cueForUi, cuesForCombatEvent, lowpassHzForTimeScale, voiceForCue } from '../../src/audio/cues';
import { FIGHTER_IDS, STAGE_IDS, type CombatEvent, type DeepReadonly, type MatchState } from '../../src/types/combat';

describe('程序化音效對照', () => {
  it('打擊、格擋、職業技、必殺與回合宣告都有音色', () => {
    expect(cuesForCombatEvent({
      type: 'hit',
      tick: 1,
      attacker: 0,
      defender: 1,
      moveId: 'chef:light_1',
      source: 'melee',
      position: { x: 0, y: 1, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
      damage: 3,
      counter: false,
      comboCount: 1,
      reaction: 'hit_light',
      feedback: { strength: 'light', hitstopFrames: 3, shake: null },
    })).toEqual(['hit.light']);

    expect(cuesForCombatEvent({
      type: 'hit',
      tick: 2,
      attacker: 0,
      defender: 1,
      moveId: 'chef:heavy',
      source: 'melee',
      position: { x: 0, y: 1, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
      damage: 18,
      counter: false,
      comboCount: 2,
      reaction: 'hit_heavy',
      feedback: { strength: 'heavy', hitstopFrames: 8, shake: null },
    })).toEqual(['hit.heavy', 'fire']);

    expect(cuesForCombatEvent({ type: 'guard', tick: 3, attacker: 0, defender: 1, moveId: null, position: { x: 0, y: 1, z: 0 }, guardDamage: 6, chipDamage: 1, feedback: { strength: 'light', hitstopFrames: 2, shake: null } })).toEqual(['guard']);
    expect(cuesForCombatEvent({ type: 'attack_active', tick: 4, slot: 0, moveId: 'firefighter:skill_1', position: { x: 0, y: 1, z: 0 } })).toEqual(['water']);
    expect(cuesForCombatEvent({ type: 'ultimate_start', tick: 5, slot: 0, moveId: 'surgeon:ultimate', cinematicFrames: 90 })).toEqual(['ultimate', 'shock']);
    expect(cuesForCombatEvent({ type: 'ko', tick: 6, round: 1, loser: 1, winner: 0, position: { x: 0, y: 0, z: 0 } })).toEqual(['ko']);
    expect(cuesForCombatEvent({ type: 'round_fight', tick: 7, round: 1 })).toEqual(['announce.fight']);
    expect(cuesForCombatEvent({ type: 'time_up', tick: 8, round: 1 })).toEqual(['announce.time']);
    expect(cueForUi('confirm')).toBe('ui.confirm');
    expect(voiceForCue('ko').duration).toBeGreaterThan(0);
    expect(lowpassHzForTimeScale(1)).toBe(18000);
    expect(lowpassHzForTimeScale(0.3)).toBeLessThan(5000);

    expect(cuesForCombatEvent({ type: 'attack_active', tick: 9, slot: 0, moveId: 'police:skill_1', position: { x: 0, y: 1, z: 0 } })).toEqual(['shield']);
    expect(cuesForCombatEvent({ type: 'attack_active', tick: 10, slot: 0, moveId: 'mechanic:heavy', position: { x: 0, y: 1, z: 0 } })).toEqual(['wrench']);
    expect(cuesForCombatEvent({ type: 'attack_active', tick: 11, slot: 0, moveId: 'electrician:skill_2', position: { x: 0, y: 1, z: 0 } })).toEqual(['arc']);
    expect(cuesForCombatEvent({ type: 'attack_active', tick: 12, slot: 0, moveId: 'courier:skill_1', position: { x: 0, y: 1, z: 0 } })).toEqual(['wind']);
    expect(cuesForCombatEvent({ type: 'attack_active', tick: 13, slot: 0, moveId: 'boxer:skill_2', position: { x: 0, y: 1, z: 0 } })).toEqual(['fist']);
    expect(cuesForCombatEvent({ type: 'attack_active', tick: 14, slot: 0, moveId: 'barista:skill_1', position: { x: 0, y: 1, z: 0 } })).toEqual(['steam']);
    expect(cuesForCombatEvent({ type: 'attack_active', tick: 15, slot: 0, moveId: 'lumberjack:skill_2', position: { x: 0, y: 1, z: 0 } })).toEqual(['chop']);
    expect(cuesForCombatEvent({ type: 'ultimate_start', tick: 16, slot: 0, moveId: 'scientist:ultimate', cinematicFrames: 90 })).toEqual(['ultimate', 'cryo']);
    expect(cuesForCombatEvent({ type: 'attack_active', tick: 17, slot: 0, moveId: 'chef:light_1', position: { x: 0, y: 1, z: 0 } })).toEqual([]);
  });

  it('12 職業重擊疊主題音色，輕擊與輕擊出招不疊', () => {
    const theme: Record<(typeof FIGHTER_IDS)[number], string> = {
      chef: 'fire',
      firefighter: 'water',
      surgeon: 'shock',
      worker: 'metal',
      police: 'shield',
      mechanic: 'wrench',
      electrician: 'arc',
      courier: 'wind',
      boxer: 'fist',
      barista: 'steam',
      lumberjack: 'chop',
      scientist: 'cryo',
    };
    const hit = (moveId: string, strength: 'light' | 'heavy') =>
      cuesForCombatEvent({
        type: 'hit',
        tick: 1,
        attacker: 0,
        defender: 1,
        moveId,
        source: 'melee',
        position: { x: 0, y: 1, z: 0 },
        direction: { x: 1, y: 0, z: 0 },
        damage: strength === 'light' ? 3 : 18,
        counter: false,
        comboCount: 1,
        reaction: strength === 'light' ? 'hit_light' : 'hit_heavy',
        feedback: { strength, hitstopFrames: 4, shake: null },
      } as CombatEvent);

    expect(FIGHTER_IDS).toHaveLength(12);
    for (const id of FIGHTER_IDS) {
      expect(hit(`${id}:heavy`, 'heavy')).toEqual(['hit.heavy', theme[id]]);
      expect(hit(`${id}:light_1`, 'light')).toEqual(['hit.light']);
      expect(cuesForCombatEvent({
        type: 'attack_active',
        tick: 2,
        slot: 0,
        moveId: `${id}:light_1`,
        position: { x: 0, y: 1, z: 0 },
      })).toEqual([]);
    }
  });

  it('新投射物、區域、狀態與 12 張場地底噪各自有音色', () => {
    expect(cuesForCombatEvent({
      type: 'projectile_spawn',
      tick: 1,
      projectileId: 1,
      owner: 0,
      kind: 'arc_bolt',
      position: { x: 0, y: 1, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
    })).toEqual(['arc']);
    expect(cuesForCombatEvent({
      type: 'projectile_end',
      tick: 2,
      projectileId: 2,
      owner: 0,
      kind: 'flashbang',
      position: { x: 1, y: 0, z: 0 },
      reason: 'expired',
    })).toEqual(['flash']);
    expect(cuesForCombatEvent({
      type: 'projectile_spawn',
      tick: 3,
      projectileId: 3,
      owner: 0,
      kind: 'steam_blast',
      position: { x: 0, y: 1, z: 0 },
      direction: { x: 0, y: 0, z: 1 },
    })).toEqual(['steam']);
    expect(cuesForCombatEvent({
      type: 'projectile_spawn',
      tick: 4,
      projectileId: 4,
      owner: 0,
      kind: 'cryo_beam',
      position: { x: 0, y: 1, z: 0 },
      direction: { x: 0, y: 0, z: 1 },
    })).toEqual(['cryo']);
    expect(cuesForCombatEvent({
      type: 'zone_spawn',
      tick: 5,
      zoneId: 1,
      owner: 0,
      kind: 'oil_slick',
      position: { x: 0, y: 0, z: 0 },
      radius: 2,
      durationFrames: 360,
    })).toEqual(['slick']);
    expect(cuesForCombatEvent({
      type: 'zone_spawn',
      tick: 6,
      zoneId: 2,
      owner: 0,
      kind: 'steam_cloud',
      position: { x: 0, y: 0, z: 0 },
      radius: 2.2,
      durationFrames: 210,
    })).toEqual(['steam']);
    expect(cuesForCombatEvent({
      type: 'status_applied',
      tick: 7,
      slot: 1,
      status: 'chill_slow',
      durationFrames: 60,
      source: 0,
    })).toEqual(['cryo']);
    expect(cuesForCombatEvent({
      type: 'status_applied',
      tick: 8,
      slot: 0,
      status: 'fortify',
      durationFrames: 300,
      source: 0,
    })).toEqual(['shield']);

    const keys = STAGE_IDS.map((id) => {
      const spec = ambienceFor(id);
      expect(spec.gain).toBeGreaterThan(0);
      expect(spec.frequency).toBeGreaterThan(40);
      return `${spec.type}:${spec.frequency}`;
    });
    expect(STAGE_IDS).toHaveLength(12);
    expect(new Set(keys).size).toBe(12);
    expect(ambienceFor('subway_station').frequency).toBeLessThan(ambienceFor('kitchen').frequency);
    expect(ambienceFor('substation').type).toBe('lowpass');
    expect(ambienceFor('lumber_mill').type).toBe('bandpass');
    expect(ambienceFor('chemistry_lab').type).toBe('highpass');
  });

  it('沒有 AudioContext 時仍記錄音量與靜音，且不丟錯', () => {
    const audio = createAudioSystem({ masterVolume: 2, muted: false });
    expect(audio.settings.masterVolume).toBe(1);
    audio.setSettings({ masterVolume: Number.NaN, muted: true });
    expect(audio.settings.masterVolume).toBe(1);
    expect(audio.settings.muted).toBe(true);
    audio.setSettings({ masterVolume: -0.2 });
    expect(audio.settings.masterVolume).toBe(0);
    const state = { tick: 3 } as DeepReadonly<MatchState>;
    expect(() => {
      audio.unlock();
      audio.playUi('hover');
      audio.handleEvents([], state);
      audio.setTimeScale(0.3);
      audio.setAmbience('kitchen');
      audio.setPaused(true);
      audio.setAmbience(null);
      audio.dispose();
      audio.dispose();
    }).not.toThrow();
  });
});
