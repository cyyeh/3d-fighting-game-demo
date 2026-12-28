# 授權總表（LICENSES.md）

本專案「職業競技場 3D 格鬥」為純前端網頁遊戲。所有 3D 模型、骨骼動畫、PBR 貼圖與程式碼資產皆**離線打包**於專案內，執行期不連線任何 CDN 或外部網址。

本檔由「3D 渲染整合、鏡頭特效與 UI」工作緒建立，並於 2026-12-27 由「12 職業場地 VFX、音效與選單 UI 整合升級」工作緒依 12 職業 × 12 場地擴充後的分項清單重新彙整。來源如下：

- 角色資產：[`licenses/characters.md`](licenses/characters.md)（8 筆，全部 CC0 1.0；涵蓋 12 職業）
- 場地資產：[`licenses/stages.md`](licenses/stages.md)（14 筆，全部 CC0 1.0；涵蓋 12 張場地）
- 整合層（渲染、VFX、音效、UI、加入主畫面 Web App 圖示與 manifest）：本檔第 3 節
- 隨建置打包的開源程式庫：本檔第 4 節

12 職業 × 12 場地擴充沒有新增任何第三方素材檔、二進位檔或授權條目：新增 8 位職業複用既有角色骨架、動畫與 5 組 1K PBR 貼圖；新增 8 張場地複用既有 STG-001～STG-013 共 13 組 CC0 1K PBR 貼圖（`public/assets/stages/` 仍為 44 檔、`public/assets/` 合計 62 檔）；新增的道具、服裝外殼、招式片段、場地幾何與 DataTexture、粒子特效、合成音效與介面皆為本專案原創程式於執行期生成。

手機／平板加入主畫面（2026-12-27，「行動裝置加入主畫面原生體驗與 Android／iOS 動畫教學」工作緒）新增 `public/icons/` 5 個原創 PNG 圖示與 `public/manifest.webmanifest`（條目 `INT-WEBAPP`）：圖示由 `scripts/generate-icons.mjs` 只用 Node 內建 zlib 離線程序化產生，沒有任何第三方素材；圖示刻意不放在 `public/assets/`（該目錄仍只有 `characters/` 與 `stages/`）。不引入 Service Worker、外部 CDN 或網路字型。

同區網雙人對戰介面與 QR 模組（2026-12-28，「區網雙人對戰流程、輸入與大廳 QR 介面整合」工作緒）新增單一純 JS 零相依開源套件 `qr@0.7.2`（條目 `LIB-QR`，雙授權 `MIT OR Apache-2.0` 本專案選用 MIT），提供純前端內嵌 SVG QR Code 產生與無原生 `BarcodeDetector` 時的按需動態解碼回退（零 WASM、零 Worker、零外部 CDN）。`public/assets/` 仍嚴格維持僅含 `characters/` 與 `stages/`。

分項檔案有更新時，請同步更新本檔與其逐字副本 `public/LICENSES.md`（建置後成為 `dist/LICENSES.md`）。`test/game/licenses.test.ts` 會檢查兩份分項清單的每個 ID 都有列入本檔，以及兩份副本內容一致。

## 1. 總覽

