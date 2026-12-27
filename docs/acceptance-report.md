# 驗收報告（2026-12-27）

## 本輪驗收：12 職業 × 12 場地全量回歸驗收與缺陷修復（2026-12-27）

### 一、驗證門檻（最後一次程式碼修改後全新執行）

| 指令 | 退出碼 | 實測結果 |
| --- | --- | --- |
| `npm run typecheck` | `0` | TypeScript 嚴格型別檢查通過 |
| `npm test` | `0` | **63 檔通過、1 檔略過（共 64 檔）；1,155 項通過、1 項略過（共 1,156 項）**（6.31 s；唯一略過項目為預設停用、需設 `STAGE_MEASURE=1` 才執行的 `test/stages/measure.report.test.ts`；本輪新增 `test/render/shaderPrewarm.test.ts`、`test/ui/snapRail.test.ts` 並擴充 `test/render/battleView.test.ts`） |
| `npm run build` | `0` | 建置耗時 192 ms；維持獨立 `three` chunk（十進位 `kB` 對齊 `vite build`，並附精確位元組與二進位 `KiB`）：`dist/assets/three-D8HfcLHq.js` **686.86 kB**（gzip **172.63 kB**；686,861 bytes／670.76 KiB）、`dist/assets/index-whtC69zO.js` **735.43 kB**（gzip **213.00 kB**；735,431 bytes／718.19 KiB）、`dist/assets/index-CAt2HOCL.css` **67.30 kB**（gzip **12.44 kB**；67,304 bytes）、`dist/index.html` **2.26 kB**（gzip **1.15 kB**；2,264 bytes）；`dist/` 總體積 **15 MB**，bundle 不含 WebAssembly |
| `npm run e2e` | `0` | **193/193** 通過（634 s）；`1366×768` 桌機全量 12 職業 × 12 場地回歸、`medium` 畫質、零觸控覆層、12 職業展示台試演與鏡像異色、12 張場地實戰效能與 CPU 4× 降速、24 場重複開戰零 GPU 洩漏、`dist/assets/three-*.js` 拆分與實際載入檢核；全程套用預覽 CSP 與代理 12 併發 429 模擬（583 次請求、峰值併發 6、零 429） |
| `npm run e2e:mobile` | `0` | **426/426** 通過（409 s）；Chromium 5 種行動／平板視口（`844×390`、`780×320`、`390×844`、`1180×820`、`1024×768`）、12 職業橫滑／雙排選角列、12 場地網格與全 12 場地行動巡檢、新職業／新場地 BO3 完整對戰、CDP 真實多點觸控與捏合、行動 `low` 預算（DPR `1.0`／陰影 `512`／零 normal 貼圖）、全程零 `backdrop-filter`、context 恢復零 `INVALID_OPERATION`、D2／D3／D4 回歸；全程套用預覽 CSP 與代理 12 併發 429 模擬（296 次請求、峰值併發 6、零 429） |
| `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npm run e2e:mobile -- --engine=webkit`（選配補充・全量） | `0` | **423/423** 通過（376 s）；Playwright WebKit 27.2（WPE headless、`Apple GPU`、**完整模式 `full`** 涵蓋全部 5 行動／平板視口、12 場地巡檢、新職業 BO3 與結算 D2 回歸，覆蓋邊界與 40 ms p95 預算詳見第四節）；全程零 Console error、零 warning、零 `INVALID_OPERATION`、零 normal 貼圖、零 404／429（162 次請求、峰值併發 6） |

- **零錯誤門檻**：桌機 `e2e`（193/193）、行動 Chromium `e2e:mobile`（426/426）與行動 WebKit 全量（423/423）皆為**零 Console error、零 WebGL `INVALID_OPERATION`（含 warning）、零 `pageerror`、零 404／HTTP ≥ 400、零失敗請求、零 429、零外部網路請求（僅同源）**。
- **既有非遊戲警告**：Chromium 桌機（1 則）與行動 5 裝置（各 1 則，共 5 則）僅有來自預覽 CSP `sandbox` 指令本身之瀏覽器警告（`allow-scripts` 與 `allow-same-origin` 同時存在），與遊戲程式無關；WebKit 為 0 則警告。

