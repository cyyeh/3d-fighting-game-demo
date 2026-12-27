/**
 * 化學研究員關鍵幀：右手液氮噴槍（+Y = 噴嘴口、+Z = 閥口側），左手液態氮杜瓦瓶（skill_1 取出，+Y = 瓶口）。
 * 幀數一律讀 MOVE_TIMINGS.scientist。閃避與低溫區域由核心處理，片段僅做姿態與出手。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, both, breathe, pose, shake, spin, xz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.scientist;

const SPRAYER_REST: ArmSpec = {
  hand: [-0.24, 1.12, 0.2],
  elbow: [-0.5, -0.95, -0.3],
  aim: [-0.06, 0.45, 0.89],
  face: [0.05, 0.89, -0.45],
};
const LEFT_POISE: ArmSpec = {
  hand: [0.22, 1.18, 0.24],
  elbow: [0.5, -0.9, -0.25],
  aim: [-0.15, 0.85, 0.5],
  face: [0, -0.5, 0.86],
};
const SPRAYER_AIM: ArmSpec = {
  hand: [-0.08, 1.24, 0.56],
  elbow: [-0.45, -0.8, -0.1],
  aim: [0.02, 0.06, 0.998],
  face: [0, 0.998, -0.06],
  reach: 14,
};

const S: PoseSpec = {
  hips: -0.06,
  hipsRot: [3, -12, 0],
  spine: [5, 6, 0],
  look: [0, 0, 0],
  armR: SPRAYER_REST,
  armL: LEFT_POISE,
  legL: { foot: [0.15, 0.09, 0.16], yaw: -8 },
  legR: { foot: [-0.18, 0.09, -0.18], yaw: -28 },
  gripR: 0.86,
  gripL: 0.65,
};

const LUNGE: PoseSpec = {
  hips: -0.14,
  legL: { foot: [0.16, 0.09, 0.36], yaw: -6 },
  legR: { foot: [-0.2, 0.1, -0.3], yaw: -32, pitch: 8 },
};

const GUARD = pose(S, {
  hips: -0.12,
  hipsRot: [8, -6, 0],
  spine: [12, 6, 0],
  armR: { hand: [-0.14, 1.26, 0.32], elbow: [-0.5, -0.7, -0.2], aim: [0.45, 0.8, 0.4], face: [0, 0.4, 0.92] },
  armL: { hand: [0.1, 1.32, 0.32], elbow: [0.55, -0.6, -0.15], aim: [-0.5, 0.78, 0.36], face: [0, -0.35, 0.94] },
});

export const SCIENTIST_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.86, gripL: 0.65 };

export function scientistClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];

  clips.push({ name: 'kf:scientist/idle', frames: 96, loop: true, keys: breathe(S, 96, 0.01, 1.6) });

  // light_1 噴槍敲擊
  {
    const m = T.light_1;
    const h = m.hits[0] ?? 6;
    const wind = pose(S, { hipsRot: [3, -22, 0], spine: [4, -10, 0], armR: { ...SPRAYER_REST, hand: [-0.32, 1.14, 0.04] } });
    const hit = pose(S, { ...LUNGE, hipsRot: [8, 8, 0], spine: [10, 14, 0], armR: SPRAYER_AIM });
    clips.push({
      name: 'kf:scientist/light_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(1, h - 3), wind, 'out'),
        at(h, hit, 'strike'),
        at(h + 4, pose(hit, { armR: { ...SPRAYER_AIM, hand: [-0.1, 1.22, 0.5] } }), 'linear'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // light_2 冷霧短噴（橫向扇形短噴冷霧）
  {
    const m = T.light_2;
    const h = m.hits[0] ?? 8;
    const wind = pose(S, {
      hipsRot: [4, -26, 0],
      spine: [6, -16, 0],
      armR: { hand: [-0.36, 1.22, 0.12], elbow: [-0.6, -0.75, -0.25], aim: xz(-48, 0.06), face: [0, 1, 0] },
    });
    const sweep = pose(S, {
      ...LUNGE,
      hipsRot: [8, 18, 0],
      spine: [10, 20, 0],
      armR: { hand: [0.06, 1.22, 0.54], elbow: [-0.45, -0.75, -0.05], aim: xz(32, 0.05), face: [0, 1, 0] },
    });
    clips.push({
      name: 'kf:scientist/light_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(1, h - 4), wind, 'out'),
        at(h, sweep, 'strike'),
        at(h + 4, pose(sweep, { hipsRot: [8, 26, 0], spine: [10, 26, 0] }), 'out'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // light_3 噴槍迴擊（反手大幅甩擊擊退）
  {
    const m = T.light_3;
    const h = m.hits[0] ?? 10;
    const coil = pose(S, {
      hipsRot: [4, 22, 0],
      spine: [6, 18, 0],
      armR: { hand: [0.08, 1.24, 0.3], elbow: [-0.4, -0.75, 0.1], aim: xz(55, 0.2), face: [0, 1, 0] },
    });
    const whip = pose(S, {
      ...LUNGE,
      hipsRot: [10, -24, 0],
      spine: [12, -24, 0],
      armR: { hand: [-0.28, 1.24, 0.52], elbow: [-0.65, -0.7, -0.1], aim: xz(-32, 0.08), face: [0, 1, 0] },
    });
    clips.push({
      name: 'kf:scientist/light_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 5, coil, 'inOut'),
        at(h, whip, 'strike'),
        at(h + 5, pose(whip, { hipsRot: [10, -32, 0], spine: [12, -30, 0] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // heavy 急凍重擊（高舉噴槍凝聚霜壓 → 向下重砸）
  {
    const m = T.heavy;
    const h = m.hits[0] ?? 18;
    const raise = pose(S, {
      hips: -0.04,
      hipsRot: [-6, -12, 0],
      spine: [-10, -8, 0],
      look: [-8, 0, 0],
      armR: { hand: [-0.16, 1.66, 0.06], elbow: [-0.6, -0.1, -0.4], aim: [0.05, 0.94, -0.34], face: [0, 0.34, 0.94] },
      armL: { hand: [0.06, 1.56, 0.14], elbow: [0.55, -0.2, -0.3], aim: [-0.2, 0.9, -0.38], face: [0, 0.38, 0.92] },
    });
    const slam = pose(S, {
      ...LUNGE,
      hips: -0.24,
      hipsRot: [22, 8, 0],
      spine: [24, 10, 0],
      look: [10, 0, 0],
      armR: { hand: [-0.04, 0.94, 0.58], elbow: [-0.5, -1, 0], aim: [0.05, -0.38, 0.92], face: [0, 0.92, 0.38] },
      armL: { hand: [0.16, 1.06, 0.24], elbow: [0.55, -0.9, -0.15], aim: [-0.1, 0.4, 0.91], face: [0, -0.9, 0.4] },
    });
    clips.push({
      name: 'kf:scientist/heavy',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 9, raise, 'inOut'),
        at(h - 3, pose(raise, { spine: [-14, -8, 0] }), 'linear'),
        at(h, slam, 'strike'),
        at(h + 7, pose(slam, { hips: -0.26, spine: [26, 10, 0] }), 'linear'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_1 液態氮投擲（左手取出杜瓦瓶高拋投出）
  {
    const m = T.skill_1;
    const h = m.hits[0] ?? 14;
    const cock: ArmSpec = { hand: [0.3, 1.18, -0.14], elbow: [0.5, -0.75, -0.45], aim: [0.2, 0.45, -0.87], face: [0, 0.87, 0.45] };
    const throwArm: ArmSpec = { hand: [0.04, 1.56, 0.52], elbow: [0.35, -0.3, 0.15], aim: [0.08, 0.58, 0.81], face: [0, 0.81, -0.58] };
    clips.push({
      name: 'kf:scientist/skill_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 7, pose(S, { hipsRot: [4, 18, 0], spine: [4, 14, 0], armL: cock, gripL: 0.9 }), 'out'),
        at(h, pose(S, { ...LUNGE, hipsRot: [10, -12, 0], spine: [12, -10, 0], look: [-6, 0, 0], armL: throwArm, gripL: 0.3 }), 'strike'),
        at(h + 6, pose(S, { armL: { ...throwArm, hand: [0.02, 1.4, 0.44] }, spine: [8, -6, 0] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_2 急凍噴流（左手前移扶穩隔冷噴管，雙手控管發射持續低溫噴流＋震動）
  {
    const m = T.skill_2;
    const h = m.hits[0] ?? 12;
    const tubeHold: ArmSpec = { ...SPRAYER_AIM, hand: [-0.04, 1.22, 0.28], reach: 4 };
    const aimPose = pose(S, {
      ...LUNGE,
      hips: -0.16,
      hipsRot: [10, 6, 0],
      spine: [10, 10, 0],
      ...both(tubeHold, 0.22, [0.45, -0.85, -0.05]),
      gripL: 0.85,
    });
    clips.push({
      name: 'kf:scientist/skill_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 6, pose(S, { hips: -0.12, armR: { ...SPRAYER_REST, hand: [-0.2, 1.18, 0.26] } }), 'out'),
        at(h, aimPose, 'strike'),
        ...shake(aimPose, h + 3, Math.min(m.total - 10, h + 24), 3, 0.012, 'both'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_3 中和氣幕（4 幀起手側身甩霧閃避反制）
  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 4;
    const evade = pose(S, {
      hips: -0.12,
      hipsRot: [8, 34, -8],
      spine: [10, 38, -8],
      look: [0, 30, 0],
      armR: { hand: [-0.32, 1.2, 0.06], elbow: [-0.55, -0.8, -0.3], aim: [-0.5, 0.3, 0.81], face: [0, 0.94, -0.34] },
      armL: { hand: [0.32, 1.28, 0.24], elbow: [0.65, -0.6, -0.1], aim: [0.6, 0.5, 0.62], face: [0, -0.6, 0.8] },
      legL: { foot: [0.36, 0.1, -0.06], yaw: 18 },
      legR: { foot: [-0.1, 0.1, -0.32], yaw: 10 },
    });
    clips.push({
      name: 'kf:scientist/skill_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(1, h - 2), pose(S, { hipsRot: [6, 16, 0], spine: [6, 18, 0] }), 'out'),
        at(h, evade, 'strike'),
        at(h + 10, pose(evade, { hipsRot: [6, 20, -4], spine: [8, 22, -4] }), 'linear'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // ultimate 絕對零度・實驗室急凍封鎖（高舉充能 → 4 段 360° 急凍掃場 → 72 幀碎冰爆發）
  {
    const m = T.ultimate;
    const hits = m.hits;
    const h0 = hits[0] ?? 32;
    const fin = hits[hits.length - 1] ?? 72;

    const charge = pose(S, {
      hips: -0.1,
      hipsRot: [-8, 0, 0],
      spine: [-12, 0, 0],
      look: [-14, 0, 0],
      armR: { hand: [-0.14, 1.72, 0.16], elbow: [-0.5, -0.1, -0.2], aim: [0, 0.98, 0.18], face: [0, -0.18, 0.98] },
      armL: { hand: [0.18, 1.48, 0.22], elbow: [0.55, -0.4, -0.1], aim: [-0.3, 0.85, 0.42], face: [0, -0.4, 0.92] },
    });
    const pulse = pose(S, {
      hips: -0.14,
      spine: [8, 0, 0],
      armR: { hand: [-0.12, 1.18, 0.46], elbow: [-0.5, -0.75, -0.1], aim: xz(0, -0.18), face: [0, 0.98, 0.18] },
      armL: { hand: [0.24, 1.24, 0.3], elbow: [0.6, -0.6, -0.1], aim: xz(45, 0.2), face: [0, 1, 0] },
    });
    const shatter = pose(S, {
      ...LUNGE,
      hips: -0.24,
      hipsRot: [16, 0, 0],
      spine: [18, 0, 0],
      look: [-6, 0, 0],
      armR: { hand: [-0.36, 1.32, 0.44], elbow: [-0.75, -0.4, -0.1], aim: [-0.55, 0.25, 0.8], face: [0, 0.95, -0.3] },
      armL: { hand: [0.36, 1.32, 0.44], elbow: [0.75, -0.4, -0.1], aim: [0.55, 0.25, 0.8], face: [0, -0.3, 0.95] },
    });

    const keys = [
      at(0, S),
      at(Math.round(h0 * 0.45), pose(charge, { spine: [-16, 0, 0] }), 'out'),
      at(h0 - 6, charge, 'inOut'),
    ];
    const loops = hits.slice(0, -1);
    loops.forEach((frame, i) => {
      keys.push(at(frame, spin(pulse, i * 90), 'strike'));
    });
    keys.push(at(fin - 8, pose(charge, { hips: -0.16, spine: [-8, 0, 0] }), 'inOut'));
    keys.push(at(fin, shatter, 'strike'));
    keys.push(at(Math.min(m.total - 10, fin + 10), pose(shatter, { hips: -0.2 }), 'linear'));
    keys.push(at(m.total, S, 'inOut'));

    clips.push({ name: 'kf:scientist/ultimate', frames: m.total, keys });
  }

  // victory：左手輕推護目鏡、右手冷靜端持液氮噴槍
  {
    const adjust = pose(S, {
      hips: -0.02,
      hipsRot: [0, -16, 0],
      spine: [-2, 10, 0],
      look: [-4, 0, 0],
      armL: { hand: [0.08, 1.56, 0.14], elbow: [0.6, -0.45, 0.1], aim: [-0.65, 0.65, 0.38], face: [0, -0.4, 0.92] },
      armR: { hand: [-0.24, 1.28, 0.26], elbow: [-0.55, -0.8, -0.2], aim: [-0.1, 0.82, 0.56], face: [0, 0.56, -0.82] },
    });
    clips.push({
      name: 'kf:scientist/victory',
      frames: 90,
      keys: [
        at(0, S),
        at(24, pose(S, { armL: { hand: [0.16, 1.44, 0.22] } }), 'out'),
        at(50, adjust, 'settle'),
        at(90, pose(adjust, { hips: -0.025 }), 'linear'),
      ],
    });
  }

  return clips;
}
