# 新增 8 職業角色資產實作規範（12-expansion，整合審查者定案）

依據：`docs/expansion-12-spec.md`（§0 名單與骨架、§2.1／§2.2 時間軸、§2.3 武器與位移、§6.1 外觀）、`src/data/roster.ts` 的 `visual`、本目錄 `PIPELINE.md`。
寫入範圍：`src/assets/characters/`、`public/assets/characters/`、`licenses/characters.md`、`test/assets/`。不 import `src/core/`、`src/stages/`、`src/game/`；不改 `src/types/`、`src/data/`。

| 批次 | 職業（骨架，站高） |
| --- | --- |
| A（資產動畫工程師A） | `police`（male 1.80）、`mechanic`（female 1.70）、`electrician`（male 1.78）、`courier`（female 1.68） |
| B（資產動畫工程師B） | `boxer`（male 1.79）、`barista`（female 1.69）、`lumberjack`（male 1.82）、`scientist`（female 1.71） |

## 1. 檔案與命名慣例（每職業 3 檔 + 登錄）

| 檔案 | 必要匯出 | 參考範本 |
| --- | --- | --- |
| `outfits/<id>.ts` | `<ID>_OUTFIT: OutfitSpec`、`build<Pascal>Shell(body, classification, palette, textures, quality): BuiltShellResult \| null` | `outfits/worker.ts`、`firefighter.ts` |
| `props/<id>Props.ts` | `build<Pascal><Part>Geometry(palette?)`（每件道具一個）、`<ID>_PROP_KIT: FighterPropKit`、`<ID>_PLACEMENTS: readonly PropPlacement[]` | `props/firefighterProps.ts` + `manifest.ts` 的 `FIREFIGHTER_PLACEMENTS` |
| `clips/<id>.ts` | `<ID>_STYLE: FighterStyle`、`<id>Clips(): ClipSpec[]` | `clips/worker.ts`、`chef.ts` |

- `<ID>` 為大寫底線（`POLICE`），`<Pascal>` 為帕斯卡（`Police`、`Lumberjack`）。
- 片段名稱：`kf:<id>/idle`（loop，建議 96 幀）、`kf:<id>/light_1`…`kf:<id>/ultimate`（8 招，`frames = MOVE_TIMINGS.<id>.<slot>.total`）、`kf:<id>/victory`（固定 90 幀）。guard／guard_break／wakeup／defeat／dash／jump 由 `clips/index.ts` 以 `<ID>_STYLE` 自動產生，不必自寫。
- 外殼層 id：`<id>_<部位>`（例：`police_tac_vest`）；道具 id 一律用 roster `visual.props[].id`（mesh 名稱自動為 `Prop_<propId>`）。
- 時間軸只讀 `clips/timings.ts` 的 `MOVE_TIMINGS.<id>`（已抄錄 §2.2，`test/assets/timings.test.ts` 鎖定）；片段內一律以 `m.hits[i]`、`m.total`、`m.jumpTo`、`m.whiffJumpTo` 取幀，禁止寫死數字。

## 2. UBC 語意骨骼（`types.ts` 的 `SEMANTIC_BONES`，`rigBones.ts` 的 `UBC_BONE_MAP`）

片段與外殼只能用這 23 個語意骨骼（UBC/UAL 共用 65 骨，手指由 `gripR`／`gripL` 自動驅動）：

`root`、`pelvis`、`spine_01`、`spine_02`、`spine_03`、`neck`（→`neck_01`）、`head`（→`Head`）、`clavicle_l/r`、`upperarm_l/r`、`lowerarm_l/r`、`hand_l/r`、`thigh_l/r`、`calf_l/r`、`foot_l/r`、`ball_l/r`。

- 座標：角色面向 +Z、+Y 向上、腳底 y≈0；**解剖學右側在 −X**（右手道具姿勢 `armR.hand.x < 0`）。
- 姿勢 DSL（`clips/common.ts` + `poseSolver.ts`）：`hips`（只有垂直下蹲）、`hipsRot`、`spine`、`look`、`armR/armL{hand, elbow, aim, face, shrug, reach}`、`legR/legL{foot, knee, yaw, pitch}`、`gripR/gripL`；輔助 `pose`、`at`、`both`／`twoHand`（雙手持柄）、`spin`（迴旋）、`breathe`、`shake`、`xz`、`yz`。
- **根位移一律 in-place**：PoseSpec 沒有水平位移欄位，不得自行加 `root`／`pelvis` 的 position 軌；`dash_in` 招式的前進由核心移動角色，片段只做弓步、前傾與出手（§2.3「位移」欄只作為姿勢節奏參考）。
- 骨骼縮放（`OutfitSpec.boneScale`）只用於體格（例：lumberjack／police 的 `clavicle_l/r`、`spine_03` 1.04–1.08）；不得縮放 `root`、`pelvis`、`hand_*`、`foot_*`。

