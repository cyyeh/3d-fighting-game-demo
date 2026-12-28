/**
 * 投射物生成、飛行、邊界與到期處理（SPEC §6.5；新增投射物見 docs/expansion-12-spec.md §4.3）。
 *
 * - 投射物在守方頓幀期間停住（不前進、不倒數、不判定）。
 * - 撞到戰鬥區邊界 → `projectile_end { reason: 'boundary' }`（夾在邊界上）；壽命結束或拋物線落地 → `'expired'`。
 * - flashbang：碰到對手、落地、到期或撞邊即爆閃；落地／到期／撞邊時半徑放大為爆閃半徑並在本 tick 判定一次，
 *   未命中則於步驟 7 後以原因 `expired`／`boundary` 結束（finalizeProjectileDetonations）。
 * - 結束時生成區域：oil_splash → hot_oil、cryo_flask → cryo_field、steam_blast → steam_cloud（skill_1 弱化版不生成）。
 */

import { FIXED_TIMESTEP_SECONDS, forwardFromYaw } from '../types/combat';
import type { FighterSlot, MultiCombatEvent as CombatEvent, MoveId, ProjectileKind, ProjectileState, Vec3 } from '../types/combat';
import { ARENA_GEOMETRY } from '../types/stage';
import { CORE_CONSTANTS } from './constants';
import type { InternalFighter, ProjectileMeta } from './fighter';
import { cloneVec3 } from './math';
import { spawnGroundZone } from './zones';
import type { ZoneIdAllocator } from './zones';

export interface ProjectileIdAllocator extends ZoneIdAllocator {
  nextProjectileId(): number;
}

interface LaunchParams {
  /** 生成點：自身前方距離與高度（公尺）。 */
  forward: number;
  height: number;
  /** 水平速度（m/s）與初始垂直速度。 */
  speed: number;
  vy: number;
  gravity: number;
  radius: number;
  lifetime: number;
  hits: number;
  hitInterval: number;
}

/** 拋物線：水平 `distance` 公尺於 `frames` 幀落地（y0 + vy0·T − ½gT² = 0）。 */
function parabolic(
  distance: number,
  frames: number,
  height: number,
  vy: number,
  forward: number,
  radius: number,
): LaunchParams {
  const flightSec = frames / 60;
  return {
    forward,
    height,
    speed: distance / flightSec,
    vy,
    gravity: (2 * (height + vy * flightSec)) / (flightSec * flightSec),
    radius,
    lifetime: frames,
    hits: 1,
    hitInterval: 1,
  };
}

function straight(
  speed: number,
  lifetime: number,
  height: number,
  forward: number,
  radius: number,
  hits: number,
  hitInterval: number,
): LaunchParams {
  return { forward, height, speed, vy: 0, gravity: 0, radius, lifetime, hits, hitInterval };
}

/** 各投射物的發射參數（weak = 本次出招資源不足的弱化版）。 */
function launchParams(kind: ProjectileKind, moveId: MoveId, weak: boolean): LaunchParams {
  switch (kind) {
    case 'oil_splash':
      // 水平 3m / 16 幀拋物線落地
      return parabolic(3.0, 16, 1.0, 2.4, 0.4, 0.4);
    case 'water_jet':
      return straight(12, weak ? 18 : 36, 1.0, 0.5, 0.5, 5, 6);
    case 'water_dragon':
      return straight(15, weak ? 26 : 46, 1.0, 0.6, 0.9, weak ? 4 : 6, 5);
    case 'flashbang':
      // 高 1.2m、水平 6.0m / 24 幀拋物線；碰撞半徑 0.3（爆閃 1.2）
      return parabolic(6.0, 24, 1.2, 3.0, 0.4, 0.3);
    case 'arc_bolt':
      // 20 m/s / 27 幀（9m）；電容不足 25 時 14 幀
      return straight(20, weak ? 14 : 27, 1.1, 0.5, 0.45, 1, 1);
    case 'steam_blast':
      if (moveId === 'barista:ultimate') {
        // 必殺版：16 m/s / 30 幀（8m）；< 50 時 18 幀、4 段
        return straight(16, weak ? 18 : 30, 1.0, 0.6, 1.4, weak ? 4 : 6, 5);
      }
      // skill_1：15 m/s / 14 幀（3.5m）；< 35 時 9 幀、2 段
      return straight(15, weak ? 9 : 14, 1.0, 0.5, 1.0, weak ? 2 : 3, 4);
    case 'cryo_flask':
      // 高 1.0m、水平 5.0m / 22 幀拋物線
      return parabolic(5.0, 22, 1.0, 2.4, 0.4, 0.4);
    case 'cryo_beam':
      // 14 m/s / 30 幀（7m）；液氮 < 25 時 15 幀
      return straight(14, weak ? 15 : 30, 1.0, 0.5, 0.5, 5, 6);
  }
}

