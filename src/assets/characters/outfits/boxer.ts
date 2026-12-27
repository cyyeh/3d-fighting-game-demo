/**
 * 職業拳擊手服裝與蒙皮外殼：
 * - 精實寬肩男性體格（鎖骨與上胸略放大）、無袖訓練背心＋緞面拳擊短褲＋高筒繫帶拳擊靴
 * - 外殼：無袖賽場背心（側邊對比條紋）、寬腰封緞面短褲、高筒繫帶拳擊靴筒
 * - 外殼貼圖組為 cotton_fabric（緞面運動布料微光澤）
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildMergedSkinnedShell, type BuiltShellResult, type ShellLayerSpec } from './shellBuilder';

export const BOXER_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_male',
  exposure: { forearms: true, upperArmsFromX: 0, legsBelowY: 0.62 },
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.62, metalness: 0 },
    top: { textureSet: 'cotton_fabric', tint: 'primary', roughness: 0.68, metalness: 0.04 },
    bottom: { textureSet: 'cotton_fabric', tint: 'primary', roughness: 0.56, metalness: 0.06 },
    shoes: { textureSet: 'leather', tint: 'secondary', roughness: 0.44, metalness: 0.08 },
    gloves: { textureSet: 'cotton_fabric', tint: 'secondary', roughness: 0.82, metalness: 0 },
  },
  stripes: [
    { region: 'top', centerY: 1.38, width: 0.032, color: 'accent' },
    { region: 'bottom', centerY: 0.66, width: 0.04, color: 'accent' },
  ],
  shells: [
    {
      id: 'boxer_tank_top',
      region: 'custom',
      inflateMeters: 0.011,
      material: { textureSet: 'cotton_fabric', tint: 'primary', roughness: 0.54, metalness: 0.06 },
    },
    {
      id: 'boxer_shorts',
      region: 'custom',
      inflateMeters: 0.019,
      material: { textureSet: 'cotton_fabric', tint: 'primary', roughness: 0.48, metalness: 0.08 },
    },
    {
      id: 'boxer_high_boots',
      region: 'custom',
      inflateMeters: 0.01,
      material: { textureSet: 'cotton_fabric', tint: 'secondary', roughness: 0.46, metalness: 0.06 },
    },
  ],
  boneScale: {
    clavicle_l: 1.05,
    clavicle_r: 1.05,
    spine_03: 1.04,
  },
};

export function buildBoxerShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'boxer_tank_top',
      inflateMeters: 0.011,
      // 無袖拳擊背心（軀幹範圍，側邊象牙白與金邊賽場條紋）
      select: (x, y, _z, regionIdx) => regionIdx === 1 && y >= 1.0 && y <= 1.49 && Math.abs(x) <= 0.23,
      colorAt: (x, y, z) => {
        if (Math.abs(x) >= 0.145) return Math.abs(x) >= 0.175 ? palette.accent : palette.secondary;
        if (y >= 1.43 && z > 0.02 && Math.abs(x) < 0.1) return palette.accent;
        if (z > 0.08 && Math.abs(y - 1.32) < 0.02 && Math.abs(x) < 0.08) return palette.secondary;
        return palette.primary;
      },
    },
    {
      id: 'boxer_shorts',
      inflateMeters: 0.019,
      // 寬鬆緞面拳擊短褲＋寬腰封（覆蓋骨盆至膝上）
      select: (x, y) => y >= 0.62 && y <= 1.03 && Math.abs(x) <= 0.28,
      colorAt: (x, y) => {
        if (y >= 0.94) return Math.abs(y - 0.985) < 0.016 ? palette.accent : palette.secondary;
        if (y <= 0.655) return palette.accent;
        if (Math.abs(x) >= 0.165) return palette.secondary;
        return palette.primary;
      },
    },
    {
      id: 'boxer_high_boots',
      inflateMeters: 0.01,
      // 高筒繫帶輕量拳擊靴（小腿下段至腳踝，前側白鞋帶＋金邊靴口）
      select: (x, y) => y >= 0.12 && y <= 0.36 && Math.abs(x) <= 0.24,
      colorAt: (x, y, z) => {
        if (y >= 0.335) return palette.accent;
        if (z > 0.045 && Math.abs(Math.abs(x) - 0.11) < 0.022) return palette.secondary;
        return palette.shoeTint;
      },
    },
  ];

  return buildMergedSkinnedShell(
    'boxer',
    bodyMesh,
    classification,
    layers,
    'cotton_fabric',
    0.52,
    0.06,
    palette,
    textures,
    quality,
  );
}
