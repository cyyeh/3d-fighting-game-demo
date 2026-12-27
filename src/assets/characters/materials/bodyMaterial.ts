/**
 * 單一 Draw Call 身體五區 PBR 材質（skin / top / bottom / shoes / gloves）與條帶（反光條）系統。
 *
 * 做法：
 * 1. 依 `SkinnedMesh` 頂點的骨骼權重與靜止站姿高度（restY），為每個頂點計算所屬分區，
 *    並寫入 `color`（各區色票）、`aRegionParams`（x=clothBlend, y=roughness, z=metalness, w=stripeKind）
 *    三個精簡緩衝屬性。
 * 2. 保留 UBC 原本的皮膚 `map` / `normalMap` / `roughnessMap`，透過 `onBeforeCompile` 在同一
 *    `MeshStandardMaterial` 內依 `clothBlend` 混合四倍平鋪的 CC0 布料 PBR 貼圖，並在反光條帶區域疊加
 *    高能見度螢光黃／銀色反光條。
 * 3. 預留標準 `userData.rigFxUniforms`（`uHitFlash`、`uRimColor`、`uRimIntensity`），讓
 *    `materials/rigFx.ts` 可直接更新 uniform 而不會覆蓋 `onBeforeCompile`。
 */

import * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { FighterId } from '../../../types/combat';
import type { BodyExposure, BodyRegion, OutfitSpec, RegionMaterial, StripeBand } from '../types';
import type { ResolvedFighterPalette, TextureSetId } from './palettes';
import { resolveTintColor } from './palettes';

/** 單一貼圖組已載入的 Three.js 貼圖參考（色彩空間由 loader 設好：baseColor=sRGB、normal/orm=Linear）。 */
export interface LoadedTextureSet {
  readonly baseColor: THREE.Texture;
  readonly normal: THREE.Texture | null;
  readonly orm: THREE.Texture | null;
}

/**
 * 貼圖庫。`normal` 依需求載入：只有實際會用到該組法線貼圖的角色、且畫質允許法線貼圖時才非 null
 * （見 `loader.ts` 的 `NORMAL_MAP_TEXTURE_SETS`）；身體材質的布料混合只取 baseColor／orm，從不讀 `normal`。
 */
export type LoadedTextureLibrary = Readonly<Partial<Record<TextureSetId, LoadedTextureSet>>>;

/** 此畫質是否掛法線貼圖（low 一律不掛；loader 也據此決定要不要下載貼圖庫的 `normal`）。 */
export function usesNormalMaps(quality: QualityTier): boolean {
  return quality !== 'low';
}

/** 供 `materials/rigFx.ts` 讀寫的標準視覺旗標 uniform 介面。 */
export interface RigFxUniforms {
  uHitFlash: { value: number };
  uRimColor: { value: THREE.Color };
  uRimIntensity: { value: number };
}

export interface BodyVertexClassification {
  readonly regions: Uint8Array;
  readonly restY: Float32Array;
  readonly restPositions: Float32Array;
}

const REGION_INDEX: Readonly<Record<BodyRegion, number>> = {
  skin: 0,
  top: 1,
  bottom: 2,
  shoes: 3,
  gloves: 4,
};

function isHandBone(name: string): boolean {
  return (
    name === 'hand_l' ||
    name === 'hand_r' ||
    name.startsWith('index_') ||
    name.startsWith('middle_') ||
    name.startsWith('ring_') ||
    name.startsWith('pinky_') ||
    name.startsWith('thumb_')
  );
}

function isFootBone(name: string): boolean {
  return name.startsWith('foot_') || name.startsWith('ball_');
}

function isHeadBone(name: string): boolean {
  return name === 'Head' || name === 'neck_01';
}

function isLowerArmBone(name: string): boolean {
  return name === 'lowerarm_l' || name === 'lowerarm_r';
}

function isUpperArmBone(name: string): boolean {
  return name === 'upperarm_l' || name === 'upperarm_r' || name === 'clavicle_l' || name === 'clavicle_r';
}

function isLegBone(name: string): boolean {
  return name === 'thigh_l' || name === 'thigh_r' || name === 'calf_l' || name === 'calf_r';
}

