/**
 * 高壓電工服裝與蒙皮外殼：
 * - 高挑男體、亮黃阻燃防電弧上衣與深色長褲
 * - 外殼：高可視外套（黃銀反光帶與領口）
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildMergedSkinnedShell, type BuiltShellResult, type ShellLayerSpec } from './shellBuilder';

const SILVER = '#E4EAF0';

export const ELECTRICIAN_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_male',
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.64, metalness: 0 },
    top: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.8, metalness: 0.03 },
    bottom: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.86, metalness: 0.03 },
    shoes: { textureSet: 'rubber_plastic', tint: 'secondary', roughness: 0.55, metalness: 0.04 },
    gloves: { textureSet: 'rubber_plastic', tint: 'secondary', roughness: 0.5, metalness: 0.04 },
  },
  stripes: [
    { region: 'top', centerY: 1.28, width: 0.06, color: 'accent' },
    { region: 'top', centerY: 1.28, width: 0.02, color: 'silver' },
    { region: 'bottom', centerY: 0.32, width: 0.05, color: 'silver' },
  ],
  shells: [
    {
      id: 'electrician_arc_jacket',
      region: 'custom',
      inflateMeters: 0.014,
      material: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.78, metalness: 0.04 },
    },
  ],
};

export function buildElectricianShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'electrician_arc_jacket',
      inflateMeters: 0.014,
      select: (x, y, _z, regionIdx) =>
        (regionIdx === 1 && y >= 0.98 && y <= 1.5) || (y >= 0.78 && y <= 0.98 && Math.abs(x) <= 0.28),
      colorAt: (x, y) => {
        const chest = Math.abs(y - 1.28) < 0.04;
        const hem = Math.abs(y - 0.9) < 0.03;
        const cuff = Math.abs(x) >= 0.52 && Math.abs(x) <= 0.64;
        if (Math.abs(y - 1.28) < 0.012 || Math.abs(y - 0.9) < 0.012) return SILVER;
        if (chest || hem || cuff) return palette.accent;
        if (y >= 1.44) return palette.secondary;
        return palette.primary;
      },
    },
  ];

  return buildMergedSkinnedShell(
    'electrician',
    bodyMesh,
    classification,
    layers,
    'heavy_canvas',
    0.78,
    0.04,
    palette,
    textures,
    quality,
  );
}
