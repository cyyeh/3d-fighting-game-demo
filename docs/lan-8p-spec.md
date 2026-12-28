# 2–8 人同區網房間規格（lan-8p-spec）

本文件是「純前端 2–8 人同區網房間」四階段擴充的**唯一契約**。四條工作緒都以本文件與 `src/types/` 為準：

1. 2–8 人共用契約、多人核心引擎與星狀 WebRTC 同步層（本工作緒：§2–§4）
2. 3–8 人自動降載效能最佳化、多人鏡頭與觀戰視角（§5.1）
3. 2–8 人區網房間大廳、參戰／觀戰選角與跨裝置 HUD 整合（§5.2）
4. 多頁 WebRTC 2–8 人 E2E 效能驗收、文件更新與 Pages 重部署（§5.3）

要改動已凍結的規則或型別，必須先由使用者同意，再經本工作緒走 §2.6 的變更流程。

---

## 0. 規則定案（使用者 2026-12-28 確認）

| # | 項目 | 定案 |
| --- | --- | --- |
| R1 | 3–8 人對戰規則 | 房主在大廳選對戰格式：**自由大亂鬥 `ffa`**（2–8 人，最後存活者勝），或**分隊 `team_2v2`／`team_3v3`／`team_4v4`**（恰好 2N 人、兩隊各 N 人、**同隊免誤傷**，一隊全滅即結算）。 |
| R2 | 觀戰者輪替 | **賽後手動自由切換**參戰／觀戰，開局前也可以切換；**不做**擂台自動排隊。 |
| R3 | 非房主參戰者中途斷線 | **淘汰離場**：保留名次，斷線者記為 `disconnect` 淘汰。連線中的參戰者不足 2 人，或只剩 1 隊時，**整場立即結算**。單端斷線不炸房。房主斷線或離開時，房間安全結束，所有人回大廳。 |

從定案推導的細則（本工作緒的決定，使用者可以修改）：

- **分隊歸屬**：成員在大廳自選 A／B 隊，房主可以調整。開戰時用 `validateBattleLineup()` 檢查人數與每隊人數，不合法就不能開戰。
- **回合制**（`defaultMatchRulesFor()`）：
  - 2 人：沿用 BO3／60 秒（與既有 1v1 完全相同）。
  - 3–8 人 ffa：單回合定勝負、99 秒。
  - 分隊：BO3、99 秒。
- **房主可以觀戰**。只要房主不參戰，或房間裡有任何觀戰者，就一律用房主權威快照模式（§4.5）。
- **PvE AI 仍只支援 1v1**。房間不提供 CPU 補位；斷線不交給 AI 接管。

## 1. 名詞

| 名詞 | 型別 | 說明 |
| --- | --- | --- |
| 席位 seat | `RoomSeatIndex` 0–7 | 房間成員位置。0 = 房主；1–7 = 加入方（`GuestSeatIndex`），每位加入方各有一條往房主的連線。 |
| 參戰欄位 slot | `FighterSlot` 0–7 | 對局內的參戰者索引。**參戰席位由小到大排序後的索引**就是欄位（`seatsByFighterSlot()`）；房主參戰時恆為 0。 |
| 2P 欄位 | `PlayerSlot` 0｜1 | 既有 1v1 型別，**保持不變**。 |
| 隊伍 | `TeamId` 0｜1 | A 隊／B 隊；ffa 為 `null`。 |
| 身分 | `RoomRole` | `fighter`（參戰）或 `spectator`（觀戰）。參戰 2–8 人，觀戰最多 6 人，房間總人數 ≤ 8。 |
| 同步模式 | `RoomSyncMode` | `lockstep`：房間恰 2 人且都參戰（房主 + 1 位加入方），沿用既有 2P Lockstep。`host_snapshot`：其他情形。判斷用 `roomSyncModeFor()`。 |

## 2. 共用型別契約（`src/types/`，已凍結）

### 2.1 相容策略

- 凡是與欄位有關的狀態、事件、設定型別，都加上泛型參數 `S extends FighterSlot = PlayerSlot`：
  - **省略參數 = 既有 2P 型別**：精確雙元組、欄位 `0 | 1`。所以既有 `src/render`、`src/vfx`、`src/audio`、`src/game`、`src/ui` 不用改任何一行就能編譯。
  - **2–8 人模組一律用 `<FighterSlot>`**，或 `Multi*` 別名。陣列型別是 `SlotTuple<T, FighterSlot> = [T, T, ...T[]]`：在 `noUncheckedIndexedAccess` 下，`[0]`／`[1]` 是 `T`，`[i]` 是 `T | undefined`。
- 協變關係：`X<PlayerSlot>` 一律可以指派給 `X<FighterSlot>`（已用型別探針驗證）。因此 2–8 人消費端可以直接處理 2P 狀態與事件。
- 新欄位都是**選用欄位**（`?:`），讓既有的測試 fixture 與物件字面值不受影響；但**新核心必須一律填寫**，包括 2 人對局（§3.7）。
- 新增的事件型別 `eliminated`、`target_changed` 加入預設 union。下游沒有窮舉 `CombatEventType` 的 Record，唯一的例外是核心的 `EVENT_ORDER_RANK`，由核心補上。

### 2.2 `combat.ts` 新增項目

- **常數**：
  - `FighterSlot`、`FIGHTER_SLOTS`
  - `MAX_ROOM_PLAYERS = 8`、`MIN_BATTLE_FIGHTERS = 2`、`MAX_BATTLE_FIGHTERS = 8`、`MAX_ROOM_SPECTATORS = 6`
  - `isFighterSlot()`
- **格式**：
  - `TeamId`、`TEAM_IDS`
  - `BATTLE_FORMATS = ['ffa','team_2v2','team_3v3','team_4v4']`、`BattleFormat`、`TeamBattleFormat`、`TEAM_FORMAT_SIZE`
  - `isTeamFormat()`、`battleFighterRange()`、`validateBattleLineup(format, count, teams?)`（回傳 `BattleLineupIssue | null`）、`defaultMatchRulesFor(format, count)`