/**
 * 依據骨骼權重與靜止站姿 Y 高度，判定 UBC 身體每個頂點的分區。
 * 袖長、赤手與短褲由 `OutfitSpec.exposure` 決定（主廚赤手捲袖、外科醫師短袖、拳擊手無袖短褲…）。
 */
export function classifyBodyVertices(
  mesh: THREE.SkinnedMesh,
  exposure: BodyExposure = {},
): BodyVertexClassification {
  const geom = mesh.geometry;
  const posAttr = geom.getAttribute('position');
  const skinIndexAttr = geom.getAttribute('skinIndex');
  const skinWeightAttr = geom.getAttribute('skinWeight');
  const bones = mesh.skeleton.bones;
  const count = posAttr.count;

  const regions = new Uint8Array(count);
  const restY = new Float32Array(count);
  const restPositions = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const px = posAttr.getX(i);
    const py = posAttr.getY(i);
    const pz = posAttr.getZ(i);
    restY[i] = py;
    restPositions[i * 3] = px;
    restPositions[i * 3 + 1] = py;
    restPositions[i * 3 + 2] = pz;

    let headW = 0;
    let handW = 0;
    let lowerArmW = 0;
    let upperArmW = 0;
    let footW = 0;
    let legW = 0;
    let pelvisW = 0;

    if (skinIndexAttr && skinWeightAttr) {
      for (let k = 0; k < 4; k++) {
        const w =
          k === 0
            ? skinWeightAttr.getX(i)
            : k === 1
              ? skinWeightAttr.getY(i)
              : k === 2
                ? skinWeightAttr.getZ(i)
                : skinWeightAttr.getW(i);
        if (w <= 0.001) continue;
        const bIdx =
          k === 0
            ? skinIndexAttr.getX(i)
            : k === 1
              ? skinIndexAttr.getY(i)
              : k === 2
                ? skinIndexAttr.getZ(i)
                : skinIndexAttr.getW(i);
        const boneName = bones[bIdx]?.name ?? '';
        if (isHeadBone(boneName)) headW += w;
        else if (isHandBone(boneName)) handW += w;
        else if (isLowerArmBone(boneName)) lowerArmW += w;
        else if (isUpperArmBone(boneName)) upperArmW += w;
        else if (isFootBone(boneName)) footW += w;
        else if (isLegBone(boneName)) legW += w;
        else if (boneName === 'pelvis') pelvisW += w;
      }
    }

    let region: BodyRegion = 'top';
    const absX = Math.abs(px);

    if (headW >= 0.45 || py >= 1.52) {
      region = 'skin';
    } else if (footW >= 0.35 || py <= 0.14) {
      region = 'shoes';
    } else if (handW >= 0.42 || absX >= 0.66) {
      // 赤手（例：主廚掌勺）為 skin，其餘戴手套（gloves）
      region = exposure.hands ? 'skin' : 'gloves';
    } else if (lowerArmW >= 0.45 && exposure.forearms) {
      // 捲袖／短袖露出前臂
      region = 'skin';
    } else if (upperArmW >= 0.5 && exposure.upperArmsFromX !== undefined && absX >= exposure.upperArmsFromX) {
      // 短袖止於上臂中段（外科 0.36）或無袖背心（0）
      region = 'skin';
    } else if (legW >= 0.45 && exposure.legsBelowY !== undefined && py < exposure.legsBelowY) {
      // 短褲以下外露
      region = 'skin';
    } else if (legW >= 0.45 || (pelvisW >= 0.5 && py < 0.96) || py < 0.92) {
      region = 'bottom';
    } else {
      region = 'top';
    }

    regions[i] = REGION_INDEX[region];
  }

  return { regions, restY, restPositions };
}

function getRegionHex(
  region: BodyRegion,
  matSpec: RegionMaterial,
  palette: ResolvedFighterPalette,
): string {
  if (region === 'skin') return palette.skinTint;
  if (region === 'shoes' && matSpec.tint === 'secondary') return palette.shoeTint;
  if (region === 'gloves' && matSpec.tint !== 'accent') return palette.gloveTint;
  return resolveTintColor(matSpec.tint, palette);
}

