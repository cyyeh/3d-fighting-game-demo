# 架構與模組所有權（12 職業 × 12 場地基準）

本文件是「遊戲」專案各工作緒平行開發的唯一基準：誰擁有哪些目錄、模組之間可以如何依賴、全專案共用的座標／單位／時間慣例，以及共用契約如何變更。

- 陣容基準：**12 職業 × 12 場地、96 招**（首版 4 組 + 12-expansion 新增 8 組，主場一對一）。名單、新增 64 招時間軸、機制與新狀態／區域／投射物規則見 [`docs/expansion-12-spec.md`](expansion-12-spec.md)。
- 12-expansion 期間，下游尚未完成的新增 ID 由標記 `// TODO(12-expansion): replaced by downstream thread` 的暫時 fallback 暫借首版實作。清單見 expansion-12-spec §7；可用 `grep -rn "TODO(12-expansion)" src test` 列出。

- 技術基準：Vite 8、TypeScript 7（strict + `noUncheckedIndexedAccess`）、Three.js r188（`three@0.188` + `@types/three@0.188`）、Vitest 5、Node ≥ 22.12。
- 純前端：無後端、無 CDN 熱連；所有素材與解碼器隨專案離線打包。
- 指令：`npm run dev`｜`build`（含型別檢查）｜`preview`｜`typecheck`｜`test`。
- 注意：本機環境若設定 `NODE_ENV=production`，請用 `npm ci --include=dev`（或 `npm install --include=dev`）安裝，否則會缺少開發工具。

## 1. 目錄與檔案所有權

每個路徑只有一個擁有者工作緒。**只修改自己擁有的路徑**；需要動到他人路徑時，傳訊給擁有者處理。

| 擁有者工作緒（12-expansion 現任） | 專屬目錄／檔案 | 主要職責 |
| --- | --- | --- |
| 共用契約與 12 職業場地靜態資料擴充（承接「專案建置與共用架構契約」） | `package.json`、`package-lock.json`、`tsconfig.json`、`vite.config.ts`、`.gitignore`、`Dockerfile`、`.dockerignore`、`src/types/`、`src/data/`、`docs/architecture.md`、`docs/expansion-12-spec.md`、`test/smoke.test.ts`、`licenses/.gitkeep` | 建置設定、共用型別契約、12 職業／12 場地靜態資料、64 招時間軸基準 |
| 12 職業核心戰鬥引擎與 PvE AI 擴充（承接「核心戰鬥引擎與 PvE AI」） | `src/core/`、`src/input/`、`src/ai/`、`test/core/` | 60 Hz 決定性戰鬥模擬、96 招幀數據、12 種機制、新狀態／區域／投射物、BO3、輸入、基礎／進階 AI、核心單元測試 |
| 新增 8 職業 3D 角色資產與動畫擴充（承接「3D 寫實角色資產與裝備管線」） | `public/assets/characters/`、`src/assets/characters/`、`licenses/characters.md`、`test/assets/`（另含 `public/assets/decoders/`，見 §6） | 12 角色外殼、PBR 材質變體、骨骼綁定道具、keyframe 片段與 `MOVE_TIMINGS`、`LoadCharacterRig`、資產預算測試 |
| 新增 8 張寫實 3D 主題場地建置（承接「4 張寫實 3D 主題場地建置」） | `public/assets/stages/`、`src/stages/`、`licenses/stages.md`、`test/stages/` | 12 張場地、envMap、光影與環境動態、`CreateStageScene` 實作、場地預算測試 |
| 12 職業場地 VFX、音效與選單 UI 整合升級（承接「3D 渲染整合、鏡頭特效與 UI」） | `src/render/`、`src/vfx/`、`src/audio/`、`src/ui/`、`src/styles/`、`src/game/`、`LICENSES.md`、`public/LICENSES.md`、`index.html`、`src/main.ts`；建議另擁有 `public/assets/vfx/`、`public/assets/audio/` | 渲染器、單一動態鎖定鏡頭、VFX／SFX、12 項選單與 HUD、遊戲流程、彙整 `LICENSES.md` |
| 區網 P2P 共用契約、核心同步與 WebRTC 網路層 | `src/net/`、`test/net/`（並向下相容擴充 `src/types/combat.ts`、`src/core/simulation.ts`、`test/core/playerViewYaws.test.ts`） | 純前端 WebRTC DataChannel（`iceServers: []`）、非 trickle SDP 精簡連線碼、輸入與視角量化、大廳／對局訊息協議、固定輸入延遲 Lockstep 排程、狀態雜湊防 desync、心跳與斷線偵測及單元測試 |
| 12 職業場地全量回歸驗收、文件更新與 Pages 重部署（承接驗收／發布工作緒） | `e2e/`、`docs/acceptance-report.md`、`README.md`、`.github/workflows/` | 桌機／行動 E2E、驗收報告、README、GitHub Pages 部署（修改他人檔案前先與擁有者協調） |

