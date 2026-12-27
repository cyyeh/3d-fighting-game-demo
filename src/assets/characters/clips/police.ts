/**
 * 鎮暴警員關鍵幀：右手警棍（+Y = 棍尖）、左手防暴盾（+Y = 盾頂、+Z = 盾面）。
 * 幀數一律讀 MOVE_TIMINGS.police。盾牆與反制以前傾、舉盾表現，位移由核心移動角色。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, breathe, pose, xz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.police;

const BATON_REST: ArmSpec = {
  // 棍身朝前離開上臂，避免沿前臂穿回肱二頭。
  hand: [-0.2, 1.02, 0.32],
  elbow: [-0.5, -1, -0.2],
  aim: [-0.1, 0.28, 0.95],
  face: [0.15, 0.95, -0.26],
};
const SHIELD_REST: ArmSpec = {
  hand: [0.16, 1.16, 0.32],
  elbow: [0.55, -0.55, -0.2],
  aim: [-0.08, 0.98, 0.16],
  face: [0.05, -0.12, 1],
};
const THRUST: ArmSpec = {
  hand: [-0.1, 1.24, 0.58],
  elbow: [-0.45, -0.85, -0.1],
  aim: [0.04, 0.08, 1],
  face: [0, 1, -0.05],
};
const SHIELD_PUSH: ArmSpec = {
  hand: [0.1, 1.22, 0.58],
  elbow: [0.45, -0.7, -0.05],
  aim: [-0.05, 0.72, 0.69],
  face: [0.02, -0.55, 0.83],
};

const S: PoseSpec = {
  hips: -0.1,
  hipsRot: [6, -8, 0],
  spine: [8, 4, 0],
  look: [0, 0, 0],
  armR: BATON_REST,
  armL: SHIELD_REST,
  legL: { foot: [0.2, 0.09, 0.18], yaw: -8 },
  legR: { foot: [-0.22, 0.09, -0.16], yaw: -28 },
  gripR: 0.92,
  gripL: 0.78,
};

const LUNGE: PoseSpec = {
  hips: -0.16,
  legL: { foot: [0.18, 0.09, 0.42], yaw: -4 },
  legR: { foot: [-0.24, 0.11, -0.32], yaw: -32, pitch: 8 },
};

const GUARD = pose(S, {
  hips: -0.16,
  hipsRot: [12, -4, 0],
  spine: [16, 2, 0],
  armL: { hand: [0.08, 1.28, 0.4], elbow: [0.4, -0.4, -0.1], aim: [0, 0.86, 0.5], face: [0, -0.45, 0.89] },
  armR: { hand: [-0.22, 1.22, 0.22], elbow: [-0.55, -0.7, -0.3], aim: [0.05, 0.9, 0.4], face: [0, 0.35, 0.94] },
});

export const POLICE_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.92, gripL: 0.78 };

export function policeClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];
  clips.push({ name: 'kf:police/idle', frames: 96, loop: true, keys: breathe(S, 96, 0.012, 2) });

  {
    const m = T.light_1;
    const h = m.hits[0] ?? 8;
    const wind = pose(S, { hipsRot: [4, -20, 0], spine: [4, -12, 0], armR: { ...BATON_REST, hand: [-0.34, 1.12, 0.02], aim: [-0.15, 0.45, 0.88] } });
    const hit = pose(S, { ...LUNGE, hipsRot: [10, 6, 0], spine: [14, 18, 0], armR: THRUST, armL: SHIELD_REST });
    clips.push({
      name: 'kf:police/light_1',
      frames: m.total,
      keys: [at(0, S), at(h - 4, wind, 'out'), at(h, hit, 'strike'), at(h + 4, pose(hit, { armR: { ...THRUST, hand: [-0.12, 1.22, 0.52] } }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.light_2;
    const h = m.hits[0] ?? 9;
    const wind = pose(S, { hipsRot: [6, 18, 0], spine: [6, 16, 0], armL: { ...SHIELD_REST, hand: [0.32, 1.2, 0.16], aim: [0.35, 0.9, 0.25], face: [0.2, -0.2, 0.96] } });
    const hit = pose(S, { ...LUNGE, hipsRot: [8, -16, 0], spine: [12, -20, 0], armL: { ...SHIELD_PUSH, hand: [-0.02, 1.2, 0.56], aim: [-0.45, 0.7, 0.55], face: [0.15, -0.4, 0.9] } });
    clips.push({
      name: 'kf:police/light_2',
      frames: m.total,
      keys: [at(0, S), at(h - 4, wind, 'out'), at(h, hit, 'strike'), at(h + 5, pose(hit, { hipsRot: [8, -22, 0] }), 'out'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.light_3;
    const h = m.hits[0] ?? 11;
    const high: ArmSpec = { hand: [-0.22, 1.62, 0.02], elbow: [-0.6, -0.2, -0.4], aim: [-0.1, 0.95, -0.28], face: [0.15, 0.25, 0.96] };
    const chop: ArmSpec = { hand: [-0.06, 0.98, 0.52], elbow: [-0.5, -1, 0], aim: [0.15, -0.55, 0.82], face: [0.2, 0.82, 0.54] };
    clips.push({
      name: 'kf:police/light_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 5, pose(S, { hipsRot: [2, -24, 0], spine: [-6, -10, 0], look: [-8, 0, 0], armR: high }), 'inOut'),
        at(h, pose(S, { ...LUNGE, hips: -0.2, hipsRot: [16, 8, 0], spine: [22, 12, 0], look: [10, 0, 0], armR: chop }), 'strike'),
        at(h + 5, pose(S, { ...LUNGE, hips: -0.22, spine: [24, 14, 0], armR: { ...chop, hand: [-0.02, 0.9, 0.46] } }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  {
    const m = T.heavy;
    const h = m.hits[0] ?? 18;
    const high = pose(S, { hipsRot: [-4, 6, 0], spine: [-8, 4, 0], look: [-6, 0, 0], armL: { hand: [0.12, 1.58, 0.12], elbow: [0.4, -0.2, 0.1], aim: [0.05, 0.95, -0.3], face: [0, 0.3, 0.95] } });
    const slam = pose(S, { ...LUNGE, hips: -0.28, hipsRot: [22, 0, 0], spine: [28, 0, 0], look: [12, 0, 0], armL: { ...SHIELD_PUSH, hand: [0.06, 0.98, 0.58], aim: [0, 0.15, 0.99], face: [0, -0.99, 0.12] } });
    clips.push({
      name: 'kf:police/heavy',
      frames: m.total,
      keys: [at(0, S), at(h - 10, high, 'inOut'), at(h - 3, pose(high, { armL: { hand: [0.1, 1.66, 0.06], aim: [0, 1, -0.15], face: [0, 0.15, 1] } }), 'linear'), at(h, slam, 'strike'), at(h + 6, pose(slam, { hips: -0.3 }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.skill_1;
    const h = m.hits[0] ?? 12;
    const brace = pose(S, { hips: -0.14, hipsRot: [14, 0, 0], spine: [10, 0, 0], armL: SHIELD_PUSH, armR: { ...BATON_REST, hand: [-0.22, 1.02, 0.3] }, legL: { foot: [0.16, 0.09, 0.28] } });
    const drive = pose(S, { ...LUNGE, hips: -0.2, hipsRot: [20, 0, 0], spine: [22, 0, 0], look: [6, 0, 0], armL: { ...SHIELD_PUSH, hand: [0.06, 1.18, 0.62] }, legL: { foot: [0.16, 0.09, 0.5], yaw: 0 } });
    clips.push({
      name: 'kf:police/skill_1',
      frames: m.total,
      keys: [at(0, S), at(h - 6, brace, 'out'), at(h, drive, 'strike'), at(m.activeEnd, pose(drive, { hipsRot: [18, 0, 0], legL: { foot: [0.16, 0.09, 0.46] } }), 'linear'), at(m.total - 8, pose(S, { hips: -0.12 }), 'inOut'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.skill_2;
    const h = m.hits[0] ?? 16;
    const cock: ArmSpec = { hand: [0.28, 1.15, -0.12], elbow: [0.45, -0.8, -0.4], aim: [0.25, 0.35, -0.9], face: [0, 0.95, 0.3] };
    const toss: ArmSpec = { hand: [0.04, 1.58, 0.5], elbow: [0.3, -0.3, 0.15], aim: [0.12, 0.62, 0.77], face: [0, 0.75, -0.66] };
    clips.push({
      name: 'kf:police/skill_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 8, pose(S, { hipsRot: [4, 12, 0], spine: [4, 10, 0], armL: cock, armR: BATON_REST }), 'out'),
        at(h, pose(S, { ...LUNGE, hipsRot: [8, -8, 0], spine: [10, -6, 0], look: [-8, 0, 0], armL: toss }), 'strike'),
        at(h + 6, pose(S, { armL: { ...toss, hand: [0.02, 1.42, 0.42] }, spine: [8, -4, 0] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 46;
    const jump = m.jumpTo ?? h - 4;
    const brace = pose(S, { ...LUNGE, hips: -0.18, hipsRot: [14, -2, 0], spine: [18, 0, 0], armL: { ...SHIELD_PUSH, hand: [0.08, 1.26, 0.46] }, armR: { ...BATON_REST, hand: [-0.2, 1.04, 0.3] } });
    const coil = pose(brace, { hips: -0.12, hipsRot: [6, -4, 0], spine: [6, -4, 0] });
    const counter = pose(S, { ...LUNGE, hips: -0.2, hipsRot: [20, 4, 0], spine: [26, 8, 0], look: [8, 0, 0], armL: { ...SHIELD_PUSH, hand: [0.04, 1.16, 0.64], aim: [0.05, 0.25, 0.97], face: [0, -0.97, 0.22] } });
    const wind = Math.max(1, Math.min(jump - 3, Math.round(jump * 0.19)));
    clips.push({
      name: 'kf:police/skill_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(wind, brace, 'out'),
        at(Math.max(wind + 1, jump - 12), pose(brace, { spine: [20, 0, 0] }), 'inOut'),
        at(jump - 1, brace, 'linear'),
        at(jump, coil, 'linear'),
        at(h, counter, 'strike'),
        at(h + 4, pose(counter, { spine: [28, 8, 0] }), 'linear'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  {
    const m = T.ultimate;
    const hits = m.hits;
    const h0 = hits[0] ?? 14;
    const fin = hits[hits.length - 1] ?? h0;
    const whiff = m.whiffJumpTo ?? m.total - 8;
    const dash = pose(S, { ...LUNGE, hipsRot: [18, 0, 0], spine: [20, 0, 0], armL: { ...SHIELD_PUSH, hand: [0.06, 1.18, 0.6] }, legL: { foot: [0.16, 0.09, 0.48] } });
    const baton = pose(S, { ...LUNGE, hipsRot: [10, 8, 0], spine: [12, 16, 0], armR: THRUST });
    const shield = pose(S, { hipsRot: [8, -14, 0], spine: [12, -16, 0], armL: { ...SHIELD_PUSH, hand: [-0.04, 1.18, 0.54], aim: xz(-30, 0.4), face: [0, -0.2, 1] } });
    const finPose = pose(S, { ...LUNGE, hips: -0.26, hipsRot: [24, 0, 0], spine: [30, 0, 0], look: [10, 0, 0], armL: { ...SHIELD_PUSH, hand: [0.04, 1.02, 0.62], aim: [0, 0.2, 0.98], face: [0, -0.98, 0.16] }, armR: { ...THRUST, hand: [-0.16, 1.1, 0.4] } });
    const keys = [
      at(0, S),
      at(h0 - 6, pose(S, { hipsRot: [10, 0, 0], spine: [8, 0, 0], armL: SHIELD_PUSH }), 'out'),
      at(h0, dash, 'strike'),
    ];
    const loops = hits.slice(1, -1);
    loops.forEach((frame, i) => {
      keys.push(at(frame - 4, i % 2 === 0 ? pose(baton, { hipsRot: [6, -18, 0], armR: { ...BATON_REST, hand: [-0.32, 1.3, 0.04] } }) : pose(shield, { hipsRot: [6, 16, 0] }), 'out'));
      keys.push(at(frame, i % 2 === 0 ? baton : shield, 'strike'));
    });
    keys.push(at(fin - 6, pose(finPose, { hips: -0.16, spine: [8, 0, 0], armL: { hand: [0.12, 1.5, 0.16], aim: [0, 0.95, -0.2], face: [0, 0.2, 1] } }), 'inOut'));
    keys.push(at(fin, finPose, 'strike'));
    keys.push(at(whiff, pose(S, { hips: -0.14, spine: [12, 0, 0] }), 'inOut'));
    keys.push(at(m.total, S, 'inOut'));
    clips.push({ name: 'kf:police/ultimate', frames: m.total, keys });
  }

  {
    const salute = pose(S, {
      hips: -0.04,
      hipsRot: [0, -12, 0],
      spine: [-2, 8, 0],
      look: [-4, 0, 0],
      armR: { hand: [-0.08, 1.48, 0.2], elbow: [-0.35, -0.2, -0.2], aim: [0.15, 0.2, 0.97], face: [0, 1, 0] },
      armL: { ...SHIELD_REST, hand: [0.22, 1.05, 0.22] },
    });
    clips.push({
      name: 'kf:police/victory',
      frames: 90,
      keys: [at(0, S), at(24, pose(S, { armL: { ...SHIELD_PUSH, hand: [0.08, 1.34, 0.4] } }), 'out'), at(52, salute, 'inOut'), at(90, pose(salute, { hips: -0.02 }), 'linear')],
    });
  }

  return clips;
}
