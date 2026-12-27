# 12 職業 × 12 場地擴充規格（契約基準 v1）

本文件是 12-expansion 的**唯一數值基準**：新增 8 職業 64 招的幀時間軸、職業機制、新狀態／地面區域／投射物規則與 PvE AI 距離基準。

- 型別契約在 `src/types/combat.ts`；靜態資料在 `src/data/roster.ts`、`src/data/stages.ts`。
- 核心（`src/core/frameData/*.ts`）與角色動畫（`src/assets/characters/clips/timings.ts` 的 `MOVE_TIMINGS`）**各自抄錄本檔**，不互相匯入。只要兩邊都照 §2 抄，動畫命中幀就與核心 active 幀一致，不會有節拍漂移。
- §0 與 §2.1 是機器可讀表，`test/smoke.test.ts` 會解析它們，並逐欄核對 `ROSTER`。請勿改動欄位順序或格式。

## 0. 定案名單（12 職業 × 12 場地，主場一對一）

依 `project-brief.md` 第四節，使用者未指定替換。`FIGHTER_IDS[i]`、`STAGE_IDS[i]` 與 `FIGHTER_MECHANIC_KINDS[i]` 同索引一一對應。

| # | FighterId | 職業 | 骨架 | 定位 | 機制 | 武器 weaponId | 主場 StageId | 場地 | 下游批次 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `chef` | 中華主廚 | ubc_male | 高速連段／進攻 | `heat` | spatula, wok | `kitchen` | 商用開放式廚房 | 既有 |
| 2 | `firefighter` | 消防員 | ubc_male | 中遠控場／破防 | `water_pressure` | fire_axe, water_nozzle | `warehouse` | 火場倉庫／消防演練場 | 既有 |
| 3 | `surgeon` | 外科醫師 | ubc_female | 精準反制／干擾 | `defib_charge` | scalpel, aed_paddles | `operating_room` | 現代急診／手術室 | 既有 |
| 4 | `worker` | 建築工人 | ubc_male | 重裝霸體／爆發 | `helmet_integrity` | sledgehammer, impact_drill | `construction_site` | 高空鋼構工地 | 既有 |
| 5 | `police` | 鎮暴警員 | ubc_male | 防守反擊／盾推 | `riot_stance` | baton, riot_shield, flash_grenade | `subway_station` | 深夜捷運月台 | A |
| 6 | `mechanic` | 汽修技師 | ubc_female | 中近爆發／破盾 | `torque_charge` | torque_wrench, air_impact_gun, floor_jack | `auto_garage` | 改裝汽修廠 | A |
| 7 | `electrician` | 高壓電工 | ubc_male | 中遠佈陣／電弧 | `voltage_grid` | hot_stick, arc_emitter | `substation` | 變電所機房 | A |
| 8 | `courier` | 城市外送員 | ubc_female | 極速機動／游擊 | `delivery_combo` | chain_lock, insulated_box | `night_market` | 熱鬧夜市巷口 | A |
| 9 | `boxer` | 職業拳擊手 | ubc_male | 極致近戰／閃反 | `ring_rhythm` | boxing_gloves | `boxing_gym` | 職業拳擊擂台館 | B |
| 10 | `barista` | 精品咖啡師 | ubc_female | 蒸氣控場／干擾 | `steam_bar` | portafilter, steam_pitcher | `coffee_roastery` | 工業風咖啡烘焙館 | B |
| 11 | `lumberjack` | 伐木工 | ubc_male | 廣域重擊／霸體 | `timber_momentum` | double_axe, chainsaw | `lumber_mill` | 原木鋸木廠 | B |
| 12 | `scientist` | 化學研究員 | ubc_female | 區域控場／低溫 | `cryo_gauge` | cryo_sprayer, ln2_flask | `chemistry_lab` | 現代化學實驗室 | B |

批次 A／B 是下游角色資產與場地工作緒的內部兩批分工，順序與 `EXPANSION_FIGHTER_IDS`／`EXPANSION_STAGE_IDS` 前後各 4 項相同。

## 1. 契約變更（`src/types/`）

只做**可加不可改**的變更；既有 4 職業的 ID、型別與數值完全不變。

| 檔案 | 變更 |
| --- | --- |
| `combat.ts` | 新增 `BASE_FIGHTER_IDS`／`EXPANSION_FIGHTER_IDS`（`FIGHTER_IDS` = 兩者串接，共 12 項），型別 `BaseFighterId`、`ExpansionFighterId`；場地同理：`BASE_STAGE_IDS`／`EXPANSION_STAGE_IDS`／`STAGE_IDS`（12 項）、`BaseStageId`、`ExpansionStageId` |
| `combat.ts` | `FIGHTER_MECHANIC_KINDS` 12 項；`STATUS_EFFECT_KINDS` 增加 `chill_slow`、`fortify`；`GROUND_ZONE_KINDS` 增加 `oil_slick`、`arc_coil`、`steam_cloud`、`cryo_field`；`PROJECTILE_KINDS` 增加 `flashbang`、`arc_bolt`、`steam_blast`、`cryo_flask`、`cryo_beam` |
| `assets.ts` | `RigVisualFlags` 增加選用欄位 `chill?`、`fortify?`（rig 未實作可忽略） |

不變的部分：

- `ACTION_STATES`（20）、`ATTACK_ACTION_STATES`（8）、`MoveTag`（不新增標籤）、`MoveSpec`、`FighterCombatProfile`、`COMBAT_BASELINE`。
- `CHARACTER_SCALE`、`SOCKET_NAMES`、`CHARACTER_PERF_BUDGET`。
- `ARENA_GEOMETRY`、`CAMERA_CLEARANCE`、`STAGE_PERF_BUDGET`。
- `src/types/` 仍零執行期 `three`／DOM 依賴：`combat.ts`、`input.ts` 完全不引用 `three`，`assets.ts`、`stage.ts` 只用 `import type`。

## 2. 新增 64 招基準幀時間軸

### 2.0 讀法與同步規則

- **幀與 S／A／T**：
  - 60 Hz，幀從 0 起算。
  - S（startup）是第一個 active 幀；投射物、區域或狀態招式則是生成／施加幀。
  - A 是含首尾的判定區間，T 是 `totalFrames`。
- **`hits`**（同 `MoveTiming.hits`）：招式內所有事件幀，第一項 = startup。包含：
  - 每個判定窗的起始幀；
  - 同窗多段的每一段命中幀；
  - 必殺鎖定段；
  - 投射物、區域或狀態的生成幀。
  - 無判定的位移招式（絕緣閃步、中和氣幕）以位移起步幀（4）為唯一事件。
- **`activeEnd`**：最後一個 active 幀。只有生成、無近戰判定的招式，等於生成幀。
- **`whiffJumpTo`**：鎖定型必殺（`lockTrigger`）被防禦或揮空時，跳到此幀收招。
- **`jumpTo`**：反制／霸體架式吸收攻擊後，立刻跳到此幀出反擊。未吸收時照時間軸播完。
- **動畫同步**：
  - 片段長度 = T，`impactMarkers = hits / T`。
  - 腎上腺素（外科醫師、拳擊手巔峰步法，magnitude 皆為 0.2）：startup 與 recovery 以 `round(x / 1.2)` 縮短，active 不變，與既有 `adrenalineSyncMarkers` 相同。
  - `chill_slow` 與 `fortify` 不改變任何招式時間軸。
- **觸及一致性**（與 `src/core/SPEC.md` §5 相同規則）：
  - 適用範圍：tags 不含 `projectile` 且 `reach > 0` 的招式。
  - 算法：至最後 active 幀為止的前進位移總和（`forward`／`toward_target`）+ 各判定窗 `sph` 的 `forward + radius` 或 `arc` 半徑的最大值。
  - 要求：與 `reach` 差 ≤ 0.15m。§2.3 的數值已逐招驗算，誤差為 0。
- **形狀記法**：與 SPEC §5.2 相同。`sph(f, r)` = 前方 f 公尺、半徑 r、高度 up 0.9；`arc(R, ±θ)` 以腳底為圓心，預設 y 0–1.9。
- **調校自由度**：
  - 核心可自行調整傷害、硬直、削防、擊退與判定大小，不需走契約流程，只要守住兩個條件：
    1. `T`、`hits`、`activeEnd`、`whiffJumpTo`、`jumpTo` 不變；
    2. 觸及仍在 ±0.15m 內。
  - 改動時間軸屬於契約變更：須通知「新增 8 職業 3D 角色資產與動畫擴充」並更新本檔。

### 2.1 機器可讀基準表（smoke test 解析；`ROSTER` 的 name／hitCount／reachMeters／weaponId／tags／狀態欄位須逐字一致）

