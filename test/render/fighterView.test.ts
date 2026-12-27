import { describe, expect, it } from 'vitest';
import { rightFromYaw } from '../../src/core/index';
import { forwardFromYaw } from '../../src/types/combat';
import {
  buildRigPlay,
  buildVisualFlags,
  hitstopJitter,
  interpolatePose,
  isConcealingZone,
  isInsideSmoke,
  locomotionOf,
  type FighterViewSample,
} from '../../src/render/fighterView';

function sample(patch: Partial<FighterViewSample> = {}): FighterViewSample {
  return {
    position: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    facingYaw: 0,
    meter: 0,
    maxMeter: 100,
    invulnerableFrames: 0,
    hitstop: { remainingFrames: 0, isDefender: false },
    action: { state: 'idle', instanceId: 1, normalized: 0, loop: true },
    statusEffects: [],
    zones: [],
    ...patch,
  };
}

describe('角色呈現', () => {
  it('locomotion 等於速度投影到 forwardFromYaw 與 rightFromYaw', () => {
    const yaw = 0.7;
    const velocity = { x: 2, z: -1 };
    const local = locomotionOf(velocity, yaw);
    const forward = forwardFromYaw(yaw);
    const right = rightFromYaw(yaw);
    expect(local.forward).toBeCloseTo(velocity.x * forward.x + velocity.z * forward.z, 6);
    expect(local.right).toBeCloseTo(velocity.x * right.x + velocity.z * right.z, 6);
    expect(local.forward).toBeCloseTo(velocity.x * Math.sin(yaw) + velocity.z * Math.cos(yaw), 6);
    expect(local.right).toBeCloseTo(-velocity.x * Math.cos(yaw) + velocity.z * Math.sin(yaw), 6);
  });

  it('循環動作用 timestep，頓幀時 timeScale 為 0；攻擊用 normalized', () => {
    const looping = buildRigPlay(
      sample({
        action: { state: 'move', instanceId: 4, normalized: 0, loop: true },
        velocity: { x: 1, y: 0, z: 0 },
        facingYaw: Math.PI / 2,
        hitstop: { remainingFrames: 3, isDefender: false },
      }),
      0.3,
    );
    expect(looping.drive).toEqual({ mode: 'timestep', timeScale: 0 });
    expect(looping.locomotion).toBeDefined();

    const moving = buildRigPlay(
      sample({
        action: { state: 'move', instanceId: 4, normalized: 0, loop: true },
        velocity: { x: 0, y: 0, z: 3 },
      }),
      0.3,
    );
    expect(moving.drive).toEqual({ mode: 'timestep', timeScale: 0.3 });

    const attack = buildRigPlay(
      sample({ action: { state: 'heavy', instanceId: 8, normalized: 0.42, loop: false } }),
      1,
    );
    expect(attack.drive).toEqual({ mode: 'normalized', progress: 0.42 });
    expect(attack.locomotion).toBeUndefined();
  });

  it('視覺旗標反映狀態，對手濃煙內降低透明度', () => {
    const flags = buildVisualFlags(
      sample({
        meter: 100,
        maxMeter: 100,
        invulnerableFrames: 4,
        statusEffects: [{ kind: 'adrenaline' }, { kind: 'burn_slow' }],
        position: { x: 1, y: 0, z: 1 },
      }),
      [{ kind: 'smoke_screen', position: { x: 1, z: 1 }, radius: 2 }],
      0.8,
    );
    expect(flags.adrenaline).toBe(true);
    expect(flags.burn).toBe(true);
    expect(flags.superArmor).toBe(false);
    expect(flags.meterFull).toBe(true);
    expect(flags.invulnerable).toBe(true);
    expect(flags.opacity).toBeCloseTo(0.55);
    expect(flags.hitFlash).toBeCloseTo(0.8);
    expect(isInsideSmoke({ x: 5, z: 5 }, [{ kind: 'smoke_screen', position: { x: 0, z: 0 }, radius: 1 }])).toBe(false);
  });

  it('蒸氣幕與濃煙一樣降低不透明度，緩速帶冷膜、強化維持實心並點亮旗標', () => {
    expect(isConcealingZone('steam_cloud')).toBe(true);
    expect(isConcealingZone('cryo_field')).toBe(false);
    const hidden = buildVisualFlags(
      sample({ position: { x: 0, y: 0, z: 0 }, zones: [{ kind: 'steam_cloud', position: { x: 0, z: 0 }, radius: 2 }] }),
      [],
      0,
    );
    expect(hidden.opacity).toBeCloseTo(0.55);
    expect(isInsideSmoke({ x: 0, z: 0.5 }, [{ kind: 'steam_cloud', position: { x: 0, z: 0 }, radius: 2 }])).toBe(true);

    const chilled = buildVisualFlags(
      sample({ statusEffects: [{ kind: 'chill_slow' }, { kind: 'fortify' }] }),
      [],
      0,
    );
    expect(chilled.chill).toBe(true);
    expect(chilled.fortify).toBe(true);
    expect(chilled.opacity).toBeCloseTo(0.9);

    const chilledInSteam = buildVisualFlags(
      sample({
        statusEffects: [{ kind: 'chill_slow' }],
        position: { x: 1, y: 0, z: 1 },
      }),
      [{ kind: 'steam_cloud', position: { x: 1, z: 1 }, radius: 1.5 }],
      0,
    );
    expect(chilledInSteam.opacity).toBeCloseTo(0.55);
    expect(chilledInSteam.chill).toBe(true);
    expect(chilledInSteam.fortify).toBe(false);
  });

  it('面向走最短角，頓幀只抖受擊方', () => {
    const posed = interpolatePose(
      { x: 0, y: 0, z: 0, yaw: Math.PI - 0.2 },
      { x: 2, y: 1, z: 0, yaw: -Math.PI + 0.2 },
      0.5,
    );
    expect(posed.x).toBeCloseTo(1);
    expect(Math.abs(posed.yaw)).toBeGreaterThan(2.5);
    const defender = hitstopJitter({ x: 0, y: 0, z: 0, yaw: 0 }, 1, true, true);
    const attacker = hitstopJitter({ x: 0, y: 0, z: 0, yaw: 0 }, 1, false, true);
    expect(Math.hypot(defender.x, defender.z)).toBeGreaterThan(0);
    expect(attacker).toEqual({ x: 0, y: 0, z: 0, yaw: 0 });
  });
});
