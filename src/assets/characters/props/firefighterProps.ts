/**
 * 消防員程序化寫實道具：
 * - fire_axe（消防斧，~0.90m，hand_r）
 * - water_nozzle（高壓水槍瞄子，~0.35m，hand_l / stowed hips）
 * - water_tank（背負式高壓水箱，~0.60m，back）
 * - helmet（消防頭盔＋金色面罩，~0.35m，head）
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import { mergeColoredParts, type ColoredPart } from './propBuilder';

export function buildFireAxeGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 玻璃纖維黃黑長柄（總長 ~0.88m，握點在柄下段）
  const shaft = new THREE.CylinderGeometry(0.018, 0.02, 0.86, 12);
  shaft.scale(0.85, 1, 1.25);
  shaft.translate(0, 0.34, 0);
  parts.push({ geometry: shaft, color: '#D8A621' });

  // 下端黑色橡膠防滑握把
  const grip = new THREE.CylinderGeometry(0.021, 0.023, 0.24, 12);
  grip.scale(0.88, 1, 1.25);
  grip.translate(0, 0.03, 0);
  parts.push({ geometry: grip, color: '#1F2024' });

  // 紅漆鍛鋼斧頭本體
  const headCore = new THREE.BoxGeometry(0.036, 0.095, 0.13);
  headCore.translate(0, 0.77, 0.01);
  parts.push({ geometry: headCore, color: palette.secondary });

  // 前側磨亮鋼斧刃（+Z 打擊刃口）
  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(0, -0.048);
  bladeShape.lineTo(0.11, -0.072);
  bladeShape.quadraticCurveTo(0.132, 0, 0.11, 0.072);
  bladeShape.lineTo(0, 0.048);
  bladeShape.closePath();
  const blade = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.018,
    bevelEnabled: true,
    bevelThickness: 0.005,
    bevelSize: 0.004,
    bevelSegments: 2,
  });
  blade.translate(0, 0, -0.009);
  blade.rotateY(-Math.PI / 2);
  blade.translate(0, 0.77, 0.04);
  parts.push({ geometry: blade, color: '#CBD3DC' });

  // 後側破門尖鶴嘴（-Z）
  const pick = new THREE.ConeGeometry(0.022, 0.14, 8);
  pick.rotateX(-Math.PI / 2 - 0.12);
  pick.translate(0, 0.765, -0.11);
  parts.push({ geometry: pick, color: '#9DA6B0' });

  return mergeColoredParts(parts);
}

export function buildWaterNozzleGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 手槍式黑色橡膠握把（原點在握心）
  const grip = new THREE.CylinderGeometry(0.017, 0.02, 0.13, 10);
  grip.rotateX(-0.22);
  grip.translate(0, 0, -0.01);
  parts.push({ geometry: grip, color: '#1D1E22' });

  // 鍍鉻黃銅高壓主閥體與槍管（沿 +Z 指向噴口）
  const body = new THREE.CylinderGeometry(0.028, 0.032, 0.24, 14);
  body.rotateX(Math.PI / 2);
  body.translate(0, 0.075, 0.07);
  parts.push({ geometry: body, color: '#D4B56A' });

  // 後方快速接頭螺環
  const coupling = new THREE.CylinderGeometry(0.038, 0.038, 0.045, 14);
  coupling.rotateX(Math.PI / 2);
  coupling.translate(0, 0.075, -0.065);
  parts.push({ geometry: coupling, color: '#C9D0D8' });

  // 前端防撞橡膠噴頭環（噴口 tip 位於 [0, 0.075, 0.27]）
  const bumper = new THREE.CylinderGeometry(0.048, 0.038, 0.08, 16);
  bumper.rotateX(Math.PI / 2);
  bumper.translate(0, 0.075, 0.225);
  parts.push({ geometry: bumper, color: '#222428' });

  // 上方馬蹄形開關拉柄
  const bale = new THREE.TorusGeometry(0.038, 0.006, 8, 14, Math.PI);
  bale.rotateY(Math.PI / 2);
  bale.translate(0, 0.115, 0.05);
  parts.push({ geometry: bale, color: '#D8DDE3' });

  return mergeColoredParts(parts);
}

export function buildWaterTankGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 雙聯高壓紅漆鋼瓶（背掛於 back socket，向 -Z 凸出）
  const tankProfile: THREE.Vector2[] = [
    new THREE.Vector2(0.001, -0.25),
    new THREE.Vector2(0.068, -0.24),
    new THREE.Vector2(0.074, -0.2),
    new THREE.Vector2(0.074, 0.18),
    new THREE.Vector2(0.055, 0.23),
    new THREE.Vector2(0.022, 0.25),
    new THREE.Vector2(0.001, 0.25),
  ];
  for (const offsetX of [-0.082, 0.082]) {
    const cyl = new THREE.LatheGeometry(tankProfile, 16);
    cyl.translate(offsetX, -0.02, -0.07);
    parts.push({ geometry: cyl, color: palette.secondary });

    // 瓶頂黃銅氣閥
    const valve = new THREE.CylinderGeometry(0.018, 0.022, 0.055, 10);
    valve.translate(offsetX, 0.25, -0.07);
    parts.push({ geometry: valve, color: '#D4B055' });
  }

  // 黑色尼龍背板與上下固定箍帶
  const frame = new THREE.BoxGeometry(0.28, 0.46, 0.035);
  frame.translate(0, -0.03, 0.015);
  parts.push({ geometry: frame, color: '#1E2025' });

  for (const bandY of [-0.14, 0.1]) {
    const strap = new THREE.BoxGeometry(0.32, 0.04, 0.16);
    strap.translate(0, bandY, -0.06);
    parts.push({ geometry: strap, color: '#26282E' });
  }

  // 頂部反光警示條與壓力管接頭
  const bar = new THREE.BoxGeometry(0.24, 0.035, 0.04);
  bar.translate(0, 0.18, -0.145);
  parts.push({ geometry: bar, color: palette.accent });

  return mergeColoredParts(parts);
}

export function buildFireHelmetGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 消防頭盔圓頂外殼
  const dome = new THREE.SphereGeometry(0.125, 20, 12, 0, Math.PI * 2, 0, Math.PI * 0.56);
  dome.scale(0.96, 1.04, 1.12);
  dome.translate(0, 0.02, -0.01);
  parts.push({ geometry: dome, color: palette.secondary });

  // 頂部中央強化脊（經典消防盔輪廓）
  const comb = new THREE.BoxGeometry(0.034, 0.045, 0.22);
  comb.translate(0, 0.142, -0.01);
  parts.push({ geometry: comb, color: palette.secondary });

  // 寬大後護頸帽簷（-Z 方向加長斜披）
  const brim = new THREE.CylinderGeometry(0.132, 0.165, 0.028, 22);
  brim.scale(1.02, 1, 1.28);
  brim.rotateX(-0.18);
  brim.translate(0, 0.008, -0.038);
  parts.push({ geometry: brim, color: palette.secondary });

  // 前額消防隊徽皮革盾牌
  const shield = new THREE.BoxGeometry(0.065, 0.075, 0.018);
  shield.rotateX(-0.18);
  shield.translate(0, 0.09, 0.125);
  parts.push({ geometry: shield, color: '#1F1B18' });

  // 金色護目面罩（覆蓋眼部前方 +Z）
  const visor = new THREE.CylinderGeometry(0.118, 0.116, 0.078, 18, 1, true, -Math.PI * 0.42, Math.PI * 0.84);
  visor.translate(0, -0.032, 0.015);
  parts.push({ geometry: visor, color: '#E2B43C' });

  return mergeColoredParts(parts);
}
