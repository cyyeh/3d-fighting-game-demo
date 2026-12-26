/**
 * 語意骨骼姿勢求解器：把「模型空間」的姿勢描述（髖部位移／旋轉、脊椎扭轉、頭部注視、
 * 手腕／腳踝 IK 目標、武器朝向、握拳程度）解成 GLB 真實骨骼的本地四元數。
 *
 * 模型空間慣例（與 CHARACTER_SCALE 一致）：+Y 上、面向 +Z、解剖學右側在 -X，單位公尺。
 * 角度一律為「度」，三元組 [pitch, yaw, roll]：
 * - pitch +：上半身前傾／頭部低頭／腳尖朝下（繞 +X）。
 * - yaw +：向角色左側（+X）轉身（俯視逆時針，繞 +Y）。
 * - roll +：向角色右側（-X）側傾（繞 +Z）。
 *
 * 旋轉增量採「靜止對齊」：增量軸以 T-pose 下的模型軸定義，並隨父骨骼一起轉動，
 * 因此髖部轉 30°、脊椎再轉 -30° 會讓胸口回到正面。
 * 手臂與腿使用雙骨 IK（含肘／膝極向量與鉸鏈軸對齊，避免關節扭麻花）。
 */

import * as THREE from 'three';
import type { BoneMap, SemanticBone } from '../types';

export type Vec3 = readonly [number, number, number];

/** 靜止骨架（可在 Node 測試中由 GLB 節點建立，不需 WebGL）。 */
export interface RestSkeleton {
  readonly names: readonly string[];
  readonly parent: Int16Array;
  readonly localPos: Float32Array;
  readonly localQuat: Float32Array;
  readonly localScale: Float32Array;
  /** 頂層骨骼的父節點（Armature）相對模型根的轉換。 */
  readonly basePos: Vec3;
  readonly baseQuat: readonly [number, number, number, number];
  readonly baseScale: number;
}

export interface ArmSpec {
  /** 手腕（hand 骨骼原點）目標位置，模型空間公尺。 */
  hand: Vec3;
  /** 手肘極向量（手肘指向的方向），預設朝下後外。 */
  elbow?: Vec3;
  /** 手部掛載點 +Y（握柄→作用端／拇指方向）在模型空間的朝向。 */
  aim?: Vec3;
  /** 手部掛載點 +Z（打擊面／指節方向）在模型空間的朝向。 */
  face?: Vec3;
  /** 聳肩（+ 上提）度數。 */
  shrug?: number;
  /** 肩胛前伸（+ 往前）度數。 */
  reach?: number;
}

export interface LegSpec {
  /** 腳踝（foot 骨骼原點）目標位置。 */
  foot: Vec3;
  /** 膝蓋極向量，預設朝前略外。 */
  knee?: Vec3;
  /** 腳掌偏航（+ 腳尖朝角色左側）。 */
  yaw?: number;
  /** 腳掌俯仰（+ 腳尖朝下）。 */
  pitch?: number;
}

export interface PoseSpec {
  /**
   * 髖部垂直位移（公尺，負值 = 下蹲）。根位移一律 in-place：pelvis 的水平位置固定在 rest，
   * 重心轉移只靠腳步位置與髖部旋轉表現。
   */
  hips?: number;
  hipsRot?: Vec3;
  /** 胸口相對髖部的總旋轉，平均分配到 spine_01–03。 */
  spine?: Vec3;
  /** 頭部絕對朝向（模型空間）；預設 [0,0,0] = 注視正前方（鎖定對手）。 */
  look?: Vec3;
  armR?: ArmSpec;
  armL?: ArmSpec;
  legR?: LegSpec;
  legL?: LegSpec;
  /** 手指握拳程度 0–1（握持武器約 0.8）。 */
  gripR?: number;
  gripL?: number;
}

/** 求解結果：所有骨骼的本地四元數，與 pelvis 的本地位置。 */
export interface SolvedPose {
  readonly quat: Float32Array;
  readonly pelvisPos: Vec3;
}

const DEG = Math.PI / 180;
const FINGER_PREFIXES = ['index', 'middle', 'ring', 'pinky'] as const;
const FINGER_CURL_DEG = [62, 88, 58] as const;
const THUMB_CURL_DEG = [18, 34, 30] as const;

