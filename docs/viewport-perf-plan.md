# 行動跑版根治 × 跨模組效能最佳化：實作計畫與介面契約

基準：`aa5d0e4`（worktree 快照 `5860b2a`）。開工前已實跑 `npm run typecheck` exit 0、`npm test` 46 檔 468 項全過。
架構師已先把下列簽名寫進 `src/game/contracts.ts` 與 `src/types/stage.ts`；目前 typecheck 只剩 4 個「缺成員」錯誤，
分別由兩位工程師補上（渲染 3 個：`renderer.ts`、`battleView.ts`、`stages/index.ts`；介面 1 個：`ui/index.ts`）。

順序：**A 渲染效能工程師 → B 行動介面工程師 → C 審查者 → 架構師最終門檻**。B 依賴 A 的 `src/render/viewport.ts` 與 `BattleView` 新方法。

---

## 0. 不變量（任何人都不得破壞）

| 不變量 | 守護方式 |
| --- | --- |
| `CAMERA_CLEARANCE`：鏡頭水平半徑 ≤ 20、高度 1–8 | 觸控構圖只動投影（`setViewOffset`）與取景寬度，鏡頭位置仍經 `clampCameraPosition()`；`test/render/camera.test.ts` 加「觸控構圖開啟時所有取景仍在淨空內」 |
| `inputYaw` = 玩法鏡頭水平前方 | 投影偏移不改 `camera.matrixWorld`；加測試：同一姿態下觸控構圖開／關的 `inputYaw` 差 < 1e-6 |
| 桌機構圖不變 | `setTouchFraming(false)` 走原路徑並 `clearViewOffset()`；既有 camera／battleView 測試不得改期望值 |
| `src/types/` 不得執行期 import `three` 或 DOM | 只用 `import type` |
| `src/ui/` 不 import render／audio／game／input 執行期實作 | `ViewportBox` 只從 `contracts.ts` `import type`；watcher 在 `app.ts` 建立 |
| 預覽 CSP（無 WASM／Worker／`ImageBitmapLoader`）、所有網路素材走 `assetRequestQueue` | `test/game/previewCsp.test.ts` 不得放寬（`assetRequestQueue.run(` ≥ 3 次、stage `loadImageQueued(`） |
| `test/stages/` 契約：`measured`（high 畫質）光源／三角面／draw call 數不變 | low 降載只作用在 `quality === 'low'`；各場地 `update()` 對被省略的光源與粒子須 null-safe |
| 重複開戰 GPU 零洩漏 | 新增的 envMap 重建、遮擋 program 預熱物件都要在 `dispose()` 釋放；`test/stages/resourceDispose.test.ts` 補檢查 |

---

## 1. 介面契約（已寫入原始碼）

```ts
// src/game/contracts.ts
interface ViewportBox { width; height; offsetLeft; offsetTop; scale; zoomed; landscape }   // CSS px
GameRenderer.syncViewport(): void          // 立即重量測容器與 DPR，有變才通知 onResize
BattleView.setTouchFraming(active: boolean): void   // 觸控安全構圖（投影偏移），冪等
BattleView.handleContextRestored(): void   // rebuildEnvironment → applyStage → 遮擋材質重置
GameUi.syncViewport(box: ViewportBox): void          // 直向／觸控旗標重算 + showroom 重量測

// src/types/stage.ts
StageSceneInstance.envMap                   // 改為 getter，重建後指向新貼圖
StageSceneInstance.rebuildEnvironment(renderer: WebGLRenderer): Texture | null
```

### 1.1 視口同步資料流（唯一監聽者在 app）

```
visualViewport resize/scroll ─┐
window resize ────────────────┼─> createViewportWatcher (src/render/viewport.ts，app.ts 建立)
orientationchange（回穩重取樣）┘        │ 只在 box 改變時（或回穩最後一拍強制）呼叫 onChange(box)
                                         ▼
  app.ts: 1) documentElement 寫入 viewportCssVars(box)
          2) 回穩時若 !zoomed 且 offsetTop/scrollY ≠ 0 → window.scrollTo(0, 0)
          3) gameRenderer.syncViewport()      （同步讀 container 尺寸 → setSize/DPR → onResize）
          4) ui.syncViewport(box)             （重算直向旗標；character_select 重量測 → showroom_viewport）
```

