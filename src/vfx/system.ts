/**
 * 物件池格鬥特效。幾何與材質在建立時一次配好，戰鬥中不 new、不加即時光。
 * 圓柱光束沿幾何 +Y 對準方向（不用 lookAt，lookAt 會把 +Z 指向目標）。
 */

import {
  AdditiveBlending,
  CircleGeometry,
  ClampToEdgeWrapping,
  Color,
  CylinderGeometry,
  DataTexture,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  LinearFilter,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  Object3D,
  PlaneGeometry,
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
import type { DeepReadonly, FighterSlot, GroundZoneState, ProjectileKind, ProjectileState, Vec3 } from '../types/combat';
import { eventInFocus, isAlive } from '../render/crowd';
import { createFreeList, type FreeList } from './pool';
import { emitBurstsForEvent, fillBurst, isRingBurst, particleCount, type Burst, type BurstKind } from './recipes';

const UP = new Vector3(0, 1, 0);
const AIM = new Vector3();
type Zone = DeepReadonly<GroundZoneState<FighterSlot>>;
type Projectile = DeepReadonly<ProjectileState<FighterSlot>>;

const ACTIVE_LIMIT = { low: 80, medium: 120, high: 160 } as const;
const RING_COLORS: Partial<Record<BurstKind, number>> = {
  guard_ring: 0xb9e7ff, break_ring: 0xff5a2a, armor_ring: 0xffd56a,
  wakeup_ring: 0xf4f7ff, shock_ring: 0xffe2b0, shield_ring: 0xd6e4ff, cryo_ring: 0xb7f6ff,
};
/** 與核心 arc_coil 相同：elapsed ≥ 20 且每 45 幀一脈衝。 */
const ARC_PULSE_START = 20;
const ARC_PULSE_PERIOD = 45;
/** 渲染幀可能一次補上數個模擬幀，閃光留幾幀才不會只在整除幀看得到。 */
const ARC_FLASH_FRAMES = 6;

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
  shield: number;
  wrench: number;
  arc: number;
  wind: number;
  fist: number;
  steam: number;
  wood: number;
  cryo: number;
  rings: number;
  zones: number;
  beams: number;
  drops: number;
  placers: number;
}

function capacitiesFor(quality: QualityTier): Capacities {
  if (quality === 'low') {
    return {
      spark: 24,
      dust: 16,
      flame: 16,
      water: 16,
      shock: 12,
      metal: 12,
      shield: 10,
      wrench: 8,
      arc: 10,
      wind: 8,
      fist: 8,
      steam: 10,
      wood: 10,
      cryo: 10,
      rings: 8,
      zones: 12,
      beams: 10,
      drops: 6,
      placers: 22,
    };
  }
  if (quality === 'high') {
    return {
      spark: 48,
      dust: 28,
      flame: 28,
      water: 24,
      shock: 20,
      metal: 20,
      shield: 18,
      wrench: 16,
      arc: 18,
      wind: 16,
      fist: 16,
      steam: 18,
      wood: 18,
      cryo: 18,
      rings: 14,
      zones: 12,
      beams: 10,
      drops: 8,
      placers: 32,
    };
  }
  return {
    spark: 36,
    dust: 22,
    flame: 22,
    water: 20,
    shock: 16,
    metal: 16,
    shield: 14,
    wrench: 12,
    arc: 14,
    wind: 12,
    fist: 12,
    steam: 14,
    wood: 14,
    cryo: 14,
    rings: 10,
    zones: 12,
    beams: 10,
    drops: 8,
    placers: 26,
  };
}

type Family =
  | 'spark'
  | 'dust'
  | 'flame'
  | 'water'
  | 'shock'
  | 'metal'
  | 'shield'
  | 'wrench'
  | 'arc'
  | 'wind'
  | 'fist'
  | 'steam'
  | 'wood'
  | 'cryo';

const FAMILIES: readonly Family[] = [
  'spark',
  'dust',
  'flame',
  'water',
  'shock',
  'metal',
  'shield',
  'wrench',
  'arc',
  'wind',
  'fist',
  'steam',
  'wood',
  'cryo',
];

function familyOf(kind: BurstKind): Family {
  if (kind === 'dust' || kind === 'dust_heavy' || kind === 'dash' || kind === 'afterimage') return 'dust';
  if (kind === 'flame') return 'flame';
  if (kind === 'water') return 'water';
  if (kind === 'shock') return 'shock';
  if (kind === 'metal') return 'metal';
  if (kind === 'shield') return 'shield';
  if (kind === 'wrench') return 'wrench';
  if (kind === 'arc') return 'arc';
  if (kind === 'wind') return 'wind';
  if (kind === 'fist') return 'fist';
  if (kind === 'steam') return 'steam';
  if (kind === 'wood') return 'wood';
  if (kind === 'cryo') return 'cryo';
  return 'spark';
}

