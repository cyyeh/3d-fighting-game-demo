# LAN PvP 整合計畫（流程、輸入、大廳 QR 與跨裝置 UI）

型別基準：`src/game/contracts.ts`「區網雙人對戰」段＋`ScreenModel`／`UiIntent`／`GameUi` 新增欄位（架構師已寫入；要改先在聊天室提出）。
網路層唯讀：一律 `import { … } from '../net/index'`（API 見 `src/net/SPEC.md` §8–§10）。
基準：typecheck 0、`npm test` 76 檔 1,301 項、build 0。契約寫入後，typecheck 只剩下列待補錯誤：`flow.ts`、`app.ts`、`ui/index.ts`、`battleHud.ts`。

## 0. 檔案所有權與禁區

| 擁有者 | 可改 |
| --- | --- |
| 流程同步工程師 | `src/game/{flow,input,session,app}.ts`、新增 `src/game/lan.ts`、`test/game/{flow,input,session,lan}.test.ts` |
| 介面與QR工程師 | `src/ui/**`（新增 `screens/lanLobby.ts`、`qr/qrSvg.ts`、`qr/scanner.ts`、`lanModel.ts`）、`src/styles/ui.css`、`index.html`、`test/ui/**` |
| 介面與QR工程師 | `package.json`／`package-lock.json`（只加 `qr`）、`LICENSES.md`＝`public/LICENSES.md`、`test/game/licenses.test.ts`、`test/game/previewCsp.test.ts`（只新增斷言） |

- **禁止更動**：`src/core/`、`src/net/`、`src/types/`、`src/assets/`、`src/stages/`、`src/render/`、`src/audio/`、`src/input/`、`public/assets/`、`e2e/`、`README.md`、`docs/acceptance-report.md`、`docs/architecture.md`（文件由下游更新）。
- **`src/ui/` 只能 `import type`** 自 `src/game/contracts.ts`、`src/types/`、`src/net/`（`test/net/boundary.test.ts` 會掃描）。理由：UI 不得持有 peer 或 Lockstep，連線、計時器與 GPU 資源只由 game 釋放；這樣才能做到零洩漏，UI 也能在 Node 純邏輯測試。第三方 `qr` 只允許出現在 `src/ui/qr/`。
- 既有修正不可覆寫：`.ui-title-sub { text-wrap: balance; }`、行動端零 `backdrop-filter`、`390×844` 教學彈窗零溢位、`src/ui/dom.ts` 的 `revealInSnapRail`。

## 1. 流程狀態機（`flow.ts`，純函式）

`FlowState` 新增：`localSlot: PlayerSlot`（預設 0）與 `matchSeed: number | null`（LAN 取自 `match_start`；PvE 為 null，維持 `randomSeed()`）。`mode === 'pvp'` 一律代表 LAN。

```mermaid
stateDiagram-v2
  mode_select --> lan_lobby: select_mode(pvp)
  lan_lobby --> mode_select: back
  lan_lobby --> character_select: lan_connected(localSlot)
  character_select --> stage_select: lan_goto(stage_select)
  stage_select --> character_select: lan_goto(character_select)
  stage_select --> loading: lan_match_start（組合不同）
  loading --> battle: battle_loaded（雙方 match_ready 後）
  battle --> result: match_finished
  result --> battle: lan_match_start（同角色同場地→rematchId+1）
  result --> character_select: lan_goto
  result --> stage_select: lan_goto
  character_select --> lan_lobby: lan_exit
  battle --> lan_lobby: lan_exit（斷線／desync／離開）
```

- 新增系統事件：`lan_connected{localSlot}`、`lan_goto{screen, fighters?}`、`lan_match_start{fighters, stageId, seed}`、`lan_exit`。`lan_exit` 可由任何 LAN 畫面觸發，結果固定是 `lan_lobby`、`paused: false`。
- `screenModelFor` 為 `character_select`／`stage_select`／`battle` 加上 `localSlot`；`lan_lobby` 由 app 帶入 `lobby`；`result` 加上 `localSlot`。
- LAN 下 app 先把 UiIntent 交給 `lan.handleIntent()`，由它決定送什麼訊息、dispatch 哪個 FlowEvent。PvE 路徑與既有測試結果不變。