## 3. 道具座標與掛載規範

- 幾何原點 = 握持點（帽盔類 = 頭頂基準點），**+Y = 沿柄指向作用端**，**+Z = 打擊面／刃口／噴口／盾面朝向**，單位公尺。
- `hand_r`／`hand_l` socket 已旋轉成「道具 +Y = 拇指方向、+Z = 指節外側」；`held` 微調保持 `[0,0,0]` 為原則，必要時 ≤ 3cm、≤ 0.3rad。
- 每件 ≤ 3,000 三角面（`measureFighterProps` 驗證），以 `mergeColoredParts` 合併成單一幾何（vertex color 著色），每件 1 draw call。
- 每角色道具共用 2 個材質：`metal`（brushed_metal）與 `composite`（`<ID>_PROP_KIT.compositeTexture`，限 `cotton_fabric`／`heavy_canvas`／`rubber_plastic`，不得用 `leather`——避免 medium/high 多抓一組 normal）。不得新增透明、emissive 或第三個材質：透明面罩／盾以淺色低飽和 vertex color 表現，指示燈以高亮 vertex color 表現。
- `tip`（`PropPlacement.tip`）= 作用端在道具本地座標的位置，供整合層 `getPropAnchorWorldPosition(propId, 'tip')` 定位 VFX：棍尖、扳手頭、鉤頭電極、鍊條末端、拳套指節面、粉杯口、壺嘴、斧刃中心、鏈鋸導板尖、噴嘴口、瓶口；飾件（頭盔、背包）取其最具代表性的發光／出氣點。
- `stowedSocket` 存在時 `stowed` 必填（收在胯側或背後，不穿入身體）；`activeIn` 期間 rig 自動改掛 `socket`。`pairedSocket`／`hidesProps` 只在真有雙手對稱件時使用。
- 無過度血腥：無血跡、斷肢、刃上紅色；鏈鋸與斧刃用金屬灰、鏈條不做血污。不使用槍械造型（`air_impact_gun` 為氣動扳手、`arc_emitter` 為絕緣拉弧器）。

### 3.1 各職業道具（roster 原值，掛載點不得改）

| 職業 | propId → socket（stowed，activeIn） | 備註 |
| --- | --- | --- |
| police | `baton` hand_r；`riot_shield` hand_l；`flash_grenade` hand_l（hips，skill_2）；`riot_helmet` head | 盾 +Z = 盾面朝前；skill_2 期間盾與彈同在左手 → 彈出現時可 `hidesProps: ['riot_shield']` 或姿勢上讓開，二擇一並寫註解 |
| mechanic | `torque_wrench` hand_r；`air_impact_gun` hand_l（hips，skill_1／ultimate）；`floor_jack` hand_l（back，skill_3）；`mechanic_goggles` head | 兩件左手道具 activeIn 不重疊 |
| electrician | `hot_stick` hand_r（1.65m 長桿，雙手持握姿勢）；`arc_emitter` hand_l；`capacitor_pack` back；`arc_visor_helmet` head | 長桿 tip = 鉤頭；雙手持時左手用 `both()` |
| courier | `chain_lock` hand_r；`insulated_box` hand_l（back，skill_2／ultimate）；`scooter_helmet` head | light_1／heavy／skill_3 為徒手／腿技 |
| boxer | `boxing_glove_r` hand_r；`boxing_glove_l` hand_l；`champion_waistband` hips | 兩隻拳套是兩件獨立道具（非 paired），可共用同一建構函式鏡像 X；`gripR/gripL` ≈ 1 |
| barista | `portafilter` hand_r；`steam_pitcher` hand_l；`steam_boiler_pack` back | 壺嘴 tip 供蒸氣 VFX |
| lumberjack | `double_axe` hand_r（雙手持握）；`chainsaw` hand_l（back，skill_1／ultimate）；`earmuff_beanie` head | 鏈鋸期間斧頭仍在右手（或 `hidesProps: ['double_axe']`，二擇一） |
| scientist | `cryo_sprayer` hand_r；`ln2_flask` hand_l（hips，skill_1）；`cryo_tank` back；`lab_goggles` head | 液氮白霧由 VFX 處理，道具只做噴嘴 tip |

## 4. 配色（`materials/palettes.ts` 的 `EXPANSION_EXTRA_TINTS`）

- 主／副／點綴色一律取 roster `palette`／`alternatePalette`（不在此重寫）；此表只補 `skinTint`、`hairTint`、`shoeTint`、`gloveTint`、`meterGlow`。
- `meterGlow` 兩版不同且與該版 `primary` 可分辨；`gloveTint` 對無手套職業 = `skinTint`；alternate 只換色票，不載入新貼圖。
- 膚色在合理人類範圍內變化，各職業間有差異。