`src/render/viewport.ts`（A 實作、純函式可在 Node 測）：

```ts
export interface ViewportSample {
  innerWidth: number; innerHeight: number;
  visual: { width: number; height: number; offsetLeft: number; offsetTop: number; scale: number } | null;
}
export function resolveViewportBox(sample: ViewportSample): ViewportBox;
export function viewportBoxesEqual(a: ViewportBox | null, b: ViewportBox | null, epsilonPx?: number): boolean; // 預設 0.5
export function viewportCssVars(box: ViewportBox): Readonly<Record<'--app-vv-width' | '--app-vv-height' | '--app-vv-left' | '--app-vv-top', string>>;
export const ORIENTATION_SETTLE_MS: readonly number[];   // 例：[0, 120, 300, 600]
export interface ViewportWatcherEnv {
  addEventListener/removeEventListener（window）; innerWidth; innerHeight;
  visualViewport?: { width; height; offsetLeft; offsetTop; scale; addEventListener; removeEventListener } | null;
  setTimeout; clearTimeout; requestAnimationFrame?; cancelAnimationFrame?;
}
export interface ViewportWatcher { readonly box: ViewportBox; refresh(): void; dispose(): void }
export function createViewportWatcher(env: ViewportWatcherEnv, onChange: (box: ViewportBox) => void): ViewportWatcher;
```

規則：`zoomed`（scale > 1.01）時 width/height 取 layout（innerWidth/innerHeight）、offset 取 0，避免縮放失守時斷點來回跳；
其餘情況取 visualViewport 寬高（iOS 網址列伸縮）；同一 rAF 內多次事件合併為一次取樣；dispose 清掉所有計時器與監聽。

### 1.2 觸控安全構圖（A 實作於 `camera.ts` + `battleView.ts`）

```ts
// src/render/camera.ts（純函式）
export interface FramingInsets { left: number; right: number; top: number; bottom: number } // 畫布比例 0–1
export function touchFramingInsets(widthCss: number, heightCss: number): FramingInsets | null; // 非低高度橫屏回 null
export function framingProjection(widthCss: number, heightCss: number, insets: FramingInsets | null):
  { framingAspect: number; offsetX: number; offsetY: number };  // offset 單位 CSS px，供 setViewOffset
```

- 適用：觸控啟用且橫屏、`heightCss ≤ 500`（含 844×390、780×320）。右側 9 鍵叢集與左下搖桿各自扣除寬度，取景中心移到剩餘安全區中心。
- `lock.update/reset` 以 `framingAspect`（安全區寬高比）求距離與 FOV，畫面實際仍用全畫布 aspect；之後 `camera.setViewOffset(w, h, offsetX, offsetY, w, h)`。
- 驗收：844×390 與 780×320 開局（spawn ±3.5）時，P2 胸口投影點落在右側 9 鍵叢集左緣以左（測試以比例常數驗證）。

### 1.3 Context 恢復（A 實作）

- `src/stages/index.ts`：保留 `build.envScene` 圖（每次烘焙後只釋放其 GPU 資源，**不可**再用會 `scene.clear()` 的 `disposeSceneObjects`），
  `rebuildEnvironment()` 以同一 `bakeEnv` 重烘、成功後 `oldHandle.dispose()` + `oldTexture.dispose()`；instance `dispose()` 釋放目前 handle、貼圖與 envScene。
- `battleView.handleContextRestored()`：`stage.rebuildEnvironment(gameRenderer.renderer)` → `gameRenderer.applyStage(scene, stage)` →
  遮擋器重置／重新預熱 program。展示台維持既有 `rebuildShowroom()`。
- `app.ts`（B 接線）：既有 `onContextChange('restored')` 內加 `session?.view.handleContextRestored()`。

---

## 2. 檔案歸屬與工作項

### A. @渲染效能工程師（先做）

