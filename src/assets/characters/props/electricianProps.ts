/**
 * 高壓電工程序化道具：
 * - hot_stick（絕緣操作桿，~1.65m，hand_r；握點在下段、+Y = 鉤頭）
 * - arc_emitter（高壓拉弧器，~0.38m，hand_l；雙銅電極朝 +Z，非槍械）
 * - capacitor_pack（背負電容盒，~0.52m，back；向 -Z 凸出）
 * - arc_visor_helmet（防電弧頭盔，~0.34m，head）
 * 指示燈只用高亮頂點色，不加 emissive 材質。面罩為淺青實心板。
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { PropPlacement } from '../types';
import { mergeColoredParts, type ColoredPart, type FighterPropKit } from './propBuilder';

const COPPER = '#C4844A';
const INSUL = '#1B2838';
const PALE_CYAN = '#D7EEF4';

export function buildHotStickGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const grip = new THREE.CylinderGeometry(0.018, 0.02, 0.22, 10);
  grip.translate(0, 0.02, 0);
  parts.push({ geometry: grip, color: INSUL });

  const shaft = new THREE.CylinderGeometry(0.014, 0.016, 1.2, 10);
  shaft.translate(0, 0.72, 0);
  parts.push({ geometry: shaft, color: palette.primary });

  const collar = new THREE.CylinderGeometry(0.02, 0.02, 0.04, 10);
  collar.translate(0, 1.28, 0);
  parts.push({ geometry: collar, color: INSUL });

  const hook = new THREE.TorusGeometry(0.055, 0.01, 6, 12, Math.PI * 1.35);
  hook.rotateZ(Math.PI / 2);
  hook.translate(0, 1.4, 0.02);
  parts.push({ geometry: hook, color: COPPER });

  const tip = new THREE.ConeGeometry(0.012, 0.05, 8);
  tip.translate(0, 1.5, 0.04);
  parts.push({ geometry: tip, color: COPPER });

  return mergeColoredParts(parts);
}

export function buildArcEmitterGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const grip = new THREE.CylinderGeometry(0.016, 0.018, 0.12, 8);
  grip.translate(0, -0.02, 0);
  parts.push({ geometry: grip, color: INSUL });

  const body = new THREE.CylinderGeometry(0.028, 0.032, 0.1, 10);
  body.rotateX(Math.PI / 2);
  body.translate(0, 0.04, 0.04);
  parts.push({ geometry: body, color: palette.secondary });

  // 絕緣環與電極同軸（孔沿 +Z），不是套在槍管側面。
  for (const z of [0.09, 0.125]) {
    const ring = new THREE.TorusGeometry(0.034, 0.006, 6, 12);
    ring.translate(0, 0.04, z);
    parts.push({ geometry: ring, color: '#E4DDD2' });
  }

  for (const side of [-1, 1]) {
    const prong = new THREE.CylinderGeometry(0.005, 0.004, 0.09, 6);
    prong.rotateX(Math.PI / 2);
    prong.translate(0, 0, 0.045);
    prong.rotateY(side * 0.55);
    prong.translate(0, 0.05, 0.13);
    parts.push({ geometry: prong, color: COPPER });
  }

  const lamp = new THREE.SphereGeometry(0.012, 8, 6);
  lamp.translate(0, 0.075, 0.02);
  parts.push({ geometry: lamp, color: palette.accent });

  return mergeColoredParts(parts);
}

export function buildCapacitorPackGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const box = new THREE.BoxGeometry(0.28, 0.36, 0.12);
  box.translate(0, 0.02, -0.1);
  parts.push({ geometry: box, color: palette.secondary });

  const ridge = new THREE.BoxGeometry(0.3, 0.04, 0.04);
  ridge.translate(0, 0.16, -0.14);
  parts.push({ geometry: ridge, color: palette.primary });

  const lamp = new THREE.BoxGeometry(0.18, 0.02, 0.012);
  lamp.translate(0, 0.1, -0.162);
  parts.push({ geometry: lamp, color: palette.accent });

  const cable = new THREE.TorusGeometry(0.04, 0.008, 6, 10, Math.PI);
  cable.rotateY(Math.PI / 2);
  cable.translate(0.1, 0.02, -0.08);
  parts.push({ geometry: cable, color: INSUL });

  const strap = new THREE.BoxGeometry(0.32, 0.03, 0.08);
  strap.translate(0, -0.08, -0.06);
  parts.push({ geometry: strap, color: '#1A1E24' });

  return mergeColoredParts(parts);
}

export function buildArcVisorHelmetGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  const dome = new THREE.SphereGeometry(0.124, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.52);
  dome.scale(1, 0.98, 1.06);
  dome.translate(0, 0.02, -0.005);
  parts.push({ geometry: dome, color: palette.primary });

  const brim = new THREE.CylinderGeometry(0.128, 0.146, 0.018, 16);
  brim.translate(0, -0.008, 0.012);
  parts.push({ geometry: brim, color: INSUL });

  const visor = new THREE.BoxGeometry(0.19, 0.085, 0.012);
  visor.translate(0, -0.04, 0.122);
  parts.push({ geometry: visor, color: PALE_CYAN });

  const stripe = new THREE.BoxGeometry(0.14, 0.016, 0.01);
  stripe.translate(0, 0.03, 0.118);
  parts.push({ geometry: stripe, color: palette.accent });

  return mergeColoredParts(parts);
}

export const ELECTRICIAN_PROP_KIT: FighterPropKit = {
  compositeTexture: 'rubber_plastic',
  defs: [
    { id: 'hot_stick', materialKind: 'composite', buildGeometry: (p) => buildHotStickGeometry(p) },
    { id: 'arc_emitter', materialKind: 'composite', buildGeometry: (p) => buildArcEmitterGeometry(p) },
    { id: 'capacitor_pack', materialKind: 'metal', buildGeometry: (p) => buildCapacitorPackGeometry(p) },
    { id: 'arc_visor_helmet', materialKind: 'composite', buildGeometry: (p) => buildArcVisorHelmetGeometry(p) },
  ],
};

export const ELECTRICIAN_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'hot_stick',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 1.52, 0.04],
  },
  {
    propId: 'arc_emitter',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.05, 0.19],
  },
  {
    propId: 'capacitor_pack',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.1, -0.168],
  },
  {
    propId: 'arc_visor_helmet',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, -0.04, 0.128],
  },
];
