# 2–8 人星狀房間多頁 WebRTC E2E、效能預算與發布驗收計畫（2026-12-28）

上游契約：`docs/lan-8p-spec.md`（§0 規則 R1–R3、§5.3 驗收情境）、`src/game/LAN8_PLAN.md`（§2 狀態流轉、§4 定位點、§5 快照）、`src/render/CROWD_PLAN.md`（§B 檔位表）。沿用前版 `docs/lan-e2e-plan.md` 的 N1–N9 與 2P L1–L8。
本文件是 @測試實作者 的實作依據，也是 @品質審查者 的驗收基準。情境代號：**L**＝2P 回歸、**M**＝桌機多頁、**T**＝行動多頁、**B**＝效能預算、**O**＝線上實測（不與規則 R1–R3 混用）。

## 0. 基準、現況缺陷與不變量

- **基準**：工作樹 `74dd755`（第 3 階段已分享）：typecheck 0、test 1,489 通過／1 略過、build 0。遠端 `main` 為 `954bb10`（Run `52225195011` 綠燈）。前輪 LICENSES SHA-256 是 `ba38eb97…`，本輪要重算。
- **現況必壞（第 3 階段交棒的 5 項變更）**：
  1. 模式卡文字已改為「同區網雙人／多人房間（2–8 人）」。`acceptance.mjs:720-721` 和行動版的對應檢核要改。
  2. 換碼後雙方停在 `lobbyStep 'room'`，要由房主點 `[data-lan-action="start-select"]` 才會進入選角。`lanConnect` 之後的流程都要加上這一步。
  3. 房間內的再戰、重新選角、換場地只有房主能決定，`LanStatus.votes` 恆為 `[null,null]`。`lanResultVote` 要改為驗證「房主決定」。
  4. 2P 對戰中加入方斷線時，房主進入結算（winner＝0），`return-room` 會保留房間；房主離開時，加入方進入 `failed` 且 `lastError 'room_host_left'`。`auditLanDisconnect` 與 L8 的預期要改。
  5. `host_snapshot` 模式下，加入方的暫停鈕只開本機選單，只有房主能暫停。
- **檔案所有權**：
  - 可改：`e2e/lanAudit.mjs`、`e2e/acceptance.mjs`、`e2e/mobile.mjs`、`README.md`、`docs/acceptance-report.md`。
  - `src/` 只在 E2E 抓到真實產品缺陷時做最小根因修正，改完五道門檻全部重跑。
  - 不動：`e2e/installAudit.mjs` 匯出介面、`package.json`（不改也不新增 script）、`src/net/` 協定。
- **不放寬（既有預算與門檻原值沿用）**：

| 項目 | 值 | 位置 |
| --- | --- | --- |
| 桌機 FPS | `FPS_TARGET`：avg ≥ 55、p95 ≤ 20 ms | `acceptance.mjs:130` |
| 行動 FPS | avg ≥ 30；p95 ≤ 34 ms（WebKit 40） | `mobile.mjs:100` |
| 行動 2P draw calls／三角面 | ≤ 80／≤ 100k | `mobile.mjs:2374` |
| 行動 low | `MOBILE_LOW_BUDGET`：DPR ≤ 1.0、shadow 512 | — |
| 代理 | 每 context 12 併發，素材延遲 120 ms | — |
| 關頁心跳窗 | 4–10 s | — |
| L5 | tick ≥ 50/s、waitingRemote < 10% | — |
| 輸入可見延遲 | ≤ 400 ms | — |
| 返回標題洩漏 | geometries／textures ≤ 5，GL live 回到基準 | — |
| 鏡像異色 | `altVsPrimary > max(2, control×1.5)` | — |
| N1–N9 | 全頁必過 | — |

  另外：檢核總數只增不減；不准用重試掩蓋失敗，每次嘗試都要揭露。

## 1. `e2e/lanAudit.mjs`：房間共用模組（兼線上 CLI）

### 1.1 Peer 擴充

`createPeer(browser, opts)` 新增以下選項：
- `light: true`：輕量陪測頁。viewport 640×360；開頁前以 init script 寫入 `localStorage['pro-arena-fighter.settings.v1']`，其中 `quality:'low'`。用途是降低非量測頁的主機負載，不參與 FPS 判定。
- `seatHint`：席位提示。

