/**
 * 關鍵幀片段烘焙：把以 60 Hz 幀號描述的關鍵姿勢（PoseSpec 或取樣自 UAL 片段的姿勢）
 * 依每段緩動曲線取樣成 Three.js `AnimationClip`（30 Hz 取樣 + 關鍵幀精確落點）。
 *
 * 片段長度 = frames / 60 秒，與核心幀數據的 totalFrames 一致；因此 normalized 進度
 * `frame / totalFrames` 乘上片段長度後，命中關鍵幀會精準落在核心 active 起始幀。
 */

import * as THREE from 'three';
import type { PoseSolver, PoseSpec, SolvedPose } from './poseSolver';

export const CLIP_FPS = 60;
const SAMPLE_STEP_FRAMES = 2;

export type Ease = 'linear' | 'in' | 'out' | 'inOut' | 'strike' | 'settle' | 'hold';

export interface PoseSample {
  /** 取樣來源 UAL 片段（原名，例：'Death01'）。 */
  readonly sample: string;
  /** 取樣時間（0–1 標準化）。 */
  readonly at: number;
}

export interface KeyPose {
  /** 60 Hz 幀號。 */
  readonly f: number;
  readonly pose: PoseSpec | PoseSample;
  /** 由前一個關鍵幀到此幀的緩動。 */
  readonly ease?: Ease;
}

export interface ClipSpec {
  readonly name: string;
  readonly frames: number;
  readonly keys: readonly KeyPose[];
  readonly loop?: boolean;
}

export function ease(kind: Ease | undefined, t: number): number {
  switch (kind ?? 'inOut') {
    case 'linear':
      return t;
    case 'in':
      return t * t;
    case 'out':
      return 1 - (1 - t) * (1 - t);
    case 'strike':
      return t * t * t;
    case 'settle':
      return 1 - (1 - t) ** 3;
    case 'hold':
      return t >= 1 ? 1 : 0;
    case 'inOut':
    default:
      return t * t * (3 - 2 * t);
  }
}

function isSample(p: PoseSpec | PoseSample): p is PoseSample {
  return typeof (p as PoseSample).sample === 'string';
}

/** 線性取樣軌道（四元數以 slerp），回傳長度 = 軌道值大小。 */
export function evaluateTrack(track: THREE.KeyframeTrack, timeSeconds: number): number[] {
  const times = track.times;
  const values = track.values;
  const size = values.length / Math.max(1, times.length);
  const n = times.length;
  if (n === 0) return [];
  const read = (k: number): number[] => Array.from(values.subarray(k * size, k * size + size));
  if (n === 1 || timeSeconds <= (times[0] ?? 0)) return read(0);
  if (timeSeconds >= (times[n - 1] ?? 0)) return read(n - 1);
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if ((times[mid] ?? 0) <= timeSeconds) lo = mid;
    else hi = mid;
  }
  const t0 = times[lo] ?? 0;
  const t1 = times[hi] ?? 0;
  const a = t1 > t0 ? (timeSeconds - t0) / (t1 - t0) : 0;
  const v0 = read(lo);
  const v1 = read(hi);
  if (size === 4 && track instanceof THREE.QuaternionKeyframeTrack) {
    const q = new THREE.Quaternion(v0[0], v0[1], v0[2], v0[3]).slerp(new THREE.Quaternion(v1[0], v1[1], v1[2], v1[3]), a);
    return [q.x, q.y, q.z, q.w];
  }
  return v0.map((v, i) => v + ((v1[i] ?? v) - v) * a);
}

/** 取樣片段在 t 秒的本地姿勢（未出現在片段中的骨骼維持 rest）。 */
export function sampleClipPose(clip: THREE.AnimationClip, timeSeconds: number, solver: PoseSolver): SolvedPose {
  const rest = solver.rest;
  const quat = new Float32Array(rest.localQuat);
  const pelvisIndex = solver.index.pelvis;
  let pelvisPos: [number, number, number] = [
    rest.localPos[pelvisIndex * 3] ?? 0,
    rest.localPos[pelvisIndex * 3 + 1] ?? 0,
    rest.localPos[pelvisIndex * 3 + 2] ?? 0,
  ];
  const pelvisName = rest.names[pelvisIndex];
  const t = THREE.MathUtils.clamp(timeSeconds, 0, clip.duration);
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.');
    const node = track.name.slice(0, dot);
    const prop = track.name.slice(dot + 1);
    const bi = solver.boneIndex(node);
    if (bi === undefined) continue;
    const v = evaluateTrack(track, t);
    if (prop === 'quaternion') {
      new THREE.Quaternion(v[0], v[1], v[2], v[3]).normalize().toArray(quat, bi * 4);
    } else if (prop === 'position' && node === pelvisName) {
      pelvisPos = [v[0] ?? 0, v[1] ?? 0, v[2] ?? 0];
    }
  }
  return { quat, pelvisPos };
}

/** 動畫軌道包含的骨骼：除了 root 與 *_leaf 末端骨骼外全部。 */
export function animatedBoneIndices(solver: PoseSolver): number[] {
  const out: number[] = [];
  solver.rest.names.forEach((nm, i) => {
    if (i === solver.index.root) return;
    if (nm.includes('leaf')) return;
    out.push(i);
  });
  return out;
}

export interface BakeContext {
  readonly solver: PoseSolver;
  /** 已處理（retarget + in-place）的 UAL 片段，以原名索引。 */
  readonly ualClips: ReadonlyMap<string, THREE.AnimationClip>;
}