## 5. 效能預算（`CHARACTER_PERF_BUDGET`，每角色）

基礎人形固定 3 mesh／3 材質（Body、Eyes、Eyebrows），外殼 1 mesh／1 材質，道具 2 材質：

| 項目 | 上限 | 計算 |
| --- | --- | --- |
| 材質 | 6 | 3 + 1 + 2 = **6（已滿，不得再加）** |
| draw call | 8 | 4 + 同時可見道具 mesh 數（含 paired）→ **同時可見道具 ≤ 4** |
| 三角面 | 40,000 | male 本體 ≈ 14.3k、female ≈ 15.1k + 外殼 + 道具 |
| 骨骼 | 100 | 65 |
| 貼圖 | 2048 | 全部 1K |
| 檔案 | 12 MB | 基礎 GLB + ual_core.glb + 實際取用貼圖（約 3–4.2 MB） |

`measured` 以 `test/assets/helpers/measure.ts` 實測並由 `measured.test.ts` 鎖定（見 §6）。

## 6. 登錄表（12-expansion 已整合完成，暫借 fallback 已刪除）

新增職業時，以下 6 處都要加該職業的條目（全部是 `Record<FighterId, …>`，漏一處 typecheck 即失敗）：

1. `outfits/index.ts`：`OUTFIT_SPECS`、`SHELL_BUILDERS`。
2. `props/index.ts`：`PROP_KITS`。
3. `manifest.ts`：`EXPANSION_ENTRY_INPUTS`（`placements`、`variantLabels`、`measured`、`licenseRefs`）。
4. `materials/palettes.ts`：`EXPANSION_EXTRA_TINTS`。
5. `clips/index.ts`：`FIGHTER_STYLES`、`FIGHTER_CLIPS`。
6. `loader.ts`：`NORMAL_MAP_TEXTURE_SETS`（與實際材質一致，`textureLibrary.test.ts` 反查）。

`measured` 不手填：以 `test/assets/helpers/measure.ts` 實測（high 畫質、走訪 20 個 ActionState 的最大同時可見 draw call／三角面），`measured.test.ts` 逐欄比對。

## 7. 每位職業的完成定義（交回前自測）

- `npm run typecheck` exit 0；`npx vitest run test/smoke.test.ts test/assets` 全綠。
- 測試會檢查的動作品質：
  - 每招起手到第一命中幀間，`hand_r`、`hand_l` 或 `spine_03` 旋轉 > 8°（含 4 幀起步的閃步類與 buff 類）。
  - `light_1`、`heavy` 命中幀：手腳前伸 > 12cm 或任一道具 tip z > 0.9m。
  - 全部片段 in-place、四元數單位長、軌道只指向真實骨骼。
- 外觀自查：剪影符合 roster `silhouette`；外殼不穿模（`inflateMeters` 0.008–0.03）；反光條以 `StripeBand` 或外殼 `colorAt` 表現。
- 交回訊息請附：每件道具三角面數、`tip` 座標與指向說明、`compositeTexture` 與外殼貼圖組、是否使用 `hidesProps`／`pairedSocket`。

## 8. 下游錨點表（12 職業 propId／tip，整合層 `getPropAnchorWorldPosition(propId, 'tip')`）

tip 為道具本地座標（公尺）；道具原點 = 握點（`anchor: 'grip'`）。`socket → 收納` 的道具只在 roster `activeIn` 動作期間位於手上；徒手／腿技招式請用 socket：courier light_1 左刺拳 → `getSocketWorldPosition('hand_l')`、heavy／skill_3 右腿 → `getSocketWorldPosition('foot_r')`。