補充：

- `src/placeholderScene.ts` 與 `test/placeholder.test.ts` 只是架構階段的佔位內容，整合工作緒可以整組刪除或改寫。
- 各工作緒可以在自己的目錄內自由定義私有型別；只有**跨工作緒共用**的型別才放進 `src/types/`。
- 精確幀數據（發生／持續／硬直／傷害／判定形狀）屬於核心，放在 `src/core/`，以 `MoveId` 當鍵；不要寫回 `src/data/roster.ts`。
- 新增 8 職業的**時間軸**（`totalFrames`、`hits`、`activeEnd`、`whiffJumpTo`／`jumpTo`）以 `docs/expansion-12-spec.md` §2 為準。核心 `src/core/frameData/` 與角色 `src/assets/characters/clips/timings.ts` 各自抄錄，**不得互相匯入**；改動時間軸屬於契約變更。
- 12-expansion 暫時 fallback 檔（`src/core/expansionFallback.ts`、`src/assets/characters/expansionFallback.ts`、`src/stages/expansionFallback.ts` 與各處 `TODO(12-expansion)` 分支）由所在目錄的擁有者替換、刪除，契約工作緒不再修改。

## 2. 依賴方向

```mermaid
flowchart LR
  types[src/types 契約] --> data[src/data 靜態資料]
  types --> core[src/core / src/ai]
  data --> core
  types --> input[src/input]
  types --> net[src/net 區網 P2P]
  types --> chars[src/assets/characters]
  data --> chars
  types --> stages[src/stages]
  data --> stages
  core --> game[src/game / render / vfx / audio / ui]
  input --> game
  net --> game
  chars --> game
  stages --> game
  data --> game
```

| 模組 | 可以引用 | 禁止 |
| --- | --- | --- |
| `src/types/combat.ts`、`input.ts` | 彼此之間只能 `import type` | `three`、DOM、任何執行期模組 |
| `src/types/assets.ts`、`stage.ts` | `import type` 自 `three` 與其他契約檔 | 執行期 `three`（smoke test 會驗證） |
| `src/data/` | `src/types/` | `three`、DOM |
| `src/core/`、`src/ai/` | `src/types/`、`src/data/` | `three`、DOM、`Math.random`、`Date.now`（必須是決定性、可在 Node 直接測試） |
| `src/input/` | `src/types/`；DOM（`KeyboardEvent`、`navigator.getGamepads`） | `three`、`src/core/` 內部 |
| `src/net/` | 同目錄檔案、`src/types/`（型別與執行期常數）；可注入之瀏覽器 WebRTC／計時器 API（`globalThis.RTCPeerConnection`、`setTimeout/clearTimeout`、`performance.now`） | `three`、`src/core/`、`src/data/`、`src/ai/`、`src/input/`、`src/game/`、`src/render/`、`src/ui/`、`src/audio/`、`src/vfx/`、`src/stages/`、`src/assets/`；DOM 全域（`window`、`document`、`navigator`、`localStorage`、`HTMLElement`、`requestAnimationFrame`）；`Math.random`、`Date.now`、`new Worker(`、`WebAssembly`、`serviceWorker`；外部 `http(s)://` 與 `stun:`/`turn:`（固定 `iceServers: []`） |
| `src/assets/characters/`、`src/stages/` | `three`、`three/examples/jsm/*`、`src/types/`、`src/data/` | `src/core/`、`src/game/`；互相引用 |
| `src/ui/` | `src/types/`、`src/data/`；對 `src/game/contracts.ts` 與 `src/net/` 只能 `import type` | 直接匯入 `src/net/`、`src/game/`、`src/render/`、`src/audio/`、`src/input/` 執行期實作 |
| 整合層（`src/game/` 等） | 全部（存取網路層一律經 `src/net/index.ts`） | — |