所有新增招式 `meterCost` = 0；`ultimate` = `COMBAT_BASELINE.ultimateMeterCost`（100）。

| MoveId | 招式名 | T | hits | activeEnd | whiffJumpTo | jumpTo | hitCount | reach | weaponId | tags | status | zone | projectile |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `police:light_1` | 警棍直擊 | 22 | 8 | 9 | — | — | 1 | 1.5 | `baton` | combo_starter | — | — | — |
| `police:light_2` | 盾緣橫推 | 26 | 9 | 11 | — | — | 1 | 1.4 | `riot_shield` | wide_arc | — | — | — |
| `police:light_3` | 警棍下劈 | 34 | 11 | 13 | — | — | 1 | 1.6 | `baton` | combo_ender, knockback | — | — | — |
| `police:heavy` | 盾牌重砸 | 46 | 18 | 20 | — | — | 1 | 2.1 | `riot_shield` | knockdown, guard_crush | — | — | — |
| `police:skill_1` | 盾牆衝撞 | 50 | 12 | 22 | — | — | 1 | 4.2 | `riot_shield` | dash_in, super_armor, knockback, guard_crush | super_armor | — | — |
| `police:skill_2` | 閃光震撼彈 | 40 | 16 | 16 | — | — | 1 | 7.2 | `flash_grenade` | projectile, status | paralysis | — | flashbang |
| `police:skill_3` | 防線反制 | 64 | 46 | 49 | — | 42 | 1 | 1.8 | `riot_shield` | counter, buff, status | fortify | — | — |
| `police:ultimate` | 特勤鎮壓・鐵壁突圍 | 130 | 14, 40, 54, 68, 82, 100 | 100 | 108 | — | 6 | 3.8 | `riot_shield` | cinematic, dash_in, super_armor, multi_hit, knockdown | super_armor | — | — |
| `mechanic:light_1` | 扳手短敲 | 20 | 7 | 8 | — | — | 1 | 1.6 | `torque_wrench` | combo_starter | — | — | — |
| `mechanic:light_2` | 扳手迴掄 | 24 | 8 | 10 | — | — | 1 | 1.6 | `torque_wrench` | wide_arc | — | — | — |
| `mechanic:light_3` | 雙手扭斷 | 36 | 10, 16 | 17 | — | — | 2 | 1.6 | `torque_wrench` | combo_ender, multi_hit, knockback | — | — | — |
| `mechanic:heavy` | 扳手過頂重砸 | 48 | 19 | 21 | — | — | 1 | 1.8 | `torque_wrench` | knockdown, guard_crush | — | — | — |
| `mechanic:skill_1` | 氣動渦輪突刺 | 52 | 12, 17, 22, 27 | 27 | — | — | 4 | 3.8 | `air_impact_gun` | dash_in, multi_hit, guard_crush | — | — | — |
| `mechanic:skill_2` | 潤滑機油漬 | 36 | 14 | 14 | — | — | 0 | 0 | — | ground_zone, status | chill_slow | oil_slick | — |
| `mechanic:skill_3` | 千斤頂上頂 | 40 | 9 | 13 | — | — | 1 | 1.4 | `floor_jack` | anti_air, launcher, invulnerable_startup | — | — | — |
| `mechanic:ultimate` | 全缸超載・極限扭力連擊 | 140 | 12, 34, 44, 54, 64, 74, 84, 102 | 102 | 116 | — | 8 | 3.2 | `air_impact_gun` | cinematic, dash_in, multi_hit, knockdown | — | — | — |
| `electrician:light_1` | 操作桿前點 | 22 | 8 | 9 | — | — | 1 | 2 | `hot_stick` | combo_starter | — | — | — |
| `electrician:light_2` | 操作桿橫掃 | 28 | 10 | 12 | — | — | 1 | 2.1 | `hot_stick` | wide_arc | — | — | — |
| `electrician:light_3` | 桿尖電擊 | 36 | 12 | 14 | — | — | 1 | 2.1 | `hot_stick` | combo_ender, knockback | — | — | — |
| `electrician:heavy` | 高壓桿迴旋 | 48 | 19 | 22 | — | — | 1 | 2.2 | `hot_stick` | wide_arc, knockdown | — | — | — |
| `electrician:skill_1` | 電弧線圈 | 38 | 14 | 14 | — | — | 0 | 0 | `hot_stick` | ground_zone, status, area | paralysis | arc_coil | — |
| `electrician:skill_2` | 高壓拉弧 | 44 | 16 | 16 | — | — | 1 | 9 | `arc_emitter` | projectile, status | paralysis | — | arc_bolt |
| `electrician:skill_3` | 絕緣閃步 | 28 | 4 | 4 | — | — | 0 | 0 | — | evasive | — | — | — |
| `electrician:ultimate` | 變電過載・萬伏雷網 | 96 | 36, 42, 48, 54, 60 | 60 | — | — | 5 | 4.5 | `arc_emitter` | cinematic, area, multi_hit, launcher | — | — | — |
| `courier:light_1` | 防摔刺拳 | 17 | 5 | 6 | — | — | 1 | 1.2 | — | combo_starter | — | — | — |
| `courier:light_2` | 鍊條甩擊 | 24 | 8 | 10 | — | — | 1 | 1.9 | `chain_lock` | wide_arc | — | — | — |
| `courier:light_3` | 迴旋鍊鞭 | 34 | 9, 15 | 17 | — | — | 2 | 1.9 | `chain_lock` | combo_ender, multi_hit, knockback, wide_arc | — | — | — |
| `courier:heavy` | 單車踹擊 | 40 | 15 | 17 | — | — | 1 | 1.7 | — | knockdown | — | — | — |
| `courier:skill_1` | 極速甩尾 | 44 | 10, 18, 26 | 28 | — | — | 2 | 4.7 | `chain_lock` | dash_in, evasive, multi_hit | — | — | — |
| `courier:skill_2` | 保溫箱重砸 | 52 | 22 | 24 | — | — | 1 | 2.5 | `insulated_box` | guard_break, knockdown | — | — | — |
| `courier:skill_3` | 急煞滑踢 | 42 | 8 | 18 | — | — | 1 | 4 | — | dash_in, knockdown | — | — | — |
| `courier:ultimate` | 五星好評・極速連環快遞 | 130 | 8, 30, 38, 46, 54, 62, 70, 90 | 90 | 104 | — | 8 | 4.4 | `insulated_box` | cinematic, dash_in, multi_hit, knockdown | — | — | — |
| `boxer:light_1` | 刺拳 | 15 | 4 | 5 | — | — | 1 | 1.1 | `boxing_gloves` | combo_starter | — | — | — |
| `boxer:light_2` | 後手直拳 | 19 | 6 | 7 | — | — | 1 | 1.2 | `boxing_gloves` | — | — | — | — |
| `boxer:light_3` | 左右鉤拳 | 30 | 7, 13 | 14 | — | — | 2 | 1.2 | `boxing_gloves` | combo_ender, multi_hit, knockback | — | — | — |
| `boxer:heavy` | 交叉重拳 | 38 | 14 | 16 | — | — | 1 | 1.8 | `boxing_gloves` | knockdown, guard_crush | — | — | — |
| `boxer:skill_1` | 搖閃上鉤拳 | 40 | 10 | 13 | — | — | 1 | 1.7 | `boxing_gloves` | invulnerable_startup, anti_air, launcher, counter | — | — | — |
| `boxer:skill_2` | 重砲肝臟擊 | 46 | 16 | 18 | — | — | 1 | 2.3 | `boxing_gloves` | guard_crush, dash_in | — | — | — |
| `boxer:skill_3` | 巔峰步法 | 26 | 8 | 8 | — | — | 0 | 0 | — | buff | adrenaline | — | — |
| `boxer:ultimate` | 十秒讀秒・冠軍連打終結 | 136 | 8, 26, 32, 38, 44, 50, 56, 62, 68, 96 | 96 | 108 | — | 10 | 3.4 | `boxing_gloves` | cinematic, dash_in, multi_hit, knockdown | — | — | — |
| `barista:light_1` | 把手前敲 | 18 | 6 | 7 | — | — | 1 | 1.3 | `portafilter` | combo_starter | — | — | — |
| `barista:light_2` | 奶鋼壺橫甩 | 23 | 8 | 10 | — | — | 1 | 1.3 | `steam_pitcher` | wide_arc | — | — | — |
| `barista:light_3` | 填壓重擊 | 32 | 10 | 12 | — | — | 1 | 1.4 | `portafilter` | combo_ender, knockback | — | — | — |
| `barista:heavy` | 雙器迴旋 | 44 | 17 | 20 | — | — | 1 | 1.6 | `steam_pitcher` | wide_arc, knockdown | — | — | — |
| `barista:skill_1` | 9 Bar 高壓蒸氣 | 40 | 12 | 12 | — | — | 3 | 4.5 | `steam_pitcher` | projectile, multi_hit, knockback, ground_zone | — | steam_cloud | steam_blast |
| `barista:skill_2` | 滾燙濃縮潑灑 | 36 | 11 | 14 | — | — | 1 | 2.4 | `portafilter` | status, wide_arc | burn_slow | — | — |
| `barista:skill_3` | 旋風打發 | 54 | 30 | 33 | — | 26 | 1 | 1.8 | `steam_pitcher` | counter, wide_arc, knockback | — | — | — |
| `barista:ultimate` | 極致萃取・高壓蒸氣爆沖 | 84 | 28 | 28 | — | — | 6 | 9.4 | `steam_pitcher` | cinematic, projectile, multi_hit, knockdown, ground_zone | — | steam_cloud | steam_blast |
| `lumberjack:light_1` | 斧柄前撞 | 25 | 9 | 10 | — | — | 1 | 1.7 | `double_axe` | combo_starter | — | — | — |
| `lumberjack:light_2` | 斧刃斜劈 | 30 | 11 | 13 | — | — | 1 | 2.2 | `double_axe` | wide_arc | — | — | — |
| `lumberjack:light_3` | 迴身橫斬 | 40 | 13 | 16 | — | — | 1 | 2.3 | `double_axe` | combo_ender, wide_arc, knockback | — | — | — |
| `lumberjack:heavy` | 劈柴重斬 | 52 | 22 | 24 | — | — | 1 | 2.2 | `double_axe` | knockdown, guard_crush | — | — | — |
| `lumberjack:skill_1` | 鏈鋸連斬 | 70 | 14, 21, 28, 35, 42, 49 | 52 | — | — | 6 | 1.85 | `chainsaw` | multi_hit, guard_crush, guard_break | — | — | — |
| `lumberjack:skill_2` | 巨木震地劈 | 62 | 26, 30 | 34 | — | — | 2 | 4 | `double_axe` | area, knockdown, multi_hit | — | — | — |
| `lumberjack:skill_3` | 護林硬架 | 72 | 48 | 51 | — | 44 | 1 | 2.2 | `double_axe` | super_armor, counter, wide_arc | super_armor | — | — |
| `lumberjack:ultimate` | 崩山倒木・滿轉鏈鋸終結 | 140 | 14, 36, 46, 56, 66, 76, 100 | 100 | 112 | — | 7 | 3.4 | `chainsaw` | cinematic, super_armor, dash_in, multi_hit, knockdown | super_armor | — | — |
| `scientist:light_1` | 噴槍敲擊 | 19 | 6 | 7 | — | — | 1 | 1.4 | `cryo_sprayer` | combo_starter | — | — | — |
| `scientist:light_2` | 冷霧短噴 | 24 | 8 | 10 | — | — | 1 | 1.7 | `cryo_sprayer` | wide_arc, status | chill_slow | — | — |
| `scientist:light_3` | 噴槍迴擊 | 33 | 10 | 12 | — | — | 1 | 1.5 | `cryo_sprayer` | combo_ender, knockback | — | — | — |
| `scientist:heavy` | 急凍重擊 | 46 | 18 | 20 | — | — | 1 | 1.7 | `cryo_sprayer` | knockdown | — | — | — |
| `scientist:skill_1` | 液態氮投擲 | 38 | 14 | 14 | — | — | 1 | 6 | `ln2_flask` | projectile, ground_zone, status | chill_slow | cryo_field | cryo_flask |
| `scientist:skill_2` | 急凍噴流 | 50 | 12 | 12 | — | — | 5 | 7 | `cryo_sprayer` | projectile, multi_hit, status | chill_slow | — | cryo_beam |
| `scientist:skill_3` | 中和氣幕 | 30 | 4 | 4 | — | — | 0 | 0 | — | evasive, counter | — | — | — |
| `scientist:ultimate` | 絕對零度・實驗室急凍封鎖 | 104 | 32, 40, 48, 56, 72 | 74 | — | — | 5 | 4 | `cryo_sprayer` | cinematic, area, multi_hit, ground_zone, status, launcher | chill_slow | cryo_field | — |

