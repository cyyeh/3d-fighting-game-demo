import { describe, expect, it } from 'vitest';
import { BufferGeometry, InstancedMesh, PerspectiveCamera, Vector3 } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  SHOWROOM_CAMERA,
  SHOWROOM_SUBJECT,
  createShowroomView,
  disposeRoomEnvironment,
  normalizeShowroomViewport,
  showroomPoseDuration,
  showroomSlotTransform,
  solveShowroomFraming,
  stepShowroomClock,
  type ShowroomFraming,
} from '../../src/render/showroom';
import type { GameRenderer, NormalizedRect } from '../../src/game/contracts';

function project(x: number, y: number, z: number): Vector3 {
  const camera = new PerspectiveCamera(SHOWROOM_CAMERA.fov, 16 / 9, 0.1, 40);
  camera.position.set(SHOWROOM_CAMERA.position.x, SHOWROOM_CAMERA.position.y, SHOWROOM_CAMERA.position.z);
  camera.lookAt(SHOWROOM_CAMERA.lookAt.x, SHOWROOM_CAMERA.lookAt.y, SHOWROOM_CAMERA.lookAt.z);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return new Vector3(x, y, z).project(camera);
}

describe('選角展示台', () => {
  it('單人置中、雙人左右分站，腳與頭都在鏡頭內，且面向鏡頭（+Z）', () => {
    const solo = showroomSlotTransform(0, true);
    expect(solo).toEqual({ x: 0, y: 0, z: 0, yaw: 0 });
    const left = showroomSlotTransform(0, false);
    const right = showroomSlotTransform(1, false);
    expect(left.x).toBeLessThan(0);
    expect(right.x).toBeGreaterThan(0);
    expect(left.yaw).toBeGreaterThan(0);
    expect(right.yaw).toBeLessThan(0);
    expect(Math.abs(left.x)).toBeLessThan(0.85);
    expect(Math.abs(right.x)).toBeLessThan(0.85);
    for (const place of [solo, left, right]) {
      const feet = project(place.x, 0.02, place.z);
      const head = project(place.x, 1.75, place.z);
      const feetFromBottom = (feet.y + 1) / 2;
      const headFromBottom = (head.y + 1) / 2;
      expect(Math.abs(feet.x)).toBeLessThanOrEqual(0.56);
      expect(Math.abs(head.x)).toBeLessThanOrEqual(0.56);
      expect(feetFromBottom).toBeGreaterThanOrEqual(0.2);
      expect(headFromBottom).toBeLessThanOrEqual(0.84);
      expect(head.y).toBeGreaterThan(feet.y);
      expect(feet.z).toBeLessThan(1);
    }
  });

  it('招式時長對齊 MOVE_TIMINGS，播完回到 idle', () => {
    expect(showroomPoseDuration('chef', 'light_1')).toBeCloseTo(18 / 60);
    expect(showroomPoseDuration('chef', 'idle')).toBe(0);
    expect(showroomPoseDuration('worker', 'victory')).toBeGreaterThan(1);
    const step = stepShowroomClock('heavy', 0.9, 1, 0.4);
    expect(step.pose).toBe('idle');
    expect(stepShowroomClock('idle', 1, 0, 0.5).pose).toBe('idle');
  });

  it('烘焙用的 RoomEnvironment 會釋放 InstancedMesh 的 instanceMatrix', () => {
    const room = new RoomEnvironment();
    let meshDisposes = 0;
    let matrixDisposes = 0;
    const geometries = new Set<BufferGeometry>();
    room.traverse((obj) => {
      if (!(obj instanceof InstancedMesh)) return;
      geometries.add(obj.geometry);
      obj.addEventListener('dispose', () => {
        meshDisposes += 1;
      });
      obj.instanceMatrix.addEventListener('dispose', () => {
        matrixDisposes += 1;
      });
    });
    let geometryDisposes = 0;
    for (const geometry of geometries) {
      geometry.addEventListener('dispose', () => {
        geometryDisposes += 1;
      });
    }
    expect(geometries.size).toBe(1);
    disposeRoomEnvironment(room);
    // WebGLObjects 聽的是物件 dispose，才會刪掉 instanceMatrix 的 GL buffer。
    expect(meshDisposes).toBe(1);
    expect(matrixDisposes).toBe(1);
    expect(geometryDisposes).toBe(1);
  });

  it('沒有 WebGL 時仍可建立與重複釋放', () => {
    const renderer = {
      renderer: { getContext: () => null, toneMappingExposure: 1, shadowMap: { enabled: true, type: 0 } },
      canvas: { style: {} },
      aspect: 16 / 9,
      setQuality() {},
      onResize: () => () => {},
      applyStage() {},
      render() {},
      clear() {},
      dispose() {},
    } as unknown as GameRenderer;
    const view = createShowroomView({ gameRenderer: renderer, quality: 'low' });
    view.update(1 / 60);
    view.render();
    view.dispose();
    view.dispose();
  });
});