Peer 新增欄位：
- `seat`；
- `room()`＝`snap().lan.room`；
- `multi()`、`crowd()`、`camera()`；
- `pc()`＝`__e2eLan` 的 created／closed 計數；
- `gl()`＝`__e2eGl.live()`。每頁都要有 GL live 計數器，缺的話併入 `peerExtraInstrumentationInit`。

每頁沿用以下設定：
- 獨立 `BrowserContext`；
- 同源 HTML 回應（含 HEAD 與 fetch）一律加 `PREVIEW_CSP`；
- 每個 context 各自有 12 併發代理；
- `LAN_CHROMIUM_ARGS`，且每頁 `visibilityState === 'visible'`。

**可行性先驗**：先跑 8 頁房間冒煙，記錄 RSS、load1 與 WebGL context。若 Chromium 因為 context 上限丟失 context，可以加測試環境旗標 `--max-active-webgl-contexts=16`，但必須寫進報告。

### 1.2 既有 2P 介面調整（匯出名稱不變）

- `lanConnect(host, guest, { …, enterSelect = true })`：
  - 換碼完成後斷言雙方 `lobbyStep 'room'`、`room.syncMode` 預備值為 `lockstep`（恰 2 人且皆參戰）。
  - `enterSelect` 為真時，由房主點 `start-select`。
- `lanResultVote(host, guest, check, { vote })`：語意改為房主決定。
  - 斷言加入方看不到（或無法使用）再戰／重選鈕，且 `votes` 恆為 `[null,null]`。
  - 房主按下後，雙頁同時推進。
- `auditLanDisconnect(survivor, closer, check, { mode, phase: 'lobby' | 'battle' })`：
  - battle：房主 ≤ 3 s（leave）或在 4–10 s 心跳窗內（close）進入 `result`，`multi.winner === 0`；`return-room` 後 `lobbyStep 'room'`，該席回到 `empty`。
  - lobby：席位釋放。
  - 新增 `mode: 'host_leave'`：加入方 ≤ 3 s 內進入 `failed`、`room_host_left`，且 `[data-lan-error]` 可見。

### 1.3 新增匯出

```js
export async function roomPairSeat(host, guest, seat, { check, label, testWrongRole, testRegenerate }); // → { handshakeMs, offerLen, answerLen }
export async function roomAssemble(host, guests, check, { label });          // 逐席 1..n 配對，每席後執行 auditRoomRoster
export async function auditRoomRoster(peers, check, { expect });             // 全頁名冊一致（state／role／team／self）、counts、RTT 規則
export async function roomSetFormat(host, format, check);                    // [data-lan-format] aria-pressed、全頁同步
export async function roomSetRole(peer, role); export async function roomSetTeam(peer, team, { seat });
export async function auditLineupGate(host, peers, check);                   // §2 M2 全部案例
export async function roomSelect(host, peers, check, { picks, stageId });     // 選角鎖定 → 選場地 → loading → battle
export async function roomFight(host, peers, check, { durationMs, bots, stopWhen, onSample }); // 同步統計
export async function roomSyncProbe(host, peers);                            // 房主暫停後的收斂探針
export async function auditTargetSwitch(peer, host, check, { via: 'key' | 'pad' | 'touch' | 'minibar' });
export async function auditCrowdHud(peer, check, { mobile });
export async function auditSpectatorBar(peer, check, { mobile });
export async function roomDisconnect(host, peer, check, { mode: 'leave' | 'close', role });
export async function auditStandings(peers, check, { expect });
export async function roomRotate(host, peers, check, { roles, decision: 'rematch' | 'reselect_fighters' | 'return_room' });
export async function auditCrowdPerf(peer, check, { label, baseline2p, budget }); // §4
```

- **Bot**：`createLanKeyboardBot(peer, slot, seed, { aggressive, skills, idle })` 一律用 `room().localFighterSlot` 決定欄位。`idle: true` 時完全不按鍵，用於免誤傷探針。
- **目標切換鍵**：鍵盤 `KeyE`（下一個）／`KeyQ`（上一個）；手把 LS／BACK；觸控 `[data-lan-action="target-cycle"]`。

### 1.4 同步判定（host_snapshot）

快照的位置資訊只有 `fighterDetail[0..1]`，2 號以後的欄位以 hp、目標、淘汰與名次驗證，不新增 `src/` 欄位。

