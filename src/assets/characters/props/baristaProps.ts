/**
 * 精品咖啡師程序化道具：
 * - portafilter（沖煮把手，~0.28m，hand_r；+Y = 粉杯座端、+Z = 雙口出液方向）
 * - steam_pitcher（蒸氣奶鋼壺，~0.24m，hand_l；+Y = 壺口上方、+Z = 壺嘴／高壓蒸氣噴口方向）
 * - steam_boiler_pack（背負式黃銅蒸氣鍋爐，~0.45m，back；向 -Z 凸出，頂部壓力閥與錶盤）
 *
 * 複合材質用 heavy_canvas（與圍裙外殼同貼圖組，減少法線貼圖載入）。
 */

import * as THREE from 'three';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { PropPlacement } from '../types';
import { mergeColoredParts, type ColoredPart, type FighterPropKit } from './propBuilder';

const WALNUT = '#5B3422';
const BRASS = '#D4A148';
const COPPER = '#C47342';
const STEEL = '#D6DCE2';
const DARK_STRAP = '#3A2318';

export function buildPortafilterGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 車削胡桃木握柄（原點位於握點，沿 +Y 伸出）
  const grip = new THREE.CylinderGeometry(0.017, 0.022, 0.14, 10);
  grip.translate(0, 0.01, 0);
  parts.push({ geometry: grip, color: WALNUT });

  // 握柄尾端黃銅飾帽
  const pommel = new THREE.SphereGeometry(0.022, 10, 8);
  pommel.translate(0, -0.062, 0);
  parts.push({ geometry: pommel, color: BRASS });

  // 黃銅接頸
  const neck = new THREE.CylinderGeometry(0.013, 0.016, 0.055, 10);
  neck.translate(0, 0.105, 0.004);
  parts.push({ geometry: neck, color: BRASS });

  // 實心黃銅沖煮粉杯頭（沿 +Y 頂端，粉杯口朝 +Z 略上傾）
  const basket = new THREE.CylinderGeometry(0.044, 0.04, 0.048, 14);
  basket.rotateX(Math.PI / 2);
  basket.translate(0, 0.175, 0.012);
  parts.push({ geometry: basket, color: BRASS });

  // 咖啡粉餅深棕頂面（模擬壓實濃縮咖啡粉層）
  const puck = new THREE.CylinderGeometry(0.038, 0.038, 0.008, 12);
  puck.rotateX(Math.PI / 2);
  puck.translate(0, 0.175, 0.036);
  parts.push({ geometry: puck, color: palette.primary });

  // 雙側鎖耳與雙分流口
  const ears = new THREE.BoxGeometry(0.11, 0.014, 0.014);
  ears.translate(0, 0.175, 0.016);
  parts.push({ geometry: ears, color: BRASS });

  for (const x of [-0.018, 0.018]) {
    const spout = new THREE.CylinderGeometry(0.007, 0.009, 0.026, 8);
    spout.rotateZ(x > 0 ? -0.45 : 0.45);
    spout.translate(x, 0.175, -0.02);
    parts.push({ geometry: spout, color: palette.accent });
  }

  return mergeColoredParts(parts);
}

export function buildSteamPitcherGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // C 形不鏽鋼握把（原點位於握持中心）
  const handle = new THREE.BoxGeometry(0.014, 0.105, 0.024);
  handle.translate(0, 0.01, -0.005);
  parts.push({ geometry: handle, color: STEEL });

  const strutTop = new THREE.BoxGeometry(0.014, 0.014, 0.045);
  strutTop.translate(0, 0.056, 0.018);
  parts.push({ geometry: strutTop, color: STEEL });

  const strutBot = new THREE.BoxGeometry(0.014, 0.014, 0.045);
  strutBot.translate(0, -0.036, 0.018);
  parts.push({ geometry: strutBot, color: STEEL });

  // 拉絲不鏽鋼錐形奶鋼壺身（位於握把前方 +Z）
  const body = new THREE.CylinderGeometry(0.046, 0.058, 0.138, 14);
  body.translate(0, 0.015, 0.075);
  parts.push({ geometry: body, color: STEEL });

  // 壺口高溫飾環
  const rim = new THREE.TorusGeometry(0.046, 0.005, 6, 14);
  rim.rotateX(Math.PI / 2);
  rim.translate(0, 0.084, 0.075);
  parts.push({ geometry: rim, color: palette.accent });

  // 古銅高壓蒸氣噴嘴與前伸尖嘴（+Z/+Y）
  const spout = new THREE.ConeGeometry(0.02, 0.052, 10);
  spout.rotateX(Math.PI * 0.42);
  spout.translate(0, 0.088, 0.125);
  parts.push({ geometry: spout, color: COPPER });

  const nozzleTip = new THREE.CylinderGeometry(0.008, 0.011, 0.024, 8);
  nozzleTip.rotateX(Math.PI / 2);
  nozzleTip.translate(0, 0.095, 0.148);
  parts.push({ geometry: nozzleTip, color: BRASS });

  return mergeColoredParts(parts);
}

