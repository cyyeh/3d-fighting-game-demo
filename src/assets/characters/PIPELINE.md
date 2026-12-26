# 角色資產與動畫管線規劃（架構師定案）

契約來源：`src/types/assets.ts`、`src/data/roster.ts`、`docs/architecture.md`。私有擴充型別：`src/assets/characters/types.ts`。
寫入範圍僅限 `public/assets/characters/`、`src/assets/characters/`、`licenses/characters.md`、`test/assets/`；不改 `src/types/`、`src/data/`、`package.json`、根目錄 `LICENSES.md`。

## 1. 檔案布局

```
public/assets/characters/
  base/ubc_male.glb, ubc_female.glb   # CC0 寫實人形（網格＋骨架＋皮膚貼圖），已裁剪
  anims/ual_core.glb                  # CC0 動畫庫（只留 clip，刪網格），與 base 同骨架
  textures/<setId>/<setId>_{basecolor,normal,orm}_1k.jpg   # CC0 PBR 布料/皮革/金屬/橡膠/塑膠
src/assets/characters/
  index.ts        # 對外 API：loadCharacterRig、CHARACTER_ASSETS、preloadCharacters、releaseCharacterCache
  manifest.ts     # Record<FighterId, CharacterManifestEntry>（契約欄位 + 骨骼對照、服裝、道具擺放）
  rigBones.ts     # BoneMap：語意骨骼 → GLB 實際骨骼名
  loader.ts       # GLTFLoader（CSP 相容：無 WASM 解碼器、內嵌貼圖走 TextureLoader）、ref-count 快取、SkeletonUtils.clone、AbortSignal
  rig.ts          # CharacterRigInstanceExt 實作（sockets、道具收放、playState、dispose）
  materials/      # bodyMaterial.ts（骨骼權重分區遮罩 + 條帶）、palettes.ts、rigFx.ts（視覺旗標 uniform）
  outfits/        # chef/firefighter/surgeon/worker.ts：OutfitSpec + 外殼件產生
  props/          # 程序化 PBR 道具幾何（原點=握點），每角色合併為 ≤ 2 draw call
  animation/      # stateMachine.ts、sync.ts（時間扭曲）、rootMotion.ts（剝根位移）、clipRegistry.ts
  clips/          # common.ts（語意骨骼姿勢 DSL）+ 四職業 keyframe clip
  pipeline/       # README.md（下載與裁剪指令）、*.mjs 腳本、.gitignore（忽略 raw/）
  dev/viewer.html # 僅 dev server 用的角色檢視頁（不進 build），供截圖驗證
licenses/characters.md
test/assets/      # helpers/glb.ts（自寫 GLB JSON 解析，不加依賴）+ 各 *.test.ts
```

## 2. 素材選型標準

1. 授權：只收 CC0-1.0（或本專案原創並以 CC0 釋出）。下載包內的 License 檔要保留並對照；禁止 Mixamo、Sketchfab 非 CC0、three.js 範例中的 Mixamo 衍生模型（Xbot／Soldier／Michelle）。
2. 首選來源：
   - 人形：Quaternius「Universal Base Characters」（CC0，寫實比例，男女同骨架）。
   - 動畫：同作者「Universal Animation Library」（CC0，與 UBC 同骨架，免重定向）。
   - 下載頁在 quaternius.com，經 itch.io 免費下載（Name your price 填 0）。
3. 備選：OpenGameArt／Poly Pizza 上標 CC0 的寫實人形，條件是骨骼 ≤ 100、單一骨架、權重 ≤ 4。若兩者都不可得，先回報架構師再決定，不得自行改用程序化人體。
4. PBR 貼圖：Poly Haven 或 ambientCG（CC0），用 1K JPG。baseColor 為 sRGB，normal 與 ORM 為線性。不用 KTX2，因此不需要 `decoders/`。
5. 品質分級：
   - low：關 normal map，陰影只留本體。
   - medium：預設。
   - high：皮膚改用 2K（若有）。