/** 行動橫屏（844×390、915×412）、16:9、平板 4:3、正方形、平板直向與手機直向。 */
const DEVICE_ASPECTS = [844 / 390, 915 / 412, 2.17, 16 / 9, 4 / 3, 1, 0.75, 390 / 844, 0.46];
/** 角色外框：肩寬加手臂的半寬，以及腳底到頭頂。 */
const BODY_HALF_WIDTH = 0.45;
const BODY_HEIGHTS = [0, 1.8];
const FULL: NormalizedRect = { x: 0, y: 0, width: 1, height: 1 };
const VIEWPORTS: { name: string; rect: NormalizedRect }[] = [
  { name: '手機橫屏中央窄窗', rect: { x: 0.3, y: 0.14, width: 0.4, height: 0.56 } },
  { name: '偏右的直立窗', rect: { x: 0.52, y: 0.2, width: 0.44, height: 0.7 } },
  { name: '平板直向上半部', rect: { x: 0.05, y: 0.1, width: 0.9, height: 0.45 } },
  { name: '左上角小窗', rect: { x: 0.04, y: 0.06, width: 0.36, height: 0.4 } },
];

function cameraFor(framing: ShowroomFraming, aspect: number): PerspectiveCamera {
  const camera = new PerspectiveCamera(framing.fov, aspect, 0.1, 40);
  camera.position.set(framing.position.x, framing.position.y, framing.position.z);
  camera.lookAt(framing.lookAt.x, framing.lookAt.y, framing.lookAt.z);
  const offset = framing.viewOffset;
  if (offset) camera.setViewOffset(offset.fullWidth, offset.fullHeight, offset.x, offset.y, offset.width, offset.height);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);
  return camera;
}

/** 世界座標 → 畫布比例座標（原點左上，與 NormalizedRect 相同）。 */
function toCanvas(camera: PerspectiveCamera, x: number, y: number, z: number): { u: number; v: number; depth: number } {
  const ndc = new Vector3(x, y, z).project(camera);
  return { u: (ndc.x + 1) / 2, v: (1 - ndc.y) / 2, depth: ndc.z };
}

function bodyCorners(solo: boolean): { x: number; y: number; z: number }[] {
  const slots = solo ? [showroomSlotTransform(0, true)] : [showroomSlotTransform(0, false), showroomSlotTransform(1, false)];
  return slots.flatMap((slot) =>
    BODY_HEIGHTS.flatMap((height) => [
      { x: slot.x - BODY_HALF_WIDTH, y: slot.y + height, z: slot.z },
      { x: slot.x + BODY_HALF_WIDTH, y: slot.y + height, z: slot.z },
    ]),
  );
}

function expectInside(point: { u: number; v: number; depth: number }, rect: NormalizedRect, label: string): void {
  const eps = 1e-6;
  expect(point.depth, label).toBeLessThan(1);
  expect(point.u, label).toBeGreaterThanOrEqual(rect.x - eps);
  expect(point.u, label).toBeLessThanOrEqual(rect.x + rect.width + eps);
  expect(point.v, label).toBeGreaterThanOrEqual(rect.y - eps);
  expect(point.v, label).toBeLessThanOrEqual(rect.y + rect.height + eps);
}

