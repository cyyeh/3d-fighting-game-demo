import {
  InstancedMesh,
  Material,
  Mesh,
  Points,
  Line,
  Sprite,
  Texture,
  type Object3D,
  type Scene,
} from 'three';

export interface Disposable {
  dispose(): void;
}

/** 有 castShadow 的燈光才持有 renderer 建立的陰影 RenderTarget。 */
function shadowMapOf(obj: Object3D): Disposable | null {
  if (obj.castShadow !== true) return null;
  const shadow = (obj as { shadow?: Disposable }).shadow;
  if (!shadow || typeof shadow.dispose !== 'function') return null;
  return shadow;
}

const MATERIAL_TEXTURE_KEYS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'aoMap',
  'emissiveMap',
  'alphaMap',
  'bumpMap',
  'displacementMap',
  'lightMap',
  'envMap',
] as const;

export function collectMaterialTextures(material: Material): Texture[] {
  const result: Texture[] = [];
  const rec = material as unknown as Record<string, unknown>;
  for (const key of MATERIAL_TEXTURE_KEYS) {
    const val = rec[key];
    if (val instanceof Texture) {
      result.push(val);
    }
  }
  return result;
}

/**
 * 統一追蹤場地建立的所有 GPU 資源（幾何、材質、貼圖、PMREM RenderTarget），
 * 提供冪等 disposeAll() 確保無 GPU 記憶體外洩。
 */
export class ResourceTracker {
  private readonly resources = new Set<Disposable>();
  private disposed = false;

  get isDisposed(): boolean {
    return this.disposed;
  }

  track<T extends Disposable>(resource: T): T {
    if (this.disposed) {
      resource.dispose();
      return resource;
    }
    this.resources.add(resource);
    return resource;
  }

  trackMaterial<T extends Material>(material: T): T {
    this.track(material);
    for (const tex of collectMaterialTextures(material)) {
      this.track(tex);
    }
    return material;
  }

  trackObject(root: Object3D): void {
    root.traverse((obj) => {
      // instanceMatrix 不在 geometry 上。只 dispose 幾何時，WebGL buffer 會留在 renderer。
      if (obj instanceof InstancedMesh) {
        this.track(obj);
      }
      // 陰影貼圖由 renderer 在第一次投射時建立，不在材質貼圖清單裡。
      const shadow = shadowMapOf(obj);
      if (shadow) this.track(shadow);

      if (obj instanceof Mesh || obj instanceof Points || obj instanceof Line || obj instanceof Sprite) {
        if (obj.geometry) {
          this.track(obj.geometry);
        }
        const mat = obj.material;
        if (Array.isArray(mat)) {
          for (const m of mat) {
            if (m instanceof Material) this.trackMaterial(m);
          }
        } else if (mat instanceof Material) {
          this.trackMaterial(mat);
        }
      }
    });
  }

  disposeAll(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const res of this.resources) {
      res.dispose();
    }
    this.resources.clear();
  }
}

/**
 * 只釋放 scene 內幾何、材質與貼圖在 renderer 上的 GPU 資源（dispatch 'dispose'），保留 JS 物件與場景圖，
 * 之後再 render（例：context 恢復後重烘 envMap）時 three 會重新上傳。不清空 scene。
 */
export function releaseSceneGpuResources(scene: Scene): void {
  const seen = new Set<Disposable>();
  const release = (resource: Disposable): void => {
    if (seen.has(resource)) return;
    seen.add(resource);
    resource.dispose();
  };
  scene.traverse((obj) => {
    if (obj instanceof Mesh || obj instanceof Points || obj instanceof Line || obj instanceof Sprite) {
      if (obj.geometry) release(obj.geometry);
      const materials = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const material of materials) {
        if (!(material instanceof Material)) continue;
        release(material);
        for (const texture of collectMaterialTextures(material)) release(texture);
      }
    }
  });
  if (scene.background instanceof Texture) release(scene.background);
}

/** 釋放程序化 envScene 內部所有幾何、材質與貼圖並清空場景（場地 dispose 或建立失敗時呼叫）。 */
export function disposeSceneObjects(scene: Scene): void {
  const tracker = new ResourceTracker();
  tracker.trackObject(scene);
  tracker.disposeAll();
  scene.clear();
}
