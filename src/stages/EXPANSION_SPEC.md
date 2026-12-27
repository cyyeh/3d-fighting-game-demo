# 新增 8 場地實作規格（場地架構與審查者 → 批次 A／B）

沿用 `src/stages/SPEC.md` 全部規則（§3 空間、§4 光影、§6 效能），本檔只列差異與定案。
規格來源（唯讀）：`src/data/stages.ts` 的 `STAGES[id]`；契約：`src/types/stage.ts`。

## 0. 所有權與交付

- 各批次只新增自己的 4 個場地檔（必要時另建 `src/stages/<stageFile>/` 私有子模組），並在 `src/stages/index.ts` 的 `EXPANSION_STAGE_BUILDERS` 各加一行登錄。
- 不改 `src/stages/common/`、`contracts.ts`、`test/stages/`、`licenses/stages.md`（缺共用工具請 @場地架構與審查者）。`STAGE_CONTRACTS` 的 `measured`／`licenseRefs` 與 fallback 移除由架構者第二階段完成。
- 優先 **零新增檔案**：只用下表既有 13 組貼圖＋程序化 DataTexture。真要補 CC0 1K JPG：放 `public/assets/stages/<stageId>/<asset>/{color,normal,roughness}.jpg`（邊長 ≤ 1024、JPEG q≈85），下載暫存 `./.stage-dl/` 用完刪除，交回時附 7 欄授權資料（ID 待架構者編號、名稱、作者、來源網址、授權、使用檔案、修改說明）。
- 交回時附 `STAGE_MEASURE=1 npx vitest run test/stages/measure.report.test.ts` 輸出中自己 4 張場地的 JSON。

## 1. 檔案與匯出

| stageId | 檔案 | 匯出 | 名稱前綴 | 批次 |
| --- | --- | --- | --- | --- |
| subway_station | `subwayStation.ts` | `buildSubwayStationStage` | `subway_` | A |
| auto_garage | `autoGarage.ts` | `buildAutoGarageStage` | `garage_` | A |
| substation | `substation.ts` | `buildSubstationStage` | `substation_` | A |
| night_market | `nightMarket.ts` | `buildNightMarketStage` | `market_` | A |
| boxing_gym | `boxingGym.ts` | `buildBoxingGymStage` | `boxing_` | B |
| coffee_roastery | `coffeeRoastery.ts` | `buildCoffeeRoasteryStage` | `roastery_` | B |
| lumber_mill | `lumberMill.ts` | `buildLumberMillStage` | `mill_` | B |
| chemistry_lab | `chemistryLab.ts` | `buildChemistryLabStage` | `lab_` | B |

型別 `StageBuilder`；`root.name = 'stage:<id>'`；`new OccluderSectorBuilder('<id>')`；`fog = new FogExp2(spec.fog.color, spec.fog.density)`；`exposure = spec.exposure`；`onCombatEvent` 必須實作。

## 2. 共用工具（`src/stages/common/`，本階段新增者標 ★）

- `arena.ts` `createArenaFloorAndBoundary`：地板圓盤＋12–12.8m 邊界環（u 沿圓周 × `boundaryRepeats`、v 內→外）。
- ★ `proceduralTextures.ts`
  - `createBoundaryBandTexture(tracker, { pattern, base, primary, secondary?, wear?, seed? })`，pattern：`tactile` `hazard` `dualLine` `inlay` `chalk` `ticks` `dashedBulbs`。
  - `createSignPanelTexture(tracker, { layout, width?, height?, background, ink[], border?, rows?, seed? })`，layout：`glyphRows` `routeMap` `gauges` `waveform` `neonFrame`。同一張設為 `map` 與 `emissiveMap`（emissive 白、用 `emissiveIntensity` 閃爍）。
  - `createDigitDisplayTexture(tracker, { maxChars, text, background, lit })` → `{ texture, setText }`：零配置重繪，只在秒數改變時呼叫 `setText`。
