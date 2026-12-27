/**
 * 伐木工關鍵幀：右手雙刃巨斧（+Y = 斧頭、+Z = 前刃，雙手持握），左手鏈鋸（skill_1／ultimate 取出，+Z = 導板尖）。
 * 幀數一律讀 MOVE_TIMINGS.lumberjack。重量級大開大闔揮斬與穩健霸體架式。
 */

import type { ArmSpec, ClipSpec, FighterStyle, PoseSpec } from './common';
import { at, both, breathe, pose, shake, spin, xz, yz } from './common';
import { MOVE_TIMINGS } from './timings';

const T = MOVE_TIMINGS.lumberjack;
const GRIP = 0.38;

const AXE_REST: ArmSpec = {
  hand: [-0.22, 0.98, 0.2],
  elbow: [-0.6, -1, -0.35],
  aim: [0.42, 0.74, 0.52],
  face: [-0.2, -0.45, 0.87],
};
const AXE_LOW_R: ArmSpec = {
  hand: [-0.36, 0.92, 0.0],
  elbow: [-0.45, -1, -0.3],
  aim: [-0.15, -0.55, 0.82],
  face: [0, 0.82, 0.55],
};
const SAW_AIM: ArmSpec = {
  hand: [0.1, 1.18, 0.44],
  elbow: [0.55, -0.9, -0.05],
  aim: [0, 0.98, 0.16],
  face: [0, -0.16, 0.98],
  reach: 12,
};
const SAW_SIDE_L: ArmSpec = {
  hand: [0.38, 1.0, 0.04],
  elbow: [0.6, -0.95, -0.35],
  aim: [0.1, 0.96, 0.25],
  face: [0.25, -0.25, 0.93],
};

const S: PoseSpec = {
  hips: -0.11,
  hipsRot: [5, -14, 0],
  spine: [6, 6, 0],
  look: [0, 0, 0],
  ...both(AXE_REST, GRIP, [0.65, -1, -0.1]),
  legL: { foot: [0.22, 0.09, 0.16], yaw: -12 },
  legR: { foot: [-0.26, 0.09, -0.22], yaw: -36 },
  gripR: 0.95,
  gripL: 0.95,
};

const WIDE: PoseSpec = {
  legL: { foot: [0.24, 0.09, 0.34], yaw: -6 },
  legR: { foot: [-0.28, 0.1, -0.34], yaw: -38, pitch: 8 },
};

const GUARD = pose(S, {
  hips: -0.16,
  spine: [14, 12, 0],
  look: [8, 0, 0],
  ...both({ hand: [-0.26, 1.32, 0.28], elbow: [-0.7, -0.6, -0.2], aim: [0.98, 0.18, 0.05], face: [0, 0.2, 0.98] }, 0.46, [0.75, -0.75, 0]),
});

export const LUMBERJACK_STYLE: FighterStyle = { stance: S, guard: GUARD, gripR: 0.95, gripL: 0.95 };

