/**
 * 姿勢 DSL 共用工具與四職業共用片段（衝刺四向、跳躍、防禦、破防、起身、落敗）。
 *
 * 座標（男性 UBC 原生尺寸；女性由 PoseSolver.k 自動縮放）：
 * - 站姿肩關節約 y 1.46、z -0.07；左右肩 x ±0.21；髖關節 y 0.97、x ±0.11；腳踝 y 0.09。
 * - 手臂上臂 + 前臂 ≈ 0.50m、大腿 + 小腿 ≈ 0.89m。
 * - 右手 = -X 側。armR.aim / face = 右手道具 +Y（握柄→作用端）/ +Z（打擊面）的模型空間方向。
 */

import type { ClipSpec, Ease, KeyPose } from './bake';
import type { ArmSpec, LegSpec, PoseSpec, Vec3 } from './poseSolver';

export type { ClipSpec, KeyPose } from './bake';
export type { ArmSpec, LegSpec, PoseSpec, Vec3 } from './poseSolver';

/** 每位職業的姿勢風格（站姿、防禦姿勢、握拳程度）。 */
export interface FighterStyle {
  readonly stance: PoseSpec;
  readonly guard: PoseSpec;
  readonly gripR: number;
  readonly gripL: number;
}

/** 合併姿勢：手腳物件做淺層合併，其餘欄位覆寫。 */
export function pose(base: PoseSpec, patch: PoseSpec = {}): PoseSpec {
  const limb = <T extends object>(a: T | undefined, b: T | undefined): T | undefined =>
    a && b ? { ...a, ...b } : (b ?? a);
  return {
    ...base,
    ...patch,
    armR: limb<ArmSpec>(base.armR, patch.armR),
    armL: limb<ArmSpec>(base.armL, patch.armL),
    legR: limb<LegSpec>(base.legR, patch.legR),
    legL: limb<LegSpec>(base.legL, patch.legL),
  };
}

