/**
 * 精品咖啡師關鍵幀：右手黃銅沖煮把手（+Y = 粉杯座、+Z = 出液口）、左手蒸氣奶鋼壺（+Y = 壺口、+Z = 壺嘴噴口）。
 * 幀數一律讀 MOVE_TIMINGS.barista。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, breathe, pose, shake, spin, xz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.barista;

const PORTA_REST: ArmSpec = {
  hand: [-0.24, 1.12, 0.22],
  elbow: [-0.5, -0.95, -0.35],
  aim: [-0.12, 0.65, 0.75],
  face: [0.1, 0.75, -0.65],
};
const PITCHER_REST: ArmSpec = {
  hand: [0.22, 1.16, 0.24],
  elbow: [0.55, -0.9, -0.25],
  aim: [-0.08, 0.96, 0.26],
  face: [-0.12, -0.25, 0.96],
};
const PORTA_JAB: ArmSpec = {
  hand: [-0.08, 1.24, 0.58],
  elbow: [-0.45, -0.85, -0.1],
  aim: [0.06, 0.15, 0.98],
  face: [0, 0.98, -0.15],
  reach: 14,
};
const PITCHER_STEAM: ArmSpec = {
  hand: [0.08, 1.24, 0.56],
  elbow: [0.5, -0.75, -0.05],
  aim: [0, 0.98, 0.18],
  face: [0, -0.18, 0.98],
  reach: 12,
};

const S: PoseSpec = {
  hips: -0.07,
  hipsRot: [4, -12, 0],
  spine: [6, 6, 0],
  look: [0, 0, 0],
  armR: PORTA_REST,
  armL: PITCHER_REST,
  legL: { foot: [0.16, 0.09, 0.18], yaw: -8 },
  legR: { foot: [-0.19, 0.09, -0.18], yaw: -30 },
  gripR: 0.86,
  gripL: 0.84,
};

const LUNGE: PoseSpec = {
  hips: -0.15,
  legL: { foot: [0.16, 0.09, 0.38], yaw: -6 },
  legR: { foot: [-0.2, 0.1, -0.32], yaw: -34, pitch: 8 },
};

const GUARD = pose(S, {
  hips: -0.12,
  hipsRot: [8, -6, 0],
  spine: [12, 6, 0],
  armR: { hand: [-0.16, 1.28, 0.3], elbow: [-0.5, -0.7, -0.2], aim: [0.45, 0.82, 0.35], face: [0, 0.35, 0.94] },
  armL: { hand: [0.12, 1.28, 0.34], elbow: [0.55, -0.65, -0.15], aim: [-0.25, 0.92, 0.3], face: [0.1, -0.25, 0.96] },
});

export const BARISTA_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.86, gripL: 0.84 };

export function baristaClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];

  clips.push({ name: 'kf:barista/idle', frames: 96, loop: true, keys: breathe(S, 96, 0.011, 1.8) });

  // light_1 把手前敲
  {
    const m = T.light_1;
    const h = m.hits[0] ?? 6;
    const wind = pose(S, { hipsRot: [4, -22, 0], spine: [4, -10, 0], armR: { ...PORTA_REST, hand: [-0.32, 1.14, 0.04] } });
    const hit = pose(S, { ...LUNGE, hipsRot: [8, 8, 0], spine: [10, 16, 0], armR: PORTA_JAB });
    clips.push({
      name: 'kf:barista/light_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(1, h - 3), wind, 'out'),
        at(h, hit, 'strike'),
        at(h + 4, pose(hit, { armR: { ...PORTA_JAB, hand: [-0.1, 1.22, 0.52] } }), 'linear'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // light_2 奶鋼壺橫甩
  {
    const m = T.light_2;
    const h = m.hits[0] ?? 8;
    const wind = pose(S, {
      hipsRot: [4, 20, 0],
      spine: [6, 16, 0],
      armL: { hand: [0.38, 1.18, 0.0], elbow: [0.55, -0.8, -0.35], aim: [0.2, 0.92, -0.34], face: [0.6, -0.1, 0.79] },
    });
    const hit = pose(S, {
      ...LUNGE,
      hipsRot: [8, -16, 0],
      spine: [10, -20, 0],
      armL: { hand: [-0.04, 1.22, 0.54], elbow: [0.55, -0.7, -0.05], aim: [-0.25, 0.85, 0.46], face: [-0.4, -0.3, 0.86] },
    });
    clips.push({
      name: 'kf:barista/light_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(1, h - 4), wind, 'out'),
        at(h, hit, 'strike'),
        at(h + 4, pose(hit, { hipsRot: [8, -24, 0], spine: [10, -26, 0] }), 'out'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // light_3 填壓重擊（高提沖煮把手 → 沉穩前壓重擊）
  {
    const m = T.light_3;
    const h = m.hits[0] ?? 10;
    const raise = pose(S, {
      hipsRot: [2, -24, 0],
      spine: [-4, -12, 0],
      armR: { hand: [-0.26, 1.54, 0.08], elbow: [-0.6, -0.3, -0.4], aim: [0.1, 0.9, -0.42], face: [0.1, 0.42, 0.9] },
    });
    const tamp = pose(S, {
      ...LUNGE,
      hips: -0.2,
      hipsRot: [14, 10, 0],
      spine: [18, 16, 0],
      look: [6, 0, 0],
      armR: { hand: [-0.04, 1.06, 0.58], elbow: [-0.5, -0.9, 0], aim: [0.15, -0.4, 0.9], face: [0.1, 0.9, 0.4] },
    });
    clips.push({
      name: 'kf:barista/light_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 5, raise, 'inOut'),
        at(h, tamp, 'strike'),
        at(h + 5, pose(tamp, { hips: -0.22, spine: [20, 18, 0] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // heavy 雙器迴旋（360° 雙手廣域橫掃）
  {
    const m = T.heavy;
    const h = m.hits[0] ?? 17;
    const sweep = pose(S, {
      ...LUNGE,
      hips: -0.16,
      hipsRot: [8, 0, 0],
      spine: [10, 0, 0],
      armL: { hand: [0.06, 1.2, 0.56], elbow: [0.65, -0.6, -0.1], aim: xz(20, 0.5), face: xz(0, -0.2) },
      armR: { hand: [-0.26, 1.16, 0.42], elbow: [-0.65, -0.6, -0.2], aim: xz(-35, 0.25), face: [0, 0.95, -0.3] },
    });
    clips.push({
      name: 'kf:barista/heavy',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 9, spin(sweep, -135), 'inOut'),
        at(h, spin(sweep, 0), 'strike'),
        at(h + 7, spin(sweep, 110), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_1 9 Bar 高壓蒸氣（奶鋼壺對準前方噴射高壓蒸氣＋後座震動）
  {
    const m = T.skill_1;
    const h = m.hits[0] ?? 12;
    const prep = pose(S, {
      hips: -0.14,
      hipsRot: [8, 12, 0],
      spine: [8, 10, 0],
      armL: { ...PITCHER_REST, hand: [0.26, 1.14, 0.14] },
      armR: { ...PORTA_REST, hand: [-0.32, 1.06, 0.08] },
    });
    const blast = pose(S, {
      ...LUNGE,
      hips: -0.18,
      hipsRot: [10, -8, 0],
      spine: [10, -8, 0],
      armL: PITCHER_STEAM,
      armR: { ...PORTA_REST, hand: [-0.3, 1.04, 0.04] },
    });
    clips.push({
      name: 'kf:barista/skill_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 6, prep, 'out'),
        at(h, blast, 'strike'),
        ...shake(blast, h + 2, Math.min(m.total - 10, h + 14), 3, 0.012, 'armL'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_2 滾燙濃縮潑灑（右手沖煮把手由低向斜前扇形揮灑）
  {
    const m = T.skill_2;
    const h = m.hits[0] ?? 11;
    const low = pose(S, {
      hips: -0.16,
      hipsRot: [10, -24, 0],
      spine: [10, -16, 0],
      armR: { hand: [-0.36, 0.94, 0.0], elbow: [-0.55, -1, -0.35], aim: [-0.35, 0.25, 0.9], face: [0, 0.95, -0.3] },
    });
    const splash = pose(S, {
      ...LUNGE,
      hips: -0.1,
      hipsRot: [6, 22, 0],
      spine: [6, 22, 0],
      look: [-4, 0, 0],
      armR: { hand: [0.06, 1.38, 0.56], elbow: [-0.45, -0.75, 0], aim: [0.3, 0.45, 0.84], face: [0.1, 0.85, -0.5] },
    });
    clips.push({
      name: 'kf:barista/skill_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 5, low, 'inOut'),
        at(h, splash, 'strike'),
        at(h + 6, pose(splash, { hipsRot: [6, 28, 0], spine: [4, 28, 0] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_3 旋風打發（0–25 拉花反制架式 → 26 起手蓄勢 → 30 幀 360° 旋風反擊）
  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 30;
    const jump = m.jumpTo ?? h - 4;
    const poise = pose(S, {
      hips: -0.14,
      hipsRot: [10, 14, 0],
      spine: [12, 12, 0],
      armL: { hand: [0.14, 1.32, 0.36], elbow: [0.6, -0.55, -0.1], aim: [-0.3, 0.92, 0.25], face: [0.2, -0.2, 0.96] },
      armR: { hand: [-0.14, 1.24, 0.34], elbow: [-0.6, -0.65, -0.1], aim: [0.35, 0.82, 0.45], face: [-0.2, 0.45, 0.87] },
    });
    const coil = pose(poise, { hips: -0.2, hipsRot: [12, 32, 0], spine: [14, 24, 0] });
    const whirl = pose(S, {
      ...LUNGE,
      hips: -0.14,
      hipsRot: [8, 0, 0],
      spine: [10, 0, 0],
      armL: { hand: [0.16, 1.24, 0.56], elbow: [0.7, -0.5, 0], aim: xz(25, 0.3), face: xz(-10) },
      armR: { hand: [-0.24, 1.2, 0.44], elbow: [-0.7, -0.5, 0], aim: xz(-30, 0.3), face: [0, 0.95, 0.3] },
    });
    const prep1 = Math.max(2, Math.round(jump * 0.25));
    const prep2 = Math.max(prep1 + 1, jump - 6);
    clips.push({
      name: 'kf:barista/skill_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(prep1, poise, 'out'),
        at(prep2, pose(poise, { hips: -0.16, spine: [14, 14, 0] }), 'inOut'),
        at(jump - 1, poise, 'linear'),
        at(jump, coil, 'linear'),
        at(h, spin(whirl, 0), 'strike'),
        at(h + 5, spin(whirl, 140), 'linear'),
        at(h + 10, spin(whirl, 280), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // ultimate 極致萃取・高壓蒸氣爆沖（蓄壓半蹲 → 雙手托舉噴射超大蒸氣柱）
  {
    const m = T.ultimate;
    const h = m.hits[0] ?? 28;
    const charge = pose(S, {
      hips: -0.24,
      hipsRot: [16, 16, 0],
      spine: [16, 12, 0],
      look: [-8, 0, 0],
      armL: { hand: [0.22, 1.0, 0.14], elbow: [0.55, -0.9, -0.3], aim: [0.1, 0.92, -0.35], face: [0.1, 0.35, 0.93] },
      armR: { hand: [-0.22, 1.04, 0.14], elbow: [-0.55, -0.9, -0.3], aim: [-0.15, 0.8, 0.58], face: [0, 0.58, -0.8] },
    });
    const blast = pose(S, {
      ...LUNGE,
      hips: -0.22,
      hipsRot: [14, -10, 0],
      spine: [12, -10, 0],
      look: [-4, 0, 0],
      armL: { ...PITCHER_STEAM, hand: [0.06, 1.28, 0.62], reach: 18 },
      armR: { hand: [-0.12, 1.18, 0.44], elbow: [-0.55, -0.85, -0.1], aim: [0.4, 0.72, 0.56], face: [0, 0.6, -0.8] },
    });
    clips.push({
      name: 'kf:barista/ultimate',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(4, Math.round(h * 0.35)), charge, 'out'),
        at(h - 6, pose(charge, { hips: -0.26, spine: [18, 16, 0] }), 'inOut'),
        at(h, blast, 'strike'),
        ...shake(blast, h + 3, Math.min(m.total - 16, h + 32), 3, 0.015, 'both'),
        at(m.total - 12, pose(S, { hips: -0.1, spine: [8, 0, 0] }), 'inOut'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // victory：優雅高舉拉花手勢並微微頷首致意
  {
    const pour = pose(S, {
      hips: -0.04,
      hipsRot: [0, -14, 0],
      spine: [-2, 10, 0],
      look: [-4, 0, 0],
      armL: { hand: [0.14, 1.46, 0.34], elbow: [0.55, -0.65, -0.1], aim: [-0.2, 0.8, 0.56], face: [-0.15, -0.55, 0.82] },
      armR: { hand: [-0.16, 1.24, 0.36], elbow: [-0.55, -0.85, -0.1], aim: [0.2, 0.65, 0.73], face: [0, 0.72, -0.68] },
    });
    clips.push({
      name: 'kf:barista/victory',
      frames: 90,
      keys: [
        at(0, S),
        at(26, pose(S, { armL: { ...PITCHER_REST, hand: [0.22, 1.38, 0.32] } }), 'out'),
        at(52, pour, 'settle'),
        at(90, pose(pour, { hips: -0.025 }), 'linear'),
      ],
    });
  }

  return clips;
}
