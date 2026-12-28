/**
 * 狀態效果管理（burn_slow、paralysis、adrenaline、super_armor、chill_slow、fortify）。
 * 新狀態規則見 docs/expansion-12-spec.md §4.1。
 */

import type {
  FighterSlot,
  MultiCombatEvent as CombatEvent,
  DeepReadonly,
  MultiFighterState as FighterState,
  StatusEffectKind,
  StatusEffectState,
} from '../types/combat';
import { CORE_CONSTANTS } from './constants';
import type { InternalFighter } from './fighter';

export function hasStatus(fighter: DeepReadonly<FighterState>, kind: StatusEffectKind): boolean {
  return fighter.statusEffects.some((s) => s.kind === kind);
}

export function getStatus(
  fighter: DeepReadonly<FighterState>,
  kind: StatusEffectKind,
): DeepReadonly<StatusEffectState<FighterSlot>> | undefined {
  return fighter.statusEffects.find((s) => s.kind === kind);
}

/** 狀態 magnitude（未掛上 = 0）。 */
export function statusMagnitude(fighter: DeepReadonly<FighterState>, kind: StatusEffectKind): number {
  for (const s of fighter.statusEffects) {
    if (s.kind === kind) return s.magnitude;
  }
  return 0;
}

/**
 * 走速倍率：緩速取 burn_slow 與 chill_slow 的較大 magnitude（不相乘）；腎上腺素 ×(1 + magnitude)；
 * 外送員準點動能強化中 ×1.15。
 */
export function walkSpeedFactor(fighter: DeepReadonly<FighterState>): number {
  const slow = Math.max(statusMagnitude(fighter, 'burn_slow'), statusMagnitude(fighter, 'chill_slow'));
  let factor = 1 - slow;
  if (hasStatus(fighter, 'adrenaline')) factor *= 1 + statusMagnitude(fighter, 'adrenaline');
  if (fighter.fighterId === 'courier' && fighter.mechanic.active) {
    factor *= CORE_CONSTANTS.COURIER_DELIVERY_WALK_MULT;
  }
  return factor;
}

/** 衝刺距離倍率：chill_slow ×(1 − magnitude)。 */
export function dashDistanceFactor(fighter: DeepReadonly<FighterState>): number {
  return 1 - statusMagnitude(fighter, 'chill_slow');
}

/** fortify：受到的傷害與削防 ×(1 − magnitude)。 */
export function incomingDamageFactor(fighter: DeepReadonly<FighterState>): number {
  return 1 - statusMagnitude(fighter, 'fortify');
}

/**
 * 新增或刷新狀態效果；僅在首次掛上時發 status_applied。
 * - chill_slow：剩餘幀與 magnitude 皆取大。
 * - paralysis：麻痺中再次被施加只刷新，剩餘幀最多刷新到 60（不縮短既有剩餘）。
 * - 其餘：剩餘幀取大、magnitude 以新值覆寫（沿用首版規則）。
 */
export function applyStatusEffect(
  fighter: FighterState,
  kind: StatusEffectKind,
  durationFrames: number,
  magnitude: number,
  source: FighterSlot,
  tick: number,
  events: CombatEvent[],
): void {
  const existing = fighter.statusEffects.find((s) => s.kind === kind);
  if (existing) {
    if (kind === 'paralysis') {
      const refreshed = Math.min(durationFrames, CORE_CONSTANTS.PARALYSIS_REFRESH_CAP);
      existing.remainingFrames = Math.max(existing.remainingFrames, refreshed);
      existing.totalFrames = Math.max(existing.totalFrames, existing.remainingFrames);
      existing.magnitude = magnitude;
    } else if (kind === 'chill_slow') {
      existing.remainingFrames = Math.max(existing.remainingFrames, durationFrames);
      existing.totalFrames = Math.max(existing.totalFrames, durationFrames);
      existing.magnitude = Math.max(existing.magnitude, magnitude);
    } else {
      existing.remainingFrames = Math.max(existing.remainingFrames, durationFrames);
      existing.totalFrames = Math.max(existing.totalFrames, durationFrames);
      existing.magnitude = magnitude;
    }
    existing.source = source;
    return;
  }
  fighter.statusEffects.push({
    kind,
    remainingFrames: durationFrames,
    totalFrames: durationFrames,
    magnitude,
    source,
  });
  events.push({
    type: 'status_applied',
    tick,
    slot: fighter.slot,
    status: kind,
    durationFrames,
    source,
  });
}

