/**
 * 外科醫師服裝與蒙皮外殼件：
 * - 女性基礎骨架（修長俐落）、青綠色短袖手術刷手服與長褲
 * - 藍色乳膠手套、白色醫護防滑鞋
 * - 外殼件：貼合式手術帽與外科口罩（無血腥表現，純潔專業醫護質感）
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

export const SURGEON_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_female',
  exposure: { forearms: true, upperArmsFromX: 0.36 },
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.6, metalness: 0 },
    top: { textureSet: 'cotton_fabric', tint: 'primary', roughness: 0.86, metalness: 0 },
    bottom: { textureSet: 'cotton_fabric', tint: 'primary', roughness: 0.86, metalness: 0 },
    shoes: { textureSet: 'rubber_plastic', tint: 'secondary', roughness: 0.42, metalness: 0.02 },
    gloves: { textureSet: 'rubber_plastic', tint: 'accent', roughness: 0.34, metalness: 0.04 },
  },
  shells: [
    {
      id: 'surgical_cap',
      region: 'custom',
      inflateMeters: 0.008,
      material: { textureSet: 'cotton_fabric', tint: 'primary', roughness: 0.85, metalness: 0 },
    },
    {
      id: 'surgical_mask',
      region: 'custom',
      inflateMeters: 0.007,
      material: { textureSet: 'cotton_fabric', tint: 'secondary', roughness: 0.88, metalness: 0 },
    },
  ],
};

export function buildSurgeonShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'surgical_cap',
      inflateMeters: 0.009,
      // 覆蓋額頭以上顱頂之手術帽（女性模型頭頂約 y = 1.767）
      select: (_x, y, z) => y >= 1.675 || (y >= 1.63 && z <= -0.02),
      colorAt: (_x, y, _z) => (y <= 1.69 ? palette.accent : palette.primary),
    },
    {
      id: 'surgical_mask',
      inflateMeters: 0.007,
      // 貼合鼻樑下至下巴之外科口罩
      select: (x, y, z) => y >= 1.545 && y <= 1.635 && z >= 0.025 && Math.abs(x) <= 0.085,
      colorAt: (_x, y, _z) => (y >= 1.622 ? palette.accent : palette.secondary),
    },
    {
      id: 'scrub_pocket_collar',
      inflateMeters: 0.006,
      // 刷手服 V 領滾邊與胸前口袋細節
      select: (x, y, z) =>
        (y >= 1.38 && y <= 1.46 && z >= 0.04 && Math.abs(x) <= 0.1) ||
        (y >= 1.24 && y <= 1.34 && z >= 0.07 && x >= 0.04 && x <= 0.12),
      colorAt: () => palette.secondary,
    },
  ];

  return buildMergedSkinnedShell(
    'surgeon',
    bodyMesh,
    classification,
    layers,
    'cotton_fabric',
    0.86,
    0.01,
    palette,
    textures,
    quality,
  );
}
