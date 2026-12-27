# 驗收報告（2026-12-27）

## 本輪驗收：行動裝置適配與桌機回歸（2026-12-27）

### 驗證門檻（最後一次程式碼修改後全新執行）

| 指令 | 結果 |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npm test` | exit 0，46 檔、468 項通過（含觸控輸入、裝置偵測、設定、渲染行動表／context 防護、鏡頭／展示台寬窄比例、iOS 音效解鎖與 UI 觸控純邏輯測試） |
| `npm run build` | exit 0，JS 1,099.39 kB（gzip 302.71 kB）、CSS 51.92 kB（gzip 10.40 kB），bundle 不含 WebAssembly |
| `npm run e2e` | exit 0，101/101 通過（329 秒），1366×768 桌機回歸，全程套用預覽 CSP 並模擬代理併發上限 12（245 次請求、峰值併發 6、零 429） |
| `npm run e2e:mobile` | exit 0，247/247 通過（225 秒），CDP 真實多點觸控涵蓋手機橫向／直向與 iPad／Android 平板，全程套用預覽 CSP 並模擬代理併發上限 12（190 次請求、峰值併發 6、零 429） |
| `preview_verify`（844×390） | ok（HTTP 200、零 Console 錯誤、零失敗請求） |

測試環境：Playwright 1.66.1 無頭 Chromium，`--use-angle=gl-egl`（ANGLE / NVIDIA GB10，OpenGL ES 3.2）。

### 行動／平板 E2E 實測覆蓋（`e2e/mobile.mjs`，247/247）

| 裝置配置 | 視口 / DPR / 安全區 | 畫質與預算 | 實測驗證重點 | 效能實測 |
| --- | --- | --- | --- | --- |
| **iPhone 13 橫向** | 844×390、DPR 3（左 47／右 47／下 21） | `low`、DPR 1.25（畫布 1055×487）、陰影 512 | 防縮放與安全區生效；系統設定觸控「關閉／開啟／自動」與 `localStorage` 持久化；選角 3D 展示台可見（298×232、draw calls 9、29,450 三角面）並可觸控切 4 角與試演；選場地與開戰；搖桿區 138×138、9 鍵 56×44、暫停鈕 74×44（隱藏 Esc），16 個 HUD 元件與觸控區無重疊且落在安全區內；360° 搖桿 5 方向位移（3.55–3.59 m）、8 方向連續旋轉與反推、9 鍵各自觸發、三指並行（搖桿＋輕攻＋重攻，單指放開獨立釋放）、`pointercancel`／暫停／`blur` 防卡鍵、滿氣必殺技與完整 BO3（2–0，KO 慢動作 0.3×） | 廚房 59.6 FPS（p95 16.7 ms，draw calls 平均 54，CPU 4× 降速 60.0 FPS）；工地 59.8 FPS（p95 16.7 ms，draw calls 平均 64） |
| **iPhone 13 直向** | 390×844、DPR 3（上 47／下 34） | `low`、DPR 1.25（畫布 487×1055）、陰影 512 | 選單顯示橫屏引導並可點「仍以直向繼續」操作不卡死；直向選角 3D 展示台可見（370×321）；直向進戰與對戰中轉直向皆自動暫停、清空按住中的搖桿／按鍵並顯示不可略過橫屏引導；轉回橫向後引導自動關閉，點擊「繼續對戰」可恢復操作（搖桿位移 3.85 m）且無殘留按鍵 | —（流程與旋轉切換驗收） |
| **iPad Air 橫向** | 1180×820、DPR 2（上 24／下 20） | `low`、DPR 1.25（畫布 1475×1025）、陰影 512 | 選角 3D 展示台 624×619（可切角與試演）；高空鋼構工地對戰搖桿 164×164、9 鍵 66×52、暫停鈕 96×44，HUD 與觸控區無重疊；搖桿位移 3.42 m、輕攻與暫停選單皆通過 | 工地 59.6 FPS（p95 16.7 ms，draw calls 平均 56，三角面峰值 68.1k） |
| **Android 平板** | 1024×768、DPR 2 | `low`、DPR 1.25（畫布 1280×960）、陰影 512 | 選角 3D 展示台 532×581；火場倉庫對戰搖桿 164×164、9 鍵 66×52、暫停鈕 96×44，HUD 與觸控區無重疊；搖桿位移 3.09 m、輕攻與暫停選單皆通過 | 火場倉庫 59.9 FPS（p95 16.7 ms，draw calls 平均 47，三角面峰值 70.8k） |

- 全程零 Console error、零未捕獲例外（`pageerror`）、零 404／HTTP ≥ 400、零 429、零失敗請求、零外部網路請求（僅同源）。
- 僅有 1 則來自預覽 CSP `sandbox` 指令本身的瀏覽器警告（`allow-scripts` 與 `allow-same-origin` 同時存在），與遊戲無關。

### 桌機回歸 E2E 實測（`e2e/acceptance.mjs`，101/101）

- 1366×768、DPR 1、預設畫質 `medium`（陰影 2048）：裝置偵測為非觸控／非行動，系統設定觸控預設為「自動」，對戰中不顯示虛擬觸控覆層且暫停鈕保留 `Esc` 提示。
- 既有閉環全數通過：4 職業預覽試演、4 場地切換、PvE 基礎（2–0）／PvE 進階（0–2）／Local PvP（2–0）BO3、KO 慢動作（0.3×）、單鍵盤雙人分區、虛擬標準手把、重複開戰 GPU 洩漏檢查（第二輪 GL textures／buffers／three geometries 成長皆為 0；回標題殘留 three geometries 2、textures 1）。
- 場地效能（本輪回歸實測）：廚房 59.8 FPS（p95 16.7 ms，draw calls 61／99，三角面 82.4k）、火場倉庫 59.6 FPS（65／98，76.1k）、手術室 59.7 FPS（67／102，72.3k）、工地 59.9 FPS（69／107，76.9k）、工地 CPU 4× 降速 60.0 FPS（63／94，77.5k）。

### 本輪 E2E 實測發現與修正項目

1. **選場地「進入競技場開戰」按鈕與標題區裁切（`src/styles/ui.css`）**：844×390 下開戰鈕原先需捲動才可見且場地標題被壓扁；已調整行動橫屏版面並補上回歸檢核（按鈕 42 px 高不需捲動即可見可點、場地標題區無裁切）。
2. **多指按住搖桿時點擊暫停鈕無反應（`src/ui/screens/battleHud.ts`）**：瀏覽器在另一指已按住時不會為第二指點擊合成 `click`；已改由 `pointerup` 觸發暫停並補上「按住搖桿與防禦鍵時另一指點暫停且清空按壓」回歸檢核。
3. **選角主按鈕高度不足（`src/styles/ui.css`）**：844×390 下原先僅 29 px 高；已調整至 36 px 並補上高度 ≥ 34 px 且免捲動可點擊檢核。
4. **桌機 E2E 設定鈕撞名（`e2e/acceptance.mjs`）**：系統設定新增觸控開關後導致既有選取器命中重複按鈕；已修正選取器並新增桌機非觸控／不顯示虛擬覆層回歸檢核。

### 授權與離線一致性

- 本輪未異動第三方素材與授權：`LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 三份檔案皆為 31,507 bytes 且逐位元組一致。

### 已知限制與後續備註（本輪未改）

- **硬體參考限制**：測試機 GPU（NVIDIA GB10）明顯強於實機手機與一般筆電內顯，上述 FPS 僅供參考；draw calls、三角面與像素／陰影預算不受硬體影響。實機手機與筆電內顯 FPS 尚未量測。
- **844×390 開局對手位置**：844×390 超寬低高度橫屏開局時，對手位於畫面右側可能被技能鍵半遮（本輪記錄為建議改善項，未修改鏡頭或按鍵位置）。
- **WebGL context 恢復與旋轉恢復**：context 恢復後進行中對戰的場地環境貼圖不會重建（反射可能偏暗）且對戰維持暫停；直向轉回橫向不自動繼續，需玩家點擊「繼續對戰」。
- 主 JS bundle 約 1.1 MB，後續可視需要拆分 three.js 與遊戲程式碼成獨立 chunk；載入失敗錯誤卡目前提供「返回標題」，後續可評估補上「重試」。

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
```

報告與截圖分別輸出至 `e2e/artifacts/`（桌機）與 `e2e/artifacts/mobile/`（行動／平板）。
