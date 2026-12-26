# 首版最終驗收報告（2026-12-27）

## 驗證門檻（最後一次修改後全新執行）

| 指令 | 結果 |
| --- | --- |
| `npm run typecheck` | exit 0 |
| `npm test` | exit 0，41 檔、365 項通過（預覽併發修正後） |
| `npm run build` | exit 0，JS 1,073.23 kB（gzip 294.19 kB），bundle 不含 WebAssembly |
| `npm run e2e` | exit 0，97/97 通過（351 秒），全程套用預覽 CSP 並模擬預覽代理併發上限（零 429） |

E2E 環境：Playwright 1.66.1 無頭 Chromium，`--use-angle=gl-egl`（NVIDIA GB10，OpenGL ES 3.2），1366×768，DPR 1，畫質 medium（陰影 2048）。

## 交付後修正：網頁預覽空白頁

- 原因：預覽代理用外部網域轉發請求，但 `vite preview` 預設只放行 localhost 和 IP，其他網域一律回 403「Blocked request」，所以預覽畫面是空白。
- 修正：`vite.config.ts` 的 `preview.allowedHosts` 和 `server.allowedHosts` 設為 `true`。
- 驗證：以 Dockerfile 建置映像、無網路啟動，外部網域 Host 回 200；iPhone 13 視窗大小可以看到標題畫面，Console 錯誤 0。另加 `test/game/previewConfig.test.ts` 和一項 E2E 檢核。

## 交付後修正：網頁預覽 CSP 擋下角色載入

- 現象：預覽回報 `CompileError: WebAssembly.instantiate() ... violates ... script-src 'self' 'unsafe-inline'`，角色載不進來，也無法開戰。
- 原因：預覽代理附加的 CSP 沒有 `wasm-unsafe-eval`、`connect-src` 只允許 `'self'`、`worker-src 'none'`。有兩處違規：
  1. 動畫庫 `ual_core.glb` 使用 `EXT_meshopt_compression`，`meshopt_decoder.module.js` 一匯入就會 `WebAssembly.instantiate`，被擋下。
  2. GLTFLoader 在 Chrome 用 `ImageBitmapLoader` 以 `fetch(blob:)` 載入 GLB 內嵌貼圖，被 `connect-src 'self'` 擋下。
- 修正：
  - `ual_core.glb` 無損解壓成標準 glTF（1.19 MB → 1.41 MB；27 個動畫片段、5265 條軌道逐值比對，差異 0）。
  - `src/assets/characters/loader.ts` 移除 meshopt 解碼器，以外掛把內嵌貼圖改走 `TextureLoader`（`<img>` 載入 blob:，屬 img-src，允許）。
  - LICENSES.md（含 public 副本）、licenses/characters.md、README.md、docs/architecture.md、PIPELINE.md 同步更新。
- 防再犯：`e2e/acceptance.mjs` 預設套用與預覽相同的 CSP（`--no-csp` 可關閉）；新增 `test/game/previewCsp.test.ts`，檢查執行期程式不用 WASM 解碼器、ImageBitmapLoader、Worker，且 GLB 不依賴壓縮擴充。這項測試在修正前會失敗 3 項。
- 剩 1 則 Console 警告「allow-scripts 與 allow-same-origin 同時存在」，來自預覽 CSP 本身的 sandbox 指令，與遊戲無關。

## 交付後修正：預覽中「場地或角色素材載入失敗」

- 現象：預覽中按「進入競技場開戰」後出現「無法繼續載入畫面：場地或角色素材載入失敗」，停在選場地畫面。
- 原因：預覽代理對同一預覽同時進行中的請求設有上限，超過 12 個直接回 429。進場時場地與角色會同時發出約 30 個貼圖與 GLB 請求；預覽走 HTTP/2，瀏覽器不會自行限流，因此部分請求被回 429，載入失敗。
- 修正：新增 `src/assets/requestQueue.ts` 全域素材請求佇列（同時最多 6 個，失敗以 250/500/1000 ms 退避重試，最多 4 次）。角色 GLB、角色貼圖與場地貼圖都改經這個佇列。
- 防再犯：
  - E2E 預設模擬預覽代理：同時 ≥ 12 個請求回 429，素材請求延遲 120 ms，並檢核全程零 429。修正前同條件下有 58 個請求被回 429，畫面停在選場地，和預覽中看到的一樣；修正後同時最多 6 個請求，零 429。
  - 新增 `test/assets/requestQueue.test.ts`（上限、重試、中止），`test/game/previewCsp.test.ts` 另檢查載入器都經過佇列。

## 對照 project-brief.md 首版驗收標準

1. 完整對戰閉環：標題與教學／設定 → 模式（PvE 基礎、PvE 進階、Local PvP）→ 4 職業 3D 選角（每位 ≥ 8 招出招表、展示台試演）→ 4 張場地選擇與切換 → BO3（PvE 基礎 2–0、PvE 進階 0–2、PvP 2–1 打滿 3 回合）→ KO 慢動作（timeScale 0.3）→ 結算 → 再戰、重新選角、更換場地、返回標題。全部通過。
2. 操作：暫停選單（暫停時模擬停止）、暫停內教學與出招表、單鍵盤左右分區雙人同時移動與出招、Gamepad API（虛擬標準手把：搖桿移動、X 輕攻擊、Start 暫停／恢復）。全部通過。
3. 授權與離線：`LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 三份逐位元組一致；全程外部網路請求 0。
4. 穩定性：Console error 0、warning 0、未捕獲例外 0、HTTP ≥ 400 0、失敗請求 0。

## 效能（E2E 實測）

| 場地 | 平均 FPS | p95 幀時間 | draw calls 平均／峰值 | 三角面平均 |
| --- | --- | --- | --- | --- |
| 商用開放式廚房 | 59.7 | 16.7 ms | 64 / 99 | 82.8k |
| 火場倉庫 | 59.6 | 16.7 ms | 65 / 95 | 76.0k |
| 現代急診／手術室 | 59.7 | 16.7 ms | 69 / 102 | 72.6k |
| 高空鋼構工地 | 59.9 | 16.8 ms | 70 / 102 | 77.3k |
| 工地（CPU 降速 4×） | 60.0 | 16.8 ms | 67 / 102 | 77.0k |

- 場地預算（`STAGE_PERF_BUDGET`）：draw calls ≤ 120、三角面 ≤ 250k，皆在範圍內。
- 重複開戰（4 場地 × 2 輪）：第二輪相對第一輪 GL textures、buffers 與 three geometries 成長皆為 0。回標題後殘留 GL textures 5、buffers 4。
- 限制：測試機 GPU 明顯強於一般筆電內顯，FPS 只能當參考；draw calls 與三角面不受硬體影響。實機筆電 FPS 尚未量測。

## 備註（超出首版範圍，未加做）

- 實機筆電（Intel／AMD 內顯）量測 FPS，必要時預設畫質改為 low。
- 主 JS bundle 1.1 MB，可拆分 three.js 與遊戲程式碼成兩個 chunk。
- 載入失敗錯誤卡目前只有「返回標題」，可加「重試」。

重跑方式：`npm run build && npm run e2e`，報告與截圖輸出到 `e2e/artifacts/`。
