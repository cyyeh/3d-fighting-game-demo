# src/net 實作規格（LAN PvP 第一階段：契約、核心同步與 WebRTC 網路層）

擁有者工作緒：「區網 P2P 共用契約、核心同步與 WebRTC 網路層」。本檔是實作與審查的唯一依據；有疑問找架構師拍板，不自行擴充範圍。

## 0. 檔案範圍與基準

- 可改／新增：`src/types/combat.ts`、`src/types/index.ts`、`src/core/simulation.ts`、`src/net/**`、`docs/architecture.md`、`test/smoke.test.ts`、`test/core/**`、`test/net/**`。其餘一律不動（含 `src/game/`、`src/ui/`、`e2e/`、`README.md`、`package.json`）。**不新增 npm 依賴。**
- 紅線：`GAME_MODES = ['pve', 'pvp']`、`DEFAULT_KEYBOARD_LAYOUTS`（含 `split_p1`／`split_p2`）原樣保留。
- 基準（2026-12-28 架構師實跑）：typecheck 0、`npm test` 67 檔 1,255 項通過（1 skipped）。
- 所有指令只在工作樹內執行（`npm run typecheck`／`npm test`／`npm run build`），不寫工作樹外路徑。

## 1. 共用契約與核心（向下相容）

### 1.1 `src/types/combat.ts`
- `SimulationInput` 新增：
  ```ts
  /**
   * 選用：各玩家欄位各自的鏡頭水平朝向（弧度）。區網對戰兩台裝置螢幕比例／觸控構圖不同，
   * 鏡頭 yaw 各異；Lockstep 交換「量化後」的 yaw，雙端以相同數值套入以維持位元級決定性。
   * 提供時 slot i 的移動軸以 playerViewYaws[i] 轉世界方向；未提供時兩欄位皆退回 viewYaw。
   */
  playerViewYaws?: readonly [number, number];
  ```
- `GameMode` 註解改為：`pve` = 單人對 AI；`pvp` = 同區網不同機雙人對戰（WebRTC DataChannel 直連；同機雙人鍵位常數僅保留向下相容）。
- 不得 import `three` 或任何 DOM 全域（smoke 既有測試把關）。

### 1.2 `src/core/simulation.ts`
- 步驟 3 呼叫 `processActionInput` 的 `viewYaw` 引數改為 `input.playerViewYaws?.[slot as 0 | 1] ?? input.viewYaw`。只改這一處，其他行為不變。

### 1.3 `test/core/playerViewYaws.test.ts`
1. 相容：同一組腳本輸入（含移動、出招、衝刺，跑過 round_intro 進 fighting ≥ 600 幀），sim A 只傳 `viewYaw`、sim B 傳 `playerViewYaws: [v, v]`、sim C 明確傳 `playerViewYaws: undefined`：每幀 `events` 與 `state` 深度相等。
2. 獨立：P1 `playerViewYaws[0] = π`、P2 `playerViewYaws[1] = 0`、兩人皆推螢幕上（`move.y = 1`）：P1 世界位移朝 −Z、P2 朝 +Z；且與 `[π, π]` 對照組只有 P2 的軌跡不同。
3. 決定性：兩個 sim 以相同的不同欄位 yaw 序列跑 ≥ 1,200 幀，逐幀 `state` 深度相等、事件相等。

## 2. 模組拆分與依賴

```
src/net/
  errors.ts     NetErrorCode、NetError、NetResult、NET_ERROR_CATEGORY
  encoding.ts   base64url（自寫，不用 Buffer/atob/btoa）、CRC-32
  quantize.ts   移動軸 Int8、viewYaw Uint16、按鍵／來源位元遮罩、PlayerInputState 量化與還原
  protocol.ts   訊息型別、encodeMessage、decodeMessage（嚴格驗證＋角色權限）
  sdpCodec.ts   SDP 精簡擷取、連線碼編解碼、SDP 重建（純字串，零 WebRTC 依賴）
  stateHash.ts  hashMatchState（FNV-1a 32）
  lockstep.ts   固定輸入延遲 Lockstep 排程與雜湊比對（純資料，無傳輸、無計時器）
  rtc.ts        Rtc*Like 結構介面、RtcPeerFactory、NetTimers、瀏覽器預設實作
  peer.ts       createLanHost／joinLanHost：非 trickle 收集、hello 握手、心跳、斷線偵測、dispose
  index.ts      公開 API（§10），下游只從這裡匯入
```

