/**
 * 角色資產載入：GLTFLoader（不連 CDN）、ref-count 共享快取（同一 GLB／貼圖組只載入一次）、AbortSignal、資源釋放。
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
import type { CharacterLoadOptions } from '../../types/assets';
import type { FighterId } from '../../types/combat';
import { clearClipLibraryCache } from './animation/clipRegistry';
import { CHARACTER_ASSETS } from './manifest';
import { assetRequestQueue } from '../requestQueue';
import type { LoadedTextureLibrary, LoadedTextureSet } from './materials/bodyMaterial';
import { TEXTURE_SETS, type TextureSetId } from './materials/palettes';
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
let textureEntry: Entry<LoadedTextureLibrary> | null = null;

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

async function loadTextureLibrary(manager?: THREE.LoadingManager): Promise<LoadedTextureLibrary> {
  const loader = new THREE.TextureLoader(manager);
  const load = async (url: string, srgb: boolean): Promise<THREE.Texture> => {
    const tex = await assetRequestQueue.run(() => loader.loadAsync(resolveAssetUrl(url)));
    tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    tex.needsUpdate = true;
    return tex;
  };
  const lib: Partial<Record<TextureSetId, LoadedTextureSet>> = {};
  await Promise.all(
    (Object.keys(TEXTURE_SETS) as TextureSetId[]).map(async (id) => {
      const set = TEXTURE_SETS[id];
      const [baseColor, normal, orm] = await Promise.all([
        load(set.baseColorUrl, true),
        load(set.normalUrl, false),
        load(set.ormUrl, false),
      ]);
      lib[id] = { baseColor, normal, orm };
    }),
  );
  return lib;
}

function acquireTextures(manager?: THREE.LoadingManager): Promise<LoadedTextureLibrary> {
  if (!textureEntry) {
    const promise = loadTextureLibrary(manager);
    const entry: Entry<LoadedTextureLibrary> = {
      refs: 0,
      promise,
      value: null,
      dispose: (lib) => {
        for (const set of Object.values(lib)) {
          set?.baseColor.dispose();
          set?.normal?.dispose();
          set?.orm?.dispose();
        }
      },
    };
    promise.then(
      (v) => {
        entry.value = v;
        if (entry.refs <= 0 && textureEntry === entry) {
          textureEntry = null;
          entry.dispose(v);
        }
      },
      () => {
        if (textureEntry === entry) textureEntry = null;
      },
    );
    textureEntry = entry;
  }
  textureEntry.refs++;
  return textureEntry.promise;
}

function releaseTextures(): void {
  const e = textureEntry;
  if (!e) return;
  e.refs--;
  if (e.refs <= 0) {
    textureEntry = null;
    if (e.value) e.dispose(e.value);
  }
}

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
  const releaseAll = (): void => {
    release(glbEntries, contract.modelUrl);
    release(animEntries, animUrl);
    releaseTextures();
  };
  let base: GLTF;
  let anims: AnimSource;
  let textures: LoadedTextureLibrary;
  try {
    [base, anims, textures] = await Promise.all([
      acquireGlb(contract.modelUrl, options.manager),
      acquireAnims(animUrl, options.manager),
      acquireTextures(options.manager),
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

/**
 * 預先下載指定角色共用資源（選角畫面可提早呼叫）；回傳的函式釋放這份預載參照。
 */
export async function preloadCharacterAssets(
  fighterIds: readonly FighterId[],
  manager?: THREE.LoadingManager,
): Promise<() => void> {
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
  tasks.push(acquireTextures(manager));
  held.push(releaseTextures);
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
  return { glb: glbEntries.size, anims: animEntries.size, textures: textureEntry !== null };
}

/** 強制釋放所有共享快取（離開遊戲或熱重載時）。已建立的實例仍需各自 dispose。 */
export function releaseCharacterCache(): void {
  for (const e of glbEntries.values()) if (e.value) e.dispose(e.value);
  for (const e of animEntries.values()) if (e.value) e.dispose(e.value);
  glbEntries.clear();
  animEntries.clear();
  if (textureEntry?.value) textureEntry.dispose(textureEntry.value);
  textureEntry = null;
  clearClipLibraryCache();
}
