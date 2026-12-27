# 3D 角色資產授權清單（`licenses/characters.md`）

本文件逐筆登錄 `public/assets/characters/` 與 `src/assets/characters/` 所使用之全部第三方 3D 模型、骨骼動畫、PBR 貼圖與本專案原創程序化幾何之來源與授權。所有外部素材皆為 **CC0 1.0 Universal（公眾領域貢獻）**，已完整離線打包於專案內，無任何執行期外部 URL 熱連，且不使用 Mixamo 衍生素材。

---

## 條目明細

### 1. `quaternius-ubc`

- **ID**: `quaternius-ubc`
- **名稱**: Universal Base Characters (Standard)
- **作者**: Quaternius (Tomás Laulhé)
- **來源網址**: https://quaternius.itch.io/universal-base-characters （官網頁面：https://quaternius.com/packs/universalbasecharacters.html）
- **授權**: CC0 1.0 Universal (CC0 1.0) — 已核對原始壓縮包內 `License_Standard.txt`
- **使用檔案**:
  - `public/assets/characters/base/ubc_male.glb`
  - `public/assets/characters/base/ubc_female.glb`
- **修改說明**: 由官方 `Base Characters/Godot - UE/Superhero_Male_FullBody.gltf` 與 `Superhero_Female_FullBody.gltf` 轉檔離線打包。修正原始檔中 `_png.png` 貼圖檔名拼寫錯誤、改用同包 `Normals Unity - Godot/` OpenGL 法線貼圖與淺色基準皮膚貼圖以便多角色著色、將皮膚粗糙度圖封裝為標準 glTF ORM 通道、移除未使用的額外 UV/頂點色屬性、將內嵌貼圖縮放最佳化為 1024×1024／512×512／256×256 JPEG，並以 `@gltf-transform/cli` 執行去重、焊接與裁剪。保留原始 65 根標準骨骼層級與權重（每頂點 ≤ 4）。

### 2. `quaternius-ual`

- **ID**: `quaternius-ual`
- **名稱**: Universal Animation Library (Standard)
- **作者**: Quaternius (Tomás Laulhé)
- **來源網址**: https://quaternius.itch.io/universal-animation-library （官網頁面：https://quaternius.com/packs/universalanimationlibrary.html）
- **授權**: CC0 1.0 Universal (CC0 1.0) — 已核對原始壓縮包內 `License.txt`
- **使用檔案**:
  - `public/assets/characters/anims/ual_core.glb`
- **修改說明**: 由官方 `Unreal-Godot/UAL1_Standard.glb` 裁剪而得。移除人偶網格、材質與皮膚資料，僅保留與 UBC 共用之 65 根骨骼節點與 27 條格鬥／移動／跳躍／閃避／受擊／倒地相關動畫軌道，並以 `@gltf-transform/cli` 進行關鍵幀重採樣。原先另以 `EXT_meshopt_compression` 壓縮；為相容網頁預覽的 Content-Security-Policy（禁止 WebAssembly），已以 `@gltf-transform/core` 無損解壓為標準 glTF（動畫數值逐值比對差異為 0），執行期不需解碼器。

### 3. `ph-cotton-jersey`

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

### 4. `ph-denim-fabric`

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

### 5. `ph-leather-white`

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

### 6. `ph-metal-plate-02`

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

### 7. `ph-weathered-pvc-tank`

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

### 8. `project-procedural-props`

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
