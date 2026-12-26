/**
 * 消防員服裝與蒙皮外殼件：
 * - 黃褐色厚重防火衣褲，胸、袖口、褲腳配螢光黃與銀色反光條帶
 * - 黑色防火手套與消防靴
 * - 外殼件：+2cm 厚重防火外套（衣身與下擺），塑造高大厚實輪廓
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

export const FIREFIGHTER_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_male',
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.65, metalness: 0 },
    top: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.85, metalness: 0.02 },
    bottom: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.85, metalness: 0.02 },
    shoes: { textureSet: 'leather', tint: 'secondary', roughness: 0.45, metalness: 0.08 },
    gloves: { textureSet: 'leather', tint: 'secondary', roughness: 0.5, metalness: 0.05 },
  },
  stripes: [
    // 胸口螢光黃 + 中央銀色反光條
    { region: 'top', centerY: 1.32, width: 0.07, color: 'accent' },
    { region: 'top', centerY: 1.32, width: 0.025, color: 'silver' },
    // 下擺反光條
    { region: 'top', centerY: 0.97, width: 0.06, color: 'accent' },
    { region: 'top', centerY: 0.97, width: 0.022, color: 'silver' },
    // 褲腳腳踝反光條
    { region: 'bottom', centerY: 0.28, width: 0.065, color: 'accent' },
    { region: 'bottom', centerY: 0.28, width: 0.024, color: 'silver' },
  ],
  shells: [
    {
      id: 'turnout_coat',
      region: 'top',
      inflateMeters: 0.02,
      material: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.84, metalness: 0.03 },
    },
  ],
  boneScale: {
    clavicle_l: 1.03,
    clavicle_r: 1.03,
    spine_03: 1.04,
  },
};

export function buildFirefighterShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'turnout_coat',
      inflateMeters: 0.02,
      // 厚重防火外套本體與下擺（含雙袖至手腕前）
      select: (x, y, _z, regionIdx) =>
        (regionIdx === 1 && y >= 0.92 && y <= 1.52) ||
        (y >= 0.74 && y <= 0.95 && Math.abs(x) <= 0.26),
      colorAt: (x, y, _z) => {
        // 外套胸口、下擺與袖口螢光黃＋銀色反光條
        const isChestBand = Math.abs(y - 1.32) < 0.038;
        const isHemBand = Math.abs(y - 0.82) < 0.036;
        const isCuffBand = Math.abs(x) >= 0.54 && Math.abs(x) <= 0.62;
        if (Math.abs(y - 1.32) < 0.014 || Math.abs(y - 0.82) < 0.013 || (Math.abs(x) >= 0.565 && Math.abs(x) <= 0.595)) {
          return '#E2E9EE';
        }
        if (isChestBand || isHemBand || isCuffBand) {
          return palette.accent;
        }
        // 領口與前襟拉鍊邊條
        if (y >= 1.46 || (Math.abs(x) < 0.025 && y >= 0.76)) {
          return palette.secondary;
        }
        return palette.primary;
      },
    },
  ];

  return buildMergedSkinnedShell(
    'firefighter',
    bodyMesh,
    classification,
    layers,
    'heavy_canvas',
    0.82,
    0.04,
    palette,
    textures,
    quality,
  );
}