---

### 二、12 職業 × 12 場地實測數據

> 註：測試主機 GPU 為 `ANGLE (NVIDIA Corporation, NVIDIA GB10/PCIe, OpenGL ES 3.2)`，明顯強於實機手機與一般筆電內顯，Chromium 60 FPS 為螢幕更新率上限，不代表實機效能；draw calls、三角面、像素量、GPU 資源成長、`low` 貼圖／陰影／`backdrop-filter` 預算與版面佈局則不受主機 GPU 影響。

#### 1. 桌機 12 職業 3D 展示台預覽、試演與鏡像異色（`1366×768`）

全部 12 職業在展示台皆成功渲染（draw calls `13–15`、三角形 `31,968–42,228`、亮度標準差 `41.4–54.9`）、逐職業點擊招式試演皆產生明顯動作變化（畫面差 `1.9–7.7`），且 Local PvP 鏡像對戰時 P2 皆正確顯示「P2 · 異色」並套用異色材質（12 職業異色畫面差 `3.74–17.06`，皆遠大於同角色靜態對照組 `0.17–2.26` 的 1.5 倍）：

| 職業 | 展示台 Draw Calls | 展示台三角形 | 展示台亮度 std | 招式試演差 | 鏡像異色差（對照組） |
| --- | --- | --- | --- | --- | --- |
| 中華主廚（`chef`） | 13 | 31,968 | 45.6 | 3.7 | **12.43**（0.25） |
| 消防員（`firefighter`） | 15 | 36,620 | 45.2 | 5.9 | **9.89**（0.97） |
| 外科醫師（`surgeon`） | 15 | 32,878 | 45.8 | 1.9 | **5.75**（2.26） |
| 建築工人（`worker`） | 13 | 32,640 | 42.4 | 7.2 | **5.12**（0.90） |
| 鎮暴警員（`police`） | 15 | 32,816 | 54.9 | 7.7 | **7.92**（0.17） |
| 汽修技師（`mechanic`） | 15 | 35,108 | 42.8 | 3.7 | **5.51**（0.28） |
| 高壓電工（`electrician`） | 15 | 35,404 | 45.0 | 4.0 | **15.38**（0.48） |
| 城市外送員（`courier`） | 13 | 37,592 | 41.8 | 4.4 | **4.47**（0.44） |
| 職業拳擊手（`boxer`） | 13 | 35,580 | 42.2 | 3.7 | **7.37**（0.44） |
| 精品咖啡師（`barista`） | 13 | 36,788 | 41.4 | 2.9 | **4.00**（0.23） |
| 伐木工（`lumberjack`） | 13 | 34,904 | 44.6 | 6.0 | **3.74**（0.65） |
| 化學研究員（`scientist`） | 15 | 42,228 | 51.6 | 5.8 | **17.06**（0.23） |

#### 2. 桌機 12 場地實戰效能與 CPU 4× 降速（`1366×768`、`medium`、陰影 `2048`）

12 張場地全程平均 **59.8–60.0 FPS**、p95 幀時間 **16.7–16.8 ms**、`> 33 ms` 幀數皆為 **0**；`chemistry_lab` 於 CPU 4× 降速下仍維持 **60.0 FPS**、p95 **16.7 ms**：