export function at(f: number, p: PoseSpec | KeyPose['pose'], ease?: Ease): KeyPose {
  return ease ? { f, pose: p, ease } : { f, pose: p };
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function scale(a: Vec3, s: number): Vec3 {
  return [a[0] * s, a[1] * s, a[2] * s];
}

export function norm(a: Vec3): Vec3 {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/** YZ 平面內的方向（度）：0 = 正前 +Z、90 = 正上、180 = 正後、-90 = 正下。 */
export function yz(deg: number, x = 0): Vec3 {
  const r = (deg * Math.PI) / 180;
  return norm([x, Math.sin(r), Math.cos(r)]);
}

/** XZ 平面內的水平方向（度）：0 = 正前 +Z、90 = 角色左 +X、-90 = 角色右 -X。 */
export function xz(deg: number, y = 0): Vec3 {
  const r = (deg * Math.PI) / 180;
  return norm([Math.sin(r), y, Math.cos(r)]);
}

/** 雙手持握：左手沿右手道具軸 `aim` 往作用端方向 `dist` 公尺處握住同一根柄。 */
export function twoHand(armR: ArmSpec, dist: number, elbowL: Vec3 = [0.6, -1, -0.2]): ArmSpec {
  const aim = norm(armR.aim ?? [0, 1, 0]);
  return {
    hand: add(armR.hand, scale(aim, dist)),
    aim: armR.aim ?? [0, 1, 0],
    face: armR.face ?? [0, 0, 1],
    elbow: elbowL,
  };
}

/** 右手姿勢 + 自動雙手持握（左手在柄上 dist 公尺處）。 */
export function both(armR: ArmSpec, dist: number, elbowL?: Vec3): Pick<PoseSpec, 'armR' | 'armL'> {
  return { armR, armL: twoHand(armR, dist, elbowL) };
}

function rotY(v: Vec3, deg: number): Vec3 {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [v[0] * c + v[2] * s, v[1], -v[0] * s + v[2] * c];
}

/** 把整個姿勢繞垂直軸旋轉（迴旋招式用）：手腳目標、方向向量、髖部與頭部偏航一起轉。 */
export function spin(p: PoseSpec, deg: number): PoseSpec {
  const arm = (a: ArmSpec | undefined): ArmSpec | undefined =>
    a && {
      ...a,
      hand: rotY(a.hand, deg),
      elbow: a.elbow && rotY(a.elbow, deg),
      aim: a.aim && rotY(a.aim, deg),
      face: a.face && rotY(a.face, deg),
    };
  const leg = (l: LegSpec | undefined): LegSpec | undefined =>
    l && { ...l, foot: rotY(l.foot, deg), knee: l.knee && rotY(l.knee, deg), yaw: (l.yaw ?? 0) + deg };
  const hr = p.hipsRot ?? [0, 0, 0];
  const lk = p.look ?? [0, 0, 0];
  return {
    ...p,
    hipsRot: [hr[0], hr[1] + deg, hr[2]],
    look: [lk[0], lk[1] + deg, lk[2]],
    armR: arm(p.armR),
    armL: arm(p.armL),
    legR: leg(p.legR),
    legL: leg(p.legL),
  };
}

/** 呼吸／彈跳循環（loop 片段的關鍵幀）。 */
export function breathe(base: PoseSpec, frames: number, depth = 0.012, chest = 2): KeyPose[] {
  const down = pose(base, { hips: (base.hips ?? 0) - depth, spine: add(base.spine ?? [0, 0, 0], [chest, 0, 0]) });
  return [at(0, base), at(Math.round(frames / 2), down, 'inOut')];
}

/** 震動關鍵幀（持續動作的手部抖動，例如電鑽、水柱後座力、電擊放電）。 */
export function shake(
  base: PoseSpec,
  from: number,
  to: number,
  every: number,
  amp: number,
  side: 'armL' | 'armR' | 'both' = 'armL',
): KeyPose[] {
  const keys: KeyPose[] = [];
  const sides: readonly ('armL' | 'armR')[] = side === 'both' ? ['armL', 'armR'] : [side];
  let sign = 1;
  for (let f = from; f <= to; f += every) {
    const patch: PoseSpec = {};
    for (const s of sides) {
      const arm = base[s];
      if (arm) patch[s] = { ...arm, hand: add(arm.hand, [0, amp * sign * 0.6, -amp * sign]) };
    }
    keys.push(at(f, pose(base, { ...patch, spine: add(base.spine ?? [0, 0, 0], [-1.5 * sign, 0, 0]) }), 'linear'));
    sign = -sign;
  }
  return keys;
}

// ---------------------------------------------------------------------------
// 共用片段
// ---------------------------------------------------------------------------

/** 防禦循環。 */
export function guardClip(style: FighterStyle, name: string): ClipSpec {
  return { name, frames: 72, loop: true, keys: breathe(style.guard, 72, 0.008, 1.5) };
}

/** 衝刺四向（18 幀，normalized 驅動；手持武器跟隨站姿收在身前）。 */
export function dashClips(style: FighterStyle): ClipSpec[] {
  const s = style.stance;
  const tuck = (a: ArmSpec | undefined, d: Vec3): ArmSpec | undefined => a && { ...a, hand: add(a.hand, d) };
  const forwardLow = pose(s, {
    hips: -0.17,
    hipsRot: [20, 0, 0],
    spine: [14, 0, 0],
    look: [-12, 0, 0],
    armR: tuck(s.armR, [-0.04, -0.06, -0.1]),
    armL: tuck(s.armL, [0.04, -0.06, -0.1]),
    legL: { foot: [0.14, 0.09, 0.4], yaw: 0 },
    legR: { foot: [-0.14, 0.3, -0.42], yaw: 0, pitch: 45 },
  });
  const forwardGlide = pose(forwardLow, {
    legL: { foot: [0.14, 0.18, 0.28], yaw: 0, pitch: 10 },
    legR: { foot: [-0.14, 0.22, -0.3], yaw: 0, pitch: 30 },
  });
  const backHop = pose(s, {
    hips: -0.04,
    hipsRot: [-10, 0, 0],
    spine: [-8, 0, 0],
    look: [6, 0, 0],
    legL: { foot: [0.15, 0.24, 0.2], pitch: 25 },
    legR: { foot: [-0.18, 0.18, -0.18], pitch: 20 },
  });
  const backLand = pose(s, { hips: -0.17, hipsRot: [10, 0, 0], spine: [12, 0, 0] });
  const side = (dir: 1 | -1): PoseSpec =>
    pose(s, {
      hips: -0.08,
      hipsRot: [6, 0, -dir * 12],
      spine: [6, 0, dir * 9],
      legL: { foot: [0.2 + dir * 0.12, dir > 0 ? 0.12 : 0.26, 0.06], pitch: dir > 0 ? 0 : 25 },
      legR: { foot: [-0.2 + dir * 0.12, dir > 0 ? 0.26 : 0.12, -0.1], pitch: dir > 0 ? 25 : 0 },
    });
  const sideLand = (dir: 1 | -1): PoseSpec => pose(s, { hips: -0.15, hipsRot: [8, 0, dir * 6], spine: [10, 0, -dir * 4] });
  return [
    {
      name: 'kf:common/dash_forward',
      frames: 18,
      keys: [at(0, s), at(3, forwardLow, 'out'), at(12, forwardGlide, 'linear'), at(18, pose(s, { hips: -0.1 }), 'inOut')],
    },
    {
      name: 'kf:common/dash_back',
      frames: 18,
      keys: [at(0, s), at(4, backHop, 'out'), at(13, backLand, 'in'), at(18, s, 'out')],
    },
    {
      name: 'kf:common/dash_left',
      frames: 18,
      keys: [at(0, s), at(4, side(1), 'out'), at(13, sideLand(1), 'in'), at(18, s, 'out')],
    },
    {
      name: 'kf:common/dash_right',
      frames: 18,
      keys: [at(0, s), at(4, side(-1), 'out'), at(13, sideLand(-1), 'in'), at(18, s, 'out')],
    },
  ];
}

/** 跳躍（起跳 → 收腿 → 頂點 → 伸腿準備落地），normalized 驅動。 */
export function jumpClip(style: FighterStyle): ClipSpec {
  const s = style.stance;
  const crouch = pose(s, { hips: -0.2, hipsRot: [14, 0, 0], spine: [10, 0, 0] });
  const extend = pose(s, {
    hips: 0.0,
    hipsRot: [-4, 0, 0],
    spine: [-4, 0, 0],
    look: [-6, 0, 0],
    legL: { foot: [0.12, 0.06, 0.08], pitch: 45, yaw: 0 },
    legR: { foot: [-0.12, 0.06, -0.06], pitch: 45, yaw: 0 },
  });
  const tuck = pose(s, {
    hips: 0.02,
    hipsRot: [8, 0, 0],
    spine: [8, 0, 0],
    legL: { foot: [0.14, 0.46, 0.22], pitch: 20, knee: [0.1, 0.3, 1], yaw: 0 },
    legR: { foot: [-0.14, 0.4, -0.02], pitch: 30, knee: [-0.1, 0.2, 1], yaw: 0 },
  });
  const descend = pose(s, {
    hips: 0.0,
    hipsRot: [4, 0, 0],
    spine: [4, 0, 0],
    legL: { foot: [0.14, 0.16, 0.14], pitch: 15 },
    legR: { foot: [-0.15, 0.14, -0.12], pitch: 15 },
  });
  return {
    name: 'kf:common/jump',
    frames: 48,
    keys: [at(0, crouch), at(5, extend, 'out'), at(16, tuck, 'out'), at(30, tuck, 'linear'), at(44, descend, 'inOut'), at(48, descend, 'linear')],
  };
}

/** 破防（50 幀）：雙臂被震開 → 踉蹌暈眩 → 勉強回神。 */
export function guardBreakClip(style: FighterStyle, name: string): ClipSpec {
  const s = style.stance;
  const flung = pose(s, {
    hips: -0.02,
    hipsRot: [-12, 0, 0],
    spine: [-16, 0, 0],
    look: [-22, 0, 0],
    armR: { hand: [-0.55, 1.5, -0.12], elbow: [-0.3, -0.2, -1], aim: [-0.3, 0.8, -0.5] },
    armL: { hand: [0.55, 1.5, -0.12], elbow: [0.3, -0.2, -1], aim: [0.3, 0.8, -0.5] },
    legL: { foot: [0.17, 0.09, 0.12], yaw: -5 },
    legR: { foot: [-0.2, 0.09, -0.32], yaw: -35 },
  });
  const daze1 = pose(s, {
    hips: -0.16,
    hipsRot: [14, 8, 8],
    spine: [22, 0, 10],
    look: [24, 10, 12],
    armR: { hand: [-0.3, 0.85, 0.1], elbow: [-0.3, -1, -0.2], aim: [0, -0.6, 0.8] },
    armL: { hand: [0.32, 0.88, 0.12], elbow: [0.3, -1, -0.2], aim: [0, -0.6, 0.8] },
  });
  const daze2 = pose(daze1, { hipsRot: [12, -8, -8], spine: [20, 0, -10], look: [20, -10, -12] });
  return {
    name,
    frames: 50,
    keys: [at(0, style.guard), at(6, flung, 'settle'), at(20, daze1, 'inOut'), at(34, daze2, 'inOut'), at(50, pose(s, { hips: -0.1 }), 'inOut')],
  };
}

/** 起身（24 幀）：由 knockdown 躺地姿勢（取樣 Death01 結尾）撐起 → 半蹲 → 站姿。 */
export function wakeupClip(style: FighterStyle, name: string): ClipSpec {
  const s = style.stance;
  const sitUp = pose(s, {
    hips: -0.62,
    hipsRot: [-30, 0, 0],
    spine: [55, 0, 0],
    look: [10, 0, 0],
    armR: { hand: [-0.34, 0.32, -0.25], elbow: [-0.4, 0.2, -1] },
    armL: { hand: [0.34, 0.32, -0.25], elbow: [0.4, 0.2, -1] },
    legL: { foot: [0.18, 0.09, 0.42], knee: [0.3, 1, 0.6] },
    legR: { foot: [-0.18, 0.09, 0.3], knee: [-0.3, 1, 0.6] },
  });
  const crouch = pose(s, {
    hips: -0.36,
    hipsRot: [24, 0, 0],
    spine: [18, 0, 0],
    legL: { foot: [0.18, 0.09, 0.2] },
    legR: { foot: [-0.2, 0.09, -0.16] },
  });
  return {
    name,
    frames: 24,
    keys: [at(0, { sample: 'Death01', at: 1 }), at(8, sitUp, 'out'), at(16, crouch, 'inOut'), at(24, s, 'settle')],
  };
}

/** 落敗（90 幀，結束停在最後姿勢）：踉蹌後跪地垂首。 */
export function defeatClip(style: FighterStyle, name: string): ClipSpec {
  const s = style.stance;
  const stagger = pose(s, {
    hips: -0.06,
    hipsRot: [-8, 6, 0],
    spine: [-10, 0, 0],
    look: [-12, 8, 0],
    legL: { foot: [0.16, 0.09, 0.05] },
    legR: { foot: [-0.2, 0.09, -0.3] },
  });
  const kneel = pose(s, {
    hips: -0.5,
    hipsRot: [0, 0, 0],
    spine: [20, 0, 0],
    look: [30, 0, 0],
    armR: { hand: [-0.3, 0.55, 0.2], elbow: [-0.3, -1, -0.3], aim: [0, -0.3, 1] },
    armL: { hand: [0.3, 0.55, 0.22], elbow: [0.3, -1, -0.3], aim: [0, -0.3, 1] },
    legL: { foot: [0.16, 0.09, 0.26], knee: [0.2, 0, 1], yaw: 0 },
    legR: { foot: [-0.16, 0.12, -0.42], knee: [-0.1, -0.6, 1], pitch: 60, yaw: 0 },
  });
  const slump = pose(kneel, {
    hips: -0.56,
    spine: [36, 0, 0],
    look: [50, 0, 0],
    armR: { hand: [-0.28, 0.42, 0.3], elbow: [-0.3, -1, -0.2] },
    armL: { hand: [0.28, 0.42, 0.32], elbow: [0.3, -1, -0.2] },
  });
  return {
    name,
    frames: 90,
    keys: [at(0, s), at(18, stagger, 'out'), at(46, kneel, 'in'), at(70, slump, 'settle'), at(90, slump, 'linear')],
  };
}
