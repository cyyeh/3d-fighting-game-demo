/**
 * 場地遮擋扇區淡出。
 * 射線從鏡頭打到角色胸口，命中 userData.cameraOccluder 的扇區時把該扇區材質
 * opacity 降到 0.15、depthWrite 關掉；離開後還原進入時記下來的值。
 */

import { Mesh, Raycaster, Vector3, type Material, type Object3D } from 'three';
import { OCCLUDER_USERDATA_KEY } from '../types/stage';

const FADE_OPACITY = 0.15;
const CLEARANCE = 0.25;
/** 每秒不透明度變化量。1 → 0.15 約 0.3 秒。 */
const FADE_SPEED = 2.8;

interface SavedMaterial {
  opacity: number;
  depthWrite: boolean;
  transparent: boolean;
}

interface Sector {
  root: Object3D;
  meshes: Mesh[];
  opacity: number;
}

export interface OcclusionFader {
  update(
    origin: { x: number; y: number; z: number },
    targets: readonly { x: number; y: number; z: number }[],
    dt: number,
  ): void;
  restoreAll(): void;
  dispose(): void;
}

function materialsOf(mesh: Mesh): Material[] {
  return Array.isArray(mesh.material) ? mesh.material : [mesh.material];
}

function collectSectors(root: Object3D): Sector[] {
  const sectors: Sector[] = [];
  root.traverse((object) => {
    if (object.userData[OCCLUDER_USERDATA_KEY] !== true) return;
    const meshes: Mesh[] = [];
    object.traverse((child) => {
      if (child instanceof Mesh) meshes.push(child);
    });
    if (meshes.length > 0) sectors.push({ root: object, meshes, opacity: 1 });
  });
  return sectors;
}

export function createOcclusionFader(root: Object3D): OcclusionFader {
  const sectors = collectSectors(root);
  const saved = new Map<Material, SavedMaterial>();
  const faded = new Set<Object3D>();
  const raycaster = new Raycaster();
  const origin = new Vector3();
  const direction = new Vector3();
  let disposed = false;

  const remember = (material: Material): void => {
    if (saved.has(material)) return;
    saved.set(material, {
      opacity: material.opacity,
      depthWrite: material.depthWrite,
      transparent: material.transparent,
    });
  };

  const approach = (current: number, target: number, dt: number): number => {
    if (!(dt > 0)) return current;
    const step = FADE_SPEED * dt;
    if (Math.abs(target - current) <= step) return target;
    return current + Math.sign(target - current) * step;
  };

  const paint = (sector: Sector, value: number, blocked: boolean): void => {
    sector.opacity = value;
    const hidden = blocked || value < 0.98;
    for (const mesh of sector.meshes) {
      for (const material of materialsOf(mesh)) {
        remember(material);
        const previous = saved.get(material);
        if (!previous) continue;
        if (!hidden && Math.abs(value - previous.opacity) < 0.01) {
          material.opacity = previous.opacity;
          material.depthWrite = previous.depthWrite;
          material.transparent = previous.transparent;
          continue;
        }
        material.transparent = true;
        material.opacity = value;
        material.depthWrite = false;
      }
    }
  };

  const restoreSector = (sector: Sector): void => {
    paint(sector, sector.meshes[0] ? (saved.get(materialsOf(sector.meshes[0])[0]!)?.opacity ?? 1) : 1, false);
    sector.opacity = 1;
    faded.delete(sector.root);
  };

  return {
    update(originPoint, targets, dt) {
      if (disposed) return;
      root.updateMatrixWorld(true);
      const next = new Set<Object3D>();
      origin.set(originPoint.x, originPoint.y, originPoint.z);
      for (const target of targets) {
        direction.set(target.x - origin.x, target.y - origin.y, target.z - origin.z);
        const distance = direction.length();
        if (distance < 1e-3) continue;
        direction.multiplyScalar(1 / distance);
        raycaster.set(origin, direction);
        raycaster.far = Math.max(0, distance - CLEARANCE);
        for (const sector of sectors) {
          const hits = raycaster.intersectObjects(sector.meshes, false);
          const hit = hits[0];
          if (hit && hit.distance < distance - CLEARANCE) next.add(sector.root);
        }
      }
      for (const sector of sectors) {
        const blocked = next.has(sector.root);
        const mesh = sector.meshes[0];
        const first = mesh ? materialsOf(mesh)[0] : undefined;
        const previous = first ? saved.get(first) : undefined;
        const home = previous?.opacity ?? 1;
        if (blocked) {
          if (!faded.has(sector.root)) {
            faded.add(sector.root);
            for (const child of sector.meshes) for (const material of materialsOf(child)) remember(material);
          }
        }
        const target = blocked ? FADE_OPACITY : home;
        const nextOpacity = approach(sector.opacity, target, dt);
        paint(sector, nextOpacity, blocked);
        if (!blocked && Math.abs(nextOpacity - home) < 0.01) faded.delete(sector.root);
      }
    },
    restoreAll() {
      for (const sector of sectors) {
        if (faded.has(sector.root)) restoreSector(sector);
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      this.restoreAll();
      saved.clear();
      sectors.length = 0;
    },
  };
}

/** 測試用：射線是否在到達目標前命中遮擋物。 */
export function rayHitsBeforeTarget(hitDistance: number, targetDistance: number): boolean {
  return hitDistance < targetDistance - CLEARANCE;
}