### 2.2 角色動畫 `MOVE_TIMINGS` 抄錄區塊

```ts
// 新增 8 職業 × 8 招（格式同 src/assets/characters/clips/timings.ts 的 t(total, hits, activeEnd, extra)）
  police: {
    light_1: t(22, [8], 9),
    light_2: t(26, [9], 11),
    light_3: t(34, [11], 13),
    heavy: t(46, [18], 20),
    skill_1: t(50, [12], 22),
    skill_2: t(40, [16], 16),
    skill_3: t(64, [46], 49, { jumpTo: 42 }),
    ultimate: t(130, [14, 40, 54, 68, 82, 100], 100, { whiffJumpTo: 108 }),
  },
  mechanic: {
    light_1: t(20, [7], 8),
    light_2: t(24, [8], 10),
    light_3: t(36, [10, 16], 17),
    heavy: t(48, [19], 21),
    skill_1: t(52, [12, 17, 22, 27], 27),
    skill_2: t(36, [14], 14),
    skill_3: t(40, [9], 13),
    ultimate: t(140, [12, 34, 44, 54, 64, 74, 84, 102], 102, { whiffJumpTo: 116 }),
  },
  electrician: {
    light_1: t(22, [8], 9),
    light_2: t(28, [10], 12),
    light_3: t(36, [12], 14),
    heavy: t(48, [19], 22),
    skill_1: t(38, [14], 14),
    skill_2: t(44, [16], 16),
    skill_3: t(28, [4], 4),
    ultimate: t(96, [36, 42, 48, 54, 60], 60),
  },
  courier: {
    light_1: t(17, [5], 6),
    light_2: t(24, [8], 10),
    light_3: t(34, [9, 15], 17),
    heavy: t(40, [15], 17),
    skill_1: t(44, [10, 18, 26], 28),
    skill_2: t(52, [22], 24),
    skill_3: t(42, [8], 18),
    ultimate: t(130, [8, 30, 38, 46, 54, 62, 70, 90], 90, { whiffJumpTo: 104 }),
  },
  boxer: {
    light_1: t(15, [4], 5),
    light_2: t(19, [6], 7),
    light_3: t(30, [7, 13], 14),
    heavy: t(38, [14], 16),
    skill_1: t(40, [10], 13),
    skill_2: t(46, [16], 18),
    skill_3: t(26, [8], 8),
    ultimate: t(136, [8, 26, 32, 38, 44, 50, 56, 62, 68, 96], 96, { whiffJumpTo: 108 }),
  },
  barista: {
    light_1: t(18, [6], 7),
    light_2: t(23, [8], 10),
    light_3: t(32, [10], 12),
    heavy: t(44, [17], 20),
    skill_1: t(40, [12], 12),
    skill_2: t(36, [11], 14),
    skill_3: t(54, [30], 33, { jumpTo: 26 }),
    ultimate: t(84, [28], 28),
  },
  lumberjack: {
    light_1: t(25, [9], 10),
    light_2: t(30, [11], 13),
    light_3: t(40, [13], 16),
    heavy: t(52, [22], 24),
    skill_1: t(70, [14, 21, 28, 35, 42, 49], 52),
    skill_2: t(62, [26, 30], 34),
    skill_3: t(72, [48], 51, { jumpTo: 44 }),
    ultimate: t(140, [14, 36, 46, 56, 66, 76, 100], 100, { whiffJumpTo: 112 }),
  },
  scientist: {
    light_1: t(19, [6], 7),
    light_2: t(24, [8], 10),
    light_3: t(33, [10], 12),
    heavy: t(46, [18], 20),
    skill_1: t(38, [14], 14),
    skill_2: t(50, [12], 12),
    skill_3: t(30, [4], 4),
    ultimate: t(104, [32, 40, 48, 56, 72], 74),
  },
```

### 2.3 逐職業幀數據基準（核心 `src/core/frameData/<fighter>.ts`）

欄位同 SPEC §5.2：`S / A / T`｜傷害｜擊中硬直 hs／防禦硬直 bs｜削防 gd｜反應｜形狀｜位移｜備註。`—` 代表不適用或沿用通則。

鎖定型必殺沿用 SPEC §5.3：
- `lockTrigger` 命中即鎖定，鎖定後 `requiresLock` 段自動命中。
- 被防禦或揮空時跳到 `whiffJumpTo`。
- 可擊破霸體；全部可防禦，被防時削血 10%。

