/**
 * 中華主廚程序化寫實道具：
 * - spatula（不鏽鋼鍋鏟，~0.45m，hand_r）
 * - wok（碳鋼鐵鍋，~0.55m，hand_l）
 * - chef_hat（高頂折褶廚師帽，~0.30m，head）
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import { mergeColoredParts, type ColoredPart } from './propBuilder';

export function buildSpatulaGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 黑色電木握柄（原點位於握心，向下延伸 0.06m、向上 0.08m）
  const handle = new THREE.CylinderGeometry(0.015, 0.013, 0.14, 12);
  handle.translate(0, 0.01, 0);
  parts.push({ geometry: handle, color: '#202024' });

  // 握柄尾環與不鏽鋼護箍
  const ferrule = new THREE.CylinderGeometry(0.016, 0.016, 0.02, 12);
  ferrule.translate(0, 0.085, 0);
  parts.push({ geometry: ferrule, color: '#C8CFD6' });

  // 細長拉絲不鏽鋼鏟柄
  const neck = new THREE.CylinderGeometry(0.0055, 0.007, 0.25, 10);
  neck.translate(0, 0.215, 0.005);
  parts.push({ geometry: neck, color: '#D4DBE2' });

  // 微彎不鏽鋼弧形鍋鏟頭（+Z 為鏟面）
  const blade = new THREE.BoxGeometry(0.095, 0.115, 0.005, 4, 4, 1);
  const pos = blade.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    // 鏟緣微翹呈現中式鐵鍋弧度
    const curveZ = z + (x * x) * 1.8 + (y > 0 ? y * 0.18 : 0);
    pos.setZ(i, curveZ);
  }
  blade.computeVertexNormals();
  blade.translate(0, 0.39, 0.012);
  parts.push({ geometry: blade, color: '#DCE2E8' });

  return mergeColoredParts(parts);
}

export function buildWokGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 木質長柄（沿 +Y，原點在手握中心）
  const handle = new THREE.CylinderGeometry(0.017, 0.015, 0.2, 12);
  handle.translate(0, 0.02, 0);
  parts.push({ geometry: handle, color: '#7A4D2A' });

  // 鍋柄鉚接鋼座
  const neck = new THREE.BoxGeometry(0.03, 0.075, 0.022);
  neck.translate(0, 0.145, 0.01);
  parts.push({ geometry: neck, color: '#383B40' });

  // 深底碳鋼炒鍋本體（LatheGeometry，直徑約 0.35m、鍋深 0.10m，鍋心略呈油亮深灰）
  const profile: THREE.Vector2[] = [
    new THREE.Vector2(0.001, 0.0),
    new THREE.Vector2(0.075, 0.004),
    new THREE.Vector2(0.135, 0.032),
    new THREE.Vector2(0.172, 0.088),
    new THREE.Vector2(0.178, 0.095),
    new THREE.Vector2(0.171, 0.098),
    new THREE.Vector2(0.13, 0.038),
    new THREE.Vector2(0.072, 0.01),
    new THREE.Vector2(0.001, 0.006),
  ];
  const bowl = new THREE.LatheGeometry(profile, 24);
  // 鍋口朝 +Z（打擊與潑油方向），鍋底在 -Z，沿 +Y 接在木柄前端
  bowl.rotateX(Math.PI / 2);
  bowl.translate(0, 0.35, -0.015);
  parts.push({ geometry: bowl, color: '#2F3237' });

  // 遠端副耳提把
  const ear = new THREE.TorusGeometry(0.028, 0.006, 8, 14, Math.PI);
  ear.translate(0, 0.525, 0.07);
  parts.push({ geometry: ear, color: '#454950' });

  return mergeColoredParts(parts);
}

export function buildChefHatGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 貼合頭圍之帽箍（原點於 head socket 額頭高度）
  const band = new THREE.CylinderGeometry(0.105, 0.108, 0.07, 20);
  band.translate(0, 0.035, -0.005);
  parts.push({ geometry: band, color: palette.primary });

  // 裝飾滾邊細條
  const trim = new THREE.TorusGeometry(0.106, 0.006, 8, 22);
  trim.rotateX(Math.PI / 2);
  trim.translate(0, 0.008, -0.005);
  parts.push({ geometry: trim, color: palette.accent });

  // 高頂蓬鬆折褶廚師帽冠（LatheGeometry + 縱向微折褶）
  const toqueProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.104, 0.068),
    new THREE.Vector2(0.118, 0.13),
    new THREE.Vector2(0.145, 0.21),
    new THREE.Vector2(0.142, 0.265),
    new THREE.Vector2(0.105, 0.295),
    new THREE.Vector2(0.045, 0.305),
    new THREE.Vector2(0.0, 0.302),
  ];
  const crown = new THREE.LatheGeometry(toqueProfile, 24);
  const pos = crown.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    if (r > 0.03 && y > 0.08 && y < 0.28) {
      const ang = Math.atan2(z, x);
      const flute = 1 + 0.045 * Math.sin(ang * 12);
      pos.setX(i, x * flute);
      pos.setZ(i, z * flute);
    }
  }
  crown.computeVertexNormals();
  crown.translate(0, 0, -0.005);
  parts.push({ geometry: crown, color: palette.primary });

  return mergeColoredParts(parts);
}