function projectileBody(kind: ProjectileKind): 'beam' | 'drop' {
  switch (kind) {
    case 'water_jet':
    case 'water_dragon':
    case 'arc_bolt':
    case 'steam_blast':
    case 'cryo_beam':
      return 'beam';
    case 'oil_splash':
    case 'flashbang':
    case 'cryo_flask':
      return 'drop';
  }
}

interface Particle {
  index: number;
  sprite: Sprite;
  active: boolean;
  focused: boolean;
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
  focused: boolean;
  life: number;
  maxLife: number;
  grow: number;
}

interface BoundSlot {
  index: number;
  id: number;
  mesh: Mesh;
  material: MeshBasicMaterial;
  /** 電弧線圈上一次已演出的脈衝 elapsed，避免同一幀重複噴粒子。 */
  pulseElapsed: number;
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

/** Screen-facing instanced quads use the same size and texture as the pooled sprites. */
function createParticleBatch(
  geometry: PlaneGeometry, map: DataTexture, blending: typeof AdditiveBlending | typeof NormalBlending,
  opacity: number, capacity: number,
) {
  const material = new MeshBasicMaterial({ map, transparent: true, opacity, depthWrite: false, blending });
  material.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
      vec4 mvPosition = modelViewMatrix * instanceMatrix[3];
      vec2 spriteSize = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
      mvPosition.xy += transformed.xy * spriteSize;
      gl_Position = projectionMatrix * mvPosition;
    `);
  };
  const mesh = new InstancedMesh(geometry, material, capacity);
  mesh.instanceMatrix.setUsage(DynamicDrawUsage);
  mesh.setColorAt(0, new Color());
  mesh.instanceColor!.setUsage(DynamicDrawUsage);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.renderOrder = 3;
  mesh.name = 'crowd-particle-batch';
  return mesh;
}

const HALO_COUNT = 4;

export const createVfxSystem: CreateVfxSystem = (options) => {
  const caps = capacitiesFor(options.quality);
  const profile = options.crowd;
  const multiplayer = profile !== undefined && profile.tier !== 'duel';
  const limit = multiplayer ? ACTIVE_LIMIT[options.quality] : Infinity;
  const emissionScale = multiplayer ? profile.vfxEmissionScale : 1;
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
    shield: 0xd6e4ff,
    wrench: 0xd5dde6,
    arc: 0x66f0ff,
    wind: 0xc8ffe0,
    fist: 0xfff4e0,
    steam: 0xf4f7fb,
    wood: 0xc4864a,
    cryo: 0xb7f4ff,
  };
  const pools = {} as Record<Family, { list: FreeList; items: Particle[]; batch: InstancedMesh<PlaneGeometry, MeshBasicMaterial> | null }>;
  const batchPlane = multiplayer ? new PlaneGeometry(1, 1) : null;
  const batchMatrix = new Matrix4();
  const particleBatches: InstancedMesh<PlaneGeometry, MeshBasicMaterial>[] = [];
  const additiveBatch = batchPlane ? createParticleBatch(batchPlane, softDisc, AdditiveBlending, 0.9, limit) : null;
  if (batchPlane) geometries.push(batchPlane);
  if (additiveBatch) particleBatches.push(additiveBatch);
  for (const family of FAMILIES) {
    const blending = family === 'dust' || family === 'wood' ? NormalBlending : AdditiveBlending;
    const material = new SpriteMaterial({
      map: softDisc,
      color: familyColor[family],
      transparent: true,
      opacity: family === 'dust' || family === 'wood' ? 0.55 : 0.9,
      depthWrite: false,
      blending,
    });
    materials.push(material);
    const items: Particle[] = [];
    const capacity = caps[family];
    // Additive colors can share one draw. Keep normal-blended dust and wood
    // separate to retain their independent ordering and opacity.
    const normalBatch = batchPlane && blending === NormalBlending
      ? createParticleBatch(batchPlane, softDisc, blending, material.opacity, capacity)
      : null;
    if (normalBatch) particleBatches.push(normalBatch);
    const batch = normalBatch ?? additiveBatch;
    for (let index = 0; index < capacity; index += 1) {
      const sprite = new Sprite(material);
      sprite.visible = false;
      sprite.frustumCulled = false;
      sprite.renderOrder = 3;
      if (batch) sprite.layers.disableAll();
      root.add(sprite);
      items.push({
        index,
        sprite,
        active: false,
        focused: false,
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
    pools[family] = { list: createFreeList(capacity), items, batch };
  }
  for (const batch of particleBatches) {
    root.add(batch);
    materials.push(batch.material);
  }

  const ringList = createFreeList(caps.rings);
  const rings: RingSlot[] = [];
  const ringColors = [0xb9e7ff, 0xff5a2a, 0xffd56a, 0xf4f7ff, 0xffe2b0, 0xd6e4ff, 0xb7f6ff];
  for (let index = 0; index < caps.rings; index += 1) {
    const material = makeMaterial(ringColors[index % ringColors.length] ?? 0xffffff, AdditiveBlending, 0.8);
    materials.push(material);
    const mesh = new Mesh(ringGeo, material);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    root.add(mesh);
    rings.push({ index, mesh, material, active: false, focused: false, life: 0, maxLife: 0.35, grow: 4 });
  }

  const zoneList = createFreeList(caps.zones);
  const zones: BoundSlot[] = [];
  for (let index = 0; index < caps.zones; index += 1) {
    const material = makeMaterial(0xff6410, NormalBlending, 0.7);
    material.side = DoubleSide;
    // Both faces use the same flat color and opacity, with no depth writes.
    // Low-quality crowd zones can draw both faces together instead of twice.
    material.forceSinglePass = multiplayer && options.quality === 'low';
    materials.push(material);
    const mesh = new Mesh(discGeo, material);
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 1;
    root.add(mesh);
    zones.push({ index, id: -1, mesh, material, pulseElapsed: -1 });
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
    beams.push({ index, id: -1, mesh, material, pulseElapsed: -1 });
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
    drops.push({ index, id: -1, mesh, material, pulseElapsed: -1 });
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
  const chillMat = makeMaterial(0x9aefff, AdditiveBlending, 0.72);
  const fortifyMat = makeMaterial(0x8eb4ff, AdditiveBlending, 0.78);
  materials.push(adrenalineMat, armorMat, chillMat, fortifyMat);
  const haloMaterials = [adrenalineMat, armorMat, chillMat, fortifyMat];
  const halos: Mesh[] = [];
  for (let i = 0; i < HALO_COUNT * 2; i += 1) {
    const mesh = new Mesh(ringGeo, haloMaterials[i % HALO_COUNT]!);
    mesh.visible = false;
    mesh.renderOrder = 2;
    root.add(mesh);
    halos.push(mesh);
  }
  const orderedSlots: FighterSlot[] = [];
  const auraScales = [0.72, 0.85, 0.74, 1.08];
  const auraHeights = [0.08, 0.1, 0.09, 0.12];

  const scratch = new Vector3();
  const beamFrom = { x: 0, y: 0, z: 0 };
  const burstScratch: Burst = { kind: 'metal', x: 0, y: 0, z: 0, dx: 0, dy: 1, dz: 0 };
  const zoneLive: Zone[] = [];
  const beamLive: Projectile[] = [];
  const dropLive: Projectile[] = [];
  let clock = 0;
  let emitClock = 0;
  let emitNonFocus = false;
  let placerCursor = 0;
  let disposed = false;
  let haloCursor = 0;
  let particleCountActive = 0;
  let focused = true;
  const stats = {
    activeParticles: 0, pooledObjects: root.children.length - particleBatches.length,
    activeZones: 0, activeBeams: 0, cappedEmissions: 0,
  };

  function syncParticleBatches(): void {
    for (const batch of particleBatches) batch.count = 0;
    for (const family of FAMILIES) {
      const { items, batch } = pools[family];
      if (!batch) continue;
      for (const { active, sprite } of items) {
        if (!active) continue;
        batchMatrix.makeScale(sprite.scale.x, sprite.scale.y, 1).setPosition(sprite.position);
        batch.setMatrixAt(batch.count, batchMatrix);
        batch.setColorAt(batch.count++, sprite.material.color);
      }
    }
    for (const batch of particleBatches) {
      if (batch.count === 0) continue;
      batch.instanceMatrix.needsUpdate = true;
      batch.instanceColor!.needsUpdate = true;
    }
  }

  function totalActive(): number {
    return particleCountActive + ringList.activeCount + zoneList.activeCount + beamList.activeCount +
      dropList.activeCount + haloCursor + placerCursor;
  }

  function releaseParticle(family: Family, item: Particle): void {
    item.active = false;
    item.sprite.visible = false;
    pools[family].list.release(item.index);
    particleCountActive -= 1;
  }

  function lowerPriority(item: Particle | RingSlot, previous: Particle | RingSlot | undefined): boolean {
    if (!previous) return true;
    if (multiplayer && item.focused !== previous.focused) return !item.focused;
    return item.life < previous.life;
  }

  function evictTransient(): boolean {
    let victim: Particle | RingSlot | undefined;
    let family: Family | undefined;
    for (const key of FAMILIES) {
      for (const item of pools[key].items) {
        if (!item.active || !lowerPriority(item, victim)) continue;
        victim = item;
        family = key;
      }
    }
    for (const ring of rings) {
      if (!ring.active || !lowerPriority(ring, victim)) continue;
      victim = ring;
      family = undefined;
    }
    if (!victim) return false;
    if (family) releaseParticle(family, victim as Particle);
    else {
      (victim as RingSlot).mesh.visible = false;
      victim.active = false;
      ringList.release(victim.index);
    }
    return true;
  }

  const hidePlacers = (): void => {
    placerCursor = 0;
    for (const sprite of placers) sprite.visible = false;
  };

  const placeSprite = (x: number, y: number, z: number, size: number): void => {
    const sprite = placers[placerCursor];
    if (!sprite || totalActive() >= limit) return;
    placerCursor += 1;
    sprite.visible = true;
    sprite.position.set(x, y, z);
    sprite.scale.set(size, size, size);
  };

  const takeParticle = (family: Family): Particle | null => {
    const pool = pools[family];
    if (totalActive() >= limit && !focused) return null;
    if (pool.list.activeCount < pool.list.capacity) {
      if (totalActive() >= limit && !evictTransient()) return null;
      const index = pool.list.acquire();
      if (index === null) return null;
      particleCountActive += 1;
      return pool.items[index]!;
    }
    let victim: Particle | undefined;
    for (const item of pool.items) {
      if (!item.active || (multiplayer && !focused && item.focused)) continue;
      if (lowerPriority(item, victim)) victim = item;
    }
    return victim ?? null;
  };

  const spawnParticles = (item: Burst): void => {
    const count = Math.max(1, Math.round(particleCount(item.kind) * emissionScale));
    const family = familyOf(item.kind);
    const ghost = item.kind === 'afterimage';
    const dash = item.kind === 'dash';
    const dust = item.kind === 'dust' || item.kind === 'dust_heavy';
    const spark = item.kind.startsWith('spark');
    const wind = item.kind === 'wind';
    const steam = item.kind === 'steam' || item.kind === 'cryo';
    const chips = item.kind === 'wood';
    const arc = item.kind === 'arc';
    const fist = item.kind === 'fist';
    for (let i = 0; i < count; i += 1) {
      const slot = takeParticle(family);
      if (!slot) {
        if (totalActive() >= limit) stats.cappedEmissions += 1;
        return;
      }
      const spread = (i / Math.max(count, 1)) * Math.PI * 2;
      const speed = ghost ? 0.6 : dash ? 4.2 : spark || fist ? 3.1 : arc ? 4.6 : wind ? 3.4 : 1.7;
      slot.active = true;
      slot.focused = focused;
      slot.maxLife = ghost ? 0.42 : item.kind === 'dust_heavy' || chips ? 0.55 : dash ? 0.22 : fist ? 0.18 : steam ? 0.48 : 0.34;
      slot.life = slot.maxLife;
      slot.wide = ghost || wind ? 0.42 : 1;
      slot.vx = item.dx * speed + (ghost ? 0 : Math.cos(spread) * 1.05);
      slot.vz = item.dz * speed + (ghost ? 0 : Math.sin(spread) * 1.05);
      slot.vy = ghost ? 0.2 : steam ? 1.4 : 0.7 + (i % 4) * 0.32 + item.dy * 0.5;
      slot.gravity = ghost || dash || wind ? 0.15 : steam ? -0.55 : chips ? 8 : dust ? 1.5 : arc ? 2 : 7;
      slot.base = ghost ? 1.05 : dust || chips ? 0.62 : dash || wind ? 0.28 : steam ? 0.5 : fist ? 0.36 : 0.2;
      slot.sprite.visible = true;
      slot.sprite.position.set(
        item.x - item.dx * (ghost ? 0.42 * i : 0),
        ghost ? Math.max(item.y, 0.9) : item.y,
        item.z - item.dz * (ghost ? 0.42 * i : 0),
      );
      slot.sprite.scale.set(slot.base * slot.wide, slot.base, slot.base * slot.wide);
    }
  };

  const emitAt = (kind: BurstKind, x: number, y: number, z: number): void => {
    burstScratch.kind = kind;
    burstScratch.x = x;
    burstScratch.y = y;
    burstScratch.z = z;
    burstScratch.dx = 0;
    burstScratch.dy = 1;
    burstScratch.dz = 0;
    spawnParticles(burstScratch);
  };

  const spawnRing = (item: Burst): void => {
    if (totalActive() >= limit) {
      if (!focused || !evictTransient()) {
        stats.cappedEmissions += 1;
        return;
      }
    }
    const index = ringList.acquire();
    let slot: RingSlot | undefined;
    if (index === null) {
      for (const candidate of rings) {
        if (!candidate.active || (multiplayer && !focused && candidate.focused)) continue;
        if (lowerPriority(candidate, slot)) slot = candidate;
      }
    } else slot = rings[index];
    if (!slot) return;
    slot.active = true;
    slot.focused = focused;
    slot.maxLife = item.kind === 'break_ring' || item.kind === 'shock_ring' || item.kind === 'shield_ring' ? 0.42 : 0.28;
    slot.life = slot.maxLife;
    slot.grow = item.kind === 'shock_ring' ? 6.5 : item.kind === 'shield_ring' ? 5.4 : 4.2;
    slot.material.color.setHex(RING_COLORS[item.kind] ?? 0xffffff);
    slot.material.opacity = 0.85;
    slot.mesh.visible = true;
    slot.mesh.position.set(item.x, 0.06, item.z);
    slot.mesh.scale.set(0.35, 1, 0.35);
  };

  const releaseBound = (list: FreeList, slots: BoundSlot[]): void => {
    for (const slot of slots) {
      if (slot.id < 0) continue;
      slot.id = -1;
      slot.pulseElapsed = -1;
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
    for (const slot of slots) {
      if (slot.id < 0) continue;
      let stillLive = false;
      for (const item of live) {
        if (item.id !== slot.id) continue;
        stillLive = true;
        break;
      }
      if (!stillLive) {
        slot.id = -1;
        slot.pulseElapsed = -1;
        slot.mesh.visible = false;
        list.release(slot.index);
      }
    }
    for (let i = 0; i < live.length; i += 1) {
      const item = live[i]!;
      let slot: BoundSlot | undefined;
      for (let s = 0; s < slots.length; s += 1) {
        if (slots[s]!.id === item.id) {
          slot = slots[s];
          break;
        }
      }
      if (!slot) {
        const index = list.acquire();
        if (index === null) continue;
        slot = slots[index];
        if (!slot) {
          list.release(index);
          continue;
        }
        slot.id = item.id;
        slot.pulseElapsed = -1;
      }
      apply(slot, item);
    }
  };

  const stepParticles = (step: number): void => {
    for (const family of FAMILIES) {
      const pool = pools[family];
      for (const slot of pool.items) {
        if (!slot.active) continue;
        slot.life -= step;
        if (slot.life <= 0) {
          releaseParticle(family, slot);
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

  const paintZone = (slot: BoundSlot, zone: Zone): void => {
    const radius = Math.max(zone.radius, 0.2);
    const pulse = Math.sin(clock * 6 + zone.id) * 0.04;
    const kind = zone.kind;
    if (kind === 'smoke_screen' || kind === 'steam_cloud') {
      const steam = kind === 'steam_cloud';
      slot.mesh.geometry = smokeGeo;
      slot.material.color.setHex(steam ? 0xd5dde3 : 0x2b3036);
      slot.material.opacity = (steam ? 0.4 : 0.34) + pulse;
      const height = steam ? 2.15 : 2.5;
      slot.mesh.scale.set(radius * (steam ? 0.96 : 0.92), height, radius * (steam ? 0.96 : 0.92));
      slot.mesh.position.set(zone.position.x, height * 0.5, zone.position.z);
    } else if (kind === 'cryo_field') {
      slot.mesh.geometry = smokeGeo;
      slot.material.color.setHex(0xc6f7ff);
      slot.material.opacity = 0.32 + pulse;
      slot.mesh.scale.set(radius, 0.42, radius);
      slot.mesh.position.set(zone.position.x, 0.21, zone.position.z);
    } else if (kind === 'arc_coil') {
      const elapsed = zone.totalFrames - zone.remainingFrames;
      const since = elapsed - ARC_PULSE_START;
      const index = since < 0 ? -1 : Math.floor(since / ARC_PULSE_PERIOD);
      const flashing = index >= 0 && since % ARC_PULSE_PERIOD < ARC_FLASH_FRAMES;
      slot.mesh.geometry = ringGeo;
      slot.material.color.setHex(flashing ? 0xf4fdff : 0x5ee7ff);
      slot.material.opacity = flashing ? 0.95 : 0.62 + Math.sin(clock * 18 + zone.id) * 0.12;
      slot.mesh.scale.set(radius, 1, radius);
      slot.mesh.position.set(zone.position.x, 0.07, zone.position.z);
      // pulseElapsed 存脈衝序號。渲染少跑了整除幀時，序號仍增加，補噴一次。
      if (index > slot.pulseElapsed) {
        slot.pulseElapsed = index;
        focused = frameContext?.focusSlots?.includes(zone.owner) ?? true;
        emitAt('arc', zone.position.x, 0.35, zone.position.z);
      }
    } else if (kind === 'oil_slick') {
      slot.mesh.geometry = discGeo;
      slot.material.color.setHex(0x3a2e22);
      slot.material.opacity = 0.82 + pulse;
      slot.mesh.scale.set(radius, 1, radius);
      slot.mesh.position.set(zone.position.x, 0.025, zone.position.z);
    } else {
      slot.mesh.geometry = discGeo;
      slot.material.color.setHex(0xff6410);
      slot.material.opacity = 0.72 + pulse;
      slot.mesh.scale.set(radius, 1, radius);
      slot.mesh.position.set(zone.position.x, 0.04, zone.position.z);
    }
    slot.mesh.quaternion.identity();
    slot.mesh.visible = true;
  };

  const paintBeam = (context: VfxContext, slot: BoundSlot, projectile: Projectile): void => {
    let color = 0x9fdfff;
    let radius = 0.07;
    let opacity = 0.5;
    let prop = 'water_nozzle';
    switch (projectile.kind) {
      case 'water_dragon':
        radius = 0.16;
        opacity = 0.7;
        break;
      case 'arc_bolt':
        color = 0x7ef6ff;
        radius = 0.045;
        opacity = 0.85;
        prop = 'arc_emitter';
        break;
      case 'steam_blast':
        color = 0xf4f1ea;
        radius = 0.22;
        opacity = 0.42;
        prop = 'steam_pitcher';
        break;
      case 'cryo_beam':
        color = 0xd7fbff;
        radius = 0.08;
        opacity = 0.7;
        prop = 'cryo_sprayer';
        break;
      default:
        break;
    }
    context.rigs[projectile.owner]!.getPropAnchorWorldPosition(prop, 'tip', scratch);
    beamFrom.x = scratch.x;
    beamFrom.y = scratch.y;
    beamFrom.z = scratch.z;
    orientUnitCylinder(slot.mesh, beamFrom, projectile.position, radius);
    slot.material.color.setHex(color);
    slot.material.opacity = opacity;
    if (slot.mesh.visible) {
      placeSprite(projectile.position.x, projectile.position.y, projectile.position.z, radius * 6);
    }
  };

  const paintDrop = (slot: BoundSlot, projectile: Projectile): void => {
    let color = 0xff8a2a;
    let scale = 0.7 + projectile.radius;
    if (projectile.kind === 'flashbang') {
      color = 0xf4f8ff;
      scale = 0.55 + Math.sin(clock * 24 + projectile.id) * 0.08;
    } else if (projectile.kind === 'cryo_flask') {
      color = 0xb7e8ff;
      scale = 0.62 + projectile.radius * 0.35;
    }
    slot.material.color.setHex(color);
    slot.mesh.visible = true;
    slot.mesh.position.set(projectile.position.x, Math.max(projectile.position.y, 0.16), projectile.position.z);
    slot.mesh.scale.setScalar(scale);
  };

  let frameContext: VfxContext | null = null;
  const applyZone = (slot: BoundSlot, item: { id: number }): void => {
    paintZone(slot, item as Zone);
  };
  const applyBeam = (slot: BoundSlot, item: { id: number }): void => {
    if (frameContext) paintBeam(frameContext, slot, item as Projectile);
  };
  const applyDrop = (slot: BoundSlot, item: { id: number }): void => {
    paintDrop(slot, item as Projectile);
  };

  const recount = (): void => {
    stats.activeParticles = totalActive();
    stats.activeZones = zoneList.activeCount;
    stats.activeBeams = beamList.activeCount;
  };

  let eventOrigin: Vec3 | undefined;
  const emitEventBurst = (kind: BurstKind, position: Vec3, direction?: Vec3): void => {
    const item = fillBurst(burstScratch, kind, position, direction);
    if (eventOrigin) {
      item.x += eventOrigin.x;
      item.y += eventOrigin.y;
      item.z += eventOrigin.z;
    }
    if (isRingBurst(kind)) spawnRing(item);
    else spawnParticles(item);
  };

  const emitProp = (context: VfxContext, slot: FighterSlot, propId: string, kind: BurstKind): void => {
    context.rigs[slot]!.getPropAnchorWorldPosition(propId, 'tip', scratch);
    emitAt(kind, scratch.x, scratch.y, scratch.z);
  };

  const emitSocket = (context: VfxContext, slot: FighterSlot, socket: 'chest' | 'foot_r' | 'hand_l', kind: BurstKind): void => {
    context.rigs[slot]!.getSocketWorldPosition(socket, scratch);
    emitAt(kind, scratch.x, scratch.y, scratch.z);
  };

  const api: VfxSystem = {
    root,
    stats,
    handleEvent(event, context) {
      if (disposed) return;
      focused = !multiplayer || eventInFocus(event, context.focusSlots);
      eventOrigin = event.type === 'status_applied' || event.type === 'ultimate_start' || event.type === 'wakeup'
        ? context.state.fighters[event.slot]?.position
        : undefined;
      emitBurstsForEvent(event, emitEventBurst);
      eventOrigin = undefined;
      recount();
    },
    update(context, dt) {
      if (disposed) return;
      frameContext = context;
      const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.1) : 0;
      clock += step;
      stepParticles(step);
      stepRings(step);
      hidePlacers();

      for (const mesh of halos) mesh.visible = false;
      haloCursor = 0;
      orderedSlots.length = 0;
      if (multiplayer && context.focusSlots) {
        for (const slot of context.focusSlots) if (context.rigs[slot]) orderedSlots.push(slot);
      }
      for (let i = 0; i < context.rigs.length; i += 1) {
        const slot = i as FighterSlot;
        if (!orderedSlots.includes(slot)) orderedSlots.push(slot);
      }

      zoneLive.length = 0;
      beamLive.length = 0;
      dropLive.length = 0;
      for (const slot of orderedSlots) {
        const fighter = context.state.fighters[slot]!;
        for (const zone of fighter.zones) {
          if (zoneLive.length >= caps.zones && multiplayer) break;
          zoneLive.push(zone);
        }
        for (const projectile of fighter.projectiles) {
          if (projectileBody(projectile.kind) === 'beam') {
            if (beamLive.length < caps.beams || !multiplayer) beamLive.push(projectile);
          } else if (dropLive.length < caps.drops || !multiplayer) dropLive.push(projectile);
        }
      }

      syncBound(zoneList, zones, zoneLive, applyZone);
      syncBound(beamList, beams, beamLive, applyBeam);
      syncBound(dropList, drops, dropLive, applyDrop);
      while (totalActive() > limit && evictTransient()) { /* 持續效果優先於瞬間粒子 */ }

      for (const slot of orderedSlots) {
        const fighter = context.state.fighters[slot]!;
        const rig = context.rigs[slot]!;
        if (!rig.root.visible || (multiplayer && fighter.eliminated)) continue;
        let aura = 0;
        let paralyzed = false;
        for (const effect of fighter.statusEffects) {
          if (effect.kind === 'adrenaline') aura |= 1;
          else if (effect.kind === 'super_armor') aura |= 2;
          else if (effect.kind === 'chill_slow') aura |= 4;
          else if (effect.kind === 'fortify') aura |= 8;
          else if (effect.kind === 'paralysis') paralyzed = true;
        }
        for (let kind = 0; kind < HALO_COUNT && haloCursor < halos.length; kind += 1) {
          if (!(aura & (1 << kind))) continue;
          if (totalActive() >= limit && !evictTransient()) break;
          const halo = halos[haloCursor++]!;
          halo.material = haloMaterials[kind]!;
          halo.visible = true;
          const pulse = kind === 0 ? Math.sin(clock * 5 + slot) * 0.08 : kind === 2 ? Math.sin(clock * 3.2 + slot) * 0.1 : 0;
          const scale = auraScales[kind]! + pulse;
          halo.position.set(rig.root.position.x, auraHeights[kind]!, rig.root.position.z);
          halo.scale.set(scale, 1, scale);
        }
        if (paralyzed) {
          rig.getSocketWorldPosition('chest', scratch);
          const sparks = Math.max(1, Math.round(5 * emissionScale));
          for (let i = 0; i < sparks; i += 1) {
            const angle = clock * 9 + i * 1.3;
            placeSprite(scratch.x + Math.cos(angle) * 0.22, scratch.y + Math.sin(clock * 14 + i) * 0.28, scratch.z + Math.sin(angle) * 0.22, 0.16);
          }
        }
      }

      if (step > 0) {
        emitClock += step;
        if (emitClock >= 0.05) {
          emitClock = 0;
          emitNonFocus = !emitNonFocus;
          for (const slot of orderedSlots) {
            focused = !multiplayer || (context.focusSlots?.includes(slot) ?? true);
            if (!focused && !emitNonFocus) continue;
            const fighter = context.state.fighters[slot]!;
            if (multiplayer && (fighter.eliminated || !context.rigs[slot]!.root.visible)) continue;
            const id = fighter.fighterId;
            const state = fighter.action.state;
            const phase = fighter.action.phase;
            const live = phase === 'active' || phase === 'startup';
            if (id === 'worker' && state === 'skill_2' && phase !== 'none') emitProp(context, slot, 'impact_drill', 'metal');
            if (id === 'chef' && state === 'ultimate') emitProp(context, slot, 'wok', 'flame');
            const other = multiplayer ? fighter.targetSlot : slot === 0 ? 1 : 0;
            if (id === 'surgeon' && (state === 'skill_2' || state === 'ultimate') && live &&
              isAlive(context.state.fighters, other)) {
              context.rigs[slot]!.getPropAnchorWorldPosition('aed_paddles', 'tip', scratch);
              const tipX = scratch.x;
              const tipY = scratch.y;
              const tipZ = scratch.z;
              context.rigs[other]!.getSocketWorldPosition('chest', scratch);
              const chestX = scratch.x;
              const chestY = scratch.y;
              const chestZ = scratch.z;
              const sparks = Math.max(1, Math.round(4 * emissionScale));
              for (let i = 0; i < sparks; i += 1) {
                const t = (i + 0.5) / sparks;
                placeSprite(
                  tipX + (chestX - tipX) * t,
                  tipY + (chestY - tipY) * t,
                  tipZ + (chestZ - tipZ) * t + Math.sin(clock * 40 + i) * 0.08,
                  0.14,
                );
              }
            }
            if (id === 'police' && live && (state === 'heavy' || state === 'skill_1' || state === 'skill_3' || state === 'ultimate')) {
              emitProp(context, slot, 'riot_shield', 'shield');
            }
            if (id === 'mechanic' && live && (state === 'heavy' || state === 'skill_3' || state === 'ultimate')) {
              emitProp(context, slot, 'torque_wrench', 'wrench');
            }
            if (id === 'mechanic' && live && state === 'skill_1') emitProp(context, slot, 'air_impact_gun', 'wrench');
            if (id === 'electrician' && live && (state === 'skill_1' || state === 'skill_2' || state === 'ultimate')) {
              emitProp(context, slot, 'arc_emitter', 'arc');
            }
            if (id === 'courier' && live && (state === 'skill_1' || state === 'ultimate')) emitProp(context, slot, 'chain_lock', 'wind');
            if (id === 'courier' && live && (state === 'heavy' || state === 'skill_3')) emitSocket(context, slot, 'foot_r', 'wind');
            if (id === 'boxer' && live && (state === 'heavy' || state === 'skill_2' || state === 'ultimate')) {
              emitProp(context, slot, 'boxing_glove_r', 'fist');
            }
            if (id === 'barista' && live && (state === 'skill_1' || state === 'skill_3' || state === 'ultimate')) {
              emitProp(context, slot, 'steam_pitcher', 'steam');
            }
            if (id === 'lumberjack' && live && state === 'skill_1') emitProp(context, slot, 'chainsaw', 'wood');
            if (id === 'lumberjack' && live && (state === 'heavy' || state === 'skill_2' || state === 'ultimate')) {
              emitProp(context, slot, 'double_axe', 'wood');
            }
            if (id === 'scientist' && live && (state === 'light_2' || state === 'skill_2' || state === 'ultimate')) {
              emitProp(context, slot, 'cryo_sprayer', 'cryo');
            }
          }
        }
      }

      frameContext = null;
      if (multiplayer) syncParticleBatches();
      recount();
    },
    clear() {
      if (disposed) return;
      for (const family of FAMILIES) {
        const pool = pools[family];
        for (const slot of pool.items) {
          slot.active = false;
          slot.sprite.visible = false;
        }
        pool.list.reset();
      }
      for (const batch of particleBatches) batch.count = 0;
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
      for (const mesh of halos) mesh.visible = false;
      haloCursor = particleCountActive = stats.cappedEmissions = 0;
      emitClock = 0;
      emitNonFocus = false;
      recount();
    },
    dispose() {
      if (disposed) return;
      api.clear();
      disposed = true;
      for (const batch of particleBatches) batch.dispose();
      for (const geometry of geometries) geometry.dispose();
      for (const material of materials) material.dispose();
      for (const texture of textures) texture.dispose();
      root.removeFromParent();
      root.clear();
    },
  };

  return api;
};
