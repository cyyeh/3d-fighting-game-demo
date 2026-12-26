/**
 * 消防員關鍵幀片段：雙手消防斧（右手握柄尾），skill_1 / ultimate 左手持高壓水槍瞄子（槍把式：+Y 朝上、+Z 為噴口）。
 * 中遠距控場與破防：動作重、蓄力明顯。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, both, breathe, pose, shake, twoHand, xz, yz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.firefighter;
const GRIP = 0.32;

const AXE_REST: ArmSpec = { hand: [-0.17, 1.0, 0.24], elbow: [-0.5, -1, -0.4], aim: [0.4, 0.75, 0.5], face: [-0.3, -0.1, 0.9] };

const S: PoseSpec = {
  hips: -0.08,
  hipsRot: [4, -20, 0],
  spine: [6, 8, 0],
  look: [0, 0, 0],
  ...both(AXE_REST, GRIP, [0.7, -1, -0.1]),
  legL: { foot: [0.2, 0.09, 0.18], yaw: -12 },
  legR: { foot: [-0.23, 0.09, -0.24], yaw: -40 },
  gripR: 0.9,
  gripL: 0.85,
};

const WIDE: PoseSpec = {
  legL: { foot: [0.22, 0.09, 0.34], yaw: -8 },
  legR: { foot: [-0.25, 0.1, -0.34], yaw: -42, pitch: 6 },
};

const GUARD = pose(S, {
  hips: -0.14,
  spine: [12, 18, 0],
  look: [6, 0, 0],
  ...both({ hand: [-0.24, 1.32, 0.3], elbow: [-0.7, -0.6, -0.2], aim: [1, 0.12, 0.05], face: [0, 0.2, 1] }, 0.42, [0.8, -0.8, 0]),
});

export const FIREFIGHTER_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.9, gripL: 0.85 };

/** 水平揮擊：斧頭方向角 θ（xz），斧刃朝揮擊切線方向（逆時針 = 向角色左）。 */
function swingArm(theta: number, hand: [number, number, number], ccw = true): ArmSpec {
  return { hand, elbow: [-0.6, -0.8, -0.3], aim: xz(theta, -0.05), face: xz(theta + (ccw ? 90 : -90)) };
}

const NOZZLE_DRAW: ArmSpec = { hand: [0.26, 1.04, 0.16], elbow: [0.6, -1, -0.2], aim: [0, 1, 0], face: [0, -0.2, 1] };
const NOZZLE_AIM: ArmSpec = { hand: [0.08, 1.3, 0.5], elbow: [0.6, -1, 0], aim: [0, 1, 0.05], face: [0, 0, 1] };
const AXE_DOWN: ArmSpec = { hand: [-0.32, 0.94, -0.02], elbow: [-0.4, -1, -0.3], aim: [-0.1, -0.55, -0.83], face: [0, 0.83, -0.55] };

