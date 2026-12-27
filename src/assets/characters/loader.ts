/**
 * 角色資產載入：GLTFLoader（不連 CDN）、ref-count 共享快取（同一 GLB／貼圖組只載入一次）、AbortSignal、資源釋放。
 *
 * 共用貼圖庫按需載入：各組 baseColor／orm 必載；`normal` 只為該角色實際用得到的組別、且畫質非 low 時才下載
 * （手機預設 low → 一張 normal 都不抓）。畫質變更只影響之後建立的 rig（設定頁不重建現有角色）：
 * 下一次 `loadCharacterRig(…, { quality })` 會在同一份快取上只補抓缺的 normal。
 *
 * 必須相容網頁預覽的 Content-Security-Policy（script-src 無 wasm-unsafe-eval、connect-src 只允許 self）：
 * - GLB 不使用 EXT_meshopt_compression，因此不匯入 meshopt WASM 解碼器（匯入即會 WebAssembly.instantiate）。
 * - GLB 內嵌貼圖改用 TextureLoader（<img> 載入 blob: 網址，屬 img-src），
 *   不用 GLTFLoader 預設的 ImageBitmapLoader（fetch(blob:) 屬 connect-src，會被擋下）。
 * - 所有走網路的請求經 assetRequestQueue 限流與重試（預覽代理同時超過 12 個請求會回 429）。
 *
 * 所有網址 = `import.meta.env.BASE_URL` + manifest 的相對路徑（不以 / 開頭）。
 */

import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CharacterLoadOptions, QualityTier } from '../../types/assets';
import type { FighterId } from '../../types/combat';
import { clearClipLibraryCache } from './animation/clipRegistry';
import { CHARACTER_ASSETS } from './manifest';
import { assetRequestQueue } from '../requestQueue';
import { usesNormalMaps, type LoadedTextureLibrary, type LoadedTextureSet } from './materials/bodyMaterial';
import { TEXTURE_SETS, type TextureSetId } from './materials/palettes';
import { PROP_METAL_TEXTURE_SET } from './props/propBuilder';
import { createCharacterRig } from './rig';
import type { CharacterRigInstanceExt, LoadCharacterRigExt } from './types';

interface Entry<T> {
  refs: number;
  readonly promise: Promise<T>;
  value: T | null;
  readonly dispose: (v: T) => void;
}

interface AnimSource {
  readonly clips: readonly THREE.AnimationClip[];
  readonly pelvisHeight: number;
}

const glbEntries = new Map<string, Entry<GLTF>>();
const animEntries = new Map<string, Entry<AnimSource>>();

function baseUrl(): string {
  const env = (import.meta as ImportMeta & { env?: { BASE_URL?: string } }).env;
  return env?.BASE_URL ?? './';
}

/** 相對 BASE_URL 的素材網址（拒絕絕對網址與外部 URL）。 */
export function resolveAssetUrl(relative: string): string {
  if (/^[a-z]+:|^\/\//i.test(relative) || relative.startsWith('/')) {
    throw new Error(`character assets must use BASE_URL-relative paths, got "${relative}"`);
  }
  const base = baseUrl();
  return `${base}${base.endsWith('/') ? '' : '/'}${relative}`;
}

function abortError(): Error {
  return typeof DOMException !== 'undefined'
    ? new DOMException('Character load aborted', 'AbortError')
    : Object.assign(new Error('Character load aborted'), { name: 'AbortError' });
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError();
}

function acquire<T>(map: Map<string, Entry<T>>, key: string, create: () => Promise<T>, dispose: (v: T) => void): Promise<T> {
  let e = map.get(key);
  if (!e) {
    const promise = create();
    const entry: Entry<T> = { refs: 0, promise, value: null, dispose };
    promise.then(
      (v) => {
        entry.value = v;
        if (entry.refs <= 0 && map.get(key) === entry) {
          map.delete(key);
          dispose(v);
        }
      },
      () => {
        if (map.get(key) === entry) map.delete(key);
      },
    );
    map.set(key, entry);
    e = entry;
  }
  e.refs++;
  return e.promise;
}

