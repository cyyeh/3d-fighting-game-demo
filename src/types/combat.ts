/**
 * 戰鬥核心共用契約（與渲染解耦）。
 *
 * 規則：本檔不得 import `three`、DOM 或任何執行期模組，僅能 `import type` 其他契約檔，
 * 以確保 `src/core/`、`src/ai/` 可在 Node（Vitest）中純邏輯、可決定性地執行。
 *
 * 座標與單位（全專案統一）：
 * - 1 單位 = 1 公尺；右手座標系、+Y 向上；戰鬥地面為 y = 0 的 XZ 平面，場地中心為原點。
 * - 角色以腳底為原點；`facingYaw`（弧度）繞 +Y 旋轉，yaw = 0 面向 +Z，
 *   前方向量 = (sin(yaw), 0, cos(yaw))，與 Three.js `Object3D.rotation.y` 一致。
 * - 時間以固定 60 Hz 模擬「幀（tick）」為單位；1 幀 = 1/60 秒。
 *
 * 2–8 人擴充（docs/lan-8p-spec.md §2）：與欄位相關的狀態／事件型別帶泛型參數
 * `S extends FighterSlot = PlayerSlot`。省略參數 = 既有 2P 型別（精確雙元組、欄位 0 | 1），
 * 既有 2P 渲染／UI／遊戲層零改動；2–8 人模組改用 `<FighterSlot>`（至少 2 項的變長元組）。
 * `X<PlayerSlot>` 一律可指派給 `X<FighterSlot>`，2–8 人消費端可直接吃 2P 狀態。
 */

import type { PlayerInputState } from './input';

// ---------------------------------------------------------------------------
// 基本數學型別與時間常數
// ---------------------------------------------------------------------------

/** 世界座標（公尺）。核心可原地修改；對外輸出時以 DeepReadonly 包裝。 */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** 平面向量（XZ 平面或輸入軸）。 */
export interface Vec2 {
  x: number;
  y: number;
}

/** 固定模擬頻率（Hz）。 */
export const SIMULATION_HZ = 60;
/** 固定時間步（秒）。 */
export const FIXED_TIMESTEP_SECONDS = 1 / SIMULATION_HZ;

/** 幀數 → 秒。 */
export function framesToSeconds(frames: number): number {
  return frames / SIMULATION_HZ;
}

/** 秒 → 幀數（四捨五入為整數幀）。 */
export function secondsToFrames(seconds: number): number {
  return Math.round(seconds * SIMULATION_HZ);
}

/** yaw（弧度）→ XZ 平面單位前方向量；yaw = 0 → +Z。 */
export function forwardFromYaw(yaw: number): Vec3 {
  return { x: Math.sin(yaw), y: 0, z: Math.cos(yaw) };
}

/** XZ 平面方向 → yaw（弧度），為 forwardFromYaw 的反函數。 */
export function yawFromDirection(dx: number, dz: number): number {
  return Math.atan2(dx, dz);
}

/** 遞迴唯讀，供核心對外暴露狀態快照。 */
export type DeepReadonly<T> = T extends (...args: never[]) => unknown
  ? T
  : T extends readonly (infer U)[]
    ? T extends readonly [unknown, ...unknown[]]
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : readonly DeepReadonly<U>[]
    : T extends object
      ? { readonly [K in keyof T]: DeepReadonly<T[K]> }
      : T;

// ---------------------------------------------------------------------------
// 識別碼與列舉
// ---------------------------------------------------------------------------

/** 首版 4 職業（既有，資料與實作均已完成）。 */
export const BASE_FIGHTER_IDS = ['chef', 'firefighter', 'surgeon', 'worker'] as const;
/**
 * 12-expansion 新增 8 職業（顯示與選角順序依此）：
 * 鎮暴警員、汽修技師、高壓電工、城市外送員、職業拳擊手、精品咖啡師、伐木工、化學研究員。
 * 下游分兩批：批次 A = police / mechanic / electrician / courier；批次 B = boxer / barista / lumberjack / scientist。
 */
export const EXPANSION_FIGHTER_IDS = [
  'police',
  'mechanic',
  'electrician',
  'courier',
  'boxer',
  'barista',
  'lumberjack',
  'scientist',
] as const;
/** 全部 12 職業（順序 = 選角顯示順序 = BASE + EXPANSION）。 */
export const FIGHTER_IDS = [...BASE_FIGHTER_IDS, ...EXPANSION_FIGHTER_IDS] as const;
/** 職業角色 ID（12 項）。 */
export type FighterId = (typeof FIGHTER_IDS)[number];
/** 首版 4 職業 ID。 */
export type BaseFighterId = (typeof BASE_FIGHTER_IDS)[number];
/** 12-expansion 新增的 8 個職業 ID。 */
export type ExpansionFighterId = (typeof EXPANSION_FIGHTER_IDS)[number];

/** 首版 4 場地。 */
export const BASE_STAGE_IDS = ['kitchen', 'warehouse', 'operating_room', 'construction_site'] as const;
/**
 * 12-expansion 新增 8 場地，與 EXPANSION_FIGHTER_IDS 同索引一對一為主場：
 * 深夜捷運月台、改裝汽修廠、變電所機房、熱鬧夜市巷口、職業拳擊擂台館、工業風咖啡烘焙館、原木鋸木廠、現代化學實驗室。
 */