## 3. 全專案慣例

### 3.1 空間

- 1 單位 = 1 公尺；右手座標系，+Y 向上；戰鬥地面在 y = 0 的 XZ 平面，場地中心是原點。
- 面向：`facingYaw`（弧度）繞 +Y，yaw = 0 面向 +Z。
  - `facingYaw` 可直接指定給 `Object3D.rotation.y`。
  - 前方向量 `(sin yaw, 0, cos yaw)` 一律用 `forwardFromYaw(yaw)` 取得；方向轉 yaw 一律用 `yawFromDirection(dx, dz)`。
  - 鏡頭水平前方 `(fx, fz)` 轉成 `SimulationInput.viewYaw` 時，只能用 `yawFromDirection(fx, fz)`，禁止另寫一套 `atan2`／`sin`／`cos` 換算（佔位鏡頭朝 -Z，`viewYaw = π`）。
- 角色模型：腳底原點 y = 0，面向 +Z（glTF 慣例），解剖學右側在 -X；站高約 1.75m（±0.08m），受擊膠囊半徑 0.4m（`CHARACTER_SCALE`）。
- 競技場（`ARENA_GEOMETRY`，12 張場地完全相同）：
  - r ≤ 12m：平坦戰鬥區。角色腳底原點的水平距離不得超過 12m。
  - 12–12.8m：邊界緩衝帶，只能放地面標示（≤ 5cm）。
  - r ≥ 12.8m：才可以放裝飾與建築結構。
  - 出生點：P1 在 (-3.5, 0, 0)、面向 +X；P2 在 (+3.5, 0, 0)、面向 -X。
- 鏡頭淨空（`CAMERA_CLEARANCE`）：
  - 鏡頭水平距離 ≤ 20m，高度在 1–8m 之間。
  - 12.8–20m 環帶內的物件高度 ≤ 1.2m；更高的物件必須設 `userData.cameraOccluder = true` 並使用可淡出的材質。
  - r ≤ 20m 的上方，吊掛物底面高度 ≥ 9m。
  - 整合層的鏡頭在角色靠邊時，應選擇朝場地中心那一側取景。

### 3.2 時間與模擬

- 核心固定 60 Hz（`SIMULATION_HZ`），所有時間欄位都以「幀」為單位。
- 頓幀（hitstop）期間，`ActionProgress.frame` 不前進。
- KO 慢動作：核心仍以固定 tick 前進，只輸出 `MatchState.timeScale` 和 `slow_motion` 事件；由整合層縮放每個渲染幀推進的 tick 數。
- 決定性：核心與 AI 只能使用 `MatchConfig.seed` 衍生的亂數。

### 3.3 輸入

- 真人與 AI 都輸出 `PlayerInputState`，內容為邏輯按鍵加上邊緣觸發。
- 移動軸是**螢幕相對**的（x+ 右、y+ 上）。核心依 `SimulationInput.playerViewYaws?.[slot] ?? SimulationInput.viewYaw`，用 `screenMoveToWorld` 轉成世界方向。
- 鍵盤使用 `KeyboardEvent.code`。預設鍵位見 `DEFAULT_KEYBOARD_LAYOUTS`：
  - 單人（PvE 與 LAN PvP 各端）：`solo`（WASD + J K L / U I O / ; + Space / 左 Shift）；LAN PvP 兩端各自使用單人鍵位（`solo`）＋手把＋行動觸控
  - 雙人 P1（`split_p1`，僅保留向下相容）：WASD + R T Y / F G H / B + Space / 左 Shift
  - 雙人 P2（`split_p2`，僅保留向下相容）：方向鍵 + I O P / K L ; / , . /
  - 雙人兩區互不重疊（有測試驗證）。
- 手把使用 W3C standard mapping（`DEFAULT_GAMEPAD_LAYOUT`）。搖桿上推的原始值為負，轉成 `MoveAxes` 一律乘上 `moveAxisSign`（預設 `{ x: 1, y: -1 }`），輸入實作不要自行決定正負。按鍵配置：X 輕、Y 重、A 跳、B 衝刺、RB 防禦、LB / LT / RT 技能一～三、R3 必殺、Start 暫停。

### 3.4 渲染與素材

