/**
 * 建築工人服裝與蒙皮外殼件：
 * - 壯碩體格（clavicle、spine 骨骼放大 1.06–1.08）、深藍色耐磨工作服
 * - 皮革工作手套與鋼頭工作靴
 * - 外殼件：螢光橘高能見度反光背心（含銀色水平與垂直反光條）＋皮革工具腰帶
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

export const WORKER_OUTFIT: OutfitSpec = {
  baseBody: 'ubc_male',
  regions: {
    skin: { textureSet: 'cotton_fabric', tint: 'none', roughness: 0.68, metalness: 0 },
    top: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.88, metalness: 0.02 },
    bottom: { textureSet: 'heavy_canvas', tint: 'secondary', roughness: 0.9, metalness: 0.02 },
    shoes: { textureSet: 'leather', tint: 'secondary', roughness: 0.48, metalness: 0.15 },
    gloves: { textureSet: 'leather', tint: 'secondary', roughness: 0.56, metalness: 0.05 },
  },
  shells: [
    {
      id: 'safety_vest',
      region: 'custom',
      inflateMeters: 0.014,
      material: { textureSet: 'heavy_canvas', tint: 'primary', roughness: 0.72, metalness: 0.05 },
    },
    {
      id: 'tool_belt',
      region: 'custom',
      inflateMeters: 0.022,
      material: { textureSet: 'leather', tint: 'secondary', roughness: 0.55, metalness: 0.12 },
    },
  ],
  boneScale: {
    clavicle_l: 1.07,
    clavicle_r: 1.07,
    spine_02: 1.06,
    spine_03: 1.08,
  },
};

export function buildWorkerShell(
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  const layers: ShellLayerSpec[] = [
    {
      id: 'safety_vest',
      inflateMeters: 0.014,
      // 螢光橘高能見度反光背心（軀幹無袖範圍）
      select: (x, y, _z, regionIdx) =>
        regionIdx === 1 && y >= 1.0 && y <= 1.49 && Math.abs(x) <= 0.24,
      colorAt: (x, y, _z) => {
        const horizStripe = Math.abs(y - 1.12) < 0.025 || Math.abs(y - 1.24) < 0.025;
        const vertStripe = y >= 1.24 && Math.abs(Math.abs(x) - 0.1) < 0.024;
        if (horizStripe || vertStripe) return '#E6EEF2';
        return palette.primary;
      },
    },
    {
      id: 'tool_belt',
      inflateMeters: 0.024,
      // 皮革工具腰帶與金屬扣頭
      select: (x, y, _z) => y >= 0.91 && y <= 1.01 && Math.abs(x) <= 0.25,
      colorAt: (x, _y, z) => {
        if (z > 0.08 && Math.abs(x) < 0.04) return '#B8C2CC';
        return '#3A281B';
      },
    },
  ];

  return buildMergedSkinnedShell(
    'worker',
    bodyMesh,
    classification,
    layers,
    'heavy_canvas',
    0.72,
    0.08,
    palette,
    textures,
    quality,
  );
}
