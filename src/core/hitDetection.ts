/**
 * 3D 受擊膠囊、sphere / arc 攻擊判定與投射物碰撞（SPEC §6.2）。
 */

import { forwardFromYaw, yawFromDirection } from '../types/combat';
import type { FighterSlot, DeepReadonly, MultiFighterState as FighterState, ProjectileState, Vec3 } from '../types/combat';
import { CORE_CONSTANTS } from './constants';
import type { InternalFighter } from './fighter';
import type { HitWindow, HitboxShape } from './frameData';
import {
  DEG_TO_RAD,
  angleDiff,
  horizontalDistance,
  pointSegmentDistance,
  rightFromYaw,
} from './math';

export function getHurtboxSegment(fighter: DeepReadonly<FighterState>): { a: Vec3; b: Vec3 } {
  return {
    a: { x: fighter.position.x, y: fighter.position.y + CORE_CONSTANTS.HURTBOX_Y_MIN, z: fighter.position.z },
    b: { x: fighter.position.x, y: fighter.position.y + CORE_CONSTANTS.HURTBOX_Y_MAX, z: fighter.position.z },
  };
}

/** 計算 HitboxShape 的代表世界中心點（供 attack_active 與接觸點參考）。 */
export function getShapeWorldCenter(attacker: DeepReadonly<FighterState>, shape: HitboxShape): Vec3 {
  const fwd = forwardFromYaw(attacker.facingYaw);
  if (shape.kind === 'sphere') {
    const right = rightFromYaw(attacker.facingYaw);
    return {
      x: attacker.position.x + fwd.x * shape.forward + right.x * shape.right,
      y: attacker.position.y + shape.up,
      z: attacker.position.z + fwd.z * shape.forward + right.z * shape.right,
    };
  }
  const midY = (shape.yMin + shape.yMax) * 0.5;
  return {
    x: attacker.position.x + fwd.x * (shape.radius * 0.5),
    y: attacker.position.y + midY,
    z: attacker.position.z + fwd.z * (shape.radius * 0.5),
  };
}

/** 守方目前是否完全不可被命中（無敵、躺地、浮空上限後無敵）。 */
export function isDefenderUnhittable(defender: InternalFighter): boolean {
  const f = defender.state;
  if (f.invulnerableFrames > 0) return true;
  if (defender.juggleInvulnerable) return true;
  if (f.action.state === 'knockdown' && f.action.frame >= CORE_CONSTANTS.KNOCKDOWN_FALL_FRAMES) {
    return true;
  }
  return false;
}

/** 檢查單一 HitWindow 是否幾何上命中守方。 */
export function checkHitWindowGeometry(
  attacker: DeepReadonly<FighterState>,
  defender: DeepReadonly<FighterState>,
  window: HitWindow,
): { hit: boolean; contactPoint: Vec3 } {
  const shape = window.shape;
  const defBottom = defender.position.y;
  const defTop = defender.position.y + CORE_CONSTANTS.STANDING_HEIGHT;

  if (shape.kind === 'sphere') {
    if (shape.yMin !== undefined || shape.yMax !== undefined) {
      const atkBottom = attacker.position.y + (shape.yMin ?? -Infinity);
      const atkTop = attacker.position.y + (shape.yMax ?? Infinity);
      if (defBottom > atkTop || defTop < atkBottom) {
        return { hit: false, contactPoint: { x: 0, y: 0, z: 0 } };
      }
    }

    const center = getShapeWorldCenter(attacker, shape);
    const { a, b } = getHurtboxSegment(defender);
    const dist = pointSegmentDistance(center, a, b);
    if (dist <= shape.radius + CORE_CONSTANTS.HURTBOX_RADIUS) {
      return {
        hit: true,
        contactPoint: {
          x: (center.x + defender.position.x) * 0.5,
          y: Math.max(defBottom, Math.min(defTop, center.y)),
          z: (center.z + defender.position.z) * 0.5,
        },
      };
    }
    return { hit: false, contactPoint: { x: 0, y: 0, z: 0 } };
  }

  // arc 判定
  const atkBottom = attacker.position.y + shape.yMin;
  const atkTop = attacker.position.y + shape.yMax;
  if (defBottom > atkTop || defTop < atkBottom) {
    return { hit: false, contactPoint: { x: 0, y: 0, z: 0 } };
  }

  const d = horizontalDistance(attacker.position, defender.position);
  if (d - CORE_CONSTANTS.HURTBOX_RADIUS > shape.radius) {
    return { hit: false, contactPoint: { x: 0, y: 0, z: 0 } };
  }

  if (d > 1e-6) {
    const dirYaw = yawFromDirection(
      defender.position.x - attacker.position.x,
      defender.position.z - attacker.position.z,
    );
    const diff = Math.abs(angleDiff(attacker.facingYaw, dirYaw));
    const angularPad = Math.asin(Math.min(1, CORE_CONSTANTS.HURTBOX_RADIUS / d));
    const maxAngle = shape.halfAngleDeg * DEG_TO_RAD + angularPad;
    if (diff > maxAngle) {
      return { hit: false, contactPoint: { x: 0, y: 0, z: 0 } };
    }
  }

  const contactY = Math.max(atkBottom, Math.min(atkTop, (defBottom + defTop) * 0.5));
  return {
    hit: true,
    contactPoint: {
      x: (attacker.position.x + defender.position.x) * 0.5,
      y: contactY,
      z: (attacker.position.z + defender.position.z) * 0.5,
    },
  };
}

/** 檢查投射物是否命中守方膠囊。 */
export function checkProjectileGeometry(
  projectile: DeepReadonly<ProjectileState<FighterSlot>>,
  defender: DeepReadonly<FighterState>,
): { hit: boolean; contactPoint: Vec3 } {
  const { a, b } = getHurtboxSegment(defender);
  const dist = pointSegmentDistance(projectile.position, a, b);
  if (dist <= projectile.radius + CORE_CONSTANTS.HURTBOX_RADIUS) {
    return {
      hit: true,
      contactPoint: {
        x: (projectile.position.x + defender.position.x) * 0.5,
        y: projectile.position.y,
        z: (projectile.position.z + defender.position.z) * 0.5,
      },
    };
  }
  return { hit: false, contactPoint: { x: 0, y: 0, z: 0 } };
}
