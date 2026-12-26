/**
 * 招式可用性檢查（核心與 AI 共用，僅讀取公開 FighterState，SPEC §1）。
 */

import { COMBAT_BASELINE } from '../types/combat';
import type { AttackActionState, DeepReadonly, FighterState } from '../types/combat';
import { CORE_CONSTANTS } from './constants';

export function canStartMove(fighter: DeepReadonly<FighterState>, slot: AttackActionState): boolean {
  if (!fighter.grounded && slot !== 'light_1' && slot !== 'heavy') {
    return false;
  }

  if (slot === 'ultimate') {
    if (fighter.meter < COMBAT_BASELINE.ultimateMeterCost) return false;
  }

  switch (fighter.fighterId) {
    case 'chef':
      return true;
    case 'firefighter':
      if (slot === 'skill_3') {
        return !fighter.zones.some((z) => z.kind === 'smoke_screen');
      }
      return true;
    case 'surgeon':
      if (slot === 'skill_2') {
        return fighter.mechanic.value >= CORE_CONSTANTS.SURGEON_AED_SKILL2_COST;
      }
      if (slot === 'skill_3') {
        return !fighter.statusEffects.some((s) => s.kind === 'adrenaline');
      }
      return true;
    case 'worker':
      if (slot === 'skill_3') {
        return fighter.mechanic.cooldownFrames === 0 && fighter.mechanic.value > 0;
      }
      return true;
  }
}
