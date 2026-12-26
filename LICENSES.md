# 授權總表（LICENSES.md）

本專案「職業競技場 3D 格鬥」為純前端網頁遊戲。所有 3D 模型、骨骼動畫、PBR 貼圖與程式碼資產皆**離線打包**於專案內，執行期不連線任何 CDN 或外部網址。

本檔由「3D 渲染整合、鏡頭特效與 UI」工作緒彙整，來源如下：

- 角色資產：[`licenses/characters.md`](licenses/characters.md)（8 筆，全部 CC0 1.0）
- 場地資產：[`licenses/stages.md`](licenses/stages.md)（14 筆，全部 CC0 1.0）
- 整合層（渲染、VFX、音效、UI）：本檔第 3 節
- 隨建置打包的開源程式庫：本檔第 4 節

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
| 角色 | `project-procedural-props` | 四職業程序化 PBR 裝備道具與蒙皮服裝外殼件 | 本專案開發團隊（原創） | CC0 1.0 Universal (CC0 1.0) | 本專案原始碼（無外部下載連結） | `src/assets/characters/props/chefProps.ts`<br>`src/assets/characters/props/firefighterProps.ts`<br>`src/assets/characters/props/surgeonProps.ts`<br>`src/assets/characters/props/workerProps.ts`<br>`src/assets/characters/outfits/shellBuilder.ts` |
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
| 場地 | `STG-PROC` | 本專案程序化 3D 建築幾何、PMREM 環境場景與 DataTexture 貼圖 | 本專案場地建置工作緒（原創程序化生成） | CC0 1.0 Universal（與本專案一致，可自由離線打包） | 本專案原始碼程序化生成（無外部來源） | `src/stages/common/textures.ts`<br>`src/stages/common/env.ts`<br>`src/stages/common/arena.ts`<br>`src/stages/common/geometry.ts`<br>`src/stages/kitchen.ts`<br>`src/stages/warehouse.ts`<br>`src/stages/operatingRoom.ts`<br>`src/stages/constructionSite.ts` |
| 整合層 | `INT-PROC-VFX` | 程序化打擊粒子特效 | 本專案（原創） | CC0 1.0 | 本專案原始碼 | `src/vfx/` |
| 整合層 | `INT-PROC-SFX` | Web Audio 程序化合成音效 | 本專案（原創） | CC0 1.0 | 本專案原始碼 | `src/audio/` |
| 整合層 | `INT-UI` | 選單、HUD 與樣式（系統字型，不打包字型檔） | 本專案（原創） | CC0 1.0 | 本專案原始碼 | `src/ui/`<br>`src/styles/`<br>`index.html` |
| 程式庫 | `LIB-THREE` | three.js（含 examples/jsm：GLTFLoader、SkeletonUtils、BufferGeometryUtils、RoomEnvironment） | three.js authors | MIT | https://github.com/mrdoob/three.js | `node_modules/three/`（建置時打包進 `dist/`） |
| 程式庫 | `LIB-MESHOPT` | meshoptimizer（素材管線處理動畫庫時使用） | Arseny Kapoulkine | MIT | https://github.com/zeux/meshoptimizer | 僅素材管線使用；執行期不打包解碼器（網頁預覽 CSP 禁止 WebAssembly） |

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
- **修改說明**: 下載 Poly Haven 1K JPG（`Diffuse`、`nor_gl`、`arm`）。將原圖 1024×1025 統一調整為標準 1024×1024；`basecolor` 經去飽和並亮度正規化為中性淺灰以利四職業服裝色票著色，`normal`（OpenGL +Y）與 `orm`（R=AO、G=Roughness、B=Metalness）維持線性空間並最佳化 JPEG 壓縮。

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
- **名稱**: 四職業程序化 PBR 裝備道具與蒙皮服裝外殼件
- **作者**: 本專案開發團隊（原創）
- **來源網址**: 本專案原始碼（無外部下載連結）
- **授權**: CC0 1.0 Universal (CC0 1.0)
- **使用檔案**:
  - `src/assets/characters/props/chefProps.ts`
  - `src/assets/characters/props/firefighterProps.ts`
  - `src/assets/characters/props/surgeonProps.ts`
  - `src/assets/characters/props/workerProps.ts`
  - `src/assets/characters/outfits/shellBuilder.ts`