function release<T>(map: Map<string, Entry<T>>, key: string): void {
  const e = map.get(key);
  if (!e) return;
  e.refs--;
  if (e.refs <= 0) {
    map.delete(key);
    if (e.value) e.dispose(e.value);
  }
}

function disposeObject(root: THREE.Object3D): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) mesh.geometry.dispose();
    const mats = mesh.material ? (Array.isArray(mesh.material) ? mesh.material : [mesh.material]) : [];
    for (const m of mats) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture) v.dispose();
      m.dispose();
    }
    const sk = (o as THREE.SkinnedMesh).skeleton;
    if (sk) sk.dispose();
  });
}

/** GLTFLoader 外掛：把內嵌貼圖的載入器換成 TextureLoader（見檔頭 CSP 說明）。 */
export const CSP_SAFE_TEXTURE_PLUGIN = 'csp_safe_texture_loader';

function makeGltfLoader(manager?: THREE.LoadingManager): GLTFLoader {
  const loader = new GLTFLoader(manager);
  loader.register((parser) => {
    parser.textureLoader = new THREE.TextureLoader(parser.options.manager);
    return { name: CSP_SAFE_TEXTURE_PLUGIN };
  });
  return loader;
}

function acquireGlb(relative: string, manager?: THREE.LoadingManager): Promise<GLTF> {
  return acquire(
    glbEntries,
    relative,
    () => assetRequestQueue.run(() => makeGltfLoader(manager).loadAsync(resolveAssetUrl(relative))),
    (g) => disposeObject(g.scene),
  );
}

function acquireAnims(relative: string, manager?: THREE.LoadingManager): Promise<AnimSource> {
  return acquire(
    animEntries,
    relative,
    async () => {
      const gltf = await assetRequestQueue.run(() => makeGltfLoader(manager).loadAsync(resolveAssetUrl(relative)));
      return { clips: gltf.animations, pelvisHeight: measurePelvisHeight(gltf.scene) };
    },
    () => clearClipLibraryCache(),
  );
}

/** UAL Mannequin pelvis 在 rest 下的模型空間高度。 */
export function measurePelvisHeight(scene: THREE.Object3D, pelvisName = 'pelvis'): number {
  const pelvis = scene.getObjectByName(pelvisName);
  if (!pelvis) return 0.917;
  scene.updateMatrixWorld(true);
  const p = pelvis.getWorldPosition(new THREE.Vector3());
  const inv = new THREE.Matrix4().copy(scene.matrixWorld).invert();
  return p.applyMatrix4(inv).y;
}

// ---------------------------------------------------------------------------
// 共用 PBR 貼圖庫（按需）
// ---------------------------------------------------------------------------

/**
 * 各角色實際會取用貼圖庫 `normal` 的組別（畫質允許法線貼圖時，見 `usesNormalMaps`）：
 * - 外殼 `buildMergedSkinnedShell(textureSetId)`：heavy_canvas = chef／firefighter／worker／police／mechanic／electrician／barista／lumberjack；
 *   cotton_fabric = surgeon／boxer／scientist；rubber_plastic = courier。
 * - 道具 `createPropMaterialPair`：金屬 = brushed_metal；複合材質（`props/index.ts` 的道具套件 compositeTexture）
 *   chef = cotton_fabric、barista = heavy_canvas、其餘 = rubber_plastic。
 * - 身體 `applyBodyMaterial`：布料混合只取 baseColor／orm，皮膚法線來自 GLB 內嵌貼圖 → 從不讀貼圖庫 `normal`。
 * - leather：只寫在 OutfitSpec 宣告裡，沒有任何材質取用其 normal。
 * `test/assets/textureLibrary.test.ts` 以真實 rig 的材質反查此表；改動外殼或道具貼圖組時測試會要求同步。
 */
