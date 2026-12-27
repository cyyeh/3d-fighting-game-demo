/**
 * PvE AI 策略與意圖決策（支援全部 12 職業，SPEC §9.2–§9.3；擴充基準見 docs/expansion-12-spec.md §5）。
 */

import {
  ATTACK_ACTION_STATES,
  isAttackAction,
  moveIdOf,
} from '../types/combat';
import type { AttackActionState } from '../types/combat';
import { ARENA_GEOMETRY } from '../types/stage';
import { CORE_CONSTANTS } from '../core/constants';
import { computeMoveMeleeReach, getMoveFrameData } from '../core/frameData';
import type { SeededRng } from '../core/rng';
import type { AIObservation } from './perception';
import { BASIC_IDEAL_RANGE, FIGHTER_IDEAL_RANGES } from './profiles';
import type { AIProfile } from './profiles';

export type AIIntent =
  | { readonly kind: 'wait' }
  | { readonly kind: 'approach' }
  | { readonly kind: 'retreat' }
  | { readonly kind: 'move_dir'; readonly dirX: number; readonly dirZ: number }
  | { readonly kind: 'strafe_l' }
  | { readonly kind: 'strafe_r' }
  | { readonly kind: 'hold_guard'; readonly untilOppInstance: number; readonly minFrames: number }
  | { readonly kind: 'evade_dash'; readonly dirX: number; readonly dirZ: number }
  | { readonly kind: 'jump'; readonly dirX: number; readonly dirZ: number }
  | { readonly kind: 'attack'; readonly slot: AttackActionState }
  | { readonly kind: 'combo'; readonly slots: readonly AttackActionState[]; readonly hitConfirmUltimate: boolean };

export interface StrategyMemory {
  lastEvaluatedThreatInstance: number;
  /** 觸及外精準突刺已評估過的對手動作實例。不與威脅記憶共用，避免遠距起手吃掉之後的格擋。 */
  lastEvaluatedPokeInstance: number;
  lastEvaluatedProjectileId: number;
  lastPunishedOppInstance: number;
  lastDecisionTick: number;
  strafeSide: 1 | -1;
}

export function createStrategyMemory(): StrategyMemory {
  return {
    lastEvaluatedThreatInstance: -1,
    lastEvaluatedPokeInstance: -1,
    lastEvaluatedProjectileId: -1,
    lastPunishedOppInstance: -1,
    lastDecisionTick: -999,
    strafeSide: 1,
  };
}

/** 選取觸及內發生最快且可用的招式（供 advanced 懲罰用）。 */
function pickFastestReachableMove(obs: AIObservation): AttackActionState | null {
  let bestSlot: AttackActionState | null = null;
  let bestStartup = Infinity;

  const candidates: readonly AttackActionState[] = ['light_1', 'skill_1', 'skill_2', 'skill_3', 'heavy'];
  for (const slot of candidates) {
    if (!obs.available[slot]) continue;
    const fd = getMoveFrameData(moveIdOf(obs.selfId, slot));
    if (fd.windows.length === 0) continue;
    // 反制架式招式（startup 30–48）非直接懲罰招，跳過避免誤用
    if (fd.counterStance || fd.armorCounterJumpTo !== undefined) continue;
    const reach = computeMoveMeleeReach(fd) + CORE_CONSTANTS.HURTBOX_RADIUS;
    if (obs.distance <= reach && fd.startup < bestStartup) {
      bestStartup = fd.startup;
      bestSlot = slot;
    }
  }
  return bestSlot;
}

function perpendicularDir(dirX: number, dirZ: number, side: 1 | -1): { x: number; z: number } {
  return { x: -dirZ * side, z: dirX * side };
}

/** 選取盡量不撞上競技場邊界的側閃方向。 */
function pickSafePerpendicularDir(
  obs: AIObservation,
  dirX: number,
  dirZ: number,
  preferredSide: 1 | -1,
): { x: number; z: number } {
  const first = perpendicularDir(dirX, dirZ, preferredSide);
  const alt = perpendicularDir(dirX, dirZ, preferredSide === 1 ? -1 : 1);
  const probe = 2.6;
  const r1 = Math.hypot(obs.selfX + first.x * probe, obs.selfZ + first.z * probe);
  const r2 = Math.hypot(obs.selfX + alt.x * probe, obs.selfZ + alt.z * probe);
  if (r1 <= ARENA_GEOMETRY.combatRadius - 0.5 || r1 <= r2) {
    return first;
  }
  return alt;
}

function isMoveInThreatRange(obs: AIObservation): boolean {
  if (!isAttackAction(obs.oppAction)) return false;
  if (obs.oppActionPhase !== 'startup' && obs.oppActionPhase !== 'active') return false;
  if (obs.oppMoveReach <= 0) return false;
  return obs.distance <= obs.oppMoveReach + 0.35;
}

/** 資源依賴型必殺在能量不足時會弱化（半徑／傷害折損），除非殘血斬殺否則優先存滿門檻。 */
function isUltimateWorthwhile(obs: AIObservation): boolean {
  switch (obs.selfId) {
    case 'firefighter':
      return obs.selfMechanicValue >= CORE_CONSTANTS.FIREFIGHTER_WATER_ULT_MIN_FULL || obs.oppHpRatio <= 0.2;
    case 'electrician':
      return obs.selfMechanicValue >= CORE_CONSTANTS.ELECTRICIAN_ULT_MIN_FULL || obs.oppHpRatio <= 0.2;
    case 'barista':
      return obs.selfMechanicValue >= CORE_CONSTANTS.BARISTA_STEAM_ULT_MIN_FULL || obs.oppHpRatio <= 0.2;
    case 'scientist':
      return obs.selfMechanicValue >= CORE_CONSTANTS.SCIENTIST_CRYO_ULT_MIN_FULL || obs.oppHpRatio <= 0.2;
    case 'chef':
    case 'surgeon':
    case 'worker':
    case 'police':
    case 'mechanic':
    case 'courier':
    case 'boxer':
    case 'lumberjack':
      return true;
  }
}

/**
 * 評估當前延遲觀察並產出（或維持）意圖。
 * 防禦與即時威脅每幀檢查；中立進攻依 decisionInterval 節奏切換。
 */
