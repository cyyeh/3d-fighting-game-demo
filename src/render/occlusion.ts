/**
 * 場地遮擋扇區淡出。
 *
 * 射線從鏡頭打到角色胸口，命中 userData.cameraOccluder 的扇區時把該扇區材質不透明度乘到 0.15、
 * depthWrite 關掉；完全還原後切回建立時的 transparent／depthWrite／opacity。
 *
 * 效能規則：
 * - 扇區常態不透明（走 opaque pass、Early-Z）。只在「開始淡出」與「完全還原」兩個轉換幀切 transparent，
 *   且只在 transparent 真的改變時設一次 material.needsUpdate。
 * - three 0.188 的 program 快取鍵含 transparent（WebGLPrograms `opaque`），但每個材質會把取得過的
 *   program 全留在 materialProperties.programs（WebGLRenderer.getProgram），直到材質 dispose 才釋放；
 *   所以只有第一次淡出需要編譯。prewarm() 在開戰時把透明版先編好，第一次淡出也不頓。
 * - 不每幀 updateMatrixWorld(true)：建立時更新一次並快取每個扇區的世界 Box3／Sphere（外擴 1m 涵蓋自動門滑動、
 *   布簾與安全網擺動），射線段先粗篩，穿過包圍盒才做網格相交；暫存結構全部重用。
 */

