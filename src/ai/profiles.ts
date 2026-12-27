/**
 * 基礎（basic）與進階（advanced）AI 難度參數與 12 職業理想距離
 * （SPEC §9.2–§9.3；12 職業基準見 docs/expansion-12-spec.md §5）。
 */

import type { AIDifficulty, FighterId } from '../types/combat';

export interface AIProfile {
  readonly difficulty: AIDifficulty;
  /** 觀察反應延遲（幀）。 */
  readonly reactionDelay: number;
  /** 一般中立決策間隔（幀）。 */
  readonly decisionInterval: number;
  /** 對手招式在觸及內時的防禦機率。 */
  readonly guardChance: number;
  /** 面對投射物或必殺技時的側閃機率。 */
  readonly evadeProjectileChance: number;
  /** 對手處於 recovery 時的懲罰機率。 */
  readonly punishChance: number;
  /** 對手跳躍時的對空機率。 */
  readonly antiAirChance: number;
  /** 輕攻擊連段上限段數（basic 2、advanced 3）。 */
  readonly maxLightCombo: 2 | 3;
  /** 是否在輕／重攻擊後取消技能。 */
  readonly cancelToSkill: boolean;
  /** 是否在命中確認後接必殺技。 */
  readonly hitConfirmUltimate: boolean;
  /** 資源意識（低防禦改閃、不打霸體／反制、離危險區域、起身先防、能量門檻判斷）。 */
  readonly resourceAware: boolean;
  /** 是否套用各職業專屬進階距離與策略。 */
  readonly useFighterIdealRange: boolean;
}

export const AI_PROFILES: Readonly<Record<AIDifficulty, AIProfile>> = {
  basic: {
    difficulty: 'basic',
    reactionDelay: 20,
    decisionInterval: 12,
    guardChance: 0.3,
    evadeProjectileChance: 0.15,
    punishChance: 0.2,
    antiAirChance: 0.1,
    maxLightCombo: 2,
    cancelToSkill: false,
    hitConfirmUltimate: false,
    resourceAware: false,
    useFighterIdealRange: false,
  },
  advanced: {
    difficulty: 'advanced',
    reactionDelay: 9,
    decisionInterval: 5,
    guardChance: 0.8,
    evadeProjectileChance: 0.7,
    punishChance: 0.85,
    antiAirChance: 0.7,
    maxLightCombo: 3,
    cancelToSkill: true,
    hitConfirmUltimate: true,
    resourceAware: true,
    useFighterIdealRange: true,
  },
};

export interface IdealRange {
  readonly min: number;
  readonly max: number;
}

export const BASIC_IDEAL_RANGE: IdealRange = { min: 1.5, max: 2.2 };

export const FIGHTER_IDEAL_RANGES: Readonly<Record<FighterId, IdealRange>> = {
  chef: { min: 1.0, max: 1.6 },
  firefighter: { min: 4.0, max: 7.0 },
  surgeon: { min: 2.5, max: 3.5 },
  worker: { min: 1.6, max: 2.2 },
  police: { min: 1.4, max: 2.2 },
  mechanic: { min: 1.2, max: 2.0 },
  electrician: { min: 3.5, max: 6.0 },
  courier: { min: 1.2, max: 2.6 },
  boxer: { min: 0.9, max: 1.5 },
  barista: { min: 2.0, max: 3.5 },
  lumberjack: { min: 1.8, max: 2.6 },
  scientist: { min: 3.0, max: 5.5 },
};
