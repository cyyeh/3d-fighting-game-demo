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

export function createFighterPose(): FighterPose {
  return { x: 0, y: 0, z: 0, yaw: 0 };
}

/** 熱路徑版：寫入 out 並回傳 out（不配置）。 */
export function poseFromSampleInto(sample: Pick<FighterViewSample, 'position' | 'facingYaw'>, out: FighterPose): FighterPose {
  out.x = sample.position.x;
  out.y = sample.position.y;
  out.z = sample.position.z;
  out.yaw = sample.facingYaw;
  return out;
}

export function poseFromSample(sample: Pick<FighterViewSample, 'position' | 'facingYaw'>): FighterPose {
  return poseFromSampleInto(sample, createFighterPose());
}

/** 熱路徑版：out 可與 prev 或 next 同一物件。 */
export function interpolatePoseInto(prev: FighterPose, next: FighterPose, alpha: number, out: FighterPose): FighterPose {
  const t = Number.isFinite(alpha) ? Math.min(1, Math.max(0, alpha)) : 1;
  const x = prev.x + (next.x - prev.x) * t;
  const y = prev.y + (next.y - prev.y) * t;
  const z = prev.z + (next.z - prev.z) * t;
  const yaw = lerpYaw(prev.yaw, next.yaw, t);
  out.x = x;
  out.y = y;
  out.z = z;
  out.yaw = yaw;
  return out;
}