- **快照速率**：
  - 房主 `snapshotSeq` 速率 ≥ 25/s，tick 速率 ≥ 50/s。
  - 每個加入方的 `snapshotSeq` 單調不減，與房主的落差 ≤ 6。
  - `interpDelayTicks` 每個樣本都非 null，且落在規格 §4.7 的自適應範圍 2–10（`MIN_DELAY_TICKS`／`MAX_DELAY_TICKS`）內；報告記錄 min／max。加入方播放進度（`tick`）單調不減。（2026-12-28 架構師裁定：原「全程穩定」與產品契約不符，改依規格範圍判定。）
- **暫停收斂**（`roomSyncProbe`）：房主暫停 500 ms 後，各頁應滿足：
  - `multi.hp`、`eliminated`、`targetSlots` 逐位相等；
  - `fighterDetail[0..1]` 位置誤差 ≤ 0.05 m；
  - 加入方的暫停鈕只開本機選單，房主 tick 不受影響。
- **遠端輸入延遲**：
  - 加入方（席 1＝slot 1）按 D 起算，到房主看見 slot 1 位移 > 0.05 m：≤ 400 ms。
  - 到第三方加入方看見同一位移：≤ 400 ms＋`interpDelayTicks`×16.7 ms（取該次量測當下的值）。
- **結算**：全頁的 `multi.hp`、`eliminated`、`placements`、`winner`、`winnerTeam` 與 `[data-lan-standing]` 完全一致。
- **Lockstep（2P）**：沿用 L5／L6 判定，並加斷言 `room.syncMode === 'lockstep'`。

## 2. `e2e/acceptance.mjs`：桌機（房主 H＝1366×768 量測頁）

**保留**：§1–§7、12 職業展示台、12 場地 60 FPS／CPU 4×、PvE BO3、24 場 GPU 零洩漏、installAudit。全程斷言不變。

**§8 L1–L8（2P lockstep 回歸）**：依 §0 的 5 項變更改寫，原有斷言全數保留。補充如下：
- L1：斷言 `syncMode 'lockstep'`。
- L7：改為房主決定（再戰重開第 1 回合、重新選角）。
- L8：
  - 3 次「離房循環」改為對戰中加入方 leave，房主進入結算後 return-room；
  - 關頁測試改為對戰中 close，房主在心跳窗內進入結算；
  - 最後 `host_leave`：加入方出現 `room_host_left`；
  - 洩漏與 N9 判定原樣保留。

**新增 §9 M1–M8（多頁星狀）**。陪測頁：G1 是 1366×768 完整頁；G2–G7 為 `light`。

