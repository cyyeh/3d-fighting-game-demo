/**
 * 中華主廚關鍵幀片段：右手鍋鏟、左手鐵鍋，高速連段。
 * 每招的總幀與命中幀取自 MOVE_TIMINGS（= 核心幀數據），命中姿勢落在 active 起始幀。
 * 鐵鍋道具：+Y = 握柄→鍋心，+Z = 鍋口方向；鍋鏟：+Y = 柄→鏟頭，+Z = 鏟面。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, breathe, pose, xz, yz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.chef;

const SPATULA_REST: ArmSpec = { hand: [-0.27, 1.08, 0.2], elbow: [-0.5, -1, -0.5], aim: [-0.05, 0.5, 0.85], face: [0, 1, -0.4] };
const WOK_REST: ArmSpec = { hand: [0.2, 1.18, 0.3], elbow: [0.7, -1, -0.2], aim: [-0.55, 0.15, 0.8], face: [0, 1, 0] };

const S: PoseSpec = {
  hips: -0.08,
  hipsRot: [4, -14, 0],
  spine: [8, 6, 0],
  look: [0, 0, 0],
  armR: SPATULA_REST,
  armL: WOK_REST,
  legL: { foot: [0.17, 0.09, 0.2], yaw: -10 },
  legR: { foot: [-0.2, 0.09, -0.22], yaw: -35 },
  gripR: 0.85,
  gripL: 0.85,
};

const LUNGE: PoseSpec = {
  hips: -0.16,
  legL: { foot: [0.17, 0.09, 0.4], yaw: -6 },
  legR: { foot: [-0.21, 0.1, -0.34], yaw: -40, pitch: 8 },
};

const GUARD: PoseSpec = pose(S, {
  hips: -0.12,
  spine: [12, 10, 0],
  armL: { hand: [0.06, 1.3, 0.36], elbow: [0.8, -0.6, -0.2], aim: [-0.9, 0.3, 0.1], face: [0, 0, 1] },
  armR: { hand: [-0.2, 1.2, 0.16], elbow: [-0.6, -1, -0.3], aim: [0.1, 0.9, 0.3], face: [0, 0, 1] },
});

export const CHEF_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.85, gripL: 0.85 };

/** 鍋鏟斜劈（右上 → 左下）的蓄力與命中姿勢。 */
const spatulaHigh: ArmSpec = { hand: [-0.32, 1.52, 0.08], elbow: [-0.7, -0.4, -0.5], aim: [0.15, 0.9, -0.35], face: [0.2, 0.3, 0.9] };
const spatulaSlash: ArmSpec = { hand: [-0.04, 1.02, 0.55], elbow: [-0.5, -1, -0.1], aim: [0.4, -0.45, 0.8], face: [0.6, 0.6, -0.2] };
const spatulaThrust: ArmSpec = { hand: [-0.12, 1.22, 0.62], elbow: [-0.6, -1, -0.2], aim: [0.05, 0.12, 1], face: [0, 1, 0] };
const spatulaUpper: ArmSpec = { hand: [-0.16, 1.58, 0.42], elbow: [-0.6, -1, 0], aim: [0.1, 0.95, 0.3], face: [0, -0.3, 1] };
const spatulaLow: ArmSpec = { hand: [-0.32, 0.86, 0.2], elbow: [-0.5, -1, -0.3], aim: [-0.1, -0.4, 0.9], face: [0, 1, 0.4] };
/** 鐵鍋：鍋口朝上平舉、鍋底前推、上撈翻鍋。 */
const wokBack: ArmSpec = { hand: [0.42, 1.16, -0.04], elbow: [0.5, -1, -0.4], aim: [0.55, 0.1, -0.8], face: [0, 1, 0] };
const wokFront: ArmSpec = { hand: [0.1, 1.22, 0.52], elbow: [0.7, -1, 0], aim: [-0.3, 0.05, 0.95], face: [0, 1, 0] };
const wokSweepEnd: ArmSpec = { hand: [-0.28, 1.18, 0.38], elbow: [0.6, -0.6, -0.5], aim: [-0.95, 0.05, 0.25], face: [0, 1, 0] };
const wokShieldPush: ArmSpec = { hand: [0.08, 1.26, 0.62], elbow: [0.7, -1, 0], aim: [-0.9, 0.3, 0.1], face: [0, 0, -1] };
const wokLow: ArmSpec = { hand: [0.2, 0.72, 0.42], elbow: [0.6, -1, 0], aim: [-0.3, -0.25, 0.92], face: [0, 1, 0] };
const wokToss: ArmSpec = { hand: [0.12, 1.62, 0.42], elbow: [0.6, -1, 0], aim: [-0.2, 0.8, 0.55], face: [0, 0.55, -0.8] };
const wokOverhead: ArmSpec = { hand: [0.1, 1.95, 0.28], elbow: [0.6, -0.4, 0.2], aim: [-0.2, 0.75, 0.6], face: [0, 0.6, -0.8] };