- **席位**：
  - `RoomSeatIndex`、`ROOM_SEAT_INDICES`、`ROOM_HOST_SEAT = 0`、`GuestSeatIndex`、`GUEST_SEAT_INDICES`
  - `RoomRole`、`RoomSyncMode`
  - `roomSyncModeFor(memberCount, fighterSeats)`、`seatsByFighterSlot(fighterSeats)`
- **淘汰與目標**：
  - `SlotTuple`、`ReadonlySlotTuple`
  - `EliminationReason = 'ko' | 'disconnect'`
  - `EliminationInfo<S>`（`tick`、`reason`、`placement`、`by`）
  - `TargetCycle = -1 | 1`
- **泛型化**（預設 `PlayerSlot`）：
  - `StatusEffectState<S>.source`、`GroundZoneState<S>.owner`、`ProjectileState<S>.owner`
  - `FighterState<S>`、`MatchConfig<S>`、`RoundResult<S>`、`MatchState<S>`
  - 24 個帶欄位的事件，以及 `CombatEvent<S>`、`CombatEventOf<T, S>`
  - `SimulationInput<S>`、`CombatSimulation<S>`
- **選用新欄位**：

  | 型別 | 欄位 |
  | --- | --- |
  | `FighterState` | `targetSlot`、`teamId`、`eliminated`、`elimination` |
  | `MatchConfig` | `format`（省略 = `ffa`）、`teams`（依欄位索引；分隊必填，ffa 為 null 或省略） |
  | `RoundResult` | `placements`、`winnerTeam` |
  | `MatchState` | `placements`、`teamRoundWins`、`winnerTeam` |
  | `KoEvent` | `winnerTeam` |
  | `MatchEndEvent` | `placements`、`winnerTeam` |
  | `SimulationInput` | `forfeits`（斷線淘汰的欄位） |

- **新事件**：
  - `EliminatedEvent<S>`：`slot`、`reason`、`placement`、`by`、`position`
  - `TargetChangedEvent<S>`：`slot`、`target`、`reason: 'auto' | 'manual'`
- **別名**：`MultiMatchConfig`、`MultiMatchState`、`MultiFighterState`、`MultiCombatEvent`、`MultiSimulationInput`、`MultiCombatSimulation`
- **不變**：`PlayerSlot`、`PLAYER_SLOTS`、`GameMode`（房間對局用 `'pvp'`）、`RoundEndReason`、`PveController`（仍只支援 1v1）。

### 2.3 `input.ts` 新增項目

- `PlayerInputState` 新增兩個選用欄位，都是邊緣觸發：
  - `targetCycle?: TargetCycle`
  - `targetSelect?: FighterSlot`（優先於 `targetCycle`）
- 目標切換**不是** `INPUT_BUTTONS` 的成員，所以既有 9 鍵配置、分區不重疊檢查與 2P 量化都不受影響。
- `TargetSwitchBindings` 與 `DEFAULT_TARGET_SWITCH_BINDINGS`：
  - 鍵盤：E = 下一位、Q = 上一位。
  - 手把：右搖桿水平撥動（門檻 0.6、回彈 0.3）；L3 = 下一位、Back = 上一位。
- `InputConfig.targetSwitch?` 可覆寫上述綁定。
- `TouchControlsSink` 新增選用方法 `targetCycle?(dir)`、`targetSelect?(slot)`，按下後鎖存到下一次 `poll`。

### 2.4 `stage.ts` 新增項目

- `ARENA_GEOMETRY.spawnPoints`／`spawnFacingYaw` **不變**（2 人）。
- `SpawnPose`、`RING_SPAWN_MAX_RADIUS = 6`。
- `ringSpawnRadius(n)`：2 人 3.5 m（= 2P 出生點）、3 人 5.0 m、4 人 5.5 m、5–8 人 6.0 m。
- `arenaSpawnLayout(n, teams?)`：回傳依欄位索引的出生姿態，全員面向原點，座標四捨五入到 1e-6 m。
  - 2 人且不分隊：逐值等於 `ARENA_GEOMETRY`。
  - ffa：θₖ = π − k·2π/n，slot 0 在 −X。
  - 分隊：A 隊依 slot 序占環位 0..N−1，B 隊占 N..2N−1；整體旋轉，使 A 隊弧心在 −X、B 隊弧心在 +X。
  - 8 人時相鄰最小間距 4.59 m。
  - 非法輸入丟 `RangeError`。
- `spawnPoseFor(slot, n, teams?)`。
- `StageSceneInstance.onCombatEvent?` 的參數放寬為 `CombatEvent<FighterSlot>`。依方法參數雙變性，既有實作仍然相容。

### 2.5 `assets.ts` 新增項目

- `CROWD_TIERS = ['duel','squad','crowd']`（2／3–4／5–8 人）、`crowdTierFor(n)`。
- `CrowdPerformanceProfile` 與 `CROWD_PERF_PROFILES`：

  | 欄位 | duel | squad | crowd |
  | --- | --- | --- | --- |
  | `characterCastShadow` | true | false | false |
  | `blobShadows`（單一 InstancedMesh） | false | true | true |
  | `nonFocusSkeletonHz` | 60 | 30 | 30 |
  | `reduceSecondaryMeshes` | false | false | true |
  | `vfxEmissionScale` | 1 | 0.7 | 0.45 |
  | `vfxPoolFixed`（池上限不隨人數成長） | true | true | true |
  | `maxOcclusionRays` | 2 | 3 | 3 |
  | `maxConcurrentVoices` | 8 | 8 | 8 |
  | `sameCueMinIntervalMs` | 0 | 50 | 80 |

- `crowdPerformanceProfile(n, { mobile, quality })`：3 人以上、在行動裝置或 `low` 畫質時，一律減少次要網格，噴發倍率再 ×0.7。2 人恆回傳 `duel`，畫面與效能基準完全不變。
- `FIGHTER_SLOT_COLORS`（8 色）、`TEAM_COLORS`（A 紅、B 藍）、`fighterMarkerColor(slot, teamId?)`。
- `characterVariantForSlot(fighters, slot)`：同職業第 k 次出現時，偶數用 `primary`、奇數用 `alternate`。2 人時等同既有鏡像戰規則。
- `RigVisualFlags` 新增選用欄位 `slotMarkerColor?`、`reducedDetail?`。