export const EXPANSION_STAGE_IDS = [
  'subway_station',
  'auto_garage',
  'substation',
  'night_market',
  'boxing_gym',
  'coffee_roastery',
  'lumber_mill',
  'chemistry_lab',
] as const;
/** 全部 12 場地（順序 = 選場顯示順序；FIGHTER_IDS[i] 的主場 = STAGE_IDS[i]）。 */
export const STAGE_IDS = [...BASE_STAGE_IDS, ...EXPANSION_STAGE_IDS] as const;
/** 場地 ID（12 項）。 */
export type StageId = (typeof STAGE_IDS)[number];
/** 首版 4 場地 ID。 */
export type BaseStageId = (typeof BASE_STAGE_IDS)[number];
/** 12-expansion 新增的 8 個場地 ID。 */
export type ExpansionStageId = (typeof EXPANSION_STAGE_IDS)[number];

export const GAME_MODES = ['pve', 'pvp'] as const;
/** 對戰模式：pve = 單人對 AI；pvp = 同區網不同機雙人對戰（WebRTC DataChannel 直連；同機雙人鍵位常數僅保留向下相容）。 */
export type GameMode = (typeof GAME_MODES)[number];

export const AI_DIFFICULTIES = ['basic', 'advanced'] as const;
export type AIDifficulty = (typeof AI_DIFFICULTIES)[number];

/** 玩家欄位：0 = P1（左側出生）、1 = P2（右側出生）。可直接作為雙人 tuple 索引。 */
export type PlayerSlot = 0 | 1;
export const PLAYER_SLOTS = [0, 1] as const satisfies readonly PlayerSlot[];

// ---------------------------------------------------------------------------
// 2–8 人：參戰者欄位、隊伍、對戰格式與房間席位（docs/lan-8p-spec.md §1–§2）
// ---------------------------------------------------------------------------

/**
 * 2–8 人對局的參戰者欄位（0 起算，0 / 1 與 PlayerSlot 相同）。
 * 房間對局依「參戰席位由小到大」排定欄位：房主參戰時恆為 0。
 */
export type FighterSlot = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const FIGHTER_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7] as const satisfies readonly FighterSlot[];

/** 房間總人數上限（房主 + 最多 7 位加入方）。 */
export const MAX_ROOM_PLAYERS = 8;
/** 開戰最少參戰人數。 */
export const MIN_BATTLE_FIGHTERS = 2;
/** 同場格鬥上限。 */
export const MAX_BATTLE_FIGHTERS = 8;
/** 觀戰上限（= 房間上限 − 最少參戰人數）。 */
export const MAX_ROOM_SPECTATORS = MAX_ROOM_PLAYERS - MIN_BATTLE_FIGHTERS;

export function isFighterSlot(value: unknown): value is FighterSlot {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < MAX_BATTLE_FIGHTERS;
}

/** 分隊：0 = A 隊（左半環出生）、1 = B 隊（右半環出生）。 */
export type TeamId = 0 | 1;
export const TEAM_IDS = [0, 1] as const satisfies readonly TeamId[];

/**
 * 對戰格式（房主於大廳選定）：
 * - ffa：自由大亂鬥，最後存活者勝出（2 人時即經典 1v1／BO3）。
 * - team_2v2／team_3v3／team_4v4：兩隊各 N 人、同隊免誤傷，任一隊全滅即結算。
 */
export const BATTLE_FORMATS = ['ffa', 'team_2v2', 'team_3v3', 'team_4v4'] as const;
export type BattleFormat = (typeof BATTLE_FORMATS)[number];
export type TeamBattleFormat = Exclude<BattleFormat, 'ffa'>;

/** 分隊格式每隊人數。 */
export const TEAM_FORMAT_SIZE: Readonly<Record<TeamBattleFormat, 2 | 3 | 4>> = {
  team_2v2: 2,
  team_3v3: 3,
  team_4v4: 4,
};

export function isTeamFormat(format: BattleFormat): format is TeamBattleFormat {
  return format !== 'ffa';
}

/** 格式允許的參戰人數（含端點）。ffa = 2..8；team_NvN = 恰好 2N。 */
export function battleFighterRange(format: BattleFormat): { readonly min: number; readonly max: number } {
  if (format === 'ffa') return { min: MIN_BATTLE_FIGHTERS, max: MAX_BATTLE_FIGHTERS };
  const n = TEAM_FORMAT_SIZE[format] * 2;
  return { min: n, max: n };
}

export type BattleLineupIssue =
  | 'too_few_fighters'
  | 'too_many_fighters'
  | 'teams_required'
  | 'teams_unexpected'
  | 'team_size_mismatch';

/**
 * 開戰前名單檢查（大廳開戰鈕、房主 match_start 前、核心 reset 前共用）。
 * `teams` 依 FighterSlot 索引；ffa 必須為 null／省略，分隊格式長度須等於人數且兩隊各 N 人。
 * 回傳 null = 合法。
 */
export function validateBattleLineup(
  format: BattleFormat,
  fighterCount: number,
  teams?: readonly TeamId[] | null,
): BattleLineupIssue | null {
  const range = battleFighterRange(format);
  if (!Number.isInteger(fighterCount) || fighterCount < range.min) return 'too_few_fighters';
  if (fighterCount > range.max) return 'too_many_fighters';
  if (format === 'ffa') return teams == null ? null : 'teams_unexpected';
  if (teams == null) return 'teams_required';
  if (teams.length !== fighterCount) return 'team_size_mismatch';
  const size = TEAM_FORMAT_SIZE[format];
  let a = 0;
  let b = 0;
  for (const t of teams) {
    if (t === 0) a += 1;
    else if (t === 1) b += 1;
    else return 'team_size_mismatch';
  }
  return a === size && b === size ? null : 'team_size_mismatch';
}

/**
 * 依格式與人數的預設回合規則：
 * - 2 人（ffa）= DEFAULT_MATCH_RULES（BO3、60 秒，與既有 1v1 完全相同）
 * - 3–8 人 ffa = 單回合定勝負（roundsToWin 1）、99 秒
 * - 分隊 = BO3（roundsToWin 2）、99 秒
 */
