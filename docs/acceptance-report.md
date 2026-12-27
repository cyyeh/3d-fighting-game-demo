# 驗收報告（2026-12-28）

## 本輪驗收：加入主畫面雙端自動化 E2E 驗收、全量回歸與介面修正（2026-12-27～2026-12-28）

### 一、驗證門檻（最後一次程式碼修改 `src/styles/ui.css` 2026-12-27 23:33:08 後全新執行）

| 指令 | 退出碼 | 實測結果 |
| --- | --- | --- |
| `npm run typecheck` | `0` | TypeScript 嚴格型別檢查通過 |
| `npm test` | `0` | **67 檔通過、1 檔略過（共 68 檔）；1,255 項通過、1 項略過（共 1,256 項）**（5.91 s；唯一略過項目為預設停用、需設 `STAGE_MEASURE=1` 才執行的 `test/stages/measure.report.test.ts`；含上游新增之 `test/game/install.test.ts`、`test/game/installDetect.test.ts`、`test/game/webapp.test.ts`、`test/ui/installGuide.test.ts` 與擴充之 `test/game/licenses.test.ts`、`test/game/previewCsp.test.ts`） |
| `npm run build` | `0` | 維持獨立 `three` chunk 與離線產物（十進位 `kB` 並附精確位元組／二進位 `KiB`）：`dist/assets/three-D8HfcLHq.js` **686.86 kB**（686,861 bytes／670.76 KiB，gzip 170.85 kB）、`dist/assets/index-BhBvCTkL.js` **777.22 kB**（777,216 bytes／759.00 KiB，gzip 222.32 kB）、`dist/assets/index-BOMzUgeY.css` **80.50 kB**（80,503 bytes／78.62 KiB，gzip 14.88 kB）、`dist/index.html` **3.33 kB**（3,330 bytes，gzip 1.69 kB）、`dist/manifest.webmanifest` **0.90 kB**（903 bytes，gzip 0.44 kB）、`dist/icons/*.png` 5 檔共 135,885 bytes；`dist/` 總體積 **15 MB**，零 WebAssembly、零 Worker／Service Worker |
| `npm run e2e` | `0` | **231/231** 通過（595 s；`e2e/artifacts/report.json`）；`1366×768` 桌機全量 12 職業 × 12 場地回歸、R1 同源 HTML／HEAD 預覽 CSP 與 Pages 無 CSP 雙情境 manifest 連結檢核、`manifest.webmanifest` 與 5 張 `icons/*.png` HTTP 200、常駐「加入主畫面」分頁與 R2／`reduced-motion`、零 Worker／Service Worker、12 場地效能與 CPU 4× 降速、24 場重複開戰 GPU 零洩漏、代理 12 併發 429 模擬（595 次請求、峰值併發 6、零 429） |
| `npm run e2e:mobile` | `0` | **709/709** 通過（459 s；修正 `390×844` 教學溢位前為 708/709；`e2e/artifacts/mobile/report.json`）；Chromium 5 種行動／平板視口（`844×390`、`780×320`、`390×844`、`1180×820`、`1024×768`）＋12 組加入主畫面 UA／standalone／持久化／`reduced-motion`／Pages 情境矩陣、R1／R2／R3 回歸、全 12 場地巡檢與新職業 BO3、CDP 真實多點觸控與捏合、行動 `low` 預算、全程零 `backdrop-filter`、WebGL context 恢復零 `INVALID_OPERATION`、代理 12 併發 429 模擬（389 次請求、峰值併發 6、零 429） |
| `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npm run e2e:mobile -- --engine=webkit`（選配補充・全量） | `0` | **705/705** 通過（429 s；`e2e/artifacts/mobile-webkit/report.json`）；Playwright WebKit 27.2（WPE headless、`mode: "full"`）完整涵蓋 5 行動／平板視口＋12 組加入主畫面矩陣、12 場地巡檢、新職業 BO3、R1／R2／R3 與 Pages 自動抓取 manifest HTTP 200；全程零 Console error、零 warning、零 `INVALID_OPERATION`、零 normal 貼圖、零 404／429（254 次請求、峰值併發 6） |
| Harness Relay `preview_verify` | 通過 | 實測真實離線預覽容器於 `390×844` 與 `844×390` 均渲染正常、零 Console error、零 CSP 違規、零 404 |