- `src/net/**` 只可匯入：同目錄檔案、`../types/*`（型別與 `FIGHTER_IDS`／`STAGE_IDS`／`INPUT_BUTTONS`／`neutralInput` 等執行期常數）。
- 嚴禁：`three`、`src/core`、`src/data`、`src/ai`、`src/input`、`src/game`、`src/render`、`src/ui`、`src/audio`、`src/vfx`、`src/stages`、`src/assets`；DOM 全域（`window`、`document`、`navigator`、`localStorage`、`HTMLElement`、`requestAnimationFrame`）；`Math.random`、`Date.now`；`new Worker(`、`WebAssembly`、`serviceWorker`；任何 `http(s)://`、`stun:`、`turn:` 字面值。
- 瀏覽器 API 只經 `globalThis.RTCPeerConnection`、`globalThis.setTimeout/clearTimeout`、`globalThis.performance.now()` 取得，且全部可注入。
- `src/ui/` 對 `src/net/` 只能 `import type`。

## 3. 錯誤碼（`errors.ts`）

```ts
export class NetError extends Error { readonly code: NetErrorCode; readonly detail?: string }
export type NetResult<T> = { ok: true; value: T } | { ok: false; error: NetError };
export function isNetError(e: unknown): e is NetError;
export const NET_ERROR_CODES = [...] as const;   // 下表順序
export const NET_ERROR_CATEGORY: Readonly<Record<NetErrorCode, NetErrorCategory>>;
```
- 純函式（解碼、驗證）回傳 `NetResult`，不丟例外；非同步 API 以 `NetError` reject；連線中斷以 `close` 事件帶 `code`。

| 分類 | code | 觸發 |
| --- | --- | --- |
| `code` 連線碼 | `code_empty` | 去除空白後為空 |
| | `code_malformed` | 前綴不符、base64url 非法、長度不足／過長（> 1,024 字元）、結構解析失敗 |
| | `code_version_unsupported` | 前綴或版本位元組不是 1 |
| | `code_checksum_mismatch` | CRC-32 不符（抄錯、截斷） |
| | `code_wrong_role` | 預期 Offer 卻貼 Answer，或反之 |
| | `code_no_candidates` | 解出 0 筆候選 |
| `sdp` | `sdp_invalid` | 缺 ufrag/pwd/fingerprint/setup/mid、缺 `m=application`、setup 與角色不符、欄位格式非法 |
| | `sdp_unsupported` | 無 sha-256 fingerprint、ufrag/pwd 超過 255 字元或含非 ice-char |
| `environment` | `webrtc_unsupported` | `globalThis.RTCPeerConnection` 不存在 |
| | `webrtc_failed` | createOffer/createAnswer/setLocal/setRemoteDescription 拋錯（`detail` 帶原始 name: message） |
| `network` | `ice_no_host_candidates` | 收集完成或硬逾時仍 0 筆 UDP host 候選 |
| | `connect_timeout` | 期限內 DataChannel 未開啟或未完成 hello |
| | `peer_timeout` | 心跳逾時（期間未收到任何訊息） |
| | `peer_left` | 收到遠端 `leave` |
| | `channel_closed` | DataChannel `close`、PC／ICE 進入 `closed` |
| | `channel_error` | DataChannel `error` |
| | `ice_disconnected` | ICE `disconnected` 超過寬限期未恢復 |
| | `ice_failed` | ICE 或 connectionState `failed` |
| `protocol` | `protocol_invalid_message` | 收／送訊息驗證失敗、超長、角色無權發送 |
| | `protocol_version_mismatch` | hello `protocol` 不同 |
| | `build_mismatch` | hello `build` 雙方皆非空且不同 |
| | `role_conflict` | hello `role` 與預期相反（雙方都是 host／guest） |
| `sync` | `lockstep_frame_out_of_window` | input_frame/state_hash 幀號超出可接受視窗或待比對雜湊溢位 |
| | `lockstep_input_conflict` | 同幀重複輸入但內容不同 |
| | `desync` | 雙端 `state_hash` 不符 |
| `local` | `invalid_state` | 狀態不允許的呼叫（重複 acceptAnswer、選項超出範圍） |
| | `disposed` | 本機 `dispose()`（pending promise 以此 reject、close 事件以此結束） |

## 4. 量化（`quantize.ts`）— 雙端套入 `sim.step()` 前一律用「還原後」數值

- 移動軸 Int8：先處理非有限值→0；向量長度 > 1 時等比縮到 1；`q = clamp(Math.round(v * 127), -127, 127)`；還原 `q / 127`。`quantizeMoveAxes(m): readonly [number, number]`、`dequantizeMoveAxes(qx, qy): MoveAxes`。
- viewYaw Uint16（`VIEW_YAW_STEPS = 65536`）：
  - `quantizeViewYaw(yaw)`：非有限值視為 0；`q = Math.round((wrap(yaw) + π) * 65536 / (2π)) mod 65536`（結果 0..65535，`wrap` 到 `[-π, π)`）。
  - `dequantizeViewYaw(q) = q * (2π / 65536) − π`，值域 `[-π, π)`。
  - 不變式：對所有 q，`quantizeViewYaw(dequantizeViewYaw(q)) === q`；誤差 ≤ π/65536。
