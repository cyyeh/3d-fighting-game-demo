/**
 * 建築工人程序化寫實道具：
 * - sledgehammer（大鐵鎚，~0.95m，hand_r）
 * - impact_drill（衝擊電鑽，~0.45m，hand_l / stowed hips）
 * - hard_hat（安全帽＋前額 LED 頭燈，~0.32m，head）
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import { mergeColoredParts, type ColoredPart } from './propBuilder';

export function buildSledgehammerGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 重型玻璃纖維黑黃長柄（總長 ~0.94m）
  const shaft = new THREE.CylinderGeometry(0.02, 0.022, 0.9, 12);
  shaft.scale(0.85, 1, 1.2);
  shaft.translate(0, 0.36, 0);
  parts.push({ geometry: shaft, color: palette.accent });

  // 下段橡膠避震握把
  const grip = new THREE.CylinderGeometry(0.024, 0.025, 0.28, 12);
  grip.scale(0.88, 1, 1.2);
  grip.translate(0, 0.05, 0);
  parts.push({ geometry: grip, color: '#1E2024' });

  // 鎚頸過渡套筒
  const collar = new THREE.CylinderGeometry(0.028, 0.024, 0.07, 10);
  collar.translate(0, 0.77, 0);
  parts.push({ geometry: collar, color: '#24262B' });

  // 八角形鍛鋼重鎚頭（寬度 0.21m 沿 Z 軸，兩端微倒角）
  const head = new THREE.CylinderGeometry(0.054, 0.054, 0.18, 8);
  head.rotateX(Math.PI / 2);
  head.translate(0, 0.85, 0);
  parts.push({ geometry: head, color: '#464C54' });

  // 前後磨亮鋼質敲擊面（+Z / -Z）
  for (const dir of [-1, 1]) {
    const face = new THREE.CylinderGeometry(0.044, 0.053, 0.018, 8);
    face.rotateX(dir > 0 ? Math.PI / 2 : -Math.PI / 2);
    face.translate(0, 0.85, dir * 0.098);
    parts.push({ geometry: face, color: '#AEB8C2' });
  }

  return mergeColoredParts(parts);
}

export function buildImpactDrillGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 手槍握把（原點位於握持處）
  const grip = new THREE.BoxGeometry(0.036, 0.13, 0.048);
  grip.rotateX(-0.18);
  grip.translate(0, 0, -0.005);
  parts.push({ geometry: grip, color: '#222428' });

  // 底部鋰電池組
  const battery = new THREE.BoxGeometry(0.068, 0.045, 0.105);
  battery.translate(0, -0.075, 0.01);
  parts.push({ geometry: battery, color: '#1D1F23' });

  // 黃黑工程塑膠馬達機身（沿 +Z 伸展）
  const body = new THREE.CylinderGeometry(0.04, 0.044, 0.185, 14);
  body.rotateX(Math.PI / 2);
  body.translate(0, 0.088, 0.04);
  parts.push({ geometry: body, color: palette.accent });

  // 機身側防撞橡膠條
  const bumper = new THREE.BoxGeometry(0.084, 0.032, 0.11);
  bumper.translate(0, 0.088, 0.03);
  parts.push({ geometry: bumper, color: '#24262B' });

  // 黑色無鑰匙夾頭
  const chuck = new THREE.CylinderGeometry(0.026, 0.033, 0.065, 12);
  chuck.rotateX(Math.PI / 2);
  chuck.translate(0, 0.088, 0.16);
  parts.push({ geometry: chuck, color: '#1A1C20' });

  // 鋼製螺旋衝擊鑽頭（tip 位於 [0, 0.088, 0.34]）
  const bit = new THREE.CylinderGeometry(0.005, 0.009, 0.155, 8);
  bit.rotateX(Math.PI / 2);
  bit.translate(0, 0.088, 0.265);
  parts.push({ geometry: bit, color: '#CBD4DC' });

  return mergeColoredParts(parts);
}

export function buildHardHatGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 高強度黃色 ABS 圓頂外殼
  const dome = new THREE.SphereGeometry(0.122, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.54);
  dome.scale(0.98, 1.0, 1.08);
  dome.translate(0, 0.018, -0.005);
  parts.push({ geometry: dome, color: palette.accent });

  // 頂部中央強化抗衝擊肋條
  const ridge = new THREE.BoxGeometry(0.036, 0.03, 0.21);
  ridge.translate(0, 0.132, -0.005);
  parts.push({ geometry: ridge, color: palette.accent });

  // 全周帽緣與前伸遮雨帽舌（+Z）
  const rim = new THREE.TorusGeometry(0.122, 0.011, 8, 22);
  rim.scale(0.98, 1.08, 1);
  rim.rotateX(Math.PI / 2);
  rim.translate(0, 0.016, -0.005);
  parts.push({ geometry: rim, color: palette.accent });

  const peak = new THREE.CylinderGeometry(0.095, 0.11, 0.012, 14, 1, false, -Math.PI * 0.35, Math.PI * 0.7);
  peak.rotateX(0.15);
  peak.translate(0, 0.01, 0.085);
  parts.push({ geometry: peak, color: palette.accent });

  // 前額頭燈外殼＋高亮透鏡（superArmor 時由 rigFx 強化高光）
  const lampHousing = new THREE.BoxGeometry(0.056, 0.036, 0.032);
  lampHousing.translate(0, 0.068, 0.125);
  parts.push({ geometry: lampHousing, color: '#222429' });

  const lampLens = new THREE.CylinderGeometry(0.014, 0.014, 0.01, 12);
  lampLens.rotateX(Math.PI / 2);
  lampLens.translate(0, 0.068, 0.142);
  parts.push({ geometry: lampLens, color: '#FFF6CC' });

  return mergeColoredParts(parts);
}