### 2.6 變更流程

- 一律「可加不可改」，新增時用選用欄位或新的 union 成員。
- 流程：先傳訊給本工作緒，附上欄位、原因與受影響的工作緒 → 本工作緒修改 `src/types/` 與本文件 → 重跑三道門檻 → 分享並通知相關工作緒。

---

## 3. 核心模擬規則（`src/core/`，核心工程師實作）

### 3.0 API

```ts
export function createCombatSimulation(config: MatchConfig): CombatSimulation;          // 既有 2P（不變）
export function createCombatSimulation(config: MultiMatchConfig): MultiCombatSimulation; // 2–8 人（同一實作）
export function createMatchConfig(partial: MatchConfigPartial): MatchConfig;             // 不變
export function createMultiMatchConfig(partial: {
  fighters: readonly FighterId[];          // 2..8
  format?: BattleFormat;                   // 預設 'ffa'
  teams?: readonly TeamId[] | null;
  controllers?: readonly ControllerKind[]; // 預設全 'human'
  mode?: GameMode;                         // 預設 'pvp'
  stageId?: StageId; rules?: Partial<MatchRules>; seed?: number; // rules 預設 defaultMatchRulesFor()
}): MultiMatchConfig;
```

- 在 `create`／`reset` 時：`validateBattleLineup()` 不為 null，或 `controllers.length !== fighters.length`，就丟 `RangeError`。
- `step(input)`：`input.players.length` 必須等於參戰人數。
- 純邏輯、固定 60 Hz；禁止 `three`、DOM、`Math.random`、`Date.now`、`performance.now`。

### 3.1 出生與回合重置

- 每回合開始用 `arenaSpawnLayout(n, config.teams)`。2 人時與現行完全相同。
- 回合重置：保留氣量；清除淘汰狀態、`elimination`，以及本回合的淘汰記錄。
- 已用 `forfeits` 淘汰的欄位例外：本場剩下的回合都維持淘汰，並且在新回合第 1 個 fighting tick 重新記為 `disconnect`。

### 3.2 多目標鎖定（每位存活角色，每 tick 在步驟 3 的動作輸入之前處理）

- **候選**：其他、未淘汰的角色。分隊格式只算敵隊。
- **可見**：候選角色沒有站在「自己或隊友擁有」的 `smoke_screen`／`steam_cloud` 區內。這是 `isFighterHiddenInOwnSmoke` 的推廣。
- **處理順序**：
  1. **手動**（只在 fighting 且接受輸入時）：
     - 先看 `targetSelect`：必須是可見候選才採用。
     - 否則看 `targetCycle`：從目前目標起，依欄位循環方向找下一位可見候選。
     - 有變更就發出 `target_changed{reason:'manual'}`。
  2. **自動重鎖**：目前目標為 null、已不是候選或不可見時，改鎖**最近的可見候選**（水平距離；相同取較小欄位），發出 `target_changed{reason:'auto'}`。
     - 沒有可見候選時：目前目標仍是候選就保留，否則鎖最近的候選。
     - 沒有任何候選時設為 `null`。
  3. 其他情況維持原目標（黏著鎖定，不會因為別人更近而切換）。
- **回合開始**：初始目標 = 最近的候選，不發事件。
- **2 人對局**：目標恆為對手，忽略 `targetCycle`／`targetSelect`，也不發 `target_changed`。
- 核心現在所有以「對手」為參考的邏輯（面向追蹤、起手追蹤、突進、必殺鎖定、遮蔽判定）一律改用**目前目標**。
  - 目標為 null 時，視同沒有對手：維持面向、不追蹤。
  - 目標不可見時，維持現行的「失去面向追蹤」行為。

### 3.3 每 tick 處理順序

維持 SPEC 的 10 個步驟。所有逐角色迴圈都依**欄位 0..n−1 升冪**執行。

- **步驟 1.5**：處理 `forfeits`。
  - fighting 階段：立即淘汰，`reason:'disconnect'`、`by:null`。若角色在地面，強制進入 knockdown，並發出 `knockdown`、`eliminated` 事件。
  - 其他階段：先記為待處理，到下一個 fighting tick 才生效。
  - 冪等：同一欄位重複送出不會再處理。
- **淘汰者**：
  - 不寫入輸入緩衝，也不處理動作輸入（等同 neutral）。
  - 仍然執行重力、摩擦與 knockdown 推進。落地且 knockdown 播完後，凍結在末幀（`frame = totalFrames`、`normalized = 1`），不起身。
  - 不參與步驟 5 推擠（仍做邊界夾限）、步驟 7–8 受擊與出招、目標候選、步驟 9 的機制與防禦回復。
- **生成物**：淘汰者擁有的地面區域與投射物照常存續到自然結束，可以傷害其他人，並遵守分隊免誤傷。
- **事件排序**：`EVENT_ORDER_RANK` 新增 `target_changed: 1`、`eliminated: 8`。同一 tick 內，`eliminated` 排在 `ko` 之前（穩定排序加上產生順序）。

### 3.4 多對多命中判定

- **有效受擊者**：不是攻擊者本人、未淘汰、不是隊友（分隊格式）。無敵或頓幀的規則維持現行。
- **近戰**：每位攻擊者（依欄位序）的每個生效判定段，與**每位**有效受擊者（依欄位序）分別檢查。
  - 計次鍵為 `(攻擊者, 招式 instanceId, windowIdx, defenderSlot)`：同一判定段對同一受擊者最多命中 1 次。
  - 判定段範圍內的所有受擊者都可以各中 1 次，用來實作 AoE／wide_arc。
- **投射物**：
  - 計次鍵為 `(projectileId, 段次, defenderSlot)`。
  - 穿透型與多段型（`water_jet`、`water_dragon`、`steam_blast`、`cryo_beam`）：每一段可以命中所有重疊的有效受擊者，該段有命中任何人就扣 1 次 `hitsRemaining`。
  - 單發型（`oil_splash`、`arc_bolt`、`cryo_flask` 直擊）：命中**最近**的 1 位（相同取較小欄位）後就結束。
  - 爆炸型（`flashbang` 爆閃、落地生成區域）：範圍內的有效受擊者各結算 1 次。
  - 若現行 `docs/expansion-12-spec.md` §4 有更具體的分類，以該分類為準，但計次鍵規則不變。