| 職業 | propId | weaponId | socket | tip | 作用端 |
| --- | --- | --- | --- | --- | --- |
| chef | `spatula` | `spatula` | hand_r | `[0, 0.43, 0.015]` | 鏟頭前緣 |
| chef | `wok` | `wok` | hand_l | `[0, 0.36, 0.08]` | 鍋心（熱油潑灑） |
| chef | `chef_hat` | — | head | `[0, 0.3, 0]` | 帽頂 |
| firefighter | `fire_axe` | `fire_axe` | hand_r | `[0, 0.78, 0.14]` | 斧刃 |
| firefighter | `water_nozzle` | `water_nozzle` | hand_l → 收納 hips | `[0, 0.075, 0.27]` | 瞄子噴口（水柱 +Z） |
| firefighter | `water_tank` | — | back | `[0, 0.25, -0.07]` | 水箱頂閥 |
| firefighter | `helmet` | — | head | `[0, 0.14, 0.12]` | 面罩前緣 |
| surgeon | `scalpel` | `scalpel` | hand_r | `[0, 0.16, 0.004]` | 刀尖 |
| surgeon | `aed_paddles` | `aed_paddles` | hand_l → 收納 hips | `[0, 0, 0.092]` | 電擊板面（雙手，paired hand_r） |
| surgeon | `adrenaline_pen` | — | hand_l → 收納 chest | `[0, 0.105, 0]` | 針端 |
| surgeon | `stethoscope` | — | chest | `[-0.07, -0.11, 0.03]` | 聽頭 |
| worker | `sledgehammer` | `sledgehammer` | hand_r | `[0, 0.85, 0.1]` | 錘面 |
| worker | `impact_drill` | `impact_drill` | hand_l → 收納 hips | `[0, 0.088, 0.34]` | 鑽頭尖（+Z） |
| worker | `hard_hat` | — | head | `[0, 0.07, 0.145]` | 頭燈 |
| police | `baton` | `baton` | hand_r | `[0, 0.53, 0.012]` | 棍尖打擊肋 |
| police | `riot_shield` | `riot_shield` | hand_l | `[0, 0.02, 0.09]` | 盾面中央凸點（+Z） |
| police | `flash_grenade` | `flash_grenade` | hand_l → 收納 hips | `[0, 0.07, 0]` | 引信頂 |
| police | `riot_helmet` | — | head | `[0, 0.055, 0.118]` | 眉燈 |
| mechanic | `torque_wrench` | `torque_wrench` | hand_r | `[0, 0.74, 0.016]` | 開口扳頭 |
| mechanic | `air_impact_gun` | `air_impact_gun` | hand_l → 收納 hips | `[0, 0.05, 0.11]` | 套筒砧（+Z） |
| mechanic | `floor_jack` | `floor_jack` | hand_l → 收納 back | `[0, 0.36, 0.02]` | 舉升鞍座 |
| mechanic | `mechanic_goggles` | — | head | `[0, 0.058, 0.114]` | 鏡片中心 |
| electrician | `hot_stick` | `hot_stick` | hand_r | `[0, 1.52, 0.04]` | 銅鉤尖 |
| electrician | `arc_emitter` | `arc_emitter` | hand_l | `[0, 0.05, 0.19]` | 雙電極尖（+Z） |
| electrician | `capacitor_pack` | — | back | `[0, 0.1, -0.168]` | 背後指示燈條 |
| electrician | `arc_visor_helmet` | — | head | `[0, -0.04, 0.128]` | 面罩板 |
| courier | `chain_lock` | `chain_lock` | hand_r | `[0, 0.99, 0]` | 最末鍊環 |
| courier | `insulated_box` | `insulated_box` | hand_l → 收納 back | `[0, 0.4, 0.02]` | 箱蓋面 |
| courier | `scooter_helmet` | — | head | `[0, -0.01, 0.126]` | 護鏡 |
| boxer | `boxing_glove_r` | `boxing_gloves` | hand_r | `[0, 0.015, 0.132]` | 右拳套指節面（+Z） |
| boxer | `boxing_glove_l` | `boxing_gloves` | hand_l | `[0, 0.015, 0.132]` | 左拳套指節面（+Z） |
| boxer | `champion_waistband` | — | hips | `[0, 0.072, 0.162]` | 腰封主牌 |
| barista | `portafilter` | `portafilter` | hand_r | `[0, 0.175, 0.036]` | 粉杯口 |
| barista | `steam_pitcher` | `steam_pitcher` | hand_l | `[0, 0.095, 0.162]` | 壺嘴蒸氣噴嘴（+Z） |
| barista | `steam_boiler_pack` | — | back | `[0, 0.255, -0.105]` | 鍋爐釋壓閥 |
| lumberjack | `double_axe` | `double_axe` | hand_r | `[0, 0.88, 0.142]` | 前刃中心 |
| lumberjack | `chainsaw` | `chainsaw` | hand_l → 收納 back | `[0, 0.045, 0.688]` | 導板尖（+Z） |
| lumberjack | `earmuff_beanie` | — | head | `[0, 0.125, 0.02]` | 帽頂 |
| scientist | `cryo_sprayer` | `cryo_sprayer` | hand_r | `[0, 0.552, 0.018]` | 噴嘴口 |
| scientist | `ln2_flask` | `ln2_flask` | hand_l → 收納 hips | `[0, 0.138, 0]` | 瓶口 |
| scientist | `cryo_tank` | — | back | `[0, 0.325, -0.11]` | 洩壓閥輪 |
| scientist | `lab_goggles` | — | head | `[0, -0.032, 0.116]` | 鏡片中心 |
