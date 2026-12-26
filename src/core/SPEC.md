# 核心戰鬥引擎與 PvE AI 規格（實作藍圖）

擁有者：工作緒「核心戰鬥引擎與 PvE AI」。路徑：`src/core/`、`src/input/`、`src/ai/`、`test/core/`。
基準契約：`docs/architecture.md`、`src/types/combat.ts`、`src/types/input.ts`、`src/data/roster.ts`（**不得修改**）。
所有數值為首版基準，集中在 `src/core/constants.ts` 與 `src/core/frameData/*`，供「整合驗收」工作緒調校。

## 0. 硬性規則

- `src/core/`、`src/ai/`：禁止 `three`、DOM、`Math.random`、`Date.now`、`performance.now`。亂數只用 `src/core/rng.ts`（mulberry32，種子 = `MatchConfig.seed`；AI 用 `seed ^ 0x9e3779b9 ^ slot`）。
- `src/ai/` 可 import `src/core/` 的**純資料與純函式**（`frameData`、`constants`、`availability`、`math`），不得 import `simulation` 內部可變狀態。
- `src/input/` 只依賴 `src/types/` 與 DOM 型別；DOM 物件一律以參數注入（Node 測試用假物件）。
- 固定 60 Hz；所有時間以整數幀計。傷害一律 `Math.round` 為整數，hp 下限 0。
- 面向只用 `forwardFromYaw` / `yawFromDirection`。角色右方向量 `right(yaw) = (-cos yaw, 0, sin yaw)`（解剖學右側）。
- 對外狀態 `state` 直接回傳內部 `MatchState`（型別為 `DeepReadonly`，不逐幀複製）；核心私有資料放在 `InternalFighter`，**不得**塞進 `FighterState`。

## 1. 檔案與公開介面

| 檔案 | 內容 |
| --- | --- |
| `src/core/index.ts` | 公開匯出（整合層只 import 這裡） |
| `src/core/constants.ts` | 物理、系統、計量表、回合時間等可調常數（§3） |
| `src/core/rng.ts` | `createRng(seed): { next(): number /*[0,1)*/; int(n): number; state(): number }` |
| `src/core/math.ts` | 向量、`wrapAngle`、`angleDiff`、`pointSegmentDistance`、`worldToScreenMove`（§9.4） |
| `src/core/frameData/types.ts` | `MoveFrameData`、`HitWindow`、`HitboxShape`、`MotionSegment`、`FighterTuning`（§5） |
| `src/core/frameData/{chef,firefighter,surgeon,worker}.ts` | 各 8 招幀數據 + 角色調校值 |
| `src/core/frameData/index.ts` | `FRAME_DATA: Readonly<Record<MoveId, MoveFrameData>>`、`FIGHTER_TUNING: Readonly<Record<FighterId, FighterTuning>>`、`getMoveFrameData(id)` |
| `src/core/fighter.ts` | `createFighterState(slot, id)`、`InternalFighter`（輸入緩衝、命中登錄、鎖定、煙霧反擊旗標…） |
| `src/core/actions.ts` | `enterAction()`（instanceId+1）、`advanceAction()`、可行動判定、取消規則 |
| `src/core/inputBuffer.ts` | 6 幀指令緩衝（§4.2） |
| `src/core/movement.ts` | 走位、衝刺、跳躍、重力、鎖定面向、推擠、邊界 |
| `src/core/hitDetection.ts` | 受擊膠囊、`sphere` / `arc` 判定、投射物判定 |
| `src/core/combat.ts` | 命中結算：防禦、霸體、反擊、補正、氣量、頓幀、擊退、反應 |
| `src/core/projectiles.ts`、`zones.ts`、`status.ts`、`mechanics.ts` | 投射物、地面區域、狀態效果、4 職業機制 |
| `src/core/availability.ts` | `canStartMove(fighter: DeepReadonly<FighterState>, slot: AttackActionState): boolean`（核心與 AI 共用，只讀公開狀態） |
| `src/core/match.ts` | BO3 階段機（§7） |
| `src/core/simulation.ts` | `createCombatSimulation(config: MatchConfig): CombatSimulation` |
| `src/input/{edges,keyboard,gamepad,factory,index}.ts` | §8 |
| `src/ai/{rng,perception,profiles,strategies,synth,controller,index}.ts` | §9 |

`src/core/index.ts` 匯出：`createCombatSimulation`、`createMatchConfig(partial)`（填預設 rules / seed）、`FRAME_DATA`、`FIGHTER_TUNING`、`getMoveFrameData`、`canStartMove`、`CORE_CONSTANTS`。
`src/input/index.ts`：`createInputProvider(source, inputConfig, env)`、`InputEnv`。`src/ai/index.ts`：`createPveController(difficulty, seed): PveController`。

## 2. 每 tick 處理順序（決定性；同步驟內一律先 slot 0 再 slot 1）