| 類別 | ID | 名稱 | 作者 | 授權 | 來源 | 使用檔案／目錄 |
| --- | --- | --- | --- | --- | --- | --- |
| 角色 | `quaternius-ubc` | Universal Base Characters (Standard) | Quaternius (Tomás Laulhé) | CC0 1.0 Universal (CC0 1.0) | https://quaternius.itch.io/universal-base-characters | `public/assets/characters/base/` |
| 角色 | `quaternius-ual` | Universal Animation Library (Standard) | Quaternius (Tomás Laulhé) | CC0 1.0 Universal (CC0 1.0) | https://quaternius.itch.io/universal-animation-library | `public/assets/characters/anims/` |
| 角色 | `ph-cotton-jersey` | Cotton Jersey (1K PBR Texture) | colormass, Rico Cilliers (Poly Haven) | CC0 1.0 Universal (CC0 1.0) | https://polyhaven.com/a/cotton_jersey | `public/assets/characters/textures/cotton_fabric/` |
| 角色 | `ph-denim-fabric` | Denim Fabric (1K PBR Texture) | Rob Tuytel (Poly Haven) | CC0 1.0 Universal (CC0 1.0) | https://polyhaven.com/a/denim_fabric | `public/assets/characters/textures/heavy_canvas/` |
| 角色 | `ph-leather-white` | Leather White (1K PBR Texture) | Rob Tuytel (Poly Haven) | CC0 1.0 Universal (CC0 1.0) | https://polyhaven.com/a/leather_white | `public/assets/characters/textures/leather/` |
| 角色 | `ph-metal-plate-02` | Metal Plate 02 (1K PBR Texture) | Rob Tuytel (Poly Haven) | CC0 1.0 Universal (CC0 1.0) | https://polyhaven.com/a/metal_plate_02 | `public/assets/characters/textures/brushed_metal/` |
| 角色 | `ph-weathered-pvc-tank` | Weathered PVC Tank (1K PBR Texture) | Amal Kumar (Poly Haven) | CC0 1.0 Universal (CC0 1.0) | https://polyhaven.com/a/weathered_pvc_tank | `public/assets/characters/textures/rubber_plastic/` |
| 角色 | `project-procedural-props` | 12 職業程序化 PBR 裝備道具、蒙皮服裝外殼件與語意骨骼關鍵影格片段 | 本專案開發團隊（原創） | CC0 1.0 Universal (CC0 1.0) | 本專案原始碼（無外部下載連結） | `src/assets/characters/props/chefProps.ts`<br>`src/assets/characters/props/firefighterProps.ts`<br>`src/assets/characters/props/surgeonProps.ts`<br>`src/assets/characters/props/workerProps.ts`<br>`src/assets/characters/props/policeProps.ts`<br>`src/assets/characters/props/mechanicProps.ts`<br>`src/assets/characters/props/electricianProps.ts`<br>`src/assets/characters/props/courierProps.ts`<br>`src/assets/characters/props/boxerProps.ts`<br>`src/assets/characters/props/baristaProps.ts`<br>`src/assets/characters/props/lumberjackProps.ts`<br>`src/assets/characters/props/scientistProps.ts`<br>`src/assets/characters/props/propBuilder.ts`<br>`src/assets/characters/outfits/chef.ts`<br>`src/assets/characters/outfits/firefighter.ts`<br>`src/assets/characters/outfits/surgeon.ts`<br>`src/assets/characters/outfits/worker.ts`<br>`src/assets/characters/outfits/police.ts`<br>`src/assets/characters/outfits/mechanic.ts`<br>`src/assets/characters/outfits/electrician.ts`<br>`src/assets/characters/outfits/courier.ts`<br>`src/assets/characters/outfits/boxer.ts`<br>`src/assets/characters/outfits/barista.ts`<br>`src/assets/characters/outfits/lumberjack.ts`<br>`src/assets/characters/outfits/scientist.ts`<br>`src/assets/characters/outfits/shellBuilder.ts`<br>`src/assets/characters/clips/chef.ts`<br>`src/assets/characters/clips/firefighter.ts`<br>`src/assets/characters/clips/surgeon.ts`<br>`src/assets/characters/clips/worker.ts`<br>`src/assets/characters/clips/police.ts`<br>`src/assets/characters/clips/mechanic.ts`<br>`src/assets/characters/clips/electrician.ts`<br>`src/assets/characters/clips/courier.ts`<br>`src/assets/characters/clips/boxer.ts`<br>`src/assets/characters/clips/barista.ts`<br>`src/assets/characters/clips/lumberjack.ts`<br>`src/assets/characters/clips/scientist.ts`<br>`src/assets/characters/clips/common.ts` |
| 場地 | `STG-001` | Metal 049 A（拉絲不鏽鋼／鍍鋅鋼管 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Metal049A | `public/assets/stages/shared/metal_brushed/` |
| 場地 | `STG-002` | Concrete 034（工業混凝土 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Concrete034 | `public/assets/stages/shared/concrete_industrial/` |
| 場地 | `STG-003` | Rust 004（鏽蝕鋼構與鋼筋 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Rust004 | `public/assets/stages/shared/rust_steel/` |
| 場地 | `STG-004` | Tiles 108（深灰工業防滑地磚 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Tiles108 | `public/assets/stages/kitchen/floor_tile/` |
| 場地 | `STG-005` | Tiles 036（白色亮面地鐵磚牆 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Tiles036 | `public/assets/stages/kitchen/subway_tile/` |
| 場地 | `STG-006` | Metal 058 C（帶氧化斑銅鍋金屬 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Metal058C | `public/assets/stages/kitchen/copper_oxidized/` |
| 場地 | `STG-007` | Wood 049（實木砧板與竹製蒸籠紋理 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Wood049 | `public/assets/stages/kitchen/wood_oak/` |
| 場地 | `STG-008` | Bricks 059（風化紅磚牆 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Bricks059 | `public/assets/stages/warehouse/brick_wall/` |
| 場地 | `STG-009` | Wood 066（燒焦木棧板紋理 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Wood066 | `public/assets/stages/warehouse/charred_wood/` |
| 場地 | `STG-010` | Concrete 042 A（無縫醫療環氧樹脂地坪 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Concrete042A | `public/assets/stages/operating_room/epoxy_floor/` |
| 場地 | `STG-011` | Plaster 001（潔淨抗菌 HPL 醫療牆板 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/Plaster001 | `public/assets/stages/operating_room/hpl_wall/` |
| 場地 | `STG-012` | Diamond Plate 008 C（防滑花紋鋼板 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/DiamondPlate008C | `public/assets/stages/construction_site/diamond_plate/` |
| 場地 | `STG-013` | Painted Metal 004（紅色防鏽漆工字鋼 PBR 貼圖組） | Lennart Demes (ambientCG) | CC0 1.0 Universal | https://ambientcg.com/a/PaintedMetal004 | `public/assets/stages/construction_site/painted_steel_red/` |
| 場地 | `STG-PROC` | 本專案程序化 3D 建築幾何、PMREM 環境場景與 DataTexture 貼圖 | 本專案場地建置工作緒（原創程序化生成） | CC0 1.0 Universal（與本專案一致，可自由離線打包） | 本專案原始碼程序化生成（無外部來源） | `src/stages/common/textures.ts`<br>`src/stages/common/env.ts`<br>`src/stages/common/arena.ts`<br>`src/stages/common/geometry.ts`<br>`src/stages/kitchen.ts`<br>`src/stages/warehouse.ts`<br>`src/stages/operatingRoom.ts`<br>`src/stages/constructionSite.ts`<br>`src/stages/common/proceduralTextures.ts`<br>`src/stages/common/particles.ts`<br>`src/stages/subwayStation.ts`<br>`src/stages/autoGarage.ts`<br>`src/stages/substation.ts`<br>`src/stages/nightMarket.ts`<br>`src/stages/boxingGym.ts`<br>`src/stages/coffeeRoastery.ts`<br>`src/stages/lumberMill.ts`<br>`src/stages/chemistryLab.ts` |
| 整合層 | `INT-PROC-VFX` | 12 職業程序化打擊／技能粒子、地面區域、投射物與狀態光環特效 | 本專案（原創） | CC0 1.0 | 本專案原始碼 | `src/vfx/`<br>`src/render/` |
| 整合層 | `INT-PROC-SFX` | Web Audio 程序化合成音效（12 職業主題音色與 12 場地環境底噪） | 本專案（原創） | CC0 1.0 | 本專案原始碼 | `src/audio/` |
| 整合層 | `INT-UI` | 12 職業 × 12 場地選單、出招表、HUD 與樣式（系統字型，不打包字型檔） | 本專案（原創） | CC0 1.0 | 本專案原始碼 | `src/ui/`<br>`src/styles/`<br>`index.html` |
| 整合層 | `INT-WEBAPP` | 加入主畫面 Web App 原創 PNG 圖示（apple-touch-icon 180、any 192／512、maskable 192／512）與 manifest.webmanifest | 本專案（原創） | CC0 1.0 | 本專案原始碼（`scripts/generate-icons.mjs` 離線程序化產生） | `public/icons/icon-180.png`<br>`public/icons/icon-192.png`<br>`public/icons/icon-512.png`<br>`public/icons/icon-maskable-192.png`<br>`public/icons/icon-maskable-512.png`<br>`public/manifest.webmanifest`<br>`scripts/generate-icons.mjs` |
| 程式庫 | `LIB-THREE` | three.js（含 examples/jsm：GLTFLoader、SkeletonUtils、BufferGeometryUtils、RoomEnvironment） | three.js authors | MIT | https://github.com/mrdoob/three.js | `node_modules/three/`（建置時打包進 `dist/`） |
| 程式庫 | `LIB-MESHOPT` | meshoptimizer（素材管線處理動畫庫時使用） | Arseny Kapoulkine | MIT | https://github.com/zeux/meshoptimizer | 僅素材管線使用；執行期不打包解碼器（網頁預覽 CSP 禁止 WebAssembly） |
| 程式庫 | `LIB-QR` | qr（`qr@0.7.2`，純 JS QR Code 編解碼器） | Paul Miller | MIT（MIT OR Apache-2.0 選用 MIT） | https://github.com/paulmillr/qr | `node_modules/qr/`（限 `src/ui/qr/` 引用；建置時打包進 `dist/`，`qr/decode.js` 獨立按需 chunk） |