export function lumberjackClips(): ClipSpec[] {
  const clips: ClipSpec[] = [];

  clips.push({ name: 'kf:lumberjack/idle', frames: 96, loop: true, keys: breathe(S, 96, 0.015, 2.2) });

  // light_1 斧柄前撞（雙手橫握粗厚斧柄前推）
  {
    const m = T.light_1;
    const h = m.hits[0] ?? 9;
    const bar = (z: number, y = 1.24): Pick<PoseSpec, 'armR' | 'armL'> =>
      both({ hand: [-0.2, y, z], elbow: [-0.7, -0.8, -0.25], aim: [1, 0.06, 0], face: [0, 0, 1] }, 0.44, [0.7, -0.8, -0.25]);
    const load = pose(S, { hips: -0.14, hipsRot: [2, -8, 0], spine: [2, -4, 0], ...bar(0.14, 1.22) });
    const hit = pose(S, { ...WIDE, hips: -0.16, hipsRot: [12, 0, 0], spine: [14, 0, 0], ...bar(0.6) });
    clips.push({
      name: 'kf:lumberjack/light_1',
      frames: m.total,
      keys: [at(0, S), at(h - 4, load, 'inOut'), at(h, hit, 'strike'), at(h + 4, pose(hit, { ...bar(0.54) }), 'linear'), at(m.total, S, 'inOut')],
    });
  }

  // light_2 斧刃斜劈（右上肩斜劈向左下）
  {
    const m = T.light_2;
    const h = m.hits[0] ?? 11;
    const raised: ArmSpec = { hand: [-0.26, 1.56, 0.02], elbow: [-0.7, -0.2, -0.55], aim: [-0.25, 0.65, -0.72], face: [0.1, 0.72, 0.68] };
    const chop: ArmSpec = { hand: [-0.02, 1.04, 0.52], elbow: [-0.6, -1, 0], aim: [0.45, -0.32, 0.83], face: [0.25, -0.88, -0.4] };
    const follow: ArmSpec = { hand: [0.12, 0.86, 0.36], elbow: [-0.6, -1, 0], aim: [0.58, -0.58, 0.57], face: [0.3, -0.55, -0.78] };
    clips.push({
      name: 'kf:lumberjack/light_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 5, pose(S, { hipsRot: [0, -34, 0], spine: [-4, -18, 0], ...both(raised, GRIP, [0.6, -0.35, -0.4]) }), 'inOut'),
        at(h, pose(S, { ...WIDE, hips: -0.18, hipsRot: [12, 14, 0], spine: [14, 14, 0], ...both(chop, GRIP) }), 'strike'),
        at(h + 6, pose(S, { ...WIDE, hips: -0.2, hipsRot: [14, 24, 0], spine: [14, 20, 0], ...both(follow, GRIP) }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // light_3 迴身橫斬（廣域水平腰斬）
  {
    const m = T.light_3;
    const h = m.hits[0] ?? 13;
    const sweep = pose(S, {
      ...WIDE,
      hips: -0.18,
      hipsRot: [8, 0, 0],
      spine: [8, 0, 0],
      ...both({ hand: [-0.04, 1.14, 0.46], elbow: [-0.6, -0.8, -0.15], aim: xz(14, -0.05), face: xz(104) }, GRIP),
    });
    clips.push({
      name: 'kf:lumberjack/light_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 7, spin(sweep, -100), 'inOut'),
        at(h, spin(sweep, 0), 'strike'),
        at(h + 7, spin(sweep, 110), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // heavy 劈柴重斬（高舉雙刃巨斧過頂 → 全力垂直劈下，斧刃止於地面上緣不穿地）
  {
    const m = T.heavy;
    const h = m.hits[0] ?? 22;
    const over: ArmSpec = { hand: [-0.1, 1.92, -0.12], elbow: [-0.6, 0.3, -0.5], aim: yz(125, 0.04), face: yz(35) };
    const cleave: ArmSpec = { hand: [-0.04, 0.96, 0.52], elbow: [-0.6, -1, 0], aim: yz(-34, 0.04), face: yz(-124) };
    const charge = pose(S, { hips: -0.06, hipsRot: [-8, -4, 0], spine: [-12, 0, 0], look: [-8, 0, 0], ...both(over, GRIP, [0.6, 0.2, -0.5]) });
    const slam = pose(S, { ...WIDE, hips: -0.28, hipsRot: [24, 0, 0], spine: [22, 0, 0], look: [12, 0, 0], ...both(cleave, GRIP, [0.6, -1, 0]) });
    clips.push({
      name: 'kf:lumberjack/heavy',
      frames: m.total,
      keys: [
        at(0, S),
        at(h - 10, charge, 'inOut'),
        at(h - 4, pose(charge, { spine: [-16, 0, 0], ...both({ ...over, hand: [-0.1, 1.96, -0.16] }, GRIP, [0.6, 0.2, -0.5]) }), 'linear'),
        at(h, slam, 'strike'),
        at(h + 9, pose(slam, { hips: -0.3, spine: [24, 0, 0] }), 'linear'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_1 鏈鋸連斬（起手第 2 幀即移開左手握柄避免鏈鋸與斧柄重疊，收招維持鏈鋸垂側）
  {
    const m = T.skill_1;
    const first = m.hits[0] ?? 14;
    const last = m.hits[m.hits.length - 1] ?? 49;
    const sawRest = pose(S, { hips: -0.13, armL: SAW_SIDE_L, armR: AXE_LOW_R });
    const draw = pose(S, {
      hips: -0.16,
      hipsRot: [10, 12, 0],
      spine: [10, 10, 0],
      armL: { hand: [0.3, 1.06, 0.14], elbow: [0.6, -1, -0.25], aim: [0.06, 0.98, 0.16], face: [0.1, -0.16, 0.98] },
      armR: AXE_LOW_R,
    });
    const saw = pose(S, {
      ...WIDE,
      hips: -0.22,
      hipsRot: [14, -12, 0],
      spine: [14, -10, 0],
      armL: SAW_AIM,
      armR: AXE_LOW_R,
    });
    const breakPush = pose(saw, {
      hips: -0.26,
      hipsRot: [20, -22, 0],
      spine: [20, -22, 0],
      armL: { ...SAW_AIM, hand: [-0.04, 1.2, 0.56], face: [-0.25, -0.1, 0.96] },
    });
    clips.push({
      name: 'kf:lumberjack/skill_1',
      frames: m.total,
      keys: [
        at(0, sawRest),
        at(2, draw, 'out'),
        at(first - 5, draw, 'inOut'),
        at(first, saw, 'strike'),
        ...shake(saw, first + 3, last - 3, 3, 0.014, 'armL'),
        at(last, breakPush, 'strike'),
        at(last + 6, pose(breakPush, { hips: -0.24 }), 'linear'),
        at(m.total, sawRest, 'inOut'),
      ],
    });
  }

  // skill_2 巨木震地劈（高舉重劈大地 → 地面震波爆發，斧刃貼近地面不穿模）
  {
    const m = T.skill_2;
    const [h1 = 26, h2 = 30] = m.hits;
    const high: ArmSpec = { hand: [-0.08, 1.96, -0.16], elbow: [-0.6, 0.35, -0.5], aim: yz(135, 0.04), face: yz(45) };
    const ground: ArmSpec = { hand: [-0.04, 0.92, 0.52], elbow: [-0.6, -1, 0], aim: yz(-38, 0.04), face: yz(-128) };
    const charge = pose(S, { hips: -0.04, hipsRot: [-10, 0, 0], spine: [-16, 0, 0], look: [-12, 0, 0], ...both(high, GRIP, [0.6, 0.25, -0.5]) });
    const slam = pose(S, { ...WIDE, hips: -0.3, hipsRot: [28, 0, 0], spine: [24, 0, 0], look: [14, 0, 0], ...both(ground, GRIP, [0.6, -1, 0]) });
    const quake = pose(slam, { hips: -0.32, spine: [28, 0, 0] });
    clips.push({
      name: 'kf:lumberjack/skill_2',
      frames: m.total,
      keys: [
        at(0, S),
        at(Math.round(h1 * 0.5), charge, 'inOut'),
        at(h1 - 4, pose(charge, { spine: [-20, 0, 0] }), 'linear'),
        at(h1, slam, 'strike'),
        at(h2, quake, 'strike'),
        at(h2 + 8, pose(quake, { hips: -0.3 }), 'linear'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // skill_3 護林硬架（0–43 霸體橫斧硬抗 → 44 蓄勢 → 48 廣域反揮巨斧）
  {
    const m = T.skill_3;
    const h = m.hits[0] ?? 48;
    const jump = m.jumpTo ?? h - 4;
    const prep1 = Math.max(4, Math.round(jump * 0.2));
    const prep2 = Math.max(prep1 + 2, jump - 14);
    const shield = both({ hand: [-0.26, 1.24, 0.3], elbow: [-0.7, -0.6, -0.25], aim: [0.98, 0.14, 0.05], face: [0, 0.2, 0.98] }, 0.48, [0.75, -0.65, -0.2]);
    const brace = pose(S, { ...WIDE, hips: -0.24, hipsRot: [16, -6, 0], spine: [20, 6, 0], look: [12, 0, 0], ...shield });
    const coil = pose(brace, { hips: -0.22, hipsRot: [10, -34, 0], spine: [8, -22, 0] });
    const counter = pose(S, {
      ...WIDE,
      hips: -0.18,
      hipsRot: [12, 26, 0],
      spine: [14, 28, 0],
      ...both({ hand: [0.08, 1.16, 0.52], elbow: [-0.55, -0.75, -0.1], aim: xz(32, -0.04), face: xz(122) }, GRIP),
    });
    clips.push({
      name: 'kf:lumberjack/skill_3',
      frames: m.total,
      keys: [
        at(0, S),
        at(prep1, brace, 'out'),
        at(prep2, pose(brace, { hips: -0.26, spine: [22, 6, 0] }), 'inOut'),
        at(jump - 1, brace, 'linear'),
        at(jump, coil, 'linear'),
        at(h, counter, 'strike'),
        at(h + 6, pose(counter, { hipsRot: [12, 34, 0], spine: [14, 34, 0] }), 'out'),
        at(m.total, S, 'inOut'),
      ],
    });
  }

  // ultimate 崩山倒木・滿轉鏈鋸終結（霸體鎖定 → 5 段鏈鋸狂斬 → 雙刃巨斧崩山重劈）
  {
    const m = T.ultimate;
    const hits = m.hits;
    const h0 = hits[0] ?? 14;
    const fin = hits[hits.length - 1] ?? 100;
    const whiff = m.whiffJumpTo ?? 112;

    const sawRest = pose(S, { hips: -0.13, armL: SAW_SIDE_L, armR: AXE_LOW_R });
    const dashLock = pose(S, { ...WIDE, hips: -0.22, hipsRot: [18, -8, 0], spine: [18, -8, 0], armL: SAW_AIM, armR: AXE_LOW_R });
    const sawLeft = pose(dashLock, { hipsRot: [14, -22, 0], spine: [14, -22, 0], armL: { ...SAW_AIM, hand: [-0.04, 1.24, 0.54], face: [-0.35, -0.1, 0.93] } });
    const sawRight = pose(dashLock, { hipsRot: [14, 18, 0], spine: [14, 16, 0], armL: { ...SAW_AIM, hand: [0.22, 1.12, 0.48], face: [0.35, -0.1, 0.93] } });
    const axeOver: ArmSpec = { hand: [-0.08, 1.96, -0.16], elbow: [-0.6, 0.35, -0.5], aim: yz(135, 0.04), face: yz(45) };
    const axeWind = pose(S, {
      hips: -0.04,
      hipsRot: [-12, 0, 0],
      spine: [-18, 0, 0],
      look: [-14, 0, 0],
      armR: axeOver,
      armL: { hand: [0.38, 1.0, -0.06], elbow: [0.65, -0.9, -0.3], aim: [0.15, 0.95, 0.25], face: [0.35, -0.25, 0.9] },
    });
    const axeSlam = pose(S, {
      ...WIDE,
      hips: -0.3,
      hipsRot: [28, 0, 0],
      spine: [24, 0, 0],
      look: [14, 0, 0],
      armR: { hand: [-0.04, 0.94, 0.54], elbow: [-0.6, -1, 0], aim: yz(-36, 0.04), face: yz(-126) },
      armL: { hand: [0.4, 0.95, -0.12], elbow: [0.7, -0.8, -0.4], aim: [0.18, 0.94, 0.26], face: [0.42, -0.22, 0.88] },
    });

    const keys = [
      at(0, sawRest),
      at(2, pose(sawRest, { hips: -0.16, armL: { ...SAW_AIM, hand: [0.3, 1.06, 0.16] } }), 'out'),
      at(h0 - 5, pose(sawRest, { hips: -0.18, armL: { ...SAW_AIM, hand: [0.24, 1.08, 0.22] } }), 'inOut'),
      at(h0, dashLock, 'strike'),
    ];
    const loops = hits.slice(1, -1);
    loops.forEach((frame, i) => {
      const target = i % 2 === 0 ? sawLeft : sawRight;
      keys.push(at(frame - 4, pose(dashLock, { hips: -0.2 }), 'out'));
      keys.push(at(frame, target, 'strike'));
    });
    keys.push(at(fin - 12, axeWind, 'inOut'));
    keys.push(at(fin, axeSlam, 'strike'));
    keys.push(at(Math.min(whiff - 2, fin + 8), pose(axeSlam, { hips: -0.32 }), 'linear'));
    keys.push(at(whiff, pose(sawRest, { hips: -0.16, spine: [12, 0, 0] }), 'inOut'));
    keys.push(at(m.total, sawRest, 'inOut'));

    clips.push({ name: 'kf:lumberjack/ultimate', frames: m.total, keys });
  }

  // victory：雙刃巨斧扛上右肩、左手握拳拍胸
  {
    const shoulder: ArmSpec = { hand: [-0.22, 1.48, 0.18], elbow: [-0.7, -0.75, 0.1], aim: [-0.1, 0.36, -0.92], face: [0, 0.92, 0.36] };
    const proud = pose(S, {
      hips: -0.02,
      hipsRot: [0, -10, 0],
      spine: [-4, 6, 0],
      look: [-6, 0, 0],
      armR: shoulder,
      armL: { hand: [0.16, 1.38, 0.22], elbow: [0.85, -0.6, 0.05], aim: [-0.8, 0.4, 0.4], face: [0, 0.6, 0.8] },
      legL: { foot: [0.18, 0.09, 0.12], yaw: -8 },
      legR: { foot: [-0.2, 0.09, -0.12], yaw: -24 },
    });
    clips.push({
      name: 'kf:lumberjack/victory',
      frames: 90,
      keys: [
        at(0, S),
        at(24, pose(S, { hips: -0.08, armR: shoulder, armL: { hand: [0.26, 1.06, 0.18] } }), 'inOut'),
        at(48, proud, 'settle'),
        at(90, pose(proud, { hips: -0.025 }), 'linear'),
      ],
    });
  }

  return clips;
}