export function decideIntent(
  obs: AIObservation,
  currentIntent: AIIntent,
  profile: AIProfile,
  memory: StrategyMemory,
  rng: SeededRng,
  intentFramesElapsed: number,
): AIIntent {
  if (obs.phase !== 'fighting') {
    return { kind: 'wait' };
  }

  // 1. 若正在維持防禦且威脅尚未結束（或最短格擋幀未滿），持續格擋
  if (currentIntent.kind === 'hold_guard') {
    const arcPulseImminent =
      profile.resourceAware &&
      obs.inEnemyDangerZone &&
      obs.enemyDangerZoneKind === 'arc_coil' &&
      obs.enemyArcCoilFramesToPulse !== null &&
      obs.enemyArcCoilFramesToPulse <= profile.reactionDelay + 4;
    const threatOngoing =
      obs.incomingProjectile !== null ||
      arcPulseImminent ||
      (obs.oppActionInstance === currentIntent.untilOppInstance &&
        isAttackAction(obs.oppAction) &&
        obs.oppActionPhase !== 'recovery');
    if (threatOngoing || intentFramesElapsed < currentIntent.minFrames) {
      return currentIntent;
    }
  }

  // 2. 起身保護期間（advanced）：先防禦避免起身被打
  if (profile.resourceAware && obs.selfAction === 'wakeup') {
    return { kind: 'hold_guard', untilOppInstance: obs.oppActionInstance, minFrames: 12 };
  }

  // 3. 即時威脅檢查：來襲投射物（涵蓋油彈、水柱、水龍、閃光彈、電弧、蒸氣、液氮瓶、急凍噴流）
  if (obs.incomingProjectile && obs.incomingProjectile.id !== memory.lastEvaluatedProjectileId) {
    memory.lastEvaluatedProjectileId = obs.incomingProjectile.id;
    const proj = obs.incomingProjectile;
    // 防禦值偏低或面對多段／麻痺型投射物時，advanced 優先側閃
    if (rng.next() < profile.evadeProjectileChance) {
      const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
      const perp = pickSafePerpendicularDir(obs, proj.dirX, proj.dirZ, side);
      return { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z };
    }
    if (
      (!profile.resourceAware || obs.selfGuard >= 30) &&
      rng.next() < profile.guardChance
    ) {
      const holdExtra = proj.hitsRemaining > 1 ? 14 : 8;
      const maxHold = proj.hitsRemaining > 1 ? 34 : 28;
      return {
        kind: 'hold_guard',
        untilOppInstance: obs.oppActionInstance,
        minFrames: Math.min(maxHold, proj.etaFrames + holdExtra),
      };
    }
  }

  // 4. 即時威脅檢查：對手正在起手或判定中且我方在觸及內
  if (isMoveInThreatRange(obs) && obs.oppActionInstance !== memory.lastEvaluatedThreatInstance) {
    memory.lastEvaluatedThreatInstance = obs.oppActionInstance;

    // 敵方施放必殺技
    if (obs.oppMoveIsUltimate) {
      if (rng.next() < profile.evadeProjectileChance) {
        const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
        const perp = pickSafePerpendicularDir(obs, obs.toOppX, obs.toOppZ, side);
        return { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z };
      }
      if (rng.next() < profile.guardChance) {
        return { kind: 'hold_guard', untilOppInstance: obs.oppActionInstance, minFrames: 18 };
      }
    }

    // 地面震波／下段滑踢（打樁重砸、爆破重錘、巨木震地劈、急煞滑踢）→ advanced 跳躍躲避
    if (profile.resourceAware && obs.oppMoveGroundShockwave && rng.next() < profile.evadeProjectileChance) {
      return { kind: 'jump', dirX: obs.toOppX, dirZ: obs.toOppZ };
    }

    // 破防技／不可防禦技（含強化版警員盾牆、超載渦輪突刺、滿節奏肝臟擊等）→ advanced 優先側閃
    if (
      profile.resourceAware &&
      (obs.oppMoveGuardBreak || obs.oppMoveUnblockable) &&
      rng.next() < profile.evadeProjectileChance
    ) {
      const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
      const perp = pickSafePerpendicularDir(obs, obs.toOppX, obs.toOppZ, side);
      return { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z };
    }

    // 職業專屬防禦反制／硬架／搖閃反擊（不搶佔絕大部分 guardChance，也不主動撞對手反制架式）
    if (
      profile.useFighterIdealRange &&
      obs.oppActionPhase === 'startup' &&
      !obs.oppMoveIsUltimate &&
      !obs.oppInCounterStance
    ) {
      if (obs.selfId === 'worker' && obs.available.skill_3 && obs.distance <= 2.3 && rng.next() < 0.35) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      if (
        obs.selfId === 'police' &&
        obs.available.skill_3 &&
        obs.distance <= 2.3 &&
        !obs.oppMoveGroundShockwave &&
        rng.next() < 0.32
      ) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      if (obs.selfId === 'lumberjack' && obs.available.skill_3 && obs.distance <= 2.5 && rng.next() < 0.32) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      if (
        obs.selfId === 'barista' &&
        obs.available.skill_3 &&
        obs.distance <= 2.1 &&
        !obs.oppMoveGroundShockwave &&
        rng.next() < 0.22
      ) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      if (obs.selfId === 'boxer' && obs.available.skill_1 && obs.distance <= 1.9 && rng.next() < 0.22) {
        return { kind: 'attack', slot: 'skill_1' };
      }
    }

    // 低防禦值時（advanced）改用側閃或拉距技避免被破防
    if (profile.resourceAware && obs.selfGuard < 30) {
      if (
        profile.useFighterIdealRange &&
        (obs.selfId === 'electrician' || obs.selfId === 'scientist') &&
        obs.available.skill_3 &&
        obs.distance <= 2.5 &&
        rng.next() < profile.evadeProjectileChance
      ) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      if (rng.next() < profile.evadeProjectileChance) {
        const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
        const perp = pickSafePerpendicularDir(obs, obs.toOppX, obs.toOppZ, side);
        return { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z };
      }
    }

    // 防禦（advanced guardChance 0.8）。先於進攻型反打，確保觸及內高防禦率。
    if (rng.next() < profile.guardChance) {
      return { kind: 'hold_guard', untilOppInstance: obs.oppActionInstance, minFrames: 16 };
    }

    // 選擇不格擋時的職業起手反打／脫離
    if (profile.useFighterIdealRange && obs.oppActionPhase === 'startup' && !obs.oppInCounterStance) {
      if (obs.selfId === 'surgeon') {
        if (obs.available.ultimate && obs.distance <= 4.0 && rng.next() < 0.55) {
          return { kind: 'attack', slot: 'ultimate' };
        }
        if (obs.available.skill_1 && obs.distance <= 3.5 && obs.distance >= 1.2 && rng.next() < 0.45) {
          return { kind: 'attack', slot: 'skill_1' };
        }
      } else if (obs.selfId === 'police' && obs.available.skill_3 && obs.distance <= 2.3 && rng.next() < 0.6) {
        return { kind: 'attack', slot: 'skill_3' };
      } else if (obs.selfId === 'barista' && obs.available.skill_3 && obs.distance <= 2.1 && rng.next() < 0.55) {
        return { kind: 'attack', slot: 'skill_3' };
      } else if (obs.selfId === 'boxer' && obs.available.skill_1 && obs.distance <= 1.9 && rng.next() < 0.6) {
        return { kind: 'attack', slot: 'skill_1' };
      } else if (obs.selfId === 'mechanic' && obs.available.skill_3 && obs.distance <= 1.65 && rng.next() < 0.5) {
        return { kind: 'attack', slot: 'skill_3' };
      } else if (
        (obs.selfId === 'electrician' || obs.selfId === 'scientist') &&
        obs.available.skill_3 &&
        obs.distance <= 2.5 &&
        rng.next() < 0.65
      ) {
        return { kind: 'attack', slot: 'skill_3' };
      }
    }
  }

  // 對手起手但還沒打到自己：精準突刺（SPEC §9.3）。只在 4m 內、每個動作實例擲一次。
  // 去重寫在 poke 欄位。遠距起手若寫進威脅記憶，之後突進進觸及會整段略過格擋與側閃。
  if (
    profile.useFighterIdealRange &&
    obs.selfId === 'surgeon' &&
    isAttackAction(obs.oppAction) &&
    obs.oppActionPhase === 'startup' &&
    obs.distance <= 4.0 &&
    obs.oppActionInstance !== memory.lastEvaluatedPokeInstance &&
    !isMoveInThreatRange(obs)
  ) {
    memory.lastEvaluatedPokeInstance = obs.oppActionInstance;
    if (obs.available.ultimate && rng.next() < 0.55) {
      return { kind: 'attack', slot: 'ultimate' };
    }
    if (obs.available.skill_1 && obs.distance >= 1.2 && obs.distance <= 3.5 && rng.next() < 0.75) {
      return { kind: 'attack', slot: 'skill_1' };
    }
  }

  // 若正在執行 combo 且尚未結束，讓 synth 跑完（除非被上方防禦打斷）
  if (currentIntent.kind === 'combo' && intentFramesElapsed < 65) {
    return currentIntent;
  }

  // 5. 離開敵方危險區域（advanced：hot_oil、oil_slick、arc_coil、steam_cloud、cryo_field）
  if (profile.resourceAware && obs.inEnemyDangerZone) {
    // 電弧線圈脈衝即將觸發：優先側閃脫離或短暫格擋免疫脈衝傷害與麻痺
    if (
      obs.enemyDangerZoneKind === 'arc_coil' &&
      obs.enemyArcCoilFramesToPulse !== null &&
      obs.enemyArcCoilFramesToPulse <= profile.reactionDelay + 5
    ) {
      if (rng.next() < 0.55) {
        return { kind: 'evade_dash', dirX: obs.escapeZoneDirX, dirZ: obs.escapeZoneDirZ };
      }
      return { kind: 'hold_guard', untilOppInstance: obs.oppActionInstance, minFrames: 10 };
    }
    const urgentZone =
      obs.enemyDangerZoneKind === 'arc_coil' ||
      obs.enemyDangerZoneKind === 'cryo_field' ||
      obs.enemyDangerZoneKind === 'hot_oil';
    if ((urgentZone || obs.distance > 2.0) && rng.next() < 0.45) {
      return { kind: 'evade_dash', dirX: obs.escapeZoneDirX, dirZ: obs.escapeZoneDirZ };
    }
    return { kind: 'move_dir', dirX: obs.escapeZoneDirX, dirZ: obs.escapeZoneDirZ };
  }

  // 6. 對空（對手跳躍中且近距）
  if (!obs.oppGrounded && obs.oppAction === 'jump' && obs.distance <= 2.4) {
    if (obs.oppActionInstance !== memory.lastEvaluatedThreatInstance) {
      memory.lastEvaluatedThreatInstance = obs.oppActionInstance;
      if (rng.next() < profile.antiAirChance) {
        if (obs.selfId === 'chef' && obs.available.skill_3) {
          return { kind: 'attack', slot: 'skill_3' };
        }
        if (obs.selfId === 'mechanic' && obs.available.skill_3 && obs.distance <= 1.9) {
          return { kind: 'attack', slot: 'skill_3' };
        }
        if (obs.selfId === 'boxer' && obs.available.skill_1 && obs.distance <= 2.0) {
          return { kind: 'attack', slot: 'skill_1' };
        }
        return { kind: 'attack', slot: obs.available.light_1 ? 'light_1' : 'heavy' };
      }
    }
  }

  // 7. 決策間隔節流（懲罰對手 recovery / guard_break 例外，可即時出招）
  const oppVulnerable =
    (isAttackAction(obs.oppAction) && obs.oppActionPhase === 'recovery') ||
    obs.oppAction === 'guard_break';

  if (oppVulnerable && obs.oppActionInstance !== memory.lastPunishedOppInstance) {
    memory.lastPunishedOppInstance = obs.oppActionInstance;
    if (rng.next() < profile.punishChance) {
      return buildPunishIntent(obs, profile, rng);
    }
  }

  if (obs.tick - memory.lastDecisionTick < profile.decisionInterval) {
    return currentIntent;
  }
  memory.lastDecisionTick = obs.tick;

  // 8. 資源意識：不主動硬打對手霸體或反制架式（advanced），必殺技可破霸體
  if (profile.resourceAware && obs.oppInCounterStance) {
    if (obs.distance < 2.2) {
      return { kind: 'retreat' };
    }
    return rng.next() < 0.5 ? { kind: 'strafe_l' } : { kind: 'strafe_r' };
  }

  if (profile.resourceAware && obs.oppHasSuperArmor) {
    if (
      obs.available.ultimate &&
      isUltimateWorthwhile(obs) &&
      obs.distance <= getUltimateEffectiveRange(obs)
    ) {
      return { kind: 'attack', slot: 'ultimate' };
    }
    if (obs.distance < 3.0) {
      const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
      const perp = pickSafePerpendicularDir(obs, obs.toOppX, obs.toOppZ, side);
      return rng.next() < 0.5
        ? { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z }
        : { kind: 'retreat' };
    }
    return { kind: 'wait' };
  }

  // 9. 基礎 AI 簡化策略 vs 進階 AI 12 職業策略
  if (!profile.useFighterIdealRange) {
    return decideBasicNeutral(obs, memory, rng);
  }
  return decideAdvancedProfessionNeutral(obs, profile, memory, rng);
}

