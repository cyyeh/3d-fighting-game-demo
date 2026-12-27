/**
 * 城市外送員關鍵幀：右手車鎖鍊（+Y = 鍊尾），技能二／必殺左手保溫箱（+Y = 箱蓋）。
 * 刺拳用空著的左手，鍊條垂在右手。踹擊與滑踢是腿技。幀數讀 MOVE_TIMINGS.courier。
 * 追擊與滑剷的位移由核心移動角色，片段只做前傾、出手與低身。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, breathe, pose, xz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.courier;

const CHAIN: ArmSpec = {
  hand: [-0.24, 0.98, 0.12],
  elbow: [-0.5, -1, -0.3],
  // 鍊尾朝下略向前，待機時垂在身側，不橫在面前。
  aim: [-0.1, -0.9, 0.4],
  face: [0.15, 0.38, 0.91],
};
const FREE: ArmSpec = {
  hand: [0.22, 1.16, 0.22],
  elbow: [0.5, -0.9, -0.2],
  aim: [-0.15, 0.2, 0.97],
  face: [0, 1, 0],
};
const JAB: ArmSpec = {
  hand: [0.06, 1.36, 0.58],
  elbow: [0.28, -0.45, -0.08],
  aim: [-0.02, 0.08, 1],
  face: [0, 1, 0],
};
const WHIP: ArmSpec = {
  hand: [-0.02, 1.14, 0.52],
  elbow: [-0.4, -0.8, -0.1],
  aim: xz(18, -0.15),
  face: [0, 1, 0.1],
};
const BOX_HIGH: ArmSpec = {
  hand: [0.1, 1.62, 0.08],
  elbow: [0.4, -0.15, 0.1],
  aim: [0.05, 0.96, -0.28],
  face: [0, 0.28, 0.96],
};
const BOX_SMASH: ArmSpec = {
  hand: [0.06, 0.96, 0.55],
  elbow: [0.4, -1, 0],
  aim: [0.04, -0.42, 0.91],
  face: [0, 0.91, 0.4],
};

const S: PoseSpec = {
  hips: -0.08,
  hipsRot: [8, -12, 0],
  spine: [10, 6, 0],
  look: [2, 0, 0],
  armR: CHAIN,
  armL: FREE,
  legL: { foot: [0.14, 0.09, 0.22], yaw: -6 },
  legR: { foot: [-0.16, 0.09, -0.12], yaw: -22 },
  gripR: 0.82,
  gripL: 0.28,
};

const LUNGE: PoseSpec = {
  hips: -0.14,
  legL: { foot: [0.14, 0.09, 0.4], yaw: -2 },
  legR: { foot: [-0.18, 0.1, -0.28], yaw: -26, pitch: 6 },
};

const GUARD = pose(S, {
  hips: -0.14,
  spine: [14, 8, 0],
  armR: { hand: [-0.16, 1.22, 0.26], elbow: [-0.45, -0.7, -0.2], aim: [0.05, 0.35, 0.94], face: [0, 1, 0] },
  armL: { hand: [0.12, 1.32, 0.3], elbow: [0.45, -0.6, -0.15], aim: [-0.1, 0.25, 0.96], face: [0, 1, 0] },
  gripL: 0.45,
});

export const COURIER_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.82, gripL: 0.35 };

export function courierClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];
  clips.push({ name: 'kf:courier/idle', frames: 96, loop: true, keys: breathe(S, 96, 0.016, 2.4) });

  {
    const m = T.light_1;
    const h = m.hits[0] ?? 5;
    const wind = pose(S, { hipsRot: [6, 14, 0], spine: [6, 8, 0], armL: { ...FREE, hand: [0.28, 1.12, 0.06] }, armR: CHAIN });
    const hit = pose(S, { ...LUNGE, hipsRot: [10, -8, 0], spine: [12, -10, 0], armL: JAB, armR: CHAIN });
    clips.push({
      name: 'kf:courier/light_1',
      frames: m.total,
      keys: [at(0, S), at(Math.max(1, h - 3), wind, 'out'), at(h, hit, 'strike'), at(h + 3, pose(hit, { armL: { ...JAB, hand: [0.08, 1.34, 0.5] } }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.light_2;
    const h = m.hits[0] ?? 8;
    const wind: ArmSpec = { hand: [-0.34, 1.2, -0.04], elbow: [-0.55, -0.7, -0.45], aim: xz(-60, 0.2), face: [0, 1, 0] };
    const hit = pose(S, { ...LUNGE, hipsRot: [6, 16, 0], spine: [8, 18, 0], armR: WHIP });
    clips.push({
      name: 'kf:courier/light_2',
      frames: m.total,
      keys: [at(0, S), at(h - 4, pose(S, { hipsRot: [4, -24, 0], spine: [4, -12, 0], armR: wind }), 'out'), at(h, hit, 'strike'), at(h + 5, pose(hit, { hipsRot: [6, 24, 0], armR: { ...WHIP, aim: xz(40, -0.2) } }), 'out'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.light_3;
    const [h1 = 9, h2 = 15] = m.hits;
    const load: ArmSpec = { hand: [-0.32, 1.22, -0.06], elbow: [-0.55, -0.6, -0.4], aim: xz(-75, 0.15), face: [0, 1, 0] };
    const first = pose(S, { ...LUNGE, hipsRot: [6, 14, 0], spine: [8, 16, 0], armR: { ...WHIP, aim: xz(10, -0.1) } });
    const second = pose(S, { ...LUNGE, hipsRot: [8, -18, 0], spine: [12, -20, 0], armR: { hand: [0.08, 1.08, 0.5], elbow: [-0.35, -0.9, 0], aim: xz(55, -0.25), face: [0, 1, 0] } });
    clips.push({
      name: 'kf:courier/light_3',
      frames: m.total,
      keys: [at(0, S), at(h1 - 4, pose(S, { hipsRot: [4, -22, 0], spine: [4, -10, 0], armR: load }), 'out'), at(h1, first, 'strike'), at(h2 - 3, pose(first, { hipsRot: [4, 22, 0], armR: load }), 'out'), at(h2, second, 'strike'), at(h2 + 5, pose(second, { spine: [14, -16, 0] }), 'out'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.heavy;
    const h = m.hits[0] ?? 15;
    const chamber = pose(S, { hips: -0.12, hipsRot: [8, -8, 0], spine: [10, 0, 0], armR: { ...CHAIN, hand: [-0.28, 1.05, 0.08] }, armL: FREE, legR: { foot: [-0.2, 0.28, -0.05], pitch: 20, yaw: -10 } });
    const kick = pose(S, {
      hips: -0.1,
      hipsRot: [6, 0, 0],
      spine: [14, 4, 0],
      look: [4, 0, 0],
      armR: { ...CHAIN, hand: [-0.3, 1.05, -0.02] },
      armL: { ...FREE, hand: [0.26, 1.08, 0.02] },
      legL: { foot: [0.14, 0.09, 0.06], yaw: 0 },
      legR: { foot: [-0.06, 0.62, 0.62], yaw: -8, pitch: 18 },
    });
    clips.push({
      name: 'kf:courier/heavy',
      frames: m.total,
      keys: [at(0, S), at(h - 7, chamber, 'out'), at(h, kick, 'strike'), at(h + 4, pose(kick, { legR: { foot: [-0.06, 0.58, 0.66], pitch: 16, yaw: -6 } }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.skill_1;
    const [h1 = 10, h2 = 18, h3 = 26] = m.hits;
    const chase = pose(S, { ...LUNGE, hipsRot: [16, -6, 0], spine: [16, 4, 0], legL: { foot: [0.14, 0.09, 0.48] }, armR: { ...CHAIN, hand: [-0.28, 1.08, 0.1] } });
    const snap = pose(chase, { hipsRot: [8, 12, 0], spine: [10, 18, 0], armR: WHIP });
    const cross = pose(chase, { hipsRot: [8, -16, 0], spine: [12, -18, 0], armR: { ...WHIP, hand: [0.06, 1.1, 0.5], aim: xz(48, -0.2) } });
    const launch = pose(S, { hips: -0.04, hipsRot: [-2, 0, 0], spine: [-4, 6, 0], look: [-8, 0, 0], armR: { ...WHIP, hand: [-0.08, 1.28, 0.48], aim: [0.05, 0.45, 0.89] }, legR: { foot: [-0.08, 0.7, 0.48], pitch: 10, yaw: -6 } });
    clips.push({
      name: 'kf:courier/skill_1',
      frames: m.total,
      keys: [at(0, S), at(h1 - 5, chase, 'out'), at(h1, snap, 'strike'), at(h2 - 4, pose(chase, { hipsRot: [8, 18, 0], armR: { ...CHAIN, aim: xz(-40, 0.2) } }), 'out'), at(h2, cross, 'strike'), at(h3 - 4, pose(cross, { hips: -0.12, armR: CHAIN }), 'out'), at(h3, launch, 'strike'), at(h3 + 6, pose(launch, { legR: { foot: [-0.08, 0.62, 0.4], pitch: 12 } }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.skill_2;
    const h = m.hits[0] ?? 22;
    const lift = pose(S, { hipsRot: [-4, 8, 0], spine: [-10, 6, 0], look: [-10, 0, 0], armL: BOX_HIGH, armR: { ...CHAIN, hand: [-0.3, 1.02, 0.06] }, gripL: 0.75 });
    const smash = pose(S, { ...LUNGE, hips: -0.26, hipsRot: [24, 0, 0], spine: [30, 0, 0], look: [12, 0, 0], armL: BOX_SMASH, armR: { ...CHAIN, hand: [-0.28, 0.98, 0.1] }, gripL: 0.8, legL: { foot: [0.14, 0.09, 0.46] } });
    clips.push({
      name: 'kf:courier/skill_2',
      frames: m.total,
      keys: [at(0, S), at(h - 12, lift, 'inOut'), at(h - 4, pose(lift, { armL: { ...BOX_HIGH, hand: [0.08, 1.7, 0.02] }, spine: [-14, 0, 0] }), 'linear'), at(h, smash, 'strike'), at(m.activeEnd, pose(smash, { hips: -0.28 }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 8;
    const drop = pose(S, { hips: -0.28, hipsRot: [20, 0, 0], spine: [22, 0, 0], armR: { ...CHAIN, hand: [-0.26, 0.9, 0.12] }, armL: { ...FREE, hand: [0.22, 0.92, 0.14] }, legR: { foot: [-0.12, 0.16, 0.28], pitch: 8, yaw: -4 } });
    const slide = pose(S, {
      hips: -0.4,
      hipsRot: [28, 0, 0],
      spine: [32, 2, 0],
      look: [10, 0, 0],
      armR: { ...CHAIN, hand: [-0.22, 0.78, 0.2] },
      armL: { ...FREE, hand: [0.2, 0.8, 0.18] },
      legL: { foot: [0.16, 0.08, 0.02], yaw: 0 },
      legR: { foot: [-0.06, 0.14, 0.62], yaw: -4, pitch: 6 },
    });
    clips.push({
      name: 'kf:courier/skill_3',
      frames: m.total,
      keys: [at(0, S), at(Math.max(1, h - 4), drop, 'out'), at(h, slide, 'strike'), at(m.activeEnd, pose(slide, { hips: -0.38, legR: { foot: [-0.06, 0.12, 0.66], pitch: 4, yaw: -2 } }), 'linear'), at(m.total - 6, pose(S, { hips: -0.2, spine: [14, 0, 0] }), 'inOut'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.ultimate;
    const hits = m.hits;
    const h0 = hits[0] ?? 8;
    const fin = hits[hits.length - 1] ?? h0;
    const whiff = m.whiffJumpTo ?? fin + 8;
    const dash = pose(S, { ...LUNGE, hipsRot: [14, -4, 0], spine: [14, 4, 0], legL: { foot: [0.14, 0.09, 0.46] }, armR: { ...CHAIN, hand: [-0.26, 1.08, 0.12] }, armL: FREE, gripL: 0.8 });
    const chainHit = pose(dash, { hipsRot: [8, 12, 0], spine: [10, 16, 0], armR: WHIP, gripL: 0.8 });
    const boxHit = pose(dash, { hipsRot: [10, -8, 0], spine: [14, -8, 0], armL: BOX_SMASH, gripL: 0.8 });
    const finPose = pose(S, { hips: -0.08, hipsRot: [-6, 0, 0], spine: [-12, 0, 0], look: [-16, 0, 0], armL: { ...BOX_HIGH, hand: [0.12, 1.72, 0.16] }, armR: { ...WHIP, hand: [-0.12, 1.4, 0.36] }, gripL: 0.8, legL: { foot: [0.12, 0.12, 0.16], pitch: 12 }, legR: { foot: [-0.14, 0.14, -0.08], pitch: 14 } });
    const keys = [at(0, pose(S, { gripL: 0.8 })), at(Math.max(1, h0 - 4), dash, 'out'), at(h0, chainHit, 'strike')];
    hits.slice(1, -1).forEach((frame, i) => {
      keys.push(at(frame, i % 2 === 0 ? boxHit : chainHit, 'strike'));
    });
    keys.push(at(fin - 6, pose(dash, { armL: BOX_HIGH, gripL: 0.8, spine: [-8, 0, 0] }), 'inOut'), at(fin, finPose, 'strike'), at(whiff, pose(S, { hips: -0.12, spine: [10, 0, 0], armL: { ...BOX_SMASH, hand: [0.12, 1.05, 0.36] }, gripL: 0.78 }), 'inOut'), at(m.total, S, 'inOut'));
    clips.push({ name: 'kf:courier/ultimate', frames: m.total, keys });
  }

  {
    const poseA = pose(S, { hips: -0.02, armR: { ...WHIP, hand: [-0.18, 1.48, 0.36], aim: [0.05, 0.45, 0.89] }, look: [-8, 0, 0] });
    const poseB = pose(S, {
      hips: -0.02,
      hipsRot: [0, 16, 0],
      spine: [-2, -6, 0],
      armR: { hand: [-0.28, 1.02, 0.08], elbow: [-0.5, -0.5, -0.3], aim: [-0.1, -0.2, 0.97], face: [0, 1, 0] },
      armL: { hand: [0.16, 1.42, 0.28], elbow: [0.4, -0.4, 0.05], aim: [-0.05, 0.7, 0.71], face: [0, 0.7, -0.71] },
      gripL: 0.4,
    });
    clips.push({
      name: 'kf:courier/victory',
      frames: 90,
      keys: [at(0, S), at(20, poseA, 'out'), at(48, poseB, 'inOut'), at(90, pose(poseB, { hips: -0.03 }), 'linear')],
    });
  }

  return clips;
}
