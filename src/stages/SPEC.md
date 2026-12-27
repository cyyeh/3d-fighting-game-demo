# src/stages 架構規格（架構師 → 實作者／審查者）

契約來源：`src/types/stage.ts`（不得修改）、`src/data/stages.ts`（視覺規格，唯讀）、`docs/architecture.md` §3.1／§3.4／§6。
可寫路徑僅限：`src/stages/`、`public/assets/stages/`、`licenses/stages.md`、`test/stages/`。

## 1. 檔案配置

```
src/stages/
  index.ts              對外唯一入口：createStageScene、buildStage、measureStage、STAGE_CONTRACTS
  contracts.ts          STAGE_CONTRACTS: Readonly<Record<StageId, StageSceneContract>>
  types.ts              場地工作緒私有型別（StageBuild、TextureSource、StageRole…）
  common/resources.ts   ResourceTracker：track(geometry|material|texture|renderTarget) / disposeAll()（冪等）
  common/textures.ts    BrowserTextureSource（TextureLoader + manager + BASE_URL）、程序化 DataTexture（條紋、髒污遮罩、雜訊）
  common/materials.ts   PBR 材質工廠（共用實例快取，依 key 取用）
  common/arena.ts       共用戰鬥地板圓盤 + 12–12.8m 邊界標示（4 張場地只換材質）
  common/env.ts         程序化 PMREM 環境場景（依 recipe 生成發光面板房間）
  common/particles.ts   Points 粒子系統（固定容量、環形緩衝、quality 倍率）
  common/occluders.ts   扇區化遮擋物群組工具
  common/rng.ts         mulberry32 固定 seed 亂數（場地內禁用 Math.random，確保 measured 穩定）
  kitchen.ts / warehouse.ts / operatingRoom.ts / constructionSite.ts   各自 export 一個 StageBuilder
```

## 2. API（私有型別放 `src/stages/types.ts`）

```ts
export type StageRole = 'floor' | 'boundaryMarker' | 'structure' | 'prop' | 'overhead' | 'backdrop' | 'particles';
// 每個 Mesh / InstancedMesh / Points 都要設 userData.stageRole（測試依此分類）

export interface TextureSource {
  /** relPath 相對 'assets/stages/'，例：'shared/metal_brushed/color.jpg'。同步回傳 Texture（影像稍後填入）。 */
  load(relPath: string, colorSpace: 'srgb' | 'linear'): Texture;
}
export interface StageBuildOptions { quality: QualityTier; textures: TextureSource }
export interface StageBuild {
  root: Group;                       // name = `stage:${id}`，中心原點、地面 y=0
  envScene: Scene;                   // 給 PMREM 的程序化環境場景（烘焙後即釋放）
  background: Color | Texture | null;
  fog: FogExp2 | null;               // 依 STAGES[id].fog
  exposure: number;                  // = STAGES[id].exposure
  update(dt: number): void;          // 內部 dt = min(dt, 0.1)
  onCombatEvent?(e: CombatEvent): void;
  tracker: ResourceTracker;
}
export type StageBuilder = (opts: StageBuildOptions) => StageBuild;

/** 純 three、無 DOM／WebGL，Node 測試可直接跑。 */
export function buildStage(id: StageId, opts: StageBuildOptions): StageBuild;
/** 實作 CreateStageScene。 */
export const createStageScene: CreateStageScene;
/** 測試用：可注入 textures 與 bakeEnv（PMREM 需要 WebGL，Node 以假實作替代）。 */
export function createStageSceneWith(id, ctx, deps: { textures?: TextureSource; bakeEnv?: (r: WebGLRenderer, s: Scene) => { texture: Texture; dispose(): void } }): Promise<StageSceneInstance>;
export function measureStage(root: Object3D): Omit<StageSceneStats, 'fileBytes'>;
```

createStageScene 流程：`signal?.throwIfAborted()` → BrowserTextureSource 收集 loadAsync promise → `buildStage` → `await` 全部貼圖（中途 abort：`tracker.disposeAll()` 後丟 `AbortError`）→ `PMREMGenerator.fromScene(envScene, 0.04)`、`pmrem.dispose()`、釋放 envScene → envMap = rt.texture（rt 交給 tracker）→ 回傳實例。
`dispose()`：冪等；`tracker.disposeAll()`（幾何、材質、貼圖、envMap RT、粒子）＋ `root.removeFromParent()`。場地不得碰 scene／renderer／camera。

## 3. 空間規範（test/stages 以世界座標頂點＋三角形邊中點檢查，InstancedMesh 逐 instance 套矩陣）

r = 水平距離 √(x²+z²)。
- floor：r ≤ 12.8 的頂點 y ∈ [-0.5, 0.001]，且戰鬥區頂面為 y = 0。
- boundaryMarker：所有頂點 y ≤ 0.05、r ≤ 12.8。
- structure／prop／overhead：
  - A. 不得有 r < 12.8 且 y < 9 的點。
  - B. 12.8 ≤ r < 20 的點，若物件祖先沒有 `userData.cameraOccluder = true`，則須「全部 y ≤ 1.2」或「全部 y ≥ 9」（跨越 1.2–9m 者必須是遮擋物）。
- backdrop（天幕、城市天際線）：所有頂點與原點 3D 距離 ≥ 25。
- particles：不限位置，計入粒子預算。
- 遮擋物：外環高物件切成 8 個 45° 扇區 Group，各設 `userData.cameraOccluder = true`，扇區使用**獨立材質實例**（不與非遮擋物共用），整合層可單獨淡出。環形牆分段弦長須使 r·cos(θ/2) ≥ 12.8。

