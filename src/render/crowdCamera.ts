import type { BattleCameraStatus, BattleFrame, FighterPose, SpectatorCameraMode } from '../game/contracts';
import { yawFromDirection, type CombatEvent, type FighterSlot, type TargetCycle } from '../types/combat';
import { CAMERA_CLEARANCE } from '../types/stage';
import { LOCK_CAMERA, lerpYaw, maxFovForAspect, threatWidening, type CameraPoint } from './camera';
import { cameraTarget, eventInFocus, isAlive, nextAlive, resolveFocusSlots, type CrowdFighters } from './crowd';

const DEG = Math.PI / 180;
const BODY_MARGIN = 0.45;
const FIT_MARGIN = 0.9;

type CameraFraming = { position: CameraPoint; lookAt: CameraPoint; fov: number };
type MutableStatus = { -readonly [Key in keyof BattleCameraStatus]: BattleCameraStatus[Key] };
type Events = readonly CombatEvent<FighterSlot>[];

function point(): CameraPoint {
  return { x: 0, y: 0, z: 0 };
}

function framing(): CameraFraming {
  return { position: point(), lookAt: point(), fov: LOCK_CAMERA.fovDeg };
}

function clampPosition(p: CameraPoint): void {
  const radius = Math.hypot(p.x, p.z);
  if (radius > CAMERA_CLEARANCE.orbitMaxRadius) {
    const scale = (CAMERA_CLEARANCE.orbitMaxRadius - 1e-9) / radius;
    p.x *= scale;
    p.z *= scale;
  }
  p.y = Math.min(CAMERA_CLEARANCE.maxHeight, Math.max(CAMERA_CLEARANCE.minHeight, p.y));
}

function movePoint(out: CameraPoint, target: CameraPoint, alpha: number): void {
  out.x += (target.x - out.x) * alpha;
  out.y += (target.y - out.y) * alpha;
  out.z += (target.z - out.z) * alpha;
}

/** 直接用相機基底算每個頭／腳在透視投影所需的垂直視野。 */
function fittingFov(
  shot: CameraFraming, points: readonly CameraPoint[], count: number, aspect: number, fill: number,
): number {
  const p = shot.position;
  const look = shot.lookAt;
  const dx = look.x - p.x;
  const dy = look.y - p.y;
  const dz = look.z - p.z;
  const horizontal = Math.max(Math.hypot(dx, dz), 1e-6);
  const length = Math.hypot(horizontal, dy);
  const fx = dx / length;
  const fy = dy / length;
  const fz = dz / length;
  const rx = -dz / horizontal;
  const rz = dx / horizontal;
  const ux = -rz * fy;
  const uy = horizontal / length;
  const uz = rx * fy;
  let tangent = Math.tan(LOCK_CAMERA.fovDeg * DEG / 2);
  for (let i = 0; i < count; i += 1) {
    const actor = points[i]!;
    const x = actor.x - p.x;
    const z = actor.z - p.z;
    const side = Math.abs(x * rx + z * rz) + BODY_MARGIN;
    for (let end = 0; end <= 1; end += 1) {
      const y = actor.y + end * LOCK_CAMERA.headHeight - p.y;
      const depth = x * fx + y * fy + z * fz;
      if (depth <= 0.12) return Infinity;
      const height = Math.abs(x * ux + y * uy + z * uz) + 0.12;
      tangent = Math.max(tangent, height / (depth * fill), side / (depth * aspect * fill));
    }
  }
  return 2 * Math.atan(tangent) / DEG;
}

/** 純取景器。回傳值寫入呼叫端提供的 out，避免渲染時配置。 */
export function solveOverviewFraming(
  points: readonly CameraPoint[], count: number, aspect: number, sideYaw: number, out: CameraFraming,
): void {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < count; i += 1) {
    const p = points[i]!;
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  out.lookAt.x = count ? (minX + maxX) * 0.5 : 0;
  out.lookAt.z = count ? (minZ + maxZ) * 0.5 : 0;
  out.lookAt.y = 1;
  const sx = Math.sin(sideYaw);
  const sz = Math.cos(sideYaw);
  const extent = count ? Math.hypot(maxX - minX, maxZ - minZ) * 0.5 : 0;
  const dot = out.lookAt.x * sx + out.lookAt.z * sz;
  const orbit = CAMERA_CLEARANCE.orbitMaxRadius - 1e-6;
  const furthest = -dot + Math.sqrt(Math.max(0, dot * dot + orbit * orbit - out.lookAt.x ** 2 - out.lookAt.z ** 2));
  const distance = Math.min(furthest, Math.max(8, extent * 1.55));
  out.position.x = out.lookAt.x + sx * distance;
  out.position.z = out.lookAt.z + sz * distance;
  out.position.y = CAMERA_CLEARANCE.maxHeight;
  const cap = maxFovForAspect(aspect);
  let required = fittingFov(out, points, count, aspect, FIT_MARGIN);
  if (required > cap && distance < furthest) {
    out.position.x = out.lookAt.x + sx * furthest;
    out.position.z = out.lookAt.z + sz * furthest;
    required = fittingFov(out, points, count, aspect, FIT_MARGIN);
  }
  // 直向視窗、滿場分散時，先用掉留白，再放寬 FOV 以保留全體與淨空。
  if (required > cap) required = Math.max(cap, fittingFov(out, points, count, aspect, 0.99));
  out.fov = Math.min(160, required);
  clampPosition(out.position);
}