| # | 情境 | 必過斷言 |
| --- | --- | --- |
| M1 | 逐席配對與 8 席容量 | 席 1–7 逐一 open-seat：`[data-lan-pairing-seat]=n`、QR SVG 單一 path、正方形、≥ 148 px、`/^AR1O\./` ≤ 240、Answer `/^AR1A\./` ≤ 240。席 3 測錯角色碼可恢復，席 5 測 regenerate。每配好一席，已開席位維持 `open`、其他頁 PC created 不變、房主每席有 `rttMs`、加入方只看到自己的 RTT。滿 8 人後 open-seat 為 0、`memberCount 8`。房主 release-seat 7 後重配，驗證席位 `empty→offering→connecting→open→empty` 的完整流轉 |
| M2 | 參戰／觀戰與開戰阻擋 | 只有 1 人參戰：`too_few_fighters`、`canStart false`、start-select 停用且點擊無效。2 人參戰＋6 人觀戰：`canStart true`（觀戰上限）。team_2v2 配 3 人參戰：`too_few_fighters`；4 人但 3:1 分隊：`team_size_mismatch`；2:2 → null。team_3v3 為 3:3；team_4v4 為 4:4 的 8 人參戰。切換格式會清除不合法隊伍。身分與隊伍變更 ≤ 1 s 內反映在全頁 `data-lan-role`／`data-lan-team`。加入方不能改格式 |
| M3 | FFA 3 人參戰＋5 人觀戰同場 | 選角：`[data-lan-select-roster]` 只列參戰席。各參戰者以 solo 鍵鎖定（`data-locked`），其他頁唯讀；展示台 ≤ 2 具。加入方的場地游標唯讀，並顯示等待房主。20 s 內全員 ready，開局時 `eliminated` 全為 null。§1.4 同步與延遲判定。多目標切換（key／pad／minibar 三種途徑）：房主的 `targetSlots[slot]` 改變，且不指向自己或已淘汰者。參戰頁 `hud-layout=crowd`，迷你血條數＝3。觀戰頁 `hud-layout=spectator`、`localSlot null`，見 M6。完整模式由 aggressive bot 自然打到 KO 結算，名次 1–3 不重複、`reason ko`、全頁一致 |
| M4 | 非房主斷線淘汰不炸房與提前結算 | FFA 4 人參戰＋觀戰。參戰者 A leave：≤ 3 s 內 `eliminated[A]='disconnect'`，全頁迷你血條 `data-state=disconnect`，名冊標 `closed`；其餘頁 tick 與 seq 持續推進。觀戰者 close：在心跳窗內移出名冊，戰局不受影響。參戰者 B close：在心跳窗內淘汰。剩 2 人時繼續對戰；再一人 leave 後只剩 1 人，≤ 1 s 內進入結算，勝者為最後存活者，斷線者保留名次（越晚淘汰名次越前）且 `data-reason=disconnect`。斷線頁 N9 |
| M5 | 分隊 2v2／3v3／4v4 免誤傷 | 2v2：A 隊用 aggressive bot（含技能，選熱油區域與水柱投射物的職業），B 隊 `idle` 8 s：A 隊 hp 全程不減，B 隊總 hp 必須下降；全員 `targetSlots` 恆指向敵隊；迷你血條 `data-team` 正確。3v3（6 人，`tier crowd`）重複免誤傷探針 6 s。4v4（8 人同時格鬥）全員 aggressive 8 s，§1.4 同步判定，並在此量測 B2；接著 B 隊依序 3 人 leave、1 人 close，最後一人離開時 ≤ 1 s 內結算，全頁 `winnerTeam` 與 `[data-lan-winner-team]`＝a |
| M6 | 觀戰視角 | 依序點 overview、follow、next、prev、auto：overview 時 `camera.spectatorMode 'overview'`、`followSlot null`；follow 時 `followSlot` 為存活者；next／prev 依序循環並略過已淘汰者；auto 在交戰 8 s 內至少切換一次焦點；跟隨對象淘汰後自動跳到下一位存活者。本機參戰者淘汰後 `camera.localEliminated true`，轉為觀戰 follow |
| M7 | 賽後輪替（R2）與房主觀戰 | 結算畫面中，觀戰者點 role-fighter、部分參戰者點 role-spectator：輪替前後全頁 PC created 不變（不重連）。房主「重新選角」後，以新名單開局：`fighterCount`、`slotSeats`、`localSlot` 正確，HUD 版型跟著身分互換。名單不變時房主「再戰」直接重開。return-room 後 `phase lobby`，`closed` 席位轉 `empty`。加入方不能決定賽後流程。房主改為觀戰、2 名加入方參戰時為 host_snapshot，房主鏡頭進入 spectator。最後房主 leave：其餘 7 頁 ≤ 3 s 內 `failed`＋`room_host_left`，全頁 N1–N9 |
| M8 | GPU／PC 零洩漏迴圈（完整模式） | 跑 3 輪：組 4 人房 → FFA 對戰 4 s → 一頁 leave＋一頁 close（多端斷線）→ 結算 → return-room → 關閉陪測頁。房主在大廳量測：第 2 輪到第 3 輪的 GL textures／buffers 與 three geometries／textures 成長為 0；PC 的 created − closed 等於現存連線數。解散後回標題，套用 L8 的「≤ 5／回到基準」規則，N9 |

`--quick` 模式：M1 照跑滿 8 席；M3–M5 的對戰縮短為 6 s，並略過自然 KO；略過 M8。

## 3. `e2e/mobile.mjs`：5 行動／平板視口

**保留**：5 視口 12×12、超矮橫屏、旋轉、context 恢復、`--only=install`、5 種掃碼降級，以及 `runLanCrossRatio` 2P（套用 §1.2 的改法：加 start-select、改為房主決定、改斷線預期）。新增 `--only=room` 用來單獨執行 T1／T2。

