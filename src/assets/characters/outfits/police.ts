/**
 * 鎮暴警員服裝與蒙皮外殼：
 * - 厚實男體（鎖骨與上胸略放大）、藏青防割勤務服
 * - 外殼：模組化戰術背心（銀反光條與金色徽章）、勤務腰帶、護膝
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildMergedSkinnedShell, type BuiltShellResult, type ShellLayerSpec } from './shellBuilder';

const SILVER = '#E6EEF2';

export const POLICE_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_male',
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.66, metalness: 0 },
    top: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.84, metalness: 0.03 },
    bottom: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.86, metalness: 0.03 },
    shoes: { textureSet: 'leather', tint: 'secondary', roughness: 0.46, metalness: 0.12 },
    gloves: { textureSet: 'leather', tint: 'secondary', roughness: 0.52, metalness: 0.06 },
  },
  stripes: [
    { region: 'top', centerY: 1.22, width: 0.045, color: 'silver' },
    { region: 'bottom', centerY: 0.3, width: 0.04, color: 'accent' },
  ],
  shells: [
    {
      id: 'police_tac_vest',
      region: 'custom',
      inflateMeters: 0.016,
      material: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.78, metalness: 0.06 },
    },
    {
      id: 'police_duty_belt',
      region: 'custom',
      inflateMeters: 0.02,
      material: { textureSet: 'leather', tint: 'secondary', roughness: 0.55, metalness: 0.1 },
    },
    {
      id: 'police_knee_pads',
      region: 'custom',
      inflateMeters: 0.012,
      material: { textureSet: 'rubber_plastic', tint: 'secondary', roughness: 0.48, metalness: 0.08 },
    },
  ],
  boneScale: {
    clavicle_l: 1.06,
    clavicle_r: 1.06,
    spine_02: 1.04,
    spine_03: 1.06,
  },
};

export function buildPoliceShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'police_tac_vest',
      inflateMeters: 0.016,
      select: (x, y, _z, regionIdx) => regionIdx === 1 && y >= 1.02 && y <= 1.5 && Math.abs(x) <= 0.28,
      colorAt: (x, y, z) => {
        if (Math.abs(y - 1.18) < 0.016 || Math.abs(y - 1.34) < 0.014) return SILVER;
        if (z > 0.08 && x > 0.02 && x < 0.1 && y > 1.28 && y < 1.4) return palette.accent;
        if (y >= 1.44) return palette.secondary;
        return palette.primary;
      },
    },
    {
      id: 'police_duty_belt',
      inflateMeters: 0.022,
      select: (x, y) => y >= 0.9 && y <= 1.0 && Math.abs(x) <= 0.26,
      colorAt: (x, _y, z) => (z > 0.06 && Math.abs(x) < 0.045 ? palette.accent : '#1A1C20'),
    },
    {
      id: 'police_knee_pads',
      inflateMeters: 0.012,
      select: (x, y, z) => y >= 0.4 && y <= 0.58 && Math.abs(x) >= 0.06 && Math.abs(x) <= 0.22 && z > -0.06,
      colorAt: (_x, y) => (Math.abs(y - 0.49) < 0.015 ? SILVER : '#2A3038'),
    },
  ];

  return buildMergedSkinnedShell('police', bodyMesh, classification, layers, 'heavy_canvas', 0.76, 0.06, palette, textures, quality);
}
