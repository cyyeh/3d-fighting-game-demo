/**
 * 招式幀數據與角色調校型別（SPEC §5）。
 */

import type {
  GroundZoneKind,
  HitReaction,
  ImpactStrength,
  MoveId,
  ProjectileKind,
  StatusEffectKind,
} from '../../types/combat';

export type HitboxShape =
  | {
      readonly kind: 'sphere';
      readonly forward: number;
      readonly up: number;
      readonly right: number;
      readonly radius: number;
      /** 選用的高度裁切（相對攻方腳底，公尺）。 */
      readonly yMin?: number;
      readonly yMax?: number;
    }
  | {
      readonly kind: 'arc';
      readonly radius: number;
      readonly halfAngleDeg: number;
      /** 高度區間（相對攻方腳底，公尺）。 */
      readonly yMin: number;
      readonly yMax: number;
    };

export interface HitWindow {
  /** 含首尾的 active 幀。 */
  readonly start: number;
  readonly end: number;
  readonly shape: HitboxShape;
  readonly damage: number;
  readonly guardDamage: number;
  readonly hitstun: number;
  readonly blockstun: number;
  readonly reaction: HitReaction;
  readonly strength: ImpactStrength;
  /** 覆寫頓幀（未指定時依招式槽位與 strength 決定）。 */
  readonly hitstopFrames?: number;
  /** 水平擊退速度（m/s，沿攻方→守方）。 */
  readonly knockback: number;
  readonly launchVy?: number;
  /** 同窗多段命中控制。 */
  readonly maxHits?: number;
  readonly hitInterval?: number;
  /** 被防禦時直接破防。 */
  readonly guardBreak?: boolean;
  readonly unblockable?: boolean;
  /** 必殺技：命中即鎖定對手。 */
  readonly lockTrigger?: boolean;
  /** 必殺技：只在已鎖定時自動命中。 */
  readonly requiresLock?: boolean;
  readonly hitsAirborneOnly?: boolean;
  /** 額外施加狀態效果（例如 AED 麻痺）。 */
  readonly appliesStatus?: {
    readonly kind: StatusEffectKind;
    readonly durationFrames: number;
    readonly magnitude: number;
  };
  /** 僅在特定機制強化下生效（主廚滿火候猛火翻炒第 4 段）。 */
  readonly requiresHeatEnhanced?: boolean;
}

export interface MotionSegment {
  readonly start: number;
  readonly end: number;
  readonly distance: number;
  readonly direction: 'forward' | 'back' | 'side_back' | 'toward_target';
  readonly trackDegPerFrame?: number;
}

export interface MoveSpawn {
  readonly frame: number;
  readonly projectile?: ProjectileKind;
  readonly zone?: GroundZoneKind;
  readonly status?: StatusEffectKind;
}

export interface MoveFrameData {
  readonly moveId: MoveId;
  readonly totalFrames: number;
  /** 第一個 active（或 spawn）幀。 */
  readonly startup: number;
  readonly windows: readonly HitWindow[];
  readonly motion: readonly MotionSegment[];
  readonly invulnerable?: readonly [number, number];
  readonly armor?: readonly [number, number];
  /** 霸體不受安全帽耐久影響（建築工人必殺技）。 */
  readonly armorIgnoresHelmet?: boolean;
  readonly counterStance?: readonly [number, number];
  readonly chainWindowEnd?: number;
  readonly spawns?: readonly MoveSpawn[];
  /** 必殺技未鎖定時跳至此幀收招。 */
  readonly whiffJumpTo?: number;
  /** 腳本躍起區間（建築工人必殺技）。 */
  readonly airborne?: readonly [number, number];
}

export interface FighterTuning {
  readonly maxHp: number;
  readonly maxGuard: number;
  readonly walkSpeed: number;
  readonly dashDistance: number;
  readonly dashFrames: number;
}