/** 從已載入的骨骼物件建立靜止骨架（使用骨骼目前的 TRS 作為 rest）。 */
export function restSkeletonFromBones(bones: readonly THREE.Object3D[], modelRoot: THREE.Object3D): RestSkeleton {
  const n = bones.length;
  const names = bones.map((b) => b.name);
  const parent = new Int16Array(n);
  const localPos = new Float32Array(n * 3);
  const localQuat = new Float32Array(n * 4);
  const localScale = new Float32Array(n * 3);
  let top: THREE.Object3D | null = null;
  bones.forEach((b, i) => {
    const pi = b.parent ? bones.indexOf(b.parent) : -1;
    parent[i] = pi;
    if (pi < 0 && !top) top = b;
    b.position.toArray(localPos, i * 3);
    b.quaternion.toArray(localQuat, i * 4);
    b.scale.toArray(localScale, i * 3);
  });
  const basePos = new THREE.Vector3();
  const baseQuat = new THREE.Quaternion();
  const baseScale = new THREE.Vector3(1, 1, 1);
  const topBone = top as THREE.Object3D | null;
  if (topBone?.parent) {
    modelRoot.updateMatrixWorld(true);
    const m = new THREE.Matrix4().copy(modelRoot.matrixWorld).invert().multiply(topBone.parent.matrixWorld);
    m.decompose(basePos, baseQuat, baseScale);
  }
  return {
    names,
    parent,
    localPos,
    localQuat,
    localScale,
    basePos: [basePos.x, basePos.y, basePos.z],
    baseQuat: [baseQuat.x, baseQuat.y, baseQuat.z, baseQuat.w],
    baseScale: baseScale.x,
  };
}

/** 依 parent 索引做正向運動學（只取旋轉、位置與均勻縮放）。 */
export class SkeletonFK {
  readonly n: number;
  readonly worldPos: Float32Array;
  readonly worldQuat: Float32Array;
  readonly worldScale: Float32Array;
  private readonly q = new THREE.Quaternion();
  private readonly p = new THREE.Vector3();
  private readonly pq = new THREE.Quaternion();

  constructor(readonly rest: RestSkeleton) {
    this.n = rest.names.length;
    this.worldPos = new Float32Array(this.n * 3);
    this.worldQuat = new Float32Array(this.n * 4);
    this.worldScale = new Float32Array(this.n);
  }

  /** 以給定本地四元數與 pelvis 位置覆寫（其餘用 rest）計算單一骨骼世界轉換（父骨骼須先算好）。 */
  computeBone(i: number, localQuat: Float32Array, localPosOverride?: { index: number; pos: Vec3 }): void {
    const r = this.rest;
    const pi = r.parent[i] ?? -1;
    if (localPosOverride && localPosOverride.index === i) {
      this.p.set(localPosOverride.pos[0], localPosOverride.pos[1], localPosOverride.pos[2]);
    } else {
      this.p.fromArray(r.localPos, i * 3);
    }
    let parentScale: number;
    if (pi < 0) {
      this.pq.fromArray(r.baseQuat as unknown as number[]);
      parentScale = r.baseScale;
      this.p.multiplyScalar(parentScale).applyQuaternion(this.pq);
      this.p.x += r.basePos[0];
      this.p.y += r.basePos[1];
      this.p.z += r.basePos[2];
    } else {
      this.pq.fromArray(this.worldQuat, pi * 4);
      parentScale = this.worldScale[pi] ?? 1;
      this.p.multiplyScalar(parentScale).applyQuaternion(this.pq);
      this.p.x += this.worldPos[pi * 3] ?? 0;
      this.p.y += this.worldPos[pi * 3 + 1] ?? 0;
      this.p.z += this.worldPos[pi * 3 + 2] ?? 0;
    }
    this.p.toArray(this.worldPos, i * 3);
    this.q.fromArray(localQuat, i * 4);
    this.q.premultiply(this.pq);
    this.q.toArray(this.worldQuat, i * 4);
    this.worldScale[i] = parentScale * (r.localScale[i * 3] ?? 1);
  }

  computeAll(localQuat: Float32Array, localPosOverride?: { index: number; pos: Vec3 }): void {
    for (let i = 0; i < this.n; i++) this.computeBone(i, localQuat, localPosOverride);
  }
}

function eulerQuat(deg: Vec3 | undefined, out: THREE.Quaternion): THREE.Quaternion {
  if (!deg) return out.identity();
  return out.setFromEuler(new THREE.Euler(deg[0] * DEG, deg[1] * DEG, deg[2] * DEG, 'YXZ'));
}