| 場地 | 實測對戰組合 | 載入時間 | 平均 FPS | p95 幀時間 | >33 ms 幀 | Draw Calls avg (max) | 三角面 avg (max) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 商用開放式廚房（`kitchen`） | 中華主廚 vs 汽修技師 | 738 ms | 59.8 | 16.8 ms | 0 | 65 (96) | 81.8k (85.6k) |
| 火場倉庫（`warehouse`） | 消防員 vs 高壓電工 | 710 ms | 60.0 | 16.8 ms | 0 | 70 (122) | 81.3k (88.3k) |
| 現代急診／手術室（`operating_room`） | 外科醫師 vs 城市外送員 | 556 ms | 60.0 | 16.7 ms | 0 | 64 (99) | 74.2k (78.0k) |
| 高空鋼構工地（`construction_site`） | 建築工人 vs 職業拳擊手 | 813 ms | 60.0 | 16.8 ms | 0 | 70 (96) | 76.3k (80.2k) |
| 深夜捷運月台（`subway_station`） | 鎮暴警員 vs 精品咖啡師 | 713 ms | 60.0 | 16.8 ms | 0 | 90 (131) | 74.7k (80.9k) |
| 改裝汽修廠（`auto_garage`） | 汽修技師 vs 伐木工 | 610 ms | 60.0 | 16.8 ms | 0 | 81 (115) | 78.4k (83.5k) |
| 變電所機房（`substation`） | 高壓電工 vs 化學研究員 | 680 ms | 60.0 | 16.8 ms | 0 | 68 (95) | 80.7k (87.5k) |
| 熱鬧夜市巷口（`night_market`） | 城市外送員 vs 中華主廚 | 492 ms | 60.0 | 16.8 ms | 0 | 66 (100) | 73.1k (79.7k) |
| 職業拳擊擂台館（`boxing_gym`） | 職業拳擊手 vs 消防員 | 541 ms | 60.0 | 16.7 ms | 0 | 71 (96) | 79.1k (83.0k) |
| 工業風咖啡烘焙館（`coffee_roastery`） | 精品咖啡師 vs 外科醫師 | 461 ms | 60.0 | 16.7 ms | 0 | 70 (92) | 74.2k (74.2k) |
| 原木鋸木廠（`lumber_mill`） | 伐木工 vs 建築工人 | 738 ms | 60.0 | 16.7 ms | 0 | 72 (99) | 77.2k (81.1k) |
| 現代化學實驗室（`chemistry_lab`） | 化學研究員 vs 鎮暴警員 | 462 ms | 60.0 | 16.7 ms | 0 | 81 (101) | 82.4k (90.5k) |
| **現代化學實驗室（CPU 4× 降速）** | 化學研究員 vs 鎮暴警員 | — | **60.0** | **16.7 ms** | **0** | 81 (119) | 81.4k (83.2k) |

#### 3. 行動 5 視口 × 12 場地實戰效能（`low` 畫質：DPR `1.0`、陰影 `512`、零 normal 貼圖、零 `backdrop-filter`）

Chromium 全 18 組量測皆達 **60.0 FPS**、p95 **16.7–16.8 ms**、`> 33 ms` 幀數 **0**、draw calls 平均 **40–61**（上限 80）、三角面最大 **64.3k–81.9k**（上限 100k）；WebKit 全量對應 18 組為 **39.1–55.8 FPS**、p95 **26–35 ms**、draw calls 平均 **44–57**、三角面最大 **64.3k–82.0k**：