export function defaultMatchRulesFor(format: BattleFormat, fighterCount: number): MatchRules {
  if (format === 'ffa' && fighterCount <= MIN_BATTLE_FIGHTERS) {
    return { roundsToWin: DEFAULT_MATCH_RULES.roundsToWin, roundTimeSeconds: DEFAULT_MATCH_RULES.roundTimeSeconds };
  }
  return { roundsToWin: format === 'ffa' ? 1 : 2, roundTimeSeconds: 99 };
}

/** 房間席位（0 = 房主；1–7 = 加入方，各自一條往房主的 WebRTC 連線）。與 FighterSlot 為不同概念。 */
export type RoomSeatIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
export const ROOM_SEAT_INDICES = [0, 1, 2, 3, 4, 5, 6, 7] as const satisfies readonly RoomSeatIndex[];
/** 房主席位。 */
export const ROOM_HOST_SEAT = 0 as const satisfies RoomSeatIndex;
/** 加入方席位（1–7，房主最多同時維護 7 條連線）。 */
export type GuestSeatIndex = Exclude<RoomSeatIndex, 0>;
export const GUEST_SEAT_INDICES = [1, 2, 3, 4, 5, 6, 7] as const satisfies readonly GuestSeatIndex[];

/** 房間成員身分：參戰或觀戰（開局前與賽後可自由切換）。 */
export type RoomRole = 'fighter' | 'spectator';

/**
 * 同步模式：
 * - lockstep：房間恰 2 人且皆參戰（房主 + 1 位加入方）→ 沿用既有 2P 固定延遲 Lockstep。
 * - host_snapshot：其餘情形（3–8 人參戰或有任何觀戰者、或房主觀戰）→ 房主權威 60 Hz 模擬 + 快照廣播。
 */
export type RoomSyncMode = 'lockstep' | 'host_snapshot';

export function roomSyncModeFor(memberCount: number, fighterSeats: readonly RoomSeatIndex[]): RoomSyncMode {
  return memberCount === 2 && fighterSeats.length === 2 && fighterSeats.includes(ROOM_HOST_SEAT)
    ? 'lockstep'
    : 'host_snapshot';
}

/** 參戰席位 → FighterSlot：依席位由小到大排序後的索引（回傳依 FighterSlot 索引的席位清單）。 */
export function seatsByFighterSlot(fighterSeats: readonly RoomSeatIndex[]): RoomSeatIndex[] {
  return [...fighterSeats].sort((x, y) => x - y);
}

/**
 * 依欄位集合決定的「每欄位一項」清單：2P（S = PlayerSlot）為精確雙元組；
 * 2–8 人（S = FighterSlot）為至少 2 項的變長元組，`noUncheckedIndexedAccess` 下索引 0 / 1 仍為 T。
 */
export type SlotTuple<T, S extends FighterSlot = PlayerSlot> = [S] extends [PlayerSlot] ? [T, T] : [T, T, ...T[]];
export type ReadonlySlotTuple<T, S extends FighterSlot = PlayerSlot> = [S] extends [PlayerSlot]
  ? readonly [T, T]
  : readonly [T, T, ...T[]];

/** 淘汰原因：ko = 回合中血量歸零（3+ 人或分隊）；disconnect = 非房主斷線／心跳逾時（SimulationInput.forfeits）。 */
export type EliminationReason = 'ko' | 'disconnect';

export interface EliminationInfo<S extends FighterSlot = PlayerSlot> {
  /** 淘汰發生的模擬幀。 */
  tick: number;
  reason: EliminationReason;
  /** 本回合名次（1 起算；同幀淘汰者並列，取該區間最佳名次）。 */
  placement: number;
  /** 最後造成傷害者（擊殺公告用）；斷線或無法歸屬為 null。 */
  by: S | null;
}

/** 手動切換鎖定目標：+1 = 下一位、-1 = 上一位（依 FighterSlot 循環，略過無效目標）。 */
export type TargetCycle = -1 | 1;

/** 每個欄位由人類或 AI 操控。PvE 預設 P1 = human、P2 = ai。 */
export type ControllerKind = 'human' | 'ai';

/**
 * 完整角色動作狀態。動畫、核心狀態機與 AI 皆以此為唯一詞彙。
 * - 攻擊類：light_1~3、heavy、skill_1~3、ultimate（見 ATTACK_ACTION_STATES）
 * - 受擊類：guard_break（被破防踉蹌）、hit_light、hit_heavy、knockdown、wakeup
 */
export const ACTION_STATES = [
  'idle',
  'move',
  'dash',
  'jump',
  'light_1',
  'light_2',
  'light_3',
  'heavy',
  'skill_1',
  'skill_2',
  'skill_3',
  'ultimate',
  'guard',
  'guard_break',
  'hit_light',
  'hit_heavy',
  'knockdown',
  'wakeup',
  'victory',
  'defeat',
] as const;
export type ActionState = (typeof ACTION_STATES)[number];

/** 會出招（對應一筆 MoveSpec）的動作狀態。 */
export const ATTACK_ACTION_STATES = [
  'light_1',
  'light_2',
  'light_3',
  'heavy',
  'skill_1',
  'skill_2',
  'skill_3',
  'ultimate',
] as const satisfies readonly ActionState[];
export type AttackActionState = (typeof ATTACK_ACTION_STATES)[number];

/** 開放式循環動作：無固定總幀數，動畫應以時間步驅動。其餘動作皆為有限長度。 */
export const LOOPING_ACTION_STATES = ['idle', 'move', 'guard'] as const satisfies readonly ActionState[];
export type LoopingActionState = (typeof LOOPING_ACTION_STATES)[number];

/** 受擊／失控類動作（不可主動取消）。 */
export const REACTION_ACTION_STATES = [
  'guard_break',
  'hit_light',
  'hit_heavy',
  'knockdown',
  'wakeup',
] as const satisfies readonly ActionState[];
export type ReactionActionState = (typeof REACTION_ACTION_STATES)[number];