export function chefClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];

  clips.push({ name: 'kf:chef/idle', frames: 96, loop: true, keys: breathe(S, 96) });

  // light_1 鏟尖快點
  {
    const m = T.light_1;
    const h = m.hits[0] ?? 6;
    clips.push({
      name: 'kf:chef/light_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 3, pose(S, { hipsRot: [4, -24, 0], armR: { hand: [-0.3, 1.12, 0.04] } }), 'out'),
        at(h, pose(S, { hipsRot: [8, 4, 0], spine: [10, 14, 0], armR: spatulaThrust, legL: { foot: [0.17, 0.09, 0.3] } }), 'strike'),
        at(h + 4, pose(S, { hipsRot: [8, 4, 0], spine: [10, 12, 0], armR: { ...spatulaThrust, hand: [-0.13, 1.21, 0.58] }, legL: { foot: [0.17, 0.09, 0.3] } }), 'linear'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // light_2 鍋緣橫掃（左 → 右）
  {
    const m = T.light_2;
    const h = m.hits[0] ?? 7;
    clips.push({
      name: 'kf:chef/light_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 3, pose(S, { hipsRot: [4, 18, 0], spine: [6, 16, 0], armL: wokBack }), 'out'),
        at(h, pose(S, { hipsRot: [6, -10, 0], spine: [8, -12, 0], armL: wokFront, legL: { foot: [0.18, 0.09, 0.28] } }), 'strike'),
        at(h + 4, pose(S, { hipsRot: [6, -26, 0], spine: [8, -24, 0], armL: wokSweepEnd, legL: { foot: [0.18, 0.09, 0.28] } }), 'out'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // light_3 鏟鍋雙擊（鍋鏟斜劈 → 鐵鍋前推擊退）
  {
    const m = T.light_3;
    const [h1 = 7, h2 = 14] = m.hits;
    clips.push({
      name: 'kf:chef/light_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(h1 - 3, pose(S, { hipsRot: [2, -26, 0], spine: [4, -6, 0], armR: spatulaHigh }), 'out'),
        at(h1, pose(S, { hipsRot: [8, 10, 0], spine: [10, 10, 0], armR: spatulaSlash }), 'strike'),
        at(h2 - 3, pose(S, { hipsRot: [6, 18, 0], spine: [6, 12, 0], armR: spatulaSlash, armL: { ...wokShieldPush, hand: [0.32, 1.2, 0.04] } }), 'out'),
        at(h2, pose(S, { ...LUNGE, hipsRot: [10, -22, 0], spine: [10, -16, 0], armR: { ...SPATULA_REST, hand: [-0.3, 1.1, 0.1] }, armL: wokShieldPush }), 'strike'),
        at(h2 + 6, pose(S, { ...LUNGE, hips: -0.15, hipsRot: [9, -20, 0], spine: [9, -14, 0], armL: { ...wokShieldPush, hand: [0.09, 1.25, 0.58] } }), 'linear'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // heavy 鐵鍋重砸（雙手舉鍋過頭 → 向下重砸）
  {
    const m = T.heavy;
    const h = m.hits[0] ?? 16;
    const overR: ArmSpec = { hand: [-0.14, 1.78, -0.02], elbow: [-0.6, 0.2, -0.6], aim: [0.3, 0.6, -0.7], face: [0, 0.6, 0.6] };
    const wind = pose(S, {
      hips: -0.03,
      hipsRot: [-8, 0, 0],
      spine: [-14, 0, 0],
      look: [-12, 0, 0],
      armL: { hand: [0.12, 1.85, -0.06], elbow: [0.6, 0.2, -0.6], aim: yz(120, -0.15), face: yz(210) },
      armR: overR,
      legL: { foot: [0.17, 0.09, 0.24] },
    });
    const mid = pose(wind, {
      hips: -0.08,
      hipsRot: [6, 0, 0],
      spine: [4, 0, 0],
      look: [0, 0, 0],
      armL: { hand: [0.1, 1.72, 0.34], elbow: [0.6, -0.4, -0.4], aim: yz(60, -0.15), face: yz(150) },
      armR: { hand: [-0.12, 1.66, 0.3], elbow: [-0.6, -0.4, -0.4], aim: [0.2, 0.9, 0.2], face: [0, 0, 1] },
    });
    const slam = pose(S, {
      ...LUNGE,
      hips: -0.27,
      hipsRot: [26, -4, 0],
      spine: [24, 0, 0],
      look: [8, 0, 0],
      armL: { hand: [0.08, 0.76, 0.6], elbow: [0.6, -1, 0], aim: yz(-30, -0.15), face: yz(60) },
      armR: { hand: [-0.12, 0.84, 0.48], elbow: [-0.6, -1, 0], aim: [0.1, 0.2, 1], face: [0, 1, 0] },
    });
    clips.push({
      name: 'kf:chef/heavy',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 8, wind, 'inOut'),
        at(h - 3, mid, 'in'),
        at(h, slam, 'strike'),
        at(h + 7, pose(slam, { hips: -0.29, spine: [26, 0, 0] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_1 熱油潑灑（甩鍋向前上方潑出）
  {
    const m = T.skill_1;
    const h = m.hits[0] ?? 14;
    clips.push({
      name: 'kf:chef/skill_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 6, pose(S, { hips: -0.14, hipsRot: [8, 22, 0], spine: [6, 16, 0], armL: { hand: [0.38, 0.95, -0.12], elbow: [0.5, -1, -0.3], aim: [-0.2, 0.15, 0.95], face: [0, 1, 0] } }), 'inOut'),
        at(h, pose(S, { ...LUNGE, hips: -0.08, hipsRot: [6, -20, 0], spine: [4, -16, 0], look: [-6, 0, 0], armL: { hand: [0.14, 1.38, 0.55], elbow: [0.6, -1, 0], aim: [-0.2, 0.55, 0.8], face: [0, 0.35, 0.95] } }), 'strike'),
        at(h + 6, pose(S, { ...LUNGE, hips: -0.06, hipsRot: [4, -24, 0], spine: [2, -18, 0], look: [-8, 0, 0], armL: { hand: [0.06, 1.52, 0.48], elbow: [0.6, -1, 0], aim: [-0.1, 0.9, 0.3], face: [0, 0.2, 1] } }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_2 猛火翻炒（三段突進翻炒 + 強化第四段）
  {
    const m = T.skill_2;
    const [h1 = 12, h2 = 26, h3 = 40, h4 = 52] = m.hits;
    const lowPrep = pose(S, { ...LUNGE, hips: -0.18, hipsRot: [16, 10, 0], spine: [12, 6, 0], armL: wokLow, armR: spatulaLow });
    const toss1 = pose(S, { ...LUNGE, hips: -0.1, hipsRot: [6, -10, 0], spine: [4, -8, 0], armL: wokToss });
    const slashWind = pose(S, { ...LUNGE, hips: -0.15, hipsRot: [8, -22, 0], spine: [8, -14, 0], armL: wokFront, armR: { hand: [-0.46, 1.2, 0.08], elbow: [-0.6, -0.8, -0.4], aim: xz(-40), face: xz(50) } });
    const slash = pose(S, { ...LUNGE, hips: -0.15, hipsRot: [8, 16, 0], spine: [8, 12, 0], armL: { ...wokFront, hand: [0.22, 1.18, 0.4] }, armR: { hand: [0.08, 1.2, 0.55], elbow: [-0.6, -1, 0], aim: xz(30), face: xz(120) } });
    const deep = pose(S, { ...LUNGE, hips: -0.24, hipsRot: [22, 0, 0], spine: [16, 0, 0], armL: { ...wokLow, hand: [0.05, 0.7, 0.44] }, armR: spatulaLow });
    const bigToss = pose(S, { hips: -0.02, hipsRot: [-6, -8, 0], spine: [-8, 0, 0], look: [-18, 0, 0], armL: wokOverhead, armR: spatulaUpper, legL: { foot: [0.17, 0.12, 0.36], pitch: 20 }, legR: { foot: [-0.2, 0.12, -0.28], pitch: 25 } });
    const finale = pose(bigToss, { armR: { ...spatulaUpper, hand: [-0.2, 1.82, 0.22] }, armL: { ...wokOverhead, hand: [0.16, 1.9, 0.26] } });
    clips.push({
      name: 'kf:chef/skill_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h1 - 4, lowPrep, 'out'),
        at(h1, toss1, 'strike'),
        at(h2 - 6, slashWind, 'inOut'),
        at(h2, slash, 'strike'),
        at(h3 - 7, deep, 'inOut'),
        at(h3, bigToss, 'strike'),
        at(h4 - 6, deep, 'inOut'),
        at(h4, finale, 'strike'),
        at(h4 + 6, pose(finale, { hips: -0.04 }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_3 翻鍋衝天（下蹲 → 鐵鍋由下往上翻挑）
  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 8;
    const crouch = pose(S, { hips: -0.24, hipsRot: [18, 10, 0], spine: [12, 6, 0], armL: { ...wokLow, hand: [0.2, 0.62, 0.44] }, armR: spatulaLow });
    const up = pose(S, {
      hips: 0,
      hipsRot: [-10, -5, 0],
      spine: [-12, 0, 0],
      look: [-28, 0, 0],
      armL: wokOverhead,
      armR: { ...spatulaUpper, hand: [-0.3, 1.4, 0.2] },
      legL: { foot: [0.15, 0.12, 0.2], pitch: 25 },
      legR: { foot: [-0.18, 0.13, -0.2], pitch: 30 },
    });
    clips.push({
      name: 'kf:chef/skill_3',
      frames: m.total,
      keys: [at(0, S), at(h - 4, crouch, 'out'), at(h, up, 'strike'), at(h + 6, pose(up, { hips: -0.02 }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  // ultimate 烈火爆炒連斬
  {
    const m = T.ultimate;
    const [h0 = 10, ...rest] = m.hits;
    const [l1 = 32, l2 = 42, l3 = 52, l4 = 62, l5 = 72, l6 = 82, fin = 96] = rest;
    const whiff = m.whiffJumpTo ?? 126;
    const charge = pose(S, { hips: -0.2, hipsRot: [16, 12, 0], spine: [12, 8, 0], armR: { ...spatulaLow, hand: [-0.36, 0.9, -0.05] }, armL: { ...wokBack, hand: [0.4, 1.0, -0.08] } });
    const dashStrike = pose(S, { ...LUNGE, hips: -0.22, hipsRot: [16, 6, 0], spine: [12, 12, 0], armR: spatulaThrust, armL: { ...wokBack, hand: [0.36, 1.1, -0.02] } });
    const base = pose(S, { ...LUNGE, hips: -0.14 });
    const slashA = pose(base, { hipsRot: [8, 12, 0], spine: [8, 10, 0], armR: spatulaSlash });
    const windA = pose(base, { hipsRot: [4, -24, 0], spine: [4, -8, 0], armR: spatulaHigh });
    const windB = pose(base, { hipsRot: [4, 20, 0], spine: [6, 14, 0], armL: wokBack, armR: { ...SPATULA_REST, hand: [-0.3, 1.1, 0.12] } });
    const sweepB = pose(base, { hipsRot: [6, -20, 0], spine: [8, -18, 0], armL: wokSweepEnd });
    const windC = pose(base, { hips: -0.2, hipsRot: [14, -10, 0], spine: [12, 0, 0], armR: spatulaLow });
    const upperC = pose(base, { hips: -0.08, hipsRot: [0, 8, 0], spine: [-4, 6, 0], look: [-10, 0, 0], armR: spatulaUpper });
    const windD = pose(base, { hipsRot: [-4, 0, 0], spine: [-8, 0, 0], armL: { ...wokOverhead, hand: [0.14, 1.86, 0.1] } });
    const smashD = pose(base, { hips: -0.22, hipsRot: [20, 0, 0], spine: [18, 0, 0], armL: { hand: [0.08, 0.86, 0.6], elbow: [0.6, -1, 0], aim: yz(-30, -0.2), face: yz(60) } });
    const windE = pose(base, { hipsRot: [4, -26, 0], armR: { hand: [-0.3, 1.14, -0.02], elbow: [-0.5, -1, -0.5], aim: [0, 0.2, 1], face: [0, 1, 0] } });
    const thrustE = pose(base, { hips: -0.18, hipsRot: [10, 8, 0], spine: [10, 14, 0], armR: spatulaThrust });
    const windF = pose(base, { hips: -0.22, hipsRot: [16, 10, 0], armL: { ...wokLow, hand: [0.24, 0.72, 0.36] } });
    const scoopF = pose(base, { hips: -0.1, hipsRot: [0, -8, 0], spine: [-4, -6, 0], armL: wokToss });
    const finalWind = pose(S, { hips: -0.3, hipsRot: [24, 0, 0], spine: [18, 0, 0], armL: { ...wokLow, hand: [0.18, 0.6, 0.36] }, armR: { ...spatulaLow, hand: [-0.28, 0.66, 0.3] } });
    const finalPose = pose(S, {
      hips: 0,
      hipsRot: [-10, 0, 0],
      spine: [-14, 0, 0],
      look: [-26, 0, 0],
      armL: { ...wokOverhead, hand: [0.2, 2.0, 0.2] },
      armR: { hand: [-0.22, 2.0, 0.18], elbow: [-0.6, -0.4, 0.2], aim: [0, 1, 0.1], face: [0, 0, 1] },
      legL: { foot: [0.2, 0.1, 0.2], pitch: 15 },
      legR: { foot: [-0.22, 0.1, -0.2], pitch: 15 },
    });
    const recover = pose(S, { hips: -0.14, hipsRot: [10, -10, 0], spine: [10, 4, 0], armR: { ...SPATULA_REST, hand: [-0.3, 0.98, 0.18] }, armL: { ...WOK_REST, hand: [0.26, 1.04, 0.24] } });
    clips.push({
      name: 'kf:chef/ultimate',
      frames: m.total,
      keys: [
        at(0, S),
        at(h0 - 5, charge, 'out'),
        at(h0, dashStrike, 'strike'),
        at(20, pose(dashStrike, { hips: -0.24 }), 'linear'),
        at(l1 - 6, windA, 'inOut'),
        at(l1, slashA, 'strike'),
        at(l2 - 5, windB, 'out'),
        at(l2, sweepB, 'strike'),
        at(l3 - 5, windC, 'out'),
        at(l3, upperC, 'strike'),
        at(l4 - 5, windD, 'out'),
        at(l4, smashD, 'strike'),
        at(l5 - 5, windE, 'out'),
        at(l5, thrustE, 'strike'),
        at(l6 - 5, windF, 'out'),
        at(l6, scoopF, 'strike'),
        at(fin - 8, finalWind, 'inOut'),
        at(fin, finalPose, 'strike'),
        at(fin + 16, pose(finalPose, { hips: -0.02, spine: [-12, 0, 0] }), 'linear'),
        at(whiff, recover, 'inOut'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // victory：拋鍋接住、鍋鏟指向前方
  {
    const toss = pose(S, { hips: -0.04, armL: { hand: [0.2, 1.5, 0.36], elbow: [0.6, -1, 0], aim: [-0.2, 0.7, 0.7], face: [0, 0.6, -0.8] }, look: [-14, 0, 0] });
    const catchP = pose(S, { hips: -0.1, armL: { ...WOK_REST, hand: [0.22, 1.2, 0.34] } });
    const proud = pose(S, {
      hips: -0.02,
      hipsRot: [0, -18, 0],
      spine: [-2, 8, 0],
      look: [-6, 0, 0],
      armR: { hand: [-0.24, 1.42, 0.46], elbow: [-0.6, -1, 0], aim: [0.05, 0.3, 1], face: [0, 1, -0.2] },
      armL: { hand: [0.3, 1.02, 0.06], elbow: [0.8, -0.3, -0.4], aim: [-0.35, 0, 0.95], face: [0, 1, 0] },
      legL: { foot: [0.14, 0.09, 0.12], yaw: -5 },
      legR: { foot: [-0.16, 0.09, -0.1], yaw: -25 },
    });
    clips.push({
      name: 'kf:chef/victory',
      frames: 90,
      keys: [at(0, S), at(18, toss, 'out'), at(32, catchP, 'in'), at(54, proud, 'settle'), at(90, pose(proud, { hips: -0.025 }), 'linear')],
    });
  }

  return clips;
}
