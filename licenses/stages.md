# 場地素材授權紀錄（`licenses/stages.md`）

本文件詳實記錄 `public/assets/stages/` 內所有離線打包之第三方 CC0 PBR 貼圖素材與本專案程序化場地資產。所有第三方素材皆採 CC0 1.0 Universal 公眾領域貢獻授權，隨專案離線打包，執行期零外部熱連。

## 更新紀錄

- 2026-12-27（新增 8 張寫實 3D 主題場地建置）：深夜捷運月台、改裝汽修廠、變電所機房、熱鬧夜市巷口、職業拳擊擂台館、工業風咖啡烘焙館、原木鋸木廠、現代化學實驗室全數複用既有 STG-001～STG-013 共 13 組 CC0 1K PBR 貼圖，`public/assets/stages/` 未新增任何檔案（仍為 44 檔）；新增程序化 DataTexture 併入 STG-PROC。各條目「修改說明」已補上新場地的複用位置，各場地引用的授權 ID 見 `src/stages/contracts.ts` 的 `licenseRefs`。

---

### STG-001
- **ID**: STG-001
- **名稱**: Metal 049 A（拉絲不鏽鋼／鍍鋅鋼管 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Metal049A
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/shared/metal_brushed/color.jpg`, `public/assets/stages/shared/metal_brushed/normal.jpg`, `public/assets/stages/shared/metal_brushed/roughness.jpg`, `public/assets/stages/shared/metal_brushed/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼以最佳化離線打包體積；於商用開放式廚房、現代急診／手術室與高空鋼構工地共用。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：深夜捷運月台（驗票閘門、月台門框與護欄）、改裝汽修廠（鍍鉻工具與浪板牆）、變電所機房（染紅銅匯流排與護網）、熱鬧夜市巷口（不鏽鋼煎台）、職業拳擊擂台館（染黑照明桁架與圍繩扣環）、工業風咖啡烘焙館（義式咖啡機與吧台）、原木鋸木廠（圓鋸片）、現代化學實驗室（實驗台面）。

### STG-002
- **ID**: STG-002
- **名稱**: Concrete 034（工業混凝土 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Concrete034
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/shared/concrete_industrial/color.jpg`, `public/assets/stages/shared/concrete_industrial/normal.jpg`, `public/assets/stages/shared/concrete_industrial/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×512），並以 JPEG 品質 84–88 重編碼最佳化體積；於火場倉庫與高空鋼構工地樓板共用。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：深夜捷運月台（隧道壁）、改裝汽修廠（油漬修車地坪）、變電所機房（預鑄防爆牆）、熱鬧夜市巷口（染深灰柏油路面）、職業拳擊擂台館（看台與牆基）、原木鋸木廠（染褐壓實泥地外圈）。

### STG-003
- **ID**: STG-003
- **名稱**: Rust 004（鏽蝕鋼構與鋼筋 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Rust004
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/shared/rust_steel/color.jpg`, `public/assets/stages/shared/rust_steel/normal.jpg`, `public/assets/stages/shared/rust_steel/roughness.jpg`, `public/assets/stages/shared/rust_steel/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；於火場倉庫鋼桁架與高空鋼構工地堆放鋼材共用。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：改裝汽修廠（鋼構屋架與廢油桶）、熱鬧夜市巷口（鐵皮攤架）、原木鋸木廠（鏽蝕集塵風管）。

### STG-004
- **ID**: STG-004
- **名稱**: Tiles 108（深灰工業防滑地磚 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Tiles108
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/floor_tile/color.jpg`, `public/assets/stages/kitchen/floor_tile/normal.jpg`, `public/assets/stages/kitchen/floor_tile/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房防滑地坪。

### STG-005
- **ID**: STG-005
- **名稱**: Tiles 036（白色亮面地鐵磚牆 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Tiles036
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/subway_tile/color.jpg`, `public/assets/stages/kitchen/subway_tile/normal.jpg`, `public/assets/stages/kitchen/subway_tile/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房白色地鐵磚圍牆。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：深夜捷運月台（磁磚方柱與壁面）。

### STG-006
- **ID**: STG-006
- **名稱**: Metal 058 C（帶氧化斑銅鍋金屬 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Metal058C
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/copper_oxidized/color.jpg`, `public/assets/stages/kitchen/copper_oxidized/normal.jpg`, `public/assets/stages/kitchen/copper_oxidized/roughness.jpg`, `public/assets/stages/kitchen/copper_oxidized/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房吊掛銅鍋與灶台湯鍋。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：工業風咖啡烘焙館（紅銅滾筒烘豆機與銅件）。

### STG-007
- **ID**: STG-007
- **名稱**: Wood 049（實木砧板與竹製蒸籠紋理 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Wood049
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/kitchen/wood_oak/color.jpg`, `public/assets/stages/kitchen/wood_oak/normal.jpg`, `public/assets/stages/kitchen/wood_oak/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於商用開放式廚房砧板與蒸籠。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：工業風咖啡烘焙館（染胡桃色人字拼地板與展示架）、原木鋸木廠（染紅褐木鋪板）。

### STG-008
- **ID**: STG-008
- **名稱**: Bricks 059（風化紅磚牆 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Bricks059
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/warehouse/brick_wall/color.jpg`, `public/assets/stages/warehouse/brick_wall/normal.jpg`, `public/assets/stages/warehouse/brick_wall/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於火場倉庫外環紅磚牆與磚柱。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：熱鬧夜市巷口（騎樓街屋與人行道紅磚）、工業風咖啡烘焙館（紅磚承重牆柱）。