- 渲染器設定由整合層負責（`RENDER_CONVENTIONS`）：
  - sRGB 輸出、ACES Filmic 色調映射、曝光 1.0、物理光照單位。
  - `PCFShadowMap`：r188 已移除 `PCFSoftShadowMap`，使用會出現 Console 警告。
  - pixel ratio ≤ 2。
- 唯一的陰影光源由場地提供。
- 素材網址以 `import.meta.env.BASE_URL + 'assets/...'` 組成，不要以 `/` 開頭（建置使用相對 `base: './'`）。
- 貼圖色彩空間：baseColor / emissive 為 sRGB，normal / ORM 為線性。

## 4. 契約摘要（`src/types/`）

| 檔案 | 內容 |
| --- | --- |
| `combat.ts` | `FighterId`（12）、`StageId`（12）及 `BASE_*`／`EXPANSION_*` 子集、`FighterMechanicKind`（12）、`StatusEffectKind`（6）、`GroundZoneKind`（6）、`ProjectileKind`（8）、`ActionState`（20 種）、`AttackActionState`、`MoveId`（`chef:skill_1` 格式）、`GameMode`（`pve`／LAN `pvp`）、`AIDifficulty`、`PlayerSlot`；`FighterState`（位置、速度、面向、血量、氣量、防禦值、動作進度、頓幀、硬直、無敵、狀態效果、職業機制、地面區域、投射物、連段）；BO3 `MatchConfig` / `MatchState` / `RoundResult`；28 種 `CombatEvent`（皆附 tick，打擊類附 `ImpactFeedback`：強度、頓幀、鏡頭震動）；`MoveSpec` / `FighterCombatProfile`；建議 facade `CombatSimulation`、`PveController`、`SimulationInput`（含選用 `playerViewYaws?: readonly [number, number]`） |
| `input.ts` | `InputButton`、`PlayerInputState`、`MoveAxes`、`KeyboardLayout`（solo / split_p1 / split_p2）、`GamepadLayout`、`PlayerInputSource`、`InputConfig`、`PlayerInputProvider`、`neutralInput`、`screenMoveToWorld` |
| `assets.ts` | `CHARACTER_SCALE`、`RENDER_CONVENTIONS`、`QualityTier`；8 個 `SocketName`；`AnimationClipBinding`（根位移必須 in-place）、`AnimationDrive`（normalized / timestep）、`RigPlayState`、`RigVisualFlags`（含選用 `chill`／`fortify`）、`CharacterRigInstance`、`LoadCharacterRig`、`CharacterAssetContract`、`CHARACTER_PERF_BUDGET`、`CharacterVisualSpec` |
| `stage.ts` | `ARENA_GEOMETRY`、`CAMERA_CLEARANCE`、`OCCLUDER_USERDATA_KEY`、`StageSceneContract`、`StageSceneInstance`（root / envMap / background / fog / exposure / update / onCombatEvent? / dispose）、`CreateStageScene`、`STAGE_PERF_BUDGET`、`StageVisualSpec` |

效能預算（目標：一般筆電、同屏 2 角色 + 1 場地、60 FPS）：

| 項目 | 單角色（含道具） | 單場地（不含角色與 VFX） |
| --- | --- | --- |
| 三角面 | ≤ 40,000 | ≤ 250,000 |
| Draw call | ≤ 8 | ≤ 120 |
| 材質 / 骨骼 | ≤ 6 / ≤ 100（每頂點 ≤ 4 權重） | — |
| 貼圖邊長 | ≤ 2048 | ≤ 2048 |
| 動態光源 | — | ≤ 4（含主光；陰影光 ≤ 1，陰影貼圖 ≤ 2048） |
| 環境粒子 | — | ≤ 1,500 |
| 檔案大小 | ≤ 12 MB | ≤ 40 MB |

## 5. 執行期資料流（整合層實作）

