# 驗收報告（2026-12-27）

## 本輪驗收：實機導向試玩除錯、行動畫面修正與跨模組效能最佳化（2026-12-27）

### 一、驗證門檻（最後一次程式碼修改後全新執行）

| 指令 | 退出碼 | 實測結果 |
| --- | --- | --- |
| `npm run typecheck` | `0` | TypeScript 嚴格型別檢查通過 |
| `npm test` | `0` | **51 檔、552 項** Vitest 單元與回歸測試全數通過（2.19 s；新增 GL handle 世代守門、`projectPointToCss` 構圖投影、D2／D3／D4 版面回歸等測試） |
| `npm run build` | `0` | 建置耗時 159 ms；已拆出獨立 `three` chunk（十進位 `kB` 對齊 `vite build`，並附精確位元組與二進位 `KiB`）：`dist/assets/three-D8HfcLHq.js` **686.86 kB**（gzip 172.63 kB；686,861 bytes／670.76 KiB）、`dist/assets/index-BoEONdjf.js` **426.72 kB**（gzip 135.61 kB；426,720 bytes／416.72 KiB）、`dist/assets/index-DJFkF5UV.css` **63.11 kB**（gzip 11.89 kB；63,115 bytes）、`dist/index.html` **2.26 kB**（gzip 1.15 kB）；bundle 不含 WebAssembly |
| `npm run e2e` | `0` | **104/104** 通過（348 s）；1366×768 桌機回歸、`medium` 畫質、零觸控覆層、重複開戰零 GPU 洩漏、`dist/assets/three-*.js` 拆分與頁面實際載入檢核；全程套用預覽 CSP 與代理 12 併發 429 模擬（244 次請求、峰值併發 6、零 429） |
| `npm run e2e:mobile` | `0` | **353/353** 通過（301 s）；Chromium 5 種行動／平板視口（`844×390`、`780×320`、`390×844`、`1180×820`、`1024×768`）、CDP 真實多點觸控與捏合、行動 `low` 預算（DPR `1.0`／陰影 `512`／零 normal 貼圖）、全程零 `backdrop-filter`、context 恢復零 `INVALID_OPERATION`、D2／D3／D4 回歸；全程套用預覽 CSP 與代理 12 併發 429 模擬（170 次請求、峰值併發 6、零 429） |
| `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npm run e2e:mobile -- --engine=webkit --quick`（選配補充） | `0` | **321/321** 通過（148 s）；Playwright WebKit 27.2（WPE headless、`Apple GPU`、快速模式涵蓋全部 5 行動／平板視口，覆蓋邊界詳見第四節）；全程零 Console error、零 warning、零 `INVALID_OPERATION`、零 normal 貼圖、零 404／429（143 次請求、峰值併發 6） |

- **零錯誤門檻**：上述桌機 `e2e`（104/104）、行動 Chromium `e2e:mobile`（353/353）與行動 WebKit 快速模式（321/321）皆為**零 Console error、零 WebGL `INVALID_OPERATION`（含 warning）、零 `pageerror`、零 404／HTTP ≥ 400、零失敗請求、零 429、零外部網路請求（僅同源）**。
- **既有非遊戲警告**：Chromium 桌機（1 則）與行動 5 裝置（各 1 則，共 5 則）僅有來自預覽 CSP `sandbox` 指令本身之瀏覽器警告（`allow-scripts` 與 `allow-same-origin` 同時存在），與遊戲程式無關；WebKit 為 0 則警告。
- **預覽相容備註**：本工作樹內因保留本輪試玩產物（git 忽略目錄 `e2e/artifacts/`），未另行觸發 Harness Relay 單檔快照 `preview_verify`；預覽相容性已由 `npm run e2e` 與 `npm run e2e:mobile` 直接啟動 `vite preview` 並套用真實預覽 CSP、外部網域 Host 200 存取與 12 併發代理 429 模擬完整驗證。

