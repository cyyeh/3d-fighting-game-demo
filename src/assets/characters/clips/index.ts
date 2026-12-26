/**
 * 四職業自製 keyframe 片段登錄：每位角色 = 共用片段（防禦、破防、起身、落敗、衝刺、跳躍）
 * + 職業片段（待機、輕重連段、3 招專屬技、必殺技、勝利）。
 */

import type { FighterId } from '../../../types/combat';
import type { ClipSpec } from './bake';
import { chefClips, CHEF_STYLE } from './chef';
import { firefighterClips, FIREFIGHTER_STYLE } from './firefighter';
import { surgeonClips, SURGEON_STYLE } from './surgeon';
import { workerClips, WORKER_STYLE } from './worker';
import type { FighterStyle } from './common';
import { dashClips, defeatClip, guardBreakClip, guardClip, jumpClip, wakeupClip } from './common';

export { MOVE_TIMINGS, adrenalineSyncMarkers, impactMarkersOf, REACTION_SYNC } from './timings';
export type { ClipSpec, KeyPose } from './bake';
export type { FighterStyle } from './common';

export const FIGHTER_STYLES: Readonly<Record<FighterId, FighterStyle>> = {
  chef: CHEF_STYLE,
  firefighter: FIREFIGHTER_STYLE,
  surgeon: SURGEON_STYLE,
  worker: WORKER_STYLE,
};

const FIGHTER_CLIPS: Readonly<Record<FighterId, () => ClipSpec[]>> = {
  chef: chefClips,
  firefighter: firefighterClips,
  surgeon: surgeonClips,
  worker: workerClips,
};

/** 某位角色所有 keyframe 片段規格（名稱 `kf:<fighter>/<action>` 與 `kf:common/*`）。 */
export function fighterClipSpecs(fighterId: FighterId): ClipSpec[] {
  const style = FIGHTER_STYLES[fighterId];
  return [
    ...FIGHTER_CLIPS[fighterId](),
    guardClip(style, `kf:${fighterId}/guard`),
    guardBreakClip(style, `kf:${fighterId}/guard_break`),
    wakeupClip(style, `kf:${fighterId}/wakeup`),
    defeatClip(style, `kf:${fighterId}/defeat`),
    ...dashClips(style),
    jumpClip(style),
  ];
}
