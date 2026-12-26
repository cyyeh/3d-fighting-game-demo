# 整合層實作計畫（3D 渲染整合、鏡頭特效與 UI）

型別契約：`src/game/contracts.ts`（唯一基準；要改請先在聊天室提出，由整合架構師修改）。
上游只讀、不改：`src/core|input|ai`、`src/assets/characters`、`src/stages`、`src/types`、`src/data`。

## 1. 分工與交付物

| 擁有者 | 路徑 | 必須匯出（皆以 `satisfies` / 型別標註對齊 contracts.ts） |
| --- | --- | --- |
| 渲染特效工程師 | `src/render/` | `index.ts`：`createGameRenderer: CreateGameRenderer`、`createBattleView: CreateBattleView`、`createShowroomView: CreateShowroomView` |
| 渲染特效工程師 | `src/vfx/` | `index.ts`：`createVfxSystem: CreateVfxSystem`（由 BattleView 內部建立） |
| 渲染特效工程師 | `src/audio/` | `index.ts`：`createAudioSystem: CreateAudioSystem` |
| 介面流程工程師 | `src/ui/`、`src/styles/` | `index.ts`：`createGameUi: CreateGameUi`；CSS 由 `src/ui/index.ts` 自行 `import '../styles/xxx.css'` |
| 整合架構師 | `src/game/`、`src/main.ts`、`index.html`、`LICENSES.md` | 主迴圈、流程狀態機、BattleSession 生命週期、輸入合併、暫停偵測、設定存取 |

測試放 `test/render/`、`test/vfx/`、`test/audio/`、`test/ui/`、`test/game/`（Vitest 為 Node 環境、無 DOM / WebGL：只測純邏輯，例如鏡頭取景數學、物件池、事件→音色對照、HUD 數值換算）。
不新增 npm 依賴；`three/examples/jsm/*` 可用。素材網址一律 `import.meta.env.BASE_URL + 'assets/…'`。

## 2. 全域規則

- 單一 `WebGLRenderer`／canvas（`#app` 底層，全螢幕）；UI 是疊在上方的 DOM（`#ui-root`），非互動區域 `pointer-events: none`。
- 不新增即時光源（場地已用滿 4 盞）：VFX 用 additive／emissive 材質、Sprite、InstancedMesh、Points；所有幾何與材質預先建好放池中，戰鬥中不得 `new` 材質或幾何。
- 不血腥：火花、塵煙、水霧、電弧、衝擊波，不做血液與斷肢。
- 每個 `dispose()` 可重複呼叫；釋放自己建的 geometry / material / texture / render target / AudioNode / DOM listener。
- 鍵盤：戰鬥畫面（含暫停中）`Escape` 一律由 game 處理，UI 不得攔截；UI 在 battle 畫面不得監聽戰鬥鍵位。選單畫面 UI 可自行處理鍵盤／滑鼠導覽。

## 3. 每個渲染幀（game 主迴圈，整合架構師實作）

1. `dt = min(真實秒數, 0.1)`；暫停時不推進模擬。
2. 記錄雙方 `prevPoses` → `accumulator += dt × state.timeScale`；每滿 1/60 秒：P1/P2 `poll(tick)` 或 `ai.decide(state, slot, view.inputYaw)` → `sim.step({ tick, players, viewYaw: view.inputYaw })`，收集事件（單幀最多 5 step 防螺旋）。
3. 事件 → `audio.handleEvents`、`ui.announce`（round_start / round_fight / ko / time_up / round_end / match_end）、統計（連段、傷害）；`slow_motion` → `audio.setTimeScale`。
4. `view.update(BattleFrame)` → `view.render()` → `ui.updateHud(HudModel)`。
5. `phase === 'match_end'` 停留約 2 秒後切到 result 畫面。

### BattleView.update 內部建議順序（渲染特效工程師）

1. 事件分派：鏡頭（`feedback.shake` 震動、`guard_break` 拉近、`ultimate_start` 演出 `cinematicFrames`、`ko` 慢動作特寫）、VFX、`rig.pulseReaction('hit'|'guard', strength)`、`stage.onCombatEvent`。
2. 姿態：`root.position ← lerp(prevPose, state.position, alpha)`，`rotation.y ← facingYaw`（最短角插值）；頓幀中受擊方（`hitstop.isDefender`）可微幅抖動。
3. `setVisualFlags`（**必須在 playState 之前**，腎上腺素加速時間軸在招式首幀鎖定）：
   - `superArmor` ← 狀態 `super_armor`；`burn` ← `burn_slow`；`paralysis` ← `paralysis`；`adrenaline` ← `adrenaline`
   - `invulnerable` ← `invulnerableFrames > 0`；`meterFull` ← `meter >= maxMeter`；`hitFlash` 由 hit 事件觸發後以 dt 衰減
   - `opacity`：自身位於對手 `smoke_screen` 內時可降到約 0.55