- **地面區域**：區域內所有有效受擊者都受影響（擁有者本人除外；分隊格式中隊友也除外）。持續傷害、緩速、脈衝的計時器依 `(zoneId, defenderSlot)` 各自獨立。區域持續傷害仍然不發 `hit` 事件。
- **同 tick 結算**：
  - 先依本 tick 開始時的狀態收集所有命中，再依 (攻擊者欄位, 受擊者欄位) 升冪套用。
  - 同一受擊者在同一 tick 被多人命中時：傷害依序累加；頓幀取最大值；受擊反應取最強的一筆（launch > knockdown > hit_heavy > hit_light，相同取較小攻擊者欄位），擊退方向也取那一筆。
  - 雙方互中（trade）的規則逐對延用現行。
- **連段與浮空**：
  - `ComboState` 記錄攻擊者對「最近一次命中的受擊者」的連段數；改打其他人時重新計數。
  - **浮空追打上限 `JUGGLE_LIMIT` 依受擊者計算**，跨攻擊者共用，避免多人無限連。
- **頓幀**：只凍結命中雙方，其他角色照常推進。
- **`elimination.by`**：最後一位對受擊者造成傷害的攻擊者，區域傷害也算。

### 3.5 推擠分離與邊界

- 對所有存活角色做多輪 pairwise 分離，最多 8 輪，沒有重疊就提早結束。
  - 每輪依 (i, j) 欄位升冪逐對套用現行雙人規則：高度重疊才推；單方頓幀時以頓幀方為 anchor；靠牆無法推開的部分由另一方往內側承擔。
- 每輪之後都做 `r ≤ 12 m` 夾限。
- 撞邊檢查與必殺位置鎖定逐角色或逐對沿用現行。
- **不變式**（每 tick 結束時）：
  - 所有角色 `hypot(x, z) ≤ 12 + 1e-9`。
  - 高度重疊的存活角色兩兩水平距離 `≥ 0.8 − 1e-6` m（`PUSH_MIN_DISTANCE`）。
  - 淘汰者不參與。

### 3.6 淘汰、名次與結算

- **3 人以上或分隊（回合中）**：步驟 10 時 `hp ≤ 0` 的存活者會被淘汰（`reason:'ko'`），並發出 `eliminated`。
  - 中途淘汰**不會**觸發全場慢動作。
  - 決定勝負的那一次淘汰之後，接著發出 `ko` 與 `slow_motion`，走現行 ko → round_end 流程。
- **個人名次**（ffa）：同一 tick 淘汰 k 人、淘汰前存活 A 人時，這 k 人並列名次 `A − k + 1`。最後存活者為 1。
- **回合結束條件**：
  - ffa：存活 ≤ 1 人。
  - 分隊：任一隊全滅。
  - 最後同 tick 全滅 → `reason:'double_ko'`；`winner`／`winnerTeam` 皆為 null，最後同 tick 淘汰者並列第 1 名。
- **時間到**：
  - ffa：存活者依 `hp/maxHp` 降冪排名（差值 ≤ 1e-9 視為並列，採競賽排名 1,1,3）；已淘汰者保留原名次。名次 1 只有一人時，他就是 `winner`，否則為 null。
  - 分隊：比較兩隊的 Σ(hp/maxHp)，淘汰者記為 0；高者勝，差值 ≤ 1e-9 為平手。
- **分隊**：`winner` 一律為 null，改看 `winnerTeam`。`RoundResult.placements` 以隊伍計：勝隊 1、敗隊 2，平手兩隊都是 1。`EliminatedEvent.placement` 仍是個人淘汰順序，只用於擊殺公告。
- **回合勝場**：
  - ffa：`winner` +1；平手時，所有名次 1 的人各 +1（2 人雙 KO 或時間到平手時，與現行「雙方各 +1」一致）。
  - 分隊：勝隊每位成員 +1，`teamRoundWins[勝隊]` +1；平手時兩隊都 +1。
- **整場結束**：
  - ffa：有人的 `roundWins` 達到 `roundsToWin`。同一回合有多人同時達到時，`winner` 為 null。
  - 分隊：以 `teamRoundWins` 判定，兩隊同時達到時平手。
- **R3 提前結算**：任何時刻，連線中（未被 `forfeits`）的參戰者不足 2 人，或全都在同一隊時：
  - 本回合以 `reason:'ko'` 立即結算，勝者為剩下的人或隊伍。
  - 接著**直接** `match_end`，不管 `roundsToWin`。
  - 2 人對局有一方斷線時也適用。
- **整場名次 `MatchState.placements`**（`match_end` 時寫入，並放進 `MatchEndEvent`）：
  - ffa：依 `roundWins` 降冪；相同時比最後一回合的名次（升冪）；仍相同則並列。
  - 分隊：勝隊 1、敗隊 2，平手兩隊都是 1。
- **勝負動作**：回合結束時，存活的勝者（分隊為勝隊存活成員）進入 `victory`，其他存活者進入 `defeat`；淘汰者維持凍結。

### 3.7 2 人相容（硬性門檻）

- 2 人 ffa 對局中，所有**既有欄位**的逐 tick 數值與事件，必須與改動前**逐位元一致**。
- **重構前**要先錄製 golden 軌跡，存到 `test/core/fixtures/duelGolden.json`：
  - 至少 6 組不同職業組合的 AI 對 AI 對局，每組 ≥ 1800 tick。
  - 再加上手寫輸入序列，涵蓋投射物、區域、必殺、時間到與雙 KO。
  - 每 tick 只對**既有欄位**做雜湊，並保存事件序列。
- 新欄位在 2 人對局固定為：`targetSlot` = 對手、`teamId` = null、`eliminated` = false、`elimination` = null；`results[].placements` 與 `placements` 依 §3.6 計算；`teamRoundWins` = null、`winnerTeam` = null。只有走 `forfeits` 路徑時才會發 `eliminated`。
- 既有 `test/core/` 全部維持綠燈。`test/net/stateHash.test.ts` 的鍵集合測試會因新欄位失敗，**這是預期的**，由網路工程師更新 `hashMatchState`／`HASHED_*_KEYS`，把新欄位納入雜湊。

