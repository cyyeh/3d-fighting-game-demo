/**
 * 360° 移動、重力、招式位移、鎖定面向、推擠分離與競技場邊界（SPEC §2 步驟 4–5, §6.1–§6.2）。
 */

import {
  FIXED_TIMESTEP_SECONDS,
  forwardFromYaw,
  isAttackAction,
  yawFromDirection,
} from '../types/combat';
import type { CombatEvent, DeepReadonly, FighterState, GroundZoneKind } from '../types/combat';
import { ARENA_GEOMETRY } from '../types/stage';
import { enterAction, isReactionAction, syncActionProgress } from './actions';
import { CORE_CONSTANTS, makeBoundaryFeedback } from './constants';
import type { InternalFighter } from './fighter';
import { FIGHTER_TUNING } from './frameData';
import { DEG_TO_RAD, angleDiff, clamp, cloneVec3, horizontalDistance, wrapAngle } from './math';
import { walkSpeedFactor } from './status';

/** 會遮蔽鎖定的地面區域：擁有者站在區內時，對手面向不再追蹤（SPEC §6.1、docs/expansion-12-spec.md §4.2）。 */
export const CONCEALING_ZONE_KINDS: readonly GroundZoneKind[] = ['smoke_screen', 'steam_cloud'];

/** 檢查角色是否站在自己的濃煙區或蒸氣幕內（對手因此失去面向追蹤）。 */
export function isFighterHiddenInOwnSmoke(fighter: DeepReadonly<FighterState>): boolean {
  for (const z of fighter.zones) {
    if (!CONCEALING_ZONE_KINDS.includes(z.kind)) continue;
    if (horizontalDistance(fighter.position, z.position) <= z.radius) {
      return true;
    }
  }
  return false;
}

function updateFacing(internal: InternalFighter, opponent: InternalFighter): void {
  const f = internal.state;
  const opp = opponent.state;

  // 空中不可轉向；受擊、衝刺、勝負動作不轉向
  if (!f.grounded) return;
  const state = f.action.state;
  if (isReactionAction(state) || state === 'dash' || state === 'victory' || state === 'defeat') return;

  // 對手在自家濃煙區或蒸氣幕內時失去鎖定，保持原面向
  if (isFighterHiddenInOwnSmoke(opp)) return;

  const dx = opp.position.x - f.position.x;
  const dz = opp.position.z - f.position.z;
  if (Math.hypot(dx, dz) <= 1e-6) return;
  const targetYaw = yawFromDirection(dx, dz);

  if (state === 'idle' || state === 'move' || state === 'guard') {
    f.facingYaw = targetYaw;
    return;
  }

  if (isAttackAction(state) && internal.activeMoveData) {
    const frame = f.action.frame;
    let maxDeg = 0;

    // 檢查是否有招式位移段指定追蹤速度（例：猛火翻炒每段起手 12°/幀）
    for (const seg of internal.activeMoveData.motion) {
      if (seg.trackDegPerFrame !== undefined && frame >= seg.start && frame <= seg.end) {
        maxDeg = Math.max(maxDeg, seg.trackDegPerFrame);
      }
    }

    if (maxDeg === 0 && f.action.phase === 'startup') {
      maxDeg = CORE_CONSTANTS.STARTUP_TRACK_DEG_PER_FRAME;
    }

    if (maxDeg > 0) {
      const diff = angleDiff(f.facingYaw, targetYaw);
      const maxRad = maxDeg * DEG_TO_RAD;
      f.facingYaw = wrapAngle(f.facingYaw + clamp(diff, -maxRad, maxRad));
    }
  }
}

