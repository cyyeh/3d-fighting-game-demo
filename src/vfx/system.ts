/**
 * 物件池格鬥特效。幾何與材質在建立時一次配好，戰鬥中不 new、不加即時光。
 * 圓柱光束沿幾何 +Y 對準方向（不用 lookAt，lookAt 會把 +Z 指向目標）。
 */

import {
  AdditiveBlending,
  CircleGeometry,
  ClampToEdgeWrapping,
  CylinderGeometry,
  DataTexture,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  Object3D,
  RGBAFormat,
  RingGeometry,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  Vector3,
  type BufferGeometry,
  type Material,
} from 'three';
import type { CreateVfxSystem, VfxContext, VfxSystem } from '../game/contracts';
import type { QualityTier } from '../types/assets';
import type { CombatEvent, DeepReadonly, GroundZoneState, MatchState, ProjectileState } from '../types/combat';
import { createFreeList, type FreeList } from './pool';
import { burstsForEvent, isRingBurst, particleCount, type Burst, type BurstKind } from './recipes';

const UP = new Vector3(0, 1, 0);
const AIM = new Vector3();

/** 把高度為 1 的圓柱（本地 +Y）對準 from → to，回傳長度；太短則隱藏。 */
export function orientUnitCylinder(
  object: Object3D,
  from: { x: number; y: number; z: number },
  to: { x: number; y: number; z: number },
  radius: number,
): number {
  AIM.set(to.x - from.x, to.y - from.y, to.z - from.z);
  const length = AIM.length();
  if (length < 0.05) {
    object.visible = false;
    return 0;
  }
  AIM.multiplyScalar(1 / length);
  object.quaternion.setFromUnitVectors(UP, AIM);
  object.position.set((from.x + to.x) * 0.5, (from.y + to.y) * 0.5, (from.z + to.z) * 0.5);
  object.scale.set(radius, length, radius);
  object.visible = true;
  return length;
}

interface Capacities {
  spark: number;
  dust: number;
  flame: number;
  water: number;
  shock: number;
  metal: number;
  rings: number;
  zones: number;
  beams: number;
  drops: number;
  placers: number;
}

function capacitiesFor(quality: QualityTier): Capacities {
  if (quality === 'low') {
    return { spark: 24, dust: 16, flame: 16, water: 16, shock: 12, metal: 12, rings: 6, zones: 4, beams: 3, drops: 3, placers: 10 };
  }
  if (quality === 'high') {
    return { spark: 48, dust: 28, flame: 28, water: 24, shock: 20, metal: 20, rings: 12, zones: 6, beams: 6, drops: 4, placers: 18 };
  }
  return { spark: 36, dust: 22, flame: 22, water: 20, shock: 16, metal: 16, rings: 8, zones: 6, beams: 4, drops: 4, placers: 14 };
}

type Family = 'spark' | 'dust' | 'flame' | 'water' | 'shock' | 'metal';

function familyOf(kind: BurstKind): Family {
  if (kind === 'dust' || kind === 'dust_heavy' || kind === 'dash' || kind === 'afterimage') return 'dust';
  if (kind === 'flame') return 'flame';
  if (kind === 'water') return 'water';
  if (kind === 'shock') return 'shock';
  if (kind === 'metal') return 'metal';
  return 'spark';
}

interface Particle {
  index: number;
  sprite: Sprite;
  active: boolean;
  life: number;
  maxLife: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  base: number;
  /** 1 = 圓形；小於 1 時變窄，用來做衝刺殘影。 */
  wide: number;
}

/** 32×32 柔邊圓盤，所有 sprite 共用。角落透明，中心不透明。 */
export function createSoftDiscTexture(size = 32): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) * 0.5;
  // 偶數邊長沒有單一一格落在圓心；內核蓋住中心 2×2，邊角仍為 0。
  const core = 0.75;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const pixelRadius = Math.hypot(x - half, y - half);
      const radius = pixelRadius <= core ? 0 : Math.min(1, (pixelRadius - core) / (half - core));
      const alpha = (1 - radius) * (1 - radius);
      const index = (y * size + x) * 4;
      data[index] = 255;
      data[index + 1] = 255;
      data[index + 2] = 255;
      data[index + 3] = Math.round(alpha * 255);
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.wrapS = ClampToEdgeWrapping;
  texture.wrapT = ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