describe('展示台比例適配（solveShowroomFraming）', () => {
  it('沒有可見區時，桌機 16:9 與 4:3 的構圖與 SHOWROOM_CAMERA 完全相同', () => {
    for (const aspect of [16 / 9, 4 / 3, 2.17]) {
      for (const solo of [true, false]) {
        expect(solveShowroomFraming({ aspect, solo, viewport: null })).toEqual({
          fov: SHOWROOM_CAMERA.fov,
          position: SHOWROOM_CAMERA.position,
          lookAt: SHOWROOM_CAMERA.lookAt,
          viewOffset: null,
        });
      }
    }
  });

  it('沒有可見區：任何比例下單／雙人角色外框都在畫布內（窄螢幕放大視野）', () => {
    for (const aspect of DEVICE_ASPECTS) {
      for (const solo of [true, false]) {
        const framing = solveShowroomFraming({ aspect, solo, viewport: null });
        expect(framing.viewOffset).toBeNull();
        expect(framing.fov).toBeGreaterThanOrEqual(SHOWROOM_CAMERA.fov);
        const camera = cameraFor(framing, aspect);
        for (const corner of bodyCorners(solo)) {
          expectInside(toCanvas(camera, corner.x, corner.y, corner.z), FULL, `aspect ${aspect.toFixed(2)} solo=${solo}`);
        }
      }
    }
    // 手機直向雙人必須比桌機構圖更廣，否則左右會被裁掉。
    expect(solveShowroomFraming({ aspect: 0.46, solo: false, viewport: null }).fov).toBeGreaterThan(SHOWROOM_CAMERA.fov + 10);
  });

  it('有可見區：各種比例 × 單／雙人 × 窄矩形，角色外框完整落在可見區內', () => {
    for (const aspect of DEVICE_ASPECTS) {
      for (const solo of [true, false]) {
        for (const { name, rect } of VIEWPORTS) {
          const framing = solveShowroomFraming({ aspect, solo, viewport: rect });
          const camera = cameraFor(framing, aspect);
          const label = `aspect ${aspect.toFixed(2)} solo=${solo} ${name}`;
          for (const corner of bodyCorners(solo)) {
            expectInside(toCanvas(camera, corner.x, corner.y, corner.z), rect, label);
          }
          expect(framing.fov, label).toBeGreaterThanOrEqual(SHOWROOM_SUBJECT.minFov);
          expect(framing.fov, label).toBeLessThanOrEqual(SHOWROOM_SUBJECT.maxFov);
        }
      }
    }
  });

  it('取景中心對齊可見區中心，角色不會被側邊面板遮住', () => {
    for (const aspect of [844 / 390, 16 / 9, 0.75]) {
      for (const { rect } of VIEWPORTS) {
        const framing = solveShowroomFraming({ aspect, solo: true, viewport: rect });
        const camera = cameraFor(framing, aspect);
        const center = toCanvas(camera, framing.lookAt.x, framing.lookAt.y, framing.lookAt.z);
        expect(center.u).toBeCloseTo(rect.x + rect.width / 2, 6);
        expect(center.v).toBeCloseTo(rect.y + rect.height / 2, 6);
        // 腳底在下、頭頂在上，且左右對稱。
        const feet = toCanvas(camera, 0, 0, 0);
        const head = toCanvas(camera, 0, 1.8, 0);
        expect(feet.v).toBeGreaterThan(head.v);
        expect(feet.u).toBeCloseTo(center.u, 6);
      }
    }
  });

  it('可見區足夠大時角色放大填滿，佔可見區高度至少六成', () => {
    const aspect = 844 / 390;
    const rect = { x: 0.3, y: 0.1, width: 0.4, height: 0.7 };
    const camera = cameraFor(solveShowroomFraming({ aspect, solo: true, viewport: rect }), aspect);
    const feet = toCanvas(camera, 0, 0, 0);
    const head = toCanvas(camera, 0, 1.75, 0);
    expect((feet.v - head.v) / rect.height).toBeGreaterThan(0.6);
  });

  it('雙人需要比單人更寬的取景；單人不會比雙人更廣', () => {
    for (const aspect of DEVICE_ASPECTS) {
      for (const viewport of [null, ...VIEWPORTS.map((entry) => entry.rect)]) {
        const solo = solveShowroomFraming({ aspect, solo: true, viewport });
        const duo = solveShowroomFraming({ aspect, solo: false, viewport });
        expect(duo.fov).toBeGreaterThanOrEqual(solo.fov);
      }
    }
  });

  it('可見區超出畫布時夾回；無效或過小的矩形退回全畫布取景', () => {
    const clamped = normalizeShowroomViewport({ x: -0.2, y: 0.5, width: 0.6, height: 0.9 });
    expect(clamped?.x).toBe(0);
    expect(clamped?.y).toBe(0.5);
    expect(clamped?.width).toBeCloseTo(0.4, 12);
    expect(clamped?.height).toBeCloseTo(0.5, 12);
    expect(normalizeShowroomViewport(null)).toBeNull();
    for (const invalid of [
      { x: 0.2, y: 0.2, width: 0, height: 0.5 },
      { x: 0.2, y: 0.2, width: 0.5, height: 0.01 },
      { x: Number.NaN, y: 0, width: 1, height: 1 },
      { x: 1.2, y: 0, width: 0.5, height: 1 },
    ]) {
      expect(normalizeShowroomViewport(invalid)).toBeNull();
      expect(solveShowroomFraming({ aspect: 16 / 9, solo: true, viewport: invalid })).toEqual(
        solveShowroomFraming({ aspect: 16 / 9, solo: true, viewport: null }),
      );
    }
    const odd = solveShowroomFraming({ aspect: Number.NaN, solo: false, viewport: null });
    expect(Number.isFinite(odd.fov)).toBe(true);
  });
});

