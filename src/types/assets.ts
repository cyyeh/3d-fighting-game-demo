/**
 * 角色資產契約：統一比例尺、骨骼掛載點、動畫同步、Rig 實例介面與效能預算。
 *
 * 規則：本檔對 `three` 只能 `import type`（執行期零依賴），因此核心可安全引用本檔的常數
 * （例如 CHARACTER_SCALE.collisionRadius）。實作位於 `src/assets/characters/`。
 */

import type { LoadingManager, Object3D, Vector3 } from 'three';
import type { ActionState, AttackActionState, FighterId, TeamId } from './combat';

// ---------------------------------------------------------------------------
// 統一比例尺與渲染慣例（角色與場地共用）
// ---------------------------------------------------------------------------

/**
 * - 1 單位 = 1 公尺；+Y 向上；角色腳底原點於 y = 0。
 * - 模型面向 +Z（glTF 慣例），解剖學右側位於 -X。
 * - 站高約 1.75m（容差 ±0.08m）；基礎碰撞（受擊）膠囊半徑 0.4m、高度 = 站高。
 */
export const CHARACTER_SCALE = {
  unitsPerMeter: 1,
  standingHeight: 1.75,
  heightTolerance: 0.08,
  footOriginY: 0,
  forwardAxis: { x: 0, y: 0, z: 1 },
  upAxis: { x: 0, y: 1, z: 0 },
  collisionRadius: 0.4,
} as const;

export const QUALITY_TIERS = ['low', 'medium', 'high'] as const;
/** 畫質分級；一般筆電預設 medium。 */
export type QualityTier = (typeof QUALITY_TIERS)[number];

/**
 * 渲染器慣例（由整合層 `src/render/` 設定 WebGLRenderer；角色與場地素材依此製作）：
 * - outputColorSpace = SRGBColorSpace；baseColor / emissive 貼圖為 sRGB，normal / ORM 為線性。
 * - toneMapping = ACESFilmicToneMapping，基準曝光 1.0（場地可透過 StageSceneInstance.exposure 微調）。
 * - 光源強度採物理單位（three r155+ 預設：點光／聚光為 candela、平行光為 lux）。
 * - 陰影：PCFShadowMap（three r188 已移除 PCFSoftShadowMap，使用會出現警告），由場地提供唯一主陰影光源。
 */
export const RENDER_CONVENTIONS = {
  outputColorSpace: 'srgb',
  toneMapping: 'aces_filmic',
  toneMappingExposure: 1.0,
  physicalLightUnits: true,
  shadowMapType: 'pcf',
  maxPixelRatio: 2,
} as const;

// ---------------------------------------------------------------------------
// 骨骼掛載點
// ---------------------------------------------------------------------------

export const SOCKET_NAMES = ['hand_r', 'hand_l', 'head', 'chest', 'back', 'hips', 'foot_r', 'foot_l'] as const;
/** 必要掛載點：r / l 為角色解剖學左右。 */
export type SocketName = (typeof SOCKET_NAMES)[number];

export interface SocketBinding {
  /** 掛載的骨骼名稱（GLB 中實際名稱，例：'mixamorig:RightHand'）。 */
  boneName: string;
  /** 相對骨骼的位移（公尺，骨骼本地座標）。 */
  offset?: readonly [number, number, number];
  /** 相對骨骼的旋轉（弧度，XYZ Euler）。 */
  rotation?: readonly [number, number, number];
}

// ---------------------------------------------------------------------------
// 動畫同步
// ---------------------------------------------------------------------------

export interface AnimationClipBinding {
  /** GLB 內的 AnimationClip 名稱。 */
  clip: string;
  loop: boolean;
  /**
   * 根位移一律剝除（in-place）：角色位置與面向由戰鬥核心決定，
   * 動畫不得自行位移 root（垂直彈跳等視覺偏移可保留在 hips 以下）。
   */
  rootMotion: 'in_place';
  /** 招式命中瞬間在動作中的標準化時間（0–1），供對齊核心 active 幀與 VFX。 */
  impactMarkers?: readonly number[];
}

/** 自動鎖定下的方向性移動（前進、後退、左右平移）。 */
export interface DirectionalClipSet {
  forward: AnimationClipBinding;
  backward: AnimationClipBinding;
  left: AnimationClipBinding;
  right: AnimationClipBinding;
}

/**
 * 動畫驅動方式：
 * - normalized：以核心 ActionProgress.normalized（0–1）直接設定播放位置；頓幀時數值不變 → 凍結。
 *   有限長度動作（攻擊、受擊、倒地、起身…）一律使用。
 * - timestep：rig 自行以 dt × timeScale 推進；循環動作（idle / move / guard）使用，頓幀時 timeScale = 0。
 */
