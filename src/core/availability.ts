/**
 * 招式可用性檢查（核心與 AI 共用，僅讀取公開 FighterState，SPEC §1）。
 */

import { COMBAT_BASELINE } from '../types/combat';
import type { AttackActionState, DeepReadonly, MultiFighterState as FighterState } from '../types/combat';
import { CORE_CONSTANTS } from './constants';

export function canStartMove(fighter: DeepReadonly<FighterState>, slot: AttackActionState): boolean {
  if (fighter.eliminated) return false;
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
    // 12-expansion（docs/expansion-12-spec.md §3「消耗與可用性」）
    case 'police':
      if (slot === 'skill_3') return fighter.mechanic.value >= CORE_CONSTANTS.POLICE_RIOT_SKILL3_COST;
      return true;
    case 'mechanic':
      return true;
    case 'electrician':
      // skill_2 不足 25 仍可施放（弱化）；ultimate 只需滿氣（電容 < 50 弱化）
      if (slot === 'skill_1') return fighter.mechanic.value >= CORE_CONSTANTS.ELECTRICIAN_SKILL1_COST;
      return true;
    case 'courier':
      return true;
    case 'boxer':
      if (slot === 'skill_3') {
        return (
          fighter.mechanic.value >= CORE_CONSTANTS.BOXER_RHYTHM_SKILL3_COST &&
          !fighter.statusEffects.some((s) => s.kind === 'adrenaline')
        );
      }
      return true;
    case 'barista':
      // skill_1 不足 35 仍可施放（弱化）；ultimate 只需滿氣（蒸氣壓 < 50 弱化）
      if (slot === 'skill_2') return fighter.mechanic.value >= CORE_CONSTANTS.BARISTA_STEAM_SKILL2_COST;
      return true;
    case 'lumberjack':
      if (slot === 'skill_3') return fighter.mechanic.value >= CORE_CONSTANTS.LUMBERJACK_TIMBER_SKILL3_COST;
      return true;
    case 'scientist':
      // skill_2 不足 25 仍可施放（弱化）；ultimate 只需滿氣（液氮 < 50 弱化）
      if (slot === 'skill_1') return fighter.mechanic.value >= CORE_CONSTANTS.SCIENTIST_CRYO_SKILL1_COST;
      if (slot === 'skill_3') return fighter.mechanic.value >= CORE_CONSTANTS.SCIENTIST_CRYO_SKILL3_COST;
      return true;
  }
}
