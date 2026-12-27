/**
 * 汽修技師程序化道具：
 * - torque_wrench（大扭力扳手，~0.78m，hand_r；+Y = 開口扳頭、+Z = 敲擊面）
 * - air_impact_gun（氣動渦輪扳手，~0.32m，hand_l／收納 hips；圓馬達殼、六角套筒、側向氣管，無扳機；+Z = 套筒）
 * - floor_jack（油壓千斤頂，~0.62m，hand_l／收納 back；+Y = 舉升鞍座）
 * - mechanic_goggles（防濺護目鏡，~0.22m，head）
 * 兩件左手道具的 activeIn 不重疊，不使用 hidesProps。
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { PropPlacement } from '../types';
import { mergeColoredParts, type ColoredPart, type FighterPropKit } from './propBuilder';

const CHROME = '#D5DCE3';
const STEEL = '#8E979F';
const GRIP = '#1A1C20';

export function buildTorqueWrenchGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const handle = new THREE.CylinderGeometry(0.016, 0.018, 0.22, 10);
  handle.translate(0, 0.02, 0);
  parts.push({ geometry: handle, color: GRIP });

  const ring = new THREE.TorusGeometry(0.02, 0.005, 6, 10);
  ring.rotateX(Math.PI / 2);
  ring.translate(0, 0.1, 0);
  parts.push({ geometry: ring, color: palette.accent });

  const shaft = new THREE.BoxGeometry(0.028, 0.48, 0.016);
  shaft.translate(0, 0.38, 0);
  parts.push({ geometry: shaft, color: CHROME });

  const head = new THREE.BoxGeometry(0.07, 0.09, 0.022);
  head.translate(0, 0.66, 0.004);
  parts.push({ geometry: head, color: STEEL });

  const jawL = new THREE.BoxGeometry(0.016, 0.07, 0.02);
  jawL.translate(-0.026, 0.72, 0.012);
  parts.push({ geometry: jawL, color: CHROME });

  const jawR = new THREE.BoxGeometry(0.016, 0.07, 0.02);
  jawR.translate(0.026, 0.72, 0.012);
  parts.push({ geometry: jawR, color: CHROME });

  return mergeColoredParts(parts);
}

export function buildAirImpactGunGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const grip = new THREE.CylinderGeometry(0.018, 0.02, 0.1, 8);
  grip.translate(0, -0.02, 0);
  parts.push({ geometry: grip, color: GRIP });

  const housing = new THREE.CylinderGeometry(0.04, 0.042, 0.09, 12);
  housing.rotateX(Math.PI / 2);
  housing.translate(0, 0.05, 0.02);
  parts.push({ geometry: housing, color: palette.accent });

  const socket = new THREE.CylinderGeometry(0.02, 0.018, 0.05, 6);
  socket.rotateX(Math.PI / 2);
  socket.translate(0, 0.05, 0.09);
  parts.push({ geometry: socket, color: CHROME });

  const hose = new THREE.CylinderGeometry(0.01, 0.012, 0.05, 8);
  hose.rotateZ(Math.PI / 2);
  hose.translate(0.046, 0.05, -0.01);
  parts.push({ geometry: hose, color: STEEL });

  const collar = new THREE.TorusGeometry(0.022, 0.005, 6, 8);
  collar.rotateY(Math.PI / 2);
  collar.translate(0, 0.05, 0.06);
  parts.push({ geometry: collar, color: STEEL });

  return mergeColoredParts(parts);
}

export function buildFloorJackGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const arm = new THREE.BoxGeometry(0.04, 0.5, 0.028);
  arm.translate(0, 0.08, 0);
  parts.push({ geometry: arm, color: palette.primary });

  const ram = new THREE.CylinderGeometry(0.016, 0.016, 0.22, 10);
  ram.translate(0, 0.22, 0.02);
  parts.push({ geometry: ram, color: CHROME });

  const saddle = new THREE.CylinderGeometry(0.04, 0.032, 0.028, 10);
  saddle.translate(0, 0.35, 0.02);
  parts.push({ geometry: saddle, color: STEEL });

  const base = new THREE.BoxGeometry(0.1, 0.03, 0.08);
  base.translate(0, -0.18, 0);
  parts.push({ geometry: base, color: palette.primary });

  const handle = new THREE.CylinderGeometry(0.012, 0.012, 0.14, 8);
  handle.translate(0, 0, -0.02);
  parts.push({ geometry: handle, color: GRIP });

  return mergeColoredParts(parts);
}

export function buildMechanicGogglesGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const strap = new THREE.TorusGeometry(0.112, 0.012, 6, 16);
  strap.rotateX(Math.PI / 2);
  strap.translate(0, 0.045, 0.01);
  parts.push({ geometry: strap, color: GRIP });

  const frame = new THREE.BoxGeometry(0.16, 0.055, 0.018);
  frame.translate(0, 0.058, 0.1);
  parts.push({ geometry: frame, color: '#1A1C20' });

  for (const x of [-0.04, 0.04]) {
    const lens = new THREE.CylinderGeometry(0.028, 0.028, 0.012, 10);
    lens.rotateX(Math.PI / 2);
    lens.translate(x, 0.058, 0.114);
    parts.push({ geometry: lens, color: palette.accent });
  }

  return mergeColoredParts(parts);
}

export const MECHANIC_PROP_KIT: FighterPropKit = {
  compositeTexture: 'rubber_plastic',
  defs: [
    { id: 'torque_wrench', materialKind: 'metal', buildGeometry: (p) => buildTorqueWrenchGeometry(p) },
    { id: 'air_impact_gun', materialKind: 'metal', buildGeometry: (p) => buildAirImpactGunGeometry(p) },
    { id: 'floor_jack', materialKind: 'metal', buildGeometry: (p) => buildFloorJackGeometry(p) },
    { id: 'mechanic_goggles', materialKind: 'composite', buildGeometry: (p) => buildMechanicGogglesGeometry(p) },
  ],
};

export const MECHANIC_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'torque_wrench',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.74, 0.016],
  },
  {
    propId: 'air_impact_gun',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    stowed: { position: [0.22, -0.02, 0.06], rotation: [0.3, 0.2, -1.4] },
    tip: [0, 0.05, 0.11],
  },
  {
    propId: 'floor_jack',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    // 背掛：略向後偏，鞍座沿脊柱向上，避免穿入胸腔。
    stowed: { position: [0, -0.04, -0.08], rotation: [0.2, 0, 0] },
    tip: [0, 0.36, 0.02],
  },
  {
    propId: 'mechanic_goggles',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.058, 0.114],
  },
];
