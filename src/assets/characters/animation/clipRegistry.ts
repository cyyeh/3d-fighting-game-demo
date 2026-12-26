/**
 * 片段登錄：把 manifest 的 `AnimationClipBinding.clip` 名稱解析成實際 AnimationClip。
 *
 * - `ual:<原名>`：UAL 片段經 `retargetInPlace`（只留旋轉、pelvis 垂直、in-place）並覆寫手指為職業握姿。
 * - `kf:<fighter>/<action>`、`kf:common/*`：依目標 GLB 真實骨架以 PoseSolver 烘焙的關鍵幀片段。
 * - `kf:common/move_back|left|right`：由 UAL 慢跑重新取樣推導（後退＝時間反轉、側移＝下半身偏航＋上半身反扭），
 *   與前進慢跑共用腳步相位，四向混合時不打架。
 *
 * 同一角色的片段庫只烘焙一次（快取），所有實例共用 AnimationClip（mixer action 各自獨立）。
 */

import * as THREE from 'three';
import type { AnimationClipBinding, CharacterAssetContract } from '../../../types/assets';
import { ACTION_STATES, ATTACK_ACTION_STATES, type ActionState, type AttackActionState, type FighterId } from '../../../types/combat';
import { bakeClip, CLIP_FPS, sampleClipPose, type BakeContext } from '../clips/bake';
import { adrenalineSyncMarkers, fighterClipSpecs, FIGHTER_STYLES, REACTION_SYNC } from '../clips';
import { PoseSolver, SkeletonFK, type RestSkeleton, type SolvedPose } from '../clips/poseSolver';
import { CHARACTER_MANIFEST } from '../manifest';
import { pelvisFrame, retargetInPlace, type PelvisFrame } from './rootMotion';
import type { ActionClipEntry, ActionClipTable, DirectionalClips } from './stateMachine';

export interface ClipLibrary {
  readonly fighterId: FighterId;
  readonly clips: ReadonlyMap<string, THREE.AnimationClip>;
  readonly solver: PoseSolver;
  readonly pelvis: PelvisFrame;
  /** UAL 慢跑原生速度（m/s），move 播放倍率基準。 */
  readonly jogSpeed: number;
  /** manifest 參照但找不到的片段（應為空；測試驗證）。 */
  readonly missing: readonly string[];
}

const FINGER_RE = /^(index|middle|ring|pinky|thumb)_0[1-3]_(l|r)$/;
const JOG = 'Jog_Fwd_Loop';

function isAttack(a: ActionState): a is AttackActionState {
  return (ATTACK_ACTION_STATES as readonly ActionState[]).includes(a);
}

function poseToTracks(
  solver: PoseSolver,
  times: readonly number[],
  poses: readonly SolvedPose[],
  bones: readonly number[],
): THREE.KeyframeTrack[] {
  const tracks: THREE.KeyframeTrack[] = [];
  const q = new THREE.Quaternion();
  const prev = new THREE.Quaternion();
  for (const b of bones) {
    const values: number[] = [];
    poses.forEach((p, i) => {
      q.fromArray(p.quat, b * 4);
      if (i > 0 && q.dot(prev) < 0) q.set(-q.x, -q.y, -q.z, -q.w);
      prev.copy(q);
      values.push(q.x, q.y, q.z, q.w);
    });
    tracks.push(new THREE.QuaternionKeyframeTrack(`${solver.rest.names[b]}.quaternion`, [...times], values));
  }
  const pv: number[] = [];
  for (const p of poses) pv.push(p.pelvisPos[0], p.pelvisPos[1], p.pelvisPos[2]);
  tracks.push(new THREE.VectorKeyframeTrack(`${solver.rest.names[solver.index.pelvis]}.position`, [...times], pv));
  return tracks;
}

/** 對骨骼 i 施加模型空間旋轉 D（父骨骼世界旋轉取自 fk）。 */
function rotateBoneInModel(pose: SolvedPose, fk: SkeletonFK, i: number, d: THREE.Quaternion, solver: PoseSolver): void {
  const pi = solver.rest.parent[i] ?? -1;
  const parentQ =
    pi < 0 ? new THREE.Quaternion(...solver.rest.baseQuat) : new THREE.Quaternion().fromArray(fk.worldQuat, pi * 4);
  const local = new THREE.Quaternion().fromArray(pose.quat, i * 4);
  const next = parentQ.clone().invert().multiply(d).multiply(parentQ).multiply(local);
  next.toArray(pose.quat, i * 4);
}

function animatedBones(solver: PoseSolver): number[] {
  return solver.rest.names
    .map((n, i) => ({ n, i }))
    .filter(({ n, i }) => i !== solver.index.root && !n.includes('leaf'))
    .map(({ i }) => i);
}

interface JogAnalysis {
  readonly contactPhase: number;
  readonly speed: number;
}

