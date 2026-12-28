# LAN PvP 雙頁 WebRTC E2E 驗收計畫（2026-12-28）

上游：docs/lan-integration-plan.md（§5 快照、§6 定位點）。本計畫是 @實作者 的實作依據，也是 @審查者 的驗收基準。

## 0. 現況與範圍

- **現況缺陷**：`e2e/acceptance.mjs` 的 §8 與 `e2e/mobile.mjs` 的 `runTouchLab` 仍點「同機雙人對戰」，但模式卡已改為「同區網雙人對戰」（`mode 'pvp'` 一律走 LAN）。兩支腳本目前必定失敗，必須先處理。
- **檔案所有權**：
  - 可改：`e2e/lanAudit.mjs`（新增）、`e2e/acceptance.mjs`、`e2e/mobile.mjs`、`README.md`、`docs/acceptance-report.md`。
  - `src/` 只在 E2E 抓到產品缺陷時做最小根因修正。只要改了 `src/`，五道門檻就要全部重跑。
- **不動**：`e2e/installAudit.mjs` 的匯出介面、`src/net/` 的協定、`package.json` 的 scripts 名稱。

## 1. `e2e/lanAudit.mjs`：共用模組（兼 CLI）

### 匯出介面

PREVIEW_CSP 只在這裡定義，`acceptance.mjs` 與 `mobile.mjs` 改為 import，刪掉各自的副本。

```js
export const PREVIEW_CSP;
export const LAN_CHROMIUM_ARGS = ['--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows'];
export function lanGuardsInit();              // init script，在 e2eGuardsInit 之後注入
export async function createPeer(browser, opts); // opts: { label, origin, viewport, isMobile, hasTouch, userAgent, dpr, applyCsp, emulateProxy, latencyMs, extraInit[] }
export function peerFromPage(page, opts);     // 把 acceptance.mjs 既有的全域 page 包成 Peer（共用 issues 收集器）
export async function lanConnect(host, guest, { check, label }); // → { handshakeMs, offerLen, answerLen, rttMs }
export async function auditLanLobby(peer, check, { label, mobile });
export async function auditScanFallback(peer, check, { label, mode }); // mode: insecure | unsupported | denied | no_camera | error
export async function lanSelect(host, guest, check, { hostFighter, guestFighter, stageId, mirrorIds });
export async function lanFight(host, guest, check, { durationMs, hostBot, guestBot }); // 回傳延遲與同步統計
export async function lanSyncProbe(host, guest);   // → { tickDelta, hpEqual, posMaxErr, desynced, lastSyncedTick[2] }
export async function lanPauseResume(host, guest, check, { pauser });
export async function lanResultVote(host, guest, check, { vote: 'rematch' | 'character_select' | 'stage_select' });
export async function auditLanDisconnect(survivor, closer, check, { label, mode: 'leave' | 'close', baseline });
export async function auditLanNetwork(peer, check, { label });
export function finalizePeer(peer, check);          // 全程零錯誤類斷言（見下）
```

`Peer` 的欄位：`{ label, ctx, page, cdp, issues, snap(), lan(), waitFor(pred, label, ms), keys(layout), tap(), close() }`。

### `createPeer` 要做的事

1. 每頁一個獨立 BrowserContext，模擬一台裝置（storage 隔離），兩頁共用同一個 Browser。
2. route 處理沿用既有寫法：
   - `isHtmlResponse` 為真的所有同源回應（含 HEAD 與 fetch）都加 PREVIEW_CSP。
   - 代理併發上限以 context 計（每台裝置各自 12，≥12 回 429），素材延遲 120 ms。
3. 監聽 console error／warning、pageerror、requestfailed、response ≥ 400、非同源 request、worker、serviceworker。

### `lanGuardsInit`

- 包裝 `RTCPeerConnection`，記錄：
  - 每次建構的 config；
  - created／closed 次數；
  - `icecandidate` 的 type 與位址種類（mdns／ipv4／ipv6）。
- 包裝 `WebAssembly.{compile, instantiate, compileStreaming, instantiateStreaming, Module}`，呼叫時 counter+1，並 `console.error('[E2E-WASM]')`。
- 結果放在 `window.__e2eLan`。