- **修改說明**: 以 Three.js 幾何原語（Lathe、Extrude、Tube、Cylinder、Box、Sphere）程序化建構四職業共 14 件寫實裝備道具（鍋鏟、碳鋼鐵鍋、廚師帽、消防斧、高壓水槍瞄子、背負水箱、消防頭盔、手術刀、AED 電擊板、腎上腺素筆、聽診器、大鐵鎚、衝擊電鑽、安全帽）與身體外推蒙皮服裝外殼，皆為原創且不含過度血腥表現。

### 2.2 場地資產（摘自 `licenses/stages.md`）

本文件詳實記錄 `public/assets/stages/` 內所有離線打包之第三方 CC0 PBR 貼圖素材與本專案程序化場地資產。所有第三方素材皆採 CC0 1.0 Universal 公眾領域貢獻授權，隨專案離線打包，執行期零外部熱連。

---

##### STG-001
- **ID**: STG-001
- **名稱**: Metal 049 A（拉絲不鏽鋼／鍍鋅鋼管 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Metal049A
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/shared/metal_brushed/color.jpg`, `public/assets/stages/shared/metal_brushed/normal.jpg`, `public/assets/stages/shared/metal_brushed/roughness.jpg`, `public/assets/stages/shared/metal_brushed/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼以最佳化離線打包體積；於商用開放式廚房、現代急診／手術室與高空鋼構工地共用。

##### STG-002
- **ID**: STG-002
- **名稱**: Concrete 034（工業混凝土 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Concrete034
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/shared/concrete_industrial/color.jpg`, `public/assets/stages/shared/concrete_industrial/normal.jpg`, `public/assets/stages/shared/concrete_industrial/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×512），並以 JPEG 品質 84–88 重編碼最佳化體積；於火場倉庫與高空鋼構工地樓板共用。

##### STG-003
- **ID**: STG-003
- **名稱**: Rust 004（鏽蝕鋼構與鋼筋 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Rust004
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/shared/rust_steel/color.jpg`, `public/assets/stages/shared/rust_steel/normal.jpg`, `public/assets/stages/shared/rust_steel/roughness.jpg`, `public/assets/stages/shared/rust_steel/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；於火場倉庫鋼桁架與高空鋼構工地堆放鋼材共用。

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
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房白色地鐵磚圍牆。

##### STG-006
- **ID**: STG-006
- **名稱**: Metal 058 C（帶氧化斑銅鍋金屬 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Metal058C
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/copper_oxidized/color.jpg`, `public/assets/stages/kitchen/copper_oxidized/normal.jpg`, `public/assets/stages/kitchen/copper_oxidized/roughness.jpg`, `public/assets/stages/kitchen/copper_oxidized/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房吊掛銅鍋與灶台湯鍋。

##### STG-007
- **ID**: STG-007
- **名稱**: Wood 049（實木砧板與竹製蒸籠紋理 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Wood049
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/wood_oak/color.jpg`, `public/assets/stages/kitchen/wood_oak/normal.jpg`, `public/assets/stages/kitchen/wood_oak/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房砧板與蒸籠。

##### STG-008
- **ID**: STG-008
- **名稱**: Bricks 059（風化紅磚牆 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Bricks059
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/warehouse/brick_wall/color.jpg`, `public/assets/stages/warehouse/brick_wall/normal.jpg`, `public/assets/stages/warehouse/brick_wall/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於火場倉庫外環紅磚牆與磚柱。

##### STG-009
- **ID**: STG-009
- **名稱**: Wood 066（燒焦木棧板紋理 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Wood066
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/warehouse/charred_wood/color.jpg`, `public/assets/stages/warehouse/charred_wood/normal.jpg`, `public/assets/stages/warehouse/charred_wood/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；於材質層深色調色呈現火場燒焦木棧板。

##### STG-010
- **ID**: STG-010
- **名稱**: Concrete 042 A（無縫醫療環氧樹脂地坪 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Concrete042A
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/operating_room/epoxy_floor/color.jpg`, `public/assets/stages/operating_room/epoxy_floor/normal.jpg`, `public/assets/stages/operating_room/epoxy_floor/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；於材質層調亮並設低粗糙度呈現醫療無縫環氧地坪。

##### STG-011
- **ID**: STG-011
- **名稱**: Plaster 001（潔淨抗菌 HPL 醫療牆板 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Plaster001
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/operating_room/hpl_wall/color.jpg`, `public/assets/stages/operating_room/hpl_wall/normal.jpg`, `public/assets/stages/operating_room/hpl_wall/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於現代急診／手術室抗菌牆板與觀察走廊。

