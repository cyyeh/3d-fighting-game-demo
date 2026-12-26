/**
 * 持續性地面區域：熱油灼傷區（hot_oil）與濃煙掩護區（smoke_screen）（SPEC §6.5）。
 */

import type { CombatEvent, GroundZoneKind, MatchPhase, Vec3 } from '../types/combat';
import { ARENA_GEOMETRY } from '../types/stage';
import { CORE_CONSTANTS } from './constants';
import type { InternalFighter } from './fighter';
import { horizontalDistance } from './math';
import { onChefOilDamageTick } from './mechanics';
import { applyStatusEffect } from './status';

export interface ZoneIdAllocator {
  nextZoneId(): number;
}

/** 生成地面區域；同擁有者同類型最多 1 個，新的取代舊的。 */
export function spawnGroundZone(
  owner: InternalFighter,
  kind: GroundZoneKind,
  position: Vec3,
  allocator: ZoneIdAllocator,
  tick: number,
  events: CombatEvent[],
): void {
  const f = owner.state;

  // 夾限區域中心在競技場內且 y = 0
  let x = position.x;
  let z = position.z;
  const r = Math.hypot(x, z);
  if (r > ARENA_GEOMETRY.combatRadius) {
    const scale = ARENA_GEOMETRY.combatRadius / r;
    x *= scale;
    z *= scale;
  }

  // 每位擁有者同類區域最多 1 個（熱油新取代舊）
  for (let i = f.zones.length - 1; i >= 0; i--) {
    const existing = f.zones[i];
    if (existing && existing.kind === kind) {
      f.zones.splice(i, 1);
      owner.zoneMeta.delete(existing.id);
      events.push({
        type: 'zone_end',
        tick,
        zoneId: existing.id,
        owner: f.slot,
        kind: existing.kind,
      });
    }
  }

  const radius =
    kind === 'hot_oil'
      ? f.fighterId === 'chef' && f.mechanic.active
        ? CORE_CONSTANTS.HOT_OIL_ENHANCED_RADIUS
        : CORE_CONSTANTS.HOT_OIL_RADIUS
      : CORE_CONSTANTS.SMOKE_SCREEN_RADIUS;

  const durationFrames =
    kind === 'hot_oil' ? CORE_CONSTANTS.HOT_OIL_DURATION : CORE_CONSTANTS.SMOKE_SCREEN_DURATION;

  const id = allocator.nextZoneId();
  const zonePos: Vec3 = { x, y: 0, z };
  f.zones.push({
    id,
    kind,
    owner: f.slot,
    position: zonePos,
    radius,
    remainingFrames: durationFrames,
    totalFrames: durationFrames,
  });
  owner.zoneMeta.set(id, { damageTickCounter: 0 });

  if (kind === 'smoke_screen') {
    owner.smokeCounterFrames = CORE_CONSTANTS.SMOKE_COUNTER_BUFF_FRAMES;
  }

  events.push({
    type: 'zone_spawn',
    tick,
    zoneId: id,
    owner: f.slot,
    kind,
    position: { ...zonePos },
    radius,
    durationFrames,
  });
}

/** 步驟 6：更新所有地面區域計時、灼傷緩速與持續扣血（區域持續傷害不發 hit 事件）。 */
export function updateGroundZones(
  owner: InternalFighter,
  opponent: InternalFighter,
  phase: MatchPhase,
  tick: number,
  events: CombatEvent[],
): void {
  const f = owner.state;
  const opp = opponent.state;

  for (let i = f.zones.length - 1; i >= 0; i--) {
    const zone = f.zones[i];
    if (!zone) continue;

    if (zone.kind === 'hot_oil' && phase === 'fighting') {
      const inside =
        opp.grounded &&
        horizontalDistance(opp.position, zone.position) <= zone.radius &&
        opp.hp > 0;

      const meta = owner.zoneMeta.get(zone.id);
      if (inside) {
        applyStatusEffect(
          opp,
          'burn_slow',
          CORE_CONSTANTS.HOT_OIL_BURN_SLOW_FRAMES,
          CORE_CONSTANTS.HOT_OIL_BURN_SLOW_MAGNITUDE,
          f.slot,
          tick,
          events,
        );

        if (meta && opp.invulnerableFrames === 0 && !opponent.juggleInvulnerable) {
          meta.damageTickCounter += 1;
          if (meta.damageTickCounter >= CORE_CONSTANTS.HOT_OIL_DAMAGE_INTERVAL) {
            meta.damageTickCounter = 0;
            // SPEC §6.5 & §11：區域持續傷害不發 hit 事件（避免渲染誤播受擊）
            opp.hp = Math.max(0, opp.hp - CORE_CONSTANTS.HOT_OIL_DAMAGE);
            onChefOilDamageTick(owner, tick, events);
          }
        }
      } else if (meta) {
        meta.damageTickCounter = 0;
      }
    }

    zone.remainingFrames -= 1;
    if (zone.remainingFrames <= 0) {
      f.zones.splice(i, 1);
      owner.zoneMeta.delete(zone.id);
      events.push({
        type: 'zone_end',
        tick,
        zoneId: zone.id,
        owner: f.slot,
        kind: zone.kind,
      });
    }
  }
}
