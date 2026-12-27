/**
 * 伐木工服裝與蒙皮外殼：
 * - 魁梧寬肩男性體格（clavicle / spine 放大 1.06–1.08）、米卡其重磅工作褲、牛皮手套與綁帶伐木靴
 * - 外殼：紅黑（或深綠黑）格紋法蘭絨厚襯衫（程序化棋盤格頂點色）、皮革吊帶＋工作腰帶、前腿防割護腿片
 * - 外殼貼圖組為 heavy_canvas
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildMergedSkinnedShell, type BuiltShellResult, type ShellLayerSpec } from './shellBuilder';

const CHARCOAL = '#1D1B1A';
const LEATHER_DARK = '#3B2518';

export const LUMBERJACK_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_male',
  exposure: { forearms: true },
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.68, metalness: 0 },
    top: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.88, metalness: 0.02 },
    bottom: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.9, metalness: 0.02 },
    shoes: { textureSet: 'leather', tint: 'secondary', roughness: 0.48, metalness: 0.1 },
    gloves: { textureSet: 'leather', tint: 'secondary', roughness: 0.54, metalness: 0.05 },
  },
  shells: [
    {
      id: 'lumberjack_flannel_plaid',
      region: 'custom',
      inflateMeters: 0.015,
      material: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.88, metalness: 0.02 },
    },
    {
      id: 'lumberjack_suspenders_belt',
      region: 'custom',
      inflateMeters: 0.022,
      material: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.6, metalness: 0.08 },
    },
    {
      id: 'lumberjack_chaps',
      region: 'custom',
      inflateMeters: 0.012,
      material: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.86, metalness: 0.03 },
    },
  ],
  boneScale: {
    clavicle_l: 1.08,
    clavicle_r: 1.08,
    spine_02: 1.06,
    spine_03: 1.08,
  },
};

export function buildLumberjackShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'lumberjack_flannel_plaid',
      inflateMeters: 0.015,
      // 格紋法蘭絨襯衫（覆蓋軀幹與完整捲袖上臂，以 X/Y 格線著出紅黑或綠黑格紋）
      select: (_x, y, _z, regionIdx) => regionIdx === 1 && y >= 0.98 && y <= 1.5,
      colorAt: (x, y, z) => {
        if (y >= 1.45) return CHARCOAL;
        if (z > 0.06 && Math.abs(x) < 0.022) return CHARCOAL;
        const gx = Math.floor((x + 2) * 16) % 2 === 0;
        const gy = Math.floor((y + 2) * 16) % 2 === 0;
        return gx === gy ? palette.primary : CHARCOAL;
      },
    },
    {
      id: 'lumberjack_suspenders_belt',
      inflateMeters: 0.022,
      // 皮革雙肩吊帶 + 粗獷工作腰帶與黃銅扣
      select: (x, y) =>
        (y >= 0.96 && y <= 1.48 && Math.abs(Math.abs(x) - 0.105) <= 0.024) ||
        (y >= 0.9 && y <= 0.99 && Math.abs(x) <= 0.27),
      colorAt: (x, y, z) => {
        if (y >= 0.9 && y <= 0.99 && z > 0.08 && Math.abs(x) < 0.048) return palette.accent;
        if (Math.abs(y - 1.02) < 0.022 && Math.abs(Math.abs(x) - 0.105) <= 0.024) return palette.accent;
        return LEATHER_DARK;
      },
    },
    {
      id: 'lumberjack_chaps',
      inflateMeters: 0.012,
      // 前腿防割工作護腿片（含警示飾帶）
      select: (x, y, z) => y >= 0.42 && y <= 0.86 && z >= -0.02 && Math.abs(x) >= 0.04 && Math.abs(x) <= 0.25,
      colorAt: (_x, y) => (Math.abs(y - 0.56) < 0.022 ? palette.accent : palette.secondary),
    },
  ];

  return buildMergedSkinnedShell(
    'lumberjack',
    bodyMesh,
    classification,
    layers,
    'heavy_canvas',
    0.84,
    0.04,
    palette,
    textures,
    quality,
  );
}