export function isAttackAction(state: ActionState): state is AttackActionState {
  return (ATTACK_ACTION_STATES as readonly ActionState[]).includes(state);
}

export function isLoopingAction(state: ActionState): state is LoopingActionState {
  return (LOOPING_ACTION_STATES as readonly ActionState[]).includes(state);
}

/** 招式唯一 ID，例如 `chef:skill_1`。每位角色每個攻擊動作恰有一招。 */
export type MoveId = `${FighterId}:${AttackActionState}`;

export function moveIdOf(fighterId: FighterId, slot: AttackActionState): MoveId {
  return `${fighterId}:${slot}`;
}

// ---------------------------------------------------------------------------
// 狀態效果、職業機制、地面區域與投射物
// ---------------------------------------------------------------------------

export const STATUS_EFFECT_KINDS = [
  'burn_slow',
  'paralysis',
  'adrenaline',
  'super_armor',
  'chill_slow',
  'fortify',
] as const;
/**
 * - burn_slow：灼傷緩速（中華主廚熱油區、咖啡師濃縮潑灑）— 持續傷害 + 移動速度下降
 * - paralysis：麻痺（外科醫師 AED、警員閃光彈、電工電弧）— 無法行動的硬直
 * - adrenaline：腎上腺素（外科醫師、拳擊手巔峰步法）— 攻速／移速提升
 * - super_armor：霸體（建築工人、警員盾牆、伐木工護林硬架）— 受擊不進入硬直
 * - chill_slow：低溫／油漬緩速（技師油漬、研究員液氮）— 移速與衝刺距離 ×(1 − magnitude)，不扣血、不改招式時間軸
 * - fortify：防禦減傷強化（警員防線反制）— 受到傷害與削防 ×(1 − magnitude)，不免除硬直
 * 精確數值見 docs/expansion-12-spec.md §4。
 */
export type StatusEffectKind = (typeof STATUS_EFFECT_KINDS)[number];

export interface StatusEffectState<S extends FighterSlot = PlayerSlot> {
  kind: StatusEffectKind;
  remainingFrames: number;
  totalFrames: number;
  /** 效果強度（例：緩速 0.3 = 移速 -30%；腎上腺素 0.2 = 攻速 +20%）。 */
  magnitude: number;
  /** 施加者。自我強化時等於自身欄位。 */
  source: S;
}

export const FIGHTER_MECHANIC_KINDS = [
  'heat',
  'water_pressure',
  'defib_charge',
  'helmet_integrity',
  'riot_stance',
  'torque_charge',
  'voltage_grid',
  'delivery_combo',
  'ring_rhythm',
  'steam_bar',
  'timber_momentum',
  'cryo_gauge',
] as const;
/**
 * 每位職業一條 HUD 可顯示的專屬機制量表（與 FIGHTER_IDS 同索引一對一）：
 * heat 火候（主廚）、water_pressure 水壓（消防員）、defib_charge AED 電量（外科醫師）、
 * helmet_integrity 安全帽耐久（建築工人）、riot_stance 防線韌性（鎮暴警員）、
 * torque_charge 扭力增壓（汽修技師）、voltage_grid 電容蓄電（高壓電工）、
 * delivery_combo 準點動能（城市外送員）、ring_rhythm 連擊節奏（職業拳擊手）、
 * steam_bar 萃取蒸氣壓（精品咖啡師）、timber_momentum 巨木慣性（伐木工）、
 * cryo_gauge 低溫液氮槽（化學研究員）。新增 8 種規則見 docs/expansion-12-spec.md §3。
 */
export type FighterMechanicKind = (typeof FIGHTER_MECHANIC_KINDS)[number];

export interface FighterMechanicState {
  kind: FighterMechanicKind;
  value: number;
  max: number;
  /** 機制強化中（例：滿火候、霸體架勢中）。 */
  active: boolean;
  /** 機制冷卻剩餘幀數（0 = 無冷卻）。 */
  cooldownFrames: number;
}

export const GROUND_ZONE_KINDS = [
  'hot_oil',
  'smoke_screen',
  'oil_slick',
  'arc_coil',
  'steam_cloud',
  'cryo_field',
] as const;
/**
 * 持續性地面區域：hot_oil 熱油灼傷區（主廚）、smoke_screen 濃煙掩護區（消防員）、
 * oil_slick 潤滑機油漬（技師，chill_slow）、arc_coil 電弧線圈（電工，週期 paralysis）、
 * steam_cloud 蒸氣幕（咖啡師，遮蔽鎖定 + 小額持續傷害）、cryo_field 低溫場（研究員，chill_slow + 持續傷害）。
 * 區域持續傷害一律不發 `hit` 事件（只扣 hp），規則見 docs/expansion-12-spec.md §4。
 */
export type GroundZoneKind = (typeof GROUND_ZONE_KINDS)[number];

export interface GroundZoneState<S extends FighterSlot = PlayerSlot> {
  /** 對局內唯一遞增 ID，供 VFX 綁定生命週期。 */
  id: number;
  kind: GroundZoneKind;
  owner: S;
  /** 區域中心（y 恆為 0）。 */
  position: Vec3;
  radius: number;
  remainingFrames: number;
  totalFrames: number;
}