describe('展示台視圖：可見區與行動陰影', () => {
  function fakeRenderer(aspect: number, mobile: boolean) {
    const rendered: PerspectiveCamera[] = [];
    const gameRenderer = {
      renderer: { getContext: () => null, toneMappingExposure: 1, shadowMap: { enabled: true, type: 0 } },
      canvas: { style: {} },
      aspect,
      mobile,
      contextLost: false,
      onContextChange: () => () => {},
      setQuality() {},
      onResize: () => () => {},
      applyStage() {},
      render(_scene: unknown, camera: PerspectiveCamera) {
        rendered.push(camera);
      },
      clear() {},
      dispose() {},
    };
    return { gameRenderer: gameRenderer as unknown as GameRenderer, rendered, raw: gameRenderer };
  }

  it('setViewport 後鏡頭光軸平移到可見區中心；傳 null 回到全畫布構圖', () => {
    const aspect = 844 / 390;
    const { gameRenderer, rendered } = fakeRenderer(aspect, true);
    const view = createShowroomView({ gameRenderer, quality: 'low' });
    view.update(1 / 60);
    view.render();
    const camera = rendered.at(-1)!;
    expect(camera.fov).toBe(SHOWROOM_CAMERA.fov);
    expect(camera.aspect).toBeCloseTo(aspect, 9);
    expect(camera.view?.enabled ?? false).toBe(false);

    const rect = { x: 0.3, y: 0.14, width: 0.4, height: 0.56 };
    view.setViewport(rect);
    view.update(1 / 60);
    view.render();
    const expected = solveShowroomFraming({ aspect, solo: true, viewport: rect });
    expect(camera.fov).toBeCloseTo(expected.fov, 9);
    expect(camera.view?.enabled).toBe(true);
    expect(camera.aspect).toBeCloseTo(aspect, 9);
    camera.updateMatrixWorld(true);
    const center = toCanvas(camera, expected.lookAt.x, expected.lookAt.y, expected.lookAt.z);
    expect(center.u).toBeCloseTo(0.5, 6);
    expect(center.v).toBeCloseTo(rect.y + rect.height / 2, 6);
    for (const corner of bodyCorners(true)) expectInside(toCanvas(camera, corner.x, corner.y, corner.z), rect, 'view');

    view.setViewport(null);
    view.render();
    expect(camera.view?.enabled ?? false).toBe(false);
    expect(camera.fov).toBe(SHOWROOM_CAMERA.fov);
    expect(camera.position.y).toBeCloseTo(SHOWROOM_CAMERA.position.y, 9);
    view.dispose();
    view.setViewport(rect);
  });

  it('畫布比例改變（旋轉裝置）時下一幀直接對齊新構圖', () => {
    const { gameRenderer, rendered, raw } = fakeRenderer(844 / 390, true);
    const view = createShowroomView({ gameRenderer, quality: 'low' });
    view.render();
    const camera = rendered.at(-1)!;
    raw.aspect = 390 / 844;
    view.render();
    expect(camera.aspect).toBeCloseTo(390 / 844, 9);
    expect(camera.fov).toBeCloseTo(solveShowroomFraming({ aspect: 390 / 844, solo: true, viewport: null }).fov, 9);
    view.dispose();
  });
});
