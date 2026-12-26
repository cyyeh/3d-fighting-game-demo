import {
  CylinderGeometry,
  Group,
  Mesh,
  RingGeometry,
  type Material,
} from 'three';
import { ARENA_GEOMETRY } from '../../types/stage';
import { setStageRole } from './geometry';
import type { ResourceTracker } from './resources';

export interface ArenaSurfaceOptions {
  /** 地板圓盤半徑（須 ≥ 12.8m；室內常設 21m，工地樓板設 19.5m）。 */
  outerRadius: number;
  floorMaterial: Material;
  boundaryMaterial: Material;
  /** 地板貼圖平鋪單位（公尺／重複）。 */
  floorTileMeters?: number;
  /** 邊界標示沿圓周重複次數。 */
  boundaryRepeats?: number;
  /** 地板厚度（須 ≤ 0.5m，使 r ≤ 12.8 頂點 y ∈ [-0.5, 0.001]）。 */
  slabThickness?: number;
  tracker: ResourceTracker;
}

/**
 * 建立共用戰鬥地板（y = 0 平坦頂面、r ≤ 12.8 頂點 y ∈ [-0.5, 0.001]）
 * 與 12–12.8m 邊界標示環（所有頂點 y ≤ 0.05、r ≤ 12.8）。
 */
export function createArenaFloorAndBoundary(opts: ArenaSurfaceOptions): {
  group: Group;
  floorMesh: Mesh;
  boundaryMesh: Mesh;
} {
  const thickness = Math.min(0.45, Math.max(0.1, opts.slabThickness ?? 0.36));
  const tileMeters = opts.floorTileMeters ?? 2.4;
  const repeats = opts.boundaryRepeats ?? 32;

  const group = new Group();
  group.name = 'arena_floor_and_boundary';

  // 地板圓盤：頂面精準於 y = 0，底面於 y = -thickness
  const floorGeo = new CylinderGeometry(opts.outerRadius, opts.outerRadius, thickness, 96, 1, false);
  floorGeo.translate(0, -thickness / 2, 0);

  // 為頂面與底面覆寫平面世界比例 UV，避免圓盤中心產生放射狀拉伸
  const pos = floorGeo.attributes.position;
  const norm = floorGeo.attributes.normal;
  const uv = floorGeo.attributes.uv;
  if (pos && norm && uv) {
    for (let i = 0; i < pos.count; i++) {
      if (Math.abs(norm.getY(i)) > 0.5) {
        uv.setXY(i, pos.getX(i) / tileMeters, pos.getZ(i) / tileMeters);
      }
    }
    uv.needsUpdate = true;
  }
  opts.tracker.track(floorGeo);

  const floorMesh = new Mesh(floorGeo, opts.floorMaterial);
  floorMesh.name = 'arena_combat_floor';
  floorMesh.receiveShadow = true;
  floorMesh.castShadow = false;
  setStageRole(floorMesh, 'floor');
  group.add(floorMesh);

  // 12–12.8m 邊界標示環（頂點嚴格位於 r ∈ [12.0, 12.8]、y = 0.004 ≤ 0.05）
  const thetaSegments = 96;
  const phiSegments = 1;
  const ringGeo = new RingGeometry(
    ARENA_GEOMETRY.combatRadius,
    ARENA_GEOMETRY.decorationMinRadius,
    thetaSegments,
    phiSegments,
  );
  ringGeo.rotateX(-Math.PI / 2);
  ringGeo.translate(0, 0.004, 0);

  // 改寫極座標無縫 UV（u 沿圓周重複、v 沿徑向 0→1），讓斜紋與界線沿戰鬥圓完美環繞
  const ringUv = ringGeo.attributes.uv;
  if (ringUv) {
    let vertIdx = 0;
    for (let j = 0; j <= phiSegments; j++) {
      const v = j / phiSegments;
      for (let i = 0; i <= thetaSegments; i++) {
        const u = (i / thetaSegments) * repeats;
        ringUv.setXY(vertIdx, u, v);
        vertIdx++;
      }
    }
    ringUv.needsUpdate = true;
  }
  opts.tracker.track(ringGeo);

  const boundaryMesh = new Mesh(ringGeo, opts.boundaryMaterial);
  boundaryMesh.name = 'arena_boundary_marker';
  boundaryMesh.receiveShadow = true;
  boundaryMesh.castShadow = false;
  setStageRole(boundaryMesh, 'boundaryMarker');
  group.add(boundaryMesh);

  return { group, floorMesh, boundaryMesh };
}