1. `state.tick++`；`match.ts` 處理階段計時（非 `fighting` 階段忽略玩家輸入，但物理照跑）。
2. 寫入輸入緩衝（頓幀中照常緩衝）。
3. 每位角色：頓幀 > 0 → 遞減後**跳過 4–5**（frame 不前進、不移動）。否則遞減 `stunFrames`、`invulnerableFrames`、狀態效果；`advanceAction()`；依輸入嘗試轉移動作（§4）。
4. 移動積分：`pos += v / 60`；重力；招式位移段；鎖定面向（§6.1）。
5. 推擠分離 → 競技場夾限 → `boundary_impact`。
6. 投射物前進、地面區域計時與傷害、生成／結束事件。
7. 命中偵測：先收集**本 tick 雙方**所有命中，再一起結算（允許互換傷害 trade）。
8. 套用頓幀、擊退、反應動作。
9. 職業機制更新、氣量 `meter_full`、防禦值回復。
10. KO / 時間到判定 → 事件。
事件陣列順序：階段事件 → 動作事件（move_start、ultimate_start、dash、jump、land）→ attack_active → hit / guard / guard_break / super_armor_absorb → 投射物、區域 → status → mechanic → meter_full → ko / time_up / slow_motion / round_end / match_end。

## 3. 系統常數（`constants.ts`）

| 名稱 | 值 | 說明 |
| --- | --- | --- |
| `GRAVITY` | 25 m/s² | |
| `JUMP_VELOCITY` | 7.75 m/s | 頂點約 1.2m，滯空約 38 幀；起跳時鎖定水平速度 = 移動方向 × 走速 |
| `GROUND_FRICTION` | 18 m/s² | 只作用於擊退／招式殘速，走路速度直接指定 |
| `PUSH_MIN_DISTANCE` | 0.8 m | 2 × `CHARACTER_SCALE.collisionRadius` |
| `INPUT_BUFFER_FRAMES` | 6 | 同 `DEFAULT_*_INPUT.inputBufferFrames` |
| `GUARD_ARC_DEG` | 100 | 攻擊來向與面向夾角 ≤ 100° 才擋得住；背後必中 |
| `GUARD_REGEN_DELAY` / `GUARD_REGEN_PER_SEC` | 90 幀 / 20 | 上次被削防後 |
| `GUARD_BREAK_FRAMES` | 50 | 結束後 guard 回滿 |
| `CHIP_RATIO` | 0.10 | 僅技能與必殺被防時 |
| `COUNTER_DAMAGE` / `COUNTER_HITSTUN_BONUS` | ×1.2 / +6 | 受擊方處於攻擊 `startup` 階段 |
| `COMBO_SCALING` | 第 n 段：n≤2 → 1；之後 `max(0.35, 1 − 0.1(n−2))`；必殺技段數下限 0.5 | |
| `METER_ON_HIT` / `METER_ON_TAKEN` | 傷害 × 0.10 / × 0.06 | 必殺技命中不回氣 |
| `METER_ON_GUARD` | 防守 +3、攻方 +1 | |
| `LAUNCH_VY` / `LAUNCH_VH` | 8 / 2.5 m/s | `launch` 反應基準（招式可覆寫） |
| `KNOCKDOWN_VY` | 4 m/s | 地面 `knockdown` 反應的小浮起 |
| `JUGGLE_LIMIT` | 3 | 浮空中可再被打幾段；超過後落地前無敵 |
| `KNOCKDOWN_FALL_FRAMES` / `KNOCKDOWN_LIE_FRAMES` | 20 / 40 | §6.4 |
| `WAKEUP_FRAMES` | 24 | 起身期間無敵 `COMBAT_BASELINE.wakeupInvulnerableFrames`（30） |
| `BOUNDARY_IMPACT_SPEED` | 6 m/s | 受擊／倒地中外向徑向速度超過即觸發，徑向速度 × −0.3 反彈 |
| `ROUND_INTRO_FRAMES` | 90 | |
| `KO_FRAMES` / `KO_SLOWMO_FRAMES` / `KO_TIME_SCALE` | 120 / 45 / 0.3 | |
| `ROUND_END_FRAMES` | 90 | |
| 頓幀 | light 6、heavy 10、skill 9、ultimate 每段 8 / 最終段 18、多段投射物 3 | `ImpactFeedback.hitstopFrames` 同值 |
| 鏡頭震動 | light `null`、heavy `{0.05, 10}`、ultimate `{0.12, 18}`、邊界撞擊 `{0.08, 12}` | |

## 4. 動作狀態機

### 4.1 狀態與轉移

```mermaid
stateDiagram-v2
  [*] --> idle
  idle --> move: 有移動輸入
  move --> idle: 無移動輸入
  idle --> guard: 按住 guard
  move --> guard
  guard --> idle: 放開且 stunFrames=0
  idle --> dash
  move --> dash
  guard --> dash: stunFrames=0
  idle --> jump
  move --> jump
  idle --> attack: light/heavy/skill/ultimate
  move --> attack
  guard --> attack: stunFrames=0
  dash --> attack: dash frame ≥ 12
  jump --> attack: 空中 light→light_1、heavy→heavy
  attack --> attack: 取消窗（§4.3）
  attack --> idle: 動作結束
  dash --> idle
  jump --> idle: 落地
  guard --> guard_break: guard 歸零
  guard_break --> idle
  idle --> hit_light: 受擊
  hit_light --> idle
  hit_heavy --> idle
  hit_heavy --> knockdown
  knockdown --> wakeup: 躺地結束
  wakeup --> idle
  idle --> victory: round_end
  idle --> defeat: round_end
```