- **零錯誤門檻**：桌機 `e2e`（231/231）、行動 Chromium `e2e:mobile`（709/709）與行動 WebKit 全量（705/705）皆達成**零 Console error、零 WebGL `INVALID_OPERATION`（含 warning）、零 `pageerror`、零 404／HTTP ≥ 400、零失敗請求、零 429、零外部網路請求（僅同源）、零 Worker／Service Worker**。
- **既有非遊戲警告**：Chromium 桌機（1 則）與行動 17 次載入情境（共 17 則）僅有來自預覽 CSP `sandbox` 指令本身之瀏覽器警告（`allow-scripts` 與 `allow-same-origin` 同時存在），與遊戲程式無關；WebKit 為 0 則警告。
- **WebKit 4 項差異與主機環境備註**：本主機缺少 `libgupnp-igd-1.6.so.0`，啟動 WebKit 須加 `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1`。WebKit（705 項）較 Chromium（709 項）少掉的 4 項為 Chromium CDP 專屬能力（雙指捏合、安全區覆寫、`Page.getAppManifest`、CPU 4× 降速），WebKit 端已分別以 `zoomGuard`、CSS `env(safe-area-inset-*)` 宣告與自動抓取 manifest HTTP 200 對應，全部加入主畫面與 12×12 斷言皆有執行並通過。

---

### 二、加入主畫面雙平台、R1／R2／R3 與六視口實測數據

#### 1. R1 預覽 CSP 攔截、Web App Meta、Manifest 與離線圖示檢核

- **R1 預覽 CSP 補齊（`e2e/installAudit.mjs` `isHtmlResponse`）**：兩支 E2E 腳本皆已將 `PREVIEW_CSP`（`default-src 'none'` 且不含 `manifest-src`）由僅攔截 `request.resourceType() === 'document'` 改為套用於所有同源 `document` 與 `text/html` 回應（含 `HEAD` 與 `fetch`）：
  - **預覽 CSP 情境**：桌機與行動（Chromium／WebKit）皆測得 `manifestLink === "skipped_csp"`、`<head>` 未插入 `<link rel="manifest">`、瀏覽器零自動 manifest 請求、零 CSP 違規（Chromium `Page.getAppManifest` 回傳 `url: "", errors: []`）。
  - **GitHub Pages（無 CSP）情境**：桌機與行動皆測得 `manifestLink === "linked"`、`<head>` 僅插入 1 個 `./manifest.webmanifest`；Chromium `Page.getAppManifest` 解析零錯誤（800 bytes）、WebKit 自動抓取 manifest 回傳 HTTP 200。
- **Web App Meta 與 Manifest 結構**：
  - `index.html` 檢核通過：`theme-color="#0b0d12"`、`application-name="職業競技場"`、`mobile-web-app-capable="yes"`、`apple-mobile-web-app-capable="yes"`、`apple-mobile-web-app-status-bar-style="black-translucent"`、`apple-mobile-web-app-title="職業競技場"`、132 字 `description` 列出全部 12 職業與加入主畫面、`template#app-manifest-link` 指向 `./manifest.webmanifest`、`apple-touch-icon` 指向 `./icons/icon-180.png`（`180×180`）。
  - `manifest.webmanifest`：HTTP `200`（`application/manifest+json`），`display: "standalone"`、`orientation: "landscape"`、`id`/`start_url`/`scope: "./"`、完整列出 any 192／512 與 maskable 192／512 共 4 個 `./icons/*.png` 圖示。
  - **全部 5 張原創 PNG 圖示 HTTP 200 與解碼檢核**：`icon-180.png`（180×180、13,476 bytes）、`icon-192.png`（192×192、15,634 bytes）、`icon-512.png`（512×512、48,918 bytes）、`icon-maskable-192.png`（192×192、13,951 bytes）、`icon-maskable-512.png`（512×512、43,906 bytes）皆為 HTTP `200`、`image/png`、像素尺寸相符且 `<img>` 解碼成功。
  - **零 Worker／Service Worker 與資產隔離**：`dist/` 掃描 2 支 JS chunk 零 `serviceWorker.register`／`new Worker`／`sw.js`；執行期 Playwright `worker`／`serviceworker` 事件與建構攔截全為 0；`public/assets/` 維持僅含 `characters/` 與 `stages/`。