### STG-009
- **ID**: STG-009
- **名稱**: Wood 066（燒焦木棧板紋理 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Wood066
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/warehouse/charred_wood/color.jpg`, `public/assets/stages/warehouse/charred_wood/normal.jpg`, `public/assets/stages/warehouse/charred_wood/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；於材質層深色調色呈現火場燒焦木棧板。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：原木鋸木廠（染紅褐色呈現原木樹皮與風化木梁）。

### STG-010
- **ID**: STG-010
- **名稱**: Concrete 042 A（無縫醫療環氧樹脂地坪 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Concrete042A
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/operating_room/epoxy_floor/color.jpg`, `public/assets/stages/operating_room/epoxy_floor/normal.jpg`, `public/assets/stages/operating_room/epoxy_floor/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；於材質層調亮並設低粗糙度呈現醫療無縫環氧地坪。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：深夜捷運月台（染淺灰呈現拋光花崗岩地坪）、變電所機房（染深灰防靜電地坪）、現代化學實驗室（染潔白耐化環氧地坪）。

### STG-011
- **ID**: STG-011
- **名稱**: Plaster 001（潔淨抗菌 HPL 醫療牆板 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/Plaster001
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/operating_room/hpl_wall/color.jpg`, `public/assets/stages/operating_room/hpl_wall/normal.jpg`, `public/assets/stages/operating_room/hpl_wall/roughness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness 三張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於現代急診／手術室抗菌牆板與觀察走廊。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：職業拳擊擂台館（染米白呈現擂台帆布）、現代化學實驗室（潔淨室庫板）。

### STG-012
- **ID**: STG-012
- **名稱**: Diamond Plate 008 C（防滑花紋鋼板 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/DiamondPlate008C
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/construction_site/diamond_plate/color.jpg`, `public/assets/stages/construction_site/diamond_plate/normal.jpg`, `public/assets/stages/construction_site/diamond_plate/roughness.jpg`, `public/assets/stages/construction_site/diamond_plate/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於高空鋼構工地外環防滑鋼板與鷹架踏板。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：變電所機房（鍍鋅菱形鋼板電纜溝蓋）。

### STG-013
- **ID**: STG-013
- **名稱**: Painted Metal 004（紅色防鏽漆工字鋼 PBR 貼圖組）
- **作者**: Lennart Demes (ambientCG)
- **來源網址**: https://ambientcg.com/a/PaintedMetal004
- **授權**: CC0 1.0 Universal (https://creativecommons.org/publicdomain/zero/1.0/)
- **使用檔案**: `public/assets/stages/construction_site/painted_steel_red/color.jpg`, `public/assets/stages/construction_site/painted_steel_red/normal.jpg`, `public/assets/stages/construction_site/painted_steel_red/roughness.jpg`, `public/assets/stages/construction_site/painted_steel_red/metalness.jpg`
- **修改說明**: 自 ambientCG 1K-JPG 壓縮包僅擷取 Color、NormalGL、Roughness、Metalness 四張貼圖（維持 1024×1024），並以 JPEG 品質 84–88 重編碼最佳化體積；用於高空鋼構工地主工字鋼柱、封邊梁與頂環鋼梁。12 場地擴充（2026-12-27）不新增檔案，另於材質層著色／調粗糙度複用於：改裝汽修廠（紅漆舉升機與工具櫃）、變電所機房（只取 Normal／Roughness，色彩改用灰綠純色呈現變壓器散熱片）。

### STG-PROC
- **ID**: STG-PROC
- **名稱**: 本專案程序化 3D 建築幾何、PMREM 環境場景與 DataTexture 貼圖
- **作者**: 本專案場地建置工作緒（原創程序化生成）
- **來源網址**: 本專案原始碼程序化生成（無外部來源）
- **授權**: CC0 1.0 Universal（與本專案一致，可自由離線打包）
- **使用檔案**: `src/stages/common/textures.ts`, `src/stages/common/env.ts`, `src/stages/common/arena.ts`, `src/stages/common/geometry.ts`, `src/stages/kitchen.ts`, `src/stages/warehouse.ts`, `src/stages/operatingRoom.ts`, `src/stages/constructionSite.ts`, `src/stages/common/proceduralTextures.ts`, `src/stages/common/particles.ts`, `src/stages/subwayStation.ts`, `src/stages/autoGarage.ts`, `src/stages/substation.ts`, `src/stages/nightMarket.ts`, `src/stages/boxingGym.ts`, `src/stages/coffeeRoastery.ts`, `src/stages/lumberMill.ts`, `src/stages/chemistryLab.ts`
- **修改說明**: 以決定性演算法（mulberry32）於執行期生成黃黑警戒線、無菌藍線、褪色演練線、積水／油漬粗糙度遮罩、工地尼龍安全網、心電圖／廚房點單螢幕、都市夜景等距天幕與摩天樓窗光、柔和粒子精靈以及四套 PMREM 環境反射面板場景。12 場地擴充（2026-12-27）新增：7 種邊界標示環（捷運導盲點陣、汽修／變電所黃黑斜紋、拳擊紅藍雙線、咖啡館黃銅飾條、鋸木廠粉筆放樣線、實驗室象限刻度、夜市虛線燈串）、5 種招牌／面板（偽文字燈箱與黑板豆單、捷運路線圖、配電盤儀表、光譜／波形螢幕、霓虹燈管直招）、七段數字顯示（列車倒數、回合計時鐘）、汗漬／油漬／積水粗糙度遮罩、拳擊賽徽、麻布袋與原木年輪截面、山林晴日等距天幕，以及八套新場地 PMREM 環境面板場景；全部以 createRng 決定性生成，邊長 ≤ 512。
