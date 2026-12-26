/**
 * 核心戰鬥系統常數（首版基準，集中於此供後續平衡調校）。
 */

import { CHARACTER_SCALE } from '../types/assets';
import { COMBAT_BASELINE } from '../types/combat';
import type { CameraShakeHint, ImpactFeedback, ImpactStrength } from '../types/combat';

export const CORE_CONSTANTS = {
  /** 重力加速度（m/s²）。 */
  GRAVITY: 25,
  /** 起跳初速（m/s）；頂點約 1.2m，滯空約 38 幀。 */
  JUMP_VELOCITY: 7.75,
  /** 跳躍參考總幀數（落地時提前收尾）。 */
  JUMP_TOTAL_FRAMES: 38,
  /** 地面摩擦減速度（m/s²），僅作用於擊退與招式殘速。 */
  GROUND_FRICTION: 18,
  /** 雙方最小水平推擠距離（2 × collisionRadius = 0.8m）。 */
  PUSH_MIN_DISTANCE: CHARACTER_SCALE.collisionRadius * 2,
  /** 受擊膠囊半徑（0.4m）。 */
  HURTBOX_RADIUS: CHARACTER_SCALE.collisionRadius,
  /** 受擊膠囊下球心高度（m）。 */
  HURTBOX_Y_MIN: CHARACTER_SCALE.collisionRadius,
  /** 受擊膠囊上球心高度（m），站高 1.75 - 0.4 = 1.35。 */
  HURTBOX_Y_MAX: CHARACTER_SCALE.standingHeight - CHARACTER_SCALE.collisionRadius,
  /** 角色站高（m）。 */
  STANDING_HEIGHT: CHARACTER_SCALE.standingHeight,
  /** 指令緩衝有效幀數。 */
  INPUT_BUFFER_FRAMES: 6,
  /** 衝刺開始取消至攻擊的最低幀數。 */
  DASH_CANCEL_MIN_FRAME: 12,
  /** 衝刺位移起始與結束幀（含首尾）。 */
  DASH_MOTION_START_FRAME: 1,
  DASH_MOTION_END_FRAME: 14,
  /** 衝刺無敵起訖幀（含首尾）。 */
  DASH_INVULN_START_FRAME: 1,
  DASH_INVULN_END_FRAME: 8,
  /** 攻擊 startup 期間每幀最大面向追蹤角度（度）。 */
  STARTUP_TRACK_DEG_PER_FRAME: 15,

  /** 正面防禦判定半角（度）；來向與面向夾角 ≤ 100° 才可防禦。 */
  GUARD_ARC_DEG: 100,
  /** 上次被削防後開始回復防禦值的延遲幀數。 */
  GUARD_REGEN_DELAY: 90,
  /** 防禦值回復速率（每秒）。 */
  GUARD_REGEN_PER_SEC: 20,
  /** 破防踉蹌總幀數，結束後防禦值回滿。 */
  GUARD_BREAK_FRAMES: 50,
  /** 技能與必殺被防禦時的削血比例。 */
  CHIP_RATIO: 0.1,

  /** 一般反擊傷害倍率。 */
  COUNTER_DAMAGE: 1.2,
  /** 外科醫師精準突刺反擊傷害倍率。 */
  SURGEON_SKILL1_COUNTER_DAMAGE: 1.5,
  /** 反擊附加受擊硬直幀數。 */
  COUNTER_HITSTUN_BONUS: 6,

  /** 連段補正參數：n ≤ 2 為 1；之後 max(minScale, 1 - step * (n - 2))。 */
  COMBO_SCALING_STEP: 0.1,
  COMBO_SCALING_MIN: 0.35,
  COMBO_SCALING_ULTIMATE_MIN: 0.5,

  /** 氣量增減比率。 */
  METER_ON_HIT: 0.1,
  METER_ON_TAKEN: 0.06,
  METER_ON_GUARD_DEFENDER: 3,
  METER_ON_GUARD_ATTACKER: 1,

  /** 擊飛與倒地速度基準（m/s）。 */
  LAUNCH_VY: 8,
  LAUNCH_VH: 2.5,
  KNOCKDOWN_VY: 4,
  KNOCKDOWN_VH: 2.5,
  /** 浮空追打上限段數；超過後落地前無敵。 */
  JUGGLE_LIMIT: 3,
  /** 浮空受擊最小維持上揚速度（m/s）。 */
  JUGGLE_POP_VY: 4.5,
  /** 倒地各階段幀數：0–19 下落、20–59 躺地。 */
  KNOCKDOWN_FALL_FRAMES: 20,
  KNOCKDOWN_LIE_FRAMES: 40,
  KNOCKDOWN_TOTAL_FRAMES: 60,
  /** 起身動作總幀數。 */
  WAKEUP_FRAMES: 24,
  /** 起身無敵總幀數（引用共用契約）。 */
  WAKEUP_INVULNERABLE_FRAMES: COMBAT_BASELINE.wakeupInvulnerableFrames,

  /** 邊界撞擊判定速度門檻（m/s）與徑向反彈係數。 */
  BOUNDARY_IMPACT_SPEED: 6,
  BOUNDARY_BOUNCE_RATIO: 0.3,

  /** 必殺鎖定時守方相對攻方的前方固定距離（m）。 */
  ULTIMATE_LOCK_DISTANCE: 1.1,

  /** 職業機制與狀態常數。 */
  CHEF_HEAT_MELEE_GAIN: 8,
  CHEF_HEAT_OIL_GAIN: 2,
  CHEF_HEAT_DECAY_DELAY: 180,
  CHEF_HEAT_DECAY_PER_SEC: 20,
  HOT_OIL_RADIUS: 1.8,
  HOT_OIL_ENHANCED_RADIUS: 2.7,
  HOT_OIL_DURATION: 300,
  HOT_OIL_BURN_SLOW_FRAMES: 60,
  HOT_OIL_BURN_SLOW_MAGNITUDE: 0.3,
  HOT_OIL_DAMAGE_INTERVAL: 15,
  HOT_OIL_DAMAGE: 3,

  FIREFIGHTER_WATER_SKILL1_COST: 30,
  FIREFIGHTER_WATER_ULT_MIN_FULL: 50,
  FIREFIGHTER_WATER_REGEN_DELAY: 30,
  FIREFIGHTER_WATER_REGEN_PER_SEC: 15,
  SMOKE_SCREEN_RADIUS: 2.5,
  SMOKE_SCREEN_DURATION: 240,
  SMOKE_COUNTER_BUFF_FRAMES: 180,

  SURGEON_AED_INITIAL: 50,
  SURGEON_AED_REGEN_PER_SEC: 4,
  SURGEON_AED_GUARD_GAIN: 10,
  SURGEON_AED_SKILL1_GAIN: 10,
  SURGEON_AED_SKILL1_COUNTER_GAIN: 25,
  SURGEON_AED_SKILL2_COST: 50,
  SURGEON_AED_PARALYSIS_FRAMES: 60,
  SURGEON_ULT_PARALYSIS_FRAMES: 90,
  SURGEON_ADRENALINE_FRAMES: 480,
  SURGEON_ADRENALINE_MAGNITUDE: 0.2,

  WORKER_ARMOR_DAMAGE_RATIO: 0.7,
  WORKER_HELMET_STANCE_DAMAGE_RATIO: 0.5,
  WORKER_HELMET_DURABILITY_RATIO: 0.6,
  WORKER_HELMET_COOLDOWN_FRAMES: 300,
  WORKER_HELMET_RECOVER_VALUE: 50,
  WORKER_HELMET_REGEN_PER_SEC: 5,
  WORKER_HELMET_COUNTER_JUMP_FRAME: 72,
  WORKER_ULT_APEX_HEIGHT: 5.0,

  /** BO3 階段時間與 KO 慢動作。 */
  ROUND_INTRO_FRAMES: 90,
  KO_FRAMES: 120,
  KO_SLOWMO_FRAMES: 45,
  KO_TIME_SCALE: 0.3,
  ROUND_END_FRAMES: 90,

  /** 頓幀基準。 */
  HITSTOP_LIGHT: 6,
  HITSTOP_HEAVY: 10,
  HITSTOP_SKILL: 9,
  HITSTOP_ULTIMATE_HIT: 8,
  HITSTOP_ULTIMATE_FINAL: 18,
  HITSTOP_MULTI_PROJECTILE: 3,

  /** 鏡頭震動基準。 */
  SHAKE_HEAVY: { amplitude: 0.05, durationFrames: 10 } as Readonly<CameraShakeHint>,
  SHAKE_ULTIMATE: { amplitude: 0.12, durationFrames: 18 } as Readonly<CameraShakeHint>,
  SHAKE_BOUNDARY: { amplitude: 0.08, durationFrames: 12 } as Readonly<CameraShakeHint>,
} as const;

export function shakeForStrength(strength: ImpactStrength): CameraShakeHint | null {
  switch (strength) {
    case 'light':
      return null;
    case 'heavy':
      return { ...CORE_CONSTANTS.SHAKE_HEAVY };
    case 'ultimate':
      return { ...CORE_CONSTANTS.SHAKE_ULTIMATE };
  }
}

export function makeFeedback(strength: ImpactStrength, hitstopFrames: number): ImpactFeedback {
  return {
    strength,
    hitstopFrames,
    shake: shakeForStrength(strength),
  };
}

export function makeBoundaryFeedback(): ImpactFeedback {
  return {
    strength: 'heavy',
    hitstopFrames: 0,
    shake: { ...CORE_CONSTANTS.SHAKE_BOUNDARY },
  };
}