### 3.8 決定性與效能

- 同一個 config 加上同一串輸入，必須得到完全相同的狀態與事件，包括 8 人與分隊。
- 迭代順序一律依欄位升冪；禁止依 Map／Set 的插入順序決定命中結果。
- 效能預算：8 人、固定 seed、偽隨機輸入（固定 seed 的 LCG）連續跑 3600 tick，Node 單核總時間 < 1.5 s（測試用 10 s 逾時，避開 CI 抖動）。

### 3.9 AI 與輸入

- `src/ai/`：只做最小相容，讓核心 helper 換成寬型別後仍能編譯，1v1 行為不變。PvE 不擴充多人。
- `src/input/`：鍵盤與手把 provider 依 `DEFAULT_TARGET_SWITCH_BINDINGS` 輸出 `targetCycle`。
  - 右搖桿要有遲滯：越過門檻觸發一次，回到回彈範圍內才能再觸發。
  - 觸控控制器實作 `targetCycle?`／`targetSelect?` 的鎖存。
  - 既有 9 鍵行為不變。

### 3.10 `test/core/` 測試清單

1. 2 人 golden 逐 tick 一致（§3.7）。
2. 環形出生：2／3／4／5／8 人與 2v2／3v3／4v4 的出生姿態等於 `arenaSpawnLayout`，全員面向原點。
3. 多目標：初始鎖最近；手動 next／prev 跳過淘汰者與隊友；目標淘汰或躲入濃煙／蒸氣幕時自動重鎖；全員淘汰後為 null；2 人忽略切換。
4. AoE：同一判定段命中 3 人各 1 次；多段投射物每段命中所有人；單發投射物只中最近 1 人；分隊時近戰、投射物、區域都不傷隊友。
5. 推擠：8 人擠在半徑 1 m 內，經 N tick 後符合不變式；淘汰者不推擠。
6. 淘汰與名次：同 tick 多人淘汰並列；時間到依血量排名；分隊全滅；最後同 tick 全滅為平手。
7. 斷線 `forfeits`：3 人中途斷線 1 人，對局繼續；剩 1 人時立即 `match_end`；非 fighting 階段先記待處理；冪等。
8. 回合與整場：ffa 單回合；分隊 BO3 的 `teamRoundWins`；整場名次。
9. 決定性：8 人與 4v4 各跑兩次，逐 tick 雜湊相同。
10. 效能預算（§3.8）。
11. `test/smoke.test.ts`：補上 `validateBattleLineup`、`arenaSpawnLayout`、`roomSyncModeFor`、`crowdPerformanceProfile` 的契約守護。

---

## 4. 星狀 WebRTC 協議（`src/net/`，網路工程師實作）

### 4.1 拓撲、檔案與邊界

- **星狀拓撲**：房主最多同時有 7 條 `RTCPeerConnection`（含 offering、connecting、open 各狀態），每位加入方只有 1 條往房主的連線。
  - 永遠用 `{ iceServers: [] }`。
  - 零後端、零 STUN／TURN、零 WASM、零 Worker／Service Worker、零外部 URL。
- **新檔案**（建議）：
  - `roomPeer.ts`：席位連線管理，與既有 `peer.ts` 共用內部 peer 核心。
  - `roomProtocol.ts`：房間訊息。
  - `roomInput.ts`：上行量化與房主端合併。
  - `snapshot.ts`：快照編解碼。
  - `interpolation.ts`：加入方插值緩衝。
  - 一律由 `index.ts` 匯出。
- 既有 2P API 與 `test/net/` 全部維持不變、全綠：`createLanHost`、`joinLanHost`、`createLockstepSession`、`hashMatchState`、`encodeMessage`／`decodeMessage`、`sdpCodec`。
  - 為了共用而重構 `peer.ts` 內部是允許的，但公開行為與測試不能變。
- 邊界：沿用 `docs/architecture.md` §2 的 `src/net/` 規則。新檔案納入 `boundary.test.ts` 掃描。

### 4.2 席位連線 API

```ts
createLanRoomHost(options?: LanRoomOptions): LanRoomHost;           // 同步建立，不預建 PC
interface LanRoomHost {
  readonly role: 'host'; readonly seat: 0; readonly disposed: boolean;
  seatState(seat: GuestSeatIndex): 'empty' | 'offering' | 'connecting' | 'open';
  seatRttMs(seat: GuestSeatIndex): number | null;
  openSeats(): GuestSeatIndex[];                                    // 狀態為 open 的席位（升冪）
  openSeat(seat: GuestSeatIndex): Promise<string>;                  // 建該席 PC → 非 trickle 收集 → Offer 連線碼
  acceptSeatAnswer(seat: GuestSeatIndex, answerCode: string): Promise<void>; // 等 DataChannel open + room_hello
  regenerateSeat(seat: GuestSeatIndex): Promise<string>;            // = releaseSeat(seat,'regenerate') + openSeat(seat)
  releaseSeat(seat: GuestSeatIndex, reason?: 'kick' | 'regenerate' | 'user'): void; // 冪等
  send(seat: GuestSeatIndex, msg: RoomHostMessage): boolean;
  broadcast(msg: RoomHostMessage, filter?: (seat: GuestSeatIndex) => boolean): number; // 回傳送出席位數
  on(event: 'seat_open', l: (seat) => void): () => void;
  on(event: 'seat_closed', l: (seat, info: LanCloseInfo) => void): () => void;
  on(event: 'message', l: (seat, msg: RoomGuestMessage) => void): () => void;
  on(event: 'rtt', l: (seat, ms: number) => void): () => void;
  dispose(): void;                                                  // 冪等：對 open 席位盡力送 leave，關閉全部 PC 與計時器
}
joinLanRoom(offerCode: string, options?: LanRoomOptions): Promise<LanRoomGuest>; // decode 失敗不建 PC
interface LanRoomGuest {
  readonly role: 'guest'; readonly localCode: string; // Answer 連線碼
  readonly seat: GuestSeatIndex | null;                // room_hello 後得知
  readonly state: 'connecting' | 'open' | 'closed'; readonly rttMs: number | null;
  waitForOpen(): Promise<GuestSeatIndex>;
  send(msg: RoomGuestMessage): boolean;
  on('open' | 'message' | 'rtt' | 'close', ...): () => void;
  dispose(): void;
}
```

