# 3–8 人降載、多人鏡頭與觀戰：實作計畫（docs/lan-8p-spec.md §5.1）

**A. 契約（已寫入 `src/game/contracts.ts`；src/game、src/ui 零新錯誤，typecheck 只剩 render 7、vfx 5 處待實作）**
- `BattleFrame`／`BattleViewOptions`／`VfxContext` 改吃 `MatchState<FighterSlot>`、`CombatEvent<FighterSlot>`、2–8 元組（2P 協變直傳）；新選項 `localSlot?`（undefined＝既有 2P、`null`＝觀戰）、`mobile?`、`spectatorMode?`。
- `BattleView` 新增 `localSlot`、`cameraStatus`、`perf`、`setSpectatorMode`、`cycleFollow`、`followSlot`；`CreateVfxSystem` 加 `crowd?`；`AudioSystem.handleEvents` 加選用 `focusSlots`；`VfxStats` 加選用 `activeZones／activeBeams／cappedEmissions`。

**B. 檔位表**（`crowdPerformanceProfile(rigs.length, { mobile, quality })` 建立時算一次，寫進 `perf`）

| 項目 | duel（2） | squad（3–4） | crowd（5–8） |
| --- | --- | --- | --- |
| 角色即時 castShadow | 現行 | 全關 | 全關 |
| 腳底假陰影／辨識環 | 不建立 | 各 1 個 InstancedMesh（max 8）＝2 draw calls | 同左 |
| 非焦點骨架 | 60 Hz | 30 Hz 奇偶交錯 | 30 Hz 奇偶交錯 |
| 非焦點 reducedDetail | 否 | 行動／low 才開 | 開 |
| 噴發倍率 | 1 | 0.7（行動／low 0.49） | 0.45（行動／low 0.315） |
| 總活躍粒子硬上限 low／medium／high | 現行（各族池） | 80／120／160 | 80／120／160 |
| 遮擋射線 | 2（雙方胸口，現行） | ≤ 3（只焦點） | ≤ 3（只焦點） |
| 同 cue 節流／同時發聲 | 0／8 | 50 ms／8 | 80 ms／8 |

**C. 降載實作**
- 新 `render/crowd.ts` 純函式：`resolveFocusSlots`（≤ 3：本機＋target；觀戰跟隨者＋其 target；overview＝最近交戰雙方）、`shouldStepSkeleton(frame, slot, focus)`、`blobShadowShape(y)`（半徑 0.55 m×lerp(1, 0.55, y/2.5)、不透明度 0.5×lerp(1, 0.2, y/2.5)，夾限）。
- 新 `render/crowdMarkers.ts`：假陰影＝Plane InstancedMesh＋黑色 MeshBasicMaterial＋程序化柔邊 alphaMap，`depthWrite:false`、polygonOffset、`frustumCulled:false`；逐實例不透明度用 InstancedBufferAttribute＋onBeforeCompile（固定 customProgramCacheKey），禁用 MultiplyBlending（three 會 console.error）。辨識環＝RingGeometry InstancedMesh＋`setColorAt(fighterMarkerColor(slot, teamId))`，鎖定目標或跟隨對象的環放大 1.15 倍並脈動。只寫存活且可見的實例、收斂 `count`；dispose 釋放 geometry、material、texture。
- battleView：所有雙元陣列改成建立時依 rigs.length 預配（熱路徑零配置）。duel 路徑逐行等價（castShadow true、雙胸口射線、鎖定鏡頭輸入不變）。3 人以上 castShadow＝false，並寫入 `slotMarkerColor`／`reducedDetail` 旗標。
- 30 Hz：非焦點只在 `(frame + slot) & 1 === 0` 時 playState（傳入累積 dt）；action／actionInstance 改變或 pulseReaction 當幀強制更新；root position／rotation.y 每幀插值並 `updateMatrixWorld(true)`；暫停時不累積。
- 淘汰（僅 tier ≠ duel）：elimination.tick 後保持 KO 姿勢 60 幀，接著 opacity 在 30 幀內淡到 0，然後 visible＝false、停止 playState、移出陰影與辨識環；resetRound 全部復原。
- `rig.ts` reducedDetail：隱藏 `UBC_Eyebrows`（保留眼睛）與非使用中的收納道具，略過 paralysis 顫抖後處理；改回 false 時完整還原；值不變就不重寫。
- occlusion 只放焦點胸口（≤ maxOcclusionRays）。prewarm 傳入全部 rigs，假陰影與辨識環在 scene 內一併 compile；handleContextRestored 時把 instance 屬性標記 needsUpdate。
- VFX：SLOTS 改為 rigs.length；光環依欄位配置 n×4，同幀可見 ≤ 8（焦點優先）；噴發數＝max(1, round(n×scale))；總池滿時略過非焦點噴發並累計 cappedEmissions，焦點沿用回收最舊；zones／beams／drops 超出池上限時焦點擁有者優先，其餘不顯示、不拋錯；非焦點的持續道具噴發間隔由 0.05 s 改為 0.1 s；AED 電弧另一端改用 targetSlot。
- Audio：預配 `Record<CueId, lastMs>`；同 cue 間隔取 sameCueMinIntervalMs（非焦點 ×2），同一批次同 cue 至多播 1 次；非焦點 gain ×0.6；發聲上限維持 8；2 人行為不變。

