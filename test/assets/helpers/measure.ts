/**
 * 角色實測：以真實 GLB（移除貼圖）+ 標記過的假貼圖庫建立 high 畫質 rig，走訪全部 20 個 ActionState，
 * 取「任一動作同時可見」的最大 draw call／三角面，以及全動作材質聯集；檔案體積依實際下載集合計算。
 * manifest.ts 的 `measured` 以此為準（`test/assets/measured.test.ts` 逐欄比對）。
 */

import { readFileSync, statSync } from 'node:fs';
import * as THREE from 'three';
import { NORMAL_MAP_TEXTURE_SETS } from '../../../src/assets/characters/loader';
import { CHARACTER_ASSETS, CHARACTER_MANIFEST } from '../../../src/assets/characters/manifest';
import type { LoadedTextureLibrary, LoadedTextureSet } from '../../../src/assets/characters/materials/bodyMaterial';
import { TEXTURE_SETS, TEXTURE_SET_IDS, type TextureSetId } from '../../../src/assets/characters/materials/palettes';
import { createCharacterRig } from '../../../src/assets/characters/rig';
import type { CharacterRigInstanceExt } from '../../../src/assets/characters/types';
import type { CharacterAssetStats } from '../../../src/types/assets';
import { ACTION_STATES, LOOPING_ACTION_STATES, type ActionState, type FighterId } from '../../../src/types/combat';
import { imageSize, loadGltfWithoutImages, publicPath, readGlb } from './glb';
import { loadUal } from './rigFixture';

export interface MeasuredCharacter {
  readonly stats: CharacterAssetStats;
  /** 材質實際綁定的貼圖組（標準貼圖槽 + 身體布料混合用的 top 區）。 */
  readonly boundTextureSets: readonly TextureSetId[];
  /** 動作 → 同時可見 mesh 數（除錯用）。 */
  readonly drawsByAction: Readonly<Record<ActionState, number>>;
}

const MAP_SLOTS = ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap'] as const;

function taggedLibrary(): { lib: LoadedTextureLibrary; owner: Map<THREE.Texture, TextureSetId> } {
  const owner = new Map<THREE.Texture, TextureSetId>();
  const lib: Partial<Record<TextureSetId, LoadedTextureSet>> = {};
  for (const id of TEXTURE_SET_IDS) {
    const make = (): THREE.Texture => {
      const t = new THREE.Texture();
      owner.set(t, id);
      return t;
    };
    lib[id] = { baseColor: make(), normal: make(), orm: make() };
  }
  return { lib, owner };
}

const fileSize = (url: string): number => statSync(publicPath(url)).size;

/**
 * 單角色下載量：基礎 GLB + ual_core.glb + 貼圖庫 5 組 baseColor／ORM（loader 一律載入）
 * + high 畫質該角色 `NORMAL_MAP_TEXTURE_SETS` 的 normal（low 畫質更小）。
 */
export function characterFileBytes(fid: FighterId): number {
  const c = CHARACTER_ASSETS[fid];
  let bytes = [c.modelUrl, ...(c.animationUrls ?? [])].reduce((s, u) => s + fileSize(u), 0);
  for (const id of TEXTURE_SET_IDS) bytes += fileSize(TEXTURE_SETS[id].baseColorUrl) + fileSize(TEXTURE_SETS[id].ormUrl);
  for (const id of new Set(NORMAL_MAP_TEXTURE_SETS[fid])) bytes += fileSize(TEXTURE_SETS[id].normalUrl);
  return bytes;
}

/** 最大貼圖邊長：基礎 GLB 內嵌貼圖 + 貼圖庫 5 組 JPEG。 */
export function characterMaxTextureSize(fid: FighterId): number {
  const { json, bin } = readGlb(publicPath(CHARACTER_ASSETS[fid].modelUrl));
  let max = 0;
  for (const im of json.images ?? []) {
    const bv = im.bufferView === undefined ? undefined : json.bufferViews?.[im.bufferView];
    if (!bv) continue;
    const { width, height } = imageSize(bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength));
    max = Math.max(max, width, height);
  }
  for (const id of TEXTURE_SET_IDS) {
    for (const url of [TEXTURE_SETS[id].baseColorUrl, TEXTURE_SETS[id].normalUrl, TEXTURE_SETS[id].ormUrl]) {
      const { width, height } = imageSize(readFileSync(publicPath(url)));
      max = Math.max(max, width, height);
    }
  }
  return max;
}

function visibleStats(rig: CharacterRigInstanceExt, materials: Set<THREE.Material>, bones: Set<THREE.Bone>): { draws: number; tris: number } {
  let draws = 0;
  let tris = 0;
  rig.root.updateMatrixWorld(true);
  rig.root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    draws++;
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(m);
    const g = mesh.geometry;
    tris += Math.floor((g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3);
    const skinned = o as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) skinned.skeleton.bones.forEach((b) => bones.add(b));
  });
  return { draws, tris };
}

export async function measureCharacter(fid: FighterId): Promise<MeasuredCharacter> {
  const contract = CHARACTER_ASSETS[fid];
  const base = await loadGltfWithoutImages(contract.modelUrl);
  const ual = await loadUal();
  const { lib, owner } = taggedLibrary();
  const rig = createCharacterRig(
    fid,
    { variant: 'primary', quality: 'high' },
    { template: base.scene, baseKey: contract.modelUrl, ualClips: ual.clips, ualPelvisHeight: ual.pelvisHeight, textures: lib },
  );
  const materials = new Set<THREE.Material>();
  const bones = new Set<THREE.Bone>();
  const drawsByAction = {} as Record<ActionState, number>;
  let maxDraws = 0;
  let maxTris = 0;
  let instance = 1;
  for (const action of ACTION_STATES) {
    const looping = (LOOPING_ACTION_STATES as readonly ActionState[]).includes(action);
    rig.playState(
      {
        action,
        actionInstance: instance++,
        drive: looping ? { mode: 'timestep', timeScale: 1 } : { mode: 'normalized', progress: 0.5 },
        fadeSeconds: 0,
      },
      1 / 60,
    );
    const s = visibleStats(rig, materials, bones);
    drawsByAction[action] = s.draws;
    maxDraws = Math.max(maxDraws, s.draws);
    maxTris = Math.max(maxTris, s.tris);
  }
  const bound = new Set<TextureSetId>([CHARACTER_MANIFEST[fid].outfit.regions.top.textureSet as TextureSetId]);
  for (const m of materials) {
    for (const slot of MAP_SLOTS) {
      const tex = (m as THREE.MeshStandardMaterial)[slot];
      const id = tex ? owner.get(tex) : undefined;
      if (id) bound.add(id);
    }
  }
  rig.dispose();
  return {
    stats: {
      triangles: maxTris,
      drawCalls: maxDraws,
      materials: materials.size,
      bones: bones.size,
      maxTextureSize: characterMaxTextureSize(fid),
      fileBytes: characterFileBytes(fid),
    },
    boundTextureSets: [...bound].sort(),
    drawsByAction,
  };
}