function basisQuat(a: THREE.Vector3, h: THREE.Vector3, out: THREE.Quaternion): THREE.Quaternion {
  // 正交基底 [a, h', a×h'] → 旋轉
  const x = a.clone().normalize();
  const y = h.clone().addScaledVector(x, -h.dot(x)).normalize();
  const z = new THREE.Vector3().crossVectors(x, y);
  const m = new THREE.Matrix4().makeBasis(x, y, z);
  return out.setFromRotationMatrix(m);
}

/** 求出把 (a0,h0) 對齊到 (a1,h1) 的世界旋轉。 */
function alignFrames(
  a0: THREE.Vector3,
  h0: THREE.Vector3,
  a1: THREE.Vector3,
  h1: THREE.Vector3,
  out: THREE.Quaternion,
): THREE.Quaternion {
  const q0 = basisQuat(a0, h0, new THREE.Quaternion());
  const q1 = basisQuat(a1, h1, new THREE.Quaternion());
  return out.copy(q1).multiply(q0.invert());
}

interface LimbInfo {
  readonly upper: number;
  readonly lower: number;
  readonly end: number;
  readonly len1: number;
  readonly len2: number;
  /** rest 世界骨骼方向與鉸鏈軸。 */
  readonly a0: THREE.Vector3;
  readonly b0: THREE.Vector3;
  readonly h0: THREE.Vector3;
}

export interface SocketFrame {
  /** 掛載點相對 hand 骨骼的本地旋轉（XYZ Euler，弧度）。 */
  readonly rotation: Vec3;
}

/**
 * 姿勢求解器（每個 rest 骨架一個實例；可重複呼叫 solve）。
 */
export class PoseSolver {
  readonly rest: RestSkeleton;
  readonly index: Readonly<Record<SemanticBone, number>>;
  /** 模型尺寸比例（以男性 UBC 髖高 0.949m 為 1），姿勢中的位置值會乘上此比例。 */
  readonly k: number;
  private readonly fkRest: SkeletonFK;
  private readonly fk: SkeletonFK;
  private readonly restWorldQuat: THREE.Quaternion[];
  private readonly arms: { r: LimbInfo; l: LimbInfo };
  private readonly legs: { r: LimbInfo; l: LimbInfo };
  private readonly fingers: { r: number[][]; l: number[][]; thumbR: number[]; thumbL: number[] };
  private readonly socketInv: { r: THREE.Quaternion; l: THREE.Quaternion };
  private readonly nameIndex: Map<string, number>;

  constructor(rest: RestSkeleton, bones: BoneMap, handSockets: { r: SocketFrame; l: SocketFrame }) {
    this.rest = rest;
    this.nameIndex = new Map(rest.names.map((nm, i) => [nm, i]));
    const idx = {} as Record<SemanticBone, number>;
    for (const key of Object.keys(bones) as SemanticBone[]) {
      const i = this.nameIndex.get(bones[key]);
      if (i === undefined) throw new Error(`PoseSolver: bone "${bones[key]}" (${key}) missing in skeleton`);
      idx[key] = i;
    }
    this.index = idx;
    this.fkRest = new SkeletonFK(rest);
    this.fkRest.computeAll(rest.localQuat);
    this.fk = new SkeletonFK(rest);
    this.restWorldQuat = [];
    for (let i = 0; i < rest.names.length; i++) {
      this.restWorldQuat.push(new THREE.Quaternion().fromArray(this.fkRest.worldQuat, i * 4));
    }
    const pelvisY = this.fkRest.worldPos[idx.pelvis * 3 + 1] ?? 0.949;
    this.k = pelvisY / 0.949;

    const limb = (u: number, l: number, e: number, flex: THREE.Vector3): LimbInfo => {
      const pu = this.restPos(u);
      const pl = this.restPos(l);
      const pe = this.restPos(e);
      const a0 = pl.clone().sub(pu).normalize();
      const b0 = pe.clone().sub(pl).normalize();
      const h0 = new THREE.Vector3().crossVectors(a0, flex).normalize();
      return { upper: u, lower: l, end: e, len1: pl.distanceTo(pu), len2: pe.distanceTo(pl), a0, b0, h0 };
    };
    const fwd = new THREE.Vector3(0, 0, 1);
    const back = new THREE.Vector3(0, 0, -1);
    this.arms = {
      r: limb(idx.upperarm_r, idx.lowerarm_r, idx.hand_r, fwd),
      l: limb(idx.upperarm_l, idx.lowerarm_l, idx.hand_l, fwd),
    };
    this.legs = {
      r: limb(idx.thigh_r, idx.calf_r, idx.foot_r, back),
      l: limb(idx.thigh_l, idx.calf_l, idx.foot_l, back),
    };
    const fingerChain = (prefix: string, side: 'r' | 'l'): number[] =>
      [1, 2, 3]
        .map((j) => this.nameIndex.get(`${prefix}_0${j}_${side}`))
        .filter((v): v is number => v !== undefined);
    this.fingers = {
      r: FINGER_PREFIXES.map((p) => fingerChain(p, 'r')),
      l: FINGER_PREFIXES.map((p) => fingerChain(p, 'l')),
      thumbR: fingerChain('thumb', 'r'),
      thumbL: fingerChain('thumb', 'l'),
    };
    const sockQ = (f: SocketFrame): THREE.Quaternion =>
      new THREE.Quaternion().setFromEuler(new THREE.Euler(f.rotation[0], f.rotation[1], f.rotation[2], 'XYZ')).invert();
    this.socketInv = { r: sockQ(handSockets.r), l: sockQ(handSockets.l) };
  }

