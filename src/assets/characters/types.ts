/**
 * 角色管線私有型別（只在 src/assets/characters/ 內與整合層使用；不屬於 src/types/ 共用契約）。
 * 設計說明見同目錄 PIPELINE.md。
 */

import type { Object3D, Vector3 } from 'three';
import type { ActionState, FighterId } from '../../types/combat';
import type {
  CharacterAssetContract,
  CharacterLoadOptions,
  CharacterRigInstance,
  RigPlayState,
  SocketName,
} from '../../types/assets';

// ---------------------------------------------------------------------------
// 標準化進度同步（擴充 RigPlayState，可加不可改）
// ---------------------------------------------------------------------------

/**
 * 整合層可額外傳入核心幀數據換算的同步點，讓動畫命中瞬間精準落在核心 active 幀。
 * - `syncMarkers[i]`：第 i 段命中的核心 active 起點標準化時間（startupFrames / totalFrames）。
 * - rig 以分段線性時間扭曲，把 clip 的 `impactMarkers[i]` 對到 `syncMarkers[i]`（0→0、1→1）。
 * - 未提供或段數不符 → 退回線性 `clipTime = progress × duration`。
 */
export interface SyncedRigPlayState extends RigPlayState {
  syncMarkers?: readonly number[];
}

/** 道具錨點：grip = 握持原點；tip = 作用端（鍋心、斧刃、噴嘴口、鑽頭尖、電擊板面）。 */
export type PropAnchor = 'grip' | 'tip';

/** 本模組實際回傳的實例（相容 CharacterRigInstance，整合層可選用擴充功能）。 */
export interface CharacterRigInstanceExt extends CharacterRigInstance {
  readonly assets: CharacterAssetContract;
  playState(state: SyncedRigPlayState, dtSeconds: number): void;
  /** 多人節流時，渲染器只在 playState 之後重傳骨骼貼圖。 */
  setSkeletonUploadThrottled?(active: boolean): void;
  /** 道具錨點世界座標（水柱、鑽頭火花、電擊弧光定位）；道具不存在時回傳 hand 掛載點。 */
  getPropAnchorWorldPosition(propId: string, anchor: PropAnchor, target?: Vector3): Vector3;
  /** 目前動作對應 clip 的命中標準化時間（已套用同步扭曲後的核心時間軸）。 */
  getImpactMarkers(action: ActionState): readonly number[];
  /**
   * 受擊／防禦瞬間回饋（整合層在核心 hit / guard 事件時呼叫）：短促的上半身後仰與
   * 白閃（hit）或冰藍邊緣光（guard），約 0.1 秒衰減，不影響動作時間軸。
   */
  pulseReaction(kind: 'hit' | 'guard', strength?: number): void;
  /** 目前已取出（activeIn）的道具 ID（唯讀即時檢視，動作切換時更新；需保存請複製）。 */
  getActiveProps(): readonly string[];
  /** 目前生效的邊緣光通道（除錯與測試用）。 */
  getRimChannel(): 'guard' | 'superArmor' | 'paralysis' | 'burn' | 'adrenaline' | 'meterFull' | 'none';
}

export type LoadCharacterRigExt = (
  fighterId: FighterId,
  options: CharacterLoadOptions,
) => Promise<CharacterRigInstanceExt>;

// ---------------------------------------------------------------------------
// 骨架語意對照（keyframe clip 與掛載點只用語意名，載入時換成 GLB 真實骨骼名）
// ---------------------------------------------------------------------------

export const SEMANTIC_BONES = [
  'root',
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'neck',
  'head',
  'clavicle_l',
  'upperarm_l',
  'lowerarm_l',
  'hand_l',
  'clavicle_r',
  'upperarm_r',
  'lowerarm_r',
  'hand_r',
  'thigh_l',
  'calf_l',
  'foot_l',
  'ball_l',
  'thigh_r',
  'calf_r',
  'foot_r',
  'ball_r',
] as const;
export type SemanticBone = (typeof SEMANTIC_BONES)[number];

/** 語意骨骼 → GLB 實際骨骼名（由資產工程師依選定 GLB 填寫，test/assets 驗證存在於 GLB）。 */
export type BoneMap = Readonly<Record<SemanticBone, string>>;