- 「可行動」：`idle`、`move`、`guard`（`stunFrames = 0`）、動作已結束，或處於取消窗。受擊類（`REACTION_ACTION_STATES`）不可行動。
- `enterAction(state, moveId?, totalFrames)`：`instanceId += 1`（含重播同一動作）、`frame = 0`、`phase` 依幀數據；循環動作 `totalFrames = 0`、`normalized = 0`、`loop = true`、`phase = 'none'`。
- 有限動作 `normalized = min(1, frame / totalFrames)`；`frame` 達 `totalFrames` 時結束並轉回 `idle`（空中則保持下落並 `jump` 收尾）。
- `hit_light` / `hit_heavy` 的 `totalFrames = 受擊硬直`；麻痺 = `hit_heavy` 且 `totalFrames = 麻痺幀數`，同時掛上 `paralysis` 狀態。
- 防禦硬直：維持 `guard`，`stunFrames = blockstun`，期間不可放開防禦。
- `victory` / `defeat`：`totalFrames = ROUND_END_FRAMES`，結束後停在 `normalized = 1`。平手雙方都進 `defeat`。

### 4.2 指令緩衝與優先序

- 核心為每位玩家記錄各按鍵最近一次 `pressed` 的 tick。可行動時取「`tick − pressedTick ≤ 6`」中優先序最高者，消耗後清除。
- 優先序：`ultimate > skill_3 > skill_2 > skill_1 > heavy > light > dash > jump`；`guard` 只看 `held`。
- `light` 在連段中依目前段數轉為 `light_1/2/3`；不在連段中一律 `light_1`。
- `canStartMove()` 為 false 的招式（資源不足等）直接丟棄該緩衝，不改走其他招。

### 4.3 取消規則

| 來源 | 目標 | 條件 |
| --- | --- | --- |
| `light_1` → `light_2` → `light_3` | 下一段輕攻擊 | 從第一個 active 幀到 `chainWindowEnd`（命中、被防、揮空皆可） |
| 任何輕攻擊、`heavy` | 任一 `skill_*` | 命中或被防後，到該招 recovery 結束前 |
| 任何招式（含技能） | `ultimate` | 命中後，到 recovery 結束前；且滿氣 |
| 腎上腺素中的輕攻擊 | 任一 `skill_*` | active 開始後即可（揮空也可） |
| `dash` | 任一攻擊 | `frame ≥ 12` |

## 5. 幀數據框架（`frameData/types.ts`）

```ts
type HitboxShape =
  | { kind: 'sphere'; forward: number; up: number; right: number; radius: number; yMin?: number; yMax?: number } // y 區間為選用的高度裁切（相對攻方腳底）
  | { kind: 'arc'; radius: number; halfAngleDeg: number; yMin: number; yMax: number }; // 以攻方腳底為圓心

interface HitWindow {
  start: number; end: number;            // 含首尾的 active 幀
  shape: HitboxShape;
  damage: number; guardDamage: number;
  hitstun: number; blockstun: number;
  reaction: HitReaction;                  // hit_light | hit_heavy | knockdown | launch
  strength: ImpactStrength;               // 決定頓幀與震動預設值
  knockback: number;                      // 水平擊退速度 m/s（沿攻方→守方）
  launchVy?: number;
  maxHits?: number; hitInterval?: number; // 多段同窗
  guardBreak?: boolean;                   // 被防禦直接破防
  unblockable?: boolean;
  lockTrigger?: boolean;                  // 必殺技：命中即鎖定對手
  requiresLock?: boolean;                 // 只在已鎖定時自動命中
  hitsAirborneOnly?: boolean;
}
interface MotionSegment { start: number; end: number; distance: number; direction: 'forward' | 'back' | 'side_back' | 'toward_target'; trackDegPerFrame?: number }
interface MoveFrameData {
  moveId: MoveId; totalFrames: number; startup: number;   // startup = 第一個 active 幀
  windows: HitWindow[]; motion: MotionSegment[];
  invulnerable?: [number, number]; armor?: [number, number]; counterStance?: [number, number];
  chainWindowEnd?: number;
  spawns?: { frame: number; projectile?: ProjectileKind; zone?: GroundZoneKind; status?: StatusEffectKind }[];
  whiffJumpTo?: number;                   // 必殺技未鎖定時，跳到此幀收招
  airborne?: [number, number];            // 建築工人必殺躍起
}
interface FighterTuning { maxHp: number; maxGuard: number; walkSpeed: number; dashDistance: number; dashFrames: number }
```