function matchStripe(
  regionIdx: number,
  py: number,
  stripes: readonly StripeBand[] | undefined,
): number {
  if (!stripes || stripes.length === 0) return 0;
  for (const band of stripes) {
    if (REGION_INDEX[band.region] !== regionIdx) continue;
    if (Math.abs(py - band.centerY) <= band.width * 0.5) {
      return band.color === 'silver' ? 2 : 1;
    }
  }
  return 0;
}

/**
 * 將五區配色與 PBR 參數寫入身體幾何頂點屬性，並建立支援布料混合與反光條帶的單一材質。
 */
export function applyBodyMaterial(
  mesh: THREE.SkinnedMesh,
  fighterId: FighterId,
  outfit: OutfitSpec,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): { material: THREE.MeshStandardMaterial; classification: BodyVertexClassification } {
  // 每個實例獨立複製幾何，避免修改快取模板
  const geom = mesh.geometry.clone();
  mesh.geometry = geom;

  const classification = classifyBodyVertices(mesh, outfit.exposure);
  const { regions, restY } = classification;
  const count = regions.length;

  const colorArr = new Float32Array(count * 3);
  const paramsArr = new Float32Array(count * 4);
  const tmpColor = new THREE.Color();

  const regionList: readonly BodyRegion[] = ['skin', 'top', 'bottom', 'shoes', 'gloves'];

  for (let i = 0; i < count; i++) {
    const rIdx = regions[i] ?? 0;
    const region = regionList[rIdx] ?? 'skin';
    const matSpec = outfit.regions[region];
    const stripeCode = matchStripe(rIdx, restY[i] ?? 0, outfit.stripes);

    if (stripeCode === 1) {
      tmpColor.set(palette.accent);
    } else if (stripeCode === 2) {
      tmpColor.set('#DCE4EA');
    } else {
      tmpColor.set(getRegionHex(region, matSpec, palette));
    }

    colorArr[i * 3] = tmpColor.r;
    colorArr[i * 3 + 1] = tmpColor.g;
    colorArr[i * 3 + 2] = tmpColor.b;

    const isSkin = region === 'skin';
    const clothBlend = isSkin ? 0 : 1;
    const roughness =
      stripeCode === 2 ? 0.25 : stripeCode === 1 ? 0.45 : (matSpec.roughness ?? (isSkin ? 0.65 : 0.85));
    const metalness = stripeCode === 2 ? 0.85 : (matSpec.metalness ?? 0);

    paramsArr[i * 4] = clothBlend;
    paramsArr[i * 4 + 1] = roughness;
    paramsArr[i * 4 + 2] = metalness;
    paramsArr[i * 4 + 3] = stripeCode;
  }

  geom.setAttribute('color', new THREE.BufferAttribute(colorArr, 3));
  geom.setAttribute('aRegionParams', new THREE.BufferAttribute(paramsArr, 4));

  const origMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const stdOrig = origMat instanceof THREE.MeshStandardMaterial ? origMat : null;

  const topTexId = outfit.regions.top.textureSet as TextureSetId;
  const clothSet = textures[topTexId] ?? textures.cotton_fabric ?? null;

  const material = new THREE.MeshStandardMaterial({
    name: `Mat_Body_${fighterId}`,
    color: 0xffffff,
    vertexColors: true,
    map: stdOrig?.map ?? null,
    // 皮膚法線來自 GLB 內嵌貼圖；布料組的 `normal` 不參與混合
    normalMap: usesNormalMaps(quality) ? (stdOrig?.normalMap ?? null) : null,
    roughnessMap: stdOrig?.roughnessMap ?? null,
    roughness: 1.0,
    metalness: 0.0,
  });

  const fxUniforms: RigFxUniforms = {
    uHitFlash: { value: 0 },
    uRimColor: { value: new THREE.Color(palette.meterGlow) },
    uRimIntensity: { value: 0 },
  };
  material.userData.rigFxUniforms = fxUniforms;

  const clothMap = clothSet?.baseColor ?? null;
  const clothOrm = clothSet?.orm ?? null;
  const hasClothMap = clothMap !== null;
  const hasClothOrm = clothOrm !== null;

  material.customProgramCacheKey = () =>
    `ubc_body_v1_${hasClothMap ? 1 : 0}_${hasClothOrm ? 1 : 0}_${quality}`;

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHitFlash = fxUniforms.uHitFlash;
    shader.uniforms.uRimColor = fxUniforms.uRimColor;
    shader.uniforms.uRimIntensity = fxUniforms.uRimIntensity;
    if (clothMap) shader.uniforms.uClothMap = { value: clothMap };
    if (clothOrm) shader.uniforms.uClothOrm = { value: clothOrm };

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aRegionParams;
varying vec4 vRegionParams;
varying vec2 vBodyUv;`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vRegionParams = aRegionParams;
#ifdef USE_UV
  vBodyUv = uv;
#else
  vBodyUv = vec2(0.0);
#endif`,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vRegionParams;
varying vec2 vBodyUv;
uniform float uHitFlash;
uniform vec3 uRimColor;
uniform float uRimIntensity;
${hasClothMap ? 'uniform sampler2D uClothMap;' : ''}
${hasClothOrm ? 'uniform sampler2D uClothOrm;' : ''}`,
      )
      .replace(
        '#include <map_fragment>',
        `#ifdef USE_MAP
  vec4 skinTexel = texture2D( map, vMapUv );
  vec3 clothAlbedo = vec3(0.86);
  ${hasClothMap ? 'clothAlbedo = texture2D( uClothMap, vBodyUv * 5.0 ).rgb;' : ''}
  vec3 baseTex = mix( skinTexel.rgb, clothAlbedo, vRegionParams.x );
  diffuseColor.rgb *= baseTex;
#endif`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = roughness;
#ifdef USE_ROUGHNESSMAP
  vec4 texelRoughness = texture2D( roughnessMap, vRoughnessMapUv );
  float skinRough = texelRoughness.g;
#else
  float skinRough = 0.65;
#endif
float clothRough = vRegionParams.y;
${hasClothOrm ? 'clothRough = clamp(vRegionParams.y * (0.65 + 0.55 * texture2D( uClothOrm, vBodyUv * 5.0 ).g), 0.15, 0.98);' : ''}
roughnessFactor = mix( skinRough, clothRough, vRegionParams.x );`,
      )
      .replace(
        '#include <metalnessmap_fragment>',
        `float metalnessFactor = vRegionParams.z;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
if (vRegionParams.w > 0.5) {
  totalEmissiveRadiance += diffuseColor.rgb * (vRegionParams.w > 1.5 ? 0.16 : 0.22);
}
vec3 viewDirFx = normalize( vViewPosition );
float rimFx = pow( 1.0 - clamp( abs( dot( normalize( normal ), viewDirFx ) ), 0.0, 1.0 ), 2.6 );
totalEmissiveRadiance += uRimColor * (rimFx * uRimIntensity);
totalEmissiveRadiance += vec3(0.95) * uHitFlash;`,
      );
  };

  mesh.material = material;
  return { material, classification };
}

/**
 * 為標準外殼或道具材質掛載共用視覺旗標 uniform（uHitFlash、uRimColor、uRimIntensity），
 * 並保持原本 PBR 貼圖與單一 draw call。
 */
export function attachRigFxToMaterial(
  material: THREE.MeshStandardMaterial,
  defaultRimHex: string,
  extraEmissiveBoost = 0,
): RigFxUniforms {
  const fxUniforms: RigFxUniforms = {
    uHitFlash: { value: 0 },
    uRimColor: { value: new THREE.Color(defaultRimHex) },
    uRimIntensity: { value: 0 },
  };
  material.userData.rigFxUniforms = fxUniforms;
  material.customProgramCacheKey = () => `rig_fx_std_v1_${extraEmissiveBoost > 0 ? 1 : 0}`;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHitFlash = fxUniforms.uHitFlash;
    shader.uniforms.uRimColor = fxUniforms.uRimColor;
    shader.uniforms.uRimIntensity = fxUniforms.uRimIntensity;
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
uniform float uHitFlash;
uniform vec3 uRimColor;
uniform float uRimIntensity;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
vec3 viewDirFx = normalize( vViewPosition );
float rimFx = pow( 1.0 - clamp( abs( dot( normalize( normal ), viewDirFx ) ), 0.0, 1.0 ), 2.6 );
totalEmissiveRadiance += uRimColor * (rimFx * uRimIntensity);
totalEmissiveRadiance += vec3(0.95) * uHitFlash;`,
      );
  };
  return fxUniforms;
}