| 視口／情境 | 場地 | Chromium（FPS／p95／calls avg(max)／tris max） | WebKit WPE（FPS／p95／calls avg(max)／tris max） |
| --- | --- | --- | --- |
| `844×390` 主對戰 | 深夜捷運月台（`subway_station`） | 60.0／16.8 ms／51 (82)／68.2k | 54.3／28 ms／53 (96)／71.8k |
| `844×390` CPU 4× | 深夜捷運月台（`subway_station`） | 60.0／16.7 ms／59 (81)／66.7k | —（WebKit 不支援 CDP CPU 降速） |
| `844×390` 結算換場 | 熱鬧夜市巷口（`night_market`） | 60.0／16.8 ms／53 (74)／64.3k | 53.1／28 ms／57 (101)／72.9k |
| `844×390` 巡檢 | 商用開放式廚房（`kitchen`） | 60.0／16.7 ms／48 (66)／77.1k | 55.8／28 ms／53 (82)／82.0k |
| `844×390` 巡檢 | 火場倉庫（`warehouse`） | 60.0／16.8 ms／48 (87)／79.1k | 40.7／32 ms／47 (62)／79.1k |
| `844×390` 巡檢 | 現代急診／手術室（`operating_room`） | 60.0／16.7 ms／52 (73)／66.8k | 39.1／35 ms／54 (80)／66.8k |
| `844×390` 巡檢 | 高空鋼構工地（`construction_site`） | 60.0／16.8 ms／55 (70)／69.6k | 52.6／32 ms／48 (68)／69.5k |
| `844×390` 巡檢 | 深夜捷運月台（`subway_station`） | 60.0／16.7 ms／61 (90)／73.1k | 42.6／32 ms／48 (65)／64.3k |
| `844×390` 巡檢 | 改裝汽修廠（`auto_garage`） | 60.0／16.7 ms／53 (85)／70.6k | 49.7／27 ms／53 (85)／75.5k |
| `844×390` 巡檢 | 變電所機房（`substation`） | 60.0／16.8 ms／40 (71)／75.5k | 45.8／30 ms／44 (63)／72.7k |
| `844×390` 巡檢 | 熱鬧夜市巷口（`night_market`） | 60.0／16.7 ms／48 (72)／67.5k | 48.9／28 ms／49 (70)／67.5k |
| `844×390` 巡檢 | 職業拳擊擂台館（`boxing_gym`） | 60.0／16.7 ms／53 (71)／68.3k | 51.0／26 ms／56 (77)／72.4k |
| `844×390` 巡檢 | 工業風咖啡烘焙館（`coffee_roastery`） | 60.0／16.8 ms／50 (65)／72.0k | 43.7／33 ms／52 (80)／70.5k |
| `844×390` 巡檢 | 原木鋸木廠（`lumber_mill`） | 60.0／16.8 ms／42 (49)／68.9k | 55.3／28 ms／52 (76)／72.1k |
| `844×390` 巡檢 | 現代化學實驗室（`chemistry_lab`） | 60.0／16.8 ms／58 (90)／76.3k | 51.4／32 ms／50 (62)／76.4k |
| `844×390` 觸控設定切回 | 職業拳擊擂台館（`boxing_gym`） | 60.0／16.8 ms／47 (68)／72.5k | 54.2／30 ms／51 (76)／73.3k |
| `780×320` 超矮橫屏 | 變電所機房（`substation`） | 60.0／16.7 ms／45 (70)／65.8k | 40.2／33 ms／53 (89)／70.3k |
| `1180×820` iPad Air | 現代化學實驗室（`chemistry_lab`） | 60.0／16.8 ms／54 (76)／81.9k | 54.8／29 ms／57 (82)／81.8k |
| `1024×768` Android 平板 | 工業風咖啡烘焙館（`coffee_roastery`） | 60.0／16.7 ms／51 (78)／71.4k | 50.8／29 ms／51 (75)／71.2k |

---

### 三、GPU 零洩漏與記憶體稽核（24 場重複開戰）

桌機 E2E（`e2e/acceptance.mjs`）以 12 張場地搭配涵蓋全部 12 職業的 12 組對戰重複執行 2 輪（共 **24 場**開戰→釋放迴圈）：

- **第 2 輪相較第 1 輪逐場地資源成長**：12 張場地每一張皆為 **`textures: 0`、`buffers: 0`、`geometries: 0`**（`worstGrowthSecondPass: { textures: 0, buffers: 0, geometries: 0 }`）。
- **JS Heap 穩定性**：24 場全量迴圈與對戰結束返回標題時，JS Heap 均穩定維持 **`45.2 MB`**，零階梯式成長。
- **返回標題釋放狀態**：`three.js` 統計降至 `geometries: 2, textures: 1`（底層 WebGL 存活 `gl.textures: 5, gl.buffers: 4`）。

---

### 四、多視口行動／平板覆蓋摘要與 WebKit 覆蓋範圍／實體 iOS 限制

#### 1. Chromium 5 視口覆蓋摘要（`426/426`）

