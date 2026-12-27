/**
 * 共用 PBR 貼圖庫按需載入（A8）：
 * - low 一張 normal 都不下載；medium／high 只抓該角色實際會取用 normal 的組別（leather、身體布料從不取用）。
 * - ref-count：最後一份參照歸還才 dispose；晚到的貼圖直接 dispose。
 * - 同一份快取上由 low 升到 high 只補抓缺的 normal，不重抓 baseColor／orm。
 * - NORMAL_MAP_TEXTURE_SETS 以真實 rig 的材質反查，避免與外殼／道具實作漂移。
 */

import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { CHARACTER_ASSETS } from '../../src/assets/characters/manifest';
import {
  NORMAL_MAP_TEXTURE_SETS,
  createTextureLibraryCache,
  normalTextureSetsFor,
  type TextureFetch,
} from '../../src/assets/characters/loader';
import type { LoadedTextureLibrary, LoadedTextureSet } from '../../src/assets/characters/materials/bodyMaterial';
import { TEXTURE_SETS, TEXTURE_SET_IDS, type TextureSetId } from '../../src/assets/characters/materials/palettes';
import { createCharacterRig } from '../../src/assets/characters/rig';
import type { QualityTier } from '../../src/types/assets';
import { FIGHTER_IDS, type FighterId } from '../../src/types/combat';
import { loadGltfWithoutImages } from './helpers/glb';
import { loadUal } from './helpers/rigFixture';

interface FakeNetwork {
  readonly fetch: TextureFetch;
  readonly requested: string[];
  readonly disposed: Map<string, number>;
  /** 延遲模式下手動放行所有待處理請求。 */
  flush(): Promise<void>;
  failNext(url: string): void;
}

function fakeNetwork(deferred = false): FakeNetwork {
  const requested: string[] = [];
  const disposed = new Map<string, number>();
  const pending: (() => void)[] = [];
  const failures = new Set<string>();
  const fetch: TextureFetch = (url) => {
    requested.push(url);
    return new Promise<THREE.Texture>((resolve, reject) => {
      const settle = (): void => {
        if (failures.delete(url)) {
          reject(new Error(`HTTP 404 ${url}`));
          return;
        }
        const tex = new THREE.Texture();
        tex.name = url;
        tex.addEventListener('dispose', () => disposed.set(url, (disposed.get(url) ?? 0) + 1));
        resolve(tex);
      };
      if (deferred) pending.push(settle);
      else settle();
    });
  };
  return {
    fetch,
    requested,
    disposed,
    async flush() {
      while (pending.length) pending.shift()?.();
      await new Promise((r) => setTimeout(r, 0));
    },
    failNext(url) {
      failures.add(url);
    },
  };
}

const NORMAL_URLS = new Set(TEXTURE_SET_IDS.map((id) => TEXTURE_SETS[id].normalUrl));
const isNormal = (url: string): boolean => NORMAL_URLS.has(url);
const normalUrlOf = (id: TextureSetId): string => TEXTURE_SETS[id].normalUrl;
const sorted = <T>(xs: Iterable<T>): T[] => [...xs].sort();

describe('normalTextureSetsFor（哪些組別要下載 normal）', () => {
  it('low 與未指定畫質：一張 normal 都不要', () => {
    expect(normalTextureSetsFor(FIGHTER_IDS, 'low')).toEqual([]);
    expect(normalTextureSetsFor(FIGHTER_IDS, undefined)).toEqual([]);
  });

  it('medium／high：只回傳實際被外殼或道具取用的組別，leather 永遠不在內', () => {
    for (const quality of ['medium', 'high'] as const) {
      expect(sorted(normalTextureSetsFor(['chef'], quality))).toEqual(['brushed_metal', 'cotton_fabric', 'heavy_canvas']);
      expect(sorted(normalTextureSetsFor(['surgeon'], quality))).toEqual(['brushed_metal', 'cotton_fabric', 'rubber_plastic']);
      expect(sorted(normalTextureSetsFor(FIGHTER_IDS, quality))).toEqual([
        'brushed_metal',
        'cotton_fabric',
        'heavy_canvas',
        'rubber_plastic',
      ]);
    }
  });
});

