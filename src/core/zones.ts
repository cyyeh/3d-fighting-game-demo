/**
 * 持續性地面區域（SPEC §6.5；新增區域見 docs/expansion-12-spec.md §4.2）：
 * hot_oil、smoke_screen（首版）與 oil_slick、arc_coil、steam_cloud、cryo_field（12-expansion）。
 *
 * 通則：
 * - 每位擁有者同類區域最多 1 個，新的取代舊的（先發舊區 `zone_end` 再發新區 `zone_spawn`）。
 * - 區域只作用於擁有者的對手；新增區域對躺地、起身無敵與其他無敵中的對手不生效，且只作用於地面上的對手。
 * - 區域持續傷害一律**不發 `hit` 事件**（只扣 hp）；狀態施加照常發 `status_applied`。
 * - 2P arc_coil 脈衝時刻可由公開狀態推得：`elapsed = totalFrames − remainingFrames`，
 *   `elapsed ≥ 20 且 (elapsed − 20) % 45 === 0` 即該 tick 脈衝。多人改依受擊者個別累計暴露幀數。
 */

import type { FighterSlot, MultiCombatEvent as CombatEvent, GroundZoneKind, GroundZoneState, MatchPhase, Vec3 } from '../types/combat';

import { ARENA_GEOMETRY } from '../types/stage';
import { enterAction, isReactionAction } from './actions';
import { CORE_CONSTANTS } from './constants';
import { isOpponent, type InternalFighter } from './fighter';
import { isDefenderUnhittable } from './hitDetection';
import { horizontalDistance } from './math';
import { onChefOilDamageTick } from './mechanics';
import { applyStatusEffect, hasStatus, incomingDamageFactor, syncSuperArmorStatus } from './status';

export interface ZoneIdAllocator {
  nextZoneId(): number;
}

export interface ZoneSpawnOptions {
  /** 覆寫半徑（公尺）。 */
  radius?: number;
  /** 覆寫壽命（幀）。 */
  durationFrames?: number;
}

/** 各區域預設半徑與壽命（hot_oil 半徑另依火候強化決定）。 */
function defaultZoneSize(owner: InternalFighter, kind: GroundZoneKind): { radius: number; durationFrames: number } {
  const f = owner.state;
  switch (kind) {
    case 'hot_oil':
      return {
        radius:
          f.fighterId === 'chef' && f.mechanic.active
            ? CORE_CONSTANTS.HOT_OIL_ENHANCED_RADIUS
            : CORE_CONSTANTS.HOT_OIL_RADIUS,
        durationFrames: CORE_CONSTANTS.HOT_OIL_DURATION,
      };
    case 'smoke_screen':
      return { radius: CORE_CONSTANTS.SMOKE_SCREEN_RADIUS, durationFrames: CORE_CONSTANTS.SMOKE_SCREEN_DURATION };
    case 'oil_slick':
      return { radius: CORE_CONSTANTS.OIL_SLICK_RADIUS, durationFrames: CORE_CONSTANTS.OIL_SLICK_DURATION };
    case 'arc_coil':
      return { radius: CORE_CONSTANTS.ARC_COIL_RADIUS, durationFrames: CORE_CONSTANTS.ARC_COIL_DURATION };
    case 'steam_cloud':
      return { radius: CORE_CONSTANTS.STEAM_CLOUD_RADIUS, durationFrames: CORE_CONSTANTS.STEAM_CLOUD_DURATION };
    case 'cryo_field':
      return { radius: CORE_CONSTANTS.CRYO_FIELD_RADIUS, durationFrames: CORE_CONSTANTS.CRYO_FIELD_DURATION };
  }
}