/** 依正式幀數據與資源強化門檻計算 12 職業必殺技有效距離（公尺）。 */
export function getUltimateEffectiveRange(obs: Pick<AIObservation, 'selfId' | 'selfMechanicValue'>): number {
  switch (obs.selfId) {
    case 'firefighter':
      return obs.selfMechanicValue >= CORE_CONSTANTS.FIREFIGHTER_WATER_ULT_MIN_FULL ? 11.0 : 6.0;
    case 'barista':
      return obs.selfMechanicValue >= CORE_CONSTANTS.BARISTA_STEAM_ULT_MIN_FULL ? 9.0 : 5.5;
    case 'electrician':
      return obs.selfMechanicValue >= CORE_CONSTANTS.ELECTRICIAN_ULT_MIN_FULL
        ? computeMoveMeleeReach(getMoveFrameData('electrician:ultimate'))
        : CORE_CONSTANTS.ELECTRICIAN_ULT_WEAK_RADIUS;
    case 'scientist':
      return obs.selfMechanicValue >= CORE_CONSTANTS.SCIENTIST_CRYO_ULT_MIN_FULL
        ? computeMoveMeleeReach(getMoveFrameData('scientist:ultimate'))
        : CORE_CONSTANTS.SCIENTIST_ULT_WEAK_RADIUS;
    case 'chef':
    case 'surgeon':
    case 'worker':
    case 'police':
    case 'mechanic':
    case 'courier':
    case 'boxer':
    case 'lumberjack':
      return computeMoveMeleeReach(getMoveFrameData(moveIdOf(obs.selfId, 'ultimate')));
  }
}