## 2. 分項明細

### 2.1 3D 角色資產（摘自 `licenses/characters.md`）

本文件逐筆登錄 `public/assets/characters/` 與 `src/assets/characters/` 所使用之全部第三方 3D 模型、骨骼動畫、PBR 貼圖與本專案原創程序化幾何之來源與授權。所有外部素材皆為 **CC0 1.0 Universal（公眾領域貢獻）**，已完整離線打包於專案內，無任何執行期外部 URL 熱連，且不使用 Mixamo 衍生素材。

---

#### 條目明細

##### 1. `quaternius-ubc`

- **ID**: `quaternius-ubc`
- **名稱**: Universal Base Characters (Standard)
- **作者**: Quaternius (Tomás Laulhé)
- **來源網址**: https://quaternius.itch.io/universal-base-characters （官網頁面：https://quaternius.com/packs/universalbasecharacters.html）
- **授權**: CC0 1.0 Universal (CC0 1.0) — 已核對原始壓縮包內 `License_Standard.txt`
- **使用檔案**:
  - `public/assets/characters/base/ubc_male.glb`
  - `public/assets/characters/base/ubc_female.glb`
- **修改說明**: 由官方 `Base Characters/Godot - UE/Superhero_Male_FullBody.gltf` 與 `Superhero_Female_FullBody.gltf` 轉檔離線打包。修正原始檔中 `_png.png` 貼圖檔名拼寫錯誤、改用同包 `Normals Unity - Godot/` OpenGL 法線貼圖與淺色基準皮膚貼圖以便多角色著色、將皮膚粗糙度圖封裝為標準 glTF ORM 通道、移除未使用的額外 UV/頂點色屬性、將內嵌貼圖縮放最佳化為 1024×1024／512×512／256×256 JPEG，並以 `@gltf-transform/cli` 執行去重、焊接與裁剪。保留原始 65 根標準骨骼層級與權重（每頂點 ≤ 4）。

##### 2. `quaternius-ual`

- **ID**: `quaternius-ual`
- **名稱**: Universal Animation Library (Standard)
- **作者**: Quaternius (Tomás Laulhé)
- **來源網址**: https://quaternius.itch.io/universal-animation-library （官網頁面：https://quaternius.com/packs/universalanimationlibrary.html）
- **授權**: CC0 1.0 Universal (CC0 1.0) — 已核對原始壓縮包內 `License.txt`
- **使用檔案**:
  - `public/assets/characters/anims/ual_core.glb`
- **修改說明**: 由官方 `Unreal-Godot/UAL1_Standard.glb` 裁剪而得。移除人偶網格、材質與皮膚資料，僅保留與 UBC 共用之 65 根骨骼節點與 27 條格鬥／移動／跳躍／閃避／受擊／倒地相關動畫軌道，並以 `@gltf-transform/cli` 進行關鍵幀重採樣。原先另以 `EXT_meshopt_compression` 壓縮；為相容網頁預覽的 Content-Security-Policy（禁止 WebAssembly），已以 `@gltf-transform/core` 無損解壓為標準 glTF（動畫數值逐值比對差異為 0），執行期不需解碼器。