4. `rig.playState`：依 docs/architecture.md §5（循環動作 timestep、其他 normalized；`locomotion` 公式照抄；dtSeconds 傳 `frame.dt`，timestep 的 timeScale 用 `hitstop > 0 ? 0 : state.timeScale`，避免與 scaledDt 重複縮放）。
5. `scene.updateMatrixWorld()` 後才讀 `getSocketWorldPosition` / `getPropAnchorWorldPosition`（VFX 錨點）。
6. `stage.update(scaledDt)`、`vfx.update(ctx, scaledDt)`、遮擋淡出（`userData.cameraOccluder` 扇區 opacity → 0.15、depthWrite=false，離開時還原）、鏡頭更新。

## 4. 單一動態鎖定鏡頭（`src/render/camera.ts`）

- 不做分割畫面。目標點 = 雙方中點（略偏高 ~1.1m）；鏡頭置於雙方連線的垂直方向一側，以遲滯選邊（不因交錯而翻面），角色靠邊時選朝場地中心那側。
- 距離與仰角隨雙方距離平滑插值（近：約 5–6m、仰角低；遠：拉遠、仰角升高），保證雙方與 1 個身位邊距都在 FOV 內；鏡頭位置夾在 `CAMERA_CLEARANCE`（水平 ≤ 20m、高度 1–8m）。
- `inputYaw` 每幀 = `yawFromDirection(水平前方)`；演出（必殺、KO）期間凍結。濃煙區（`zones.kind === 'smoke_screen'`）可稍微拉近／降低對比。
- 震動：依 `CameraShakeHint`（振幅、durationFrames）以衰減噪聲疊加，不改變 `inputYaw`。KO：`timeScale` 0.3 期間推近敗方特寫，之後拉回。

## 5. VFX 與音效清單

- 共通：命中火花（light/heavy/ultimate 三級）、塵煙（land hard、knockdown、boundary_impact）、衝刺殘影（dash）、格擋波紋（guard）、破防碎裂波紋（guard_break）、霸體吸收金光（super_armor_absorb）、起身保護。
- 主廚：熱油油池（hot_oil 區）＋油花投射物＋灶火烈焰；必殺烈火連斬火焰拖尾。消防員：高壓水柱（water_jet）、水龍（water_dragon）、濃煙幕（smoke_screen）。醫師：AED 電弧（aed_paddles tip）、腎上腺素光暈、麻痺電流。工人：重鎚衝擊波、電鑽火花（impact_drill tip）、爆破墜擊衝擊環。4 招必殺額外高張力演出。
- 音效：打擊三級、格擋、破防、揮空、跳躍落地、衝刺、各職業技能（油爆、水柱、電擊、電鑽）、必殺、KO、回合／FIGHT／時間到提示、UI（hover / confirm / back / pause / resume / error）。全部 Web Audio 程序化合成（若用 CC0 音檔須放 `public/assets/audio/` 並在 `src/audio/LICENSES.md` 列來源、作者、授權、檔案）。

## 6. UI 畫面（介面流程工程師）

- title：開始、操作教學、設定（主音量、靜音、畫質、手把指派）。
- mode_select：PvE（基礎／進階 AI）、Local PvP。
- character_select：4 職業卡（`ROSTER`：名稱、稱號、定位、`stats`、機制說明）、招式表（8 招：`moves[slot]` 名稱、指令、說明；可讀 `getMoveFrameData` 顯示發生幀）、必殺技說明。中央留透明區給 3D 展示台，游標移動時送 `preview_fighters`；點招式時送 pose = 該招 slot。PvE：先選自己、再選 CPU 對手（可隨機）；PvP：雙方同時選（P1：WASD + F 確認 / G 取消；P2：方向鍵 + K 確認 / L 取消；滑鼠亦可）。
- stage_select：4 張場地（`STAGES`：名稱、描述、主場職業、`palette` 漸層卡）。
- loading：進度條。
- battle HUD：雙方血條（含延遲扣血條）、氣條（滿氣提示）、防禦耐久、職業機制量表（`mechanic`）、狀態圖示（灼傷緩速、麻痺、腎上腺素、霸體）、BO3 勝場燈、倒數計時（`roundTimerFrames / 60`）、連段計數（`combo.hits ≥ 2`）、手把連線提示、宣告大字。
- 暫停選單：繼續、操作教學／出招表（單鍵盤雙人分區鍵位＋手把配置，讀 `DEFAULT_KEYBOARD_LAYOUTS`、`DEFAULT_GAMEPAD_LAYOUT`）、設定、再戰、重新選角、返回標題。
- result：勝敗、每回合結果、最大連段、總傷害；再戰一場／重新選角／換場地／返回標題。
- 響應式桌機排版（1280×720 為基準，至少 1024 寬可用；窄螢幕僅需不破版，不做虛擬搖桿）。

## 7. 資源生命週期（整合架構師）

- `BattleSession` 擁有：AbortController、stage、rigs×2、BattleView、輸入 provider×2、AI、simulation。
- 再戰：`sim.reset(新 seed)`、`ai.reset`、`view.resetRound`，不重新載入。
- 換角／換場地／回標題：`abort → view.dispose → rigs.dispose → stage.dispose → providers.dispose`。ShowroomView 只在選角／選場地期間存在，進入 loading 或回標題時 dispose。
- AudioSystem、GameRenderer、GameUi 全程各一個，只在頁面卸載時 dispose。
