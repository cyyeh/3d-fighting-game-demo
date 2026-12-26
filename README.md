# 職業競技場 3D 格鬥（3D Fighting Game Demo）

> **本專案全程透過 [Harness Relay](https://harnessrelay.app/) 專案功能製作。**
>
> Harness Relay 官方網站：<https://harnessrelay.app/>
>
> 從需求釐清、架構契約、核心戰鬥引擎、3D 角色與場地資產管線、渲染特效與 UI 整合、自動化端對端驗收，到 GitHub 開源發布與 GitHub Pages 部署，全部在 Harness Relay 的同一個專案中完成。專案目標被拆成多個相依的工作緒，各由一組 AI 代理在獨立的 git worktree 中平行開發，完成後再把成果分享回同一個專案資料夾。

**線上遊玩（GitHub Pages）**：<https://cyyeh.github.io/3d-fighting-game-demo/>，用支援 WebGL 2 的桌機瀏覽器開啟就能玩，不需安裝。  
**原始碼**：<https://github.com/cyyeh/3d-fighting-game-demo>

一款純前端瀏覽器原生 **3D 寫實職業競技場格鬥網頁遊戲**，採用 Three.js（WebGL 2）、TypeScript 與 Vite 開發，無須後端伺服器或外部 CDN，所有 3D 模型、骨骼動畫、PBR 貼圖、解碼器與合成音效皆完整離線打包，建置後可直接於網頁預覽開啟遊玩。

## 遊戲特色

- **全 3D 競技場與單一動態鎖定鏡頭**：半徑 12 m 圓形競技場支援 360° 自由移動與自動鎖定對手；採用單一動態鎖定鏡頭（不做分割畫面），隨雙方距離自動縮放取景、場邊平順繞行、遮擋結構自動淡出，並附必殺技與 K.O. 特寫演出。
- **紮實 60 Hz 格鬥系統與手感回饋**：決定性 60 Hz 核心戰鬥引擎，涵蓋輕重連段、衝刺閃避、跳躍、正面防禦與防禦耐久／破防、命中頓幀（Hitstop）、反擊加成、浮空與倒地起身無敵保護、彈牆邊界衝擊、物件池打擊粒子特效與 Web Audio 程序化合成音效（無過度血腥斷肢表現）。
- **完整三戰兩勝（BO3）對戰閉環**：標題與系統設定 → 模式選擇（PvE 基礎 AI／PvE 進階 AI／Local PvP）→ 4 職業 3D 展示台即時預覽與試演招式 → 4 張寫實主題場地選擇 → BO3 回合對戰、KO 慢動作（0.3×）結算 → 再戰一場／重新選角／更換場地／返回標題。
- **PvE AI 與 Local PvP 同機雙人**：支援基礎／進階 PvE AI（距離控管、格擋、閃避、職業技與資源意識），以及 Local PvP 單鍵盤雙人左右分區與瀏覽器標準 Gamepad API，主選單、選角與暫停選單皆可隨時檢視內建操作教學與完整出招表。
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
- **瀏覽器**：支援 WebGL 2 與 ES2022 的桌機瀏覽器（Chrome／Edge／Firefox／Safari）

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

首版以桌機鍵盤與標準遊戲手把操作為主（介面採響應式排版，不含手機虛擬搖桿）。按鍵以實體鍵位（`KeyboardEvent.code`）判定，不受輸入法或鍵盤語系影響。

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
- **內建出招表與系統設定**：標題畫面、選角畫面與戰鬥中按 `Esc`（或手把 `Start`）開啟的暫停選單，皆可隨時查閱鍵位配置、4 位角色完整 8 招說明與幀數據，以及調整主音量／靜音與 3D 畫質等級（低／中／高）。

## 自動化測試與驗收指令

所有指令皆對齊 [`package.json`](package.json)：

| 指令 | 說明 |
| --- | --- |
| `npm run typecheck` | 執行 TypeScript 嚴格型別檢查（`tsc --noEmit -p tsconfig.json`） |
| `npm test` | 執行全套 Vitest 單元與回歸測試（`vitest run`，涵蓋契約、核心戰鬥、AI、輸入、角色資產、場地、渲染鏡頭、VFX、音效、UI 與授權檢核） |
| `npm run test:watch` | 以監視模式執行 Vitest |
| `npm run build` | 型別檢查並輸出正式離線建置產物至 `dist/` |
| `npm run e2e:quick` | 對 `dist/` 執行 Playwright 無頭 Chromium 快速端對端冒煙驗收（需先執行 `npm run build`） |
| `npm run e2e` | 對 `dist/` 執行完整端對端瀏覽器驗收（涵蓋 4 角色預覽、4 場地切換、PvE 基礎／進階與 Local PvP BO3、KO 慢動作、暫停教學、雙人分區與虛擬手把、60 FPS 與 GPU 洩漏迴圈，產出 `e2e/artifacts/report.json` 與截圖） |

### E2E 進階參數與環境變數

```bash
# 完整建置並執行端對端驗收
npm run build && npm run e2e

# 以可視瀏覽器視窗觀察執行過程
npm run e2e -- --headed

# 無硬體 GPU 的 CI 環境強制使用 SwiftShader 軟體算繪
npm run e2e -- --swiftshader

# 覆寫本機預覽連接埠或算繪模式
E2E_PORT=4319 E2E_GPU=auto npm run e2e:quick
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
│   ├── input/                # 單／雙人鍵盤與 Gamepad API 輸入提供者
│   ├── assets/characters/    # GLB 載入快取、PBR 外觀、道具與骨骼動畫管線
│   ├── stages/               # 4 張寫實 3D 場地建置、PMREM 與資源追蹤釋放
│   ├── render/               # 單一 WebGLRenderer、動態鎖定鏡頭、遮擋淡出與展示台
│   ├── vfx/                  # 物件池粒子與打擊特效
│   ├── audio/                # Web Audio 程序化合成音效
│   ├── ui/ & styles/         # 選單、BO3 實戰 HUD、教學出招表與系統設定
│   └── game/                 # 狀態機、BattleSession 生命週期與 60 Hz 迴圈
├── test/                     # Vitest 單元與回歸測試
├── e2e/acceptance.mjs        # Playwright 端對端瀏覽器驗收腳本
├── licenses/                 # 角色與場地分項授權清單
├── docs/architecture.md      # 系統架構、座標與效能預算基準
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
| 6 | 發布 GitHub 公開儲存庫、更新 README 與部署 | 本 README、GitHub Pages 自動部署與線上驗收 |

## 授權聲明

- 本專案打包之所有第三方 3D 模型、骨骼動畫與 PBR 貼圖皆採用 **CC0 1.0 Universal** 授權；打包之開源程式庫 Three.js 採用 **MIT License**（素材管線使用的 meshoptimizer 亦為 MIT，授權全文一併收錄）。
- 完整素材來源、修改紀錄與 MIT 授權全文請見 [`LICENSES.md`](LICENSES.md)（建置後亦隨遊戲產物散布於 `dist/LICENSES.md`）。