/** 步驟 4：單一角色移動積分、重力、招式位移與面向更新（頓幀角色由呼叫端跳過）。 */
export function integrateFighterMovement(
  internal: InternalFighter,
  opponent: InternalFighter,
  tick: number,
  events: CombatEvent[],
): void {
  const f = internal.state;
  const dt = FIXED_TIMESTEP_SECONDS;

  // 若正被對手必殺技鎖定，由鎖定邏輯維護位置（不自行移動）
  if (opponent.ultimateLockedTarget === f.slot) {
    return;
  }

  // 先更新面向（讓 startup 位移段沿更新後面向前進）
  updateFacing(internal, opponent);

  const state = f.action.state;
  const frame = f.action.frame;

  // 1. 走路直接指定水平速度；防禦不可移動
  if (state === 'move' && f.grounded) {
    const tuning = FIGHTER_TUNING[f.fighterId];
    // 緩速取 burn_slow／chill_slow 較大者（不相乘）、腎上腺素、外送員準點動能（docs/expansion-12-spec.md §4.1）
    const speed = tuning.walkSpeed * walkSpeedFactor(f);
    f.velocity.x = internal.lastMoveWorld.x * speed;
    f.velocity.z = internal.lastMoveWorld.z * speed;
  } else if (state === 'idle' && f.grounded) {
    // 殘餘水平速度依地面摩擦衰減（走路切回 idle 立刻歸零）
    applyGroundFriction(f, dt);
  } else if (state === 'guard' && f.grounded) {
    applyGroundFriction(f, dt);
  } else if (f.grounded && (isReactionAction(state) || state === 'victory' || state === 'defeat')) {
    applyGroundFriction(f, dt);
  } else if (f.grounded && isAttackAction(state)) {
    applyGroundFriction(f, dt);
  }

  // 2. 腳本躍起（建築工人必殺技 airborne 區間）
  const airborneRange = internal.activeMoveData?.airborne;
  const inScriptedAirborne =
    airborneRange !== undefined && frame >= airborneRange[0] && frame <= airborneRange[1];

  if (inScriptedAirborne && airborneRange) {
    const span = Math.max(1, airborneRange[1] - airborneRange[0]);
    const u = clamp((frame - airborneRange[0]) / span, 0, 1);
    const prevGrounded = f.grounded;
    f.position.y = CORE_CONSTANTS.WORKER_ULT_APEX_HEIGHT * 4 * u * (1 - u);
    f.velocity.y = 0;
    if (frame < airborneRange[1]) {
      f.grounded = false;
    } else {
      f.position.y = 0;
      f.grounded = true;
      if (!prevGrounded) {
        events.push({
          type: 'land',
          tick,
          slot: f.slot,
          position: cloneVec3(f.position),
          hard: false,
        });
      }
    }
  } else {
    // 3. 一般速度積分與重力
    f.position.x += f.velocity.x * dt;
    f.position.z += f.velocity.z * dt;

    if (!f.grounded) {
      f.position.y += f.velocity.y * dt;
      f.velocity.y -= CORE_CONSTANTS.GRAVITY * dt;

      if (f.position.y <= ARENA_GEOMETRY.floorY && f.velocity.y <= 0) {
        f.position.y = ARENA_GEOMETRY.floorY;
        f.velocity.y = 0;
        f.grounded = true;
        internal.juggleCount = 0;
        internal.juggleInvulnerable = false;

        if (f.action.state === 'knockdown') {
          if (f.action.frame < CORE_CONSTANTS.KNOCKDOWN_FALL_FRAMES) {
            f.action.frame = CORE_CONSTANTS.KNOCKDOWN_FALL_FRAMES;
          }
          syncActionProgress(internal);
          events.push({
            type: 'land',
            tick,
            slot: f.slot,
            position: cloneVec3(f.position),
            hard: true,
          });
          events.push({
            type: 'knockdown',
            tick,
            slot: f.slot,
            position: cloneVec3(f.position),
          });
        } else {
          f.velocity.x = 0;
          f.velocity.z = 0;
          events.push({
            type: 'land',
            tick,
            slot: f.slot,
            position: cloneVec3(f.position),
            hard: false,
          });
          enterAction(internal, 'idle', null, 0);
        }
      }
    }
  }

  // 4. 衝刺位移（第 1–14 幀平均分布）
  if (
    f.action.state === 'dash' &&
    frame >= CORE_CONSTANTS.DASH_MOTION_START_FRAME &&
    frame <= CORE_CONSTANTS.DASH_MOTION_END_FRAME
  ) {
    const tuning = FIGHTER_TUNING[f.fighterId];
    const frames = CORE_CONSTANTS.DASH_MOTION_END_FRAME - CORE_CONSTANTS.DASH_MOTION_START_FRAME + 1;
    const stepDist = (tuning.dashDistance * internal.dashScale) / frames;
    f.position.x += internal.dashDir.x * stepDist;
    f.position.z += internal.dashDir.z * stepDist;
  }

  // 5. 招式位移段
  if (isAttackAction(f.action.state) && internal.activeMoveData) {
    const fwd = forwardFromYaw(f.facingYaw);
    for (const seg of internal.activeMoveData.motion) {
      if (frame < seg.start || frame > seg.end) continue;
      const count = seg.end - seg.start + 1;
      let dirX = fwd.x;
      let dirZ = fwd.z;
      let totalDist = seg.distance;

      if (seg.direction === 'back') {
        dirX = -fwd.x;
        dirZ = -fwd.z;
      } else if (seg.direction === 'side_back' && internal.moveSideBackDir) {
        dirX = internal.moveSideBackDir.x;
        dirZ = internal.moveSideBackDir.z;
      } else if (seg.direction === 'toward_target' && internal.moveTargetPos) {
        const dx = internal.moveTargetPos.x - f.position.x;
        const dz = internal.moveTargetPos.z - f.position.z;
        const remDist = Math.hypot(dx, dz);
        const remFrames = seg.end - frame + 1;
        const maxPerFrame = seg.distance / count;
        const stepDist = Math.min(maxPerFrame, remDist / Math.max(1, remFrames));
        if (remDist > 1e-6) {
          f.position.x += (dx / remDist) * stepDist;
          f.position.z += (dz / remDist) * stepDist;
        }
        continue;
      }

      const stepDist = totalDist / count;
      f.position.x += dirX * stepDist;
      f.position.z += dirZ * stepDist;
    }
  }
}