- 既有 `textures.ts`：`loadStageTexture`、**`loadStageNormal`（normal 一律經它）**、`createPuddleRoughnessTexture`（油漬／積水／汗漬遮罩）、`createHazardStripeTexture`、`createSoftParticleTexture`、`createCityWindowTexture`、`createNightSkyEquirectTexture`。
- ★ `sway.ts` `PendulumSwing.forInstances(mesh, pivots, opts)`／`.forObjects(objs, opts)`：阻尼單擺，擺角硬上限 `maxAmplitude`，`impulse(s)`、`update(dt)` 零配置。幾何以支點為原點往 -Y 建模。`pendulumWorstLowestY(pivotY, L, halfW)` 須 ≥ 9（r < 12.8 時）；外環擺盪物支點 r ≥ 12.8 + `pendulumWorstReach(L, halfW, maxAmp)`。
- ★ `occluders.ts`：`ringPose(theta, r)`（位置、朝心 yaw、切線、扇區）、`sectorCenterAngle(i)`、`minRingRadiusForSegments(n)`（n 段直牆弦中點 ≥ 12.8 的最小半徑；8 段 = 13.86m）、`OccluderSectorBuilder.emptySectors()`。
- ★ `materials.ts` `MaterialLibrary.sectorOpaque(params)`：遮擋扇區材質一律用它（獨立實例、強制 `transparent=false`、`depthWrite=true`、`opacity=1`）。
- ★ `particles.ts`：新增 `dust`（光束懸浮細塵／木屑，用 `origin.height` 填滿體積）與 `mist`（貼地冷霧，y 夾 0.02–0.6m）；新增 `tint: [r,g,b]`。
- `lighting.ts`：`kelvinToColor`、`configureSpotShadow`／`configureDirectionalShadow`、`buildsSecondaryLights`、`coreAccentGainForQuality`。`env.ts` `createEnvScene`。`rng.ts` `createRng`（禁用 `Math.random`）。

## 3. 各場地定案（光源名稱為測試契約，請照抄）

主光皆 `castShadow`（陰影 low 1024／medium、high 2048），型別與色溫照 `STAGES[id].lighting.key`。**核心光** = low 畫質保留的唯一補光（強度 × `coreAccentGainForQuality`），其餘為次要光（`buildsSecondaryLights(quality)` 為 false 時不建立，`update` 以 `if (light)` 保護）。

| stageId | 主光（名稱） | 核心光（low 保留） | 次要光 | 光源合計 |
| --- | --- | --- | --- | --- |
| subway_station | Spot 4000K `subway_key_ceiling_spot` | `subway_train_headlight_spot`（Spot 暖白，隨列車距離明暗） | `subway_gate_sensor_light`（Point #38C6B6） | 3 |
| auto_garage | Spot 5000K `garage_key_work_spot` | `garage_beacon_amber_spot`（Spot 琥珀，旋轉掃光） | `garage_toolwall_led_light`（Point 冷白） | 3 |
| substation | Spot 6000K `substation_key_ceiling_spot` | `substation_arc_flash_light`（Point 藍白，間歇脈動） | `substation_panel_status_light`（Point 紅綠交替） | 3 |
| night_market | Spot 3200K `market_key_lamp_spot` | `market_neon_pink_light`（Point #FF4F8B） | `market_neon_cyan_light`（Point #38E8FF） | 3 |
| boxing_gym | Spot 5600K `boxing_key_truss_spot` | `boxing_red_corner_spot`（Spot 暖紅） | `boxing_blue_corner_spot`（Spot 冷藍） | 3 |
| coffee_roastery | Directional 4500K `roastery_key_skylight_sun` | `roastery_roaster_fire_light`（Point #FF8A3D，呼吸） | `roastery_bar_pendant_light`（Point 暖黃） | 3 |
| lumber_mill | Directional 5200K `mill_key_side_sun` | `mill_saw_work_light`（Spot／Point 暖白） | 無（low = high = 2） | 2 |
| chemistry_lab | Spot 6500K `lab_key_cleanroom_spot` | `lab_reagent_glow_light`（Point #2EE6A6，脈動） | `lab_fumehood_blue_light`（Point 冷藍） | 3 |