// ---------------------------------------------------------------------------
// 道具與服裝（manifest 私有欄位）
// ---------------------------------------------------------------------------

export interface LocalTransform {
  position?: readonly [number, number, number];
  /** 弧度，XYZ Euler。 */
  rotation?: readonly [number, number, number];
  scale?: number;
}

/**
 * 道具幾何慣例：原點 = 握持點，+Y = 沿握柄指向作用端，+Z = 打擊面／刃口／噴口朝向，單位公尺。
 */
export interface PropPlacement {
  propId: string;
  /** 在使用中掛載點下的微調（預設單位矩陣）。 */
  held?: LocalTransform;
  /** 在收納掛載點下的擺放（stowedSocket 存在時必填）。 */
  stowed?: LocalTransform;
  /** 作用端相對道具原點位置（公尺）。 */
  tip: readonly [number, number, number];
  /** 雙手道具：activeIn 期間於另一隻手額外顯示的對稱件（例：AED 第二片電擊板）。 */
  pairedSocket?: SocketName;
  /** activeIn 期間暫時收起的其他道具（例：電擊時收起手術刀）。 */
  hidesProps?: readonly string[];
}

/** 身體分區：依骨骼權重於載入時產生遮罩，同一 draw call 內混合皮膚與布料 PBR。 */
export const BODY_REGIONS = ['skin', 'top', 'bottom', 'shoes', 'gloves'] as const;
export type BodyRegion = (typeof BODY_REGIONS)[number];

export interface RegionMaterial {
  /** public/assets/characters/textures/ 下的貼圖組 ID（對應 licenses/characters.md 條目）。 */
  textureSet: string;
  /** 依 CharacterPalette 欄位著色；'none' = 保持貼圖原色（皮膚）。 */
  tint: 'primary' | 'secondary' | 'accent' | 'none';
  roughness?: number;
  metalness?: number;
}

/** 反光條等條帶：以角色本地高度（公尺，站姿）定義，由 shader 疊加。 */
export interface StripeBand {
  region: BodyRegion;
  centerY: number;
  width: number;
  color: 'accent' | 'silver';
}

/**
 * 露膚規則：骨骼權重分區時把下列部位改判為 skin（不設 = 長袖長褲、手部屬 gloves 區）。
 * 座標為基礎人形原生站姿模型空間（公尺，男性 1.82m／女性 1.775m 原生高度）。
 */
export interface BodyExposure {
  /** 赤手（手部改 skin，否則屬 gloves 區）。 */
  readonly hands?: boolean;
  /** 前臂外露（捲袖、短袖）。 */
  readonly forearms?: boolean;
  /** 上臂 |x| ≥ 此值外露（0 = 無袖背心；外科短袖 0.36）。 */
  readonly upperArmsFromX?: number;
  /** 腿部 y < 此值外露（短褲；鞋區固定為 y ≤ 0.14）。 */
  readonly legsBelowY?: number;
}

export interface OutfitSpec {
  /** 選用的基礎人形（public/assets/characters/base/ 下的檔名 ID）。 */
  baseBody: string;
  /** 露膚規則（見 BodyExposure）。 */
  exposure?: BodyExposure;
  regions: Readonly<Record<BodyRegion, RegionMaterial>>;
  stripes?: readonly StripeBand[];
  /** 蒙皮外殼件（圍裙、背心、口罩、工具腰帶…），由身體頂點子集外推產生、共用骨架。 */
  shells: readonly { id: string; region: BodyRegion | 'custom'; inflateMeters: number; material: RegionMaterial }[];
  /** 依體格縮放骨骼（例：worker 肩寬 clavicle 1.06）。 */
  boneScale?: Partial<Record<SemanticBone, number>>;
}

/** manifest 每位角色的完整條目（契約欄位 + 私有欄位）。 */
export interface CharacterManifestEntry {
  contract: CharacterAssetContract;
  bones: BoneMap;
  outfit: OutfitSpec;
  placements: readonly PropPlacement[];
}

/** 已解析、可複製的共享資源（同一 base GLB 只載入一次，ref-count 釋放）。 */
export interface SharedCharacterSource {
  readonly key: string;
  readonly template: Object3D;
  refCount: number;
}