---

### 二、跨模組效能最佳化前後實測數據對比

基準（最佳化前）取自上一輪同主機同環境驗收紀錄（2026-12-27，Playwright 1.66.1 無頭 Chromium，ANGLE / NVIDIA GB10 OpenGL ES 3.2）；最佳化後取自本輪最後修改後全新實測（`e2e/artifacts/report.json` 與 `e2e/artifacts/mobile/report.json`）。

#### 1. 畫素預算、套件拆分、貼圖載入與記憶體／洩漏檢核

| 指標 | 最佳化前（上輪基準） | 最佳化後（本輪全新實測） | 變化與驗證結果 |
| --- | --- | --- | --- |
| 行動 `low` DPR 上限 | `1.25` | **`1.0`** | 封頂 DPR `1.0`，陰影維持 `512` |
| `844×390` 畫布解析度／像素量 | `1055×487`（513,785 px） | **`844×390`（329,160 px）** | **−36.0%**（`390×844`、`1180×820`、`1024×768` 亦同幅 −36.0%；新增 `780×320` 為 `780×320` = 249,600 px） |
| JS 生產建置 chunk 拆分（`vite build` 十進位 `kB`） | 單一主檔 `1,099.39 kB`（gzip `302.71 kB`） | **`three-D8HfcLHq.js` `686.86 kB`**（gzip `172.63 kB`；686,861 B／670.76 KiB）＋**`index-BoEONdjf.js` `426.72 kB`**（gzip `135.61 kB`；426,720 B／416.72 KiB） | 應用主 chunk 降至 **426.72 kB**（**−61.2%**），`three` 獨立長期快取；桌機 E2E 實證兩者皆拆出並實際載入 |
| CSS 大小 | `51.92 kB`（gzip `10.40 kB`） | `63.11 kB`（gzip `11.89 kB`；63,115 B） | 新增超矮橫屏斷點、防縮放與 D2／D3／D4 版面修正 |
| 行動 `low` 貼圖載入精簡 | 仍隨場地／角色載入 normal 貼圖（4 裝置共 190 次請求） | **全程 0 次 normal 貼圖請求**（5 裝置含超矮橫屏僅 170 次請求；WebKit 5 裝置 143 次請求） | 行動端零 normal 下載與顯存佔用（對照：桌機 `medium` 維持載入 17–21 張 normal） |
| 行動端 `backdrop-filter` | 選單／HUD 疊加玻璃模糊 | **全畫面 0 元件使用 `backdrop-filter`** | 標題、選角、選場地與對戰畫面掃描皆為 `[]` |
| 桌機重複開戰 GPU 洩漏迴圈（4 場地 × 2 輪共 8 場） | 第 2 輪成長 `0 / 0 / 0`；回標題 `geometries: 2, textures: 1` | **第 2 輪成長 `textures: 0`、`buffers: 0`、`geometries: 0`**；JS heap 8 場全程穩定 **`29.8 MB`**；回標題 `geometries: 2, textures: 1`（`gl.textures: 5, gl.buffers: 4`） | 零 GPU 資源洩漏、零 JS 堆積成長 |

#### 2. 各視口與場地實戰效能對比（FPS、p95 幀時間、Draw Calls、三角面）

> 註：測試主機 GPU（ANGLE / NVIDIA GB10）明顯強於實機手機與一般筆電內顯，Chromium 幀率多觸及 60 FPS 上限，FPS 僅供回歸參考；draw calls、三角面、像素量與 `low` 貼圖／陰影／`backdrop-filter` 預算則不受主機 GPU 影響。