export function interpolatePose(prev: FighterPose, next: FighterPose, alpha: number): FighterPose {
  return interpolatePoseInto(prev, next, alpha, createFighterPose());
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

/**
 * 熱路徑版 locomotionOf：直接用 forwardFromYaw = (sin, cos)、rightFromYaw = (−cos, sin) 的展開式，
 * 不建立中間向量（test/render/fighterView.test.ts 驗證與 locomotionOf 一致）。
 */
export function locomotionInto(
  velocity: { x: number; z: number },
  yaw: number,
  out: { forward: number; right: number },
): { forward: number; right: number } {
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  out.forward = velocity.x * sin + velocity.z * cos;
  out.right = -velocity.x * cos + velocity.z * sin;
  return out;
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

/** buildRigPlayInto 的每槽位暫存（rig.playState 只讀取數值、不保存參照，可安全重用）。 */
export interface RigPlayScratch {
  readonly play: RigPlayState;
  readonly timestep: { mode: 'timestep'; timeScale: number };
  readonly normalized: { mode: 'normalized'; progress: number };
  readonly locomotion: { forward: number; right: number };
}

export function createRigPlayScratch(): RigPlayScratch {
  const timestep = { mode: 'timestep' as const, timeScale: 1 };
  return {
    play: { action: 'idle', actionInstance: -1, drive: timestep },
    timestep,
    normalized: { mode: 'normalized', progress: 0 },
    locomotion: { forward: 0, right: 0 },
  };
}

/** 熱路徑版 buildRigPlay：與 buildRigPlay 數值相同，但重用 scratch 內的物件（非移動狀態 locomotion = undefined）。 */
export function buildRigPlayInto(sample: FighterViewSample, timeScale: number, scratch: RigPlayScratch): RigPlayState {
  const play = scratch.play;
  play.action = sample.action.state;
  play.actionInstance = sample.action.instanceId;
  if (sample.action.loop) {
    scratch.timestep.timeScale = sample.hitstop.remainingFrames > 0 ? 0 : timeScale;
    play.drive = scratch.timestep;
  } else {
    scratch.normalized.progress = sample.action.normalized;
    play.drive = scratch.normalized;
  }
  play.locomotion =
    sample.action.state === 'move' || sample.action.state === 'dash'
      ? locomotionInto(sample.velocity, sample.facingYaw, scratch.locomotion)
      : undefined;
  return play;
}

/** 濃煙與蒸氣幕都會把站在裡面的人從鎖定與畫面上藏起來。 */
export function isConcealingZone(kind: GroundZoneKind): boolean {
  return kind === 'smoke_screen' || kind === 'steam_cloud';
}

export function isInsideSmoke(
  position: { x: number; z: number },
  zones: FighterViewSample['zones'],
): boolean {
  for (let i = 0; i < zones.length; i += 1) {
    const zone = zones[i]!;
    if (!isConcealingZone(zone.kind)) continue;
    const distance = Math.hypot(position.x - zone.position.x, position.z - zone.position.z);
    if (distance <= zone.radius) return true;
  }
  return false;
}

export interface VisualFlagState {
  visible: boolean;
  castShadow: boolean;
  reducedDetail?: boolean;
  slotMarkerColor?: string | null;
  hitFlash: number;
  opacity: number;
  superArmor: boolean;
  burn: boolean;
  paralysis: boolean;
  adrenaline: boolean;
  /** chill_slow：交給 rig 的冷色邊緣光；本層同時略降不透明度。 */
  chill: boolean;
  /** fortify：交給 rig 的鋼藍邊緣光。不透明度維持實心。 */
  fortify: boolean;
  invulnerable: boolean;
  meterFull: boolean;
}

export function createVisualFlagState(): VisualFlagState {
  return {
    visible: true,
    castShadow: true,
    hitFlash: 0,
    opacity: 1,
    superArmor: false,
    burn: false,
    paralysis: false,
    adrenaline: false,
    chill: false,
    fortify: false,
    invulnerable: false,
    meterFull: false,
  };
}

/** 熱路徑版 buildVisualFlags：寫入 out 並回傳 out。 */
export function buildVisualFlagsInto(
  sample: FighterViewSample,
  opponentZones: FighterViewSample['zones'],
  hitFlash: number,
  out: VisualFlagState,
  concealed = isInsideSmoke(sample.position, sample.zones) || isInsideSmoke(sample.position, opponentZones),
): VisualFlagState {
  let superArmor = false;
  let burn = false;
  let paralysis = false;
  let adrenaline = false;
  let chill = false;
  let fortify = false;
  for (let i = 0; i < sample.statusEffects.length; i += 1) {
    const kind = sample.statusEffects[i]!.kind;
    if (kind === 'super_armor') superArmor = true;
    else if (kind === 'burn_slow') burn = true;
    else if (kind === 'paralysis') paralysis = true;
    else if (kind === 'adrenaline') adrenaline = true;
    else if (kind === 'chill_slow') chill = true;
    else if (kind === 'fortify') fortify = true;
  }
  out.visible = true;
  out.castShadow = true;
  out.hitFlash = Math.min(1, Math.max(0, hitFlash));
  out.opacity = concealed ? 0.55 : chill ? 0.9 : 1;
  out.superArmor = superArmor;
  out.burn = burn;
  out.paralysis = paralysis;
  out.adrenaline = adrenaline;
  out.chill = chill;
  out.fortify = fortify;
  out.invulnerable = sample.invulnerableFrames > 0;
  out.meterFull = sample.maxMeter > 0 && sample.meter >= sample.maxMeter;
  return out;
}

export function buildVisualFlags(
  sample: FighterViewSample,
  opponentZones: FighterViewSample['zones'],
  hitFlash: number,
): VisualFlagState {
  return buildVisualFlagsInto(sample, opponentZones, hitFlash, createVisualFlagState());
}

/** 熱路徑版 hitstopJitter：不晃時把 pose 複製到 out；out 可與 pose 同一物件。rightFromYaw = (−cos, sin)。 */
export function hitstopJitterInto(
  pose: FighterPose,
  tick: number,
  isDefender: boolean,
  active: boolean,
  out: FighterPose,
): FighterPose {
  const yaw = pose.yaw;
  let x = pose.x;
  let z = pose.z;
  if (active && isDefender) {
    const offset = Math.sin(tick * 17.2) * 0.02;
    x += -Math.cos(yaw) * offset;
    z += Math.sin(yaw) * offset;
  }
  out.x = x;
  out.y = pose.y;
  out.z = z;
  out.yaw = yaw;
  return out;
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
