/**
 * 角色狀態初始化與核心內部私有資料（InternalFighter）。
 * 規則：核心私有資料僅存在 InternalFighter，絕不塞進公開的 FighterState。
 */

import { ARENA_GEOMETRY } from '../types/stage';
import { COMBAT_BASELINE } from '../types/combat';
import type {
  FighterId,
  FighterMechanicKind,
  FighterMechanicState,
  FighterState,
  MoveId,
  PlayerSlot,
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
}

export interface ZoneMeta {
  /** 熱油區距離上次灼傷扣血累計幀數。 */
  damageTickCounter: number;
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
  heatEnhancedMove: boolean;
  waterProjectileWeak: boolean;
  ultimateLockedTarget: PlayerSlot | null;
  counterTriggered: boolean;
  helmetCounterArmed: boolean;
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
  lastMoveWorld: { x: number; z: number };
  readonly projectileMeta: Map<number, ProjectileMeta>;
  readonly zoneMeta: Map<number, ZoneMeta>;
}

const MECHANIC_KIND_BY_FIGHTER: Readonly<Record<FighterId, FighterMechanicKind>> = {
  chef: 'heat',
  firefighter: 'water_pressure',
  surgeon: 'defib_charge',
  worker: 'helmet_integrity',
};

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
  }
  return {
    kind,
    value,
    max: 100,
    active: false,
    cooldownFrames: 0,
  };
}

export function createFighterState(slot: PlayerSlot, fighterId: FighterId): FighterState {
  const tuning = FIGHTER_TUNING[fighterId];
  const spawn = ARENA_GEOMETRY.spawnPoints[slot];
  const yaw = ARENA_GEOMETRY.spawnFacingYaw[slot];

  return {
    slot,
    fighterId,
    position: { x: spawn.x, y: spawn.y, z: spawn.z },
    velocity: { x: 0, y: 0, z: 0 },
    facingYaw: yaw,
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
  };
}

export function createInternalFighter(slot: PlayerSlot, fighterId: FighterId): InternalFighter {
  return {
    state: createFighterState(slot, fighterId),
    inputBuffer: createInputBuffer(),
    activeMoveData: null,
    hitRecords: new Map(),
    activeEmittedWindows: new Set(),
    executedSpawns: new Set(),
    hasConnected: false,
    hasHit: false,
    heatEnhancedMove: false,
    waterProjectileWeak: false,
    ultimateLockedTarget: null,
    counterTriggered: false,
    helmetCounterArmed: false,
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
    lastMoveWorld: { x: 0, z: 0 },
    projectileMeta: new Map(),
    zoneMeta: new Map(),
  };
}

/** 回合切換重置角色（保留氣量與累加 instanceId）。 */
export function resetFighterForRound(internal: InternalFighter, preserveMeter: boolean): void {
  const s = internal.state;
  const tuning = FIGHTER_TUNING[s.fighterId];
  const spawn = ARENA_GEOMETRY.spawnPoints[s.slot];
  const yaw = ARENA_GEOMETRY.spawnFacingYaw[s.slot];

  s.position.x = spawn.x;
  s.position.y = spawn.y;
  s.position.z = spawn.z;
  s.velocity.x = 0;
  s.velocity.y = 0;
  s.velocity.z = 0;
  s.facingYaw = yaw;
  s.grounded = true;
  s.hp = tuning.maxHp;
  s.maxHp = tuning.maxHp;
  if (!preserveMeter) {
    s.meter = 0;
  }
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
  internal.heatEnhancedMove = false;
  internal.waterProjectileWeak = false;
  internal.ultimateLockedTarget = null;
  internal.counterTriggered = false;
  internal.helmetCounterArmed = false;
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
  internal.lastMoveWorld.x = 0;
  internal.lastMoveWorld.z = 0;
  internal.projectileMeta.clear();
  internal.zoneMeta.clear();
}