  boneIndex(name: string): number | undefined {
    return this.nameIndex.get(name);
  }

  restPos(i: number): THREE.Vector3 {
    return new THREE.Vector3().fromArray(this.fkRest.worldPos, i * 3);
  }

  /** rest 世界位置（模型空間），供姿勢設計參考。 */
  restWorldPosition(semantic: SemanticBone): Vec3 {
    const v = this.restPos(this.index[semantic]);
    return [v.x, v.y, v.z];
  }

  private worldPos(i: number): THREE.Vector3 {
    return new THREE.Vector3().fromArray(this.fk.worldPos, i * 3);
  }

  private worldQuat(i: number): THREE.Quaternion {
    return new THREE.Quaternion().fromArray(this.fk.worldQuat, i * 4);
  }

  /** 以靜止對齊增量設定本地旋轉：local = L_rest · (W_rest⁻¹ · D · W_rest)。 */
  private setRestAligned(out: Float32Array, i: number, d: THREE.Quaternion): void {
    const w = this.restWorldQuat[i] as THREE.Quaternion;
    const local = new THREE.Quaternion().fromArray(this.rest.localQuat, i * 4);
    const delta = w.clone().invert().multiply(d).multiply(w);
    local.multiply(delta).toArray(out, i * 4);
  }

  /** 設定骨骼世界旋轉（父骨骼世界旋轉須已計算）。 */
  private setWorld(out: Float32Array, i: number, world: THREE.Quaternion): void {
    const pi = this.rest.parent[i] ?? -1;
    const parentWorld =
      pi < 0
        ? new THREE.Quaternion().fromArray(this.rest.baseQuat as unknown as number[])
        : this.worldQuat(pi);
    parentWorld.invert().multiply(world).toArray(out, i * 4);
  }

  private solveLimb(
    out: Float32Array,
    limb: LimbInfo,
    target: THREE.Vector3,
    pole: THREE.Vector3,
  ): { rUpper: THREE.Quaternion; rLower: THREE.Quaternion } {
    this.fk.computeBone(limb.upper, out);
    const s = this.worldPos(limb.upper);
    const toT = target.clone().sub(s);
    const maxReach = (limb.len1 + limb.len2) * 0.999;
    const minReach = Math.abs(limb.len1 - limb.len2) + 1e-3;
    let d = toT.length();
    if (d < 1e-5) toT.set(0, -1, 0);
    d = THREE.MathUtils.clamp(d, minReach, maxReach);
    const u = toT.normalize();
    const p = pole.clone().addScaledVector(u, -pole.dot(u));
    if (p.lengthSq() < 1e-8) {
      p.set(0, 0, -1).addScaledVector(u, -u.z);
      if (p.lengthSq() < 1e-8) p.set(1, 0, 0);
    }
    p.normalize();
    const a = (limb.len1 * limb.len1 - limb.len2 * limb.len2 + d * d) / (2 * d);
    const b = Math.sqrt(Math.max(0, limb.len1 * limb.len1 - a * a));
    const elbow = s.clone().addScaledVector(u, a).addScaledVector(p, b);
    const end = s.clone().addScaledVector(u, d);
    const a1 = elbow.clone().sub(s).normalize();
    const b1 = end.clone().sub(elbow).normalize();
    const h1 = new THREE.Vector3().crossVectors(p, u).normalize();
    const rUpper = alignFrames(limb.a0, limb.h0, a1, h1, new THREE.Quaternion());
    const rLower = alignFrames(limb.b0, limb.h0, b1, h1, new THREE.Quaternion());
    const upperWorld = rUpper.clone().multiply(this.restWorldQuat[limb.upper] as THREE.Quaternion);
    this.setWorld(out, limb.upper, upperWorld);
    this.fk.computeBone(limb.upper, out);
    const lowerWorld = rLower.clone().multiply(this.restWorldQuat[limb.lower] as THREE.Quaternion);
    this.setWorld(out, limb.lower, lowerWorld);
    this.fk.computeBone(limb.lower, out);
    return { rUpper, rLower };
  }

