/**
 * 戰鬥狀態 → 骨架姿態、視覺旗標與 RigPlayState。
 * 位移與面向不在這裡寫第二套 yaw；locomotion 直接投影到 forwardFromYaw / rightFromYaw。
 */

import { rightFromYaw } from '../core/index';
import type { RigPlayState } from '../types/assets';
import {
  forwardFromYaw,
  type ActionState,
  type GroundZoneKind,
  type StatusEffectKind,
} from '../types/combat';
import type { FighterPose } from '../game/contracts';
import { lerpYaw } from './camera';

export interface FighterViewSample {
  position: { x: number; y: number; z: number };
  velocity: { x: number; y: number; z: number };
  facingYaw: number;
  meter: number;
  maxMeter: number;
  invulnerableFrames: number;
  hitstop: { remainingFrames: number; isDefender: boolean };
  action: {
    state: ActionState;
    instanceId: number;
    normalized: number;
    loop: boolean;
  };
  statusEffects: readonly { kind: StatusEffectKind }[];
  zones: readonly { kind: GroundZoneKind; position: { x: number; z: number }; radius: number }[];
}

export function poseFromSample(sample: Pick<FighterViewSample, 'position' | 'facingYaw'>): FighterPose {
  return {
    x: sample.position.x,
    y: sample.position.y,
    z: sample.position.z,
    yaw: sample.facingYaw,
  };
}

export function interpolatePose(prev: FighterPose, next: FighterPose, alpha: number): FighterPose {
  const t = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  return {
    x: prev.x + (next.x - prev.x) * t,
    y: prev.y + (next.y - prev.y) * t,
    z: prev.z + (next.z - prev.z) * t,
    yaw: lerpYaw(prev.yaw, next.yaw, t),
  };
}

/**
 * 本地移動速度。forward = 速度 · forwardFromYaw，right = 速度 · rightFromYaw。
 * 展開後即 vx·sin(yaw) + vz·cos(yaw) 與 −vx·cos(yaw) + vz·sin(yaw)。
 */
export function locomotionOf(
  velocity: { x: number; z: number },
  yaw: number,
): { forward: number; right: number } {
  const forward = forwardFromYaw(yaw);
  const right = rightFromYaw(yaw);
  return {
    forward: velocity.x * forward.x + velocity.z * forward.z,
    right: velocity.x * right.x + velocity.z * right.z,
  };
}

export function buildRigPlay(sample: FighterViewSample, timeScale: number): RigPlayState {
  const scale = sample.hitstop.remainingFrames > 0 ? 0 : timeScale;
  const play: RigPlayState = {
    action: sample.action.state,
    actionInstance: sample.action.instanceId,
    drive: sample.action.loop
      ? { mode: 'timestep', timeScale: scale }
      : { mode: 'normalized', progress: sample.action.normalized },
  };
  if (sample.action.state === 'move' || sample.action.state === 'dash') {
    play.locomotion = locomotionOf(sample.velocity, sample.facingYaw);
  }
  return play;
}

export function isInsideSmoke(
  position: { x: number; z: number },
  zones: FighterViewSample['zones'],
): boolean {
  for (const zone of zones) {
    if (zone.kind !== 'smoke_screen') continue;
    const distance = Math.hypot(position.x - zone.position.x, position.z - zone.position.z);
    if (distance <= zone.radius) return true;
  }
  return false;
}

export interface VisualFlagState {
  visible: boolean;
  castShadow: boolean;
  hitFlash: number;
  opacity: number;
  superArmor: boolean;
  burn: boolean;
  paralysis: boolean;
  adrenaline: boolean;
  invulnerable: boolean;
  meterFull: boolean;
}

export function buildVisualFlags(
  sample: FighterViewSample,
  opponentZones: FighterViewSample['zones'],
  hitFlash: number,
): VisualFlagState {
  let superArmor = false;
  let burn = false;
  let paralysis = false;
  let adrenaline = false;
  for (const status of sample.statusEffects) {
    if (status.kind === 'super_armor') superArmor = true;
    else if (status.kind === 'burn_slow') burn = true;
    else if (status.kind === 'paralysis') paralysis = true;
    else if (status.kind === 'adrenaline') adrenaline = true;
  }
  return {
    visible: true,
    castShadow: true,
    hitFlash: Math.min(1, Math.max(0, hitFlash)),
    opacity: isInsideSmoke(sample.position, opponentZones) ? 0.55 : 1,
    superArmor,
    burn,
    paralysis,
    adrenaline,
    invulnerable: sample.invulnerableFrames > 0,
    meterFull: sample.maxMeter > 0 && sample.meter >= sample.maxMeter,
  };
}

/** 頓幀受擊方沿自身右側微移，避免改到模擬座標以外的面向。 */
export function hitstopJitter(pose: FighterPose, tick: number, isDefender: boolean, active: boolean): FighterPose {
  if (!active || !isDefender) return pose;
  const right = rightFromYaw(pose.yaw);
  const offset = Math.sin(tick * 17.2) * 0.02;
  return {
    x: pose.x + right.x * offset,
    y: pose.y,
    z: pose.z + right.z * offset,
    yaw: pose.yaw,
  };
}

export function decayHitFlash(current: number, dt: number): number {
  if (!(dt > 0)) return current;
  return Math.max(0, current - dt * 6.5);
}