- 按鍵 `buttons: number`（uint32，只用 bit 0–29）：bit 0–8 = held、9–17 = pressed、18–26 = released（依 `INPUT_BUTTONS` 順序），bit 27–29 = 來源碼（`INPUT_SOURCE_CODES = ['none','keyboard','gamepad','touch','ai']`）。`encodeButtons`／`decodeButtons`。
- `quantizePlayerInput(input): QuantizedPlayerInput`（`{ move: readonly [qx, qy]; buttons }`）、`dequantizePlayerInput(q, tick): PlayerInputState`；`ButtonState` 用 8 個凍結常數共用（零配置）。
- 必須涵蓋 pressed 不伴隨 held 的「輕點鎖存」情形（見 `src/input/edges.ts`），不可由 held 推導 pressed。

## 5. 訊息協議（`protocol.ts`）

- `NET_PROTOCOL_VERSION = 1`；DataChannel 傳 JSON 字串；`MAX_MESSAGE_CHARS = 2048`（超過直接拒收，不 parse）。
- `encodeMessage(msg): string`；`decodeMessage(raw: unknown, from: 'host' | 'guest'): NetResult<NetMessage>`。
- 嚴格驗證：必須是物件、`type` 已知、**鍵集合完全相符（多一個或少一個都拒收）**、整數用 `Number.isInteger` 且在範圍內、數值有限、列舉值在白名單。
- 發送者欄位由連線推得（host = slot 0、guest = slot 1），訊息不帶 slot。

| type | 欄位（範圍） | 發送者 |
| --- | --- | --- |
| `hello` | `protocol` int ≥ 1、`role` `'host'｜'guest'`、`build` string ≤ 64 | 雙方（內部處理，不轉發） |
| `select_cursor` | `fighterId` ∈ FIGHTER_IDS | 雙方 |
| `select_lock` | `fighterId` ∈ FIGHTER_IDS、`locked` boolean | 雙方 |
| `stage_cursor` | `stageId` ∈ STAGE_IDS | host |
| `stage_confirm` | `stageId` ∈ STAGE_IDS | host |
| `match_start` | `matchId` uint32、`fighters` [FighterId, FighterId]、`stageId`、`seed` uint32、`inputDelayFrames` int 1..10、`hashIntervalFrames` int 1..600 | host |
| `match_ready` | `matchId` uint32 | 雙方 |
| `input_frame` | `matchId` uint32、`frame` int 1..2^31−1、`move` [int −127..127, int −127..127]、`buttons` uint32 且 `(buttons & ~0x3FFFFFFF) === 0`、來源碼 < 5、`viewYaw` int 0..65535 | 雙方 |
| `state_hash` | `matchId`、`frame` int ≥ 1、`hash` uint32 | 雙方 |
| `pause_state` | `paused` boolean、`reason` `'user'｜'hidden'｜'orientation'｜'context_lost'` | 雙方 |
| `rematch_vote` | `matchId`、`choice` `'rematch'｜'character_select'｜'stage_select'` | 雙方 |
| `return_to` | `screen` `'character_select'｜'stage_select'｜'lobby'` | host |
| `heartbeat` | `seq` uint32、`sentAt` 有限數 ≥ 0 | 雙方（內部） |
| `heartbeat_ack` | `seq`、`sentAt`（原樣回送） | 雙方（內部） |
| `leave` | `reason` `'user'｜'desync'｜'error'` | 雙方（內部，轉成 close 事件） |

- 型別：`NetMessage`（全部）、`AppMessage`（扣掉 hello/heartbeat/heartbeat_ack/leave；`peer.send` 只收這個）、`NetMessageOf<T>`。匯出 `HOST_ONLY_MESSAGE_TYPES`。
- 流程約定（供下游）：host 送 `match_start`（每場遞增 `matchId`）→ 雙方收到即建立 `LockstepSession` → 各自載入完成送 `match_ready` → 雙方都 ready 才開始 `submitLocal/advance`；`matchId` 不等於目前場次的 `input_frame`/`state_hash` 一律丟棄（不報錯）。再戰：雙方 `rematch_vote` 後 host 以新 `matchId`＋新 `seed` 再送 `match_start`，或送 `return_to`。

## 6. 精簡 SDP 連線碼（`sdpCodec.ts`）