function buildPunishIntent(
  obs: AIObservation,
  profile: AIProfile,
  rng: SeededRng,
): AIIntent {
  if (!profile.useFighterIdealRange) {
    // basic：隨機出簡單招
    if (obs.distance <= 2.2) {
      const r = rng.next();
      if (r < 0.6) return { kind: 'combo', slots: ['light_1', 'light_2'], hitConfirmUltimate: false };
      return { kind: 'attack', slot: 'heavy' };
    }
    return { kind: 'approach' };
  }

  // advanced：優先職業必殺。外科醫師的 skill_1 必須排在這段之後，
  // 否則無冷卻的突刺會把 [1.2, 3.6] 的滿氣必殺懲罰整個吃掉。
  if (obs.available.ultimate && isUltimateWorthwhile(obs)) {
    const ultRange = getUltimateEffectiveRange(obs);
    switch (obs.selfId) {
      case 'firefighter':
        if (obs.distance >= 3.0 && obs.distance <= ultRange) return { kind: 'attack', slot: 'ultimate' };
        break;
      case 'worker':
        if (obs.distance >= 2.0 && obs.distance <= ultRange) return { kind: 'attack', slot: 'ultimate' };
        break;
      case 'chef':
        if (obs.distance <= ultRange - 0.1) return { kind: 'attack', slot: 'ultimate' };
        break;
      case 'surgeon':
        // 貼身（<= 1.45）留給下方輕連段，命中後再接 AED／必殺。
        if (obs.distance > 1.45 && obs.distance <= ultRange - 0.2) return { kind: 'attack', slot: 'ultimate' };
        break;
      case 'police':
        if ((obs.distance > 1.75 || obs.oppAction === 'guard_break') && obs.distance <= ultRange) {
          return { kind: 'attack', slot: 'ultimate' };
        }
        break;
      case 'mechanic':
        if ((obs.distance > 1.75 || obs.oppAction === 'guard_break') && obs.distance <= ultRange) {
          return { kind: 'attack', slot: 'ultimate' };
        }
        break;
      case 'electrician':
        if (obs.distance <= ultRange - 0.1) return { kind: 'attack', slot: 'ultimate' };
        break;
      case 'courier':
        if ((obs.distance > 1.65 || obs.oppAction === 'guard_break') && obs.distance <= ultRange) {
          return { kind: 'attack', slot: 'ultimate' };
        }
        break;
      case 'boxer':
        if ((obs.distance > 1.45 || obs.oppAction === 'guard_break') && obs.distance <= ultRange) {
          return { kind: 'attack', slot: 'ultimate' };
        }
        break;
      case 'barista':
        if (obs.distance >= 1.8 && obs.distance <= ultRange) return { kind: 'attack', slot: 'ultimate' };
        break;
      case 'lumberjack':
        if ((obs.distance > 2.0 || obs.oppAction === 'guard_break') && obs.distance <= ultRange) {
          return { kind: 'attack', slot: 'ultimate' };
        }
        break;
      case 'scientist':
        if (obs.distance <= ultRange - 0.1) return { kind: 'attack', slot: 'ultimate' };
        break;
    }
  }

  // 職業中遠距專屬懲罰招（超出近身輕連段距離時直接突進／投射／震波懲罰）
  switch (obs.selfId) {
    case 'surgeon':
      if (obs.available.skill_1 && obs.distance > 1.45 && obs.distance <= 3.6) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      break;
    case 'police':
      if (obs.available.skill_1 && obs.distance > 1.75 && obs.distance <= 4.1) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      break;
    case 'mechanic':
      if (obs.available.skill_1 && obs.distance > 1.75 && obs.distance <= 3.7) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      break;
    case 'electrician':
      if (
        obs.available.skill_2 &&
        obs.selfMechanicValue >= CORE_CONSTANTS.ELECTRICIAN_SKILL2_COST &&
        obs.distance > 2.3 &&
        obs.distance <= 8.5
      ) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      break;
    case 'courier':
      if (obs.available.skill_1 && obs.distance > 1.65 && obs.distance <= 4.5) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      if (obs.available.skill_3 && obs.distance > 1.65 && obs.distance <= 3.9) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      break;
    case 'boxer':
      if (obs.available.skill_2 && obs.distance > 1.45 && obs.distance <= 2.4) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      break;
    case 'barista':
      if (obs.available.skill_2 && obs.distance > 1.6 && obs.distance <= 2.65) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      if (
        obs.available.skill_1 &&
        obs.selfMechanicValue >= CORE_CONSTANTS.BARISTA_STEAM_SKILL1_COST &&
        obs.distance > 2.0 &&
        obs.distance <= 4.3
      ) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      break;
    case 'lumberjack': {
      const shockRange = obs.selfMechanicActive ? CORE_CONSTANTS.LUMBERJACK_ENHANCED_SHOCKWAVE_RADIUS : 4.0;
      if (obs.available.skill_2 && obs.distance > 2.1 && obs.distance <= shockRange) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      break;
    }
    case 'scientist':
      if (
        obs.available.skill_2 &&
        obs.selfMechanicValue >= CORE_CONSTANTS.SCIENTIST_CRYO_SKILL2_COST &&
        obs.distance > 1.8 &&
        obs.distance <= 6.8
      ) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      break;
    default:
      break;
  }

  const fastest = pickFastestReachableMove(obs);
  if (fastest === 'light_1') {
    const ender = pickSkillEnder(obs);
    const slots: AttackActionState[] = ender
      ? ['light_1', 'light_2', 'light_3', ender]
      : ['light_1', 'light_2', 'light_3'];
    return {
      kind: 'combo',
      slots,
      hitConfirmUltimate: profile.hitConfirmUltimate && obs.available.ultimate && isUltimateWorthwhile(obs),
    };
  }
  if (fastest) {
    return { kind: 'attack', slot: fastest };
  }
  return { kind: 'approach' };
}

