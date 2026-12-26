import { describe, expect, it } from 'vitest';
import { createAudioSystem } from '../../src/audio/system';
import { cueForUi, cuesForCombatEvent, lowpassHzForTimeScale, voiceForCue } from '../../src/audio/cues';
import type { DeepReadonly, MatchState } from '../../src/types/combat';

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
