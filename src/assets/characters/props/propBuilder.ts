/**
 * 程序化 PBR 職業道具共用幾何與材質建構工具。
 *
 * 座標慣例（見 PIPELINE.md 與 types.ts）：
 * - 原點 = 握持點（或帽盔頭頂基準）
 * - +Y = 沿握柄指向作用端
 * - +Z = 打擊面／刃口／噴口朝向
 * - 單位 = 公尺；每件道具三角面 ≤ 3,000，且同角色所有道具共用 ≤ 2 個材質以符合效能預算。
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { QualityTier } from '../../../types/assets';
import type { FighterId } from '../../../types/combat';
import type { LoadedTextureLibrary } from '../materials/bodyMaterial';
import { attachRigFxToMaterial, usesNormalMaps } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette, TextureSetId } from '../materials/palettes';

/** 單件道具的建構描述（`props/<id>Props.ts` 匯出的套件內容）。 */
export interface PropBuildEntry {
  /** = roster `visual.props[].id` = manifest `PropAttachment.propId`。 */
  readonly id: string;
  /** 每角色只有這兩個共享材質：metal（brushed_metal）與 composite（套件指定的貼圖組）。 */
  readonly materialKind: 'metal' | 'composite';
  /** 以 vertex color 著色並合併為單一 BufferGeometry（原點 = 握點、+Y → 作用端、+Z → 打擊面）。 */
  readonly buildGeometry: (palette: ResolvedFighterPalette) => THREE.BufferGeometry;
  /** activeIn 期間於 `PropPlacement.pairedSocket` 另顯示一份共用幾何與材質的對稱件。 */
  readonly paired?: boolean;
  /** 建築工人安全帽霸體高光遮罩（其他職業不使用）。 */
  readonly markHardHat?: boolean;
}

/** 每位新增職業的道具套件：composite 貼圖組 + 道具清單（順序 = 建構順序）。 */
export interface FighterPropKit {
  readonly compositeTexture: TextureSetId;
  readonly defs: readonly PropBuildEntry[];
}

export interface ColoredPart {
  readonly geometry: THREE.BufferGeometry;
  readonly color: string;
}

/**
 * 將多個局部子幾何著色並合併為單一 BufferGeometry（單一 draw call）。
 * 呼叫後會自動 dispose 傳入的子幾何。
 */
export function mergeColoredParts(parts: readonly ColoredPart[]): THREE.BufferGeometry {
  const prepared: THREE.BufferGeometry[] = [];
  const c = new THREE.Color();

  for (const part of parts) {
    const g = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const pos = g.getAttribute('position');
    if (!g.getAttribute('uv')) {
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(pos.count * 2), 2));
    }
    // 僅保留 position / normal / uv，確保 mergeGeometries 屬性完全一致
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    c.set(part.color);
    const colors = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    prepared.push(g);
    part.geometry.dispose();
  }

  const merged = mergeGeometries(prepared, false);
  for (const g of prepared) g.dispose();
  if (!merged) {
    throw new Error('Failed to merge procedural prop geometries');
  }
  merged.computeBoundingSphere();
  return merged;
}

export function geometryTriangleCount(geometry: THREE.BufferGeometry): number {
  const index = geometry.getIndex();
  if (index) return index.count / 3;
  const pos = geometry.getAttribute('position');
  return pos ? pos.count / 3 : 0;
}

export interface PropMaterialPair {
  readonly metal: THREE.MeshStandardMaterial;
  readonly composite: THREE.MeshStandardMaterial;
}

/** 所有角色道具金屬材質共用的貼圖組（複合材質的組別依角色而定，見 `props/index.ts`）。 */
export const PROP_METAL_TEXTURE_SET: TextureSetId = 'brushed_metal';

export function createPropMaterialPair(
  fighterId: FighterId,
  compositeTextureId: TextureSetId,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): PropMaterialPair {
  const metalTex = textures[PROP_METAL_TEXTURE_SET];
  const compTex = textures[compositeTextureId] ?? textures.rubber_plastic;

  const metal = new THREE.MeshStandardMaterial({
    name: `Mat_PropMetal_${fighterId}`,
    color: 0xffffff,
    vertexColors: true,
    map: metalTex?.baseColor ?? null,
    normalMap: usesNormalMaps(quality) ? (metalTex?.normal ?? null) : null,
    roughnessMap: metalTex?.orm ?? null,
    aoMap: metalTex?.orm ?? null,
    metalness: 0.88,
    roughness: 0.36,
  });
  attachRigFxToMaterial(metal, palette.meterGlow);

  const composite = new THREE.MeshStandardMaterial({
    name: `Mat_PropComposite_${fighterId}`,
    color: 0xffffff,
    vertexColors: true,
    map: compTex?.baseColor ?? null,
    normalMap: usesNormalMaps(quality) ? (compTex?.normal ?? null) : null,
    roughnessMap: compTex?.orm ?? null,
    aoMap: compTex?.orm ?? null,
    metalness: 0.08,
    roughness: compositeTextureId === 'cotton_fabric' ? 0.88 : 0.44,
  });
  attachRigFxToMaterial(composite, palette.meterGlow);

  return { metal, composite };
}

export function makePropMesh(
  id: string,
  geometry: THREE.BufferGeometry,
  material: THREE.MeshStandardMaterial,
  quality: QualityTier,
): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `Prop_${id}`;
  mesh.castShadow = quality !== 'low';
  mesh.receiveShadow = true;
  mesh.userData.propId = id;
  return mesh;
}