export const NORMAL_MAP_TEXTURE_SETS: Readonly<Record<FighterId, readonly TextureSetId[]>> = {
  chef: ['heavy_canvas', PROP_METAL_TEXTURE_SET, 'cotton_fabric'],
  firefighter: ['heavy_canvas', PROP_METAL_TEXTURE_SET, 'rubber_plastic'],
  surgeon: ['cotton_fabric', PROP_METAL_TEXTURE_SET, 'rubber_plastic'],
  worker: ['heavy_canvas', PROP_METAL_TEXTURE_SET, 'rubber_plastic'],
  police: ['heavy_canvas', PROP_METAL_TEXTURE_SET, 'rubber_plastic'],
  mechanic: ['heavy_canvas', PROP_METAL_TEXTURE_SET, 'rubber_plastic'],
  electrician: ['heavy_canvas', PROP_METAL_TEXTURE_SET, 'rubber_plastic'],
  courier: ['rubber_plastic', PROP_METAL_TEXTURE_SET],
  boxer: ['cotton_fabric', PROP_METAL_TEXTURE_SET, 'rubber_plastic'],
  barista: ['heavy_canvas', PROP_METAL_TEXTURE_SET],
  lumberjack: ['heavy_canvas', PROP_METAL_TEXTURE_SET, 'rubber_plastic'],
  scientist: ['cotton_fabric', PROP_METAL_TEXTURE_SET, 'rubber_plastic'],
};

/** 指定角色在此畫質下需要下載 `normal` 的貼圖組（low 或未指定畫質 → 空）。 */
export function normalTextureSetsFor(
  fighterIds: Iterable<FighterId>,
  quality: QualityTier | undefined,
): TextureSetId[] {
  if (!quality || !usesNormalMaps(quality)) return [];
  const out = new Set<TextureSetId>();
  for (const id of fighterIds) for (const set of NORMAL_MAP_TEXTURE_SETS[id] ?? []) out.add(set);
  return [...out];
}

/** 貼圖庫的單張網路請求（相對 BASE_URL 的網址）。預設實作經 assetRequestQueue；測試可注入假實作。 */
export type TextureFetch = (relativeUrl: string, manager?: THREE.LoadingManager) => Promise<THREE.Texture>;

/** 一份貼圖庫參照：`release` 一定要呼叫一次（成功或失敗皆然），重複呼叫無效。 */
export interface TextureLibraryLease {
  /** 全部組別的 baseColor／orm 與本次要求的 normal 都就緒後解析；未要求的組別 `normal` 為 null。 */
  readonly library: Promise<LoadedTextureLibrary>;
  readonly release: () => void;
}

export interface TextureLibraryCacheStats {
  readonly active: boolean;
  readonly refs: number;
  /** 目前快取中（含載入中）的貼圖張數。 */
  readonly textures: number;
  /** 已要求 normal 的組別。 */
  readonly normals: readonly TextureSetId[];
}

export interface TextureLibraryCache {
  /** ref-count +1；已快取（或載入中）的貼圖不會重複下載，缺的 normal 才補抓。 */
  acquire(normalSets: Iterable<TextureSetId>, manager?: THREE.LoadingManager): TextureLibraryLease;
  stats(): TextureLibraryCacheStats;
  /** 強制釋放全部貼圖（既有參照的 release 之後變成 no-op）。 */
  clear(): void;
}

interface TextureSlot {
  value: THREE.Texture | null;
  promise: Promise<THREE.Texture>;
}

interface TextureLibraryEntry {
  refs: number;
  disposed: boolean;
  /** 以相對網址為鍵：同一張貼圖在整份貼圖庫生命週期內只下載一次。 */
  readonly slots: Map<string, TextureSlot>;
}

function configureLibraryTexture(tex: THREE.Texture, srgb: boolean): void {
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
}

/**
 * 貼圖庫快取：單一共享 entry（ref-count），baseColor／orm 每組必載，normal 依 acquire 的要求增量補抓。
 * 最後一份參照歸還時釋放全部貼圖；載入中的貼圖晚到時直接 dispose，不會洩漏。
 */