## 2. LanController（新增 `src/game/lan.ts`，依賴注入以便 Node 測試）

`createLanController({ createHost, joinHost, random, build, timers })`：測試時注入假 `LanPeer`；`build` 取 `import.meta.url` 檔名，雙方不同會得到 `build_mismatch`。

**大廳**
- `lan_create` → `host_gathering` → `createLanHost()` → `host_offer`。
- `lan_submit_code`：
  - `extractConnectionCode(text)` 抓不到碼 → 回 `code_malformed`。
  - 房主：`acceptAnswer()`，進入 `host_connecting`。
  - 加入方：`joinLanHost()`，進入 `guest_gathering` → `guest_answer`，再 `waitForOpen()`。
- 錯誤處理：`code_*` 屬可恢復錯誤，步驟不變、房間保留，`error.recoverable = true`；其餘錯誤進入 `failed`。
- `open` 事件 → `connected` → dispatch `lan_connected`。
- `lan_regenerate`：房主重建 Offer；加入方用同一份 Offer 重新 join。`lan_reset` 會 dispose peer 並回到 `choose`。

**選角**
- 本機游標變動送 `select_cursor`，鎖定／解除送 `select_lock`；收到對手的同類訊息就更新 `remoteSelect`。
- 只有房主能推進：房主看到雙方都已鎖定時，送 `return_to stage_select` 並 dispatch `lan_goto`。
- 加入方只在自己仍是鎖定狀態時接受 `return_to stage_select`；若當下已解除，就忽略並重送一次 unlock，房主收到後會送 `return_to character_select`，雙方最終一致。
- 選場地畫面的 `back`：房主送 `return_to character_select`；加入方送 `select_lock{locked:false}` 提出請求。

**選場地**
- 房主的 `lan_stage_cursor` 送 `stage_cursor`。
- 房主的 `confirm_stage` 依序送 `stage_confirm`、`match_start`：`matchId` 遞增，`seed = random()>>>0`，`inputDelayFrames` 與 `hashIntervalFrames` 用預設值 3／30。
- 兩端都以 `match_start.fighters` 為最終值，dispatch `lan_match_start`。

**握手**
- 收到 `match_start`（房主則是送出時）就 `createLockstepSession({localSlot, matchId, …})`。
- 本機 BattleSession 載入完成或 `rematch()` 後送 `match_ready{matchId}`。
- 雙方都 ready：初次開局 dispatch `battle_loaded`；再戰時 driver 從 `'wait'` 轉為可推進。
- 等待逾時 `LAN_READY_TIMEOUT_MS = 60000`，逾時以 `peer_timeout` 處理並 `lan_exit`。
- 本機載入失敗：dispose peer（會送 leave）→ `lan_exit`，並附上錯誤說明。

**暫停**
- 每端各有一個暫停旗標，任一旗標為 true 就暫停；`pausedBy` 為 0、1、`'both'` 或 null。
- 本機觸發來源：Esc、手把 Start、觸控暫停鈕、`hidden`、`orientation`、`context_lost`。觸發時送 `pause_state{paused, reason}`。
- 只有暫停方能恢復；另一方看到「P1 已暫停，等待恢復」。暫停中雙方都不呼叫 submit／advance。
- `match_end` 期間不可暫停（沿用 `canTogglePause`）。

**結算**
- UI 送出的 `rematch`／`reselect_fighters`／`reselect_stage` 轉成 `rematch_vote{matchId, choice}`。
- 房主依投票決定：
  - 任一方投 `character_select`，優先於 `stage_select`，房主送 `return_to` 並 dispatch `lan_goto`。
  - 雙方都投 `rematch`，房主送新的 `match_start`（同角色同場地、新 seed）。
