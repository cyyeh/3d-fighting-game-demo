import { describe, expect, it } from 'vitest';
import { BufferGeometry, InstancedMesh, PerspectiveCamera, Vector3 } from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  SHOWROOM_CAMERA,
  createShowroomView,
  disposeRoomEnvironment,
  showroomPoseDuration,
  showroomSlotTransform,
  stepShowroomClock,
} from '../../src/render/showroom';
import type { GameRenderer } from '../../src/game/contracts';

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