describe('createTextureLibraryCache（按需 normal + ref-count）', () => {
  it('low 畫質：只下載 5 組 baseColor／orm，零張 normal，且每組 normal 為 null', async () => {
    const net = fakeNetwork();
    const cache = createTextureLibraryCache(net.fetch);
    const lease = cache.acquire(normalTextureSetsFor(['chef', 'worker'], 'low'));
    const lib = await lease.library;
    expect(net.requested.filter(isNormal)).toEqual([]);
    expect(net.requested).toHaveLength(TEXTURE_SET_IDS.length * 2);
    for (const id of TEXTURE_SET_IDS) {
      expect(lib[id]?.baseColor).toBeInstanceOf(THREE.Texture);
      expect(lib[id]?.orm).toBeInstanceOf(THREE.Texture);
      expect(lib[id]?.normal).toBeNull();
    }
    expect(lib.cotton_fabric?.baseColor.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(lib.cotton_fabric?.orm?.colorSpace).toBe(THREE.NoColorSpace);
    lease.release();
  });

  it('high 畫質：只為使用到的組別下載 normal（chef 不抓 rubber_plastic；任何角色都不抓 leather）', async () => {
    const net = fakeNetwork();
    const cache = createTextureLibraryCache(net.fetch);
    const lease = cache.acquire(normalTextureSetsFor(['chef'], 'high'));
    const lib = await lease.library;
    expect(sorted(net.requested.filter(isNormal))).toEqual(
      sorted(['brushed_metal', 'cotton_fabric', 'heavy_canvas'] as const).map(normalUrlOf),
    );
    expect(lib.heavy_canvas?.normal).toBeInstanceOf(THREE.Texture);
    expect(lib.rubber_plastic?.normal).toBeNull();
    expect(lib.leather?.normal).toBeNull();
    expect(lib.heavy_canvas?.normal?.colorSpace).toBe(THREE.NoColorSpace);
    lease.release();

    const all = fakeNetwork();
    const allCache = createTextureLibraryCache(all.fetch);
    const allLease = allCache.acquire(normalTextureSetsFor(FIGHTER_IDS, 'high'));
    await allLease.library;
    expect(all.requested).not.toContain(normalUrlOf('leather'));
    expect(all.requested.filter(isNormal)).toHaveLength(4);
    allLease.release();
  });

  it('ref-count：兩次 acquire + 一次 release 仍保留貼圖，第二次 release 才全部 dispose（release 冪等）', async () => {
    const net = fakeNetwork();
    const cache = createTextureLibraryCache(net.fetch);
    const a = cache.acquire(normalTextureSetsFor(['firefighter'], 'high'));
    const b = cache.acquire(normalTextureSetsFor(['firefighter'], 'high'));
    await Promise.all([a.library, b.library]);
    expect(net.requested).toHaveLength(TEXTURE_SET_IDS.length * 2 + 3);
    a.release();
    a.release();
    expect(net.disposed.size).toBe(0);
    expect(cache.stats()).toMatchObject({ active: true, refs: 1 });
    b.release();
    expect(cache.stats()).toMatchObject({ active: false, refs: 0 });
    expect(net.disposed.size).toBe(net.requested.length);
    expect([...net.disposed.values()].every((n) => n === 1)).toBe(true);
  });

  it('low → high 升級：同一份快取只補抓缺的 normal，不重抓 baseColor／orm，也不留下 low 的舊 entry', async () => {
    const net = fakeNetwork();
    const cache = createTextureLibraryCache(net.fetch);
    const low = cache.acquire(normalTextureSetsFor(['surgeon'], 'low'));
    await low.library;
    const baseCount = net.requested.length;
    expect(baseCount).toBe(TEXTURE_SET_IDS.length * 2);

    const high = cache.acquire(normalTextureSetsFor(['surgeon'], 'high'));
    const lib = await high.library;
    const added = net.requested.slice(baseCount);
    expect(sorted(added)).toEqual(sorted(['brushed_metal', 'cotton_fabric', 'rubber_plastic'] as const).map(normalUrlOf));
    expect(lib.cotton_fabric?.normal).toBeInstanceOf(THREE.Texture);
    expect(cache.stats()).toMatchObject({ active: true, refs: 2, textures: baseCount + 3 });

    // 已快取：再要一次 high 不會有任何新請求
    const again = cache.acquire(normalTextureSetsFor(['surgeon'], 'high'));
    await again.library;
    expect(net.requested).toHaveLength(baseCount + 3);

    low.release();
    again.release();
    expect(net.disposed.size).toBe(0);
    high.release();
    expect(net.disposed.size).toBe(baseCount + 3);
    expect(new Set(net.requested).size).toBe(net.requested.length);
  });

  it('同時進行的 acquire 共用載入中的請求；全部歸還後才到的貼圖直接 dispose', async () => {
    const net = fakeNetwork(true);
    const cache = createTextureLibraryCache(net.fetch);
    const a = cache.acquire(normalTextureSetsFor(['worker'], 'high'));
    const b = cache.acquire(normalTextureSetsFor(['worker', 'chef'], 'medium'));
    expect(net.requested).toHaveLength(TEXTURE_SET_IDS.length * 2 + 4);
    expect(new Set(net.requested).size).toBe(net.requested.length);
    a.release();
    b.release();
    expect(cache.stats().active).toBe(false);
    await net.flush();
    await Promise.all([a.library, b.library]);
    expect(net.disposed.size).toBe(net.requested.length);
  });

  it('單張 normal 失敗只讓該次 acquire 失敗，之後只重抓那一張', async () => {
    const net = fakeNetwork();
    const cache = createTextureLibraryCache(net.fetch);
    const low = cache.acquire([]);
    await low.library;
    net.failNext(normalUrlOf('heavy_canvas'));
    const failed = cache.acquire(normalTextureSetsFor(['chef'], 'high'));
    await expect(failed.library).rejects.toThrow('HTTP 404');
    failed.release();
    const before = net.requested.length;
    const retry = cache.acquire(normalTextureSetsFor(['chef'], 'high'));
    const lib = await retry.library;
    expect(net.requested.slice(before)).toEqual([normalUrlOf('heavy_canvas')]);
    expect(lib.heavy_canvas?.normal).toBeInstanceOf(THREE.Texture);
    low.release();
    retry.release();
    expect(cache.stats().active).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// NORMAL_MAP_TEXTURE_SETS 與真實消費者（外殼、道具、身體材質）一致
// ---------------------------------------------------------------------------

function fullLibrary(): { lib: LoadedTextureLibrary; owner: Map<THREE.Texture, string> } {
  const owner = new Map<THREE.Texture, string>();
  const make = (id: TextureSetId, kind: string): THREE.Texture => {
    const t = new THREE.Texture();
    owner.set(t, `${id}:${kind}`);
    return t;
  };
  const lib: Partial<Record<TextureSetId, LoadedTextureSet>> = {};
  for (const id of TEXTURE_SET_IDS) lib[id] = { baseColor: make(id, 'baseColor'), normal: make(id, 'normal'), orm: make(id, 'orm') };
  return { lib, owner };
}

function normalMapGroups(root: THREE.Object3D, owner: Map<THREE.Texture, string>): { groups: string[]; bodyUsesLibraryNormal: boolean } {
  const groups = new Set<string>();
  let bodyUsesLibraryNormal = false;
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.material) return;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      const nm = (m as THREE.MeshStandardMaterial).normalMap;
      const tag = nm ? owner.get(nm) : undefined;
      if (!tag) continue;
      groups.add(tag.split(':')[0] ?? '');
      if (m.name.startsWith('Mat_Body_')) bodyUsesLibraryNormal = true;
    }
  });
  return { groups: sorted(groups), bodyUsesLibraryNormal };
}

describe('NORMAL_MAP_TEXTURE_SETS 對照真實 rig 材質', () => {
  let ual: Awaited<ReturnType<typeof loadUal>>;
  const templates = new Map<FighterId, THREE.Object3D>();

  beforeAll(async () => {
    ual = await loadUal();
    for (const fid of FIGHTER_IDS) templates.set(fid, (await loadGltfWithoutImages(CHARACTER_ASSETS[fid].modelUrl)).scene);
  }, 60_000);

  const build = (fid: FighterId, quality: QualityTier, textures: LoadedTextureLibrary) =>
    createCharacterRig(
      fid,
      { variant: 'primary', quality },
      {
        template: templates.get(fid) as THREE.Object3D,
        baseKey: CHARACTER_ASSETS[fid].modelUrl,
        ualClips: ual.clips,
        ualPelvisHeight: ual.pelvisHeight,
        textures,
      },
    );

  it.each(FIGHTER_IDS)('%s：high 取用的 normal 組別 = 表列；身體從不取用貼圖庫 normal；low 一張都不取用', (fid) => {
    const { lib, owner } = fullLibrary();
    const high = build(fid, 'high', lib);
    const used = normalMapGroups(high.root, owner);
    expect(used.groups).toEqual(sorted(NORMAL_MAP_TEXTURE_SETS[fid]));
    expect(used.bodyUsesLibraryNormal).toBe(false);
    high.dispose();

    const low = build(fid, 'low', lib);
    expect(normalMapGroups(low.root, owner).groups).toEqual([]);
    low.dispose();
  });

  it.each(FIGHTER_IDS)('%s：按需貼圖庫建出的 high rig 與全量貼圖庫取用相同的 normal 組別', async (fid) => {
    const net = fakeNetwork();
    const cache = createTextureLibraryCache(net.fetch);
    const lease = cache.acquire(normalTextureSetsFor([fid], 'high'));
    const lib = await lease.library;
    const owner = new Map<THREE.Texture, string>();
    for (const id of TEXTURE_SET_IDS) {
      const set = lib[id];
      if (set?.normal) owner.set(set.normal, `${id}:normal`);
    }
    const rig = build(fid, 'high', lib);
    expect(normalMapGroups(rig.root, owner).groups).toEqual(sorted(NORMAL_MAP_TEXTURE_SETS[fid]));
    rig.dispose();
    lease.release();
  });
});
