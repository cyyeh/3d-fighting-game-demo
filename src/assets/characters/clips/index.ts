/**
 * 12 職業自製 keyframe 片段登錄：每位角色 = 共用片段（防禦、破防、起身、落敗、衝刺、跳躍）
 * + 職業片段（待機、輕重連段、3 招專屬技、必殺技、勝利）。
 * 新增職業每職業一檔 `clips/<id>.ts`：匯出 `<ID>_STYLE: FighterStyle` 與 `<id>Clips(): ClipSpec[]`。
 */

import type { FighterId } from '../../../types/combat';
import type { ClipSpec } from './bake';
import { baristaClips, BARISTA_STYLE } from './barista';
import { boxerClips, BOXER_STYLE } from './boxer';
import { chefClips, CHEF_STYLE } from './chef';
import { courierClips, COURIER_STYLE } from './courier';
import { electricianClips, ELECTRICIAN_STYLE } from './electrician';
import { firefighterClips, FIREFIGHTER_STYLE } from './firefighter';
import { lumberjackClips, LUMBERJACK_STYLE } from './lumberjack';
import { mechanicClips, MECHANIC_STYLE } from './mechanic';
import { policeClips, POLICE_STYLE } from './police';
import { scientistClips, SCIENTIST_STYLE } from './scientist';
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
  police: POLICE_STYLE,
  mechanic: MECHANIC_STYLE,
  electrician: ELECTRICIAN_STYLE,
  courier: COURIER_STYLE,
  boxer: BOXER_STYLE,
  barista: BARISTA_STYLE,
  lumberjack: LUMBERJACK_STYLE,
  scientist: SCIENTIST_STYLE,
};

const FIGHTER_CLIPS: Readonly<Record<FighterId, () => ClipSpec[]>> = {
  chef: chefClips,
  firefighter: firefighterClips,
  surgeon: surgeonClips,
  worker: workerClips,
  police: policeClips,
  mechanic: mechanicClips,
  electrician: electricianClips,
  courier: courierClips,
  boxer: boxerClips,
  barista: baristaClips,
  lumberjack: lumberjackClips,
  scientist: scientistClips,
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
