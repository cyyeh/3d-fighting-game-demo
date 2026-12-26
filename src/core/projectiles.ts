/**
 * 投射物生成、飛行、邊界與到期處理（SPEC §6.5）。
 */

import { FIXED_TIMESTEP_SECONDS, forwardFromYaw } from '../types/combat';
import type { CombatEvent, MoveId, ProjectileKind, ProjectileState, Vec3 } from '../types/combat';
import { ARENA_GEOMETRY } from '../types/stage';
import type { InternalFighter, ProjectileMeta } from './fighter';
import { cloneVec3 } from './math';
import { spawnGroundZone } from './zones';
import type { ZoneIdAllocator } from './zones';

export interface ProjectileIdAllocator extends ZoneIdAllocator {
  nextProjectileId(): number;
}

export function spawnProjectile(
  owner: InternalFighter,
  kind: ProjectileKind,
  moveId: MoveId,
  allocator: ProjectileIdAllocator,
  tick: number,
  events: CombatEvent[],
): void {
  const f = owner.state;
  const fwd = forwardFromYaw(f.facingYaw);
  const id = allocator.nextProjectileId();

  let position: Vec3;
  let velocity: Vec3;
  let radius: number;
  let remainingFrames: number;
  let hitsRemaining: number;
  let hitInterval: number;
  let gravity = 0;
  const weak = owner.waterProjectileWeak;

  switch (kind) {
    case 'oil_splash': {
      // 水平 3m / 16 幀拋物線落地：vx,vz = 3 / (16/60) = 11.25 m/s
      const flightSec = 16 / 60;
      const hSpeed = 3.0 / flightSec;
      const startY = 1.0;
      const vy0 = 2.4;
      // 令 y(flightSec) = startY + vy0 * T - 0.5 * g * T^2 = 0
      gravity = (2 * (startY + vy0 * flightSec)) / (flightSec * flightSec);
      position = {
        x: f.position.x + fwd.x * 0.4,
        y: f.position.y + startY,
        z: f.position.z + fwd.z * 0.4,
      };
      velocity = { x: fwd.x * hSpeed, y: vy0, z: fwd.z * hSpeed };
      radius = 0.4;
      remainingFrames = 16;
      hitsRemaining = 1;
      hitInterval = 1;
      break;
    }

    case 'water_jet': {
      const speed = 12;
      position = {
        x: f.position.x + fwd.x * 0.5,
        y: f.position.y + 1.0,
        z: f.position.z + fwd.z * 0.5,
      };
      velocity = { x: fwd.x * speed, y: 0, z: fwd.z * speed };
      radius = 0.5;
      remainingFrames = weak ? 18 : 36;
      hitsRemaining = 5;
      hitInterval = 6;
      break;
    }

    case 'water_dragon': {
      const speed = 15;
      position = {
        x: f.position.x + fwd.x * 0.6,
        y: f.position.y + 1.0,
        z: f.position.z + fwd.z * 0.6,
      };
      velocity = { x: fwd.x * speed, y: 0, z: fwd.z * speed };
      radius = 0.9;
      remainingFrames = weak ? 26 : 46;
      hitsRemaining = weak ? 4 : 6;
      hitInterval = 5;
      break;
    }
  }

  const proj: ProjectileState = {
    id,
    kind,
    owner: f.slot,
    position,
    velocity,
    radius,
    remainingFrames,
    hitsRemaining,
  };
  const meta: ProjectileMeta = {
    moveId,
    hitInterval,
    hitCooldown: 0,
    weak,
    gravity,
    maxHits: hitsRemaining,
    hitsDealt: 0,
  };

  f.projectiles.push(proj);
  owner.projectileMeta.set(id, meta);

  events.push({
    type: 'projectile_spawn',
    tick,
    projectileId: id,
    owner: f.slot,
    kind,
    position: cloneVec3(position),
    direction: { x: fwd.x, y: 0, z: fwd.z },
  });
}

export function endProjectile(
  owner: InternalFighter,
  projectileId: number,
  reason: 'hit' | 'guarded' | 'expired' | 'boundary',
  allocator: ZoneIdAllocator,
  tick: number,
  events: CombatEvent[],
): void {
  const f = owner.state;
  const idx = f.projectiles.findIndex((p) => p.id === projectileId);
  if (idx === -1) return;
  const proj = f.projectiles[idx];
  if (!proj) return;

  f.projectiles.splice(idx, 1);
  owner.projectileMeta.delete(projectileId);

  events.push({
    type: 'projectile_end',
    tick,
    projectileId: proj.id,
    owner: f.slot,
    kind: proj.kind,
    position: cloneVec3(proj.position),
    reason,
  });

  // oil_splash 命中、被防、落地或撞邊時皆生成 hot_oil 地面區域（SPEC §6.5）
  if (proj.kind === 'oil_splash') {
    spawnGroundZone(owner, 'hot_oil', { x: proj.position.x, y: 0, z: proj.position.z }, allocator, tick, events);
  }
}

/** 步驟 6：推進投射物；若守方正處於頓幀中，該投射物暫停（SPEC §6.5）。 */
export function updateProjectiles(
  owner: InternalFighter,
  defender: InternalFighter,
  allocator: ZoneIdAllocator,
  tick: number,
  events: CombatEvent[],
): void {
  const f = owner.state;
  const dt = FIXED_TIMESTEP_SECONDS;

  // 投射物在守方頓幀期間停住
  if (defender.inHitstopThisTick) return;

  for (let i = f.projectiles.length - 1; i >= 0; i--) {
    const proj = f.projectiles[i];
    if (!proj) continue;
    const meta = owner.projectileMeta.get(proj.id);

    proj.position.x += proj.velocity.x * dt;
    proj.position.y += proj.velocity.y * dt;
    proj.position.z += proj.velocity.z * dt;

    if (meta && meta.gravity > 0) {
      proj.velocity.y -= meta.gravity * dt;
    }

    if (meta && meta.hitCooldown > 0) {
      meta.hitCooldown -= 1;
    }

    proj.remainingFrames -= 1;

    const r = Math.hypot(proj.position.x, proj.position.z);
    if (r > ARENA_GEOMETRY.combatRadius) {
      // 夾在邊界上再結束
      const scale = ARENA_GEOMETRY.combatRadius / r;
      proj.position.x *= scale;
      proj.position.z *= scale;
      endProjectile(owner, proj.id, 'boundary', allocator, tick, events);
      continue;
    }

    if (proj.remainingFrames <= 0 || (proj.kind === 'oil_splash' && proj.position.y <= 0)) {
      if (proj.position.y < 0) proj.position.y = 0;
      endProjectile(owner, proj.id, 'expired', allocator, tick, events);
    }
  }
}
