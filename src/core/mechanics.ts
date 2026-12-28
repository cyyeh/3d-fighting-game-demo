/**
 * 12 職業專屬機制更新與事件（SPEC §6.3, §6.6；新增 8 職業見 docs/expansion-12-spec.md §3）。
 */

import { SIMULATION_HZ } from '../types/combat';
import type { MultiCombatEvent as CombatEvent, FighterMechanicKind, MultiFighterState as FighterState, MoveId } from '../types/combat';
import { CORE_CONSTANTS } from './constants';
import type { InternalFighter } from './fighter';
import { FIGHTER_TUNING } from './frameData';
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
  if (f.fighterId !== 'worker' || internal.activeMoveData?.armorIgnoresHelmet) {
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

    default:
      updateExpansionMechanic(internal, tick, events);
      break;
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

// ---------------------------------------------------------------------------
// 12-expansion：新增 8 職業機制（docs/expansion-12-spec.md §3）
// ---------------------------------------------------------------------------

/** 數值 = 100 即強化（active）、低於 100 解除的機制。 */
const FULL_ACTIVE_KINDS: ReadonlySet<FighterMechanicKind> = new Set<FighterMechanicKind>([
  'riot_stance',
  'delivery_combo',
  'ring_rhythm',
  'timber_momentum',
]);

/** 盾類招式（警員防線韌性命中 +5）。 */
const POLICE_SHIELD_MOVES: ReadonlySet<MoveId> = new Set<MoveId>([
  'police:light_2',
  'police:heavy',
  'police:skill_1',
  'police:skill_3',
  'police:ultimate',
]);

/** 會使用／消耗蒸氣壓的招式（期間不回充）。 */
const BARISTA_STEAM_MOVES: ReadonlySet<MoveId> = new Set<MoveId>([
  'barista:skill_1',
  'barista:skill_2',
  'barista:ultimate',
]);

/** 會使用／消耗液氮的招式（期間不回充）。 */
const SCIENTIST_CRYO_MOVES: ReadonlySet<MoveId> = new Set<MoveId>([
  'scientist:skill_1',
  'scientist:skill_2',
  'scientist:skill_3',
  'scientist:ultimate',
]);

function pushMechanicEvent(
  f: FighterState,
  change: 'full' | 'depleted' | 'activated' | 'deactivated',
  tick: number,
  events: CombatEvent[],
): void {
  events.push({ type: 'mechanic', tick, slot: f.slot, mechanic: f.mechanic.kind, change });
}

/**
 * 設定新增職業的機制數值（夾限 0–max）並發出事件：
 * 非滿 → 滿發 `full`，歸零發 `depleted`；FULL_ACTIVE_KINDS 依「值 = 100」同步 active（activated / deactivated）；
 * 低溫液氮槽歸零時進入 180 幀冷卻。
 */
export function setMechanicValue(
  internal: InternalFighter,
  next: number,
  tick: number,
  events: CombatEvent[],
): void {
  const f = internal.state;
  const m = f.mechanic;
  const prev = m.value;
  const v = Math.max(0, Math.min(m.max, next));
  if (v === prev) return;
  m.value = v;

  const becameFull = prev < m.max && v >= m.max;
  const becameEmpty = prev > 0 && v <= 0;
  const tracksFull = FULL_ACTIVE_KINDS.has(m.kind);

  if (becameFull) {
    pushMechanicEvent(f, 'full', tick, events);
    if (tracksFull && !m.active) {
      m.active = true;
      pushMechanicEvent(f, 'activated', tick, events);
    }
  } else if (tracksFull && m.active && v < m.max) {
    m.active = false;
    pushMechanicEvent(f, 'deactivated', tick, events);
  }

  if (becameEmpty) {
    pushMechanicEvent(f, 'depleted', tick, events);
    if (m.kind === 'cryo_gauge') {
      m.cooldownFrames = CORE_CONSTANTS.SCIENTIST_CRYO_DEPLETED_COOLDOWN;
    }
  }
}

function addMechanicValue(internal: InternalFighter, amount: number, tick: number, events: CombatEvent[]): void {
  setMechanicValue(internal, internal.state.mechanic.value + amount, tick, events);
}

/** 汽修技師扭力增壓：超載中不再累積；達 100 進入 300 幀超載。 */
function addTorque(internal: InternalFighter, amount: number, tick: number, events: CombatEvent[]): void {
  const f = internal.state;
  const m = f.mechanic;
  internal.mechanicIdleFrames = 0;
  if (m.active) return;
  addMechanicValue(internal, amount, tick, events);
  if (m.value >= m.max) {
    m.active = true;
    m.cooldownFrames = CORE_CONSTANTS.MECHANIC_OVERDRIVE_FRAMES;
    pushMechanicEvent(f, 'activated', tick, events);
  }
}

/**
 * 攻方近戰接觸：`hit`（命中）、`absorbed`（被霸體吸收，仍算命中）、`guarded`（被防）。
 * 驅動警員盾擊 +5、技師 +10／+4、電工 +6、外送員 +8、拳擊手 +12／+6、伐木工 +12。
 */
export function onExpansionMeleeContact(
  attacker: InternalFighter,
  moveId: MoveId,
  result: 'hit' | 'absorbed' | 'guarded',
  tick: number,
  events: CombatEvent[],
): void {
  const f = attacker.state;
  const connected = result !== 'guarded';
  switch (f.fighterId) {
    case 'police':
      if (connected && POLICE_SHIELD_MOVES.has(moveId)) {
        addMechanicValue(attacker, CORE_CONSTANTS.POLICE_RIOT_SHIELD_HIT_GAIN, tick, events);
      }
      break;
    case 'mechanic':
      addTorque(
        attacker,
        connected ? CORE_CONSTANTS.MECHANIC_TORQUE_HIT_GAIN : CORE_CONSTANTS.MECHANIC_TORQUE_GUARDED_GAIN,
        tick,
        events,
      );
      break;
    case 'electrician':
      if (connected) addMechanicValue(attacker, CORE_CONSTANTS.ELECTRICIAN_VOLTAGE_HIT_GAIN, tick, events);
      break;
    case 'courier':
      if (connected) addMechanicValue(attacker, CORE_CONSTANTS.COURIER_DELIVERY_HIT_GAIN, tick, events);
      break;
    case 'boxer':
      if (connected) {
        const chained = attacker.mechanicIdleFrames <= CORE_CONSTANTS.BOXER_RHYTHM_CHAIN_WINDOW;
        attacker.mechanicIdleFrames = 0;
        addMechanicValue(
          attacker,
          chained ? CORE_CONSTANTS.BOXER_RHYTHM_CHAIN_GAIN : CORE_CONSTANTS.BOXER_RHYTHM_BASE_GAIN,
          tick,
          events,
        );
      }
      break;
    case 'lumberjack':
      if (connected) {
        attacker.mechanicIdleFrames = 0;
        addMechanicValue(attacker, CORE_CONSTANTS.LUMBERJACK_TIMBER_HIT_GAIN, tick, events);
      }
      break;
    default:
      break;
  }
}

/** 守方成功防禦（近戰或投射物）：警員防線韌性 +10。 */
export function onExpansionGuardSuccess(defender: InternalFighter, tick: number, events: CombatEvent[]): void {
  if (defender.state.fighterId === 'police') {
    addMechanicValue(defender, CORE_CONSTANTS.POLICE_RIOT_GUARD_GAIN, tick, events);
  }
}

/** 守方受擊（非防禦、非霸體吸收）：外送員準點動能 −20。 */
export function onExpansionHitTaken(defender: InternalFighter, tick: number, events: CombatEvent[]): void {
  if (defender.state.fighterId === 'courier') {
    addMechanicValue(defender, -CORE_CONSTANTS.COURIER_DELIVERY_TAKEN_LOSS, tick, events);
  }
}

/** 守方霸體吸收一擊：伐木工巨木慣性 +8。 */
export function onExpansionArmorAbsorb(defender: InternalFighter, tick: number, events: CombatEvent[]): void {
  if (defender.state.fighterId === 'lumberjack') {
    defender.mechanicIdleFrames = 0;
    addMechanicValue(defender, CORE_CONSTANTS.LUMBERJACK_TIMBER_ARMOR_GAIN, tick, events);
  }
}

export interface MoveResourceResult {
  /** 本次為機制強化版（外送員強化甩尾、伐木工強化震地劈）。 */
  enhanced: boolean;
  /** 資源不足的弱化版（電工拉弧、咖啡師蒸氣、研究員噴流、範圍／投射必殺）。 */
  weak: boolean;
}

/**
 * 新增 8 職業出招當幀的資源扣減（docs/expansion-12-spec.md §3「消耗與可用性」）。
 * 招式變體（variants.ts）已在扣減前依原始機制狀態挑選。
 */
export function consumeExpansionMoveResources(
  internal: InternalFighter,
  moveId: MoveId,
  tick: number,
  events: CombatEvent[],
): MoveResourceResult {
  const m = internal.state.mechanic;
  const v = m.value;
  const result: MoveResourceResult = { enhanced: false, weak: false };
  switch (moveId) {
    case 'police:skill_3':
      setMechanicValue(internal, v - CORE_CONSTANTS.POLICE_RIOT_SKILL3_COST, tick, events);
      break;
    case 'electrician:skill_1':
      setMechanicValue(internal, v - CORE_CONSTANTS.ELECTRICIAN_SKILL1_COST, tick, events);
      break;
    case 'electrician:skill_2':
      result.weak = v < CORE_CONSTANTS.ELECTRICIAN_SKILL2_COST;
      setMechanicValue(internal, v - CORE_CONSTANTS.ELECTRICIAN_SKILL2_COST, tick, events);
      break;
    case 'electrician:ultimate':
      result.weak = v < CORE_CONSTANTS.ELECTRICIAN_ULT_MIN_FULL;
      setMechanicValue(internal, 0, tick, events);
      break;
    case 'courier:skill_1':
      if (m.active) {
        result.enhanced = true;
        setMechanicValue(internal, 0, tick, events);
      }
      break;
    case 'boxer:skill_3':
      setMechanicValue(internal, v - CORE_CONSTANTS.BOXER_RHYTHM_SKILL3_COST, tick, events);
      break;
    case 'barista:skill_1':
      internal.mechanicIdleFrames = 0;
      result.weak = v < CORE_CONSTANTS.BARISTA_STEAM_SKILL1_COST;
      setMechanicValue(internal, v - CORE_CONSTANTS.BARISTA_STEAM_SKILL1_COST, tick, events);
      break;
    case 'barista:skill_2':
      internal.mechanicIdleFrames = 0;
      setMechanicValue(internal, v - CORE_CONSTANTS.BARISTA_STEAM_SKILL2_COST, tick, events);
      break;
    case 'barista:ultimate':
      internal.mechanicIdleFrames = 0;
      result.weak = v < CORE_CONSTANTS.BARISTA_STEAM_ULT_MIN_FULL;
      setMechanicValue(internal, 0, tick, events);
      break;
    case 'lumberjack:skill_2':
      if (m.active) {
        result.enhanced = true;
        setMechanicValue(internal, 0, tick, events);
      }
      break;
    case 'lumberjack:skill_3':
      setMechanicValue(internal, v - CORE_CONSTANTS.LUMBERJACK_TIMBER_SKILL3_COST, tick, events);
      break;
    case 'scientist:skill_1':
      internal.mechanicIdleFrames = 0;
      setMechanicValue(internal, v - CORE_CONSTANTS.SCIENTIST_CRYO_SKILL1_COST, tick, events);
      break;
    case 'scientist:skill_2':
      internal.mechanicIdleFrames = 0;
      result.weak = v < CORE_CONSTANTS.SCIENTIST_CRYO_SKILL2_COST;
      setMechanicValue(internal, v - CORE_CONSTANTS.SCIENTIST_CRYO_SKILL2_COST, tick, events);
      break;
    case 'scientist:skill_3':
      internal.mechanicIdleFrames = 0;
      setMechanicValue(internal, v - CORE_CONSTANTS.SCIENTIST_CRYO_SKILL3_COST, tick, events);
      break;
    case 'scientist:ultimate':
      internal.mechanicIdleFrames = 0;
      result.weak = v < CORE_CONSTANTS.SCIENTIST_CRYO_ULT_MIN_FULL;
      setMechanicValue(internal, 0, tick, events);
      break;
    default:
      break;
  }
  return result;
}

/** 招式本身的機制增減事件（MoveSpawn.mechanicDelta，例：絕緣閃步電容 +10）。 */
export function applyMoveMechanicDelta(
  internal: InternalFighter,
  delta: number,
  tick: number,
  events: CombatEvent[],
): void {
  addMechanicValue(internal, delta, tick, events);
}

/** 外送員是否「移動或衝刺且水平速度 ≥ 走速 80%」。 */
function isCourierMovingFast(internal: InternalFighter): boolean {
  const f = internal.state;
  const tuning = FIGHTER_TUNING[f.fighterId];
  const threshold = tuning.walkSpeed * CORE_CONSTANTS.COURIER_DELIVERY_MOVE_SPEED_RATIO;
  const state = f.action.state;
  if (state === 'dash') {
    const frame = f.action.frame;
    if (frame < CORE_CONSTANTS.DASH_MOTION_START_FRAME || frame > CORE_CONSTANTS.DASH_MOTION_END_FRAME) {
      return false;
    }
    const frames = CORE_CONSTANTS.DASH_MOTION_END_FRAME - CORE_CONSTANTS.DASH_MOTION_START_FRAME + 1;
    const dashSpeed = ((tuning.dashDistance * internal.dashScale) / frames) * SIMULATION_HZ;
    return dashSpeed >= threshold;
  }
  if (state === 'move' || state === 'jump') {
    return Math.hypot(f.velocity.x, f.velocity.z) >= threshold - 1e-9;
  }
  return false;
}

function hasOwnProjectileOf(f: FighterState, kinds: readonly string[]): boolean {
  return f.projectiles.some((p) => kinds.includes(p.kind));
}

/** 步驟 9：新增 8 職業的機制時間推進（僅 fighting 階段）。 */
function updateExpansionMechanic(internal: InternalFighter, tick: number, events: CombatEvent[]): void {
  const f = internal.state;
  const m = f.mechanic;
  const perFrame = (perSec: number): number => perSec / SIMULATION_HZ;

  switch (f.fighterId) {
    case 'police':
      // 防線韌性：無自然衰減
      break;

    case 'mechanic': {
      if (m.active) {
        if (m.cooldownFrames > 0) m.cooldownFrames -= 1;
        if (m.cooldownFrames === 0) {
          m.active = false;
          pushMechanicEvent(f, 'deactivated', tick, events);
          setMechanicValue(internal, 0, tick, events);
          internal.mechanicIdleFrames = 0;
        }
        break;
      }
      internal.mechanicIdleFrames += 1;
      if (internal.mechanicIdleFrames > CORE_CONSTANTS.MECHANIC_TORQUE_DECAY_DELAY && m.value > 0) {
        addMechanicValue(internal, -perFrame(CORE_CONSTANTS.MECHANIC_TORQUE_DECAY_PER_SEC), tick, events);
      }
      break;
    }

    case 'electrician':
      if (m.value < m.max) {
        addMechanicValue(internal, perFrame(CORE_CONSTANTS.ELECTRICIAN_VOLTAGE_REGEN_PER_SEC), tick, events);
      }
      break;

    case 'courier': {
      if (isCourierMovingFast(internal)) {
        internal.mechanicIdleFrames = 0;
        if (m.value < m.max) {
          addMechanicValue(internal, perFrame(CORE_CONSTANTS.COURIER_DELIVERY_MOVE_GAIN_PER_SEC), tick, events);
        }
      } else {
        internal.mechanicIdleFrames += 1;
        if (internal.mechanicIdleFrames > CORE_CONSTANTS.COURIER_DELIVERY_IDLE_DELAY && m.value > 0) {
          addMechanicValue(internal, -perFrame(CORE_CONSTANTS.COURIER_DELIVERY_DECAY_PER_SEC), tick, events);
        }
      }
      break;
    }

    case 'boxer':
      internal.mechanicIdleFrames += 1;
      if (internal.mechanicIdleFrames > CORE_CONSTANTS.BOXER_RHYTHM_DECAY_DELAY && m.value > 0) {
        addMechanicValue(internal, -perFrame(CORE_CONSTANTS.BOXER_RHYTHM_DECAY_PER_SEC), tick, events);
      }
      break;

    case 'barista': {
      const usingSteam =
        (f.action.moveId !== null && BARISTA_STEAM_MOVES.has(f.action.moveId)) ||
        hasOwnProjectileOf(f, ['steam_blast']);
      if (usingSteam) {
        internal.mechanicIdleFrames = 0;
      } else {
        internal.mechanicIdleFrames += 1;
        if (internal.mechanicIdleFrames > CORE_CONSTANTS.BARISTA_STEAM_REGEN_DELAY && m.value < m.max) {
          addMechanicValue(internal, perFrame(CORE_CONSTANTS.BARISTA_STEAM_REGEN_PER_SEC), tick, events);
        }
      }
      break;
    }

    case 'lumberjack':
      internal.mechanicIdleFrames += 1;
      if (internal.mechanicIdleFrames > CORE_CONSTANTS.LUMBERJACK_TIMBER_DECAY_DELAY && m.value > 0) {
        addMechanicValue(internal, -perFrame(CORE_CONSTANTS.LUMBERJACK_TIMBER_DECAY_PER_SEC), tick, events);
      }
      break;

    case 'scientist': {
      if (m.cooldownFrames > 0) m.cooldownFrames -= 1;
      const usingCryo =
        (f.action.moveId !== null && SCIENTIST_CRYO_MOVES.has(f.action.moveId)) ||
        hasOwnProjectileOf(f, ['cryo_flask', 'cryo_beam']);
      if (usingCryo) {
        internal.mechanicIdleFrames = 0;
      } else {
        internal.mechanicIdleFrames += 1;
      }
      if (
        m.cooldownFrames === 0 &&
        internal.mechanicIdleFrames > CORE_CONSTANTS.SCIENTIST_CRYO_REGEN_DELAY &&
        m.value < m.max
      ) {
        addMechanicValue(internal, perFrame(CORE_CONSTANTS.SCIENTIST_CRYO_REGEN_PER_SEC), tick, events);
      }
      break;
    }

    default:
      break;
  }
}
