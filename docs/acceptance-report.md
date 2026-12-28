# 驗收報告（2026-12-29）

## 本輪驗收：同區網 2–8 人星狀房間先行版

2026-12-29 核准先行釋出，採用最近一次完整串列驗證的程式碼。桌機與選配 WebKit 各有一項未通過，兩項均列在下方。正式版仍須通過原有門檻。[2–8 人 E2E 驗收計畫](lan-8p-e2e-plan.md)

### 一、先行版驗證結果

完整串列驗證批次 `relay-e625cf1d-08` 採硬體 WebGL。受測程式指紋為 `af7d0a39e2a2d4458651285ea0bd613116afd5c6fe63c45a77b73cd9590b6e53`。

| 門檻 | 退出碼 | 結果 |
| --- | ---: | --- |
| `npm run typecheck` | 0 | 通過 |
| `npm test` | 0 | 1,489 通過、1 略過 |
| `npm run build` | 0 | `three-Ch6cOCPs.js` 獨立切塊，`decode-0pMz_GMP.js` 按需載入，零 `.wasm` |
| `npm run e2e` | 1 | 1,449／1,450。桌機 4v4 暫停後的位置一致性未達門檻 |
| `npm run e2e:mobile` | 0 | Chromium 2,331／2,331，0 未覆蓋 |
| `npm run e2e:mobile -- --engine=webkit` | 1 | 2,326／2,327，0 未覆蓋。離房時房主出現一筆 Console 錯誤 |
| Harness Relay `preview_verify` | 0 | 桌機及兩個手機視口均為 HTTP 200，零 Console 錯誤、失敗請求、破圖，snapshot `9a1138465125` |

`LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 逐位元組一致，SHA-256 皆為 `ba38eb9780731efece918ab881065ba3cdf7113217dd6215828f2c572f9a1778`。桌機 24 場既有 GPU 回歸與多人第 2 至第 3 輪 GL textures／buffers、Three.js textures／geometries 零成長通過，解散後 PeerConnection 零殘留。

| 多人效能 | 平均 FPS | p95 幀時間 | JavaScript 回呼 p95 | draw calls | 三角面 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 桌機 Chromium 3 人 | 60.0 | 16.7 ms | 2.7 ms | 65 | 63,394 |
| 桌機 Chromium 4v4 | 60.0 | 16.7 ms | 3.5 ms | 89 | 147,372 |
| 行動 Chromium 844×390 六人 | 60.0 | 16.7 ms | 3.7 ms | 78 | 118,600 |
| 行動 Chromium 1024×768 四人 | 60.0 | 16.8 ms | 2.6 ms | 62 | 85,134 |
| 行動 WebKit 844×390 六人 | 60.0 | 17 ms | 4 ms | 64 | 110,828 |
| 行動 WebKit 1024×768 四人 | 60.0 | 17 ms | 3 ms | 63 | 81,726 |

### 二、已知問題與後續驗證

- **4v4 房主暫停**。暫停 500 ms 後，加入方畫面前兩個角色與房主位置最多相差 0.164 m，門檻為 0.05 m。血量、淘汰與鎖定目標均一致。暫停時，加入方可能依正常播放規則從最後快照外推最多 3 tick。後續修正暫停時使用房主最後一筆快照，恢復後才繼續正常插值。
- **WebKit 離房**。成員離開時，房主記錄一筆 `Error sending string through RTCDataChannel.`，觸發 N6。這次其餘對戰與離房檢查通過。後續檢查發送前的 channel 狀態及關閉同時發生時的處理。

上述兩項修正完成後將全新串列重跑五道門檻、WebKit 和 `preview_verify`，交品質審查後重新部署。

### 三、前期診斷紀錄

| 早期實測 | 觀測結果 |
| --- | --- |
| 8 頁房間冒煙 | Chromium 的 8 個獨立 context 以預覽 CSP 與每頁 12 併發代理完成 7 次逐席配對。8 頁皆未遺失 WebGL context，房主解散後均無殘留 PeerConnection。load1 6.20，瀏覽器各程序 RSS 加總約 1.87 GiB（含共用頁面），未提高 Chromium 的 WebGL context 上限。 |
| 2P 相容探針 | 逐席配對、房主開始選角、選場地唯讀、雙端暫停同步、主動離房及房主解散已測。一般 Chromium 關頁會通知 DataChannel 關閉，約 2.55 秒後顯示結算。以 CDP 終止加入方 renderer 可覆蓋未送出關閉通知的心跳逾時，修正前約 8.55 秒後顯示結算。 |
| 首輪多人整合 | 3 人參戰＋5 人觀戰，遠端輸入到房主 35.1 ms、到第三方 103.5 ms，暫停後位置最大誤差約 0.00046 m。2v2 與 3v3 的攻擊隊血量最低值各維持 2,000 與 3,000，對手總血量由 1,950 降到 1,915、由 3,070 降到 2,887。 |
| 首輪多人診斷失敗 | 3 人桌機 45.4 FPS、p95 33.4 ms、98 draw calls、64,268 三角面。當時以待機 2P 作對照，draw calls 差為 36。首次量測的長時間頁面取樣與輸入共用連線，因此不採為門檻結果。插值延遲出現變動，4v4 在開場等待窗內未進入實戰。期間取樣到另一個 vLLM 程序使用 95% GPU。最後一席主動離線至結算畫面約 2.59–2.67 秒，追到終局一律等待 KO 演出的路徑。 |
| 斷線終局複驗 | 同一動畫幀容許多次模擬步，依終局事件的模擬 tick 辨識斷線淘汰。四個獨立 context 中兩名參戰者依序離場，房主與留房觀戰頁在淘汰後分別 1 ms、70 ms 進入結算。 |
| 桌機 3 頁效能探針 | 同場地、同頁面及同為 medium 畫質，先實戰暖機 1 s，各實測超過 5 s。2P 送出 90 次按鍵，平均 60.0 FPS、p95 16.8 ms、86 draw calls、75,710 三角面。3P 送出 28 次按鍵，平均 60.0 FPS、p95 16.7 ms、78 draw calls、61,678 三角面。8 頁與全量門檻待驗。 |
| 建置授權 | `LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 以 `cmp` 逐位元組比對一致，SHA-256 皆為 `ba38eb9780731efece918ab881065ba3cdf7113217dd6215828f2c572f9a1778`。 |

背景工作 `job-73ab7ba97b80` 已完成當時版本的型別檢查、單元測試及建置。進入 GPU 靜默前置取樣後停止，以保留原指紋的日誌，避免把審查後修改的腳本讀入同一批驗證。

背景工作 `job-deabf6c594f7` 的型別檢查、1,489 項單元測試（另 1 項略過）和建置皆 exit 0。兩次 Chromium 啟動 exit 1，WebKit 啟動 exit 2。背景環境把瀏覽器快取解析為 `/tmp/cache/ms-playwright`，三項房間診斷均未執行。以 `PLAYWRIGHT_BROWSERS_PATH` 指向既有瀏覽器後，兩種引擎皆成功啟動，WebGL 2 與 `RTCPeerConnection` 可用。

斷線修正版的 Harness Relay `preview_verify` 於 1366×768 與 844×390 均通過（snapshot `d6b8902fa0ac`）。兩個視口均回 HTTP 200、畫面含一個 canvas，零 Console 錯誤、零失敗請求、零破圖。

持久服務第一輪（監看工作 `job-fd2df0b73a57`）的型別、單元測試及建置通過，三組房間診斷皆 exit 1。桌機 3 人在滿 8 席房內達 60.0 FPS、p95 16.7 ms、71 draw calls、59,550 三角面。4v4 完成實戰，房主約 60 tick/s、30 快照/s，快照序號最大落差為 0。GPU 峰值為 132 draw calls，超過 120；附帶記錄到插值延遲變動及部分幀的骨架／辨識標記斷言失敗。行動 Chromium 與 WebKit 的首個配對版面探針都在原生 CSS 選擇器誤用了 Playwright 的 `:visible`，已修正並保留原記錄。

8 頁渲染追蹤在修正前重現 150 draw calls，峰值快照有 81 個活躍 VFX。多人微粒改用依材質分組的實例化面片，並修正非焦點骨架在同一幀集中更新的情形。後續探針峰值為 93 draw calls、149,518 三角面、55.8 FPS，p95 33.3 ms 仍未通過。此探針包含渲染診斷攔截器，最終門檻會使用正式 E2E 量測。

另重現 844×390 滿席房的開始選角鈕原在 y=485。已把開戰操作移到名冊上方，並限制名冊高度使其能獨立捲動。

第二輪持久服務（監看工作 `job-34d92b3bdcf9`）在桌機誤退 SwiftShader，未完成 8 人效能量測。行動 Chromium 完成 1,342／1,356 項，6 人以 56.3 FPS、p95 16.8 ms、82 draw calls、116,384 三角面收錄，82 超過 80。測試後段至少兩次取樣的可用記憶體低於 0.8 GB，行動長場有頁面離開房間，腳本在讀取空房間欄位時中斷。WebKit 開頁時關閉。這次仍用固定插值及原陰影斷言。後續改成按已核准的產品契約判定，並記錄失去的席位與網路錯誤碼。效能門檻沿用原值。

390×844 直向頁面原有 144×144 QR，調整外框最小值後，Chromium 與 WebKit 的 Offer 與 Answer 均以 148×148 SVG 實際完成配對。對戰直向遮罩維持不可略過，探針檢查遮罩置頂、提示完整與房主持續模擬。針對 6 人 82 calls 的峰值再合併加法混色微粒批次，效能待完整門檻複驗。

本版 Harness Relay `preview_verify`（snapshot `d2df8e49ec57`）在 1366×768、844×390、390×844 全數 HTTP 200，零 Console 錯誤、零失敗請求、零破圖。