##### 3. `ph-cotton-jersey`

- **ID**: `ph-cotton-jersey`
- **名稱**: Cotton Jersey (1K PBR Texture)
- **作者**: colormass, Rico Cilliers (Poly Haven)
- **來源網址**: https://polyhaven.com/a/cotton_jersey
- **授權**: CC0 1.0 Universal (CC0 1.0) — https://polyhaven.com/license
- **使用檔案**:
  - `public/assets/characters/textures/cotton_fabric/cotton_fabric_basecolor_1k.jpg`
  - `public/assets/characters/textures/cotton_fabric/cotton_fabric_normal_1k.jpg`
  - `public/assets/characters/textures/cotton_fabric/cotton_fabric_orm_1k.jpg`
- **修改說明**: 下載 Poly Haven 1K JPG（`Diffuse`、`nor_gl`、`arm`）。將原圖 1024×1025 統一調整為標準 1024×1024；`basecolor` 經去飽和並亮度正規化為中性淺灰以利多職業服裝色票著色，`normal`（OpenGL +Y）與 `orm`（R=AO、G=Roughness、B=Metalness）維持線性空間並最佳化 JPEG 壓縮。

##### 4. `ph-denim-fabric`

- **ID**: `ph-denim-fabric`
- **名稱**: Denim Fabric (1K PBR Texture)
- **作者**: Rob Tuytel (Poly Haven)
- **來源網址**: https://polyhaven.com/a/denim_fabric
- **授權**: CC0 1.0 Universal (CC0 1.0) — https://polyhaven.com/license
- **使用檔案**:
  - `public/assets/characters/textures/heavy_canvas/heavy_canvas_basecolor_1k.jpg`
  - `public/assets/characters/textures/heavy_canvas/heavy_canvas_normal_1k.jpg`
  - `public/assets/characters/textures/heavy_canvas/heavy_canvas_orm_1k.jpg`
- **修改說明**: 下載 Poly Haven 1K JPG（`Diffuse`、`nor_gl`、`arm`）。`basecolor` 經去飽和並亮度正規化為中性灰階（保留斜紋厚布織紋對比）以利防火服、工裝與圍裙多色票著色，三張貼圖皆為 1024×1024 最佳化 JPEG。

##### 5. `ph-leather-white`

- **ID**: `ph-leather-white`
- **名稱**: Leather White (1K PBR Texture)
- **作者**: Rob Tuytel (Poly Haven)
- **來源網址**: https://polyhaven.com/a/leather_white
- **授權**: CC0 1.0 Universal (CC0 1.0) — https://polyhaven.com/license
- **使用檔案**:
  - `public/assets/characters/textures/leather/leather_basecolor_1k.jpg`
  - `public/assets/characters/textures/leather/leather_normal_1k.jpg`
  - `public/assets/characters/textures/leather/leather_orm_1k.jpg`
- **修改說明**: 下載 Poly Haven 1K JPG（`Diffuse`、`nor_gl`、`arm`）。`basecolor` 亮度正規化以供手套、工作靴與工具腰帶著色，三張貼圖皆為 1024×1024 最佳化 JPEG。

##### 6. `ph-metal-plate-02`

- **ID**: `ph-metal-plate-02`
- **名稱**: Metal Plate 02 (1K PBR Texture)
- **作者**: Rob Tuytel (Poly Haven)
- **來源網址**: https://polyhaven.com/a/metal_plate_02
- **授權**: CC0 1.0 Universal (CC0 1.0) — https://polyhaven.com/license
- **使用檔案**:
  - `public/assets/characters/textures/brushed_metal/brushed_metal_basecolor_1k.jpg`
  - `public/assets/characters/textures/brushed_metal/brushed_metal_normal_1k.jpg`
  - `public/assets/characters/textures/brushed_metal/brushed_metal_orm_1k.jpg`
- **修改說明**: 下載 Poly Haven 1K JPG（`Diffuse`、`nor_gl`、`arm`）。`basecolor` 去飽和並提升亮度基準以利不鏽鋼、碳鋼、鍍鉻黃銅與鍛鋼等職業道具金屬著色，三張貼圖皆為 1024×1024 最佳化 JPEG。

##### 7. `ph-weathered-pvc-tank`

- **ID**: `ph-weathered-pvc-tank`
- **名稱**: Weathered PVC Tank (1K PBR Texture)
- **作者**: Amal Kumar (Poly Haven)
- **來源網址**: https://polyhaven.com/a/weathered_pvc_tank
- **授權**: CC0 1.0 Universal (CC0 1.0) — https://polyhaven.com/license
- **使用檔案**:
  - `public/assets/characters/textures/rubber_plastic/rubber_plastic_basecolor_1k.jpg`
  - `public/assets/characters/textures/rubber_plastic/rubber_plastic_normal_1k.jpg`
  - `public/assets/characters/textures/rubber_plastic/rubber_plastic_orm_1k.jpg`
- **修改說明**: 下載 Poly Haven 1K JPG（`Diffuse`、`nor_gl`、`arm`）。`basecolor` 去飽和與亮度正規化以供安全帽 ABS、消防頭盔複合材、AED 機身、乳膠手套與橡膠握把著色，三張貼圖皆為 1024×1024 最佳化 JPEG。

##### 8. `project-procedural-props`