export function buildSteamBoilerPackGeometry(palette: ResolvedFighterPalette): THREE.BufferGeometry {
  const parts: ColoredPart[] = [];

  // 復古紅銅主蒸氣鍋爐桶（背掛，向 -Z 偏移）
  const tank = new THREE.CylinderGeometry(0.082, 0.082, 0.28, 14);
  tank.translate(0, 0.01, -0.105);
  parts.push({ geometry: tank, color: COPPER });

  // 上下黃銅圓頂封蓋
  const capTop = new THREE.SphereGeometry(0.082, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.5);
  capTop.translate(0, 0.15, -0.105);
  parts.push({ geometry: capTop, color: BRASS });

  const capBot = new THREE.SphereGeometry(0.082, 14, 8, 0, Math.PI * 2, Math.PI * 0.5, Math.PI * 0.5);
  capBot.translate(0, -0.13, -0.105);
  parts.push({ geometry: capBot, color: BRASS });

  // 頂部安全釋壓閥（tip 錨點）
  const valve = new THREE.CylinderGeometry(0.016, 0.02, 0.055, 8);
  valve.translate(0, 0.23, -0.105);
  parts.push({ geometry: valve, color: BRASS });

  // 背面壓力錶盤（白色錶面＋深紅指針）
  const gaugeBezel = new THREE.CylinderGeometry(0.032, 0.032, 0.016, 12);
  gaugeBezel.rotateX(Math.PI / 2);
  gaugeBezel.translate(0, 0.06, -0.188);
  parts.push({ geometry: gaugeBezel, color: BRASS });

  const gaugeFace = new THREE.CylinderGeometry(0.026, 0.026, 0.008, 12);
  gaugeFace.rotateX(Math.PI / 2);
  gaugeFace.translate(0, 0.06, -0.194);
  parts.push({ geometry: gaugeFace, color: palette.secondary });

  // 導向左肩的黃銅蒸氣彎管
  const pipe = new THREE.TorusGeometry(0.055, 0.009, 6, 12, Math.PI);
  pipe.rotateY(Math.PI / 2);
  pipe.translate(0.072, 0.14, -0.075);
  parts.push({ geometry: pipe, color: palette.accent });

  // 皮革背負箍帶
  for (const y of [-0.06, 0.08]) {
    const band = new THREE.BoxGeometry(0.22, 0.03, 0.11);
    band.translate(0, y, -0.065);
    parts.push({ geometry: band, color: DARK_STRAP });
  }

  return mergeColoredParts(parts);
}

export const BARISTA_PROP_KIT: FighterPropKit = {
  compositeTexture: 'heavy_canvas',
  defs: [
    { id: 'portafilter', materialKind: 'metal', buildGeometry: (p) => buildPortafilterGeometry(p) },
    { id: 'steam_pitcher', materialKind: 'metal', buildGeometry: (p) => buildSteamPitcherGeometry(p) },
    { id: 'steam_boiler_pack', materialKind: 'metal', buildGeometry: (p) => buildSteamBoilerPackGeometry(p) },
  ],
};

export const BARISTA_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'portafilter',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.175, 0.036],
  },
  {
    propId: 'steam_pitcher',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.095, 0.162],
  },
  {
    propId: 'steam_boiler_pack',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.255, -0.105],
  },
];