| # | 檔案 | 工作 | 驗證 |
| --- | --- | --- | --- |
| A1 | `src/render/viewport.ts`（新）、`test/render/viewport.test.ts`（新） | §1.1 純函式與 watcher（假 env 驅動：rAF 合併、旋轉回穩、zoomed、dispose 無殘留計時器） | vitest |
| A2 | `src/render/renderer.ts`、`test/render/renderer.test.ts` | `MOBILE_PROFILES.low.maxPixelRatio = 1`（陰影 512、無 MSAA）；實作 `syncViewport()`（重用 `applySize`，尺寸未變不通知） | vitest、typecheck |
| A3 | `src/render/camera.ts`、`src/render/battleView.ts`、`test/render/camera.test.ts`、`test/render/battleView.test.ts` | §1.2 觸控構圖；`setTouchFraming`；不變量測試 | vitest |
| A4 | `src/stages/common/occluders.ts`、`src/render/occlusion.ts`、`test/render/occlusion.test.ts` | 預設 `transparent=false, depthWrite=true`（移除 75、108 行強制透明）；扇區狀態機：開始淡出時才 `transparent=true, depthWrite=false` 並 `needsUpdate=true` 一次，完全還原時切回原值並 `needsUpdate=true` 一次；初始化快取扇區世界 `Box3`/`Sphere`，射線段先以 `ray.intersectsSphere/intersectBox` 粗篩；重用 `Set`/陣列/命中陣列（`intersectObjects(meshes, false, reuseArray)`）；移除每幀 `root.updateMatrixWorld(true)`。**注意**：three 0.188 的 program cache key 含 `opaque`（`transparent === false`），切換透明會換 program，舊 program `usedTimes` 歸零即被銷毀 → 每次淡出都重編譯頓挫。需提供 `prewarm(renderer, camera)`：以各扇區材質的透明版複本 `renderer.compile` 一次並保留到 `dispose()`，把透明 program 釘住；context 恢復後再預熱一次 | vitest（狀態切換次數、needsUpdate 只在轉換幀、粗篩跳過、dispose 釋放預熱材質） |
| A5 | `src/render/battleView.ts` | 移除每幀 `scene.updateMatrixWorld(true)`：初始化時 `stage.root.updateMatrixWorld(true)` 一次；每幀只更新兩具 rig root（VFX 讀骨骼世界座標前）；其餘交給 `renderer.render` 的自動更新。可選：確認不受 `update()` 移動的場地子樹設 `matrixAutoUpdate=false`（須逐場地核對 `update()`，不確定就不要凍結） | vitest、e2e 遮擋與 VFX 無回歸 |
| A6 | `src/types/stage.ts`（已加簽名）、`src/stages/index.ts`、`test/stages/resourceDispose.test.ts`、`test/stages/stages.test.ts` | §1.3 `rebuildEnvironment` + envMap getter；假 `bakeEnv` 驗證：重建 N 次後 handle／貼圖 dispose 次數 = 建立次數、dispose 後 no-op | vitest |
| A7 | `src/stages/{kitchen,warehouse,operatingRoom,constructionSite}.ts`、`common/particles.ts`（及 `common/textures.ts`／`materials.ts` 必要處） | `low`：不建立也不 `load()` normal 貼圖（`RecordingTextureSource` 斷言 low 無 `normal` 路徑）、省略次要動態光（保留唯一陰影主光與核心氛圍光，`update()` null-safe）、`QUALITY_PARTICLE_SCALE.low` 下修（例 0.4 → 0.25） | vitest（新增 low 畫質斷言；high `measured` 不變） |
| A8 | `src/assets/characters/loader.ts`（對照 `bodyMaterial.ts`、`shellBuilder.ts`、`propBuilder.ts`）、`test/assets/*` | 貼圖庫改為按需：baseColor／orm 照舊；normal 只為「實際使用 normal 的組別」且 `quality !== 'low'` 才下載；之後升級畫質時懶載入補上；維持 ref-count 快取與 `assetRequestQueue.run(` | vitest、`previewCsp.test.ts` 綠燈 |
| A9 | `src/assets/characters/rig.ts`、`src/render/fighterView.ts`、`test/assets/rig.test.ts`、`test/render/fighterView.test.ts` | 熱路徑（`postProcess()`、`playState`、`setVisualFlags`、`interpolatePose`/`poseFromSample` 呼叫端）改用模組級或實例級暫存向量／四元數／物件；行為不變 | vitest（既有期望值不變） |