### 6.1 擷取 `extractSdpEssentials(sdp, kind): NetResult<SdpEssentials>`
```ts
interface SdpEssentials {
  kind: 'offer' | 'answer';
  ufrag: string; pwd: string;
  fingerprint: Uint8Array;            // sha-256，32 bytes
  setup: 'actpass' | 'active' | 'passive';  // offer 必為 actpass；answer 必為 active/passive
  sctpPort: number;                   // 缺省 5000
  maxMessageSize: number | null;      // 無此行 = null
  candidates: readonly HostCandidate[];  // 1..4
}
type HostCandidate =
  | { kind: 'ipv4'; address: string; port: number }
  | { kind: 'ipv6'; address: string; port: number }   // 正規化小寫壓縮形式
  | { kind: 'mdns'; address: string; port: number };  // `<uuid>.local` 或其他 `*.local`（≤ 63 字元）
```
- 接受 CRLF 或 LF；欄位可在 session 或 `m=application` 層（media 層優先）。
- 候選只留 `component 1`、`udp`（不分大小寫）、`typ host`；丟棄 tcp、srflx、prflx、relay、含 `%` zone id 的 IPv6、`fe80::/10` 連結本地與 loopback；去重；排序 mDNS → IPv4 → IPv6（同類維持原順序）；最多 4 筆。0 筆 → 回 `ice_no_host_candidates`（由 peer 層使用）。
- 只取 sha-256 fingerprint（不分大小寫）；沒有 → `sdp_unsupported`。

### 6.2 連線碼 `encodeConnectionCode(e): string`／`decodeConnectionCode(text, expected): NetResult<SdpEssentials>`
- 文字格式：`AR1O.` + base64url（Offer）／`AR1A.` + base64url（Answer），無 padding。
- 二進位 payload：
  ```
  u8  version = 1
  u8  flags: bit0 kind(0=offer,1=answer)｜bit1-2 setup(0 actpass,1 active,2 passive)
            ｜bit3 sctpPort≠5000｜bit4 有 maxMessageSize
  u8  ufragLen + ASCII          (ice-char [A-Za-z0-9+/]，4..255)
  u8  pwdLen + ASCII            (22..255)
  32B fingerprint
  [u16 BE sctpPort]             (bit3)
  [u32 BE maxMessageSize]       (bit4)
  u8  candidateCount (1..4)
  每筆：u8 type(4=IPv4｜6=IPv6｜0x55 'U'=UUID mDNS｜0x4E 'N'=其他 .local 名稱)
        + 位址（4B｜16B｜16B UUID｜u8 len + ASCII 不含 `.local`）+ u16 BE port
  u32 BE CRC-32（IEEE，涵蓋以上全部位元組）
  ```
- 典型（Chrome/Safari：ufrag 4、pwd 24、2 筆 mDNS）約 180 字元；測試斷言 fixture 皆 ≤ 240 字元。
- 解碼：先移除所有空白；`extractConnectionCode(text)` 可從 URL／任意文字中找出第一個 `AR1[OA]\.[A-Za-z0-9_-]+`（供 QR 掃到網址時使用）。錯誤依 §3 `code_*`，檢查順序：空 → 前綴/版本 → base64url → CRC → 結構 → 角色 → 候選數。

### 6.3 重建 `buildSdp(e, { mid }): string`（CRLF、結尾 CRLF）
```
v=0
o=- 1 2 IN IP4 127.0.0.1
s=-
t=0 0
a=group:BUNDLE <mid>
m=application 9 UDP/DTLS/SCTP webrtc-datachannel
c=IN IP4 0.0.0.0
a=ice-ufrag:<ufrag>
a=ice-pwd:<pwd>
a=fingerprint:sha-256 <AA:BB:… 大寫十六進位>
a=setup:<setup>
a=mid:<mid>
a=sctp-port:<sctpPort>
[a=max-message-size:<n>]
a=candidate:<i+1> 1 udp <2113929216 + (65535 − i) × 256 + 255> <address> <port> typ host generation 0
…
a=end-of-candidates
```
- `mid`：guest 重建 Offer 用 `'0'`；host 重建 Answer 時必須用 **host 本機 Offer 的 `a=mid` 值**（`readSdpMid(localOfferSdp)`），確保與本機 PC 一致。
- 不輸出 `a=ice-options:trickle`、`a=sctpmap`、`msid` 等非必要行。

## 7. 狀態雜湊（`stateHash.ts`）

- `hashMatchState(state: DeepReadonly<MatchState>): number`：FNV-1a 32（offset 2166136261、prime 16777619，`Math.imul`），每個 32-bit 字組以 little-endian 4 bytes 餵入，回傳 `>>> 0`。純函式、不改 state、不用 JSON.stringify。
- 數值一律 `q = Math.round(v * HASH_FLOAT_SCALE)`（`HASH_FLOAT_SCALE = 4096`，整數欄位亦同規則），餵入 `q >>> 0` 與 `Math.floor(q / 2^32) >>> 0` 兩字組；NaN／±Infinity 用固定哨兵。字串：長度＋逐 UTF-16 code unit；boolean：0/1；null：哨兵 0xFFFFFFFF；陣列：長度＋逐元素。
- 固定順序涵蓋 **MatchState 全部欄位**：`config`（mode、aiDifficulty、controllers、fighters、stageId、rules、seed）、tick、phase、phaseFrame、round、roundTimerFrames、roundWins、results（逐筆 round／winner／reason／remainingHp）、winner、timeScale，接著 fighters[0]、fighters[1] 的**全部欄位**：slot、fighterId、position、velocity、facingYaw、grounded、hp／maxHp、meter／maxMeter、guard／maxGuard、action（state、moveId、instanceId、frame、totalFrames、normalized、phase、loop）、hitstop（3 欄）、stunFrames、invulnerableFrames、statusEffects（逐筆 5 欄）、mechanic（5 欄）、zones（逐筆 8 欄）、projectiles（逐筆 8 欄）、combo（2 欄）。
- 匯出 `HASHED_MATCH_STATE_KEYS`、`HASHED_FIGHTER_STATE_KEYS`；測試以真實 sim 的 `Object.keys` 比對集合相等，核心日後新增欄位會被測試攔下。
- 量化 1/4096 用意：容忍不同 JS 引擎 `Math.sin/cos` 最末位差異造成的微小浮點誤差，只在可見的狀態分歧時報 desync（見 §11 風險）。