#### 2. 六視口加入主畫面版面與 R2／R3 實測摘要

六個驗收視口皆為**零重疊、零裁切、按鈕未被遮擋、R2 點擊提示圓點不遮擋文字與符號（涵蓋全部 9 個 SVG 場景）**，行動五視口全程**零 `backdrop-filter`**：

| 視口 | 標題頁入口狀態 | 預設教學平台與常駐分頁 | 教學彈窗 6 場景最大捲動（Chromium／WebKit） | 關鍵回歸（R2／R3／安全區／無障礙） |
| --- | --- | --- | --- | --- |
| **桌機 `1366×768`** | 自動隱藏（`titleHint=false`） | 操作教學「加入主畫面」常駐分頁預設顯示 iOS 3 步驟，可互切 Android | `0 px`（免捲動） | R2 6 場景零遮字；`prefers-reduced-motion: reduce` 預設暫停且停用動畫 |
| **iPhone 13 橫向 `844×390`** | 顯示非阻塞提示條（`ios_safari`，按鈕 `72×34`） | 預設 iOS 3 步驟（`ios-step-1-bottom` 起），可互切 Android | `127 px`／`92 px`（可捲到底無裁切） | 標題提示與標題／副標／按鈕／12 徽章零重疊；R2 6 場景通過；零 `backdrop-filter` |
| **iPhone 超矮橫屏 `780×320`** | 顯示非阻塞提示條（在安全區內零重疊） | 預設 iOS 3 步驟，可互切 Android | `55 px`／`34 px`（可捲到底無裁切） | 超矮橫屏標題與教學皆零重疊零裁切；R2 6 場景通過；零 `backdrop-filter` |
| **iPhone 13 直向 `390×844`** | 顯示非阻塞提示條（按鈕 `76×36`；直向橫屏引導在最上層不衝突） | 預設 iOS 3 步驟，可互切 Android | `274 px`／`274 px`（修復後零水平溢位） | **R3 標題零溢位**（`h1 sw=362, cw=362, docW=390`）；R2 6 場景通過；零 `backdrop-filter` |
| **iPad Air 橫向 `1180×820`** | 顯示非阻塞提示條（iPadOS 標記） | 預設 iOS 3 步驟（`ios-step-1-top` 起），可互切 Android | `0 px`／`0 px` | 標題與教學零重疊零裁切；R2 6 場景通過；零 `backdrop-filter` |
| **Android 平板 `1024×768`** | 顯示非阻塞提示條（`android_menu`） | 預設 Android 3 步驟（`android-step-1-menu` 起），可互切 iOS | `0 px`／`0 px` | 標題與教學零重疊零裁切；R2 6 場景通過；零 `backdrop-filter` |

#### 3. 行動 12 組 UA／standalone／持久化／無障礙情境矩陣（Chromium 與 WebKit 全數通過）