- **ID**: `project-procedural-props`
- **名稱**: 12 職業程序化 PBR 裝備道具、蒙皮服裝外殼件與語意骨骼關鍵影格片段
- **作者**: 本專案開發團隊（原創）
- **來源網址**: 本專案原始碼（無外部下載連結）
- **授權**: CC0 1.0 Universal (CC0 1.0)
- **使用檔案**:
  - `src/assets/characters/props/chefProps.ts`
  - `src/assets/characters/props/firefighterProps.ts`
  - `src/assets/characters/props/surgeonProps.ts`
  - `src/assets/characters/props/workerProps.ts`
  - `src/assets/characters/props/policeProps.ts`
  - `src/assets/characters/props/mechanicProps.ts`
  - `src/assets/characters/props/electricianProps.ts`
  - `src/assets/characters/props/courierProps.ts`
  - `src/assets/characters/props/boxerProps.ts`
  - `src/assets/characters/props/baristaProps.ts`
  - `src/assets/characters/props/lumberjackProps.ts`
  - `src/assets/characters/props/scientistProps.ts`
  - `src/assets/characters/props/propBuilder.ts`
  - `src/assets/characters/outfits/chef.ts`
  - `src/assets/characters/outfits/firefighter.ts`
  - `src/assets/characters/outfits/surgeon.ts`
  - `src/assets/characters/outfits/worker.ts`
  - `src/assets/characters/outfits/police.ts`
  - `src/assets/characters/outfits/mechanic.ts`
  - `src/assets/characters/outfits/electrician.ts`
  - `src/assets/characters/outfits/courier.ts`
  - `src/assets/characters/outfits/boxer.ts`
  - `src/assets/characters/outfits/barista.ts`
  - `src/assets/characters/outfits/lumberjack.ts`
  - `src/assets/characters/outfits/scientist.ts`
  - `src/assets/characters/outfits/shellBuilder.ts`
  - `src/assets/characters/clips/chef.ts`
  - `src/assets/characters/clips/firefighter.ts`
  - `src/assets/characters/clips/surgeon.ts`
  - `src/assets/characters/clips/worker.ts`
  - `src/assets/characters/clips/police.ts`
  - `src/assets/characters/clips/mechanic.ts`
  - `src/assets/characters/clips/electrician.ts`
  - `src/assets/characters/clips/courier.ts`
  - `src/assets/characters/clips/boxer.ts`
  - `src/assets/characters/clips/barista.ts`
  - `src/assets/characters/clips/lumberjack.ts`
  - `src/assets/characters/clips/scientist.ts`
  - `src/assets/characters/clips/common.ts`
- **修改說明**: 以 Three.js 幾何原語（Lathe、Extrude、Tube、Cylinder、Box、Sphere、Torus）程序化建構 12 職業共 42 件寫實裝備道具與身體外推蒙皮服裝外殼，並以語意骨骼姿勢 DSL 自製全部招式關鍵影格片段，皆為原創、執行期生成（不新增任何二進位素材檔），不含過度血腥或槍械造型。
  - 首版 4 職業 14 件：鍋鏟、碳鋼鐵鍋、廚師帽、消防斧、高壓水槍瞄子、背負水箱、消防頭盔、手術刀、AED 電擊板、腎上腺素筆、聽診器、大鐵鎚、衝擊電鑽、安全帽。
  - 12-expansion 新增 8 職業 28 件（2026-12-27）：
    - 鎮暴警員：伸縮警棍、防暴盾、閃光震撼彈、鎮暴頭盔。
    - 汽修技師：大扭力扳手、氣動渦輪扳手、油壓千斤頂、防濺護目鏡。
    - 高壓電工：絕緣操作桿、高壓拉弧器、背負式電容蓄電盒、防電弧絕緣頭盔。
    - 城市外送員：車鎖鍊、保溫外送箱、騎士安全帽。
    - 職業拳擊手：左右職業拳擊手套、冠軍金邊腰封飾件。
    - 精品咖啡師：沖煮把手、蒸氣奶鋼壺、背負式黃銅蒸氣鍋爐。
    - 伐木工：雙刃巨斧、鏈鋸、抗噪耳罩毛帽。
    - 化學研究員：液氮噴槍、液態氮杜瓦瓶、背負式液氮儲槽、防霧護目鏡。
  - 新增 8 職業全部複用既有 `quaternius-ubc`（`ubc_male.glb`／`ubc_female.glb`）、`quaternius-ual`（`ual_core.glb`）與 5 組 1K PBR 貼圖（條目 3–7），未新增任何外部素材、二進位檔或授權條目。

### 2.2 場地資產（摘自 `licenses/stages.md`）

本文件詳實記錄 `public/assets/stages/` 內所有離線打包之第三方 CC0 PBR 貼圖素材與本專案程序化場地資產。所有第三方素材皆採 CC0 1.0 Universal 公眾領域貢獻授權，隨專案離線打包，執行期零外部熱連。

#### 更新紀錄

- 2026-12-27（新增 8 張寫實 3D 主題場地建置）：深夜捷運月台、改裝汽修廠、變電所機房、熱鬧夜市巷口、職業拳擊擂台館、工業風咖啡烘焙館、原木鋸木廠、現代化學實驗室全數複用既有 STG-001～STG-013 共 13 組 CC0 1K PBR 貼圖，`public/assets/stages/` 未新增任何檔案（仍為 44 檔）；新增程序化 DataTexture 併入 STG-PROC。各條目「修改說明」已補上新場地的複用位置，各場地引用的授權 ID 見 `src/stages/contracts.ts` 的 `licenseRefs`。

---

