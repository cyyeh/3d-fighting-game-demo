/**
 * 戰鬥事件 → 一次性特效。地面區域與投射物本體由 VfxSystem 依狀態對帳，不在這裡生成。
 * 12 職業各有主題粒子；新區域／投射物／狀態只在生成或結束當下補一發。
 */

import type { CombatEvent, GroundZoneKind, ProjectileKind, Vec3 } from '../types/combat';

export type BurstKind =
  | 'spark_light'
  | 'spark_heavy'
  | 'spark_ultimate'
  | 'dust'
  | 'dust_heavy'
  | 'dash'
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
  | 'cryo'
  | 'afterimage'
  | 'guard_ring'
  | 'break_ring'
  | 'armor_ring'
  | 'wakeup_ring'
  | 'shock_ring'
  | 'shield_ring'
  | 'cryo_ring';

export interface Burst {
  kind: BurstKind;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
}

const RING_KINDS = new Set<BurstKind>([
  'guard_ring',
  'break_ring',
  'armor_ring',
  'wakeup_ring',
  'shock_ring',
  'shield_ring',
  'cryo_ring',
]);

const SIGNATURE_SLOTS = new Set(['heavy', 'skill_1', 'skill_2', 'skill_3', 'ultimate']);

export function isRingBurst(kind: BurstKind): boolean {
  return RING_KINDS.has(kind);
}

export function particleCount(kind: BurstKind): number {
  switch (kind) {
    case 'spark_light':
      return 8;
    case 'spark_heavy':
      return 14;
    case 'spark_ultimate':
      return 22;
    case 'dust':
      return 8;
    case 'dust_heavy':
      return 14;
    case 'dash':
      return 5;
    case 'afterimage':
      return 6;
    case 'flame':
      return 12;
    case 'water':
      return 10;
    case 'shock':
      return 9;
    case 'metal':
      return 10;
    case 'shield':
      return 10;
    case 'wrench':
      return 8;
    case 'arc':
      return 11;
    case 'wind':
      return 8;
    case 'fist':
      return 9;
    case 'steam':
      return 10;
    case 'wood':
      return 12;
    case 'cryo':
      return 10;
    default:
      return 0;
  }
}

function burst(kind: BurstKind, position: Vec3, direction?: Vec3): Burst {
  const len = direction ? Math.hypot(direction.x, direction.y, direction.z) : 0;
  const dx = direction && len > 1e-5 ? direction.x / len : 0;
  const dy = direction && len > 1e-5 ? direction.y / len : 0.2;
  const dz = direction && len > 1e-5 ? direction.z / len : 0;
  return { kind, x: position.x, y: Math.max(position.y, 0.05), z: position.z, dx, dy, dz };
}

function fighterOf(moveId: string): string {
  const index = moveId.indexOf(':');
  return index < 0 ? '' : moveId.slice(0, index);
}

function slotOf(moveId: string): string {
  const index = moveId.indexOf(':');
  return index < 0 ? '' : moveId.slice(index + 1);
}

function sparkFor(strength: 'light' | 'heavy' | 'ultimate'): BurstKind {
  if (strength === 'ultimate') return 'spark_ultimate';
  if (strength === 'heavy') return 'spark_heavy';
  return 'spark_light';
}

/** 重擊以上才疊的職業主題。輕擊只留通用火花。 */
function themeKind(fighter: string): BurstKind | null {
  switch (fighter) {
    case 'chef':
      return 'flame';
    case 'firefighter':
      return 'water';
    case 'surgeon':
      return 'shock';
    case 'worker':
      return 'metal';
    case 'police':
      return 'shield';
    case 'mechanic':
      return 'wrench';
    case 'electrician':
      return 'arc';
    case 'courier':
      return 'wind';
    case 'boxer':
      return 'fist';
    case 'barista':
      return 'steam';
    case 'lumberjack':
      return 'wood';
    case 'scientist':
      return 'cryo';
    default:
      return null;
  }
}

function familyBurst(moveId: string | null, position: Vec3, direction?: Vec3): Burst | null {
  if (!moveId) return null;
  const kind = themeKind(fighterOf(moveId));
  return kind ? burst(kind, position, direction) : null;
}