| 視口／畫質（引擎） | 場地 | 最佳化前（FPS／p95／calls avg／tris） | 最佳化後（FPS／p95／calls avg(max)／tris max） |
| --- | --- | --- | --- |
| **桌機 1366×768 `medium`**（Chromium） | 廚房 | 59.8 FPS／16.7 ms／61 (99)／82.4k avg | **59.8 FPS**／**16.7 ms**／64 (99)／82.8k avg（89.4k max） |
| **桌機 1366×768 `medium`**（Chromium） | 火場倉庫 | 59.6 FPS／16.7 ms／65 (98)／76.1k avg | **59.5 FPS**／**16.8 ms**／**56 (94)**／75.6k avg（79.9k max） |
| **桌機 1366×768 `medium`**（Chromium） | 手術室 | 59.7 FPS／16.7 ms／67 (102)／72.3k avg | **59.7 FPS**／**16.8 ms**／67 (105)／72.3k avg（76.7k max） |
| **桌機 1366×768 `medium`**（Chromium） | 高空鋼構工地 | 59.9 FPS／16.7 ms／69 (107)／76.9k avg | **59.8 FPS**／**16.8 ms**／68 (103)／77.1k avg（84.1k max） |
| **桌機 1366×768 `medium` CPU 4×**（Chromium） | 高空鋼構工地 | 60.0 FPS／16.7 ms／63 (94)／77.5k avg | **60.0 FPS**／**16.7 ms**／68 (118)／76.9k avg（81.1k max） |
| **手機橫向 844×390 `low`**（Chromium） | 廚房 | 59.6 FPS／16.7 ms／54／—（DPR 1.25） | **59.5 FPS**／**16.8 ms**／54 (91)／80.4k（DPR 1.0；CPU 4×：**60.0 FPS**／16.7 ms／47 (77)） |
| **手機橫向 844×390 `low`**（Chromium） | 手術室 | —（上輪未量測） | **60.0 FPS**／**16.7 ms**／54 (85)／67.3k |
| **手機橫向 844×390 `low`**（Chromium） | 高空鋼構工地 | 59.8 FPS／16.7 ms／64／—（DPR 1.25） | **59.2 FPS**／**16.7 ms**／**60 (95)**／74.0k（DPR 1.0） |
| **超矮橫屏 780×320 `low`**（Chromium） | 火場倉庫 | —（本輪新增視口） | **59.5 FPS**／**16.7 ms**／50 (79)／72.8k（DPR 1.0） |
| **iPad Air 1180×820 `low`**（Chromium） | 高空鋼構工地 | 59.6 FPS／16.7 ms／56／68.1k（DPR 1.25） | **59.9 FPS**／**16.8 ms**／56 (86)／72.2k（DPR 1.0） |
| **Android 平板 1024×768 `low`**（Chromium） | 火場倉庫 | 59.9 FPS／16.7 ms／47／70.8k（DPR 1.25） | **59.8 FPS**／**16.8 ms**／46 (74)／70.0k（DPR 1.0） |
| **WebKit 27.2 快速模式 `low`**（WPE headless） | 5 視口實戰 | —（本輪新增引擎） | 844 廚房 48.7 FPS（p95 32 ms、calls 45）／844 手術室 57.4 FPS（p95 26 ms、calls 53）／780 倉庫 41.8 FPS（p95 32 ms、calls 52）／1180 工地 42.9 FPS（p95 31 ms、calls 54）／1024 倉庫 44.3 FPS（p95 29 ms、calls 56） |

> 註：上述為 E2E 完整戰鬥錄製（含角色攻擊與粒子特效）；另在實機試玩隊長的 6 秒靜態／自動對打基準（`e2e/artifacts/playtest/DEFECTS.md`）中，844×390 `low` 四場地 draw calls 平均為 48–52（廚房 48、火場倉庫 49、手術室 49、工地 52），780×320 `low` 為 47–58。

---

### 三、多視口行動／平板 E2E 覆蓋摘要（Chromium `353/353`）

