/**
 * 高壓電工關鍵幀：右手絕緣操作桿（+Y = 鉤頭，雙手持握），左手拉弧器（+Z = 電極）。
 * 幀數讀 MOVE_TIMINGS.electrician。閃步與佈陣的位移由核心處理，片段只做側身與出手。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, both, breathe, pose, spin, xz, yz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.electrician;
const HAND = 0.28;

const STICK: ArmSpec = {
  hand: [-0.16, 1.02, 0.06],
  elbow: [-0.55, -0.9, -0.3],
  // 柄斜向左手，雙手握距 0.28 才都搆得到同一根軸。
  aim: [0.48, 0.55, 0.68],
  face: [0.1, 0.75, -0.64],
};
const EMITTER: ArmSpec = {
  hand: [0.24, 1.05, 0.16],
  elbow: [0.55, -1, -0.25],
  // +Z = 電極。先前 aim/face 對調，電弧往天上噴。
  aim: [0.1, 0.85, -0.5],
  face: [-0.15, 0.45, 0.88],
};
const POKE: ArmSpec = {
  hand: [-0.02, 1.18, 0.08],
  elbow: [-0.4, -0.85, -0.1],
  aim: [0.24, 0.08, 0.97],
  face: [0, 0.98, -0.08],
};
const ARC: ArmSpec = {
  hand: [0.1, 1.28, 0.52],
  elbow: [0.4, -0.7, -0.05],
  aim: [0.15, 0.95, -0.25],
  face: [-0.04, 0.28, 0.96],
};

const S: PoseSpec = {
  hips: -0.06,
  hipsRot: [3, -10, 0],
  spine: [5, 4, 0],
  look: [0, 0, 0],
  ...both(STICK, HAND),
  legL: { foot: [0.16, 0.09, 0.14], yaw: -6 },
  legR: { foot: [-0.18, 0.09, -0.16], yaw: -24 },
  gripR: 0.88,
  gripL: 0.84,
};

const WIDE: PoseSpec = {
  hips: -0.12,
  legL: { foot: [0.2, 0.09, 0.36], yaw: -4 },
  legR: { foot: [-0.22, 0.1, -0.3], yaw: -30, pitch: 6 },
};

const GUARD = pose(S, {
  hips: -0.12,
  spine: [12, 6, 0],
  ...both({ hand: [-0.12, 1.1, 0.08], elbow: [-0.55, -0.6, -0.25], aim: [0.42, 0.72, 0.55], face: [0, 0.6, -0.8] }, HAND),
});

export const ELECTRICIAN_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.88, gripL: 0.84 };

export function electricianClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];
  clips.push({ name: 'kf:electrician/idle', frames: 96, loop: true, keys: breathe(S, 96, 0.012, 1.8) });

  {
    const m = T.light_1;
    const h = m.hits[0] ?? 8;
    const wind = pose(S, { hipsRot: [2, -16, 0], spine: [2, -8, 0], ...both({ ...STICK, hand: [-0.1, 1.08, 0.04], aim: [0.22, 0.35, 0.91] }, HAND) });
    const hit = pose(S, { ...WIDE, hipsRot: [8, 4, 0], spine: [12, 14, 0], ...both(POKE, HAND) });
    clips.push({
      name: 'kf:electrician/light_1',
      frames: m.total,
      keys: [at(0, S), at(h - 4, wind, 'out'), at(h, hit, 'strike'), at(h + 4, pose(hit, { spine: [12, 10, 0] }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.light_2;
    const h = m.hits[0] ?? 10;
    const wind = pose(S, { hipsRot: [4, -26, 0], spine: [4, -14, 0], ...both({ hand: [-0.1, 1.12, 0.02], elbow: [-0.55, -0.8, -0.3], aim: [0.18, 0.5, 0.85], face: [0, 0.85, -0.45] }, HAND) });
    const hit = pose(S, { ...WIDE, hipsRot: [6, 20, 0], spine: [8, 22, 0], ...both({ hand: [-0.02, 1.16, 0.08], elbow: [-0.4, -0.8, -0.1], aim: xz(18, 0.1), face: [0, 1, 0] }, HAND) });
    clips.push({
      name: 'kf:electrician/light_2',
      frames: m.total,
      keys: [at(0, S), at(h - 5, wind, 'out'), at(h, hit, 'strike'), at(h + 5, pose(hit, { hipsRot: [6, 28, 0] }), 'out'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.light_3;
    const h = m.hits[0] ?? 12;
    const coil = pose(S, { hipsRot: [4, -18, 0], spine: [2, -8, 0], ...both({ hand: [-0.1, 1.12, 0.04], elbow: [-0.5, -0.85, -0.2], aim: [0.2, 0.5, 0.84], face: [0, 0.82, -0.5] }, HAND) });
    const zap = pose(S, { ...WIDE, hipsRot: [10, 6, 0], spine: [14, 12, 0], look: [4, 0, 0], ...both(POKE, HAND) });
    clips.push({
      name: 'kf:electrician/light_3',
      frames: m.total,
      keys: [at(0, S), at(h - 5, coil, 'out'), at(h, zap, 'strike'), at(h + 4, pose(zap, { spine: [16, 8, 0] }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.heavy;
    const h = m.hits[0] ?? 19;
    const swing = pose(S, { ...WIDE, hips: -0.14, spine: [8, 0, 0], ...both({ hand: [-0.04, 1.16, 0.06], elbow: [-0.45, -0.8, -0.1], aim: xz(16, 0.12), face: [0, 1, 0] }, HAND) });
    clips.push({
      name: 'kf:electrician/heavy',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 10, spin(swing, -110), 'inOut'),
        at(h, spin(swing, 0), 'strike'),
        at(h + 6, spin(swing, 90), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  {
    const m = T.skill_1;
    const h = m.hits[0] ?? 14;
    const plant = pose(S, {
      hips: -0.22,
      hipsRot: [18, 4, 0],
      spine: [20, 6, 0],
      look: [16, 0, 0],
      ...both({ hand: [-0.02, 1.22, 0.06], elbow: [-0.45, -1, 0], aim: yz(-35, 0.5), face: yz(55, 0.2) }, HAND),
      legL: { foot: [0.18, 0.09, 0.4] },
    });
    clips.push({
      name: 'kf:electrician/skill_1',
      frames: m.total,
      keys: [at(0, S), at(h - 6, pose(S, { hips: -0.1, spine: [8, 0, 0], ...both({ hand: [-0.08, 1.1, 0.04], elbow: [-0.5, -0.9, -0.2], aim: [0.25, 0.22, 0.94], face: [0, 0.95, -0.2] }, HAND) }), 'out'), at(h, plant, 'strike'), at(h + 8, pose(plant, { spine: [22, 6, 0] }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.skill_2;
    const h = m.hits[0] ?? 16;
    const aside: ArmSpec = { hand: [-0.34, 1.05, 0.02], elbow: [-0.55, -1, -0.35], aim: [-0.25, 0.15, 0.96], face: [0, 1, 0] };
    const fire = pose(S, { ...WIDE, hipsRot: [8, -8, 0], spine: [12, -6, 0], armL: ARC, armR: aside, gripL: 0.7 });
    clips.push({
      name: 'kf:electrician/skill_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 8, pose(S, { hipsRot: [4, 10, 0], spine: [4, 8, 0], armL: { ...EMITTER, hand: [0.3, 1.12, -0.02], aim: [0.2, 0.4, -0.89] }, armR: aside }), 'out'),
        at(h, fire, 'strike'),
        at(h + 6, pose(fire, { armL: { ...ARC, hand: [0.08, 1.26, 0.58] } }), 'linear'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 4;
    const slip = pose(S, {
      hips: -0.08,
      hipsRot: [6, 32, -6],
      spine: [8, 36, -8],
      look: [0, 28, 0],
      ...both({ hand: [-0.08, 1.12, 0.02], elbow: [-0.45, -0.9, -0.3], aim: [-0.15, 0.25, -0.95], face: [0, 0.95, 0.25] }, HAND),
      legL: { foot: [0.38, 0.1, -0.08], yaw: 18 },
      legR: { foot: [-0.08, 0.1, -0.32], yaw: 8 },
    });
    clips.push({
      name: 'kf:electrician/skill_3',
      frames: m.total,
      keys: [at(0, S), at(Math.max(1, h - 2), pose(S, { hipsRot: [4, 14, 0], spine: [6, 16, 0] }), 'out'), at(h, slip, 'strike'), at(h + 10, pose(slip, { hipsRot: [4, 18, 0], spine: [6, 20, 0] }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.ultimate;
    const hits = m.hits;
    const h0 = hits[0] ?? 36;
    const last = hits[hits.length - 1] ?? h0;
    const raised = pose(S, { hips: -0.08, hipsRot: [-6, 0, 0], spine: [-10, 0, 0], look: [-8, 0, 0], ...both({ hand: [-0.12, 1.55, 0.12], elbow: [-0.5, -0.2, -0.2], aim: [0.02, 0.92, 0.38], face: [0, -0.35, 0.94] }, HAND), armL: EMITTER });
    const ring = pose(S, { hips: -0.1, spine: [6, 0, 0], ...both({ hand: [-0.06, 1.14, 0.08], elbow: [-0.45, -0.8, -0.1], aim: xz(20, 0.15), face: [0, 1, 0] }, HAND) });
    const keys = [at(0, S), at(Math.round(h0 * 0.45), pose(raised, { spine: [-14, 0, 0] }), 'out'), at(h0 - 6, raised, 'inOut')];
    hits.forEach((frame, i) => {
      keys.push(at(frame, spin(ring, i * 72), 'strike'));
    });
    keys.push(at(Math.min(last + 12, m.total - 1), pose(S, { hips: -0.16, spine: [16, 0, 0], look: [8, 0, 0] }), 'inOut'), at(m.total, S, 'inOut'));
    clips.push({ name: 'kf:electrician/ultimate', frames: m.total, keys });
  }

  {
    const plant = pose(S, {
      hips: -0.04,
      hipsRot: [0, -12, 0],
      spine: [-2, 6, 0],
      look: [-4, 0, 0],
      ...both({ hand: [-0.16, 1.48, 0.2], elbow: [-0.5, -0.35, -0.15], aim: [0.04, 0.88, 0.47], face: [0, 0.45, 0.89] }, 0.36),
    });
    clips.push({
      name: 'kf:electrician/victory',
      frames: 90,
      keys: [at(0, S), at(28, pose(S, { armL: ARC, armR: { ...STICK, hand: [-0.28, 1.08, 0.1] } }), 'out'), at(58, plant, 'inOut'), at(90, pose(plant, { hips: -0.02 }), 'linear')],
    });
  }

  return clips;
}