- **連線碼**：沿用現行非 trickle 精簡連線碼格式（`AR1O.`／`AR1A.`，含版本識別與 CRC-32）。既有 QR、掃碼與貼碼管線可以直接使用。
  - 每席的碼只能用一次；`regenerateSeat` 會讓舊碼失效。
  - 協議區隔放在握手階段：房間用 `room_hello`。2P peer 收到 `room_hello`，或房間收到 2P `hello`，一律以 `room_protocol_mismatch` 關閉。
- **計時與選項**：沿用 `DEFAULT_LAN_PEER_OPTIONS`（收集軟／硬逾時、`connectTimeoutMs`、心跳 1 s／逾時 6 s、ICE 斷線寬限 2.5 s）。
  - 房主端的 `offering` 席位不自動逾時；使用者可以重新產生或釋放。
  - 加入方沿用 `answerWaitTimeoutMs`。
- **新錯誤碼**：`room_seat_busy`、`room_seat_invalid`、`room_protocol_mismatch`、`room_host_left`、`room_kicked`、`snapshot_invalid`、`snapshot_too_large`。需在 `errors.ts` 補上分類。

### 4.3 房間訊息（`roomProtocol.ts`）

- `ROOM_PROTOCOL_VERSION = 1`；JSON 字串；`ROOM_MAX_MESSAGE_CHARS = 16384`，超過不解析、直接拒收。
- 驗證規則與 2P 相同：鍵集合完全相符、整數範圍、列舉白名單。
- 發送者的席位由連線推得，訊息本身不帶席位，只有 `room_hello`（房主 → 加入方）例外。
- 房主端收到加入方的請求，一律**先驗證再套用**，然後重新廣播 `room_roster`。房主是名冊的唯一真相。

| type | 方向 | 欄位 |
| --- | --- | --- |
| `room_hello` | 雙向（內部） | `protocol`、`role`、`build`（≤ 64）、`seat`（房主送指派的席位 1..7；加入方送 −1） |
| `heartbeat`／`heartbeat_ack`／`leave` | 雙向（內部） | 與 2P 相同 |
| `room_roster` | 房主 → 全體 | `rev` uint32、`phase` ∈ `lobby｜character_select｜stage_select｜loading｜battle｜result`、`format`、`seats`：8 筆 `{ occupied, connected, role, team: 0｜1｜null, fighterId｜null, locked }` |
| `room_set_role` | 加入方 → 房主 | `role`（只在 lobby、character_select、result 階段有效） |
| `room_set_team` | 加入方 → 房主 | `team` 0｜1（只在分隊格式且非 battle 階段有效） |
| `room_select` | 加入方 → 房主 | `fighterId`、`locked` |
| `room_stage` | 房主 → 全體 | `stageId`、`confirmed` |
| `room_match_start` | 房主 → 全體 | `matchId` uint32、`syncMode`、`format`、`fighters` FighterId[2..8]、`teams` TeamId[]｜null、`slotSeats` RoomSeatIndex[]（欄位 → 席位）、`stageId`、`seed` uint32、`rules {roundsToWin 1..5, roundTimeSeconds 30..300}`、`snapshotHz` 20..30、`inputDelayFrames` 1..10、`hashIntervalFrames` 1..600 |
| `room_ready` | 加入方 → 房主 | `matchId`（載入完成） |
| `room_go` | 房主 → 全體 | `matchId`（開始模擬或 Lockstep） |
| `room_input` | 參戰加入方 → 房主 | `matchId`、`seq` uint32、`move` [−127..127]×2、`buttons` uint32（2P 位元格式）、`viewYaw` 0..65535、`target` 0｜1｜2（無／下一位／上一位）、`select` −1..7 |
| `room_snapshot` | 房主 → 全體 | `matchId`、`seq` uint32、`data`（base64url 字串，§4.6） |
| `room_pause` | 房主 → 全體 | `paused`、`reason`（host_snapshot 模式只有房主能暫停） |
| `room_seat_event` | 房主 → 全體 | `seat`、`event` ∈ `joined｜left｜timeout｜kicked`（提示用；名冊以 `room_roster` 為準） |
| `room_return_to` | 房主 → 全體 | `screen` ∈ `lobby｜character_select｜stage_select` |
| `input_frame`／`state_hash` | 雙向 | **只在 `syncMode = 'lockstep'` 的 battle 階段**接受，格式與 2P 完全相同，交給既有 `LockstepSession` 處理（房主 localSlot 0、加入方 1） |

- **開戰流程**：
  1. 房主用 `validateBattleLineup` 檢查名單，然後送出 `room_match_start`。
  2. 各端載入完成後送 `room_ready`。
  3. 所有參戰加入方都 ready（觀戰者不阻擋），或 `readyTimeoutMs`（預設 20 s）到期，房主就送出 `room_go`。逾時未 ready 的參戰者在第 1 tick 列入 `forfeits`。
  4. `matchId` 不等於目前場次的 `room_input`／`room_snapshot` 一律丟棄，不報錯。
- **賽後**（phase = `result`）：
  - 成員自由送 `room_set_role`（R2）。
  - 房主可以送新的 `room_match_start`（新的 `matchId` 與 `seed`）直接再戰，或送 `room_return_to`。

### 4.4 輸入上行與房主合併（`roomInput.ts`）

- **加入方**：每 60 Hz 送一筆 `room_input`。量化方式與 2P 相同，另加 `target`／`select`。觀戰者不送。
- **房主**：`createRoomInputMerger()`。每個房主 tick，對每個參戰欄位取出合併結果：
  - `held`、`move`、`viewYaw`：取最後一筆。
  - `pressed`、`released`：上一個 tick 之後收到的所有訊息做 OR（輕點鎖存不能遺失）。
  - `targetCycle`／`targetSelect`：取第一個非零值。
  - 沒有新訊息時沿用上一筆的 `held` 與 `move`，`pressed`／`released` 清空。
  - 超過 `inputStaleMs`（預設 250 ms）沒有任何訊息時，改為 `neutralInput`。
  - 房主自己的欄位直接使用本機 provider。
  - 合併結果組成 `MultiSimulationInput`：`players` 依欄位索引；`playerViewYaws` 為各端量化還原值；`viewYaw` = 欄位 0 的值。