function applyGroundFriction(f: FighterState, dt: number): void {
  const speed = Math.hypot(f.velocity.x, f.velocity.z);
  if (speed <= 1e-6) {
    f.velocity.x = 0;
    f.velocity.z = 0;
    return;
  }
  const drop = CORE_CONSTANTS.GROUND_FRICTION * dt;
  if (drop >= speed) {
    f.velocity.x = 0;
    f.velocity.z = 0;
  } else {
    const ratio = (speed - drop) / speed;
    f.velocity.x *= ratio;
    f.velocity.z *= ratio;
  }
}

/** 維護必殺技鎖定中守方固定在攻方前方 1.1m（且雙方皆保持於競技場內）。 */
export function enforceUltimateLockPosition(
  attacker: InternalFighter,
  defender: InternalFighter,
): void {
  if (attacker.ultimateLockedTarget !== defender.state.slot) return;
  const att = attacker.state;
  const def = defender.state;
  const fwd = forwardFromYaw(att.facingYaw);
  const dist = CORE_CONSTANTS.ULTIMATE_LOCK_DISTANCE;

  let targetX = att.position.x + fwd.x * dist;
  let targetZ = att.position.z + fwd.z * dist;
  const targetR = Math.hypot(targetX, targetZ);

  if (targetR > ARENA_GEOMETRY.combatRadius) {
    // 若攻方貼邊朝外，將攻方略為往內回推，維持 1.1m 距離與半徑 ≤ 12m
    const scale = ARENA_GEOMETRY.combatRadius / targetR;
    targetX *= scale;
    targetZ *= scale;
    att.position.x = targetX - fwd.x * dist;
    att.position.z = targetZ - fwd.z * dist;
    clampSingleToArena(att);
  }

  def.position.x = targetX;
  def.position.y = 0;
  def.position.z = targetZ;
  def.velocity.x = 0;
  def.velocity.y = 0;
  def.velocity.z = 0;
  def.grounded = true;
}

function clampSingleToArena(f: FighterState): boolean {
  const r = Math.hypot(f.position.x, f.position.z);
  if (r <= ARENA_GEOMETRY.combatRadius) return false;
  const scale = ARENA_GEOMETRY.combatRadius / r;
  f.position.x *= scale;
  f.position.z *= scale;
  return true;
}

function applyBoundaryCheck(
  internal: InternalFighter,
  tick: number,
  events: CombatEvent[],
): void {
  const f = internal.state;
  const r = Math.hypot(f.position.x, f.position.z);
  if (r <= ARENA_GEOMETRY.combatRadius) return;

  const ux = f.position.x / r;
  const uz = f.position.z / r;
  const vOut = f.velocity.x * ux + f.velocity.z * uz;

  f.position.x = ux * ARENA_GEOMETRY.combatRadius;
  f.position.z = uz * ARENA_GEOMETRY.combatRadius;

  if (isReactionAction(f.action.state) && vOut > CORE_CONSTANTS.BOUNDARY_IMPACT_SPEED) {
    // 徑向速度 × -0.3 反彈，保留切向分量
    const deltaV = -(1 + CORE_CONSTANTS.BOUNDARY_BOUNCE_RATIO) * vOut;
    f.velocity.x += deltaV * ux;
    f.velocity.z += deltaV * uz;

    events.push({
      type: 'boundary_impact',
      tick,
      slot: f.slot,
      position: cloneVec3(f.position),
      normal: { x: -ux, y: 0, z: -uz },
      feedback: makeBoundaryFeedback(),
    });
  } else if (vOut > 0) {
    f.velocity.x -= vOut * ux;
    f.velocity.z -= vOut * uz;
  }
}

