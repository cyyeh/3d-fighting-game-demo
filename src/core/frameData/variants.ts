/**
 * 機制驅動的招式變體（docs/expansion-12-spec.md §2.3、§3）。
 *
 * 出招當幀依「扣資源前」的公開機制狀態挑選預先建好的幀數據變體；時間軸（T、hits、activeEnd、
 * whiffJumpTo、jumpTo）一律與基準相同，只改 guardBreak、霸體、判定半徑與傷害。
 * 全部變體於模組載入時建表一次，執行期零配置、純函式、可決定性重現。
 */

import type { DeepReadonly, MultiFighterState as FighterState } from '../../types/combat';
import { CORE_CONSTANTS } from '../constants';
import { BOXER_FRAME_DATA } from './boxer';
import { COURIER_FRAME_DATA } from './courier';
import { ELECTRICIAN_FRAME_DATA, electricianUltimateWindows } from './electrician';
import { LUMBERJACK_FRAME_DATA, LUMBERJACK_HEAVY_ARMOR, lumberjackShockwaveWindows } from './lumberjack';
import { MECHANIC_FRAME_DATA, MECHANIC_SKILL1_OVERDRIVE_WINDOWS } from './mechanic';
import { POLICE_FRAME_DATA } from './police';
import { SCIENTIST_FRAME_DATA, scientistUltimateSpawns, scientistUltimateWindows } from './scientist';
import type { MoveFrameData } from './types';

function withGuardBreak(base: MoveFrameData): MoveFrameData {
  return { ...base, windows: base.windows.map((w) => ({ ...w, guardBreak: true })) };
}

/** 防線韌性滿值：盾牆衝撞附 guardBreak。 */
export const POLICE_SKILL1_FULL_STANCE: MoveFrameData = withGuardBreak(POLICE_FRAME_DATA.skill_1);
/** 扭力超載中：氣動渦輪突刺第 4 段 guardBreak。 */
export const MECHANIC_SKILL1_OVERDRIVE: MoveFrameData = {
  ...MECHANIC_FRAME_DATA.skill_1,
  windows: MECHANIC_SKILL1_OVERDRIVE_WINDOWS,
};
/** 準點動能強化中：極速甩尾第 2 段擊退降為 1.5，讓第 3 段（launch）能接上（核心調校；時間軸不變）。 */
export const COURIER_SKILL1_ENHANCED: MoveFrameData = {
  ...COURIER_FRAME_DATA.skill_1,
  windows: COURIER_FRAME_DATA.skill_1.windows.map((w, i) => (i === 1 ? { ...w, knockback: 1.5 } : w)),
};
/** 連擊節奏滿值：重砲肝臟擊附 guardBreak。 */
export const BOXER_SKILL2_FULL_RHYTHM: MoveFrameData = withGuardBreak(BOXER_FRAME_DATA.skill_2);
/** 巨木慣性 ≥ 50：劈柴重斬霸體 8–22。 */
export const LUMBERJACK_HEAVY_ARMORED: MoveFrameData = {
  ...LUMBERJACK_FRAME_DATA.heavy,
  armor: LUMBERJACK_HEAVY_ARMOR,
};
/** 巨木慣性滿值：巨木震地劈震波半徑 6.0m。 */
export const LUMBERJACK_SKILL2_ENHANCED: MoveFrameData = {
  ...LUMBERJACK_FRAME_DATA.skill_2,
  windows: lumberjackShockwaveWindows(true),
};
/** 電容 < 50：萬伏雷網半徑 3.0m、傷害 ×0.6。 */
export const ELECTRICIAN_ULTIMATE_WEAK: MoveFrameData = {
  ...ELECTRICIAN_FRAME_DATA.ultimate,
  windows: electricianUltimateWindows(true),
};
/** 液氮 < 50：絕對零度半徑 2.8m、傷害 ×0.6，低溫場半徑 2.8m。 */
export const SCIENTIST_ULTIMATE_WEAK: MoveFrameData = {
  ...SCIENTIST_FRAME_DATA.ultimate,
  windows: scientistUltimateWindows(true),
  spawns: scientistUltimateSpawns(true),
};

/**
 * 依出招者「扣資源前」的機制狀態挑選本次出招使用的幀數據（未命中任何條件時回傳 base 本身）。
 */
export function resolveMoveVariant(base: MoveFrameData, fighter: DeepReadonly<FighterState>): MoveFrameData {
  const m = fighter.mechanic;
  switch (base.moveId) {
    case 'police:skill_1':
      return m.active ? POLICE_SKILL1_FULL_STANCE : base;
    case 'mechanic:skill_1':
      return m.active ? MECHANIC_SKILL1_OVERDRIVE : base;
    case 'courier:skill_1':
      return m.active ? COURIER_SKILL1_ENHANCED : base;
    case 'boxer:skill_2':
      return m.active ? BOXER_SKILL2_FULL_RHYTHM : base;
    case 'lumberjack:heavy':
      return m.value >= CORE_CONSTANTS.LUMBERJACK_HEAVY_ARMOR_MIN ? LUMBERJACK_HEAVY_ARMORED : base;
    case 'lumberjack:skill_2':
      return m.active ? LUMBERJACK_SKILL2_ENHANCED : base;
    case 'electrician:ultimate':
      return m.value < CORE_CONSTANTS.ELECTRICIAN_ULT_MIN_FULL ? ELECTRICIAN_ULTIMATE_WEAK : base;
    case 'scientist:ultimate':
      return m.value < CORE_CONSTANTS.SCIENTIST_CRYO_ULT_MIN_FULL ? SCIENTIST_ULTIMATE_WEAK : base;
    default:
      return base;
  }
}