interface RingSlot {
  index: number;
  mesh: Mesh;
  material: MeshBasicMaterial;
  active: boolean;
  life: number;
  maxLife: number;
  grow: number;
}

interface BoundSlot {
  index: number;
  id: number;
  mesh: Mesh;
  material: MeshBasicMaterial;
}

function makeMaterial(color: number, blending: typeof AdditiveBlending | typeof NormalBlending, opacity: number): MeshBasicMaterial {
  return new MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    blending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
}

function placeBurst(event: CombatEvent, item: Burst, state: DeepReadonly<MatchState>): Burst {
  if (event.type !== 'status_applied' && event.type !== 'ultimate_start' && event.type !== 'wakeup') return item;
  const fighter = state.fighters[event.slot];
  return { ...item, x: fighter.position.x, y: fighter.position.y + item.y, z: fighter.position.z };
}

export const createVfxSystem: CreateVfxSystem = (options) => {
  const caps = capacitiesFor(options.quality);
  const root = new Group();
  root.name = 'vfx';
  const geometries: BufferGeometry[] = [];
  const materials: Material[] = [];
  const softDisc = createSoftDiscTexture();
  const textures: DataTexture[] = [softDisc];

  const ringGeo = new RingGeometry(0.42, 0.6, 28);
  ringGeo.rotateX(-Math.PI / 2);
  const discGeo = new CircleGeometry(1, 20);
  discGeo.rotateX(-Math.PI / 2);
  const smokeGeo = new CylinderGeometry(1, 1, 1, 10, 1, true);
  const beamGeo = new CylinderGeometry(1, 1, 1, 8, 1, true);
  const dropGeo = new SphereGeometry(0.16, 8, 6);
  geometries.push(ringGeo, discGeo, smokeGeo, beamGeo, dropGeo);

  const familyColor: Record<Family, number> = {
    spark: 0xfff1c2,
    dust: 0xc8bfb2,
    flame: 0xff6a12,
    water: 0x9fdfff,
    shock: 0xd7f6ff,
    metal: 0xffd56a,
  };
  const pools = {} as Record<Family, { list: FreeList; items: Particle[] }>;
  for (const family of ['spark', 'dust', 'flame', 'water', 'shock', 'metal'] as const) {
    const blending = family === 'dust' ? NormalBlending : AdditiveBlending;
    const material = new SpriteMaterial({
      map: softDisc,
      color: familyColor[family],
      transparent: true,
      opacity: family === 'dust' ? 0.55 : 0.9,
      depthWrite: false,
      blending,
    });
    materials.push(material);
    const items: Particle[] = [];
    const capacity = caps[family];
    for (let index = 0; index < capacity; index += 1) {
      const sprite = new Sprite(material);
      sprite.visible = false;
      sprite.frustumCulled = false;
      sprite.renderOrder = 3;
      root.add(sprite);
      items.push({
        index,
        sprite,
        active: false,
        life: 0,
        maxLife: 1,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 0,
        base: 0.2,
        wide: 1,
      });
    }
    pools[family] = { list: createFreeList(capacity), items };
  }

  const ringList = createFreeList(caps.rings);
  const rings: RingSlot[] = [];
  const ringColors = [0xb9e7ff, 0xff5a2a, 0xffd56a, 0xf4f7ff, 0xffe2b0];
  for (let index = 0; index < caps.rings; index += 1) {
    const material = makeMaterial(ringColors[index % ringColors.length] ?? 0xffffff, AdditiveBlending, 0.8);
    materials.push(material);
    const mesh = new Mesh(ringGeo, material);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    root.add(mesh);
    rings.push({ index, mesh, material, active: false, life: 0, maxLife: 0.35, grow: 4 });
  }

  const zoneList = createFreeList(caps.zones);
  const zones: BoundSlot[] = [];
  for (let index = 0; index < caps.zones; index += 1) {
    const material = makeMaterial(0xff6410, NormalBlending, 0.7);
    materials.push(material);
    const mesh = new Mesh(discGeo, material);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    root.add(mesh);
    zones.push({ index, id: -1, mesh, material });
  }

  const beamList = createFreeList(caps.beams);
  const beams: BoundSlot[] = [];
  for (let index = 0; index < caps.beams; index += 1) {
    const material = makeMaterial(0x9fdfff, AdditiveBlending, 0.55);
    materials.push(material);
    const mesh = new Mesh(beamGeo, material);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    root.add(mesh);
    beams.push({ index, id: -1, mesh, material });
  }

  const dropList = createFreeList(caps.drops);
  const drops: BoundSlot[] = [];
  for (let index = 0; index < caps.drops; index += 1) {
    const material = makeMaterial(0xff8a2a, AdditiveBlending, 0.9);
    materials.push(material);
    const mesh = new Mesh(dropGeo, material);
    mesh.visible = false;
    mesh.renderOrder = 3;
    root.add(mesh);
    drops.push({ index, id: -1, mesh, material });
  }

  const placerMaterial = new SpriteMaterial({
    map: softDisc,
    color: 0xd7f6ff,
    transparent: true,
    opacity: 0.85,
    depthWrite: false,
    blending: AdditiveBlending,
  });
  materials.push(placerMaterial);
  const placers: Sprite[] = [];
  for (let index = 0; index < caps.placers; index += 1) {
    const sprite = new Sprite(placerMaterial);
    sprite.visible = false;
    sprite.renderOrder = 3;
    root.add(sprite);
    placers.push(sprite);
  }

  const adrenalineMat = makeMaterial(0x7dffb2, AdditiveBlending, 0.65);
  const armorMat = makeMaterial(0xffd56a, AdditiveBlending, 0.7);
  materials.push(adrenalineMat, armorMat);
  const haloMaterials: [MeshBasicMaterial, MeshBasicMaterial] = [adrenalineMat, armorMat];
  const halos: [Mesh[], Mesh[]] = [[], []];
  for (const slot of [0, 1] as const) {
    for (const kind of [0, 1] as const) {
      const mesh = new Mesh(ringGeo, haloMaterials[kind]);
      mesh.visible = false;
      mesh.renderOrder = 2;
      root.add(mesh);
      halos[slot].push(mesh);
    }
  }

  const scratch = new Vector3();
  let clock = 0;
  let emitClock = 0;
  let placerCursor = 0;
  let disposed = false;
  const pooledObjects =
    caps.spark + caps.dust + caps.flame + caps.water + caps.shock + caps.metal + caps.rings + caps.zones + caps.beams + caps.drops + caps.placers + 4;

  const hidePlacers = (): void => {
    placerCursor = 0;
    for (const sprite of placers) sprite.visible = false;
  };

  const placeSprite = (x: number, y: number, z: number, size: number): void => {
    const sprite = placers[placerCursor];
    if (!sprite) return;
    placerCursor += 1;
    sprite.visible = true;
    sprite.position.set(x, y, z);
    sprite.scale.set(size, size, size);
  };

  const takeParticle = (family: Family): Particle | null => {
    const pool = pools[family];
    const index = pool.list.acquire();
    if (index !== null) return pool.items[index] ?? null;
    let victim: Particle | null = null;
    for (const item of pool.items) {
      if (!item.active) continue;
      if (!victim || item.life < victim.life) victim = item;
    }
    return victim;
  };

  const spawnParticles = (item: Burst): void => {
    const count = particleCount(item.kind);
    const family = familyOf(item.kind);
    for (let i = 0; i < count; i += 1) {
      const slot = takeParticle(family);
      if (!slot) return;
      const spread = (i / Math.max(count, 1)) * Math.PI * 2;
      const ghost = item.kind === 'afterimage';
      const speed = ghost ? 0.6 : item.kind === 'dash' ? 4.2 : item.kind.startsWith('spark') ? 3.1 : 1.7;
      slot.active = true;
      slot.maxLife = ghost ? 0.42 : item.kind === 'dust_heavy' ? 0.55 : item.kind === 'dash' ? 0.22 : 0.34;
      slot.life = slot.maxLife;
      slot.wide = ghost ? 0.42 : 1;
      slot.vx = item.dx * speed + (ghost ? 0 : Math.cos(spread) * 1.05);
      slot.vz = item.dz * speed + (ghost ? 0 : Math.sin(spread) * 1.05);
      slot.vy = ghost ? 0.2 : 0.7 + (i % 4) * 0.32 + item.dy * 0.5;
      slot.gravity = ghost || item.kind === 'dash' ? 0.15 : item.kind === 'dust' || item.kind === 'dust_heavy' ? 1.5 : 7;
      slot.base = ghost ? 1.05 : item.kind === 'dust' || item.kind === 'dust_heavy' ? 0.62 : item.kind === 'dash' ? 0.28 : 0.2;
      slot.sprite.visible = true;
      slot.sprite.position.set(
        item.x - item.dx * (ghost ? 0.42 * i : 0),
        ghost ? Math.max(item.y, 0.9) : item.y,
        item.z - item.dz * (ghost ? 0.42 * i : 0),
      );
      slot.sprite.scale.set(slot.base * slot.wide, slot.base, slot.base * slot.wide);
    }
  };

  const spawnRing = (item: Burst): void => {
    const index = ringList.acquire();
    let slot: RingSlot | undefined;
    if (index === null) {
      for (const candidate of rings) {
        if (!candidate.active) continue;
        if (!slot || candidate.life < slot.life) slot = candidate;
      }
    } else {
      slot = rings[index];
    }
    if (!slot) {
      if (index !== null) ringList.release(index);
      return;
    }
    const colors: Partial<Record<BurstKind, number>> = {
      guard_ring: 0xb9e7ff,
      break_ring: 0xff5a2a,
      armor_ring: 0xffd56a,
      wakeup_ring: 0xf4f7ff,
      shock_ring: 0xffe2b0,
    };
    slot.active = true;
    slot.maxLife = item.kind === 'break_ring' || item.kind === 'shock_ring' ? 0.42 : 0.28;
    slot.life = slot.maxLife;
    slot.grow = item.kind === 'shock_ring' ? 6.5 : 4.2;
    slot.material.color.setHex(colors[item.kind] ?? 0xffffff);
    slot.material.opacity = 0.85;
    slot.mesh.visible = true;
    slot.mesh.position.set(item.x, 0.06, item.z);
    slot.mesh.scale.set(0.35, 1, 0.35);
  };

  const releaseBound = (list: FreeList, slots: BoundSlot[]): void => {
    for (const slot of slots) {
      if (slot.id < 0) continue;
      slot.id = -1;
      slot.mesh.visible = false;
      list.release(slot.index);
    }
  };

  const syncBound = (
    list: FreeList,
    slots: BoundSlot[],
    live: readonly { id: number }[],
    apply: (slot: BoundSlot, item: { id: number }) => void,
  ): void => {
    const ids = new Set(live.map((item) => item.id));
    for (const slot of slots) {
      if (slot.id >= 0 && !ids.has(slot.id)) {
        slot.id = -1;
        slot.mesh.visible = false;
        list.release(slot.index);
      }
    }
    for (const item of live) {
      let slot = slots.find((candidate) => candidate.id === item.id);
      if (!slot) {
        const index = list.acquire();
        if (index === null) continue;
        slot = slots[index];
        if (!slot) {
          list.release(index);
          continue;
        }
        slot.id = item.id;
      }
      apply(slot, item);
    }
  };

  const stepParticles = (step: number): void => {
    for (const family of Object.keys(pools) as Family[]) {
      const pool = pools[family];
      for (const slot of pool.items) {
        if (!slot.active) continue;
        slot.life -= step;
        if (slot.life <= 0) {
          slot.active = false;
          slot.sprite.visible = false;
          pool.list.release(slot.index);
          continue;
        }
        slot.vy -= slot.gravity * step;
        slot.sprite.position.x += slot.vx * step;
        slot.sprite.position.y += slot.vy * step;
        slot.sprite.position.z += slot.vz * step;
        if (slot.sprite.position.y < 0.02) {
          slot.sprite.position.y = 0.02;
          slot.vy = 0;
        }
        const scale = slot.base * (0.35 + 0.65 * (slot.life / slot.maxLife));
        slot.sprite.scale.set(scale * slot.wide, scale, scale * slot.wide);
      }
    }
  };

  const stepRings = (step: number): void => {
    for (const slot of rings) {
      if (!slot.active) continue;
      slot.life -= step;
      if (slot.life <= 0) {
        slot.active = false;
        slot.mesh.visible = false;
        ringList.release(slot.index);
        continue;
      }
      const progressed = 1 - slot.life / slot.maxLife;
      const radius = 0.35 + slot.grow * progressed;
      slot.mesh.scale.set(radius, 1, radius);
      slot.material.opacity = 0.85 * (1 - progressed);
    }
  };

  const readAnchor = (
    context: VfxContext,
    slot: 0 | 1,
    propId: string,
  ): { x: number; y: number; z: number } => {
    context.rigs[slot].getPropAnchorWorldPosition(propId, 'tip', scratch);
    return { x: scratch.x, y: scratch.y, z: scratch.z };
  };

  const readSocket = (context: VfxContext, slot: 0 | 1, socket: 'chest'): { x: number; y: number; z: number } => {
    context.rigs[slot].getSocketWorldPosition(socket, scratch);
    return { x: scratch.x, y: scratch.y, z: scratch.z };
  };

  let activeParticles = 0;
  const recount = (): void => {
    let count = placerCursor;
    for (const family of Object.keys(pools) as Family[]) {
      count += pools[family].list.activeCount;
    }
    count += ringList.activeCount + zoneList.activeCount + beamList.activeCount + dropList.activeCount;
    for (const pair of halos) {
      for (const mesh of pair) if (mesh.visible) count += 1;
    }
    activeParticles = count;
  };

  const api: VfxSystem = {
    root,
    get stats() {
      return { activeParticles, pooledObjects };
    },
    handleEvent(event, context) {
      if (disposed) return;
      for (const raw of burstsForEvent(event)) {
        const item = placeBurst(event, raw, context.state);
        if (isRingBurst(item.kind)) spawnRing(item);
        else spawnParticles(item);
      }
      recount();
    },
    update(context, dt) {
      if (disposed) return;
      const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
      clock += step;
      stepParticles(step);
      stepRings(step);
      hidePlacers();

      const zoneLive: GroundZoneState[] = [];
      const waterLive: ProjectileState[] = [];
      const oilLive: ProjectileState[] = [];
      for (const fighter of context.state.fighters) {
        for (const zone of fighter.zones) zoneLive.push(zone);
        for (const projectile of fighter.projectiles) {
          if (projectile.kind === 'oil_splash') oilLive.push(projectile);
          else waterLive.push(projectile);
        }
      }

      syncBound(zoneList, zones, zoneLive, (slot, item) => {
        const zone = item as GroundZoneState;
        const smoke = zone.kind === 'smoke_screen';
        slot.mesh.geometry = smoke ? smokeGeo : discGeo;
        slot.material.color.setHex(smoke ? 0x2b3036 : 0xff6410);
        slot.material.opacity = (smoke ? 0.34 : 0.72) + Math.sin(clock * 6 + zone.id) * 0.04;
        const radius = Math.max(zone.radius, 0.2);
        if (smoke) {
          slot.mesh.scale.set(radius * 0.92, 2.5, radius * 0.92);
          slot.mesh.position.set(zone.position.x, 1.25, zone.position.z);
          slot.mesh.quaternion.identity();
        } else {
          slot.mesh.scale.set(radius, 1, radius);
          slot.mesh.position.set(zone.position.x, 0.04, zone.position.z);
          slot.mesh.quaternion.identity();
        }
        slot.mesh.visible = true;
      });

      syncBound(beamList, beams, waterLive, (slot, item) => {
        const projectile = item as ProjectileState;
        const from = readAnchor(context, projectile.owner, 'water_nozzle');
        const radius = projectile.kind === 'water_dragon' ? 0.16 : 0.07;
        orientUnitCylinder(slot.mesh, from, projectile.position, radius);
        slot.material.opacity = projectile.kind === 'water_dragon' ? 0.7 : 0.5;
        if (slot.mesh.visible) {
          placeSprite(projectile.position.x, projectile.position.y, projectile.position.z, radius * 6);
        }
      });

      syncBound(dropList, drops, oilLive, (slot, item) => {
        const projectile = item as ProjectileState;
        slot.mesh.visible = true;
        slot.mesh.position.set(projectile.position.x, Math.max(projectile.position.y, 0.16), projectile.position.z);
        const scale = 0.7 + projectile.radius;
        slot.mesh.scale.setScalar(scale);
      });

      for (const slot of [0, 1] as const) {
        const fighter = context.state.fighters[slot];
        const adrenaline = fighter.statusEffects.some((status) => status.kind === 'adrenaline');
        const armor = fighter.statusEffects.some((status) => status.kind === 'super_armor');
        const rigRoot = context.rigs[slot].root;
        const halo = halos[slot];
        const adrenalineMesh = halo[0];
        const armorMesh = halo[1];
        if (adrenalineMesh) {
          adrenalineMesh.visible = adrenaline;
          const pulse = 0.72 + Math.sin(clock * 5 + slot) * 0.08;
          adrenalineMesh.position.set(rigRoot.position.x, 0.08, rigRoot.position.z);
          adrenalineMesh.scale.set(pulse, 1, pulse);
        }
        if (armorMesh) {
          armorMesh.visible = armor;
          armorMesh.position.set(rigRoot.position.x, 0.1, rigRoot.position.z);
          armorMesh.scale.set(0.85, 1, 0.85);
        }
        const paralyzed = fighter.statusEffects.some((status) => status.kind === 'paralysis');
        if (paralyzed) {
          const chest = readSocket(context, slot, 'chest');
          for (let i = 0; i < 5; i += 1) {
            const angle = clock * 9 + i * 1.3;
            placeSprite(
              chest.x + Math.cos(angle) * 0.22,
              chest.y + Math.sin(clock * 14 + i) * 0.28,
              chest.z + Math.sin(angle) * 0.22,
              0.16,
            );
          }
        }
      }

      if (step > 0) {
        emitClock += step;
        if (emitClock >= 0.05) {
          emitClock = 0;
          for (const slot of [0, 1] as const) {
            const fighter = context.state.fighters[slot];
            if (fighter.fighterId === 'worker' && fighter.action.state === 'skill_2' && fighter.action.phase !== 'none') {
              const tip = readAnchor(context, slot, 'impact_drill');
              spawnParticles({ kind: 'metal', ...tip, dx: 0, dy: 1, dz: 0 });
            }
            if (fighter.fighterId === 'chef' && fighter.action.state === 'ultimate') {
              const tip = readAnchor(context, slot, 'wok');
              spawnParticles({ kind: 'flame', x: tip.x, y: tip.y, z: tip.z, dx: 0, dy: 1, dz: 0 });
            }
            if (
              fighter.fighterId === 'surgeon' &&
              (fighter.action.state === 'skill_2' || fighter.action.state === 'ultimate') &&
              (fighter.action.phase === 'active' || fighter.action.phase === 'startup')
            ) {
              const tip = readAnchor(context, slot, 'aed_paddles');
              const other = slot === 0 ? 1 : 0;
              const chest = readSocket(context, other, 'chest');
              for (let i = 0; i < 4; i += 1) {
                const t = (i + 0.5) / 4;
                placeSprite(
                  tip.x + (chest.x - tip.x) * t,
                  tip.y + (chest.y - tip.y) * t,
                  tip.z + (chest.z - tip.z) * t + Math.sin(clock * 40 + i) * 0.08,
                  0.14,
                );
              }
            }
          }
        }
      }

      recount();
    },
    clear() {
      if (disposed) return;
      for (const family of Object.keys(pools) as Family[]) {
        const pool = pools[family];
        for (const slot of pool.items) {
          slot.active = false;
          slot.sprite.visible = false;
        }
        pool.list.reset();
      }
      for (const slot of rings) {
        slot.active = false;
        slot.mesh.visible = false;
      }
      ringList.reset();
      releaseBound(zoneList, zones);
      releaseBound(beamList, beams);
      releaseBound(dropList, drops);
      zoneList.reset();
      beamList.reset();
      dropList.reset();
      hidePlacers();
      for (const pair of halos) for (const mesh of pair) mesh.visible = false;
      activeParticles = 0;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      api.clear();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const texture of textures) texture.dispose();
      root.removeFromParent();
      root.clear();
    },
  };

  return api;
};