### 斷言清單（每頁必過）

| # | 斷言 |
| --- | --- |
| N1 | 每個 RTCPeerConnection 的 `config.iceServers` 長度為 0，全程沒有 `stun:`／`turn:` URL |
| N2 | 本機與遠端候選全部是 `typ host`，srflx／prflx／relay 為 0（`getStats` 的 local-candidate 與 remote-candidate） |
| N3 | 零外部網路請求：request URL 全部同源（線上則全部是 `https://cyyeh.github.io`） |
| N4 | 零 WASM：counter 為 0，且沒有 `.wasm` 請求 |
| N5 | 零 Worker／SharedWorker／Service Worker：`e2eGuardsInit` 計數、Playwright 事件與 `getRegistrations()` 皆為 0 |
| N6 | 零 Console error、零 pageerror、零 404／≥400、零 429、零 requestfailed |
| N7 | 零 WebGL `INVALID_OPERATION`、零 CSP 違規 |
| N8 | 行動頁全程零 `backdrop-filter`／`-webkit-backdrop-filter`：大廳、QR、掃碼覆層、失敗面板、HUD、暫停、結算都要檢查 |
| N9 | 結束時 RTCPeerConnection 的 created 等於 closed（零殘留連線） |

### 連線與大廳細節

- **`lanConnect`**：
  - 依序是：create → 斷言 `[data-lan-qr] svg` 存在（單一 path、正方形、尺寸 ≥ 148 px）→ `[data-lan-local-code]` 等於 `lan.localCode`，符合 `/^AR1O\./` 且長度 ≤ 240。
  - 加入方 join → 填 textarea → submit → Answer（`/^AR1A\./`、長度 ≤ 240、有 QR）→ 房主填入 → submit → 雙方 `connectionState` 與 `dataChannelState` 都是 `'open'`。
  - 錯碼負向：先貼一次 Offer 給房主，預期 `code_wrong_role` 且可恢復，再貼正確的碼。
- **mDNS**：預設不加旗標，以真實 mDNS 對連；報告記錄候選種類。若無頭環境連不上，可加選配旗標 `--lan-raw-ip`（加入 `--disable-features=WebRtcHideLocalIpsWithMdns`），但要在報告中說明。
- **雙頁可見性**：兩頁都必須是 `document.visibilityState === 'visible'`，否則 App 會自動暫停。

## 2. `e2e/acceptance.mjs`：桌機 1366×768 × 2

**保留**：§1–§7、12 職業展示台／試演、12 場地 60 FPS／CPU 4×、PvE 基礎／進階 BO3、24 場 GPU 零洩漏迴圈、加入主畫面（installAudit），以及全程斷言。

**修改**：「三張卡」檢核文字改為「同區網雙人對戰」。

**取代 §8**（`--quick` 時跳過 L5 的 BO3 與 L8 的重連循環）：

- **L1 大廳**：房主是既有 page（`peerFromPage`），加入方用 `createPeer`。執行 `auditLanLobby` 與 `lanConnect`，記錄握手時間與 RTT。
- **L2 同步選角**：
  - 各自用 solo 鍵（WASD 移游標、F 鎖定、G 解除）只操作 `localSlot`。
  - 對方頁的游標與預覽要即時跟著動，試演招式列要出現 `is-previewing`。
  - 12 職業鏡像異色迴圈改由雙頁執行：兩頁游標停在同一職業時，P2 顯示異色徽章且展示台材質不同。沿用 `regionStats` 的門檻。
  - 最後房主鎖職業拳擊手、加入方鎖精品咖啡師。
- **L3 選場地**：
  - 房主移游標到工業風咖啡烘焙館，加入方的 `stageCursor` 同步且唯讀（按鍵無效），並顯示「等待房主開戰」。
  - 接著跑 `match_start`／`match_ready` 握手，雙頁同步載入。