| 編號 | 測試情境（視口） | 檢核重點與實測結果 |
| --- | --- | --- |
| 1 | iPadOS 桌面版 UA（`Macintosh`＋5 觸控點）Safari（`1180×820`） | 辨識 `os=ios, formFactor=tablet, guide=ios_safari`；預設 iOS 3 步驟（`ios-step-1-top`）、可切 Android、6 場景零重疊零裁切（捲動 `0 px`） |
| 2 | iPadOS 桌面版 UA（`Macintosh`＋5 觸控點）Chrome（`1180×820`） | 辨識 `os=ios, browser=chrome, guide=ios_other_browser`；顯示非 Safari 提示與 `ios-step-1-top`、可切 Android、6 場景零重疊零裁切 |
| 3 | Mac Safari（`Macintosh`、無觸控）（`1180×820`） | 辨識 `os=other, formFactor=desktop`；標題頁自動隱藏提示條，常駐「加入主畫面」分頁仍可檢視 |
| 4 | Android 手機 Chrome（`844×390`） | 辨識 `os=android, guide=android_menu`；預設 Android 3 步驟且可切 iOS；觸發 `beforeinstallprompt` 後顯示一鍵安裝按鈕，點擊同輪呼叫 `prompt()`（`calls=1, lastOutcome="accepted"`） |
| 5 | Android 手機 Chrome 超矮橫屏（`780×320`） | 一鍵安裝提示條（`一鍵安裝至主畫面・全螢幕暢玩`）與教學 6 場景在超矮橫屏零重疊零裁切（捲動 `74 px`／`70 px`） |
| 6 | Android Facebook 站內瀏覽器（`780×320`） | 辨識 `guide=android_in_app`；首步場景 `android-step-1-in-app`（引導切回系統瀏覽器）與 R2 通過（捲動 `31 px`／`30 px`） |
| 7 | iPhone LINE 站內瀏覽器（`844×390`） | 辨識 `guide=ios_in_app`；首步場景 `ios-step-1-in-app`（引導改用 Safari 開啟）與 R2 通過（捲動 `113 px`／`92 px`） |
| 8 | iPhone 主畫面 standalone（`navigator.standalone=true`，`844×390`） | 標題頁自動隱藏提醒（`titleHint=false`）；操作教學常駐分頁仍可重看，顯示「獨立全螢幕模式」（`tone=ok`）並支援步驟與平台切換 |
| 9 | Android 平板 standalone（`display-mode: standalone`，`1024×768`） | 標題頁自動隱藏提醒（`titleHint=false`）；操作教學常駐分頁仍可重看 Android 3 步驟並可切 iOS |
| 10 | iPhone 提示關閉持久化（`844×390`） | 點擊關閉立即隱藏並寫入 `localStorage["pro-arena-fighter.install-hint.v1"] = "dismissed"`；重載、切至模式選擇再返回標題皆維持隱藏，常駐分頁仍可重看 |
| 11 | iPhone 直向 `prefers-reduced-motion: reduce`（`390×844`） | 直向橫屏引導位於最上層、提示條不穿透遮擋；教學預設暫停（`data-playing=false`）、9 個動畫節點 0 執行、靜置 4.8 秒仍停在步驟 1 |
| 12 | GitHub Pages 情境（無 CSP）iPhone（`844×390`） | `manifestLink="linked"`、`<head>` 僅 1 個 `./manifest.webmanifest`、Chromium `Page.getAppManifest`／WebKit 自動抓取皆 HTTP 200、提示條零重疊零裁切 |

---

### 三、12×12 全量回歸與 GPU 零洩漏本輪實測摘要

> 註：測試主機 GPU 為 `ANGLE (NVIDIA Corporation, NVIDIA GB10/PCIe, OpenGL ES 3.2)`，明顯強於實機手機與一般筆電內顯，Chromium 60 FPS 為螢幕更新率上限，不代表實機效能；draw calls、三角面、像素量、GPU 資源成長、`low` 貼圖／陰影／`backdrop-filter` 預算與版面佈局則不受主機 GPU 影響。

- **桌機 12 場地實戰效能（`1366×768`、`medium`、陰影 `2048`）**：
  - 12 張場地平均 **59.9–60.0 FPS**、p95 幀時間 **16.7–16.8 ms**、`> 33 ms` 幀數皆為 **0**；draw calls 平均 **61–83**（峰值 **93–125**）、三角面平均 **72.8k–82.2k**（峰值 **75.3k–92.2k**）。
  - `chemistry_lab` CPU 4× 降速：**59.9 FPS**、p95 **16.7 ms**、`> 33 ms` 幀數 **0**（draw calls 77／120、三角面 80.5k／86.8k）。
- **24 場重複開戰 GPU 零洩漏（12 職業 × 12 場地 × 2 輪）**：
  - 第 2 輪相較第 1 輪逐場地成長皆為 **`textures: 0`、`buffers: 0`、`geometries: 0`**（`worstGrowthSecondPass: { textures: 0, buffers: 0, geometries: 0 }`）。
  - 24 場全量迴圈與結束返回標題時，JS Heap 穩定維持 **`45.2 MB`**；返回標題後 `three.js` 統計降至 `geometries: 2, textures: 1`（底層 `gl.textures: 5, gl.buffers: 4`）。
- **行動 5 視口 × 12 場地實戰效能（`low` 畫質：DPR `1.0`、陰影 `512`、零 normal 貼圖、零 `backdrop-filter`）**：
  - **Chromium（19 組量測，含 12 場地巡檢、CPU 4×、超矮橫屏與雙平板）**：全組 **60.0 FPS**、p95 **16.7–16.8 ms**、`> 33 ms` 幀數 **0**、draw calls 平均 **49–62**（上限 80）、三角面最大 **64.0k–81.7k**（上限 100k）。
  - **WebKit 27.2 WPE（18 組量測，不含 CDP CPU 4×）**：**40.0–55.1 FPS**、p95 **26–33 ms**（皆低於 WebKit `40 ms` 與 Chromium `34 ms` 門檻）、draw calls 平均 **43–57**、三角面最大 **64.3k–81.9k**。

