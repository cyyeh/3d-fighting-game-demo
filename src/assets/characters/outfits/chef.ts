/**
 * 中華主廚服裝與蒙皮外殼件：
 * - 白色雙排扣廚師服（捲袖露前臂）、黑色長褲、黑色防滑廚師鞋、赤手掌勺
 * - 外殼件：黑色及膝圍裙、頸間紅色領巾、雙排扣襟線細節
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import {
  buildMergedSkinnedShell,
  type BuiltShellResult,
  type ShellLayerSpec,
} from './shellBuilder';

export const CHEF_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_male',
  exposure: { hands: true, forearms: true },
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.62, metalness: 0 },
    top: { textureSet: 'cotton_fabric', tint: 'primary', roughness: 0.88, metalness: 0 },
    bottom: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.9, metalness: 0 },
    shoes: { textureSet: 'leather', tint: 'secondary', roughness: 0.52, metalness: 0.05 },
    gloves: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.62, metalness: 0 },
  },
  shells: [
    {
      id: 'chef_apron',
      region: 'custom',
      inflateMeters: 0.012,
      material: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.88, metalness: 0 },
    },
    {
      id: 'chef_neckerchief',
      region: 'custom',
      inflateMeters: 0.015,
      material: { textureSet: 'cotton_fabric', tint: 'accent', roughness: 0.82, metalness: 0 },
    },
  ],
};

export function buildChefShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'chef_apron',
      inflateMeters: 0.012,
      // 及膝圍裙（前側與兩側包覆 + 腰帶繞後）
      select: (x, y, z) =>
        (y >= 0.56 && y <= 1.05 && z >= -0.04 && Math.abs(x) <= 0.24) ||
        (y >= 0.96 && y <= 1.04 && Math.abs(x) <= 0.24),
      colorAt: (_x, y, _z) => (y >= 0.99 && y <= 1.02 ? palette.accent : palette.secondary),
    },
    {
      id: 'chef_double_breast',
      inflateMeters: 0.008,
      // 前胸雙排扣襟片（兩側暗色鈕扣節奏）
      select: (x, y, z) => y >= 1.1 && y <= 1.46 && z >= 0.06 && Math.abs(x) <= 0.14,
      colorAt: (x, y, _z) => {
        const isButtonCol = Math.abs(Math.abs(x) - 0.065) < 0.018;
        const isButtonRow =
          Math.abs(y - 1.18) < 0.016 ||
          Math.abs(y - 1.28) < 0.016 ||
          Math.abs(y - 1.38) < 0.016;
        return isButtonCol && isButtonRow ? palette.secondary : palette.primary;
      },
    },
    {
      id: 'chef_neckerchief',
      inflateMeters: 0.015,
      // 頸間紅色領巾
      select: (x, y, z) => y >= 1.45 && y <= 1.56 && Math.abs(x) <= 0.12 && z >= -0.1,
      colorAt: () => palette.accent,
    },
  ];

  return buildMergedSkinnedShell(
    'chef',
    bodyMesh,
    classification,
    layers,
    'heavy_canvas',
    0.86,
    0.02,
    palette,
    textures,
    quality,
  );
}
