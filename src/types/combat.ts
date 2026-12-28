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

export interface StatusEffectState {
  kind: StatusEffectKind;
  remainingFrames: number;
  totalFrames: number;
  /** 效果強度（例：緩速 0.3 = 移速 -30%；腎上腺素 0.2 = 攻速 +20%）。 */
  magnitude: number;
  /** 施加者。自我強化時等於自身欄位。 */
  source: PlayerSlot;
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

export interface GroundZoneState {
  /** 對局內唯一遞增 ID，供 VFX 綁定生命週期。 */
  id: number;
  kind: GroundZoneKind;
  owner: PlayerSlot;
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

export interface ProjectileState {
  id: number;
  kind: ProjectileKind;
  owner: PlayerSlot;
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

export interface FighterState {
  slot: PlayerSlot;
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
  statusEffects: StatusEffectState[];
  mechanic: FighterMechanicState;
  /** 本角色擁有、仍存在的地面區域。 */
  zones: GroundZoneState[];
  /** 本角色擁有、仍存在的投射物。 */
  projectiles: ProjectileState[];
  combo: ComboState;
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

export interface MatchConfig {
  mode: GameMode;
  /** 僅 PvE 有效；PvP 為 null。 */
  aiDifficulty: AIDifficulty | null;
  controllers: readonly [ControllerKind, ControllerKind];
  /** 允許同角色對戰（鏡像戰由渲染層切換 alternate 材質變體）。 */
  fighters: readonly [FighterId, FighterId];
  stageId: StageId;
  rules: MatchRules;
  /** 決定性亂數種子（核心與 AI 不得使用 Math.random）。 */
  seed: number;
}

export type MatchPhase = 'round_intro' | 'fighting' | 'ko' | 'round_end' | 'match_end';

export type RoundEndReason = 'ko' | 'double_ko' | 'timeout';

export interface RoundResult {
  /** 1 起算。 */
  round: number;
  /** null = 平手。 */
  winner: PlayerSlot | null;
  reason: RoundEndReason;
  remainingHp: readonly [number, number];
}

export interface MatchState {
  config: MatchConfig;
  /** 對局累計模擬幀。 */
  tick: number;
  phase: MatchPhase;
  /** 進入目前 phase 後經過幀數。 */
  phaseFrame: number;
  /** 目前回合（1 起算）。 */
  round: number;
  roundTimerFrames: number;
  roundWins: [number, number];
  results: RoundResult[];
  fighters: [FighterState, FighterState];
  /** 僅 phase = 'match_end' 時有值；null = 尚未結束或平手。 */
  winner: PlayerSlot | null;
  /**
   * 建議的呈現時間倍率（KO 慢動作 < 1）。核心本身仍以固定 tick 前進，
   * 由整合層依此倍率調整每個渲染幀推進的 tick 數。
   */
  timeScale: number;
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
export interface MoveStartEvent extends CombatEventBase {
  type: 'move_start';
  slot: PlayerSlot;
  moveId: MoveId;
}

/** 攻擊判定首次生效（無論是否命中；用於砸地塵煙、噴火、水柱起點等）。 */
export interface AttackActiveEvent extends CombatEventBase {
  type: 'attack_active';
  slot: PlayerSlot;
  moveId: MoveId;
  /** 判定中心世界座標。 */
  position: Vec3;
}

export interface HitEvent extends CombatEventBase {
  type: 'hit';
  attacker: PlayerSlot;
  defender: PlayerSlot;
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

export interface GuardEvent extends CombatEventBase {
  type: 'guard';
  attacker: PlayerSlot;
  defender: PlayerSlot;
  moveId: MoveId | null;
  position: Vec3;
  guardDamage: number;
  chipDamage: number;
  feedback: ImpactFeedback;
}

export interface GuardBreakEvent extends CombatEventBase {
  type: 'guard_break';
  /** 被破防者。 */
  slot: PlayerSlot;
  position: Vec3;
  feedback: ImpactFeedback;
}

export interface SuperArmorAbsorbEvent extends CombatEventBase {
  type: 'super_armor_absorb';
  slot: PlayerSlot;
  position: Vec3;
  damage: number;
}

export interface KnockdownEvent extends CombatEventBase {
  type: 'knockdown';
  slot: PlayerSlot;
  position: Vec3;
}

export interface WakeupEvent extends CombatEventBase {
  type: 'wakeup';
  slot: PlayerSlot;
  invulnerableFrames: number;
}

export interface DashEvent extends CombatEventBase {
  type: 'dash';
  slot: PlayerSlot;
  position: Vec3;
  direction: Vec3;
}

export interface JumpEvent extends CombatEventBase {
  type: 'jump';
  slot: PlayerSlot;
  position: Vec3;
}

export interface LandEvent extends CombatEventBase {
  type: 'land';
  slot: PlayerSlot;
  position: Vec3;
  /** 被擊飛後重摔落地。 */
  hard: boolean;
}

/** 被擊飛撞上場地邊界（半徑 12m 圓）。 */
export interface BoundaryImpactEvent extends CombatEventBase {
  type: 'boundary_impact';
  slot: PlayerSlot;
  position: Vec3;
  /** 指向場地中心的邊界法線。 */
  normal: Vec3;
  feedback: ImpactFeedback;
}

export interface ProjectileSpawnEvent extends CombatEventBase {
  type: 'projectile_spawn';
  projectileId: number;
  owner: PlayerSlot;
  kind: ProjectileKind;
  position: Vec3;
  direction: Vec3;
}

export interface ProjectileEndEvent extends CombatEventBase {
  type: 'projectile_end';
  projectileId: number;
  owner: PlayerSlot;
  kind: ProjectileKind;
  position: Vec3;
  reason: 'hit' | 'guarded' | 'expired' | 'boundary';
}

export interface ZoneSpawnEvent extends CombatEventBase {
  type: 'zone_spawn';
  zoneId: number;
  owner: PlayerSlot;
  kind: GroundZoneKind;
  position: Vec3;
  radius: number;
  durationFrames: number;
}

export interface ZoneEndEvent extends CombatEventBase {
  type: 'zone_end';
  zoneId: number;
  owner: PlayerSlot;
  kind: GroundZoneKind;
}

export interface StatusAppliedEvent extends CombatEventBase {
  type: 'status_applied';
  slot: PlayerSlot;
  status: StatusEffectKind;
  durationFrames: number;
  source: PlayerSlot;
}

export interface StatusEndedEvent extends CombatEventBase {
  type: 'status_ended';
  slot: PlayerSlot;
  status: StatusEffectKind;
}

export interface MechanicEvent extends CombatEventBase {
  type: 'mechanic';
  slot: PlayerSlot;
  mechanic: FighterMechanicKind;
  /** full = 量表滿、depleted = 歸零、activated / deactivated = 強化開關。 */
  change: 'full' | 'depleted' | 'activated' | 'deactivated';
}

export interface MeterFullEvent extends CombatEventBase {
  type: 'meter_full';
  slot: PlayerSlot;
}

/** 必殺技發動（整合層可切換演出鏡頭）。 */
export interface UltimateStartEvent extends CombatEventBase {
  type: 'ultimate_start';
  slot: PlayerSlot;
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

export interface KoEvent extends CombatEventBase {
  type: 'ko';
  round: number;
  /** null = 雙方同時 KO。 */
  winner: PlayerSlot | null;
  loser: PlayerSlot | null;
  position: Vec3;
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

export interface RoundEndEvent extends CombatEventBase {
  type: 'round_end';
  result: RoundResult;
}

export interface MatchEndEvent extends CombatEventBase {
  type: 'match_end';
  winner: PlayerSlot | null;
  roundWins: readonly [number, number];
}

export type CombatEvent =
  | MoveStartEvent
  | AttackActiveEvent
  | HitEvent
  | GuardEvent
  | GuardBreakEvent
  | SuperArmorAbsorbEvent
  | KnockdownEvent
  | WakeupEvent
  | DashEvent
  | JumpEvent
  | LandEvent
  | BoundaryImpactEvent
  | ProjectileSpawnEvent
  | ProjectileEndEvent
  | ZoneSpawnEvent
  | ZoneEndEvent
  | StatusAppliedEvent
  | StatusEndedEvent
  | MechanicEvent
  | MeterFullEvent
  | UltimateStartEvent
  | RoundStartEvent
  | RoundFightEvent
  | KoEvent
  | TimeUpEvent
  | SlowMotionEvent
  | RoundEndEvent
  | MatchEndEvent;

export type CombatEventType = CombatEvent['type'];

/** 依 type 取出事件型別，例：`CombatEventOf<'hit'>`。 */
export type CombatEventOf<T extends CombatEventType> = Extract<CombatEvent, { type: T }>;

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
export interface SimulationInput {
  tick: number;
  players: readonly [PlayerInputState, PlayerInputState];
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
  playerViewYaws?: readonly [number, number];
}

export interface CombatSimulation {
  readonly state: DeepReadonly<MatchState>;
  /** 推進恰好一個固定 tick，回傳本 tick 產生的事件。 */
  step(input: SimulationInput): readonly CombatEvent[];
  reset(config: MatchConfig): void;
}

/** PvE AI：讀取唯讀狀態，產生與真人相同格式的輸入。 */
export interface PveController {
  readonly difficulty: AIDifficulty;
  decide(state: DeepReadonly<MatchState>, self: PlayerSlot, viewYaw: number): PlayerInputState;
  reset(seed: number): void;
}