/**
 * 步驟 5：雙方推擠分離 → 競技場圓形夾限 → boundary_impact（SPEC §6.2）。
 * 保證任何時刻 r ≤ 12m，且高度重疊時水平距離 ≥ 0.8m；
 * 處於頓幀中的角色本幀不移動（單方頓幀時由另一方承擔全部分離位移，雙方頓幀則跳過分離）。
 */
export function resolvePushAndBoundary(
  f0: InternalFighter,
  f1: InternalFighter,
  tick: number,
  events: CombatEvent[],
): void {
  const s0 = f0.state;
  const s1 = f1.state;
  const h0 = f0.inHitstopThisTick;
  const h1 = f1.inHitstopThisTick;

  // 先檢查高速撞邊（在推擠改變位置前先判定原始外衝撞牆；頓幀角色跳過）
  if (!h0) applyBoundaryCheck(f0, tick, events);
  if (!h1) applyBoundaryCheck(f1, tick, events);

  // 必殺鎖定位置維護（雙方皆頓幀時跳過以凍結座標）
  if (!(h0 && h1)) {
    enforceUltimateLockPosition(f0, f1);
    enforceUltimateLockPosition(f1, f0);
  }

  // 雙方皆在頓幀：步驟 5 跳過分離，維持頓幀開始時的無重疊狀態
  if (h0 && h1) return;

  const heightOverlap = Math.abs(s0.position.y - s1.position.y) < CORE_CONSTANTS.STANDING_HEIGHT;
  if (heightOverlap) {
    const minDist = CORE_CONSTANTS.PUSH_MIN_DISTANCE;
    const dx = s1.position.x - s0.position.x;
    const dz = s1.position.z - s0.position.z;
    const dist = Math.hypot(dx, dz);

    if (dist < minDist) {
      if (h0 || h1) {
        // 單方頓幀：頓幀一方當 anchor 不動，重疊量全由另一方承擔
        const anchor = h0 ? s0 : s1;
        const mover = h0 ? s1 : s0;
        pushMoverAwayFromAnchor(anchor, mover, minDist);
      } else {
        // 重疊時以 slot 方向（P1 -X、P2 +X）各推開一半
        const ux = dist > 1e-6 ? dx / dist : 1;
        const uz = dist > 1e-6 ? dz / dist : 0;
        const half = (minDist - dist) / 2;

        s0.position.x -= ux * half;
        s0.position.z -= uz * half;
        s1.position.x += ux * half;
        s1.position.z += uz * half;

        const c0 = clampSingleToArena(s0);
        const c1 = clampSingleToArena(s1);

        // 若任一方靠牆被夾回導致仍小於 0.8m，由另一方往場地內側承擔剩餘位移
        const newDist = horizontalDistance(s0.position, s1.position);
        if (newDist < minDist - 1e-9) {
          const r0 = Math.hypot(s0.position.x, s0.position.z);
          const r1 = Math.hypot(s1.position.x, s1.position.z);
          const anchor = c0 && !c1 ? s0 : c1 && !c0 ? s1 : r0 >= r1 ? s0 : s1;
          const mover = anchor === s0 ? s1 : s0;
          pushMoverAwayFromAnchor(anchor, mover, minDist);
        }
      }
    }
  }

  if (!h0) clampSingleToArena(s0);
  if (!h1) clampSingleToArena(s1);
}

function pushMoverAwayFromAnchor(anchor: FighterState, mover: FighterState, minDist: number): void {
  const adx = mover.position.x - anchor.position.x;
  const adz = mover.position.z - anchor.position.z;
  const aDist = Math.hypot(adx, adz);
  if (aDist > 1e-6) {
    const candX = anchor.position.x + (adx / aDist) * minDist;
    const candZ = anchor.position.z + (adz / aDist) * minDist;
    if (Math.hypot(candX, candZ) <= ARENA_GEOMETRY.combatRadius) {
      mover.position.x = candX;
      mover.position.z = candZ;
      return;
    }
  }
  moveInwardFromAnchor(anchor, mover, minDist);
}

function moveInwardFromAnchor(anchor: FighterState, mover: FighterState, minDist: number): void {
  const ra = Math.hypot(anchor.position.x, anchor.position.z);
  if (ra >= minDist) {
    const scale = (ra - minDist) / ra;
    mover.position.x = anchor.position.x * scale;
    mover.position.z = anchor.position.z * scale;
  } else {
    // 離場地中心很近：依 slot 推開
    const sign = mover.slot === 1 ? 1 : -1;
    mover.position.x = anchor.position.x + sign * minDist;
    mover.position.z = anchor.position.z;
  }
}