---

### 四、本輪實測缺陷修復與回歸防護

#### 1. 本輪發現並修復之 1 項介面缺陷

| 現象與根因 | 修正檔案與作法 | 驗證結果 |
| --- | --- | --- |
| iPhone 直向 `390×844` 開啟「加入主畫面」教學彈窗時，內容水平溢出 20 px（`e2e:mobile` 首跑 708/709）：根因為播放控制列採 `nowrap`，min-content（約 298 px＋外框 26 px = 324 px）撐開單欄 `1fr` 超過 304 px 內容寬 | `src/styles/ui.css`：於 `@media (max-width: 560px)` 將 `.ui-install-layout` 改為 `grid-template-columns: minmax(0, 1fr)` 並收斂控制列內距與字級；另補 `@media (max-width: 380px)` 保護 360／320 寬窄螢幕（六驗收視口中僅影響 `390×844`） | 修正後全新重跑全部門檻，`e2e:mobile` 轉為 **709/709**、WebKit **705/705**；額外實測 390／360／320／414／560 寬皆零溢位 |

#### 2. 前次 12×12 回歸修正保留確認

- `src/styles/ui.css` 的 `.ui-title-sub { text-wrap: balance; }`、`src/ui/dom.ts` 的 `revealInSnapRail`（及 `src/ui/screens/characterSelect.ts` 呼叫）與 `src/render/shaderPrewarm.ts` 皆完整保留、未被上游或本輪異動覆寫。

---

### 五、實體 iOS／Android 裝置未實測與自動化引擎覆蓋限制（如實載明）

本輪所有自動化驗證皆以 Playwright 無頭 Chromium（ANGLE / NVIDIA GB10）與 Playwright WebKit 27.2（WPE headless）完成，**尚未於實體 iOS（iPhone／iPad）與實體 Android（手機／平板）裝置實測**；以下行為不在本機自動化覆蓋範圍內，不視為實機驗證通過：

1. **實體 iOS Safari／Chrome 加入主畫面原生系統流程**：無法於無頭瀏覽器操作 iOS 系統「分享面板 → 加入主畫面 → 新增」原生 UI、桌面圖示產生結果，以及從桌面以 standalone 獨立視窗冷啟動後的動態島／安全區／底部手勢條實際表現。
2. **實體 Android Chrome／Edge／Samsung Internet 原生安裝流程**：無法驗證真實系統彈出之 `beforeinstallprompt` 對話框、WebAPK 建立、各家桌面啟動器對 maskable 圖示的實際裁切外觀，以及橫向獨立視窗鎖定行為（自動化僅以合成事件驗證應用端接線）。
3. **WebKit 無頭引擎限制**：WebKit 27.2 WPE 不支援 CDP，觸控採合成 `PointerEvent(pointerType="touch")`（untrusted 事件）、無法模擬原生雙指捏合、無法以 CDP 覆寫安全區（實測留白為 0）或套用 CPU 4× 降速。
4. **實機硬體與系統環境**：實體行動瀏覽器網址列動態伸縮、硬體多點觸控延遲、實機行動 GPU 散熱降頻與實體喇叭 Web Audio 解鎖均未於實體機實測。

---

### 六、授權總表與推送前安全／排除稽核

