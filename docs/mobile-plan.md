# 行動裝置支援實作藍圖（工作緒「行動裝置觸控輸入、介面與渲染音效適配」）

契約已由架構師寫入：`src/types/input.ts`（觸控型別）、`src/game/contracts.ts`（設定、裝置、渲染、展示台、音效、UI 綁定）。
目前 `npm run typecheck` 的錯誤 = 待實作清單；兩位實作者完成後必須回到 exit 0。

## 0. 邊界（不可破）

- `src/types/input.ts` 只放純型別與常數，不 import `three`、不用 DOM 型別（`PointerEvent` 等）。
  原因：`test/smoke.test.ts` 會檢查；`src/core`、`src/ai` 與 Node 測試都會 import 它。
- UI（`src/ui/`）只 `import type` 自 `src/game/contracts.ts` 與 `src/types/`，不 import `src/render`、`src/audio`、`src/game`、`src/input` 實作。
  原因：維持既有模組解耦與 UI 純邏輯測試；觸控控制器由 game 經 `GameUi.setTouchControls` 注入。
- 維持預覽 CSP（不新增 WASM／Worker／外部網址）與 `assetRequestQueue` 規則；不新增 npm 依賴。
- 桌機零干擾：觸控未啟用時 provider 輸出中立、`source` 不改變（觸控 provider 排在合併清單最後）。

## 1. 資料流

```
UI 覆層 PointerEvent ──TouchControlsSink──▶ TouchController（src/input/touch.ts，app 持有單例）
                                              │ setEnabled(isTouchLive(...))  ← app 每次轉場/設定/方向/context 變化
BattleSession.createSlotInput(P1) ── createInputProvider({kind:'touch'}, cfg, env{touch}) ── poll(tick)
        └ combineProviders([keyboard, gamepad…, touch]) → mergeInputStates
UI.updateHud ── controls.snapshot() → 搖桿頭／按下回饋；HudModel meterFull(P1) → 必殺鍵 is-ready
```

## 2. @核心實作者 檔案與要點

| 檔案 | 內容 |
| --- | --- |
| `src/input/touch.ts`（新） | `createTouchController({ deadzone?, env? }): TouchController`；`createTouchProvider(controller): PlayerInputProvider`（source `{kind:'touch'}`）；純函式 `stickAxesFromOffset(dx, dy, radiusPx, deadzone): MoveAxes`（圓形死區、重映射、長度 ≤ 1、螢幕 y 反號） |
| `src/input/keyboard.ts` | `InputEnv` 加 `touch?: TouchController` |
| `src/input/factory.ts`、`index.ts` | `case 'touch'`（缺 `env.touch` 丟 Error）；匯出 touch API 與型別 |
| `src/game/input.ts` | `SlotInputPlan.touch?: true`；`planInputs(mode, order, options?: { touch?: boolean })` 只在 P1 真人加 `touch: true`（未傳時物件形狀不變）；`describeInputStatus(plans, pads, ai, touchActive = false)` → `touch: true`、label 前綴「觸控」；`defaultInputConfig()` 加 `touch: DEFAULT_TOUCH_LAYOUT` |
| `src/game/device.ts`（新） | `DeviceProbe { userAgent; maxTouchPoints; coarsePointer; finePointer }`、`readDeviceProbe()`（瀏覽器讀取，Node 安全預設）、`detectDeviceProfile(probe)`、`resolveTouchActive(setting, device)`、`isTouchLive({ active, screen, paused, portrait, contextLost })` |
| `src/game/settings.ts` | `sanitizeSettings(raw, defaults = DEFAULT_GAME_SETTINGS)` 驗證 `touchControls`；`loadSettings(storage, defaults?)`；`defaultSettingsFor(device)`（mobile → quality `'low'`） |
| `src/game/flow.ts` | `showroom_viewport` 不改流程狀態（補 case） |
| `src/game/app.ts` | 裝置偵測→預設設定；建立 TouchController 單例並注入 `inputEnv.touch`、`ui.setTouchControls`；`planInputs(..., { touch: true })`；`syncTouch()`；直向（`matchMedia('(orientation: portrait)')`）於觸控裝置對戰中自動暫停；音效解鎖手勢 `touchstart/touchend/pointerdown/keydown`（capture、passive）+ `visibilitychange`(visible)/`pageshow`；context lost → 暫停＋`ui.setRenderNotice('context_lost')`、restored → 若在選角／場地畫面重建展示台（PMREM 已失效）並 `setRenderNotice('context_restored')`；`showroom_viewport` 存 pending 並轉給 showroom；`createGameRenderer(host, { quality, mobile })`；WebGL 錯誤文案移除「桌機」 |
| `src/render/renderer.ts` | `renderProfileFor(quality, mobile)`；`pixelRatioForQuality(q, dpr, mobile = false)`、`shadowMapSizeForQuality(q, mobile = false)` 桌機值不變；antialias 依 profile；`mobile`、`contextLost`、`onContextChange`；restored 時 `applySize()` + 陰影 `needsUpdate` |
| `src/render/contextGuard.ts`（新） | `createContextGuard(target, { onLost, onRestored })`：lost 時 `preventDefault()`；`lost` 旗標；`dispose()` 移除監聽 |
| `src/render/camera.ts` | `maxFovForAspect(aspect)`（≥ 1 維持 62°，< 1 漸增，≤ 100°）供 `fovForPlacement` 使用；超寬 2.1:1 垂直取景不裁頭腳 |
| `src/render/showroom.ts` | `solveShowroomFraming({ aspect, solo, viewport })` → `{ fov, position, lookAt, viewOffset }`；`setViewport(rect)`；陰影用 `shadowMapSizeForQuality(q, gameRenderer.mobile)` |
| `src/audio/unlock.ts`（新）、`system.ts` | `needsResume(state)`（`suspended`／`interrupted`）；`createAudioUnlocker(ctx)`：resume（吞掉 rejection）＋未暖機或剛恢復時播 1 frame 靜音 buffer，全程不丟錯；`AudioSystem.state`（no-op = `'unavailable'`） |

