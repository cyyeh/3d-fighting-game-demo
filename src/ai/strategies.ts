/**
 * PvE AI 策略與意圖決策（依難度與四職業策略，SPEC §9.2–§9.3）。
 */

import {
  ATTACK_ACTION_STATES,
  isAttackAction,
  moveIdOf,
} from '../types/combat';
import type { AttackActionState } from '../types/combat';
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

function isMoveInThreatRange(obs: AIObservation): boolean {
  if (!isAttackAction(obs.oppAction)) return false;
  if (obs.oppActionPhase !== 'startup' && obs.oppActionPhase !== 'active') return false;
  if (obs.oppMoveReach <= 0) return false;
  return obs.distance <= obs.oppMoveReach + 0.35;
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

  // 1. 若正在維持防禦且對手攻擊尚未結束（或最短格擋幀未滿），持續格擋
  if (currentIntent.kind === 'hold_guard') {
    const threatOngoing =
      obs.incomingProjectile !== null ||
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

  // 3. 即時威脅檢查：來襲投射物
  if (obs.incomingProjectile && obs.incomingProjectile.id !== memory.lastEvaluatedProjectileId) {
    memory.lastEvaluatedProjectileId = obs.incomingProjectile.id;
    const proj = obs.incomingProjectile;
    if (rng.next() < profile.evadeProjectileChance) {
      const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
      const perp = perpendicularDir(proj.dirX, proj.dirZ, side);
      return { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z };
    }
    if (
      (!profile.resourceAware || obs.selfGuard >= 30) &&
      rng.next() < profile.guardChance
    ) {
      return { kind: 'hold_guard', untilOppInstance: obs.oppActionInstance, minFrames: Math.min(28, proj.etaFrames + 8) };
    }
  }

  // 4. 即時威脅檢查：對手正在起手或判定中且我方在觸及內
  if (isMoveInThreatRange(obs) && obs.oppActionInstance !== memory.lastEvaluatedThreatInstance) {
    memory.lastEvaluatedThreatInstance = obs.oppActionInstance;

    // 敵方施放必殺技
    if (obs.oppMoveIsUltimate) {
      if (rng.next() < profile.evadeProjectileChance) {
        const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
        const perp = perpendicularDir(obs.toOppX, obs.toOppZ, side);
        return { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z };
      }
      if (rng.next() < profile.guardChance) {
        return { kind: 'hold_guard', untilOppInstance: obs.oppActionInstance, minFrames: 18 };
      }
    }

    // 地面震波（打樁重砸／爆破重錘）→ advanced 跳躍躲避
    if (profile.resourceAware && obs.oppMoveGroundShockwave && rng.next() < profile.evadeProjectileChance) {
      return { kind: 'jump', dirX: obs.toOppX, dirZ: obs.toOppZ };
    }

    // 破防技／不可防禦技 → advanced 優先側閃
    if (
      profile.resourceAware &&
      (obs.oppMoveGuardBreak || obs.oppMoveUnblockable) &&
      rng.next() < profile.evadeProjectileChance
    ) {
      const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
      const perp = perpendicularDir(obs.toOppX, obs.toOppZ, side);
      return { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z };
    }

    // 建築工人近距起手硬抗。外科醫師的突刺不放在這裡，否則會吃掉 guardChance。
    if (profile.useFighterIdealRange && obs.oppActionPhase === 'startup' && obs.selfId === 'worker') {
      if (obs.available.skill_3 && obs.distance <= 2.3 && rng.next() < 0.35) {
        return { kind: 'attack', slot: 'skill_3' };
      }
    }

    // 低防禦值時（advanced）改用側閃避免被破防
    if (profile.resourceAware && obs.selfGuard < 30) {
      if (rng.next() < profile.evadeProjectileChance) {
        const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
        const perp = perpendicularDir(obs.toOppX, obs.toOppZ, side);
        return { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z };
      }
    }

    // 防禦（advanced guardChance 0.8）。先於反打，觸及內才會真的格擋。
    if (rng.next() < profile.guardChance) {
      return { kind: 'hold_guard', untilOppInstance: obs.oppActionInstance, minFrames: 16 };
    }

    // 選擇不格擋時，外科醫師才用起手反打。
    if (profile.useFighterIdealRange && obs.oppActionPhase === 'startup' && obs.selfId === 'surgeon') {
      if (obs.available.ultimate && obs.distance <= 4.0 && rng.next() < 0.55) {
        return { kind: 'attack', slot: 'ultimate' };
      }
      if (obs.available.skill_1 && obs.distance <= 3.5 && obs.distance >= 1.2 && rng.next() < 0.45) {
        return { kind: 'attack', slot: 'skill_1' };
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

  // 5. 離開敵方熱油區（advanced）
  if (profile.resourceAware && obs.inEnemyHotOil) {
    if (obs.distance > 2.2 && rng.next() < 0.4) {
      return { kind: 'evade_dash', dirX: obs.escapeOilDirX, dirZ: obs.escapeOilDirZ };
    }
    return obs.distance < 2.5 ? { kind: 'retreat' } : { kind: 'strafe_r' };
  }

  // 6. 對空（對手跳躍中且近距）
  if (!obs.oppGrounded && obs.oppAction === 'jump' && obs.distance <= 2.4) {
    if (obs.oppActionInstance !== memory.lastEvaluatedThreatInstance) {
      memory.lastEvaluatedThreatInstance = obs.oppActionInstance;
      if (rng.next() < profile.antiAirChance) {
        if (obs.selfId === 'chef' && obs.available.skill_3) {
          return { kind: 'attack', slot: 'skill_3' };
        }
        return { kind: 'attack', slot: obs.available.light_1 ? 'light_1' : 'heavy' };
      }
    }
  }

  // 7. 決策間隔節流（懲罰對手 recovery 例外，可即時出招）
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

  // 8. 不主動硬打對手霸體（advanced），除非用必殺技破霸體
  if (profile.resourceAware && obs.oppHasSuperArmor) {
    if (obs.available.ultimate && obs.distance <= getUltimateEffectiveRange(obs.selfId)) {
      return { kind: 'attack', slot: 'ultimate' };
    }
    if (obs.distance < 3.0) {
      const side: 1 | -1 = rng.next() < 0.5 ? 1 : -1;
      const perp = perpendicularDir(obs.toOppX, obs.toOppZ, side);
      return rng.next() < 0.5
        ? { kind: 'evade_dash', dirX: perp.x, dirZ: perp.z }
        : { kind: 'retreat' };
    }
    return { kind: 'wait' };
  }

  // 9. 基礎 AI 簡化策略 vs 進階 AI 職業策略
  if (!profile.useFighterIdealRange) {
    return decideBasicNeutral(obs, memory, rng);
  }
  return decideAdvancedProfessionNeutral(obs, profile, memory, rng);
}

function getUltimateEffectiveRange(fighterId: AIObservation['selfId']): number {
  switch (fighterId) {
    case 'chef':
      return 3.0;
    case 'firefighter':
      return 11.0;
    case 'surgeon':
      return 4.0;
    case 'worker':
      return 6.0;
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
  if (obs.available.ultimate) {
    if (obs.selfId === 'firefighter' && obs.selfMechanicValue >= 50 && obs.distance >= 3.0 && obs.distance <= 11.0) {
      return { kind: 'attack', slot: 'ultimate' };
    }
    if (obs.selfId === 'worker' && obs.distance >= 2.0 && obs.distance <= 6.0) {
      return { kind: 'attack', slot: 'ultimate' };
    }
    if (obs.selfId === 'chef' && obs.distance <= 2.9) {
      return { kind: 'attack', slot: 'ultimate' };
    }
    // 貼身（<= 1.45）留給下方輕連段，命中後再接 AED／必殺。
    if (obs.selfId === 'surgeon' && obs.distance > 1.45 && obs.distance <= 3.8) {
      return { kind: 'attack', slot: 'ultimate' };
    }
  }

  // 外科醫師揮空懲罰：滿氣必殺優先；貼身不單發突刺，改走輕連段。
  if (
    obs.selfId === 'surgeon' &&
    obs.available.skill_1 &&
    obs.distance > 1.45 &&
    obs.distance <= 3.6
  ) {
    return { kind: 'attack', slot: 'skill_1' };
  }

  const fastest = pickFastestReachableMove(obs);
  if (fastest === 'light_1') {
    const ender = pickSkillEnder(obs);
    const slots: AttackActionState[] = ender
      ? ['light_1', 'light_2', 'light_3', ender]
      : ['light_1', 'light_2', 'light_3'];
    return { kind: 'combo', slots, hitConfirmUltimate: profile.hitConfirmUltimate && obs.available.ultimate };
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
      return obs.available.skill_1 && obs.selfMechanicValue >= 30 ? 'skill_1' : null;
    case 'surgeon':
      if (obs.available.skill_2 && obs.distance <= 1.5) return 'skill_2';
      return obs.available.skill_1 ? 'skill_1' : null;
    case 'worker':
      return obs.available.skill_1 ? 'skill_1' : null;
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
  if (roll < 0.72 && obs.available.ultimate && obs.distance <= getUltimateEffectiveRange(obs.selfId)) {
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

  // 對手倒地躺地時不揮空近戰，改用區域／強化／走位
  if (obs.oppAction === 'knockdown' && obs.oppGrounded) {
    if (obs.selfId === 'chef' && !obs.selfHasHotOilZone && obs.distance >= 2.2 && obs.distance <= 4.8 && obs.available.skill_1) {
      return { kind: 'attack', slot: 'skill_1' };
    }
    if (obs.selfId === 'surgeon' && obs.available.skill_3 && obs.distance >= 3.2) {
      return { kind: 'attack', slot: 'skill_3' };
    }
    if (obs.selfId === 'worker' && obs.available.ultimate && obs.distance >= 2.0 && obs.distance <= 5.5 && obs.oppActionFrame >= 45) {
      return { kind: 'attack', slot: 'ultimate' };
    }
    return obs.distance > ideal.max ? { kind: 'approach' } : { kind: 'wait' };
  }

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
          hitConfirmUltimate: profile.hitConfirmUltimate && obs.available.ultimate,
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
          hitConfirmUltimate: profile.hitConfirmUltimate && obs.available.ultimate,
        };
      }
      if (obs.distance > ideal.max) {
        return { kind: 'approach' };
      }
      // 被動對手不會給 startup／揮空窗口。理想距離若只走位，會僵持到時間到。
      // 低頻逼近（0.16，遠低於舊版中立 skill_1 的 0.55）；跌出下緣後繼續貼，直到 <= 1.45 的輕連段。
      // 不在這裡單發 skill_1。出招中的對手仍維持拉開。
      const passiveOpp =
        obs.oppAction === 'idle' || obs.oppAction === 'move' || obs.oppAction === 'guard';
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
          hitConfirmUltimate: profile.hitConfirmUltimate && obs.available.ultimate,
        };
      }
      // 遠距接近（偶爾衝刺）
      if (obs.distance > 3.8 && rng.next() < 0.35) {
        return { kind: 'evade_dash', dirX: obs.toOppX, dirZ: obs.toOppZ };
      }
      return { kind: 'approach' };
    }
  }
}

export function isAttackSlotAvailable(obs: AIObservation, slot: AttackActionState): boolean {
  return (ATTACK_ACTION_STATES as readonly AttackActionState[]).includes(slot) && obs.available[slot];
}