export function createCrowdCamera(local: FighterSlot | null, initialMode: SpectatorCameraMode | undefined) {
  const focus: FighterSlot[] = [];
  const status: MutableStatus = {
    role: local === null ? 'spectator' : 'fighter',
    spectatorMode: null, followSlot: null, focusSlots: focus, localEliminated: false,
  };
  let mode = initialMode ?? 'auto';
  let modeChosen = initialMode !== undefined;
  let followed: FighterSlot | null = null;
  let first: FighterSlot | null = null;
  let second: FighterSlot | null = null;
  let lastAttacker: FighterSlot | null = null;
  let lastDefender: FighterSlot | null = null;
  let clock = 0;
  let lastAction = -Infinity;
  let lastSwitch = -Infinity;
  let automatic: FighterSlot | null = null;
  let fighters: CrowdFighters = [];
  let inputYaw = Math.PI;
  let targetYaw = 0;
  let overviewYaw = 0;
  let widen = 0;
  let pull = 1;
  let shake = 0;
  let shakeDecay = 0;
  let ultimateUntil = -1;
  let ultimateSlot: FighterSlot | null = null;
  let hasKo = false;
  let usingDuelFraming = false;
  const ko = point();
  const p0 = point();
  const p1 = point();
  const pair = [p0, p1];
  const livePoints: CameraPoint[] = new Array(8);
  const out = framing();
  const desired = framing();

  /** 原鎖定鏡頭已完成阻尼與演出，保留本幀構圖供後續跟隨。 */
  const adoptDuelFraming = (duel: CameraFraming): CameraFraming => {
    Object.assign(out.position, duel.position);
    Object.assign(out.lookAt, duel.lookAt);
    out.fov = duel.fov;
    const dx = out.lookAt.x - out.position.x;
    const dz = out.lookAt.z - out.position.z;
    targetYaw = yawFromDirection(-dx, -dz);
    if (!status.localEliminated) inputYaw = yawFromDirection(dx, dz);
    usingDuelFraming = true;
    return out;
  };

  const refreshFocus = (): void => {
    status.spectatorMode = status.role === 'spectator' ? mode : null;
    status.followSlot = null;
    first = null;
    second = null;
    if (status.role === 'fighter') first = local;
    else if (mode === 'follow') {
      if (!isAlive(fighters, followed)) followed = nextAlive(fighters, followed, 1);
      status.followSlot = first = followed;
    } else if (mode === 'auto' && clock - lastAction < 6 && isAlive(fighters, automatic)) {
      status.followSlot = first = automatic;
    }
    if (first !== null) {
      second = cameraTarget(fighters, first);
      resolveFocusSlots(fighters, first, second, focus);
    } else if (clock - lastAction < 6) {
      resolveFocusSlots(fighters, lastAttacker, lastDefender, focus);
    } else if (fighters.length === 2) {
      resolveFocusSlots(fighters, 0, 1, focus);
    } else {
      focus.length = 0;
    }
  };

  const read = (next: CrowdFighters, events: Events, dt: number): void => {
    fighters = next;
    clock += Math.max(0, dt);
    if (local !== null && !status.localEliminated && !isAlive(fighters, local)) {
      const killer = fighters[local]?.elimination?.by;
      status.localEliminated = true;
      status.role = 'spectator';
      if (!modeChosen) mode = 'follow';
      if (!isAlive(fighters, followed)) followed = isAlive(fighters, killer) ? killer : nextAlive(fighters, local, 1);
    }
    if (!isAlive(fighters, automatic)) automatic = nextAlive(fighters, automatic, 1);
    for (const event of events) {
      if (event.type === 'hit') {
        lastAttacker = event.attacker;
        lastDefender = event.defender;
      } else if (event.type === 'ultimate_start') {
        lastAttacker = event.slot;
        lastDefender = isAlive(fighters, event.slot) ? cameraTarget(fighters, event.slot) : null;
      } else if (event.type === 'eliminated' && event.by !== null) {
        lastAttacker = event.by;
        lastDefender = event.slot;
      } else {
        continue;
      }
      lastAction = clock;
      if (isAlive(fighters, lastAttacker) && (event.type === 'ultimate_start' || clock - lastSwitch >= 2)) {
        automatic = lastAttacker;
        lastSwitch = clock;
      }
    }
    refreshFocus();
    for (const event of events) {
      if (event.type === 'ko') {
        ko.x = event.position.x;
        ko.y = event.position.y;
        ko.z = event.position.z;
        hasKo = true;
      }
      if (!eventInFocus(event, focus)) continue;
      if (event.type === 'ultimate_start' && (event.slot === first || event.slot === second)) {
        ultimateSlot = event.slot;
        ultimateUntil = event.tick + Math.max(1, event.cinematicFrames);
      }
      if (event.type === 'hit' || event.type === 'guard' || event.type === 'guard_break' || event.type === 'boundary_impact') {
        const hint = event.feedback.shake;
        if (hint) {
          shake = Math.min(0.2, Math.max(shake, hint.amplitude));
          shakeDecay = shake * 60 / Math.max(1, hint.durationFrames);
        }
        if (event.type === 'guard_break') pull = LOCK_CAMERA.guardBreakScale;
      }
    }
  };

  const update = (
    poses: readonly FighterPose[], frame: Pick<BattleFrame, 'dt' | 'state'>,
    aspect: number, smoke: boolean, snap = false, duelOverview?: CameraFraming,
  ): CameraFraming => {
    const { dt, state } = frame;
    const koActive = hasKo && state.phase === 'ko' && state.timeScale < 0.95;
    if (state.phase !== 'ko') hasKo = false;
    shake = Math.max(0, shake - shakeDecay * dt);
    if (duelOverview) return adoptDuelFraming(duelOverview);
    const motion = snap ? 1 : 1 - Math.exp(-LOCK_CAMERA.smoothLambda * dt);
    let count = 0;
    const overview = first === null;
    let points: readonly CameraPoint[] = pair;
    if (overview) {
      let x = 0;
      let z = 0;
      for (let slot = 0; slot < fighters.length; slot += 1) {
        if (fighters[slot]!.eliminated) continue;
        const p = poses[slot]!;
        livePoints[count++] = p;
        x += p.x;
        z += p.z;
      }
      if (Math.hypot(x, z) > count * 1.5) {
        const yaw = yawFromDirection(x, z);
        const limit = dt * 30 * DEG;
        overviewYaw += Math.max(-limit, Math.min(limit, lerpYaw(overviewYaw, yaw, 1) - overviewYaw));
      }
      points = livePoints;
      solveOverviewFraming(points, count, aspect, overviewYaw, desired);
    } else {
      const a = poses[first!]!;
      const b = second === null ? a : poses[second]!;
      const poseMotion = snap || usingDuelFraming ? 1 : 1 - Math.exp(-16 * dt);
      movePoint(p0, a, poseMotion);
      movePoint(p1, b, poseMotion);
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const separation = Math.hypot(dx, dz);
      desired.lookAt.x = (p0.x + p1.x) * 0.5;
      desired.lookAt.y = (p0.y + p1.y) * 0.5 + LOCK_CAMERA.lookHeight;
      desired.lookAt.z = (p0.z + p1.z) * 0.5;
      let pressure = 0;
      for (let slot = 0; slot < fighters.length; slot += 1) {
        const fighter = fighters[slot]!;
        if (slot === first || slot === second || fighter.eliminated) continue;
        if (fighters[first!]!.teamId != null && fighter.teamId === fighters[first!]!.teamId) continue;
        const p = poses[slot]!;
        pressure = Math.max(pressure, threatWidening(Math.hypot(p.x - a.x, p.z - a.z)));
      }
      const widenAlpha = snap ? 1 : 1 - Math.exp(-3 * dt);
      widen += (pressure - widen) * widenAlpha;
      pull += (1 - pull) * widenAlpha;
      const baseFov = Math.tan(LOCK_CAMERA.fovDeg * DEG / 2);
      const style = Math.max(LOCK_CAMERA.closeDistance, Math.min(LOCK_CAMERA.farDistance, 4 + separation * 0.45));
      const distance = Math.min(LOCK_CAMERA.maxDistance, Math.max(style,
        (separation * 0.5 + LOCK_CAMERA.bodyMargin) / (FIT_MARGIN * baseFov * aspect),
      )) * (1 + widen * 0.15) * pull * (smoke ? LOCK_CAMERA.smokeDistanceScale : 1);

      if (separation >= LOCK_CAMERA.separationFreeze) {
        const right = yawFromDirection(-dz, dx);
        const sx = Math.sin(right);
        const sz = Math.cos(right);
        const towardCenter = desired.lookAt.x * sx + desired.lookAt.z * sz;
        const preferRight = snap ? towardCenter <= 0.01 : Math.cos(right - targetYaw) >= 0;
        const useRight = Math.abs(towardCenter) > 4 ? towardCenter < 0 : preferRight;
        const yaw = useRight ? right : right + Math.PI;
        const limit = LOCK_CAMERA.orbitMaxDegPerSec * DEG * dt;
        const delta = lerpYaw(targetYaw, yaw, 1) - targetYaw;
        targetYaw = snap ? yaw : targetYaw + Math.max(-limit, Math.min(limit, delta));
      }
      const pitch = (10 + Math.min(8, separation)) * DEG;
      desired.position.x = desired.lookAt.x + Math.sin(targetYaw) * distance * Math.cos(pitch);
      desired.position.y = desired.lookAt.y + distance * Math.sin(pitch);
      desired.position.z = desired.lookAt.z + Math.cos(targetYaw) * distance * Math.cos(pitch);
      clampPosition(desired.position);
      count = 2;
      desired.fov = Math.min(maxFovForAspect(aspect), fittingFov(desired, pair, count, aspect, FIT_MARGIN) + widen * 3);
    }

    usingDuelFraming = false;
    const ultimateActive = !koActive && ultimateSlot !== null && state.tick < ultimateUntil &&
      (ultimateSlot === first || ultimateSlot === second);
    const closeup = koActive ? ko : ultimateActive ? poses[ultimateSlot!]! : null;
    if (closeup) {
      const side = overview ? overviewYaw : targetYaw;
      const distance = koActive ? LOCK_CAMERA.koDistance : LOCK_CAMERA.ultimateDistance;
      const pitch = (koActive ? LOCK_CAMERA.koPitchDeg : LOCK_CAMERA.ultimatePitchDeg) * DEG;
      desired.lookAt.x = closeup.x;
      desired.lookAt.y = closeup.y + (koActive ? LOCK_CAMERA.koLookHeight : LOCK_CAMERA.ultimateLookHeight);
      desired.lookAt.z = closeup.z;
      desired.position.x = closeup.x + Math.sin(side) * distance * Math.cos(pitch);
      desired.position.y = desired.lookAt.y + distance * Math.sin(pitch);
      desired.position.z = closeup.z + Math.cos(side) * distance * Math.cos(pitch);
      desired.fov = LOCK_CAMERA.fovDeg;
      clampPosition(desired.position);
    }

    // 震動沿相機右向，同步位移取景點及鏡頭，不改操作座標軸。
    if (!overview && shake > 0) {
      const offset = Math.sin(clock * 53) * shake;
      const x = Math.cos(targetYaw) * offset;
      const z = -Math.sin(targetYaw) * offset;
      desired.position.x += x;
      desired.position.z += z;
      desired.lookAt.x += x;
      desired.lookAt.z += z;
    }
    movePoint(out.position, desired.position, motion);
    movePoint(out.lookAt, desired.lookAt, motion);
    clampPosition(out.position);
    out.fov += (desired.fov - out.fov) * (snap ? 1 : 1 - Math.exp(-LOCK_CAMERA.fovLambda * dt));
    if (!closeup && dt > 0) {
      const visibleFov = fittingFov(out, points, count, aspect, 0.99);
      if (Number.isFinite(visibleFov)) {
        const limit = overview ? Math.max(maxFovForAspect(aspect), desired.fov) : maxFovForAspect(aspect);
        out.fov = Math.max(out.fov, Math.min(limit, visibleFov));
      }
    }
    if (!closeup && !status.localEliminated) {
      inputYaw = yawFromDirection(out.lookAt.x - out.position.x, out.lookAt.z - out.position.z);
    }
    return out;
  };

  return {
    status,
    get inputYaw() { return inputYaw; },
    get overview() { return first === null; },
    get highlighted() { return status.role === 'spectator' ? status.followSlot : second; },
    read, update, adoptDuelFraming,
    reset(next: CrowdFighters) {
      clock = 0;
      shake = 0;
      widen = 0;
      pull = 1;
      status.localEliminated = false;
      status.role = local === null ? 'spectator' : 'fighter';
      lastAction = lastSwitch = -Infinity;
      lastAttacker = lastDefender = automatic = ultimateSlot = null;
      ultimateUntil = -1;
      hasKo = false;
      usingDuelFraming = false;
      read(next, [], 0);
    },
    setSpectatorMode(next: SpectatorCameraMode) {
      mode = next;
      modeChosen = true;
      refreshFocus();
    },
    cycleFollow(direction: TargetCycle): FighterSlot | null {
      if (status.role !== 'spectator') return null;
      const slot = nextAlive(fighters, status.followSlot ?? followed, direction);
      if (slot !== null) this.followSlot(slot);
      return slot;
    },
    followSlot(slot: FighterSlot): boolean {
      if (!isAlive(fighters, slot)) return false;
      followed = slot;
      modeChosen = true;
      mode = 'follow';
      refreshFocus();
      return true;
    },
  };
}
