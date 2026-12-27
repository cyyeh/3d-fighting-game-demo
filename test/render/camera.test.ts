import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { rightFromYaw } from '../../src/core/index';
import {
  LOCK_CAMERA,
  clampCameraPosition,
  createLockCamera,
  lerpYaw,
  lineRight,
  fovForPlacement,
  maxFovForAspect,
  shakeOffset,
  shakeWorldOffset,
  slewSide,
  solveGameplayFraming,
  TOUCH_FRAMING,
  framingProjection,
  touchFramingInsets,
  type CameraPoint,
} from '../../src/render/camera';
import { CAMERA_CLEARANCE } from '../../src/types/stage';
import { yawFromDirection, type CombatEvent } from '../../src/types/combat';
import { angleDiff } from '../../src/core/index';
import type { FighterPose } from '../../src/game/contracts';

const ASPECT = 16 / 9;

function pose(x: number, z = 0, y = 0): FighterPose {
  return { x, y, z, yaw: 0 };
}

function project(position: CameraPoint, lookAt: CameraPoint, point: CameraPoint, aspect: number, fov: number = LOCK_CAMERA.fovDeg): Vector3 {
  const camera = new PerspectiveCamera(fov, aspect, 0.1, 80);
  camera.position.set(position.x, position.y, position.z);
  camera.lookAt(lookAt.x, lookAt.y, lookAt.z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return new Vector3(point.x, point.y, point.z).project(camera);
}

function inside(ndc: Vector3): boolean {
  return Math.abs(ndc.x) <= 0.98 && Math.abs(ndc.y) <= 0.98 && ndc.z < 1;
}

function expectClearance(position: CameraPoint): void {
  expect(Math.hypot(position.x, position.z)).toBeLessThanOrEqual(CAMERA_CLEARANCE.orbitMaxRadius + 1e-6);
  expect(position.y).toBeGreaterThanOrEqual(CAMERA_CLEARANCE.minHeight - 1e-6);
  expect(position.y).toBeLessThanOrEqual(CAMERA_CLEARANCE.maxHeight + 1e-6);
}

function bodyPoints(origin: CameraPoint, alongX: number): CameraPoint[] {
  return [
    { x: origin.x, y: origin.y, z: origin.z },
    { x: origin.x, y: origin.y + LOCK_CAMERA.headHeight, z: origin.z },
    { x: origin.x - alongX, y: origin.y + 1, z: origin.z },
    { x: origin.x + alongX, y: origin.y + 1, z: origin.z },
  ];
}

describe('鎖定鏡頭取景', () => {
  it('出生點鏡頭在 +Z、看向 −Z，inputYaw 為 π', () => {
    const framing = solveGameplayFraming({
      p0: { x: -3.5, y: 0, z: 0 },
      p1: { x: 3.5, y: 0, z: 0 },
      previousSide: null,
      aspect: ASPECT,
    });
    expect(framing.position.z).toBeGreaterThan(1);
    expect(Math.abs(framing.position.x)).toBeLessThan(1.5);
    expect(framing.forward.z).toBeLessThan(-0.9);
    expect(framing.inputYaw).toBeCloseTo(Math.PI, 5);

    const camera = new PerspectiveCamera(LOCK_CAMERA.fovDeg, ASPECT, 0.1, 80);
    camera.position.set(framing.position.x, framing.position.y, framing.position.z);
    camera.lookAt(framing.lookAt.x, framing.lookAt.y, framing.lookAt.z);
    camera.updateMatrixWorld(true);
    const forward = new Vector3();
    camera.getWorldDirection(forward);
    forward.y = 0;
    forward.normalize();
    expect(forward.z).toBeLessThan(-0.9);
    expect(yawFromDirection(forward.x, forward.z)).toBeCloseTo(framing.inputYaw, 4);
    expectClearance(framing.position);
  });

  it('雙方連線右側與 rightFromYaw 一致（+X 連線的右側是 +Z）', () => {
    const right = lineRight({ x: 0, z: 0 }, { x: 4, z: 0 });
    const yaw = yawFromDirection(4, 0);
    const core = rightFromYaw(yaw);
    expect(right).not.toBeNull();
    expect(right?.x).toBeCloseTo(core.x, 6);
    expect(right?.z).toBeCloseTo(core.z, 6);
    expect(right?.z).toBeCloseTo(1, 5);
  });

  it('中央對戰把雙腳、頭頂與一個身位邊距留在畫面內', () => {
    for (const aspect of [16 / 9, 4 / 3]) {
      for (const separation of [2, 5, 8]) {
        const framing = solveGameplayFraming({
          p0: { x: -separation / 2, y: 0, z: 0.4 },
          p1: { x: separation / 2, y: 0, z: -0.2 },
          previousSide: null,
          aspect,
        });
        expectClearance(framing.position);
        for (const body of [
          ...bodyPoints({ x: -separation / 2, y: 0, z: 0.4 }, LOCK_CAMERA.bodyMargin),
          ...bodyPoints({ x: separation / 2, y: 0, z: -0.2 }, LOCK_CAMERA.bodyMargin),
        ]) {
          expect(inside(project(framing.position, framing.lookAt, body, aspect))).toBe(true);
        }
      }
    }
  });

  it('角色靠邊時鏡頭改站朝場地中心的一側', () => {
    const framing = solveGameplayFraming({
      p0: { x: 10, y: 0, z: -1.2 },
      p1: { x: 10, y: 0, z: 1.2 },
      previousSide: null,
      aspect: ASPECT,
    });
    expect(framing.position.x).toBeLessThan(10);
    expectClearance(framing.position);
  });

  it('繞圈時不翻面，對調 P1／P2 也維持同一側', () => {
    let previous: { x: number; z: number } | null = null;
    for (let angle = 0; angle <= Math.PI * 2 + 0.01; angle += 0.25) {
      const p0 = { x: Math.cos(angle) * 2.2, y: 0, z: Math.sin(angle) * 2.2 };
      const p1 = { x: Math.cos(angle + Math.PI) * 2.2, y: 0, z: Math.sin(angle + Math.PI) * 2.2 };
      const framing = solveGameplayFraming({ p0, p1, previousSide: previous, aspect: ASPECT });
      if (previous) {
        const dot = framing.side.x * previous.x + framing.side.z * previous.z;
        expect(dot).toBeGreaterThan(0.85);
      }
      expectClearance(framing.position);
      previous = framing.side;
    }
    const settled = solveGameplayFraming({
      p0: { x: -2, y: 0, z: 1 },
      p1: { x: 2, y: 0, z: -1 },
      previousSide: null,
      aspect: ASPECT,
    });
    const swapped = solveGameplayFraming({
      p0: { x: 2, y: 0, z: -1 },
      p1: { x: -2, y: 0, z: 1 },
      previousSide: settled.side,
      aspect: ASPECT,
    });
    const dot = settled.side.x * swapped.side.x + settled.side.z * swapped.side.z;
    expect(dot).toBeGreaterThan(0.9);
  });

  it('距離拉大時鏡頭拉遠、仰角升高；濃煙會拉近', () => {
    const close = solveGameplayFraming({
      p0: { x: -0.8, y: 0, z: 0 },
      p1: { x: 0.8, y: 0, z: 0 },
      previousSide: null,
      aspect: ASPECT,
    });
    const far = solveGameplayFraming({
      p0: { x: -4.5, y: 0, z: 0 },
      p1: { x: 4.5, y: 0, z: 0 },
      previousSide: close.side,
      aspect: ASPECT,
    });
    expect(far.distance).toBeGreaterThan(close.distance);
    expect(far.pitch).toBeGreaterThan(close.pitch);
    const smoked = solveGameplayFraming({
      p0: { x: -4.5, y: 0, z: 0 },
      p1: { x: 4.5, y: 0, z: 0 },
      previousSide: far.side,
      aspect: ASPECT,
      smoke: true,
    });
    expect(smoked.distance).toBeLessThan(far.distance);
  });

  it('重疊與場地邊角仍留在淨空內且 yaw 有限', () => {
    const stacked = solveGameplayFraming({
      p0: { x: 1, y: 2, z: 1 },
      p1: { x: 1, y: 2, z: 1 },
      previousSide: { x: 0, z: 1 },
      aspect: ASPECT,
    });
    expect(Number.isFinite(stacked.inputYaw)).toBe(true);
    expectClearance(stacked.position);
    const corner = solveGameplayFraming({
      p0: { x: 11, y: 0, z: 11 },
      p1: { x: 9, y: 1.5, z: 10 },
      previousSide: null,
      aspect: 1,
    });
    expectClearance(corner.position);
    expect(clampCameraPosition({ x: 40, y: 20, z: -30 }).y).toBe(CAMERA_CLEARANCE.maxHeight);
    expect(Math.hypot(40, 30) > 20).toBe(true);
    expect(Math.hypot(clampCameraPosition({ x: 40, y: 2, z: -30 }).x, clampCameraPosition({ x: 40, y: 2, z: -30 }).z)).toBeLessThanOrEqual(20 + 1e-6);
  });

  it('出生點角色身高至少佔畫面三成，仰角不壓扁身體', () => {
    const aspect = 1366 / 768;
    const framing = solveGameplayFraming({
      p0: { x: -3.5, y: 0, z: 0 },
      p1: { x: 3.5, y: 0, z: 0 },
      previousSide: null,
      aspect,
    });
    const feet = project(framing.position, framing.lookAt, { x: -3.5, y: 0, z: 0 }, aspect, framing.fov);
    const head = project(
      framing.position,
      framing.lookAt,
      { x: -3.5, y: LOCK_CAMERA.headHeight, z: 0 },
      aspect,
      framing.fov,
    );
    expect(Math.abs(head.y - feet.y) / 2).toBeGreaterThan(0.3);
    expect(framing.pitch).toBeLessThan((22 * Math.PI) / 180);
    expect(inside(feet)).toBe(true);
    expect(inside(head)).toBe(true);
    expectClearance(framing.position);
  });

  it('間距 24m 時雙方仍在畫面內，且鏡頭留在淨空', () => {
    const framing = solveGameplayFraming({
      p0: { x: -12, y: 0, z: 0 },
      p1: { x: 12, y: 0, z: 0 },
      previousSide: null,
      aspect: ASPECT,
    });
    expectClearance(framing.position);
    expect(framing.fov).toBeGreaterThanOrEqual(LOCK_CAMERA.fovDeg);
    expect(framing.fov).toBeLessThanOrEqual(LOCK_CAMERA.maxFovDeg);
    for (const x of [-12, 12]) {
      for (const y of [0.05, 1.1, 1.75]) {
        const ndc = project(framing.position, framing.lookAt, { x, y, z: 0 }, ASPECT, framing.fov);
        expect(Math.abs(ndc.x)).toBeLessThanOrEqual(0.95);
        expect(ndc.z).toBeLessThan(1);
      }
    }
  });
});

describe('鏡頭狀態', () => {
  it('震動不改變 inputYaw，KO 演出凍結進入前的玩法朝向', () => {
    const camera = createLockCamera();
    const p0 = pose(-3.5);
    const p1 = pose(3.5);
    camera.reset(p0, p1, ASPECT);
    const baseline = camera.inputYaw;
    const hit: CombatEvent = {
      type: 'hit',
      tick: 10,
      attacker: 0,
      defender: 1,
      moveId: 'worker:heavy',
      source: 'melee',
      position: { x: 3, y: 1, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
      damage: 40,
      counter: false,
      comboCount: 1,
      reaction: 'hit_heavy',
      feedback: { strength: 'ultimate', hitstopFrames: 8, shake: { amplitude: 0.12, durationFrames: 12 } },
    };
    camera.consumeEvents([hit], [p0, p1]);
    camera.update({ p0, p1, dt: 1 / 60, aspect: ASPECT, tick: 10, timeScale: 1, phase: 'fighting', smoke: false });
    expect(camera.inputYaw).toBeCloseTo(baseline, 5);
    const offset = shakeOffset(0.2, 0.12);
    expect(Math.hypot(offset.x, offset.y)).toBeLessThanOrEqual(0.12 * 1.3);
    const alongX = shakeWorldOffset({ x: 10, y: 2, z: 0 }, { x: 0, y: 2, z: 0 }, 0.35, 0.1);
    expect(Math.abs(alongX.x)).toBeLessThan(0.02);
    expect(Math.hypot(alongX.y, alongX.z)).toBeGreaterThan(0.02);

    const ko: CombatEvent = {
      type: 'ko',
      tick: 20,
      round: 1,
      winner: 0,
      loser: 1,
      position: { x: 3.5, y: 0, z: 0 },
    };
    camera.consumeEvents([ko], [p0, p1]);
    camera.update({ p0, p1, dt: 1 / 60, aspect: ASPECT, tick: 20, timeScale: 0.3, phase: 'ko', smoke: false });
    expect(camera.inputYaw).toBeCloseTo(baseline, 5);
    camera.update({
      p0: pose(-8, 4),
      p1: pose(6, -3),
      dt: 1 / 60,
      aspect: ASPECT,
      tick: 40,
      timeScale: 0.3,
      phase: 'ko',
      smoke: false,
    });
    expect(camera.inputYaw).toBeCloseTo(baseline, 5);
  });

  it('中點越過 6.5m 時側向每幀只轉一小段，round_intro 才允許瞬切', () => {
    const camera = createLockCamera();
    const home0 = pose(-1.2);
    const home1 = pose(1.2);
    camera.reset(home0, home1, ASPECT);
    const before = camera.inputYaw;
    const moved0 = { x: -1.2, y: 0, z: 7, yaw: 0 };
    const moved1 = { x: 1.2, y: 0, z: 7, yaw: 0 };
    const maxStep = ((LOCK_CAMERA.orbitMaxDegPerSec + 5) * Math.PI) / 180 / 60;
    camera.update({ p0: moved0, p1: moved1, dt: 1 / 60, aspect: ASPECT, tick: 1, timeScale: 1, phase: 'fighting', smoke: false });
    expect(Math.abs(angleDiff(before, camera.inputYaw))).toBeLessThan(maxStep);
    let previous = camera.inputYaw;
    for (let step = 0; step < 120; step += 1) {
      camera.update({
        p0: moved0,
        p1: moved1,
        dt: 1 / 60,
        aspect: ASPECT,
        tick: 2 + step,
        timeScale: 1,
        phase: 'fighting',
        smoke: false,
      });
      expect(Math.abs(angleDiff(previous, camera.inputYaw))).toBeLessThan(maxStep);
      previous = camera.inputYaw;
    }
    expect(Math.abs(angleDiff(before, camera.inputYaw))).toBeGreaterThan(0.4);
    const intro = createLockCamera();
    intro.reset(home0, home1, ASPECT);
    const introBefore = intro.inputYaw;
    intro.update({ p0: moved0, p1: moved1, dt: 1 / 60, aspect: ASPECT, tick: 1, timeScale: 1, phase: 'round_intro', smoke: false });
    expect(Math.abs(angleDiff(introBefore, intro.inputYaw))).toBeGreaterThan(maxStep);
    expect(fovForPlacement({ x: 0, y: 4, z: 8 }, { x: 0, y: 1, z: 0 }, 2, ASPECT, 1)).toBe(LOCK_CAMERA.fovDeg);
    const turned = slewSide({ x: 0, z: 1 }, { x: 0, z: -1 }, 0.1, Math.PI);
    expect(turned.z).toBeLessThan(1);
    expect(turned.z).toBeGreaterThan(0);
  });

  it('進出必殺與 KO 時視野有阻尼，單幀不會跳到目標', () => {
    const camera = createLockCamera();
    const p0 = pose(-16);
    const p1 = pose(16);
    camera.reset(p0, p1, ASPECT);
    const wide = camera.update({
      p0,
      p1,
      dt: 0,
      aspect: ASPECT,
      tick: 1,
      timeScale: 1,
      phase: 'fighting',
      smoke: false,
    });
    expect(wide.fov).toBeGreaterThan(LOCK_CAMERA.fovDeg + 8);

    const ultimate: CombatEvent = {
      type: 'ultimate_start',
      tick: 2,
      slot: 0,
      moveId: 'surgeon:ultimate',
      cinematicFrames: 90,
    };
    camera.consumeEvents([ultimate], [p0, p1]);
    const first = camera.update({
      p0,
      p1,
      dt: 1 / 60,
      aspect: ASPECT,
      tick: 2,
      timeScale: 1,
      phase: 'fighting',
      smoke: false,
    });
    const gap = wide.fov - LOCK_CAMERA.fovDeg;
    expect(first.fov).toBeLessThan(wide.fov - 0.2);
    expect(first.fov).toBeGreaterThan(LOCK_CAMERA.fovDeg + gap * 0.7);

    let eased = first.fov;
    for (let step = 0; step < 50; step += 1) {
      eased = camera.update({
        p0,
        p1,
        dt: 1 / 60,
        aspect: ASPECT,
        tick: 3 + step,
        timeScale: 1,
        phase: 'fighting',
        smoke: false,
      }).fov;
    }
    expect(eased).toBeLessThan(LOCK_CAMERA.fovDeg + 1.5);

    let back = eased;
    for (let step = 0; step < 8; step += 1) {
      back = camera.update({
        p0,
        p1,
        dt: 1 / 60,
        aspect: ASPECT,
        tick: 100 + step,
        timeScale: 1,
        phase: 'fighting',
        smoke: false,
      }).fov;
    }
    expect(back).toBeGreaterThan(LOCK_CAMERA.fovDeg + 1);
    expect(back).toBeLessThan(wide.fov - 1);

    const koCamera = createLockCamera();
    const far0 = pose(-16);
    const far1 = pose(16);
    koCamera.reset(far0, far1, ASPECT);
    const koWide = koCamera.update({
      p0: far0,
      p1: far1,
      dt: 0,
      aspect: ASPECT,
      tick: 1,
      timeScale: 1,
      phase: 'fighting',
      smoke: false,
    }).fov;
    koCamera.consumeEvents(
      [{ type: 'ko', tick: 4, round: 1, winner: 0, loser: 1, position: { x: 16, y: 0, z: 0 } }],
      [far0, far1],
    );
    const koFrame = koCamera.update({
      p0: far0,
      p1: far1,
      dt: 1 / 60,
      aspect: ASPECT,
      tick: 4,
      timeScale: 0.3,
      phase: 'ko',
      smoke: false,
    }).fov;
    expect(koFrame).toBeLessThan(koWide - 0.2);
    expect(koFrame).toBeGreaterThan(LOCK_CAMERA.fovDeg + (koWide - LOCK_CAMERA.fovDeg) * 0.7);
  });

  it('最短角插值繞過 ±π，不穿過 0', () => {
    const mid = lerpYaw(Math.PI - 0.2, -Math.PI + 0.2, 0.5);
    expect(Math.abs(mid)).toBeGreaterThan(2.5);
  });
});

/** 行動橫屏（844×390、915×412）、16:9、平板 4:3、正方形、平板直向與手機直向。 */
const DEVICE_ASPECTS = [844 / 390, 915 / 412, 2.17, 16 / 9, 4 / 3, 1, 0.75, 390 / 844, 0.46];
const SEPARATIONS = [1.5, 6, 12, 20];

describe('寬／窄螢幕鏡頭比例適配', () => {
  it('maxFovForAspect：橫屏維持桌機上限，直屏隨比例漸增且不超過 100°', () => {
    for (const aspect of [1, 4 / 3, 16 / 9, 2.17, 3]) expect(maxFovForAspect(aspect)).toBe(LOCK_CAMERA.maxFovDeg);
    expect(maxFovForAspect(Number.NaN)).toBe(LOCK_CAMERA.maxFovDeg);
    // aspect = 1 兩側連續。
    expect(maxFovForAspect(0.999)).toBeCloseTo(LOCK_CAMERA.maxFovDeg, 0);
    let previous = maxFovForAspect(1);
    for (let aspect = 0.95; aspect >= 0.2; aspect -= 0.05) {
      const fov = maxFovForAspect(aspect);
      expect(fov).toBeGreaterThanOrEqual(previous);
      expect(fov).toBeLessThanOrEqual(LOCK_CAMERA.portraitMaxFovDeg);
      previous = fov;
    }
    expect(LOCK_CAMERA.portraitMaxFovDeg).toBeLessThanOrEqual(100);
    expect(maxFovForAspect(0.75)).toBeGreaterThan(70);
    expect(maxFovForAspect(0.1)).toBe(LOCK_CAMERA.portraitMaxFovDeg);
    // 直屏保持與 aspect = 1 相同的水平視野。
    const tanH = Math.tan((maxFovForAspect(0.75) * Math.PI) / 360) * 0.75;
    expect(tanH).toBeCloseTo(Math.tan((LOCK_CAMERA.maxFovDeg * Math.PI) / 360), 6);
  });

  it('各種比例 × 間距：雙方腳底與頭頂都在畫面內，鏡頭留在淨空範圍', () => {
    for (const aspect of DEVICE_ASPECTS) {
      for (const separation of SEPARATIONS) {
        const p0 = { x: -separation / 2, y: 0, z: 0 };
        const p1 = { x: separation / 2, y: 0, z: 0 };
        const framing = solveGameplayFraming({ p0, p1, previousSide: null, aspect });
        expectClearance(framing.position);
        expect(framing.fov).toBeGreaterThanOrEqual(LOCK_CAMERA.fovDeg);
        expect(framing.fov).toBeLessThanOrEqual(maxFovForAspect(aspect));
        for (const fighter of [p0, p1]) {
          for (const height of [0, LOCK_CAMERA.headHeight]) {
            const ndc = project(framing.position, framing.lookAt, { ...fighter, y: fighter.y + height }, aspect, framing.fov);
            expect(inside(ndc), `aspect ${aspect.toFixed(2)} 間距 ${separation} 高度 ${height}`).toBe(true);
          }
        }
      }
    }
  });

  it('斜向站位與跳躍中（一方離地 2.2m）仍完整入鏡', () => {
    for (const aspect of DEVICE_ASPECTS) {
      for (const separation of SEPARATIONS) {
        const half = separation / 2;
        const p0 = { x: -half * Math.SQRT1_2, y: 0, z: half * Math.SQRT1_2 };
        const p1 = { x: half * Math.SQRT1_2, y: 2.2, z: -half * Math.SQRT1_2 };
        const framing = solveGameplayFraming({ p0, p1, previousSide: null, aspect });
        expectClearance(framing.position);
        for (const fighter of [p0, p1]) {
          for (const height of [0, LOCK_CAMERA.headHeight]) {
            const ndc = project(framing.position, framing.lookAt, { ...fighter, y: fighter.y + height }, aspect, framing.fov);
            expect(inside(ndc), `aspect ${aspect.toFixed(2)} 間距 ${separation} 高度 ${height}`).toBe(true);
          }
        }
      }
    }
  });

  it('超寬橫屏（約 2.1:1）近身時垂直方向留有邊距，角色大小與 16:9 相同', () => {
    const p0 = { x: -0.75, y: 0, z: 0 };
    const p1 = { x: 0.75, y: 0, z: 0 };
    const wide = solveGameplayFraming({ p0, p1, previousSide: null, aspect: 844 / 390 });
    const desktop = solveGameplayFraming({ p0, p1, previousSide: null, aspect: 16 / 9 });
    // 垂直視野固定：超寬只多出左右空間，不改變距離、仰角與視野。
    expect(wide.distance).toBeCloseTo(desktop.distance, 9);
    expect(wide.pitch).toBeCloseTo(desktop.pitch, 9);
    expect(wide.fov).toBe(LOCK_CAMERA.fovDeg);
    const feet = project(wide.position, wide.lookAt, p0, 844 / 390, wide.fov);
    const head = project(wide.position, wide.lookAt, { ...p0, y: LOCK_CAMERA.headHeight }, 844 / 390, wide.fov);
    expect(feet.y).toBeGreaterThan(-0.8);
    expect(head.y).toBeLessThan(0.8);
    expect(Math.abs(head.y - feet.y) / 2).toBeGreaterThan(0.3);
  });

  it('直屏遠距離：視野放大到桌機上限以上，鎖定鏡頭實際輸出也讓雙方入鏡', () => {
    const aspect = 390 / 844;
    const p0 = pose(-6);
    const p1 = pose(6);
    const camera = createLockCamera();
    camera.reset(p0, p1, aspect);
    const view = camera.update({ p0, p1, dt: 1 / 60, aspect, tick: 1, timeScale: 1, phase: 'fighting', smoke: false });
    expect(view.fov).toBeGreaterThan(LOCK_CAMERA.maxFovDeg);
    expect(view.fov).toBeLessThanOrEqual(LOCK_CAMERA.portraitMaxFovDeg);
    expectClearance(view.position);
    for (const x of [-6, 6]) {
      for (const y of [0, LOCK_CAMERA.headHeight]) {
        expect(inside(project(view.position, view.lookAt, { x, y, z: 0 }, aspect, view.fov))).toBe(true);
      }
    }
    // 同樣的站位在橫屏不需要超過桌機上限。
    const landscape = createLockCamera();
    landscape.reset(p0, p1, ASPECT);
    const wide = landscape.update({ p0, p1, dt: 1 / 60, aspect: ASPECT, tick: 1, timeScale: 1, phase: 'fighting', smoke: false });
    expect(wide.fov).toBeLessThanOrEqual(LOCK_CAMERA.maxFovDeg);
  });
});

/** 以觸控安全構圖（投影偏移）把世界點投到畫布 CSS px。 */
function projectTouch(
  framing: { position: CameraPoint; lookAt: CameraPoint; fov: number },
  point: CameraPoint,
  width: number,
  height: number,
): { x: number; y: number } {
  const insets = touchFramingInsets(width, height);
  const projection = framingProjection(width, height, insets);
  const camera = new PerspectiveCamera(framing.fov, width / height, 0.1, 80);
  camera.position.set(framing.position.x, framing.position.y, framing.position.z);
  camera.lookAt(framing.lookAt.x, framing.lookAt.y, framing.lookAt.z);
  camera.setViewOffset(width, height, projection.offsetX, projection.offsetY, width, height);
  camera.updateMatrixWorld(true);
  const ndc = new Vector3(point.x, point.y, point.z).project(camera);
  return { x: ((ndc.x + 1) / 2) * width, y: ((1 - ndc.y) / 2) * height };
}

describe('觸控安全構圖（低高度橫屏、9 鍵叢集不遮右側對手）', () => {
  it('只在橫屏且高度 ≤ 500 時啟用；直向、平板、桌機回傳 null', () => {
    expect(touchFramingInsets(844, 390)).not.toBeNull();
    expect(touchFramingInsets(780, 320)).not.toBeNull();
    expect(touchFramingInsets(915, 412)).not.toBeNull();
    expect(touchFramingInsets(390, 844)).toBeNull();
    expect(touchFramingInsets(1024, 768)).toBeNull();
    expect(touchFramingInsets(1366, 768)).toBeNull();
    expect(touchFramingInsets(Number.NaN, 390)).toBeNull();
    const insets = touchFramingInsets(844, 390)!;
    expect(insets.right).toBeCloseTo(TOUCH_FRAMING.padReservePx / 844, 6);
    expect(insets.left).toBeCloseTo(TOUCH_FRAMING.stickReservePx / 844, 6);
    expect(insets.right).toBeGreaterThan(insets.left);
  });

  it('framingProjection：null 時與原構圖相同；有 inset 時收窄取景寬並把中心移到安全區中心', () => {
    expect(framingProjection(1366, 768, null)).toEqual({ framingAspect: 1366 / 768, offsetX: 0, offsetY: 0 });
    const projection = framingProjection(844, 390, { left: 0.2, right: 0.25, top: 0, bottom: 0 });
    expect(projection.framingAspect).toBeCloseTo((844 * 0.55) / 390, 6);
    // 右側保留較寬 → 視窗右移 → 畫面內容左移。
    expect(projection.offsetX).toBeCloseTo((844 * 0.05) / 2, 6);
    expect(projection.offsetY).toBe(0);
    const extreme = framingProjection(400, 300, { left: 0.9, right: 0.9, top: 0, bottom: 0 });
    expect(extreme.framingAspect).toBeGreaterThan(0);
  });

  for (const [width, height] of [
    [844, 390],
    [780, 320],
  ] as const) {
    it(`${width}×${height} 開局：右側對手胸口與身體右緣都在 9 鍵叢集左緣以左（含 iPhone 右安全區 47px）`, () => {
      const p0 = { x: -3.5, y: 0, z: 0 };
      const p1 = { x: 3.5, y: 0, z: 0 };
      const projection = framingProjection(width, height, touchFramingInsets(width, height));
      const framing = solveGameplayFraming({ p0, p1, previousSide: null, aspect: projection.framingAspect });
      const padLeft = width - 47 - 180;
      const chest = projectTouch(framing, { x: p1.x, y: 1.15, z: p1.z }, width, height);
      const shoulder = projectTouch(framing, { x: p1.x + 0.35, y: 1.15, z: p1.z }, width, height);
      expect(chest.x).toBeLessThan(padLeft);
      expect(shoulder.x).toBeLessThan(padLeft);
      // 左側角色也在搖桿區以右、雙方都在畫面內。
      const left = projectTouch(framing, { x: p0.x, y: 1.15, z: p0.z }, width, height);
      expect(left.x).toBeGreaterThan(47 + 100);
      expect(chest.y).toBeGreaterThan(0);
      expect(chest.y).toBeLessThan(height);

      // 對照：未套觸控構圖時，右側對手胸口落在叢集範圍內（原問題重現）。
      const desktop = solveGameplayFraming({ p0, p1, previousSide: null, aspect: width / height });
      const before = project(desktop.position, desktop.lookAt, { x: p1.x, y: 1.15, z: p1.z }, width / height, desktop.fov);
      expect(((before.x + 1) / 2) * width).toBeGreaterThan(padLeft);
    });
  }

  it('不變量：觸控構圖開／關的鏡頭都在 CAMERA_CLEARANCE 內，開局 inputYaw 差 < 1e-6', () => {
    const width = 844;
    const height = 390;
    const touchAspect = framingProjection(width, height, touchFramingInsets(width, height)).framingAspect;
    const spawnOff = solveGameplayFraming({ p0: { x: -3.5, y: 0, z: 0 }, p1: { x: 3.5, y: 0, z: 0 }, previousSide: null, aspect: width / height });
    const spawnOn = solveGameplayFraming({ p0: { x: -3.5, y: 0, z: 0 }, p1: { x: 3.5, y: 0, z: 0 }, previousSide: null, aspect: touchAspect });
    expect(Math.abs(angleDiff(spawnOff.inputYaw, spawnOn.inputYaw))).toBeLessThan(1e-6);

    const lockOff = createLockCamera();
    const lockOn = createLockCamera();
    const a = { x: -3.5, y: 0, z: 0, yaw: Math.PI / 2 };
    const b = { x: 3.5, y: 0, z: 0, yaw: -Math.PI / 2 };
    lockOff.reset(a, b, width / height);
    lockOn.reset(a, b, touchAspect);
    expect(Math.abs(angleDiff(lockOff.inputYaw, lockOn.inputYaw))).toBeLessThan(1e-6);

    for (let i = 0; i < 240; i += 1) {
      const angle = i * 0.37;
      const radius = (i % 12) + 0.5;
      const sep = 1 + (i % 9) * 1.4;
      const mid = { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
      const p0 = { x: mid.x - sep / 2, y: (i % 5) * 0.4, z: mid.z };
      const p1 = { x: mid.x + sep / 2, y: 0, z: mid.z + (i % 3) - 1 };
      for (const aspect of [touchAspect, framingProjection(780, 320, touchFramingInsets(780, 320)).framingAspect]) {
        const framing = solveGameplayFraming({ p0, p1, previousSide: null, aspect });
        expect(Math.hypot(framing.position.x, framing.position.z)).toBeLessThanOrEqual(CAMERA_CLEARANCE.orbitMaxRadius + 1e-6);
        expect(framing.position.y).toBeGreaterThanOrEqual(CAMERA_CLEARANCE.minHeight);
        expect(framing.position.y).toBeLessThanOrEqual(CAMERA_CLEARANCE.maxHeight);
        expect(Number.isFinite(framing.fov)).toBe(true);
      }
      const frame = lockOn.update({
        p0: { ...p0, yaw: 0 },
        p1: { ...p1, yaw: 0 },
        dt: 1 / 60,
        aspect: touchAspect,
        tick: i,
        timeScale: 1,
        phase: 'fighting',
        smoke: i % 7 === 0,
      });
      expect(Math.hypot(frame.position.x, frame.position.z)).toBeLessThanOrEqual(CAMERA_CLEARANCE.orbitMaxRadius + 1e-6);
      expect(frame.position.y).toBeGreaterThanOrEqual(CAMERA_CLEARANCE.minHeight);
      expect(frame.position.y).toBeLessThanOrEqual(CAMERA_CLEARANCE.maxHeight);
    }
  });
});
