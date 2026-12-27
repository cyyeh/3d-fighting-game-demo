/**
 * 全部 12 職業 × 8 招（96 個 MoveId）幀數據與角色調校值索引
 * （SPEC §1, §5；新增 8 職業依 docs/expansion-12-spec.md §2.3）。
 */

import { ATTACK_ACTION_STATES, FIGHTER_IDS, moveIdOf } from '../../types/combat';
import type { AttackActionState, FighterId, MoveId } from '../../types/combat';
import type { FighterTuning, HitWindow, MotionSegment, MoveFrameData, MoveSpawn } from './types';
import { CHEF_FRAME_DATA, CHEF_TUNING } from './chef';
import { FIREFIGHTER_FRAME_DATA, FIREFIGHTER_TUNING } from './firefighter';
import { SURGEON_FRAME_DATA, SURGEON_TUNING } from './surgeon';
import { WORKER_FRAME_DATA, WORKER_TUNING } from './worker';
import { POLICE_FRAME_DATA, POLICE_TUNING } from './police';
import { MECHANIC_FRAME_DATA, MECHANIC_TUNING } from './mechanic';
import { ELECTRICIAN_FRAME_DATA, ELECTRICIAN_TUNING } from './electrician';
import { COURIER_FRAME_DATA, COURIER_TUNING } from './courier';
import { BOXER_FRAME_DATA, BOXER_TUNING } from './boxer';
import { BARISTA_FRAME_DATA, BARISTA_TUNING } from './barista';
import { LUMBERJACK_FRAME_DATA, LUMBERJACK_TUNING } from './lumberjack';
import { SCIENTIST_FRAME_DATA, SCIENTIST_TUNING } from './scientist';

export type { FighterTuning, HitboxShape, HitWindow, MotionSegment, MoveFrameData, MoveSpawn } from './types';
export { resolveMoveVariant } from './variants';

export const FIGHTER_TUNING: Readonly<Record<FighterId, FighterTuning>> = {
  chef: CHEF_TUNING,
  firefighter: FIREFIGHTER_TUNING,
  surgeon: SURGEON_TUNING,
  worker: WORKER_TUNING,
  police: POLICE_TUNING,
  mechanic: MECHANIC_TUNING,
  electrician: ELECTRICIAN_TUNING,
  courier: COURIER_TUNING,
  boxer: BOXER_TUNING,
  barista: BARISTA_TUNING,
  lumberjack: LUMBERJACK_TUNING,
  scientist: SCIENTIST_TUNING,
};

const BY_FIGHTER: Readonly<Record<FighterId, Readonly<Record<AttackActionState, MoveFrameData>>>> = {
  chef: CHEF_FRAME_DATA,
  firefighter: FIREFIGHTER_FRAME_DATA,
  surgeon: SURGEON_FRAME_DATA,
  worker: WORKER_FRAME_DATA,
  police: POLICE_FRAME_DATA,
  mechanic: MECHANIC_FRAME_DATA,
  electrician: ELECTRICIAN_FRAME_DATA,
  courier: COURIER_FRAME_DATA,
  boxer: BOXER_FRAME_DATA,
  barista: BARISTA_FRAME_DATA,
  lumberjack: LUMBERJACK_FRAME_DATA,
  scientist: SCIENTIST_FRAME_DATA,
};

const frameDataMap = {} as Record<MoveId, MoveFrameData>;
for (const fighterId of FIGHTER_IDS) {
  for (const slot of ATTACK_ACTION_STATES) {
    frameDataMap[moveIdOf(fighterId, slot)] = BY_FIGHTER[fighterId][slot];
  }
}

export const FRAME_DATA: Readonly<Record<MoveId, MoveFrameData>> = frameDataMap;

export function getMoveFrameData(id: MoveId): MoveFrameData {
  return FRAME_DATA[id];
}