範圍型必殺（電工、研究員）與投射型必殺（咖啡師）沒有 `whiffJumpTo`，照時間軸播完。

#### 2.3.1 鎮暴警員（`police`／男（ubc_male），防守反擊／盾推）

- 調校：maxHp 1050、maxGuard 120、走速 4.2 m/s、衝刺 3.6m / 19 幀；機制 `riot_stance` 防線韌性（§3）。
- 武器（`weaponId`，主掛載點，`reachMeters`）：`baton` 伸縮警棍（hand_r，1.5m）、`riot_shield` 防暴盾（hand_l，1.4m）、`flash_grenade` 閃光震撼彈（hand_l（收納 hips，僅 skill_2 取出），7.2m）。

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 位移 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 警棍直擊 | 8 / 8–9 / 22 | 32 | 16 / 10 | 6 | hit_light | sph(1.1, 0.4) | — | chain 至 16 |
| light_2 盾緣橫推 | 9 / 9–11 / 26 | 34 | 16 / 10 | 8 | hit_light | arc(1.4, ±70°) | — | chain 至 20 |
| light_3 警棍下劈 | 11 / 11–13 / 34 | 46 | 22 / 12 | 10 | hit_heavy（kb 5） | sph(1.2, 0.4) | — | — |
| heavy 盾牌重砸 | 18 / 18–20 / 46 | 95 | — / 16 | 35 | knockdown | sph(1.0, 0.5)，y 0–1.9 | 0.6m 前（10–18） | — |
| skill_1 盾牆衝撞 | 12 / 12–22 / 50 | 80 | 24 / 14 | 30 | hit_heavy（kb 8） | sph(0.6, 0.6) | 3m 前（6–22） | 霸體 4–24（傷害 ×0.7）；防線韌性滿值時本招 `guardBreak` |
| skill_2 閃光震撼彈 | 第 16 幀事件 / 40 | — | — | — | — | — | — | 第 16 幀生成 flashbang（§4.3）；未防禦命中 30 傷害 + paralysis 40 幀 |
| skill_3 防線反制 | 46 / 46–49 / 64 | 70 | 24 / 12 | 10 | hit_heavy（kb 6） | sph(0.8, 0.5) | 0.5m 前（42–46） | 需防線韌性 ≥ 30（出招扣 30）；反制架式 4–40：被近戰或投射物擊中時不受傷，施加自身 fortify（300 幀、0.3）並立即跳到第 42 幀；盾擊算反擊（×1.2 + counter）；未吸收則照時間軸於 46 出盾擊 |
| ultimate 特勤鎮壓・鐵壁突圍 | 14 / 14–22 lockTrigger、40 requiresLock（鎖定段 40、54、68、82）、100 requiresLock（最終段） / 130 | 40 + 45×4 + 90 | — / — | 15 | hit_heavy → hit_heavy → knockdown | sph(0.6, 0.6) | 2.6m 前（8–20） | 無敵 0–12、霸體 0–30；40 + 45×4 + 90 = 310；`whiffJumpTo` 108 |

#### 2.3.2 汽修技師（`mechanic`／女（ubc_female），中近爆發／破盾）

- 調校：maxHp 1000、maxGuard 100、走速 4.8 m/s、衝刺 4.2m / 18 幀；機制 `torque_charge` 扭力增壓（§3）。
- 武器（`weaponId`，主掛載點，`reachMeters`）：`torque_wrench` 大扭力扳手（hand_r，1.6m）、`air_impact_gun` 氣動渦輪扳手槍（hand_l（收納 hips，skill_1／ultimate 取出），1.0m）、`floor_jack` 油壓千斤頂（hand_l（收納 back，僅 skill_3 取出），1.4m）。

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 位移 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 扳手短敲 | 7 / 7–8 / 20 | 30 | 16 / 10 | 7 | hit_light | sph(1.2, 0.4) | — | chain 至 15 |
| light_2 扳手迴掄 | 8 / 8–10 / 24 | 34 | 16 / 10 | 8 | hit_light | arc(1.6, ±65°) | — | chain 至 18 |
| light_3 雙手扭斷 | 10 / 10–11、16–17 / 36 | 24 + 36 | 18 / 11、22 / 12 | 7、8 | hit_light → hit_heavy（kb 5） | sph(1.2, 0.4) | — | — |
| heavy 扳手過頂重砸 | 19 / 19–21 / 48 | 100 | — / 16 | 40 | knockdown | sph(1.3, 0.5)，y 0–2 | — | — |
| skill_1 氣動渦輪突刺 | 12 / 12–27（×4（每 5 幀），第 4 段 hit_heavy） / 52 | 18×4 | 14 / 10 | 12 | hit_light | sph(0.6, 0.4) | 2.8m 前（4–14） | 扭力超載中第 4 段 `guardBreak` |
| skill_2 潤滑機油漬 | 第 14 幀事件 / 36 | — | — | — | — | — | — | 第 14 幀於前方 2.5m 生成 oil_slick（§4.2）；本招無直接判定 |
| skill_3 千斤頂上頂 | 9 / 9–13 / 40 | 72 | — / 14 | 12 | launch（vy 9.5） | sph(0.7, 0.7)，up 1.5 | — | 無敵 0–10（對空） |
| ultimate 全缸超載・極限扭力連擊 | 12 / 12–20 lockTrigger、34 requiresLock（鎖定段 34、44、54、64、74、84）、102 requiresLock（最終段） / 140 | 40 + 30×6 + 90 | — / — | 15 | hit_heavy → hit_heavy → knockdown | sph(0.6, 0.4) | 2.2m 前（6–18） | 無敵 0–14；40 + 30×6 + 90 = 310；`whiffJumpTo` 116 |

#### 2.3.3 高壓電工（`electrician`／男（ubc_male），中遠佈陣／電弧）

- 調校：maxHp 980、maxGuard 100、走速 4.5 m/s、衝刺 4m / 18 幀；機制 `voltage_grid` 電容蓄電（§3）。
- 武器（`weaponId`，主掛載點，`reachMeters`）：`hot_stick` 絕緣操作桿（hand_r，2.1m）、`arc_emitter` 高壓拉弧器（hand_l，9.0m）。

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 位移 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 操作桿前點 | 8 / 8–9 / 22 | 30 | 16 / 10 | 6 | hit_light | sph(1.6, 0.4) | — | chain 至 16 |
| light_2 操作桿橫掃 | 10 / 10–12 / 28 | 34 | 16 / 10 | 8 | hit_light | arc(2.1, ±60°) | — | chain 至 21 |
| light_3 桿尖電擊 | 12 / 12–14 / 36 | 44 | 22 / 12 | 10 | hit_heavy（kb 5） | sph(1.7, 0.4) | — | — |
| heavy 高壓桿迴旋 | 19 / 19–22 / 48 | 90 | — / 16 | 30 | knockdown | arc(2.2, ±120°) | — | — |
| skill_1 電弧線圈 | 第 14 幀事件 / 38 | — | — | — | — | — | — | 需電容 ≥ 30（出招扣 30）；第 14 幀於前方 3.0m 生成 arc_coil（§4.2） |
| skill_2 高壓拉弧 | 第 16 幀事件 / 44 | — | — | — | — | — | — | 出招扣電容 25；不足 25 時射程減半且無麻痺（§4.3） |
| skill_3 絕緣閃步 | 第 4 幀事件 / 28 | — | — | — | — | — | 3m 側後（4–16） | 無敵 2–14；第 4 幀起步並電容 +10 |
| ultimate 變電過載・萬伏雷網 | 36 / 36–54（×4（36、42、48、54））、60（最終段） / 96 | 40×4 + 140 | 16 / —、— / — | 15、0 | hit_light → launch（vy 9） | arc(4.5, ±180°)，y 0–2 | — | 無敵 0–30；40×4 + 140 = 300；消耗全部電容，電容 < 50 時半徑 3.0m、傷害 ×0.6 |

#### 2.3.4 城市外送員（`courier`／女（ubc_female），極速機動／游擊）