既有貼圖複用（路徑相對 `public/assets/stages/`；授權 ID 見 `licenses/stages.md`）與程序化貼圖：

| stageId | 地板 | 主要結構／道具貼圖 | 程序化（STG-PROC） | 粒子（high） |
| --- | --- | --- | --- | --- |
| subway_station | `operating_room/epoxy_floor` 染 #C9CFD5、r 0.25（拋光花崗岩） | `kitchen/subway_tile`（方柱、壁面）、`shared/metal_brushed`（閘門、門框、護欄）、`shared/concrete_industrial`（隧道壁） | 邊界 `tactile`（#F2C94C／白）；`routeMap` 路線燈箱；`createDigitDisplayTexture` 列車倒數；月台門玻璃用深色高光不透明 | dust ≈ 400 |
| auto_garage | `shared/concrete_industrial` ＋ 油漬覆蓋層 `createPuddleRoughnessTexture`（乾 0.75／濕 0.12，材質 roughness = 1） | `construction_site/painted_steel_red`（舉升機、工具櫃）、`shared/metal_brushed`（鍍鉻工具、浪板牆染灰）、`shared/rust_steel`（屋架、廢油桶） | 邊界 `hazard`（#F2B705／#1B1F23）；`gauges` 空壓機壓力錶；洞洞板自繪 | steam／mist ≈ 250 |
| substation | `operating_room/epoxy_floor` 染 #3A4148、r 0.45；`construction_site/diamond_plate` 溝蓋 | `construction_site/painted_steel_red` 只取 normal＋roughness、color 用純色 #5E7468（灰綠變壓器）、`shared/concrete_industrial`（防爆牆）、`shared/metal_brushed` 染 #B87333（紅銅排） | 邊界 `hazard`（#F5C400／#1C2B3A）；`gauges`／`waveform` 配電盤；礙子用純色釉面 r 0.15 | sparks（tint 冰藍）≈ 300 ＋ dust ≈ 200 |
| night_market | `shared/concrete_industrial` 染 #2A2A30（柏油）＋ 積水覆蓋層（乾 0.55／濕 0.15） | `shared/rust_steel`（鐵皮攤架）、`shared/metal_brushed`（煎台）、`warehouse/brick_wall`（騎樓、人行道） | 邊界 `dashedBulbs`（#E8C547／#FFB347）；`neonFrame` 霓虹直招（粉／青／橘）；`glyphRows` 燈箱；`createCityWindowTexture` 遠景騎樓 | steam ≈ 350 |
| boxing_gym | `operating_room/hpl_wall` 染 #ECE8DF、r 0.85（帆布）＋ 汗漬遮罩 | `shared/metal_brushed` 染黑（桁架、圍繩扣環）；角柱護墊純色乙烯基 r 0.35；沙包純色皮革 r 0.6 | 邊界 `dualLine`（#C41E3A／#1E4FA3）；`createDigitDisplayTexture` 計時鐘；`glyphRows` 橫幅；中央低對比賽徽 | dust ≈ 500 |
| coffee_roastery | `kitchen/wood_oak` 染胡桃 #7A5134、r 0.45（人字拼可自繪色圖） | `warehouse/brick_wall`（牆柱）、`kitchen/copper_oxidized`（烘豆機銅件，r 0.3）、`shared/metal_brushed`（義式機、吧台） | 邊界 `inlay`（#C9A227，邊界材質 metalness 0.8）；`glyphRows` 黑板豆單 | steam ≈ 300 ＋ dust ≈ 400 |
| lumber_mill | `kitchen/wood_oak` 染 #8C5A35、r 0.88（鋪板）；外圈 `shared/concrete_industrial` 染褐（壓實泥地） | `warehouse/charred_wood` 染紅褐 #6E4A32（樹皮、風化木梁）、`shared/metal_brushed`（圓鋸片 r 0.28）、`shared/rust_steel`（集塵管） | 邊界 `chalk`（#8E2F25／#3A3A3A）；原木年輪截面自繪；白天天空 equirect／純色 | dust（tint [1, 0.8, 0.45] 木屑）≈ 700 |
| chemistry_lab | `operating_room/epoxy_floor` 染 #EEF3F5、r 0.18 | `operating_room/hpl_wall`（潔淨室庫板）、`shared/metal_brushed`（實驗台 r 0.22） | 邊界 `ticks`（#00D2FF／#143A52）；`waveform` 光譜螢幕；發光試劑柱 emissive；通風櫥玻璃用深色高光不透明 | mist（液氮冷霧）≈ 700 |

