/**
 * 戰鬥事件 → 一次性特效。地面區域與投射物本體由 VfxSystem 依狀態對帳，不在這裡生成。
 */

import type { CombatEvent, Vec3 } from '../types/combat';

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
  | 'afterimage'
  | 'guard_ring'
  | 'break_ring'
  | 'armor_ring'
  | 'wakeup_ring'
  | 'shock_ring';

export interface Burst {
  kind: BurstKind;
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
}

const RING_KINDS = new Set<BurstKind>(['guard_ring', 'break_ring', 'armor_ring', 'wakeup_ring', 'shock_ring']);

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

function familyBurst(moveId: string | null, position: Vec3, direction?: Vec3): Burst | null {
  if (!moveId) return null;
  const fighter = fighterOf(moveId);
  if (fighter === 'chef') return burst('flame', position, direction);
  if (fighter === 'firefighter') return burst('water', position, direction);
  if (fighter === 'surgeon') return burst('shock', position, direction);
  if (fighter === 'worker') return burst('metal', position, direction);
  return null;
}

function attackBurst(moveId: string, position: Vec3): Burst | null {
  const fighter = fighterOf(moveId);
  const slot = slotOf(moveId);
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
  return null;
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
      const themed = familyBurst(event.moveId, { x: 0, y: 1, z: 0 });
      return themed ? [{ ...themed, kind: 'spark_ultimate', x: themed.x, y: 1.1, z: themed.z }] : [burst('spark_ultimate', { x: 0, y: 1.1, z: 0 })];
    }
    case 'projectile_spawn':
    case 'projectile_end': {
      if (event.kind === 'oil_splash') return [burst('flame', event.position, event.type === 'projectile_spawn' ? event.direction : undefined)];
      return [burst('water', event.position, event.type === 'projectile_spawn' ? event.direction : undefined)];
    }
    case 'zone_spawn':
      return event.kind === 'hot_oil' ? [burst('flame', event.position)] : [burst('dust', event.position)];
    case 'status_applied':
      if (event.status === 'paralysis') return [burst('shock', { x: 0, y: 1.2, z: 0 })];
      if (event.status === 'adrenaline') return [burst('wakeup_ring', { x: 0, y: 0.05, z: 0 })];
      if (event.status === 'burn_slow') return [burst('flame', { x: 0, y: 0.2, z: 0 })];
      return [burst('armor_ring', { x: 0, y: 0.05, z: 0 })];
    default:
      return [];
  }
}