export type AnimationDrive =
  | { readonly mode: 'normalized'; readonly progress: number }
  | { readonly mode: 'timestep'; readonly timeScale: number };

export interface RigPlayState {
  action: ActionState;
  /** 對應 ActionProgress.instanceId；變更時代表需從頭重播（即使 action 相同）。 */
  actionInstance: number;
  drive: AnimationDrive;
  /** 角色本地座標的移動速度（m/s）：forward = 沿面向、right = 解剖學右方。供 move / dash 方向混合。 */
  locomotion?: { readonly forward: number; readonly right: number };
  /** 與前一動作的交叉淡入秒數（預設由 rig 決定，受擊類建議 ≤ 0.05）。 */
  fadeSeconds?: number;
}

/** 由整合層依 FighterState 每幀設定的視覺旗標。 */
export interface RigVisualFlags {
  visible: boolean;
  castShadow: boolean;
  /** 受擊白閃強度 0–1。 */
  hitFlash: number;
  /** 整體不透明度 0–1（濃煙掩護、KO 淡出）。 */
  opacity: number;
  superArmor: boolean;
  burn: boolean;
  paralysis: boolean;
  adrenaline: boolean;
  /** 12-expansion：低溫／油漬緩速（chill_slow）。選用，未實作的 rig 可忽略。 */
  chill?: boolean;
  /** 12-expansion：防禦減傷強化（fortify）。選用，未實作的 rig 可忽略。 */
  fortify?: boolean;
  /** 起身保護無敵閃爍。 */
  invulnerable: boolean;
  /** 滿氣光暈。 */
  meterFull: boolean;
  /** 2–8 人（選用）：腳下／頭頂辨識標記色（FIGHTER_SLOT_COLORS 或 TEAM_COLORS）；null／省略 = 不顯示。 */
  slotMarkerColor?: string | null;
  /** 2–8 人（選用）：次要細節減量（眉睫、非使用中收納裝飾）；見 CrowdPerformanceProfile。 */
  reducedDetail?: boolean;
}

export const CHARACTER_VARIANTS = ['primary', 'alternate'] as const;
/** 材質變體：鏡像戰時 P2 使用 alternate。 */
export type CharacterVariant = (typeof CHARACTER_VARIANTS)[number];

/**
 * 已載入且可放入場景的角色實例。
 * 整合層每幀：`root.position ← FighterState.position`、`root.rotation.y ← facingYaw`，
 * 然後呼叫一次 `playState(state, dt)`。
 */
export interface CharacterRigInstance {
  readonly fighterId: FighterId;
  readonly variant: CharacterVariant;
  /** 腳底原點、面向 +Z 的根節點（含骨架、網格與道具）。 */
  readonly root: Object3D;
  /** 實測站高（公尺）。 */
  readonly heightMeters: number;
  /** 每個渲染幀呼叫一次；dtSeconds 為真實渲染時間差（用於淡入淡出與 timestep 驅動）。 */
  playState(state: RigPlayState, dtSeconds: number): void;
  /** 取得掛載點世界座標；傳入 target 以避免配置記憶體。需在 root 世界矩陣更新後呼叫。 */
  getSocketWorldPosition(socket: SocketName, target?: Vector3): Vector3;
  /** 取得掛載點節點（VFX 可掛上拖尾、火焰等子物件）。 */
  getSocketObject(socket: SocketName): Object3D;
  setVisualFlags(flags: Partial<RigVisualFlags>): void;
  /** 釋放幾何、材質、貼圖與 AnimationMixer；之後不得再使用此實例。 */
  dispose(): void;
}

export interface CharacterLoadOptions {
  variant: CharacterVariant;
  quality: QualityTier;
  manager?: LoadingManager;
  signal?: AbortSignal;
}

/** `src/assets/characters/` 對外匯出的載入函式型別（同一角色可多次載入不同實例）。 */
export type LoadCharacterRig = (fighterId: FighterId, options: CharacterLoadOptions) => Promise<CharacterRigInstance>;

// ---------------------------------------------------------------------------
// 每位角色的資產清單（由角色資產工作緒提供）
// ---------------------------------------------------------------------------

export interface PropAttachment {
  /** 對應 CharacterVisualSpec.props[].id。 */
  propId: string;
  /** 使用中掛載點。 */
  socket: SocketName;
  /** 收納掛載點（未使用時）；未提供 = 恆在 socket。 */
  stowedSocket?: SocketName;
  /** 只在這些動作中移至 socket；未提供 = 恆在 socket。 */
  activeIn?: readonly ActionState[];
  /** GLB 內道具節點名稱或獨立道具檔網址（相對 BASE_URL）。 */
  source: { readonly nodeName: string } | { readonly url: string };
}

export interface MaterialVariantSpec {
  label: string;
  /** 變體所用貼圖組／材質名稱（實作自訂）。 */
  textureSet: string;
}

