/**
 * 汽修技師關鍵幀：右手大扳手（+Y = 扳頭），技能一／必殺左手氣動扳手（+Z = 套筒），
 * 技能三左手千斤頂上頂。幀數讀 MOVE_TIMINGS.mechanic。前衝只做弓步，位移由核心處理。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, both, breathe, pose, xz, yz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.mechanic;
const GRIP = 0.28;

const WRENCH: ArmSpec = {
  hand: [-0.26, 1.08, 0.2],
  elbow: [-0.55, -1, -0.35],
  aim: [-0.05, 0.55, 0.83],
  face: [0.1, 0.82, -0.55],
};
const GUN_REST: ArmSpec = {
  hand: [0.24, 1.02, 0.16],
  elbow: [0.55, -1, -0.25],
  // +Y 朝上（握把）、+Z 朝前（套筒）。先前兩者對調，命中幀套筒朝天。
  aim: [0, 0.93, -0.35],
  face: [-0.1, 0.35, 0.93],
};
const TAP: ArmSpec = {
  hand: [-0.1, 1.22, 0.58],
  elbow: [-0.45, -0.9, -0.1],
  aim: [0.04, 0.1, 1],
  face: [0, 1, 0],
};
const GUN_AIM: ArmSpec = {
  hand: [0.08, 1.24, 0.52],
  elbow: [0.5, -0.85, -0.05],
  // 與 worker DRILL_AIM 相同：柄朝上、套筒朝對手。
  aim: [0, 0.97, 0.22],
  face: [0, -0.22, 0.97],
};

const S: PoseSpec = {
  hips: -0.07,
  hipsRot: [4, -14, 0],
  spine: [6, 8, 0],
  look: [0, 0, 0],
  armR: WRENCH,
  armL: { hand: [0.22, 1.12, 0.18], elbow: [0.55, -1, -0.2], aim: [-0.2, 0.25, 0.95], face: [0, 1, 0] },
  legL: { foot: [0.16, 0.09, 0.16], yaw: -8 },
  legR: { foot: [-0.18, 0.09, -0.18], yaw: -30 },
  gripR: 0.9,
  gripL: 0.45,
};

const LUNGE: PoseSpec = {
  hips: -0.14,
  legL: { foot: [0.15, 0.09, 0.38], yaw: -4 },
  legR: { foot: [-0.2, 0.1, -0.3], yaw: -34, pitch: 8 },
};

const GUARD = pose(S, {
  hips: -0.12,
  spine: [12, 10, 0],
  armR: { hand: [-0.18, 1.28, 0.24], elbow: [-0.5, -0.7, -0.2], aim: [0.05, 0.85, 0.52], face: [0, 0.45, 0.89] },
  armL: { hand: [0.14, 1.32, 0.28], elbow: [0.5, -0.7, -0.15], aim: [-0.15, 0.4, 0.9], face: [0, 0.9, -0.4] },
});

export const MECHANIC_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.9, gripL: 0.45 };

export function mechanicClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];
  clips.push({ name: 'kf:mechanic/idle', frames: 96, loop: true, keys: breathe(S, 96, 0.014, 2.2) });

  {
    const m = T.light_1;
    const h = m.hits[0] ?? 7;
    const wind = pose(S, { hipsRot: [4, -22, 0], spine: [2, -10, 0], armR: { ...WRENCH, hand: [-0.32, 1.12, 0.04] } });
    const hit = pose(S, { ...LUNGE, hipsRot: [8, 6, 0], spine: [12, 16, 0], armR: TAP });
    clips.push({
      name: 'kf:mechanic/light_1',
      frames: m.total,
      keys: [at(0, S), at(Math.max(1, h - 3), wind, 'out'), at(h, hit, 'strike'), at(h + 4, pose(hit, { armR: { ...TAP, hand: [-0.12, 1.2, 0.5] } }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.light_2;
    const h = m.hits[0] ?? 8;
    const wind: ArmSpec = { hand: [-0.34, 1.28, -0.02], elbow: [-0.6, -0.6, -0.45], aim: xz(-70, 0.35), face: [0, 1, 0] };
    const sweep: ArmSpec = { hand: [0.06, 1.12, 0.5], elbow: [-0.4, -1, 0], aim: xz(28, -0.05), face: [0, 1, 0.1] };
    clips.push({
      name: 'kf:mechanic/light_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 4, pose(S, { hipsRot: [4, -28, 0], spine: [4, -16, 0], armR: wind }), 'out'),
        at(h, pose(S, { ...LUNGE, hipsRot: [8, 18, 0], spine: [10, 18, 0], armR: sweep }), 'strike'),
        at(h + 5, pose(S, { hipsRot: [8, 24, 0], spine: [10, 20, 0], armR: { ...sweep, hand: [0.12, 1.08, 0.4], aim: xz(50, -0.1) } }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  {
    const m = T.light_3;
    const [h1 = 10, h2 = 16] = m.hits;
    // 右手靠近身前、握距 0.26，左手落在同一根柄上。
    const pair = 0.26;
    const low = pose(S, { hips: -0.16, ...both({ hand: [-0.04, 1.16, 0.04], elbow: [-0.45, -1, -0.15], aim: [0.28, 0.05, 0.96], face: [0, 0.98, -0.04] }, pair) });
    const yank = pose(S, { ...LUNGE, hipsRot: [8, 8, 0], spine: [10, 12, 0], ...both({ hand: [-0.02, 1.2, 0.1], elbow: [-0.4, -0.85, -0.05], aim: [0.22, 0.18, 0.96], face: [0, 0.92, -0.2] }, pair) });
    const snap = pose(S, { ...LUNGE, hipsRot: [12, -8, 0], spine: [16, -8, 0], ...both({ hand: [-0.02, 1.18, 0.06], elbow: [-0.4, -1, 0], aim: [0.24, -0.05, 0.97], face: [0, 0.97, 0.08] }, pair) });
    clips.push({
      name: 'kf:mechanic/light_3',
      frames: m.total,
      keys: [at(0, S), at(h1 - 4, low, 'out'), at(h1, yank, 'strike'), at(h2 - 3, pose(yank, { hipsRot: [4, -16, 0] }), 'out'), at(h2, snap, 'strike'), at(h2 + 5, pose(snap, { spine: [18, -6, 0] }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.heavy;
    const h = m.hits[0] ?? 19;
    const over: ArmSpec = { hand: [-0.08, 1.78, -0.06], elbow: [-0.5, 0.15, -0.35], aim: yz(110, 0.04), face: yz(20) };
    const smash: ArmSpec = { hand: [-0.04, 0.9, 0.5], elbow: [-0.45, -1, 0], aim: yz(-48, 0.05), face: yz(-138) };
    const charge = pose(S, { hipsRot: [-6, 0, 0], spine: [-12, 0, 0], look: [-10, 0, 0], ...both(over, GRIP, [0.5, 0.1, -0.3]) });
    const hit = pose(S, { ...LUNGE, hips: -0.28, hipsRot: [24, 0, 0], spine: [28, 0, 0], look: [12, 0, 0], ...both(smash, GRIP) });
    clips.push({
      name: 'kf:mechanic/heavy',
      frames: m.total,
      keys: [at(0, S), at(h - 10, charge, 'inOut'), at(h - 3, pose(charge, { spine: [-16, 0, 0] }), 'linear'), at(h, hit, 'strike'), at(h + 6, pose(hit, { hips: -0.3 }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.skill_1;
    const hits = m.hits;
    const h0 = hits[0] ?? 12;
    const last = hits[hits.length - 1] ?? h0;
    const lunge = pose(S, { ...LUNGE, hipsRot: [14, -6, 0], spine: [14, 6, 0], armL: GUN_AIM, armR: { ...WRENCH, hand: [-0.32, 0.98, 0.08] }, legL: { foot: [0.14, 0.09, 0.46] } });
    const keys = [at(0, S), at(h0 - 6, pose(S, { hipsRot: [8, -8, 0], armL: GUN_REST, armR: { ...WRENCH, hand: [-0.3, 1.02, 0.08] } }), 'out')];
    hits.forEach((frame, i) => {
      const jab = pose(lunge, { armL: { ...GUN_AIM, hand: [0.06, 1.2 + (i % 2) * 0.06, 0.5 + (i % 2) * 0.06] }, spine: [12 + i * 2, 4, 0] });
      keys.push(at(frame, jab, 'strike'));
    });
    keys.push(at(last + 6, pose(lunge, { hips: -0.16 }), 'linear'), at(m.total, S, 'inOut'));
    clips.push({ name: 'kf:mechanic/skill_1', frames: m.total, keys });
  }

  {
    const m = T.skill_2;
    const h = m.hits[0] ?? 14;
    const pour = pose(S, {
      hips: -0.18,
      hipsRot: [16, 6, 0],
      spine: [18, 8, 0],
      look: [14, 0, 0],
      armR: { hand: [-0.1, 0.92, 0.42], elbow: [-0.4, -1, 0], aim: [0.15, -0.75, 0.64], face: [0, 0.64, 0.77] },
      legL: { foot: [0.16, 0.09, 0.36] },
    });
    clips.push({
      name: 'kf:mechanic/skill_2',
      frames: m.total,
      keys: [at(0, S), at(h - 6, pose(S, { armR: { ...WRENCH, hand: [-0.2, 1.4, 0.16], aim: [-0.1, 0.9, 0.4] }, spine: [-4, -6, 0] }), 'out'), at(h, pour, 'strike'), at(h + 8, pose(pour, { spine: [20, 8, 0] }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 9;
    const low: ArmSpec = { hand: [0.2, 0.86, 0.2], elbow: [0.5, -1, -0.2], aim: [0.05, -0.15, 0.99], face: [0, 1, 0.1] };
    const up: ArmSpec = { hand: [0.08, 1.42, 0.42], elbow: [0.45, -0.5, 0.05], aim: [0.05, 0.92, 0.38], face: [0, -0.35, 0.94] };
    const hit = pose(S, { hips: -0.06, hipsRot: [-4, -4, 0], spine: [-8, 4, 0], look: [-12, 0, 0], armL: up, armR: { ...WRENCH, hand: [-0.3, 1.05, 0.06] }, legL: { foot: [0.14, 0.12, 0.1], pitch: -8 }, legR: { foot: [-0.16, 0.2, -0.08], pitch: 12 } });
    clips.push({
      name: 'kf:mechanic/skill_3',
      frames: m.total,
      keys: [at(0, S), at(Math.max(1, h - 5), pose(S, { hips: -0.16, spine: [12, 0, 0], armL: low }), 'out'), at(h, hit, 'strike'), at(m.activeEnd, pose(hit, { armL: { ...up, hand: [0.06, 1.52, 0.36] }, look: [-16, 0, 0] }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  {
    const m = T.ultimate;
    const hits = m.hits;
    const h0 = hits[0] ?? 12;
    const fin = hits[hits.length - 1] ?? h0;
    const whiff = m.whiffJumpTo ?? fin + 8;
    const dash = pose(S, { ...LUNGE, hipsRot: [16, -4, 0], spine: [16, 4, 0], armL: GUN_AIM, armR: { ...WRENCH, hand: [-0.32, 0.96, 0.06] }, legL: { foot: [0.14, 0.09, 0.46] } });
    const keys = [at(0, S), at(Math.max(1, h0 - 6), pose(S, { armL: GUN_REST, hipsRot: [8, 0, 0] }), 'out'), at(h0, dash, 'strike')];
    hits.slice(1, -1).forEach((frame, i) => {
      const jab = pose(dash, {
        spine: [14, (i % 2 === 0 ? 12 : -12), 0],
        hipsRot: [10, i % 2 === 0 ? 10 : -10, 0],
        armL: { ...GUN_AIM, hand: [i % 2 === 0 ? 0.14 : 0.02, 1.18 + (i % 3) * 0.06, 0.5] },
      });
      keys.push(at(frame, jab, 'strike'));
    });
    const finPose = pose(S, { ...LUNGE, hips: -0.22, hipsRot: [20, 0, 0], spine: [26, 0, 0], armL: { ...GUN_AIM, hand: [0.04, 1.16, 0.6] }, armR: TAP });
    keys.push(at(fin - 6, pose(dash, { hipsRot: [6, -12, 0] }), 'out'), at(fin, finPose, 'strike'), at(whiff, pose(S, { hips: -0.12, spine: [10, 0, 0] }), 'inOut'), at(m.total, S, 'inOut'));
    clips.push({ name: 'kf:mechanic/ultimate', frames: m.total, keys });
  }

  {
    const flex = pose(S, {
      hips: -0.02,
      hipsRot: [0, -16, 0],
      spine: [-4, 8, 0],
      look: [-6, 0, 0],
      armR: { hand: [-0.16, 1.5, 0.28], elbow: [-0.45, -0.4, -0.1], aim: [0.05, 0.85, 0.52], face: [0, 0.5, 0.86] },
      armL: { hand: [0.28, 1.05, 0.08], elbow: [0.6, -0.4, -0.3], aim: [-0.2, 0.1, 0.97], face: [0, 1, 0] },
    });
    clips.push({
      name: 'kf:mechanic/victory',
      frames: 90,
      keys: [at(0, S), at(22, pose(S, { ...both({ ...WRENCH, hand: [-0.16, 1.45, 0.12], aim: yz(80) }, GRIP) }), 'out'), at(55, flex, 'inOut'), at(90, pose(flex, { hips: -0.03 }), 'linear')],
    });
  }

  return clips;
}