| 裝置配置 | 視口／DPR／安全區 | 畫布與預算 | 本輪新增與核心驗收結果 |
| --- | --- | --- | --- |
| **iPhone 13 橫向** | `844×390`、DPR 3（左 47／右 47／下 21） | `low`、DPR `1.0`（`844×390`）、陰影 `512` | CDP 真實雙指捏合 ×2.5 與雙擊皆維持 `scale=1, offset=0`（送出失敗即判失敗）；選角 3D 展示台 `298×232`（std 47.4）並於 180／360 ms 驗證試演；選場地 D3 操作列實色零透字、D4 零裁切；開局構圖（廚房與工地）：P2 胸口 `x=586.9` 位於 9 鍵左緣 `x=617` 以左；搖桿 `138×138`、9 鍵 `56×44`、暫停鈕 `74×44` 與 16 個 HUD 元件零重疊；廚房 WebGL context 遺失→恢復亮度差 `0`（mean 118.4→118.4）、零 `INVALID_OPERATION`、恢復後搖桿 1.17 m；對戰中直↔橫旋轉 ×2＋網址列伸縮（390→320→390）畫布／容器／`--app-vv-*` 完整對齊、搖桿 3.93 m；360° 8 方向連續旋轉、三指並行與 `pointercancel`／暫停防卡鍵；滿氣必殺技＋完整 BO3（2–0，KO 0.3×）；結算畫面於 `844×390`（`panelTop=14`）與 `780×320`（`panelTop=11`）皆零頂部裁切且 4 顆按鈕免捲動可點（D2 回歸） |
| **iPhone 超矮橫屏（本輪新增）** | `780×320`、DPR 3（左 47／右 47／下 21） | `low`、DPR `1.0`（`780×320`）、陰影 `512` | 完整端對端流程（標題→模式→選角→選場地→火場倉庫實戰→暫停選單）零重疊零裁切；選角 3D 展示台 `284×186`（std 45.7）；緊湊觸控區（搖桿 `124×124`、9 鍵 `52×44`、暫停鈕 `68×44`）全在安全區內；開局構圖（火場倉庫）：P2 胸口 `x=531.4` 位於 9 鍵左緣 `x=569` 以左；雙擊與 CDP 捏合 ×2.5 `scale=1, offset=0`；倉庫 context 遺失→恢復亮度差 `0`（mean 42.5→42.5）、零 `INVALID_OPERATION`、搖桿 1.69 m；旋轉 ×2＋網址列伸縮（320→250→320）完整對齊、搖桿 3.41 m |
| **iPhone 13 直向** | `390×844`、DPR 3（上 47／下 34） | `low`、DPR `1.0`（`390×844`）、陰影 `512` | 直向選單引導可略過、3D 展示台 `370×321`（std 47.7）；選場地 4 張卡片零裁切（D4 回歸）且操作列不透字（D3 回歸）；對戰直向自動暫停清空觸控，轉回橫向後引導關閉、繼續對戰搖桿位移 3.98 m |
| **iPad Air 橫向** | `1180×820`、DPR 2（上 24／下 20） | `low`、DPR `1.0`（`1180×820`）、陰影 `512` | 防雙擊／捏合、零 `backdrop-filter`、展示台 `624×619`、D3／D4 通過；工地實戰搖桿 `164×164`、9 鍵 `66×52`、暫停鈕 `96×44`，搖桿 3.47 m、59.9 FPS |
| **Android 平板** | `1024×768`、DPR 2 | `low`、DPR `1.0`（`1024×768`）、陰影 `512` | 防雙擊／捏合、零 `backdrop-filter`、展示台 `532×581`、D3／D4 通過；火場倉庫實戰搖桿 `164×164`、9 鍵 `66×52`、暫停鈕 `96×44`，搖桿 3.47 m、59.8 FPS |

---

### 四、Chromium vs. WebKit 27.2 雙引擎試玩與自動化覆蓋範圍（如實載明）

