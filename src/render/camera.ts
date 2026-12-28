/**
 * 單一動態鎖定鏡頭（不做分割畫面）。
 *
 * 座標系只走核心輔助函式：
 * - 雙方連線的右側 = rightFromYaw(yawFromDirection(p1 − p0))，即 forward × up。
 * - 鏡頭站在該軸的一側，水平前方 = 由鏡頭指向取景點（−side）。
 * - inputYaw 只經 yawFromDirection(前方.x, 前方.z)，不另寫 atan2。
 *
 * 出生點檢核（與佔位鏡頭一致）：P1 (−3.5, 0) → P2 (+3.5, 0) 連線為 +X，
 * right = (0, 0, +1)，鏡頭在 +Z、看向 −Z，inputYaw = π。
 */

import { angleDiff, rightFromYaw } from '../core/index';
import { CAMERA_CLEARANCE } from '../types/stage';
import {
  yawFromDirection,
  type CombatEvent,
  type MatchPhase,
  type PlayerSlot,
} from '../types/combat';
import type { FighterPose } from '../game/contracts';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export const LOCK_CAMERA = {
  fovDeg: 40,
  lookHeight: 1.1,
  headHeight: 1.75,
  bodyMargin: 0.8,
  verticalPadding: 0.35,
  /** NDC 填充上限，留邊給身位與頭頂。 */
  fill: 0.9,
  closeSeparation: 1.5,
  farSeparation: 9,
  closeDistance: 4.6,
  farDistance: 7.6,
  closePitchDeg: 10,
  farPitchDeg: 18,
  minDistance: 4.2,
  /** 構圖需要時可拉到淨空邊緣；超出的部分改放大 FOV，不把鏡頭推出 20m。 */
  maxDistance: 22,
  /** 寬螢幕（aspect ≥ 1）的垂直視野上限；窄／直屏的上限見 maxFovForAspect。 */
  maxFovDeg: 62,
  /** 直屏放大垂直視野時的絕對上限，避免極窄視窗出現魚眼變形。 */
  portraitMaxFovDeg: 100,
  /** 戰鬥中側向最多每秒轉這個角度，避免場邊瞬間翻面。 */
  orbitMaxDegPerSec: 110,
  smokeDistanceScale: 0.86,
  /** 維持目前側邊的分數優勢（公尺等價）。超過才允許翻面。 */
  hysteresis: 3.2,
  /** 取景中點離場地中心超過此半徑時，改選朝中心的一側。 */
  centerBiasRadius: 6.5,
  /** 雙方幾乎重疊時凍結側向，避免法線亂轉。 */
  separationFreeze: 0.4,
  koDistance: 4.2,
  koPitchDeg: 12,
  koLookHeight: 1.35,
  ultimateDistance: 4.8,
  ultimatePitchDeg: 16,
  ultimateLookHeight: 1.25,
  guardBreakScale: 0.72,
  smoothLambda: 7,
  /** 玩法視野與必殺／KO 視野之間的阻尼。避免 FOV 單幀跳變。 */
  fovLambda: 6,
} as const;

export interface XzPoint {
  x: number;
  z: number;
}

// ---------------------------------------------------------------------------
// 觸控安全構圖（行動觸控覆層 + 低高度橫屏）
// ---------------------------------------------------------------------------