- **面向追蹤**：可行動與 `startup` 期間面向每幀追向對手（攻擊 startup 最多 15°/幀）；active / recovery 鎖定面向 → 側閃可躲。`trackDegPerFrame` 覆寫（猛火翻炒每段起手 12°/幀）。
- **觸及一致性**（測試）：roster 標籤不含 `projectile` 且 `reachMeters > 0` 的招式，`motion 距離總和（至最後 active 幀）+ max(各 window 的 forward + radius 或 arc radius)` 與 `roster.reachMeters` 差 ≤ 0.15m（表內數值已依此校準）。
- **腎上腺素**：招式開始時若有 `adrenaline`，以 `round(x / 1.2)` 縮短 startup 與 recovery（active 不變），重建一份時間軸再進入動作。

### 5.1 角色調校值

| 角色 | maxHp | maxGuard | 走速 m/s | 衝刺距離 / 幀數 |
| --- | --- | --- | --- | --- |
| chef | 1000 | 100 | 5.0 | 4.2m / 18 |
| firefighter | 1000 | 100 | 4.4 | 3.8m / 18 |
| surgeon | 950 | 90 | 5.2 | 4.5m / 18 |
| worker | 1100 | 120 | 3.8 | 3.4m / 20 |

衝刺：方向 = 世界移動方向，無輸入時後退；位移平均分布於第 1–14 幀；無敵第 1–8 幀；`dash` 事件。

### 5.2 招式幀數表

格式：發生 S（第一個 active 幀）／判定 A（含首尾）／總幀 T｜傷害｜擊中硬直 hs／防禦硬直 bs｜削防 gd｜反應｜形狀｜備註。`sph(f, r)` = 前方 f 公尺、半徑 r、高度 up 0.9；`arc(R, ±θ)` 預設 y 0–1.9。

**中華主廚（高速連段）**

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 鏟尖快點 | 6 / 6–7 / 18 | 30 | 16 / 10 | 6 | hit_light | sph(0.9, 0.4) | chain 至 14 |
| light_2 鍋緣橫掃 | 7 / 7–9 / 22 | 32 | 16 / 10 | 6 | hit_light | arc(1.4, ±60°) | chain 至 17 |
| light_3 鏟鍋雙擊 | 7 / 7–8、14–15 / 32 | 25 + 35 | 20 / 12 | 8+8 | hit_light → hit_heavy | sph(1.1, 0.4) | 第 2 段 knockback 4 |
| heavy 鐵鍋重砸 | 16 / 16–18 / 41 | 90 | — / 16 | 40 | knockdown | sph(1.1, 0.4)，y 0–1.8 | 空中可用 |
| skill_1 熱油潑灑 | 14 生成 oil_splash / 34 | 直擊 40 | 18 / 12 | 10 | hit_light | 投射物 | §6.5 |
| skill_2 猛火翻炒 | 段 1–3：A 12–15、26–29、40–43；段 4：52–55 / 70 | 30 / 30 / 40 / 45 | 20 / 10 | 8 / 段 | 段 3、4 launch | sph(0.7, 0.5) | 每段前位移 1.1m（8–16、22–30、36–44），起手追蹤 12°/幀；段 4 只在火候強化中生效（未強化時該段為收招） |
| skill_3 翻鍋衝天 | 8 / 8–12 / 37 | 70 | — / 14 | 10 | launch（vy 9） | sph(0.7, 0.7)，up 1.6 | 無敵 0–9（對空） |
| ultimate 烈火爆炒連斬 | 10 / 10–20 lockTrigger / 150 | 40 + 30×6 + 90 = 310 | — | 15 | 最終 launch | sph(0.6, 0.4) | 無敵 0–14；前衝 2.0m（6–20）；鎖定段 32、42、52、62、72、82，最終 96；`whiffJumpTo` 126 |

**消防員（中遠控場／破防）**

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 斧柄突刺 | 8 / 8–9 / 22 | 32 | 16 / 10 | 6 | hit_light | sph(1.3, 0.4) | chain 至 16 |
| light_2 斧背橫揮 | 9 / 9–11 / 26 | 35 | 16 / 10 | 8 | hit_light | arc(1.9, ±70°) | chain 至 20 |
| light_3 破門肩撞 | 10 / 10–13 / 32 | 45 | 22 / 12 | 10 | hit_heavy，knockback 6 | sph(0.8, 0.4) | 位移 1.0m（6–14） |
| heavy 斧刃迴旋 | 18 / 18–21 / 46 | 95 | — / 16 | 30 | knockdown | arc(2.0, ±110°) | |
| skill_1 高壓水柱 | 12 生成 water_jet / 42 | 12 × 最多 5 | 10 / 8 | 6 / 段 | hit_light | 投射物 | 水壓 −30；§6.5 |
| skill_2 消防斧重劈 | 26 / 26–28 / 55 | 110 | — / — | — | knockdown | sph(1.4, 0.6)，y 0–2.2 | `guardBreak` |
| skill_3 濃煙掩護 | 生成區域 4 / 30 | — | — | — | — | — | 側後位移 3.5m（6–20），無敵 2–16；自身已有 smoke 區時不可用 |
| ultimate 水龍破壁 | 30 生成 water_dragon / 80 | 40 × 5 + 100 | — | — | 最終 launch（vh 14、vy 5） | 投射物 | 無敵 0–20；消耗全部水壓 |