export function createTextureLibraryCache(fetchTexture: TextureFetch): TextureLibraryCache {
  let current: TextureLibraryEntry | null = null;
  const setIds = Object.keys(TEXTURE_SETS) as TextureSetId[];
  const normalUrlToId = new Map(setIds.map((id) => [TEXTURE_SETS[id].normalUrl, id] as const));

  const disposeEntry = (entry: TextureLibraryEntry): void => {
    if (current === entry) current = null;
    if (entry.disposed) return;
    entry.disposed = true;
    for (const slot of entry.slots.values()) slot.value?.dispose();
  };

  const load = (
    entry: TextureLibraryEntry,
    url: string,
    srgb: boolean,
    manager: THREE.LoadingManager | undefined,
  ): Promise<THREE.Texture> => {
    const cached = entry.slots.get(url);
    if (cached) return cached.promise;
    const slot: TextureSlot = { value: null, promise: Promise.resolve(null as unknown as THREE.Texture) };
    slot.promise = fetchTexture(url, manager).then(
      (tex) => {
        configureLibraryTexture(tex, srgb);
        if (entry.disposed) tex.dispose();
        else slot.value = tex;
        return tex;
      },
      (err: unknown) => {
        // 失敗的單張不留在快取：之後的 acquire 只重抓這一張
        if (entry.slots.get(url) === slot) entry.slots.delete(url);
        throw err;
      },
    );
    entry.slots.set(url, slot);
    return slot.promise;
  };

  return {
    acquire(normalSets, manager) {
      const entry: TextureLibraryEntry = current ?? { refs: 0, disposed: false, slots: new Map() };
      current = entry;
      entry.refs++;
      const wanted = [...new Set(normalSets)].filter((id) => id in TEXTURE_SETS);
      const base = Promise.all(
        setIds.map((id) =>
          Promise.all([
            load(entry, TEXTURE_SETS[id].baseColorUrl, true, manager),
            load(entry, TEXTURE_SETS[id].ormUrl, false, manager),
          ]),
        ),
      );
      const normals = Promise.all(wanted.map((id) => load(entry, TEXTURE_SETS[id].normalUrl, false, manager)));
      const library = Promise.all([base, normals]).then(([maps, normalMaps]) => {
        const normalById = new Map(wanted.map((id, i) => [id, normalMaps[i] ?? null] as const));
        const lib: Partial<Record<TextureSetId, LoadedTextureSet>> = {};
        setIds.forEach((id, i) => {
          const [baseColor, orm] = maps[i] as [THREE.Texture, THREE.Texture];
          lib[id] = { baseColor, orm, normal: normalById.get(id) ?? null };
        });
        return lib as LoadedTextureLibrary;
      });
      let released = false;
      return {
        library,
        release: () => {
          if (released) return;
          released = true;
          entry.refs--;
          if (entry.refs <= 0) disposeEntry(entry);
        },
      };
    },
    stats() {
      const entry = current;
      if (!entry) return { active: false, refs: 0, textures: 0, normals: [] };
      const normals: TextureSetId[] = [];
      for (const url of entry.slots.keys()) {
        const id = normalUrlToId.get(url);
        if (id) normals.push(id);
      }
      return { active: true, refs: entry.refs, textures: entry.slots.size, normals };
    },
    clear() {
      if (current) disposeEntry(current);
    },
  };
}

function fetchQueuedTexture(relativeUrl: string, manager?: THREE.LoadingManager): Promise<THREE.Texture> {
  const loader = new THREE.TextureLoader(manager);
  return assetRequestQueue.run(() => loader.loadAsync(resolveAssetUrl(relativeUrl)));
}

const textureCache = createTextureLibraryCache(fetchQueuedTexture);

/**
 * 載入角色並建立獨立實例（同一角色可多次載入，例如鏡像戰 P1 primary / P2 alternate）。
 * 共享 GLB 與貼圖只下載一次；實例 `dispose()` 後 ref-count 歸零才真正釋放。
 */
