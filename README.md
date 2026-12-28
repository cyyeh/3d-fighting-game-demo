# 職業競技場 3D 格鬥（3D Fighting Game Demo）

> **本專案全程透過 [Harness Relay](https://harnessrelay.app/) 專案功能製作。**
>
> Harness Relay 官方網站：<https://harnessrelay.app/>
>
> 從需求釐清、架構契約、核心戰鬥引擎、3D 角色與場地資產管線、渲染特效與 UI 整合、行動裝置觸控與渲染適配、12 職業 × 12 場地全線擴充、自動化端對端驗收，到 GitHub 開源發布與 GitHub Pages 部署，全部在 Harness Relay 的同一個專案中完成。專案目標被拆成多個相依的工作緒，各由一組 AI 代理在獨立的 git worktree 中平行開發，完成後再把成果分享回同一個專案資料夾。

**線上遊玩（GitHub Pages）**：<https://cyyeh.github.io/3d-fighting-game-demo/>，用支援 WebGL 2 的桌機或行動裝置（手機／平板）瀏覽器開啟就能玩，不需安裝。  
**原始碼**：<https://github.com/cyyeh/3d-fighting-game-demo>

一款純前端瀏覽器原生 **3D 寫實職業競技場格鬥網頁遊戲**，採用 Three.js（WebGL 2）、TypeScript 與 Vite 開發，無須後端伺服器或外部 CDN，所有 3D 模型、骨骼動畫、PBR 貼圖與合成音效皆完整離線打包，建置後可直接於網頁預覽或靜態網站開啟遊玩。

## 遊戲特色

- **全 3D 競技場與單一動態鎖定鏡頭**：半徑 12 m 圓形競技場支援 360° 自由移動與自動鎖定對手；採用單一動態鎖定鏡頭（不做分割畫面），隨雙方距離自動縮放取景、場邊平順繞行、8 扇區遮擋結構按需淡出，並附必殺技與 K.O. 特寫演出。
- **12 位職業角色 × 96 招決定性 60 Hz 格鬥系統**：60 Hz 核心戰鬥引擎涵蓋 12 位差異化職業與各自 8 招（共 96 招）、12 種專屬職業機制、多元異常狀態（灼傷緩速、麻痺、腎上腺素、霸體、低溫／油漬緩速、減傷強化）、投射物與地面區域技、輕重連段、衝刺閃避、跳躍、正面防禦與破防、命中頓幀（Hitstop）、反擊加成、浮空／倒地起身無敵保護、彈牆衝擊、物件池打擊粒子特效與 Web Audio 程序化合成音效（12 職業主題音色＋12 張場地環境底噪，無過度血腥斷肢表現）。
- **完整三戰兩勝（BO3）對戰閉環**：標題（12 職業徽章展示）與系統設定 → 模式選擇（PvE 基礎 AI／PvE 進階 AI／同區網雙人對戰）→ 12 職業 3D 展示台即時預覽與試演招式（含鏡像對戰異色塗裝、桌機 6×2 選角列與行動單排橫滑選角列）→ 12 張寫實主題場地網格選擇（桌機 3 欄／行動 2 欄）→ BO3 回合對戰、KO 慢動作（0.3×）結算 → 再戰一場／重新選角／更換場地／返回標題。
- **PvE AI 與純前端同區網雙人對戰（LAN PvP）**：支援基礎／進階 PvE AI（涵蓋全部 12 職業距離控管、格擋、閃避、職業技與資源意識），以及純前端瀏覽器原生 WebRTC DataChannel（`iceServers: []`，零後端、零外部 STUN／TURN）同區網不同機雙人直連；內建純前端 SVG QR Code 生成、HTTPS 後置鏡頭掃碼與複製貼碼降級、固定輸入延遲 Lockstep 同步、各端獨立量化視角偏航角 `playerViewYaws`（桌機↔手機跨螢幕比例零不同步）、定期狀態雜湊防 desync 與斷線偵測，房主 P1 與加入方 P2 於各自裝置皆以獨立單人鍵盤、手把或行動多點觸控同步選角、選場地、暫停與再戰；主選單、選角與暫停選單皆可隨時檢視內建操作教學與 12 職業完整出招表。
- **行動裝置（手機／平板）多點觸控、防縮放與介面適配**：提供橫向多點觸控 360° 虛擬類比搖桿與 9 個戰鬥按鍵（獨立 `pointerId` 多指追蹤與中斷防卡鍵）、直向橫屏引導、`viewport-fit=cover` 安全區留白、防雙指捏合／雙擊縮放（`zoomGuard`＋`visualViewport` 同步與旋轉復原對齊）、超矮橫屏（`780×320`，模擬 iOS Chrome／Safari 網址列與工具列高度）緊湊版面與開局觸控安全構圖（右側對手不被 9 鍵遮擋）、行動版 3D 選角展示台與依 snap 點捲動對齊之 12 職業單排橫滑列、12 場地響應式網格與不透明固定操作列、精簡實戰 HUD、行動預設低負載 3D 畫質（DPR 上限 `1.0`、陰影貼圖 `512`），以及 iOS Safari Web Audio 解鎖與 WebGL context 遺失／恢復後場地環境貼圖重建及舊世代 GL handle 防護。
- **手機／平板加入主畫面原生 App 體驗與 Android／iOS 動畫教學**：內建完整 Web App meta、相對路徑 [`public/manifest.webmanifest`](public/manifest.webmanifest)（`display: "standalone"`、`orientation: "landscape"`）與 [`public/icons/`](public/icons/) 5 張離線原創 PNG 圖示（不引入 Service Worker，執行期依文件 CSP 動態連結 manifest 以相容網頁預覽 CSP）；自動偵測作業系統、瀏覽器（含 iPadOS 桌面版 UA、非 Safari 瀏覽器與 LINE／Facebook 等站內瀏覽器）與 standalone 獨立啟動狀態，提供標題頁非阻塞可關閉入口、操作教學彈窗常駐分頁與 Android／iOS 個別 3 步驟純 CSS＋SVG 動畫教學（支援 `prefers-reduced-motion: reduce`）。
- **跨模組行動與筆電效能最佳化**：場地遮擋物採 8 扇區常態不透明＋按需透明與開戰前全場景／透明變體 shader 預熱（消除對戰途中編譯卡頓與常駐 overdraw）及包圍球／包圍盒粗篩；移除每幀全場景 `updateMatrixWorld(true)`；行動 `low` 畫質封頂 DPR `1.0`、停載 normal 貼圖並精簡次要動態光與粒子；行動端停用疊在 WebGL 上方的 `backdrop-filter`；HUD／觸控 DOM 變更快取與角色骨架熱路徑零配置；Vite 拆出獨立 `three` chunk 改善快取與主套件載入。
- **完全離線與合法 CC0／開源授權**：所有 3D 人形 GLB 骨架、動畫庫與 1K PBR 貼圖皆採 CC0 1.0 並離線打包於 `public/assets/`（62 檔，12×12 擴充零新增第三方二進位素材），另於 `public/icons/` 附 5 張離線程序化生成之原創 Web App 圖示（條目 `INT-WEBAPP`），並隨建置打包零相依純 JS 套件 `qr@0.7.2`（條目 `LIB-QR`，MIT 授權；`qr/decode.js` 拆為獨立按需 chunk，僅相機掃碼且無原生 `BarcodeDetector` 時載入）；GLB 皆為未壓縮標準 glTF、執行期零 WebAssembly 且零 Worker／Service Worker（相容網頁預覽 Content-Security-Policy），詳見 [`LICENSES.md`](LICENSES.md)。

### 12 位職業角色與 12 張寫實主題場地

| 職業 | 定位 | 專屬機制與代表招式 | 對應寫實 3D 場地 |
| --- | --- | --- | --- |
| **中華主廚**（猛火鍋王） | 高速連段／進攻 | **火候**：鍋鏟與鐵鍋連段、「熱油潑灑」灼傷緩速區、「猛火翻炒」多段突進、「翻鍋衝天」對空、必殺「烈火爆炒連斬」 | **商用開放式廚房**（不鏽鋼灶台、猛火粒子、銅鍋反射與地鐵磚牆） |
| **消防員**（烈焰破門者） | 中遠控場／破防 | **水壓**：「高壓水柱」8 m 推擠壓制、「消防斧重劈」直接破防、「濃煙掩護」位移反擊、必殺「水龍破壁」 | **火場倉庫／消防演練場**（紅磚鋼架、旋轉警示燈、濃煙餘燼與積水反射） |
| **外科醫師**（零失誤執刀者） | 精準反制／干擾 | **AED 電量**：「精準突刺」快攻反擊、「AED 去顫電擊」麻痺硬直、「腎上腺素」攻速強化、必殺「緊急電擊・心律歸零」 | **現代急診／手術室**（無影燈陣列、環氧地坪、玻璃隔間與心電圖監視器） |
| **建築工人**（鋼骨巨匠） | 重裝霸體／爆發 | **安全帽耐久**：「打樁重砸」地面震波、「重鎚迴旋」360° 霸體揮擊、「衝擊電鑽」六段破防、「安全帽硬抗」霸體反打、必殺「爆破重錘墜擊」 | **高空鋼構工地**（工字鋼梁、鷹架安全網、塔吊吊鉤、焊接火花與城市夜景） |
| **鎮暴警員**（鋼盾防線） | 防守反擊／盾推 | **防線韌性**：警棍與防暴盾攻防、「盾牆衝撞」霸體衝擊（滿韌性破防）、「閃光震撼彈」投擲麻痺、「防線反制」吸攻減傷反打、必殺「特勤鎮壓・鐵壁突圍」 | **深夜捷運月台**（拋光花崗岩地坪、磁磚立柱、安全門閘門與進站列車遠光） |
| **汽修技師**（極限扭力手） | 中近爆發／破盾 | **扭力增壓**：大扭力扳手高削防連擊、「氣動渦輪突刺」四段前衝（超載破防）、「潤滑機油漬」緩速區、「千斤頂上頂」無敵對空、必殺「全缸超載・極限扭力連擊」 | **改裝汽修廠**（雙柱舉升機、改裝車架、工具牆、旋轉警示燈與油漬水泥地坪） |
| **高壓電工**（萬伏巡線師） | 中遠佈陣／電弧 | **電容蓄電**：超長絕緣操作桿中距牽制、「電弧線圈」週期脈衝麻痺區、「高壓拉弧」9 m 電弧射擊、「絕緣閃步」無敵拉距充能、必殺「變電過載・萬伏雷網」 | **變電所機房**（高壓變壓器、陶瓷礙子母線、配電盤閃爍與藍白電弧火花） |
| **城市外送員**（霓虹急先鋒） | 極速機動／游擊 | **準點動能**：防摔刺拳接車鎖鍊中距游擊、「極速甩尾」側襲連擊（滿動能浮空追擊）、「保溫箱重砸」破防、「急煞滑踢」低段滑剷、必殺「五星好評・極速連環快遞」 | **熱鬧夜市巷口**（鐵皮小吃攤、霓虹直招、紅白燈籠串與雨後反光柏油路面） |
| **職業拳擊手**（金腰帶重砲） | 極致近戰／閃反 | **連擊節奏**：最快刺直鉤組合拳、「搖閃上鉤拳」無敵對空反擊、「重砲肝臟擊」高削防前衝（滿節奏破防）、「巔峰步法」加速強化、必殺「十秒讀秒・冠軍連打終結」 | **職業拳擊擂台館**（頂棚強光矩陣、紅藍角柱圍繩、吊掛重沙包與暗調看台） |
| **精品咖啡師**（九巴萃取師） | 蒸氣控場／干擾 | **萃取蒸氣壓**：黃銅沖煮把手與奶鋼壺攻防、「9 Bar 高壓蒸氣」三段推離與遮蔽蒸氣幕、「滾燙濃縮潑灑」灼傷緩速、「旋風打發」360° 反制、必殺「極致萃取・高壓蒸氣爆沖」 | **工業風咖啡烘焙館**（紅磚挑高鋸齒天窗、紅銅烘豆機、原木人字地板與吧台蒸氣） |
| **伐木工**（林場破木者） | 廣域重擊／霸體 | **巨木慣性**：雙刃巨斧廣域重斬（慣性 ≥ 50 重攻霸體）、「鏈鋸連斬」六段破防、「巨木震地劈」大範圍低段震波、「護林硬架」霸體反揮、必殺「崩山倒木・滿轉鏈鋸終結」 | **原木鋸木廠**（紅木棚架、巨型原木垛、高速圓鋸台、林間日光與飛舞木屑） |
| **化學研究員**（絕對零度博士） | 區域控場／低溫 | **低溫液氮槽**：液氮噴槍與冷霧短噴、「液態氮投擲」大範圍低溫緩速場、「急凍噴流」7 m 五段冷流、「中和氣幕」閃避反擊加成、必殺「絕對零度・實驗室急凍封鎖」 | **現代化學實驗室**（高透玻璃通風櫥、耐化環氧地坪、發光試管反應架與低溫液氮白霧） |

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

- `npm run build` 會先執行嚴格 TypeScript 型別檢查（`tsc --noEmit -p tsconfig.json`），再以相對路徑 `base: './'` 輸出離線靜態產物至 `dist/`（含獨立 `three` chunk 與 `dist/LICENSES.md`）。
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

- **建議橫向握持**：手機與平板建議採**橫向雙手握持**遊玩單人對戰（PvE）或**同區網雙人對戰（LAN PvP）**。同區網雙人對戰時，房主 P1 與加入方 P2 各自在自己的裝置上操控（支援手機↔手機、桌機↔手機／平板或桌機↔桌機直連），維持各機單一動態鎖定鏡頭不做分割畫面，加入方 P2 的 HUD 與滿氣必殺鍵會自動依 `localSlot = 1` 標示本機身分與發光提示。
- **直向橫屏引導**：於觸控裝置直向開啟時會顯示橫屏引導提示：
  - 在標題、模式、選角、選場地等選單畫面可點擊「**仍以直向繼續**」關閉提示繼續操作（選角 3D 展示台與 12 職業橫滑列仍維持可見）。
  - 對戰中處於或轉為直向時，系統會**自動暫停並清空觸控輸入**以防卡鍵；旋轉回橫向後引導提示自動關閉，點擊「**繼續對戰**」即可接續戰鬥。
- **12 職業選角列與 12 場地網格**：手機橫向、超矮橫屏與直向的 12 職業選角列採單排橫向滑動軌道（點選任意職業卡會依 snap 點自動捲入可視區且不遮擋 3D 展示台），平板與桌機則採 6×2 雙排顯示；12 張場地卡片在行動端採 2 欄可捲動網格（平板橫向／桌機 3 欄），底部「進入競技場開戰」操作列採不透明固定列避免透字。
- **360° 虛擬類比搖桿與 9 個戰鬥按鍵**：

| 操作項目 | 觸控介面 | 畫面位置 | 說明 |
| --- | --- | --- | --- |
| **360° 移動**（依鏡頭方向） | `虛擬類比搖桿` | 左下角搖桿區 | 區內任意處按下即動態定錨，往各方向拖曳自由走位（含圓形死區） |
| **輕攻擊**（連按三段連擊） | `輕攻` | 右側下排・主攻 | 快速起手，連續點擊可打出三段輕連段 |
| **重攻擊** | `重攻` | 右側下排・主攻 | 高傷重擊與連段收尾，部分職業具破防或霸體特性 |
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
  - 內建「**操作教學與出招表**」亦提供「**行動觸控操作**」與「**加入主畫面**」常駐分頁可隨時查閱。

### 手機／平板加入主畫面原生 App 體驗與 Android／iOS 動畫教學

在手機與平板以瀏覽器開啟 <https://cyyeh.github.io/3d-fighting-game-demo/> 時，可將本遊戲加入裝置主畫面，之後直接點選桌面圖示以**獨立全螢幕（`display: "standalone"`、橫向優先）**啟動，隱藏瀏覽器網址列與底部工具列，獲得更接近原生 App 的 3D 對戰視野：

- **Web App 設定與離線原創圖示**：
  - `index.html` 內建完整 Web App meta（`theme-color`、`application-name`、`mobile-web-app-capable`、`apple-mobile-web-app-capable`、`apple-mobile-web-app-status-bar-style="black-translucent"`、`apple-mobile-web-app-title` 與 `180×180` `apple-touch-icon`）。
  - [`public/manifest.webmanifest`](public/manifest.webmanifest) 採相對路徑（`id`/`start_url`/`scope: "./"`，直接相容 GitHub Pages 子路徑）並設定 `display: "standalone"`、`orientation: "landscape"`，搭配 [`public/icons/`](public/icons/) 5 張離線程序化生成之原創 PNG 圖示（`icon-180.png`、`icon-192.png`、`icon-512.png`、`icon-maskable-192.png`、`icon-maskable-512.png`，授權條目 `INT-WEBAPP`）。
  - **零 Service Worker 與預覽 CSP 相容**：不註冊任何 Worker／Service Worker；`src/game/install.ts` 於載入時以同源 `HEAD` 讀取文件回應 CSP，在 GitHub Pages 等允許環境動態將 `<template id="app-manifest-link">` 插入 `<head>`，在限制 `default-src 'none'` 且無 `manifest-src` 的網頁預覽環境則自動略過以確保零 CSP 違規。
- **智慧偵測、非阻塞入口與常駐教學**：
  - 自動識別 **iOS**（含 **iPadOS 桌面版 `Macintosh` UA 搭配多點觸控**、非 Safari 瀏覽器如 iOS Chrome／Firefox／Edge）與 **Android**（手機／平板 Chrome、Edge 等），並可辨識 **LINE／Facebook／Instagram／WeChat／TikTok** 等站內瀏覽器，引導先切回系統瀏覽器（Safari／Chrome）再加入主畫面。
  - 標題頁於行動瀏覽器顯示**非阻塞可關閉入口**（點擊關閉即寫入 `localStorage` 持久化，不干擾對戰畫面與直向橫屏引導）；桌機瀏覽器與已從主畫面開啟（`display-mode: standalone` 或 `navigator.standalone === true`）時自動隱藏標題提醒。
  - 無論任何裝置或已安裝後，皆可於「**操作教學與出招表 → 加入主畫面**」常駐分頁隨時重看並手動切換檢視 **iOS** 與 **Android** 兩套純 CSS＋SVG 3 步驟動畫教學（系統開啟 `prefers-reduced-motion: reduce` 時自動暫停循環並停用動畫）。

| 平台 | 自動偵測與快速入口 | 3 步驟動畫教學流程 |
| --- | --- | --- |
| **Android（手機／平板）** | 若瀏覽器觸發 `beforeinstallprompt`，標題頁與教學內直接提供「**一鍵安裝**」按鈕；站內瀏覽器則提示先點選單「在瀏覽器開啟（Chrome）」。 | **1.** 點擊瀏覽器右上角 `⋮` 選單 → **2.** 點選「**安裝應用程式**」或「**加到主畫面**」→ **3.** 確認「**安裝**」／「**新增**」，自桌面圖示以橫向獨立視窗啟動。 |
| **iOS／iPadOS（iPhone／iPad）** | 自動區分 iPhone（底部工具列）與 iPad（右上網址列旁）分享鍵位置；非 Safari 瀏覽器提示網址列分享鈕或改用 Safari；站內瀏覽器提示先點右上「⋯」→「在 Safari 開啟」。 | **1.** 點擊 Safari「**分享**」圖示（方框＋向上箭頭）→ **2.** 上滑分享面板點選「**加入主畫面**」→ **3.** 點選右上角「**新增**」，自桌面圖示以獨立全螢幕啟動。 |

### 同區網雙人對戰（LAN PvP・純前端 WebRTC 直連）

本遊戲雙人對戰採**瀏覽器原生 WebRTC DataChannel（`iceServers: []`）純前端區網直連**，完全不需後端信令／配對伺服器，也不發送任何外部 STUN／TURN 或 CDN 請求。兩台連上**同一個 Wi-Fi 或有線區網**的裝置（桌機、筆電、手機、平板任意組合）交換一次精簡連線碼即可即時鎖步對戰：

1. **房主（P1）建立房間**：於模式選擇點擊「**同區網雙人對戰**」→「**建立房間（房主 P1）**」，畫面會產生本機 Offer 精簡連線碼（`AR1O.…`，≤ 240 字）與純前端內嵌 SVG QR Code。
2. **加入方（P2）讀取 Offer 並產生回覆碼**：點擊「**加入房間（加入方 P2）**」，以 HTTPS 後置鏡頭點擊「**相機掃碼**」掃描房主 QR Code，或直接點擊「**貼上連線碼**」／手動貼入 `AR1O.…` 後送出，畫面即產生 Answer 回覆碼（`AR1A.…`）與 QR Code。
3. **房主套用回覆碼並連通**：房主掃描或貼上加入方的 `AR1A.…` 回覆碼（建議於產生後 **30 秒內**套用），雙端 DataChannel 開通後自動進入雙端同步 12 職業 3D 選角展示台。
4. **同步選角、選場地、BO3 對戰與結算**：
   - 選角畫面中雙方各自以單人鍵盤（`W A S D`／方向鍵移動游標、`F` 鎖定、`G` 解除）、手把或觸控操作自身欄位，對方游標、鎖定與鏡像異色塗裝即時同步；雙方鎖定後由房主挑選 12 張場地並開戰（加入方即時跟隨預覽、唯讀）。
   - 對戰採 60 Hz 固定輸入延遲 Lockstep 同步（預設延遲 3 幀），各端以獨立量化視角偏航角（`playerViewYaws`）運算移動方向，即使桌機 `16:9` 與手機橫向觸控構圖螢幕比例不同也維持位元級一致；每 30 幀比對 `MatchState` 雜湊防 desync。
   - 暫停規則為**僅暫停方可恢復**（切頁、轉直向或 WebGL context 遺失會自動暫停並通知對手）；結算畫面「再戰一場」需雙方同意（由房主分發新 `seed`），任一方點選「重新選角」或「更換場地」則由房主同步切換；對手離房或斷線會安全停戰、釋放所有 WebRTC 與 GPU 資源並返回大廳顯示原因。

#### 相機掃碼降級與區網排錯

- **相機掃碼與複製貼碼降級**：瀏覽器僅在安全連線（HTTPS 或 `localhost`）開放相機存取，掃碼優先採用原生 `BarcodeDetector`，缺乏時才按需動態載入純 JS `qr/decode.js`（零 WASM／零 Worker）。在非 HTTPS（`insecure`）、無相機 API（`unsupported`）、拒絕權限（`denied`）、無可用鏡頭（`no_camera`）或裝置忙碌（`error`）時，大廳會自動降級顯示引導文案，改用「**一鍵複製連線碼**」與「**貼上連線碼**」即可完成連線。
- **常見區網無法連通排錯**：
  - **確認同一 Wi-Fi／區域網路**：兩台裝置須連至同一個路由器 Wi-Fi、有線網段或同一手機熱點（不支援跨網際網路遠端對戰）。
  - **避開訪客網路與 AP 隔離（Client Isolation）**：公共 Wi-Fi、公司／學校網路或路由器訪客網路常啟用用戶端隔離阻擋同網段互連，請改用一般家用 Wi-Fi 或同一手機熱點。
  - **允許瀏覽器區網與 mDNS 權限**：系統提示「尋找並連線至區域網路裝置」時請點選允許；部分環境封鎖 mDNS（`*.local`）時，授權相機掃碼可協助瀏覽器釋出區域 IP 候選。
  - **檢查電腦 UDP 防火牆**：Windows Defender、macOS 防火牆或防毒軟體若封鎖瀏覽器區網 UDP 封包會造成連線逾時，請放行私人網路權限。
  - **Answer 時效**：加入方產生回覆碼後若逾約 30 秒尚未連通，請點擊「**重新產生連線碼**」重新交換。

### 鍵盤與手把按鍵對照表（PvE 與區網 PvP 各機共用）

無論單人 PvE 或同區網雙人對戰，房主 P1 與加入方 P2 於各自裝置皆使用同一套**單人鍵盤**、**標準手把**與**行動多點觸控**（不需單鍵盤左右分區或手把指派切換；`src/types/input.ts` 之分區鍵位常數僅保留型別向下相容）：

| 指令動作 | 單人鍵盤（PvE／區網各機） | 手把（W3C Standard） |
| --- | --- | --- |
| **360° 移動**（依鏡頭方向） | `W` `A` `S` `D` | 左搖桿／十字鍵 |
| **輕攻擊**（連按三段連擊） | `J` | `X` / `□` |
| **重攻擊** | `K` | `Y` / `△` |
| **防禦**（按住） | `L` | `RB` / `R1` |
| **跳躍** | `空白鍵` | `A` / `✕` |
| **衝刺／閃避** | `左 Shift` | `B` / `○` |
| **技能一** | `U` | `LB` / `L1` |
| **技能二** | `I` | `LT` / `L2` |
| **技能三** | `O` | `RT` / `R2` |
| **必殺技**（氣量 100%） | `;` | `R3`（按下右搖桿） |
| **暫停／恢復** | `Esc` | `Start` |

### 手把支援與 12 職業出招表說明

- **瀏覽器 Gamepad API**：支援符合 W3C `standard` mapping 的有線／藍牙手把（插入後按任意鍵即可自動識別，支援熱插拔）。不論 PvE 或同區網雙人對戰，本機連線的手把皆自動對應本機玩家欄位（房主 P1 或加入方 P2）並與本機鍵盤／觸控合併輸入；「系統設定」內以唯讀方式顯示目前手把自動對應說明。
- **內建 12 職業出招表與系統設定**：標題畫面、選角畫面與戰鬥中按 `Esc`（手把 `Start` 或行動端點擊頂部「暫停」鈕）開啟的暫停選單，皆可隨時切換「**12 職業出招表與機制**」分頁，查閱全部 12 位角色共 96 招（每位 8 招：輕攻三段、重攻、技能一～三與滿氣必殺技）的完整說明、專屬職業機制與幀數據；戰鬥中於暫停選單開啟出招表時，會自動以 `★` 標記目前場上對戰雙方的職業分頁方便快速查閱。另可於「系統設定」調整主音量／靜音、3D 畫質等級（低／中／高）與「行動觸控介面」（自動／開啟／關閉）。

## 自動化測試與驗收指令

所有指令皆對齊 [`package.json`](package.json)：

| 指令 | 說明 |
| --- | --- |
| `npm run typecheck` | 執行 TypeScript 嚴格型別檢查（`tsc --noEmit -p tsconfig.json`） |
| `npm test` | 執行全套 Vitest 單元與回歸測試（`vitest run`，涵蓋 12×12 契約、96 招核心戰鬥與 `playerViewYaws`、12 職業 PvE AI、輸入、12 職業角色資產與動畫、12 張場地與資源釋放、渲染鏡頭與 shader 預熱、VFX、音效、UI、加入主畫面偵測／CSP 連結／動畫教學、`src/net/` 非 trickle SDP／Lockstep／雜湊／Peer、`src/game/lan.ts` 流程整合、`qr` 編解碼邊界與授權檢核） |
| `npm run test:watch` | 以監視模式執行 Vitest |
| `npm run build` | 型別檢查並輸出正式離線建置產物至 `dist/`（含獨立 `three` 與按需 `decode` chunk） |
| `npm run e2e:quick` | 對 `dist/` 執行桌機 Playwright 無頭 Chromium 快速端對端冒煙驗收（跳過 BO3 與 L8 重連循環，需先執行 `npm run build`） |
| `npm run e2e` | 對 `dist/` 執行桌機完整端對端瀏覽器驗收（`e2e/acceptance.mjs`，`1366×768` × 2）：檢核獨立 `three` chunk、零 Worker／Service Worker／WASM、加入主畫面與 R1 預覽 CSP（同源 HTML／HEAD）、標題 12 徽章、12 職業 3D 展示台與招式試演、12 張場地 60 FPS 與 CPU 4× 降速、PvE 基礎／進階 BO3、24 場重複開戰 GPU 零洩漏，以及 **L1–L8 桌機雙頁真實 WebRTC 區網對連**（大廳四面板與錯碼恢復、雙頁同步選角與 12 職業鏡像異色、房主選場地加入方唯讀、單人鍵盤與加入方虛擬手把實戰、輸入可見延遲、同步暫停探針、BO3 Lockstep 零 desync、結算雙端投票再戰／重新選角、3 次離房循環＋對端關頁斷線、GPU 與 `RTCPeerConnection` 零洩漏及 N1–N9 零外部請求／零 STUN·TURN 斷言），產出 `e2e/artifacts/report.json` 與截圖 |
| `npm run e2e:mobile:quick` | 對 `dist/` 執行行動裝置快速端對端驗收（略過完整 BO3 對戰，需先執行 `npm run build`） |
| `npm run e2e:mobile` | 對 `dist/` 執行完整行動裝置端對端驗收（`e2e/mobile.mjs`）：驗證 5 個行動／平板視口（`844×390`、`780×320`、`390×844`、`1180×820`、`1024×768`）既有 12×12 回歸、12 組加入主畫面情境矩陣、**5 視口區網大廳四面板與 5 種相機掃碼降級模式**（`insecure`／`unsupported`／`denied`／`no_camera`／`error`，全程零 `backdrop-filter`），以及 **桌機 `1366×768` 房主 P1 ↔ 手機橫向 `844×390` 加入方 P2（`localSlot = 1`）跨比例雙頁 WebRTC 實戰**（多點觸控 360° 搖桿、9 鍵、多指防卡鍵、滿氣必殺發光、`playerViewYaws` 跨比例零 desync、暫停與斷線零洩漏及 N1–N9）；另支援 `--engine=webkit` 選配引擎執行並如實記錄 WebKit 邊界，產出 `e2e/artifacts/mobile/report.json` 與截圖 |
| `npm run e2e:all` | 依序執行桌機完整驗收（`npm run e2e`）與行動裝置完整驗收（`npm run e2e:mobile`） |
| `node e2e/lanAudit.mjs --base=<URL>` | 以獨立 CLI 對線上 GitHub Pages 執行桌機、行動與雙頁 WebRTC 區網對連（桌機↔桌機、桌機↔行動跨比例）、HTTPS 掃碼降級與線上 `LICENSES.md` SHA-256 比對實測（不套預覽 CSP、不模擬代理） |

### E2E 進階參數與環境變數

```bash
# 完整建置並執行桌機與行動端對端驗收
npm run build && npm run e2e:all

# 僅執行行動裝置完整驗收，或只跑指定裝置／加入主畫面矩陣（landscape / short / portrait / tablet / tablet-android / install）
npm run e2e:mobile
npm run e2e:mobile -- --only=landscape,short,portrait
npm run e2e:mobile -- --only=install

# 以選配 WebKit 引擎執行行動裝置全量端對端驗收（主機需安裝 WebKit 系統依賴）
npm run e2e:mobile -- --engine=webkit
npm run e2e:mobile -- --engine=webkit --only=landscape,short,portrait

# 若無頭環境 mDNS 受限，選配停用 mDNS 隱藏本機 IP（預設啟用真實 mDNS）
npm run e2e -- --lan-raw-ip
npm run e2e:mobile -- --lan-raw-ip

# 對線上 GitHub Pages 執行雙頁 WebRTC、多視口與 LICENSES.md SHA-256 線上實測
node e2e/lanAudit.mjs --base=https://cyyeh.github.io/3d-fighting-game-demo/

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

> 若本機尚未安裝 Playwright 的 Chromium 瀏覽器二進位檔，可先執行 `npx playwright install chromium`。詳細驗收數據與引擎覆蓋邊界請見 [`docs/acceptance-report.md`](docs/acceptance-report.md)。

## 專案結構

```text
├── .github/workflows/        # GitHub Pages 自動建置與部署（deploy-pages.yml）
├── index.html                # 純前端進入點（Web App meta、#stage-host + #ui-host、template#app-manifest-link）
├── public/
│   ├── LICENSES.md           # 授權總表逐字副本（建置後輸出為 dist/LICENSES.md）
│   ├── manifest.webmanifest  # Web App Manifest（standalone、landscape、相對路徑 ./）
│   ├── icons/                # 離線程序化原創 PNG 圖示（180／192／512／maskable 192／512，INT-WEBAPP）
│   └── assets/
│       ├── characters/       # CC0 人形 GLB、動畫庫與 1K PBR 貼圖（12 職業共用，18 檔）
│       └── stages/           # 12 張場地共用 CC0 1K PBR 貼圖（44 檔）
├── src/
│   ├── types/                # 跨模組共用型別與 12×12 常數契約
│   ├── data/                 # 12 職業（96 招）與 12 場地靜態規格資料
│   ├── core/                 # 60 Hz 決定性戰鬥模擬引擎、12 職業幀數據／機制與 BO3 流程
│   ├── ai/                   # 12 職業基礎／進階 PvE AI（感知、策略、輸入合成）
│   ├── input/                # 單人鍵盤、Gamepad API 與行動多點觸控輸入提供者（分區鍵位常數僅保留相容）
│   ├── net/                  # 純前端 WebRTC DataChannel（iceServers: []）、非 trickle SDP 精簡碼、Lockstep、雜湊防 desync 與斷線偵測
│   ├── assets/characters/    # GLB 載入快取、12 職業 PBR 外觀、42 件程序化道具與骨骼動畫管線
│   ├── stages/               # 12 張寫實 3D 場地建置、8 扇區按需遮擋、PMREM 與資源追蹤釋放
│   ├── render/               # 單一 WebGLRenderer、行動畫質表、動態鎖定鏡頭、shader 預熱、展示台與 context 防護
│   ├── vfx/                  # 12 職業物件池粒子、區域、投射物與狀態光環特效
│   ├── audio/                # Web Audio 12 職業主題音色、12 場地環境底噪與 iOS Safari 解鎖
│   ├── ui/                   # 12×12 響應式選單、區網大廳（lanLobby.ts）、localSlot HUD、行動觸控覆層／直向引導、加入主畫面動畫教學、12 職業出招表與系統設定
│   │   └── qr/               # 純前端內嵌 SVG QR 生成（qr@0.7.2）與 HTTPS 相機掃碼（優先 BarcodeDetector，按需動態載入 qr/decode.js）＋複製貼碼降級
│   ├── styles/               # 六視口響應式樣式與行動端零 backdrop-filter 規範
│   └── game/                 # 狀態機、區網控制器（lan.ts）、裝置與加入主畫面偵測、CSP 動態 manifest 連結、BattleSession 與 60 Hz 迴圈
├── scripts/                  # 離線原創圖示產生器（generate-icons.mjs）與預覽 CSP 探測腳本（probe-webapp-csp.mjs）
├── test/                     # Vitest 單元與回歸測試（含 test/net/ 與 test/core/playerViewYaws.test.ts）
├── e2e/
│   ├── lanAudit.mjs          # 桌機／行動／線上共用之雙頁 WebRTC 區網稽核模組、唯一 PREVIEW_CSP 定義與線上實測 CLI
│   ├── acceptance.mjs        # Playwright 12×12 桌機與雙頁 WebRTC（L1–L8）端對端驗收腳本
│   ├── mobile.mjs            # Playwright 12×12 行動／平板、5 視口區網大廳／掃碼降級、跨比例雙頁 WebRTC 與加入主畫面驗收腳本
│   └── installAudit.mjs      # 桌機／行動共用之 R1 預覽 CSP、manifest／圖示與加入主畫面動畫教學檢核模組
├── licenses/                 # 角色與場地分項授權清單
├── docs/                     # 架構基準（architecture.md）、12×12 規格、行動／區網整合與 E2E 計畫、驗收報告（acceptance-report.md）
└── LICENSES.md               # 全專案第三方素材與程式庫授權總表
```

## 製作方式：Harness Relay 專案

本專案全程在 [Harness Relay](https://harnessrelay.app/) 的同一個專案中製作。專案目標拆成下列工作緒，有相依關係的工作緒會等上游分享成果後才開工，沒有相依的則平行進行：

| 順序 | 工作緒 | 主要產出 |
| --- | --- | --- |
| 1 | 需求釐清 | 專案範圍、限制、非目標與驗收標準 |
| 2 | 專案建置與共用架構契約 | Vite／TypeScript／Three.js／Vitest 基礎、跨模組共用型別與尺寸契約 |
| 3（平行） | 核心戰鬥引擎與 PvE AI | 60 Hz 決定性戰鬥引擎、首版 4 職業幀數據與機制、輸入系統、基礎／進階 AI |
| 3（平行） | 3D 寫實角色資產與裝備管線 | CC0 人形 GLB 與 PBR 貼圖、首版 4 職業造型與道具、骨骼動畫狀態機 |
| 3（平行） | 4 張寫實 3D 主題場地建置 | 首版 4 張主題場地、PBR 光影與環境動態、場地授權紀錄 |
| 4 | 3D 渲染整合、鏡頭特效與 UI | 動態鎖定鏡頭、粒子與音效、BO3 選單與 HUD、`LICENSES.md` 彙整 |
| 5 | 整合驗收、手感效能調校與測試 | Playwright 端對端驗收、手感與 AI 調校、效能與 GPU 洩漏檢查、授權稽核 |
| 6 | 發布 GitHub 公開儲存庫、更新 README 與部署 | 初版 README、GitHub Pages 自動部署與桌機線上驗收 |
| 7 | 行動裝置觸控輸入、介面與渲染音效適配 | 多點觸控輸入與 P1 合併、橫向搖桿與 9 鍵、直向引導、行動版 3D 展示台與精簡 HUD、行動低負載畫質與比例適配、iOS 音效解鎖與 WebGL 防護 |
| 8 | 行動版 E2E 驗收、README 更新與 GitHub Pages 重部署 | Playwright 行動（手機橫／直、平板）與桌機回歸 E2E 驗收、README 與驗收報告更新、GitHub Pages 重部署與線上實測 |
| 9 | 行動畫面跑版修正與全專案效能最佳化 | iOS 防捏合縮放與 `visualViewport`／旋轉同步、`780×320` 超矮橫屏緊湊斷點、開局觸控安全構圖、context 恢復場地環境貼圖重建、跨模組效能最佳化（按需透明遮擋、DPR 1.0、low 停載 normal、停用行動 `backdrop-filter`、DOM 快取與獨立 `three` chunk） |
| 10 | 實機導向試玩除錯、自動化回歸與 GitHub 重部署 | Chromium＋WebKit 多視口實機導向試玩與 D1–D4 根因修正（GL handle 世代守門、結算頂部防裁切、選場地操作列獨立不透字、直向場地卡自適應）、擴充桌機／行動 E2E 與單元回歸、重部署 GitHub Pages 線上雙端實測 |
| 11 | 共用契約與 12 職業場地靜態資料擴充 | 擴充 `src/types/` 至 12 職業 × 12 場地、補齊 8 新職業（64 招）與 8 新場地靜態規格、`docs/expansion-12-spec.md` 時間軸契約與下游零衝突銜接 |
| 12（平行） | 12 職業核心戰鬥引擎與 PvE AI 擴充 | 新增 8 職業 64 招決定性幀數據（全陣容 96 招）、8 種新機制與新狀態／區域／投射物規則、12 職業基礎／進階 PvE AI 與核心單元測試 |
| 12（平行） | 新增 8 職業 3D 角色資產與動畫擴充 | 複用 CC0 UBC/UAL 骨架與 1K PBR 貼圖，新增 8 職業蒙皮外殼、程序化寫實道具（12 職業合計 42 件）、主副配色、64 招 keyframe 片段與授權紀錄 |
| 12（平行） | 新增 8 張寫實 3D 主題場地建置 | 複用既有 13 組 CC0 1K PBR 貼圖與程序化 DataTexture，新增 8 張寫實主題場地（全 12 張）、8 扇區按需遮擋與 `low` 畫質效能規範 |
| 13 | 12 職業場地 VFX、音效與選單 UI 整合升級 | 12 職業物件池 VFX 與 12 場地程序化環境底噪、標題 12 徽章／選角 6×2 與行動單排橫滑／12 場地響應式網格／12 職業出招表、`LICENSES.md` 重新彙整 |
| 14 | 12 職業場地全量回歸驗收、文件更新與 Pages 重部署 | 擴充桌機／行動 E2E 至 12×12 全量（含 WebKit 全量與 24 場 GPU 零洩漏）、開戰前 shader 預熱與 `780×320` 橫滑 snap 修正、更新 README 與驗收報告、推送重部署 GitHub Pages 與線上雙端實測 |
| 15 | 行動裝置加入主畫面原生體驗與 Android／iOS 動畫教學 | 補齊 Web App meta、相對路徑 `manifest.webmanifest` 與 `public/icons/` 5 張原創離線 PNG 圖示（`INT-WEBAPP`），實作 OS／瀏覽器／standalone 偵測、依文件 CSP 動態連結 manifest（零 Service Worker）、標題頁非阻塞入口、操作教學常駐分頁與 Android／iOS 個別 3 步驟純 CSS＋SVG 動畫教學及單元測試 |
| 16 | 加入主畫面 E2E 驗收、文件更新與 Pages 重部署 | 落實 R1 同源 HTML／HEAD 預覽 CSP 攔截、擴充桌機與行動（Chromium＋WebKit 全量）加入主畫面雙平台／六視口／12 情境矩陣與 manifest／圖示 E2E 驗收、修復 `390×844` 教學彈窗水平溢位、重跑全量回歸、更新本 README 與驗收報告並推送重部署 GitHub Pages 完成雙端線上實測 |
| 17 | 區網 P2P 共用契約、核心同步與 WebRTC 網路層 | 向下相容擴充 `SimulationInput.playerViewYaws` 防不同螢幕比例不同步，實作 `src/net/` 純前端 WebRTC DataChannel（`iceServers: []`）、非 trickle SDP 精簡連線碼、輸入／視角量化、固定輸入延遲 Lockstep、狀態雜湊防 desync、心跳斷線偵測與單元測試 |
| 18 | 區網雙人對戰流程、輸入與大廳 QR 介面整合 | 實作 `src/game/lan.ts` 雙端同步流程、各機獨立單人操控與 `localSlot` 驅動 HUD／觸控、`lan_lobby` 大廳、純前端 SVG QR（`qr@0.7.2`，`LIB-QR`）與 HTTPS 相機掃碼（按需動態載入 `qr/decode.js`）＋貼碼降級、六視口零行動 `backdrop-filter` 樣式與單元測試 |
| 19 | 區網雙人對戰雙頁 E2E 驗收、文件更新與 Pages 重部署 | 新增共用 `e2e/lanAudit.mjs`（單一 `PREVIEW_CSP` 定義、N1–N9 守衛與線上實測 CLI），擴充桌機雙頁 L1–L8 與行動 5 視口大廳／5 種掃碼降級／桌機↔行動跨比例雙頁 WebRTC 實戰 E2E、修正 `e2e/installAudit.mjs` 開窗步驟 1 自動換步競態、重跑五道驗證門檻、更新本 README 與驗收報告並重部署 GitHub Pages 完成雙端線上實測 |

## 授權聲明

- 本專案打包之所有第三方 3D 模型、骨骼動畫與 PBR 貼圖皆採用 **CC0 1.0 Universal** 授權；`public/icons/` 5 張 Web App PNG 圖示與 `public/manifest.webmanifest` 為本專案原創離線程序化生成（條目 `INT-WEBAPP`，CC0 1.0）；打包之開源程式庫 Three.js（`LIB-THREE`）與純 JS QR 編解碼套件 `qr@0.7.2`（`LIB-QR`，雙授權選用 MIT）皆採用 **MIT License**（素材管線使用的 meshoptimizer 亦為 MIT，三份 MIT 授權全文一併收錄）。
- 完整素材來源、修改紀錄與 MIT 授權全文請見 [`LICENSES.md`](LICENSES.md)（建置後亦隨遊戲產物散布於 `dist/LICENSES.md`）。