- **L4 實戰同步**：
  - 雙頁各自以 solo 鍵移動與出招：J 輕攻、U 技能一。雙頁都要看到自己與對手的動作與位移。
  - 量測遠端輸入可見延遲：從房主 keydown 起，到加入方快照中 P1 位移 > 0.05 m 為止。
  - 加入方用虛擬手把（pad 0）操作 slot 1，P2 要能移動。
- **L5 BO3 lockstep**：雙頁 solo bot 打完 BO3。全程取樣，每次都要 `desynced === false`、`lastSyncedTick` 嚴格遞增、tick 速率 ≥ 50/s，`waitingRemote` 取樣占比 < 10%。結算時雙頁的 `roundWins`、`hp`、勝者、`tick` 要完全相等。
- **L6 暫停**：房主按 Escape 暫停後，雙頁 `pausedBy === 0`，tick 停止。
  - 先跑 `lanSyncProbe`：若 `tickDelta === 0`，hp 與位置必須逐位相等；否則 `tickDelta ≤ inputDelay + 2`，且雜湊無 desync。
  - 加入方的恢復鈕不可按（`[data-lan-paused-by]`）。房主恢復後雙頁繼續推進。
- **L7 結算投票**：雙方都投「再戰一場」才會重開第 1 回合，只投一方不推進。接著房主「重新選角」，雙頁一起回到選角。
- **L8 斷線與釋放**：
  - 完整模式先跑 3 次「連線 → 開戰 3 s → 加入方從暫停選單離開房間」循環：房主 ≤ 3 s 內 `lastError === 'peer_left'`，GPU 與 RTCPeerConnection 都零成長。
  - 最後一輪直接 `guest.page.close()`：房主 ≤ 10 s 內 `lobbyStep === 'failed'`，`lastError` 屬於 {peer_timeout, peer_left, channel_closed, ice_disconnected, ice_failed}，且 `[data-lan-error]` 可見。
  - 之後點「返回大廳」再「回標題」，`render.geometries`／`textures` ≤ 5，GL live 計數回到 LAN 前的基準，N9 成立。
- **報告**：寫入 `report.json` 的 `perf.lan`，內容是 `{ handshakeMs, rtt: { p50, max }, inputLatencyMs, tickRate, waitingRatio, syncSamples, candidates, leak }`。

## 3. `e2e/mobile.mjs`

**保留**：5 視口的 12×12 回歸、超矮橫屏、旋轉、context 恢復，以及 `--only=install` 的 12 組情境。

### 改法

1. **slot 參數化**：裝置 session 加 `s.slot`（預設 0）。把觸控輔助裡寫死的 `fighterDetail[0]` 全改成 `[s.slot]`，共 24 處：`waitActionable`、`pushStick`、`stickSweep`、`pressButton`、`primeByHits`、`scenarioUltimate`、`checkOpeningFraming` 等。
2. **區網大廳**：在 844×390、780×320、390×844、1180×820、1024×768 五個視口都跑 `auditLanLobby`，涵蓋 choose、host_offer、guest 輸入、failed 四個面板，要求零重疊、零水平溢位、N8。
3. **掃碼降級**：五個視口各輪替一種 `auditScanFallback` 模式，五種全部要涵蓋：
   - insecure：以 init script 讓 `isSecureContext` 為 false；
   - unsupported：刪除 `mediaDevices`；
   - denied：讓 getUserMedia 回 NotAllowedError；
   - no_camera：回 NotFoundError；
   - error：其他錯誤。
   斷言 `[data-lan-scan-state]` 顯示對應文案、排錯 `<details>` 存在、貼碼路徑可用、零 pageerror。