| 裝置配置 | 視口／DPR／安全區 | 畫布與預算 | 核心驗收結果 |
| --- | --- | --- | --- |
| **iPhone 13 橫向** | `844×390`、DPR 3（左 47／右 47／下 21） | `low`、DPR `1.0`（`844×390`）、陰影 `512` | CDP 真實雙指捏合 ×2.5 與雙擊皆 `scale=1, offset=0`；12 職業單排橫滑選角列（高不遮擋展示台）與 3D 展示台 `298×230`（std 47.4）；12 張場地 2 欄網格、D3 操作列實色零透字、D4 零裁切；全 12 張場地開局構圖 P2 胸口 `x=586.9` 位於 9 鍵左緣 `x=617` 以左；搖桿 `138×138`、9 鍵 `56×44`、暫停鈕 `74×44` 與 16 個 HUD 元件零重疊；`subway_station` WebGL context 遺失→恢復亮度差 `0`（mean 108.6→108.6）、零 `INVALID_OPERATION`、恢復後搖桿 3.43 m；對戰直↔橫旋轉 ×2＋網址列伸縮（390→320→390）對齊、搖桿 1.19 m；滿氣必殺技＋新職業（鎮暴警員 vs 汽修技師）完整 BO3（2–0，KO 0.3×）；結算畫面於 `844×390`（`panelTop=14`）與 `780×320`（`panelTop=11`）皆零頂部裁切且 4 鈕免捲動可點（D2） |
| **iPhone 超矮橫屏** | `780×320`、DPR 3（左 47／右 47／下 21） | `low`、DPR `1.0`（`780×320`）、陰影 `512` | 完整流程（標題→模式→12 職業單排橫滑選角與 snap 捲動對齊→12 場地網格→變電所機房實戰→暫停選單）零重疊零裁切；3D 展示台 `284×185`（std 45.7）；緊湊觸控區（搖桿 `124×124`、9 鍵 `52×44`、暫停鈕 `68×44`）全在安全區內；開局構圖（變電所機房）：P2 胸口 `x=531.4` 位於 9 鍵左緣 `x=569` 以左；雙擊與 CDP 捏合 ×2.5 `scale=1, offset=0`；`substation` context 遺失→恢復亮度差 `1.1`（mean 62.6→62.4）、零 `INVALID_OPERATION`、搖桿 3.74 m；旋轉 ×2＋網址列伸縮（320→250→320）完整對齊、搖桿 3.48 m |
| **iPhone 13 直向** | `390×844`、DPR 3（上 47／下 34） | `low`、DPR `1.0`（`390×844`）、陰影 `512` | 直向選單引導可略過、12 職業單排橫滑列不遮擋 3D 展示台 `370×321`（std 47.8）；12 張場地 2 欄卡片零裁切（D4）且操作列實色不透字（D3）；原木鋸木廠（伐木工 vs 化學研究員）對戰直向自動暫停清空觸控，轉回橫向後引導關閉、繼續對戰搖桿位移 3.01 m |
| **iPad Air 橫向** | `1180×820`、DPR 2（上 24／下 20） | `low`、DPR `1.0`（`1180×820`）、陰影 `512` | 防雙擊／捏合、零 `backdrop-filter`、12 職業 2 排選角列不遮擋 3D 展示台 `624×574`（std 50.0）、12 張場地 3 欄網格 D3／D4 通過；現代化學實驗室（化學研究員 vs 職業拳擊手）搖桿 `164×164`、9 鍵 `66×52`、暫停鈕 `96×44`，搖桿 4.13 m、60.0 FPS |
| **Android 平板** | `1024×768`、DPR 2 | `low`、DPR `1.0`（`1024×768`）、陰影 `512` | 防雙擊／捏合、零 `backdrop-filter`、12 職業 2 排選角列不遮擋 3D 展示台 `532×541`（std 50.6）、12 張場地 2 欄網格 D3／D4 通過；工業風咖啡烘焙館（精品咖啡師 vs 伐木工）搖桿 `164×164`、9 鍵 `66×52`、暫停鈕 `96×44`，搖桿 4.65 m、60.0 FPS |

#### 2. WebKit 27.2（WPE headless）覆蓋範圍與實體 iOS 限制（如實載明）