/** 生成地面區域；同擁有者同類型最多 1 個，新的取代舊的。中心夾限於戰鬥區內且 y = 0。 */
export function spawnGroundZone(
  owner: InternalFighter,
  kind: GroundZoneKind,
  position: Vec3,
  allocator: ZoneIdAllocator,
  tick: number,
  events: CombatEvent[],
  opts?: ZoneSpawnOptions,
): void {
  const f = owner.state;

  let x = position.x;
  let z = position.z;
  const r = Math.hypot(x, z);
  if (r > ARENA_GEOMETRY.combatRadius) {
    const scale = ARENA_GEOMETRY.combatRadius / r;
    x *= scale;
    z *= scale;
  }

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

  const size = defaultZoneSize(owner, kind);
  const radius = opts?.radius ?? size.radius;
  const durationFrames = opts?.durationFrames ?? size.durationFrames;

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
  owner.zoneMeta.set(id, { damageTickCounters: [] });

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

/** 2P arc_coil 本 tick 是否脈衝（以公開狀態推得）。 */
export function isArcCoilPulseFrame(zone: Pick<GroundZoneState<FighterSlot>, 'totalFrames' | 'remainingFrames'>): boolean {
  const elapsed = zone.totalFrames - zone.remainingFrames;
  return (
    elapsed >= CORE_CONSTANTS.ARC_COIL_FIRST_PULSE &&
    (elapsed - CORE_CONSTANTS.ARC_COIL_FIRST_PULSE) % CORE_CONSTANTS.ARC_COIL_PULSE_INTERVAL === 0
  );
}

/** 區域持續扣血（套用 fortify 減傷；不發 hit 事件）。 */
function applyZoneDamage(owner: InternalFighter, opponent: InternalFighter, amount: number): void {
  const opp = opponent.state;
  const dmg = Math.max(1, Math.round(amount * incomingDamageFactor(opp)));
  if (opp.hp > 0) opponent.lastDamagedBy = owner.state.slot;
  opp.hp = Math.max(0, opp.hp - dmg);
}

/**
 * 電弧線圈脈衝麻痺：不發 hit 事件；以 SPEC §11「麻痺 = hit_heavy + paralysis」呈現。
 * 霸體中只扣血不麻痺；已在受擊類動作中則只掛狀態（硬直結束後仍無法行動直到麻痺解除）。
 */
function applyArcCoilPulse(owner: InternalFighter, opponent: InternalFighter, tick: number, events: CombatEvent[]): void {
  const opp = opponent.state;
  applyZoneDamage(owner, opponent, CORE_CONSTANTS.ARC_COIL_PULSE_DAMAGE);
  if (hasStatus(opp, 'super_armor')) return;
  const frames = CORE_CONSTANTS.ARC_COIL_PARALYSIS_FRAMES;
  if (!isReactionAction(opp.action.state) && opp.action.state !== 'victory' && opp.action.state !== 'defeat') {
    enterAction(opponent, 'hit_heavy', null, frames);
    opp.stunFrames = Math.max(opp.stunFrames, frames);
    opp.velocity.x = 0;
    opp.velocity.z = 0;
    syncSuperArmorStatus(opponent, tick, events);
  }
  applyStatusEffect(opp, 'paralysis', frames, 1, owner.state.slot, tick, events);
}

/** 步驟 6：更新所有地面區域計時、狀態與持續扣血（區域持續傷害不發 hit 事件）。 */
export function updateGroundZones(
  owner: InternalFighter,
  fighters: readonly InternalFighter[],
  phase: MatchPhase,
  tick: number,
  events: CombatEvent[],
): void {
  const f = owner.state;
  for (let i = f.zones.length - 1; i >= 0; i--) {
    const zone = f.zones[i];
    if (!zone) continue;
    const meta = owner.zoneMeta.get(zone.id);

    zone.remainingFrames -= 1;
    if (phase === 'fighting' && zone.kind !== 'smoke_screen') {
      for (const opponent of fighters) {
        if (!isOpponent(owner, opponent)) continue;
        const opp = opponent.state;
        const counters = meta?.damageTickCounters;

        if (zone.kind === 'hot_oil') {
          const inside =
            opp.grounded && opp.hp > 0 &&
            horizontalDistance(opp.position, zone.position) <= zone.radius;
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
            if (counters && opp.invulnerableFrames === 0 && !opponent.juggleInvulnerable &&
              advanceDamageCounter(counters, opp.slot, CORE_CONSTANTS.HOT_OIL_DAMAGE_INTERVAL)) {
              applyZoneDamage(owner, opponent, CORE_CONSTANTS.HOT_OIL_DAMAGE);
              if (!f.eliminated) onChefOilDamageTick(owner, tick, events);
            }
          } else if (counters) {
            counters[opp.slot] = 0;
          }
        } else if (zone.kind === 'arc_coil') {
          const affected = isOpponentAffectedByZone(opponent, zone) && opp.action.state !== 'guard';
          if (fighters.length === 2) {
            if (affected && isArcCoilPulseFrame(zone)) applyArcCoilPulse(owner, opponent, tick, events);
          } else if (counters) {
            const exposure = affected ? (counters[opp.slot] ?? 0) + 1 : 0;
            counters[opp.slot] = exposure;
            if (exposure >= CORE_CONSTANTS.ARC_COIL_FIRST_PULSE &&
              (exposure - CORE_CONSTANTS.ARC_COIL_FIRST_PULSE) % CORE_CONSTANTS.ARC_COIL_PULSE_INTERVAL === 0) {
              applyArcCoilPulse(owner, opponent, tick, events);
            }
          }
        } else {
          updateExpansionZone(owner, opponent, zone, tick, events);
        }
      }
    }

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

function advanceDamageCounter(counters: number[], slot: FighterSlot, interval: number): boolean {
  const next = (counters[slot] ?? 0) + 1;
  counters[slot] = next === interval ? 0 : next;
  return next === interval;
}

/** 新增區域的作用條件：對手在地面、在區內、未 KO，且非躺地／無敵／浮空無敵。 */
function isOpponentAffectedByZone(opponent: InternalFighter, zone: GroundZoneState<FighterSlot>): boolean {
  const opp = opponent.state;
  if (!opp.grounded || opp.hp <= 0) return false;
  if (horizontalDistance(opp.position, zone.position) > zone.radius) return false;
  return !isDefenderUnhittable(opponent);
}

function updateExpansionZone(
  owner: InternalFighter,
  opponent: InternalFighter,
  zone: GroundZoneState<FighterSlot>,
  tick: number,
  events: CombatEvent[],
): void {
  const f = owner.state;
  const opp = opponent.state;
  const counters = owner.zoneMeta.get(zone.id)?.damageTickCounters;
  const affected = isOpponentAffectedByZone(opponent, zone);

  switch (zone.kind) {
    case 'oil_slick':
      if (affected) {
        applyStatusEffect(
          opp,
          'chill_slow',
          CORE_CONSTANTS.OIL_SLICK_CHILL_FRAMES,
          CORE_CONSTANTS.OIL_SLICK_CHILL_MAGNITUDE,
          f.slot,
          tick,
          events,
        );
      }
      break;

    case 'steam_cloud':
      // 擁有者在區內時對手失去面向追蹤（movement.ts）；對手在區內每 20 幀扣 2 hp
      if (counters) {
        if (!affected) counters[opp.slot] = 0;
        else if (advanceDamageCounter(counters, opp.slot, CORE_CONSTANTS.STEAM_CLOUD_DAMAGE_INTERVAL)) {
          applyZoneDamage(owner, opponent, CORE_CONSTANTS.STEAM_CLOUD_DAMAGE);
        }
      }
      break;

    case 'cryo_field':
      if (affected) {
        applyStatusEffect(
          opp,
          'chill_slow',
          CORE_CONSTANTS.CRYO_FIELD_CHILL_FRAMES,
          CORE_CONSTANTS.CRYO_FIELD_CHILL_MAGNITUDE,
          f.slot,
          tick,
          events,
        );
        if (counters && advanceDamageCounter(counters, opp.slot, CORE_CONSTANTS.CRYO_FIELD_DAMAGE_INTERVAL)) {
          applyZoneDamage(owner, opponent, CORE_CONSTANTS.CRYO_FIELD_DAMAGE);
        }
      } else if (counters) {
        counters[opp.slot] = 0;
      }
      break;

    default:
      // arc_coil 於遞減後處理脈衝；hot_oil／smoke_screen 由呼叫端處理
      break;
  }
}