export const loadCharacterRig: LoadCharacterRigExt = async (
  fighterId: FighterId,
  options: CharacterLoadOptions,
): Promise<CharacterRigInstanceExt> => {
  const contract = CHARACTER_ASSETS[fighterId];
  if (!contract) throw new Error(`unknown fighter "${String(fighterId)}"`);
  throwIfAborted(options.signal);
  const animUrl = contract.animationUrls?.[0];
  if (!animUrl) throw new Error(`${fighterId}: no animation library url`);
  // 只為這位角色、這個畫質實際會用到的組別抓 normal（low 一張都不抓）；已快取的不重抓
  const textureLease = textureCache.acquire(normalTextureSetsFor([fighterId], options.quality), options.manager);
  const releaseAll = (): void => {
    release(glbEntries, contract.modelUrl);
    release(animEntries, animUrl);
    textureLease.release();
  };
  let base: GLTF;
  let anims: AnimSource;
  let textures: LoadedTextureLibrary;
  try {
    [base, anims, textures] = await Promise.all([
      acquireGlb(contract.modelUrl, options.manager),
      acquireAnims(animUrl, options.manager),
      textureLease.library,
    ]);
  } catch (err) {
    releaseAll();
    throw err;
  }
  if (options.signal?.aborted) {
    releaseAll();
    throw abortError();
  }
  try {
    return createCharacterRig(
      fighterId,
      { variant: options.variant, quality: options.quality },
      {
        template: base.scene,
        baseKey: contract.modelUrl,
        ualClips: anims.clips,
        ualPelvisHeight: anims.pelvisHeight,
        textures,
        release: releaseAll,
      },
    );
  } catch (err) {
    releaseAll();
    throw err;
  }
};

export interface PreloadCharacterOptions {
  readonly manager?: THREE.LoadingManager;
  /**
   * 預計使用的畫質：非 low 時連同這些角色會用到的 normal 一起預載。
   * 省略 = 只預載 baseColor／orm，normal 等到 `loadCharacterRig` 以實際畫質載入時才補抓。
   */
  readonly quality?: QualityTier;
}

/**
 * 預先下載指定角色共用資源（選角畫面可提早呼叫）；回傳的函式釋放這份預載參照。
 * 第二個參數可直接傳 LoadingManager（舊簽名）或 `{ manager, quality }`。
 */
export async function preloadCharacterAssets(
  fighterIds: readonly FighterId[],
  managerOrOptions?: THREE.LoadingManager | PreloadCharacterOptions,
): Promise<() => void> {
  const options: PreloadCharacterOptions =
    managerOrOptions instanceof THREE.LoadingManager ? { manager: managerOrOptions } : (managerOrOptions ?? {});
  const { manager } = options;
  const held: (() => void)[] = [];
  const tasks: Promise<unknown>[] = [];
  for (const id of new Set(fighterIds)) {
    const c = CHARACTER_ASSETS[id];
    tasks.push(acquireGlb(c.modelUrl, manager));
    held.push(() => release(glbEntries, c.modelUrl));
  }
  const animUrl = CHARACTER_ASSETS.chef.animationUrls?.[0];
  if (animUrl) {
    tasks.push(acquireAnims(animUrl, manager));
    held.push(() => release(animEntries, animUrl));
  }
  const textureLease = textureCache.acquire(normalTextureSetsFor(new Set(fighterIds), options.quality), manager);
  tasks.push(textureLease.library);
  held.push(textureLease.release);
  try {
    await Promise.all(tasks);
  } catch (err) {
    for (const h of held) h();
    throw err;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    for (const h of held) h();
  };
}

/** 目前快取狀態（除錯與測試用）。 */
export function characterCacheStats(): { glb: number; anims: number; textures: boolean } {
  return { glb: glbEntries.size, anims: animEntries.size, textures: textureCache.stats().active };
}

/** 強制釋放所有共享快取（離開遊戲或熱重載時）。已建立的實例仍需各自 dispose。 */
export function releaseCharacterCache(): void {
  for (const e of glbEntries.values()) if (e.value) e.dispose(e.value);
  for (const e of animEntries.values()) if (e.value) e.dispose(e.value);
  glbEntries.clear();
  animEntries.clear();
  textureCache.clear();
  clearClipLibraryCache();
}