export interface CharacterAssetContract {
  fighterId: FighterId;
  /** 相對 `import.meta.env.BASE_URL` 的路徑，例：'assets/characters/chef/chef.glb'。 */
  modelUrl: string;
  /** 額外動畫檔（可選，與 modelUrl 共用骨架）。 */
  animationUrls?: readonly string[];
  heightMeters: number;
  /**
   * 受擊膠囊半徑一律使用 CHARACTER_SCALE.collisionRadius（0.4m）；本欄位型別鎖定為該常數，
   * 核心與模型不得各用一個半徑。
   */
  collisionRadius: typeof CHARACTER_SCALE.collisionRadius;
  sockets: Readonly<Record<SocketName, SocketBinding>>;
  /** 每個 ActionState 都必須有對應動畫（可共用同一 clip）。 */
  clips: Readonly<Record<ActionState, AnimationClipBinding>>;
  directionalClips?: { readonly move?: DirectionalClipSet; readonly dash?: DirectionalClipSet };
  props: readonly PropAttachment[];
  variants: Readonly<Record<CharacterVariant, MaterialVariantSpec>>;
  /** 實測數據（test/assets 以 CHARACTER_PERF_BUDGET 驗證）。 */
  measured: CharacterAssetStats;
  /** licenses/characters.md 中的條目 ID。 */
  licenseRefs: readonly string[];
}

// ---------------------------------------------------------------------------
// 效能預算（單角色，含所有綁定道具；目標：一般筆電 60 FPS、同屏 2 角色）
// ---------------------------------------------------------------------------

export interface CharacterPerformanceBudget {
  maxTriangles: number;
  maxDrawCalls: number;
  maxMaterials: number;
  maxBones: number;
  /** 單張貼圖最大邊長（像素）。 */
  maxTextureSize: number;
  maxSkinInfluencesPerVertex: number;
  /** 單角色 GLB + 貼圖檔案總大小上限（位元組）。 */
  maxFileBytes: number;
}

export interface CharacterAssetStats {
  triangles: number;
  drawCalls: number;
  materials: number;
  bones: number;
  maxTextureSize: number;
  fileBytes: number;
}

export const CHARACTER_PERF_BUDGET: Readonly<CharacterPerformanceBudget> = {
  maxTriangles: 40_000,
  maxDrawCalls: 8,
  maxMaterials: 6,
  maxBones: 100,
  maxTextureSize: 2048,
  maxSkinInfluencesPerVertex: 4,
  maxFileBytes: 12 * 1024 * 1024,
};

// ---------------------------------------------------------------------------
// 2–8 人自動降載檔位（docs/lan-8p-spec.md §5；實作於 characters／render／vfx／audio）
// ---------------------------------------------------------------------------

/** duel = 2 人（現行畫質完全不變）、squad = 3–4 人、crowd = 5–8 人。 */
export const CROWD_TIERS = ['duel', 'squad', 'crowd'] as const;
export type CrowdTier = (typeof CROWD_TIERS)[number];

export function crowdTierFor(fighterCount: number): CrowdTier {
  if (fighterCount <= 2) return 'duel';
  return fighterCount <= 4 ? 'squad' : 'crowd';
}

export interface CrowdPerformanceProfile {
  readonly tier: CrowdTier;
  /** 角色即時 castShadow（3+ 人關閉）。 */
  readonly characterCastShadow: boolean;
  /** 單一 InstancedMesh 腳底假陰影（1 draw call、最多 8 實例）。 */
  readonly blobShadows: boolean;
  /** 非焦點角色骨架／動畫更新頻率；焦點（本機、鎖定目標、觀戰跟隨）恆 60 Hz，位置與面向每幀插值。 */
  readonly nonFocusSkeletonHz: 60 | 30;
  /** 次要網格減量（RigVisualFlags.reducedDetail）。 */
  readonly reduceSecondaryMeshes: boolean;
  /** 單次粒子噴發倍率（乘在現行配方上）。 */
  readonly vfxEmissionScale: number;
  /**
   * VFX 總池限流：各家族物件池 caps 維持現行上限、不隨人數成長，滿池時回收最舊實例。
   * 角色狀態光環改為依欄位動態配置（2–8 角色），同樣受此上限約束。
   */
  readonly vfxPoolFixed: true;
  /** 場地遮擋射線條數上限（僅焦點角色）。 */
  readonly maxOcclusionRays: number;
  /** 同時發聲上限。 */
  readonly maxConcurrentVoices: number;
  /** 同一音效 cue 最短重播間隔（毫秒）；0 = 不節流。 */
  readonly sameCueMinIntervalMs: number;
}