/** 畫布比例 0–1：各邊被觸控覆層佔去的寬／高。 */
export interface FramingInsets {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * 觸控覆層保留寬度（CSS px，對照 src/styles/ui.css `max-height: 520px` 橫屏斷點）：
 * - 右：9 鍵叢集 3×56 + 2×6 = 180px，加右緣 10px（安全區另由 bodyMargin／fill 吸收，iPhone 右安全區 47px 時胸口仍在叢集左緣以左）。
 * - 左：搖桿區 138px，加左緣 10px（底座 100px 置中，實際可見寬度更窄）。
 * 介面若加大叢集或搖桿，需同步調整這裡（test/render/camera.test.ts 以 844×390、780×320 驗收）。
 */
export const TOUCH_FRAMING = {
  /** 只有 CSS 高度 ≤ 此值的橫屏才啟用（手機橫向；平板高度 > 500 維持原構圖）。 */
  maxHeightPx: 500,
  padReservePx: 190,
  stickReservePx: 150,
  /** 單邊上限，避免極窄橫屏時安全區塌縮。 */
  maxSideFraction: 0.3,
} as const;

/** 觸控覆層的取景保留比例；非低高度橫屏（含直向、平板、桌機尺寸）回傳 null＝原構圖。 */
export function touchFramingInsets(widthCss: number, heightCss: number): FramingInsets | null {
  if (!Number.isFinite(widthCss) || !Number.isFinite(heightCss) || widthCss <= 0 || heightCss <= 0) return null;
  if (widthCss <= heightCss || heightCss > TOUCH_FRAMING.maxHeightPx) return null;
  return {
    left: Math.min(TOUCH_FRAMING.stickReservePx / widthCss, TOUCH_FRAMING.maxSideFraction),
    right: Math.min(TOUCH_FRAMING.padReservePx / widthCss, TOUCH_FRAMING.maxSideFraction),
    top: 0,
    bottom: 0,
  };
}

export interface FramingProjection {
  /** 鎖定鏡頭求距離與 FOV 用的寬高比（安全區寬 ÷ 畫布高）；畫面本身仍用全畫布 aspect。 */
  framingAspect: number;
  /** camera.setViewOffset(w, h, offsetX, offsetY, w, h) 的位移（CSS px）：取景中心移到安全區中心。 */
  offsetX: number;
  offsetY: number;
}

/**
 * 安全區投影。只改投影（視窗位移），不改鏡頭位置與朝向，所以 CAMERA_CLEARANCE 與 inputYaw 不受影響。
 * 垂直方向的 inset 只做置中位移、不收窄取景高度（鎖定鏡頭的垂直取景以全畫布高計算）。
 */
export function framingProjection(widthCss: number, heightCss: number, insets: FramingInsets | null): FramingProjection {
  const width = Number.isFinite(widthCss) && widthCss > 0 ? widthCss : 1;
  const height = Number.isFinite(heightCss) && heightCss > 0 ? heightCss : 1;
  if (!insets) return { framingAspect: width / height, offsetX: 0, offsetY: 0 };
  const side = (value: number): number => clamp(finite(value, 0), 0, 0.45);
  const left = side(insets.left);
  const right = side(insets.right);
  const top = side(insets.top);
  const bottom = side(insets.bottom);
  const safeWidth = Math.max(0.1, 1 - left - right) * width;
  return {
    framingAspect: safeWidth / height,
    offsetX: (width * (right - left)) / 2,
    offsetY: (height * (bottom - top)) / 2,
  };
}

export interface CameraPoint {
  x: number;
  y: number;
  z: number;
}

export interface GameplayFraming {
  position: CameraPoint;
  lookAt: CameraPoint;
  /** 鏡頭相對取景點的水平側向（單位向量）。 */
  side: XzPoint;
  distance: number;
  pitch: number;
  /** 玩法鏡頭水平前方（單位向量，指向取景點）。 */
  forward: XzPoint;
  inputYaw: number;
  /** 垂直視野（度）。間距很大、鏡頭又不能再後退時會大於 fovDeg。 */
  fov: number;
}

export interface GameplayFramingInput {
  p0: CameraPoint;
  p1: CameraPoint;
  previousSide: XzPoint | null;
  aspect: number;
  smoke?: boolean;
  distanceScale?: number;
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const span = edge1 - edge0;
  if (span <= 1e-6) return value >= edge1 ? 1 : 0;
  const t = clamp((value - edge0) / span, 0, 1);
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function clampCameraPosition(point: CameraPoint): CameraPoint {
  const x = finite(point.x, 0);
  const z = finite(point.z, 4);
  const radius = Math.hypot(x, z);
  const maxRadius = CAMERA_CLEARANCE.orbitMaxRadius;
  const scale = radius > maxRadius && radius > 1e-6 ? maxRadius / radius : 1;
  return {
    x: x * scale,
    z: z * scale,
    y: clamp(finite(point.y, 2), CAMERA_CLEARANCE.minHeight, CAMERA_CLEARANCE.maxHeight),
  };
}

function normalizeXZ(x: number, z: number, fallback: XzPoint): XzPoint {
  const len = Math.hypot(x, z);
  if (len <= 1e-8) return fallback;
  return { x: x / len, z: z / len };
}

/**
 * 由玩法鏡頭的水平前方得到 inputYaw。
 * 這是本模組唯一的方向→yaw 轉換。
 */
export function inputYawFromForward(forward: XzPoint): number {
  return yawFromDirection(forward.x, forward.z);
}

function lookForward(position: CameraPoint, lookAt: CameraPoint, fallback: XzPoint): XzPoint {
  return normalizeXZ(lookAt.x - position.x, lookAt.z - position.z, fallback);
}

/** 雙方連線的右側（forward × up）。連線過短時回傳 null。 */
export function lineRight(p0: XzPoint, p1: XzPoint): XzPoint | null {
  const dx = p1.x - p0.x;
  const dz = p1.z - p0.z;
  if (Math.hypot(dx, dz) < LOCK_CAMERA.separationFreeze) return null;
  const yaw = yawFromDirection(dx, dz);
  const right = rightFromYaw(yaw);
  return { x: right.x, z: right.z };
}

function sideScore(side: XzPoint, midpoint: XzPoint, horiz: number, previous: XzPoint | null): number {
  const cx = midpoint.x + side.x * horiz;
  const cz = midpoint.z + side.z * horiz;
  const radius = Math.hypot(cx, cz);
  const outside = Math.max(0, radius - CAMERA_CLEARANCE.orbitMaxRadius);
  const midRadius = Math.hypot(midpoint.x, midpoint.z);
  const center = midRadius >= LOCK_CAMERA.centerBiasRadius ? radius : 0;
  let hysteresis = 0;
  if (previous) {
    const dot = side.x * previous.x + side.z * previous.z;
    if (dot > 0) hysteresis = -LOCK_CAMERA.hysteresis * dot;
  }
  return outside * 40 + center + hysteresis;
}

export function pickCameraSide(
  p0: XzPoint,
  p1: XzPoint,
  previous: XzPoint | null,
  horizDistance: number,
): XzPoint {
  const right = lineRight(p0, p1);
  if (!right) return previous ?? { x: 0, z: 1 };
  const flipped = { x: -right.x, z: -right.z };
  const horiz = Math.max(horizDistance, 1);
  const mid = { x: (p0.x + p1.x) * 0.5, z: (p0.z + p1.z) * 0.5 };
  const keep = sideScore(right, mid, horiz, previous);
  const swap = sideScore(flipped, mid, horiz, previous);
  return swap + 0.35 < keep ? flipped : right;
}

function stylisticDistance(separation: number): { distance: number; pitch: number } {
  const t = smoothstep(LOCK_CAMERA.closeSeparation, LOCK_CAMERA.farSeparation, separation);
  return {
    distance: lerp(LOCK_CAMERA.closeDistance, LOCK_CAMERA.farDistance, t),
    pitch: (lerp(LOCK_CAMERA.closePitchDeg, LOCK_CAMERA.farPitchDeg, t) * Math.PI) / 180,
  };
}

function fitDistance(separation: number, aspect: number, vExtent: number): number {
  const vFov = (LOCK_CAMERA.fovDeg * Math.PI) / 180;
  const tanV = Math.tan(vFov * 0.5);
  const tanH = tanV * Math.max(aspect, 0.2);
  const halfSpan = separation * 0.5 + LOCK_CAMERA.bodyMargin;
  const distH = halfSpan / (LOCK_CAMERA.fill * Math.max(tanH, 1e-3));
  const distV = vExtent / (LOCK_CAMERA.fill * Math.max(tanV, 1e-3));
  return Math.max(distH, distV);
}

function verticalExtent(footY: number, headBaseY: number, lookY: number): number {
  const headY = headBaseY + LOCK_CAMERA.headHeight;
  return Math.max(lookY - footY, headY - lookY) + LOCK_CAMERA.verticalPadding;
}

/**
 * 垂直視野上限（度）。
 * - aspect ≥ 1（橫屏、含 2.1:1 超寬）：固定 maxFovDeg，桌機行為不變。
 * - aspect < 1（窄／直屏）：維持與 aspect = 1 相同的水平視野，垂直視野隨之放大，
 *   讓遠距離的雙方仍能橫向入鏡；最高 portraitMaxFovDeg。
 */
export function maxFovForAspect(aspect: number): number {
  const base = LOCK_CAMERA.maxFovDeg;
  if (!Number.isFinite(aspect) || aspect >= 1) return base;
  const safeAspect = Math.max(aspect, 0.2);
  const tanBase = Math.tan((base * Math.PI) / 360);
  const widened = (2 * Math.atan(tanBase / safeAspect) * 180) / Math.PI;
  return clamp(widened, base, LOCK_CAMERA.portraitMaxFovDeg);
}

/** 依實際鏡頭到取景點的距離決定垂直 FOV。基礎 40° 不夠時才放大，上限 maxFovForAspect(aspect)。 */
export function fovForPlacement(
  position: CameraPoint,
  lookAt: CameraPoint,
  separation: number,
  aspect: number,
  vExtent: number,
): number {
  const forwardDist = Math.max(
    Math.hypot(lookAt.x - position.x, lookAt.y - position.y, lookAt.z - position.z),
    0.5,
  );
  const safeAspect = Math.max(aspect, 0.2);
  const halfSpan = separation * 0.5 + LOCK_CAMERA.bodyMargin;
  const tanH = halfSpan / (LOCK_CAMERA.fill * forwardDist);
  const tanV = Math.max(
    Math.tan((LOCK_CAMERA.fovDeg * Math.PI) / 360),
    tanH / safeAspect,
    vExtent / (LOCK_CAMERA.fill * forwardDist),
  );
  const fov = (2 * Math.atan(tanV) * 180) / Math.PI;
  return clamp(fov, LOCK_CAMERA.fovDeg, maxFovForAspect(aspect));
}

function pitchForDistance(stylePitch: number, distance: number, lookY: number): number {
  const maxRise = Math.max(0.2, CAMERA_CLEARANCE.maxHeight - lookY);
  const cap = Math.asin(clamp(maxRise / Math.max(distance, 0.5), 0, 0.92));
  return Math.min(stylePitch, cap);
}

function positionOnSide(lookAt: CameraPoint, side: XzPoint, distance: number, pitch: number): CameraPoint {
  const horiz = distance * Math.cos(pitch);
  return clampCameraPosition({
    x: lookAt.x + side.x * horiz,
    z: lookAt.z + side.z * horiz,
    y: lookAt.y + distance * Math.sin(pitch),
  });
}

/** 把目前側向朝目標轉，每秒不超過 maxRadPerSec。dt ≤ 0 時保持原側向。 */
export function slewSide(current: XzPoint, desired: XzPoint, dt: number, maxRadPerSec: number): XzPoint {
  if (!(dt > 0)) return current;
  const dot = clamp(current.x * desired.x + current.z * desired.z, -1, 1);
  const angle = Math.acos(dot);
  if (angle < 1e-4) return desired;
  const step = Math.min(angle, Math.max(0, maxRadPerSec) * dt);
  const cross = current.x * desired.z - current.z * desired.x;
  const theta = (cross >= 0 ? 1 : -1) * step;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return normalizeXZ(current.x * cos - current.z * sin, current.x * sin + current.z * cos, desired);
}

export function solveGameplayFraming(input: GameplayFramingInput): GameplayFraming {
  const p0 = {
    x: finite(input.p0.x, -3.5),
    y: finite(input.p0.y, 0),
    z: finite(input.p0.z, 0),
  };
  const p1 = {
    x: finite(input.p1.x, 3.5),
    y: finite(input.p1.y, 0),
    z: finite(input.p1.z, 0),
  };
  const aspect = finite(input.aspect, 16 / 9);
  const safeAspect = aspect > 0.2 ? aspect : 16 / 9;
  const separation = Math.hypot(p1.x - p0.x, p1.z - p0.z);
  const style = stylisticDistance(separation);
  const lookAt = {
    x: (p0.x + p1.x) * 0.5,
    z: (p0.z + p1.z) * 0.5,
    y: (p0.y + p1.y) * 0.5 + LOCK_CAMERA.lookHeight,
  };
  const footY = Math.min(p0.y, p1.y);
  const headBaseY = Math.max(p0.y, p1.y);
  const vExtent = verticalExtent(footY, headBaseY, lookAt.y);
  let distance = Math.max(style.distance, fitDistance(separation, safeAspect, vExtent));
  distance = clamp(distance, LOCK_CAMERA.minDistance, LOCK_CAMERA.maxDistance);
  if (input.smoke) distance *= LOCK_CAMERA.smokeDistanceScale;
  const scale = finite(input.distanceScale ?? 1, 1);
  distance *= clamp(scale, 0.55, 1.15);

  const pitch = pitchForDistance(style.pitch, distance, lookAt.y);
  const side = pickCameraSide(p0, p1, input.previousSide, distance * Math.cos(pitch));
  const position = positionOnSide(lookAt, side, distance, pitch);
  const fallback = { x: -side.x, z: -side.z };
  const forward = lookForward(position, lookAt, fallback);
  return {
    position,
    lookAt,
    side,
    distance,
    pitch,
    fov: fovForPlacement(position, lookAt, separation, safeAspect, vExtent),
    forward,
    inputYaw: inputYawFromForward(forward),
  };
}

export function solveCloseup(options: {
  focus: CameraPoint;
  side: XzPoint;
  distance: number;
  pitchDeg: number;
  lookHeight: number;
}): { position: CameraPoint; lookAt: CameraPoint } {
  const focus = {
    x: finite(options.focus.x, 0),
    y: finite(options.focus.y, 0),
    z: finite(options.focus.z, 0),
  };
  const side = normalizeXZ(options.side.x, options.side.z, { x: 0, z: 1 });
  const pitch = (options.pitchDeg * Math.PI) / 180;
  const distance = Math.max(options.distance, 3);
  const lookAt = { x: focus.x, y: focus.y + options.lookHeight, z: focus.z };
  const position = clampCameraPosition({
    x: lookAt.x + side.x * distance * Math.cos(pitch),
    z: lookAt.z + side.z * distance * Math.cos(pitch),
    y: lookAt.y + distance * Math.sin(pitch),
  });
  return { position, lookAt };
}

function damp(current: number, target: number, lambda: number, dt: number, snap: boolean): number {
  if (snap) return target;
  if (!(dt > 0)) return current;
  const t = 1 - Math.exp(-lambda * dt);
  return current + (target - current) * t;
}

function dampPoint(current: CameraPoint, target: CameraPoint, lambda: number, dt: number, snap: boolean): CameraPoint {
  return {
    x: damp(current.x, target.x, lambda, dt, snap),
    y: damp(current.y, target.y, lambda, dt, snap),
    z: damp(current.z, target.z, lambda, dt, snap),
  };
}

export interface LockCameraUpdate {
  p0: FighterPose;
  p1: FighterPose;
  dt: number;
  aspect: number;
  tick: number;
  timeScale: number;
  phase: MatchPhase;
  smoke: boolean;
}

export interface LockCamera {
  readonly inputYaw: number;
  reset(p0: FighterPose, p1: FighterPose, aspect: number): void;
  consumeEvents(events: readonly CombatEvent[], poses: readonly [FighterPose, FighterPose]): void;
  update(frame: LockCameraUpdate): { position: CameraPoint; lookAt: CameraPoint; fov: number };
}

interface ShakeState {
  amplitude: number;
  decay: number;
  time: number;
}

function posePoint(pose: FighterPose): CameraPoint {
  return { x: pose.x, y: pose.y, z: pose.z };
}

export function createLockCamera(): LockCamera {
  let side: XzPoint | null = null;
  let position: CameraPoint = { x: 0, y: 3, z: 8 };
  let lookAt: CameraPoint = { x: 0, y: LOCK_CAMERA.lookHeight, z: 0 };
  let fov: number = LOCK_CAMERA.fovDeg;
  let yaw = Math.PI;
  let frozenYaw: number | null = null;
  let pull = 1;
  let ultimateUntil = -1;
  let ultimateSlot: PlayerSlot | null = null;
  let koFocus: CameraPoint | null = null;
  const shake: ShakeState = { amplitude: 0, decay: 0, time: 0 };

  const addShake = (amplitude: number, durationFrames: number): void => {
    const amp = Math.max(0, amplitude);
    if (amp <= 0) return;
    const duration = Math.max(durationFrames, 1) / 60;
    shake.amplitude = Math.min(0.2, Math.max(shake.amplitude, amp));
    shake.decay = shake.amplitude / duration;
  };

  const solveDesired = (p0: FighterPose, p1: FighterPose, aspect: number, smoke: boolean): GameplayFraming =>
    solveGameplayFraming({
      p0: posePoint(p0),
      p1: posePoint(p1),
      previousSide: side,
      aspect,
      smoke,
      distanceScale: pull,
    });

  return {
    get inputYaw() {
      return yaw;
    },
    reset(p0, p1, aspect) {
      pull = 1;
      ultimateUntil = -1;
      ultimateSlot = null;
      koFocus = null;
      frozenYaw = null;
      shake.amplitude = 0;
      shake.decay = 0;
      const framing = solveDesired(p0, p1, aspect, false);
      side = framing.side;
      position = framing.position;
      lookAt = framing.lookAt;
      fov = framing.fov;
      yaw = framing.inputYaw;
    },
    consumeEvents(events, poses) {
      for (const event of events) {
        if (
          event.type === 'hit' ||
          event.type === 'guard' ||
          event.type === 'guard_break' ||
          event.type === 'boundary_impact'
        ) {
          const hint = event.feedback.shake;
          if (hint) addShake(hint.amplitude, hint.durationFrames);
        }
        if (event.type === 'guard_break') pull = Math.min(pull, LOCK_CAMERA.guardBreakScale);
        if (event.type === 'ultimate_start') {
          ultimateUntil = event.tick + Math.max(event.cinematicFrames, 1);
          ultimateSlot = event.slot;
        }
        if (event.type === 'ko') {
          koFocus = { x: event.position.x, y: event.position.y, z: event.position.z };
          if (event.loser === null) {
            koFocus = {
              x: (poses[0].x + poses[1].x) * 0.5,
              y: (poses[0].y + poses[1].y) * 0.5,
              z: (poses[0].z + poses[1].z) * 0.5,
            };
          }
        }
      }
    },
    update(frame) {
      const dt = finite(frame.dt, 0);
      pull = damp(pull, 1, 3.5, dt, false);
      shake.time += Math.max(dt, 0);
      shake.amplitude = Math.max(0, shake.amplitude - shake.decay * Math.max(dt, 0));

      const desired = solveDesired(frame.p0, frame.p1, frame.aspect, frame.smoke);
      const separation = Math.hypot(frame.p1.x - frame.p0.x, frame.p1.z - frame.p0.z);
      const allowSnap = frame.phase === 'round_intro' || separation < LOCK_CAMERA.separationFreeze || side === null;
      if (side === null || allowSnap) side = desired.side;
      else side = slewSide(side, desired.side, dt, (LOCK_CAMERA.orbitMaxDegPerSec * Math.PI) / 180);

      const placed = positionOnSide(desired.lookAt, side, desired.distance, desired.pitch);
      const forward = lookForward(placed, desired.lookAt, { x: -side.x, z: -side.z });
      const presentedYaw = inputYawFromForward(forward);
      const vExtent = verticalExtent(
        Math.min(frame.p0.y, frame.p1.y),
        Math.max(frame.p0.y, frame.p1.y),
        desired.lookAt.y,
      );
      const gameplayFov = fovForPlacement(placed, desired.lookAt, separation, frame.aspect, vExtent);

      const koActive = frame.phase === 'ko' && frame.timeScale < 0.95 && koFocus !== null;
      const ultimateActive = !koActive && ultimateSlot !== null && frame.tick < ultimateUntil;
      let targetPos = placed;
      let targetLook = desired.lookAt;
      if (koActive && koFocus) {
        const closeup = solveCloseup({
          focus: koFocus,
          side,
          distance: LOCK_CAMERA.koDistance,
          pitchDeg: LOCK_CAMERA.koPitchDeg,
          lookHeight: LOCK_CAMERA.koLookHeight,
        });
        targetPos = closeup.position;
        targetLook = closeup.lookAt;
      } else if (ultimateActive && ultimateSlot !== null) {
        const focusPose = ultimateSlot === 0 ? frame.p0 : frame.p1;
        const closeup = solveCloseup({
          focus: posePoint(focusPose),
          side,
          distance: LOCK_CAMERA.ultimateDistance,
          pitchDeg: LOCK_CAMERA.ultimatePitchDeg,
          lookHeight: LOCK_CAMERA.ultimateLookHeight,
        });
        targetPos = closeup.position;
        targetLook = closeup.lookAt;
      } else {
        koFocus = frame.phase === 'ko' ? koFocus : null;
      }

      const cinematic = koActive || ultimateActive;
      if (cinematic) {
        if (frozenYaw === null) frozenYaw = presentedYaw;
        yaw = frozenYaw;
      } else {
        frozenYaw = null;
        yaw = presentedYaw;
      }

      position = dampPoint(position, targetPos, LOCK_CAMERA.smoothLambda, dt, allowSnap);
      lookAt = dampPoint(lookAt, targetLook, LOCK_CAMERA.smoothLambda, dt, allowSnap);
      position = clampCameraPosition(position);
      const targetFov = cinematic ? LOCK_CAMERA.fovDeg : gameplayFov;
      fov = damp(fov, targetFov, LOCK_CAMERA.fovLambda, dt, allowSnap);

      const delta = shakeWorldOffset(position, lookAt, shake.time, shake.amplitude);
      return {
        position: clampCameraPosition({
          x: position.x + delta.x,
          y: position.y + delta.y,
          z: position.z + delta.z,
        }),
        lookAt: {
          x: lookAt.x + delta.x,
          y: lookAt.y + delta.y,
          z: lookAt.z + delta.z,
        },
        fov,
      };
    },
  };
}

/** 鏡頭震動在鏡頭右／上方向的分量。x 沿右、y 沿上。 */
export function shakeOffset(time: number, amplitude: number): { x: number; y: number } {
  return {
    x: Math.sin(time * 53) * amplitude,
    y: Math.cos(time * 47) * amplitude * 0.7,
  };
}

/**
 * 把震動分量換成世界位移。右向量走 rightFromYaw(yawFromDirection(視線))，
 * 上向量是該右向量與視線的叉積，所以沿 ±X 看時不會變成前後縮放。
 */
export function shakeWorldOffset(
  position: CameraPoint,
  lookAt: CameraPoint,
  time: number,
  amplitude: number,
): CameraPoint {
  const local = shakeOffset(time, amplitude);
  const fx = lookAt.x - position.x;
  const fy = lookAt.y - position.y;
  const fz = lookAt.z - position.z;
  const fl = Math.hypot(fx, fy, fz);
  if (fl < 1e-6 || amplitude === 0) return { x: 0, y: 0, z: 0 };
  const fwd = { x: fx / fl, y: fy / fl, z: fz / fl };
  const flat = rightFromYaw(yawFromDirection(fwd.x, fwd.z));
  const right = { x: flat.x, y: 0, z: flat.z };
  const up = {
    x: right.y * fwd.z - right.z * fwd.y,
    y: right.z * fwd.x - right.x * fwd.z,
    z: right.x * fwd.y - right.y * fwd.x,
  };
  return {
    x: right.x * local.x + up.x * local.y,
    y: right.y * local.y + up.y * local.y,
    z: right.z * local.x + up.z * local.y,
  };
}

/** 最短角插值，走 angleDiff，不繞遠路。 */
export function lerpYaw(from: number, to: number, alpha: number): number {
  const t = clamp(finite(alpha, 1), 0, 1);
  return from + angleDiff(from, to) * t;
}

/** 多人鎖定鏡頭的第三方威脅權重，5 公尺內逐步放寬，2.5 公尺內飽和。 */
export function threatWidening(distance: number): number {
  return smoothstep(0, 2.5, 5 - distance);
}