import {
  Box3,
  Mesh,
  Raycaster,
  Sphere,
  Vector3,
  type Camera,
  type Intersection,
  type Material,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { OCCLUDER_USERDATA_KEY } from '../types/stage';

const FADE_OPACITY = 0.15;
const CLEARANCE = 0.25;
/** 每秒不透明度變化量。1 → 0.15 約 0.3 秒。 */
const FADE_SPEED = 2.8;
/** 扇區包圍盒外擴（公尺）：動態掛件（自動門滑動 ≤ 0.85m、布簾／安全網擺動）不必每幀重算包圍盒。 */
export const OCCLUDER_BOUNDS_PADDING = 1;

interface MaterialEntry {
  readonly material: Material;
  readonly opacity: number;
  readonly transparent: boolean;
  readonly depthWrite: boolean;
}

interface Sector {
  readonly root: Object3D;
  readonly meshes: Mesh[];
  readonly materials: MaterialEntry[];
  readonly box: Box3;
  readonly sphere: Sphere;
  /** 1 = 原樣；淡出目標 FADE_OPACITY（乘在各材質原始 opacity 上）。 */
  fade: number;
  /** 已切到淡出狀態（transparent 開、depthWrite 關）。 */
  fading: boolean;
  /** 本幀射線命中。 */
  blocked: boolean;
}

export interface OcclusionStats {
  /** 射線 × 扇區的組合數。 */
  candidates: number;
  rays: number;
  /** 通過包圍盒粗篩、實際做網格相交的次數。 */
  meshTests: number;
}

export interface OcclusionFader {
  update(
    origin: { x: number; y: number; z: number },
    targets: readonly { x: number; y: number; z: number }[],
    dt: number,
    targetCount?: number,
  ): void;
  /**
   * 預先編譯各扇區材質的透明版 shader（開戰與 context 恢復後各呼叫一次）。
   * 以 targetScene 的光源／霧／環境組 program 快取鍵；之後材質回到原本狀態並標記 needsUpdate。
   */
  prewarm(renderer: Pick<WebGLRenderer, 'compile'> | null | undefined, camera: Camera, targetScene: Scene): void;
  /** 場地被整體移動後重算世界包圍盒（一般不需要）。 */
  refreshBounds(): void;
  restoreAll(): void;
  /** 最近一次 update 的粗篩統計（測試與效能量測用）。 */
  readonly stats: Readonly<OcclusionStats>;
  dispose(): void;
}

function forEachMaterial(mesh: Mesh, visit: (material: Material) => void): void {
  const material = mesh.material;
  if (Array.isArray(material)) {
    for (let i = 0; i < material.length; i += 1) visit(material[i]!);
  } else {
    visit(material);
  }
}

function computeBounds(sector: Pick<Sector, 'root' | 'box' | 'sphere'>): void {
  sector.box.setFromObject(sector.root);
  if (sector.box.isEmpty()) {
    sector.sphere.makeEmpty();
    return;
  }
  sector.box.expandByScalar(OCCLUDER_BOUNDS_PADDING);
  sector.box.getBoundingSphere(sector.sphere);
}

function collectSectors(root: Object3D): Sector[] {
  const sectors: Sector[] = [];
  const owners = new Set<Material>();
  root.traverse((object) => {
    if (object.userData[OCCLUDER_USERDATA_KEY] !== true) return;
    const meshes: Mesh[] = [];
    const materials: MaterialEntry[] = [];
    object.traverse((child) => {
      if (!(child instanceof Mesh)) return;
      meshes.push(child);
      forEachMaterial(child, (material) => {
        if (owners.has(material)) return;
        owners.add(material);
        materials.push({
          material,
          opacity: material.opacity,
          transparent: material.transparent,
          depthWrite: material.depthWrite,
        });
      });
    });
    if (meshes.length === 0) return;
    const sector: Sector = {
      root: object,
      meshes,
      materials,
      box: new Box3(),
      sphere: new Sphere(),
      fade: 1,
      fading: false,
      blocked: false,
    };
    computeBounds(sector);
    sectors.push(sector);
  });
  return sectors;
}

/** 開始淡出：只在 transparent 由 false → true 時設 needsUpdate。 */
function enterFade(sector: Sector): void {
  if (sector.fading) return;
  sector.fading = true;
  for (const entry of sector.materials) {
    const material = entry.material;
    if (!material.transparent) {
      material.transparent = true;
      material.needsUpdate = true;
    }
    material.depthWrite = false;
  }
}

/** 完全還原：切回建立時的狀態，只在 transparent 真的改變時設 needsUpdate。 */
function exitFade(sector: Sector): void {
  sector.fade = 1;
  if (!sector.fading) return;
  sector.fading = false;
  for (const entry of sector.materials) {
    const material = entry.material;
    material.opacity = entry.opacity;
    material.depthWrite = entry.depthWrite;
    if (material.transparent !== entry.transparent) {
      material.transparent = entry.transparent;
      material.needsUpdate = true;
    }
  }
}

function approach(current: number, target: number, dt: number): number {
  if (!(dt > 0)) return current;
  const step = FADE_SPEED * dt;
  if (Math.abs(target - current) <= step) return target;
  return current + Math.sign(target - current) * step;
}

export function createOcclusionFader(root: Object3D): OcclusionFader {
  // 只在建立時強制更新一次世界矩陣；之後由 renderer.render 的自動更新維持（射線用上一幀的矩陣，靜態結構不受影響）。
  root.updateMatrixWorld(true);
  const sectors = collectSectors(root);
  const raycaster = new Raycaster();
  const origin = new Vector3();
  const direction = new Vector3();
  const entryPoint = new Vector3();
  const hits: Intersection[] = [];
  const stats: OcclusionStats = { candidates: 0, meshTests: 0, rays: 0 };
  let disposed = false;

  const restoreAll = (): void => {
    for (const sector of sectors) {
      sector.blocked = false;
      exitFade(sector);
    }
  };

  return {
    stats,
    update(originPoint, targets, dt, targetCount = targets.length) {
      if (disposed) return;
      stats.candidates = 0;
      stats.rays = 0;
      stats.meshTests = 0;
      for (const sector of sectors) sector.blocked = false;
      origin.set(originPoint.x, originPoint.y, originPoint.z);
      const ray = raycaster.ray;
      for (let t = 0; t < Math.min(targetCount, targets.length); t += 1) {
        const target = targets[t]!;
        direction.set(target.x - origin.x, target.y - origin.y, target.z - origin.z);
        const distance = direction.length();
        if (distance < 1e-3) continue;
        stats.rays += 1;
        direction.multiplyScalar(1 / distance);
        raycaster.set(origin, direction);
        const far = Math.max(0, distance - CLEARANCE);
        raycaster.far = far;
        for (const sector of sectors) {
          if (sector.blocked) continue;
          stats.candidates += 1;
          // 粗篩：射線段（0..far）必須進入外擴包圍球與包圍盒。
          if (!ray.intersectsSphere(sector.sphere)) continue;
          const entry = ray.intersectBox(sector.box, entryPoint);
          if (!entry || entry.distanceTo(origin) > far) continue;
          stats.meshTests += 1;
          hits.length = 0;
          raycaster.intersectObjects(sector.meshes, false, hits);
          const hit = hits[0];
          if (hit && hit.distance < distance - CLEARANCE) sector.blocked = true;
        }
      }
      hits.length = 0;
      for (const sector of sectors) {
        const target = sector.blocked ? FADE_OPACITY : 1;
        const next = approach(sector.fade, target, dt);
        if (!sector.blocked && next >= 1) {
          exitFade(sector);
          continue;
        }
        if (!sector.fading) enterFade(sector);
        sector.fade = next;
        for (const entry of sector.materials) entry.material.opacity = entry.opacity * next;
      }
    },
    prewarm(renderer, camera, targetScene) {
      if (disposed || !renderer || typeof renderer.compile !== 'function') return;
      const toggled: MaterialEntry[] = [];
      for (const sector of sectors) {
        if (sector.fading) continue;
        for (const entry of sector.materials) {
          if (entry.material.transparent) continue;
          entry.material.transparent = true;
          entry.material.depthWrite = false;
          toggled.push(entry);
        }
      }
      if (toggled.length === 0) return;
      try {
        for (const sector of sectors) {
          if (!sector.fading) renderer.compile(sector.root, camera, targetScene);
        }
      } catch {
        // 編譯失敗（context 遺失等）不影響淡出功能，只是第一次淡出會現場編譯。
      } finally {
        for (const entry of toggled) {
          entry.material.transparent = entry.transparent;
          entry.material.depthWrite = entry.depthWrite;
          entry.material.needsUpdate = true;
        }
      }
    },
    refreshBounds() {
      if (disposed) return;
      root.updateMatrixWorld(true);
      for (const sector of sectors) computeBounds(sector);
    },
    restoreAll,
    dispose() {
      if (disposed) return;
      restoreAll();
      disposed = true;
      sectors.length = 0;
    },
  };
}

/** 測試用：射線是否在到達目標前命中遮擋物。 */
export function rayHitsBeforeTarget(hitDistance: number, targetDistance: number): boolean {
  return hitDistance < targetDistance - CLEARANCE;
}