**D. 鏡頭（camera.ts 只新增；createLockCamera 與 camera.test.ts 不改）**
- 角色：2 人且 localSlot ≠ null 為 duel（既有構圖）；null 為 spectator；3 人以上為 fighter。fighter 的鏡頭對＝(local, target)；target 為 null 或已淘汰時改用最近的存活者。換目標時 p1 用阻尼在 0.25 s 內從舊目標滑到新目標。
- 第三方逼近：存活者距離 d < 5 m 時，widen＝smoothstep(5, 2.5, d)，distanceScale＝1＋0.15×widen（λ 3）。震動只取涉及焦點的事件；必殺特寫只在焦點對發動時觸發；KO 特寫只在終局 ko 事件。事件依鏡頭對重映射為 0／1，2P 的 consumeEvents 行為不變。
- inputYaw 恆為 `yawFromDirection(玩法鏡頭前方)`，演出凍結沿用現行。本機淘汰後轉 spectator／follow（跟 elimination.by，否則下一位存活者），inputYaw 凍結。setTouchFraming 套用所有模式（只動投影）。
- overview 用純函式 `solveOverviewFraming({ points, aspect, previousSide })`：取景點＝存活者包圍圓心（y＝1.0）；側向朝外，每秒最多轉 30°；距離與 FOV 依投影擬合（≤ maxFovForAspect），最後過 clampCameraPosition。2 人觀戰時沿用雙人鎖定構圖。
- follow 等同以跟隨者為 local 的 fighter 鏡頭；cycleFollow 循環並略過已淘汰者；跟隨者淘汰時自動切下一位存活者。auto：ultimate_start 立即切；hit（攻擊方）與 eliminated（by）至少停留 2 s；6 s 沒有交戰就回 overview。

**E. 測試（既有 2P 測試零修改）**
- `test/render/crowd.test.ts`：檔位、焦點、30 Hz 排程（8 人時每幀 ≤ 焦點＋⌈其餘／2⌉、累積 dt 守恆、動作切換強制更新）。`blobShadows.test.ts`：單一 InstancedMesh、count＝存活人數、高度縮放與淡化單調、淘汰者隱藏、dispose 釋放（spy）、duel 不建立。
- `test/render/crowdCamera.test.ts`：3–8 人環形出生與 r ≤ 12 的隨機站位，各測 4 種比例：CAMERA_CLEARANCE（r ≤ 20、1 ≤ y ≤ 8）、inputYaw＝yawFromDirection(forward)、換目標每幀位移有上界、widen 單調；overview 時存活者腳與頭投影 |ndc| ≤ 1；follow 循環與淘汰自動切換；auto 的停留時間與回落 overview。
- `battleView.test.ts` 擴充：8 具 fake rig、castShadow 全關、perf 快照、射線 ≤ 3、觀戰 API、dispose 後無殘留。`test/vfx`：噴發縮減、總上限與 cappedEmissions、欄位 7 的光環、2 人與 8 人 pooledObjects 相同。`test/audio`（fake AudioContext）：50／80 ms 節流、非焦點 ×2、voices ≤ 8、2 人不節流。`test/assets/rig.test.ts`：reducedDetail 的隱藏與還原。
- 門檻：先 `npm ci --include=dev`（本機 `NODE_ENV=production`），typecheck、test、build 皆 exit 0；只改動核准範圍內的檔案。