## 4. 光影與 PBR 差異

| 場地 | 主光（唯一陰影） | 補光（總數 ≤ 4） | envScene recipe | 特色材質 |
| --- | --- | --- | --- | --- |
| kitchen | Spot 3500K 正上方 | 爐火 Point×2（閃爍）、出餐口暖光×1 | 暖白高亮面板，強化金屬反射 | 拉絲不鏽鋼 r0.3、亮面地鐵磚 r0.15、銅鍋 |
| warehouse | Directional 5000K 天窗斜射月光 | 燃燒槽 Point×1、旋轉警示 Spot×2 | 低照度冷灰 + 單側橘紅火光面板 | 風化紅磚 r0.9、鏽蝕鋼、積水混凝土 r0.05 遮罩 |
| operating_room | Spot 5800K 無影燈 | 走廊冷白×1、監視器青綠×1 | 明亮冷白均勻面板 | 環氧地坪 r0.2、清玻璃（transparent＋envMap，禁用 transmission）、醫療不鏽鋼 r0.2 |
| construction_site | Directional 7500K 冷藍月光 | 探照燈 Spot 4000K×2（掃動）、焊接閃光 Point×1（間歇） | 深藍夜空上半球＋地平線暖色城市光 | 紅防鏽漆工字鋼、鍍鋅鋼管、防滑花紋鋼板 |

- 光照採物理單位；色溫以 Kelvin→RGB 函式轉換。陰影貼圖：low 1024／medium 2048／high 2048，`shadow.bias` 與 `normalBias` 調整避免痤瘡。
- construction_site background：程序化 equirect DataTexture（漸層夜空＋星點）；城市燈海為 r 60–200m、y < 0 的 InstancedMesh（backdrop）。
- 粒子倍率：low 0.25／medium 0.7／high 1.0；high 時總量 ≤ 1500。
- low 畫質降載：不下載也不套用 normal 貼圖（`loadStageNormal` 回傳 null）；只保留陰影主光＋一盞核心氛圍光（強度 ×1.25 補償），其餘次要動態光不建立，`update()` 對省略的光源 null-safe。

## 5. 貼圖與授權

- 來源：ambientCG（CC0 1.0）、Poly Haven（CC0）。下載 1K JPG（必要時 2K，邊長 ≤ 2048），只保留 Color（sRGB）、NormalGL、Roughness（線性），必要時 Metalness／AO。
- 放置：共用 `public/assets/stages/shared/<assetId>/`，專屬 `public/assets/stages/<stageId>/`。檔名小寫底線。
- 下載只在工作樹內進行（例：`./.stage-dl/`，用完只刪該目錄），不寫 `/tmp` 或家目錄。
- `licenses/stages.md`：每筆 `### STG-<編號>`，欄位：ID、名稱、作者、來源網址、授權、使用檔案、修改說明。程序化資產列一筆 `STG-PROC`（本專案程序化生成）。
- 執行期網址：`import.meta.env.BASE_URL + 'assets/stages/' + relPath`；`src/stages/` 與 `public/assets/stages/` 內禁止出現 `http://`、`https://`、`//cdn`。

## 6. 效能

- 重複物件一律 InstancedMesh（灶台、鍋具、磚柱、鷹架管、玻璃板、燈具、城市大樓）；同材質靜態結構用 `BufferGeometryUtils.mergeGeometries` 合併（遮擋物按扇區合併）。
- 材質與幾何以快取共用；目標 draw call ≈ 60（上限 120），三角面 ≤ 250k（以 high 計）。
- `update(dt)` 不配置新物件（無 per-frame `new`），粒子用固定容量 BufferAttribute。

## 7. test/stages 驗證項目

1. registry：4 個 StageId 皆有 builder 與 `STAGE_CONTRACTS`；`arena === ARENA_GEOMETRY`、`cameraClearance === CAMERA_CLEARANCE`（參考相等）；`assetBaseUrl === 'assets/stages/<id>/'`。
2. 空間：§3 全部規則（以 quality 'high' 建置，RecordingTextureSource 回傳 `new Texture()`）。
3. 預算：`measureStage` 結果 ≤ STAGE_PERF_BUDGET，且與 `contract.measured` 完全相等；動態光數 = 1 + Σaccents.count ≤ 4；恰 1 盞 castShadow，mapSize ≤ 2048，主光類型符合 spec；粒子容量 ≤ 1500。
4. 資源：RecordingTextureSource 記錄的每個路徑存在於 `public/assets/stages/`；PNG／JPEG 標頭解析邊長 ≤ 2048；場地檔案總量 = measured.fileBytes ≤ 40MB；無外部網址、路徑不以 `/` 開頭。
5. 授權：licenseRefs 皆存在於 `licenses/stages.md` 且七欄齊全；`public/assets/stages/` 每個檔案都被某筆「使用檔案」列出；第三方授權為 CC0。
6. 生命週期：`createStageSceneWith`（假 bakeEnv）回傳實例後 `dispose()`，root 內所有 geometry／material／texture 與 envMap 皆收到 `dispose` 事件、root 無 parent、重複呼叫不拋錯；預先 abort 的 signal 會 reject 且不殘留資源。
7. 動態：`update(1/60)` 連跑 600 次及 `update(5)`（大 dt）後無 NaN、粒子數不超限；`onCombatEvent` 收到 `hit`、`guard_break`、`boundary_impact`、`ko` 事件不拋錯（建議反應：重擊晃動吊掛物／漣漪、KO 時警示燈或照明閃爍）。