export const PROJECTILE_KINDS = [
  'oil_splash',
  'water_jet',
  'water_dragon',
  'flashbang',
  'arc_bolt',
  'steam_blast',
  'cryo_flask',
  'cryo_beam',
] as const;
/**
 * 投射物：oil_splash 熱油飛濺（落地後生成 hot_oil）、water_jet 高壓水柱、water_dragon 水龍破壁、
 * flashbang 閃光震撼彈（警員，拋物線、爆閃 paralysis）、arc_bolt 高壓拉弧（電工，直線電擊）、
 * steam_blast 9 Bar 高壓蒸氣（咖啡師，短程扇形擊退、結束生成 steam_cloud）、
 * cryo_flask 液態氮投擲（研究員，拋物線、落地生成 cryo_field）、cryo_beam 急凍噴流（研究員，直線多段）。
 * 規則見 docs/expansion-12-spec.md §4。
 */
export type ProjectileKind = (typeof PROJECTILE_KINDS)[number];

export interface ProjectileState<S extends FighterSlot = PlayerSlot> {
  id: number;
  kind: ProjectileKind;
  owner: S;
  position: Vec3;
  velocity: Vec3;
  /** 碰撞半徑（公尺）。 */
  radius: number;
  remainingFrames: number;
  /** 剩餘可命中次數（多段水柱）。 */
  hitsRemaining: number;
}

// ---------------------------------------------------------------------------
// 動作進度、頓幀與角色狀態
// ---------------------------------------------------------------------------

/** 招式階段：none 用於非攻擊動作。 */
export type MovePhase = 'none' | 'startup' | 'active' | 'recovery';

/**
 * 動作進度：動畫同步的唯一依據。
 * - 有限動作：`normalized = frame / totalFrames`（0–1），頓幀期間不前進 → 動畫自然凍結。
 * - 循環動作（LOOPING_ACTION_STATES）：`totalFrames = 0`、`normalized = 0`，動畫自行以時間步循環。
 */
export interface ActionProgress {
  state: ActionState;
  /** 攻擊動作對應招式，非攻擊動作為 null。 */
  moveId: MoveId | null;
  /** 每次（重新）進入任一動作時遞增，讓角色 rig 能辨識同一動作的重播（如連按 light_1）。 */
  instanceId: number;
  /** 已經過幀數（0 起算，頓幀中不累加）。 */
  frame: number;
  totalFrames: number;
  normalized: number;
  phase: MovePhase;
  loop: boolean;
}

/** 命中頓幀狀態（攻守雙方同時凍結）。 */
export interface HitstopState {
  remainingFrames: number;
  totalFrames: number;
  /** true = 本角色為受擊方，渲染層可在頓幀期間微幅抖動模型。 */
  isDefender: boolean;
}

export interface ComboState {
  /** 本角色目前對對手打出的連段數。 */
  hits: number;
  damage: number;
}

export interface FighterState<S extends FighterSlot = PlayerSlot> {
  slot: S;
  fighterId: FighterId;
  /** 腳底原點世界座標；水平距離場地中心不得超過 ARENA_GEOMETRY.combatRadius。 */
  position: Vec3;
  /** 公尺／秒。 */
  velocity: Vec3;
  /** 面向（弧度），一般自動鎖定對手。 */
  facingYaw: number;
  grounded: boolean;
  hp: number;
  maxHp: number;
  /** 氣量（滿氣可施放必殺技）。 */
  meter: number;
  maxMeter: number;
  /** 防禦值：防禦時被削減，歸零進入 guard_break。 */
  guard: number;
  maxGuard: number;
  action: ActionProgress;
  hitstop: HitstopState;
  /** 受擊／防禦硬直剩餘幀數。 */
  stunFrames: number;
  /** 無敵剩餘幀數（起身保護、特定招式起手）。 */
  invulnerableFrames: number;
  statusEffects: StatusEffectState<S>[];
  mechanic: FighterMechanicState;
  /** 本角色擁有、仍存在的地面區域。 */
  zones: GroundZoneState<S>[];
  /** 本角色擁有、仍存在的投射物。 */
  projectiles: ProjectileState<S>[];
  combo: ComboState;
  // ---- 2–8 人擴充（選用；新核心一律填寫，含 2 人對局。docs/lan-8p-spec.md §3） ----
  /** 目前鎖定目標；null = 無有效目標（對手全數淘汰）。2 人對局恆為對手。 */
  targetSlot?: S | null;
  /** 隊伍；ffa 為 null。 */
  teamId?: TeamId | null;
  /** 已淘汰：不再碰撞、受擊、被鎖定、接受輸入；回合重置時清除。2 人 KO 結算不設此旗標。 */
  eliminated?: boolean;
  /** 淘汰資訊；存活為 null。 */
  elimination?: EliminationInfo<S> | null;
}

// ---------------------------------------------------------------------------
// 對局（BO3）
// ---------------------------------------------------------------------------

export interface MatchRules {
  /** 勝出所需回合數；BO3 = 2。 */
  roundsToWin: number;
  roundTimeSeconds: number;
}

export const DEFAULT_MATCH_RULES: Readonly<MatchRules> = {
  roundsToWin: 2,
  roundTimeSeconds: 60,
};

/** 戰鬥數值基準（核心可調校，HUD 一律讀取 FighterState 的 max* 欄位而非此常數）。 */
export const COMBAT_BASELINE = {
  maxHp: 1000,
  maxMeter: 100,
  maxGuard: 100,
  /** 必殺技消耗：滿氣。 */
  ultimateMeterCost: 100,
  /** 起身保護無敵幀。 */
  wakeupInvulnerableFrames: 30,
} as const;

export interface MatchConfig<S extends FighterSlot = PlayerSlot> {
  mode: GameMode;
  /** 僅 PvE 有效；PvP 為 null。 */
  aiDifficulty: AIDifficulty | null;
  controllers: ReadonlySlotTuple<ControllerKind, S>;
  /** 允許同角色對戰（鏡像戰由渲染層切換 alternate 材質變體）。2–8 人時長度 = 參戰人數。 */
  fighters: ReadonlySlotTuple<FighterId, S>;
  stageId: StageId;
  rules: MatchRules;
  /** 決定性亂數種子（核心與 AI 不得使用 Math.random）。 */
  seed: number;
  /** 選用：對戰格式；省略 = 'ffa'（2 人即經典 1v1）。 */
  format?: BattleFormat;
  /** 選用：依 FighterSlot 索引的隊伍；分隊格式必填、ffa 必須省略或 null（見 validateBattleLineup）。 */
  teams?: ReadonlySlotTuple<TeamId, S> | null;
}