##### STG-001
- **ID**: STG-001
- **名稱**: Metal 049 A（拉絲不鏽鋼／鍍鋅鋼管 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Metal049A
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/shared/metal_brushed/color.jpg`, `public/assets/stages/shared/metal_brushed/normal.jpg`, `public/assets/stages/shared/metal_brushed/roughness.jpg`, `public/assets/stages/shared/metal_brushed/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼以最佳化離線打包體積；於商用開放式廚房、現代急診／手術室與高空鋼構工地共用。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：深夜捷運月台（驗票閘門、月台門框與護欄）、改裝汽修廠（鍍鉻工具與浪板牆）、變電所機房（染紅銅匯流排與護網）、熱鬧夜市巷口（不鏽鋼煎台）、職業拳擊擂台館（染黑照明桁架與圍繩扣環）、工業風咖啡烘焙館（義式咖啡機與吧台）、原木鋸木廠（圓鋸片）、現代化學實驗室（實驗台面）。

##### STG-002
- **ID**: STG-002
- **名稱**: Concrete 034（工業混凝土 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Concrete034
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/shared/concrete_industrial/color.jpg`, `public/assets/stages/shared/concrete_industrial/normal.jpg`, `public/assets/stages/shared/concrete_industrial/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×512），並以 JPEG 品質 84–88 重編碼最佳化體積；於火場倉庫與高空鋼構工地樓板共用。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：深夜捷運月台（隧道壁）、改裝汽修廠（油漬修車地坪）、變電所機房（預鑄防爆牆）、熱鬧夜市巷口（染深灰柏油路面）、職業拳擊擂台館（看台與牆基）、原木鋸木廠（染褐壓實泥地外圈）。

##### STG-003
- **ID**: STG-003
- **名稱**: Rust 004（鏽蝕鋼構與鋼筋 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Rust004
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/shared/rust_steel/color.jpg`, `public/assets/stages/shared/rust_steel/normal.jpg`, `public/assets/stages/shared/rust_steel/roughness.jpg`, `public/assets/stages/shared/rust_steel/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；於火場倉庫鋼桁架與高空鋼構工地堆放鋼材共用。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：改裝汽修廠（鋼構屋架與廢油桶）、熱鬧夜市巷口（鐵皮攤架）、原木鋸木廠（鏽蝕集塵風管）。

##### STG-004
- **ID**: STG-004
- **名稱**: Tiles 108（深灰工業防滑地磚 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Tiles108
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/floor_tile/color.jpg`, `public/assets/stages/kitchen/floor_tile/normal.jpg`, `public/assets/stages/kitchen/floor_tile/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房防滑地坪。

##### STG-005
- **ID**: STG-005
- **名稱**: Tiles 036（白色亮面地鐵磚牆 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Tiles036
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/subway_tile/color.jpg`, `public/assets/stages/kitchen/subway_tile/normal.jpg`, `public/assets/stages/kitchen/subway_tile/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房白色地鐵磚圍牆。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：深夜捷運月台（磁磚方柱與壁面）。

##### STG-006
- **ID**: STG-006
- **名稱**: Metal 058 C（帶氧化斑銅鍋金屬 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Metal058C
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/copper_oxidized/color.jpg`, `public/assets/stages/kitchen/copper_oxidized/normal.jpg`, `public/assets/stages/kitchen/copper_oxidized/roughness.jpg`, `public/assets/stages/kitchen/copper_oxidized/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房吊掛銅鍋與灶台湯鍋。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：工業風咖啡烘焙館（紅銅滾筒烘豆機與銅件）。

##### STG-007
- **ID**: STG-007
- **名稱**: Wood 049（實木砧板與竹製蒸籠紋理 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Wood049
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/wood_oak/color.jpg`, `public/assets/stages/kitchen/wood_oak/normal.jpg`, `public/assets/stages/kitchen/wood_oak/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房砧板與蒸籠。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：工業風咖啡烘焙館（染胡桃色人字拼地板與展示架）、原木鋸木廠（染紅褐木鋪板）。

##### STG-008
- **ID**: STG-008
- **名稱**: Bricks 059（風化紅磚牆 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Bricks059
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/warehouse/brick_wall/color.jpg`, `public/assets/stages/warehouse/brick_wall/normal.jpg`, `public/assets/stages/warehouse/brick_wall/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於火場倉庫外環紅磚牆與磚柱。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：熱鬧夜市巷口（騎樓街屋與人行道紅磚）、工業風咖啡烘焙館（紅磚承重牆柱）。

##### STG-009
- **ID**: STG-009
- **名稱**: Wood 066（燒焦木棧板紋理 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Wood066
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/warehouse/charred_wood/color.jpg`, `public/assets/stages/warehouse/charred_wood/normal.jpg`, `public/assets/stages/warehouse/charred_wood/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；於材質層深色調色呈現火場燒焦木棧板。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：原木鋸木廠（染紅褐色呈現原木樹皮與風化木梁）。

##### STG-010
- **ID**: STG-010
- **名稱**: Concrete 042 A（無縫醫療環氧樹脂地坪 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Concrete042A
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/operating_room/epoxy_floor/color.jpg`, `public/assets/stages/operating_room/epoxy_floor/normal.jpg`, `public/assets/stages/operating_room/epoxy_floor/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；於材質層調亮並設低粗糙度呈現醫療無縫環氧地坪。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：深夜捷運月台（染淺灰呈現拋光花崗岩地坪）、變電所機房（染深灰防靜電地坪）、現代化學實驗室（染潔白耐化環氧地坪）。

##### STG-011
- **ID**: STG-011
- **名稱**: Plaster 001（潔淨抗菌 HPL 醫療牆板 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Plaster001
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/operating_room/hpl_wall/color.jpg`, `public/assets/stages/operating_room/hpl_wall/normal.jpg`, `public/assets/stages/operating_room/hpl_wall/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於現代急診／手術室抗菌牆板與觀察走廊。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：職業拳擊擂台館（染米白呈現擂台帆布）、現代化學實驗室（潔淨室庫板）。

