/**
 * 戰鬥核心公開匯出（整合層與測試統一由此引用，SPEC §1）。
 */

export { CORE_CONSTANTS } from './constants';
export { createRng } from './rng';
export type { SeededRng } from './rng';
export { angleDiff, horizontalDistance, pointSegmentDistance, rightFromYaw, worldToScreenMove, wrapAngle } from './math';
export {
  FIGHTER_TUNING,
  FRAME_DATA,
  computeMoveMeleeReach,
  getMoveFrameData,
  scaleFrameDataForAdrenaline,
} from './frameData';
export type {
  FighterTuning,
  HitWindow,
  HitboxShape,
  MotionSegment,
  MoveFrameData,
  MoveSpawn,
} from './frameData';
export { canStartMove } from './availability';
export { createCombatSimulation, createMatchConfig, createMultiMatchConfig } from './simulation';
export type { MatchConfigPartial, MultiMatchConfigPartial } from './simulation';