- **授權總表三份逐位元組一致**：`LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 皆為 **44,743 bytes**（含新增條目 `INT-WEBAPP`），SHA-256 皆為：
  - `622629b5a2decdf77169f2eb8c8256dbb90783444fd2f379b62c67e1a2ed1f66`
- **離線素材控管**：
  - `public/assets/` 維持 **62 檔**（`characters/` 18 檔、`stages/` 44 檔，共 13 MB）。
  - `public/icons/` 新增 **5 檔**原創程序化 PNG 圖示（`INT-WEBAPP`，共 135,885 bytes），不混入 `public/assets/`。
- **追蹤檔案安全與排除稽核**：
  - 零 API Key、Token、私鑰或 `.env` 憑證。
  - `.gitignore` 已排除且 `git ls-files` 確認零追蹤 `node_modules/`、`dist/`、`e2e/artifacts/`、`pipeline/raw/`。
  - `.github/workflows/deploy-pages.yml` 維持最小權限（`contents: read`、`pages: write`、`id-token: write`）。

---

### 七、GitHub Pages 重部署與線上雙端實測（2026-12-28 已完成）

- **部署資訊**：
  - 線上網址：<https://cyyeh.github.io/3d-fighting-game-demo/>（`build_type: workflow`、`https_enforced: true`、Deployment ID `8884601607`）
  - 主版本推送 commit：`e1169e54c409f754bfce0a19c34ace650a17942a`（`e1169e5`，推送至 `cyyeh/3d-fighting-game-demo` `main`，共 34 個異動檔案，零排除目錄與憑證）
  - GitHub Actions 工作流：`.github/workflows/deploy-pages.yml` Run **`52139336360`**（<https://github.com/cyyeh/3d-fighting-game-demo/actions/runs/52139336360>）— `build`（ID `161224336257`，48 s，含 `npm ci --include=dev`、`typecheck`、`npm test`、`npm run build`）與 `deploy`（ID `161224697364`，17 s）皆為 **`success`**。
- **線上靜態資產與 `LICENSES.md` 一致性**：
  - `https://cyyeh.github.io/3d-fighting-game-demo/LICENSES.md`：HTTP `200`，**44,743 bytes**，SHA-256 `622629b5a2decdf77169f2eb8c8256dbb90783444fd2f379b62c67e1a2ed1f66`（與本機 `LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 逐位元組一致）。
  - `https://cyyeh.github.io/3d-fighting-game-demo/manifest.webmanifest`：HTTP `200`（`application/manifest+json; charset=utf-8`，903 bytes），`display: "standalone"`、`orientation: "landscape"`、`id`/`start_url`/`scope: "./"`，含 4 個 `./icons/*.png` 條目。
  - 全部 5 張 `icons/*.png`：HTTP `200`、`image/png` 且與本機 `public/icons/*.png` 逐位元組一致（`icon-180.png` 13,476 B、`icon-192.png` 15,634 B、`icon-512.png` 48,918 B、`icon-maskable-192.png` 13,951 B、`icon-maskable-512.png` 43,906 B，合計 `135,885 bytes`）。
- **Playwright 線上雙端多視口實測（`33/33` 全數通過，25 s，產物 `e2e/artifacts/live-report.json`）**：

| 引擎與視口／情境 | Manifest 與加入主畫面檢核 | 遊戲載入／操作與零錯誤檢核 |
| --- | --- | --- |
| **Chromium 桌機 `1366×768`** | `manifestLink="linked"`、`Page.getAppManifest` 零錯誤、標題提示隱藏；常駐分頁預設 iOS 3 步驟→切換 Android 零水平溢位 | 獨立 `three-*.js` chunk 載入；12 職業 × 12 場地完整進入對戰、鍵盤移動 **2.5 m**、零觸控覆層 |
| **Chromium iPhone 橫向 `844×390`** | `manifestLink="linked"`、`os=ios, guide=ios_safari`、標題提示顯示、零 `backdrop-filter`；iOS 3 步驟（`ios-step-1-bottom` 起）→切換 Android 零水平溢位 | 行動 `low` 畫質（DPR `1.0`、陰影 `512`）、開局 P2 胸口 `x=586.9 < 654`（不遮擋）、觸控搖桿＋9 鍵與 CDP 位移 **2.67 m** |
| **Chromium iPhone 超矮橫屏 `780×320`** | 標題提示開啟教學預設 iOS 3 步驟→切換 Android 零水平溢位 | 零錯誤 |
| **Chromium iPhone 直向 `390×844`** | R3 標題零溢位（`sw=362, cw=362, docW=390`）；教學彈窗 iOS 3 步驟→切換 Android 零水平溢位 | 零錯誤 |
| **Chromium iPadOS 桌面版 UA `1180×820`** | `Macintosh`＋5 觸控點辨識 `os=ios, formFactor=tablet, guide=ios_safari`、`manifestLink="linked"`；預設 `ios-step-1-top`→切換 Android 零水平溢位 | 零錯誤 |
| **Chromium Android 手機 `844×390` 與平板 `1024×768`** | 均辨識 `os=android, guide=android_menu`、`manifestLink="linked"`；預設 Android 3 步驟（`android-step-1-menu` 起）→切換 iOS 零水平溢位 | 零錯誤 |
| **Chromium iPhone standalone `844×390`** | `navigator.standalone=true` 標題提示自動隱藏（`titleHint=false`）；操作教學常駐分頁仍可重看 iOS／Android 教學 | 零錯誤（Chromium 合計 100 次請求） |
| **WebKit 27.2 iPhone 橫向 `844×390`** | `manifestLink="linked"`、瀏覽器自動抓取 `manifest.webmanifest` 回傳 HTTP `200`、iOS 標題提示顯示、iOS 3 步驟→切換 Android 零水平溢位 | 零錯誤（WebKit 合計 6 次請求） |