- **已實際驗證（`e2e/artifacts/mobile-webkit/report.json`，`mode: "full"`，423/423，376 s）**：
  - 涵蓋全部 5 個行動／平板視口（`844×390`、`780×320`、`390×844`、`1180×820`、`1024×768`）、12 職業選角列、12 張場地行動巡檢、新職業完整 BO3（2–0）與必殺技、結算畫面 `844×390`／`780×320` D2 回歸（`panelTop=20, above=[]`）、D3／D4 回歸、開局 12 張場地構圖（`844×390` P2 `x=586.9 < 654`；`780×320` P2 `x=531.4 < 608`）、`subway_station` 與 `substation` `WEBGL_lose_context` 遺失→恢復（亮度差皆 `0`、恢復後搖桿 3.40 m／3.44 m、**零 Console error／零 warning／零 `INVALID_OPERATION`**）、旋轉 ×2＋網址列伸縮對齊、行動 `low` 預算與全畫面零 `backdrop-filter`、零 404／429（162 次請求、峰值併發 6）。
  - **幀時間門檻說明**：WebKit 引擎於 `e2e/mobile.mjs` 採 `frameP95Ms: 40`（Chromium 維持 `34 ms`）。原因為 WPE WebKit 計時精度僅至 `1 ms` 且觸控只能經 IPC 合成派送；額外診斷顯示遊戲 JS 每幀耗時 p95 僅約 `3 ms`、待機可達 `60 FPS`，而全量實測 18 組為 `39.1–55.8 FPS`、p95 `26–35 ms`（僅手術室一組 `35 ms` 超過 Chromium 的 `34 ms` 門檻）。
- **未覆蓋／限制（明確載明，不視為實機覆蓋）**：
  1. WebKit 不支援 CDP：觸控採合成 `PointerEvent(pointerType="touch")`（untrusted 事件，非硬體多指）；無法模擬原生雙指捏合手勢（僅以合成 `gesture*` 與雙指 `touch*` 驗證 `zoomGuard`）；無法以 CDP 注入安全區（實測留白為左 0／右 0／下 0），亦無法套用 CDP CPU 4× 降速。
  2. **未於實體 iOS 裝置實測**：真實 iOS Safari／Chrome 網址列動態伸縮、硬體多點觸控、實機行動 GPU 散熱降頻與實體喇叭 Web Audio 解鎖不在本機自動化覆蓋範圍內。

---

### 五、本輪實測缺陷修復與範圍外備註

#### 1. 本輪 QA 實測修復之 3 項缺陷

| 編號 | 現象與根因 | 修正檔案與作法 | 對應回歸測試 |
| --- | --- | --- | --- |
| **1** | 對戰途中觸發遮擋透明變體與畫面外材質之首次 shader 編譯，導致 67–417 ms 單幀卡頓（改裝汽修廠／職業拳擊擂台館掉至約 54 FPS） | `src/render/shaderPrewarm.ts`（新）、`src/render/battleView.ts`：開戰前對全場景網格與遮擋透明變體完成 shader 預熱 | `test/render/shaderPrewarm.test.ts`（新）、`test/render/battleView.test.ts`；桌機 12 場地皆 59.8–60.0 FPS、`>33 ms` 幀數 0 |
| **2** | 瀏海 iPhone 超矮橫屏（`780×320`）點選 12 職業選角卡後，被 CSS `scroll-snap` 拉回原位，導致汽修技師／精品咖啡師卡片半遮 | `src/ui/dom.ts`、`src/ui/screens/characterSelect.ts`：改用依 snap 點計算的捲動目標對齊卡片 | `test/ui/snapRail.test.ts`（新）；`e2e/mobile.mjs` 全視口逐一選角 12 職業皆完全捲入可視範圍 |
| **3** | 標題畫面副標末行產生孤字「防。」 | `src/styles/ui.css`：副標加入 `text-wrap: balance` 改善換行平衡 | 桌機與行動標題截圖確認 |

#### 2. 範圍外已知備註（本輪未動非 QA 範圍之美術／角色資產）

