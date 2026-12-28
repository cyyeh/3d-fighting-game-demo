/**
 * 角色狀態初始化與核心內部私有資料（InternalFighter）。
 * 規則：核心私有資料僅存在 InternalFighter，絕不塞進公開的 FighterState。
 */

import type { SpawnPose } from '../types/stage';
import { COMBAT_BASELINE } from '../types/combat';
import type {
  FighterId,
  FighterMechanicKind,
  FighterMechanicState,
  MultiFighterState as FighterState,
  MoveId,
  TeamId,
  FighterSlot,
} from '../types/combat';
import { CORE_CONSTANTS } from './constants';
import { FIGHTER_TUNING } from './frameData';
import type { MoveFrameData } from './frameData';
import { clearInputBuffer, createInputBuffer } from './inputBuffer';
import type { InputBuffer } from './inputBuffer';

export interface WindowHitRecord {
  count: number;
  lastActionFrame: number;
}

export interface ProjectileMeta {
  moveId: MoveId;
  hitInterval: number;
  /** 距離下次可命中剩餘幀數（0 = 本幀可命中）。 */
  hitCooldown: number;
  weak: boolean;
  /** 拋物線重力（m/s²；0 = 直線飛行）。 */
  gravity: number;
  maxHits: number;
  hitsDealt: number;
  /** flashbang 落地／到期／撞邊後進入爆閃：本 tick 以爆閃半徑判定一次，未命中則於步驟 7 後結束。 */
  detonating: boolean;
  /** 爆閃未命中時的結束原因。 */
  detonateReason: 'expired' | 'boundary' | 'hit';
  /** cryo_beam 已接觸守方（減速壓住）。 */
  pressing: boolean;
}

export interface ZoneMeta {
  /** 區域距離上次持續扣血累計幀數（hot_oil、steam_cloud、cryo_field）。 */
  damageTickCounters: number[];
}

export interface InternalFighter {
  readonly state: FighterState;
  readonly inputBuffer: InputBuffer;
  activeMoveData: MoveFrameData | null;
  readonly hitRecords: Map<number, WindowHitRecord>;
  readonly activeEmittedWindows: Set<number>;
  readonly executedSpawns: Set<number>;
  hasConnected: boolean;
  hasHit: boolean;
  comboTarget: FighterSlot | null;
  lastDamagedBy: FighterSlot | null;
  concealed: boolean;
  /** 本次出招為機制強化版（主廚滿火候猛火翻炒、外送員強化甩尾）。 */
  enhancedMove: boolean;
  /** 本次出招資源不足（弱化版投射物）。 */
  moveWeak: boolean;
  ultimateLockedTarget: FighterSlot | null;
  counterTriggered: boolean;
  /** 反制／霸體架式已吸收攻擊並跳幀：本招下一次近戰命中算反擊。 */
  counterArmed: boolean;
  moveTargetPos: { x: number; z: number } | null;
  moveSideBackDir: { x: number; z: number } | null;
  dashDir: { x: number; z: number };
  juggleCount: number;
  juggleInvulnerable: boolean;
  wakeupInvulnFrames: number;
  inHitstopThisTick: boolean;
  framesSinceGuardDamage: number;
  framesSinceHeatGain: number;
  waterRegenDelay: number;
  smokeCounterFrames: number;
  /**
   * 新增 8 職業機制的通用計時（幀）：距離上次命中／增加／使用資源／移動的幀數，
   * 依職業解讀（docs/expansion-12-spec.md §3），初始為大值代表「很久以前」。
   */
  mechanicIdleFrames: number;
  /** 衝刺距離倍率（chill_slow 於衝刺開始時鎖定）。 */
  dashScale: number;
  lastMoveWorld: { x: number; z: number };
  readonly projectileMeta: Map<number, ProjectileMeta>;
  readonly zoneMeta: Map<number, ZoneMeta>;
}

const MECHANIC_KIND_BY_FIGHTER: Readonly<Record<FighterId, FighterMechanicKind>> = {
  chef: 'heat',
  firefighter: 'water_pressure',
  surgeon: 'defib_charge',
  worker: 'helmet_integrity',
  police: 'riot_stance',
  mechanic: 'torque_charge',
  electrician: 'voltage_grid',
  courier: 'delivery_combo',
  boxer: 'ring_rhythm',
  barista: 'steam_bar',
  lumberjack: 'timber_momentum',
  scientist: 'cryo_gauge',
};