export function resolveKeyPose(ctx: BakeContext, pose: PoseSpec | PoseSample): SolvedPose {
  if (isSample(pose)) {
    const clip = ctx.ualClips.get(pose.sample);
    if (!clip) throw new Error(`bakeClip: UAL clip "${pose.sample}" not loaded`);
    return sampleClipPose(clip, pose.at * clip.duration, ctx.solver);
  }
  return ctx.solver.solve(pose);
}

/** 依 ClipSpec 烘焙 AnimationClip（軌道名 `<骨骼>.quaternion` 與 `<pelvis>.position`）。 */
export function bakeClip(spec: ClipSpec, ctx: BakeContext): THREE.AnimationClip {
  const { solver } = ctx;
  const keys = [...spec.keys].sort((a, b) => a.f - b.f);
  if (keys.length === 0) throw new Error(`bakeClip ${spec.name}: no keys`);
  for (let i = 1; i < keys.length; i++) {
    if ((keys[i]?.f ?? 0) <= (keys[i - 1]?.f ?? 0)) throw new Error(`bakeClip ${spec.name}: key frames must increase`);
  }
  const first = keys[0] as KeyPose;
  const last = keys[keys.length - 1] as KeyPose;
  if (spec.loop && last.f < spec.frames) keys.push({ f: spec.frames, pose: first.pose, ease: 'inOut' });
  else if (last.f < spec.frames) keys.push({ f: spec.frames, pose: last.pose, ease: 'linear' });
  if (first.f > 0) keys.unshift({ f: 0, pose: first.pose });

  const solved = keys.map((k) => resolveKeyPose(ctx, k.pose));
  const bones = animatedBoneIndices(solver);
  // 四元數半球連續化
  for (let k = 1; k < solved.length; k++) {
    const prev = solved[k - 1] as SolvedPose;
    const cur = solved[k] as SolvedPose;
    for (const b of bones) {
      const o = b * 4;
      const d =
        (prev.quat[o] ?? 0) * (cur.quat[o] ?? 0) +
        (prev.quat[o + 1] ?? 0) * (cur.quat[o + 1] ?? 0) +
        (prev.quat[o + 2] ?? 0) * (cur.quat[o + 2] ?? 0) +
        (prev.quat[o + 3] ?? 0) * (cur.quat[o + 3] ?? 0);
      if (d < 0) for (let c = 0; c < 4; c++) cur.quat[o + c] = -(cur.quat[o + c] ?? 0);
    }
  }

  // 取樣時間（幀）
  const sampleFrames: { frame: number; seg: number; t: number }[] = [];
  for (let s = 0; s < keys.length - 1; s++) {
    const f0 = (keys[s] as KeyPose).f;
    const f1 = (keys[s + 1] as KeyPose).f;
    for (let f = f0; f < f1; f += SAMPLE_STEP_FRAMES) sampleFrames.push({ frame: f, seg: s, t: (f - f0) / (f1 - f0) });
  }
  sampleFrames.push({ frame: (keys[keys.length - 1] as KeyPose).f, seg: keys.length - 2, t: 1 });
  if (keys.length === 1) sampleFrames.splice(0, sampleFrames.length, { frame: 0, seg: 0, t: 0 });

  const times = new Float32Array(sampleFrames.map((s) => s.frame / CLIP_FPS));
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  const tracks: THREE.KeyframeTrack[] = [];
  const duration = spec.frames / CLIP_FPS;

  for (const b of bones) {
    const values = new Float32Array(sampleFrames.length * 4);
    let constant = true;
    sampleFrames.forEach((s, i) => {
      const a = solved[s.seg] as SolvedPose;
      const nb = (solved[Math.min(s.seg + 1, solved.length - 1)] as SolvedPose);
      qa.fromArray(a.quat, b * 4);
      qb.fromArray(nb.quat, b * 4);
      const e = ease((keys[s.seg + 1] ?? keys[s.seg])?.ease, s.t);
      qa.slerp(qb, e).toArray(values, i * 4);
      if (i > 0) {
        for (let c = 0; c < 4; c++) {
          if (Math.abs((values[i * 4 + c] ?? 0) - (values[c] ?? 0)) > 1e-5) constant = false;
        }
      }
    });
    const name = `${solver.rest.names[b]}.quaternion`;
    if (constant) {
      const v = values.slice(0, 4);
      tracks.push(new THREE.QuaternionKeyframeTrack(name, [0, duration], [...v, ...v]));
    } else {
      tracks.push(new THREE.QuaternionKeyframeTrack(name, Array.from(times), Array.from(values)));
    }
  }

  // pelvis 位置（僅垂直變化；水平固定為 rest）
  const pv = new Float32Array(sampleFrames.length * 3);
  sampleFrames.forEach((s, i) => {
    const a = (solved[s.seg] as SolvedPose).pelvisPos;
    const nb = (solved[Math.min(s.seg + 1, solved.length - 1)] as SolvedPose).pelvisPos;
    const e = ease((keys[s.seg + 1] ?? keys[s.seg])?.ease, s.t);
    for (let c = 0; c < 3; c++) pv[i * 3 + c] = (a[c] ?? 0) + ((nb[c] ?? 0) - (a[c] ?? 0)) * e;
  });
  tracks.push(
    new THREE.VectorKeyframeTrack(`${solver.rest.names[solver.index.pelvis]}.position`, Array.from(times), Array.from(pv)),
  );

  const clip = new THREE.AnimationClip(spec.name, duration, tracks);
  clip.userData = { frames: spec.frames, loop: spec.loop ?? false };
  return clip;
}