export type MatchPhase = 'round_intro' | 'fighting' | 'ko' | 'round_end' | 'match_end';

export type RoundEndReason = 'ko' | 'double_ko' | 'timeout';

export interface RoundResult<S extends FighterSlot = PlayerSlot> {
  /** 1 起算。 */
  round: number;
  /** null = 平手；分隊格式恆為 null（改讀 winnerTeam）。 */
  winner: S | null;
  reason: RoundEndReason;
  remainingHp: ReadonlySlotTuple<number, S>;
  /** 選用（新核心一律填寫）：本回合名次，依 FighterSlot 索引，1 起算、並列同名次。 */
  placements?: ReadonlySlotTuple<number, S>;
  /** 選用：分隊格式勝隊；平手或 ffa 為 null。 */
  winnerTeam?: TeamId | null;
}

export interface MatchState<S extends FighterSlot = PlayerSlot> {
  config: MatchConfig<S>;
  /** 對局累計模擬幀。 */
  tick: number;
  phase: MatchPhase;
  /** 進入目前 phase 後經過幀數。 */
  phaseFrame: number;
  /** 目前回合（1 起算）。 */
  round: number;
  roundTimerFrames: number;
  /** 依 FighterSlot 索引的回合勝場（分隊：勝隊每位成員各 +1）。 */
  roundWins: SlotTuple<number, S>;
  results: RoundResult<S>[];
  fighters: SlotTuple<FighterState<S>, S>;
  /** 僅 phase = 'match_end' 時有值；null = 尚未結束或平手。分隊格式恆為 null（改讀 winnerTeam）。 */
  winner: S | null;
  /**
   * 建議的呈現時間倍率（KO 慢動作 < 1）。核心本身仍以固定 tick 前進，
   * 由整合層依此倍率調整每個渲染幀推進的 tick 數。
   */
  timeScale: number;
  // ---- 2–8 人擴充（選用；新核心一律填寫。docs/lan-8p-spec.md §3.6） ----
  /** 本場最終名次（依 FighterSlot 索引，1 起算、可並列）；match_end 前為 null。 */
  placements?: SlotTuple<number, S> | null;
  /** 分隊格式兩隊回合勝場；ffa 為 null。 */
  teamRoundWins?: [number, number] | null;
  /** 分隊格式勝隊（僅 match_end 有值）；ffa、平手或尚未結束為 null。 */
  winnerTeam?: TeamId | null;
}

// ---------------------------------------------------------------------------
// 戰鬥事件（供 VFX／SFX／鏡頭震動／HUD 消費）
// ---------------------------------------------------------------------------

export type ImpactStrength = 'light' | 'heavy' | 'ultimate';

export interface CameraShakeHint {
  /** 位移振幅（公尺）。 */
  amplitude: number;
  durationFrames: number;
}

/** 打擊回饋提示：渲染、音效與鏡頭依此呈現，核心不關心如何呈現。 */
export interface ImpactFeedback {
  strength: ImpactStrength;
  hitstopFrames: number;
  /** null = 不震動。 */
  shake: CameraShakeHint | null;
}

export type HitReaction = 'hit_light' | 'hit_heavy' | 'knockdown' | 'launch';
export type HitSource = 'melee' | 'projectile' | 'zone';

interface CombatEventBase {
  /** 事件發生的模擬幀。 */
  tick: number;
}

/** 出招開始（揮空音效、武器拖尾起點）。 */
export interface MoveStartEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'move_start';
  slot: S;
  moveId: MoveId;
}

/** 攻擊判定首次生效（無論是否命中；用於砸地塵煙、噴火、水柱起點等）。 */
export interface AttackActiveEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'attack_active';
  slot: S;
  moveId: MoveId;
  /** 判定中心世界座標。 */
  position: Vec3;
}

export interface HitEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'hit';
  attacker: S;
  defender: S;
  moveId: MoveId | null;
  source: HitSource;
  /** 接觸點世界座標（打擊火花位置）。 */
  position: Vec3;
  /** 打擊方向（單位向量，擊退方向）。 */
  direction: Vec3;
  damage: number;
  /** 反擊（Counter）命中。 */
  counter: boolean;
  comboCount: number;
  reaction: HitReaction;
  feedback: ImpactFeedback;
}

export interface GuardEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'guard';
  attacker: S;
  defender: S;
  moveId: MoveId | null;
  position: Vec3;
  guardDamage: number;
  chipDamage: number;
  feedback: ImpactFeedback;
}

export interface GuardBreakEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'guard_break';
  /** 被破防者。 */
  slot: S;
  position: Vec3;
  feedback: ImpactFeedback;
}

export interface SuperArmorAbsorbEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'super_armor_absorb';
  slot: S;
  position: Vec3;
  damage: number;
}

export interface KnockdownEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'knockdown';
  slot: S;
  position: Vec3;
}

export interface WakeupEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'wakeup';
  slot: S;
  invulnerableFrames: number;
}

export interface DashEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'dash';
  slot: S;
  position: Vec3;
  direction: Vec3;
}

export interface JumpEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'jump';
  slot: S;
  position: Vec3;
}

export interface LandEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'land';
  slot: S;
  position: Vec3;
  /** 被擊飛後重摔落地。 */
  hard: boolean;
}

