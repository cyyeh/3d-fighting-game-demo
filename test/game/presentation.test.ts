import { describe, expect, it } from 'vitest';
import { ambienceFor, createAudioSystem } from '../../src/audio/system';
import { buildVisualFlags } from '../../src/render/fighterView';
import { STAGE_IDS } from '../../src/types/combat';

describe('對局呈現銜接', () => {
  it('可切換全部 12 張場地底噪，蒸氣幕與強化旗標會進到骨架', () => {
    const audio = createAudioSystem({ masterVolume: 0.5, muted: false });
    const signatures = new Set<string>();
    for (const id of STAGE_IDS) {
      const spec = ambienceFor(id);
      signatures.add(`${spec.type}:${spec.frequency}:${spec.gain}`);
      audio.setAmbience(id);
    }
    expect(STAGE_IDS).toHaveLength(12);
    expect(signatures.size).toBe(12);
    expect(() => {
      audio.setPaused(true);
      audio.setAmbience(null);
      audio.setPaused(false);
      audio.dispose();
      audio.dispose();
    }).not.toThrow();

    const flags = buildVisualFlags(
      {
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        facingYaw: 0,
        meter: 0,
        maxMeter: 100,
        invulnerableFrames: 0,
        hitstop: { remainingFrames: 0, isDefender: false },
        action: { state: 'idle', instanceId: 1, normalized: 0, loop: true },
        statusEffects: [{ kind: 'fortify' }],
        zones: [{ kind: 'steam_cloud', position: { x: 0, z: 0 }, radius: 1 }],
      },
      [],
      0,
    );
    expect(flags.fortify).toBe(true);
    expect(flags.chill).toBe(false);
    expect(flags.opacity).toBeCloseTo(0.55);
  });
});