| # | 情境 | 必過斷言 |
| --- | --- | --- |
| T1 | 8 席大廳（5 視口各自當房主） | 844×390、780×320、390×844、1180×820、1024×768 各自建房，並配對 7 個 light 陪測頁（陪測頁可跨視口重用）。滿 8 席後檢核：名冊 8 列可見或在名冊內縱向可捲；零水平溢位；席列、格式鈕、counts、lineup-issue、start-select、配對面板互不重疊，開戰鈕可觸達（`checkCtaReachable`）。N8 涵蓋名冊、配對面板、失敗面板。切換身分後 lineup 文案可見。解散後陪測頁出現 `room_host_left`，N9 |
| T2 | 行動 3–8 人實戰、觀戰列與賽後輪替 | 房主為桌機 H；844×390 固定坐席 1（slot 1）；陪測頁為 2 個 light。第 1 局 6 人參戰（`tier crowd`）：844×390、780×320、1180×820 參戰；1024×768、390×844 觀戰。參戰頁：crowd HUD 的本機條、目標條、迷你血條 ×6 零重疊；target-cycle 鈕不蓋住搖桿與 9 鍵；觸控 target-cycle 後房主 `targetSlots` 改變；844×390 推搖桿時房主的 `fighterDetail[1]` 位移。觀戰頁：搖桿與 9 鍵隱藏，觀戰列 5 鈕以 CDP 觸控可點並驅動 `camera`。390×844：若顯示阻擋式直向引導，斷言引導在最上層、零溢位，且房主 tick 持續推進（房間不被卡住）；轉成橫向後再檢核觀戰列。結算名次表在 5 視口零重疊零溢位。第 2 局（重新選角）：844×390、780×320、1180×820 改為觀戰，1024×768 改為參戰，共 4 人參戰（`tier squad`），390×844 仍觀戰。全程 N1–N9，N8 涵蓋 HUD、觀戰列、暫停選單、結算 |
| T3 | WebKit 選配（`--engine=webkit`） | T1 與 T2 以 WebKit 頁執行，量測閾值 p95 ≤ 40 ms。若 8 頁超出主機資源，或 WebKit 缺 `RTCPeerConnection`，至少跑 3 頁 WebKit 房間（房主＋2 名參戰）加觀戰列。未跑的部分寫入 `uncovered[]` 並註明原因，不得計為通過；報告如實寫出覆蓋邊界 |

## 4. 3–8 人自動降載與效能預算（B1–B4）

量測法沿用既有 rAF 平均 FPS、p95 幀時間與 `render.calls`／`triangles` 取樣（≥ 5 s，暖機 1 s 後開始）。只在量測頁判定，陪測頁必須是 `light`。

**量測頁隔離（2026-12-28 架構師裁定）**：
- B2／B3 的量測頁以獨立的 Playwright `Browser` 執行個體啟動，有自己的 GPU 程序；其餘成員頁共用另一個 `Browser`。
- 理由：同一個 `Browser` 底下的所有 context 共用一個 GPU 程序，8 頁的 WebGL 會在那裡排隊。實測證據：
  - 3 人同場只開 3 頁時，60.0 FPS、p95 16.7 ms；
  - 同樣 3 人但 8 頁同時開著（M3），只有 44.2 FPS、p95 33.4 ms，而 JavaScript 回呼 p95 只有 2.8 ms；
  - 8 人時 JavaScript 回呼 p95 8.2 ms，幀間隔卻是 66.7 ms。
  - 瓶頸在測試拓撲，不在產品。實體房間裡每台裝置各有自己的 GPU。
- 跨 `Browser` 時若 mDNS 連不上，可以加既有的 `--lan-raw-ip`，但要寫進報告；N2 仍要求候選全部是 `typ host`。
- 每次量測都同時記錄 `jsFrameWork`（JavaScript 回呼 p50／p95）與幀間隔。
- 判定：預算數值不變。隔離後仍超標，或 JavaScript 回呼 p95 ≥ 16 ms，就是產品缺陷，要做最小根因修正。
- 2P 既有量測（單頁）維持原做法。

| # | 場合 | FPS／p95 | draw calls | 三角面 |
| --- | --- | --- | --- | --- |
| B1 | 既有 2P（桌機、行動） | 原值 | 原值（行動 ≤ 80） | 原值（行動 ≤ 100k） |
| B2 | 桌機 H：4v4 8 人與 FFA 3 人 | avg ≥ 55、p95 ≤ 20 ms | ≤ 120（`STAGE_PERF_BUDGET.maxDrawCalls`） | ≤ 250k（`STAGE_PERF_BUDGET.maxTriangles`） |
| B3 | 行動 low：T2 第 1 局 844×390（crowd）、第 2 局 1024×768（squad） | avg ≥ 30、p95 ≤ 34 ms（WebKit 40） | ≤ 80 | ≤ 250k |
| B4 | 結構性降載（所有 3 人以上的量測） | — | 同場地、同畫質、同頁的 2P 基準：Δcalls ≤ (n−2)×8＋2 | Δtris ≤ (n−2)×22,214（實測最重角色） |

