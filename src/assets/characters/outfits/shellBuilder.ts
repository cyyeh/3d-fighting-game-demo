/**
 * 蒙皮外殼件產生器：從 UBC 身體網格篩選頂點子集，沿法線外推並沿用同一副 Skeleton。
 * 每位角色的所有外殼件合併成單一 SkinnedMesh（1 draw call、1 材質），支援頂點著色與條帶。
 */

import * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import { attachRigFxToMaterial, usesNormalMaps } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette, TextureSetId } from '../materials/palettes';

export interface ShellLayerSpec {
  readonly id: string;
  readonly inflateMeters: number;
  /** 回傳該頂點是否屬於此外殼層。 */
  readonly select: (x: number, y: number, z: number, regionIdx: number) => boolean;
  /** 回傳該頂點著色（支援反光條或領口邊飾）。 */
  readonly colorAt: (x: number, y: number, z: number) => string;
}

export interface BuiltShellResult {
  readonly mesh: THREE.SkinnedMesh;
  readonly material: THREE.MeshStandardMaterial;
  readonly triangleCount: number;
}

/**
 * 依多個外殼層定義，從身體網格抽出對應三角形並合併成單一蒙皮外殼 SkinnedMesh。
 */
export function buildMergedSkinnedShell(
  name: string,
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  layers: readonly ShellLayerSpec[],
  textureSetId: TextureSetId,
  roughness: number,
  metalness: number,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const src = bodyMesh.geometry;
  const posAttr = src.getAttribute('position');
  const normAttr = src.getAttribute('normal');
  const uvAttr = src.getAttribute('uv');
  const skinIdxAttr = src.getAttribute('skinIndex');
  const skinWtAttr = src.getAttribute('skinWeight');
  const srcIndex = src.getIndex();

  if (!posAttr || !normAttr || !skinIdxAttr || !skinWtAttr) return null;

  const outPositions: number[] = [];
  const outNormals: number[] = [];
  const outUvs: number[] = [];
  const outColors: number[] = [];
  const outSkinIdx: number[] = [];
  const outSkinWt: number[] = [];
  const outIndices: number[] = [];

  const tmpColor = new THREE.Color();
  const triCountSrc = srcIndex ? srcIndex.count / 3 : posAttr.count / 3;

  for (const layer of layers) {
    const remap = new Map<number, number>();
    const selected = new Uint8Array(posAttr.count);
    for (let v = 0; v < posAttr.count; v++) {
      const x = classification.restPositions[v * 3] ?? 0;
      const y = classification.restPositions[v * 3 + 1] ?? 0;
      const z = classification.restPositions[v * 3 + 2] ?? 0;
      const r = classification.regions[v] ?? 0;
      if (layer.select(x, y, z, r)) selected[v] = 1;
    }

    const pushVertex = (v: number): number => {
      const existing = remap.get(v);
      if (existing !== undefined) return existing;
      const newIdx = outPositions.length / 3;
      remap.set(v, newIdx);

      const nx = normAttr.getX(v);
      const ny = normAttr.getY(v);
      const nz = normAttr.getZ(v);
      const px = posAttr.getX(v) + nx * layer.inflateMeters;
      const py = posAttr.getY(v) + ny * layer.inflateMeters;
      const pz = posAttr.getZ(v) + nz * layer.inflateMeters;

      outPositions.push(px, py, pz);
      outNormals.push(nx, ny, nz);
      outUvs.push(uvAttr ? uvAttr.getX(v) * 4 : 0, uvAttr ? uvAttr.getY(v) * 4 : 0);

      tmpColor.set(
        layer.colorAt(
          classification.restPositions[v * 3] ?? 0,
          classification.restPositions[v * 3 + 1] ?? 0,
          classification.restPositions[v * 3 + 2] ?? 0,
        ),
      );
      outColors.push(tmpColor.r, tmpColor.g, tmpColor.b);

      outSkinIdx.push(
        skinIdxAttr.getX(v),
        skinIdxAttr.getY(v),
        skinIdxAttr.getZ(v),
        skinIdxAttr.getW(v),
      );
      outSkinWt.push(
        skinWtAttr.getX(v),
        skinWtAttr.getY(v),
        skinWtAttr.getZ(v),
        skinWtAttr.getW(v),
      );
      return newIdx;
    };

    for (let t = 0; t < triCountSrc; t++) {
      const i0 = srcIndex ? srcIndex.getX(t * 3) : t * 3;
      const i1 = srcIndex ? srcIndex.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = srcIndex ? srcIndex.getX(t * 3 + 2) : t * 3 + 2;
      if (selected[i0] && selected[i1] && selected[i2]) {
        outIndices.push(pushVertex(i0), pushVertex(i1), pushVertex(i2));
      }
    }
  }

  if (outIndices.length === 0) return null;

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(outPositions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(outNormals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(outUvs, 2));
  geom.setAttribute('color', new THREE.Float32BufferAttribute(outColors, 3));
  geom.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(outSkinIdx, 4));
  geom.setAttribute('skinWeight', new THREE.Float32BufferAttribute(outSkinWt, 4));
  geom.setIndex(outIndices);
  geom.computeBoundingSphere();

  const tex = textures[textureSetId];
  const material = new THREE.MeshStandardMaterial({
    name: `Mat_Shell_${name}`,
    color: 0xffffff,
    vertexColors: true,
    map: tex?.baseColor ?? null,
    normalMap: usesNormalMaps(quality) ? (tex?.normal ?? null) : null,
    roughnessMap: tex?.orm ?? null,
    aoMap: tex?.orm ?? null,
    roughness,
    metalness,
    side: THREE.DoubleSide,
  });
  attachRigFxToMaterial(material, palette.meterGlow);

  const skinned = new THREE.SkinnedMesh(geom, material);
  skinned.name = `Shell_${name}`;
  skinned.castShadow = quality !== 'low';
  skinned.receiveShadow = true;
  skinned.bind(bodyMesh.skeleton, bodyMesh.bindMatrix);

  return {
    mesh: skinned,
    material,
    triangleCount: outIndices.length / 3,
  };
}
