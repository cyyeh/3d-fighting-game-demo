/**
 * 場地契約：統一競技場幾何、鏡頭淨空、場地實例介面與效能預算。
 *
 * 規則：本檔對 `three` 只能 `import type`（執行期零依賴），核心可安全引用 ARENA_GEOMETRY。
 * 實作位於 `src/stages/`。
 */

import type { Color, Fog, FogExp2, Group, LoadingManager, Texture, WebGLRenderer } from 'three';
import { MAX_BATTLE_FIGHTERS, MIN_BATTLE_FIGHTERS, yawFromDirection } from './combat';
import type { CombatEvent, FighterId, FighterSlot, StageId, TeamId, Vec3 } from './combat';
import type { QualityTier } from './assets';

// ---------------------------------------------------------------------------
// 統一競技場幾何（4 張場地完全相同，戰鬥核心不需知道是哪張場地）
// ---------------------------------------------------------------------------

/**
 * 同心分區（皆以場地中心為圓心、y = 0）：
 * - r ≤ 12m：平坦圓形戰鬥區。角色腳底原點的水平距離不得超過此值（身體外緣最多到 12.4m）。
 * - 12m < r < 12.8m：邊界緩衝帶，只允許地面邊界標示（貼花、警示線、低於 5cm 的地面細節）。
 * - r ≥ 12.8m：裝飾與建築結構允許區（需同時遵守 CAMERA_CLEARANCE）。
 */
export const ARENA_GEOMETRY = {
  center: { x: 0, y: 0, z: 0 },
  floorY: 0,
  combatRadius: 12,
  decorationMinRadius: 12.8,
  /** 邊界緩衝帶內地面細節的最大高度（公尺）。 */
  boundaryMarkerMaxHeight: 0.05,
  /** 依 PlayerSlot 索引：P1 (-3.5, 0, 0)、P2 (+3.5, 0, 0)。 */
  spawnPoints: [
    { x: -3.5, y: 0, z: 0 },
    { x: 3.5, y: 0, z: 0 },
  ],
  /** 出生時面向：P1 面向 +X（yaw = π/2）、P2 面向 -X（yaw = -π/2），即互相面對。 */
  spawnFacingYaw: [Math.PI / 2, -Math.PI / 2],
} as const;

// ---------------------------------------------------------------------------
// 2–8 人環形出生點（docs/lan-8p-spec.md §3.1）
// ---------------------------------------------------------------------------

/** 單一參戰者的出生姿態。 */
export interface SpawnPose {
  readonly position: Readonly<Vec3>;
  readonly facingYaw: number;
}

/** 環形出生半徑上限（公尺）：遠離 12m 邊界，8 人相鄰間距約 4.6m。 */
export const RING_SPAWN_MAX_RADIUS = 6;

/** 出生環半徑：2 人 3.5m（= 既有 2P 出生點）、3 人 5.0m、4 人 5.5m、5–8 人 6.0m。 */
export function ringSpawnRadius(count: number): number {
  if (count <= MIN_BATTLE_FIGHTERS) return Math.abs(ARENA_GEOMETRY.spawnPoints[0].x);
  return Math.min(RING_SPAWN_MAX_RADIUS, 3.5 + 0.5 * count);
}