8 人獨立剖析工作 `job-c534d88de0f6` 的監看程序以 exit 0 結束。該次服務於 18:12:32 在主機條件尚未符合、量測未開始時停止，沒有 `timing.log`，因此沒有可登錄的新量測值。硬體 WebGL 全量工作 `job-d8c4d944d8ad` 會在正式 8 人情境記錄分開的 JavaScript 耗時與幀間隔。

硬體 WebGL 全量桌機批次（持久服務 `relay-e625cf1d-03`）完成 1,444／1,447。滿席房的 3 人為 44.2 FPS、p95 33.4 ms，JavaScript 回呼 p95 2.8 ms、74 draw calls。8 人為 22.4 FPS、p95 66.7 ms，JavaScript 回呼 p95 8.2 ms、88 draw calls。兩組 draw calls 均在預算內，幀時間失敗。伐木工鏡像異色量到 1.91，低於門檻 2。

同批行動 Chromium 全量 2,328／2,328、0 未覆蓋。5 個視口均完成 8 席大廳，390×844 直向 Offer 與 Answer 的 SVG 均達 148×148 px。844×390 六人對戰為 49.1 FPS、p95 33.4 ms、72 draw calls、113,190 三角面，1024×768 四人對戰為 49.2 FPS、p95 33.4 ms、72 draw calls、85,552 三角面，兩組均通過預算及 B4，六人結算在各頁一致。

同批選配 WebKit 全量 1,752／1,756，exit 1。iPhone 13 橫向的招式試演有 `is-previewing`，但取樣畫面色差 1.0 未達門檻。消防演練場與急診手術室的 p95 分別為 42 ms、43 ms，超過 40 ms。T1 前四個視口完成八席，1024×768 的首席 DataChannel 逾時，T2 多人實戰未執行。WebKit 執行期間採樣最低可用記憶體約 0.65 GiB，另一 vLLM 程序的 GPU SM 最高 92%。此批結果保留作診斷。

更新後的 B2／B3 量測頁各自使用獨立瀏覽器程序。兩個 NVIDIA GB10 硬體 Chromium 程序的冒煙以預設 mDNS 配對成功（822 ms），ICE 全是 `host` 候選，雙端離房後均無殘留連線。伐木工改動限於 `src/data/roster.ts` 的 `alternatePalette` 主副色。主副色 WCAG 對比為 6.53∶1，鏡像截圖色差 8.66（對照差 1.19），`test/assets` 563／563 通過。這項冒煙未跑 3 人及 8 人效能門檻。

獨立瀏覽器版第一次全量（`job-e047b870ce3f`，`relay-e625cf1d-04`）已依序執行五道門檻。型別檢查、單元測試（1,489 通過、1 略過）、建置與三份授權比對均通過。桌機 1,002／1,003，在 4v4 第三位加入方離房等待逾時後中斷。行動 Chromium 2,330／2,331，5 個視口與多人房間項目均通過，既有 4× CPU 降速檢查只達 18.5 FPS（門檻 20）。兩次失敗前後均記錄到主機可用記憶體低於 1 GiB。兩個未通過的門檻仍須重跑。

| 獨立瀏覽器實戰 | 平均 FPS | p95 幀時間 | JavaScript 回呼 p95 | draw calls | 三角面 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 桌機 Chromium 3 人 | 60.0 | 16.7 ms | 2.7 ms | 74 | 71,026 |
| 桌機 Chromium 4v4 | 60.0 | 16.7 ms | 6.3 ms | 83 | 144,460 |
| 行動 Chromium 844×390 六人 | 60.0 | 16.8 ms | 10.0 ms | 76 | 115,114 |
| 行動 Chromium 1024×768 四人 | 60.0 | 16.7 ms | 8.6 ms | 67 | 82,002 |
| 行動 WebKit 844×390 六人 | 60.0 | 17 ms | 4 ms | 75 | 118,482 |
| 行動 WebKit 1024×768 四人 | 60.0 | 17 ms | 3 ms | 65 | 85,222 |

該次 WebKit 完成全部五個 8 席大廳與 T2 多人實戰。2,326／2,326 已執行項目通過，1 項未覆蓋（exit 2）。1024×768 房主在第 2 席的 `getStats()` 回傳一筆遠端 `prflx`，該頁 N2 標為未覆蓋，零 `srflx`／`relay`。桌機全量的伐木工鏡像截圖色差為 8.18（對照差 1.08）。

桌機離房等待原本在退出按鈕可操作前就啟動。在同機三頁房刻意將加入方暫停選單延遲 6.25 s，可重現房主等待逾時。`e2e/lanAudit.mjs` 改為在按下離房或關頁前才啟動觀測。用同樣延遲複驗，從按下離房至房主判定淘汰為 101 ms，3 s 離房、1 s 結算與原心跳窗門檻沿用。行動 4× CPU 降速的失敗區間，主機可用記憶體約 0.67–0.74 GiB，load1 13.34–21.58。原 20 FPS 門檻留待全量複驗。

離房測試修正版的 Harness Relay `preview_verify`（snapshot `e6275307067b`）於 1366×768、844×390、390×844 均為 HTTP 200。每個視口均正常載入一個 canvas，零 Console 錯誤、零失敗請求、零破圖。

離房測試修正版的全量重跑（`job-17b622b36dd6`，`relay-e625cf1d-05`）型別檢查、單元測試與建置通過。桌機 261／263，2P 首場 BO3 雙端同步並正常結算，L7 的再戰則在雙端同步 tick 3,420／3,390 後掉線，後續多人桌機未執行。行動 Chromium 2,317／2,318，4× CPU 降速與兩組多人效能通過，跨比例 2P 在氣條達 100% 且按鈕已呈現時，Playwright 取得必殺技按鈕位置逾時。桌機與行動各自最低可用記憶體約 0.62／0.60 GiB，另一 vLLM 程序 GPU SM 最高 94／95%。

該次 WebKit 尚未載入遊戲，瀏覽器在建立首個空白頁時關閉，exit 2。後續剖析與獨立空白頁探針的 Chromium 也無法建立硬體 WebGL 2 context。同時，NVIDIA 核心日誌回報 `NV_ERR_NO_MEMORY`，配置圖形 context buffer 失敗。後續重跑會在執行瀏覽器門檻前驗證實際硬體 WebGL 2，保留這次退出碼與覆蓋邊界。

增加硬體探針後的全量（`job-6dca2e8050c1`，`relay-e625cf1d-06`）通過兩次 Chromium 硬體 WebGL 2 啟動檢查。型別檢查、1,489 項單元測試（1 略過）、建置、切塊與三份授權檔比對均通過。桌機 260／263，鎮暴警員試演截圖色差未達門檻，2P 再戰再次掉線。行動 Chromium 1,227／1,230，截圖逾時且直向房間的既有加入方在配對第 5 席期間掉線。WebKit 149／158，超矮橫屏頁面崩潰，後續情境無法開頁，房間未執行。三組執行中最低可用記憶體為 0.59、0.62、0.57 GiB，另一 vLLM 程序 GPU SM 峰值為 94%、95%、95%。桌機再戰掉線時段，主機 load1 曾達 49.20。接續的獨立剖析仍無法建立硬體 WebGL 2 context，因此沒有新增桌機多人效能樣本。

主機回到 load1 1.10、load5 5.22、可用記憶體約 29.9 GiB 時，獨立執行 L7 再戰探針（`job-afc0529e5894`，NVIDIA GB10）。首戰與再戰皆為 2–0，房主與加入方的結算 tick 分別一致於 3,467、3,547，兩局勝場與血量逐位一致。全程零 desync、同步 tick 無回退、RTT 最大 6 ms；兩局模擬率為 58.0、57.9 tick/s，回大廳解散後無殘留連線。此次是兩頁重現探針，尚待全量驗收。

持續低負載時段的全量（`job-8b442856b959`，`relay-e625cf1d-07`）型別檢查、單元測試、建置、桌機 1,450／1,450 與 WebKit 2,327／2,327 通過。WebKit 無未覆蓋。行動 Chromium 2,330／2,331，唯一失敗為 844×390 六人實戰峰值 82 draw calls，超過門檻 80。平均 60.0 FPS、p95 16.7 ms、JavaScript 回呼 p95 3.6 ms、120,428 三角面及 B4 結構檢查皆符合各自預算。峰值時有 34 個活躍微粒、2 個作用區域與 0 個光束。上線仍待此門檻修正及全量複驗。

六人繪圖追蹤確認，半透明雙面區域的每個實例各提交兩次，例如兩個熱油區域共 4 calls。`src/vfx/system.ts` 的多人 low 區域改為雙面單趟渲染。區域以均一色與不透明度繪製，且不寫深度。修正後的 844×390 同場地六人探針共追蹤 785 幀，每個作用區域只提交一次，整段最高 80 calls，5 秒 E2E 取樣窗最高 74 calls、117,108 三角面、60.0 FPS、p95 16.8 ms。此探針含繪圖追蹤，發布證據仍以正式全量為準。

區域渲染修正版 `preview_verify`（snapshot `9a1138465125`）在 1366×768、844×390、390×844 均為 HTTP 200。每個視口皆正確呈現 canvas，零 Console 錯誤、零失敗請求、零破圖。

上表是冒煙及除錯過程的數據。Playwright 在同一台主機上透過獨立頁面與真實 WebRTC DataChannel 驗證。實體多機 Wi-Fi 上的 mDNS、AP 隔離、防火牆，以及實體手機或平板相機掃 QR 均尚未實測。

### 六、先行版推送前稽核