**外科醫師（精準反制／干擾）**

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 刀尖點刺 | 5 / 5–6 / 16 | 26 | 15 / 9 | 5 | hit_light | sph(0.85, 0.35) | chain 至 12；全角色最快 |
| light_2 反手切劃 | 6 / 6–7 / 19 | 28 | 15 / 9 | 5 | hit_light | arc(1.2, ±55°) | chain 至 14 |
| light_3 迴旋踢擊 | 9 / 9–11 / 28 | 42 | 20 / 12 | 8 | hit_heavy，knockback 5 | sph(0.95, 0.35) | |
| heavy CPR 重壓掌 | 14 / 14–16 / 37 | 85 | — / 16 | 30 | knockdown | sph(0.75, 0.35) | |
| skill_1 精準突刺 | 7 / 7–10 / 28 | 55 | 22 / 10 | 10 | hit_heavy | sph(0.45, 0.35) | 前衝 2.7m（2–10）；命中 AED +10，反擊命中 ×1.5 且 AED +25 |
| skill_2 AED 去顫電擊 | 12 / 12–14 / 39 | 60 | 麻痺 60 / 16 | 45 | hit_heavy + paralysis | sph(0.65, 0.35) | 需 AED ≥ 50，出招時扣 50 |
| skill_3 腎上腺素 | 第 10 幀上狀態 / 24 | — | — | — | — | — | adrenaline 480 幀、magnitude 0.2；生效中不可再用 |
| ultimate 緊急電擊・心律歸零 | 25 / 25–33 lockTrigger / 140 | 50 + 50×3 + 110 = 310 | — | 15 | 最終 knockdown + paralysis 90 | sph(0.6, 0.4) | 反制架式 0–20：期間被擊中不受傷，並令前衝段 `unblockable` 且算反擊；前衝 3.0m（21–33）；鎖定段 50、66、82，最終 104；`whiffJumpTo` 120 |

**建築工人（重裝霸體／爆發）**

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 鎚柄前頂 | 9 / 9–10 / 25 | 38 | 17 / 10 | 8 | hit_light | sph(1.2, 0.4) | chain 至 18 |
| light_2 鎚頭斜劈 | 11 / 11–13 / 30 | 45 | 18 / 11 | 10 | hit_light | arc(1.9, ±50°) | chain 至 22 |
| light_3 上撈重擊 | 12 / 12–14 / 37 | 55 | — / 12 | 12 | launch | sph(1.5, 0.5) | |
| heavy 打樁重砸 | 22 / 22–24 / 51 | 110 | — / 18 | 35 | knockdown | sph(1.4, 1.1)，y 0–0.6（地面震波） | 跳躍可躲 |
| skill_1 重鎚迴旋 | 14 / 14–18、32–36 / 61 | 45 + 55 | 22 / 12 | 15+15 | hit_light → hit_heavy（knockback 7） | arc(2.4, ±180°) | 霸體 0–16（需安全帽可用） |
| skill_2 衝擊電鑽 | 12 / 12–47，每 6 幀 1 段 ×6 / 68 | 14 × 6 | 12 / 10 | 12 / 段 | hit_light，第 6 段 hit_heavy | sph(0.6, 0.4) | 第 6 段 `guardBreak`；active 期間前進 0.4m，每段 knockback 1 |
| skill_3 安全帽硬抗 | 頭槌 78 / 78–81 / 100 | 70 | 24 / 12 | 10 | hit_heavy | sph(0.6, 0.4) | 霸體 0–71、傷害 ×0.5；架式中吸收任一擊 → 立刻跳到第 72 幀頭槌，頭槌算反擊（×1.2 + counter）；安全帽冷卻中不可用 |
| ultimate 爆破重錘墜擊 | 50 / 50–52、54–58 / 98 | 120 + 150 | — | — | 兩段 launch | 段 1 sph(0, 1.2)；段 2 arc(4.0, ±180°) y 0–1.0 | 全程霸體（不受安全帽影響）；躍起 10–50（頂點 5m），水平移向起手時對手位置，最多 2.0m（觸及 2.0 + 4.0 = 6.0） |

### 5.3 必殺技通則

- 需 `meter ≥ COMBAT_BASELINE.ultimateMeterCost`，出招當幀扣除，發 `ultimate_start`（`cinematicFrames = totalFrames`）。
- `lockTrigger` 命中（未被防）→ 鎖定：守方進 `hit_heavy` 並持續延長硬直到最終段，位置固定在攻方前方 1.1m；`requiresLock` 段自動命中。被防或揮空 → 跳到 `whiffJumpTo` 收招。
- 必殺技可擊破霸體；全部可防禦（防禦時削血 10%）。

## 6. 子系統規則

### 6.1 移動與鎖定

