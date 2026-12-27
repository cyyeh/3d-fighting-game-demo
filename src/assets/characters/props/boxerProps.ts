/**
 * 職業拳擊手程序化道具：
 * - boxing_glove_r / boxing_glove_l（雙手獨立職業拳擊手套，~0.28m，hand_r / hand_l；
 *   +Z = 指節打擊面、+Y = 拇指側、-Z = 腕部保護筒；左右手依內側拇指鏡像 X）
 * - champion_waistband（冠軍金邊腰封飾件，~0.42m，hips；+Z = 正面金腰帶主牌）
 *
 * 複合材質用 rubber_plastic（不使用 leather，避免額外法線貼圖下載）。
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { PropPlacement } from '../types';
import { mergeColoredParts, type ColoredPart, type FighterPropKit } from './propBuilder';

const WRAP_WHITE = '#F3EFE6';
const DARK_TRIM = '#24181A';

function buildBoxingGloveGeometry(palette: ResolvedFighterPalette, inwardSign: 1 | -1): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 厚實填充拳峰主體（包覆整個拳頭，+Z 為主要指節打擊面）
  const mainPad = new THREE.SphereGeometry(0.076, 14, 10);
  mainPad.scale(0.95, 0.92, 1.16);
  mainPad.translate(0, 0.012, 0.042);
  parts.push({ geometry: mainPad, color: palette.primary });

  // 指節前端強化打擊襯墊
  const knuckle = new THREE.SphereGeometry(0.056, 12, 8);
  knuckle.scale(1.05, 0.86, 0.65);
  knuckle.translate(0, 0.015, 0.102);
  parts.push({ geometry: knuckle, color: palette.primary });

  // 內側護拇指襯墊（+Y 拇指側、inwardSign 偏向掌心內側）
  const thumb = new THREE.SphereGeometry(0.036, 10, 8);
  thumb.scale(0.75, 0.95, 1.35);
  thumb.translate(inwardSign * 0.048, 0.048, 0.025);
  parts.push({ geometry: thumb, color: palette.primary });

  // 拳背白色賽標飾條
  const badge = new THREE.BoxGeometry(0.02, 0.052, 0.042);
  badge.translate(-inwardSign * 0.068, 0.012, 0.03);
  parts.push({ geometry: badge, color: palette.secondary });

  // 腕部加長保護筒（沿 -Z 延伸包覆手腕）
  const cuff = new THREE.CylinderGeometry(0.058, 0.052, 0.11, 12);
  cuff.rotateX(Math.PI / 2);
  cuff.translate(0, 0.004, -0.062);
  parts.push({ geometry: cuff, color: palette.primary });

  // 金色腕部固定綁帶飾條
  const strap = new THREE.CylinderGeometry(0.061, 0.059, 0.034, 12);
  strap.rotateX(Math.PI / 2);
  strap.translate(0, 0.004, -0.072);
  parts.push({ geometry: strap, color: palette.accent });

  // 內側白底繫帶與護腕襯邊
  const lacePanel = new THREE.BoxGeometry(0.024, 0.046, 0.088);
  lacePanel.translate(inwardSign * 0.044, -0.006, -0.062);
  parts.push({ geometry: lacePanel, color: WRAP_WHITE });

  return mergeColoredParts(parts);
}

export function buildBoxingGloveRGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  return buildBoxingGloveGeometry(palette, 1);
}

export function buildBoxingGloveLGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  return buildBoxingGloveGeometry(palette, -1);
}

export function buildChampionWaistbandGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 環腰緞面寬腰封本體（貼合腰圍 0.19×0.14，整體上移約 0.06m 貼緊腰線）
  const band = new THREE.CylinderGeometry(0.188, 0.194, 0.105, 18, 1, true);
  band.scale(1.0, 1, 0.74);
  band.translate(0, 0.072, 0);
  parts.push({ geometry: band, color: DARK_TRIM });

  // 上下金線滾邊
  for (const y of [0.022, 0.122]) {
    const rim = new THREE.TorusGeometry(0.19, 0.007, 6, 18);
    rim.scale(1.0, 0.74, 1);
    rim.rotateX(Math.PI / 2);
    rim.translate(0, y, 0);
    parts.push({ geometry: rim, color: palette.accent });
  }

  // 正面冠軍金屬主牌（+Z）
  const mainPlate = new THREE.BoxGeometry(0.135, 0.11, 0.02);
  mainPlate.translate(0, 0.072, 0.145);
  parts.push({ geometry: mainPlate, color: palette.accent });

  const emblem = new THREE.CylinderGeometry(0.034, 0.034, 0.012, 12);
  emblem.rotateX(Math.PI / 2);
  emblem.translate(0, 0.072, 0.156);
  parts.push({ geometry: emblem, color: palette.primary });

  // 左右兩側冠軍小飾牌
  for (const x of [-0.115, 0.115]) {
    const sidePlate = new THREE.BoxGeometry(0.064, 0.068, 0.016);
    sidePlate.rotateY(x > 0 ? 0.55 : -0.55);
    sidePlate.translate(x, 0.072, 0.112);
    parts.push({ geometry: sidePlate, color: palette.accent });
  }

  return mergeColoredParts(parts);
}

export const BOXER_PROP_KIT: FighterPropKit = {
  compositeTexture: 'rubber_plastic',
  defs: [
    { id: 'boxing_glove_r', materialKind: 'composite', buildGeometry: (p) => buildBoxingGloveRGeometry(p) },
    { id: 'boxing_glove_l', materialKind: 'composite', buildGeometry: (p) => buildBoxingGloveLGeometry(p) },
    { id: 'champion_waistband', materialKind: 'metal', buildGeometry: (p) => buildChampionWaistbandGeometry(p) },
  ],
};

export const BOXER_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'boxing_glove_r',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.015, 0.132],
  },
  {
    propId: 'boxing_glove_l',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.015, 0.132],
  },
  {
    propId: 'champion_waistband',
    // 補償 pelvis 前傾角使腰封水平貼合腰線
    held: { position: [0, 0, 0], rotation: [-0.29, 0, 0] },
    tip: [0, 0.072, 0.162],
  },
];