function pickSkillEnder(obs: AIObservation): AttackActionState | null {
  switch (obs.selfId) {
    case 'chef':
      return obs.available.skill_2 ? 'skill_2' : null;
    case 'firefighter':
      return obs.available.skill_1 && obs.selfMechanicValue >= CORE_CONSTANTS.FIREFIGHTER_WATER_SKILL1_COST
        ? 'skill_1'
        : null;
    case 'surgeon':
      if (obs.available.skill_2 && obs.distance <= 1.5) return 'skill_2';
      return obs.available.skill_1 ? 'skill_1' : null;
    case 'worker':
      return obs.available.skill_1 ? 'skill_1' : null;
    case 'police':
      return obs.available.skill_1 ? 'skill_1' : null;
    case 'mechanic':
      return obs.available.skill_1 ? 'skill_1' : null;
    case 'electrician':
      if (obs.available.skill_2 && obs.selfMechanicValue >= CORE_CONSTANTS.ELECTRICIAN_SKILL2_COST) {
        return 'skill_2';
      }
      return obs.available.skill_3 ? 'skill_3' : null;
    case 'courier':
      if (obs.selfMechanicActive && obs.available.skill_1) return 'skill_1';
      if (obs.available.skill_3) return 'skill_3';
      return obs.available.skill_1 ? 'skill_1' : null;
    case 'boxer':
      if (obs.selfMechanicActive && obs.available.skill_2) return 'skill_2';
      if (obs.available.skill_1) return 'skill_1';
      return obs.available.skill_2 ? 'skill_2' : null;
    case 'barista':
      if (obs.available.skill_2) return 'skill_2';
      if (obs.available.skill_1 && obs.selfMechanicValue >= CORE_CONSTANTS.BARISTA_STEAM_SKILL1_COST) {
        return 'skill_1';
      }
      return null;
    case 'lumberjack':
      if (obs.available.skill_1 && obs.distance <= 2.1) return 'skill_1';
      return obs.available.skill_2 ? 'skill_2' : null;
    case 'scientist':
      if (obs.available.skill_2 && obs.selfMechanicValue >= CORE_CONSTANTS.SCIENTIST_CRYO_SKILL2_COST) {
        return 'skill_2';
      }
      return obs.available.skill_3 ? 'skill_3' : null;
  }
}

function decideBasicNeutral(
  obs: AIObservation,
  memory: StrategyMemory,
  rng: SeededRng,
): AIIntent {
  if (obs.distance > BASIC_IDEAL_RANGE.max) {
    if (obs.distance < 5.5 && obs.available.skill_1 && rng.next() < 0.15) {
      return { kind: 'attack', slot: 'skill_1' };
    }
    return { kind: 'approach' };
  }

  const roll = rng.next();
  if (roll < 0.35) {
    return { kind: 'combo', slots: ['light_1', 'light_2'], hitConfirmUltimate: false };
  }
  if (roll < 0.5) {
    return { kind: 'attack', slot: 'heavy' };
  }
  if (roll < 0.62) {
    const candidates: AttackActionState[] = ['skill_1', 'skill_2', 'skill_3'].filter(
      (s): s is AttackActionState => obs.available[s as AttackActionState],
    );
    if (candidates.length > 0) {
      const pick = candidates[rng.int(candidates.length)]!;
      return { kind: 'attack', slot: pick };
    }
  }
  if (roll < 0.72 && obs.available.ultimate && obs.distance <= getUltimateEffectiveRange(obs)) {
    return { kind: 'attack', slot: 'ultimate' };
  }
  if (roll < 0.85) {
    memory.strafeSide = rng.next() < 0.5 ? 1 : -1;
    return memory.strafeSide === 1 ? { kind: 'strafe_r' } : { kind: 'strafe_l' };
  }
  return obs.distance < BASIC_IDEAL_RANGE.min ? { kind: 'retreat' } : { kind: 'wait' };
}

