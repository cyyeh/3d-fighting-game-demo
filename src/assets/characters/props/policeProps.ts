/**
 * 鎮暴警員程序化道具：
 * - baton（伸縮警棍，~0.62m，hand_r；+Y = 棍尖、+Z = 打擊側）
 * - riot_shield（防暴盾，~0.95m，hand_l；握把在原點、+Y 朝盾頂、+Z = 盾面朝前）
 * - flash_grenade（閃光震撼彈，~0.14m，hand_l／收納 hips；+Y = 引信端）
 * - riot_helmet（鎮暴頭盔，~0.34m，head；原點 = 帽沿基準）
 *
 * skill_2 期間震撼彈與防暴盾同掛 hand_l，彈取出時以 hidesProps 收起盾（見 PLACEMENTS）。
 * 面罩與盾面用淺色低飽和頂點色，不加透明材質。
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { PropPlacement } from '../types';
import { mergeColoredParts, type ColoredPart, type FighterPropKit } from './propBuilder';

const PALE = '#D5DCE3';
const FRAME = '#1C2128';
const ALLOY = '#C5CCD4';
const RUBBER = '#1A1C20';
const TRAIN_BLUE = '#2F6FE0';

export function buildPoliceBatonGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const grip = new THREE.CylinderGeometry(0.016, 0.018, 0.16, 10);
  grip.translate(0, 0.02, 0);
  parts.push({ geometry: grip, color: RUBBER });

  const shaft = new THREE.CylinderGeometry(0.011, 0.012, 0.4, 10);
  shaft.translate(0, 0.3, 0);
  parts.push({ geometry: shaft, color: ALLOY });

  const collar = new THREE.CylinderGeometry(0.015, 0.015, 0.028, 10);
  collar.translate(0, 0.12, 0);
  parts.push({ geometry: collar, color: '#8E959E' });

  const tipCap = new THREE.SphereGeometry(0.016, 10, 8);
  tipCap.scale(1, 1.35, 1);
  tipCap.translate(0, 0.52, 0.004);
  parts.push({ geometry: tipCap, color: ALLOY });

  const strikeRib = new THREE.BoxGeometry(0.008, 0.22, 0.012);
  strikeRib.translate(0, 0.34, 0.012);
  parts.push({ geometry: strikeRib, color: '#9AA3AD' });

  return mergeColoredParts(parts);
}

export function buildRiotShieldGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const pane = new THREE.BoxGeometry(0.42, 0.88, 0.014);
  pane.translate(0, 0.04, 0.075);
  parts.push({ geometry: pane, color: PALE });

  const top = new THREE.BoxGeometry(0.46, 0.028, 0.028);
  top.translate(0, 0.49, 0.075);
  parts.push({ geometry: top, color: FRAME });

  const bottom = new THREE.BoxGeometry(0.46, 0.028, 0.028);
  bottom.translate(0, -0.41, 0.075);
  parts.push({ geometry: bottom, color: FRAME });

  for (const x of [-0.216, 0.216]) {
    const side = new THREE.BoxGeometry(0.026, 0.92, 0.028);
    side.translate(x, 0.04, 0.075);
    parts.push({ geometry: side, color: FRAME });
  }

  const stripe = new THREE.BoxGeometry(0.4, 0.045, 0.008);
  stripe.translate(0, 0.22, 0.085);
  parts.push({ geometry: stripe, color: palette.accent });

  const boss = new THREE.CylinderGeometry(0.055, 0.055, 0.012, 12);
  boss.rotateX(Math.PI / 2);
  boss.translate(0, 0.02, 0.084);
  parts.push({ geometry: boss, color: '#B7C0C8' });

  // 握把沿 +Y（盾高），不要沿 X 穿出掌背。
  const handle = new THREE.CylinderGeometry(0.013, 0.013, 0.16, 8);
  handle.translate(0, 0, -0.028);
  parts.push({ geometry: handle, color: RUBBER });

  const strap = new THREE.BoxGeometry(0.05, 0.2, 0.012);
  strap.translate(0, -0.02, -0.02);
  parts.push({ geometry: strap, color: '#2A2E34' });

  return mergeColoredParts(parts);
}

export function buildFlashGrenadeGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const body = new THREE.CylinderGeometry(0.028, 0.028, 0.1, 12);
  body.translate(0, 0.01, 0);
  parts.push({ geometry: body, color: '#9AA3AD' });

  const band = new THREE.CylinderGeometry(0.031, 0.031, 0.018, 12);
  band.translate(0, 0.028, 0);
  parts.push({ geometry: band, color: TRAIN_BLUE });

  const pin = new THREE.TorusGeometry(0.012, 0.003, 6, 10);
  pin.rotateX(Math.PI / 2);
  pin.translate(0, 0.068, 0);
  parts.push({ geometry: pin, color: palette.accent });

  const lever = new THREE.BoxGeometry(0.01, 0.04, 0.008);
  lever.translate(0.02, 0.04, 0);
  parts.push({ geometry: lever, color: '#6E767E' });

  return mergeColoredParts(parts);
}

export function buildRiotHelmetGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const dome = new THREE.SphereGeometry(0.125, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
  dome.scale(1.02, 0.96, 1.08);
  dome.translate(0, 0.02, -0.01);
  parts.push({ geometry: dome, color: palette.primary });

  const brim = new THREE.CylinderGeometry(0.132, 0.15, 0.02, 16);
  brim.scale(1.05, 1, 1.12);
  brim.translate(0, -0.01, 0.01);
  parts.push({ geometry: brim, color: FRAME });

  const visor = new THREE.BoxGeometry(0.2, 0.09, 0.012);
  visor.translate(0, -0.045, 0.125);
  parts.push({ geometry: visor, color: PALE });

  const band = new THREE.BoxGeometry(0.16, 0.018, 0.012);
  band.translate(0, 0.02, 0.122);
  parts.push({ geometry: band, color: palette.accent });

  const lamp = new THREE.BoxGeometry(0.04, 0.018, 0.016);
  lamp.translate(0.06, 0.055, 0.11);
  parts.push({ geometry: lamp, color: '#E7EEF4' });

  return mergeColoredParts(parts);
}

export const POLICE_PROP_KIT: FighterPropKit = {
  compositeTexture: 'rubber_plastic',
  defs: [
    { id: 'baton', materialKind: 'metal', buildGeometry: () => buildPoliceBatonGeometry() },
    { id: 'riot_shield', materialKind: 'composite', buildGeometry: (p) => buildRiotShieldGeometry(p) },
    { id: 'flash_grenade', materialKind: 'metal', buildGeometry: (p) => buildFlashGrenadeGeometry(p) },
    { id: 'riot_helmet', materialKind: 'composite', buildGeometry: (p) => buildRiotHelmetGeometry(p) },
  ],
};

export const POLICE_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'baton',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.53, 0.012],
  },
  {
    propId: 'riot_shield',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.02, 0.09],
  },
  {
    propId: 'flash_grenade',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    stowed: { position: [0.22, 0.02, 0.08], rotation: [0.85, 0.1, 0.45] },
    tip: [0, 0.07, 0],
    // skill_2 與防暴盾同時要求 hand_l；彈出現時收起盾，避免兩件疊在同一隻手。
    hidesProps: ['riot_shield'],
  },
  {
    propId: 'riot_helmet',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.055, 0.118],
  },
];
