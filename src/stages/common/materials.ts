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
}

export function normalScaleVec(strength: number): Vector2 {
  return new Vector2(strength, strength);
}