function decideAdvancedProfessionNeutral(
  obs: AIObservation,
  profile: AIProfile,
  memory: StrategyMemory,
  rng: SeededRng,
): AIIntent {
  const ideal = FIGHTER_IDEAL_RANGES[obs.selfId];
  const canConfirmUlt = profile.hitConfirmUltimate && obs.available.ultimate && isUltimateWorthwhile(obs);

  // 對手倒地躺地時不揮空近戰，改用鋪場／強化／蓄能／站位壓制
  if (obs.oppAction === 'knockdown' && obs.oppGrounded) {
    switch (obs.selfId) {
      case 'chef':
        if (!obs.selfHasHotOilZone && obs.distance >= 2.2 && obs.distance <= 4.8 && obs.available.skill_1) {
          return { kind: 'attack', slot: 'skill_1' };
        }
        break;
      case 'surgeon':
        if (obs.available.skill_3 && obs.distance >= 3.2) {
          return { kind: 'attack', slot: 'skill_3' };
        }
        break;
      case 'worker':
        if (obs.available.ultimate && obs.distance >= 2.0 && obs.distance <= 5.5 && obs.oppActionFrame >= 45) {
          return { kind: 'attack', slot: 'ultimate' };
        }
        break;
      case 'police':
        if (obs.available.skill_2 && obs.distance >= 2.8 && obs.distance <= 6.5 && obs.oppActionFrame >= 36) {
          return { kind: 'attack', slot: 'skill_2' };
        }
        break;
      case 'mechanic':
        if (!obs.selfZoneNearOpp && obs.available.skill_2 && obs.distance >= 1.5 && obs.distance <= 4.2) {
          return { kind: 'attack', slot: 'skill_2' };
        }
        break;
      case 'electrician':
        if (!obs.selfZoneNearOpp && obs.available.skill_1 && obs.distance >= 2.0 && obs.distance <= 4.8) {
          return { kind: 'attack', slot: 'skill_1' };
        }
        break;
      case 'courier':
        // 持續移動累積準點動能
        if (obs.distance > ideal.max) return { kind: 'approach' };
        return memory.strafeSide === 1 ? { kind: 'strafe_r' } : { kind: 'strafe_l' };
      case 'boxer':
        if (obs.available.skill_3 && !obs.selfHasAdrenaline) {
          return { kind: 'attack', slot: 'skill_3' };
        }
        break;
      case 'lumberjack':
        if (
          obs.selfMechanicActive &&
          obs.available.skill_2 &&
          obs.distance >= 2.2 &&
          obs.distance <= 5.8 &&
          obs.oppActionFrame >= 36
        ) {
          return { kind: 'attack', slot: 'skill_2' };
        }
        break;
      case 'scientist':
        if (!obs.selfZoneNearOpp && obs.available.skill_1 && obs.distance >= 2.2 && obs.distance <= 6.2) {
          return { kind: 'attack', slot: 'skill_1' };
        }
        break;
      default:
        break;
    }
    return obs.distance > ideal.max ? { kind: 'approach' } : { kind: 'wait' };
  }

  const passiveOpp =
    obs.oppAction === 'idle' || obs.oppAction === 'move' || obs.oppAction === 'guard';

  switch (obs.selfId) {
    case 'chef': {
      // 3–5m 灑熱油
      if (!obs.selfHasHotOilZone && obs.distance >= 2.8 && obs.distance <= 5.0 && obs.available.skill_1 && rng.next() < 0.45) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 滿火候或 2.8–4.5m 用猛火翻炒突進
      if (
        obs.available.skill_2 &&
        ((obs.selfMechanicActive && obs.distance <= 4.3) ||
          (obs.distance >= 2.8 && obs.distance <= 4.4 && rng.next() < 0.55))
      ) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 貼身壓制
      if (obs.distance <= 1.65) {
        if (obs.oppAction === 'guard' && rng.next() < 0.45) {
          return { kind: 'attack', slot: 'heavy' };
        }
        return {
          kind: 'combo',
          slots: obs.available.skill_2 ? ['light_1', 'light_2', 'light_3', 'skill_2'] : ['light_1', 'light_2', 'light_3'],
          hitConfirmUltimate: canConfirmUlt,
        };
      }
      if (obs.distance > 3.5 && rng.next() < 0.45) {
        return { kind: 'evade_dash', dirX: obs.toOppX, dirZ: obs.toOppZ };
      }
      return { kind: 'approach' };
    }

    case 'firefighter': {
      // 被壓制或血量落後時放濃煙拉開
      if (
        obs.available.skill_3 &&
        ((obs.distance <= 2.3 && rng.next() < 0.35) ||
          (obs.selfHpRatio < obs.oppHpRatio - 0.15 && obs.distance <= 3.5 && rng.next() < 0.45))
      ) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      // 對手 <= 2m 且防禦中 → 消防斧重劈直接破防
      if (obs.distance <= 2.1 && obs.oppAction === 'guard' && obs.available.skill_2 && rng.next() < 0.75) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 3–8m 且水壓 >= 30 → 高壓水柱控場
      if (obs.distance >= 2.8 && obs.distance <= 8.0 && obs.selfMechanicValue >= 30 && obs.available.skill_1 && rng.next() < 0.65) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 近身被貼近：用 light_1→2→3 推開或 heavy 擊倒
      if (obs.distance <= 2.1) {
        if (rng.next() < 0.65) {
          return { kind: 'combo', slots: ['light_1', 'light_2', 'light_3'], hitConfirmUltimate: false };
        }
        return { kind: 'attack', slot: 'heavy' };
      }
      // 保持 4–7m 理想距離
      if (obs.distance < ideal.min) {
        return rng.next() < 0.65 ? { kind: 'retreat' } : { kind: 'strafe_l' };
      }
      if (obs.distance > ideal.max) {
        return { kind: 'approach' };
      }
      return rng.next() < 0.5 ? { kind: 'strafe_l' } : { kind: 'strafe_r' };
    }

    case 'surgeon': {
      // >= 4m 空檔打腎上腺素
      if (obs.distance >= 3.8 && obs.available.skill_3 && !obs.selfHasAdrenaline && rng.next() < 0.7) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      // <= 1.2m 且 AED >= 50 → 去顫電擊
      if (obs.distance <= 1.25 && obs.available.skill_2 && obs.selfMechanicValue >= 50 && rng.next() < 0.75) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 對手硬直／麻痺中近身連段
      if (obs.distance <= 1.45) {
        const ender = obs.available.skill_2 ? 'skill_2' : obs.available.skill_1 ? 'skill_1' : null;
        return {
          kind: 'combo',
          slots: ender ? ['light_1', 'light_2', 'light_3', ender] : ['light_1', 'light_2', 'light_3'],
          hitConfirmUltimate: canConfirmUlt,
        };
      }
      if (obs.distance > ideal.max) {
        return { kind: 'approach' };
      }
      // 被動對手不會給 startup／揮空窗口。理想距離若只走位，會僵持到時間到。
      // 低頻逼近（0.16，遠低於舊版中立 skill_1 的 0.55）；跌出下緣後繼續貼，直到 <= 1.45 的輕連段。
      // 不在這裡單發 skill_1。出招中的對手仍維持拉開。
      if (obs.distance < ideal.min) {
        if (passiveOpp && rng.next() < 0.7) {
          return { kind: 'approach' };
        }
        return rng.next() < 0.5 ? { kind: 'retreat' } : { kind: 'strafe_r' };
      }
      if (passiveOpp && rng.next() < 0.16) {
        return { kind: 'approach' };
      }
      memory.strafeSide = rng.next() < 0.5 ? 1 : -1;
      return memory.strafeSide === 1 ? { kind: 'strafe_r' } : { kind: 'strafe_l' };
    }

    case 'worker': {
      // 對手防禦且近距 → 衝擊電鑽破防
      if (obs.distance <= 1.65 && obs.oppAction === 'guard' && obs.available.skill_2 && rng.next() < 0.75) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 2.0–2.5m 打樁重砸
      if (obs.distance >= 1.9 && obs.distance <= 2.55 && rng.next() < 0.5) {
        return { kind: 'attack', slot: 'heavy' };
      }
      // 近距對手接近 → 重鎚迴旋（帶霸體）
      if (obs.distance <= 2.4 && obs.available.skill_1 && rng.next() < 0.45) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 近戰輕連段（上撈浮空）
      if (obs.distance <= 1.9) {
        return {
          kind: 'combo',
          slots: obs.available.skill_1 ? ['light_1', 'light_2', 'light_3', 'skill_1'] : ['light_1', 'light_2', 'light_3'],
          hitConfirmUltimate: canConfirmUlt,
        };
      }
      // 遠距接近（偶爾衝刺）
      if (obs.distance > 3.8 && rng.next() < 0.35) {
        return { kind: 'evade_dash', dirX: obs.toOppX, dirZ: obs.toOppZ };
      }
      return { kind: 'approach' };
    }

    case 'police': {
      // 防線韌性滿值時用 skill_1 盾牆衝撞直接破防
      if (
        obs.selfMechanicActive &&
        obs.available.skill_1 &&
        obs.distance <= 4.1 &&
        (obs.oppAction === 'guard' ? rng.next() < 0.85 : rng.next() < 0.55)
      ) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 中距投擲 skill_2 閃光震撼彈干擾麻痺
      if (obs.distance >= 3.0 && obs.distance <= 6.8 && obs.available.skill_2 && rng.next() < 0.45) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 貼身壓制
      if (obs.distance <= 1.75) {
        if (obs.oppAction === 'guard' && rng.next() < 0.45) {
          return { kind: 'attack', slot: 'heavy' };
        }
        return {
          kind: 'combo',
          slots: obs.available.skill_1 ? ['light_1', 'light_2', 'light_3', 'skill_1'] : ['light_1', 'light_2', 'light_3'],
          hitConfirmUltimate: canConfirmUlt,
        };
      }
      // 理想距離外緣：適度盾牌重砸或盾牆衝撞突進，其餘維持穩健走位伺機防守反擊
      if (obs.distance <= 2.3 && rng.next() < 0.16) {
        return { kind: 'attack', slot: 'heavy' };
      }
      if (obs.distance >= 2.5 && obs.distance <= 4.1 && obs.available.skill_1 && rng.next() < 0.35) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      return { kind: 'approach' };
    }

    case 'mechanic': {
      // 對手防禦時優先 skill_1 氣動渦輪突刺削防（超載中第 4 段破防）
      if (
        obs.oppAction === 'guard' &&
        obs.distance <= 3.7 &&
        obs.available.skill_1 &&
        rng.next() < (obs.selfMechanicActive ? 0.85 : 0.72)
      ) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 中距退開或安全佈場距離先鋪 skill_2 潤滑機油漬（避免在近身觸及內空揮）
      if (!obs.selfZoneNearOpp && obs.distance >= 2.6 && obs.distance <= 4.5 && obs.available.skill_2 && rng.next() < 0.45) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 超載期間主動用 skill_1 突刺搶壓
      if (obs.selfMechanicActive && obs.distance >= 2.0 && obs.distance <= 3.7 && obs.available.skill_1 && rng.next() < 0.6) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 近戰輕連段接渦輪突刺
      if (obs.distance <= 1.8) {
        if (obs.oppAction === 'guard' && rng.next() < 0.4) {
          return { kind: 'attack', slot: 'heavy' };
        }
        return {
          kind: 'combo',
          slots: obs.available.skill_1 ? ['light_1', 'light_2', 'light_3', 'skill_1'] : ['light_1', 'light_2', 'light_3'],
          hitConfirmUltimate: canConfirmUlt,
        };
      }
      if (obs.distance >= 2.6 && obs.distance <= 3.7 && obs.available.skill_1 && rng.next() < 0.35) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      if (obs.distance > 3.7 && rng.next() < 0.4) {
        return { kind: 'evade_dash', dirX: obs.toOppX, dirZ: obs.toOppZ };
      }
      return { kind: 'approach' };
    }

    case 'electrician': {
      // 被貼身時優先 skill_3 絕緣閃步拉距並補電容 +10
      if (obs.distance <= 2.3 && obs.available.skill_3 && rng.next() < 0.48) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      // 滿氣且電容達門檻：近中距萬伏雷網反壓
      if (
        obs.available.ultimate &&
        isUltimateWorthwhile(obs) &&
        obs.distance <= 4.1 &&
        obs.oppAction !== 'guard' &&
        rng.next() < 0.35
      ) {
        return { kind: 'attack', slot: 'ultimate' };
      }
      // 電容 >= 30 且對手附近無電弧線圈時，在對手路徑鋪 skill_1 電弧線圈
      if (
        !obs.selfZoneNearOpp &&
        obs.available.skill_1 &&
        obs.distance >= 2.4 &&
        obs.distance <= 5.0 &&
        rng.next() < 0.55
      ) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 中遠距且電容 >= 25 時發射完整高壓拉弧（避免弱化無麻痺版本）
      if (
        obs.distance >= 2.5 &&
        obs.distance <= 8.5 &&
        obs.available.skill_2 &&
        obs.selfMechanicValue >= CORE_CONSTANTS.ELECTRICIAN_SKILL2_COST &&
        rng.next() < 0.65
      ) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 近身被貼住時用操作桿輕連段／重迴旋推開
      if (obs.distance <= 2.35) {
        if (rng.next() < 0.65) {
          const ender = pickSkillEnder(obs);
          return {
            kind: 'combo',
            slots: ender ? ['light_1', 'light_2', 'light_3', ender] : ['light_1', 'light_2', 'light_3'],
            hitConfirmUltimate: canConfirmUlt,
          };
        }
        return { kind: 'attack', slot: 'heavy' };
      }
      // 保持 3.5–6.0m 理想距離；電容不足時避免發呆僵持
      if (obs.distance < ideal.min) {
        if (
          obs.selfMechanicValue < CORE_CONSTANTS.ELECTRICIAN_SKILL2_COST &&
          obs.available.skill_3 &&
          rng.next() < 0.4
        ) {
          return { kind: 'attack', slot: 'skill_3' };
        }
        return rng.next() < 0.65 ? { kind: 'retreat' } : { kind: 'strafe_l' };
      }
      if (obs.distance > ideal.max) {
        return { kind: 'approach' };
      }
      if (passiveOpp && rng.next() < 0.2) {
        return { kind: 'approach' };
      }
      return rng.next() < 0.5 ? { kind: 'strafe_l' } : { kind: 'strafe_r' };
    }

    case 'courier': {
      // 對手防禦時優先 skill_2 保溫箱重砸直接破防
      if (obs.oppAction === 'guard' && obs.distance <= 2.7 && obs.available.skill_2 && rng.next() < 0.78) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 準點動能滿值時優先強化 skill_1 極速甩尾打出第 3 段浮空
      if (obs.selfMechanicActive && obs.distance <= 4.5 && obs.available.skill_1 && rng.next() < 0.72) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 貼身高速連段
      if (obs.distance <= 1.65) {
        const ender = pickSkillEnder(obs);
        return {
          kind: 'combo',
          slots: ender ? ['light_1', 'light_2', 'light_3', ender] : ['light_1', 'light_2', 'light_3'],
          hitConfirmUltimate: canConfirmUlt,
        };
      }
      // 中距用 skill_1 甩尾側襲或 skill_3 急煞滑踢切入
      if (obs.distance <= 4.5) {
        const roll = rng.next();
        if (obs.available.skill_1 && roll < 0.42) {
          return { kind: 'attack', slot: 'skill_1' };
        }
        if (obs.distance <= 3.9 && obs.available.skill_3 && roll < 0.68) {
          return { kind: 'attack', slot: 'skill_3' };
        }
      }
      // 遠距持續高速移動／衝刺累積準點動能並逼近
      if (obs.distance > 3.5 && rng.next() < 0.45) {
        return { kind: 'evade_dash', dirX: obs.toOppX, dirZ: obs.toOppZ };
      }
      return { kind: 'approach' };
    }

    case 'boxer': {
      // 連擊節奏 >= 30 且未加速時，空檔開 skill_3 巔峰步法
      if (obs.available.skill_3 && !obs.selfHasAdrenaline) {
        if (obs.distance >= 2.0 && rng.next() < 0.75) {
          return { kind: 'attack', slot: 'skill_3' };
        }
        if (passiveOpp && obs.distance >= 1.4 && rng.next() < 0.4) {
          return { kind: 'attack', slot: 'skill_3' };
        }
      }
      // 對手防禦時用 skill_2 重砲肝臟擊（滿節奏直接破防，平時重削防）
      if (
        obs.oppAction === 'guard' &&
        obs.distance <= 2.4 &&
        obs.available.skill_2 &&
        rng.next() < (obs.selfMechanicActive ? 0.85 : 0.68)
      ) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 貼身 4f 刺拳連段累積連擊節奏
      if (obs.distance <= 1.45) {
        const ender = pickSkillEnder(obs);
        return {
          kind: 'combo',
          slots: ender ? ['light_1', 'light_2', 'light_3', ender] : ['light_1', 'light_2', 'light_3'],
          hitConfirmUltimate: canConfirmUlt,
        };
      }
      // 1.45–2.35m：步進貼近為主，適度以肝臟擊突進或交叉重拳壓制
      if (obs.distance <= 2.35) {
        if (obs.available.skill_2 && rng.next() < 0.22) {
          return { kind: 'attack', slot: 'skill_2' };
        }
        if (obs.distance <= 1.95 && rng.next() < 0.18) {
          return { kind: 'attack', slot: 'heavy' };
        }
      }
      if (obs.distance > 2.6 && rng.next() < 0.45) {
        return { kind: 'evade_dash', dirX: obs.toOppX, dirZ: obs.toOppZ };
      }
      return { kind: 'approach' };
    }

    case 'barista': {
      // 滿氣且蒸氣壓達門檻：中遠距必殺蒸氣爆沖
      if (
        obs.available.ultimate &&
        isUltimateWorthwhile(obs) &&
        obs.distance >= 2.0 &&
        obs.distance <= 7.8 &&
        obs.oppAction !== 'guard' &&
        rng.next() < 0.3
      ) {
        return { kind: 'attack', slot: 'ultimate' };
      }
      // 中距蒸氣壓 >= 35 時用完整 skill_1 推開並生成蒸氣幕
      if (
        obs.distance >= 1.8 &&
        obs.distance <= 4.3 &&
        obs.available.skill_1 &&
        obs.selfMechanicValue >= CORE_CONSTANTS.BARISTA_STEAM_SKILL1_COST &&
        rng.next() < 0.55
      ) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 靠近時用 skill_2 滾燙濃縮潑灑施加 burn_slow
      if (obs.distance <= 2.65 && obs.available.skill_2 && rng.next() < 0.55) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 貼身壓迫：輕連段或雙器迴旋擊倒拉開距離
      if (obs.distance <= 1.65) {
        if (rng.next() < 0.7) {
          const ender = pickSkillEnder(obs);
          return {
            kind: 'combo',
            slots: ender ? ['light_1', 'light_2', 'light_3', ender] : ['light_1', 'light_2', 'light_3'],
            hitConfirmUltimate: canConfirmUlt,
          };
        }
        return { kind: 'attack', slot: 'heavy' };
      }
      // 維持 2.0–3.5m 理想距離，低蒸氣壓時稍拉距回充
      if (obs.distance < ideal.min) {
        return rng.next() < 0.55 ? { kind: 'retreat' } : { kind: 'strafe_r' };
      }
      if (obs.distance > ideal.max) {
        return { kind: 'approach' };
      }
      if (passiveOpp && rng.next() < 0.25) {
        return { kind: 'approach' };
      }
      memory.strafeSide = rng.next() < 0.5 ? 1 : -1;
      return memory.strafeSide === 1 ? { kind: 'strafe_r' } : { kind: 'strafe_l' };
    }

    case 'lumberjack': {
      // 對手防禦時優先 skill_1 鏈鋸連斬破防
      if (obs.oppAction === 'guard' && obs.distance <= 2.15 && obs.available.skill_1 && rng.next() < 0.78) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 巨木慣性滿值時優先強化 skill_2 6.0m 廣域震波
      if (
        obs.selfMechanicActive &&
        obs.available.skill_2 &&
        obs.distance >= 2.1 &&
        obs.distance <= CORE_CONSTANTS.LUMBERJACK_ENHANCED_SHOCKWAVE_RADIUS - 0.1 &&
        rng.next() < 0.7
      ) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 中距用 skill_2 震地劈震波壓制（避免在過近距離高頻硬出長前搖招式）
      if (obs.distance >= 2.6 && obs.distance <= 4.1 && obs.available.skill_2 && rng.next() < 0.42) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 巨木慣性 >= 50 時善用帶霸體的 heavy 劈柴重斬
      if (
        obs.selfMechanicValue >= CORE_CONSTANTS.LUMBERJACK_HEAVY_ARMOR_MIN &&
        obs.distance <= 2.45 &&
        rng.next() < 0.32
      ) {
        return { kind: 'attack', slot: 'heavy' };
      }
      // 近中距廣域輕連段或鏈鋸壓制
      if (obs.distance <= 2.15) {
        if (obs.available.skill_1 && obs.distance <= 1.95 && rng.next() < 0.18) {
          return { kind: 'attack', slot: 'skill_1' };
        }
        if (rng.next() < 0.75) {
          const ender = pickSkillEnder(obs);
          return {
            kind: 'combo',
            slots: ender ? ['light_1', 'light_2', 'light_3', ender] : ['light_1', 'light_2', 'light_3'],
            hitConfirmUltimate: canConfirmUlt,
          };
        }
        return rng.next() < 0.5 ? { kind: 'strafe_l' } : { kind: 'strafe_r' };
      }
      if (obs.distance > 4.0 && rng.next() < 0.35) {
        return { kind: 'evade_dash', dirX: obs.toOppX, dirZ: obs.toOppZ };
      }
      return { kind: 'approach' };
    }

    case 'scientist': {
      // 被貼身時優先 skill_3 中和氣幕拉距並掛反擊增益
      if (obs.distance <= 2.1 && obs.available.skill_3 && rng.next() < 0.45) {
        return { kind: 'attack', slot: 'skill_3' };
      }
      // 滿氣且液氮達門檻：近中距絕對零度封鎖
      if (
        obs.available.ultimate &&
        isUltimateWorthwhile(obs) &&
        obs.distance <= 3.7 &&
        obs.oppAction !== 'guard' &&
        rng.next() < 0.35
      ) {
        return { kind: 'attack', slot: 'ultimate' };
      }
      // 優先在對手位置鋪 skill_1 低溫場（注意避免耗盡觸發 180 幀冷卻）
      if (
        !obs.selfZoneNearOpp &&
        obs.available.skill_1 &&
        obs.distance >= 2.5 &&
        obs.distance <= 6.2 &&
        (obs.selfMechanicValue >= CORE_CONSTANTS.SCIENTIST_CRYO_SKILL1_COST + 10 || rng.next() < 0.45) &&
        rng.next() < 0.58
      ) {
        return { kind: 'attack', slot: 'skill_1' };
      }
      // 中遠距且液氮 >= 25 時施放完整急凍噴流（對手已在低溫場附近時提高施放率）
      if (
        obs.distance >= 2.2 &&
        obs.distance <= 6.8 &&
        obs.available.skill_2 &&
        obs.selfMechanicValue >= CORE_CONSTANTS.SCIENTIST_CRYO_SKILL2_COST &&
        rng.next() < (obs.selfZoneNearOpp ? 0.72 : 0.55)
      ) {
        return { kind: 'attack', slot: 'skill_2' };
      }
      // 近身自衛：冷霧輕連段或急凍重擊
      if (obs.distance <= 1.9) {
        if (rng.next() < 0.7) {
          const ender = pickSkillEnder(obs);
          return {
            kind: 'combo',
            slots: ender ? ['light_1', 'light_2', 'light_3', ender] : ['light_1', 'light_2', 'light_3'],
            hitConfirmUltimate: canConfirmUlt,
          };
        }
        return { kind: 'attack', slot: 'heavy' };
      }
      // 維持 3.0–5.5m 理想距離（冷卻期間保持走位並對被動對手緩步施壓）
      if (obs.distance < ideal.min) {
        return rng.next() < 0.6 ? { kind: 'retreat' } : { kind: 'strafe_l' };
      }
      if (obs.distance > ideal.max) {
        return { kind: 'approach' };
      }
      if (passiveOpp && rng.next() < 0.2) {
        return { kind: 'approach' };
      }
      return rng.next() < 0.5 ? { kind: 'strafe_l' } : { kind: 'strafe_r' };
    }
  }
}

export function isAttackSlotAvailable(obs: AIObservation, slot: AttackActionState): boolean {
  return (ATTACK_ACTION_STATES as readonly AttackActionState[]).includes(slot) && obs.available[slot];
}