- **Chromium（Playwright 1.66.1 Chrome 161，ANGLE / NVIDIA GB10）**：
  - 完整涵蓋桌機 `1366×768`（`104/104`）與全部 5 種行動／平板視口（`353/353`），含 CDP 真實多點觸控、CDP `Input.synthesizePinchGesture` 真實捏合（送出失敗直接判失敗）、CDP 安全區模擬、完整 BO3 與 `844×390`／`780×320` 結算版面 D2 回歸。
  - 第一階段實機試玩另對 6 視口 × 全 4 職業 × 全 4 場地完成獨立巡檢（`e2e/artifacts/playtest/DEFECTS.md`）。
- **WebKit 27.2（WPE headless、linux-arm64、`Apple GPU`）**：
  - 執行環境：主機無 `sudo`，將缺少之非 ESM 系統函式庫（`libavif16`、`libgstreamer-plugins-bad1.0-0`、`libgav1-1`、`libyuv0`、`libnice10`）解壓至 `~/.cache/ms-playwright/webkit-2413/minibrowser-{wpe,gtk}/sys/lib`，並以 `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1` 啟動（WebGL 2 可用）。
  - **已實際驗證（`e2e/artifacts/mobile-webkit/report.json`，`mode: "quick"`，321/321，148 s）**：涵蓋全部 5 個行動／平板視口（`844×390`、`780×320`、`390×844`、`1180×820`、`1024×768`），包含行動 `low` 預算（DPR `1.0`／陰影 `512`／零 normal 貼圖）、3D 展示台實算繪、D3／D4 選場地回歸、開局構圖（`844×390` P2 `x=586.9 < 654`；`780×320` P2 `x=531.4 < 608`）、廚房與火場倉庫 `WEBGL_lose_context` 遺失→恢復（`lost: true`、亮度差皆 `0`、恢復後搖桿 4.13 m／3.65 m、**零 Console error／零 warning／零 `INVALID_OPERATION`**）、旋轉 ×2＋網址列伸縮對齊、8 方向搖桿與三指／`touchcancel` 防卡鍵、全畫面零 `backdrop-filter`、零 404／429。
  - **未覆蓋／限制（明確載明，不視為已完整覆蓋）**：
    1. 本輪 WebKit E2E 以 `--quick` 快速模式執行，**略過完整 BO3 與結算畫面 D2 檢核**（`if (!QUICK)`）。
    2. WebKit 不支援 CDP：觸控採合成 `PointerEvent(pointerType="touch")`（untrusted 事件，非硬體多指）；雙指捏合無法以原生手勢模擬，僅以合成 `gesturestart`/`gesturechange` 與雙指 `touchstart`/`touchmove` 驗證 `zoomGuard` 攔截雙指並放行單指；安全區無法透過 CDP 注入，實測安全區留白為左 0／右 0／下 0。
    3. **未於實體 iOS 裝置實測**：真實 iOS Safari／Chrome 網址列動態伸縮、硬體多點觸控與實體喇叭 Web Audio 解鎖不在本機自動化覆蓋範圍內。

---

### 五、本輪試玩缺陷直接修正與審查修補清單