## 8. Lockstep（`lockstep.ts`）

```ts
export const DEFAULT_INPUT_DELAY_FRAMES = 3;     // 允許 1..10
export const DEFAULT_HASH_INTERVAL_FRAMES = 30;  // 允許 1..600
export function createLockstepSession(o: {
  localSlot: PlayerSlot; matchId: number; inputDelayFrames?: number; hashIntervalFrames?: number;
}): LockstepSession;   // 選項超出範圍 → 丟 NetError('invalid_state')

interface LockstepSession {
  readonly localSlot: PlayerSlot; readonly matchId: number;
  readonly inputDelayFrames: number; readonly hashIntervalFrames: number;
  readonly nextFrame: number;            // 下一個要執行的幀（= 已執行 + 1，從 1 起）
  readonly desync: LockstepDesync | null;
  canSubmitLocal(): boolean;
  submitLocal(input: PlayerInputState, viewYaw: number): InputFrameMessage | null;
  receive(msg: InputFrameMessage | StateHashMessage): NetResult<void>;
  advance(): LockstepStep;
  commitLocalHash(frame: number, hash: number): StateHashMessage;
}
type LockstepStep =
  | { status: 'ready'; frame: number; input: SimulationInput; hashDue: boolean }
  | { status: 'waitingRemote'; frame: number; stalledSteps: number }
  | { status: 'desync'; frame: number; localHash: number; remoteHash: number };
```
- 幀號 = 該次 `sim.step()` 之後的 `state.tick`（sim 由 tick 0 開始，第一次 step 為幀 1）。
- 預填：雙方幀 `1..D` 皆為 `neutralInput` 量化結果、yaw 量化碼 32768（0 rad）。
- 本機提交：`canSubmitLocal()` = `localScheduledUpTo < nextFrame + D`；`submitLocal` 把輸入排在 `localScheduledUpTo + 1`，存量化結果並回傳要送出的 `input_frame`；視窗滿時回 `null`。**整合層只在 `canSubmitLocal()` 為真時才 poll 本機輸入來源**，避免輕點鎖存被丟棄。
- 遠端接收：只接受 `nextFrame ≤ frame ≤ nextFrame + 2D + 1`（對方最遠可執行到 `nextFrame + D`，再領先 D 幀提交，故上界恰為 `2D + 1`，不得再放寬） 且尚未執行的幀（以 Map 儲存，允許亂序）；超出 → `lockstep_frame_out_of_window`；同幀重複且相同 → 忽略；不同 → `lockstep_input_conflict`；`matchId` 不符 → 忽略（`ok: true`）。
- `advance()`：已 desync → 永遠回 `desync`；雙方幀 `nextFrame` 都齊 → 回 `ready`，`input = { tick: frame, players: [p0, p1], playerViewYaws: [y0, y1], viewYaw: y0 }`（全為還原值；**viewYaw 固定取 slot 0 的值**，雙端一致），`nextFrame++` 並釋放該幀資料；否則回 `waitingRemote`（`stalledSteps` 為連續等待次數），絕不跳幀。`hashDue = frame % hashIntervalFrames === 0`。
- 雜湊：呼叫端在 `ready` 後先 `sim.step(input)`，若 `hashDue` 再 `commitLocalHash(frame, hashMatchState(sim.state))` 並送出；收到遠端 `state_hash` 先暫存，雙方同幀都有時比對，不符 → 設定 `desync`（之後 `advance()` 只回 desync，呼叫端停止對戰並送 `leave { reason: 'desync' }`）。暫存待比對雜湊上限 8 筆，溢位 → `lockstep_frame_out_of_window`。
- 補幀：遠端封包延遲時 `waitingRemote`；封包一次到齊後，整合層同一個渲染幀可連續呼叫 `advance()` 追幀（下游自行設上限，例如每渲染幀最多 4 步）。
- 暫停：暫停中不呼叫 `submitLocal/advance`；對方自然停在 `waitingRemote`，恢復後無縫續跑，不需調整幀號。