/** mechanicIdleFrames 初始值：大於任何機制延遲門檻（等同「很久以前」）。 */
export const MECHANIC_IDLE_INITIAL = 9999;

export function createInitialMechanic(fighterId: FighterId): FighterMechanicState {
  const kind = MECHANIC_KIND_BY_FIGHTER[fighterId];
  let value: number;
  switch (kind) {
    case 'heat':
      value = 0;
      break;
    case 'water_pressure':
      value = 100;
      break;
    case 'defib_charge':
      value = CORE_CONSTANTS.SURGEON_AED_INITIAL;
      break;
    case 'helmet_integrity':
      value = 100;
      break;
    case 'riot_stance':
      value = CORE_CONSTANTS.POLICE_RIOT_INITIAL;
      break;
    case 'torque_charge':
      value = 0;
      break;
    case 'voltage_grid':
      value = CORE_CONSTANTS.ELECTRICIAN_VOLTAGE_INITIAL;
      break;
    case 'delivery_combo':
      value = 0;
      break;
    case 'ring_rhythm':
      value = 0;
      break;
    case 'steam_bar':
      value = CORE_CONSTANTS.BARISTA_STEAM_INITIAL;
      break;
    case 'timber_momentum':
      value = 0;
      break;
    case 'cryo_gauge':
      value = CORE_CONSTANTS.SCIENTIST_CRYO_INITIAL;
      break;
  }
  return {
    kind,
    value,
    max: 100,
    active: false,
    cooldownFrames: 0,
  };
}

function createFighterState(slot: FighterSlot, fighterId: FighterId, spawn: SpawnPose, teamId: TeamId | null): FighterState {
  const tuning = FIGHTER_TUNING[fighterId];

  return {
    slot,
    fighterId,
    position: { ...spawn.position },
    velocity: { x: 0, y: 0, z: 0 },
    facingYaw: spawn.facingYaw,
    grounded: true,
    hp: tuning.maxHp,
    maxHp: tuning.maxHp,
    meter: 0,
    maxMeter: COMBAT_BASELINE.maxMeter,
    guard: tuning.maxGuard,
    maxGuard: tuning.maxGuard,
    action: {
      state: 'idle',
      moveId: null,
      instanceId: 1,
      frame: 0,
      totalFrames: 0,
      normalized: 0,
      phase: 'none',
      loop: true,
    },
    hitstop: {
      remainingFrames: 0,
      totalFrames: 0,
      isDefender: false,
    },
    stunFrames: 0,
    invulnerableFrames: 0,
    statusEffects: [],
    mechanic: createInitialMechanic(fighterId),
    zones: [],
    projectiles: [],
    combo: { hits: 0, damage: 0 },
    targetSlot: null,
    teamId,
    eliminated: false,
    elimination: null,
  };
}

export function createInternalFighter(slot: FighterSlot, fighterId: FighterId, spawn: SpawnPose, teamId: TeamId | null): InternalFighter {
  return {
    state: createFighterState(slot, fighterId, spawn, teamId),
    inputBuffer: createInputBuffer(),
    activeMoveData: null,
    hitRecords: new Map(),
    activeEmittedWindows: new Set(),
    executedSpawns: new Set(),
    hasConnected: false,
    hasHit: false,
    comboTarget: null,
    lastDamagedBy: null,
    concealed: false,
    enhancedMove: false,
    moveWeak: false,
    ultimateLockedTarget: null,
    counterTriggered: false,
    counterArmed: false,
    moveTargetPos: null,
    moveSideBackDir: null,
    dashDir: { x: 0, z: 0 },
    juggleCount: 0,
    juggleInvulnerable: false,
    wakeupInvulnFrames: 0,
    inHitstopThisTick: false,
    framesSinceGuardDamage: CORE_CONSTANTS.GUARD_REGEN_DELAY,
    framesSinceHeatGain: 0,
    waterRegenDelay: 0,
    smokeCounterFrames: 0,
    mechanicIdleFrames: MECHANIC_IDLE_INITIAL,
    dashScale: 1,
    lastMoveWorld: { x: 0, z: 0 },
    projectileMeta: new Map(),
    zoneMeta: new Map(),
  };
}

