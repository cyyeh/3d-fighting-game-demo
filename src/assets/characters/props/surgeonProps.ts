/**
 * 外科醫師程序化寫實道具（臨床清潔金屬與醫材造型，絕無血腥表現）：
 * - scalpel（精準不鏽鋼手術刀，~0.16m，hand_r）
 * - aed_paddles（AED 去顫電擊板，~0.20m，雙手對稱件，hand_l + paired hand_r / stowed hips）
 * - adrenaline_pen（腎上腺素自動注射筆，~0.15m，hand_l / stowed chest）
 * - stethoscope（頸掛聽診器，~0.50m，chest）
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import { mergeColoredParts, type ColoredPart } from './propBuilder';

export function buildScalpelGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 扁平防滑壓紋不鏽鋼 4 號刀柄
  const handle = new THREE.BoxGeometry(0.006, 0.115, 0.013);
  handle.translate(0, 0.04, 0);
  parts.push({ geometry: handle, color: '#CFD6DE' });

  // 刀柄中央細凹槽飾條
  const rib = new THREE.BoxGeometry(0.007, 0.045, 0.006);
  rib.translate(0, 0.055, 0);
  parts.push({ geometry: rib, color: '#A5B0BC' });

  // 臨床不鏽鋼 10 號弧形刀刃（尖端位於 +Y = 0.16m）
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, 0);
  bladeShape.lineTo(0.011, 0.004);
  bladeShape.quadraticCurveTo(0.013, 0.036, 0.002, 0.06);
  bladeShape.lineTo(-0.003, 0.052);
  bladeShape.lineTo(-0.003, 0);
  bladeShape.closePath();
  const blade = new THREE.ExtrudeGeometry(bladeShape, { depth: 0.002, bevelEnabled: false });
  blade.translate(0, 0, -0.001);
  blade.rotateY(-Math.PI / 2);
  blade.translate(0, 0.098, 0.001);
  parts.push({ geometry: blade, color: '#EAF0F6' });

  return mergeColoredParts(parts);
}

export function buildAedPaddleGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 拱形米白色 ABS 握把（原點位於掌心握持處）
  const grip = new THREE.CylinderGeometry(0.015, 0.015, 0.11, 10);
  grip.translate(0, 0, 0);
  parts.push({ geometry: grip, color: palette.secondary });

  // 前後支撐柱連接至電擊機殼
  for (const offsetY of [-0.048, 0.048]) {
    const post = new THREE.BoxGeometry(0.026, 0.02, 0.055);
    post.translate(0, offsetY, 0.032);
    parts.push({ geometry: post, color: palette.secondary });
  }

  // 電擊板絕緣外殼＋亮藍色放電按鈕飾條
  const housing = new THREE.BoxGeometry(0.095, 0.135, 0.028);
  housing.translate(0, 0, 0.068);
  parts.push({ geometry: housing, color: palette.secondary });

  const accentStripe = new THREE.BoxGeometry(0.072, 0.035, 0.032);
  accentStripe.translate(0, 0.035, 0.068);
  parts.push({ geometry: accentStripe, color: palette.accent });

  // 前端金屬電極放電板（+Z 接觸面，tip 在 [0, 0, 0.092]）
  const plate = new THREE.BoxGeometry(0.082, 0.118, 0.01);
  plate.translate(0, 0, 0.086);
  parts.push({ geometry: plate, color: '#D2DAE2' });

  return mergeColoredParts(parts);
}

export function buildAdrenalinePenGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 黃色自動注射筆身（長 0.15m）
  const body = new THREE.CylinderGeometry(0.011, 0.011, 0.11, 12);
  body.translate(0, 0.02, 0);
  parts.push({ geometry: body, color: '#F0C419' });

  // 藥液透明視窗帶
  const win = new THREE.CylinderGeometry(0.0115, 0.0115, 0.026, 12);
  win.translate(0, 0.035, 0);
  parts.push({ geometry: win, color: palette.accent });

  // 尾端藍色安全蓋
  const cap = new THREE.CylinderGeometry(0.012, 0.012, 0.024, 12);
  cap.translate(0, -0.046, 0);
  parts.push({ geometry: cap, color: '#2B7CD3' });

  // 前端橘色針頭護套（無裸針）
  const tip = new THREE.CylinderGeometry(0.0085, 0.011, 0.028, 12);
  tip.translate(0, 0.088, 0);
  parts.push({ geometry: tip, color: '#F26419' });

  return mergeColoredParts(parts);
}

export function buildStethoscopeGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 環繞後頸並自然垂於胸前的黑色橡膠導管（掛於 chest socket）
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.07, -0.09, 0.02),
    new THREE.Vector3(-0.095, 0.02, 0.01),
    new THREE.Vector3(-0.07, 0.115, -0.09),
    new THREE.Vector3(0.0, 0.13, -0.155),
    new THREE.Vector3(0.07, 0.115, -0.09),
    new THREE.Vector3(0.095, 0.02, 0.01),
    new THREE.Vector3(0.055, -0.11, 0.025),
  ]);
  const tube = new THREE.TubeGeometry(curve, 24, 0.0075, 8, false);
  parts.push({ geometry: tube, color: '#1F2227' });

  // 左側鍍鉻雙頭聽診圓盤
  const chestpiece = new THREE.CylinderGeometry(0.026, 0.024, 0.014, 16);
  chestpiece.rotateX(Math.PI / 2);
  chestpiece.translate(-0.07, -0.11, 0.025);
  parts.push({ geometry: chestpiece, color: '#D8E0E8' });

  // 右側耳管金屬尾端與耳塞
  const binaural = new THREE.CylinderGeometry(0.006, 0.006, 0.045, 8);
  binaural.translate(0.055, -0.13, 0.025);
  parts.push({ geometry: binaural, color: '#C8D0D8' });

  return mergeColoredParts(parts);
}