function analyzeJog(jog: THREE.AnimationClip, solver: PoseSolver): JogAnalysis {
  const fk = new SkeletonFK(solver.rest);
  const footL = solver.index.foot_l;
  const n = 40;
  let minY = Infinity;
  let minI = 0;
  const ys: number[] = [];
  const zs: number[] = [];
  for (let i = 0; i < n; i++) {
    const p = sampleClipPose(jog, (i / n) * jog.duration, solver);
    fk.computeAll(p.quat, { index: solver.index.pelvis, pos: p.pelvisPos });
    const y = fk.worldPos[footL * 3 + 1] ?? 0;
    ys.push(y);
    zs.push(fk.worldPos[footL * 3 + 2] ?? 0);
    if (y < minY) {
      minY = y;
      minI = i;
    }
  }
  const dt = jog.duration / n;
  const zA = zs[(minI - 1 + n) % n] ?? 0;
  const zB = zs[(minI + 1) % n] ?? 0;
  const speed = Math.abs(zB - zA) / (2 * dt);
  return { contactPhase: minI / n, speed: Number.isFinite(speed) && speed > 1.5 && speed < 7 ? speed : 3.5 };
}

/** 由慢跑推導後退與側移（相位與前進慢跑對齊）。 */
function deriveDirectional(jog: THREE.AnimationClip, solver: PoseSolver, analysis: JogAnalysis): THREE.AnimationClip[] {
  const step = 2 / CLIP_FPS;
  const count = Math.max(2, Math.round(jog.duration / step));
  const times: number[] = [];
  for (let i = 0; i <= count; i++) times.push((i / count) * jog.duration);
  const bones = animatedBones(solver);
  const fk = new SkeletonFK(solver.rest);
  const pelvisAt = (p: SolvedPose) => ({ index: solver.index.pelvis, pos: p.pelvisPos });
  const up = new THREE.Vector3(0, 1, 0);
  const restFk = new SkeletonFK(solver.rest);
  restFk.computeAll(solver.rest.localQuat);
  const restHeadInv = new THREE.Quaternion().fromArray(restFk.worldQuat, solver.index.head * 4).invert();

  const back = times.map((t) => {
    const shift = jog.duration * (1 - 2 * analysis.contactPhase);
    let src = (jog.duration - t - shift) % jog.duration;
    if (src < 0) src += jog.duration;
    const p = sampleClipPose(jog, src, solver);
    fk.computeAll(p.quat, pelvisAt(p));
    rotateBoneInModel(p, fk, solver.index.pelvis, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.12), solver);
    return p;
  });

  const strafe = (dir: 1 | -1): SolvedPose[] =>
    times.map((t) => {
      const p = sampleClipPose(jog, t, solver);
      const hipYaw = dir * 72 * (Math.PI / 180);
      fk.computeAll(p.quat, pelvisAt(p));
      rotateBoneInModel(p, fk, solver.index.pelvis, new THREE.Quaternion().setFromAxisAngle(up, hipYaw), solver);
      for (const b of [solver.index.spine_01, solver.index.spine_02, solver.index.spine_03]) {
        fk.computeAll(p.quat, pelvisAt(p));
        rotateBoneInModel(p, fk, b, new THREE.Quaternion().setFromAxisAngle(up, (-hipYaw * 0.78) / 3), solver);
      }
      // 頭部回正注視前方
      fk.computeAll(p.quat, pelvisAt(p));
      const hq = new THREE.Quaternion().fromArray(fk.worldQuat, solver.index.head * 4);
      const rel = hq.clone().multiply(restHeadInv);
      const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(rel);
      const yaw = Math.atan2(fwd.x, fwd.z);
      rotateBoneInModel(p, fk, solver.index.head, new THREE.Quaternion().setFromAxisAngle(up, -yaw), solver);
      return p;
    });

  return [
    new THREE.AnimationClip('kf:common/move_back', jog.duration, poseToTracks(solver, times, back, bones)),
    new THREE.AnimationClip('kf:common/move_left', jog.duration, poseToTracks(solver, times, strafe(1), bones)),
    new THREE.AnimationClip('kf:common/move_right', jog.duration, poseToTracks(solver, times, strafe(-1), bones)),
  ];
}

/** 以職業握姿覆寫片段的手指軌道（UAL 原始手指為張開）。 */
function overrideFingers(clip: THREE.AnimationClip, grip: SolvedPose, solver: PoseSolver): THREE.AnimationClip {
  const kept = clip.tracks.filter((t) => !FINGER_RE.test(t.name.slice(0, t.name.lastIndexOf('.'))));
  solver.rest.names.forEach((n, i) => {
    if (!FINGER_RE.test(n)) return;
    const q = Array.from(grip.quat.slice(i * 4, i * 4 + 4));
    kept.push(new THREE.QuaternionKeyframeTrack(`${n}.quaternion`, [0, clip.duration], [...q, ...q]));
  });
  return new THREE.AnimationClip(clip.name, clip.duration, kept);
}

/**
 * 建立某角色的片段庫。
 * @param rest 目標實例的 rest 骨架（已套用 boneScale）
 * @param ualRaw ual_core.glb 的原始片段
 * @param ualPelvisHeight UAL Mannequin pelvis rest 模型空間高度
 */