## 9. WebRTC 傳輸（`rtc.ts`、`peer.ts`）

### 9.1 可注入介面（`rtc.ts`）
- `RtcPeerConnectionLike`：`localDescription`、`iceGatheringState`、`iceConnectionState`、`connectionState?`、`createDataChannel(label, init)`、`createOffer()`、`createAnswer()`、`setLocalDescription(d)`、`setRemoteDescription(d)`、`addEventListener/removeEventListener`（`icegatheringstatechange`、`icecandidate`、`iceconnectionstatechange`、`connectionstatechange`、`datachannel`）、`close()`。
- `RtcDataChannelLike`：`readyState`、`send(data: string)`、`close()`、`addEventListener/removeEventListener`（`open`、`message`、`close`、`error`）。
- `RtcPeerFactory = { create(config: { iceServers: [] }): RtcPeerConnectionLike }`；`createBrowserRtcPeerFactory()` 讀 `globalThis.RTCPeerConnection`，不存在 → `webrtc_unsupported`。**peer 層永遠以 `{ iceServers: [] }` 呼叫 factory**（測試斷言）。
- `NetTimers = { now(): number; setTimeout(cb, ms): unknown; clearTimeout(h): void }`；預設用 `globalThis`（`performance.now()`）。心跳以 setTimeout 串接，不用 setInterval。

### 9.2 公開流程（`peer.ts`）
```ts
createLanHost(options?: LanPeerOptions): Promise<LanHostPeer>
  // 建 PC → createDataChannel('arena', { ordered: true }) → createOffer → setLocal → 非 trickle 收集
  // → resolve：host.localCode = 'AR1O.…'
host.acceptAnswer(code): Promise<void>
  // decode(expected 'answer')；連線碼錯誤只 reject、不關閉 peer（使用者可重貼）
  // setRemote(buildSdp(answer, { mid: readSdpMid(local offer) })) → 等 DataChannel open + hello → resolve
joinLanHost(offerCode, options?): Promise<LanGuestPeer>
  // 先 decode(expected 'offer')（失敗不建立 PC）→ 建 PC → setRemote(buildSdp(offer, { mid: '0' }))
  // → createAnswer → setLocal → 收集 → resolve：guest.localCode = 'AR1A.…'
guest.waitForOpen(): Promise<void>   // 等 host 套用 Answer 後 DataChannel open + hello

interface LanPeer {
  readonly role: 'host' | 'guest'; readonly localSlot: PlayerSlot;   // host 0、guest 1
  readonly state: 'connecting' | 'open' | 'closed';
  readonly localCode: string; readonly rttMs: number | null;
  send(msg: AppMessage): boolean;   // 非 open 回 false；msg 驗證失敗丟 NetError（程式錯誤）
  on('open', () => void) / on('message', (m: AppMessage) => void)
    / on('rtt', (ms: number) => void) / on('close', (info: LanCloseInfo) => void): () => void;
  dispose(): void;                  // 冪等；open 時先盡力送 leave { reason: 'user' }
}
interface LanCloseInfo { code: NetErrorCode; message: string; remoteReason?: 'user' | 'desync' | 'error' }
```

### 9.3 選項預設（`LanPeerOptions`，皆可覆寫）
| 選項 | 預設 | 說明 |
| --- | --- | --- |
| `factory` / `timers` | 瀏覽器預設 | 測試注入 mock |
| `build` | `''` | 版本識別；雙方非空且不同 → `build_mismatch` |
| `gatherSoftTimeoutMs` | 1500 | 超過且已有 ≥ 1 筆 UDP host 候選即提前完成 |
| `gatherHardTimeoutMs` | 5000 | 到期：有候選即完成，否則 `ice_no_host_candidates` |
| `connectTimeoutMs` | 15000 | host：acceptAnswer 後到 hello 完成 |
| `answerWaitTimeoutMs` | 180000 | guest：產生 Answer 後等 host 套用並完成 hello |
| `heartbeatIntervalMs` | 1000 | 送 `heartbeat { seq, sentAt: now }`，收到即回 `heartbeat_ack` |
| `heartbeatTimeoutMs` | 6000 | 期間未收到任何訊息 → `peer_timeout` |
| `iceDisconnectGraceMs` | 2500 | ICE `disconnected` 寬限，期間恢復則不關閉 |

