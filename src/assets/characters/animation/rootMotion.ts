/**
 * UAL 片段重定向與根位移剝除（in-place）。
 *
 * UAL 的 Mannequin 與 UBC 同名同階層，但骨長不同（UAL 髖高 0.917m、UBC 男 0.949m／女 0.93m），
 * 且每根骨骼都帶 translation / scale 軌道。直接套用會把 UBC 拉成 Mannequin 的比例，因此：
 * 1. 只保留旋轉軌道（root 除外）——骨長沿用目標 GLB 的 rest。
 * 2. 刪除所有 scale 軌道與 root 位置／旋轉軌道。
 * 3. pelvis 位置：轉到模型空間後，水平（X/Z）固定為目標 rest，垂直（Y）依髖高比例縮放。
 *    `root` 節點為 Blender Z-up 匯出（localZ → 世界 +Y），因此不能直接把 local y/z 當成水平/垂直處理。
 */

import * as THREE from 'three';
import type { RestSkeleton } from '../clips/poseSolver';
import { SkeletonFK } from '../clips/poseSolver';

export interface PelvisFrame {
  /** pelvis 父骨骼（root）在模型空間的世界旋轉、位置與縮放。 */
  readonly parentQuat: THREE.Quaternion;
  readonly parentPos: THREE.Vector3;
  readonly parentScale: number;
  /** pelvis rest 在模型空間的位置。 */
  readonly restModelPos: THREE.Vector3;
}

export function pelvisFrame(rest: RestSkeleton, pelvisIndex: number): PelvisFrame {
  const fk = new SkeletonFK(rest);
  fk.computeAll(rest.localQuat);
  const pi = rest.parent[pelvisIndex] ?? -1;
  const parentQuat =
    pi < 0 ? new THREE.Quaternion(...rest.baseQuat) : new THREE.Quaternion().fromArray(fk.worldQuat, pi * 4);
  const parentPos =
    pi < 0 ? new THREE.Vector3(...rest.basePos) : new THREE.Vector3().fromArray(fk.worldPos, pi * 3);
  const parentScale = pi < 0 ? rest.baseScale : (fk.worldScale[pi] ?? 1);
  return {
    parentQuat,
    parentPos,
    parentScale,
    restModelPos: new THREE.Vector3().fromArray(fk.worldPos, pelvisIndex * 3),
  };
}

/** pelvis 本地位置 → 模型空間。 */
export function pelvisLocalToModel(frame: PelvisFrame, local: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
  return out.copy(local).multiplyScalar(frame.parentScale).applyQuaternion(frame.parentQuat).add(frame.parentPos);
}

export function pelvisModelToLocal(frame: PelvisFrame, model: THREE.Vector3, out = new THREE.Vector3()): THREE.Vector3 {
  return out
    .copy(model)
    .sub(frame.parentPos)
    .applyQuaternion(frame.parentQuat.clone().invert())
    .multiplyScalar(1 / frame.parentScale);
}

export interface RetargetOptions {
  readonly pelvisName: string;
  readonly rootName: string;
  /** 目標骨架 pelvis 座標系。 */
  readonly target: PelvisFrame;
  /** 來源（UAL）pelvis rest 模型空間高度。 */
  readonly sourcePelvisHeight: number;
  /** 目標骨架有的骨骼名（其餘軌道丟棄）。 */
  readonly boneNames: ReadonlySet<string>;
  readonly rename?: string;
}

/** 重定向單一 UAL 片段為 in-place、只含旋轉（+ pelvis 垂直）軌道的新片段。 */
export function retargetInPlace(clip: THREE.AnimationClip, opts: RetargetOptions): THREE.AnimationClip {
  const ratio = opts.target.restModelPos.y / opts.sourcePelvisHeight;
  const tracks: THREE.KeyframeTrack[] = [];
  const v = new THREE.Vector3();
  const m = new THREE.Vector3();
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.');
    const node = track.name.slice(0, dot);
    const prop = track.name.slice(dot + 1);
    if (!opts.boneNames.has(node) || node === opts.rootName) continue;
    if (prop === 'quaternion') {
      tracks.push(track.clone());
    } else if (prop === 'position' && node === opts.pelvisName) {
      const values = new Float32Array(track.values.length);
      for (let i = 0; i < track.values.length; i += 3) {
        v.set(track.values[i] ?? 0, track.values[i + 1] ?? 0, track.values[i + 2] ?? 0);
        pelvisLocalToModel(opts.target, v, m);
        m.x = opts.target.restModelPos.x;
        m.z = opts.target.restModelPos.z;
        m.y *= ratio;
        pelvisModelToLocal(opts.target, m, v);
        values[i] = v.x;
        values[i + 1] = v.y;
        values[i + 2] = v.z;
      }
      tracks.push(new THREE.VectorKeyframeTrack(track.name, Array.from(track.times), Array.from(values)));
    }
  }
  return new THREE.AnimationClip(opts.rename ?? clip.name, clip.duration, tracks);
}

/**
 * 量測片段的水平根位移（模型空間公尺）：root 位置軌道、pelvis 水平偏離 rest 的最大量。
 * 測試以此驗證所有註冊片段皆為 in-place。
 */
export function measureHorizontalRootMotion(
  clip: THREE.AnimationClip,
  frame: PelvisFrame,
  pelvisName: string,
  rootName: string,
): { readonly rootTracks: number; readonly maxPelvisHorizontal: number } {
  let rootTracks = 0;
  let maxPelvisHorizontal = 0;
  const v = new THREE.Vector3();
  const m = new THREE.Vector3();
  for (const track of clip.tracks) {
    const dot = track.name.lastIndexOf('.');
    const node = track.name.slice(0, dot);
    const prop = track.name.slice(dot + 1);
    if (node === rootName && prop === 'position') rootTracks++;
    if (node === pelvisName && prop === 'position') {
      for (let i = 0; i < track.values.length; i += 3) {
        v.set(track.values[i] ?? 0, track.values[i + 1] ?? 0, track.values[i + 2] ?? 0);
        pelvisLocalToModel(frame, v, m);
        const dh = Math.hypot(m.x - frame.restModelPos.x, m.z - frame.restModelPos.z);
        if (dh > maxPelvisHorizontal) maxPelvisHorizontal = dh;
      }
    }
  }
  return { rootTracks, maxPelvisHorizontal };
}