- **線上全程零錯誤與邊界說明**：Chromium（100 次請求）與 WebKit（6 次請求）皆達成**零 Console error、零 `pageerror`、零失敗請求、零 404／HTTP ≥ 400、零 429、零外部網域請求、零 Worker／Service Worker**。上述線上實測仍以 Playwright 無頭 Chromium 與 WebKit 27.2（WPE headless）完成，**實體 iOS／Android 裝置維持未實測**（原生系統「分享 → 加入主畫面」流程、`beforeinstallprompt` 對話框、桌面圖示建立與實機 standalone 表現均未於實體機驗證）。

---

## 歷史基準紀錄

### 12 職業 × 12 場地全量回歸與線上部署（2026-12-27）

- **驗證門檻**：`typecheck` exit 0、`npm test` 63 檔 1,155 項通過、`build` 維持獨立 `three-D8HfcLHq.js`（686.86 kB）、`e2e` 193/193（634 s）、`e2e:mobile` 426/426（409 s）、WebKit 全量 423/423（376 s）；修復開戰前 shader 預熱（`src/render/shaderPrewarm.ts`）、`780×320` 橫滑 snap 對齊（`revealInSnapRail`）與標題副標 `text-wrap: balance`；三份 `LICENSES.md` SHA-256 為 `ee4b0ef33bd4cc093a40c0abc8101676dd8de320527e0b8906e08b4e32908036`（42,542 bytes）。
- **線上部署與實測**：推送 `3806ed5`（Actions Run `52119163657`）與報告補寫 `6091163`（Actions Run `52119791354`）皆 `success`；Playwright 線上 4 視口實測 35/35 通過、線上 `LICENSES.md` SHA-256 一致、零錯誤。

### 首版 4 職業 × 4 場地實機試玩與效能最佳化（2026-12-27）

- **驗證結果**：`typecheck` exit 0、`npm test` 51 檔 552 項、`build` 拆出獨立 `three-D8HfcLHq.js`（686.86 kB）、`e2e` 104/104、`e2e:mobile` 353/353、WebKit `--quick` 321/321；修復 D1（WebGL context 世代守門）、D2（結算頂部防裁切）、D3（選場地底列實色）、D4（直向場地卡自適應）；推送 `20cb2c7`（Actions `52083525702`），線上 Chromium 40/40＋WebKit 28/28 通過。

### 首版交付與預覽相容修正紀錄

- **網頁預覽空白頁**：`vite.config.ts` 的 `preview.allowedHosts` 與 `server.allowedHosts` 設為 `true`（附 `test/game/previewConfig.test.ts`）。
- **網頁預覽 CSP 擋下角色載入**：將 `ual_core.glb` 無損解壓為標準 glTF（移除 WASM meshopt 解碼器），`loader.ts` 改走 `TextureLoader`（附 `test/game/previewCsp.test.ts`）。
- **預覽代理 429 併發限制**：新增 `src/assets/requestQueue.ts` 全域請求佇列（併發上限 6、退避重試最多 4 次，附 `test/assets/requestQueue.test.ts`）。

---

重跑方式：

```bash
npm run build && npm run e2e:all
# 僅重跑行動加入主畫面情境矩陣
npm run e2e:mobile -- --only=install
# 選配 WebKit 全量（主機需具備 WebKit 系統依賴）
PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npm run e2e:mobile -- --engine=webkit
```

報告與截圖分別輸出至 `e2e/artifacts/`（桌機）、`e2e/artifacts/mobile/`（行動 Chromium）與 `e2e/artifacts/mobile-webkit/`（選配 WebKit）。
