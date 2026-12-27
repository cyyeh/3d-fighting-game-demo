/**
 * 化學研究員服裝與蒙皮外殼：
 * - 女性基礎骨架、深海藍防凍高領內搭＋深色機能長褲＋低溫防護手套＋無塵實驗靴
 * - 外殼：長版防潑濺化學實驗袍（開襟前衩、深色翻領、胸前低溫安全徽章、袖口與下擺冰藍警示線）
 * - 外殼貼圖組為 cotton_fabric
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildMergedSkinnedShell, type BuiltShellResult, type ShellLayerSpec } from './shellBuilder';

export const SCIENTIST_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_female',
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.6, metalness: 0 },
    top: { textureSet: 'cotton_fabric', tint: 'secondary', roughness: 0.82, metalness: 0.02 },
    bottom: { textureSet: 'cotton_fabric', tint: 'secondary', roughness: 0.84, metalness: 0.02 },
    shoes: { textureSet: 'rubber_plastic', tint: 'secondary', roughness: 0.42, metalness: 0.04 },
    gloves: { textureSet: 'rubber_plastic', tint: 'secondary', roughness: 0.36, metalness: 0.05 },
  },
  stripes: [
    { region: 'bottom', centerY: 0.24, width: 0.032, color: 'accent' },
  ],
  shells: [
    {
      id: 'scientist_lab_coat',
      region: 'custom',
      inflateMeters: 0.015,
      material: { textureSet: 'cotton_fabric', tint: 'primary', roughness: 0.72, metalness: 0.03 },
    },
    {
      id: 'scientist_hair',
      region: 'custom',
      inflateMeters: 0.016,
      material: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.8, metalness: 0.02 },
    },
  ],
};

export function buildScientistShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'scientist_lab_coat',
      inflateMeters: 0.015,
      // 長版化學實驗袍：包覆上身雙袖與及膝袍擺（下擺前中開衩，露出深海藍內搭）
      select: (x, y, z, regionIdx) =>
        (regionIdx === 1 && y >= 0.94 && y <= 1.49 && Math.abs(x) <= 0.62) ||
        (y >= 0.52 && y <= 0.98 && Math.abs(x) <= 0.28 && !(z > 0.075 && Math.abs(x) < 0.038)),
      colorAt: (x, y, z) => {
        // 胸骨上方收窄 V 字領口（避開胸側區塊）
        if (z > 0.035 && y >= 1.38 && y <= 1.49 && Math.abs(x) <= 0.02 + (y - 1.38) * 0.52) {
          return palette.secondary;
        }
        // 左胸低溫安全識別章
        if (z > 0.065 && x >= 0.05 && x <= 0.125 && y >= 1.25 && y <= 1.34) {
          return palette.accent;
        }
        // 袍擺下緣與袖口冰藍防凍滾邊
        if (y >= 0.52 && y <= 0.565) return palette.accent;
        if (Math.abs(x) >= 0.53 && Math.abs(x) <= 0.6) return palette.accent;
        // 腰際實驗袍大口袋邊線
        if (z > 0.04 && Math.abs(y - 0.88) < 0.014 && Math.abs(x) >= 0.07 && Math.abs(x) <= 0.18) {
          return palette.secondary;
        }
        return palette.primary;
      },
    },
    {
      id: 'scientist_hair',
      inflateMeters: 0.016,
      // 研究員俐落後束髮冠（以 hairTint 著色）
      select: (_x, y, z) => y >= 1.67 || (y >= 1.58 && z <= 0.018),
      colorAt: () => palette.hairTint,
    },
  ];

  return buildMergedSkinnedShell(
    'scientist',
    bodyMesh,
    classification,
    layers,
    'cotton_fabric',
    0.72,
    0.03,
    palette,
    textures,
    quality,
  );
}