| 編號 | 嚴重度 | 現象與根因 | 直接修正檔案與作法 | 對應回歸測試 |
| --- | --- | --- | --- | --- |
| **D1** | 高 | WebGL context 遺失→恢復後，Three.js r188 `initGLContext()` 重建管理器卻保留舊資源 `dispose` 監聽器，後續 `.dispose()` 拿失效舊 GL handle 呼叫 `gl.delete*`，在 Chromium 噴出 ≥ 32 則 warning、WebKit 記為 **37–256 則 Console error**（`INVALID_OPERATION: object does not belong to this context`） | `src/render/contextGuard.ts`、`src/render/renderer.ts`：實作 `installGlHandleGuard(gl)` 11 組 WebGL1／2 `create*`/`delete*` 世代守門（generation 0 零開銷直通；`webglcontextlost` 時遞增世代並替換 `WeakSet`；恢復後僅追蹤新建立 handle，跳過失效／重複刪除的舊 handle；`dispose()` 還原原生方法） | `test/render/contextGuard.test.ts`（世代直通、11 組 pair 攔截、重複刪除、遺失期間拒錄、多輪恢復與還原）；`e2e/mobile.mjs`（廚房／倉庫 context 遺失→恢復零 `INVALID_OPERATION`，WebKit 從 37–256 error 降至 **0**）；`e2e/acceptance.mjs` 全程零 `INVALID_OPERATION` |
| **D2** | 中 | `844×390` 與 `780×320` 結算畫面因 `.ui-screen-result` 同時設 `justify-content: center` 與 `overflow-y: auto`，內容超出時頂部溢出至捲動範圍外（`scrollTop=0` 仍遭裁切） | `src/styles/ui.css`：`.ui-screen-result` 改為 `justify-content: flex-start` 並於 `.ui-result-panel` 加 `margin-block: auto; flex-shrink: 0;`；微調 `max-height: 520px` 與 `360px` 間距使雙視口皆免捲動完整置中 | `test/ui/touchModel.test.ts`（D2 CSS 規則檢核）；`e2e/mobile.mjs`（BO3 結算於 `844×390` 與 `780×320` 驗證 `panelTop ≥ 0`、`above=[]`、4 鈕免捲動可點） |
| **D3** | 低 | 選場地 `.ui-stage-actions` 原本與詳情同層且背景漸層至 34% 才不透明，捲動詳情時文字透出按鈕上半部 | `src/ui/screens/menuScreens.ts`、`src/styles/ui.css`：拆出 `.ui-stage-detail-body` 獨立捲動區（`flex: 1; min-height: 0; overflow-y: auto`），`.ui-stage-actions` 改為不透明實色（`#0c1017`）固定底列與頂部分隔線 | `test/ui/touchModel.test.ts`（D3 DOM／CSS 結構檢核）；`e2e/mobile.mjs`（全 5 視口驗證底列 `alpha=1` 且按鈕區 `elementsFromPoint` 零命中詳情文字） |
| **D4** | 低 | 直向 `390×844` 選場地 2×2 卡片列高過矮（131 px vs 內容 162–186 px），描述文字遭攔腰切斷 | `src/styles/ui.css`：`.ui-stage-banner` 設 `flex-shrink: 0`；直向斷點（`max-width: 900px`）給予 `.ui-stage-layout` 明確 `grid-template-rows: auto minmax(200px, 1fr)`、縮減 banner 高度與 2 行省略，並於矮橫屏斷點還原橫向列配置 | `test/ui/touchModel.test.ts`（D4 CSS 規則檢核）；`e2e/mobile.mjs`（全 5 視口檢核 4 張場地卡 `scrollHeight ≤ clientHeight`） |
| **構圖觀測與審查補強** | — | 補齊開局對手胸口投影觀測點、嚴格捏合與缺擴充功能失敗判定、chunk 單位對齊及測試工具修正（T1–T4） | `src/render/battleView.ts`（匯出 `projectPointToCss`）、`src/game/app.ts`（除錯快照附唯讀 `chestScreen`）、`e2e/mobile.mjs`（移除捏合 `.catch(() => {})`、缺 `WEBGL_lose_context` 改判失敗、放行 `blob:`/`data:`、180/360 ms 試演取樣、PvE 搖桿多方向重試防 AI 擋路）、`e2e/acceptance.mjs`（`three` chunk 檢查並同列十進位 `kB`／位元組／`KiB`、異常清理 `vite preview`） | `test/render/battleView.test.ts`（`projectPointToCss` 投影測試）；`npm run e2e` 104/104、`npm run e2e:mobile` 353/353 |

---

### 六、授權與離線一致性

