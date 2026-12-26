/**
 * 外科醫師關鍵幀片段：右手手術刀（+Y = 刀尖），skill_2 / ultimate 雙手 AED 電擊板（+Z = 電極面），
 * skill_3 左手腎上腺素注射筆（+Y = 針端）。拳擊式輕快彈跳站姿、出手最快。
 * 手部 socket：+Y = 拇指方向、+Z = 指尖方向（空手掌擊時用來決定掌面朝向）。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, pose, shake, spin, xz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.surgeon;

const SCALPEL_REST: ArmSpec = { hand: [-0.2, 1.2, 0.26], elbow: [-0.6, -1, -0.3], aim: [0.1, 0.4, 0.9], face: [0, 0.9, -0.4] };
const OPEN_GUARD_L: ArmSpec = { hand: [0.12, 1.38, 0.28], elbow: [0.6, -1, -0.2], aim: [-0.3, 0.2, 0.9], face: [0, 1, 0.2] };

const S: PoseSpec = {
  hips: -0.06,
  hipsRot: [3, -18, 0],
  spine: [6, 10, 0],
  look: [0, 0, 0],
  armR: SCALPEL_REST,
  armL: OPEN_GUARD_L,
  legL: { foot: [0.15, 0.09, 0.16], yaw: -10 },
  legR: { foot: [-0.17, 0.09, -0.2], yaw: -35 },
  gripR: 0.8,
  gripL: 0.45,
};

const LUNGE: PoseSpec = {
  legL: { foot: [0.15, 0.09, 0.32], yaw: -6 },
  legR: { foot: [-0.18, 0.1, -0.3], yaw: -38, pitch: 8 },
};

const GUARD = pose(S, {
  hips: -0.1,
  spine: [12, 14, 0],
  look: [6, 0, 0],
  armR: { hand: [-0.1, 1.42, 0.2], elbow: [-0.6, -1, -0.1], aim: [0.2, 0.9, 0.2], face: [0, -0.2, 1] },
  armL: { hand: [0.1, 1.46, 0.24], elbow: [0.6, -1, -0.1], aim: [-0.5, 0.1, 0.85], face: [0, 1, 0] },
});

export const SURGEON_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.8, gripL: 0.45 };

/** AED 電擊板：雙手各握一片，電極面朝 face。 */
function paddles(r: [number, number, number], l: [number, number, number], face: [number, number, number] = [0, 0, 1]): Pick<PoseSpec, 'armR' | 'armL' | 'gripR' | 'gripL'> {
  return {
    armR: { hand: r, elbow: [-0.6, -1, -0.2], aim: [0, 1, 0], face },
    armL: { hand: l, elbow: [0.6, -1, -0.2], aim: [0, 1, 0], face },
    gripR: 0.9,
    gripL: 0.9,
  };
}

