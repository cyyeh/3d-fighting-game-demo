/**
 * Quaternius Universal Base Characters (UBC) / Universal Animation Library (UAL)
 * 實測骨骼對照表、掛載點綁定與內建動畫清單。
 *
 * 座標慣例實測結果（ubc_male.glb / ubc_female.glb / ual_core.glb 共用 65 根骨骼）：
 * - 角色面向 +Z、+Y 向上、腳底接近 y = 0；解剖學右側位於 -X（bind pose 下 hand_r.x ≈ -0.71/-0.64、foot_r.x ≈ -0.11）。
 * - `root` 節點局部軸：localX -> +X、localY -> -Z、localZ -> +Y（Blender Z-up 匯出慣例）。
 * - 因此 `pelvis`（掛在 `root` 底下）的位置軌道中：X = 左右、Y = 前後（-Z 世界）、Z = 垂直高度（+Y 世界）。
 *   剝除根位移時需保留 pelvis 的垂直軸（即 pelvis.position.z），切勿將其誤當作水平前後軸歸零。
 */

import type { SocketBinding, SocketName } from '../../types/assets';
import type { BoneMap, SemanticBone } from './types';

/** 語意骨骼 → UBC / UAL GLB 實際骨骼名（23 個核心語意骨骼）。 */
export const UBC_BONE_MAP: BoneMap = {
  root: 'root',
  pelvis: 'pelvis',
  spine_01: 'spine_01',
  spine_02: 'spine_02',
  spine_03: 'spine_03',
  neck: 'neck_01',
  head: 'Head',
  clavicle_l: 'clavicle_l',
  upperarm_l: 'upperarm_l',
  lowerarm_l: 'lowerarm_l',
  hand_l: 'hand_l',
  clavicle_r: 'clavicle_r',
  upperarm_r: 'upperarm_r',
  lowerarm_r: 'lowerarm_r',
  hand_r: 'hand_r',
  thigh_l: 'thigh_l',
  calf_l: 'calf_l',
  foot_l: 'foot_l',
  ball_l: 'ball_l',
  thigh_r: 'thigh_r',
  calf_r: 'calf_r',
  foot_r: 'foot_r',
  ball_r: 'ball_r',
} as const;

/** UBC / UAL 完整 65 根骨骼清單（與 skin 0 joints 一一對應）。 */
export const UBC_ALL_BONES = [
  'root',
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'neck_01',
  'Head',
  'clavicle_l',
  'upperarm_l',
  'lowerarm_l',
  'hand_l',
  'index_01_l',
  'index_02_l',
  'index_03_l',
  'index_04_leaf_l',
  'middle_01_l',
  'middle_02_l',
  'middle_03_l',
  'middle_04_leaf_l',
  'pinky_01_l',
  'pinky_02_l',
  'pinky_03_l',
  'pinky_04_leaf_l',
  'ring_01_l',
  'ring_02_l',
  'ring_03_l',
  'ring_04_leaf_l',
  'thumb_01_l',
  'thumb_02_l',
  'thumb_03_l',
  'thumb_04_leaf_l',
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'index_01_r',
  'index_02_r',
  'index_03_r',
  'index_04_leaf_r',
  'middle_01_r',
  'middle_02_r',
  'middle_03_r',
  'middle_04_leaf_r',
  'pinky_01_r',
  'pinky_02_r',
  'pinky_03_r',
  'pinky_04_leaf_r',
  'ring_01_r',
  'ring_02_r',
  'ring_03_r',
  'ring_04_leaf_r',
  'thumb_01_r',
  'thumb_02_r',
  'thumb_03_r',
  'thumb_04_leaf_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'ball_l',
  'ball_leaf_l',
  'thigh_r',
  'calf_r',
  'foot_r',
  'ball_r',
  'ball_leaf_r',
] as const;

/** `public/assets/characters/anims/ual_core.glb` 內含的 27 條裁剪後 UAL 動畫名稱。 */
export const UAL_CLIP_NAMES = [
  'Crouch_Fwd_Loop',
  'Crouch_Idle_Loop',
  'Dance_Loop',
  'Death01',
  'Hit_Chest',
  'Hit_Head',
  'Idle_Loop',
  'Interact',
  'Jog_Fwd_Loop',
  'Jump_Land',
  'Jump_Loop',
  'Jump_Start',
  'Pistol_Idle_Loop',
  'Pistol_Shoot',
  'Punch_Cross',
  'Punch_Jab',
  'Push_Loop',
  'Roll',
  'Spell_Simple_Enter',
  'Spell_Simple_Exit',
  'Spell_Simple_Idle_Loop',
  'Spell_Simple_Shoot',
  'Sprint_Loop',
  'Sword_Attack',
  'Sword_Idle',
  'Walk_Formal_Loop',
  'Walk_Loop',
] as const;
export type UalClipName = (typeof UAL_CLIP_NAMES)[number];

/** UBC 基礎模型原生量測站高（公尺），載入時用於縮放至 `roster.visual.heightMeters`。 */
export const UBC_NATIVE_HEIGHTS = {
  ubc_male: 1.82,
  ubc_female: 1.775,
} as const;

/**
 * 8 個必要掛載點的骨骼本地綁定。
 * - `hand_r` / `hand_l`：位移於掌心握持中心（沿手指 +localY 約 8cm、向掌心 2cm），
 *   旋轉 `[π/2, π, 0]` 使道具 `+Y`（握柄→作用端）對齊拇指方向（+Z）、`+Z`（刃口／打擊面）朝指節外側。
 * - `head`：位於額頭／帽沿高度（`Head` 骨骼上方 13cm），供廚師帽、消防頭盔與安全帽穩固貼合。
 * - `chest` / `back`：分別位於 `spine_03` 前方 +13cm 與肩胛後方 -15cm。
 * - `hips`：`pelvis` 原點（收納件另由 `PropPlacement.stowed` 偏移至胯側）。
 * - `foot_r` / `foot_l`：對齊前掌著地點（bind pose 下 y ≈ 0.00m）。
 */
export const UBC_SOCKETS: Readonly<Record<SocketName, SocketBinding>> = {
  hand_r: {
    boneName: UBC_BONE_MAP.hand_r,
    offset: [-0.02, 0.08, 0],
    rotation: [Math.PI / 2, Math.PI, 0],
  },
  hand_l: {
    boneName: UBC_BONE_MAP.hand_l,
    offset: [0.02, 0.08, 0],
    rotation: [Math.PI / 2, Math.PI, 0],
  },
  head: {
    boneName: UBC_BONE_MAP.head,
    offset: [0, 0.13, 0.01],
    rotation: [0, 0, 0],
  },
  chest: {
    boneName: UBC_BONE_MAP.spine_03,
    offset: [0, 0.08, 0.13],
    rotation: [0, 0, 0],
  },
  back: {
    boneName: UBC_BONE_MAP.spine_03,
    offset: [0, 0.06, -0.15],
    rotation: [0, 0, 0],
  },
  hips: {
    boneName: UBC_BONE_MAP.pelvis,
    offset: [0, 0, 0],
    rotation: [0, 0, 0],
  },
  foot_r: {
    boneName: UBC_BONE_MAP.foot_r,
    offset: [0, 0.15, 0.02],
    rotation: [0, 0, 0],
  },
  foot_l: {
    boneName: UBC_BONE_MAP.foot_l,
    offset: [0, 0.15, 0.02],
    rotation: [0, 0, 0],
  },
} as const;

export function resolveBoneName(bones: BoneMap, semantic: SemanticBone): string {
  return bones[semantic];
}