  private v(x: Vec3, scale = this.k): THREE.Vector3 {
    return new THREE.Vector3(x[0] * scale, x[1] * scale, x[2] * scale);
  }

  solve(spec: PoseSpec): SolvedPose {
    const r = this.rest;
    const ix = this.index;
    const out = new Float32Array(r.localQuat);
    const tmpQ = new THREE.Quaternion();

    // 1) 髖部（位置 + 旋轉）
    const pelvisLocal = new THREE.Vector3().fromArray(r.localPos, ix.pelvis * 3);
    if (spec.hips) {
      const off = new THREE.Vector3(0, spec.hips * this.k, 0);
      const pi = r.parent[ix.pelvis] ?? -1;
      const parentQ =
        pi < 0 ? new THREE.Quaternion().fromArray(r.baseQuat as unknown as number[]) : this.restWorldQuat[pi] as THREE.Quaternion;
      const parentScale = pi < 0 ? r.baseScale : (this.fkRest.worldScale[pi] ?? 1);
      off.applyQuaternion(parentQ.clone().invert()).multiplyScalar(1 / parentScale);
      pelvisLocal.add(off);
    }
    const pelvisPos: Vec3 = [pelvisLocal.x, pelvisLocal.y, pelvisLocal.z];
    const posOverride = { index: ix.pelvis, pos: pelvisPos };
    // 先算 pelvis 的祖先（root → Armature 之下）
    const ancestors: number[] = [];
    for (let a = r.parent[ix.pelvis] ?? -1; a >= 0; a = r.parent[a] ?? -1) ancestors.unshift(a);
    for (const a of ancestors) this.fk.computeBone(a, out);
    this.setRestAligned(out, ix.pelvis, eulerQuat(spec.hipsRot, tmpQ));
    this.fk.computeBone(ix.pelvis, out, posOverride);

    // 2) 脊椎
    const spineBones = [ix.spine_01, ix.spine_02, ix.spine_03];
    const sp = spec.spine ?? [0, 0, 0];
    for (const b of spineBones) {
      this.setRestAligned(out, b, eulerQuat([sp[0] / 3, sp[1] / 3, sp[2] / 3], tmpQ));
      this.fk.computeBone(b, out, posOverride);
    }

    // 3) 頸部與頭部（絕對注視）
    this.fk.computeBone(ix.neck, out);
    this.fk.computeBone(ix.head, out);
    const desiredHead = eulerQuat(spec.look, new THREE.Quaternion()).multiply(this.restWorldQuat[ix.head] as THREE.Quaternion);
    const curHead = this.worldQuat(ix.head);
    const corr = desiredHead.clone().multiply(curHead.invert());
    const half = new THREE.Quaternion().slerp(corr, 0.5);
    this.setWorld(out, ix.neck, half.multiply(this.worldQuat(ix.neck)));
    this.fk.computeBone(ix.neck, out);
    this.setWorld(out, ix.head, desiredHead);
    this.fk.computeBone(ix.head, out);

    // 4) 手臂
    const solveArm = (side: 'r' | 'l', arm: ArmSpec | undefined): void => {
      const sign = side === 'r' ? -1 : 1;
      const clav = side === 'r' ? ix.clavicle_r : ix.clavicle_l;
      const hand = side === 'r' ? ix.hand_r : ix.hand_l;
      const shrug = (arm?.shrug ?? 0) * DEG;
      const reach = (arm?.reach ?? 0) * DEG;
      const clavQ = new THREE.Quaternion()
        .setFromAxisAngle(new THREE.Vector3(0, 1, 0), -sign * reach)
        .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), sign * shrug));
      this.setRestAligned(out, clav, clavQ);
      this.fk.computeBone(clav, out);
      if (!arm) {
        // 未指定：手臂自然下垂於身側
        const s = this.worldPos(side === 'r' ? ix.upperarm_r : ix.upperarm_l);
        arm = { hand: [s.x / this.k + sign * 0.06, s.y / this.k - 0.5, s.z / this.k - 0.02] };
      }
      const limb = this.arms[side];
      const pole = arm.elbow ? this.v(arm.elbow, 1) : new THREE.Vector3(sign * 0.35, -1, -0.45);
      const { rLower } = this.solveLimb(out, limb, this.v(arm.hand), pole);
      let handWorld: THREE.Quaternion;
      if (arm.aim) {
        const aim = this.v(arm.aim, 1).normalize();
        const face = arm.face ? this.v(arm.face, 1) : new THREE.Vector3(0, 0, 1);
        face.addScaledVector(aim, -face.dot(aim));
        if (face.lengthSq() < 1e-6) face.set(0, 1, 0).addScaledVector(aim, -aim.y);
        face.normalize();
        const xAxis = new THREE.Vector3().crossVectors(aim, face);
        const sockWorld = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, aim, face));
        handWorld = sockWorld.multiply(this.socketInv[side]);
      } else {
        handWorld = rLower.clone().multiply(this.restWorldQuat[hand] as THREE.Quaternion);
      }
      this.setWorld(out, hand, handWorld);
      this.fk.computeBone(hand, out);
      // 手指
      const grip = THREE.MathUtils.clamp((side === 'r' ? spec.gripR : spec.gripL) ?? 0.35, 0, 1);
      const chains = side === 'r' ? this.fingers.r : this.fingers.l;
      for (const chain of chains) {
        chain.forEach((bi, j) => {
          const ang = (FINGER_CURL_DEG[j] ?? 60) * DEG * grip;
          this.setRestAligned(out, bi, tmpQ.setFromAxisAngle(new THREE.Vector3(0, 0, -sign), ang));
        });
      }
      const thumb = side === 'r' ? this.fingers.thumbR : this.fingers.thumbL;
      thumb.forEach((bi, j) => {
        const ang = (THUMB_CURL_DEG[j] ?? 30) * DEG * grip;
        this.setRestAligned(out, bi, tmpQ.setFromAxisAngle(new THREE.Vector3(1, 0, 0), ang));
      });
    };
    solveArm('r', spec.armR);
    solveArm('l', spec.armL);

    // 5) 腿
    const solveLeg = (side: 'r' | 'l', leg: LegSpec | undefined): void => {
      const sign = side === 'r' ? -1 : 1;
      const limb = this.legs[side];
      const foot = side === 'r' ? ix.foot_r : ix.foot_l;
      const restFoot = this.restPos(foot);
      const target = leg ? this.v(leg.foot) : restFoot.clone();
      const pole = leg?.knee ? this.v(leg.knee, 1) : new THREE.Vector3(sign * 0.15, 0, 1);
      this.solveLimb(out, limb, target, pole);
      const footQ = new THREE.Quaternion().setFromEuler(
        new THREE.Euler((leg?.pitch ?? 0) * DEG, (leg?.yaw ?? 0) * DEG, 0, 'YXZ'),
      );
      this.setWorld(out, foot, footQ.multiply(this.restWorldQuat[foot] as THREE.Quaternion));
    };
    solveLeg('r', spec.legR);
    solveLeg('l', spec.legL);

    return { quat: out, pelvisPos };
  }

  /** 以求解後的本地姿勢計算骨骼世界位置（測試與預覽用）。 */
  worldPositionOf(pose: SolvedPose, boneName: string): Vec3 {
    const i = this.nameIndex.get(boneName);
    if (i === undefined) throw new Error(`unknown bone ${boneName}`);
    const fk = new SkeletonFK(this.rest);
    fk.computeAll(pose.quat, { index: this.index.pelvis, pos: pose.pelvisPos });
    return [fk.worldPos[i * 3] ?? 0, fk.worldPos[i * 3 + 1] ?? 0, fk.worldPos[i * 3 + 2] ?? 0];
  }
}