4. **以 `runLanCrossRatio` 取代 `runTouchLab`**：
   - 房主是桌機 1366×768 P1，不觸控；加入方是 844×390 P2，`s.slot = 1`，觸控構圖啟用。
   - 房主全程不按鍵，等同站樁，取代舊的「P2 站樁」做法。加入方跑原本的整套觸控實驗：360° 搖桿、9 鍵、多指與中斷防卡鍵。
   - LAN 暫停選單沒有「再戰」。必殺前要重置計時時，改用結算投票再戰，或直接開新局。
   - 斷言：
     - 加入方 `lan.localSlot === 1`；
     - HUD 名牌為「你（P2）」／「對手（P1）」，`[data-lan-badge]` 顯示 RTT；
     - 滿氣時是 `fighters[1].meterFull` 驅動必殺鍵 `is-ready`，按下後發動；
     - 房主頁的 `fighterDetail[1]` 同步移動；
     - 全程 `desynced === false`，`lastSyncedTick` 遞增；
     - 雙頁畫面比例不同（1.78 對 2.16），加入方觸控構圖啟用（`touch.active`）。快照目前沒有 viewYaw 欄位，所以不新增 `src/` 欄位，改以「比例不同的鏡頭下全程零 desync」作為 `playerViewYaws` 各自量化的證據；
     - 暫停探針一致，最後以斷線收尾，N1–N9 全過。
5. **WebKit**（`--engine=webkit`）：跑大廳與降級，並嘗試 WebKit↔WebKit 雙頁對連。若沒有 `RTCPeerConnection` 或連不上，標為「未覆蓋」並記錄原因，不算失敗；報告要如實寫出邊界。

## 4. 門檻（最後一次程式改動後全新執行）

依序執行：`npm run typecheck`、`npm test`、`npm run build`、`npm run e2e`、`npm run e2e:mobile`，五道都要 exit 0。

另外要確認：
- `dist/assets/three-*.js` 是獨立 chunk；
- `LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 三份 SHA-256 一致；
- 選配 `npm run e2e:mobile -- --engine=webkit`；
- 用 `preview_verify` 確認 ok。

## 5. 文件

- **README.md**：
  - 頂部三項不動：Harness Relay 官網連結、「全程透過 Harness Relay 專案功能製作」、Pages 網址。
  - 全部 Local PvP／同機／單鍵盤分區／手把指派的說明改為同區網 WebRTC 雙人對戰：房主／加入方步驟、QR 掃碼與複製貼碼降級、同一 Wi-Fi 與 AP 隔離／訪客網路／mDNS／UDP 防火牆排錯、各機單人鍵盤／手把／觸控。
  - 專案結構補 `src/net/`、`src/ui/qr/`、`e2e/lanAudit.mjs`。
  - E2E 指令表與參數加入 `--lan-raw-ip` 與 lanAudit CLI。
  - 工作緒表補 3 條 LAN 工作緒。
- **docs/acceptance-report.md**：新增「本輪」章節，舊的本輪章節移到歷史基準。內容包括：
  - 五道門檻數據與時間戳；
  - 桌機雙頁與跨比例雙頁的 `perf.lan` 數據（握手、RTT、輸入延遲、tick 速率、desync 0、GPU 與 PC 零洩漏）；
  - 三份授權 SHA-256；
  - 實體邊界：尚未在實體多機 Wi-Fi 區網與實體 iOS／Android 相機掃碼上實測；同機雙頁不經過實體網路；WebKit 覆蓋情況。

## 6. 推送與線上實測（架構師執行：工作樹外操作）

1. 稽核：零金鑰／Token，`git ls-files` 不含 `node_modules/`、`dist/`、`e2e/artifacts/`、`pipeline/raw/`，單檔 < 100 MB。
2. 在暫存 clone 中同步受版控檔案後 push 到 `cyyeh/3d-fighting-game-demo` 的 `main`（目前遠端是 8aaed7e）。等 `deploy-pages.yml` 的 build 與 deploy 都轉綠。
3. 對線上網址執行 `node e2e/lanAudit.mjs --base=https://cyyeh.github.io/3d-fighting-game-demo/`（CLI 模式，不套 CSP、不模擬代理），項目如下：
   - 桌機 1366×768 冒煙；
   - 844×390 與 390×844 行動冒煙；
   - 桌機↔桌機與桌機↔844×390 雙頁 WebRTC：連線、選角、開戰、同步取樣、暫停、斷線；
   - 線上 `LICENSES.md` 的 SHA-256 等於本機；
   - 零 Console error／404／429／外部請求；
   - HTTPS 下的掃碼降級文案（無相機時為 denied 或 no_camera）。
4. 寫入報告第七節，補推報告提交，再分享回專案資料夾結案。
