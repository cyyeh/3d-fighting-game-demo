import {
  DirectionalLight,
  InstancedMesh,
  Light,
  Line,
  Material,
  Mesh,
  PMREMGenerator,
  PointLight,
  Points,
  RectAreaLight,
  SpotLight,
  Sprite,
  Texture,
  type Object3D,
  type Scene,
  type WebGLRenderer,
} from 'three';
import type { CombatEvent, StageId } from '../types/combat';
import type {
  CreateStageScene,
  StageLoadContext,
  StageSceneInstance,
  StageSceneStats,
} from '../types/stage';
import { buildAutoGarageStage } from './autoGarage';
import { buildBoxingGymStage } from './boxingGym';
import { buildChemistryLabStage } from './chemistryLab';
import { buildCoffeeRoasteryStage } from './coffeeRoastery';
import { buildConstructionSiteStage } from './constructionSite';
import { buildKitchenStage } from './kitchen';
import { buildLumberMillStage } from './lumberMill';
import { buildNightMarketStage } from './nightMarket';
import { buildOperatingRoomStage } from './operatingRoom';
import { buildSubstationStage } from './substation';
import { buildSubwayStationStage } from './subwayStation';
import { buildWarehouseStage } from './warehouse';
import {
  ResourceTracker,
  collectMaterialTextures,
  disposeSceneObjects,
  releaseSceneGpuResources,
} from './common/resources';
import { BrowserTextureSource } from './common/textures';
import { disableMeshShadowCasting, stageMeshesCastShadow } from './common/lighting';
import type {
  BakedEnvHandle,
  StageBuild,
  StageBuildOptions,
  StageBuilder,
  StageCreateDeps,
} from './types';

export { STAGE_CONTRACTS } from './contracts';
export { STAGE_ROLE_USERDATA_KEY } from './types';
export type {
  BakeEnvFn,
  BakedEnvHandle,
  StageBuild,
  StageBuildOptions,
  StageBuilder,
  StageCreateDeps,
  StageRole,
  TextureSource,
} from './types';

/** 12 張場地建構器（首版 4 張 + 新增 8 張，皆為正式實作）。 */
const STAGE_BUILDERS: Readonly<Record<StageId, StageBuilder>> = {
  kitchen: buildKitchenStage,
  warehouse: buildWarehouseStage,
  operating_room: buildOperatingRoomStage,
  construction_site: buildConstructionSiteStage,
  subway_station: buildSubwayStationStage,
  auto_garage: buildAutoGarageStage,
  substation: buildSubstationStage,
  night_market: buildNightMarketStage,
  boxing_gym: buildBoxingGymStage,
  coffee_roastery: buildCoffeeRoasteryStage,
  lumber_mill: buildLumberMillStage,
  chemistry_lab: buildChemistryLabStage,
};

function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const err = new Error('Stage loading aborted');
  err.name = 'AbortError';
  return err;
}

function defaultBakeEnv(renderer: WebGLRenderer, envScene: Scene): BakedEnvHandle {
  const pmrem = new PMREMGenerator(renderer);
  try {
    const rt = pmrem.fromScene(envScene, 0.04);
    return {
      texture: rt.texture,
      dispose(): void {
        rt.dispose();
      },
    };
  } finally {
    pmrem.dispose();
  }
}

/**
 * 純 Three.js 場地建置入口（不依賴 DOM 與 WebGL，可直接於 Node / Vitest 執行與量測）。
 */
export function buildStage(id: StageId, opts: StageBuildOptions): StageBuild {
  const builder = STAGE_BUILDERS[id];
  if (!builder) {
    throw new Error(`Unknown stage id: ${String(id)}`);
  }
  const build = builder(opts);
  // low 畫質：場地靜態網格不進陰影 pass（12 張一致；陰影主光只投射角色陰影）
  if (!stageMeshesCastShadow(opts.quality)) {
    disableMeshShadowCasting(build.root);
  }
  return build;
}

/**
 * 含依賴注入的場地非同步建立函式（測試可注入假 TextureSource 與假 PMREM 烘焙）。
 */