export const CROWD_PERF_PROFILES: Readonly<Record<CrowdTier, CrowdPerformanceProfile>> = {
  duel: {
    tier: 'duel',
    characterCastShadow: true,
    blobShadows: false,
    nonFocusSkeletonHz: 60,
    reduceSecondaryMeshes: false,
    vfxEmissionScale: 1,
    vfxPoolFixed: true,
    maxOcclusionRays: 2,
    maxConcurrentVoices: 8,
    sameCueMinIntervalMs: 0,
  },
  squad: {
    tier: 'squad',
    characterCastShadow: false,
    blobShadows: true,
    nonFocusSkeletonHz: 30,
    reduceSecondaryMeshes: false,
    vfxEmissionScale: 0.7,
    vfxPoolFixed: true,
    maxOcclusionRays: 3,
    maxConcurrentVoices: 8,
    sameCueMinIntervalMs: 50,
  },
  crowd: {
    tier: 'crowd',
    characterCastShadow: false,
    blobShadows: true,
    nonFocusSkeletonHz: 30,
    reduceSecondaryMeshes: true,
    vfxEmissionScale: 0.45,
    vfxPoolFixed: true,
    maxOcclusionRays: 3,
    maxConcurrentVoices: 8,
    sameCueMinIntervalMs: 80,
  },
};

/**
 * 依人數與裝置取檔位：行動裝置（或 low 畫質）在 3+ 人時一律減量次要網格、噴發倍率再 ×0.7。
 * 2 人恆回傳 duel（既有畫面與效能基準完全不變）。
 */
export function crowdPerformanceProfile(
  fighterCount: number,
  device: { readonly mobile: boolean; readonly quality: QualityTier },
): CrowdPerformanceProfile {
  const base = CROWD_PERF_PROFILES[crowdTierFor(fighterCount)];
  if (base.tier === 'duel' || (!device.mobile && device.quality !== 'low')) return base;
  return { ...base, reduceSecondaryMeshes: true, vfxEmissionScale: base.vfxEmissionScale * 0.7 };
}

/** 2–8 人同職業辨識色（依 FighterSlot 索引；HUD 迷你血條、腳下標記、觀戰列共用）。 */
export const FIGHTER_SLOT_COLORS = [
  '#e8473b',
  '#3b82e8',
  '#f2b705',
  '#2fb36b',
  '#a45ee5',
  '#f07c2a',
  '#2ec4c9',
  '#e85aa8',
] as const;

/** 分隊色（依 TeamId 索引）：A 紅、B 藍。分隊格式中標記一律改用隊色。 */
export const TEAM_COLORS = ['#e8473b', '#3b82e8'] as const satisfies readonly [string, string];

/** 標記色：分隊用隊色，否則用欄位色。 */
export function fighterMarkerColor(slot: number, teamId?: TeamId | null): string {
  if (teamId === 0 || teamId === 1) return TEAM_COLORS[teamId];
  return FIGHTER_SLOT_COLORS[((slot % 8) + 8) % 8] ?? FIGHTER_SLOT_COLORS[0];
}

/**
 * 材質變體：同職業第 k 次出現（依 slot 序，0 起算）→ k 為偶數 primary、奇數 alternate。
 * 2 人時等同既有規則（鏡像戰 P2 用 alternate）；3 位以上同職業再以標記色區分。
 */
export function characterVariantForSlot(fighters: readonly FighterId[], slot: number): CharacterVariant {
  const id = fighters[slot];
  let k = 0;
  for (let i = 0; i < slot; i += 1) if (fighters[i] === id) k += 1;
  return k % 2 === 0 ? 'primary' : 'alternate';
}

// ---------------------------------------------------------------------------
// 角色外觀靜態規格（資料見 src/data/roster.ts）
// ---------------------------------------------------------------------------

export interface PropSpec {
  id: string;
  name: string;
  /** 對應戰鬥武器（FighterCombatProfile.weapons[].id）；純裝飾為 null。 */
  weaponId: string | null;
  socket: SocketName;
  stowedSocket?: SocketName;
  /** 只在這些招式中取出；未提供 = 恆持。 */
  activeIn?: readonly AttackActionState[];
  /** 道具最長邊尺寸（公尺）。 */
  approxLengthMeters: number;
  /** PBR 材質描述。 */
  materials: readonly string[];
}

export interface CharacterPalette {
  primary: string;
  secondary: string;
  accent: string;
}

export interface CharacterVisualSpec {
  /** 目標站高（需落在 standingHeight ± heightTolerance）。 */
  heightMeters: number;
  build: string;
  outfit: readonly string[];
  palette: CharacterPalette;
  /** 鏡像戰 alternate 變體配色。 */
  alternatePalette: CharacterPalette;
  props: readonly PropSpec[];
  /** 剪影辨識重點（遠景鏡頭也要一眼認出職業）。 */
  silhouette: string;
}
