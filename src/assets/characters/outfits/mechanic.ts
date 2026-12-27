/**
 * 汽修技師服裝與蒙皮外殼：
 * - 女性骨架、靛藍油污連身工作服與米白工裝背心
 * - 外殼：工裝背心（紅飾條）、工具腰帶與髮冠
 * - 袖口綁腰：前臂與上臂外露
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildMergedSkinnedShell, type BuiltShellResult, type ShellLayerSpec } from './shellBuilder';

export const MECHANIC_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_female',
  exposure: { forearms: true, upperArmsFromX: 0 },
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.64, metalness: 0 },
    top: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.86, metalness: 0.02 },
    bottom: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.88, metalness: 0.02 },
    shoes: { textureSet: 'leather', tint: 'secondary', roughness: 0.5, metalness: 0.14 },
    gloves: { textureSet: 'leather', tint: 'accent', roughness: 0.55, metalness: 0.05 },
  },
  stripes: [{ region: 'top', centerY: 1.22, width: 0.03, color: 'accent' }],
  shells: [
    {
      id: 'mechanic_shop_vest',
      region: 'custom',
      inflateMeters: 0.012,
      material: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.8, metalness: 0.03 },
    },
    {
      id: 'mechanic_tool_belt',
      region: 'custom',
      inflateMeters: 0.018,
      material: { textureSet: 'leather', tint: 'secondary', roughness: 0.52, metalness: 0.1 },
    },
    {
      id: 'mechanic_hair',
      region: 'custom',
      inflateMeters: 0.016,
      material: { textureSet: 'heavy_canvas', tint: 'none', roughness: 0.8, metalness: 0.02 },
    },
  ],
};

export function buildMechanicShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'mechanic_shop_vest',
      inflateMeters: 0.018,
      select: (x, y, z, regionIdx) => regionIdx === 1 && y >= 0.98 && y <= 1.5 && Math.abs(x) <= 0.28 && z > -0.14,
      colorAt: (_x, y, z) => (Math.abs(y - 1.18) < 0.012 && z > 0.02 ? palette.accent : palette.secondary),
    },
    {
      id: 'mechanic_tool_belt',
      inflateMeters: 0.02,
      select: (x, y) => y >= 0.9 && y <= 0.99 && Math.abs(x) <= 0.24,
      colorAt: (x, _y, z) => (z > 0.05 && Math.abs(x) > 0.06 ? '#3A2A22' : '#241810'),
    },
    {
      id: 'mechanic_hair',
      inflateMeters: 0.016,
      select: (_x, y, z) => y >= 1.67 || (y >= 1.6 && z <= 0.02),
      colorAt: () => palette.hairTint,
    },
  ];

  return buildMergedSkinnedShell('mechanic', bodyMesh, classification, layers, 'heavy_canvas', 0.8, 0.04, palette, textures, quality);
}