export async function createStageSceneWith(
  id: StageId,
  ctx: StageLoadContext,
  deps?: StageCreateDeps,
): Promise<StageSceneInstance> {
  if (ctx.signal?.aborted) {
    throw createAbortError(ctx.signal);
  }

  const loaderTracker = new ResourceTracker();
  const textures = deps?.textures ?? new BrowserTextureSource(loaderTracker, ctx.manager);

  const build = buildStage(id, {
    quality: ctx.quality,
    textures,
  });

  // 確保 root 內所有幾何、材質、貼圖及背景貼圖與 loaderTracker 統一受追蹤
  build.tracker.trackObject(build.root);
  if (build.background instanceof Texture) {
    build.tracker.track(build.background);
  }
  build.tracker.track({
    dispose(): void {
      loaderTracker.disposeAll();
    },
  });

  const cleanupOnAbortOrError = (): void => {
    disposeSceneObjects(build.envScene);
    build.tracker.disposeAll();
    build.root.removeFromParent();
  };

  try {
    if (textures.waitAll) {
      await textures.waitAll(ctx.signal);
    }
    if (ctx.signal?.aborted) {
      throw createAbortError(ctx.signal);
    }
  } catch (err) {
    cleanupOnAbortOrError();
    throw err;
  }

  let baked: BakedEnvHandle;
  const bakeEnv = deps?.bakeEnv ?? defaultBakeEnv;
  try {
    baked = bakeEnv(ctx.renderer, build.envScene);
  } catch (err) {
    cleanupOnAbortOrError();
    throw err;
  } finally {
    // 保留 envScene 圖（context 恢復後要重烘），只釋放這次烘焙上傳的 GPU 幾何／材質程式。
    releaseSceneGpuResources(build.envScene);
  }

  if (ctx.signal?.aborted) {
    releaseBakedEnv(baked);
    disposeSceneObjects(build.envScene);
    build.tracker.disposeAll();
    build.root.removeFromParent();
    throw createAbortError(ctx.signal);
  }

  let current: BakedEnvHandle | null = baked;
  let disposed = false;

  return {
    stageId: id,
    root: build.root,
    get envMap(): Texture | null {
      return current?.texture ?? null;
    },
    rebuildEnvironment(renderer: WebGLRenderer): Texture | null {
      if (disposed) return null;
      let next: BakedEnvHandle;
      try {
        next = bakeEnv(renderer, build.envScene);
      } catch {
        // 烘焙失敗（例：context 又遺失）：保留舊貼圖，不丟錯。
        return current?.texture ?? null;
      } finally {
        releaseSceneGpuResources(build.envScene);
      }
      const previous = current;
      current = next;
      // 新貼圖成功後才釋放舊的 renderTarget 與貼圖；同一物件（假 bakeEnv）不可自我釋放。
      if (previous && previous !== next) {
        if (previous.texture !== next.texture) releaseBakedEnv(previous);
        else previous.dispose();
      }
      return next.texture;
    },
    background: build.background,
    fog: build.fog,
    exposure: build.exposure,
    update(dt: number): void {
      build.update(dt);
    },
    onCombatEvent(event: CombatEvent): void {
      build.onCombatEvent?.(event);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      if (current) releaseBakedEnv(current);
      current = null;
      disposeSceneObjects(build.envScene);
      build.tracker.disposeAll();
      build.root.removeFromParent();
    },
  };
}

/** 釋放 PMREM renderTarget 與其貼圖（各一次）。 */
function releaseBakedEnv(handle: BakedEnvHandle): void {
  handle.dispose();
  handle.texture.dispose();
}

/**
 * 正式對外場地建立工廠（實作 `CreateStageScene` 契約）。
 */
export const createStageScene: CreateStageScene = (stageId, context) =>
  createStageSceneWith(stageId, context);

/**
 * 決定性量測場地根節點之三角面數、Draw Call 數、動態光源數、陰影光源數與最大貼圖邊長。
 */
export function measureStage(root: Object3D): Omit<StageSceneStats, 'fileBytes'> {
  let triangles = 0;
  let drawCalls = 0;
  let dynamicLights = 0;
  let shadowCastingLights = 0;
  let maxTextureSize = 0;

  const inspectedTextures = new Set<Texture>();

  const inspectMaterial = (mat: Material): void => {
    for (const tex of collectMaterialTextures(mat)) {
      if (inspectedTextures.has(tex)) continue;
      inspectedTextures.add(tex);
      const img = tex.image as { width?: number; height?: number } | undefined;
      const imgMax = img ? Math.max(img.width ?? 0, img.height ?? 0) : 0;
      const nominal = typeof tex.userData.nominalSize === 'number' ? tex.userData.nominalSize : 0;
      maxTextureSize = Math.max(maxTextureSize, imgMax, nominal);
    }
  };

  root.traverse((obj) => {
    if (obj instanceof Mesh) {
      if (obj.visible) {
        const geo = obj.geometry;
        let tri = 0;
        if (geo) {
          if (geo.index) {
            tri = geo.index.count / 3;
          } else if (geo.attributes.position) {
            tri = geo.attributes.position.count / 3;
          }
        }
        const instances = obj instanceof InstancedMesh ? obj.count : 1;
        triangles += Math.round(tri * instances);

        const mat = obj.material;
        const groups = geo?.groups;
        if (Array.isArray(mat) && groups && groups.length > 0) {
          drawCalls += groups.length;
        } else {
          drawCalls += 1;
        }
      }
      const mat = obj.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (m instanceof Material) inspectMaterial(m);
        }
      } else if (mat instanceof Material) {
        inspectMaterial(mat);
      }
      return;
    }

    if (obj instanceof Points || obj instanceof Line || obj instanceof Sprite) {
      if (obj.visible) {
        drawCalls += 1;
      }
      const mat = obj.material;
      if (Array.isArray(mat)) {
        for (const m of mat) {
          if (m instanceof Material) inspectMaterial(m);
        }
      } else if (mat instanceof Material) {
        inspectMaterial(mat);
      }
      return;
    }

    if (
      obj instanceof PointLight ||
      obj instanceof SpotLight ||
      obj instanceof DirectionalLight ||
      obj instanceof RectAreaLight
    ) {
      dynamicLights += 1;
    }

    if (obj instanceof Light && obj.castShadow) {
      shadowCastingLights += 1;
    }
  });

  return {
    triangles,
    drawCalls,
    dynamicLights,
    shadowCastingLights,
    maxTextureSize,
  };
}
