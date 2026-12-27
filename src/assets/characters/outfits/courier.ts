/**
 * 城市外送員服裝與蒙皮外殼：
 * - 輕盈女性骨架、炭黑機能內層
 * - 外殼：薄荷綠防風騎士外套（炭黑拼塊、銀反光條、腳踝束帶）
 * 外殼貼圖組為 rubber_plastic，與道具複合材質相同（法線表去重）。
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildMergedSkinnedShell, type BuiltShellResult, type ShellLayerSpec } from './shellBuilder';

const SILVER = '#E6EEF2';

export const COURIER_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_female',
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.62, metalness: 0 },
    top: { textureSet: 'cotton_fabric', tint: 'secondary', roughness: 0.84, metalness: 0.02 },
    bottom: { textureSet: 'cotton_fabric', tint: 'secondary', roughness: 0.82, metalness: 0.02 },
    shoes: { textureSet: 'rubber_plastic', tint: 'secondary', roughness: 0.48, metalness: 0.04 },
    gloves: { textureSet: 'rubber_plastic', tint: 'secondary', roughness: 0.46, metalness: 0.06 },
  },
  stripes: [
    { region: 'top', centerY: 1.16, width: 0.035, color: 'silver' },
    { region: 'bottom', centerY: 0.22, width: 0.04, color: 'accent' },
  ],
  shells: [
    {
      id: 'courier_rider_jacket',
      region: 'custom',
      inflateMeters: 0.012,
      material: { textureSet: 'rubber_plastic', tint: 'primary', roughness: 0.42, metalness: 0.06 },
    },
    {
      id: 'courier_ankle_band',
      region: 'custom',
      inflateMeters: 0.008,
      material: { textureSet: 'rubber_plastic', tint: 'accent', roughness: 0.4, metalness: 0.08 },
    },
  ],
};

export function buildCourierShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'courier_rider_jacket',
      inflateMeters: 0.012,
      select: (x, y, _z, regionIdx) => regionIdx === 1 && y >= 0.98 && y <= 1.48 && Math.abs(x) <= 0.3,
      colorAt: (x, y, z) => {
        if (Math.abs(y - 1.16) < 0.014 || Math.abs(y - 1.34) < 0.012) return SILVER;
        if (Math.abs(x) > 0.1 && z < 0.02) return palette.secondary;
        if (y >= 1.42) return palette.secondary;
        if (Math.abs(y - 1.08) < 0.02 && Math.abs(x) < 0.06) return palette.accent;
        return palette.primary;
      },
    },
    {
      id: 'courier_ankle_band',
      inflateMeters: 0.008,
      select: (_x, y, _z, regionIdx) => regionIdx === 2 && y >= 0.16 && y <= 0.26,
      colorAt: () => palette.accent,
    },
  ];

  return buildMergedSkinnedShell('courier', bodyMesh, classification, layers, 'rubber_plastic', 0.42, 0.06, palette, textures, quality);
}