### 9.4 行為規則
- 非 trickle：`setLocalDescription` 後若 `iceGatheringState === 'complete'` 直接完成；否則監聽 `icegatheringstatechange`（complete）、`icecandidate`（candidate 為 null 亦視為完成，軟逾時後每筆新候選重檢查）＋軟／硬計時器；候選數一律以解析 `pc.localDescription.sdp` 為準。
- hello：DataChannel open 後雙方立即送 `hello`；收到合法且角色相反、版本相同的 hello 才進 `open` 並發 `open` 事件、啟動心跳。open 前收到其他訊息 → `protocol_invalid_message`。
- RTT：`heartbeat_ack` 回來時 `sample = now − sentAt`，`rttMs` 以 EWMA（α = 0.25，首筆直接採用）平滑，發 `rtt`。
- 斷線：DataChannel `close` → `channel_closed`；`error` → `channel_error`；ICE/connectionState `failed` → `ice_failed`、`closed` → `channel_closed`、`disconnected` → 寬限後仍非 connected/completed → `ice_disconnected`；遠端 `leave` → `peer_left`（帶 `remoteReason`）；收到驗證失敗訊息 → `protocol_invalid_message`。
- 關閉流程（任何原因同一路徑、只執行一次）：清除全部計時器 → 移除所有在 PC/DC 上註冊的監聽器（集中登記、逐一移除）→ `dc.close()`、`pc.close()` 各一次 → `state = 'closed'` → pending promise 以同一 `NetError` reject → 發一次 `close` 事件 → 清空本機事件監聽。`dispose()` 用 `disposed`。
- 建立失敗（收集失敗、`webrtc_failed`）也必須先走關閉流程再 reject，不留下 PC。

## 10. 公開 API（`index.ts`，下游唯一入口）

```ts
// 錯誤
export { NetError, isNetError, NET_ERROR_CODES, NET_ERROR_CATEGORY } from './errors';
export type { NetErrorCode, NetErrorCategory, NetResult } from './errors';
// 量化
export { quantizeMoveAxes, dequantizeMoveAxes, quantizeViewYaw, dequantizeViewYaw, VIEW_YAW_STEPS,
  encodeButtons, decodeButtons, INPUT_SOURCE_CODES, quantizePlayerInput, dequantizePlayerInput } from './quantize';
export type { QuantizedPlayerInput } from './quantize';
// 協議
export { NET_PROTOCOL_VERSION, MAX_MESSAGE_CHARS, HOST_ONLY_MESSAGE_TYPES, encodeMessage, decodeMessage } from './protocol';
export type { NetMessage, AppMessage, NetMessageOf, NetMessageType, InputFrameMessage, StateHashMessage,
  MatchStartMessage, PauseReason, RematchChoice, ReturnScreen, LeaveReason } from './protocol';
// 連線碼
export { extractSdpEssentials, encodeConnectionCode, decodeConnectionCode, extractConnectionCode,
  buildSdp, readSdpMid, CONNECTION_CODE_PREFIX } from './sdpCodec';
export type { SdpEssentials, HostCandidate, SdpKind } from './sdpCodec';
// 同步
export { hashMatchState, HASH_FLOAT_SCALE, HASHED_MATCH_STATE_KEYS, HASHED_FIGHTER_STATE_KEYS } from './stateHash';
export { createLockstepSession, DEFAULT_INPUT_DELAY_FRAMES, DEFAULT_HASH_INTERVAL_FRAMES } from './lockstep';
export type { LockstepSession, LockstepStep, LockstepDesync } from './lockstep';
// 傳輸
export { createBrowserRtcPeerFactory, createLanHost, joinLanHost, DEFAULT_LAN_PEER_OPTIONS } from './peer'; // factory 由 rtc.ts 轉出
export type { RtcPeerFactory, RtcPeerConnectionLike, RtcDataChannelLike, NetTimers,
  LanPeer, LanHostPeer, LanGuestPeer, LanPeerOptions, LanCloseInfo, LanPeerState } from './peer';
```

## 11. 測試清單