- 調校：maxHp 920、maxGuard 90、走速 5.6 m/s、衝刺 5m / 16 幀；機制 `delivery_combo` 準點動能（§3）。
- 武器（`weaponId`，主掛載點，`reachMeters`）：`chain_lock` 車鎖鍊（hand_r，1.9m）、`insulated_box` 保溫外送箱（back（skill_2 移至 hand_l），1.3m）。

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 位移 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 防摔刺拳 | 5 / 5–6 / 17 | 26 | 15 / 9 | 5 | hit_light | sph(0.85, 0.35) | — | chain 至 12 |
| light_2 鍊條甩擊 | 8 / 8–10 / 24 | 32 | 16 / 10 | 6 | hit_light | arc(1.9, ±55°) | — | chain 至 18 |
| light_3 迴旋鍊鞭 | 9 / 9–10、15–17 / 34 | 22 + 34 | 18 / 11、22 / 12 | 6、8 | hit_light → hit_heavy（kb 5） | arc(1.9, ±90°) | — | — |
| heavy 單車踹擊 | 15 / 15–17 / 40 | 85 | — / 16 | 28 | knockdown | sph(0.8, 0.4) | 0.5m 前（8–15） | — |
| skill_1 極速甩尾 | 10 / 10–13、18–21、26–28 準點動能強化中才生效 / 44 | 30 + 40 + 30 | 18 / 10、22 / 12、— / 12 | 8、10、8 | hit_light → hit_heavy（kb 6） → launch | sph(0.6, 0.5) | 3.6m 追向對手（3–15），追蹤 10°/幀 | 無敵 3–9；起手追蹤 10°/幀；第 3 段只在準點動能強化中生效（未強化時該段為收招） |
| skill_2 保溫箱重砸 | 22 / 22–24 guardBreak / 52 | 100 | — / — | 0 | knockdown | sph(0.9, 0.6)，y 0–2 | 1m 前（10–20） | `guardBreak` |
| skill_3 急煞滑踢 | 8 / 8–18 / 42 | 60 | — / 14 | 12 | knockdown | sph(0.5, 0.5)，up 0.3、y 0–0.6 | 3m 前（4–16） | 下段判定 y 0–0.6（跳躍可躲） |
| ultimate 五星好評・極速連環快遞 | 8 / 8–18 lockTrigger、30 requiresLock（鎖定段 30、38、46、54、62、70）、90 requiresLock（最終段） / 130 | 35 + 30×6 + 95 | — / — | 15 | hit_heavy → hit_heavy → knockdown | sph(0.6, 0.4) | 3.4m 前（4–16） | 無敵 0–12；35 + 30×6 + 95 = 310；`whiffJumpTo` 104 |

#### 2.3.5 職業拳擊手（`boxer`／男（ubc_male），極致近戰／閃反）

- 調校：maxHp 1000、maxGuard 110、走速 5 m/s、衝刺 4m / 16 幀；機制 `ring_rhythm` 連擊節奏（§3）。
- 武器（`weaponId`，主掛載點，`reachMeters`）：`boxing_gloves` 職業拳擊手套（hand_r＋hand_l（雙手對稱件），1.2m）。

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 位移 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 刺拳 | 4 / 4–5 / 15 | 22 | 14 / 9 | 4 | hit_light | sph(0.75, 0.35) | — | chain 至 11；全角色最快 |
| light_2 後手直拳 | 6 / 6–7 / 19 | 28 | 15 / 9 | 5 | hit_light | sph(0.85, 0.35) | — | chain 至 14 |
| light_3 左右鉤拳 | 7 / 7–8、13–14 / 30 | 22 + 34 | 17 / 10、22 / 12 | 5、8 | hit_light → hit_heavy（kb 5） | arc(1.2, ±70°) | — | — |
| heavy 交叉重拳 | 14 / 14–16 / 38 | 88 | — / 16 | 30 | knockdown | sph(0.8, 0.4) | 0.6m 前（6–14） | — |
| skill_1 搖閃上鉤拳 | 10 / 10–13 / 40 | 75 | — / 14 | 12 | launch（vy 9） | sph(0.65, 0.55)，up 1.3 | 0.5m 前（2–10） | 無敵 0–10（搖閃） |
| skill_2 重砲肝臟擊 | 16 / 16–18 / 46 | 95 | 30 / 18 | 55 | hit_heavy（kb 3） | sph(0.7, 0.4) | 1.2m 前（6–16） | 連擊節奏強化中 `guardBreak` |
| skill_3 巔峰步法 | 第 8 幀事件 / 26 | — | — | — | — | — | — | 需連擊節奏 ≥ 30（出招扣 30）；第 8 幀施加 adrenaline 360 幀、magnitude 0.2（時間軸 ÷1.2，與外科醫師同規則）；生效中不可再用 |
| ultimate 十秒讀秒・冠軍連打終結 | 8 / 8–16 lockTrigger、26 requiresLock（鎖定段 26、32、38、44、50、56、62、68）、96 requiresLock（最終段） / 136 | 30 + 22×8 + 104 | — / — | 15 | hit_heavy → hit_heavy → knockdown | sph(0.6, 0.4) | 2.4m 前（4–14） | 無敵 0–10；30 + 22×8 + 104 = 310；`whiffJumpTo` 108 |

#### 2.3.6 精品咖啡師（`barista`／女（ubc_female），蒸氣控場／干擾）

- 調校：maxHp 950、maxGuard 95、走速 4.8 m/s、衝刺 4.4m / 18 幀；機制 `steam_bar` 萃取蒸氣壓（§3）。
- 武器（`weaponId`，主掛載點，`reachMeters`）：`portafilter` 沖煮把手（hand_r，1.4m）、`steam_pitcher` 蒸氣奶鋼壺（hand_l，4.5m）。

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 位移 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 把手前敲 | 6 / 6–7 / 18 | 28 | 15 / 9 | 5 | hit_light | sph(0.9, 0.4) | — | chain 至 13 |
| light_2 奶鋼壺橫甩 | 8 / 8–10 / 23 | 32 | 16 / 10 | 6 | hit_light | arc(1.3, ±60°) | — | chain 至 17 |
| light_3 填壓重擊 | 10 / 10–12 / 32 | 44 | 22 / 12 | 8 | hit_heavy（kb 5） | sph(1.0, 0.4) | — | — |
| heavy 雙器迴旋 | 17 / 17–20 / 44 | 88 | — / 16 | 30 | knockdown | arc(1.6, ±100°) | — | — |
| skill_1 9 Bar 高壓蒸氣 | 第 12 幀事件 / 40 | — | — | — | — | — | — | 出招扣蒸氣壓 35；第 12 幀生成 steam_blast，結束處生成 steam_cloud；蒸氣壓 < 35 時弱化（§4.3） |
| skill_2 滾燙濃縮潑灑 | 11 / 11–14 / 36 | 45 | 18 / 12 | 10 | hit_light | arc(2.4, ±40°) | — | 出招扣蒸氣壓 15；命中施加 burn_slow 120 幀、0.3 |
| skill_3 旋風打發 | 30 / 30–33 / 54 | 70 | 24 / 12 | 10 | hit_heavy（kb 7） | arc(1.8, ±180°) | — | 反制架式 2–22：被擊中時不受傷並立即跳到第 26 幀；迴旋擊算反擊（×1.2 + counter）；未吸收則照時間軸於 30 出招 |
| ultimate 極致萃取・高壓蒸氣爆沖 | 第 28 幀事件 / 84 | — | — | — | — | — | — | 無敵 0–24；第 28 幀生成必殺版 steam_blast（35×5 + 125 = 300），結束生成大型 steam_cloud；消耗全部蒸氣壓，< 50 時弱化（§4.3） |

#### 2.3.7 伐木工（`lumberjack`／男（ubc_male），廣域重擊／霸體）