A 完成條件：`npm run typecheck` 只剩 `src/ui/index.ts` 缺 `syncViewport` 1 個錯誤；`npm test` 全過；`npm run build` 前述錯誤外無新錯；在回覆列出改動檔案與 B 需要的匯出名稱。

### B. @行動介面工程師（A 完成後）

| # | 檔案 | 工作 | 驗證 |
| --- | --- | --- | --- |
| B1 | `index.html` | viewport：`width=device-width, initial-scale=1, minimum-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover`；`#app/#stage-host/#ui-host` 以 `var(--app-vv-*)` 定位與定寬高（fallback 現行 `100%`／`100dvh`） | `test/game/previewConfig.test.ts` 或新測試讀檔斷言 |
| B2 | `src/ui/zoomGuard.ts`（新）、`test/ui/zoomGuard.test.ts`（新）、`src/ui/index.ts` | `installZoomGuard(target): () => void`：`gesturestart/change/end` → `preventDefault`；`touchstart/touchmove` 以 `{ passive: false, capture: true }`，僅 `touches.length > 1` 時 `preventDefault`；單指一律放行（選單彈窗可捲動）；不碰 PointerEvent。於 `createGameUi` 安裝、`dispose` 移除 | vitest（假事件：單指不攔、雙指攔、gesture 攔、dispose 後不攔） |
| B3 | `src/styles/ui.css`、`test/ui/touchModel.test.ts` | battle 畫面與觸控覆層 `touch-action: none`；彈窗捲動容器保留 `pan-y`；新增 `@media (max-height: 360px) and (orientation: landscape)` 緊湊斷點（780×320：標題、模式、選角含展示台與操作鈕、選場地開戰鈕、HUD、搖桿＋9 鍵、暫停、結算皆不重疊不裁切）；`.ui-root.is-touch-device` 與行動斷點停用全部 `backdrop-filter`／`-webkit-backdrop-filter`（目前 8 處），底色不透明度調高維持可讀 | vitest 樣式檢查 |
| B4 | `src/ui/index.ts` | 實作 `GameUi.syncViewport(box)`：重用 `handleOrientationOrResize` 邏輯 + `scheduleShowroomMeasure()` | typecheck |
| B5 | `src/game/app.ts` | 建立 `createViewportWatcher(window 包裝, onChange)` → §1.1 四步；旋轉回穩後 `window.scrollTo(0,0)`（僅 !zoomed）；`onContextChange('restored')` 加 `session?.view.handleContextRestored()`；進入 battle 與每次 `syncTouch()` 呼叫 `session?.view.setTouchFraming(touchBinding.active && flow.screen === 'battle')`；dispose 移除 watcher | typecheck、vitest |
| B6 | `src/ui/screens/battleHud.ts`、`src/ui/screens/touchControls.ts`（必要時 `test/ui/hudModel.test.ts`、`touchModel.test.ts`） | 血條／延遲血條／防禦條／機制條／氣條的 `style.width`／`opacity`／`classList`／`dataset` 以上次寫入值比對，未變不寫；搖桿 active／座標字串、9 鍵 held、`p1MeterFull`、`aria-pressed` 同樣快取 | vitest（可抽純函式 `shouldWrite` 類別測試） |
| B7 | `vite.config.ts`、`test/game/previewConfig.test.ts` | three 獨立 chunk。已安裝 Vite 8.4.6（Rolldown），`output.manualChunks` 已標 deprecated，改用 `build.rolldownOptions.output.codeSplitting.groups: [{ name: 'three', test: /node_modules[\\/]three[\\/]/ }]`（語意等同 manualChunks）；保留 `base: './'` | `npm run build` 輸出含 `three-*.js` |
| B8 | `e2e/mobile.mjs` | 只修因本輪改動而失效的既有斷言（例 `MOBILE_LOW_BUDGET.maxPixelRatio` 1.25 → 1）；多視口擴充留給下游 | `npm run e2e:mobile:quick` |