/** 被擊飛撞上場地邊界（半徑 12m 圓）。 */
export interface BoundaryImpactEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'boundary_impact';
  slot: S;
  position: Vec3;
  /** 指向場地中心的邊界法線。 */
  normal: Vec3;
  feedback: ImpactFeedback;
}

export interface ProjectileSpawnEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'projectile_spawn';
  projectileId: number;
  owner: S;
  kind: ProjectileKind;
  position: Vec3;
  direction: Vec3;
}

export interface ProjectileEndEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'projectile_end';
  projectileId: number;
  owner: S;
  kind: ProjectileKind;
  position: Vec3;
  reason: 'hit' | 'guarded' | 'expired' | 'boundary';
}

export interface ZoneSpawnEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'zone_spawn';
  zoneId: number;
  owner: S;
  kind: GroundZoneKind;
  position: Vec3;
  radius: number;
  durationFrames: number;
}

export interface ZoneEndEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'zone_end';
  zoneId: number;
  owner: S;
  kind: GroundZoneKind;
}

export interface StatusAppliedEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'status_applied';
  slot: S;
  status: StatusEffectKind;
  durationFrames: number;
  source: S;
}

export interface StatusEndedEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'status_ended';
  slot: S;
  status: StatusEffectKind;
}

export interface MechanicEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'mechanic';
  slot: S;
  mechanic: FighterMechanicKind;
  /** full = 量表滿、depleted = 歸零、activated / deactivated = 強化開關。 */
  change: 'full' | 'depleted' | 'activated' | 'deactivated';
}

export interface MeterFullEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'meter_full';
  slot: S;
}

/** 必殺技發動（整合層可切換演出鏡頭）。 */
export interface UltimateStartEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'ultimate_start';
  slot: S;
  moveId: MoveId;
  /** 建議演出鏡頭長度（幀）。 */
  cinematicFrames: number;
}

export interface RoundStartEvent extends CombatEventBase {
  type: 'round_start';
  round: number;
}

/** 回合開打（「FIGHT!」）。 */
export interface RoundFightEvent extends CombatEventBase {
  type: 'round_fight';
  round: number;
}

export interface KoEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'ko';
  round: number;
  /** null = 雙方同時 KO（2–8 人：最後存活者同幀全滅；分隊格式恆為 null，改讀 winnerTeam）。 */
  winner: S | null;
  /** 造成本回合結算的被 KO 者；多人同幀時取最小欄位。 */
  loser: S | null;
  position: Vec3;
  /** 選用：分隊勝隊；ffa 或全滅平手為 null。 */
  winnerTeam?: TeamId | null;
}

export interface TimeUpEvent extends CombatEventBase {
  type: 'time_up';
  round: number;
}

/** 慢動作演出（KO）。timeScale 為呈現倍率，durationFrames 以真實 60 Hz 幀計。 */
export interface SlowMotionEvent extends CombatEventBase {
  type: 'slow_motion';
  timeScale: number;
  durationFrames: number;
}

export interface RoundEndEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'round_end';
  result: RoundResult<S>;
}

export interface MatchEndEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'match_end';
  winner: S | null;
  roundWins: ReadonlySlotTuple<number, S>;
  /** 選用（新核心一律填寫）：本場最終名次，同 MatchState.placements。 */
  placements?: ReadonlySlotTuple<number, S>;
  /** 選用：分隊勝隊；ffa 或平手為 null。 */
  winnerTeam?: TeamId | null;
}

/**
 * 2–8 人：參戰者被淘汰（3+ 人或分隊的回合中 KO，或任何人數的斷線 forfeits）。
 * 決定回合勝負的最後一次 KO 另發 `ko` + `slow_motion`；中途淘汰不觸發全場慢動作。
 */
export interface EliminatedEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'eliminated';
  slot: S;
  reason: EliminationReason;
  placement: number;
  by: S | null;
  position: Vec3;
}

/** 2–8 人：鎖定目標改變（回合中；回合開始的初始指派不發事件）。2 人對局不發。 */
export interface TargetChangedEvent<S extends FighterSlot = PlayerSlot> extends CombatEventBase {
  type: 'target_changed';
  slot: S;
  /** null = 已無有效目標。 */
  target: S | null;
  /** auto = 目標淘汰／遮蔽後自動重鎖；manual = 輸入 targetCycle／targetSelect。 */
  reason: 'auto' | 'manual';
}

export type CombatEvent<S extends FighterSlot = PlayerSlot> =
  | MoveStartEvent<S>
  | AttackActiveEvent<S>
  | HitEvent<S>
  | GuardEvent<S>
  | GuardBreakEvent<S>
  | SuperArmorAbsorbEvent<S>
  | KnockdownEvent<S>
  | WakeupEvent<S>
  | DashEvent<S>
  | JumpEvent<S>
  | LandEvent<S>
  | BoundaryImpactEvent<S>
  | ProjectileSpawnEvent<S>
  | ProjectileEndEvent<S>
  | ZoneSpawnEvent<S>
  | ZoneEndEvent<S>
  | StatusAppliedEvent<S>
  | StatusEndedEvent<S>
  | MechanicEvent<S>
  | MeterFullEvent<S>
  | UltimateStartEvent<S>
  | RoundStartEvent
  | RoundFightEvent
  | KoEvent<S>
  | TimeUpEvent
  | SlowMotionEvent
  | RoundEndEvent<S>
  | MatchEndEvent<S>
  | EliminatedEvent<S>
  | TargetChangedEvent<S>;

export type CombatEventType = CombatEvent['type'];

/** 依 type 取出事件型別，例：`CombatEventOf<'hit'>`、`CombatEventOf<'hit', FighterSlot>`。 */
export type CombatEventOf<T extends CombatEventType, S extends FighterSlot = PlayerSlot> = Extract<
  CombatEvent<S>,
  { type: T }