- **場地美術**：改裝汽修廠（`auto_garage`）與熱鬧夜市巷口（`night_market`）地面局部有較大片暗斑（屬場地美術材質配置）。
- **角色邊緣光**：`chill_slow` 與 `fortify` 狀態之腳環與 HUD 膠囊皆正常顯示，但角色材質 Fresnel 邊緣光尚未讀取此兩項旗標（屬 `src/assets/` 角色資產 `rigFx` 範圍）。

---

### 六、授權總表與推送前安全稽核

- **授權總表三份一致**：`LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 皆為 **42,542 bytes**，SHA-256 皆為：
  - `ee4b0ef33bd4cc093a40c0abc8101676dd8de320527e0b8906e08b4e32908036`
- **離線素材控管**：`public/assets/` 維持 **62 檔**（`characters/` 18 檔、`stages/` 44 檔，共 13 MB），12 職業 × 12 場地擴充零新增第三方二進位素材檔。
- **追蹤檔案安全與排除稽核**：
  - 掃描所有追蹤與未排除檔案：零 API Key、Token、私鑰或 `.env` 憑證。
  - 無超過 5 MB 之追蹤單檔。
  - `.gitignore` 已排除且 `git ls-files` 確認零追蹤 `node_modules/`、`dist/`、`e2e/artifacts/`、`pipeline/raw/`。
  - `package-lock.json` 完整存在，無 `*`／`latest` 浮動依賴；`.github/workflows/deploy-pages.yml` 已設定最小權限（`contents: read`、`pages: write`、`id-token: write`），官方 `actions/*` 維持既有主版本 tag（`@v5`/`@v6`/`@v7`）。

---

### 七、GitHub Pages 線上重部署與雙端實測（2026-12-27 已完成）

- **部署資訊**：
  - 線上網址：<https://cyyeh.github.io/3d-fighting-game-demo/>（`build_type: workflow`、`https_enforced: true`）
  - 12×12 主版本推送 commit：`3806ed56416654e9d64535412e497d1f870e433d`（`3806ed5`，推送至 `cyyeh/3d-fighting-game-demo` `main`）
  - GitHub Actions 工作流：`.github/workflows/deploy-pages.yml` Run **`52119163657`**（<https://github.com/cyyeh/3d-fighting-game-demo/actions/runs/52119163657>）— `build`（ID `161159783419`，40 s，含 `npm ci --include=dev`、`typecheck`、`npm test`、`npm run build`）與 `deploy`（ID `161160093614`，8 s）皆為 **`success`**。
- **線上 `LICENSES.md` 一致性**：
  - URL：`https://cyyeh.github.io/3d-fighting-game-demo/LICENSES.md`（HTTP `200`，`content-type: text/markdown; charset=utf-8`，42,542 bytes）
  - 線上 SHA-256：`ee4b0ef33bd4cc093a40c0abc8101676dd8de320527e0b8906e08b4e32908036`（與本機 `LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 逐位元組一致）
- **Playwright 線上 4 視口雙端實測（`35/35` 全數通過，34 s）**：

| 視口 | 實測新職業與新場地 | 3D 展示台實算繪 | 操作與開局驗證 | 資源與零錯誤檢核 |
| --- | --- | --- | --- | --- |
| **桌機 `1366×768`** | 鎮暴警員 vs 汽修技師 @ 深夜捷運月台（`subway_station`，開戰載入 2,889 ms） | `810×533`（calls 13、tris 31,968）；12 職業卡、12 場地卡 | 鍵盤移動 **1.82 m**＋出招有效；預設零觸控覆層 | 實際載入獨立 `three-D8HfcLHq.js`；48 次請求，零 Console error／`pageerror`／404／429／外部請求 |
| **行動橫向 `844×390`** | 高壓電工 vs 城市外送員 @ 變電所機房（`substation`，開戰載入 2,303 ms） | `372×246`（calls 9、tris 29,450）；12 職業卡、12 場地卡 | `low` 畫質（DPR `1.0`、陰影 `512`）；搖桿＋9 鍵顯示、開局 P2 胸口 `x=586.9 < 654`（不遮擋）；CDP 觸控搖桿移動 **2.65 m** | 零 `backdrop-filter`、零 normal 貼圖；42 次請求，零 Console error／`pageerror`／404／429／外部請求 |
| **行動超矮橫屏 `780×320`** | 職業拳擊手 vs 精品咖啡師 @ 熱鬧夜市巷口（`night_market`，開戰載入 2,619 ms） | `362×203`（calls 9、tris 29,450）；12 職業卡、12 場地卡 | `low` 畫質（DPR `1.0`、陰影 `512`）；搖桿＋9 鍵顯示、開局 P2 胸口 `x=531.4 < 608`（不遮擋）；CDP 觸控搖桿移動 **3.23 m** | 零 `backdrop-filter`、零 normal 貼圖；41 次請求，零 Console error／`pageerror`／404／429／外部請求 |
| **行動直向 `390×844`** | 伐木工 vs 化學研究員 @ 現代化學實驗室（`chemistry_lab`，開戰載入 775 ms） | `370×321`（calls 9、tris 29,450）；橫屏引導顯示並可略過 | 直向開戰自動暫停並阻擋觸控；模擬旋轉至橫向 `844×390` 點「繼續對戰」後，CDP 觸控搖桿移動 **2.66 m** | 零 normal 貼圖；38 次請求，零 Console error／`pageerror`／404／429／外部請求 |

- **線上實測邊界說明**：上述線上實測以 Playwright 無頭 Chromium（ANGLE / NVIDIA GB10）與 CDP 觸控完成，**未於實體 iOS 裝置實測**；真實 iOS Safari／Chrome 網址列動態伸縮、硬體多點觸控與實體喇叭 Web Audio 解鎖仍不在自動化覆蓋範圍內。

---

## 前次基準：首版 4 職業 × 4 場地實機試玩與效能最佳化（2026-12-27 歷史紀錄）

- **驗證結果**：`typecheck` exit 0、`npm test` 51 檔 552 項、`build` 拆出獨立 `three-D8HfcLHq.js`（686.86 kB）與應用主檔 `426.72 kB`、`e2e` 104/104、`e2e:mobile` 353/353、WebKit `--quick` 321/321。
- **效能最佳化成效**：行動 `low` DPR 由 `1.25` 封頂至 `1.0`（畫布像素量 −36.0%）、行動全程 0 次 normal 貼圖與 0 元件 `backdrop-filter`、修復 D1（WebGL context 遺失／恢復舊 GL handle 世代守門，消除 `INVALID_OPERATION`）、D2（`844×390`／`780×320` 結算頂部防裁切）、D3（選場地底列實色不透字）、D4（直向場地卡自適應不裁切）。
- **上次線上部署**：推送 `20cb2c7` 至 `main`，GitHub Actions `52083525702` build＋deploy 成功，線上 Chromium 40/40＋WebKit 28/28 通過。

---

## 首版交付與預覽相容修正紀錄（歷史基準）

- **網頁預覽空白頁**：`vite.config.ts` 的 `preview.allowedHosts` 與 `server.allowedHosts` 設為 `true`，放行外部網域預覽代理請求（附 `test/game/previewConfig.test.ts`）。
- **網頁預覽 CSP 擋下角色載入**：將 `ual_core.glb` 無損解壓為標準 glTF（移除 WASM meshopt 解碼器），`loader.ts` 改走 `TextureLoader`（`<img>` 載入 `blob:`），附 `test/game/previewCsp.test.ts` 並於 E2E 預設套用預覽 CSP。
- **預覽代理 429 併發限制**：新增 `src/assets/requestQueue.ts` 全域請求佇列（併發上限 6、退避重試最多 4 次），附 `test/assets/requestQueue.test.ts` 並於桌機與行動 E2E 預設模擬 12 併發上限（零 429）。

---

重跑方式：

```bash
npm run build && npm run e2e:all
# 選配 WebKit 全量（主機需具備 WebKit 系統依賴）
PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npm run e2e:mobile -- --engine=webkit
```

報告與截圖分別輸出至 `e2e/artifacts/`（桌機）、`e2e/artifacts/mobile/`（行動 Chromium）與 `e2e/artifacts/mobile-webkit/`（選配 WebKit）。
