/**
 * 四職業專屬機制更新與事件（SPEC §6.3, §6.6）。
 */

import { SIMULATION_HZ } from '../types/combat';
import type { CombatEvent } from '../types/combat';
import { CORE_CONSTANTS } from './constants';
import type { InternalFighter } from './fighter';
import { hasStatus, removeStatusEffect } from './status';

function addChefHeat(internal: InternalFighter, amount: number, tick: number, events: CombatEvent[]): void {
  const f = internal.state;
  if (f.fighterId !== 'chef') return;
  internal.framesSinceHeatGain = 0;
  const prev = f.mechanic.value;
  const next = Math.min(f.mechanic.max, prev + amount);
  f.mechanic.value = next;

  if (prev < f.mechanic.max && next >= f.mechanic.max) {
    events.push({
      type: 'mechanic',
      tick,
      slot: f.slot,
      mechanic: 'heat',
      change: 'full',
    });
    if (!f.mechanic.active) {
      f.mechanic.active = true;
      events.push({
        type: 'mechanic',
        tick,
        slot: f.slot,
        mechanic: 'heat',
        change: 'activated',
      });
    }
  }
}

export function onChefMeleeHit(internal: InternalFighter, tick: number, events: CombatEvent[]): void {
  addChefHeat(internal, CORE_CONSTANTS.CHEF_HEAT_MELEE_GAIN, tick, events);
}

export function onChefOilDamageTick(internal: InternalFighter, tick: number, events: CombatEvent[]): void {
  addChefHeat(internal, CORE_CONSTANTS.CHEF_HEAT_OIL_GAIN, tick, events);
}

/** 滿火候施放猛火翻炒時消耗火候並回傳是否為強化版本。 */
export function consumeChefHeatForSkill2(internal: InternalFighter, tick: number, events: CombatEvent[]): boolean {
  const f = internal.state;
  if (f.fighterId !== 'chef' || !f.mechanic.active) return false;
  f.mechanic.value = 0;
  f.mechanic.active = false;
  events.push({
    type: 'mechanic',
    tick,
    slot: f.slot,
    mechanic: 'heat',
    change: 'deactivated',
  });
  events.push({
    type: 'mechanic',
    tick,
    slot: f.slot,
    mechanic: 'heat',
    change: 'depleted',
  });
  return true;
}

/** 消防員施放水柱或必殺時消耗水壓；回傳是否處於水壓不足（弱化）狀態。 */
export function consumeFirefighterWater(
  internal: InternalFighter,
  kind: 'water_jet' | 'water_dragon',
  tick: number,
  events: CombatEvent[],
): boolean {
  const f = internal.state;
  if (f.fighterId !== 'firefighter') return false;
  internal.waterRegenDelay = CORE_CONSTANTS.FIREFIGHTER_WATER_REGEN_DELAY;
  const prev = f.mechanic.value;
  if (kind === 'water_jet') {
    const weak = prev < CORE_CONSTANTS.FIREFIGHTER_WATER_SKILL1_COST;
    const next = Math.max(0, prev - CORE_CONSTANTS.FIREFIGHTER_WATER_SKILL1_COST);
    f.mechanic.value = next;
    if (prev > 0 && next === 0) {
      events.push({
        type: 'mechanic',
        tick,
        slot: f.slot,
        mechanic: 'water_pressure',
        change: 'depleted',
      });
    }
    return weak;
  } else {
    const weak = prev < CORE_CONSTANTS.FIREFIGHTER_WATER_ULT_MIN_FULL;
    f.mechanic.value = 0;
    if (prev > 0) {
      events.push({
        type: 'mechanic',
        tick,
        slot: f.slot,
        mechanic: 'water_pressure',
        change: 'depleted',
      });
    }
    return weak;
  }
}

export function addSurgeonAed(internal: InternalFighter, amount: number, tick: number, events: CombatEvent[]): void {
  const f = internal.state;
  if (f.fighterId !== 'surgeon') return;
  const prev = f.mechanic.value;
  const next = Math.min(f.mechanic.max, prev + amount);
  f.mechanic.value = next;
  if (prev < f.mechanic.max && next >= f.mechanic.max) {
    events.push({
      type: 'mechanic',
      tick,
      slot: f.slot,
      mechanic: 'defib_charge',
      change: 'full',
    });
  }
}

export function consumeSurgeonAedForSkill2(internal: InternalFighter, tick: number, events: CombatEvent[]): void {
  const f = internal.state;
  if (f.fighterId !== 'surgeon') return;
  const prev = f.mechanic.value;
  const next = Math.max(0, prev - CORE_CONSTANTS.SURGEON_AED_SKILL2_COST);
  f.mechanic.value = next;
  if (prev > 0 && next === 0) {
    events.push({
      type: 'mechanic',
      tick,
      slot: f.slot,
      mechanic: 'defib_charge',
      change: 'depleted',
    });
  }
}

/**
 * 建築工人安全帽耐久扣減（SPEC §6.3）。
 * 回傳 true 表示安全帽成功吸收（仍有耐久）；false 表示耐久歸零、霸體立即失效（該擊照常結算）。
 */