export function firefighterClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];
  clips.push({ name: 'kf:firefighter/idle', frames: 110, loop: true, keys: breathe(S, 110, 0.014) });

  // light_1 斧柄突刺（斧頭朝後，柄尾直戳）
  {
    const m = T.light_1;
    const h = m.hits[0] ?? 8;
    const back: ArmSpec = { hand: [-0.16, 1.16, 0.14], elbow: [-0.6, -1, -0.2], aim: [0.08, 0.12, -1], face: [0, 1, 0] };
    const thrust: ArmSpec = { hand: [-0.08, 1.22, 0.62], elbow: [-0.6, -1, 0], aim: [0.08, 0.1, -1], face: [0, 1, 0] };
    clips.push({
      name: 'kf:firefighter/light_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 4, pose(S, { hipsRot: [4, -28, 0], spine: [4, 4, 0], ...both(back, GRIP, [0.6, -1, 0]) }), 'out'),
        at(h, pose(S, { ...WIDE, hips: -0.12, hipsRot: [8, 0, 0], spine: [8, 12, 0], ...both(thrust, GRIP, [0.6, -1, 0]) }), 'strike'),
        at(h + 5, pose(S, { ...WIDE, hips: -0.12, hipsRot: [8, 0, 0], spine: [8, 10, 0], ...both({ ...thrust, hand: [-0.09, 1.21, 0.57] }, GRIP, [0.6, -1, 0]) }), 'linear'),
        at(m.total, S, 'settle'),
      ],
    });
  }

  // light_2 斧背橫揮（右 → 左，斧背在前）
  {
    const m = T.light_2;
    const h = m.hits[0] ?? 9;
    clips.push({
      name: 'kf:firefighter/light_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 4, pose(S, { hipsRot: [4, -40, 0], spine: [4, -14, 0], ...both(swingArm(-140, [-0.36, 1.2, -0.02], false), GRIP) }), 'out'),
        at(h, pose(S, { ...WIDE, hips: -0.12, hipsRot: [6, 6, 0], spine: [6, 8, 0], ...both(swingArm(0, [-0.12, 1.2, 0.36], false), GRIP) }), 'strike'),
        at(h + 5, pose(S, { ...WIDE, hips: -0.12, hipsRot: [6, 34, 0], spine: [6, 22, 0], ...both(swingArm(85, [0.08, 1.16, 0.28], false), GRIP) }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // light_3 破門肩撞（壓低重心、左肩前衝）
  {
    const m = T.light_3;
    const h = m.hits[0] ?? 10;
    const tuckR: ArmSpec = { hand: [-0.16, 1.02, 0.08], elbow: [-0.4, -1, -0.4], aim: [0.35, 0.85, 0.2], face: [0, 0, 1] };
    const tucked = both(tuckR, 0.28, [0.5, -1, 0]);
    const charge = pose(S, { hips: -0.2, hipsRot: [14, -38, 0], spine: [10, -16, 0], look: [8, 0, 0], ...tucked });
    const hit = pose(S, {
      hips: -0.2,
      hipsRot: [18, -56, 0],
      spine: [16, -24, 0],
      look: [6, 0, 0],
      ...tucked,
      armL: { ...twoHand(tuckR, 0.28, [0.5, -1, 0]), shrug: 8, reach: 16 },
      legL: { foot: [0.14, 0.09, 0.46], yaw: -30 },
      legR: { foot: [-0.25, 0.11, -0.36], yaw: -60, pitch: 10 },
    });
    clips.push({
      name: 'kf:firefighter/light_3',
      frames: m.total,
      keys: [at(0, S), at(h - 4, charge, 'out'), at(h, hit, 'strike'), at(h + 6, pose(hit, { hips: -0.18 }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  // heavy 斧刃迴旋（雙手大範圍橫掃）
  {
    const m = T.heavy;
    const h = m.hits[0] ?? 18;
    const wind = pose(S, { ...WIDE, hips: -0.14, hipsRot: [6, -38, 0], spine: [6, -30, 0], ...both(swingArm(-150, [-0.3, 1.24, -0.16]), GRIP) });
    const hit = pose(S, { ...WIDE, hips: -0.18, hipsRot: [8, 2, 0], spine: [8, 10, 0], ...both(swingArm(0, [-0.06, 1.14, 0.42]), GRIP) });
    const follow = pose(S, { ...WIDE, hips: -0.18, hipsRot: [8, 36, 0], spine: [6, 34, 0], look: [0, 20, 0], ...both(swingArm(100, [0.3, 1.14, 0.1]), GRIP) });
    clips.push({
      name: 'kf:firefighter/heavy',
      frames: m.total,
      keys: [at(0, S), at(h - 8, wind, 'inOut'), at(h - 2, pose(wind, { hipsRot: [6, -24, 0], ...both(swingArm(-70, [-0.3, 1.2, 0.18]), GRIP) }), 'in'), at(h, hit, 'strike'), at(h + 6, follow, 'out'), at(h + 14, pose(follow, { hips: -0.16 }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  // skill_1 高壓水柱（左手拔槍 → 前方噴射，右手斧垂於身側）
  {
    const m = T.skill_1;
    const h = m.hits[0] ?? 12;
    const spray = pose(S, { ...WIDE, hips: -0.14, hipsRot: [4, -16, 0], spine: [4, 16, 0], armL: NOZZLE_AIM, armR: AXE_DOWN, gripL: 0.95 });
    clips.push({
      name: 'kf:firefighter/skill_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 6, pose(S, { hips: -0.1, armL: NOZZLE_DRAW, armR: AXE_DOWN, gripL: 0.95 }), 'out'),
        at(h, spray, 'strike'),
        ...shake(spray, h + 3, 36, 3, 0.012),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_2 消防斧重劈（蓄力高舉 → 垂直劈下）
  {
    const m = T.skill_2;
    const h = m.hits[0] ?? 26;
    const raised: ArmSpec = { hand: [-0.12, 1.86, -0.14], elbow: [-0.6, 0.3, -0.5], aim: yz(120, 0.05), face: yz(30) };
    const chop: ArmSpec = { hand: [-0.06, 0.95, 0.56], elbow: [-0.6, -1, 0], aim: yz(-17, 0.05), face: yz(-107) };
    const charge = pose(S, { hips: -0.05, hipsRot: [-8, -6, 0], spine: [-12, 0, 0], look: [-8, 0, 0], ...both(raised, GRIP, [0.6, 0.2, -0.5]) });
    const hit = pose(S, { ...WIDE, hips: -0.27, hipsRot: [28, 0, 0], spine: [22, 0, 0], look: [10, 0, 0], ...both(chop, GRIP, [0.6, -1, 0]) });
    clips.push({
      name: 'kf:firefighter/skill_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(12, charge, 'inOut'),
        at(h - 4, pose(charge, { hips: -0.07, spine: [-14, 0, 0], ...both({ ...raised, hand: [-0.12, 1.9, -0.18] }, GRIP, [0.6, 0.2, -0.5]) }), 'linear'),
        at(h, hit, 'strike'),
        at(h + 8, pose(hit, { hips: -0.29, spine: [24, 0, 0] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_3 濃煙掩護（擲煙霧彈 → 側後方躍開）
  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 4;
    const toss = pose(S, { hips: -0.2, hipsRot: [16, -10, 0], spine: [14, 6, 0], armL: { hand: [0.16, 0.62, 0.38], elbow: [0.6, -1, 0] }, gripL: 0.2 });
    const hop = pose(S, {
      hips: -0.04,
      hipsRot: [-10, -24, 10],
      spine: [-6, 10, -6],
      look: [0, 0, 0],
      armL: { hand: [0.4, 1.2, 0.0], elbow: [0.6, -0.6, -0.4] },
      legL: { foot: [0.18, 0.36, 0.14], pitch: 25 },
      legR: { foot: [-0.24, 0.3, -0.16], pitch: 25 },
      gripL: 0.3,
    });
    const land = pose(S, { hips: -0.22, hipsRot: [12, -10, 0], spine: [10, 6, 0] });
    clips.push({
      name: 'kf:firefighter/skill_3',
      frames: m.total,
      keys: [at(0, S), at(h, toss, 'strike'), at(10, hop, 'out'), at(18, pose(hop, { legL: { foot: [0.18, 0.2, 0.14] }, legR: { foot: [-0.24, 0.18, -0.16] } }), 'linear'), at(22, land, 'in'), at(m.total, S, 'inOut')],
    });
  }

  // ultimate 水龍破壁（下盤紮穩、雙手架槍、巨大後座力）
  {
    const m = T.ultimate;
    const h = m.hits[0] ?? 30;
    const brace = pose(S, { ...WIDE, hips: -0.22, hipsRot: [10, -14, 0], spine: [8, 14, 0], armL: { ...NOZZLE_AIM, hand: [0.14, 1.0, 0.26], face: [0, 0.3, 0.95] }, armR: { hand: [-0.36, 0.78, -0.18], elbow: [-0.4, -1, -0.3], aim: [0, -1, -0.1], face: [0, 0, 1] }, gripL: 0.95 });
    const aimP = pose(brace, { hips: -0.16, spine: [6, 14, 0], armL: { ...NOZZLE_AIM, hand: [0.06, 1.3, 0.52] }, armR: { hand: [-0.04, 1.16, 0.42], elbow: [-0.6, -1, 0], aim: [0, -1, 0.2], face: [0, 0, 1] } });
    const recoil = pose(aimP, { hips: -0.2, hipsRot: [0, -14, 0], spine: [-10, 14, 0], look: [-4, 0, 0], armL: { ...NOZZLE_AIM, hand: [0.07, 1.4, 0.42], face: [0, 0.25, 1] }, armR: { hand: [-0.03, 1.26, 0.34], elbow: [-0.6, -1, 0], aim: [0, -1, 0.2], face: [0, 0, 1] } });
    clips.push({
      name: 'kf:firefighter/ultimate',
      frames: m.total,
      keys: [
        at(0, S),
        at(12, brace, 'out'),
        at(h - 6, aimP, 'inOut'),
        at(h, recoil, 'strike'),
        ...shake(recoil, h + 4, 64, 4, 0.014),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // victory：斧扛右肩、左手觸盔致意
  {
    const shoulder: ArmSpec = { hand: [-0.2, 1.48, 0.16], elbow: [-0.7, -0.8, 0.1], aim: [-0.15, 0.4, -0.9], face: [0, 0.9, 0.4] };
    const salute = pose(S, {
      hips: -0.01,
      hipsRot: [0, -12, 0],
      spine: [-2, 8, 0],
      look: [-4, 0, 0],
      armR: shoulder,
      armL: { hand: [0.12, 1.7, 0.12], elbow: [0.9, 0.1, 0.2], aim: [0, 1, 0], face: [0, 0, 1] },
      legL: { foot: [0.14, 0.09, 0.1], yaw: -5 },
      legR: { foot: [-0.16, 0.09, -0.12], yaw: -25 },
      gripL: 0.1,
    });
    clips.push({
      name: 'kf:firefighter/victory',
      frames: 90,
      keys: [at(0, S), at(22, pose(S, { hips: -0.06, armR: shoulder, armL: { hand: [0.24, 1.05, 0.2] } }), 'inOut'), at(42, salute, 'settle'), at(90, pose(salute, { hips: -0.015 }), 'linear')],
    });
  }

  return clips;
}