6. 預算以 `CHARACTER_PERF_BUDGET` 實測（每角色含共享檔，總和 ≤ 12 MB）：
   - 三角面 ≤ 40k，骨骼 ≤ 100，材質 ≤ 6，draw call ≤ 8。
   - 目標：本體 1–2 個 primitive、外殼 1 個、道具 ≤ 2 個。
7. 下載的原始檔放在 `src/assets/characters/pipeline/raw/`（已 gitignore，屬不可信資料，不在裡面執行任何東西）。需要 gltf-transform 時，用 `npm_config_cache=src/assets/characters/pipeline/raw/.npm npx --yes @gltf-transform/cli …` 一次性執行，不寫進 package.json。所有指令記在 `pipeline/README.md`。

## 3. 四職業造型（以 roster.visual 為準，alternate 只換 alternatePalette 色）

本體依骨骼權重分 5 區（skin、top、bottom、shoes、gloves），同一 draw call 混合 PBR。外殼件從身體頂點子集外推，蒙皮在同一骨架上。

| 角色 | 基礎（站高） | 分區材質 | 外殼件 | 道具（socket → stowed，activeIn） |
| --- | --- | --- | --- | --- |
| chef | male 1.74 | top 白棉雙排扣、bottom 黑褲、shoes 黑橡膠 | 黑及膝圍裙、紅領巾 | spatula hand_r；wok hand_l；chef_hat head |
| firefighter | male 1.80，外殼 +2cm 顯厚 | top/bottom 黃褐防火布，胸、袖、踝加螢光黃與銀色反光條帶；gloves、shoes 黑皮革 | 防火外套下擺 | fire_axe hand_r；water_nozzle hips → hand_l（skill_1、ultimate）；water_tank back；helmet head（附金色面罩） |
| surgeon | female 1.72（修長） | top/bottom 青綠刷手服；gloves 藍乳膠；shoes 白 | 手術帽、口罩 | scalpel hand_r；aed_paddles hips → hand_l，雙手版 pairedSocket hand_r，期間 hidesProps scalpel（skill_2、ultimate）；adrenaline_pen chest → hand_l（skill_3）；stethoscope chest |
| worker | male 1.82，clavicle、spine 骨骼放大 1.05–1.08 | bottom/top 深藍工裝；gloves 皮革；shoes 鋼頭靴 | 螢光橘反光背心（銀條帶）、工具腰帶 | sledgehammer hand_r（雙手持握姿勢）；impact_drill hips → hand_l（skill_2）；hard_hat head（頭燈 emissive） |

道具一律程序化建模，原點為握點，+Y 沿柄指向作用端，+Z 為打擊面。材質套用第 2 節的 CC0 貼圖組，三角面 ≤ 3k／件。不得有血腥表現。

## 4. 骨骼掛載點規格

`SocketBinding.boneName` 填 GLB 真實骨骼名，offset 以骨骼本地座標表示。test/assets 驗證：骨骼存在；bind pose 下 hand_r、foot_r 的 x < 0。

| socket | 語意骨骼 | 位置 |
| --- | --- | --- |
| hand_r / hand_l | hand_r / hand_l | 掌心握持中心（沿手指方向約 8cm） |
| head | head | 頭頂冠部（帽盔基準） |
| chest | spine_03 | 胸骨前緣（約 +12cm 前） |
| back | spine_03 | 兩肩胛之間（約 −15cm 後） |
| hips | pelvis | 骨盆中心（收納件另用 `PropPlacement.stowed` 偏移至右胯側） |
| foot_r / foot_l | foot_r / foot_l | 前掌著地點 |

## 5. 動畫與進度同步

- 20 個 ActionState 全部註冊到 clip。
  - 來源優先序：UAL 現成 clip（idle、move 四向、dash、jump、受擊、倒地、起身）＞ `clips/` 依語意骨骼自製的 keyframe clip。
  - 輕重連段、3 招職業技、ultimate、guard_break、victory、defeat 預期需要自製。
  - 自製 clip 名稱用 `kf:<fighterId>/<action>`；共用 clip 用 `ual:<原名>`。