/** 拋物線投射物（落地即結束或爆閃）。 */
function landsOnGround(kind: ProjectileKind): boolean {
  return kind === 'oil_splash' || kind === 'cryo_flask' || kind === 'flashbang';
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
  const weak = owner.moveWeak;
  const p = launchParams(kind, moveId, weak);

  const position: Vec3 = {
    x: f.position.x + fwd.x * p.forward,
    y: f.position.y + p.height,
    z: f.position.z + fwd.z * p.forward,
  };
  const velocity: Vec3 = { x: fwd.x * p.speed, y: p.vy, z: fwd.z * p.speed };

  const proj: ProjectileState<FighterSlot> = {
    id,
    kind,
    owner: f.slot,
    position,
    velocity,
    radius: p.radius,
    remainingFrames: p.lifetime,
    hitsRemaining: p.hits,
  };
  const meta: ProjectileMeta = {
    moveId,
    hitInterval: p.hitInterval,
    hitCooldown: 0,
    weak,
    gravity: p.gravity,
    maxHits: p.hits,
    hitsDealt: 0,
    detonating: false,
    detonateReason: 'expired',
    pressing: false,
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
  const meta = owner.projectileMeta.get(projectileId);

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

  const ground: Vec3 = { x: proj.position.x, y: 0, z: proj.position.z };
  switch (proj.kind) {
    case 'oil_splash':
      // 命中、被防、落地或撞邊時皆生成 hot_oil（SPEC §6.5）
      spawnGroundZone(owner, 'hot_oil', ground, allocator, tick, events);
      break;
    case 'cryo_flask':
      // 命中、被防、落地或撞邊時皆生成 skill_1 版 cryo_field（§4.2）
      spawnGroundZone(owner, 'cryo_field', ground, allocator, tick, events);
      break;
    case 'steam_blast':
      if (meta?.moveId === 'barista:ultimate') {
        spawnGroundZone(owner, 'steam_cloud', ground, allocator, tick, events, {
          radius: CORE_CONSTANTS.STEAM_CLOUD_ULT_RADIUS,
          durationFrames: CORE_CONSTANTS.STEAM_CLOUD_ULT_DURATION,
        });
      } else if (meta && !meta.weak) {
        spawnGroundZone(owner, 'steam_cloud', ground, allocator, tick, events);
      }
      break;
    default:
      break;
  }
}

/** flashbang 進入爆閃：停住、半徑放大為爆閃半徑，本 tick 判定一次。 */
export function detonateFlashbang(proj: ProjectileState<FighterSlot>, meta: ProjectileMeta, reason: 'expired' | 'boundary' | 'hit'): void {
  meta.detonating = true;
  meta.detonateReason = reason;
  meta.hitCooldown = 0;
  proj.radius = CORE_CONSTANTS.FLASHBANG_BLAST_RADIUS;
  proj.velocity.x = 0;
  proj.velocity.y = 0;
  proj.velocity.z = 0;
  if (proj.position.y < 0) proj.position.y = 0;
}

/** 步驟 6：推進投射物；若守方正處於頓幀中，該投射物暫停（SPEC §6.5）。 */
export function updateProjectiles(
  owner: InternalFighter,
  defender: InternalFighter | undefined,
  allocator: ZoneIdAllocator,
  tick: number,
  events: CombatEvent[],
): void {
  const f = owner.state;
  const dt = FIXED_TIMESTEP_SECONDS;

  // 投射物在守方頓幀期間停住
  if (defender?.inHitstopThisTick) return;

  for (let i = f.projectiles.length - 1; i >= 0; i--) {
    const proj = f.projectiles[i];
    if (!proj) continue;
    const meta = owner.projectileMeta.get(proj.id);
    if (meta?.detonating) continue;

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
      // 夾在邊界上再結束（flashbang 於邊界爆閃）
      const scale = ARENA_GEOMETRY.combatRadius / r;
      proj.position.x *= scale;
      proj.position.z *= scale;
      if (proj.kind === 'flashbang' && meta) {
        detonateFlashbang(proj, meta, 'boundary');
      } else {
        endProjectile(owner, proj.id, 'boundary', allocator, tick, events);
      }
      continue;
    }

    const landed = landsOnGround(proj.kind) && proj.position.y <= 0;
    if (proj.remainingFrames <= 0 || landed) {
      if (proj.position.y < 0) proj.position.y = 0;
      if (proj.kind === 'flashbang' && meta) {
        detonateFlashbang(proj, meta, 'expired');
      } else {
        endProjectile(owner, proj.id, 'expired', allocator, tick, events);
      }
    }
  }
}

/** 步驟 7 之後：結束本 tick 爆閃但未命中的 flashbang（守方頓幀中則一併暫停）。 */
export function finalizeProjectileDetonations(
  owner: InternalFighter,
  defender: InternalFighter | undefined,
  allocator: ZoneIdAllocator,
  tick: number,
  events: CombatEvent[],
): void {
  if (defender?.inHitstopThisTick) return;
  const f = owner.state;
  for (let i = f.projectiles.length - 1; i >= 0; i--) {
    const proj = f.projectiles[i];
    if (!proj) continue;
    const meta = owner.projectileMeta.get(proj.id);
    if (meta?.detonating) {
      endProjectile(owner, proj.id, meta.detonateReason, allocator, tick, events);
    }
  }
}
