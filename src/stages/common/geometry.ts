import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CylinderGeometry,
  Euler,
  Matrix4,
  Quaternion,
  Vector3,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { STAGE_ROLE_USERDATA_KEY, type StageRole } from '../types';
import type { ResourceTracker } from './resources';

export function setStageRole<T extends Object3D>(obj: T, role: StageRole): T {
  obj.userData[STAGE_ROLE_USERDATA_KEY] = role;
  return obj;
}

/**
 * 依三軸尺寸等比例縮放 BoxGeometry 的 UV，避免不同比例方盒造成貼圖拉伸。
 */
export function createScaledBox(w: number, h: number, d: number, tileMeters = 2): BoxGeometry {
  const geo = new BoxGeometry(w, h, d);
  const uv = geo.attributes.uv;
  const normal = geo.attributes.normal;
  if (uv && normal) {
    for (let i = 0; i < uv.count; i++) {
      const nx = Math.abs(normal.getX(i));
      const ny = Math.abs(normal.getY(i));
      let uScale = w;
      let vScale = h;
      if (nx > 0.5) {
        uScale = d;
        vScale = h;
      } else if (ny > 0.5) {
        uScale = w;
        vScale = d;
      }
      uv.setXY(i, (uv.getX(i) * uScale) / tileMeters, (uv.getY(i) * vScale) / tileMeters);
    }
    uv.needsUpdate = true;
  }
  return geo;
}

/**
 * 依圓周與高度縮放 CylinderGeometry 的 UV。
 */
export function createScaledCylinder(
  radiusTop: number,
  radiusBottom: number,
  height: number,
  radialSegments = 16,
  tileMeters = 2,
  openEnded = false,
): CylinderGeometry {
  const geo = new CylinderGeometry(radiusTop, radiusBottom, height, radialSegments, 1, openEnded);
  const uv = geo.attributes.uv;
  if (uv) {
    const circum = Math.PI * (radiusTop + radiusBottom);
    const uScale = Math.max(0.25, circum / tileMeters);
    const vScale = Math.max(0.25, height / tileMeters);
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * uScale, uv.getY(i) * vScale);
    }
    uv.needsUpdate = true;
  }
  return geo;
}

const _mat4 = new Matrix4();
const _pos = new Vector3();
const _quat = new Quaternion();
const _euler = new Euler();
const _scale = new Vector3(1, 1, 1);

/** 將位置與歐拉角旋轉直接烘焙進幾何頂點（供靜態合併使用）。 */
export function transformGeo<T extends BufferGeometry>(
  geo: T,
  x: number,
  y: number,
  z: number,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = 1,
  sz = 1,
): T {
  _pos.set(x, y, z);
  _euler.set(rx, ry, rz, 'XYZ');
  _quat.setFromEuler(_euler);
  _scale.set(sx, sy, sz);
  _mat4.compose(_pos, _quat, _scale);
  geo.applyMatrix4(_mat4);
  return geo;
}

/** 建立工字鋼（沿 X 軸延伸，高度沿 Y 軸，翼板寬度沿 Z 軸）的三段幾何。 */
export function createIBeamParts(
  length: number,
  height: number,
  flangeWidth: number,
  webThick = 0.05,
  flangeThick = 0.06,
  tileMeters = 2,
): BufferGeometry[] {
  const webH = Math.max(0.04, height - flangeThick * 2);
  const topFlange = transformGeo(
    createScaledBox(length, flangeThick, flangeWidth, tileMeters),
    0,
    (height - flangeThick) / 2,
    0,
  );
  const bottomFlange = transformGeo(
    createScaledBox(length, flangeThick, flangeWidth, tileMeters),
    0,
    -(height - flangeThick) / 2,
    0,
  );
  const web = createScaledBox(length, webH, webThick, tileMeters);
  return [topFlange, bottomFlange, web];
}

/** 統一轉換為非索引幾何並補齊 position / normal / uv，確保 mergeGeometries 不會屬性不符。 */
export function normalizeForMerge(source: BufferGeometry): BufferGeometry {
  const geo = source.index ? source.toNonIndexed() : source.clone();
  const pos = geo.attributes.position;
  if (!pos) {
    geo.dispose();
    throw new Error('Geometry missing position attribute');
  }
  if (!geo.attributes.normal) {
    geo.computeVertexNormals();
  }
  if (!geo.attributes.uv) {
    const uvs = new Float32Array(pos.count * 2);
    geo.setAttribute('uv', new BufferAttribute(uvs, 2));
  }
  for (const attrName of Object.keys(geo.attributes)) {
    if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv') {
      geo.deleteAttribute(attrName);
    }
  }
  return geo;
}

/** 合併多個幾何、立即釋放所有輸入與暫存幾何，並將結果註冊至 ResourceTracker。 */
export function mergeAndDispose(geometries: BufferGeometry[], tracker: ResourceTracker): BufferGeometry {
  if (geometries.length === 0) {
    throw new Error('mergeAndDispose requires at least one geometry');
  }
  const normalized = geometries.map((g) => normalizeForMerge(g));
  for (const g of geometries) {
    g.dispose();
  }
  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) {
    g.dispose();
  }
  if (!merged) {
    throw new Error('mergeGeometries returned null');
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return tracker.track(merged);
}