function snapMicro(v: number): number {
  const r = Math.round(v * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

/**
 * 依 FighterSlot 索引的出生姿態（純函式、決定性；座標四捨五入到 1e-6 m，全員面向場地中心）。
 * - 2 人且無分隊：逐值等於 ARENA_GEOMETRY.spawnPoints / spawnFacingYaw（既有 2P 完全不變）。
 * - ffa 3–8 人：環上第 k 位角度 θ = π − k·2π/n（x = R·cosθ、z = R·sinθ），slot 0 位於 −X。
 * - 分隊：A 隊（teamId 0）依 slot 序佔環位 0..N−1、B 隊佔 N..2N−1，整體旋轉使 A 隊弧心在 −X、B 隊弧心在 +X。
 * count 不在 2..8、或 teams 長度不符時丟 RangeError（程式錯誤）。
 */
export function arenaSpawnLayout(count: number, teams?: readonly TeamId[] | null): SpawnPose[] {
  if (!Number.isInteger(count) || count < MIN_BATTLE_FIGHTERS || count > MAX_BATTLE_FIGHTERS) {
    throw new RangeError(`arenaSpawnLayout: count must be an integer in [2, 8], got ${count}`);
  }
  if (teams != null && teams.length !== count) {
    throw new RangeError(`arenaSpawnLayout: teams.length ${teams.length} !== count ${count}`);
  }
  if (count === 2 && teams == null) {
    return [0, 1].map((i) => {
      const p = ARENA_GEOMETRY.spawnPoints[i as 0 | 1];
      return { position: { x: p.x, y: p.y, z: p.z }, facingYaw: ARENA_GEOMETRY.spawnFacingYaw[i as 0 | 1] };
    });
  }
  const radius = ringSpawnRadius(count);
  const step = (2 * Math.PI) / count;
  const ringIndex: number[] = [];
  let offset = 0;
  if (teams == null) {
    for (let i = 0; i < count; i += 1) ringIndex.push(i);
  } else {
    const teamA: number[] = [];
    const teamB: number[] = [];
    teams.forEach((t, slot) => (t === 0 ? teamA : teamB).push(slot));
    const order = [...teamA, ...teamB];
    for (let i = 0; i < count; i += 1) ringIndex[order[i]!] = i;
    offset = ((teamA.length - 1) / 2) * step;
  }
  const poses: SpawnPose[] = [];
  for (let slot = 0; slot < count; slot += 1) {
    const theta = Math.PI + offset - ringIndex[slot]! * step;
    const x = snapMicro(radius * Math.cos(theta));
    const z = snapMicro(radius * Math.sin(theta));
    poses.push({ position: { x, y: 0, z }, facingYaw: yawFromDirection(-x, -z) });
  }
  return poses;
}

/** 便於型別收斂：取出生姿態（slot 超出 count 時丟 RangeError）。 */
export function spawnPoseFor(slot: FighterSlot, count: number, teams?: readonly TeamId[] | null): SpawnPose {
  const pose = arenaSpawnLayout(count, teams)[slot];
  if (!pose) throw new RangeError(`spawnPoseFor: slot ${slot} >= count ${count}`);
  return pose;
}

/**
 * 單一動態鎖定鏡頭的開放視角淨空（整合層的鏡頭必須留在此範圍內，場地必須保持此範圍通透）：
 * - 鏡頭中心水平距離 ≤ orbitMaxRadius，高度介於 minHeight 與 maxHeight。
 * - decorationMinRadius ~ orbitMaxRadius 的環帶內：物件高度 ≤ lowPropMaxHeight；
 *   超過者（柱子、貨架、玻璃隔間…）必須在根節點 `userData[OCCLUDER_USERDATA_KEY] = true`
 *   並使用可獨立調整 opacity 的材質，讓整合層在遮擋鏡頭時淡出。
 * - r ≤ orbitMaxRadius 的正上方：天花板、吊掛物（無影燈、吊鉤、排煙罩）底面高度 ≥ overheadClearHeight。
 */
export const CAMERA_CLEARANCE = {
  orbitMaxRadius: 20,
  minHeight: 1.0,
  maxHeight: 8.0,
  lowPropMaxHeight: 1.2,
  overheadClearHeight: 9.0,
} as const;

/** 場地物件 userData 旗標：可被鏡頭遮擋淡出的高物件。 */
export const OCCLUDER_USERDATA_KEY = 'cameraOccluder';

export type ArenaGeometry = typeof ARENA_GEOMETRY;
export type CameraClearance = typeof CAMERA_CLEARANCE;

// ---------------------------------------------------------------------------
// 效能預算（單張場地，不含角色與戰鬥 VFX）
// ---------------------------------------------------------------------------

export interface StagePerformanceBudget {
  maxTriangles: number;
  maxDrawCalls: number;
  /**
   * 即時動態光源上限：PointLight / SpotLight / DirectionalLight / RectAreaLight 皆計入；
   * AmbientLight、HemisphereLight、LightProbe 與 envMap 不計。
   */
  maxDynamicLights: number;
  /** 投射陰影的光源上限（陰影貼圖 ≤ 2048）。 */
  maxShadowCastingLights: number;
  maxShadowMapSize: number;
  maxTextureSize: number;
  /** 場地環境粒子（餘燼、蒸氣、火花）同時存在數量上限。 */
  maxAmbientParticles: number;
  /** 場地全部檔案總大小上限（位元組）。 */
  maxFileBytes: number;
}

export const STAGE_PERF_BUDGET: Readonly<StagePerformanceBudget> = {
  maxTriangles: 250_000,
  maxDrawCalls: 120,
  maxDynamicLights: 4,
  maxShadowCastingLights: 1,
  maxShadowMapSize: 2048,
  maxTextureSize: 2048,
  maxAmbientParticles: 1500,
  maxFileBytes: 40 * 1024 * 1024,
};

export interface StageSceneStats {
  triangles: number;
  drawCalls: number;
  dynamicLights: number;
  shadowCastingLights: number;
  maxTextureSize: number;
  fileBytes: number;
}

// ---------------------------------------------------------------------------
// 場地清單與執行期實例
// ---------------------------------------------------------------------------

/** 每張場地的靜態資產清單（由場地工作緒提供，test/stages 驗證）。 */
export interface StageSceneContract {
  stageId: StageId;
  /** 必須直接引用 ARENA_GEOMETRY，不可自訂數值。 */
  arena: ArenaGeometry;
  cameraClearance: CameraClearance;
  /** 相對 `import.meta.env.BASE_URL`，例：'assets/stages/kitchen/'。 */
  assetBaseUrl: string;
  measured: StageSceneStats;
  /** licenses/stages.md 中的條目 ID。 */
  licenseRefs: readonly string[];
}

export interface StageLoadContext {
  /** 用於 PMREMGenerator 產生 envMap 與貼圖上傳。 */
  renderer: WebGLRenderer;
  quality: QualityTier;
  manager?: LoadingManager;
  signal?: AbortSignal;
}

/**
 * 已載入的場地。整合層負責：`scene.add(root)`、`scene.environment = envMap`、
 * `scene.background = background`、`scene.fog = fog`、`renderer.toneMappingExposure = exposure`。
 * 場地本身不得修改 scene / renderer / camera。
 */
export interface StageSceneInstance {
  readonly stageId: StageId;
  /** 場地根節點；中心於原點、地面 y = 0。 */
  readonly root: Group;
  /** PMREM 處理後的環境貼圖（PBR 反射主來源）。rebuildEnvironment() 後指向新貼圖（實作為 getter）。 */
  readonly envMap: Texture | null;
  /**
   * 以保留的程序化環境場景重新烘焙 envMap（webglcontextrestored 後由 BattleView 呼叫）：
   * 成功後才釋放舊 renderTarget／貼圖並改指新貼圖；烘焙失敗保留舊值不丟錯。dispose() 後 no-op、回傳 null。
   * 回傳目前 envMap。
   */
  rebuildEnvironment(renderer: WebGLRenderer): Texture | null;
  readonly background: Color | Texture | null;
  readonly fog: Fog | FogExp2 | null;
  /** 建議曝光（乘在 RENDER_CONVENTIONS.toneMappingExposure 上）。 */
  readonly exposure: number;
  /** 每個渲染幀呼叫，推進環境動態細節（火焰、蒸氣、警示燈、吊鉤擺盪…）。dt 為秒。 */
  update(dt: number): void;
  /**
   * 可選：場地對戰鬥事件做出環境反應（例：重擊震落灰塵、KO 時警示燈閃爍）。
   * 參數放寬為 2–8 人事件（2P 事件可直接傳入；既有以 `CombatEvent` 宣告的實作仍相容）。
   */
  onCombatEvent?(event: CombatEvent<FighterSlot>): void;
  /** 釋放所有幾何、材質、貼圖、envMap 與粒子。 */
  dispose(): void;
}

/** `src/stages/` 對外匯出的建立函式型別。 */
export type CreateStageScene = (stageId: StageId, context: StageLoadContext) => Promise<StageSceneInstance>;

// ---------------------------------------------------------------------------
// 場地視覺與氛圍靜態規格（資料見 src/data/stages.ts）
// ---------------------------------------------------------------------------

export interface StageLightSpec {
  /** 主光（唯一陰影光源）。 */
  key: { readonly type: 'directional' | 'spot'; readonly colorTemperatureK: number; readonly description: string };
  /** 其餘動態光（主光 1 + 各 count 總和 ≤ STAGE_PERF_BUDGET.maxDynamicLights）。 */
  accents: readonly { readonly description: string; readonly count: number }[];
  /** 環境光／envMap 氛圍描述。 */
  ambient: string;
}

export interface StageFogSpec {
  color: string;
  /** FogExp2 密度。0 = 不使用霧。 */
  density: number;
}

export interface StageVisualSpec {
  id: StageId;
  /** 繁體中文場地名。 */
  name: string;
  /** 主場職業。 */
  homeFighter: FighterId;
  description: string;
  /** 外環（r ≥ 12.8m）建築結構。 */
  structures: readonly string[];
  /** 主要 PBR 材質。 */
  materials: readonly string[];
  /** 戰鬥區地面（r ≤ 12m）材質。 */
  floor: string;
  /** 邊界緩衝帶（12–12.8m）標示。 */
  boundaryMarker: string;
  lighting: StageLightSpec;
  fog: StageFogSpec;
  background: string;
  /** 環境動態細節。 */
  dynamicDetails: readonly string[];
  /** 環境音（供音效工作緒）。 */
  ambientAudio: readonly string[];
  /** 主色票（hex）。 */
  palette: readonly string[];
  /** 建議曝光倍率。 */
  exposure: number;
}

/** 便於測試：判斷某水平座標是否在戰鬥區內。 */
export function isInsideCombatArea(position: Pick<Vec3, 'x' | 'z'>): boolean {
  return Math.hypot(position.x, position.z) <= ARENA_GEOMETRY.combatRadius;
}