- 投票在每次 `match_start` 與 `return_to` 後清空。LAN 的暫停選單不提供再戰或換角，只有恢復、離開房間、回標題。

**斷線與 desync**
- `close` 事件（`LanCloseInfo`）的處理順序：
  1. 先看 `lockstep.desync`：它在 receive 時就已同步設定，所以先比對出不一致的一方也能正確顯示「不同步」。
  2. 以 `phase: 'match'` 的錯誤 `lan_exit`，大廳進入 `failed`，顯示「返回大廳」與「回標題」。
- `advance()` 回傳 `desync`，或 `receive()` 回傳錯誤：立即停止推進、dispose peer（會送 leave）→ `lan_exit`。
- 進入 `lan_exit`／`to_title`／`mode_select`、從外部重新進入 `lan_lobby`、以及 `app.dispose()` 時，都會 `peer.dispose()` 並清除所有 timer。

## 3. Lockstep BattleSession（`session.ts`）

- `BattleSessionOptions.lockstep?: LanStepDriver`。`rematch(seed, lockstep?)` 重置後換上新的 driver。
- driver 介面：`step(pollLocal, viewYaw) → SimulationInput | 'wait' | 'halt'`，以及 `afterStep(state)`。
- 每個固定步的流程：
  1. 只在 `canSubmitLocal()` 為真時呼叫 `pollLocal(tick)`。
  2. `submitLocal(input, view.inputYaw)`，有訊息就 `peer.send`。
  3. 呼叫 `advance()`：
     - `ready`：`sim.step(s.input)`；若 `hashDue`，`commitLocalHash(frame, hashMatchState(sim.state))` 並送出。
     - `waitingRemote`：中止本幀剩餘的步並 `clock.reset()`，不累加時間、不追幀。
- 只有本機欄位建立 SlotInput，遠端欄位永不 poll。`viewYaw`／`playerViewYaws` 一律取 Lockstep 回傳值，不可自行改寫。
- `LAN_WAIT_HINT_STEPS = 12`：連續等待 ≥ 12 步（約 200 ms）時 `LanStatus.wait = 'input'`。snapshot 的 `waitingRemote` 則是原始值。
- `lastSyncedTick`：不發生 desync 時，等於本機與遠端已送出雜湊幀號中較小的那個。

## 4. 輸入規劃（`input.ts`）

`SlotInputPlan.controller` 新增 `'remote'`。`planInputs('pvp', order, { touch, localSlot })` 的結果：
- 本機欄位：`{human, keyboard:'solo', gamepads:[0,1], touch}`。
- 另一欄：`REMOTE_PLAN`，沒有任何來源。
- PvE 結果不變；`split_*` 只保留型別相容。

`describeInputStatus` 為遠端欄位輸出 `{controller:'remote', label:'區網對手'}`；`touch` 只標在本機欄位。觸控控制器全程只有一個，接到本機欄位；`syncTouch` 的清空規則不變，因此 P2 觸控同樣能防卡鍵。

## 5. 除錯快照（`app.ts`）

`GameDebugSnapshot.lan: LanDebugSnapshot`（欄位見 contracts，恆存在）。`role`、`localSlot`、`connectionState`、`dataChannelState`、`rttMs`、`inputDelayFrames`、`waitingRemote`、`desynced`、`pausedBy`、`lastSyncedTick` 之外，另加 `lobbyStep`、`localCode`（供雙頁 E2E 交換連線碼）、`matchId`、`lastError`。

## 6. UI（`src/ui/`）

- **大廳**（`screens/lanLobby.ts`＋純函式 `lanModel.ts`）：
  - 依 `step` 切換面板：選擇角色 → 本機碼（QR＋碼文字＋複製）→ 對方碼輸入（textarea＋貼上＋掃描＋送出）。
  - 狀態列顯示進度；按鈕有重新產生、重設、返回。
  - 折疊式排錯提示 `<details>`：同一 Wi-Fi／區網、關閉訪客網路與 AP 隔離、瀏覽器區網／mDNS 權限、UDP 防火牆、非 HTTPS 只能複製貼上、Answer 產生後 30 秒內套用。
  - `failed` 面板依 `error.phase` 與 `code` 顯示標題（無法連線／連線已中斷／對戰不同步），附「返回大廳」與「回標題」。