TouchController（`src/input/touch.ts` 匯出，`extends TouchControlsSink`）：

```ts
interface TouchController extends TouchControlsSink {
  readonly enabled: boolean;
  setEnabled(enabled: boolean): void;      // false → clearAll()，之後忽略所有輸入
  readHeld(): Readonly<Record<InputButton, boolean>>;
  readStick(): MoveAxes;
  consumeLatched(): ReadonlySet<InputButton>; // provider 每 tick 取走後清空
  dispose(): void;                         // 移除 env 的 blur / visibilitychange(hidden) 監聽
}
```

規則：搖桿只屬於一個 pointerId；同一 pointerId 只持有一個按鍵；`held(button)` = 任一 pointer 持有；`buttonDown` 時若該鍵原本未 held 即鎖存；provider 用 `nextButtonState(prevHeld, nowHeld, latched)`；`release` 未知 id 忽略；`blur`、`visibilitychange(hidden)` → `clearAll()`。

`GameDebugSnapshot`（`app.ts`）新增唯讀欄位，供下游行動 E2E：`quality`、`device: DeviceProfile`、`touch: { active; live; stick: { active, x, y }; held: InputButton[] }`、`contextLost: boolean`、`audioState: string`。

## 3. @介面實作者 檔案與要點

| 檔案 | 內容 |
| --- | --- |
| `index.html` | viewport 加 `viewport-fit=cover`；`html, body`：`touch-action: manipulation`、`-webkit-touch-callout: none`、`-webkit-user-select: none`、`user-select: none`、`overscroll-behavior: none`、`-webkit-tap-highlight-color: transparent`；`#app` 高度 `100dvh`（`100vh` 後備） |
| `src/ui/index.ts` | `INITIAL_SETTINGS` 加 `touchControls: 'auto'`；`setTouchControls`（root 切 `is-touch-device`／`is-touch-active`）；`setRenderNotice`；選角／場地畫面量測 `.ui-showroom-window`（ResizeObserver＋resize）送 `showroom_viewport`，離開時送 `null` |
| `src/ui/screens/touchControls.ts`（新） | 左側搖桿區（動態原點）＋右側 9 鍵（順序 `DEFAULT_TOUCH_LAYOUT.buttons`）；`pointerdown` → `setPointerCapture` → sink；`pointermove`；`pointerup`／`pointercancel`／`lostpointercapture` → `release`；`contextmenu` preventDefault；`touch-action: none`；每次 updateHud 依 `snapshot()` 畫搖桿頭與 `is-held`、P1 `meterFull` → 必殺鍵 `is-ready`；只在 battle、未暫停且 active 時顯示 |
| 直向引導（`src/ui/` 內） | 觸控裝置＋`(orientation: portrait)`：對戰中全屏遮罩（app 已自動暫停）；選單中可「仍以直向繼續」關閉，不卡流程；轉橫向自動消失 |
| `src/ui/screens/battleHud.ts` | 行動橫屏精簡頂部血條／防禦／職業機制列、底部氣條避開左下搖桿與右下 9 鍵；觸控暫停鈕（隱藏「Esc」字樣，≥ 44px）；暫停提示文案涵蓋觸控 |
| `src/styles/ui.css` | 刪除 `@media (max-width: 900px)` 的 `.ui-showroom-window { display: none; }`；844×390、915×412 低高度橫屏與平板（1024×768、768×1024）選角版面：展示台完整可見可點試演，與角色資訊、底部選角卡不重疊不溢位；`env(safe-area-inset-*)` 留白；觸控覆層與 HUD 樣式 |
| `src/ui/modals.ts`、`format.ts`、`menuScreens.ts` | 設定加觸控介面（自動／開啟／關閉）；教學／出招表加觸控分頁（9 鍵對照）；標題／模式／錯誤文案移除「僅限桌機」字樣；`setRenderNotice` 文案 |
| `test/ui/` | 觸控按鍵標籤與順序、覆層顯示條件、直向引導條件、比例矩形換算等純邏輯測試（無 DOM） |