export function buildClipLibrary(
  fighterId: FighterId,
  rest: RestSkeleton,
  ualRaw: readonly THREE.AnimationClip[],
  ualPelvisHeight: number,
): ClipLibrary {
  const entry = CHARACTER_MANIFEST[fighterId];
  const sockets = entry.contract.sockets;
  const solver = new PoseSolver(rest, entry.bones, {
    r: { rotation: sockets.hand_r.rotation ?? [0, 0, 0] },
    l: { rotation: sockets.hand_l.rotation ?? [0, 0, 0] },
  });
  const pelvis = pelvisFrame(rest, solver.index.pelvis);
  const boneNames = new Set(rest.names);
  const style = FIGHTER_STYLES[fighterId];
  const grip = solver.solve({ gripR: style.gripR, gripL: style.gripL });

  const clips = new Map<string, THREE.AnimationClip>();
  const ualByName = new Map<string, THREE.AnimationClip>();
  for (const raw of ualRaw) {
    const retargeted = retargetInPlace(raw, {
      pelvisName: entry.bones.pelvis,
      rootName: entry.bones.root,
      target: pelvis,
      sourcePelvisHeight: ualPelvisHeight,
      boneNames,
      rename: raw.name,
    });
    ualByName.set(raw.name, retargeted);
    const named = overrideFingers(retargeted, grip, solver);
    named.name = `ual:${raw.name}`;
    clips.set(named.name, named);
  }

  const ctx: BakeContext = { solver, ualClips: ualByName };
  for (const spec of fighterClipSpecs(fighterId)) clips.set(spec.name, bakeClip(spec, ctx));

  const jog = ualByName.get(JOG);
  const analysis = jog ? analyzeJog(jog, solver) : { contactPhase: 0, speed: 3.5 };
  if (jog) for (const c of deriveDirectional(overrideFingers(jog, grip, solver), solver, analysis)) clips.set(c.name, c);

  const missing: string[] = [];
  const want = (b: AnimationClipBinding | undefined) => {
    if (b && !clips.has(b.clip)) missing.push(b.clip);
  };
  for (const a of ACTION_STATES) want(entry.contract.clips[a]);
  for (const set of [entry.contract.directionalClips?.move, entry.contract.directionalClips?.dash]) {
    if (!set) continue;
    want(set.forward);
    want(set.backward);
    want(set.left);
    want(set.right);
  }
  return { fighterId, clips, solver, pelvis, jogSpeed: analysis.speed, missing: [...new Set(missing)] };
}

/** 依 manifest 綁定建立 ActionState → 片段表（含四向、預設同步點與腎上腺素同步點）。 */
export function buildActionTable(lib: ClipLibrary): ActionClipTable {
  const contract = CHARACTER_MANIFEST[lib.fighterId].contract;
  const fallback = lib.clips.get(contract.clips.idle.clip) ?? [...lib.clips.values()][0];
  if (!fallback) throw new Error(`clip library for ${lib.fighterId} is empty`);
  const get = (name: string): THREE.AnimationClip => lib.clips.get(name) ?? fallback;
  const dir = (set: CharacterAssetContract['directionalClips'], key: 'move' | 'dash'): DirectionalClips | undefined => {
    const s = set?.[key];
    if (!s) return undefined;
    return { forward: get(s.forward.clip), backward: get(s.backward.clip), left: get(s.left.clip), right: get(s.right.clip) };
  };
  const table = {} as Record<ActionState, ActionClipEntry>;
  for (const a of ACTION_STATES) {
    const binding = contract.clips[a];
    const base: ActionClipEntry = { clip: get(binding.clip), binding };
    let e: ActionClipEntry = base;
    if (a === 'move') e = { ...base, directional: dir(contract.directionalClips, 'move'), baseSpeed: lib.jogSpeed };
    else if (a === 'dash') e = { ...base, directional: dir(contract.directionalClips, 'dash') };
    else if (a === 'knockdown' && binding.impactMarkers?.length === 1) e = { ...base, defaultSync: [REACTION_SYNC.knockdownLand] };
    else if (isAttack(a) && binding.impactMarkers?.length) e = { ...base, adrenalineSync: adrenalineSyncMarkers(lib.fighterId, a) };
    table[a] = e;
  }
  return table;
}

const LIBRARY_CACHE = new Map<string, ClipLibrary>();

export function getClipLibrary(
  fighterId: FighterId,
  cacheKey: string,
  rest: RestSkeleton,
  ualRaw: readonly THREE.AnimationClip[],
  ualPelvisHeight: number,
): ClipLibrary {
  const key = `${fighterId}|${cacheKey}`;
  let lib = LIBRARY_CACHE.get(key);
  if (!lib) {
    lib = buildClipLibrary(fighterId, rest, ualRaw, ualPelvisHeight);
    LIBRARY_CACHE.set(key, lib);
  }
  return lib;
}

export function clearClipLibraryCache(): void {
  LIBRARY_CACHE.clear();
}