- **QR 產生**（`qr/qrSvg.ts`）：
  - 用 `encodeQR(code, 'raw', { ecc: 'medium', border: 4 })`，自行把模組矩陣合併成單一 `<path>`（`createElementNS`，不用 innerHTML）。
  - 純函式 `qrPathData(matrix)` 可在 Node 測試。240 字元的碼為 61 模組，加邊界共 69。
  - 尺寸 `clamp(148px, min(42vw, 56vh), 300px)`，白底深色模組。
- **掃碼**（`qr/scanner.ts`）：
  - 啟用條件：`isSecureContext` 且有 `navigator.mediaDevices.getUserMedia`。請求 `{video:{facingMode:{ideal:'environment'}}, audio:false}`，video 設 muted、playsInline。
  - 約每 120 ms 掃一次：優先用原生 `BarcodeDetector`（formats 須含 `qr_code`）；沒有時才 `import('qr/decode.js')` 動態載入，畫到長邊 ≤ 480 px 的 canvas 後 `getImageData` 交給 `decodeQR`。
  - 抓到 `AR1[OA].` 就停止掃描並送 `lan_submit_code`。
  - 狀態：`insecure | unsupported | requesting | scanning | denied | no_camera | error`。後四種以外的失敗一律降級為貼上，並顯示引導；所有 Promise 都要 catch，不得有未捕獲錯誤。
  - 停止時機：關閉、切換畫面、`dispose`、`visibilitychange` 隱藏。停止時 `track.stop()` 每個 track，並 `video.srcObject = null`。
- **複製與貼上**：
  - 複製先用 `navigator.clipboard.writeText`；失敗改用唯讀 textarea 選取＋`execCommand('copy')`；再失敗就提示「長按選取複製」。
  - 貼上用 `clipboard.readText`；失敗時讓使用者手動貼入 textarea。
- **選角**：
  - LAN 下 selectState 只操作 `localSlot`；鍵位一律 solo（F 鎖定、G 解除）。
  - `setLanStatus.remoteSelect` 會寫入對手欄位，並重送 `preview_fighters`，讓展示台雙人預覽並以 `variantsFor` 套用鏡像異色。
  - 本機欄位標「你（P1/P2）」，另一欄標「對手」。
- **選場地**：房主送 `lan_stage_cursor`、沿用 `confirm_stage`；加入方唯讀，跟隨 `stageCursor`，顯示「等待房主開戰」。
- **HUD**：
  - `battleHud.update()` 回傳 `snap.fighters[localSlot].meterFull`。
  - 名牌標「你（P1/P2）」與「對手（P2/P1）」；顯示本機操作提示。
  - 區網徽章顯示 `區網 · {rtt} ms · 延遲 {D} 幀`；`wait !== 'none'` 時顯示精簡等待提示；暫停選單依 `pausedBy` 決定恢復鈕可否按。
- **文案**：
  - `menuScreens.ts` 模式卡改為「同區網雙人對戰」，結算文字 `Local PvP` 改為「區網對戰」。
  - `modals.ts` 操作與觸控分頁改寫為 PvE／區網 PvP 各機單人操控，保留常駐的「加入主畫面」分頁。
  - `index.html` 更新 `meta[name="description"]`。
- **版面**：
  - 大廳、QR、掃碼覆層、斷線面板都用不透明底，行動端零 `backdrop-filter`。
  - 橫屏雙欄（QR 在左）、直向單欄。
  - 六個視口（1366×768、844×390、780×320、390×844、1180×820、1024×768）都要零重疊、零水平溢位。