```mermaid
sequenceDiagram
  participant RAF as 渲染迴圈 (rAF)
  participant IN as src/input + src/ai
  participant SIM as CombatSimulation (src/core)
  participant FX as VFX / SFX / 鏡頭 / HUD / stage.onCombatEvent
  participant RIG as CharacterRigInstance ×2
  participant ST as StageSceneInstance
  RAF->>RAF: accumulator += dt × state.timeScale
  loop 每滿 1/60 秒
    RAF->>IN: poll(tick) / decide(state, slot, viewYaw)
    RAF->>SIM: step({ tick, players, viewYaw, playerViewYaws? })
    SIM-->>FX: CombatEvent[]
  end
  RAF->>RIG: root.position / rotation.y ← FighterState（可插值）
  RAF->>RIG: playState(RigPlayState, dt) + setVisualFlags(...)
  RAF->>ST: update(dt)
  RAF->>RAF: 更新鎖定鏡頭 → renderer.render
```

LAN PvP（Lockstep）資料流補充：

- 每滿 1/60 秒且 `lockstep.canSubmitLocal()` 為真時，整合層才 `poll` 本機輸入並呼叫 `lockstep.submitLocal(localInput, localViewYaw)`，將量化後的 `input_frame` 透過 `LanPeer` 送往遠端；遠端封包由 `lockstep.receive(msg)` 入列。
- 呼叫 `lockstep.advance()`：雙端皆備齊該幀輸入時回傳 `{ status: 'ready', input: { tick, players, viewYaw, playerViewYaws }, hashDue }`（`viewYaw` 固定取 slot 0 量化還原值，`playerViewYaws` 分別為兩端量化還原值），整合層再呼叫 `sim.step(input)`；遠端遲到時回傳 `waitingRemote` 不強行跳幀；`hashDue` 為真時以 `hashMatchState(sim.state)` 呼叫 `lockstep.commitLocalHash` 交換比對，一旦不符即觸發 `desync` 停止對戰。

`FighterState` 轉成 `RigPlayState` 的規則：

- `action = state.action.state`，`actionInstance = state.action.instanceId`。
- 循環動作（`state.action.loop`）用 `{ mode: 'timestep', timeScale: hitstop.remainingFrames > 0 ? 0 : 1 }`；其餘動作用 `{ mode: 'normalized', progress: state.action.normalized }`。
- `locomotion.forward = vx·sin(yaw) + vz·cos(yaw)`，`locomotion.right = −vx·cos(yaw) + vz·sin(yaw)`。
- 鏡像戰（雙方同角色）時，P2 以 `variant: 'alternate'` 載入。

## 6. 素材、壓縮與授權

- 所有第三方素材只能使用 CC0 或可合法再散布的授權，下載後放進 `public/assets/` 離線打包。
- 授權紀錄：
  - 角色素材記在 `licenses/characters.md`，場地素材記在 `licenses/stages.md`。
  - 每個條目需包含：ID、名稱、作者、來源網址、授權、使用檔案、修改說明。
  - 整合工作緒負責彙整到根目錄的 `LICENSES.md`；VFX／音效素材由整合工作緒直接記錄。
- 壓縮建議：
  - 不使用 `EXT_meshopt_compression`、Draco、KTX2 等需要 WebAssembly 解碼器的壓縮：網頁預覽的 Content-Security-Policy 禁止 WebAssembly（script-src 無 `wasm-unsafe-eval`）、`connect-src` 只允許 `'self'`、`worker-src 'none'`。GLB 內嵌貼圖需用 `TextureLoader`（`<img>` 載入 blob:），不可用 `ImageBitmapLoader`（`fetch(blob:)` 會被擋）。`test/game/previewCsp.test.ts` 鎖定這些規則。
  - 網頁預覽代理對同時進行中的請求設上限（≥ 12 回 429）。所有走網路的素材載入一律經 `src/assets/requestQueue.ts` 的 `assetRequestQueue`（同時最多 6 個、失敗退避重試 4 次），不要自行建立 `TextureLoader`／`FileLoader` 直接發請求。
  - 若使用 KTX2 或 Draco，解碼器檔案放在 `public/assets/decoders/`，由角色資產工作緒擁有，場地共用。
  - 嚴禁從 CDN 載入解碼器。

## 7. 測試約定

- Vitest 以 Node 環境執行 `test/**/*.test.ts`，不使用 DOM。`@types/node` 已安裝，可以用 `node:fs` 讀取 `public/assets/` 驗證 GLB 與預算。
- 各工作緒的測試只放在自己的 `test/<area>/` 目錄；核心的輸入與 AI 測試也放在 `test/core/`。
- `test/smoke.test.ts` 守護共用契約：
  - 12 職業、12 場地與 12 機制同索引一對一，主場互相對應；
  - 96 招完整，新增 64 招與 `docs/expansion-12-spec.md` §0、§2.1 逐欄一致；
  - 身高與掛載點、光源上限；
  - 競技場幾何、鍵位不重疊、座標輔助函式；
  - 契約檔不得在執行期依賴 `three`；
  - 不匯入任何暫時 fallback 檔。