export function surgeonClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];

  // idle：拳擊式小彈跳
  clips.push({
    name: 'kf:surgeon/idle',
    frames: 40,
    loop: true,
    keys: [at(0, S), at(20, pose(S, { hips: -0.095, spine: [7, 10, 0], armL: { hand: [0.12, 1.35, 0.28] }, armR: { hand: [-0.2, 1.17, 0.26] } }), 'inOut')],
  });

  // light_1 刀尖點刺（最快）
  {
    const m = T.light_1;
    const h = m.hits[0] ?? 5;
    const thrust: ArmSpec = { hand: [-0.1, 1.3, 0.66], elbow: [-0.6, -1, -0.2], aim: [0.05, 0.1, 1], face: [0, 1, -0.1] };
    const hit = pose(S, { ...LUNGE, hips: -0.1, hipsRot: [6, 6, 0], spine: [8, 14, 0], armR: thrust });
    clips.push({
      name: 'kf:surgeon/light_1',
      frames: m.total,
      keys: [at(0, S), at(h - 2, pose(S, { hipsRot: [3, -24, 0], armR: { hand: [-0.22, 1.22, 0.16] } }), 'out'), at(h, hit, 'strike'), at(h + 3, pose(hit, { armR: { hand: [-0.11, 1.29, 0.62] } }), 'linear'), at(m.total, S, 'settle')],
    });
  }

  // light_2 反手切劃（由內向外）
  {
    const m = T.light_2;
    const h = m.hits[0] ?? 6;
    const inside = pose(S, { hipsRot: [4, 8, 0], spine: [6, 22, 0], armR: { hand: [0.14, 1.28, 0.22], elbow: [-0.2, -1, -0.6], aim: xz(70, 0.1), face: xz(-20) } });
    const hit = pose(S, { ...LUNGE, hips: -0.1, hipsRot: [5, -24, 0], spine: [6, -8, 0], armR: { hand: [-0.24, 1.3, 0.5], elbow: [-0.6, -1, -0.2], aim: xz(-30, 0.1), face: xz(-120) } });
    const follow = pose(hit, { hipsRot: [5, -34, 0], spine: [6, -16, 0], armR: { hand: [-0.46, 1.28, 0.28], aim: xz(-85, 0.1), face: xz(-175) } });
    clips.push({
      name: 'kf:surgeon/light_2',
      frames: m.total,
      keys: [at(0, S), at(h - 3, inside, 'out'), at(h, hit, 'strike'), at(h + 4, follow, 'out'), at(m.total, S, 'inOut')],
    });
  }

  // light_3 迴旋踢擊（轉身右腿中段側踢）
  {
    const m = T.light_3;
    const h = m.hits[0] ?? 9;
    const guardArms: PoseSpec = {
      armR: { hand: [-0.16, 1.36, 0.16], elbow: [-0.6, -1, -0.2], aim: [0.1, 0.8, 0.5], face: [0, -0.5, 0.8] },
      armL: { hand: [0.14, 1.4, 0.2], elbow: [0.6, -1, -0.2], aim: [-0.3, 0.2, 0.9], face: [0, 1, 0.2] },
    };
    // 身體朝 +Z 的局部姿勢：右腿往 -X 側踢；spin(-270) 後踢向正前方。
    const chamber = pose(S, { ...guardArms, hips: -0.08, hipsRot: [0, 0, -6], spine: [0, 0, -4], look: [0, -60, 0], legL: { foot: [0.08, 0.09, 0.0], yaw: 0 }, legR: { foot: [-0.32, 0.6, 0.08], knee: [-1, 0.4, 0.2], yaw: 0 } });
    const kick = pose(S, { ...guardArms, hips: -0.1, hipsRot: [0, 0, -22], spine: [0, 0, -12], look: [0, -80, 10], legL: { foot: [0.1, 0.09, 0.0], yaw: 0 }, legR: { foot: [-0.86, 0.98, 0.02], knee: [0, 1, 0.3], yaw: 0 } });
    const turn = pose(S, { ...guardArms, hips: -0.1, hipsRot: [4, 0, 0], spine: [4, 0, 0], look: [0, -40, 0], legL: { foot: [0.1, 0.09, 0.02], yaw: 0 }, legR: { foot: [-0.18, 0.14, -0.06], yaw: 0, pitch: 20 } });
    clips.push({
      name: 'kf:surgeon/light_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 6, spin(turn, -110), 'in'),
        at(h - 3, spin(chamber, -200), 'linear'),
        at(h, spin(kick, -270), 'strike'),
        at(h + 4, spin(kick, -280), 'linear'),
        at(h + 10, spin(chamber, -300), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // heavy CPR 重壓掌（雙掌交疊前推）
  {
    const m = T.heavy;
    const h = m.hits[0] ?? 14;
    const load = pose(S, {
      hips: -0.12,
      hipsRot: [0, -10, 0],
      spine: [-6, 0, 0],
      armR: { hand: [-0.06, 1.24, 0.12], elbow: [-0.7, -0.8, -0.3], aim: [1, 0.1, 0], face: [0, 1, 0.1] },
      armL: { hand: [0.04, 1.27, 0.15], elbow: [0.7, -0.8, -0.3], aim: [-1, 0.1, 0], face: [0, 1, 0.1] },
      gripL: 0.05,
    });
    const push = pose(S, {
      hips: -0.2,
      hipsRot: [14, 0, 0],
      spine: [18, 0, 0],
      look: [-6, 0, 0],
      armR: { hand: [-0.02, 1.2, 0.62], elbow: [-0.7, -1, -0.2], aim: [1, 0.1, 0], face: [0, 1, 0.15] },
      armL: { hand: [0.03, 1.23, 0.6], elbow: [0.7, -1, -0.2], aim: [-1, 0.1, 0], face: [0, 1, 0.15] },
      legL: { foot: [0.15, 0.09, 0.42], yaw: -4 },
      legR: { foot: [-0.17, 0.12, -0.36], yaw: -30, pitch: 14 },
      gripL: 0.05,
    });
    clips.push({
      name: 'kf:surgeon/heavy',
      frames: m.total,
      keys: [at(0, S), at(h - 5, load, 'inOut'), at(h, push, 'strike'), at(h + 6, pose(push, { hips: -0.22, spine: [20, 0, 0] }), 'out'), at(m.total, S, 'inOut')],
    });
  }

  // skill_1 精準突刺（壓低身姿前衝刺擊）
  {
    const m = T.skill_1;
    const h = m.hits[0] ?? 7;
    const coil = pose(S, { hips: -0.22, hipsRot: [22, -26, 0], spine: [16, 8, 0], look: [-14, 0, 0], armR: { hand: [-0.26, 1.06, 0.0], aim: [0.05, 0.15, 1] } });
    const lunge = pose(S, {
      hips: -0.3,
      hipsRot: [24, 0, 0],
      spine: [14, 10, 0],
      look: [-18, 0, 0],
      armR: { hand: [-0.06, 1.12, 0.8], elbow: [-0.6, -1, 0], aim: [0, 0.05, 1], face: [0, 1, 0] },
      armL: { hand: [0.3, 1.1, -0.12], elbow: [0.5, -1, -0.4], aim: [0, 0, -1], face: [0, -0.4, -1] },
      legL: { foot: [0.14, 0.09, 0.5], yaw: 0 },
      legR: { foot: [-0.16, 0.2, -0.52], yaw: -20, pitch: 32 },
    });
    clips.push({
      name: 'kf:surgeon/skill_1',
      frames: m.total,
      keys: [at(0, S), at(2, coil, 'out'), at(h, lunge, 'strike'), at(h + 5, pose(lunge, { hips: -0.28 }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  // skill_2 AED 去顫電擊（雙板按壓 → 放電抖動）
  {
    const m = T.skill_2;
    const h = m.hits[0] ?? 12;
    const charge = pose(S, { hips: -0.08, hipsRot: [-2, -6, 0], spine: [-4, 0, 0], ...paddles([-0.32, 1.42, 0.12], [0.32, 1.42, 0.12], [0, 0.2, 1]) });
    const press = pose(S, { ...LUNGE, hips: -0.16, hipsRot: [12, 0, 0], spine: [14, 0, 0], ...paddles([-0.16, 1.28, 0.56], [0.16, 1.3, 0.56]) });
    clips.push({
      name: 'kf:surgeon/skill_2',
      frames: m.total,
      keys: [at(0, S), at(h - 6, charge, 'inOut'), at(h, press, 'strike'), ...shake(press, h + 1, h + 9, 2, 0.01, 'both'), at(h + 12, pose(press, { hips: -0.13, spine: [6, 0, 0] }), 'out'), at(m.total, S, 'inOut')],
    });
  }

  // skill_3 腎上腺素（左手取筆注射大腿 → 振奮）
  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 10;
    const raise = pose(S, { hips: -0.1, hipsRot: [6, -10, 0], spine: [10, 6, 0], look: [16, 0, 0], armL: { hand: [0.24, 1.16, 0.24], elbow: [0.6, -0.4, -0.6], aim: [0.15, -0.5, -0.85], face: [0, 0.85, -0.5] }, gripL: 0.9 });
    const inject = pose(raise, { hips: -0.16, spine: [18, 6, 0], look: [26, 0, 0], armL: { hand: [0.15, 0.8, 0.14], elbow: [0.6, -0.2, -0.6], aim: [0.15, -0.5, -0.85], face: [0, 0.85, -0.5] } });
    const surge = pose(S, { hips: -0.03, hipsRot: [-4, -10, 0], spine: [-8, 6, 0], look: [-14, 0, 0], armR: { hand: [-0.32, 1.12, 0.1], elbow: [-0.6, -1, -0.4] }, armL: { hand: [0.32, 1.1, 0.08], elbow: [0.6, -1, -0.4], aim: [0, 0, -1] }, gripL: 0.9 });
    clips.push({
      name: 'kf:surgeon/skill_3',
      frames: m.total,
      keys: [at(0, S), at(h - 5, raise, 'out'), at(h, inject, 'strike'), at(h + 2, inject, 'linear'), at(h + 8, surge, 'out'), at(m.total, S, 'inOut')],
    });
  }

  // ultimate 緊急電擊・心律歸零：反制架式 → 前衝按壓 → 三段放電 → 高舉雙板重擊
  {
    const m = T.ultimate;
    const [h1 = 25, h2 = 50, h3 = 66, h4 = 82, h5 = 104] = m.hits;
    const counter = pose(S, { hips: -0.16, hipsRot: [6, -12, 0], spine: [10, 6, 0], look: [4, 0, 0], ...paddles([-0.12, 1.36, 0.22], [0.12, 1.38, 0.24], [0, 0.3, 1]) });
    const dash = pose(counter, { hips: -0.26, hipsRot: [20, 0, 0], spine: [12, 0, 0], ...paddles([-0.2, 1.2, 0.3], [0.2, 1.2, 0.3], [0, 0.2, 1]), legL: { foot: [0.14, 0.09, 0.46], yaw: 0 }, legR: { foot: [-0.16, 0.2, -0.48], yaw: -20, pitch: 30 } });
    const press = pose(S, { ...LUNGE, hips: -0.16, hipsRot: [12, 0, 0], spine: [14, 0, 0], ...paddles([-0.15, 1.28, 0.56], [0.15, 1.3, 0.56]) });
    const lift = pose(press, { hips: -0.12, spine: [8, 0, 0], ...paddles([-0.18, 1.36, 0.44], [0.18, 1.38, 0.44]) });
    const overhead = pose(S, { hips: -0.04, hipsRot: [-8, 0, 0], spine: [-14, 0, 0], look: [-10, 0, 0], ...paddles([-0.2, 1.92, 0.08], [0.2, 1.92, 0.08], [0, -0.2, 1]) });
    const slam = pose(S, { hips: -0.3, hipsRot: [26, 0, 0], spine: [24, 0, 0], look: [12, 0, 0], ...paddles([-0.16, 1.0, 0.62], [0.16, 1.0, 0.62], [0, -0.6, 0.8]), legL: { foot: [0.15, 0.09, 0.44] }, legR: { foot: [-0.18, 0.12, -0.4], pitch: 14 } });
    const settle = pose(slam, { hips: -0.18, hipsRot: [10, -10, 0], spine: [8, 4, 0], ...paddles([-0.26, 1.08, 0.3], [0.26, 1.1, 0.3], [0, 0.2, 1]) });
    clips.push({
      name: 'kf:surgeon/ultimate',
      frames: m.total,
      keys: [
        at(0, S),
        at(6, counter, 'out'),
        at(20, pose(counter, { hips: -0.18 }), 'linear'),
        at(h1 - 2, dash, 'out'),
        at(h1, press, 'strike'),
        ...shake(press, h1 + 2, h1 + 10, 2, 0.008, 'both'),
        at(h2 - 6, lift, 'inOut'),
        at(h2, press, 'strike'),
        ...shake(press, h2 + 2, h2 + 8, 2, 0.01, 'both'),
        at(h3 - 6, lift, 'inOut'),
        at(h3, press, 'strike'),
        ...shake(press, h3 + 2, h3 + 8, 2, 0.012, 'both'),
        at(h4 - 6, lift, 'inOut'),
        at(h4, press, 'strike'),
        ...shake(press, h4 + 2, h4 + 8, 2, 0.014, 'both'),
        at(h5 - 10, overhead, 'out'),
        at(h5, slam, 'strike'),
        at(h5 + 8, pose(slam, { hips: -0.32 }), 'linear'),
        at(m.whiffJumpTo ?? 120, settle, 'inOut'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // victory：拉緊手套後收刀立定
  {
    const snapL: ArmSpec = { hand: [0.1, 1.36, 0.3], elbow: [0.7, -0.8, -0.1], aim: [1, 0, 0], face: [0, 1, 0] };
    const pull = pose(S, { hips: -0.01, hipsRot: [0, -8, 0], spine: [2, 0, 0], look: [8, 6, 0], armL: snapL, armR: { hand: [0.06, 1.24, 0.28], elbow: [-0.7, -0.8, -0.2], aim: [0.6, -0.5, 0.6] }, gripL: 0.1, legL: { foot: [0.12, 0.09, 0.08], yaw: -5 }, legR: { foot: [-0.14, 0.09, -0.1], yaw: -20 } });
    const snap = pose(pull, { armR: { hand: [-0.06, 1.16, 0.22] } });
    const pose2 = pose(pull, { look: [-4, 0, 0], armL: { hand: [0.24, 1.0, 0.08], elbow: [0.6, -1, -0.3], aim: [0, 0, 1], face: [0, -1, 0] }, armR: { hand: [-0.2, 1.36, 0.22], elbow: [-0.7, -0.8, -0.1], aim: [0, 1, 0.1], face: [0, 0, 1] }, gripL: 0.4 });
    clips.push({
      name: 'kf:surgeon/victory',
      frames: 90,
      keys: [at(0, S), at(18, pull, 'inOut'), at(30, snap, 'strike'), at(52, pose2, 'inOut'), at(90, pose(pose2, { hips: -0.015 }), 'linear')],
    });
  }

  return clips;
}
