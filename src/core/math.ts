/**
 * 核心純數學輔助函式（零外部依賴）。
 */

import type { Vec3 } from '../types/combat';
import type { MoveAxes } from '../types/input';

export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

/** 將角度收斂至 (-π, π]。 */
export function wrapAngle(rad: number): number {
  let a = (rad + Math.PI) % (Math.PI * 2);
  if (a <= 0) a += Math.PI * 2;
  return a - Math.PI;
}

/** 計算由 from 轉向 to 的最短有號角度差，結果位於 (-π, π]。 */
export function angleDiff(from: number, to: number): number {
  return wrapAngle(to - from);
}

/** 角色解剖學右方向量：forward(yaw) × up = (-cos yaw, 0, sin yaw)。 */
export function rightFromYaw(yaw: number): Vec3 {
  return { x: -Math.cos(yaw), y: 0, z: Math.sin(yaw) };
}

/** 限制數值於 [min, max]。 */
export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** 點 p 到線段 ab 的最短歐氏距離。 */
export function pointSegmentDistance(p: Vec3, a: Vec3, b: Vec3): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const apx = p.x - a.x;
  const apy = p.y - a.y;
  const apz = p.z - a.z;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (abLenSq > 1e-12) {
    t = clamp((apx * abx + apy * aby + apz * abz) / abLenSq, 0, 1);
  }
  const cx = a.x + abx * t;
  const cy = a.y + aby * t;
  const cz = a.z + abz * t;
  return Math.hypot(p.x - cx, p.y - cy, p.z - cz);
}

/** XZ 平面距離。 */
export function horizontalDistance(a: Pick<Vec3, 'x' | 'z'>, b: Pick<Vec3, 'x' | 'z'>): number {
  return Math.hypot(b.x - a.x, b.z - a.z);
}

/** XZ 平面單位向量（零向量回傳 fallback）。 */
export function normalizeXZ(x: number, z: number, fallbackX = 0, fallbackZ = 1): { x: number; z: number } {
  const len = Math.hypot(x, z);
  if (len <= 1e-9) return { x: fallbackX, z: fallbackZ };
  return { x: x / len, z: z / len };
}

/**
 * 世界 XZ 方向 → 螢幕相對移動軸，為 screenMoveToWorld 的反函數（該轉換矩陣為自反對稱）。
 */
export function worldToScreenMove(world: { x: number; z: number }, viewYaw: number): MoveAxes {
  const sin = Math.sin(viewYaw);
  const cos = Math.cos(viewYaw);
  return {
    x: -world.x * cos + world.z * sin,
    y: world.x * sin + world.z * cos,
  };
}

/** 複製 Vec3。 */
export function cloneVec3(v: Readonly<Vec3>): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}