/** 計算招式不含投射物之最大近戰觸及（公尺），供 AI 感知與測試使用。 */
export function computeMoveMeleeReach(data: MoveFrameData): number {
  let lastActive = data.startup;
  let maxWindowReach = 0;
  for (const w of data.windows) {
    if (w.end > lastActive) lastActive = w.end;
    const reach = w.shape.kind === 'sphere' ? w.shape.forward + w.shape.radius : w.shape.radius;
    if (reach > maxWindowReach) maxWindowReach = reach;
  }
  let motionSum = 0;
  for (const seg of data.motion) {
    if (seg.direction === 'back' || seg.direction === 'side_back') continue;
    if (seg.start <= lastActive) {
      motionSum += seg.distance;
    }
  }
  return motionSum + maxWindowReach;
}

/**
 * 腎上腺素狀態下的時間軸縮放（SPEC §5）：
 * 以 round(x / 1.2) 縮短 startup 與 recovery（active 不變），重建一份 MoveFrameData。
 */
export function scaleFrameDataForAdrenaline(base: MoveFrameData, speedFactor = 1.2): MoveFrameData {
  const scaledStartup = Math.max(1, Math.round(base.startup / speedFactor));
  const deltaS = scaledStartup - base.startup;

  let origLastActive = base.startup;
  for (const w of base.windows) {
    if (w.end > origLastActive) origLastActive = w.end;
  }
  if (base.windows.length === 0 && base.spawns) {
    for (const s of base.spawns) {
      if (s.frame > origLastActive) origLastActive = s.frame;
    }
  }

  const origRecovery = Math.max(0, base.totalFrames - (origLastActive + 1));
  const scaledRecovery = origRecovery > 0 ? Math.max(1, Math.round(origRecovery / speedFactor)) : 0;
  const newLastActive = origLastActive + deltaS;
  const totalFrames = Math.max(newLastActive + 1, newLastActive + 1 + scaledRecovery);

  const shiftFrame = (f: number): number => {
    if (f < base.startup) {
      return Math.max(0, Math.min(scaledStartup - 1, Math.round(f / speedFactor)));
    }
    if (f <= origLastActive) {
      return Math.max(0, f + deltaS);
    }
    const offset = f - origLastActive;
    return Math.min(totalFrames - 1, newLastActive + Math.max(1, Math.round(offset / speedFactor)));
  };

  const windows: HitWindow[] = base.windows.map((w) => ({
    ...w,
    start: Math.max(0, w.start + deltaS),
    end: Math.max(0, w.end + deltaS),
  }));

  const motion: MotionSegment[] = base.motion.map((m) => {
    const start = shiftFrame(m.start);
    const end = Math.max(start, shiftFrame(m.end));
    return { ...m, start, end };
  });

  const spawns: MoveSpawn[] | undefined = base.spawns?.map((s) => ({
    ...s,
    frame: Math.max(0, s.frame + deltaS),
  }));

  const scaleRange = (range: readonly [number, number] | undefined): readonly [number, number] | undefined => {
    if (!range) return undefined;
    const s = shiftFrame(range[0]);
    const e = Math.max(s, shiftFrame(range[1]));
    return [s, e] as const;
  };

  return {
    ...base,
    startup: scaledStartup,
    totalFrames,
    windows,
    motion,
    spawns,
    invulnerable: scaleRange(base.invulnerable),
    armor: scaleRange(base.armor),
    counterStance: scaleRange(base.counterStance),
    airborne: scaleRange(base.airborne),
    chainWindowEnd: base.chainWindowEnd !== undefined ? Math.min(totalFrames - 1, shiftFrame(base.chainWindowEnd)) : undefined,
    whiffJumpTo: base.whiffJumpTo !== undefined ? Math.min(totalFrames - 1, shiftFrame(base.whiffJumpTo)) : undefined,
    counterJumpTo:
      base.counterJumpTo !== undefined ? Math.min(totalFrames - 1, shiftFrame(base.counterJumpTo)) : undefined,
    armorCounterJumpTo:
      base.armorCounterJumpTo !== undefined ? Math.min(totalFrames - 1, shiftFrame(base.armorCounterJumpTo)) : undefined,
  };
}