- 調校：maxHp 1120、maxGuard 115、走速 3.7 m/s、衝刺 3.3m / 20 幀；機制 `timber_momentum` 巨木慣性（§3）。
- 武器（`weaponId`，主掛載點，`reachMeters`）：`double_axe` 雙刃巨斧（hand_r（雙手持握），2.3m）、`chainsaw` 鏈鋸（hand_l（收納 back，skill_1／ultimate 取出），1.85m）。

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 位移 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 斧柄前撞 | 9 / 9–10 / 25 | 36 | 17 / 10 | 8 | hit_light | sph(1.3, 0.4) | — | chain 至 18 |
| light_2 斧刃斜劈 | 11 / 11–13 / 30 | 44 | 18 / 11 | 10 | hit_light | arc(2.2, ±55°) | — | chain 至 22 |
| light_3 迴身橫斬 | 13 / 13–16 / 40 | 58 | 24 / 12 | 12 | hit_heavy（kb 6） | arc(2.3, ±120°) | — | — |
| heavy 劈柴重斬 | 22 / 22–24 / 52 | 115 | — / 18 | 40 | knockdown | sph(1.5, 0.7)，y 0–2.2 | — | 巨木慣性 ≥ 50 時霸體 8–22 |
| skill_1 鏈鋸連斬 | 14 / 14–52（×6（每 7 幀），第 6 段 hit_heavy + `guardBreak`） / 70 | 13×6 | 12 / 10 | 12 | hit_light | sph(0.8, 0.45) | 0.6m 前（14–52） | active 期間前進 0.6m，每段 knockback 1 |
| skill_2 巨木震地劈 | 26 / 26–28、30–34（地面震波） / 62 | 80 + 50 | — / 16、— / 12 | 25、15 | knockdown → knockdown | sph(1.4, 0.7)；arc(4.0, ±45°)，y 0–0.6 | — | 震波 y 0–0.6（跳躍可躲）；巨木慣性強化中震波半徑 6.0m 並於出招後歸零 |
| skill_3 護林硬架 | 48 / 48–51 / 72 | 80 | 24 / 12 | 12 | hit_heavy（kb 7） | arc(2.2, ±100°) | — | 需巨木慣性 ≥ 20（出招扣 20）；霸體 0–40（傷害 ×0.6）；架式中吸收任一擊 → 立即跳到第 44 幀；反揮算反擊；未吸收則照時間軸於 48 出招 |
| ultimate 崩山倒木・滿轉鏈鋸終結 | 14 / 14–22 lockTrigger、36 requiresLock（鎖定段 36、46、56、66、76）、100 requiresLock（最終段（巨斧倒木重劈）） / 140 | 40 + 35×5 + 95 | — / — | 15 | hit_heavy → hit_heavy → knockdown | sph(0.7, 0.5) | 2.2m 前（6–18） | 無敵 0–10、霸體 0–24；40 + 35×5 + 95 = 310；`whiffJumpTo` 112 |

#### 2.3.8 化學研究員（`scientist`／女（ubc_female），區域控場／低溫）

- 調校：maxHp 940、maxGuard 95、走速 4.7 m/s、衝刺 4.6m / 18 幀；機制 `cryo_gauge` 低溫液氮槽（§3）。
- 武器（`weaponId`，主掛載點，`reachMeters`）：`cryo_sprayer` 液氮噴槍（hand_r，1.7m）、`ln2_flask` 液態氮杜瓦瓶（hand_l（收納 hips，僅 skill_1 取出），6.0m）。

| 招式 | S / A / T | 傷害 | hs / bs | gd | 反應 | 形狀 | 位移 | 備註 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| light_1 噴槍敲擊 | 6 / 6–7 / 19 | 28 | 15 / 9 | 5 | hit_light | sph(1.0, 0.4) | — | chain 至 14 |
| light_2 冷霧短噴 | 8 / 8–10 / 24 | 30 | 16 / 10 | 6 | hit_light | arc(1.7, ±45°) | — | chain 至 18；命中施加 chill_slow 45 幀、0.2 |
| light_3 噴槍迴擊 | 10 / 10–12 / 33 | 44 | 22 / 12 | 8 | hit_heavy（kb 5） | sph(1.05, 0.45) | — | — |
| heavy 急凍重擊 | 18 / 18–20 / 46 | 88 | — / 16 | 30 | knockdown | sph(1.1, 0.6) | — | — |
| skill_1 液態氮投擲 | 第 14 幀事件 / 38 | — | — | — | — | — | — | 需液氮 ≥ 30（出招扣 30）；第 14 幀生成 cryo_flask，命中或落地生成 cryo_field（§4） |
| skill_2 急凍噴流 | 第 12 幀事件 / 50 | — | — | — | — | — | — | 出招扣液氮 25；不足 25 時射程減半（§4.3） |
| skill_3 中和氣幕 | 第 4 幀事件 / 30 | — | — | — | — | — | 3.2m 側後（4–16） | 需液氮 ≥ 15（出招扣 15）；無敵 2–14；結束後 150 幀內下一次命中算反擊（同 smoke_screen 規則） |
| ultimate 絕對零度・實驗室急凍封鎖 | 32 / 32–56（×4（32、40、48、56），每段 chill_slow 120 幀、0.4）、72–74（最終段（碎冰）） / 104 | 45×4 + 130 | 18 / —、— / — | 15、0 | hit_light → launch（vy 9） | arc(4.0, ±180°)，y 0–2 | — | 無敵 0–28；第 32 幀以自身為中心生成 cryo_field（半徑 4.0m、300 幀）；45×4 + 130 = 310；消耗全部液氮，< 50 時半徑 2.8m、傷害 ×0.6 |

## 3. 職業機制數值基準（`FighterState.mechanic`，`max` 一律 100）

事件沿用既有 `mechanic` 事件：
- 數值從非滿變滿發 `full`，歸零發 `depleted`。
- `active` 由 false 轉 true 發 `activated`，反之發 `deactivated`。

| 機制 | 職業 | 初始 | 增減規則 | 強化（`active = true`） | 消耗與可用性（`canStartMove`） |
| --- | --- | --- | --- | --- | --- |
| `riot_stance` 防線韌性 | police | 50 | 成功防禦（近戰或投射物）+10；盾類招式（light_2、heavy、skill_1、skill_3 盾擊、ultimate）命中 +5；無自然衰減 | 值 = 100：skill_1 盾牆衝撞附 `guardBreak`，受到的削防 ×0.5；低於 100 解除 | skill_3 需 ≥ 30，出招扣 30 |
| `torque_charge` 扭力增壓 | mechanic | 0 | 近戰命中 +10、被防 +4；180 幀未命中後每秒 −15 | 達 100 → 超載 300 幀（`cooldownFrames` 倒數）：近戰削防 ×1.5、skill_1 第 4 段 `guardBreak`；結束時歸零並 `deactivated` | 無額外條件 |
| `voltage_grid` 電容蓄電 | electrician | 50 | 每秒 +4；近戰命中 +6；skill_3 起步 +10 | 無強化狀態（`active` 恆 false） | skill_1 需 ≥ 30、扣 30；skill_2 扣 25（不足 25 照放但弱化）；ultimate 消耗全部（< 50 弱化） |
| `delivery_combo` 準點動能 | courier | 0 | 移動或衝刺且水平速度 ≥ 走速 80% 時每秒 +10；命中 +8；受擊（非防禦）−20；90 幀未移動後每秒 −10 | 值 = 100：走速 ×1.15、skill_1 第 3 段生效；施放強化 skill_1 後歸零 | 無額外條件 |
| `ring_rhythm` 連擊節奏 | boxer | 0 | 命中且距上次命中 ≤ 45 幀 +12，否則 +6；120 幀未命中後每秒 −15 | 值 = 100：skill_2 附 `guardBreak`、輕攻擊擊中硬直 +4；低於 100 解除 | skill_3 需 ≥ 30、扣 30，且 adrenaline 生效中不可用 |
| `steam_bar` 萃取蒸氣壓 | barista | 60 | 45 幀未使用蒸氣招式後每秒 +8 | 無強化狀態 | skill_1 扣 35（不足照放但弱化）；skill_2 扣 15（不足 15 不可用）；ultimate 消耗全部（< 50 弱化） |
| `timber_momentum` 巨木慣性 | lumberjack | 0 | 巨斧／鏈鋸命中 +12；霸體吸收一擊 +8；150 幀未增加後每秒 −10 | ≥ 50：heavy 附霸體 8–22；值 = 100（`active`）：下一次 skill_2 震波半徑 6.0m，施放後歸零 | skill_3 需 ≥ 20、扣 20 |
| `cryo_gauge` 低溫液氮槽 | scientist | 100 | 60 幀未使用液氮招式後每秒 +8；歸零時 `depleted` 並 `cooldownFrames = 180`，冷卻結束才回充 | 無強化狀態 | skill_1 需 ≥ 30、扣 30；skill_2 扣 25（不足照放但弱化）；skill_3 需 ≥ 15、扣 15；ultimate 消耗全部（< 50 弱化） |

「弱化」的具體數值見 §4.3 與各招備註。機制量表一律以 `FighterState.mechanic.value / max` 呈現，HUD 不需知道規則。

## 4. 新狀態、地面區域與投射物規則

通則（沿用 SPEC §6.5）：
- 地面區域的持續傷害一律**不發 `hit` 事件**，只扣 hp，避免渲染誤播受擊硬直；狀態施加照常發 `status_applied`。
- 區域與投射物照常發 `zone_spawn`／`zone_end`、`projectile_spawn`／`projectile_end`。
- 區域只作用於擁有者的對手，躺地與起身無敵期間不受影響。

### 4.1 狀態效果

