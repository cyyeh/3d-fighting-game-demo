/**
 * 戰鬥事件 → 一次性特效。地面區域與投射物本體由 VfxSystem 依狀態對帳，不在這裡生成。
 * 12 職業各有主題粒子；新區域／投射物／狀態只在生成或結束當下補一發。
 */

import type { CombatEvent, FighterSlot, GroundZoneKind, ProjectileKind, Vec3 } from '../types/combat';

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

function attackKind(moveId: string): BurstKind | null {
  const fighter = fighterOf(moveId);
  const slot = slotOf(moveId);
  if (!SIGNATURE_SLOTS.has(slot)) return null;
  if (fighter === 'chef' && (slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate' || slot === 'heavy')) {
    return 'flame';
  }
  if (fighter === 'firefighter' && (slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) {
    return 'water';
  }
  if (fighter === 'surgeon' && (slot === 'skill_2' || slot === 'ultimate')) {
    return 'shock';
  }
  if (fighter === 'worker' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_3' || slot === 'ultimate')) {
    return 'shock_ring';
  }
  if (fighter === 'worker' && slot === 'skill_2') return 'metal';
  if (fighter === 'police' && (slot === 'heavy' || slot === 'skill_1' || slot === 'ultimate')) return 'shield_ring';
  if (fighter === 'police' && slot === 'skill_3') return 'shield';
  if (fighter === 'mechanic' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_3' || slot === 'ultimate')) {
    return 'wrench';
  }
  if (fighter === 'electrician' && (slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) return 'arc';
  if (fighter === 'courier' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_2' || slot === 'skill_3' || slot === 'ultimate')) {
    return 'wind';
  }
  if (fighter === 'boxer' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) {
    return 'fist';
  }
  if (fighter === 'barista' && (slot === 'skill_1' || slot === 'skill_3' || slot === 'ultimate')) return 'steam';
  if (fighter === 'lumberjack' && (slot === 'heavy' || slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) {
    return 'wood';
  }
  if (fighter === 'scientist' && (slot === 'skill_1' || slot === 'skill_2' || slot === 'ultimate')) {
    return 'cryo';
  }
  if (fighter === 'scientist' && slot === 'skill_3') return 'cryo_ring';
  return null;
}

function projectileKind(kind: ProjectileKind): BurstKind {
  switch (kind) {
    case 'oil_splash':
      return 'flame';
    case 'water_jet':
    case 'water_dragon':
      return 'water';
    case 'flashbang':
      return 'shield';
    case 'arc_bolt':
      return 'arc';
    case 'steam_blast':
      return 'steam';
    case 'cryo_flask':
    case 'cryo_beam':
      return 'cryo';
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

const GROUND_ORIGIN = { x: 0, y: 0.05, z: 0 };
const ULTIMATE_ORIGIN = { x: 0, y: 1.1, z: 0 };
const STATUS_ORIGINS = {
  paralysis: { x: 0, y: 1.2, z: 0 },
  burn_slow: { x: 0, y: 0.2, z: 0 },
  chill_slow: { x: 0, y: 0.4, z: 0 },
};

type EmitBurst = (kind: BurstKind, position: Vec3, direction?: Vec3) => void;

export function fillBurst(out: Burst, kind: BurstKind, position: Vec3, direction?: Vec3): Burst {
  const len = direction ? Math.hypot(direction.x, direction.y, direction.z) : 0;
  out.kind = kind;
  out.x = position.x;
  out.y = Math.max(position.y, 0.05);
  out.z = position.z;
  out.dx = direction && len > 1e-5 ? direction.x / len : 0;
  out.dy = direction && len > 1e-5 ? direction.y / len : 0.2;
  out.dz = direction && len > 1e-5 ? direction.z / len : 0;
  return out;
}

/** 共用事件配方，VFX 透過固定的 emit 直接使用池內槽位。 */
export function emitBurstsForEvent(event: CombatEvent<FighterSlot>, emit: EmitBurst): void {
  switch (event.type) {
    case 'hit': {
      emit(sparkFor(event.feedback.strength), event.position, event.direction);
      if (event.reaction === 'knockdown' || event.reaction === 'launch') emit('dust_heavy', event.position);
      const themed = event.moveId && event.feedback.strength !== 'light' ? themeKind(fighterOf(event.moveId)) : null;
      if (themed) emit(themed, event.position, event.direction);
      break;
    }
    case 'guard':
      emit('guard_ring', event.position);
      break;
    case 'guard_break':
      emit('break_ring', event.position);
      emit('dust', event.position);
      break;
    case 'super_armor_absorb':
      emit('armor_ring', event.position);
      emit('metal', event.position);
      break;
    case 'knockdown':
      emit('dust_heavy', event.position);
      break;
    case 'wakeup':
      emit('wakeup_ring', GROUND_ORIGIN);
      break;
    case 'dash':
      emit('dash', event.position, event.direction);
      emit('afterimage', event.position, event.direction);
      break;
    case 'land':
      emit(event.hard ? 'dust_heavy' : 'dust', event.position);
      break;
    case 'boundary_impact':
      emit('dust_heavy', event.position, event.normal);
      emit('spark_heavy', event.position, event.normal);
      break;
    case 'attack_active': {
      const themed = attackKind(event.moveId);
      if (themed) emit(themed, event.position);
      break;
    }
    case 'ultimate_start': {
      emit('spark_ultimate', ULTIMATE_ORIGIN);
      const themed = themeKind(fighterOf(event.moveId));
      if (themed) emit(themed, ULTIMATE_ORIGIN);
      break;
    }
    case 'projectile_spawn':
      emit(projectileKind(event.kind), event.position, event.direction);
      break;
    case 'projectile_end':
      if (event.kind === 'flashbang') {
        emit('spark_ultimate', event.position);
        emit('shield_ring', event.position);
      } else emit(projectileKind(event.kind), event.position);
      break;
    case 'zone_spawn':
      emit(zoneKind(event.kind), event.position);
      break;
    case 'status_applied':
      if (event.status === 'paralysis') emit('shock', STATUS_ORIGINS.paralysis);
      else if (event.status === 'adrenaline') emit('wakeup_ring', GROUND_ORIGIN);
      else if (event.status === 'burn_slow') emit('flame', STATUS_ORIGINS.burn_slow);
      else if (event.status === 'chill_slow') {
        emit('cryo', STATUS_ORIGINS.chill_slow);
        emit('cryo_ring', GROUND_ORIGIN);
      } else if (event.status === 'fortify') emit('shield_ring', GROUND_ORIGIN);
      else emit('armor_ring', GROUND_ORIGIN);
      break;
  }
}

export function burstsForEvent(event: CombatEvent<FighterSlot>): readonly Burst[] {
  const bursts: Burst[] = [];
  emitBurstsForEvent(event, (kind, position, direction) => {
    bursts.push(fillBurst({ kind, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 }, kind, position, direction));
  });
  return bursts;
}