- **E2E 定位點（下游依賴，名稱固定）**：
  - 畫面：`[data-screen="lan_lobby"]`。
  - 操作鈕：`[data-lan-action="create|join|copy|paste|scan|submit|regenerate|reset|leave|back"]`。
  - QR：`[data-lan-qr] svg`；本機碼：`[data-lan-local-code]`；輸入框：`textarea[data-lan-code-input]`。
  - 掃碼狀態：`[data-lan-scan-state]`；錯誤：`[data-lan-error]`。
  - HUD：`[data-lan-badge]`、`[data-lan-wait]`、`[data-lan-paused-by]`。

## 7. QR 套件與授權

- 選用 `qr@0.7.2`（paulmillr）：精確鎖版、零相依、ESM、`sideEffects:false`、Node ≥ 20.19，同時提供產生與解碼，且無 Worker／WASM。
  - 架構師已在 Node 實測：240 字元的連線碼可完整往返解碼。
  - 授權為 `MIT OR Apache-2.0`，本專案選擇 MIT。
- `LICENSES.md` 與 `public/LICENSES.md` 逐位元組一致，新增：
  - 條目 `LIB-QR`：總覽表一列＋`- **ID**: LIB-QR`。
  - MIT 全文，著作權行 `Copyright (c) 2023 Paul Miller (https://paulmillr.com)`。
- `licenses.test.ts`：MIT 全文數 2 → 3；ID 清單加 `LIB-QR`；斷言含 Paul Miller 那行。`public/assets/` 維持只有 `characters/` 與 `stages/`。
- `previewCsp.test.ts` 新增兩項斷言：
  - `node_modules/qr/{index,decode}.js` 去註解後不含 `new Worker(` 與 `WebAssembly.`。
  - `qr` 只在 `src/ui/qr/` 被匯入，且 `decode.js` 只以動態 `import()` 載入。
- 否決的選項：
  - jsQR、@zxing：Apache-2.0，不符「僅 CC0／MIT」。
  - qr-scanner：使用 Worker。
  - zbar：使用 WASM。
  - 原創解碼器：風險與工時過高。

## 8. 測試與門檻

| 測試 | 範圍 |
| --- | --- |
| `test/game/flow.test.ts` | LAN 轉移全表：PvE 不變；guest 的 `back` 不換頁；`lan_exit` 從任何 LAN 畫面都能觸發 |
| `test/game/input.test.ts` | `planInputs('pvp', …, {localSlot:0/1})`、remote 欄位、觸控只在本機欄位 |
| `test/game/session.test.ts` | driver `'wait'` 不推進且 reset 時鐘、`pollLocal` 只在可提交時被呼叫、`rematch(seed, driver)` |
| `test/game/lan.test.ts` | 以假 peer 測兩個 controller 對接：大廳步驟、可恢復碼錯誤、選角權威與競態、`match_start` 與 ready 握手、暫停權限、投票、desync、close、dispose 零殘留 timer |
| `test/ui/lanModel.test.ts`、`test/ui/qr.test.ts` | 面板與文案純函式、`qrPathData`、encode→柵格化→`decodeQR` 往返、scanner 狀態機（mock `navigator`） |

最後一次改動後必須通過：`npm run typecheck`、`npm test`、`npm run build`（`qr/decode` 必須是獨立 chunk）。另外用 Playwright 在 1366×768 與 844×390 跑一次 dev server 雙頁同機對連冒煙：選角 → 開戰 → 暫停 → 斷線，結果須 Console 0 錯誤。完整 E2E 由下游負責。

## 9. 交棒順序

1. 流程同步工程師：§1–§5；完成後 typecheck 只允許 `src/ui/**` 的錯誤留給下一棒。
2. 介面與QR工程師：§6–§7，完成後三項門檻全綠。所有指令都在工作樹內執行，包括 `npm install qr@0.7.2 --save-exact`；截圖與暫存檔放在工作樹內，用完即刪。不要用 systemctl，也不要寫入工作樹以外的路徑。
3. 審查者：模組邊界（UI 是否只用 import type、`qr` 限定目錄）、Lockstep 時序、零洩漏（peer、timer、camera track、GPU）、六視口版面與授權。