| 狀態 | 效果 | 來源（時長、magnitude） | 疊加 |
| --- | --- | --- | --- |
| `chill_slow` 低溫／油漬緩速 | 移速與衝刺距離 ×(1 − magnitude)；不扣血、不改時間軸 | oil_slick（區內刷新 45 幀、0.35）、cryo_field（刷新 60 幀、0.35）、cryo_beam 每段命中（60、0.25）、scientist light_2（45、0.2）、scientist ultimate 每段（120、0.4） | 同種刷新：剩餘幀取大、magnitude 取大；與 `burn_slow` 並存時，移速倍率 = 1 − max(兩者 magnitude)，不相乘 |
| `fortify` 防禦減傷強化 | 受到的傷害與削防 ×(1 − magnitude)；不免除硬直與擊退 | police skill_3 吸收成功（300 幀、0.3） | 同種刷新 |

既有狀態的新來源：

- `paralysis`：
  - flashbang 爆閃 40 幀；
  - arc_bolt 命中 30 幀；
  - arc_coil 脈衝 20 幀。
  - 麻痺中再次被施加時只刷新，不延長超過 60 幀。
- `adrenaline`：boxer skill_3，360 幀、0.2。
- `super_armor`：police skill_1／ultimate、lumberjack skill_3／ultimate，霸體區間見 §2.3。
- `burn_slow`：barista skill_2，120 幀、0.3。

### 4.2 地面區域

| 區域 | 擁有者／生成 | 位置 | 半徑 / 壽命 | 上限 | 效果 |
| --- | --- | --- | --- | --- | --- |
| `oil_slick` 潤滑機油漬 | mechanic skill_2 第 14 幀 | 擁有者前方 2.5m（夾限於戰鬥區內） | 2.0m / 360 幀 | 每人 1（新取代舊） | 對手在區內：刷新 `chill_slow`（45、0.35）；無傷害 |
| `arc_coil` 電弧線圈 | electrician skill_1 第 14 幀 | 前方 3.0m | 1.6m / 300 幀 | 每人 1 | 生成後第 20 幀起每 45 幀脈衝一次：對手在區內且非防禦中 → 扣 12 hp + `paralysis` 20 幀；防禦中無效 |
| `steam_cloud` 蒸氣幕 | barista skill_1／ultimate 的 steam_blast 結束時 | 投射物結束位置（y = 0） | skill_1：2.2m / 210 幀；ultimate：3.2m / 300 幀 | 每人 1 | 擁有者站在區內 → 對手失去面向追蹤（同 smoke_screen）；對手在區內 → 每 20 幀扣 2 hp |
| `cryo_field` 低溫場 | scientist skill_1 的 cryo_flask 命中或落地；ultimate 第 32 幀 | 落點；ultimate 以自身為中心 | skill_1：2.0m / 300 幀；ultimate：4.0m（弱化 2.8m）/ 300 幀 | 每人 1 | 對手在區內：刷新 `chill_slow`（60、0.35）並每 15 幀扣 2 hp |

### 4.3 投射物

| 投射物 | 生成 | 速度 / 壽命 | 半徑 | 段數 / 間隔 | 規則 |
| --- | --- | --- | --- | --- | --- |
| `flashbang` | police skill_2 第 16 幀，高 1.2m | 水平 6.0m / 24 幀拋物線 | 0.3 | 1 | 碰到對手、落地或到期即爆閃，判定半徑 1.2m。未防禦：30 傷害 + `hit_light` + `paralysis` 40 幀，發 `hit`（source `projectile`）。防禦：削血 10%、bs 12、無麻痺 |
| `arc_bolt` | electrician skill_2 第 16 幀，高 1.1m | 20 m/s / 27 幀（9m）；電容不足 25 時 14 幀 | 0.45 | 1 | 55 傷害 + `hit_heavy`（kb 3）+ `paralysis` 30 幀（弱化時無麻痺）。被防：gd 15、bs 14 |
| `steam_blast`（skill_1） | barista 第 12 幀，高 1.0m | 15 m/s / 14 幀（3.5m）；蒸氣壓 < 35 時 9 幀 | 1.0 | 3 / 4（弱化 2 段） | 每段 14 傷害，接觸時守方速度 = 6 m/s 沿投射方向（同 water_jet，防禦也推）；結束時生成 skill_1 版 steam_cloud（弱化時不生成） |
| `steam_blast`（ultimate） | barista 第 28 幀（以 moveId `barista:ultimate` 區分） | 16 m/s / 30 幀（8m）；蒸氣壓 < 50 時 18 幀 | 1.4 | 6 / 5（弱化 4 段、傷害 ×0.6） | 前 5 段各 35、最終段 125 並強力擊飛（vh 14、vy 5，撞邊界觸發 `boundary_impact`）；結束時生成 ultimate 版 steam_cloud |
| `cryo_flask` | scientist skill_1 第 14 幀，高 1.0m | 水平 5.0m / 22 幀拋物線 | 0.4 | 1 | 直擊 35 傷害 `hit_light`；命中或落地生成 skill_1 版 cryo_field |
| `cryo_beam` | scientist skill_2 第 12 幀，高 1.0m | 14 m/s / 30 幀（7m）；液氮 < 25 時 15 幀 | 0.5 | 5 / 6 | 每段 12 傷害 + `chill_slow`（60、0.25），被防無緩速 |

投射物頓幀：
- 多段投射物每段 3 幀；
- 單段投射物（flashbang、arc_bolt、cryo_flask）9 幀；
- steam_blast 必殺最終段 18 幀。

## 5. PvE AI 基準（`src/ai/`）

| 職業 | 理想距離 min–max（m） | 進階 AI 重點 |
| --- | --- | --- |
| police | 1.4–2.2 | 對手起手時優先 skill_3 防線反制；防線韌性滿值時用 skill_1 破防；中距丟 skill_2 閃光彈 |
| mechanic | 1.2–2.0 | 對手防禦時用 skill_1 渦輪突刺削防；退開時先鋪 skill_2 油漬；對空用 skill_3 |
| electrician | 3.5–6.0 | 保持中遠距；電容 ≥ 30 時在對手路徑鋪 skill_1 線圈；中遠距放 skill_2；被貼身時 skill_3 拉距 |
| courier | 1.2–2.6 | 以 skill_1 甩尾側襲；對手防禦時用 skill_2 破防；對手在遠處時保持移動累積準點動能 |
| boxer | 0.9–1.5 | 貼身輕連段；看到對手出招用 skill_1 無敵上鉤；節奏 ≥ 30 且未加速時開 skill_3 |
| barista | 2.0–3.5 | 中距 skill_1 推開並鋪蒸氣幕；靠近時 skill_2 灼傷；被壓制時用 skill_3 反制 |
| lumberjack | 1.8–2.6 | 對手防禦時用 skill_1 鏈鋸破防；中距用 skill_2 震波；對手出招時開 skill_3 硬架 |
| scientist | 3.0–5.5 | 先放 skill_1 低溫場，再於中遠距放 skill_2 冷凍噴流；被貼身時 skill_3 拉距反擊 |

通則：
- 基礎 AI 只用理想距離 + 隨機出招，與既有規則相同。
- 進階 AI 須迴避敵方 `oil_slick`／`arc_coil`／`cryo_field`／`steam_cloud`，並對 `flashbang`／`arc_bolt`／`cryo_beam`／`steam_blast` 做閃避或防禦判斷。
- 12 職業 AI 對 AI 皆須能決定性完成 BO3。

## 6. 靜態資料要求（`src/data/`，交棒遊戲資料設計師）

### 6.1 `roster.ts`

- 新增 8 位 `FighterSpec`，全部繁體中文。
  - `id`、`homeStage`、`mechanic.kind` 依 §0；
  - `weapons[].id` 與 `reachMeters` 依 §2.3；
  - 每招 `name`／`hitCount`／`reachMeters`／`weaponId`／`tags`／`appliesStatus`／`spawnsZone`／`spawnsProjectile` 依 §2.1，`meterCost` 依 §2.1 說明。
  - `ROSTER` 物件與 `ROSTER_ORDER` 依 `FIGHTER_IDS` 順序排列。
- 外觀 `visual`：
  - `heightMeters` 落在 1.75 ± 0.08m 內。建議值：police 1.80、mechanic 1.70、electrician 1.78、courier 1.68、boxer 1.79、barista 1.69、lumberjack 1.82、scientist 1.71。
  - 每把武器都要有對應的 `props[].weaponId`。`socket`／`stowedSocket` 須屬於 `SOCKET_NAMES`，收納與取出規則見 §2.3 武器列。
  - `palette` 與 `alternatePalette` 的主色、副色須高對比：WCAG 對比度 ≥ 2.0（smoke test 驗證），且兩組主色不同，鏡像戰才能分辨。
  - 剪影要明確。
  - 裝備皆為非血腥的寫實工作裝備（不使用槍械）。