## 4. 單元測試驗收清單（Node、無 DOM、無亂數／時間依賴）

- `test/core/touch.test.ts`：兩指並行（搖桿＋按鍵）與三指（搖桿＋兩鍵）互不干擾；同 pointerId 不能同時持有搖桿與按鍵；死區內 0、死區外歸一化、超出半徑夾 1、斜向長度 ≤ 1、y 反號；9 鍵各自 `pressed` 邊緣與 poll 間短觸鎖存；`release`／`clearAll`／`setEnabled(false)`／fake env `blur`、`visibilitychange(hidden)` 後全放開且不殘留 `pressed`；停用時中立輸出；`createInputProvider({kind:'touch'})` 缺 controller 丟錯。
- `test/game/input.test.ts`：P1 觸控與鍵盤／手把合併（取最大幅度軸、按鍵聯集）；觸控停用時合併結果與只有鍵盤相同（含 `source`）；`planInputs` 未傳 options 時舊斷言不變、P2／AI 無 touch；`describeInputStatus` 觸控標示。
- `test/game/settings.test.ts`（更新既有 literal）＋`test/game/device.test.ts`：`touchControls` 驗證與讀寫往返；行動裝置無儲存或無效 quality → `'low'`，已儲存 quality 保留；iPhone／Android／iPadOS（Macintosh＋觸控點）／桌機／觸控筆電的裝置判定；`resolveTouchActive`、`isTouchLive`。
- `test/render/renderer.test.ts`：既有桌機斷言不變；行動 DPR 上限、陰影貼圖、antialias 表。
- `test/render/contextGuard.test.ts`：lost 呼叫 `preventDefault` 與 onLost、restored 回呼、dispose 後不再觸發。
- `test/render/camera.test.ts`：aspect 2.17／16:9／4:3／1／0.75／0.46 × 間距 1.5／6／12／20m，雙方腳底與頭頂投影都在 NDC 內，鏡頭仍在淨空範圍。
- `test/render/showroom.test.ts`：同樣 aspect × solo／duo × viewport（null 與窄矩形），角色外框投影在 viewport 內。
- `test/audio/unlock.test.ts`：`suspended`／`interrupted` 會 resume＋靜音 buffer；`running` 且已暖機不重播；`closed` 不動作；resume rejection 或 createBufferSource 丟錯都不外拋。
- 既有：`test/smoke.test.ts`、`test/game/previewCsp.test.ts` 與全部桌機測試維持通過；`npm run typecheck`、`npm test`、`npm run build` 全數 exit 0。
