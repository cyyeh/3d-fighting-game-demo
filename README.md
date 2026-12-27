# 職業競技場 3D 格鬥（3D Fighting Game Demo）

> **本專案全程透過 [Harness Relay](https://harnessrelay.app/) 專案功能製作。**
>
> Harness Relay 官方網站：<https://harnessrelay.app/>
>
> 從需求釐清、架構契約、核心戰鬥引擎、3D 角色與場地資產管線、渲染特效與 UI 整合、行動裝置觸控與渲染適配、自動化端對端驗收，到 GitHub 開源發布與 GitHub Pages 部署，全部在 Harness Relay 的同一個專案中完成。專案目標被拆成多個相依的工作緒，各由一組 AI 代理在獨立的 git worktree 中平行開發，完成後再把成果分享回同一個專案資料夾。

**線上遊玩（GitHub Pages）**：<https://cyyeh.github.io/3d-fighting-game-demo/>，用支援 WebGL 2 的桌機或行動裝置（手機／平板）瀏覽器開啟就能玩，不需安裝。  
**原始碼**：<https://github.com/cyyeh/3d-fighting-game-demo>

一款純前端瀏覽器原生 **3D 寫實職業競技場格鬥網頁遊戲**，採用 Three.js（WebGL 2）、TypeScript 與 Vite 開發，無須後端伺服器或外部 CDN，所有 3D 模型、骨骼動畫、PBR 貼圖、解碼器與合成音效皆完整離線打包，建置後可直接於網頁預覽開啟遊玩。

## 遊戲特色

- **全 3D 競技場與單一動態鎖定鏡頭**：半徑 12 m 圓形競技場支援 360° 自由移動與自動鎖定對手；採用單一動態鎖定鏡頭（不做分割畫面），隨雙方距離自動縮放取景、場邊平順繞行、遮擋結構自動淡出，並附必殺技與 K.O. 特寫演出。
- **紮實 60 Hz 格鬥系統與手感回饋**：決定性 60 Hz 核心戰鬥引擎，涵蓋輕重連段、衝刺閃避、跳躍、正面防禦與防禦耐久／破防、命中頓幀（Hitstop）、反擊加成、浮空與倒地起身無敵保護、彈牆邊界衝擊、物件池打擊粒子特效與 Web Audio 程序化合成音效（無過度血腥斷肢表現）。
- **完整三戰兩勝（BO3）對戰閉環**：標題與系統設定 → 模式選擇（PvE 基礎 AI／PvE 進階 AI／Local PvP）→ 4 職業 3D 展示台即時預覽與試演招式 → 4 張寫實主題場地選擇 → BO3 回合對戰、KO 慢動作（0.3×）結算 → 再戰一場／重新選角／更換場地／返回標題。
- **PvE AI 與 Local PvP 同機雙人**：支援基礎／進階 PvE AI（距離控管、格擋、閃避、職業技與資源意識），以及 Local PvP 單鍵盤雙人左右分區與瀏覽器標準 Gamepad API；主選單、選角與暫停選單皆可隨時檢視內建操作教學（涵蓋鍵盤、手把與行動觸控）與完整出招表。
- **行動裝置（手機／平板）多點觸控、防縮放與介面適配**：提供橫向多點觸控 360° 虛擬類比搖桿與 9 個戰鬥按鍵（獨立 `pointerId` 多指追蹤與中斷防卡鍵）、直向橫屏引導、`viewport-fit=cover` 安全區留白、防雙指捏合／雙擊縮放（`zoomGuard`＋`visualViewport` 同步與旋轉復原對齊）、超矮橫屏（`780×320`，模擬 iOS Chrome／Safari 網址列與工具列高度）緊湊版面與開局觸控安全構圖（右側對手不被 9 鍵遮擋）、行動版完整 3D 選角展示台、精簡實戰 HUD、行動預設低負載 3D 畫質（DPR 上限 `1.0`、陰影貼圖 `512`），以及 iOS Safari Web Audio 解鎖與 WebGL context 遺失／恢復後場地環境貼圖重建及舊世代 GL handle 防護。
- **跨模組行動與筆電效能最佳化**：場地遮擋物改採常態不透明＋按需透明與 shader 預熱（消除常駐 overdraw）及包圍球／包圍盒粗篩；移除每幀全場景 `updateMatrixWorld(true)`；行動 `low` 畫質封頂 DPR `1.0`、停載 normal 貼圖並精簡次要動態光與粒子；行動端停用疊在 WebGL 上方的 `backdrop-filter`；HUD／觸控 DOM 變更快取與角色動畫熱路徑零配置；Vite 拆出獨立 `three` chunk 改善快取與主套件載入。
- **完全離線與合法 CC0／開源授權**：所有 3D 人形 GLB 骨架、動畫庫與 1K PBR 貼圖皆採 CC0 1.0 並離線打包於 `public/assets/`，GLB 皆為未壓縮標準 glTF、執行期不需 WebAssembly 解碼器（相容網頁預覽的 Content-Security-Policy），詳見 [`LICENSES.md`](LICENSES.md)。

### 4 位職業角色與 4 張寫實主題場地

| 職業 | 定位 | 專屬機制與代表招式 | 對應寫實 3D 場地 |
| --- | --- | --- | --- |
| **中華主廚**（猛火鍋王） | 高速連段／進攻 | **火候**：鍋鏟與鐵鍋連段、「熱油潑灑」灼傷緩速區、「猛火翻炒」多段突進、「翻鍋衝天」對空、必殺「烈火爆炒連斬」 | **商用開放式廚房**（不鏽鋼灶台、猛火粒子、銅鍋反射與地鐵磚牆） |
| **消防員**（烈焰破門者） | 中遠控場／破防 | **水壓**：「高壓水柱」8 m 推擠壓制、「消防斧重劈」直接破防、「濃煙掩護」位移反擊、必殺「水龍破壁」 | **火場倉庫／消防演練場**（紅磚鋼架、旋轉警示燈、濃煙餘燼與積水反射） |
| **外科醫師**（零失誤執刀者） | 精準反制／干擾 | **AED 電量**：「精準突刺」快攻反擊、「AED 去顫電擊」麻痺硬直、「腎上腺素」攻速強化、必殺「緊急電擊・心律歸零」 | **現代急診／手術室**（無影燈陣列、環氧地坪、玻璃隔間與心電圖監視器） |
| **建築工人**（鋼骨巨匠） | 重裝霸體／爆發 | **安全帽耐久**：「打樁重砸」地面震波、「重鎚迴旋」360° 霸體揮擊、「衝擊電鑽」六段破防、「安全帽硬抗」霸體反打、必殺「爆破重錘墜擊」 | **高空鋼構工地**（工字鋼梁、鷹架安全網、塔吊吊鉤、焊接火花與城市夜景） |

## 環境需求與本機啟動

- **Node.js**：`>= 22.12.0`（搭配內建 npm）
- **瀏覽器**：支援 WebGL 2 與 ES2022 的桌機或行動裝置瀏覽器（Chrome／Edge／Firefox／Safari）

### 安裝依賴

> 若目前環境設有 `NODE_ENV=production`，請務必加上 `--include=dev` 以安裝 Vite、TypeScript、Vitest 與 Playwright。

```bash
npm ci --include=dev
```

### 開發模式

```bash
npm run dev
```

啟動後預設監聽 `http://localhost:5173`。

### 生產建置與本機網頁預覽

```bash
npm run build
npm run preview
```

- `npm run build` 會先執行嚴格 TypeScript 型別檢查（`tsc --noEmit -p tsconfig.json`），再以相對路徑 `base: './'` 輸出離線靜態產物至 `dist/`（含 `dist/LICENSES.md`）。
- `npm run preview` 會啟動靜態預覽伺服器（預設 `http://localhost:4173`）。

### 容器預覽（Docker）

根目錄附有 [`Dockerfile`](Dockerfile)，會自動建置 `dist/` 並於 `4173` 埠提供 `vite preview`：

```bash
docker build -t 3d-fighting-game-demo .
docker run --rm -p 4173:4173 3d-fighting-game-demo
```

### 線上部署（GitHub Pages）

目前的線上網址是 <https://cyyeh.github.io/3d-fighting-game-demo/>。推送到 `main` 時，[`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) 會自動建置並部署到 GitHub Pages（也可在 Actions 頁面手動觸發 `workflow_dispatch`）：

1. 以 Node.js 22 執行 `npm ci --include=dev`（即使環境設有 `NODE_ENV=production` 也會安裝 Vite 與 TypeScript）。
2. 依序執行 `npm run typecheck`、`npm test`、`npm run build`，任一步失敗就不部署。
3. 把 `dist/` 上傳為 Pages 產物並部署。

`vite.config.ts` 採相對路徑 `base: './'`，所以產物放在 `https://<帳號>.github.io/<儲存庫>/` 子路徑下不需另外設定。部署走 GitHub Actions 而不是「從分支部署」，因此不經過 Jekyll，`LICENSES.md` 會以原始 Markdown 發布。

Fork 後要自行部署：到儲存庫 **Settings → Pages**，把 **Source** 設為 **GitHub Actions**，再推送到 `main` 即可。

## 操作教學

本遊戲支援**桌機鍵盤**、**標準遊戲手把（Gamepad API）**與**行動裝置（手機／平板）多點觸控**。鍵盤按鍵以實體鍵位（`KeyboardEvent.code`）判定，不受輸入法或鍵盤語系影響；行動裝置偵測到觸控環境時，對戰中會自動啟用左側 360° 虛擬類比搖桿與右側 9 個戰鬥按鍵（桌機預設隱藏）。

### 行動裝置（手機／平板）遊玩與觸控操作

- **建議橫向握持**：手機與平板建議採**橫向雙手握持**遊玩單人對戰（PvE）。若要在觸控裝置進行同機雙人對戰（Local PvP），因不做單螢幕雙人分割虛擬搖桿，建議外接標準遊戲手把或鍵盤（觸控覆層操作 P1）。
- **直向橫屏引導**：於觸控裝置直向開啟時會顯示橫屏引導提示：
  - 在標題、模式、選角、選場地等選單畫面可點擊「**仍以直向繼續**」關閉提示繼續操作（選角 3D 展示台仍維持可見）。
  - 對戰中處於或轉為直向時，系統會**自動暫停並清空觸控輸入**以防卡鍵；旋轉回橫向後引導提示自動關閉，點擊「**繼續對戰**」即可接續戰鬥。
- **360° 虛擬類比搖桿與 9 個戰鬥按鍵**：

| 操作項目 | 觸控介面 | 畫面位置 | 說明 |
| --- | --- | --- | --- |
| **360° 移動**（依鏡頭方向） | `虛擬類比搖桿` | 左下角搖桿區 | 區內任意處按下即動態定錨，往各方向拖曳自由走位（含圓形死區） |
| **輕攻擊**（連按三段連擊） | `輕攻` | 右側下排・主攻 | 快速起手，連續點擊可打出三段輕連段 |
| **重攻擊** | `重攻` | 右側下排・主攻 | 高傷重擊與連段收尾，部分職業具破防特性 |
| **防禦**（按住） | `防禦` | 右側中排・身法 | 按住格擋正面攻擊（注意防禦耐久值） |
| **跳躍** | `跳躍` | 右側下排・身法 | 躍起閃避地面區域技與下段壓制 |
| **衝刺／閃避** | `閃避` | 右側中排・身法 | 搭配左搖桿方向進行 360° 突進或迴避 |
| **技能一** | `技 1` | 右側上排・職業技 | 施放該職業專屬技能一 |
| **技能二** | `技 2` | 右側上排・職業技 | 施放該職業專屬技能二 |
| **技能三** | `技 3` | 右側上排・職業技 | 施放該職業專屬技能三 |
| **必殺技**（氣量 100%） | `必殺` | 右側中排・終結 | 氣條達 100% 滿氣時按鍵發光，點擊發動必殺技 |
| **暫停／選單** | `暫停鈕` | 頂部中央計時下方 | 點擊暫停並開啟出招表、設定或重新選角（按住搖桿時另一指亦可直接點擊） |

- **多點觸控、防縮放與超矮橫屏適配**：每個觸控點皆以獨立 `pointerId` 追蹤，左手持續推動搖桿時右手可同時按住或連點多個戰鬥鍵；發生 `pointercancel`、`lostpointercapture`、視窗失焦（`blur`）、切頁、暫停、轉直向或 WebGL context 遺失時會立即清空輸入防止卡鍵。頁面套用 `viewport-fit=cover`、`env(safe-area-inset-*)` 安全區留白、防雙擊／捏合縮放（`minimum-scale=1, maximum-scale=1, user-scalable=no` 與 `zoomGuard` 攔截 `gesture*`／雙指觸控、放行單指捲動）及 `visualViewport`／旋轉復原同步；於 `780×320` 等超矮橫屏自動切換緊湊斷點（`max-height: 360px`），並啟用開局觸控安全構圖避免右側對手被 9 鍵遮擋。
- **系統設定觸控開關與行動預設畫質**：
  - 於標題畫面或暫停選單開啟「**系統設定**」，可調整「**行動觸控介面**」：
    - **自動**（預設）：自動偵測觸控裝置（手機／平板啟用，桌機隱藏）。
    - **開啟**：於對戰中一律顯示左側虛擬搖桿與右側 9 鍵。
    - **關閉**：隱藏觸控覆層，僅使用鍵盤或遊戲手把。
  - 行動裝置在未儲存自訂畫質前預設啟用「**低**」畫質（DPR 上限 `1.0`、陰影貼圖 `512`、關閉 MSAA、不下載 normal 貼圖並停用行動端 `backdrop-filter`），並可隨時於「系統設定」調整（下一場戰鬥載入時生效）。
  - 內建「**操作教學與出招表**」亦新增「**行動觸控操作**」分頁可隨時查閱。

### 鍵盤與手把按鍵對照表

| 指令動作 | 單人鍵盤（PvE） | 雙人鍵盤 P1（左區） | 雙人鍵盤 P2（右區） | 手把（W3C Standard） |
| --- | --- | --- | --- | --- |
| **360° 移動**（依鏡頭方向） | `W` `A` `S` `D` | `W` `A` `S` `D` | `↑` `←` `↓` `→` | 左搖桿／十字鍵 |
| **輕攻擊**（連按三段連擊） | `J` | `F` | `K` | `X` / `□` |
| **重攻擊** | `K` | `G` | `L` | `Y` / `△` |
| **防禦**（按住） | `L` | `H` | `;` | `RB` / `R1` |
| **跳躍** | `空白鍵` | `空白鍵` | `/` | `A` / `✕` |
| **衝刺／閃避** | `左 Shift` | `左 Shift` | `.` | `B` / `○` |
| **技能一** | `U` | `R` | `I` | `LB` / `L1` |
| **技能二** | `I` | `T` | `O` | `LT` / `L2` |
| **技能三** | `O` | `Y` | `P` | `RT` / `R2` |
| **必殺技**（氣量 100%） | `;` | `B` | `,` | `R3`（按下右搖桿） |
| **暫停／恢復** | `Esc` | `Esc` | `Esc` | `Start` |

### 雙人操作與手把說明

- **單鍵盤雙人分區**：P1 左區與 P2 右區之間保留 `U / J / M` 欄位緩衝、完全不重疊，無數字鍵盤的筆電也能直接遊玩。若部分筆電鍵盤同時按下多鍵出現鬼鍵，建議 Local PvP 時至少一方使用標準手把。
- **瀏覽器 Gamepad API**：支援符合 W3C `standard` mapping 的有線／藍牙手把（插入後按任意鍵即可自動識別，支援熱插拔）。
  - **PvE 模式**：P1 可同時使用單人鍵盤與手把。
  - **Local PvP 模式**：可在標題畫面或暫停選單的「**系統設定**」切換手把指派順序（「第 1 支手把 → P1」或「第 1 支手把 → P2」）。
- **內建出招表與系統設定**：標題畫面、選角畫面與戰鬥中按 `Esc`（手把 `Start` 或行動端點擊頂部「暫停」鈕）開啟的暫停選單，皆可隨時查閱鍵盤／手把與行動觸控配置、4 位角色完整 8 招說明與幀數據，以及調整主音量／靜音、3D 畫質等級（低／中／高）與「行動觸控介面」（自動／開啟／關閉）。

## 自動化測試與驗收指令

所有指令皆對齊 [`package.json`](package.json)：

| 指令 | 說明 |
| --- | --- |
| `npm run typecheck` | 執行 TypeScript 嚴格型別檢查（`tsc --noEmit -p tsconfig.json`） |
| `npm test` | 執行全套 Vitest 單元與回歸測試（`vitest run`，涵蓋契約、核心戰鬥、AI、輸入、角色資產、場地、渲染鏡頭、VFX、音效、UI 與授權檢核） |
| `npm run test:watch` | 以監視模式執行 Vitest |
| `npm run build` | 型別檢查並輸出正式離線建置產物至 `dist/` |
| `npm run e2e:quick` | 對 `dist/` 執行桌機 Playwright 無頭 Chromium 快速端對端冒煙驗收（需先執行 `npm run build`） |
| `npm run e2e` | 對 `dist/` 執行桌機完整端對端瀏覽器驗收（涵蓋 `dist/assets/three-*.js` 獨立 chunk 檢查、4 角色預覽、4 場地切換、PvE 基礎／進階與 Local PvP BO3、KO 慢動作、暫停教學、雙人分區與虛擬手把、預設不顯示觸控覆層、60 FPS 與重複開戰 GPU 零洩漏迴圈，產出 `e2e/artifacts/report.json` 與截圖） |
| `npm run e2e:mobile:quick` | 對 `dist/` 執行行動裝置快速端對端驗收（略過完整 BO3 對戰，需先執行 `npm run build`） |
| `npm run e2e:mobile` | 對 `dist/` 執行完整行動裝置端對端驗收（`e2e/mobile.mjs`，以 CDP 真實多點觸控驗證 iPhone 13 橫向 `844×390` 含 BO3、超矮橫屏 `780×320`、iPhone 直向 `390×844`、iPad Air `1180×820` 與 Android 平板 `1024×768`；涵蓋行動 `low` DPR `1.0`／陰影 `512`／零 normal 貼圖、防捏合／雙擊縮放、旋轉與網址列伸縮對齊、開局構圖不遮擋、零 `backdrop-filter`、WebGL context 恢復零 `INVALID_OPERATION`、各場地效能與預覽 CSP／429 模擬，另支援 `--engine=webkit` 選配引擎，產出 `e2e/artifacts/mobile/report.json` 與截圖） |
| `npm run e2e:all` | 依序執行桌機完整驗收（`npm run e2e`）與行動裝置完整驗收（`npm run e2e:mobile`） |

### E2E 進階參數與環境變數

```bash
# 完整建置並執行桌機與行動端對端驗收
npm run build && npm run e2e:all

# 僅執行行動裝置完整驗收，或只跑指定裝置（landscape / short / portrait / tablet / tablet-android）
npm run e2e:mobile
npm run e2e:mobile -- --only=landscape,short,portrait

# 以選配 WebKit 引擎執行行動裝置端對端驗收（主機需安裝 WebKit 系統依賴）
npm run e2e:mobile -- --engine=webkit --only=landscape,short,portrait

# 以可視瀏覽器視窗觀察執行過程
npm run e2e -- --headed
npm run e2e:mobile -- --headed

# 無硬體 GPU 的 CI 環境強制使用 SwiftShader 軟體算繪
npm run e2e -- --swiftshader
npm run e2e:mobile -- --swiftshader

# 覆寫本機預覽連接埠或算繪模式
E2E_PORT=4319 E2E_GPU=auto npm run e2e:quick
E2E_MOBILE_PORT=4321 npm run e2e:mobile:quick
```

> 若本機尚未安裝 Playwright 的 Chromium 瀏覽器二進位檔，可先執行 `npx playwright install chromium`。

## 專案結構

```text
├── .github/workflows/        # GitHub Pages 自動建置與部署（deploy-pages.yml）
├── index.html                # 純前端進入點（#stage-host + #ui-host）
├── public/
│   ├── LICENSES.md           # 授權總表逐字副本（建置後輸出為 dist/LICENSES.md）
│   └── assets/
│       ├── characters/       # CC0 人形 GLB、動畫庫與 1K PBR 貼圖
│       └── stages/           # 4 張場地共用與專屬 CC0 1K PBR 貼圖
├── src/
│   ├── types/                # 跨模組共用型別與常數契約
│   ├── data/                 # 4 職業與 4 場地靜態規格資料
│   ├── core/                 # 60 Hz 決定性戰鬥模擬引擎與 BO3 流程
│   ├── ai/                   # 基礎／進階 PvE AI（感知、策略、輸入合成）
│   ├── input/                # 單／雙人鍵盤、Gamepad API 與行動多點觸控輸入提供者
│   ├── assets/characters/    # GLB 載入快取、PBR 外觀、道具與骨骼動畫管線
│   ├── stages/               # 4 張寫實 3D 場地建置、PMREM 與資源追蹤釋放
│   ├── render/               # 單一 WebGLRenderer、行動畫質表、動態鎖定鏡頭、展示台與 context 防護
│   ├── vfx/                  # 物件池粒子與打擊特效
│   ├── audio/                # Web Audio 程序化合成音效與 iOS Safari 解鎖
│   ├── ui/ & styles/         # 選單、BO3 實戰 HUD、行動觸控覆層／直向引導、教學出招表與系統設定
│   └── game/                 # 狀態機、裝置偵測、BattleSession 生命週期與 60 Hz 迴圈
├── test/                     # Vitest 單元與回歸測試
├── e2e/
│   ├── acceptance.mjs        # Playwright 桌機端對端瀏覽器驗收腳本
│   └── mobile.mjs            # Playwright 行動／平板多點觸控端對端驗收腳本
├── licenses/                 # 角色與場地分項授權清單
├── docs/                     # 架構基準（architecture.md）、行動支援藍圖（mobile-plan.md）與驗收報告（acceptance-report.md）
└── LICENSES.md               # 全專案第三方素材與程式庫授權總表
```

## 製作方式：Harness Relay 專案

本專案全程在 [Harness Relay](https://harnessrelay.app/) 的同一個專案中製作。專案目標拆成下列工作緒，有相依關係的工作緒會等上游分享成果後才開工，沒有相依的則平行進行：

| 順序 | 工作緒 | 主要產出 |
| --- | --- | --- |
| 1 | 需求釐清 | 專案範圍、限制、非目標與驗收標準 |
| 2 | 專案建置與共用架構契約 | Vite／TypeScript／Three.js／Vitest 基礎、跨模組共用型別與尺寸契約 |
| 3（平行） | 核心戰鬥引擎與 PvE AI | 60 Hz 決定性戰鬥引擎、4 職業幀數據與機制、輸入系統、基礎／進階 AI |
| 3（平行） | 3D 寫實角色資產與裝備管線 | CC0 人形 GLB 與 PBR 貼圖、職業造型與道具、骨骼動畫狀態機 |
| 3（平行） | 4 張寫實 3D 主題場地建置 | 4 張主題場地、PBR 光影與環境動態、場地授權紀錄 |
| 4 | 3D 渲染整合、鏡頭特效與 UI | 動態鎖定鏡頭、粒子與音效、BO3 選單與 HUD、`LICENSES.md` 彙整 |
| 5 | 整合驗收、手感效能調校與測試 | Playwright 端對端驗收、手感與 AI 調校、效能與 GPU 洩漏檢查、授權稽核 |
| 6 | 發布 GitHub 公開儲存庫、更新 README 與部署 | 初版 README、GitHub Pages 自動部署與桌機線上驗收 |
| 7 | 行動裝置觸控輸入、介面與渲染音效適配 | 多點觸控輸入與 P1 合併、橫向搖桿與 9 鍵、直向引導、行動版 3D 展示台與精簡 HUD、行動低負載畫質與比例適配、iOS 音效解鎖與 WebGL 防護 |
| 8 | 行動版 E2E 驗收、README 更新與 GitHub Pages 重部署 | Playwright 行動（手機橫／直、平板）與桌機回歸 E2E 驗收、README 與驗收報告更新、GitHub Pages 重部署與線上實測 |
| 9 | 行動畫面跑版修正與全專案效能最佳化 | iOS 防捏合縮放與 `visualViewport`／旋轉同步、`780×320` 超矮橫屏緊湊斷點、開局觸控安全構圖、context 恢復場地環境貼圖重建、跨模組效能最佳化（按需透明遮擋、DPR 1.0、low 停載 normal、停用行動 `backdrop-filter`、DOM 快取與獨立 `three` chunk） |
| 10 | 實機導向試玩除錯、自動化回歸與 GitHub 重部署 | Chromium＋WebKit 多視口實機導向試玩與 D1–D4 根因修正（GL handle 世代守門、結算頂部防裁切、選場地操作列獨立不透字、直向場地卡自適應）、擴充桌機／行動 E2E 與單元回歸、更新本 README 與驗收報告、推送並重部署 GitHub Pages 線上雙端實測 |

## 授權聲明

- 本專案打包之所有第三方 3D 模型、骨骼動畫與 PBR 貼圖皆採用 **CC0 1.0 Universal** 授權；打包之開源程式庫 Three.js 採用 **MIT License**（素材管線使用的 meshoptimizer 亦為 MIT，授權全文一併收錄）。
- 完整素材來源、修改紀錄與 MIT 授權全文請見 [`LICENSES.md`](LICENSES.md)（建置後亦隨遊戲產物散布於 `dist/LICENSES.md`）。