| 檔案 | 必測重點 |
| --- | --- |
| `test/core/playerViewYaws.test.ts` | §1.3 三項 |
| `test/net/quantize.test.ts` | 移動軸 255 值與 viewYaw 65,536 值的 quantize∘dequantize 恆等；wrap（π、−π、3π、−7.5）與值域；非有限值；長度 > 1；誤差上限；9 鍵 held×pressed×released 全組合與 5 種來源往返；鎖存 pressed（held=false） |
| `test/net/protocol.test.ts` | 15 型別各自往返；拒收表：非字串／非 JSON／超長／未知 type／缺欄／多欄／型別錯／越界整數／非整數 frame／NaN／非法 fighterId、stageId／buttons 高位元；guest 發 host-only 型別被拒 |
| `test/net/sdpCodec.test.ts` | fixtures（`test/net/sdpFixtures.ts`）：Chrome Offer（mDNS＋IPv4＋IPv6＋tcp＋多筆）、Safari Answer（mDNS、setup active）、Firefox 風格（原始 IPv4/IPv6、LF 換行、session 層 fingerprint）；過濾規則、排序、上限 4；往返深度相等；長度 ≤ 240；重建 SDP 逐行斷言（§6.3 每一行、CRLF、mid）、重建後再擷取等於原值；IPv6 壓縮形式正規化；`code_*` 每一種（含改 1 字元 → checksum、截斷、Offer/Answer 互貼）；`sdp_*` 每一種；`extractConnectionCode` 從網址抽取 |
| `test/net/stateHash.test.ts` | 同 state 同雜湊、兩個 sim 同輸入逐幀同雜湊；表格驅動逐欄擾動（每個 §7 欄位 +1 量子）皆改變雜湊；< 1/8192 的浮點雜訊不改變；回傳 uint32；不修改 state；KEYS 與真實 state `Object.keys` 集合相等 |
| `test/net/lockstep.test.ts` | 預填 1..D；提交視窗與 `canSubmitLocal`；waitingRemote 不跳幀與 stalledSteps；亂序接收；視窗外、衝突、重複、matchId 不符；hashDue 幀；desync 黏著；選項越界 |
| `test/net/lockstepSim.test.ts` | 真實 `createCombatSimulation` 雙端（各自一個 sim＋session），記憶體鏈路固定延遲 2–6 幀＋固定 seed 抖動與亂序；P1 用 16:9 桌機鏡頭 yaw 軌跡、P2 用 19.5:9 行動觸控構圖偏移的 yaw（每幀不同且雙方不同）；腳本輸入涵蓋移動／出招／衝刺／必殺；跑到 match_end 或 ≥ 3,600 幀：零 desync、雙端每幀 `hashMatchState` 相等；單 bit 擾動（fighting 中把一則 input_frame 的 move x 或某按鍵 bit 翻轉，只影響接收端）→ 雙方在下一個雜湊檢查點偵測 desync；暫停一方 120 步 → 另一方全程 waitingRemote 且不前進，恢復後零 desync；再戰新 matchId 後舊場次訊息被丟棄 |
| `test/net/peer.test.ts` | 以 `test/net/mockRtc.ts`（成對 mock PC/DC、可程式化收集與狀態、計數監聽器與 close 次數）＋手動時鐘：成功握手（Chrome 與 Safari 風格 SDP）；factory 收到恰為 `{ iceServers: [] }`；軟逾時提前完成、硬逾時無候選 → `ice_no_host_candidates` 且 PC 已關閉；acceptAnswer 錯碼不關閉、貼 Offer → `code_wrong_role`；重複 acceptAnswer → `invalid_state`；connect／answerWait 逾時；hello 版本／build／角色不符；RTT 計算；心跳逾時；DC close／error；ICE failed；disconnected 寬限內恢復不關閉、超時關閉；遠端 leave；非法入站訊息；dispose 冪等（計時器 0、監聽器 0、`pc.close` 1 次、close 事件 1 次、pending 以 `disposed` reject、之後 `send` 回 false） |
| `test/net/boundary.test.ts` | 靜態掃描 `src/net/*.ts`（去註解）：§2 禁止清單全部；`iceServers` 只出現 `iceServers: []`；`src/ui/**` 對 `src/net` 只有 `import type` |

既有 `test/smoke.test.ts`、`test/game/previewCsp.test.ts` 必須保持全綠；smoke 不需修改，除非為了契約說明新增斷言。

## 12. 驗收與交付
1. `npm run typecheck`、`npm test`（預期 ≥ 67 + 9 檔，全數通過）、`npm run build` 皆 exit 0。
2. `docs/architecture.md`：§1 所有權表加一列（擁有者 = 本工作緒；`src/net/`、`test/net/`）；§2 依賴圖與表格加 `src/net/`（§2 規則原文）與「`src/ui/` 對 `src/net/` 只能 import type」；§3.3 補「LAN PvP 兩端各自單人鍵位（solo）＋手把＋觸控，`split_*` 僅保留相容」；§4 `combat.ts` 摘要加 `playerViewYaws`；§5 資料流補 Lockstep 版 `step({ tick, players, viewYaw, playerViewYaws })`。
3. 已知風險（寫入 architecture.md §9）：
   - **跨引擎浮點**：V8（fdlibm）與 JavaScriptCore（系統 libm）的 `Math.sin/cos/atan2` 可能差最末位；雜湊量化可避免誤報，但長時間仍可能累積成真實分歧並以 desync 結束對局。桌機 Chrome ↔ iPhone 需由 E2E/實機觀察。
   - **mDNS**：瀏覽器預設以 `*.local` 隱藏內網 IP；網路封鎖 multicast 時雙方都無法解析即連不上。已授權相機的頁面（掃碼方）Chromium 會改給真實 IP 候選，可提高成功率。
   - **手動信令時效**：guest 產生 Answer 後，host 應盡快套用；拖太久（約 30 秒以上）ICE／DTLS 可能逾時，UI 需提供「重新產生連線碼」。
   - CSP `connect-src` 不管 WebRTC，預覽 CSP 不受影響；E2E 同機雙頁可能需要 Chromium 旗標停用 mDNS 隱藏，由 E2E 工作緒評估。