export function absorbWithWorkerHelmet(
  internal: InternalFighter,
  rawDamage: number,
  tick: number,
  events: CombatEvent[],
): boolean {
  const f = internal.state;
  if (internal.activeMoveData?.armorIgnoresHelmet) {
    return true;
  }
  const cost = rawDamage * CORE_CONSTANTS.WORKER_HELMET_DURABILITY_RATIO;
  const prev = f.mechanic.value;
  const next = prev - cost;
  if (next <= 0) {
    f.mechanic.value = 0;
    f.mechanic.cooldownFrames = CORE_CONSTANTS.WORKER_HELMET_COOLDOWN_FRAMES;
    if (f.mechanic.active) {
      f.mechanic.active = false;
      events.push({
        type: 'mechanic',
        tick,
        slot: f.slot,
        mechanic: 'helmet_integrity',
        change: 'deactivated',
      });
    }
    if (prev > 0) {
      events.push({
        type: 'mechanic',
        tick,
        slot: f.slot,
        mechanic: 'helmet_integrity',
        change: 'depleted',
      });
    }
    removeStatusEffect(f, 'super_armor', tick, events);
    return false;
  }

  f.mechanic.value = next;
  return true;
}

/** 每 tick 步驟 9：職業機制時間推進、氣量與防禦值回復。 */
export function updateFighterMechanicsAndRegen(
  internal: InternalFighter,
  tick: number,
  events: CombatEvent[],
): void {
  const f = internal.state;

  // 防禦值回復（SPEC §3）
  if (f.action.state !== 'guard_break') {
    internal.framesSinceGuardDamage += 1;
    if (internal.framesSinceGuardDamage > CORE_CONSTANTS.GUARD_REGEN_DELAY && f.guard < f.maxGuard) {
      f.guard = Math.min(f.maxGuard, f.guard + CORE_CONSTANTS.GUARD_REGEN_PER_SEC / SIMULATION_HZ);
    }
  }

  // 消防員煙霧反擊倒數
  if (internal.smokeCounterFrames > 0) {
    internal.smokeCounterFrames -= 1;
  }

  // 職業專屬機制
  switch (f.fighterId) {
    case 'chef': {
      internal.framesSinceHeatGain += 1;
      if (internal.framesSinceHeatGain > CORE_CONSTANTS.CHEF_HEAT_DECAY_DELAY && f.mechanic.value > 0) {
        const prev = f.mechanic.value;
        const wasActive = f.mechanic.active;
        const next = Math.max(0, prev - CORE_CONSTANTS.CHEF_HEAT_DECAY_PER_SEC / SIMULATION_HZ);
        f.mechanic.value = next;
        if (wasActive && next < f.mechanic.max) {
          f.mechanic.active = false;
          events.push({
            type: 'mechanic',
            tick,
            slot: f.slot,
            mechanic: 'heat',
            change: 'deactivated',
          });
        }
        if (prev > 0 && next === 0) {
          events.push({
            type: 'mechanic',
            tick,
            slot: f.slot,
            mechanic: 'heat',
            change: 'depleted',
          });
        }
      }
      break;
    }

    case 'firefighter': {
      const spraying =
        f.action.moveId === 'firefighter:skill_1' ||
        f.action.moveId === 'firefighter:ultimate' ||
        f.projectiles.some((p) => p.kind === 'water_jet' || p.kind === 'water_dragon');
      if (spraying) {
        internal.waterRegenDelay = CORE_CONSTANTS.FIREFIGHTER_WATER_REGEN_DELAY;
      } else if (internal.waterRegenDelay > 0) {
        internal.waterRegenDelay -= 1;
      } else if (f.mechanic.value < f.mechanic.max) {
        const prev = f.mechanic.value;
        const next = Math.min(f.mechanic.max, prev + CORE_CONSTANTS.FIREFIGHTER_WATER_REGEN_PER_SEC / SIMULATION_HZ);
        f.mechanic.value = next;
        if (prev < f.mechanic.max && next >= f.mechanic.max) {
          events.push({
            type: 'mechanic',
            tick,
            slot: f.slot,
            mechanic: 'water_pressure',
            change: 'full',
          });
        }
      }
      break;
    }

    case 'surgeon': {
      if (f.mechanic.value < f.mechanic.max) {
        addSurgeonAed(internal, CORE_CONSTANTS.SURGEON_AED_REGEN_PER_SEC / SIMULATION_HZ, tick, events);
      }
      break;
    }

    case 'worker': {
      if (f.mechanic.cooldownFrames > 0) {
        f.mechanic.cooldownFrames -= 1;
        if (f.mechanic.cooldownFrames === 0) {
          f.mechanic.value = CORE_CONSTANTS.WORKER_HELMET_RECOVER_VALUE;
        }
      } else if (!hasStatus(f, 'super_armor') && f.mechanic.value < f.mechanic.max) {
        const prev = f.mechanic.value;
        const next = Math.min(f.mechanic.max, prev + CORE_CONSTANTS.WORKER_HELMET_REGEN_PER_SEC / SIMULATION_HZ);
        f.mechanic.value = next;
        if (prev < f.mechanic.max && next >= f.mechanic.max) {
          events.push({
            type: 'mechanic',
            tick,
            slot: f.slot,
            mechanic: 'helmet_integrity',
            change: 'full',
          });
        }
      }
      break;
    }
  }
}

/** 增加氣量並在跨過滿氣門檻時發 meter_full。 */
export function addMeter(
  internal: InternalFighter,
  amount: number,
  tick: number,
  events: CombatEvent[],
): void {
  if (amount <= 0) return;
  const f = internal.state;
  const prev = f.meter;
  const next = Math.min(f.maxMeter, prev + amount);
  f.meter = next;
  if (prev < f.maxMeter && next >= f.maxMeter) {
    events.push({
      type: 'meter_full',
      tick,
      slot: f.slot,
    });
  }
}