- 走位：世界方向 = `screenMoveToWorld(input.move, viewYaw)`，速度 = 走速 × 輸入長度 × (1 − 緩速) × (腎上腺素 1.2)。360° 自由移動；面向始終鎖定對手（`yawFromDirection(對手 − 自己)`）。
- 失去鎖定：對手（消防員）站在自己的 smoke 區內時，本角色面向不再追蹤（保持原面向）；AI 以進煙前最後位置為準。
- 防禦中不可移動。空中不可轉向，可出 `light_1` / `heavy`；落地時若招式未結束，直接結束並發 `land`。

### 6.2 碰撞與判定

- 受擊膠囊：線段 y ∈ [pos.y + 0.4, pos.y + 1.35]、半徑 0.4（站高 1.75）。
- `sphere`：中心 = pos + forward·f + up·u + right·r；`pointSegmentDistance(中心, 膠囊線段) ≤ radius + 0.4` 即命中。
- `arc`：水平距離 d，`d − 0.4 ≤ R`，且 `|angleDiff(面向, 方向)| ≤ θ + asin(min(1, 0.4 / d))`，並且 y 區間與 [pos.y, pos.y + 1.75] 重疊。
- 每個 `HitWindow` 對同一目標預設只命中 1 次；`maxHits` + `hitInterval` 控制多段。
- 判定以「移動後」位置計算。倒地躺地（knockdown 第 20 幀起）與起身無敵期間不可被命中。
- 推擠：雙方水平距離 < 0.8 且高度重疊 → 各推開一半；重疊時以 slot 方向（P1 −X、P2 +X）推開。之後重新夾限半徑 12m（靠牆者不動，另一方承擔全部位移）。

### 6.3 防禦與霸體

- 防禦成立：守方在 `guard` 狀態（含防禦硬直中）且來向在 ±100° 內，且非 `unblockable`。
- 結果：`guard` 事件；扣 `guardDamage`；技能與必殺扣 10% 削血；guard ≤ 0 或 `guardBreak` → `guard_break` 事件 + 動作 50 幀。
- 霸體（`super_armor` 狀態，由招式 `armor` 區間掛上／卸下並發 status 事件）：受擊不進入硬直、不被擊退，傷害 ×0.7（安全帽硬抗 ×0.5），發 `super_armor_absorb`。必殺技擊破霸體。
- 安全帽耐久：吸收時扣 `原始傷害 × 0.6`；歸零 → `mechanic depleted`，霸體立刻失效（該擊照常結算），`cooldownFrames = 300`，結束後回到 50；非霸體時每秒回 5。

### 6.4 受擊、浮空、倒地、起身

- `hit_light` / `hit_heavy`：`totalFrames = hitstun`（反擊 +6），沿方向擊退 `knockback`。
- `launch`：`vy = launchVy ?? 8`、水平 2.5 m/s → 進 `knockdown`，`grounded = false`。
- `knockdown`：時間軸 `totalFrames = 60`：0–19 下落（仍在空中時 frame 停在 19），20–59 躺地；提早落地直接跳到 20。落地發 `land { hard: true }` + `knockdown` 事件。浮空中可被追打，最多 `JUGGLE_LIMIT` 段。
- 地面 `knockdown` 反應：`vy = 4` 小浮起後同上流程。
- `wakeup`：24 幀，發 `wakeup { invulnerableFrames: 30 }`。
- 連段數：守方在受擊類狀態中持續累加；守方回到可行動即歸零。

### 6.5 投射物與地面區域

| 種類 | 速度 / 壽命 | 半徑 | 段數 / 間隔 | 規則 |
| --- | --- | --- | --- | --- |
| oil_splash | 水平 3m / 16 幀拋物線落地 | 0.4 | 1 | 命中或落地時生成 hot_oil |
| water_jet | 12 m/s / 36 幀（約 8m）；水壓 < 30 時 18 幀 | 0.5 | 5 / 6 | 接觸時守方速度 = 水柱速度（帶著走，防禦也推）；水壓不足推力減半 |
| water_dragon | 15 m/s / 46 幀（12m）；水壓 < 50 時 26 幀、4 段、傷害 ×0.6 | 0.9 | 6 / 5 | 最終段強力擊飛，撞上邊界觸發 `boundary_impact` |

- 投射物命中：只對守方施加頓幀（`isDefender = true`），投射物在守方頓幀期間停住；撞到邊界或壽命結束 → `projectile_end`。
- hot_oil：半徑 1.8m（火候強化中 2.7m），300 幀；每位擁有者最多 1 個，新的取代舊的。區內對手：刷新 `burn_slow`（60 幀、0.3），每 15 幀扣 3 hp。**區域持續傷害不發 `hit` 事件**（只扣 hp，避免渲染誤播受擊）。
- smoke_screen：半徑 2.5m、240 幀；放煙後 180 幀內，消防員下一次命中算反擊。

### 6.6 職業機制（`FighterState.mechanic`）