### 4.5 同步模式

- **`lockstep`**：恰 2 人且都參戰。透過房間通道交換 2P 的 `input_frame`／`state_hash`，雙端都執行 `createCombatSimulation(MatchConfig)`，行為與既有 2P 完全相同。
  - 加入方斷線時（R3）：房主不再等待 Lockstep，改在本機以 `forfeits: [1]` 推進到 `match_end`。
- **`host_snapshot`**：只有房主執行 `createCombatSimulation(MultiMatchConfig)`，以固定 60 Hz 推進。
  - 每 `round(60 / snapshotHz)` tick，用 `room_snapshot` 廣播全量快照，附上自上次快照以來的全部事件。預設 30 Hz，可在 20–30 Hz 間調整。
  - 加入方與觀戰者**不執行模擬**，只解碼、插值、渲染。
  - 參戰加入方的本機輸入只上行，不做本機預測。

### 4.6 快照編解碼（`snapshot.ts`）

```ts
encodeRoomSnapshot(state: DeepReadonly<MultiMatchState>, events: readonly MultiCombatEvent[], seq: number): { data: string; carried: number };
decodeRoomSnapshot(data: string, config: MultiMatchConfig): NetResult<{ seq: number; state: MultiMatchState; events: MultiCombatEvent[] }>;
```

- **格式**：DataView 小端序二進位，再用既有 `encoding.ts` 轉成 base64url。
  - 開頭為版本位元組加總長度。
  - 解碼失敗只回傳 `snapshot_invalid`，不丟例外、不改動任何狀態。
- **全量快照**（v1 不做差分）：包含 `MatchState` 中除了 `config`、`results` 以外的所有欄位，以及每位 `FighterState` 的全部欄位（含 §2.2 新增欄位）。
  - `config` 來自 `room_match_start`。
  - `results` 由解碼端依 `round_end` 事件累積。
  - `moveId` 由 `fighterId` 與 `action.state` 推得；`loop` 由狀態推得。
- **事件**：用逐型別欄位描述表做二進位編碼，涵蓋 §2.2 全部 30 種事件，並保留原始 tick。
  - 超過訊息上限時，剩下的事件順延到下一筆快照（`carried` 回報筆數），依序送達、不會遺失。
- **量化**（解碼後與原值的誤差須在半個量化步長內）：

  | 欄位 | 編碼 |
  | --- | --- |
  | position | int16，1 mm |
  | velocity | int16，1/256 m/s |
  | facingYaw | uint16，同 viewYaw |
  | hp、maxHp | uint16，×16 |
  | meter／guard 與其上限 | uint16，×256 |
  | mechanic.value／max | uint16，×64 |
  | status magnitude | uint16，×1000 |
  | timeScale | uint16，×1000 |
  | 各類幀數 | uint16 |
  | tick、zone／projectile id | uint32 |
  | 欄位 | uint8，255 = null |

- **體積預算**（測試斷言）：
  - 典型 8 人狀態（每人 2 個狀態效果、全場 6 個區域、6 個投射物、12 個事件）≤ **1,536 bytes**（約 2,048 字元）。
  - 2 人 ≤ 400 bytes。
  - 單一訊息硬上限 16,384 字元。
  - 頻寬：8 人、30 Hz、7 席，房主上行 ≤ 400 KB/s。

### 4.7 加入方插值緩衝（`interpolation.ts`）

- `createSnapshotBuffer({ snapshotHz, delayTicks? })`
  - `delayTicks` 預設為 2 個快照間隔：30 Hz 時 4 tick，20 Hz 時 6 tick。可依抖動自適應，範圍 2..10。
  - `push(decoded)`：依 `seq` 排序去重，最多保留 32 筆。
  - `sample(nowMs)` 回傳 `{ state: DeepReadonly<MultiMatchState>; renderTick; events: MultiCombatEvent[] }`。
- **renderTick**：最新快照的 tick，加上自收到該快照起經過的時間 ×60（平滑處理），再減去 `delayTicks`。
- **插值**：
  - 連續欄位線性插值：position、velocity、區域與投射物位置。`facingYaw` 取最短弧插值。
  - `action.frame`／`normalized` 只有在前後快照的 `state` 與 `instanceId` 都相同時才插值。
  - 其餘離散欄位取「較舊那一筆」，直到 renderTick 到達下一筆的 tick。
  - 區域與投射物依 id 配對；只出現在一邊的，在 renderTick 到達時出現或消失。
- **事件**：renderTick 越過事件的 tick 時才放出，每個事件**恰好一次**，依原順序。
- **斷流**：沒有更新的快照時，停在最後一筆，最多外推 3 tick，之後凍結。

### 4.8 斷線與釋放（不炸房）

- **非房主斷線或心跳逾時**：只釋放該席位。房主發出 `seat_closed` 事件，並廣播 `room_seat_event` 與新的 `room_roster`。
  - 斷線者是參戰者時，房主在下一個 tick 送出 `forfeits: [slot]`（R3）。
  - 其他連線、計時器與模擬完全不受影響。
- **房主離開、斷線或 `dispose()`**：所有加入方收到 `close`（遠端 `leave` 或心跳逾時），以 `room_host_left` 回大廳。不做熱轉移。
- **冪等**：`releaseSeat`、`dispose` 重複呼叫都是 no-op。
- 全部 `dispose()` 之後必須是：
  - 存活 PC 數 0、計時器 0；
  - PC／DC 監聽器全部移除；
  - 每條 PC 的 `close()` 恰好呼叫 1 次。

### 4.9 `test/net/` 測試清單

1. `roomProtocol`：逐型別驗證，包含鍵集合、範圍、方向（加入方不能送房主專用訊息）、長度上限；lockstep 專用訊息只在對應模式接受。
2. 星狀 1 對 7（mock RTC）：
   - 7 席同時 `openSeat`：碼各不相同，每次 factory 建立都斷言 `iceServers: []`。
   - 以亂序 `acceptSeatAnswer` 後 7 席全部 open；`broadcast` 送達 7 席。
   - 錯誤的 Answer 只 reject，不關閉席位；`regenerateSeat` 會讓舊碼失效。
   - 存活 PC 數始終 ≤ 7。