- 測試不得連網，也不得依賴執行時間或亂數；需要亂數時固定 seed。

## 8. 契約與共用設定的變更流程

1. 修改 `src/types/` 或 `src/data/`：傳訊給「專案建置與共用架構契約」工作緒，附上提案（欄位、原因、受影響的工作緒）。
   - 優先採用**可加不可改**的方式：新增選用欄位或新增 union 成員。
   - 重新命名或移除屬於破壞性變更，需要事先通知所有受影響的工作緒。
2. 新增 npm 依賴：同樣向本工作緒提出。若本工作緒無法回應，請求方可以自行以**單一 commit、只動 `package.json` 和 `package-lock.json`** 的方式加入，並通知所有工作緒。`scripts` 區段仍由本工作緒維護。
3. 本工作緒套用變更後，會重跑 `npm run typecheck`、`npm test`、`npm run build`，再分享到專案資料夾並通知相關工作緒。

## 9. 已知風險與下游注意事項

- **鍵盤鬼鍵**：部分筆電鍵盤同時按 4 鍵以上會漏鍵。操作教學應建議雙人對戰時至少一方使用手把；UI 可以提供改鍵。
- **手把必殺鍵在 R3**：standard mapping 的 8 個主要按鍵都已用完。如果手感不佳，可以改用組合鍵，但需要擴充 `GamepadLayout`，屬於契約變更。
- **空中攻擊與投技**：`ActionState` 沒有空中專用狀態。核心可以用「`grounded = false` 加上攻擊狀態」表示空中攻擊；首版不含投技。
- **寫實比例 vs. 鏡頭淨空**：廚房與手術室的頂棚和吊掛物需要拉高到 9m 以上，或在鏡頭環帶外改用暗部、虛空處理。
- **同角色雙實例**：角色載入必須支援同一 GLB 建立兩個獨立實例（例如 `SkeletonUtils.clone`），以及 alternate 材質。
- **12-expansion 暫借期**：新增 ID 在下游替換前會借用首版的幀數據、外殼、建構器（對外 ID 不變）。因此：
  - 選到新職業或新場地時畫面是首版外觀，屬預期；
  - 下游各自的測試若逐一走訪 `FIGHTER_IDS`／`STAGE_IDS`，在替換完成前可能出現與暫借相關的失敗，由該目錄擁有者負責轉綠。
- **12 項 UI**：選角列、選場地網格與出招表的 12 項版面由「12 職業場地 VFX、音效與選單 UI 整合升級」負責；契約工作緒只補 `STATUS_META` 的最小顯示條目。
- **LAN PvP 跨引擎浮點差異**：V8（fdlibm）與 JavaScriptCore（系統 libm）的 `Math.sin/cos/atan2` 可能存在最末位誤差；`hashMatchState` 量化（×4096）可避免末位誤差誤報，但長時間對戰仍可能累積成真實分歧並以 `desync` 結束對局。桌機 Chrome ↔ iPhone 實機表現需由 E2E 與實機測試持續觀察。
- **LAN PvP mDNS 候選與區網環境**：瀏覽器預設以 `*.local` mDNS 隱藏內網 IP；若區網路由器封鎖 multicast，雙方皆無法解析 mDNS 時將無法連線。已授權相機的頁面（掃碼方）於 Chromium 會改提供真實區域 IP 候選，可提高直連成功率。
- **LAN PvP 手動信令時效**：加入方（guest）產生 Answer 後，房主（host）應盡快套用；若拖延過久（約 30 秒以上），ICE／DTLS 可能逾時，大廳 UI 需提供「重新產生連線碼」操作。
- **LAN PvP 預覽 CSP 與雙頁 E2E**：CSP `connect-src` 不限制 WebRTC ICE／DataChannel，預覽 CSP 不受影響；同機雙頁自動化 E2E 若因 mDNS 隱藏影響本機對連，需由 E2E 工作緒評估是否啟用對應 Chromium 旗標。
