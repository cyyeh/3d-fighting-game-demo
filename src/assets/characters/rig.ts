/**
 * `CharacterRigInstanceExt` 實作：由共享的基礎 GLB 模板（不修改）建立獨立角色實例。
 *
 * 組裝順序：SkeletonUtils.clone → 依 outfit.boneScale 縮放骨骼 → 實測站高並縮放到 roster 身高 →
 * 五區身體材質 → 蒙皮外殼 → 程序化道具與 8 個掛載點 → 片段庫（UAL 重定向 + 自製 keyframe）→
 * AnimationMixer 狀態機 → 視覺旗標控制器。
 *
 * 整合層每幀：`root.position ← FighterState.position`、`root.rotation.y ← facingYaw`，
 * 再呼叫一次 `playState(state, dt)`。
 */

import { throttleSkeletonUploads } from './animation/skeletonUpload';
import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js';
import type {
  AnimationClipBinding,
  CharacterAssetContract,
  CharacterVariant,
  QualityTier,
  RigVisualFlags,
  SocketName,
} from '../../types/assets';
import { SOCKET_NAMES } from '../../types/assets';
import type { ActionState, FighterId } from '../../types/combat';
import { buildActionTable, getClipLibrary, type ClipLibrary } from './animation/clipRegistry';
import { RigAnimator, type ActionClipTable } from './animation/stateMachine';
import { restSkeletonFromBones } from './clips/poseSolver';
import { CHARACTER_MANIFEST } from './manifest';
import { applyBodyMaterial, attachRigFxToMaterial, type LoadedTextureLibrary, type RigFxUniforms } from './materials/bodyMaterial';
import { resolveFighterPalette } from './materials/palettes';
import { installArmorMask, RigFxController, setFxMask, type RigFxTarget } from './materials/rigFx';
import { buildFighterShell } from './outfits';
import { buildFighterProps } from './props';
import type { CharacterRigInstanceExt, PropAnchor, PropPlacement, SemanticBone, SyncedRigPlayState } from './types';

export interface RigSources {
  /** 基礎人形 GLB 的 scene（共享模板，不得修改）。 */
  readonly template: THREE.Object3D;
  /** 快取鍵（例：'assets/characters/base/ubc_male.glb'）。 */
  readonly baseKey: string;
  /** ual_core.glb 的原始片段。 */
  readonly ualClips: readonly THREE.AnimationClip[];
  /** UAL Mannequin pelvis rest 模型空間高度（公尺）。 */
  readonly ualPelvisHeight: number;
  /** 已載入貼圖（Node 測試可傳空物件）。 */
  readonly textures: LoadedTextureLibrary;
  /** dispose 時呼叫（共享資源 ref-count 減一）。 */
  readonly release?: () => void;
}

export interface RigBuildOptions {
  readonly variant: CharacterVariant;
  readonly quality: QualityTier;
}

const TREMOR_BONES: readonly SemanticBone[] = ['spine_02', 'spine_03', 'neck', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r'];
/** postProcess 熱路徑用的唯讀軸（不得修改）。 */
const AXIS_X: Readonly<THREE.Vector3> = new THREE.Vector3(1, 0, 0);
type VisualFlagKey = keyof RigVisualFlags;

interface PropSlot {
  readonly id: string;
  readonly mesh: THREE.Mesh;
  readonly paired?: THREE.Mesh;
  readonly socket: SocketName;
  readonly stowedSocket?: SocketName;
  readonly activeIn?: readonly ActionState[];
  readonly placement: PropPlacement | undefined;
  readonly tip: THREE.Vector3;
}

function applyLocal(obj: THREE.Object3D, t: PropPlacement['held'] | undefined): void {
  const p = t?.position ?? [0, 0, 0];
  const r = t?.rotation ?? [0, 0, 0];
  obj.position.set(p[0], p[1], p[2]);
  obj.rotation.set(r[0], r[1], r[2], 'XYZ');
  obj.scale.setScalar(t?.scale ?? 1);
}

/** 量測蒙皮網格在目前骨架姿勢下的頂點高度範圍（模型空間）。 */
function measureSkinnedHeight(mesh: THREE.SkinnedMesh, modelRoot: THREE.Object3D): { minY: number; maxY: number } {
  modelRoot.updateMatrixWorld(true);
  mesh.skeleton.update();
  const pos = mesh.geometry.getAttribute('position');
  const v = new THREE.Vector3();
  const toModel = new THREE.Matrix4().copy(modelRoot.matrixWorld).invert().multiply(mesh.matrixWorld);
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pos.count; i += 2) {
    v.fromBufferAttribute(pos, i);
    mesh.applyBoneTransform(i, v);
    v.applyMatrix4(toModel);
    if (v.y < minY) minY = v.y;
    if (v.y > maxY) maxY = v.y;
  }
  return { minY, maxY };
}

