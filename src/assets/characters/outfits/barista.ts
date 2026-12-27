/**
 * 精品咖啡師服裝與蒙皮外殼：
 * - 女性基礎骨架、燕麥米白捲袖亞麻襯衫＋深色修身工作長褲＋防水棕色皮鞋＋赤手
 * - 外殼：深濃縮棕帆布拼接長圍裙（含胸前圍兜、銅扣環、口袋與腰間掛布）＋襯衫領口與捲袖口
 * - 外殼貼圖組為 heavy_canvas，與道具複合材質相同（法線表去重）
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildMergedSkinnedShell, type BuiltShellResult, type ShellLayerSpec } from './shellBuilder';

export const BARISTA_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_female',
  exposure: { hands: true, forearms: true },
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.62, metalness: 0 },
    top: { textureSet: 'cotton_fabric', tint: 'secondary', roughness: 0.86, metalness: 0 },
    bottom: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.88, metalness: 0.02 },
    shoes: { textureSet: 'leather', tint: 'secondary', roughness: 0.44, metalness: 0.08 },
    gloves: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.62, metalness: 0 },
  },
  shells: [
    {
      id: 'barista_apron',
      region: 'custom',
      inflateMeters: 0.014,
      material: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.78, metalness: 0.04 },
    },
    {
      id: 'barista_collar_cuffs',
      region: 'custom',
      inflateMeters: 0.008,
      material: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.84, metalness: 0.02 },
    },
    {
      id: 'barista_hair',
      region: 'custom',
      inflateMeters: 0.016,
      material: { textureSet: 'heavy_canvas', tint: 'none', roughness: 0.82, metalness: 0.02 },
    },
  ],
};

export function buildBaristaShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'barista_apron',
      inflateMeters: 0.014,
      // 胸前圍兜 + 過肩背帶 + 環腰繫帶 + 及膝前側長圍裙
      select: (x, y, z) =>
        (y >= 1.02 && y <= 1.38 && z >= 0.02 && Math.abs(x) <= 0.16) ||
        (y >= 1.32 && y <= 1.48 && Math.abs(Math.abs(x) - 0.095) <= 0.026) ||
        (y >= 0.94 && y <= 1.03 && Math.abs(x) <= 0.24) ||
        (y >= 0.5 && y <= 1.0 && z >= -0.04 && Math.abs(x) <= 0.24),
      colorAt: (x, y, z) => {
        // 胸前黃銅扣環與腰間口袋滾邊
        if (z > 0.04 && y >= 1.33 && y <= 1.38 && Math.abs(Math.abs(x) - 0.095) <= 0.024) return palette.accent;
        // 側面白色擦拭掛布（左胯側）
        if (x >= 0.12 && y >= 0.72 && y <= 0.96 && z >= 0.0) return palette.secondary;
        // 腰帶與前袋黃銅縫線
        if (y >= 0.96 && y <= 1.01) return palette.accent;
        if (z > 0.06 && y >= 0.78 && y <= 0.82 && Math.abs(x) <= 0.11) return palette.accent;
        return palette.primary;
      },
    },
    {
      id: 'barista_collar_cuffs',
      inflateMeters: 0.008,
      // 亞麻襯衫立領與捲袖袖口（前臂外露止於手肘上緣）
      select: (x, y, _z, regionIdx) =>
        (y >= 1.42 && y <= 1.5 && Math.abs(x) <= 0.11) ||
        (regionIdx === 1 && Math.abs(x) >= 0.34 && Math.abs(x) <= 0.44),
      colorAt: (_x, y) => (y >= 1.47 ? palette.accent : palette.secondary),
    },
    {
      id: 'barista_hair',
      inflateMeters: 0.016,
      // 咖啡師短髮與後腦盤髮髮冠（以 hairTint 著色）
      select: (_x, y, z) => y >= 1.67 || (y >= 1.57 && z <= 0.02),
      colorAt: () => palette.hairTint,
    },
  ];

  return buildMergedSkinnedShell(
    'barista',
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