### 6.2 `stages.ts`

新增 8 張 `StageVisualSpec`，`homeFighter` 依 §0。共同要求：
- 外環高物件明確標註 `cameraOccluder`；
- 吊掛物底面 ≥ 9m；
- 主光 1 + 補光總數 ≤ 4；
- 寫明 PBR 材質，且與其他場地在光影上有明顯差異。

主光建議（最終值由資料設計師定案）：

| StageId | 主光（唯一陰影光） | 補光（合計 ≤ 3） | 氛圍 |
| --- | --- | --- | --- |
| `subway_station` | spot 4000K 月台頂燈 | 進站列車遠光 1、閘門感應燈 1 | 冷白磁磚、深夜空曠 |
| `auto_garage` | spot 5000K 舉升機工作燈 | 工具牆冷白補光 1、旋轉警示燈 1 | 油漬水泥、金屬反光 |
| `substation` | spot 6000K 機房頂燈 | 電弧藍白閃光 1、配電盤指示燈 1 | 高壓、冷藍 |
| `night_market` | spot 3200K 攤位吊燈 | 霓虹招牌 2 | 暖紅燈籠、濕潤柏油反光 |
| `boxing_gym` | spot 5600K 頂棚聚光 | 紅角燈 1、藍角燈 1 | 擂台聚焦、暗部觀眾席 |
| `coffee_roastery` | directional 4500K 天窗斜陽 | 烘豆機火光 1、吧台暖光 1 | 紅磚原木、蒸氣暖光 |
| `lumber_mill` | directional 5200K 斜射日光 | 圓鋸台工作燈 1 | 木屑光束、暖木色 |
| `chemistry_lab` | spot 6500K 冷白頂燈 | 反應架青綠發光 1、通風櫥補光 1 | 潔淨玻璃、低溫白霧 |

## 7. 下游分工與暫時 fallback

| 工作緒 | 擁有並替換 | 依據 |
| --- | --- | --- |
| 12 職業核心戰鬥引擎與 PvE AI 擴充 | `src/core/`、`src/ai/`、`test/core/` | §2.3、§3、§4、§5 |
| 新增 8 職業 3D 角色資產與動畫擴充 | `src/assets/characters/`、`public/assets/characters/`、`licenses/characters.md`、`test/assets/` | §2.1、§2.2、§6.1 |
| 新增 8 張寫實 3D 主題場地建置 | `src/stages/`、`public/assets/stages/`、`licenses/stages.md`、`test/stages/` | §6.2、`src/data/stages.ts` |
| 12 職業場地 VFX、音效與選單 UI 整合升級 | `src/audio/`、`src/ui/`、`src/vfx/`、`src/render/`、`src/game/` | 全文 |

暫時 fallback：
- 所有暫時 fallback 都標有 `// TODO(12-expansion): replaced by downstream thread`。可用 `grep -rn "TODO(12-expansion)" src test` 列出全部。
- 暫借做法：新增職業與場地借用首版的幀數據、外殼、建構器。下游實作完成後，把該 ID 從暫借表移除，最後刪除整個 fallback 檔。
- 對外的 `fighterId`／`stageId`／`moveId` 一律回報新 ID。
- 核心與角色的暫借對照必須相同，暫借動畫才會與暫借幀數據同步：

  | 新增 ID | 暫借職業 | 新增場地 | 暫借場地 |
  | --- | --- | --- | --- |
  | police | worker | subway_station | operating_room |
  | mechanic | surgeon | auto_garage | warehouse |
  | electrician | firefighter | substation | construction_site |
  | courier | surgeon | night_market | kitchen |
  | boxer | chef | boxing_gym | operating_room |
  | barista | surgeon | coffee_roastery | kitchen |
  | lumberjack | worker | lumber_mill | warehouse |
  | scientist | surgeon | chemistry_lab | operating_room |

| 檔案 | 暫時內容 | 擁有者 |
| --- | --- | --- |
| `src/core/expansionFallback.ts`（新檔） | `EXPANSION_CORE_PROXY`、`coreProxyOf`、`withExpansionCoreFallback`、`rekeyMoveTable` | 核心 |
| `src/core/frameData/index.ts` | `FIGHTER_TUNING`、`BY_FIGHTER` 以暫借表補齊（moveId 改寫為新 ID） | 核心 |
| `src/core/fighter.ts` | `MECHANIC_KIND_BY_FIGHTER` 8 項；`createInitialMechanic` 的 `default` 初始值 0 | 核心 |
| `src/core/availability.ts` | `canStartMove` 的 `default: return true` | 核心 |
| `src/core/projectiles.ts` | `spawnProjectile` 的 `default`：直線 12 m/s、36 幀、單段 | 核心 |
| `src/ai/profiles.ts` | `FIGHTER_IDEAL_RANGES` 8 項（§5 數值，可直接保留） | 核心 |
| `src/ai/strategies.ts` | 3 個 `switch` 的 `default`（必殺距離借用暫借職業、技能收尾 skill_1、中立期改用基礎策略） | 核心 |
| `src/assets/characters/expansionFallback.ts`（新檔） | `EXPANSION_CHARACTER_PROXY`、`characterProxyOf`、`withExpansionCharacterFallback` | 角色 |
| `src/assets/characters/rig.ts` | `createCharacterRig` 以暫借角色建 rig；實例的 `fighterId`／`assets` 為新職業 | 角色 |
| `src/assets/characters/loader.ts` | `NORMAL_MAP_TEXTURE_SETS` 補齊 | 角色 |
| `src/assets/characters/manifest.ts` | `CHARACTER_MANIFEST`、`CHARACTER_ASSETS` 補齊（契約 `fighterId` 與 `heightMeters` 改寫為新職業，其餘暫借） | 角色 |
| `src/assets/characters/clips/index.ts`、`clips/timings.ts` | `FIGHTER_STYLES`、`FIGHTER_CLIPS`、`MOVE_TIMINGS` 補齊；`fighterClipSpecs` 改走暫借角色（替換時 `MOVE_TIMINGS` 改為抄錄 §2.2） | 角色 |
| `src/assets/characters/outfits/index.ts` | `OUTFIT_SPECS` 補齊；`buildFighterShell` 的 `default` | 角色 |
| `src/assets/characters/props/index.ts` | `COMPOSITE_TEX_BY_FIGHTER`、`PROP_DEFINITIONS` 補齊 | 角色 |
| `src/assets/characters/materials/palettes.ts` | `FIGHTER_EXTRA_TINTS` 補齊 | 角色 |
| `src/stages/expansionFallback.ts`（新檔） | `EXPANSION_STAGE_PROXY`、`stageProxyOf`、`withExpansionStageFallback` | 場地 |
| `src/stages/index.ts` | `STAGE_BUILDERS` 以暫借建構器補齊（實例 `stageId` 仍為新 ID） | 場地 |
| `src/stages/contracts.ts` | `STAGE_CONTRACTS` 補齊（`stageId` 改寫為新 ID） | 場地 |
| `test/stages/lowQuality.test.ts` | `LOW_CORE_ACCENT` 以暫借場地補齊 | 場地 |
| `src/audio/system.ts` | `AMBIENCE` 8 個場地的底噪濾波 | 整合 UI／音效 |
| `src/ui/format.ts` | `STATUS_META` 的 `chill_slow`（暫用 tone `paralysis`）、`fortify`（暫用 tone `armor`） | 整合 UI／音效 |

暫借期間的完整 `npm test`：
- 以正式 12×12 資料實跑（2026-12-27）的結果是 918 項中 883 項通過；
- 失敗的 35 項全部來自下游自有、逐一走訪 12 個 ID 的測試：`test/assets/clips|manifest|rig`（27 項）、`test/core/frameData`（2 項）、`test/stages/stages`（6 項）。
- 失敗原因都是預期的暫借差異：片段名稱、道具、32 招計數、觸及、主光類型、`assetBaseUrl`。
- 各工作緒替換自己的 fallback 後即轉綠。不屬於本工作緒的驗收門檻。

## 8. 驗收門檻（本工作緒交付時）

- `npm run typecheck`、`npx vitest run test/smoke.test.ts`、`npm run build` 皆 exit 0。
- `test/smoke.test.ts` 涵蓋：
  - 12 職業 96 招，§2.1 逐欄一致；
  - 12 場地主場一對一；
  - 身高與掛載點；
  - 光源上限；
  - `src/types/` 零 `three` 執行期依賴。
- smoke test 不匯入任何暫時 fallback 檔，下游刪除 fallback 不會影響它。