B 完成條件：`typecheck` exit 0、`npm test` 全過、`npm run build` exit 0 且見 three chunk。所有指令只在 worktree 內執行（不寫 `/tmp`、不用 `systemctl`）。

### C. @審查者

逐條稽核 §0 不變量與 A4 的 program 釘住、A6 的洩漏、B2 不擋單指捲動與多指 PointerEvent；實跑 `typecheck`、`test`、`build`、`e2e:mobile:quick`。全部通過後回報架構師；架構師再跑完整 `e2e` 與 `e2e:mobile` 作最終門檻。

---

## 3. 範圍外（交下游「實機導向試玩除錯、自動化回歸與 GitHub 重部署」）

多視口（780×320、旋轉、WebKit）E2E 擴充、`README.md` 與 `docs/acceptance-report.md` 更新、推送與 GitHub Pages 重部署。

---

## 4. A 實作結果（渲染效能工程師，供 B／C 銜接）

**B 需要的匯出**
- `src/render/viewport.ts`：`resolveViewportBox(sample)`、`viewportBoxesEqual(a, b, eps = 0.5)`、`viewportCssVars(box)`（`--app-vv-width/height/left/top`）、`sampleViewport(env)`、`createViewportWatcher(env, onChange) → { box, refresh(), dispose() }`（建立時不呼叫 onChange，初值用 `watcher.box`；`window` 直接符合 `ViewportWatcherEnv`）、`ORIENTATION_SETTLE_MS = [0, 120, 300, 600]`、`VIEWPORT_ZOOM_EPSILON = 1.01`。
- `GameRenderer.syncViewport()`：尺寸與 DPR 未變不呼叫 `setSize`、不通知 `onResize`。
- `BattleView.setTouchFraming(active)`：冪等；只在橫屏且 CSS 高 ≤ 500 時生效（平板、直向、桌機自動回原構圖，旋轉時隨 onResize 自動切換）。
- `BattleView.handleContextRestored()`：`stage.rebuildEnvironment` → `applyStage` → 遮擋材質還原 + 重新預熱。
- 觸控保留寬度常數 `TOUCH_FRAMING`（`src/render/camera.ts`）：右 190px（9 鍵 180 + 10）、左 150px（搖桿 138 + 10）。B3 若讓 9 鍵叢集或搖桿區變寬，須同步調整並跑 `test/render/camera.test.ts`。
- A8 附註：`preloadCharacterAssets(ids, { quality })` 新增可選畫質；`app.ts` 目前不帶畫質 → 預載不含 normal（low 本來就不需要；medium／high 改在載入角色時補抓）。B5 可改為 `preloadCharacterAssets(FIGHTER_IDS, { quality: settings.quality })` 恢復桌機預載。

**與計畫的差異**
- A4 預熱：three 0.188 每個材質把取得過的 program 全留在 `materialProperties.programs`，直到材質 dispose 才釋放（`WebGLRenderer.js` `getProgram`，`programs.get(programCacheKey)`），切換 transparent **不會**銷毀舊 program，只有第一次淡出需編譯。因此 `prewarm(renderer, camera, scene)` 直接把真實扇區材質暫切透明、`renderer.compile(sector.root, camera, scene)`（用目標場景的光源／霧／環境組快取鍵）、再切回並 `needsUpdate`；透明版 program 釘在材質本身，隨場地 dispose 釋放，不另建複本、無額外洩漏面。
- 遮擋粗篩用每扇區世界 `Box3`（外擴 `OCCLUDER_BOUNDS_PADDING = 1m`，涵蓋自動門滑動 ≤ 0.85m 與布簾／安全網擺動）＋`Sphere`；淡出改為乘在各材質原始 opacity 上（玻璃 0.26 → 0.039，不再被「拉回」0.15）。
- 手術室布簾原本 `transparent: true`、opacity 1（雙面透明兩趟繪製），改為不透明。
- 觸控構圖的代價：844×390 開局（間距 7m）鏡頭距離 7.07 → 10.16m，角色高約 125 → 87px（約 70%）；近身（間距 ≤ 3m）距離由風格距離主導，不變。
