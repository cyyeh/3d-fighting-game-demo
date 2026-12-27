import {
  MeshStandardMaterial,
  Vector2,
  type Material,
  type MeshStandardMaterialParameters,
} from 'three';
import type { ResourceTracker } from './resources';

/**
 * 場地材質快取庫：
 * - 非遮擋物與共用道具以 key 共用單一材質實例，降低著色器切換與狀態開銷。
 * - 遮擋物扇區透過 createIndependent 建立獨立材質實例，供整合層單獨淡出 opacity。
 */
export class MaterialLibrary {
  private readonly cache = new Map<string, Material>();
  private readonly tracker: ResourceTracker;

  constructor(tracker: ResourceTracker) {
    this.tracker = tracker;
  }

  getOrCreate<T extends Material>(key: string, factory: () => T): T {
    const existing = this.cache.get(key);
    if (existing) return existing as T;
    const mat = factory();
    this.tracker.trackMaterial(mat);
    this.cache.set(key, mat);
    return mat;
  }

  createIndependent<T extends Material>(factory: () => T): T {
    const mat = factory();
    this.tracker.trackMaterial(mat);
    return mat;
  }

  standard(key: string, params: MeshStandardMaterialParameters): MeshStandardMaterial {
    return this.getOrCreate(key, () => new MeshStandardMaterial(params));
  }

  /**
   * 遮擋扇區專用：每次呼叫都建立獨立、常態不透明的 MeshStandardMaterial（強制 transparent = false、
   * depthWrite = true、opacity = 1），走 opaque pass 與 Early-Z；淡出由整合層 src/render/occlusion.ts 按需切換。
   * 外環玻璃請以深色高光不透明材質（低 roughness、envMap 反射）表現，或移到 r ≥ 20m 的非遮擋區。
   */
  sectorOpaque(params: MeshStandardMaterialParameters): MeshStandardMaterial {
    return this.createIndependent(
      () => new MeshStandardMaterial({ ...params, transparent: false, depthWrite: true, opacity: 1 }),
    );
  }
}

export function normalScaleVec(strength: number): Vector2 {
  return new Vector2(strength, strength);
}