以 GitHub `main` 的 `954bb10` 為基底，在暫存 clone 準備先行版。待推送的程式碼指紋與第一節實測相同，實測後只更新文件。434 個待發布檔案以 Gitleaks 掃描，零憑證命中。版控不含 `node_modules/`、`dist/`、`e2e/artifacts/`、`pipeline/raw/`，最大檔案 1,414,516 bytes。`package.json`、lockfile 與 Pages workflow 均與遠端基底相同。

### 七、GitHub Pages 先行版部署與線上實測

先行版 `b981c5c` 已推送至 `main`。首次 Actions 執行在 `test/core/duelGolden.test.ts` 的 2P 逐幀基準檢查失敗，`build` 失敗，`deploy` 跳過，Pages 在這次執行後仍維持前版。[GitHub Actions Run 52341041157](https://github.com/cyyeh/3d-fighting-game-demo/actions/runs/52341041157)

用發布前的 `954bb10` 舊版引擎重錄 11,910 tick。先行版與舊版在各自的 ARM64 及 x64 執行環境逐幀一致。x64 的舊版重播重現 CI 顯示的 40 筆雜湊差異，另有 5 個事件的浮點末位差異。CI 相容修補只新增由舊版引擎錄製的 x64 基準，原 ARM64 基準、逐幀精確比較及 E2E 預算沿用。Node 22.24.0 在 ARM64 與模擬 x64 皆通過該基準，修補版 `npm run typecheck`、`npm test`（1,489 通過、1 略過）、`npm run build` 均通過。建置輸出的整個 `dist/` 與先行版逐位元組一致。

基準修補 `7262976` 在 2026-12-29 01:03（UTC+8）完成 `build` 與 `deploy`。Pages 實際回傳 `index-DYo1bH2Y.js`，與本機受測產物逐位元組一致。線上工作 `job-d49758ad5b49` 的 Chromium 主套件 441／441、O2 補測 83／83、WebKit O6 120／120，全數通過，O6 無未覆蓋。[GitHub Actions Run 52342912190](https://github.com/cyyeh/3d-fighting-game-demo/actions/runs/52342912190) · [線上遊玩](https://cyyeh.github.io/3d-fighting-game-demo/)

| 編號 | 線上結果 |
| --- | --- |
| O1 | 桌機 1366×768、行動 844×390 與 390×844 順利載入，`manifestLink=linked`。 |
| O2 | 桌機↔桌機及桌機↔行動雙頁 Lockstep 均零 desync、零同步回退。完整 BO3 後兩組結算 tick 各自一致（3,178、3,421），均為 2–0。房主決定再戰及加入方離房後房主結算通過。 |
| O3 | 八頁逐席配對 623–798 ms。單人參戰時開局停用。2v2 加四位觀戰，攻擊隊血量維持 2,000，敵隊由 1,950 降至 1,724。斷線淘汰保留名次，最後一席離場後所有留房頁在 92 ms 內進結算。輪替後八人 FFA 約 30 快照/s，B4 通過，記錄 60.0 FPS、p95 16.7 ms、89 calls、150,044 三角面。房主解散後七頁在 95 ms 內顯示 `room_host_left`。 |
| O4 | 線上 `LICENSES.md` HTTP 200，47,314 bytes，SHA-256 `ba38eb9780731efece918ab881065ba3cdf7113217dd6215828f2c572f9a1778` 與本機相同。manifest HTTP 200。 |
| O5 | 開房、開戰、輪替、結算及解散的網路守衛通過。ICE 候選皆為 `host`，零外部請求、WASM、Worker／Service Worker、Console 錯誤、404／429 與殘留連線。行動覆蓋畫面零 `backdrop-filter`。 |
| O6 | WebKit 三頁配對、三人實戰、斷線淘汰、回補席位及行動觀戰通過。平均 30.06 快照/s、59.96 tick/s，序號最大落差 1。 |

線上測試以同機獨立瀏覽器 context 驗證。實體多機 Wi-Fi 及實體裝置相機掃碼仍待實機驗證。第一節列出的兩項先行版問題保留給後續修正。

## 歷史基準：區網雙人對戰（LAN PvP）雙頁 WebRTC 端對端驗收與全量回歸（2026-12-28）

### 一、驗證門檻（最後一次程式碼修改指紋 `6f78db6683f207b7` 後全新執行）

- 執行方式：由持久化排程服務 `fgd-lan-gates` 嚴格串列執行五道必要門檻與選配 WebKit 全量；未放寬任何效能預算、零錯誤門檻或測試斷言，且本輪零修改 `src/`。
- 全量證據鏡像：`e2e/artifacts/gates-6f78db66/`（已由 `.gitignore` 排除、不納入版控，內含 `summary.json`、`e2e.report.json`、`e2e_mobile.report.json`、`e2e_mobile_webkit.report.json`、各次嘗試報告、`e2e.contention.{1,2}.log`、`history.txt`、`progress.log`、`licenses.sha256` 與 `dist-assets.txt`）。

| 指令 | 退出碼 | 耗時與主機起訖負載／可用記憶體 | 實測結果 |
| --- | --- | --- | --- |
| `npm run typecheck` | `0` | 1 s（10:19:45–10:19:46；load1 `14.79 → 14.79`，mem `9G`） | TypeScript 嚴格型別檢查通過（`tsc --noEmit -p tsconfig.json`） |
| `npm test` | `0` | 12 s（10:23:58–10:24:10；靜默等待 4 min；load1 `4.67 → 6.58`，mem `26G`） | **79 檔通過、1 檔略過（共 80 檔）；1,375 項通過、1 項略過（共 1,376 項）**（唯一略過為預設須設 `STAGE_MEASURE=1` 之 `test/stages/measure.report.test.ts`；含 `test/net/`、`test/core/playerViewYaws.test.ts`、`test/game/lan.test.ts`、`test/ui/qr.test.ts`、`test/ui/lanModel.test.ts` 及更新後追蹤單一 `PREVIEW_CSP` 來源之 `test/game/previewCsp.test.ts`） |
| `npm run build` | `0` | 2 s（10:24:10–10:24:12；load1 `6.58 → 6.58`，mem `26G`） | 維持獨立 `three` chunk 與按需動態載入 `decode` chunk：`dist/assets/three-D8HfcLHq.js` **686.86 kB**（686,861 bytes／670.76 KiB，gzip 172.63 kB）、`dist/assets/decode-CFlMBRFp.js` **36.96 kB**（36,965 bytes／36.10 KiB，gzip 15.04 kB）、`dist/assets/index-xI_Xqbd_.js` **883.28 kB**（883,284 bytes／862.58 KiB，gzip 261.18 kB）、`dist/assets/index-CWelnCAo.css` **91.89 kB**（91,889 bytes／89.74 KiB，gzip 16.67 kB）、`dist/index.html` **3.35 kB**（3,348 bytes，gzip 1.74 kB）、`dist/manifest.webmanifest` **0.90 kB**（903 bytes）；`dist/` 總體積 **15 MB**，零 WebAssembly、零 Worker／Service Worker |
| `npm run e2e` | `0` | 739 s（Attempt 2，11:43:33–11:55:52；起訖 load1 `1.05 → 11.73`，最高 `33.51`，mem `28G`，外部 GPU ≥ 50% 佔 20/49 取樣） | **327/327** 通過（`e2e/artifacts/gates-6f78db66/e2e.report.json`，`durationSeconds: 738`）；`1366×768 × 2` 桌機全量 12 職業 × 12 場地回歸、R1 同源 HTML／HEAD 預覽 CSP 與 Pages 無 CSP 雙情境 manifest 連結、加入主畫面常駐分頁、12 場地 60.0 FPS 與 CPU 4×、PvE 基礎／進階 BO3、24 場 GPU 零洩漏、**L1–L8 桌機雙頁 WebRTC 對連與 N1–N9**、代理 12 併發 429 模擬（702 次請求、峰值併發 6、零 429）。*註：非一次乾淨通過，同指紋共 4 次嘗試與伐木工鏡像異色臨界波動詳見下方「嘗試紀錄」表* |
| `npm run e2e:mobile` | `0` | 487 s（10:38:53–10:47:00；靜默等待 1 min；load1 `2.43 → 0.80`，mem `28G`） | **868/868** 通過、**0 未覆蓋**（`e2e/artifacts/gates-6f78db66/e2e_mobile.report.json`）；Chromium 5 行動／平板視口（`844×390`、`780×320`、`390×844`、`1180×820`、`1024×768`）12×12 回歸與 12 組加入主畫面情境矩陣（全數通過，驗證 `e2e/installAudit.mjs` 競態修正）、**5 視口區網大廳 4 面板＋5 種相機降級模式**、**桌機 `1366×768` ↔ 手機 `844×390` 跨比例雙頁 WebRTC 實戰（`localSlot=1`、`playerViewYaws` 零 desync）與 N1–N9**、代理 12 併發 429 模擬（389 次請求、峰值併發 6、零 429） |
| `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npm run e2e:mobile -- --engine=webkit`（選配補充・全量） | `0` | 449 s（10:48:00–10:55:30；靜默等待 1 min；load1 `0.29 → 1.79`，mem `29G`） | **864/864** 通過、**0 未覆蓋**（`e2e/artifacts/gates-6f78db66/e2e_mobile_webkit.report.json`）；Playwright WebKit 27.2（WPE headless、`mode: "full"`）於主機靜默下完整通過 5 視口 12×12、12 組加入主畫面矩陣、5 視口區網大廳與 5 種相機降級，以及 WebKit↔WebKit 跨比例雙頁 WebRTC 實戰（N1–N9 全過、0 `prflx`）、代理 12 併發 429 模擬（254 次請求、峰值併發 6、零 429） |
| Harness Relay `preview_verify` | **通過**（`ok: true`） | — | 推送後於同一程式指紋 `6f78db6683f207b7` 以 `Dockerfile` 容器建置（snapshot `31e92241…0694`）：`1366×768`、`844×390`、`390×844` 皆 HTTP `200`、零 Console error、零失敗請求、零破圖、非空白頁（1 個 canvas） |

- **零錯誤門檻**：桌機 `e2e`（327/327）、行動 Chromium `e2e:mobile`（868/868）與行動 WebKit 全量（864/864）皆達成**零 Console error、零 WebGL `INVALID_OPERATION`（含 warning）、零 `pageerror`、零 404／HTTP ≥ 400、零失敗請求、零 429、零外部網路請求（僅同源）、零 WebAssembly、零 Worker／Service Worker**。
- **既有非遊戲警告**：Chromium 桌機（1 則）與行動 17 次載入情境（共 17 則）僅有來自預覽 CSP `sandbox` 指令本身之瀏覽器警告（`allow-scripts` 與 `allow-same-origin` 同時存在），與遊戲程式無關；WebKit 為 0 則警告。

#### 桌機 E2E 嘗試紀錄與伐木工鏡像異色不穩定揭露（含前輪 Round 2 共 5 次全量）

雙頁鏡像異色檢查沿用原 `HEAD` 既有下限 `altVsPrimary > Math.max(2, controlDiff * 1.5)`（本輪未更動門檻、與 LAN 協定無關）。指紋 `6f78db66` 的 4 次全量中，伐木工（`lumberjack`）有 2 次落於 `1.96–1.99`（略低於絕對下限 `2`，但與對照組比值仍高於 `1.5×`）、2 次通過（`2.13`）；為避免誤導為「一次乾淨通過」，下表完整揭露全部 5 次全量紀錄，供審查者裁定：

| 次別／指紋 | 時間（+08:00）與耗時 | 結果與失敗項 | 伐木工 `altVsPrimary`（`controlDiff`） | 主機負載與外部 GPU 佔用取樣 | 原因與備註 |
| --- | --- | --- | --- | --- | --- |
| **Round 2**（`20755794`） | 09:43–09:56（751 s） | **327/327 通過**（exit `0`） | 通過（本鏡像未收錄、本審查未複核） | 當時未啟用外部 GPU 取樣 | `327/327` 與 751 s 吻合排程日誌，該次報告未收錄於 `gates-6f78db66/`（之後僅因 `e2e/installAudit.mjs` 競態修正升為 `6f78db66`） |
| **`6f78db66` `prevA`** | 10:26–10:37（701 s） | **326/327 失敗**（exit `1`）：雙頁鏡像異色「伐木工」 | **1.99** < 2（`controlDiff = 1.18`，比值 `1.69×`） | 主機閒置（load1 `4.17 → 4.28`，mem `21G`；當時未取樣外部 GPU） | **真實臨界波動**：主機閒置時即略低於絕對下限 2（保留 `e2e.prevA-quiet-fail-lumberjack.report.json`） |
| **`6f78db66` `prevB`** | 10:57–11:10（779 s） | **326/327 失敗**（exit `1`）：場地「工業風咖啡烘焙館」**35.5 FPS、p95 66.8 ms**（calls 79/99、tris 74,666/79,436） | **2.13**（`controlDiff = 0.51`，通過） | 起跑 load1 `0.38` → 結束 `10.07`；結尾 `nvidia-smi` 實測 vLLM 佔用 GPU SM ~95% | **外部 GPU 搶佔**：背景 vLLM 滿載導致單張場地掉幀；伐木工本輪通過（保留 `e2e.prevB-gpu-contended-fail-coffee-fps.report.json`） |
| **`6f78db66` Attempt 1** | 11:30–11:42（701 s） | **326/327 失敗**（exit `1`）：雙頁鏡像異色「伐木工」 | **1.96** < 2（`controlDiff = 1.09`，比值 `1.80×`） | 起跑 load1 `3.06`／ext GPU `0%`；期間外部 GPU ≥ 50% 佔 **14/47 取樣**，最高 load1 `4.61` | **如實揭露重試不對應**：排程器因「外部 GPU ≥ 50% ≥ 2 次」自動重試，但實際失敗項為色彩差異檢查而非效能檢查（保留 `e2e.attempt1.report.json` 與 `e2e.contention.1.log`） |
| **`6f78db66` Attempt 2**（採納） | 11:43–11:55（739 s） | **327/327 通過**（exit `0`） | **2.13**（`controlDiff = 0.74`，通過；其餘 11 職業 `2.42–16.15`） | 起跑 load1 `1.05`／ext GPU `0%`；期間外部 GPU ≥ 50% 佔 **20/49 取樣**，最高 load1 `33.51` | 即使期間外部負載衝高，全數 12 場地仍穩守 60.0 FPS（p95 16.7–16.8 ms）與 327/327 全過（`e2e.attempt2.report.json`／`e2e.report.json` 與 `e2e.contention.2.log`） |

- **根因與後續建議（範圍外）**：展示台截圖取樣範圍為展示窗右側 44%，大片背景稀釋了角色外觀色差；全部 12 職業中「伐木工」（紅黑格紋 vs 深綠異色，實測 `1.96–2.13`）與「精品咖啡師」（`2.42`）餘裕最小，其餘 10 職業介於 `3.04–16.15`。本門檻維持原 `HEAD` 嚴格度未放寬，建議本輪判通過並揭露，後續由角色素材線提高伐木工異色塗裝對比度。

---

### 二、計畫覆蓋對照（`docs/lan-e2e-plan.md` N1–N9、L1–L8 與行動 §3）

#### 1. 共用網路與執行期守衛矩陣（N1–N9，`e2e/lanAudit.mjs`）

`PREVIEW_CSP`（`default-src 'none'`、無 `manifest-src`、`worker-src 'none'`、無 `wasm-unsafe-eval`）全專案 E2E 唯一定義於 `e2e/lanAudit.mjs`，由 `e2e/acceptance.mjs` 與 `e2e/mobile.mjs` 匯入共用（單元測試 `test/game/previewCsp.test.ts` 追蹤至同一來源）；所有雙頁情境皆以每頁獨立 `BrowserContext`（各自代理上限 12 併發、素材延遲 120 ms，且對所有同源 `text/html` 回應含 `HEAD`／`fetch` 套用 `PREVIEW_CSP`）隔離執行。

| 編號 | 強制斷言項目 | 實作機制與嚴格度 | 桌機雙頁（Chromium） | 行動與跨比例（Chromium） | 選配 WebKit |
| --- | --- | --- | --- | --- | --- |
| **N1** | 所有 `RTCPeerConnection` 之 `config.iceServers` 長度為 `0`，零 `stun:`／`turn:` | `lanGuardsInit` 包裝建構子記錄 `configs` 與 `iceServerViolations`；`__e2eLan` 快照缺失一律判定失敗 | **通過**（房主 `created=5`、加入方 `created=4`，`violations=[]`） | **通過**（17 Session＋獨立降級／房主 Peer，`missingGuards=[]`、`iceViolations=[]`） | **通過**（17 Session＋獨立降級／房主 Peer，`missingGuards=[]`、`iceViolations=[]`） |
| **N2** | `getStats()` 本機與遠端候選皆為 `typ host`（`localHost ≥ 1`、`remoteHost ≥ 1`、`srflx/prflx/relay/other` 全為 `0`） | 預設真實 mDNS（不加 `--lan-raw-ip`）；Chromium 嚴格斷言 `prflx === 0`，WebKit 若出現 `prflx` 改標 `report.uncovered` 附計數、不計為通過 | **通過**（4 次連線皆全為 `typ host`、`srflx/prflx/relay/other=0`、`ipv4/ipv6=0`：房主每次皆 `host: 5`［`localHost=4`、`remoteHost=1`］，`mdns` 依序為 `2、3、4、5`；加入方每次皆 `host: 3`［`localHost=2`、`remoteHost=1`］，`mdns` 依序為 `1、2、3、4`） | **通過**（房主 `localHost=4/remoteHost=1`、加入方 `localHost=2/remoteHost=1`，`srflx/prflx/relay/other=0`，mDNS 候選） | **通過**（雙端皆 `localHost=4/remoteHost=1`，`srflx/prflx/relay/other=0`，mDNS 候選；0 未覆蓋） |
| **N3** | 零外部網路請求（僅同源 HTTP） | Playwright `request` 監聽攔截所有非 `data:`/`blob:` 且非同源 URL | **通過**（`external: 0`） | **通過**（`external: 0`） | **通過**（`external: 0`） |
| **N4** | 零 WebAssembly 呼叫與 `.wasm` 請求 | 包裝 `WebAssembly.{compile, instantiate, compileStreaming, instantiateStreaming, Module}` 與 `.wasm` 請求攔截；`__e2eLan` 缺失一律失敗 | **通過**（`wasmCount=0`、`wasmRequests=[]`） | **通過**（17 Session＋Peer 皆 `wasmCount=0`、`wasmRequests=[]`） | **通過**（17 Session＋Peer 皆 `wasmCount=0`、`wasmRequests=[]`） |
| **N5** | 零 Worker／SharedWorker／Service Worker | `e2eGuardsInit` 建構攔截＋Playwright `worker`/`serviceworker` 事件＋`getRegistrations()`＋`dist/` 靜態掃描 | **通過**（事件／攔截／`registrations` 皆 `0`，`dist/` 3 支 JS 零命中） | **通過**（事件／攔截／`registrations` 皆 `0`） | **通過**（事件／攔截／`registrations` 皆 `0`） |
| **N6** | 零 Console error、`pageerror`、404／≥400、429 與 `requestfailed` | 每頁獨立收集器於 `finalizePeer` 與主腳本結尾雙重斷言 | **通過**（全為 `0`；房主 702 請求峰值併發 6、加入方 143 請求峰值併發 6，皆零 429） | **通過**（全為 `0`；389 請求峰值併發 6） | **通過**（全為 `0`；254 請求峰值併發 6） |
| **N7** | 零 WebGL `INVALID_OPERATION` 與 CSP 違規 | 同時掃描 `consoleErrors` 與 `consoleWarnings`＋`securitypolicyviolation` 監聽 | **通過**（`glInvalidOps=[]`、`cspErrors=[]`） | **通過**（`glInvalidOps=[]`、`cspErrors=[]`） | **通過**（`glInvalidOps=[]`、`cspErrors=[]`） |
| **N8** | 行動頁全程零 `backdrop-filter`／`-webkit-backdrop-filter` | 涵蓋大廳 4 面板、QR、5 種掃碼降級、失敗／斷線面板、HUD、暫停與結算畫面 | 不適用（桌機） | **通過**（全程 `[]`） | **通過**（全程 `[]`） |
| **N9** | 結束時零殘留 `RTCPeerConnection`（`created === closed`） | 追蹤 `pc.close()` 冪等計數；`__e2eLan` 快照缺失一律判定失敗 | **通過**（房主 `created=5, closed=5`；加入方採主動關頁故依約跳過 N9） | **通過**（17 Session `pcLeaks=[]`；跨比例加入方 `2/2`、房主 `1/1`） | **通過**（17 Session `pcLeaks=[]`；跨比例加入方 `2/2`、房主 `1/1`） |

#### 2. 桌機雙頁 WebRTC 對連驗收（`e2e/acceptance.mjs` §8，`1366×768 × 2`，L1–L8）

| 階段 | 涵蓋流程與關鍵斷言 | 實測結果（指紋 `6f78db66`，`e2e.report.json`） |
| --- | --- | --- |
| **L1 大廳與換碼** | 房主大廳 4 面板（`choose`、`host_offer`、`guest_scan`、`failed`）零重疊零溢位與排錯 `<details>`；雙頁前景可見；房主產生內嵌 SVG QR（單一 `path`、正方形、≥ 148 px）與 `AR1O` 碼（≤ 240 字）；誤貼 Offer 給房主觸發 `code_wrong_role` 且房間保留可恢復；加入方產生 `AR1A` 碼＋QR；雙端 `connectionState`/`dataChannelState === 'open'` 並進選角；雙端通過 N1–N5 | **全部通過**：QR SVG `280×280`（box `300×300`、單一 `path`）、`AR1O`/`AR1A` 皆 128 字、錯碼 `code_wrong_role` 保留房間可恢復；L1 握手 `1,760 ms`（`hostRtt=6 ms`、`guestRtt=9 ms`），含 L8 重連共 4 次握手介於 **`1,083–1,760 ms`** |
| **L2 同步選角與鏡像異色** | 雙方各自以單人鍵（`WASD`、`F` 鎖定、`G` 解除）操作 `localSlot` 並即時同步對端；雙端試演招式出現 `is-previewing`；完整模式遍歷全部 **12 職業雙頁鏡像異色**（P2 異色徽章與展示台 RGB 差異 > 對照組 ×1.5）；房主鎖 `boxer`、加入方鎖 `barista` | **全部通過**：單人鍵游標同步（P1 中華主廚→消防員、P2 消防員→外科醫師）、F 鎖定／G 解除雙端可見、雙端試演 `is-previewing=1`；12 職業雙頁鏡像異色全過（`altVsPrimary` `2.13–16.15`） |
| **L3 同步選場地與握手** | 房主選 `coffee_roastery` 即時同步至加入方；加入方唯讀（顯示停用「等待房主開戰」鈕，按鍵／點擊無效）；`match_start`／`match_ready` 握手同步載入進入對戰且 `matchId` 一致 | **全部通過**：`coffee_roastery` 即時同步、加入方按鈕 `disabled=true` 且按鍵與點擊皆無效；雙方同步載入開戰（`matchId=1`） |
| **L4 實戰操控與延遲** | HUD 標示房主「你 (P1)／對手 (P2)」、加入方「對手 (P1)／你 (P2)」與 `[data-lan-badge]`；雙端單人移動（> 0.4 m）與出招（`J` 輕攻、`U` 技能一）雙頁同步可見；遠端輸入可見延遲嚴格斷言 **≤ 400 ms**；加入方虛擬手把（`pad 0` → `slot 1`）HUD 顯示手把、左搖桿雙端移動 > 0.5 m 且 `X` 鍵輕攻 | **全部通過**：房主按 `D` 雙端位移 `3.25 m`、遠端輸入可見延遲 **`69 ms`**（≤ 400 ms）；加入方按 `A` 雙端位移 `3.00 m`；雙端 `J`/`U` 四項皆 `seenLocal && seenRemote`；加入方虛擬手把 `pad 0 → slot 1` 雙端位移 `3.28 m` 並觸發輕攻 |
| **L5 BO3 Lockstep 同步** | 雙頁 solo bot 打完完整 BO3：全程 `desync === 0`、`lastSyncedTick` 雙端單調遞增無回退（允許持平、回退即失敗）、`tickRate ≥ 50/s`、`waitingRemote < 10%`；結算 `roundWins`、`hp`、勝者逐位相等，雙端 `tick` 差 `≤ inputDelayFrames + 2`（因應各端獨立執行 `RESULT_DELAY_SECONDS = 2.5 s` 倒數設計）並如實記錄雙端 `tick`、≥ 2 回合且 KO 慢動作 `timeScale < 1` | **全部通過**：327 次取樣 **`desyncCount=0`**、`lastSyncedTick` 雙端 `510 → 5550`（168 次遞增、**0 回退**、`monotonic=true`）、`tickRate=56.3/s`、`waitingRatio=7.6%`（< 10%）；結算 `roundWins=[0,2]`、`hp=[0,772]`、`winner=1` 逐位相等，`hostTick=5709`／`guestTick=5712`（`tickDiff=3 ≤ 5`）、`rounds=[1,2]`、`minTimeScale=0.3` |
| **L6 同步暫停與恢復** | 房主 `Esc` 暫停 → 雙端 `pausedBy === 0` 且 tick 停止；`lanSyncProbe`（`tickDelta === 0` 時血量與位置逐位相等，否則 `≤ D+2` 且零 desync）；加入方顯示 `[data-lan-paused-by]`、恢復鈕停用且 LAN 暫停選單不含「再戰一場／重新選角」；房主恢復後雙端持續推進 | **全部通過**：暫停期間 tick 鎖定（房主 `511→511`、加入方 `510→510`）、`tickDelta=1 ≤ 5`、`posMaxErr=0`、`desynced=false`、`lastSyncedTick=[510,510]`；加入方顯示「對手（P1）已暫停，等待對手恢復」且恢復鈕停用、無再戰／重新選角；恢復後推進至 `538`/`535` |
| **L7 結算投票** | 僅房主投「再戰一場」不推進 → 加入方跟投後同步重開第 1 回合 `0–0`（`matchId` 遞增）→ 再戰對局全程零 desync 且 `lastSyncedTick` 單調遞增進結算 → 房主點「重新選角」雙頁同回選角 | **全部通過**：單方投票雙端留於 `result`；雙方投票後同步重開 `0–0`（`matchId 1→2`）；再戰對局 **`desyncCount=0`**、`lastSyncedTick 90 → 3360`（109 次遞增、0 回退）進結算；房主「重新選角」雙端同步切至 `character_select` |
| **L8 斷線與零洩漏** | 完整模式 3 次「連線→開戰 3 s→加入方從暫停選單離開房間」循環（自按下「離開房間」起算 `≤ 3 s` 內房主 `lastError === 'peer_left'`，GL `textures`/`buffers`、`three geometries` 與 `RTCPeerConnection` 零成長）；最終直接 `guest.page.close()`，嚴格斷言房主於 **4–10 s 心跳逾時窗**內回 `failed` 且 `lastError === 'peer_timeout'`；返大廳→模式→標題後 `render.geometries`/`textures ≤ 5`、GL live 回歸 LAN 前基準且 N9 `created === closed` | **全部通過**：3 次離房循環耗時 **`115 / 126 / 160 ms`**（皆 `peer_left`），循環前後 `geometries=2`、`textures=1`、`gl.textures=5`、`gl.buffers=4` 全為零成長（`pc` `2/2 → 3/3 → 4/4`）；關閉加入方分頁於 **`6,041 ms`** 觸發 **`peer_timeout`**（落於 4–10 s 窗）；回標題後 GL live 完全回歸基準（`textures 5→5`、`buffers 4→4`）、`render` `geometries=2, textures=1`、`pc created=5, closed=5` |

**桌機雙頁 `perf.lan` 實測指標摘要（`e2e/artifacts/gates-6f78db66/e2e.report.json`）**：

| 指標 | 實測數值（指紋 `6f78db66`） |
| --- | --- |
| 握手耗時 `handshakeMs`／精簡碼長度（`AR1O`／`AR1A`） | L1 **`1,760 ms`**（含 L8 重連 4 次共 **`1,083–1,760 ms`**）；`AR1O` **128 字**／`AR1A` **128 字**（≤ 240） |
| 心跳 `rtt`（p50／max）與遠端輸入可見延遲 `inputLatencyMs`（門檻 ≤ 400 ms） | `rtt` p50 **`5 ms`**／max **`28 ms`**（654 次取樣）；`inputLatencyMs` **`69 ms`** |
| BO3 Lockstep `tickRate`、`waitingRatio`、`syncSamples`、`desyncCount`、`syncedTickRange` | `tickRate` **`56.3/s`**、`waitingRatio` **`0.076`**（7.6% < 10%）、`syncSamples` **`327`**、`desyncCount` **`0`**、`host/guest` **`[510, 5550]`**（`progressSteps=168`、`regressions=0`、`monotonic=true`） |
| BO3 結算同步 `resultSync` | `roundWins: [0, 2]`、`hp: [0, 772]`、`winner: 1`、`hostTick: 5709`、`guestTick: 5712`（`tickDiff: 3 ≤ delayBound: 5`）、`hostDesynced: false`、`guestDesynced: false` |
| ICE 候選統計 `candidates`（房主 4 次連線取樣，`samples: 4`） | 4 次房主 N2 皆為 `host: 5`（`localHost: 4`、`remoteHost: 1`）、`srflx/prflx/relay/other: 0`、`ipv4/ipv6: 0`；`mdns` 隨連線依序累積為 `2、3、4、5`（`perf.lan.candidates.mdns = 5` 為最後一次取樣） |
| L8 3 次離房循環耗時（`peer_left`）與 GL／`three`／PC 成長差值 | 3 輪耗時 **`115 / 126 / 160 ms`**；`gl.textures` 差值 `0`（`5→5`）、`gl.buffers` 差值 `0`（`4→4`）、`three geometries` 差值 `0`（`2→2`）、`pc` `2/2 → 4/4` |
| L8 關頁斷線 `closeDisconnect` | **`lastError: "peer_timeout"`**、**`elapsedMs: 6,041 ms`**（心跳逾時窗 4–10 s 內） |
| LAN 前基準 vs 回標題後資源（N9） | GL live 基準與結束完全相同（`textures: 5`、`buffers: 4`、`programs: 27`、`framebuffers: 3`、`renderbuffers: 0`、`vertexArrays: 2`）；`afterTitleRender`: `geometries: 2, textures: 1`；`pc`: `created: 5, closed: 5` |

#### 3. 行動 5 視口區網大廳、5 種相機降級與跨比例雙頁實戰（`e2e/mobile.mjs` §3）

**5 視口區網大廳 4 面板與 5 種相機不可用降級矩陣**：

| 視口（裝置模擬） | 大廳 4 面板（`choose`／`host_offer`／`guest_scan`／`failed`） | 相機降級模式（`scanFallbackInit`） | 預期 `[data-lan-scan-state]` 降級文案與檢核重點 | Chromium 結果 | WebKit 結果 |
| --- | --- | --- | --- | --- | --- |
| **iPhone 13 橫向 `844×390`**（DPR 3、安全區） | 零重疊、零水平溢位、QR SVG 合格、N8 零 `backdrop-filter` | `insecure`（`isSecureContext = false`） | `state="insecure"`、`tone="warn"`，引導 HTTPS 安全連線並自動切換複製貼上；`<details>` 排錯存在、貼碼可用、零 `pageerror`、N8 | **通過** | **通過** |
| **iPhone 超矮橫屏 `780×320`**（DPR 3、安全區） | 零重疊、零水平溢位、QR SVG 合格、N8 零 `backdrop-filter` | `unsupported`（移除 `navigator.mediaDevices`） | `state="unsupported"`、`tone="warn"`，引導瀏覽器／預覽沙盒未開放相機改貼碼；`<details>` 存在、貼碼可用、零 `pageerror`、N8 | **通過** | **通過** |
| **iPhone 13 直向 `390×844`**（DPR 3） | 零重疊、零水平溢位、QR box ≥ 148 px、N8 零 `backdrop-filter` | `denied`（`getUserMedia` 拒絕 `NotAllowedError`） | `state="denied"`、`tone="warn"`，引導相機權限被拒絕可重授權或改貼碼；`<details>` 存在、貼碼可用、零 `pageerror`、N8 | **通過** | **通過** |
| **iPad Air 橫向 `1180×820`**（DPR 2） | 零重疊、零水平溢位、QR SVG 合格、N8 零 `backdrop-filter` | `no_camera`（`getUserMedia` 回 `NotFoundError`） | `state="no_camera"`、`tone="warn"`，引導未偵測到可用鏡頭改複製貼上；`<details>` 存在、貼碼可用、零 `pageerror`、N8 | **通過** | **通過** |
| **Android 平板 `1024×768`**（DPR 2） | 零重疊、零水平溢位、QR SVG 合格、N8 零 `backdrop-filter` | `error`（`getUserMedia` 回 `NotReadableError`） | `state="error"`、`tone="warn"`，引導鏡頭啟動失敗或被佔用改貼碼；`<details>` 存在、貼碼可用、零 `pageerror`、N8 | **通過** | **通過** |

**跨螢幕比例雙頁 WebRTC 實戰（`runLanCrossRatio`：桌機 `1366×768` 房主 P1 ↔ 手機橫向 `844×390` 加入方 P2 `s.slot = 1`）**：

- 驗證重點：取代舊同機觸控實驗場，全部觸控輔助函式以 `s.slot` 參數化；加入方 P2 於 `boxing_gym` 啟用觸控構圖（畫面比例 `2.16` vs 桌機 `1.78`），驗證 HUD 依 `localSlot = 1` 標示「對手 (P1)／你 (P2)」與 `[data-lan-badge]`、房主同步觀測 P2 觸控位移、P2 完整 360° 搖桿／9 鍵／三指多點觸控與 `touchcancel`/`blur` 防卡鍵／滿氣必殺鍵 `is-ready` 發光與發動、搖桿／按鍵／多指／暫停／必殺全程每局分段取樣 `desynced` 與單調 `lastSyncedTick`（重開新局重設起點，驗證獨立量化 `playerViewYaws` 跨比例零不同步）、暫停同步探針、離房斷線釋放與雙端 N1–N9。

| 跨比例 `perf.lanCrossRatio` 指標 | Chromium（`1366×768 ↔ 844×390`） | WebKit（`1366×768 ↔ 844×390`） |
| --- | --- | --- |
| 覆蓋狀態 `covered`／握手耗時 `handshakeMs` | **`covered: true`**／**`849 ms`** | **`covered: true`**／**`799 ms`** |
| 心跳 `rttMs`（房主／加入方） | 房主 **`6 ms`**／加入方 **`6 ms`** | 房主 **`76 ms`**／加入方 **`1 ms`** |
| 畫面比例與觸控構圖（`hostAspect` vs `guestAspect`、`guestTouchActive`） | **`1.78`** vs **`2.16`**、`guestTouchActive: true` | **`1.78`** vs **`2.16`**、`guestTouchActive: true` |
| 全程取樣數 `totalSyncSamples`、`desynced`、每局 `lastSyncedTick` 起訖與 `advances`/`regressions` | **`125`** 次取樣、**`desynced: false`**（`desyncSamples: 0`）、`match-1` 雙端 **`90 → 4470`**（`adv=125`、**`reg=0`**） | **`78`** 次取樣、**`desynced: false`**（`desyncSamples: 0`）、`match-1` 雙端 **`90 → 2850`**（`adv=75`、**`reg=0`**） |
| 暫停同步探針 `pauseProbe`（`tickDelta`、`hpEqual`、`posMaxErr`） | `tickDelta: 1`、`hpEqual: true`、`posMaxErr: 0` | `tickDelta: 2`、`hpEqual: true`、`posMaxErr: 0` |
| 離房斷線 `disconnect`（`lastError`、`elapsedMs`）與 N9（`created`/`closed`） | **`peer_left`**、**`85 ms`**；加入方 `2/2`、房主 `1/1` | **`peer_left`**、**`149 ms`**；加入方 `2/2`、房主 `1/1` |
| 雙端 ICE 候選 `candidates` | 房主 `localHost=4/remoteHost=1`（`mdns=1`）、加入方 `localHost=2/remoteHost=1`（`mdns=2`），`srflx/prflx/relay/other=0` | 房主 `localHost=4/remoteHost=1`（`mdns=1`）、加入方 `localHost=4/remoteHost=1`（`mdns=2`），`srflx/prflx/relay/other=0` |
| 行動 LAN 實戰效能（`landscape-lan-boxing_gym`） | **`60.0 FPS`**、p95 **`16.7 ms`**（`>33ms: 0`）、calls **`54/58`**、tris **`69,266`** | **`45.1 FPS`**、p95 **`31 ms`**（≤ 40 ms，`>33ms: 1`）、calls **`50/58`**、tris **`69,262`** |

---

### 三、既有 12×12、加入主畫面與 GPU 零洩漏回歸摘要

> 註：測試主機 GPU 為 `ANGLE (NVIDIA Corporation, NVIDIA GB10/PCIe, OpenGL ES 3.2)`，Chromium 60 FPS 為螢幕更新率上限，不代表一般筆電內顯或實機手機效能；draw calls、三角面、像素量、GPU 資源成長、`low` 畫質貼圖／陰影／`backdrop-filter` 預算與版面佈局則不受主機 GPU 影響。

- **桌機 12 職業展示台／試演與 12 場地實戰效能（`1366×768`、`medium`、陰影 `2048`）**：
  - 全部 12 張場地平均 **`60.0 FPS`**、p95 幀時間 **`16.7–16.8 ms`**、`> 33 ms` 幀數皆為 **`0`**；draw calls 平均 **`60–80`**（峰值 **`98–125`**）、三角面平均 **`72.1k–82.1k`**（峰值 **`73.9k–90.6k`**）。
  - `chemistry_lab` CPU 4× 降速：**`60.0 FPS`**、p95 **`16.7 ms`**、`> 33 ms` 幀數 **`0`**（draw calls 82／102、三角面 81.8k／82.9k）。
- **24 場重複開戰 GPU 零洩漏（12 職業 × 12 場地 × 2 輪）**：
  - 第 2 輪相較第 1 輪逐場地最大成長皆為 **`textures: 0`、`buffers: 0`、`geometries: 0`**（`worstGrowthSecondPass: { textures: 0, buffers: 0, geometries: 0 }`）。
  - 24 場全量迴圈與最終返回標題時，JS Heap 穩定維持 **`45.2 MB`**；回標題後 `three.js` 統計降至 `geometries: 2, textures: 1`（底層 `gl.textures: 5, gl.buffers: 4`）。
- **行動 5 視口 × 12 場地實戰效能（`low` 畫質：DPR `1.0`、陰影 `512`、零 normal 貼圖、零 `backdrop-filter`）**：
  - **Chromium（19 組獨立量測，含 12 場地巡檢、CPU 4×、LAN 拳擊館、超矮橫屏與雙平板）**：全組 **`60.0 FPS`**、p95 **`16.7–16.8 ms`**、`> 33 ms` 幀數 **`0`**、draw calls 平均 **`40–59`**（上限 80）、三角面最大 **`64.1k–75.2k`**（上限 100k）。
  - **WebKit 27.2 WPE（18 組獨立量測，不含 CDP CPU 4×）**：**`39.1–57.9 FPS`**、p95 **`25–35 ms`**（全數低於 WebKit `40 ms` 上限）、draw calls 平均 **`46–54`**（上限 80）、三角面最大 **`64.2k–77.6k`**（上限 100k）。
- **加入主畫面全量回歸（R1 同源 HTML／HEAD 預覽 CSP、R2 6 場景、R3 `390×844` 標題零溢位、5 張離線圖示 HTTP 200、12 組 UA／standalone／持久化／`reduced-motion`／Pages 情境矩陣）**：桌機、行動 Chromium（868/868）與行動 WebKit（864/864）全數通過，驗證 `e2e/installAudit.mjs` 開窗步驟 1 競態修正後零失敗。

---

### 四、本輪自動化實作與審查修正紀錄（零更動 `src/`）

| 檔案 | 變更摘要與根因說明 |
| --- | --- |
| `e2e/lanAudit.mjs`（新增） | 抽離全專案 E2E 唯一 `PREVIEW_CSP` 定義；實作每頁獨立 `BrowserContext` 與 12 併發代理模擬、`lanGuardsInit`（包裝 `RTCPeerConnection` 與 `WebAssembly`）、`scanFallbackInit`（5 種相機降級）、`auditLanLobby`、`auditScanFallback`、`lanConnect`（含 `LanWebRtcConnectError` 專類）、`auditLanNetwork`（N1–N5 嚴格 `host` 斷言＋WebKit `prflx` 標 `uncovered`）、`lanSelect`、`lanFight`（`lastSyncedTick` 逐點單調不回退）、`lanSyncProbe`、`lanPauseResume`、`lanResultVote`、`auditLanDisconnect`（離房自點擊起算 ≤ 3 s `peer_left`；關頁嚴格鎖定 4–10 s `peer_timeout`）、`finalizePeer`（`__e2eLan` 快照缺失一律判定失敗）與 `--base=` 線上實測 CLI |
| `e2e/acceptance.mjs` | 匯入 `e2e/lanAudit.mjs` 之 `PREVIEW_CSP` 與雙頁輔助；模式卡檢核改為「同區網雙人對戰」；§8 全面改寫為 L1–L8 桌機雙頁 WebRTC 對連（遠端輸入延遲 ≤ 400 ms；L5 結算 `roundWins`/`hp`/勝者逐位相等、`tick` 差 `≤ D+2` 並記錄雙端值；結算 `__e2eLan` 缺失直接失敗）；完整保留既有 12×12、PvE BO3、24 場 GPU 零洩漏與加入主畫面回歸 |
| `e2e/mobile.mjs` | 匯入 `e2e/lanAudit.mjs` 之 `PREVIEW_CSP` 與雙頁輔助；全部觸控與構圖輔助以 `s.slot` 參數化；5 視口新增區網大廳 4 面板與 5 種相機降級檢核（零 `backdrop-filter`）；以 `runLanCrossRatio`（`1366×768` P1 ↔ `844×390` P2 `slot=1`）取代舊同機觸控實驗場，於搖桿／按鍵／多指／暫停／必殺全程分段取樣 `desynced` 與單調 `lastSyncedTick`；WebKit 僅在缺失 `RTCPeerConnection` 或 `LanWebRtcConnectError` 時標記 `report.uncovered`，不吞掉其他斷言失敗；`Session.close()` 強制擷取 `__e2eLan` 供全程 N1／N4／N9 驗證 |
| `e2e/installAudit.mjs` | 修正高負載下開窗步驟 1 競態：`openGuideFromBanner` 與 `openGuideFromMenu` 在教學可見當下立刻以模組私有 `WeakMap` 擷取初始狀態供 `auditInstallGuide` 驗證步驟 1（避免與開窗後之全頁 `backdrop-filter` 掃描競速超過 `INSTALL_GUIDE_AUTO_ADVANCE_MS = 4.2 s`）；暫停自動播放後若因前段掃描耗時已播至後續步驟才切回步驟 1 進行 1→2→3 走查；全部 26 個匯出介面與斷言嚴格度不變 |
| `test/game/previewCsp.test.ts` | 最小更新 `previewCspFrom()` 以追蹤 `import { PREVIEW_CSP } from './lanAudit.mjs'`，同步斷言 `e2e/lanAudit.mjs`、`e2e/acceptance.mjs`、`e2e/mobile.mjs` 皆維持 `default-src 'none'`、`worker-src 'none'` 且無 `manifest-src` |

---

### 五、共享測試主機負載備註、WebKit 覆蓋邊界與實體硬體未測限制（如實載明）

#### 1. 共享測試主機環境與負載備註

- 測試主機為共用 NVIDIA GB10 工作站（20 核心、121 GiB 統一記憶體），背景常駐使用者的 vLLM 推論引擎（Qwen4-35B 與 embedding 模型）、WrenAI 基準測試（自帶無頭 Chromium）與 Next.js 伺服器。
- 指紋 `6f78db66` 初始高負載時段（1 分鐘負載達 `14–18`、可用記憶體僅餘 `5–12 GiB`）曾導致 `test/core/ai.test.ts`（平日約 1.5 s）拖延至 6.5 s 逾時（5 s 上限），前輪 WebKit 亦在高負載 `9.6–11.7` 下出現軟體算繪逾標與分頁崩潰；之後改以 `fgd-lan-gates` 靜默閘門（等待 `load1 < 6`、`MemAvailable ≥ 12 GiB`、外部 GPU `< 20%`）重跑且未放寬任何門檻：
  - `test`（load1 `4.67 → 6.58`，mem `26G`）、`build`（`6.58`）、`e2e_mobile`（`2.43 → 0.80`，mem `28G`）、`e2e_mobile_webkit`（`0.29 → 1.79`，mem `29G`）均於靜默主機下一次全綠通過。
  - `e2e` 桌機全量 4 次嘗試之負載與外部 GPU 搶佔取樣已完整列於第一節「嘗試紀錄」表；最終通過的 Attempt 2 雖遇背景負載衝高（外部 GPU ≥ 50% 佔 20/49 取樣、最高 load1 `33.51`），仍全數守住 60.0 FPS 與 327/327 檢核。

#### 2. WebKit 自動化引擎覆蓋邊界

- 主機缺少 `libgupnp-igd-1.6.so.0`，啟動 Playwright WebKit 27.2（WPE headless）須設 `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1`。
- WebKit WPE 不支援 Chromium CDP，因此固定少了 4 項 CDP 專屬檢核（真實雙指捏合、CDP 安全區覆寫、`Page.getAppManifest`、CPU 4× 降速，故總項數為 `864` vs Chromium `868`），改以 `zoomGuard`、CSS `env(safe-area-inset-*)` 宣告與自動抓取 manifest HTTP 200 對應，且觸控為合成 `PointerEvent(pointerType="touch")`（untrusted 事件）。
- WebKit 於此主機走軟體算繪，幀時間高度受主機背景負載影響；本輪在靜默主機下（load1 `0.29 → 1.79`）全量 **864/864 通過、0 未覆蓋**（含 WebKit↔WebKit 跨比例雙頁 WebRTC、N2 純 `host`/mDNS、零 `prflx` 與全部 18 組效能 39.1–57.9 FPS／p95 25–35 ms ≤ 40 ms）。

#### 3. 實體硬體與真實網路未測限制（明確不宣稱已實機驗證）

本輪全部自動化驗證皆於單一 Linux 主機上以 Playwright 無頭 Chromium 與 WebKit（雙獨立 `BrowserContext` 同機對連）完成，**以下項目尚未於實體硬體與真實無線區網環境實測**：

1. **實體雙機／多機 Wi-Fi 區域網路對連**：尚未於兩台獨立實體裝置（如筆電↔手機、手機↔手機、桌機↔平板）透過真實路由器 Wi-Fi 或手機熱點執行跨機 WebRTC 直連，亦未於實體多機環境驗證真實跨機 **mDNS（`*.local`）解析**、路由器 **AP 隔離／訪客網路** 阻斷行為，以及 Windows Defender／macOS／Android／iOS 作業系統層 **UDP 防火牆** 與瀏覽器區網權限提示。同機雙頁對連不經過實體無線網路與路由器轉發，無法代表實機無線 RTT 抖動與封包遺失。
2. **實體 iOS／Android 手機與平板裝置原生相機 QR Code 掃碼**：尚未於實體 iPhone／iPad（iOS Safari／Chrome）與實體 Android 手機／平板使用真實後置鏡頭掃描對端螢幕上之 SVG QR Code（包含原生 `BarcodeDetector` 與按需動態載入 `qr/decode.js` 之實機對焦速度、反光／亮度容忍度與權限授權流程）；自動化僅涵蓋 5 種相機不可用模擬降級（`insecure`／`unsupported`／`denied`／`no_camera`／`error`）與複製貼碼路徑。
3. **實體行動裝置加入主畫面原生系統流程與實機硬體體驗**：尚未於實體 iOS／Android 裝置驗證系統「分享面板 → 加入主畫面 → 新增」與真實 `beforeinstallprompt`／WebAPK 安裝對話框、桌面圖示裁切與 standalone 冷啟動動態島／安全區表現；實體瀏覽器網址列動態伸縮、硬體多點觸控延遲、實機行動 GPU 散熱降頻、實體藍牙／有線手把與實體喇叭 iOS Safari Web Audio 解鎖均未於實體機實測。

---

### 六、授權總表與推送前安全／排除稽核

- **授權總表三份逐位元組一致**：`LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 皆為 **47,314 bytes**（含上游新增之純 JS 零相依套件 `qr@0.7.2` 條目 `LIB-QR` 與三份 MIT 全文：`LIB-THREE`、`LIB-QR`、素材管線 meshoptimizer），SHA-256 皆為：
  - `ba38eb9780731efece918ab881065ba3cdf7113217dd6215828f2c572f9a1778`
- **離線素材控管**：
  - `public/assets/` 維持 **62 檔**（僅含 `characters/` 18 檔與 `stages/` 44 檔）。
  - `public/icons/` 維持 **5 檔**原創程序化 PNG 圖示（`INT-WEBAPP`，共 135,885 bytes）。
- **追蹤檔案安全與排除稽核**：
  - 零 API Key、Token、私鑰或 `.env` 憑證。
  - `.gitignore` 已排除且 `git ls-files` 確認零追蹤 `node_modules/`、`dist/`、`e2e/artifacts/`（含 `e2e/artifacts/gates-6f78db66/`）、`pipeline/raw/`，無單檔 ≥ 100 MB。
  - `.github/workflows/deploy-pages.yml` 維持最小權限（`contents: read`、`pages: write`、`id-token: write`）。

---

### 七、GitHub Pages 重部署與線上雙端雙頁 WebRTC 實測（2026-12-28 已完成）

- **部署資訊**：
  - 線上網址：<https://cyyeh.github.io/3d-fighting-game-demo/>（`build_type: workflow`、`https_enforced: true`、Deployment ID `8894443388`）
  - 推送 commit：`12f22b36a425472746be02f111ca10e8e44b57ec`（`12f22b3`，經暫存 clone 推送至 `cyyeh/3d-fighting-game-demo` `main`；66 個異動檔案、零刪除；推送前稽核零憑證／金鑰樣式、零追蹤 `node_modules/`、`dist/`、`e2e/artifacts/`、`pipeline/raw/`，`public/assets/` 僅 `characters/` 與 `stages/`）
  - `.github/workflows/deploy-pages.yml` Run **`52222747541`**（<https://github.com/cyyeh/3d-fighting-game-demo/actions/runs/52222747541>）：`build`（ID `161492271192`，32 s，含 `npm ci --include=dev`、`typecheck`、`npm test`、`npm run build`）與 `deploy`（ID `161492541452`，10 s）皆 **`success`**；線上 `index.html` 引用 `assets/index-xI_Xqbd_.js`，與本機建置相同。
  - 本節補寫 commit `7dbb100490e588a7fca4d3929cc845feafde301a`（`7dbb100`，僅文件）再次部署：Actions Run **`52223420156`**（<https://github.com/cyyeh/3d-fighting-game-demo/actions/runs/52223420156>），`build`（ID `161494408024`）與 `deploy`（ID `161494699300`）皆 **`success`**；線上首頁仍引用 `assets/index-xI_Xqbd_.js`、`LICENSES.md` SHA-256 不變。
  - 後續僅文件 commit `2c8ff2a`（補記上一行）之 Run `52224054008` 前 3 次 **`failure`**：`build` 的 `npm test` 中既有測試 `test/core/ai.test.ts:221`（12 職業 AI 對 AI 30,000 tick）超過 Vitest 預設 5,000 ms 逾時，當時該 runner 上 `npm test` 總耗時 32.6–34.1 s（前兩次綠燈 Run 為 19–20 s）。依使用者決定不改程式、不放寬逾時，稍後原樣重跑：第 4 次 **`success`**（`npm test` 24.6 s；`build` ID `161499427740`、`deploy` ID `161499779410`）。
- **線上靜態資產與 `LICENSES.md` 一致性**：
  - `LICENSES.md`：HTTP `200`、**47,314 bytes**、SHA-256 `ba38eb9780731efece918ab881065ba3cdf7113217dd6215828f2c572f9a1778`，與本機 `LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 逐位元組一致。
  - `manifest.webmanifest`：HTTP `200`（`application/manifest+json; charset=utf-8`）。
- **Playwright 線上實測（`node e2e/lanAudit.mjs --base=https://cyyeh.github.io/3d-fighting-game-demo/`，Chromium GPU）**：**143/143 通過**（44 s，產物 `e2e/artifacts/live-lan-report.json`）。
  - 桌機 `1366×768`：標題載入、`manifestLink=linked`、12 職業徽章；大廳 choose／host_offer（QR SVG 單一 path、300 px、`AR1O` 128 字）／guest_scan／failed 面板零水平溢位、零重疊；無效碼回報 `code_malformed`；HTTPS 掃碼降級為 `no_camera` 並引導複製貼上。
  - 行動 `844×390` 與 `390×844`：`low` 畫質、觸控啟用、`manifestLink=linked`；大廳 4 面板零溢位、零重疊、N8 零 `backdrop-filter`（QR 分別 218／164 px）；零 normal 貼圖。
  - 線上桌機↔桌機雙頁：握手 **1,065 ms**；房主貼錯角色碼回報 `code_wrong_role` 可恢復；`rtt` p50 **1 ms**／max 5 ms（48 次）；6 秒 Lockstep `tickRate 60.1/s`、`waitingRatio 0`、**零 desync** 且 `lastSyncedTick` 單調；加入方選場地唯讀；暫停 `tickDelta=1`、`hpEqual`、`posMaxErr 0`；關頁 **6,027 ms** `peer_timeout`；候選全為 host（房主 `localHost 4`／`remoteHost 1`、加入方 `2`／`1`，`srflx/prflx/relay/other=0`）。
  - 線上桌機 `1366×768` ↔ 行動 `844×390` 跨比例雙頁：握手 **810 ms**；`rtt` p50 1 ms／max 1 ms（42 次）；加入方 `localSlot=1`、`touch.active=true`，5 秒 `tickRate 59.8/s`、**零 desync**（`lastSyncedTick 90→390` 單調）；暫停 `tickDelta=1`、`hpEqual`、`posMaxErr 0.0854`（≤ D+2 規則內）；行動暫停覆層與斷線面板零 `backdrop-filter`；離房 **78 ms** `peer_left`。
  - 全部頁面 N1 `iceServers: []`、N3 零外部請求、N4 零 WASM、N5 零 Worker／Service Worker、N6 零 Console error／`pageerror`／404／429／`requestfailed`、N7 零 WebGL `INVALID_OPERATION` 與 CSP 違規、N9 `RTCPeerConnection` created = closed。
- **WebKit 線上跨比例補充（架構師於工作樹外以臨時腳本重用 `e2e/lanAudit.mjs` 匯出函式，未納入儲存庫，產物 `e2e/artifacts/live-lan-webkit-report.json`）**：WebKit（WPE headless）桌機 `1366×768` 房主 ↔ iPhone `844×390` 加入方 **39/39 通過、0 未覆蓋**（16 s）；握手 1,224 ms、`rtt` p50 29 ms／max 68 ms（40 次）、`tickRate 59.6/s`、`localSlot=1`、`touch.active=true`、**零 desync**（`90→390` 單調）、暫停 `tickDelta=1`、`hpEqual`、`posMaxErr 0`、離房 154 ms `peer_left`、候選全為 host、零 Console error／外部請求。
- **邊界**：上述線上雙頁仍為同一台主機上兩個 Playwright `BrowserContext` 對連，並非兩台實體裝置；實體雙機 Wi-Fi／跨機 mDNS／AP 隔離／防火牆、實體 iOS／Android 原生相機掃碼與加入主畫面流程維持未實測（見第五節第 3 點）。

---

## 歷史基準紀錄

### 加入主畫面雙端自動化 E2E 驗收、全量回歸與線上部署（2026-12-27～2026-12-28）

- **驗證門檻**：`typecheck` exit 0、`npm test` 67 檔 1,255 項通過、`build` 維持獨立 `three-D8HfcLHq.js`（686.86 kB）、`e2e` 231/231（595 s）、`e2e:mobile` 709/709（459 s）、WebKit 全量 705/705（429 s）、`preview_verify` 通過；完成 R1 同源 HTML／HEAD 預覽 CSP 攔截、6 視口＋12 組加入主畫面情境矩陣與 `390×844` 教學彈窗水平溢位修正（`src/styles/ui.css`）；三份 `LICENSES.md` SHA-256 為 `622629b5a2decdf77169f2eb8c8256dbb90783444fd2f379b62c67e1a2ed1f66`（44,743 bytes）。
- **線上部署與實測**：推送 `e1169e5`（Actions Run `52139336360`）與報告補寫 `8aaed7e`（Actions Run `52140249190`）皆 `success`；Playwright 線上雙端實測 33/33 通過、線上 `LICENSES.md` 與 5 張 `icons/*.png` SHA-256 一致且零錯誤。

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
# 線上 GitHub Pages 雙頁 WebRTC 與 LICENSES.md SHA-256 實測
node e2e/lanAudit.mjs --base=https://cyyeh.github.io/3d-fighting-game-demo/
```

報告與截圖分別輸出至 `e2e/artifacts/`（桌機）、`e2e/artifacts/mobile/`（行動 Chromium）、`e2e/artifacts/mobile-webkit/`（選配 WebKit）與 `e2e/artifacts/live-lan-report.json`（線上 CLI）。