B4 另外必須滿足（讀 `snapshot().crowd`）：
- **tier**：3–4 人為 `squad`，5–8 人為 `crowd`。
- **陰影與辨識環**：`profile.characterCastShadow === false`；`blobShadows` 為真；`blobShadowInstances` 與 `markerInstances` 兩者相等，且等於「存活且未被濃煙／蒸氣遮蔽」的人數（`CROWD_PLAN.md` §C 只寫入存活且可見的實例；`battleView` 以 `isConcealed` 排除）。E2E 判定：每個樣本兩者相等且 ≤ 存活人數；每局開場尚未施放技能時恰等於存活人數；淘汰後隨之減少。（2026-12-28 架構師裁定。）
- **骨架節流**：`nonFocusSkeletonHz 30`；每幀 `skeletonUpdates` ≤ |focus|＋⌈(n−|focus|)/2⌉；`camera.focusSlots` ≤ 3；`occlusionRays` ≤ 3。
- **細節減量**：crowd 時 `reducedDetailRigs` ≥ n−|focus|；squad 時只有行動／low 才會 > 0。
- **噴發倍率**：`vfxEmissionScale` 為 squad 0.7（行動／low 0.49）、crowd 0.45（0.315）。
- **VFX 上限**：`vfx.activeParticles` ≤ 80／120／160（依 `quality`）；`activeZones` ≤ 12；`activeBeams` ≤ 10。
- **音效（僅驗 profile 值）**：`sameCueMinIntervalMs` squad 50、crowd 80；`maxConcurrentVoices` 8。

2P 的 `crowd.tier` 必須是 `duel`，且 `blobShadowInstances` 為 0。

效能失敗的處理：
- 若查證是主機搶佔（load1、外部 GPU 取樣），在靜默主機上整道門檻全新重跑，並揭露每一次嘗試。
- 若是產品問題，就是真實缺陷，交由最小 `src/` 修正。
- 預算一律不改。

## 5. 五道驗證門檻（最後一次程式改動後，全新、串列執行）

1. `npm ci --include=dev` 後依序執行：`npm run typecheck` → `npm test` → `npm run build` → `npm run e2e` → `npm run e2e:mobile`，全部 exit 0。
   - 記錄程式指紋、起訖時間、load1、可用記憶體、外部 GPU 取樣。
   - 長時間執行改用可續跑的背景任務，保存持久進度日誌（使用者偏好），證據放在 `e2e/artifacts/gates-<fp>/`。
2. build 檢核：
   - `dist/assets/three-*.js` 是獨立 chunk，`decode-*.js` 按需載入；
   - `LICENSES.md`、`public/LICENSES.md`、`dist/LICENSES.md` 三份 SHA-256 逐位元組一致；
   - 零 `.wasm`、零 Worker。
3. 選配 `PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 npm run e2e:mobile -- --engine=webkit`。
4. `preview_verify` 必須 `ok: true`。執行前先把 `node_modules`、`dist`、`e2e/artifacts` 暫時移出工作樹（預覽上限 4,096 項、64 MiB），跑完搬回。
5. 報告欄位：`report.json` 新增 `perf.room`，內容是 `{ pairing[{seat, handshakeMs, offerLen, answerLen}], snapshotRate, seqLag{p50,max}, interpDelayTicks, inputLatencyMs{host, thirdParty}, disconnect{leaveMs, closeMs, earlySettleMs}, tiers{squad, crowd}, budgets, leak, candidates, uncovered[] }`。

## 6. 文件

- **README.md**：
  - 頂部三項一字不動：`https://harnessrelay.app/` 連結、「全程透過 Harness Relay 專案功能製作」、`https://cyyeh.github.io/3d-fighting-game-demo/`。
  - 「同區網雙人對戰」章節改寫為 2–8 人星狀房間：逐席 QR／貼碼配對、FFA 與 2v2／3v3／4v4（同隊免誤傷）、參戰／觀戰與賽後手動輪替、非房主斷線淘汰、房主離開解散、多目標切換（E／Q、LS／BACK、觸控 target-cycle）、觀戰視角列、3 人以上自動降載設計。
  - 按鍵表補目標切換；E2E 指令補 `--only=room` 與線上多頁 CLI；專案結構與工作緒表補 4 條 2–8 人工作緒。