- 根位移：載入時剝除 root 與 pelvis 的 X/Z 位置軌，pelvis 保留 Y。
- drive 模式：
  - normalized：`action.time = warp(progress) × duration`，`timeScale = 0`。頓幀時 progress 不變，動作自然凍結。
  - timestep：`mixer.update(dt × timeScale)`。
  - 兩種模式的淡入淡出都用真實 dt 推進。
- `actionInstance` 改變時從頭重播。同一動作重播時，用 A/B 兩份 clip 交叉淡入，避免硬切。
- 預設淡入時間：一般 0.12s、受擊類 0.05s，或使用 `fadeSeconds` 覆寫。
- move 與 dash 依 `locomotion` 混合四向權重，播放速度按 clip 基準速度比例調整。
- 同步：`SyncedRigPlayState.syncMarkers`（核心 startup/total）透過分段線性扭曲，讓 clip 的 `impactMarkers` 落在核心 active 幀。沒有提供時用線性對應。
  - 自製 clip 的 impactMarkers 要盡量貼近核心常見比例：輕攻約 0.30、重攻約 0.40。
- 道具收放：進出 activeIn 動作時，把道具節點重新掛到 socket 或 stowedSocket。
- 視覺旗標（rigFx）：
  - 所有 rig 材質共用 onBeforeCompile uniform，不新增 draw call。
  - hitFlash：白色 emissive 疊加。
  - 邊緣光單一通道，優先序：superArmor 金 ＞ paralysis 青閃 ＞ burn 橘閃 ＞ adrenaline 紅脈動 ＞ meterFull 主題色緩脈動。
  - worker 的 superArmor 另外提高 hard_hat 的高光。
  - invulnerable：opacity 以 15 Hz 在 0.35 與 1 之間閃爍。
  - opacity 小於 1 時切換為 transparent。
- dispose：
  - 釋放實例自有的 geometry、material、mixer，並對共享貼圖與 GLB 的 ref-count 減一。
  - 歸零時才真正 dispose。
  - dispose 後呼叫任何方法都要 throw。

## 6. 測試（test/assets/，Node，不連網）

| 檔案 | 驗證內容 |
| --- | --- |
| manifest | 4 位角色；身高與 roster 一致且在容差內；collisionRadius；8 個 socket；20 個 clip；loop 旗標與 `LOOPING_ACTION_STATES` 一致；道具 ID、socket、activeIn 與 roster 一致；兩個 variant |
| files | URL 一律相對、不以 `/` 開頭；檔案存在；`src/assets/characters` 與 GLB 的 JSON（images／buffers uri）不得出現 `http:`、`https:`、`//` |
| budget | 解析 GLB：三角面、骨骼、材質、primitive、`JOINTS_1` 不存在、貼圖尺寸（PNG／JPEG 標頭）、檔案大小；加上道具實測，與 `manifest.measured` 一致且不超過預算 |
| clips | keyframe 軌道目標骨骼存在於 GLB；沒有 root 或 pelvis 的 X/Z 位置軌；impactMarkers 遞增且落在 [0, 1] |
| licenses | `characters.md` 每個條目都有 7 個欄位；licenseRefs 都找得到條目；`public/assets/characters/` 下每個檔案都被某個條目列入 |
| rig | 用無貼圖 fixture 建立 rig：normalized 對應與時間扭曲、actionInstance 重播、socket 座標為有限值、dispose 後 throw |

## 7. 分工與交接

1. 資產與造型工程師
   - 工作：第 2、3、4 節，`pipeline/`、`base/`、`anims/`、`textures/`，以及 `manifest.ts`、`rigBones.ts`、`materials/`、`outfits/`、`props/`、`licenses/characters.md`。
   - 測試：manifest、files、budget、licenses。
   - 完成後交給骨骼動畫工程師，附上骨骼清單與 UAL clip 清單。
2. 骨骼動畫工程師
   - 工作：`loader.ts`、`rig.ts`、`animation/`、`clips/`、`materials/rigFx.ts`、`index.ts`、`dev/viewer`。
   - 測試：clips、rig。
   - 跑過 typecheck、test、build 後交給審查者。
3. 審查者：稽核座標慣例、動畫正確性、授權、無外部熱連，通過後回報架構師。
