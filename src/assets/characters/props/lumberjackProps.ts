/**
 * 伐木工程序化道具：
 * - double_axe（雙刃巨斧，~1.12m，hand_r；+Y = 雙刃斧頭、+Z = 前刃口；無血污、純鍛鋼磨亮刃）
 * - chainsaw（工業鏈鋸，~0.78m，hand_l／收納 back，activeIn skill_1／ultimate；+Z = 導板與鏈條前伸）
 * - earmuff_beanie（抗噪耳罩毛帽，~0.28m，head）
 *
 * 鏈鋸期間右手仍保留雙刃巨斧（不使用 hidesProps），供 ultimate 終結段切換巨斧重劈。
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { PropPlacement } from '../types';
import { mergeColoredParts, type ColoredPart, type FighterPropKit } from './propBuilder';

const HICKORY = '#8F623C';
const GRIP_DARK = '#26201C';
const FORGED_STEEL = '#4C545D';
const SHARP_EDGE = '#D5DDE4';
const SAW_DARK = '#23272D';
const KNIT_DARK = '#2B2F36';

export function buildDoubleAxeGeometry(): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 打蠟山胡桃木長斧柄（總長 ~1.10m，握點在下段）
  const shaft = new THREE.CylinderGeometry(0.019, 0.022, 1.08, 12);
  shaft.scale(0.78, 1, 1.25);
  shaft.translate(0, 0.42, 0);
  parts.push({ geometry: shaft, color: HICKORY });

  // 下段防滑纏把
  const wrap = new THREE.CylinderGeometry(0.022, 0.024, 0.24, 12);
  wrap.scale(0.82, 1, 1.28);
  wrap.translate(0, 0.04, 0);
  parts.push({ geometry: wrap, color: GRIP_DARK });

  // 鍛造碳鋼中心斧眼套環
  const eye = new THREE.BoxGeometry(0.042, 0.11, 0.075);
  eye.translate(0, 0.88, 0);
  parts.push({ geometry: eye, color: FORGED_STEEL });

  // 對稱前後雙刃斧葉（+Z / -Z，純金屬灰與磨亮鋼刃，無血跡）
  for (const dir of [-1, 1]) {
    const cheek = new THREE.BoxGeometry(0.024, 0.16, 0.082);
    cheek.translate(0, 0.88, dir * 0.07);
    parts.push({ geometry: cheek, color: FORGED_STEEL });

    const bevel = new THREE.CylinderGeometry(0.008, 0.014, 0.185, 6);
    bevel.scale(0.55, 1, 2.2);
    bevel.translate(0, 0.88, dir * 0.125);
    parts.push({ geometry: bevel, color: SHARP_EDGE });
  }

  return mergeColoredParts(parts);
}

export function buildChainsawGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 後方主握把（原點位於握點）
  const grip = new THREE.BoxGeometry(0.032, 0.115, 0.042);
  grip.translate(0, 0.005, -0.01);
  parts.push({ geometry: grip, color: SAW_DARK });

  // 工業引擎外殼（沿 +Z 伸展）
  const engine = new THREE.BoxGeometry(0.135, 0.14, 0.21);
  engine.translate(0, 0.045, 0.11);
  parts.push({ geometry: engine, color: palette.accent });

  // 散熱排氣護罩與側蓋
  const cover = new THREE.BoxGeometry(0.145, 0.07, 0.13);
  cover.translate(0, 0.035, 0.12);
  parts.push({ geometry: cover, color: SAW_DARK });

  // 頂部環繞扶手桿（雙手輔助穩握用）
  const topBar = new THREE.TorusGeometry(0.078, 0.01, 6, 12, Math.PI);
  topBar.translate(0, 0.105, 0.15);
  parts.push({ geometry: topBar, color: SHARP_EDGE });

  // 前方護手煞車板
  const guard = new THREE.BoxGeometry(0.12, 0.065, 0.014);
  guard.rotateX(-0.25);
  guard.translate(0, 0.135, 0.21);
  parts.push({ geometry: guard, color: SAW_DARK });

  // 拉絲鋼導板（向 +Z 延伸至 z = 0.67）
  const bar = new THREE.BoxGeometry(0.012, 0.076, 0.44);
  bar.translate(0, 0.045, 0.43);
  parts.push({ geometry: bar, color: SHARP_EDGE });

  // 導板尖端圓頭鏈輪（tip 錨點）
  const nose = new THREE.CylinderGeometry(0.038, 0.038, 0.013, 12);
  nose.rotateZ(Math.PI / 2);
  nose.translate(0, 0.045, 0.65);
  parts.push({ geometry: nose, color: FORGED_STEEL });

  // 上下鋼製鋸鏈邊條（金屬深灰，無血污）
  for (const y of [0.088, 0.002]) {
    const chain = new THREE.BoxGeometry(0.016, 0.014, 0.45);
    chain.translate(0, y, 0.435);
    parts.push({ geometry: chain, color: FORGED_STEEL });
  }

  return mergeColoredParts(parts);
}

export function buildEarmuffBeanieGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 深灰針織毛帽圓頂
  const dome = new THREE.SphereGeometry(0.118, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
  dome.scale(1.0, 0.98, 1.05);
  dome.translate(0, 0.01, -0.005);
  parts.push({ geometry: dome, color: KNIT_DARK });

  // 針織反摺帽緣
  const cuff = new THREE.TorusGeometry(0.114, 0.02, 8, 18);
  cuff.scale(1.0, 1.05, 1);
  cuff.rotateX(Math.PI / 2);
  cuff.translate(0, 0.008, -0.005);
  parts.push({ geometry: cuff, color: '#1E2228' });

  // 工業抗噪耳罩頭帶拱橋
  const band = new THREE.TorusGeometry(0.132, 0.011, 6, 16, Math.PI);
  band.translate(0, 0.005, -0.005);
  parts.push({ geometry: band, color: SAW_DARK });

  // 兩側亮黃／亮橘工業抗噪耳罩外殼與軟墊
  for (const side of [-1, 1]) {
    const cup = new THREE.SphereGeometry(0.048, 10, 8);
    cup.scale(0.65, 1.15, 0.95);
    cup.translate(side * 0.132, -0.048, -0.005);
    parts.push({ geometry: cup, color: palette.accent });

    const pad = new THREE.CylinderGeometry(0.042, 0.042, 0.016, 10);
    pad.rotateZ(Math.PI / 2);
    pad.translate(side * 0.11, -0.048, -0.005);
    parts.push({ geometry: pad, color: SAW_DARK });
  }

  return mergeColoredParts(parts);
}

export const LUMBERJACK_PROP_KIT: FighterPropKit = {
  compositeTexture: 'rubber_plastic',
  defs: [
    { id: 'double_axe', materialKind: 'metal', buildGeometry: () => buildDoubleAxeGeometry() },
    { id: 'chainsaw', materialKind: 'metal', buildGeometry: (p) => buildChainsawGeometry(p) },
    { id: 'earmuff_beanie', materialKind: 'composite', buildGeometry: (p) => buildEarmuffBeanieGeometry(p) },
  ],
};

export const LUMBERJACK_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'double_axe',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.88, 0.142],
  },
  {
    propId: 'chainsaw',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    // 背掛：X 轉 -π/2 使導板沿背部向上、Y 傾角使其貼背斜掛不穿入身體
    stowed: { position: [-0.04, -0.22, -0.085], rotation: [-Math.PI / 2, 0.32, 0] },
    tip: [0, 0.045, 0.688],
  },
  {
    propId: 'earmuff_beanie',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.125, 0.02],
  },
];