| 機制 | 初始 / 上限 | 規則 |
| --- | --- | --- |
| heat 火候 | 0 / 100 | 主廚近戰命中 +8、熱油扣血 +2；180 幀未命中後每秒 −20；達 100 → `full` + `activated`（`active = true`）；低於 100 → `deactivated`；施放猛火翻炒且強化中 → 歸零 |
| water_pressure 水壓 | 100 / 100 | 水柱 −30、必殺歸零；停止噴水 30 幀後每秒 +15 |
| defib_charge AED 電量 | 50 / 100 | 每秒 +4；成功防禦 +10；精準突刺見 §5.2；去顫電擊 −50 |
| helmet_integrity 安全帽 | 100 / 100 | §6.3 |

數值從 0 變滿發 `full`，歸零發 `depleted`。

## 7. BO3 流程（`match.ts`）

| phase | 長度 | 進入時 | 結束條件 |
| --- | --- | --- | --- |
| `round_intro` | 90 幀 | 重置位置、面向、hp、guard、機制、狀態、區域、投射物（氣量保留到下一回合）；`round_start` | 轉 `fighting` 時發 `round_fight` |
| `fighting` | 60 秒（3600 幀） | 計時 | hp 歸零 → `ko`；時間到 → `time_up` → `round_end` |
| `ko` | 120 幀 | `ko` 事件、`slow_motion { 0.3, 45 }`；前 45 幀 `timeScale = 0.3`，之後 1 | 忽略輸入，物理照跑 |
| `round_end` | 90 幀 | `round_end` 事件；勝者 `victory`、敗者 `defeat` | 有人達 2 勝 → `match_end`，否則下一回合 `round_intro` |
| `match_end` | 無限 | `match_end` 事件 | 等待整合層 `reset()` |

- 時間到：比較 `hp / maxHp`，較高者勝；相同 → 平手。同 tick 雙方歸零 → `double_ko` 平手。
- 平手回合：雙方各 +1 勝。雙方同時達 2 勝 → `match_end`，`winner = null`。

## 8. 輸入系統（`src/input/`）

- `InputEnv = { target: EventTarget; getGamepads: () => readonly (GamepadLike | null)[] }`，`GamepadLike` 只取 `connected`、`mapping`、`axes`、`buttons[].pressed/value`。
- `edges.ts`：`nextButtonState(prevHeld, nowHeld, latchedPress)` → `{ held, pressed, released }`。
- 鍵盤：監聽 `keydown` / `keyup`（`event.code`）。依鍵位綁定的鍵呼叫 `preventDefault`；忽略 `repeat`。**按下鎖存**：兩次 poll 之間按下又放開，下一次 poll 仍回報 `pressed = true`（不漏輕點）。`blur` / `visibilitychange` 清空。斜向正規化為長度 1。
- 手把：`getGamepads()[index]`，需 `mapping === 'standard'`，斷線回傳 `neutralInput(tick, 'gamepad')`。圓形死區 0.2 並重新映射到 0–1；乘上 `moveAxisSign`；十字鍵移動；LT / RT 以 `value ≥ triggerThreshold` 判定；長度上限 1。
- `createInputProvider(source, inputConfig, env)`：`keyboard` / `gamepad` 回傳 `PlayerInputProvider`；`ai` / `none` 擲錯（AI 走 `PveController`）。多個鍵盤 provider 共用同一 `target`。

## 9. PvE AI（`src/ai/`）

### 9.1 架構

`perception`（觀察）→ `strategies`（依角色與難度挑選意圖）→ `synth`（意圖 → `PlayerInputState`）。

- 觀察：每 tick 讀狀態並存入環形緩衝；決策使用 `reactionDelay` 幀前的觀察結果，模擬反應時間。
- 觀察內容：距離、相對角度、對手動作與階段、對手招式的觸及（由 `FRAME_DATA` 取）、來襲投射物、危險地面區域、雙方 hp／氣量／防禦值／機制、`canStartMove` 結果。
- 意圖：`approach`、`retreat`、`strafe_l`、`strafe_r`、`hold_guard`、`evade_dash`（側閃）、`jump`、`attack(slot)`、`combo(slots[])`、`wait`。
- synth：按鍵只在第 1 幀 `pressed`，下一幀放開；防禦用 `held`。移動用 `worldToScreenMove(世界方向, viewYaw)` 轉成螢幕軸（§9.4）。連段依自身 `action.frame` 與 `chainWindowEnd` 在取消窗內按下一鍵。`source = 'ai'`。

### 9.2 難度參數（`profiles.ts`）

| 參數 | basic | advanced |
| --- | --- | --- |
| 反應延遲 | 20 幀 | 9 幀 |
| 決策間隔 | 12 幀 | 5 幀 |
| 對手招式在觸及內時防禦 | 30% | 80% |
| 閃避投射物或必殺技 | 15% | 70% |
| 對手 recovery 時懲罰 | 20%（隨便出招） | 85%（選觸及內最快的招） |
| 對空 | 10% | 70% |
| 連段 | 最多 light_1 → light_2 | 輕攻擊全段 → 取消技能；命中才接必殺 |
| 距離控管 | 統一 2m | 依角色理想距離 |
| 資源意識 | 無 | 防禦值 < 30 改用閃避；不打霸體；離開敵方熱油區；起身時先防禦 |

