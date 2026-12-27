/**
 * 職業拳擊手關鍵幀：雙手職業拳套（+Z = 指節打擊面、+Y = 拇指側，grip = 1）。
 * 幀數一律讀 MOVE_TIMINGS.boxer。貼身閃步與衝刺位移由核心負責，片段呈現搖閃、轉腰與連打節奏。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, breathe, pose } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.boxer;

// 高抱架（左前手、右後手護下巴，指節朝前 +Z、拇指朝上 +Y）
const GUARD_R: ArmSpec = {
  hand: [-0.15, 1.3, 0.22],
  elbow: [-0.35, -1, -0.15],
  aim: [0.18, 0.96, -0.18],
  face: [0.08, 0.16, 0.98],
};
const GUARD_L: ArmSpec = {
  hand: [0.14, 1.32, 0.28],
  elbow: [0.35, -1, -0.1],
  aim: [-0.18, 0.96, -0.18],
  face: [-0.08, 0.16, 0.98],
};

// 出拳姿態（出拳瞬間翻腕掌心朝下，+Z 指節直衝前方）
const JAB_L: ArmSpec = {
  hand: [0.05, 1.36, 0.62],
  elbow: [0.55, -0.4, -0.1],
  aim: [-0.98, 0.12, 0.12],
  face: [-0.12, 0.04, 0.99],
  reach: 16,
};
const CROSS_R: ArmSpec = {
  hand: [-0.03, 1.34, 0.65],
  elbow: [-0.55, -0.4, -0.1],
  aim: [0.98, 0.12, 0.12],
  face: [0.12, 0.04, 0.99],
  reach: 18,
};
const HOOK_L: ArmSpec = {
  hand: [-0.12, 1.34, 0.5],
  elbow: [0.95, 0.15, 0.25],
  aim: [0.1, 0.98, 0.12],
  face: [-0.88, 0.05, 0.47],
};
const HOOK_R: ArmSpec = {
  hand: [0.12, 1.34, 0.5],
  elbow: [-0.95, 0.15, 0.25],
  aim: [-0.1, 0.98, 0.12],
  face: [0.88, 0.05, 0.47],
};
const UPPER_R: ArmSpec = {
  hand: [-0.04, 1.5, 0.34],
  elbow: [-0.25, -1, 0.2],
  aim: [0.96, 0.15, -0.22],
  face: [0.12, 0.85, 0.52],
  shrug: 12,
};
const LIVER_L: ArmSpec = {
  hand: [0.02, 1.06, 0.58],
  elbow: [0.75, -0.75, 0.1],
  aim: [-0.25, 0.92, -0.28],
  face: [-0.55, 0.22, 0.8],
  reach: 14,
};

const S: PoseSpec = {
  hips: -0.1,
  hipsRot: [6, -16, 0],
  spine: [10, 10, 0],
  look: [0, 0, 0],
  armR: GUARD_R,
  armL: GUARD_L,
  legL: { foot: [0.16, 0.09, 0.24], yaw: -12 },
  legR: { foot: [-0.2, 0.09, -0.22], yaw: -38 },
  gripR: 1,
  gripL: 1,
};

const LUNGE: PoseSpec = {
  hips: -0.16,
  legL: { foot: [0.16, 0.09, 0.42], yaw: -8 },
  legR: { foot: [-0.22, 0.11, -0.34], yaw: -42, pitch: 12 },
};

const GUARD = pose(S, {
  hips: -0.14,
  hipsRot: [10, -8, 0],
  spine: [16, 6, 0],
  look: [8, 0, 0],
  armR: { hand: [-0.1, 1.38, 0.28], elbow: [-0.28, -1, 0.08], aim: [0.4, 0.9, -0.12], face: [-0.2, 0.15, 0.96] },
  armL: { hand: [0.1, 1.38, 0.29], elbow: [0.28, -1, 0.08], aim: [-0.4, 0.9, -0.12], face: [0.2, 0.15, 0.96] },
});

export const BOXER_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 1, gripL: 1 };

export function boxerClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];

  // idle：拳手輕快步法微彈跳
  clips.push({ name: 'kf:boxer/idle', frames: 96, loop: true, keys: breathe(S, 96, 0.016, 2.5) });

  // light_1 刺拳（全角色最快 4 幀起手，前手翻腕快刺）
  {
    const m = T.light_1;
    const h = m.hits[0] ?? 4;
    const wind = pose(S, { hipsRot: [6, -10, 0], spine: [10, 6, 0], armL: { ...GUARD_L, hand: [0.16, 1.32, 0.2] } });
    const hit = pose(S, {
      ...LUNGE,
      hips: -0.12,
      hipsRot: [8, -26, 0],
      spine: [12, -14, 0],
      armL: JAB_L,
      armR: { ...GUARD_R, hand: [-0.14, 1.34, 0.2] },
    });
    clips.push({
      name: 'kf:boxer/light_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(1, h - 2), wind, 'out'),
        at(h, hit, 'strike'),
        at(h + 3, pose(hit, { armL: { ...JAB_L, hand: [0.06, 1.35, 0.56] } }), 'linear'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // light_2 後手直拳（轉腰送肩轟出右直拳）
  {
    const m = T.light_2;
    const h = m.hits[0] ?? 6;
    const wind = pose(S, { hipsRot: [6, -26, 0], spine: [8, -10, 0], armR: { ...GUARD_R, hand: [-0.22, 1.28, 0.08] } });
    const hit = pose(S, {
      ...LUNGE,
      hipsRot: [10, 14, 0],
      spine: [14, 22, 0],
      armR: CROSS_R,
      armL: { ...GUARD_L, hand: [0.16, 1.32, 0.16] },
    });
    clips.push({
      name: 'kf:boxer/light_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(1, h - 3), wind, 'out'),
        at(h, hit, 'strike'),
        at(h + 3, pose(hit, { armR: { ...CROSS_R, hand: [-0.04, 1.33, 0.58] } }), 'linear'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // light_3 左右鉤拳（7 幀左鉤 → 13 幀右鉤）
  {
    const m = T.light_3;
    const [h1 = 7, h2 = 13] = m.hits;
    const wind1 = pose(S, { hipsRot: [6, 14, 0], spine: [8, 12, 0], armL: { ...GUARD_L, hand: [0.32, 1.3, 0.14], elbow: [0.9, 0, -0.1] } });
    const hit1 = pose(S, { ...LUNGE, hipsRot: [8, -24, 0], spine: [12, -22, 0], armL: HOOK_L, armR: GUARD_R });
    const hit2 = pose(S, { ...LUNGE, hipsRot: [10, 26, 0], spine: [14, 24, 0], armR: HOOK_R, armL: { ...GUARD_L, hand: [0.16, 1.3, 0.16] } });
    clips.push({
      name: 'kf:boxer/light_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(1, h1 - 3), wind1, 'out'),
        at(h1, hit1, 'strike'),
        at(Math.max(h1 + 2, h2 - 3), pose(hit1, { armR: { ...GUARD_R, hand: [-0.34, 1.3, 0.12], elbow: [-0.9, 0, -0.1] } }), 'out'),
        at(h2, hit2, 'strike'),
        at(h2 + 5, pose(hit2, { hipsRot: [10, 32, 0], spine: [14, 28, 0] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // heavy 交叉重拳（沉肩滑步蓄力 → 全力超伸右交叉拳）
  {
    const m = T.heavy;
    const h = m.hits[0] ?? 14;
    const wind = pose(S, {
      hips: -0.18,
      hipsRot: [10, -36, -6],
      spine: [12, -22, -6],
      armR: { hand: [-0.32, 1.22, -0.06], elbow: [-0.6, -0.8, -0.5], aim: [0.4, 0.85, -0.3], face: [0.2, 0.3, 0.93] },
      armL: { ...GUARD_L, hand: [0.14, 1.34, 0.32] },
    });
    const hit = pose(S, {
      ...LUNGE,
      hips: -0.2,
      hipsRot: [16, 22, 6],
      spine: [18, 26, 6],
      look: [6, 0, 0],
      armR: { ...CROSS_R, hand: [-0.01, 1.3, 0.66], reach: 22 },
      armL: { ...GUARD_L, hand: [0.18, 1.24, 0.1] },
    });
    clips.push({
      name: 'kf:boxer/heavy',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 6, wind, 'inOut'),
        at(h, hit, 'strike'),
        at(h + 6, pose(hit, { hips: -0.22, spine: [20, 28, 6] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_1 搖閃上鉤拳（極低搖閃起手 → 爆發上衝右鉤拳）
  {
    const m = T.skill_1;
    const h = m.hits[0] ?? 10;
    const duck = pose(S, {
      hips: -0.32,
      hipsRot: [22, -28, -10],
      spine: [26, -16, -8],
      look: [-10, 0, 0],
      armR: { hand: [-0.22, 0.82, 0.14], elbow: [-0.4, -1, -0.3], aim: [0.85, 0.4, -0.3], face: [0.2, 0.5, 0.84] },
      armL: { ...GUARD_L, hand: [0.14, 1.06, 0.24] },
    });
    const upper = pose(S, {
      hips: -0.02,
      hipsRot: [-8, 18, 6],
      spine: [-12, 22, 6],
      look: [-18, 0, 0],
      armR: UPPER_R,
      armL: { ...GUARD_L, hand: [0.2, 1.26, 0.14] },
      legL: { foot: [0.16, 0.12, 0.32], pitch: 18 },
      legR: { foot: [-0.2, 0.14, -0.26], pitch: 24 },
    });
    clips.push({
      name: 'kf:boxer/skill_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(2, h - 5), duck, 'out'),
        at(h, upper, 'strike'),
        at(h + 6, pose(upper, { hips: -0.04, armR: { ...UPPER_R, hand: [-0.05, 1.54, 0.32] } }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_2 重砲肝臟擊（低重心前衝側切 → 左重鉤狠鑿側腹）
  {
    const m = T.skill_2;
    const h = m.hits[0] ?? 16;
    const slip = pose(S, {
      hips: -0.24,
      hipsRot: [14, 24, 10],
      spine: [16, 18, 10],
      armL: { hand: [0.34, 0.98, 0.04], elbow: [0.65, -0.8, -0.3], aim: [-0.3, 0.85, -0.4], face: [-0.5, 0.2, 0.84] },
      armR: { ...GUARD_R, hand: [-0.14, 1.24, 0.24] },
    });
    const dig = pose(S, {
      ...LUNGE,
      hips: -0.22,
      hipsRot: [18, -28, -8],
      spine: [20, -28, -8],
      look: [6, 0, 0],
      armL: LIVER_L,
      armR: { ...GUARD_R, hand: [-0.18, 1.26, 0.14] },
    });
    clips.push({
      name: 'kf:boxer/skill_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 7, slip, 'inOut'),
        at(h, dig, 'strike'),
        at(h + 6, pose(dig, { hips: -0.24, spine: [22, -32, -8] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_3 巔峰步法（雙拳互碰＋低身搖閃步法提速）
  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 8;
    const clap = pose(S, {
      hips: -0.2,
      hipsRot: [12, 16, 8],
      spine: [14, 18, 8],
      armR: { hand: [-0.04, 1.28, 0.36], elbow: [-0.6, -0.6, 0.1], aim: [0.8, 0.55, -0.2], face: [0.2, 0.2, 0.96] },
      armL: { hand: [0.04, 1.28, 0.36], elbow: [0.6, -0.6, 0.1], aim: [-0.8, 0.55, -0.2], face: [-0.2, 0.2, 0.96] },
    });
    const weave = pose(S, {
      hips: -0.14,
      hipsRot: [8, -26, -8],
      spine: [10, -20, -8],
      armR: { ...GUARD_R, hand: [-0.18, 1.38, 0.3] },
      armL: { ...GUARD_L, hand: [0.16, 1.36, 0.32] },
    });
    clips.push({
      name: 'kf:boxer/skill_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.max(2, h - 4), pose(S, { hips: -0.16, hipsRot: [8, -8, 0] }), 'out'),
        at(h, clap, 'strike'),
        at(Math.min(m.total - 5, h + 7), weave, 'inOut'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // ultimate 十秒讀秒・冠軍連打終結（突進鎖定 → 8 段高速交替連打 → 冠軍上鉤終結）
  {
    const m = T.ultimate;
    const hits = m.hits;
    const h0 = hits[0] ?? 8;
    const fin = hits[hits.length - 1] ?? 96;
    const whiff = m.whiffJumpTo ?? 108;

    const dashLock = pose(S, {
      ...LUNGE,
      hips: -0.18,
      hipsRot: [14, -22, 0],
      spine: [16, -16, 0],
      armL: JAB_L,
      armR: GUARD_R,
    });
    const flurries: readonly PoseSpec[] = [
      pose(S, { ...LUNGE, hipsRot: [10, 18, 0], spine: [12, 22, 0], armR: CROSS_R, armL: GUARD_L }),
      pose(S, { ...LUNGE, hipsRot: [10, -22, 0], spine: [14, -22, 0], armL: HOOK_L, armR: GUARD_R }),
      pose(S, { ...LUNGE, hips: -0.2, hipsRot: [14, 24, 0], spine: [16, 24, 0], armR: HOOK_R, armL: GUARD_L }),
      pose(S, { ...LUNGE, hips: -0.22, hipsRot: [16, -26, -6], spine: [18, -24, -6], armL: LIVER_L, armR: GUARD_R }),
    ];
    const deepCoil = pose(S, {
      hips: -0.34,
      hipsRot: [24, -34, -10],
      spine: [28, -22, -10],
      look: [-6, 0, 0],
      armR: { hand: [-0.26, 0.78, 0.1], elbow: [-0.45, -1, -0.3], aim: [0.85, 0.35, -0.35], face: [0.2, 0.5, 0.84] },
      armL: { ...GUARD_L, hand: [0.16, 1.04, 0.2] },
    });
    const champFin = pose(S, {
      hips: 0.0,
      hipsRot: [-12, 24, 8],
      spine: [-16, 26, 8],
      look: [-24, 0, 0],
      armR: { ...UPPER_R, hand: [-0.04, 1.54, 0.34] },
      armL: { ...GUARD_L, hand: [0.22, 1.24, 0.12] },
      legL: { foot: [0.16, 0.14, 0.3], pitch: 22 },
      legR: { foot: [-0.2, 0.16, -0.26], pitch: 28 },
    });

    const keys = [
      at(0, S),
      at(Math.max(2, h0 - 4), pose(S, { hips: -0.18, hipsRot: [12, 6, 0] }), 'out'),
      at(h0, dashLock, 'strike'),
    ];
    const loops = hits.slice(1, -1);
    loops.forEach((frame, i) => {
      const fPose = flurries[i % flurries.length] as PoseSpec;
      keys.push(at(frame - 3, pose(S, { ...LUNGE, hips: -0.16, hipsRot: [10, i % 2 === 0 ? -10 : 10, 0] }), 'out'));
      keys.push(at(frame, fPose, 'strike'));
    });
    keys.push(at(fin - 10, deepCoil, 'inOut'));
    keys.push(at(fin, champFin, 'strike'));
    keys.push(at(Math.min(whiff - 2, fin + 10), pose(champFin, { hips: -0.03 }), 'linear'));
    keys.push(at(whiff, pose(S, { hips: -0.14, spine: [12, 6, 0] }), 'inOut'));
    keys.push(at(m.total, S, 'inOut'));

    clips.push({ name: 'kf:boxer/ultimate', frames: m.total, keys });
  }

  // victory：雙拳高舉致意、擂台冠軍姿態
  {
    const raise = pose(S, {
      hips: -0.02,
      hipsRot: [-4, 0, 0],
      spine: [-8, 0, 0],
      look: [-14, 0, 0],
      armR: { hand: [-0.28, 1.88, 0.16], elbow: [-0.7, -0.2, 0.1], aim: [0.4, 0.88, -0.25], face: [0, 0.3, 0.95] },
      armL: { hand: [0.28, 1.88, 0.16], elbow: [0.7, -0.2, 0.1], aim: [-0.4, 0.88, -0.25], face: [0, 0.3, 0.95] },
      legL: { foot: [0.18, 0.09, 0.1], yaw: -6 },
      legR: { foot: [-0.18, 0.09, -0.1], yaw: -18 },
    });
    clips.push({
      name: 'kf:boxer/victory',
      frames: 90,
      keys: [
        at(0, S),
        at(18, pose(S, { hips: -0.14, spine: [10, 0, 0] }), 'out'),
        at(44, raise, 'settle'),
        at(68, pose(raise, { hips: -0.05, armR: { ...raise.armR!, hand: [-0.3, 1.84, 0.18] }, armL: { ...raise.armL!, hand: [0.3, 1.84, 0.18] } }), 'inOut'),
        at(90, raise, 'inOut'),
      ],
    });
  }

  return clips;
}