>;

// ---------------------------------------------------------------------------
// 靜態職業規格（資料見 src/data/roster.ts）
// ---------------------------------------------------------------------------

export type MoveTag =
  | 'combo_starter'
  | 'combo_ender'
  | 'launcher'
  | 'knockback'
  | 'knockdown'
  | 'guard_break'
  | 'guard_crush'
  | 'multi_hit'
  | 'dash_in'
  | 'evasive'
  | 'anti_air'
  | 'wide_arc'
  | 'area'
  | 'projectile'
  | 'ground_zone'
  | 'status'
  | 'buff'
  | 'counter'
  | 'super_armor'
  | 'invulnerable_startup'
  | 'cinematic';

export interface MoveSpec {
  slot: AttackActionState;
  /** 繁體中文招式名。 */
  name: string;
  /** 出招表指令說明（以邏輯按鍵描述，實際鍵位由 UI 依 input 設定替換）。 */
  command: string;
  description: string;
  tags: readonly MoveTag[];
  /** 判定段數基準。 */
  hitCount: number;
  /** 觸及基準（公尺）：自角色腳底原點沿水平面量到最遠有效判定點，含突進位移。 */
  reachMeters: number;
  /** 消耗氣量（必殺技 = COMBAT_BASELINE.ultimateMeterCost）。 */
  meterCost: number;
  /** 使用的武器（對應 FighterCombatProfile.weapons[].id）；徒手 / 身體為 null。 */
  weaponId: string | null;
  appliesStatus?: StatusEffectKind;
  spawnsZone?: GroundZoneKind;
  spawnsProjectile?: ProjectileKind;
}

export interface WeaponSpec {
  id: string;
  name: string;
  description: string;
  /** 一般揮擊觸及基準（公尺，自腳底原點水平量測）。 */
  reachMeters: number;
}

/** 選角畫面用 1–5 相對評分。 */
export interface FighterStatProfile {
  power: number;
  speed: number;
  range: number;
  defense: number;
  difficulty: number;
}

export interface FighterMechanicSpec {
  kind: FighterMechanicKind;
  name: string;
  description: string;
  max: number;
}

export interface FighterCombatProfile {
  id: FighterId;
  /** 繁體中文職業名，例：中華主廚。 */
  name: string;
  /** 稱號。 */
  title: string;
  /** 戰鬥定位，例：高速連段／進攻。 */
  role: string;
  description: string;
  homeStage: StageId;
  stats: FighterStatProfile;
  /** 角色整體近戰觸及基準（公尺）。 */
  baseReachMeters: number;
  weapons: readonly WeaponSpec[];
  mechanic: FighterMechanicSpec;
  moves: Readonly<Record<AttackActionState, MoveSpec>>;
}

// ---------------------------------------------------------------------------
// 建議 facade（核心工作緒實作，整合層呼叫；如需調整請走契約變更流程）
// ---------------------------------------------------------------------------

/** 單一模擬幀的完整輸入。 */
export interface SimulationInput<S extends FighterSlot = PlayerSlot> {
  tick: number;
  /** 依 FighterSlot 索引；長度須等於 config.fighters.length（已淘汰欄位傳 neutralInput）。 */
  players: ReadonlySlotTuple<PlayerInputState, S>;
  /**
   * 目前鏡頭水平朝向（弧度，同 facingYaw 慣例），用於把螢幕相對移動輸入轉為世界方向。
   * 無頭測試可傳入固定值（佔位鏡頭為 Math.PI，即朝 -Z 看）。
   */
  viewYaw: number;
  /**
   * 選用：各玩家欄位各自的鏡頭水平朝向（弧度）。區網對戰兩台裝置螢幕比例／觸控構圖不同，
   * 鏡頭 yaw 各異；Lockstep 交換「量化後」的 yaw，雙端以相同數值套入以維持位元級決定性。
   * 提供時 slot i 的移動軸以 playerViewYaws[i] 轉世界方向；未提供時兩欄位皆退回 viewYaw。
   */
  playerViewYaws?: ReadonlySlotTuple<number, S>;
  /**
   * 選用（房主權威／2P 斷線收尾）：本 tick 起以 `disconnect` 淘汰的欄位。冪等（已淘汰者忽略），
   * 於步驟 1 之後、輸入緩衝之前處理；非 fighting 階段記為待處理，於下一個 fighting tick 生效。
   */
  forfeits?: readonly S[];
}

/**
 * 戰鬥模擬 facade。`CombatSimulation`（預設）= 既有 2P；`CombatSimulation<FighterSlot>` = 2–8 人。
 * `createCombatSimulation` 以多載同時提供兩者（同一實作）。
 */
export interface CombatSimulation<S extends FighterSlot = PlayerSlot> {
  readonly state: DeepReadonly<MatchState<S>>;
  /** 推進恰好一個固定 tick，回傳本 tick 產生的事件。 */
  step(input: SimulationInput<S>): readonly CombatEvent<S>[];
  reset(config: MatchConfig<S>): void;
}

/** 2–8 人別名。 */
export type MultiMatchConfig = MatchConfig<FighterSlot>;
export type MultiMatchState = MatchState<FighterSlot>;
export type MultiFighterState = FighterState<FighterSlot>;
export type MultiCombatEvent = CombatEvent<FighterSlot>;
export type MultiSimulationInput = SimulationInput<FighterSlot>;
export type MultiCombatSimulation = CombatSimulation<FighterSlot>;

/** PvE AI：讀取唯讀狀態，產生與真人相同格式的輸入。 */
export interface PveController {
  readonly difficulty: AIDifficulty;
  decide(state: DeepReadonly<MatchState>, self: PlayerSlot, viewYaw: number): PlayerInputState;
  reset(seed: number): void;
}