##### STG-012
- **ID**: STG-012
- **名稱**: Diamond Plate 008 C（防滑花紋鋼板 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/DiamondPlate008C
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/construction_site/diamond_plate/color.jpg`, `public/assets/stages/construction_site/diamond_plate/normal.jpg`, `public/assets/stages/construction_site/diamond_plate/roughness.jpg`, `public/assets/stages/construction_site/diamond_plate/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於高空鋼構工地外環防滑鋼板與鷹架踏板。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：變電所機房（鍍鋅菱形鋼板電纜溝蓋）。

##### STG-013
- **ID**: STG-013
- **名稱**: Painted Metal 004（紅色防鏽漆工字鋼 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/PaintedMetal004
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/construction_site/painted_steel_red/color.jpg`, `public/assets/stages/construction_site/painted_steel_red/normal.jpg`, `public/assets/stages/construction_site/painted_steel_red/roughness.jpg`, `public/assets/stages/construction_site/painted_steel_red/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於高空鋼構工地主工字鋼柱、封邊梁與頂環鋼梁。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：改裝汽修廠（紅漆舉升機與工具櫃）、變電所機房（只取 Normal／Roughness，色彩改用灰綠純色呈現變壓器散熱片）。

##### STG-PROC
- **ID**: STG-PROC
- **名稱**: 本專案程序化 3D 建築幾何、PMREM 環境場景與 DataTexture 貼圖
- **作者**: 本專案場地建置工作緒（原創程序化生成）
- **來源網址**: 本專案原始碼程序化生成（無外部來源）
- **授權**: CC0 1.0 Universal（與本專案一致，可自由離線打包）
- **使用檔案**: `src/stages/common/textures.ts`, `src/stages/common/env.ts`, `src/stages/common/arena.ts`, `src/stages/common/geometry.ts`, `src/stages/kitchen.ts`, `src/stages/warehouse.ts`, `src/stages/operatingRoom.ts`, `src/stages/constructionSite.ts`, `src/stages/common/proceduralTextures.ts`, `src/stages/common/particles.ts`, `src/stages/subwayStation.ts`, `src/stages/autoGarage.ts`, `src/stages/substation.ts`, `src/stages/nightMarket.ts`, `src/stages/boxingGym.ts`, `src/stages/coffeeRoastery.ts`, `src/stages/lumberMill.ts`, `src/stages/chemistryLab.ts`
- **修改說明**: 以決定性演算法（mulberry32）於執行期生成黃黑警戒線、無菌藍線、褪色演練線、積水／油漬粗糙度遮罩、工地尼龍安全網、心電圖／廚房點單螢幕、都市夜景等距天幕與摩天樓窗光、柔和粒子精靈以及四套 PMREM 環境反射面板場景。12 場地擴充（2026-12-27）新增：7 種邊界標示環（捷運導盲點陣、汽修／變電所黃黑斜紋、拳擊紅藍雙線、咖啡館黃銅飾條、鋸木廠粉筆放樣線、實驗室象限刻度、夜市虛線燈串）、5 種招牌／面板（偽文字燈箱與黑板豆單、捷運路線圖、配電盤儀表、光譜／波形螢幕、霓虹燈管直招）、七段數字顯示（列車倒數、回合計時鐘）、汗漬／油漬／積水粗糙度遮罩、拳擊賽徽、麻布袋與原木年輪截面、山林晴日等距天幕，以及八套新場地 PMREM 環境面板場景；全部以 createRng 決定性生成，邊長 ≤ 512。

## 3. 整合層新增資產（渲染、VFX、音效、UI）

整合層**沒有新增任何第三方素材檔**（無音檔、無貼圖、無字型）。12 職業 × 12 場地擴充（2026-12-27）同樣只新增原創程式碼。

### INT-PROC-VFX
- **ID**: INT-PROC-VFX
- **名稱**: 程序化打擊粒子特效（命中火花、塵煙、衝刺殘影、防禦／破防波紋、必殺技特效；12 職業主題粒子：火焰、水花、電擊、金屬震波、盾擊火花與盾震波、扳手火花、雷弧、疾風殘影、拳風爆擊、高壓蒸氣、木屑、低溫冰霧；地面區域：熱油池、濃煙、機油漬、電弧線圈、蒸氣幕、低溫冰霧場；投射物：熱油、高壓水柱與水龍、閃光震撼彈、電弧、蒸氣衝擊、液態氮瓶、急凍噴流；狀態光環：腎上腺素、霸體、低溫緩速、防禦強化）
- **作者**: 本專案「3D 渲染整合、鏡頭特效與 UI」工作緒（原創）；12 職業擴充由「12 職業場地 VFX、音效與選單 UI 整合升級」工作緒（原創）
- **來源網址**: 本專案原始碼（無外部來源）
- **授權**: CC0 1.0 Universal
- **使用檔案**: `src/vfx/`、`src/render/`
- **修改說明**: 以 Three.js 幾何原語、Sprite、InstancedMesh 與 additive 材質於執行期生成，物件池重用，未新增即時動態光源；不含血腥或斷肢表現。

