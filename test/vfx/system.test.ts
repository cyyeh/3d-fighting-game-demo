import { describe, expect, it } from 'vitest';
import { Light, Mesh, MeshBasicMaterial, Object3D, PerspectiveCamera, Sprite, SpriteMaterial, Vector3 } from 'three';
import { createCombatSimulation, createMultiMatchConfig } from '../../src/core';
import { crowdPerformanceProfile } from '../../src/types/assets';
import { createVfxSystem, orientUnitCylinder } from '../../src/vfx/system';
import type { VfxContext } from '../../src/game/contracts';
import type { CombatEvent, DeepReadonly, GroundZoneKind, GroundZoneState, MatchState, MultiMatchState, ProjectileKind, ProjectileState } from '../../src/types/combat';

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

function context(
  zones: GroundZoneState[],
  extra: { projectiles?: ProjectileState[]; statusEffects?: MatchState['fighters'][number]['statusEffects'] } = {},
): VfxContext {
  const state = {
    fighters: [
      {
        fighterId: 'chef',
        position: { x: 0, y: 0, z: 0 },
        zones,
        projectiles: extra.projectiles ?? [],
        statusEffects: extra.statusEffects ?? [],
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

  it('新區域、投射物與狀態光環留在物件池裡，大量同時存在不成長也不拋錯', () => {
    const vfx = createVfxSystem({ quality: 'low' });
    const childCount = vfx.root.children.length;
    const zone = (id: number, kind: GroundZoneKind, x: number, remaining: number, total: number, radius = 2): GroundZoneState => ({
      id,
      kind,
      owner: 0,
      position: { x, y: 0, z: 0 },
      radius,
      remainingFrames: remaining,
      totalFrames: total,
    });
    const shot = (id: number, kind: ProjectileKind, x: number): ProjectileState => ({
      id,
      kind,
      owner: 0,
      position: { x, y: 1.2, z: 0 },
      velocity: { x: 1, y: 0, z: 0 },
      radius: 0.4,
      remainingFrames: 20,
      hitsRemaining: 1,
    });
    const ctx = context(
      [
        zone(1, 'oil_slick', 2, 300, 360),
        zone(2, 'arc_coil', 4, 280, 300),
        zone(3, 'steam_cloud', 6, 200, 210, 2.2),
        zone(4, 'cryo_field', 8, 300, 300),
        zone(5, 'hot_oil', 10, 40, 90),
        zone(6, 'smoke_screen', 12, 80, 120),
      ],
      {
        projectiles: [
          shot(11, 'flashbang', 14),
          shot(12, 'arc_bolt', 16),
          shot(13, 'steam_blast', 18),
          shot(14, 'cryo_flask', 20),
          shot(15, 'cryo_beam', 22),
          shot(16, 'oil_splash', 24),
          shot(17, 'water_jet', 26),
        ],
        statusEffects: [
          { kind: 'chill_slow', remainingFrames: 60, totalFrames: 60, magnitude: 0.35, source: 1 },
          { kind: 'fortify', remainingFrames: 300, totalFrames: 300, magnitude: 0.3, source: 0 },
        ],
      },
    );
    (ctx.rigs[0].root as Object3D).position.set(3, 0, 0);
    expect(() => {
      for (let frame = 0; frame < 90; frame += 1) vfx.update(ctx, 1 / 60);
    }).not.toThrow();
    expect(vfx.root.children.length).toBe(childCount);

    const colored: number[] = [];
    vfx.root.traverse((object) => {
      if (!(object instanceof Mesh) || !object.visible) return;
      const material = object.material;
      if (material instanceof MeshBasicMaterial) colored.push(material.color.getHex());
    });
    expect(colored).toContain(0x3a2e22);
    expect(colored).toContain(0xf4fdff);
    expect(colored).toContain(0xd5dde3);
    expect(colored).toContain(0xc6f7ff);
    expect(colored).toContain(0xf4f8ff);
    expect(colored).toContain(0x7ef6ff);
    expect(colored).toContain(0xf4f1ea);
    expect(colored).toContain(0xb7e8ff);
    expect(colored).toContain(0xd7fbff);
    expect(colored).toContain(0x9aefff);
    expect(colored).toContain(0x8eb4ff);

    const steam = vfx.root.children.find((child) => child.visible && Math.abs(child.position.x - 6) < 0.05);
    expect(steam).toBeDefined();
    expect(steam!.scale.y).toBeGreaterThan(2);
    const cryo = vfx.root.children.find((child) => child.visible && Math.abs(child.position.x - 8) < 0.05);
    expect(cryo!.scale.y).toBeLessThan(0.5);
    expect(vfx.stats.activeParticles).toBeGreaterThan(0);

    vfx.clear();
    expect(vfx.stats.activeParticles).toBe(0);
    expect(vfx.root.children.filter((child) => child.visible)).toHaveLength(0);
    vfx.dispose();
    vfx.dispose();
  });

  it('電弧區域每兩幀推進仍會在跳過的脈衝上閃光，且同一序號不重複噴', () => {
    const vfx = createVfxSystem({ quality: 'low' });
    const childCount = vfx.root.children.length;
    const zone: GroundZoneState = {
      id: 2,
      kind: 'arc_coil',
      owner: 0,
      position: { x: 4, y: 0, z: 0 },
      radius: 1.6,
      remainingFrames: 281,
      totalFrames: 300,
    };
    const ctx = context([zone]);
    const coilColor = (): number => {
      let hex = -1;
      vfx.root.traverse((object) => {
        if (!(object instanceof Mesh) || !object.visible || Math.abs(object.position.x - 4) > 0.05) return;
        const material = object.material;
        if (material instanceof MeshBasicMaterial) hex = material.color.getHex();
      });
      return hex;
    };

    vfx.update(ctx, 1 / 60);
    expect(coilColor()).toBe(0x5ee7ff);
    expect(visibleSprites(vfx.root, 0x66f0ff)).toBe(0);

    zone.remainingFrames -= 2;
    vfx.update(ctx, 0);
    expect(coilColor()).toBe(0xf4fdff);
    const burst = visibleSprites(vfx.root, 0x66f0ff);
    expect(burst).toBeGreaterThan(0);

    vfx.update(ctx, 0);
    expect(visibleSprites(vfx.root, 0x66f0ff)).toBe(burst);

    let elapsed = 21;
    while (elapsed < 29) {
      zone.remainingFrames -= 2;
      elapsed += 2;
      vfx.update(ctx, 0);
      const into = (elapsed - 20) % 45;
      expect(coilColor()).toBe(into < 6 ? 0xf4fdff : 0x5ee7ff);
      expect(visibleSprites(vfx.root, 0x66f0ff)).toBe(burst);
    }

    vfx.update(ctx, 1 / 60);
    expect(arcMoved(vfx.root)).toBe(true);

    zone.remainingFrames = 300 - 64;
    vfx.update(ctx, 0);
    expect(coilColor()).toBe(0x5ee7ff);
    expect(visibleSprites(vfx.root, 0x66f0ff)).toBe(burst);

    zone.remainingFrames = 300 - 66;
    vfx.update(ctx, 0);
    expect(coilColor()).toBe(0xf4fdff);
    expect(arcReset(vfx.root)).toBe(burst);
    expect(vfx.root.children.length).toBe(childCount);

    vfx.update(ctx, 0);
    expect(visibleSprites(vfx.root, 0x66f0ff)).toBe(burst);
    vfx.dispose();
  });

  it('八個新職業的持續招式從對應道具或插槽噴主題粒子', () => {
    const vfx = createVfxSystem({ quality: 'low' });
    const calls: string[] = [];
    const root = new Object3D();
    const recording = {
      root,
      getPropAnchorWorldPosition(propId: string, _anchor: string, target?: Vector3) {
        calls.push(`prop:${propId}`);
        return (target ?? new Vector3()).set(0.2, 1.2, 0);
      },
      getSocketWorldPosition(socket: string, target?: Vector3) {
        calls.push(`socket:${socket}`);
        return (target ?? new Vector3()).set(0.2, 1.3, 0);
      },
    } as unknown as VfxContext['rigs'][number];
    const idleRig = rig();
    const camera = new PerspectiveCamera();
    const cases: { id: string; state: string; color: number; expectCall: string }[] = [
      { id: 'police', state: 'heavy', color: 0xd6e4ff, expectCall: 'prop:riot_shield' },
      { id: 'mechanic', state: 'heavy', color: 0xd5dde6, expectCall: 'prop:torque_wrench' },
      { id: 'mechanic', state: 'skill_1', color: 0xd5dde6, expectCall: 'prop:air_impact_gun' },
      { id: 'electrician', state: 'skill_2', color: 0x66f0ff, expectCall: 'prop:arc_emitter' },
      { id: 'courier', state: 'skill_1', color: 0xc8ffe0, expectCall: 'prop:chain_lock' },
      { id: 'courier', state: 'heavy', color: 0xc8ffe0, expectCall: 'socket:foot_r' },
      { id: 'boxer', state: 'heavy', color: 0xfff4e0, expectCall: 'prop:boxing_glove_r' },
      { id: 'barista', state: 'ultimate', color: 0xf4f7fb, expectCall: 'prop:steam_pitcher' },
      { id: 'lumberjack', state: 'skill_1', color: 0xc4864a, expectCall: 'prop:chainsaw' },
      { id: 'lumberjack', state: 'heavy', color: 0xc4864a, expectCall: 'prop:double_axe' },
      { id: 'scientist', state: 'light_2', color: 0xb7f4ff, expectCall: 'prop:cryo_sprayer' },
    ];

    for (const sample of cases) {
      calls.length = 0;
      vfx.clear();
      const state = {
        fighters: [
          fighter(sample.id, sample.state, 'active'),
          fighter('chef', 'idle', 'none'),
        ],
      } as unknown as DeepReadonly<MatchState>;
      vfx.update({ state, rigs: [recording, idleRig], camera }, 0.05);
      expect(calls).toContain(sample.expectCall);
      expect(visibleSprites(vfx.root, sample.color)).toBeGreaterThan(0);
    }

    calls.length = 0;
    vfx.clear();
    const quiet = {
      fighters: [fighter('police', 'light_1', 'active'), fighter('chef', 'idle', 'none')],
    } as unknown as DeepReadonly<MatchState>;
    vfx.update({ state: quiet, rigs: [recording, idleRig], camera }, 0.05);
    expect(calls).toEqual([]);
    expect(visibleSprites(vfx.root, 0xd6e4ff)).toBe(0);
    vfx.dispose();
  });
});

function fighter(id: string, state: string, phase: string) {
  return {
    fighterId: id,
    position: { x: 0, y: 0, z: 0 },
    zones: [],
    projectiles: [],
    statusEffects: [],
    action: { state, phase },
  };
}

function visibleSprites(root: Object3D, color: number): number {
  let count = 0;
  root.traverse((object) => {
    if (!(object instanceof Sprite) || !object.visible) return;
    const material = object.material;
    if (material instanceof SpriteMaterial && material.color.getHex() === color) count += 1;
  });
  return count;
}

function arcMoved(root: Object3D): boolean {
  let moved = false;
  root.traverse((object) => {
    if (!(object instanceof Sprite) || !object.visible) return;
    const material = object.material;
    if (material instanceof SpriteMaterial && material.color.getHex() === 0x66f0ff && Math.abs(object.position.y - 0.35) > 0.005) {
      moved = true;
    }
  });
  return moved;
}

function arcReset(root: Object3D): number {
  let count = 0;
  root.traverse((object) => {
    if (!(object instanceof Sprite) || !object.visible) return;
    const material = object.material;
    if (material instanceof SpriteMaterial && material.color.getHex() === 0x66f0ff && Math.abs(object.position.y - 0.35) < 0.001) {
      count += 1;
    }
  });
  return count;
}

describe('多人 VFX 全場預算', () => {
  function fullContext(count: number): { state: MultiMatchState; context: VfxContext } {
    const state = createCombatSimulation(createMultiMatchConfig({
      fighters: Array.from({ length: count }, () => 'chef' as const),
    })).state as MultiMatchState;
    const rigs = Array.from({ length: count }, () => rig()) as unknown as VfxContext['rigs'];
    for (const fighter of state.fighters) {
      fighter.position = { x: fighter.slot * 2, y: 0, z: 0 };
      rigs[fighter.slot]!.root.position.set(fighter.slot * 2, 0, 0);
    }
    return { state, context: { state, rigs, camera: new PerspectiveCamera(), focusSlots: [7, 0] } };
  }

  it.each([[2, 8], [4, 6], [8, 4]])('%i 人單一輕擊噴發 %i 粒', (count, particles) => {
    const ctx = fullContext(count).context;
    const vfx = createVfxSystem({ quality: 'high', crowd: crowdPerformanceProfile(count, { quality: 'high', mobile: false }) });
    vfx.handleEvent({
      type: 'hit', tick: 0, attacker: 0, defender: 1, moveId: null, source: 'melee',
      position: { x: 0, y: 1, z: 0 }, direction: { x: 1, y: 0, z: 0 },
      damage: 1, comboCount: 1, counter: false, reaction: 'hit_light',
      feedback: { strength: 'light', hitstopFrames: 0, shake: null },
    }, ctx);
    expect(vfx.stats.activeParticles).toBe(particles);
    vfx.dispose();
  });

  it('明確傳入 duel 檔位仍讓雙人場耗用與原預設相同的各族池', () => {
    const { context: ctx } = fullContext(2);
    const quality = 'low';
    const baseline = createVfxSystem({ quality });
    const duel = createVfxSystem({ quality, crowd: crowdPerformanceProfile(2, { quality, mobile: true }) });
    const position = { x: 0, y: 1, z: 0 };
    for (const system of [baseline, duel]) {
      for (const kind of ['oil_splash', 'water_dragon', 'arc_bolt', 'steam_blast', 'cryo_beam'] as const) {
        for (const owner of [0, 1] as const) {
          system.handleEvent({ type: 'projectile_end', tick: 0, projectileId: owner, kind, owner, position, reason: 'expired' }, ctx);
        }
      }
      system.handleEvent({ type: 'projectile_end', tick: 0, projectileId: 2, kind: 'flashbang', owner: 1, position, reason: 'expired' }, ctx);
    }
    expect(baseline.stats.activeParticles).toBeGreaterThan(80);
    expect(duel.stats.activeParticles).toBe(baseline.stats.activeParticles);
    expect(duel.stats.cappedEmissions).toBe(0);
    baseline.dispose();
    duel.dispose();
  });

  it.each([['low', 80], ['medium', 120], ['high', 160]] as const)('%s 畫質全場耗盡時維持活躍上限 %i', (quality, limit) => {
    const { context: ctx, state } = fullContext(8);
    const vfx = createVfxSystem({ quality, crowd: crowdPerformanceProfile(8, { quality, mobile: false }) });
    const duel = createVfxSystem({ quality });
    expect(vfx.stats.pooledObjects).toBe(duel.stats.pooledObjects);
    for (const fighter of state.fighters) {
      fighter.statusEffects.push({ kind: 'adrenaline', source: fighter.slot, remainingFrames: 10, totalFrames: 10, magnitude: 1 });
    }
    for (let i = 0; i < 6; i += 1) {
      for (const fighter of state.fighters) {
        const slot = fighter.slot;
        fighter.zones.push({
          id: slot * 10 + i, owner: slot, kind: 'hot_oil', position: { x: slot * 2, y: 0, z: i },
          radius: 1, remainingFrames: 20, totalFrames: 40,
        });
        fighter.projectiles.push({
          id: slot * 10 + i, owner: slot, kind: 'water_jet', position: { x: slot * 2, y: 1, z: i + 1 },
          velocity: { x: 1, y: 0, z: 0 }, radius: 0.2, remainingFrames: 20, hitsRemaining: 1,
        });
      }
    }
    vfx.update(ctx, 1 / 60);
    expect(vfx.stats).toMatchObject({ activeZones: 12, activeBeams: 10 });
    const focusedGround = (obj: typeof vfx.root) => obj.visible && obj.position.x === 14;
    expect(vfx.root.children.filter(focusedGround)).toHaveLength(13); // 6 zones + 1 aura + 6 beam tips
    expect(vfx.root.children.filter((obj) => obj.visible && obj.position.y === 0.08)).toHaveLength(8);
    for (let i = 0; i < 30; i += 1) {
      for (const [kind, owner] of [
        ['flashbang', 1], ['oil_splash', 2], ['arc_bolt', 3], ['steam_blast', 4],
        ['cryo_beam', 5], ['water_dragon', 6],
      ] as const) {
        vfx.handleEvent({
          type: 'projectile_end', tick: 0, projectileId: owner,
          kind, owner, position: { x: owner, y: 1, z: 0 }, reason: 'expired',
        }, ctx);
      }
      vfx.handleEvent({ type: 'dash', tick: 0, slot: 1, position: { x: 0, y: 0, z: 0 }, direction: { x: 1, y: 0, z: 0 } }, ctx);
      expect(vfx.stats.activeParticles).toBeLessThanOrEqual(limit);
    }
    expect(vfx.stats.activeParticles).toBe(limit);
    expect(vfx.stats.cappedEmissions).toBeGreaterThan(0);
    vfx.handleEvent({ type: 'ultimate_start', tick: 0, slot: 7, moveId: 'chef:ultimate', cinematicFrames: 60 }, ctx);
    expect(vfx.stats.activeParticles).toBe(limit);
    expect(vfx.root.children.some((obj) => obj.visible && obj.position.x === 14 && obj.position.y === 1.1)).toBe(true);
    vfx.update(ctx, 1 / 60);
    expect(vfx.stats.activeParticles).toBeLessThanOrEqual(limit);
    vfx.dispose();
    expect(vfx.stats).toMatchObject({ activeParticles: 0, activeZones: 0, activeBeams: 0, cappedEmissions: 0 });
    duel.dispose();
  });
});