### 9.3 角色策略（advanced；basic 只用最簡化版本）

| 角色 | 理想距離 | 重點 |
| --- | --- | --- |
| chef | 1.0–1.6m | 貼身壓制；3–5m 或對手倒地時灑熱油；火候滿或 3–4.5m 時猛火翻炒；對手跳躍或突進時翻鍋衝天；必殺在對手 recovery 時或命中確認後 |
| firefighter | 4–7m | 3–8m 且水壓 ≥ 30 時水柱；被貼近時用 light_3 推開；對手 ≤ 2m 且防禦中時消防斧重劈；被壓制或血量落後時放濃煙；必殺在 3–11m、水壓 ≥ 50 且對手 recovery 時 |
| surgeon | 2.5–3.5m | 對手 startup 或揮空時精準突刺；≤ 1m 且 AED ≥ 50 時去顫電擊，優先在防禦成功後；≥ 4m 的空檔打腎上腺素；必殺在對手 4m 內起手時當反制 |
| worker | 1.6–2.2m | 對手近距起手且安全帽可用時硬抗；對手接近時重鎚迴旋；對手防禦時衝擊電鑽；2–2.5m 時打樁重砸；必殺在 2–6m 且對手 recovery 或剛起身時 |

### 9.4 螢幕軸反轉換

`worldToScreenMove({x: X, z: Z}, viewYaw) = { x: −X·cos + Z·sin, y: X·sin + Z·cos }`，是 `screenMoveToWorld` 的反函數（該矩陣為自反對稱）。測試需驗證往返誤差 < 1e-9。

## 10. 驗收條件（`test/core/`，全部決定性、無計時依賴）

1. **frameData**：32 個 MoveId 都有資料；所有 window 都在 `totalFrames` 內；`startup` 等於第一個 active 幀；近戰觸及與 roster 差 ≤ 0.15m；必殺 `meterCost` 與 roster 一致。
2. **決定性**：同一 seed 加同一組腳本輸入跑 3000 tick 兩次，`JSON.stringify(state)` 與事件序列完全相同。
3. **動作**：連按 light_1 時 instanceId 遞增；循環動作 `totalFrames = 0`、`loop = true`；頓幀中 `frame` 不前進；輸入緩衝在 6 幀內有效，第 7 幀失效。
4. **判定**：觸及內命中、超出 `reach + 0.4` 未命中；arc 角度邊界；正面防禦與背後被打；跳躍躲過打樁震波與爆破衝擊波。
5. **攻防**：削防歸零破防；技能削血；消防斧重劈與電鑽第 6 段直接破防；反擊 ×1.2；連段補正；氣量增減；`meter_full`。
6. **倒地**：launch → knockdown → wakeup，起身無敵 30 幀內不受傷；浮空追打上限 3 段。
7. **職業**：熱油生成區域與緩速；火候滿時猛火翻炒第 4 段命中；水柱最多 5 段且水壓消耗、回復；水龍撞上邊界發 `boundary_impact`；AED 電量 < 50 不能出去顫電擊、命中後麻痺 60 幀；腎上腺素縮短 startup；濃煙中對手面向不追蹤；安全帽吸收、耗盡、冷卻；必殺技擊破霸體；兩種必殺技的鎖定與揮空路徑。
8. **競技場**：seed 隨機輸入跑 10,000 tick，任何時刻水平半徑 ≤ 12 + 1e-6；雙方都在地面時距離 ≥ 0.8 − 1e-6。
9. **BO3**：KO → `slow_motion`（timeScale 0.3）→ round_end → 下一回合重置 → 2 勝後 match_end；時間到依 hp 比例判勝；double KO 平手規則。
10. **輸入**：鍵盤邊緣觸發、輕點鎖存、P1/P2 分區互不干擾、斜向正規化、blur 清空；手把死區、軸符號（上推 → y = +1）、十字鍵、扳機門檻、斷線回傳中立輸入。
11. **AI**：同 seed 輸出序列相同；只出 `canStartMove` 為真的招；4 角色 AI 對 AI 都能在 30,000 tick 內打到 match_end；advanced 對 basic 打 10 場固定 seed 的比賽，至少贏 7 場；面對同一組腳本攻擊，advanced 的防禦率高於 basic；螢幕軸往返測試。
12. `npm run typecheck`、`npm test`、`npm run build` 全部 exit 0；既有的 `test/smoke.test.ts` 不得修改。

## 11. 已定案的契約空缺處理（不改契約）

- 沒有「麻痺」動作 → 用 `hit_heavy` 加上 `paralysis` 狀態表示。
- 沒有「浮空」動作 → 用 `knockdown` 加上 `grounded = false`。normalized 0–0.33 是下落，0.33–1 是躺地。
- `HitReaction` 沒有 `none` → 區域持續傷害不發 `hit` 事件。
- 安全帽硬抗吸收攻擊後，`frame` 會跳到第 72 幀；必殺技揮空時跳到 `whiffJumpTo`。角色 rig 應把 normalized 的不連續當作切換點並交叉淡化。