### INT-PROC-SFX
- **ID**: INT-PROC-SFX
- **名稱**: Web Audio 程序化合成音效（打擊、格擋、破防、12 職業主題技能音色、新投射物／地面區域／狀態音色、必殺技、KO、回合提示、介面音效，以及 12 張場地各自的環境底噪濾波）
- **作者**: 本專案「3D 渲染整合、鏡頭特效與 UI」工作緒（原創）；12 職業擴充由「12 職業場地 VFX、音效與選單 UI 整合升級」工作緒（原創）
- **來源網址**: 本專案原始碼（無外部來源）
- **授權**: CC0 1.0 Universal
- **使用檔案**: `src/audio/`
- **修改說明**: 以 OscillatorNode、噪聲 AudioBuffer、BiquadFilter 與包絡即時合成，無錄音素材、無外部音檔、無真人語音。

### INT-UI
- **ID**: INT-UI
- **名稱**: 選單、HUD 與樣式（標題頁、12 職業選角列、12 場地選擇網格、12 職業出招表分頁、全部狀態膠囊）
- **作者**: 本專案「3D 渲染整合、鏡頭特效與 UI」工作緒（原創）；12 職業擴充由「12 職業場地 VFX、音效與選單 UI 整合升級」工作緒（原創）
- **來源網址**: 本專案原始碼（無外部來源）
- **授權**: CC0 1.0 Universal
- **使用檔案**: `src/ui/`、`src/styles/`、`index.html`
- **修改說明**: 字型使用作業系統內建字型（Noto Sans TC／PingFang TC／Microsoft JhengHei／system-ui），不打包、不外連網路字型；職業與場地徽記以 CSS 色票與漸層繪製，無圖檔。

### INT-WEBAPP
- **ID**: INT-WEBAPP
- **名稱**: 加入主畫面 Web App 原創圖示與 manifest（深色圓角底、橘色競技場圓環、12 色職業刻點與兩道交錯打擊斬痕；apple-touch-icon 180×180、any 192×192／512×512、maskable 192×192／512×512）
- **作者**: 本專案「行動裝置加入主畫面原生體驗與 Android／iOS 動畫教學」工作緒（原創）
- **來源網址**: 本專案原始碼（無外部來源）
- **授權**: CC0 1.0 Universal
- **使用檔案**: `public/icons/icon-180.png`、`public/icons/icon-192.png`、`public/icons/icon-512.png`、`public/icons/icon-maskable-192.png`、`public/icons/icon-maskable-512.png`、`public/manifest.webmanifest`（產生器：`scripts/generate-icons.mjs`）
- **修改說明**: 以 `node scripts/generate-icons.mjs` 用 Node 內建 zlib 逐像素 4×4 超取樣繪製並編碼 PNG，可重現（`--check` 比對像素）；maskable 圖樣全部落在中心 80% 安全區內。manifest 以相對路徑（`./`、`./icons/…`）引用，主題色與背景色 `#0b0d12`。不含任何第三方圖檔、字型或商標，不引入 Service Worker。

## 4. 隨建置打包的開源程式庫

### LIB-THREE
- **ID**: LIB-THREE
- **名稱**: three.js r188（`three@0.188.0`，含 `examples/jsm` 的 GLTFLoader、SkeletonUtils、BufferGeometryUtils、RoomEnvironment）
- **作者**: three.js authors
- **來源網址**: https://github.com/mrdoob/three.js
- **授權**: MIT License（Copyright © 2010-2026 three.js authors；全文見 `node_modules/three/LICENSE`）
- **使用檔案**: 建置時由 Vite 打包進 `dist/assets/*.js`

### LIB-MESHOPT
- **ID**: LIB-MESHOPT
- **名稱**: meshoptimizer（meshoptimizer 1.3）
- **作者**: Arseny Kapoulkine
- **來源網址**: https://github.com/zeux/meshoptimizer
- **授權**: MIT License（Copyright (C) 2016-2026, Arseny Kapoulkine）
- **使用檔案**: 素材管線曾用於壓縮與解壓 `public/assets/characters/anims/ual_core.glb`；目前所有 GLB 皆為未壓縮的標準 glTF，執行期不打包 `meshopt_decoder.module.js`

### LIB-QR
- **ID**: LIB-QR
- **名稱**: qr（`qr@0.7.2`，零相依純 JS QR Code 生成與解碼器）
- **作者**: Paul Miller（https://paulmillr.com）
- **來源網址**: https://github.com/paulmillr/qr
- **授權**: MIT License（原套件為 MIT OR Apache-2.0 雙授權，本專案依授權條款選用 MIT；Copyright (c) 2023 Paul Miller (https://paulmillr.com)；全文見 `node_modules/qr/LICENSE-MIT`）
- **使用檔案**: 僅於 `src/ui/qr/qrSvg.ts`（`qr`）與 `src/ui/qr/scanner.ts`（動態 `import('qr/decode.js')`）引用，零 WASM、零 Web Worker；建置時由 Vite 打包進 `dist/assets/*.js`（`decode.js` 拆為獨立按需 chunk）

開發用工具（TypeScript、Vite、Vitest、Playwright、@types/*）只在建置與測試時使用，不會隨遊戲散布。

### 4.1 MIT 授權全文

建置時的壓縮會移除原始碼內的 `@license` 註解，因此 three.js、meshoptimizer 與 qr 的版權與授權聲明以本節全文隨產物散布：`public/LICENSES.md` 是本檔的逐字副本，Vite 建置時會複製成 `dist/LICENSES.md`（`test/game/licenses.test.ts` 會檢查兩份內容一致）。

#### three.js（LIB-THREE）

```text
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

#### meshoptimizer（LIB-MESHOPT）

```text
MIT License

Copyright (C) 2016-2026, by Arseny Kapoulkine

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

#### qr（LIB-QR）

```text
The MIT License (MIT)

Copyright (c) 2023 Paul Miller (https://paulmillr.com)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the “Software”), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