- **docs/acceptance-report.md**：
  - 新增「本輪」章節，原本的本輪章節移到歷史基準。
  - 內容：五道門檻表、L／M／T／B 覆蓋對照、`perf.room` 數據、三份 SHA-256、WebKit 邊界、推送前稽核、§7 線上實測。
  - 如實載明尚未實測的項目：實體多機 Wi-Fi 區網（mDNS、AP 隔離、防火牆）、實體行動裝置相機掃碼。並說明同機多頁不經過實體網路。

## 7. 推送與 GitHub Pages 線上實測（O1–O6）

1. **推送前稽核**：
   - 零金鑰／Token；
   - `git ls-files` 不含 `node_modules/`、`dist/`、`e2e/artifacts/`、`pipeline/raw/`；
   - 單檔 < 100 MB；
   - `deploy-pages.yml` 維持最小權限。
   - 品質審查者放行後才推送。
2. **推送與部署**：在暫存 clone 中同步受版控檔案，推送到 `cyyeh/3d-fighting-game-demo` 的 `main`（目前 `954bb10`），等 `build` 與 `deploy` 全綠。若 CI 只因既有測試逾時而紅燈，依使用者前例原樣重跑，不改程式、不放寬逾時，並在報告中揭露。
3. **線上實測**（`node e2e/lanAudit.mjs --base=https://cyyeh.github.io/3d-fighting-game-demo/`，不套 CSP、不模擬代理）：
   - **O1**：桌機 1366×768、844×390、390×844 冒煙，`manifestLink=linked`。
   - **O2**：2P lockstep 回歸，涵蓋桌機↔桌機與桌機↔844×390（含 start-select、房主決定、斷線進結算）。
   - **O3**：8 頁房間（H＋844×390＋1180×820＋5 個 light）。
     - 8 席配對；
     - M2 阻擋抽測；
     - 2v2＋4 人觀戰 6 s：免誤傷探針、觀戰列；
     - 一名參戰者 close 後被淘汰，B 隊離場後依勝隊結算；
     - 輪替成 8 人 FFA，重新選角後打 6 s：B4 結構性斷言、calls／三角面預算；FPS 只記錄（與前輪線上範圍一致）；
     - 房主離開，其餘 7 頁出現 `room_host_left`。
   - **O4**：線上 `LICENSES.md` 的 SHA-256 等於本機；`manifest.webmanifest` 回 200。
   - **O5**：全頁 N1–N9（N3 以 `https://cyyeh.github.io` 為同源），零 Console error／404／429。
   - **O6**：選配 WebKit 線上 3 頁房間，未覆蓋要如實記錄。
4. **收尾**：寫入報告 §7，補推只改文件的提交並確認 Actions 綠燈，再分享回專案資料夾。

## 附註（建議，不擴充本輪範圍）

1. 快照沒有 slot 2 以後的位置欄位，本計畫以 hp、目標、淘汰與名次搭配 slot 0／1 位置來驗同步。若審查認為不足，可以另開最小 `src/game/app.ts` 除錯欄位（`multi.positions`），但需使用者同意。
2. 音效的同時發聲數與同 cue 合併在 E2E 只驗 profile 值，實際播放行為由 `test/audio/crowdAudio.test.ts` 覆蓋。
3. 伐木工鏡像異色（2026-12-28 架構師裁定）：本輪全量又量到 1.91，低於下限 2（前輪 1.96–2.13）。這是 E2E 反覆抓到的真實缺陷：鏡像戰時兩名伐木工難以分辨，多人房間裡同職業重複的機會更高。修正在 `src/data/roster.ts` 的伐木工 `alternatePalette`，只調整襯衫與工作褲用色。提高與原版的色差，讓 `altVsPrimary` 有餘裕（目標 ≥ 3，與其餘職業同級）。門檻 `max(2, control×1.5)` 維持原值，並以 `test/smoke.test.ts` 確認主副色對比 ≥ 2.0、鏡像主色不同，再跑 `test/assets` 與全部五道門檻。