export function removeStatusEffect(
  fighter: FighterState,
  kind: StatusEffectKind,
  tick: number,
  events: CombatEvent[],
): boolean {
  const idx = fighter.statusEffects.findIndex((s) => s.kind === kind);
  if (idx === -1) return false;
  fighter.statusEffects.splice(idx, 1);
  events.push({
    type: 'status_ended',
    tick,
    slot: fighter.slot,
    status: kind,
  });
  return true;
}

/** 遞減非招式區間管理之狀態效果剩餘幀數並移除到期者（super_armor 由 syncSuperArmorStatus 同步）。 */
export function tickStatusEffects(
  fighter: FighterState,
  tick: number,
  events: CombatEvent[],
): void {
  for (let i = fighter.statusEffects.length - 1; i >= 0; i--) {
    const effect = fighter.statusEffects[i];
    if (!effect || effect.kind === 'super_armor') continue;
    effect.remainingFrames -= 1;
    if (effect.remainingFrames <= 0) {
      fighter.statusEffects.splice(i, 1);
      events.push({
        type: 'status_ended',
        tick,
        slot: fighter.slot,
        status: effect.kind,
      });
    }
  }
}

/**
 * 同步招式 armor 區間與 super_armor 狀態效果（SPEC §6.3）。
 * 確保進入／離開霸體區間、招式結束或中斷時皆精準發 status_applied / status_ended 與 mechanic 事件。
 */
export function syncSuperArmorStatus(
  internal: InternalFighter,
  tick: number,
  events: CombatEvent[],
): void {
  const fighter = internal.state;
  const move = internal.activeMoveData;
  const armorRange = move?.armor;
  const frame = fighter.action.frame;

  const helmetAllows =
    move?.armorIgnoresHelmet === true ||
    fighter.fighterId !== 'worker' ||
    (fighter.mechanic.cooldownFrames === 0 && fighter.mechanic.value > 0);

  const shouldHaveArmor =
    armorRange !== undefined &&
    frame >= armorRange[0] &&
    frame <= armorRange[1] &&
    helmetAllows;

  const existing = fighter.statusEffects.find((s) => s.kind === 'super_armor');

  if (shouldHaveArmor && armorRange) {
    const remaining = armorRange[1] - frame + 1;
    const total = armorRange[1] - armorRange[0] + 1;
    const magnitude = Math.round((1 - (move?.armorDamageRatio ?? CORE_CONSTANTS.DEFAULT_ARMOR_DAMAGE_RATIO)) * 100) / 100;
    if (!existing) {
      fighter.statusEffects.push({
        kind: 'super_armor',
        remainingFrames: remaining,
        totalFrames: total,
        magnitude,
        source: fighter.slot,
      });
      events.push({
        type: 'status_applied',
        tick,
        slot: fighter.slot,
        status: 'super_armor',
        durationFrames: total,
        source: fighter.slot,
      });
    } else {
      existing.remainingFrames = remaining;
      existing.totalFrames = total;
      existing.magnitude = magnitude;
    }

    if (fighter.fighterId === 'worker' && !move?.armorIgnoresHelmet && !fighter.mechanic.active) {
      fighter.mechanic.active = true;
      events.push({
        type: 'mechanic',
        tick,
        slot: fighter.slot,
        mechanic: 'helmet_integrity',
        change: 'activated',
      });
    }
  } else {
    if (existing) {
      removeStatusEffect(fighter, 'super_armor', tick, events);
    }
    if (fighter.fighterId === 'worker' && fighter.mechanic.active) {
      fighter.mechanic.active = false;
      events.push({
        type: 'mechanic',
        tick,
        slot: fighter.slot,
        mechanic: 'helmet_integrity',
        change: 'deactivated',
      });
    }
  }
}