##### STG-012
- **ID**: STG-012
- **名稱**: Diamond Plate 008 C（防滑花紋鋼板 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/DiamondPlate008C
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/construction_site/diamond_plate/color.jpg`, `public/assets/stages/construction_site/diamond_plate/normal.jpg`, `public/assets/stages/construction_site/diamond_plate/roughness.jpg`, `public/assets/stages/construction_site/diamond_plate/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於高空鋼構工地外環防滑鋼板與鷹架踏板。

##### STG-013
- **ID**: STG-013
- **名稱**: Painted Metal 004（紅色防鏽漆工字鋼 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/PaintedMetal004
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/construction_site/painted_steel_red/color.jpg`, `public/assets/stages/construction_site/painted_steel_red/normal.jpg`, `public/assets/stages/construction_site/painted_steel_red/roughness.jpg`, `public/assets/stages/construction_site/painted_steel_red/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於高空鋼構工地主工字鋼柱、封邊梁與頂環鋼梁。

##### STG-PROC
- **ID**: STG-PROC
- **名稱**: 本專案程序化 3D 建築幾何、PMREM 環境場景與 DataTexture 貼圖
- **作者**: 本專案場地建置工作緒（原創程序化生成）
- **來源網址**: 本專案原始碼程序化生成（無外部來源）
- **授權**: CC0 1.0 Universal（與本專案一致，可自由離線打包）
- **使用檔案**: `src/stages/common/textures.ts`, `src/stages/common/env.ts`, `src/stages/common/arena.ts`, `src/stages/common/geometry.ts`, `src/stages/kitchen.ts`, `src/stages/warehouse.ts`, `src/stages/operatingRoom.ts`, `src/stages/constructionSite.ts`
- **修改說明**: 以決定性演算法（mulberry32）於執行期生成黃黑警戒線、無菌藍線、褪色演練線、積水／油漬粗糙度遮罩、工地尼龍安全網、心電圖／廚房點單螢幕、都市夜景等距天幕與摩天樓窗光、柔和粒子精靈以及四套 PMREM 環境反射面板場景。

## 3. 整合層新增資產（渲染、VFX、音效、UI）

本階段**沒有新增任何第三方素材檔**（無音檔、無貼圖、無字型）。

### INT-PROC-VFX
- **ID**: INT-PROC-VFX
- **名稱**: 程序化打擊粒子特效（命中火花、塵煙、衝刺殘影、防禦／破防波紋、熱油池與烈焰、高壓水柱與濃煙、AED 電弧與腎上腺素光暈、重鎚衝擊波與電鑽火花、必殺技特效）
- **作者**: 本專案「3D 渲染整合、鏡頭特效與 UI」工作緒（原創）
- **來源網址**: 本專案原始碼（無外部來源）
- **授權**: CC0 1.0 Universal
- **使用檔案**: `src/vfx/`、`src/render/`
- **修改說明**: 以 Three.js 幾何原語、Sprite、InstancedMesh 與 additive 材質於執行期生成，物件池重用；不含血腥或斷肢表現。

### INT-PROC-SFX
- **ID**: INT-PROC-SFX
- **名稱**: Web Audio 程序化合成音效（打擊、格擋、破防、四職業技能、必殺技、KO、回合提示、介面音效）
- **作者**: 本專案「3D 渲染整合、鏡頭特效與 UI」工作緒（原創）
- **來源網址**: 本專案原始碼（無外部來源）
- **授權**: CC0 1.0 Universal
- **使用檔案**: `src/audio/`
- **修改說明**: 以 OscillatorNode、噪聲 AudioBuffer、BiquadFilter 與包絡即時合成，無錄音素材、無真人語音。

### INT-UI
- **ID**: INT-UI
- **名稱**: 選單、HUD 與樣式
- **作者**: 本專案「3D 渲染整合、鏡頭特效與 UI」工作緒（原創）
- **來源網址**: 本專案原始碼（無外部來源）
- **授權**: CC0 1.0 Universal
- **使用檔案**: `src/ui/`、`src/styles/`、`index.html`
- **修改說明**: 字型使用作業系統內建字型（Noto Sans TC／PingFang TC／Microsoft JhengHei／system-ui），不打包、不外連網路字型。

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

開發用工具（TypeScript、Vite、Vitest、Playwright、@types/*）只在建置與測試時使用，不會隨遊戲散布。

### 4.1 MIT 授權全文

建置時的壓縮會移除原始碼內的 `@license` 註解，因此 three.js 與 meshoptimizer 的版權與授權聲明以本節全文隨產物散布：`public/LICENSES.md` 是本檔的逐字副本，Vite 建置時會複製成 `dist/LICENSES.md`（`test/game/licenses.test.ts` 會檢查兩份內容一致）。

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