/** 回合切換重置角色（保留氣量與累加 instanceId）。 */
export function resetFighterForRound(internal: InternalFighter, spawn: SpawnPose): void {
  const s = internal.state;
  const tuning = FIGHTER_TUNING[s.fighterId];

  s.position.x = spawn.position.x;
  s.position.y = spawn.position.y;
  s.position.z = spawn.position.z;
  s.velocity.x = 0;
  s.velocity.y = 0;
  s.velocity.z = 0;
  s.facingYaw = spawn.facingYaw;
  s.grounded = true;
  s.hp = tuning.maxHp;
  s.maxHp = tuning.maxHp;
  s.guard = tuning.maxGuard;
  s.maxGuard = tuning.maxGuard;

  s.action.state = 'idle';
  s.action.moveId = null;
  s.action.instanceId += 1;
  s.action.frame = 0;
  s.action.totalFrames = 0;
  s.action.normalized = 0;
  s.action.phase = 'none';
  s.action.loop = true;

  s.hitstop.remainingFrames = 0;
  s.hitstop.totalFrames = 0;
  s.hitstop.isDefender = false;
  s.stunFrames = 0;
  s.invulnerableFrames = 0;
  s.statusEffects.length = 0;
  const initMech = createInitialMechanic(s.fighterId);
  s.mechanic.kind = initMech.kind;
  s.mechanic.value = initMech.value;
  s.mechanic.max = initMech.max;
  s.mechanic.active = initMech.active;
  s.mechanic.cooldownFrames = initMech.cooldownFrames;
  s.zones.length = 0;
  s.projectiles.length = 0;
  s.combo.hits = 0;
  s.combo.damage = 0;

  clearInputBuffer(internal.inputBuffer);
  internal.activeMoveData = null;
  internal.hitRecords.clear();
  internal.activeEmittedWindows.clear();
  internal.executedSpawns.clear();
  internal.hasConnected = false;
  internal.hasHit = false;
  internal.comboTarget = null;
  internal.lastDamagedBy = null;
  internal.concealed = false;
  s.eliminated = false;
  s.elimination = null;
  internal.enhancedMove = false;
  internal.moveWeak = false;
  internal.ultimateLockedTarget = null;
  internal.counterTriggered = false;
  internal.counterArmed = false;
  internal.moveTargetPos = null;
  internal.moveSideBackDir = null;
  internal.dashDir.x = 0;
  internal.dashDir.z = 0;
  internal.juggleCount = 0;
  internal.juggleInvulnerable = false;
  internal.wakeupInvulnFrames = 0;
  internal.inHitstopThisTick = false;
  internal.framesSinceGuardDamage = CORE_CONSTANTS.GUARD_REGEN_DELAY;
  internal.framesSinceHeatGain = 0;
  internal.waterRegenDelay = 0;
  internal.smokeCounterFrames = 0;
  internal.mechanicIdleFrames = MECHANIC_IDLE_INITIAL;
  internal.dashScale = 1;
  internal.lastMoveWorld.x = 0;
  internal.lastMoveWorld.z = 0;
  internal.projectileMeta.clear();
  internal.zoneMeta.clear();
}

/** 保留欄位順序與至少兩個元素的契約。 */
export function mapSlots<T, U>(
  source: readonly [T, T, ...T[]],
  map: (value: T, slot: FighterSlot) => U,
): [U, U, ...U[]] {
  const result: [U, U, ...U[]] = [map(source[0], 0), map(source[1], 1)];
  for (let slot = 2; slot < source.length; slot++) result.push(map(source[slot]!, slot as FighterSlot));
  return result;
}

export function isOpponent(attacker: InternalFighter, defender: InternalFighter): boolean {
  const source = attacker.state;
  const target = defender.state;
  return source.slot !== target.slot && !target.eliminated &&
    (source.teamId == null || source.teamId !== target.teamId);
}
