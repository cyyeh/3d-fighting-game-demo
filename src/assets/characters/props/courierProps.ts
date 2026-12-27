/**
 * 城市外送員程序化道具：
 * - chain_lock（車鎖鍊，~1.05m，hand_r；鎖頭在原點、+Y = 鍊尾）
 * - insulated_box（保溫外送箱，~0.48m，hand_l／收納 back；握把在原點、+Y = 箱蓋）
 * - scooter_helmet（騎士安全帽，~0.32m，head）
 * 鍊環直立互扣。收納時保溫箱直立貼背（Y 軸轉 180°），不向後平伸。
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { PropPlacement } from '../types';
import { mergeColoredParts, type ColoredPart, type FighterPropKit } from './propBuilder';

const STEEL = '#C5CCD4';
const BLACK = '#1B1F24';

export function buildChainLockGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const body = new THREE.BoxGeometry(0.05, 0.07, 0.036);
  body.translate(0, 0.02, 0);
  parts.push({ geometry: body, color: palette.accent });

  const shackle = new THREE.TorusGeometry(0.022, 0.006, 6, 10, Math.PI);
  shackle.translate(0, 0.046, 0);
  parts.push({ geometry: shackle, color: STEEL });

  const sleeve = new THREE.CylinderGeometry(0.014, 0.014, 0.08, 8);
  sleeve.translate(0, 0.11, 0);
  parts.push({ geometry: sleeve, color: palette.accent });

  // 偶數環在 YZ、奇數環在 XY，沿 +Y 交錯穿過彼此，而不是疊成墊圈。
  for (let i = 0; i < 16; i++) {
    const link = new THREE.TorusGeometry(0.032, 0.006, 6, 10);
    if (i % 2 === 0) link.rotateY(Math.PI / 2);
    link.translate(0, 0.18 + i * 0.052, 0);
    parts.push({ geometry: link, color: STEEL });
  }

  return mergeColoredParts(parts);
}

export function buildInsulatedBoxGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const handle = new THREE.CylinderGeometry(0.012, 0.012, 0.14, 8);
  handle.translate(0, 0, 0);
  parts.push({ geometry: handle, color: BLACK });

  const box = new THREE.BoxGeometry(0.36, 0.32, 0.26);
  box.translate(0, 0.23, 0);
  parts.push({ geometry: box, color: palette.primary });

  const lid = new THREE.BoxGeometry(0.37, 0.03, 0.27);
  lid.translate(0, 0.405, 0);
  parts.push({ geometry: lid, color: palette.accent });

  const stripe = new THREE.BoxGeometry(0.37, 0.035, 0.012);
  stripe.translate(0, 0.26, 0.136);
  parts.push({ geometry: stripe, color: '#E8EEF2' });

  const buckle = new THREE.BoxGeometry(0.04, 0.03, 0.012);
  buckle.translate(0, 0.12, 0.136);
  parts.push({ geometry: buckle, color: BLACK });

  return mergeColoredParts(parts);
}

export function buildScooterHelmetGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const dome = new THREE.SphereGeometry(0.122, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55);
  dome.scale(0.98, 1.02, 1.08);
  dome.translate(0, 0.015, 0);
  parts.push({ geometry: dome, color: BLACK });

  const stripe = new THREE.BoxGeometry(0.03, 0.02, 0.2);
  stripe.translate(0, 0.125, 0.01);
  parts.push({ geometry: stripe, color: palette.primary });

  const visor = new THREE.BoxGeometry(0.18, 0.07, 0.012);
  visor.rotateX(-0.35);
  visor.translate(0, -0.02, 0.12);
  parts.push({ geometry: visor, color: '#DCE6EC' });

  const trim = new THREE.BoxGeometry(0.16, 0.014, 0.01);
  trim.translate(0, 0.02, 0.112);
  parts.push({ geometry: trim, color: palette.accent });

  return mergeColoredParts(parts);
}

export const COURIER_PROP_KIT: FighterPropKit = {
  compositeTexture: 'rubber_plastic',
  defs: [
    { id: 'chain_lock', materialKind: 'metal', buildGeometry: (p) => buildChainLockGeometry(p) },
    { id: 'insulated_box', materialKind: 'composite', buildGeometry: (p) => buildInsulatedBoxGeometry(p) },
    { id: 'scooter_helmet', materialKind: 'composite', buildGeometry: (p) => buildScooterHelmetGeometry(p) },
  ],
};

export const COURIER_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'chain_lock',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.99, 0],
  },
  {
    propId: 'insulated_box',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    // 直立貼背：Y 轉 180° 讓箱面朝外，原點下移到肩胛以下。
    stowed: { position: [0, -0.26, -0.15], rotation: [0, Math.PI, 0] },
    tip: [0, 0.4, 0.02],
  },
  {
    propId: 'scooter_helmet',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, -0.01, 0.126],
  },
];
