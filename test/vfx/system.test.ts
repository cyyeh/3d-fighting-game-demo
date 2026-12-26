import { describe, expect, it } from 'vitest';
import { Light, Object3D, PerspectiveCamera, Sprite, Vector3, type SpriteMaterial } from 'three';
import { createVfxSystem, orientUnitCylinder } from '../../src/vfx/system';
import type { VfxContext } from '../../src/game/contracts';
import type { CombatEvent, DeepReadonly, GroundZoneState, MatchState } from '../../src/types/combat';

function rig(): VfxContext['rigs'][number] {
  const root = new Object3D();
  return {
    root,
    getPropAnchorWorldPosition(_propId: string, _anchor: string, target?: Vector3) {
      return (target ?? new Vector3()).set(0, 1.2, 0);
    },
    getSocketWorldPosition(_socket: string, target?: Vector3) {
      return (target ?? new Vector3()).set(0, 1.3, 0);
    },
  } as unknown as VfxContext['rigs'][number];
}

function context(zones: GroundZoneState[]): VfxContext {
  const state = {
    fighters: [
      {
        fighterId: 'chef',
        position: { x: 0, y: 0, z: 0 },
        zones,
        projectiles: [],
        statusEffects: [],
        action: { state: 'idle', phase: 'none' },
      },
      {
        fighterId: 'firefighter',
        position: { x: 2, y: 0, z: 0 },
        zones: [],
        projectiles: [],
        statusEffects: [],
        action: { state: 'idle', phase: 'none' },
      },
    ],
  } as unknown as DeepReadonly<MatchState>;
  return { state, rigs: [rig(), rig()], camera: new PerspectiveCamera() };
}

describe('特效系統', () => {
  it('圓柱光束沿 +Y 對準方向，不用 lookAt', () => {
    const beam = new Object3D();
    const length = orientUnitCylinder(beam, { x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, 0.1);
    expect(length).toBeCloseTo(2);
    const aimed = new Vector3(0, 1, 0).applyQuaternion(beam.quaternion);
    expect(aimed.x).toBeCloseTo(1, 5);
    expect(aimed.y).toBeCloseTo(0, 5);
    expect(aimed.z).toBeCloseTo(0, 5);
    expect(beam.position.x).toBeCloseTo(1);
    const short = new Object3D();
    expect(orientUnitCylinder(short, { x: 0, y: 0, z: 0 }, { x: 0.01, y: 0, z: 0 }, 0.1)).toBe(0);
    expect(short.visible).toBe(false);
  });

  it('物件池不成長、不加即時光，區域依 id 對帳', () => {
    const vfx = createVfxSystem({ quality: 'low' });
    const childCount = vfx.root.children.length;
    let lights = 0;
    vfx.root.traverse((object) => {
      if (object instanceof Light) lights += 1;
    });
    expect(lights).toBe(0);
    expect(vfx.stats.pooledObjects).toBe(childCount);
    const sprite = vfx.root.children.find((child) => child instanceof Sprite);
    const map = sprite instanceof Sprite ? (sprite.material as SpriteMaterial).map : null;
    expect(map).toBeTruthy();
    const image = map?.image as { data: Uint8Array; width: number };
    const center = (16 * image.width + 16) * 4 + 3;
    expect(image.data[center]).toBe(255);
    expect(image.data[3]).toBe(0);

    const hit = {
      type: 'hit',
      tick: 1,
      attacker: 0,
      defender: 1,
      moveId: 'worker:heavy',
      source: 'melee',
      position: { x: 0.4, y: 1, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
      damage: 12,
      counter: false,
      comboCount: 1,
      reaction: 'hit_heavy',
      feedback: { strength: 'heavy', hitstopFrames: 8, shake: null },
    } as CombatEvent;
    const ctx = context([]);
    for (let index = 0; index < 40; index += 1) vfx.handleEvent(hit, ctx);
    expect(vfx.root.children.length).toBe(childCount);
    expect(vfx.stats.activeParticles).toBeGreaterThan(0);

    const zone: GroundZoneState = {
      id: 7,
      kind: 'hot_oil',
      owner: 0,
      position: { x: 2.5, y: 0, z: -1 },
      radius: 1.4,
      remainingFrames: 40,
      totalFrames: 90,
    };
    vfx.update(context([zone]), 1 / 60);
    const oil = vfx.root.children.find((child) => child.visible && Math.abs(child.position.x - 2.5) < 0.01);
    expect(oil).toBeDefined();
    vfx.update(context([]), 1 / 60);
    expect(vfx.root.children.some((child) => child.visible && Math.abs(child.position.x - 2.5) < 0.01)).toBe(false);

    vfx.clear();
    expect(vfx.stats.activeParticles).toBe(0);
    vfx.dispose();
    vfx.dispose();
    vfx.handleEvent(hit, ctx);
    expect(vfx.stats.activeParticles).toBe(0);
  });
});