export interface RigDebugHandle {
  readonly animator: RigAnimator;
  readonly library: ClipLibrary;
  readonly table: ActionClipTable;
}

const DEBUG_HANDLES = new WeakMap<CharacterRigInstanceExt, RigDebugHandle>();

/** 測試與開發工具用：取得實例內部的動畫狀態機、片段庫與動作表（已 dispose 或非本工廠建立的實例回傳 undefined）。 */
export function debugRig(rig: CharacterRigInstanceExt): RigDebugHandle | undefined {
  return DEBUG_HANDLES.get(rig);
}

export function createCharacterRig(fighterId: FighterId, options: RigBuildOptions, sources: RigSources): CharacterRigInstanceExt {
  const entry = CHARACTER_MANIFEST[fighterId];
  const contract: CharacterAssetContract = entry.contract;
  const { variant, quality } = options;

  // 1) 複製模板
  const model = cloneSkinned(sources.template);
  model.name = `Model_${fighterId}`;
  model.position.set(0, 0, 0);
  model.quaternion.identity();
  model.scale.setScalar(1);
  const root = new THREE.Group();
  root.name = `CharacterRig_${fighterId}_${variant}`;
  root.add(model);

  const skinned: THREE.SkinnedMesh[] = [];
  model.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned.push(o as THREE.SkinnedMesh);
  });
  if (skinned.length === 0) throw new Error(`${fighterId}: base model has no SkinnedMesh`);
  skinned.sort((a, b) => b.geometry.getAttribute('position').count - a.geometry.getAttribute('position').count);
  const body = skinned[0] as THREE.SkinnedMesh;
  const extras = skinned.slice(1);
  const bonesByName = new Map(body.skeleton.bones.map((b) => [b.name, b]));
  const unusedSkeletons: THREE.Skeleton[] = [];
  for (const m of extras) {
    if (m.skeleton.bones.length === body.skeleton.bones.length) {
      unusedSkeletons.push(m.skeleton);
      m.bind(body.skeleton, m.bindMatrix);
    }
  }

  // 2) 體格骨骼縮放
  const boneScale = entry.outfit.boneScale ?? {};
  for (const [semantic, s] of Object.entries(boneScale) as [SemanticBone, number][]) {
    const bone = bonesByName.get(entry.bones[semantic]);
    if (bone && Number.isFinite(s)) bone.scale.setScalar(s);
  }

  // 3) rest 骨架（片段烘焙用；需在任何動畫之前擷取）與站高
  const rest = restSkeletonFromBones(body.skeleton.bones, model);
  const { minY, maxY } = measureSkinnedHeight(body, model);
  const nativeHeight = maxY - Math.min(0, minY);
  const heightScale = contract.heightMeters / nativeHeight;
  model.scale.setScalar(heightScale);
  const heightMeters = (maxY - Math.min(0, minY)) * heightScale;

  // 4) 材質
  const palette = resolveFighterPalette(fighterId, variant);
  const { material: bodyMaterial, classification } = applyBodyMaterial(
    body,
    fighterId,
    entry.outfit,
    palette,
    sources.textures,
    quality,
  );
  body.castShadow = true;
  body.receiveShadow = true;
  body.frustumCulled = false;
  const ownedMaterials: THREE.Material[] = [bodyMaterial];
  const ownedGeometries: THREE.BufferGeometry[] = [body.geometry];
  const fxTargets: RigFxTarget[] = [
    { material: bodyMaterial, uniforms: bodyMaterial.userData.rigFxUniforms as RigFxUniforms, baseOpacity: 1 },
  ];
  for (const m of extras) {
    const src = Array.isArray(m.material) ? m.material[0] : m.material;
    const mat = (src instanceof THREE.MeshStandardMaterial ? src.clone() : new THREE.MeshStandardMaterial()) as THREE.MeshStandardMaterial;
    if (/brow/i.test(m.name)) mat.color.set(palette.hairTint);
    const uniforms = attachRigFxToMaterial(mat, palette.meterGlow);
    m.material = mat;
    m.castShadow = false;
    m.frustumCulled = false;
    ownedMaterials.push(mat);
    fxTargets.push({ material: mat, uniforms, baseOpacity: mat.opacity });
  }

  // 5) 蒙皮外殼
  const shell = buildFighterShell(fighterId, body, classification, palette, sources.textures, quality);
  if (shell) {
    body.parent?.add(shell.mesh);
    shell.mesh.frustumCulled = false;
    ownedMaterials.push(shell.material);
    ownedGeometries.push(shell.mesh.geometry);
    fxTargets.push({ material: shell.material, uniforms: shell.material.userData.rigFxUniforms as RigFxUniforms, baseOpacity: 1 });
  }

  // 6) 掛載點
  const sockets = {} as Record<SocketName, THREE.Object3D>;
  for (const name of SOCKET_NAMES) {
    const binding = contract.sockets[name];
    const bone = bonesByName.get(binding.boneName);
    if (!bone) throw new Error(`${fighterId}: socket ${name} bone "${binding.boneName}" not found`);
    const sock = new THREE.Object3D();
    sock.name = `Socket_${name}`;
    const o = binding.offset ?? [0, 0, 0];
    const r = binding.rotation ?? [0, 0, 0];
    sock.position.set(o[0], o[1], o[2]);
    sock.rotation.set(r[0], r[1], r[2], 'XYZ');
    bone.add(sock);
    sockets[name] = sock;
  }

  // 7) 道具
  const props = buildFighterProps(fighterId, palette, sources.textures, quality);
  for (const m of props.materials) {
    ownedMaterials.push(m);
    fxTargets.push({ material: m, uniforms: m.userData.rigFxUniforms as RigFxUniforms, baseOpacity: 1 });
  }
  const armorUniforms = [];
  const hatMesh = Object.values(props.meshes).find((m) => m.userData.isHardHat === true);
  if (hatMesh) {
    const hatMat = hatMesh.material as THREE.MeshStandardMaterial;
    for (const m of [...Object.values(props.meshes), ...Object.values(props.pairedMeshes)]) {
      if (m.material === hatMat) setFxMask(m.geometry, m === hatMesh ? 1 : 0);
    }
    armorUniforms.push(installArmorMask(hatMat));
  }
  const slots: PropSlot[] = contract.props.map((att) => {
    const mesh = props.meshes[att.propId];
    if (!mesh) throw new Error(`${fighterId}: prop mesh ${att.propId} missing`);
    const placement = entry.placements.find((p) => p.propId === att.propId);
    const tip = placement?.tip ?? [0, 0, 0];
    const slot: PropSlot = {
      id: att.propId,
      mesh,
      paired: props.pairedMeshes[att.propId],
      socket: att.socket,
      stowedSocket: att.stowedSocket,
      activeIn: att.activeIn,
      placement,
      tip: new THREE.Vector3(tip[0], tip[1], tip[2]),
    };
    if (!ownedGeometries.includes(mesh.geometry)) ownedGeometries.push(mesh.geometry);
    return slot;
  });
  const meshes: THREE.Mesh[] = [body, ...extras, ...(shell ? [shell.mesh] : [])];
  for (const s of slots) {
    meshes.push(s.mesh);
    if (s.paired) meshes.push(s.paired);
  }
  const eyebrows = extras.find((mesh) => mesh.name === 'Eyebrows' || mesh.name === 'UBC_Eyebrows');
  const eyebrowsVisible = eyebrows?.visible ?? false;
  let reducedDetail = false;
  const baseCastShadow = new Map(meshes.map((m) => [m, m.castShadow]));

  /** propId → slot（getPropAnchorWorldPosition 每幀查詢用，免 find 閉包）。 */
  const slotById = new Map(slots.map((s) => [s.id, s]));
  // 兩個 Set 輪替 + 一個 hidden 暫存：動作切換時不配置新集合。
  /** getActiveProps 回傳的快取陣列（只在動作切換時改寫內容）。 */
  const activeList: string[] = [];
  let activeProps = new Set<string>();
  let spareProps = new Set<string>();
  const hidden = new Set<string>();
  const applyPropVisibility = (): void => {
    for (const s of slots) {
      const stowed = s.stowedSocket !== undefined && s.activeIn !== undefined && !activeProps.has(s.id);
      s.mesh.visible = !hidden.has(s.id) && !(reducedDetail && stowed);
    }
  };
  const applyProps = (action: ActionState | null): void => {
    const next = spareProps;
    next.clear();
    for (const s of slots) if (action && s.activeIn?.includes(action)) next.add(s.id);
    hidden.clear();
    for (const s of slots) {
      const hides = s.placement?.hidesProps;
      if (hides && next.has(s.id)) for (const h of hides) hidden.add(h);
    }
    for (const s of slots) {
      const active = !s.activeIn || next.has(s.id);
      const parent = active || !s.stowedSocket ? sockets[s.socket] : sockets[s.stowedSocket];
      if (s.mesh.parent !== parent) parent.add(s.mesh);
      applyLocal(s.mesh, active || !s.stowedSocket ? s.placement?.held : s.placement?.stowed);
      if (s.paired) {
        const pairedSocket = s.placement?.pairedSocket;
        const show = next.has(s.id) && pairedSocket !== undefined;
        if (pairedSocket && s.paired.parent !== sockets[pairedSocket]) sockets[pairedSocket].add(s.paired);
        applyLocal(s.paired, s.placement?.held);
        s.paired.visible = show;
      }
    }
    spareProps = activeProps;
    activeProps = next;
    applyPropVisibility();
    activeList.length = 0;
    for (const id of activeProps) activeList.push(id);
  };
  applyProps(null);

  // 8) 動畫
  const boneScaleSig = Object.entries(boneScale)
    .map(([k, v]) => `${k}:${v}`)
    .join(',');
  const library: ClipLibrary = getClipLibrary(
    fighterId,
    `${sources.baseKey}|${boneScaleSig}`,
    rest,
    sources.ualClips,
    sources.ualPelvisHeight,
  );
  const table = buildActionTable(library);
  const fx = new RigFxController(fxTargets, palette.meterGlow, armorUniforms);
  const animator = new RigAnimator(model, table, () => fx.flags.adrenaline);
  let lastAction: ActionState | null = null;
  let disposed = false;
  let time = 0;
  let reaction = 0;
  let reactionKind: 'hit' | 'guard' = 'hit';
  const tremorBones = TREMOR_BONES.map((b) => bonesByName.get(entry.bones[b])).filter((b): b is THREE.Bone => !!b);
  const spine3 = bonesByName.get(entry.bones.spine_03);
  const headBone = bonesByName.get(entry.bones.head);
  const tmpQ = new THREE.Quaternion();
  const tmpE = new THREE.Euler();
  /** 上次套用到網格的 castShadow；相同就不逐網格重寫。 */
  let appliedCastShadow: boolean | null = null;
  let uploads: ReturnType<typeof throttleSkeletonUploads> | null = null;
  /** pulseReaction 之後尚未經 fx.update 套用到 uniform。 */
  let fxDirty = false;

  const assertAlive = (): void => {
    if (disposed) throw new Error(`CharacterRig(${fighterId}) used after dispose()`);
  };

  // 每幀熱路徑：只用 tmpQ／tmpE 與模組級 AXIS_X，不建立閉包或向量。
  const postProcess = (): void => {
    if (fx.flags.paralysis && !reducedDetail) {
      for (let i = 0; i < tremorBones.length; i += 1) {
        const a = 0.05 * Math.sin(time * 61 + i * 1.7) * Math.sin(time * 17 + i);
        tmpQ.setFromEuler(tmpE.set(a, a * 0.6, -a * 0.8));
        tremorBones[i]!.quaternion.multiply(tmpQ);
      }
    }
    if (reaction > 0.01 && spine3) {
      const amp = (reactionKind === 'guard' ? 0.08 : 0.14) * reaction;
      // spine_03 的本地軸：Z ≈ 模型前方（見 rest 量測），繞本地 X 後仰
      tmpQ.setFromAxisAngle(AXIS_X, -amp);
      spine3.quaternion.multiply(tmpQ);
      if (headBone) headBone.quaternion.multiply(tmpQ.setFromAxisAngle(AXIS_X, -amp * 0.6));
    }
  };

  const playState = (state: SyncedRigPlayState, dtSeconds: number): void => {
    assertAlive();
    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? dtSeconds : 0;
    time += dt;
    reaction *= Math.exp(-dt / 0.09);
    if (state.action !== lastAction) {
      applyProps(state.action);
      lastAction = state.action;
    }
    animator.update(state, dt);
    uploads?.poseChanged();
    postProcess();
    fx.update(dt);
    fxDirty = false;
  };

  // 初始姿勢：待機第 0 幀
  playState({ action: 'idle', actionInstance: -1, drive: { mode: 'timestep', timeScale: 1 } }, 0);
  root.updateMatrixWorld(true);

  const instance: CharacterRigInstanceExt = {
    fighterId,
    variant,
    root,
    heightMeters,
    assets: contract,
    playState,
    setSkeletonUploadThrottled(active) {
      assertAlive();
      if (active && !uploads) uploads = throttleSkeletonUploads(shell ? [...skinned, shell.mesh] : skinned);
      if (!active && uploads) {
        uploads.restore();
        uploads = null;
      }
    },
    getSocketWorldPosition(socket: SocketName, target = new THREE.Vector3()): THREE.Vector3 {
      assertAlive();
      return sockets[socket].getWorldPosition(target);
    },
    getSocketObject(socket: SocketName): THREE.Object3D {
      assertAlive();
      return sockets[socket];
    },
    getPropAnchorWorldPosition(propId: string, anchor: PropAnchor, target = new THREE.Vector3()): THREE.Vector3 {
      assertAlive();
      const slot = slotById.get(propId);
      if (!slot) return sockets.hand_r.getWorldPosition(target);
      slot.mesh.updateWorldMatrix(true, false);
      if (anchor === 'grip') return slot.mesh.getWorldPosition(target);
      return slot.mesh.localToWorld(target.copy(slot.tip));
    },
    getImpactMarkers(action: ActionState): readonly number[] {
      assertAlive();
      const binding: AnimationClipBinding = contract.clips[action];
      const markers = binding.impactMarkers ?? [];
      const entryTable = table[action];
      if (fx.flags.adrenaline && entryTable.adrenalineSync) return entryTable.adrenalineSync;
      return entryTable.defaultSync ?? markers;
    },
    setVisualFlags(flags: Partial<RigVisualFlags>): void {
      assertAlive();
      // 整合層每幀都會傳完整旗標：只有值真的改變（或有未套用的脈衝）時才立即 fx.update(0)。
      // fx.update(0) 在旗標與脈衝不變時是冪等的，略過不改變結果。
      let changed = fxDirty;
      if (!changed) {
        const current = fx.flags as Readonly<Record<VisualFlagKey, unknown>>;
        const next = flags as Readonly<Partial<Record<VisualFlagKey, unknown>>>;
        for (const key in next) {
          const value = next[key as VisualFlagKey];
          if (value !== undefined && value !== current[key as VisualFlagKey]) {
            changed = true;
            break;
          }
        }
      }
      fx.setFlags(flags);
      if (flags.reducedDetail !== undefined && flags.reducedDetail !== reducedDetail) {
        reducedDetail = flags.reducedDetail;
        if (eyebrows) eyebrows.visible = eyebrowsVisible && !reducedDetail;
        applyPropVisibility();
      }
      if (flags.visible !== undefined) root.visible = flags.visible;
      if (flags.castShadow !== undefined && flags.castShadow !== appliedCastShadow) {
        appliedCastShadow = flags.castShadow;
        for (const m of meshes) m.castShadow = flags.castShadow && (baseCastShadow.get(m) ?? false);
      }
      if (changed && (flags.hitFlash !== undefined || flags.opacity !== undefined || flags.invulnerable !== undefined)) {
        fx.update(0);
        fxDirty = false;
      }
    },
    pulseReaction(kind: 'hit' | 'guard', strength = 1): void {
      assertAlive();
      fxDirty = true;
      fx.pulse(kind, strength);
      reaction = Math.max(reaction, THREE.MathUtils.clamp(strength, 0, 1));
      reactionKind = kind;
    },
    getActiveProps(): readonly string[] {
      assertAlive();
      return activeList;
    },
    getRimChannel() {
      assertAlive();
      return fx.rimChannel;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      uploads?.restore();
      animator.dispose();
      DEBUG_HANDLES.delete(instance);
      root.removeFromParent();
      for (const g of ownedGeometries) g.dispose();
      for (const m of ownedMaterials) m.dispose();
      body.skeleton.dispose();
      for (const s of unusedSkeletons) s.dispose();
      model.clear();
      root.clear();
      sources.release?.();
    },
  };
  DEBUG_HANDLES.set(instance, { animator, library, table });
  return instance;
}
