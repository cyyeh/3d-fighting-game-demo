/**
 * 建築工人關鍵幀片段：雙手大鐵鎚（右手握柄尾，+Y = 鎚頭方向、+Z = 鎚面），
 * skill_2 左手衝擊電鑽（槍把式：+Y 朝上、+Z 為鑽頭）。重量級、蓄力長、收招沉。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, both, breathe, pose, shake, spin, xz, yz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.worker;
const GRIP = 0.36;

const HAMMER_REST: ArmSpec = { hand: [-0.2, 0.98, 0.2], elbow: [-0.6, -1, -0.4], aim: [0.45, 0.72, 0.45], face: [-0.25, -0.35, 0.9] };

const S: PoseSpec = {
  hips: -0.11,
  hipsRot: [5, -16, 0],
  spine: [6, 6, 0],
  look: [0, 0, 0],
  ...both(HAMMER_REST, GRIP, [0.7, -1, -0.1]),
  legL: { foot: [0.23, 0.09, 0.16], yaw: -14 },
  legR: { foot: [-0.27, 0.09, -0.22], yaw: -38 },
  gripR: 0.95,
  gripL: 0.95,
};

const WIDE: PoseSpec = {
  legL: { foot: [0.25, 0.09, 0.32], yaw: -8 },
  legR: { foot: [-0.28, 0.1, -0.34], yaw: -40, pitch: 6 },
};

const GUARD = pose(S, {
  hips: -0.15,
  spine: [14, 14, 0],
  look: [10, 0, 0],
  ...both({ hand: [-0.26, 1.3, 0.28], elbow: [-0.7, -0.6, -0.2], aim: [1, 0.15, 0.05], face: [0, 0.2, 1] }, 0.46, [0.8, -0.8, 0]),
});

export const WORKER_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.95, gripL: 0.95 };

const DRILL_AIM: ArmSpec = { hand: [0.08, 1.24, 0.5], elbow: [0.6, -1, 0], aim: [0, 1, 0], face: [0, -0.05, 1] };
const HAMMER_LOW: ArmSpec = { hand: [-0.34, 0.92, 0.02], elbow: [-0.4, -1, -0.3], aim: [0.05, -0.5, 0.86], face: [0, 0.86, 0.5] };

export function workerClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];
  clips.push({ name: 'kf:worker/idle', frames: 120, loop: true, keys: breathe(S, 120, 0.016, 2.5) });

  // light_1 鎚柄前頂（雙手橫握鎚柄向前猛推）
  {
    const m = T.light_1;
    const h = m.hits[0] ?? 9;
    const bar = (z: number, y = 1.26): Pick<PoseSpec, 'armR' | 'armL'> => both({ hand: [-0.2, y, z], elbow: [-0.7, -0.8, -0.3], aim: [1, 0.08, 0], face: [0, 0, 1] }, 0.42, [0.7, -0.8, -0.3]);
    const load = pose(S, { hips: -0.13, hipsRot: [2, -6, 0], spine: [0, 0, 0], ...bar(0.14, 1.24) });
    const hit = pose(S, { ...WIDE, hips: -0.16, hipsRot: [10, 0, 0], spine: [12, 0, 0], ...bar(0.6) });
    clips.push({
      name: 'kf:worker/light_1',
      frames: m.total,
      keys: [at(0, S), at(h - 4, load, 'inOut'), at(h, hit, 'strike'), at(h + 4, pose(hit, { ...bar(0.56) }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  // light_2 鎚頭斜劈（右肩上方 → 左下）
  {
    const m = T.light_2;
    const h = m.hits[0] ?? 11;
    const raised: ArmSpec = { hand: [-0.24, 1.5, 0.02], elbow: [-0.7, -0.2, -0.6], aim: [-0.3, 0.6, -0.75], face: [0.1, 0.75, 0.6] };
    const chop: ArmSpec = { hand: [-0.02, 1.04, 0.5], elbow: [-0.6, -1, 0], aim: [0.5, -0.3, 0.8], face: [0.3, -0.9, -0.2] };
    const follow: ArmSpec = { hand: [0.12, 0.86, 0.36], elbow: [-0.6, -1, 0], aim: [0.6, -0.6, 0.5], face: [0.3, -0.5, -0.8] };
    clips.push({
      name: 'kf:worker/light_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 5, pose(S, { hipsRot: [0, -36, 0], spine: [-4, -16, 0], ...both(raised, GRIP, [0.6, -0.4, -0.4]) }), 'inOut'),
        at(h, pose(S, { ...WIDE, hips: -0.18, hipsRot: [12, 12, 0], spine: [12, 10, 0], ...both(chop, GRIP) }), 'strike'),
        at(h + 6, pose(S, { ...WIDE, hips: -0.2, hipsRot: [14, 22, 0], spine: [14, 16, 0], ...both(follow, GRIP) }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // light_3 上撈重擊（低位後拉 → 向上撈起）
  {
    const m = T.light_3;
    const h = m.hits[0] ?? 12;
    const low: ArmSpec = { hand: [-0.26, 0.84, -0.04], elbow: [-0.5, -1, -0.3], aim: [-0.2, -0.6, -0.75], face: [0, -0.75, 0.6] };
    const scoop: ArmSpec = { hand: [-0.08, 1.26, 0.46], elbow: [-0.6, -1, 0], aim: [0.1, 0.75, 0.65], face: [0, 0.65, -0.75] };
    const top: ArmSpec = { hand: [-0.1, 1.58, 0.24], elbow: [-0.6, -0.2, -0.2], aim: [0.05, 0.95, -0.1], face: [0, 0.1, -1] };
    clips.push({
      name: 'kf:worker/light_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 5, pose(S, { hips: -0.24, hipsRot: [16, -30, 0], spine: [14, -10, 0], ...both(low, GRIP, [0.6, -1, -0.2]) }), 'inOut'),
        at(h, pose(S, { ...WIDE, hips: -0.12, hipsRot: [-2, 6, 0], spine: [-6, 8, 0], look: [-8, 0, 0], ...both(scoop, GRIP) }), 'strike'),
        at(h + 6, pose(S, { ...WIDE, hips: -0.06, hipsRot: [-8, 8, 0], spine: [-12, 8, 0], look: [-14, 0, 0], ...both(top, GRIP, [0.6, -0.3, 0]) }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // heavy 打樁重砸（高舉過頂 → 垂直砸地）
  {
    const m = T.heavy;
    const h = m.hits[0] ?? 22;
    const over: ArmSpec = { hand: [-0.1, 1.9, -0.12], elbow: [-0.6, 0.3, -0.5], aim: yz(125, 0.05), face: yz(35) };
    const ground: ArmSpec = { hand: [-0.04, 0.78, 0.5], elbow: [-0.6, -1, 0], aim: yz(-52, 0.04), face: yz(-142) };
    const charge = pose(S, { hips: -0.06, hipsRot: [-8, -4, 0], spine: [-12, 0, 0], look: [-8, 0, 0], ...both(over, GRIP, [0.6, 0.2, -0.5]) });
    const slam = pose(S, { ...WIDE, hips: -0.34, hipsRot: [30, 0, 0], spine: [26, 0, 0], look: [16, 0, 0], ...both(ground, GRIP, [0.6, -1, 0]) });
    clips.push({
      name: 'kf:worker/heavy',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 10, charge, 'inOut'),
        at(h - 4, pose(charge, { hips: -0.07, spine: [-15, 0, 0], ...both({ ...over, hand: [-0.1, 1.94, -0.16] }, GRIP, [0.6, 0.2, -0.5]) }), 'linear'),
        at(h, slam, 'strike'),
        at(h + 10, pose(slam, { hips: -0.36, spine: [28, 0, 0] }), 'linear'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_1 重鎚迴旋（兩圈 360° 掃擊，命中時鎚頭朝正前方）
  {
    const m = T.skill_1;
    const [h1 = 14, h2 = 32] = m.hits;
    const swing = pose(S, {
      ...WIDE,
      hips: -0.18,
      hipsRot: [6, 0, 0],
      spine: [6, 0, 0],
      look: [0, 0, 0],
      ...both({ hand: [-0.06, 1.12, 0.44], elbow: [-0.6, -0.8, -0.2], aim: xz(12, -0.08), face: xz(102) }, GRIP),
    });
    const wind = pose(swing, { hips: -0.2, hipsRot: [8, 0, 0], ...both({ hand: [-0.3, 1.14, 0.1], elbow: [-0.6, -0.8, -0.3], aim: xz(-60, -0.05), face: xz(30) }, GRIP) });
    clips.push({
      name: 'kf:worker/skill_1',
      frames: m.total,
      keys: [
        at(0, S),
        at(h1 - 7, spin(wind, -30), 'inOut'),
        at(h1, spin(swing, 0), 'strike'),
        at(h1 + 6, spin(swing, 120), 'linear'),
        at(h2 - 6, spin(swing, 240), 'linear'),
        at(h2, spin(swing, 360), 'strike'),
        at(h2 + 6, spin(swing, 420), 'out'),
        at(h2 + 14, spin(pose(swing, { hips: -0.16 }), 440), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_2 衝擊電鑽（左手電鑽前頂、右手單持鐵鎚垂於身側，6 段震動）
  {
    const m = T.skill_2;
    const first = m.hits[0] ?? 12;
    const last = m.hits[m.hits.length - 1] ?? 42;
    const draw = pose(S, { hips: -0.14, armL: { hand: [0.26, 1.02, 0.18], elbow: [0.6, -1, -0.2], aim: [0, 1, 0], face: [0, -0.2, 1] }, armR: HAMMER_LOW, gripR: 0.95 });
    const drill = pose(S, { ...WIDE, hips: -0.2, hipsRot: [12, -10, 0], spine: [12, 14, 0], armL: DRILL_AIM, armR: HAMMER_LOW });
    const lastPush = pose(drill, { hips: -0.24, hipsRot: [18, -6, 0], spine: [18, 14, 0], armL: { ...DRILL_AIM, hand: [0.08, 1.22, 0.6] } });
    clips.push({
      name: 'kf:worker/skill_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(first - 6, draw, 'out'),
        at(first, drill, 'strike'),
        ...shake(drill, first + 2, last - 2, 2, 0.012),
        at(last, lastPush, 'strike'),
        at(last + 5, pose(lastPush, { hips: -0.22 }), 'linear'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_3 安全帽硬抗（0–71 壓低頭盔架式；72 起頭槌：吸收時核心直接跳到 72）
  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 78;
    const jump = m.jumpTo ?? 72;
    const shield = both({ hand: [-0.26, 1.2, 0.3], elbow: [-0.7, -0.6, -0.3], aim: [1, 0.12, 0.05], face: [0, 0.2, 1] }, 0.5, [0.8, -0.6, -0.2]);
    const brace = pose(S, { ...WIDE, hips: -0.24, hipsRot: [18, -4, 0], spine: [22, 4, 0], look: [34, 0, 0], ...shield });
    const braceTense = pose(brace, { hips: -0.26, spine: [24, 4, 0], look: [36, 0, 0] });
    const coil = pose(brace, { hips: -0.22, hipsRot: [8, -4, 0], spine: [4, 4, 0], look: [10, 0, 0] });
    const butt = pose(S, {
      ...WIDE,
      hips: -0.2,
      hipsRot: [22, 0, 0],
      spine: [30, 0, 0],
      look: [24, 0, 0],
      ...both({ hand: [-0.3, 1.1, 0.12], elbow: [-0.6, -0.8, -0.4], aim: [1, 0.1, 0.1], face: [0, 0.2, 1] }, 0.5, [0.8, -0.6, -0.3]),
      legL: { foot: [0.24, 0.09, 0.42], yaw: -4 },
      legR: { foot: [-0.28, 0.12, -0.36], yaw: -36, pitch: 14 },
    });
    clips.push({
      name: 'kf:worker/skill_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(8, brace, 'out'),
        at(30, braceTense, 'inOut'),
        at(52, brace, 'inOut'),
        at(jump - 1, braceTense, 'inOut'),
        at(jump, coil, 'linear'),
        at(h, butt, 'strike'),
        at(h + 4, pose(butt, { spine: [32, 0, 0] }), 'linear'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // ultimate 爆破重錘墜擊（蹲踞蓄力 → 躍起高舉 → 墜地重砸 → 震波）
  {
    const m = T.ultimate;
    const [h1 = 50, h2 = 54] = m.hits;
    const crouch = pose(S, { hips: -0.3, hipsRot: [22, -6, 0], spine: [16, 0, 0], look: [-10, 0, 0], ...both({ hand: [-0.3, 0.9, -0.02], elbow: [-0.5, -1, -0.3], aim: [-0.1, -0.4, -0.9], face: [0, 0.9, -0.4] }, GRIP, [0.6, -1, -0.3]) });
    const over: ArmSpec = { hand: [-0.08, 1.96, -0.1], elbow: [-0.6, 0.4, -0.5], aim: yz(120, 0.05), face: yz(30) };
    const takeoff = pose(S, { hips: 0.0, hipsRot: [-6, 0, 0], spine: [-10, 0, 0], look: [-12, 0, 0], ...both(over, GRIP, [0.6, 0.3, -0.5]), legL: { foot: [0.14, 0.06, 0.06], pitch: 45, yaw: 0 }, legR: { foot: [-0.14, 0.06, -0.08], pitch: 45, yaw: 0 } });
    const air = pose(takeoff, { hips: 0.02, hipsRot: [-12, 0, 0], spine: [-16, 0, 0], legL: { foot: [0.16, 0.42, 0.22], pitch: 20, knee: [0.1, 0.3, 1], yaw: 0 }, legR: { foot: [-0.16, 0.36, -0.04], pitch: 30, knee: [-0.1, 0.2, 1], yaw: 0 } });
    const airArch = pose(air, { spine: [-22, 0, 0], ...both({ ...over, hand: [-0.08, 1.9, -0.22], aim: yz(140, 0.05), face: yz(50) }, GRIP, [0.6, 0.3, -0.5]) });
    const slam = pose(S, { ...WIDE, hips: -0.36, hipsRot: [32, 0, 0], spine: [28, 0, 0], look: [16, 0, 0], ...both({ hand: [-0.04, 0.76, 0.5], elbow: [-0.6, -1, 0], aim: yz(-55, 0.04), face: yz(-145) }, GRIP, [0.6, -1, 0]) });
    const quake = pose(slam, { hips: -0.4, spine: [30, 0, 0] });
    clips.push({
      name: 'kf:worker/ultimate',
      frames: m.total,
      keys: [
        at(0, S),
        at(8, crouch, 'out'),
        at(12, takeoff, 'out'),
        at(20, air, 'out'),
        at(40, airArch, 'inOut'),
        at(h1 - 3, pose(airArch, { legL: { foot: [0.18, 0.2, 0.2] }, legR: { foot: [-0.2, 0.18, -0.16] } }), 'in'),
        at(h1, slam, 'strike'),
        at(h2, quake, 'strike'),
        at(h2 + 4, pose(quake, { hips: -0.38 }), 'linear'),
        at(78, pose(slam, { hips: -0.24, spine: [14, 0, 0] }), 'inOut'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // victory：鐵鎚扛右肩、左手握拳
  {
    const shoulder: ArmSpec = { hand: [-0.22, 1.5, 0.18], elbow: [-0.7, -0.8, 0.1], aim: [-0.12, 0.35, -0.93], face: [0, 0.93, 0.35] };
    const flex = pose(S, {
      hips: -0.02,
      hipsRot: [0, -10, 0],
      spine: [-4, 6, 0],
      look: [-6, 0, 0],
      armR: shoulder,
      armL: { hand: [0.3, 1.5, 0.08], elbow: [0.9, -0.6, 0.1], aim: [0, 0, -1], face: [0, 1, 0] },
      legL: { foot: [0.17, 0.09, 0.1], yaw: -8 },
      legR: { foot: [-0.19, 0.09, -0.12], yaw: -25 },
    });
    clips.push({
      name: 'kf:worker/victory',
      frames: 90,
      keys: [at(0, S), at(24, pose(S, { hips: -0.07, armR: shoulder, armL: { hand: [0.26, 1.04, 0.2] } }), 'inOut'), at(44, flex, 'settle'), at(90, pose(flex, { hips: -0.025 }), 'linear')],
    });
  }

  return clips;
}