- 本輪未異動第三方素材與授權：`LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 三份檔案皆為 **31,507 bytes**，SHA-256 皆為 `685d3afec0bd90107ea40ab726bf31e663e2461eccf261fe7707e9f739f52b2c`，逐位元組一致。
- 追蹤檔案零 `.env`、金鑰或憑證，且 `.gitignore` 已排除 `node_modules/`、`dist/`、`e2e/artifacts/`、`pipeline/raw/`。

---

### 七、現存邊界與備註

- **硬體參考限制**：測試主機 GPU（NVIDIA GB10）遠強於實機手機與一般筆電內顯，FPS 僅供回歸對照；draw calls、三角面、像素量與貼圖／陰影預算不受主機 GPU 影響。
- **實機 iOS 未測**：上述已明確列出 WebKit 27.2 headless 的能力邊界，實體 iOS Safari／Chrome 尚未實測。
- **刻意保留之恢復行為**：WebGL context 恢復後對戰維持暫停（環境貼圖與渲染狀態已自動重建復原），直向轉回橫向亦維持暫停需玩家主動點擊「繼續對戰」，避免無預警開打。
- 載入失敗錯誤卡目前提供「返回標題」，後續可視需要評估補上「重試」。

---

## 首版交付與預覽相容修正紀錄（歷史基準）

### 交付後修正：網頁預覽空白頁

- 原因：預覽代理用外部網域轉發請求，但 `vite preview` 預設只放行 localhost 和 IP，其他網域一律回 403「Blocked request」，所以預覽畫面是空白。
- 修正：`vite.config.ts` 的 `preview.allowedHosts` 和 `server.allowedHosts` 設為 `true`。
- 驗證：以 Dockerfile 建置映像、無網路啟動，外部網域 Host 回 200；另加 `test/game/previewConfig.test.ts` 與 E2E 檢核。

### 交付後修正：網頁預覽 CSP 擋下角色載入

- 現象：預覽回報 `CompileError: WebAssembly.instantiate() ... violates ... script-src 'self' 'unsafe-inline'`，角色載不進來，也無法開戰。
- 原因：預覽代理附加的 CSP 沒有 `wasm-unsafe-eval`、`connect-src` 只允許 `'self'`、`worker-src 'none'`。`ual_core.glb` 使用 `EXT_meshopt_compression`（WASM），且 GLTFLoader 在 Chrome 透過 `ImageBitmapLoader` 以 `fetch(blob:)` 載入內嵌貼圖被擋下。
- 修正：`ual_core.glb` 無損解壓成標準 glTF（1.19 MB → 1.41 MB；27 個動畫片段、5,265 條軌道逐值比對差異 0）；`src/assets/characters/loader.ts` 移除 meshopt 解碼器，改以外掛走 `TextureLoader`（`<img>` 載入 `blob:`）；新增 `test/game/previewCsp.test.ts` 並於 E2E 預設套用預覽 CSP。

### 交付後修正：預覽中「場地或角色素材載入失敗」

- 現象：預覽中按「進入競技場開戰」後出現「無法繼續載入畫面：場地或角色素材載入失敗」，停在選場地畫面。
- 原因：預覽代理對同一預覽同時進行中的請求設有上限（超過 12 個直接回 429），HTTP/2 下同時發出約 30 個貼圖與 GLB 請求觸發 429。
- 修正：新增 `src/assets/requestQueue.ts` 全域素材請求佇列（同時最多 6 個，250/500/1000 ms 退避重試，最多 4 次）；新增 `test/assets/requestQueue.test.ts` 並於桌機與行動 E2E 預設模擬 12 併發上限（零 429）。

---

重跑方式：

```bash
npm run build && npm run e2e:all
# 選配 WebKit（主機需具備 WebKit 系統依賴）
PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npm run e2e:mobile -- --engine=webkit --quick
```

報告與截圖分別輸出至 `e2e/artifacts/`（桌機）、`e2e/artifacts/mobile/`（行動 Chromium）與 `e2e/artifacts/mobile-webkit/`（選配 WebKit）。
