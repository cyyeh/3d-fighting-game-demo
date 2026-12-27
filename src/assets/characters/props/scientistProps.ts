/**
 * 化學研究員程序化道具：
 * - cryo_sprayer（液氮噴槍，~0.58m，hand_r；+Y 沿隔冷管指向噴嘴口、+Z 為閥口朝向）
 * - ln2_flask（液態氮杜瓦瓶，~0.26m，hand_l／收納 hips，activeIn skill_1；+Y = 瓶口）
 * - cryo_tank（背負式液氮儲槽，~0.56m，back；向 -Z 凸出，青藍液位視窗以高亮頂點色表現）
 * - lab_goggles（全包式防霧護目鏡，~0.22m，head；淡青抗霧鏡片以淺色頂點色表現）
 *
 * 不新增透明或 emissive 材質；液氮白霧由 VFX 讀取 tip 座標生成。
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { PropPlacement } from '../types';
import { mergeColoredParts, type ColoredPart, type FighterPropKit } from './propBuilder';

const STEEL = '#D8E2EA';
const DARK_GRIP = '#1E2630';
const WHITE_POLY = '#ECF2F7';
const PALE_LENS = '#D2F2FA';

export function buildCryoSprayerGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 霧黑防凍握柄（原點位於握點）
  const grip = new THREE.CylinderGeometry(0.018, 0.02, 0.15, 10);
  grip.translate(0, 0.01, 0);
  parts.push({ geometry: grip, color: DARK_GRIP });

  // 壓閥主體塊與側管接頭
  const valveBlock = new THREE.BoxGeometry(0.048, 0.075, 0.068);
  valveBlock.translate(0, 0.115, 0.01);
  parts.push({ geometry: valveBlock, color: palette.secondary });

  // 隔冷拉絲不鏽鋼長噴管（沿 +Y 伸展）
  const barrel = new THREE.CylinderGeometry(0.017, 0.02, 0.36, 12);
  barrel.translate(0, 0.32, 0.014);
  parts.push({ geometry: barrel, color: STEEL });

  // 兩道冰藍壓力閥環（以高亮頂點色表現）
  for (const y of [0.22, 0.38]) {
    const ring = new THREE.TorusGeometry(0.024, 0.006, 6, 12);
    ring.rotateX(Math.PI / 2);
    ring.translate(0, y, 0.014);
    parts.push({ geometry: ring, color: palette.accent });
  }

  // 喇叭形急凍擴散噴嘴（tip 位於噴嘴口中心）
  const nozzle = new THREE.CylinderGeometry(0.036, 0.02, 0.068, 12);
  nozzle.translate(0, 0.515, 0.018);
  parts.push({ geometry: nozzle, color: STEEL });

  const frostCore = new THREE.CylinderGeometry(0.028, 0.028, 0.01, 12);
  frostCore.translate(0, 0.546, 0.018);
  parts.push({ geometry: frostCore, color: palette.accent });

  return mergeColoredParts(parts);
}

export function buildLn2FlaskGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 銀白雙層保溫金屬杜瓦瓶身（握點在瓶頸處，瓶身向下延伸）
  const body = new THREE.CylinderGeometry(0.048, 0.052, 0.145, 14);
  body.translate(0, -0.055, 0);
  parts.push({ geometry: body, color: STEEL });

  const shoulder = new THREE.CylinderGeometry(0.022, 0.048, 0.04, 14);
  shoulder.translate(0, 0.036, 0);
  parts.push({ geometry: shoulder, color: STEEL });

  // 冰藍低溫警示標籤帶
  const label = new THREE.CylinderGeometry(0.052, 0.053, 0.038, 14);
  label.translate(0, -0.05, 0);
  parts.push({ geometry: label, color: palette.accent });

  // 握持瓶頸與防凍封蓋
  const neck = new THREE.CylinderGeometry(0.02, 0.022, 0.055, 10);
  neck.translate(0, 0.082, 0);
  parts.push({ geometry: neck, color: DARK_GRIP });

  const stopper = new THREE.CylinderGeometry(0.026, 0.022, 0.026, 10);
  stopper.translate(0, 0.122, 0);
  parts.push({ geometry: stopper, color: palette.secondary });

  return mergeColoredParts(parts);
}

export function buildCryoTankGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 不鏽鋼液氮主低溫鋼瓶（背掛，向 -Z 凸出）
  const cylinder = new THREE.CylinderGeometry(0.084, 0.084, 0.38, 14);
  cylinder.translate(0, 0.01, -0.11);
  parts.push({ geometry: cylinder, color: STEEL });

  const domeTop = new THREE.SphereGeometry(0.084, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  domeTop.translate(0, 0.2, -0.11);
  parts.push({ geometry: domeTop, color: STEEL });

  const domeBot = new THREE.SphereGeometry(0.084, 14, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
  domeBot.translate(0, -0.18, -0.11);
  parts.push({ geometry: domeBot, color: palette.secondary });

  // 青藍液位視窗條（高亮頂點色，不加 emissive 材質）
  const gauge = new THREE.BoxGeometry(0.032, 0.24, 0.014);
  gauge.translate(0, 0.02, -0.192);
  parts.push({ geometry: gauge, color: palette.accent });

  // 頂部洩壓閥與轉輪
  const manifold = new THREE.CylinderGeometry(0.018, 0.022, 0.05, 8);
  manifold.translate(0, 0.295, -0.11);
  parts.push({ geometry: manifold, color: palette.secondary });

  const wheel = new THREE.TorusGeometry(0.03, 0.006, 6, 12);
  wheel.rotateX(Math.PI / 2);
  wheel.translate(0, 0.322, -0.11);
  parts.push({ geometry: wheel, color: palette.accent });

  // 導向右肩之隔冷軟管弧
  const hose = new THREE.TorusGeometry(0.055, 0.01, 6, 12, Math.PI);
  hose.rotateY(Math.PI / 2);
  hose.translate(-0.075, 0.14, -0.075);
  parts.push({ geometry: hose, color: DARK_GRIP });

  // 背負固定架箍帶
  for (const y of [-0.08, 0.1]) {
    const brace = new THREE.BoxGeometry(0.22, 0.032, 0.1);
    brace.translate(0, y, -0.07);
    parts.push({ geometry: brace, color: palette.secondary });
  }

  return mergeColoredParts(parts);
}

export function buildLabGogglesGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 環頭深色鬆緊帶
  const strap = new THREE.TorusGeometry(0.098, 0.009, 6, 16);
  strap.scale(0.96, 1.06, 1);
  strap.rotateX(Math.PI / 2);
  strap.translate(0, -0.03, 0.002);
  parts.push({ geometry: strap, color: DARK_GRIP });

  // 全包式潔白軟膠護目鏡框
  const frame = new THREE.BoxGeometry(0.172, 0.068, 0.032);
  frame.translate(0, -0.032, 0.092);
  parts.push({ geometry: frame, color: WHITE_POLY });

  // 淡青抗霧寬幅鏡片（淺色低飽和頂點色，不加透明材質）
  const lens = new THREE.BoxGeometry(0.152, 0.048, 0.012);
  lens.translate(0, -0.032, 0.108);
  parts.push({ geometry: lens, color: PALE_LENS });

  // 兩側冰藍透氣閥飾塊
  for (const side of [-1, 1]) {
    const vent = new THREE.BoxGeometry(0.016, 0.026, 0.022);
    vent.translate(side * 0.088, -0.032, 0.088);
    parts.push({ geometry: vent, color: palette.accent });
  }

  return mergeColoredParts(parts);
}

export const SCIENTIST_PROP_KIT: FighterPropKit = {
  compositeTexture: 'rubber_plastic',
  defs: [
    { id: 'cryo_sprayer', materialKind: 'metal', buildGeometry: (p) => buildCryoSprayerGeometry(p) },
    { id: 'ln2_flask', materialKind: 'metal', buildGeometry: (p) => buildLn2FlaskGeometry(p) },
    { id: 'cryo_tank', materialKind: 'metal', buildGeometry: (p) => buildCryoTankGeometry(p) },
    { id: 'lab_goggles', materialKind: 'composite', buildGeometry: (p) => buildLabGogglesGeometry(p) },
  ],
};

export const SCIENTIST_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'cryo_sprayer',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.552, 0.018],
  },
  {
    propId: 'ln2_flask',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    stowed: { position: [0.21, 0, 0.01], rotation: [-0.28, 0, -0.1] },
    tip: [0, 0.138, 0],
  },
  {
    propId: 'cryo_tank',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.325, -0.11],
  },
  {
    propId: 'lab_goggles',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, -0.032, 0.116],
  },
];
