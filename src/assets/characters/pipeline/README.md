# 角色資產離線處理管線（`src/assets/characters/pipeline/`）

本目錄紀錄從合法 CC0 來源下載、裁剪、貼圖最佳化到產出 `public/assets/characters/` 的可重現步驟。所有下載原始檔皆放置於已 `.gitignore` 的 `raw/` 目錄，不進入版控，亦不修改 `package.json`。

## 1. 來源與授權核對

| 素材 | 來源頁面 | 授權 |
| --- | --- | --- |
| Universal Base Characters (Standard) | `quaternius.itch.io/universal-base-characters` | CC0 1.0（核對 `License_Standard.txt`） |
| Universal Animation Library (Standard) | `quaternius.itch.io/universal-animation-library` | CC0 1.0（核對 `License.txt`） |
| Poly Haven 1K PBR Textures (`cotton_jersey`, `denim_fabric`, `leather_white`, `metal_plate_02`, `weathered_pvc_tank`) | `polyhaven.com/textures` | CC0 1.0（詳見 `licenses/characters.md`） |

## 2. 重現建置步驟

所有指令皆於工作樹根目錄執行（`npm_config_cache` 指向 `raw/.npm`，不寫入工作樹外路徑）：

```bash
# (1) 處理 5 組 Poly Haven 1K PBR 貼圖（統一 1024x1024、中性灰階化 basecolor、輸出至 public/assets/characters/textures/）
python3 src/assets/characters/pipeline/process-textures.py

# (2) 修正 UBC glTF 斷裂貼圖 URI、改用 OpenGL 法線與淺色基準皮膚、清除多餘 UV/頂點色並縮放內嵌貼圖至 1K/512/256
python3 src/assets/characters/pipeline/stage-ubc.py

# (3) 剝除 UAL1_Standard.glb 人偶網格與非格鬥動畫，保留 65 根骨骼與 27 條格鬥／移動／受擊動畫
node src/assets/characters/pipeline/strip-ual.mjs

# (4) 打包與最佳化 GLB（基礎人形保留未量化真實公尺座標以便蒙皮外殼計算；動畫庫啟用 resample + meshopt）
npm_config_cache=src/assets/characters/pipeline/raw/.npm npx --yes @gltf-transform/cli optimize \
  src/assets/characters/pipeline/raw/staged/ubc_male/ubc_male.gltf \
  public/assets/characters/base/ubc_male.glb \
  --compress false --texture-compress false --simplify false --join false --flatten false --instance false

npm_config_cache=src/assets/characters/pipeline/raw/.npm npx --yes @gltf-transform/cli optimize \
  src/assets/characters/pipeline/raw/staged/ubc_female/ubc_female.gltf \
  public/assets/characters/base/ubc_female.glb \
  --compress false --texture-compress false --simplify false --join false --flatten false --instance false

npm_config_cache=src/assets/characters/pipeline/raw/.npm npx --yes @gltf-transform/cli optimize \
  src/assets/characters/pipeline/raw/staged/ual_core_raw.glb \
  public/assets/characters/anims/ual_core.glb \
  --compress meshopt --texture-compress false --simplify false --join false --flatten false --instance false --prune false

# (5) 離線驗證 manifest、檔案存在、無外部熱連、GLB/貼圖預算與授權紀錄
npm_config_cache=src/assets/characters/pipeline/raw/.npm npx --yes tsx src/assets/characters/pipeline/verify-assets.mjs
```