function attackBurst(moveId: string, position: Vec3): Burst | null {
  const fighter = fighterOf(moveId);
  const slot = slotOf(moveId);
  if (!SIGNATURE_SLOTS.has(slot)) return null;
  if (fighter === 'chef' && (slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate' || slot === 'heavy')) {
    return burst('flame', position);
  }
  if (fighter === 'firefighter' && (slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) {
    return burst('water', position);
  }
  if (fighter === 'surgeon' && (slot === 'skill_2' || slot === 'ultimate')) {
    return burst('shock', position);
  }
  if (fighter === 'worker' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_3' || slot === 'ultimate')) {
    return burst('shock_ring', position);
  }
  if (fighter === 'worker' && slot === 'skill_2') return burst('metal', position);
  if (fighter === 'police' && (slot === 'heavy' || slot === 'skill_1' || slot === 'ultimate')) return burst('shield_ring', position);
  if (fighter === 'police' && slot === 'skill_3') return burst('shield', position);
  if (fighter === 'mechanic' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_3' || slot === 'ultimate')) {
    return burst('wrench', position);
  }
  if (fighter === 'electrician' && (slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) return burst('arc', position);
  if (fighter === 'courier' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_2' || slot === 'skill_3' || slot === 'ultimate')) {
    return burst('wind', position);
  }
  if (fighter === 'boxer' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) {
    return burst('fist', position);
  }
  if (fighter === 'barista' && (slot === 'skill_1' || slot === 'skill_3' || slot === 'ultimate')) return burst('steam', position);
  if (fighter === 'lumberjack' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) {
    return burst('wood', position);
  }
  if (fighter === 'scientist' && (slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) {
    return burst('cryo', position);
  }
  if (fighter === 'scientist' && slot === 'skill_3') return burst('cryo_ring', position);
  return null;
}

function projectileBurst(kind: ProjectileKind, position: Vec3, direction?: Vec3): Burst {
  switch (kind) {
    case 'oil_splash':
      return burst('flame', position, direction);
    case 'water_jet':
    case 'water_dragon':
      return burst('water', position, direction);
    case 'flashbang':
      return burst('shield', position, direction);
    case 'arc_bolt':
      return burst('arc', position, direction);
    case 'steam_blast':
      return burst('steam', position, direction);
    case 'cryo_flask':
    case 'cryo_beam':
      return burst('cryo', position, direction);
  }
}

function zoneKind(kind: GroundZoneKind): BurstKind {
  switch (kind) {
    case 'hot_oil':
      return 'flame';
    case 'smoke_screen':
      return 'dust';
    case 'oil_slick':
      return 'wrench';
    case 'arc_coil':
      return 'arc';
    case 'steam_cloud':
      return 'steam';
    case 'cryo_field':
      return 'cryo';
  }
}

export function burstsForEvent(event: CombatEvent): readonly Burst[] {
  switch (event.type) {
    case 'hit': {
      const sparks = burst(sparkFor(event.feedback.strength), event.position, event.direction);
      const extra: Burst[] = [sparks];
      if (event.reaction === 'knockdown' || event.reaction === 'launch') extra.push(burst('dust_heavy', event.position));
      const themed = familyBurst(event.moveId, event.position, event.direction);
      if (themed && event.feedback.strength !== 'light') extra.push(themed);
      return extra;
    }
    case 'guard':
      return [burst('guard_ring', event.position)];
    case 'guard_break':
      return [burst('break_ring', event.position), burst('dust', event.position)];
    case 'super_armor_absorb':
      return [burst('armor_ring', event.position), burst('metal', event.position)];
    case 'knockdown':
      return [burst('dust_heavy', event.position)];
    case 'wakeup':
      return [burst('wakeup_ring', { x: 0, y: 0.05, z: 0 })];
    case 'dash':
      return [burst('dash', event.position, event.direction), burst('afterimage', event.position, event.direction)];
    case 'land':
      return [burst(event.hard ? 'dust_heavy' : 'dust', event.position)];
    case 'boundary_impact':
      return [burst('dust_heavy', event.position, event.normal), burst('spark_heavy', event.position, event.normal)];
    case 'attack_active': {
      const themed = attackBurst(event.moveId, event.position);
      return themed ? [themed] : [];
    }
    case 'ultimate_start': {
      const origin = { x: 0, y: 1.1, z: 0 };
      const themed = familyBurst(event.moveId, origin);
      const flash = burst('spark_ultimate', origin);
      return themed ? [flash, themed] : [flash];
    }
    case 'projectile_spawn':
      return [projectileBurst(event.kind, event.position, event.direction)];
    case 'projectile_end':
      if (event.kind === 'flashbang') {
        return [burst('spark_ultimate', event.position), burst('shield_ring', event.position)];
      }
      return [projectileBurst(event.kind, event.position)];
    case 'zone_spawn':
      return [burst(zoneKind(event.kind), event.position)];
    case 'status_applied':
      if (event.status === 'paralysis') return [burst('shock', { x: 0, y: 1.2, z: 0 })];
      if (event.status === 'adrenaline') return [burst('wakeup_ring', { x: 0, y: 0.05, z: 0 })];
      if (event.status === 'burn_slow') return [burst('flame', { x: 0, y: 0.2, z: 0 })];
      if (event.status === 'chill_slow') return [burst('cryo', { x: 0, y: 0.4, z: 0 }), burst('cryo_ring', { x: 0, y: 0.05, z: 0 })];
      if (event.status === 'fortify') return [burst('shield_ring', { x: 0, y: 0.05, z: 0 })];
      return [burst('armor_ring', { x: 0, y: 0.05, z: 0 })];
    default:
      return [];
  }
}