環境反應（`onCombatEvent`）建議：hit／guard_break／boundary_impact → 粒子 `triggerBurst`＋懸吊物 `impulse`（燈籠、沙包、吊鍊、吊燈）或積水 `normalScale` 漣漪；ko → 主題燈效（警示燈加速、霓虹閃爍、角燈頻閃、電弧大閃、試劑脈動）。

## 4. 紅線檢查清單（test/stages 會逐項驗）

1. 空間：r ≤ 12.8 的 structure／prop／overhead 一律 y ≥ 9（含 480 幀持續 KO 擺盪後）；12.8–20m 環帶非遮擋網格須「全部 y ≤ 1.2」或「全部 y ≥ 9」（同一網格不可同時含低矮與高空頂點）；backdrop 頂點 3D 距離 ≥ 25（動畫中亦然）；每個 Mesh／Points 都要 `setStageRole`。
2. 遮擋：跨 1.2–9m 的外環物件全進 `OccluderSectorBuilder`，**8 扇區全部非空**，材質用 `mats.sectorOpaque(...)`（新場地扇區材質一律 `transparent=false`，不得與非遮擋物或其他扇區共用；禁用 transmission）。動態遮擋件用 `addObject(sector, obj)`，其材質同樣每扇區獨立。
3. 光源：high 合計 = 1 + Σaccents（≤ 4），恰 1 盞 `castShadow`；不使用 RectAreaLight；medium 與 high 的貼圖請求序列與光源名稱完全相同。
4. low：normal 只經 `loadStageNormal`（low 回傳 null，零請求）；只保留主光＋核心光；粒子 `low ≤ 0.3 × high` 且 `low < medium < high`（用 `StageParticleEmitter` 的 baseCount 即自動成立）。
5. `update(dt)`：開頭 `if (!Number.isFinite(rawDt) || rawDt <= 0) return; const dt = Math.min(rawDt, 0.1);`，不得 `new`、不得建立陣列／閉包／字串樣板（數字顯示只在秒數改變時 `setText`）；暫存向量放模組層。
6. 效能：重複物件用 `InstancedMesh`，同材質靜態幾何 `mergeAndDispose`；扇區材質鍵 ≤ 4（8 × 4 = 32 draw call）。
7. 資源：所有 geometry／material／texture 經 tracker；不碰 scene／renderer／camera；程式與資產內不得出現 `http://`、`https://`、`//cdn`。

## 5. 每張場地預算配額（high 畫質；全域上限見 `STAGE_PERF_BUDGET`）

| 項目 | 配額 | 全域上限 |
| --- | --- | --- |
| 三角面 | ≤ 60,000 | 250,000 |
| Draw call | ≤ 70 | 120 |
| 動態光 | 見 §3 | 4 |
| 環境粒子（high 合計） | ≤ 1,200 | 1,500 |
| 程序化 DataTexture 邊長 | ≤ 512 | 2,048 |
| 場地檔案總量 fileBytes | ≤ 6 MiB | 40 MiB |

## 6. 自我驗證

```bash
npm run typecheck
npx vitest run test/stages/spatial.test.ts test/stages/lowQuality.test.ts test/stages/resourceDispose.test.ts test/stages/stages.test.ts
STAGE_MEASURE=1 npx vitest run test/stages/measure.report.test.ts   # 交回時附上自己 4 張的 JSON
```

在架構者寫入 `measured` 前，`stages.test.ts` 的「measured 完全一致」與 `assetsAndLicenses` 的 fileBytes 比對對新場地會失敗，屬預期；其餘（空間、遮擋、光源、low、dispose、600 幀穩定性）必須全綠。