3. 單端斷線不炸房：席位 3 心跳逾時或 ICE 失敗 → 只有席位 3 收到 `seat_closed`，其他 6 席照常收發；重開席位 3 可以成功。
4. 冪等釋放與 `dispose`：最後 PC 0、計時器 0、每條 PC 的 `close()` 恰 1 次。房主 dispose → 所有加入方收到 `room_host_left`。
5. 快照往返：用真實核心 8 人與 4v4 對局取 600 tick 的狀態，`encode`→`decode` 後誤差在量化步長內；30 種事件往返；符合 §4.6 預算；壞資料回傳 `snapshot_invalid`；事件溢位會順延。
6. 插值：renderTick 單調遞增、yaw 跨 ±π、區域與投射物 id 配對、斷流停格、事件恰好一次。
7. 輸入合併：多筆訊息的 pressed 鎖存、stale → neutral、`target`／`select` 對應到 `targetCycle`／`targetSelect`。
8. 端到端模擬：房主跑 8 人核心並以 30 Hz 廣播給 7 個 mock 加入方，第 300 tick 席位 3 斷線 → `forfeits` → 其餘人繼續；到 `match_end` 時各加入方的最終狀態與房主一致（在量化誤差內）。
9. 房間 lockstep：2 人房間走 `LockstepSession`，雙端雜湊一致。
10. `hashMatchState` 涵蓋 §2.2 新增欄位；`HASHED_*_KEYS` 與真實模擬的 `Object.keys` 相等。
11. `boundary.test.ts` 涵蓋新檔案。

---

## 5. 下游工作緒介面

### 5.1 3–8 人自動降載效能最佳化、多人鏡頭與觀戰視角

- **檔位**：一律用 `crowdPerformanceProfile(fighterCount, { mobile, quality })`。2 人恆為 `duel`，現行畫質與 E2E 基準不變。
- **假陰影**：3 人以上時關閉角色 `castShadow`，改用單一 `InstancedMesh` 腳底假陰影（1 draw call、最多 8 實例，隨跳躍高度縮小並淡化）。
- **骨架節流**：焦點角色（本機、鎖定目標，觀戰時為跟隨對象）維持 60 Hz 骨架更新；其他角色交錯以 30 Hz 呼叫 `playState`（傳入累積的 dt），位置與面向每幀插值。
- **辨識**：用 `characterVariantForSlot` 選材質變體，並以 `RigVisualFlags.slotMarkerColor`（`fighterMarkerColor`）標示，讓同職業的多名角色也能區分。
- **鏡頭**：
  - 參戰者：框住「本機 + `targetSlot`」，沿用既有鎖定鏡頭與淨空規則，不做分割畫面。
  - 觀戰：全場鳥瞰（框住全體存活者），或角色跟隨（上一位／下一位／自動焦點；自動焦點依最近的 `hit`／`eliminated` 事件切換）。
- **遮擋射線**：只對焦點角色檢測，上限 `maxOcclusionRays`。
- **VFX／音效**：VFX 池上限固定；狀態光環依欄位動態配置。音效同時發聲 ≤ 8，同一 cue 有 `sameCueMinIntervalMs` 節流。
- **資料來源**：只讀 `DeepReadonly<MultiMatchState>` 與 `MultiCombatEvent`。2P 狀態可以直接傳入（協變）。

### 5.2 2–8 人區網房間大廳、參戰／觀戰選角與跨裝置 HUD 整合

- **大廳**：8 席，每席各有 QR 與貼碼，透過 `openSeat`／`acceptSeatAnswer`／`regenerateSeat`。房主選 `format`，成員切換身分與隊伍。開戰按鈕依 `validateBattleLineup` 與「參戰 ≥ 2」啟用。
- **同步模式**：用 `roomSyncModeFor()` 決定。`host_snapshot` 時，房主組裝 `MultiSimulationInput`（§4.4）並廣播快照；加入方用 `createSnapshotBuffer` 取得插值後的狀態與事件，交給渲染層。
- **HUD**：
  - 2 人維持經典雙血條。
  - 3–8 人改用本機狀態條、鎖定目標，以及全體迷你血條列。點選迷你血條 → `targetSelect`。
  - 行動觸控加上目標切換鈕 → `TouchControlsSink.targetCycle`。
  - 觀戰者不建立戰鬥輸入，隱藏觸控戰鬥鍵，改顯示觀戰視角列。
- **結算**：顯示 `placements` 完整名次（分隊另看 `winnerTeam`），以及淘汰原因（KO／斷線）。賽後依 R2 手動切換身分，再戰、換角或換場地都不中斷連線。
- **斷線提示**：顯示 `room_seat_event`；房主離開時以 `room_host_left` 回大廳。

### 5.3 多頁 WebRTC 2–8 人 E2E 效能驗收、文件更新與 Pages 重部署

驗收情境（依本文件規則）：

- 多頁星狀房間，含參戰與觀戰。
- 參戰不足 2 人時阻擋開戰；分隊人數不符時阻擋開戰。
- 切換目標。
- 觀戰視角切換。
- 非房主單端斷線 → 淘汰並保留名次，其他人繼續。
- 剩 1 人或 1 隊時提前結算。
- 賽後手動輪替。
- 3 人以上自動降載的 draw call 與幀時間預算。
- 預覽 CSP 零違規、零外部請求、零 WASM／Worker、`RTCPeerConnection` 零殘留。

---

## 6. 本工作緒驗收門檻

- `npm run typecheck`、`npm test`、`npm run build` 皆 exit 0。
- 既有 `test/` 全綠，2 人 golden 一致。
- 禁區零變更：`src/render/`、`src/vfx/`、`src/audio/`、`src/game/`、`src/ui/`、`src/stages/`、`src/assets/`、`public/assets/`、`e2e/`、`README.md`、`package.json`。不新增 npm 依賴。
- 交付時更新 `docs/architecture.md`，反映 2–8 人架構，並通知 §5.1 工作緒。
