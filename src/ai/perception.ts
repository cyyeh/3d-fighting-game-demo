/**
 * AI 觀察與反應延遲環形緩衝（SPEC §9.1；12 職業擴充見 docs/expansion-12-spec.md §4–§5）。
 * 僅讀取公開 MatchState 與核心純資料／純函式。
 */

import {
  ATTACK_ACTION_STATES,
  yawFromDirection,
} from '../types/combat';
import type {
  ActionState,
  AttackActionState,
  DeepReadonly,
  FighterId,
  GroundZoneKind,
  GroundZoneState,
  MatchPhase,
  MatchState,
  MoveId,
  MovePhase,
  PlayerSlot,
  ProjectileKind,
} from '../types/combat';
import { ARENA_GEOMETRY } from '../types/stage';
import { canStartMove } from '../core/availability';
import { CORE_CONSTANTS } from '../core/constants';
import { computeMoveMeleeReach, getMoveFrameData, resolveMoveVariant } from '../core/frameData';
import { angleDiff, horizontalDistance, normalizeXZ } from '../core/math';
import { isFighterHiddenInOwnSmoke } from '../core/movement';

export interface IncomingProjectileInfo {
  readonly id: number;
  readonly kind: ProjectileKind;
  readonly distance: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly etaFrames: number;
  readonly radius: number;
  readonly hitsRemaining: number;
}

export interface AIObservation {
  readonly tick: number;
  readonly phase: MatchPhase;
  readonly selfId: FighterId;
  readonly oppId: FighterId;
  readonly selfX: number;
  readonly selfZ: number;
  readonly oppX: number;
  readonly oppZ: number;
  readonly distance: number;
  readonly toOppX: number;
  readonly toOppZ: number;
  readonly relativeAngle: number;

  readonly selfAction: ActionState;
  readonly selfActionPhase: MovePhase;
  readonly selfActionFrame: number;
  readonly selfActionInstance: number;
  readonly selfGrounded: boolean;
  readonly selfHpRatio: number;
  readonly selfMeter: number;
  readonly selfGuard: number;
  readonly selfMechanicValue: number;
  readonly selfMechanicActive: boolean;
  readonly selfMechanicCooldown: number;
  readonly selfHasAdrenaline: boolean;
  readonly selfHasFortify: boolean;
  readonly selfHasHotOilZone: boolean;
  /** 自身已佈置之非遮蔽地面區域是否位於對手附近（避免重複鋪場浪費資源）。 */
  readonly selfZoneNearOpp: boolean;

  readonly oppAction: ActionState;
  readonly oppActionPhase: MovePhase;
  readonly oppActionFrame: number;
  readonly oppActionInstance: number;
  readonly oppGrounded: boolean;
  readonly oppHpRatio: number;
  readonly oppMeter: number;
  readonly oppGuard: number;
  readonly oppHasSuperArmor: boolean;
  /** 對手是否處於反制架式（police skill_3／barista skill_3／surgeon ultimate）。 */
  readonly oppInCounterStance: boolean;
  /** 對手是否站在自家濃煙（smoke_screen）或蒸氣幕（steam_cloud）內；為真時採用鎖定記憶座標。 */
  readonly oppInSmoke: boolean;
  readonly oppMoveId: MoveId | null;
  readonly oppMoveReach: number;
  readonly oppMoveGuardBreak: boolean;
  readonly oppMoveUnblockable: boolean;
  readonly oppMoveGroundShockwave: boolean;
  readonly oppMoveIsUltimate: boolean;

  readonly incomingProjectile: IncomingProjectileInfo | null;
  /** 是否位於敵方危險區域內（hot_oil／oil_slick／arc_coil／steam_cloud／cryo_field）。 */
  readonly inEnemyDangerZone: boolean;
  readonly enemyDangerZoneKind: GroundZoneKind | null;
  /** 若身處敵方 arc_coil 內，距離下一次脈衝的剩餘幀數；否則為 null。 */
  readonly enemyArcCoilFramesToPulse: number | null;
  readonly escapeZoneDirX: number;
  readonly escapeZoneDirZ: number;

  readonly available: Readonly<Record<AttackActionState, boolean>>;
}

/** 敵方危險地面區域優先序（0 = 非危險區，如 smoke_screen）。 */
function dangerZonePriority(kind: GroundZoneKind): number {
  switch (kind) {
    case 'arc_coil':
      return 5;
    case 'hot_oil':
    case 'cryo_field':
      return 4;
    case 'steam_cloud':
      return 3;
    case 'oil_slick':
      return 2;
    case 'smoke_screen':
      return 0;
  }
}

/** 計算距離下一次 arc_coil 脈衝的幀數（對齊 src/core/zones.ts 之 isArcCoilPulseFrame）。 */
function framesUntilNextArcPulse(zone: DeepReadonly<GroundZoneState>): number {
  const elapsed = zone.totalFrames - zone.remainingFrames;
  if (elapsed < CORE_CONSTANTS.ARC_COIL_FIRST_PULSE) {
    return CORE_CONSTANTS.ARC_COIL_FIRST_PULSE - elapsed;
  }
  const mod = (elapsed - CORE_CONSTANTS.ARC_COIL_FIRST_PULSE) % CORE_CONSTANTS.ARC_COIL_PULSE_INTERVAL;
  return CORE_CONSTANTS.ARC_COIL_PULSE_INTERVAL - mod;
}

/**
 * 計算離開地面危險區的撤離單位向量；若直退會撞上競技場邊界，改取切線或內側中能最快遠離區心的方向。
 */
function computeSafeEscapeDir(
  sx: number,
  sz: number,
  zx: number,
  zz: number,
  fallbackX: number,
  fallbackZ: number,
): { x: number; z: number } {
  const raw = normalizeXZ(sx - zx, sz - zz, fallbackX, fallbackZ);
  const probe = 1.8;
  const softLimit = ARENA_GEOMETRY.combatRadius - 0.4;
  if (Math.hypot(sx + raw.x * probe, sz + raw.z * probe) <= softLimit) {
    return raw;
  }

  const inward = normalizeXZ(-sx, -sz, -raw.x, -raw.z);
  const candidates = [
    { x: -raw.z, z: raw.x },
    { x: raw.z, z: -raw.x },
    inward,
  ];
  let best = inward;
  let bestDistFromZone = -1;
  for (const c of candidates) {
    const nx = sx + c.x * probe;
    const nz = sz + c.z * probe;
    if (Math.hypot(nx, nz) > ARENA_GEOMETRY.combatRadius - 0.1) continue;
    const dZone = Math.hypot(nx - zx, nz - zz);
    if (dZone > bestDistFromZone) {
      bestDistFromZone = dZone;
      best = c;
    }
  }
  return best;
}

/**
 * 針對「無近戰判定窗、於起手結束發射直線投射物」的招式，回傳貼身即時威脅距離：
 * 若距離小於此值，投射物生成當幀就會重疊，須在起手期先防禦或閃避；超出此值則交由飛行中偵測處理。
 */
function pointBlankProjectileStartupReach(moveId: MoveId): number {
  switch (moveId) {
    case 'firefighter:ultimate':
    case 'barista:ultimate':
      return 3.0;
    case 'barista:skill_1':
      return 2.5;
    case 'firefighter:skill_1':
    case 'electrician:skill_2':
    case 'scientist:skill_2':
      return 2.2;
    default:
      return 0;
  }
}

export interface PerceptionBuffer {
  /** 寫入目前 tick 觀察，並回傳 reactionDelay 幀前的觀察快照。 */
  observe(state: DeepReadonly<MatchState>, selfSlot: PlayerSlot): AIObservation;
  reset(): void;
}

export function createPerceptionBuffer(reactionDelay: number): PerceptionBuffer {
  const capacity = Math.max(1, reactionDelay + 1);
  let ring: AIObservation[] = [];
  let head = 0;
  let lastKnownOppPos: { x: number; z: number } | null = null;
  let lastRound = -1;
  let prevOppMechanicActive = false;
  let trackedOppInstance = -1;
  let trackedEnhancedLumberjackSkill2 = false;

  const buildObservation = (state: DeepReadonly<MatchState>, selfSlot: PlayerSlot): AIObservation => {
    const oppSlot: PlayerSlot = selfSlot === 0 ? 1 : 0;
    const self = state.fighters[selfSlot];
    const opp = state.fighters[oppSlot];

    // 回合切換時清除遮蔽記憶與機制追蹤
    if (state.round !== lastRound) {
      lastRound = state.round;
      lastKnownOppPos = { x: opp.position.x, z: opp.position.z };
      prevOppMechanicActive = opp.mechanic.active;
      trackedOppInstance = opp.action.instanceId;
      trackedEnhancedLumberjackSkill2 = false;
    }

    // 伐木工滿慣性 skill_2 在起手當幀已將 mechanic.active 歸零，以前一幀快照偵測 6.0m 強化震波
    if (opp.action.instanceId !== trackedOppInstance) {
      trackedEnhancedLumberjackSkill2 =
        opp.action.moveId === 'lumberjack:skill_2' && prevOppMechanicActive;
      trackedOppInstance = opp.action.instanceId;
    }
    prevOppMechanicActive = opp.mechanic.active;

    // 蒸氣幕（steam_cloud）與濃煙區（smoke_screen）遮蔽鎖定記憶（對齊 movement.ts）
    const oppInSmoke = isFighterHiddenInOwnSmoke(opp);
    if (!oppInSmoke || !lastKnownOppPos) {
      lastKnownOppPos = { x: opp.position.x, z: opp.position.z };
    }

    const oppX = oppInSmoke ? lastKnownOppPos.x : opp.position.x;
    const oppZ = oppInSmoke ? lastKnownOppPos.z : opp.position.z;

    const dx = oppX - self.position.x;
    const dz = oppZ - self.position.z;
    const distance = Math.hypot(dx, dz);
    const toOpp = normalizeXZ(dx, dz, Math.sin(self.facingYaw), Math.cos(self.facingYaw));
    const yawToOpp = distance > 1e-6 ? yawFromDirection(dx, dz) : self.facingYaw;
    const relativeAngle = angleDiff(self.facingYaw, yawToOpp);

    // 解析對手當前招式資訊（含機制強化變體）
    const oppMoveId = opp.action.moveId;
    let oppMoveReach = 0;
    let oppMoveGuardBreak = false;
    let oppMoveUnblockable = false;
    let oppMoveGroundShockwave = false;
    let oppInCounterStance = false;
    const oppMoveIsUltimate = opp.action.state === 'ultimate';

    if (oppMoveId) {
      const baseFd = getMoveFrameData(oppMoveId);
      const variantFd = resolveMoveVariant(baseFd, opp);

      if (baseFd.windows.length > 0) {
        let meleeReach = Math.max(computeMoveMeleeReach(baseFd), computeMoveMeleeReach(variantFd));
        if (oppMoveId === 'lumberjack:skill_2' && trackedEnhancedLumberjackSkill2) {
          meleeReach = Math.max(meleeReach, CORE_CONSTANTS.LUMBERJACK_ENHANCED_SHOCKWAVE_RADIUS);
        }
        oppMoveReach = meleeReach + CORE_CONSTANTS.HURTBOX_RADIUS;
      } else {
        oppMoveReach = pointBlankProjectileStartupReach(oppMoveId);
      }

      for (const w of baseFd.windows) {
        if (w.guardBreak) oppMoveGuardBreak = true;
        if (w.unblockable) oppMoveUnblockable = true;
        if (
          (w.shape.kind === 'sphere' && w.shape.yMax !== undefined && w.shape.yMax <= 1.0) ||
          (w.shape.kind === 'arc' && w.shape.yMax <= 1.0)
        ) {
          oppMoveGroundShockwave = true;
        }
      }
      if (variantFd !== baseFd) {
        for (const w of variantFd.windows) {
          if (w.guardBreak) oppMoveGuardBreak = true;
          if (w.unblockable) oppMoveUnblockable = true;
        }
      }

      if (baseFd.counterStance) {
        const [cs, ce] = baseFd.counterStance;
        if (opp.action.frame >= cs && opp.action.frame <= ce) {
          oppInCounterStance = true;
        }
      }
    }

    // 偵測所有來襲投射物（含 flashbang 爆閃半徑／停滯爆閃、拋物線與多段直線投射物）
    let incomingProjectile: IncomingProjectileInfo | null = null;
    for (const p of opp.projectiles) {
      const pdx = self.position.x - p.position.x;
      const pdz = self.position.z - p.position.z;
      const pDist = Math.hypot(pdx, pdz);
      const threatRadius =
        p.kind === 'flashbang'
          ? Math.max(p.radius, CORE_CONSTANTS.FLASHBANG_BLAST_RADIUS)
          : p.radius;
      const immediateRadius = threatRadius + CORE_CONSTANTS.HURTBOX_RADIUS + 0.35;
      const speed = Math.hypot(p.velocity.x, p.velocity.z);

      if (speed <= 1e-4) {
        // 正在爆閃中的 flashbang（速度為 0、半徑放大為爆閃半徑）
        if (pDist > immediateRadius + 0.45) continue;
        const dir = normalizeXZ(pdx, pdz, -toOpp.x, -toOpp.z);
        if (!incomingProjectile || pDist < incomingProjectile.distance) {
          incomingProjectile = {
            id: p.id,
            kind: p.kind,
            distance: pDist,
            dirX: dir.x,
            dirZ: dir.z,
            etaFrames: 0,
            radius: threatRadius,
            hitsRemaining: p.hitsRemaining,
          };
        }
        continue;
      }

      const vDirX = p.velocity.x / speed;
      const vDirZ = p.velocity.z / speed;
      const maxTravelDist = speed * (p.remainingFrames / 60);
      if (pDist > maxTravelDist + threatRadius + CORE_CONSTANTS.HURTBOX_RADIUS + 0.8) continue;

      if (pDist > immediateRadius) {
        const towardDot = (pdx * vDirX + pdz * vDirZ) / Math.max(1e-6, pDist);
        if (towardDot < 0.35) continue;
        const perp = Math.abs(pdx * -vDirZ + pdz * vDirX);
        if (perp > threatRadius + CORE_CONSTANTS.HURTBOX_RADIUS + 0.8) continue;
      }

      const etaFrames = Math.max(0, Math.round((pDist / speed) * 60));
      if (!incomingProjectile || pDist < incomingProjectile.distance) {
        incomingProjectile = {
          id: p.id,
          kind: p.kind,
          distance: pDist,
          dirX: vDirX,
          dirZ: vDirZ,
          etaFrames,
          radius: threatRadius,
          hitsRemaining: p.hitsRemaining,
        };
      }
    }

    // 偵測所有敵方危險區域（hot_oil、oil_slick、arc_coil、steam_cloud、cryo_field）並計算撤離向量
    let inEnemyDangerZone = false;
    let enemyDangerZoneKind: GroundZoneKind | null = null;
    let enemyArcCoilFramesToPulse: number | null = null;
    let escapeZoneDirX = 0;
    let escapeZoneDirZ = 0;
    let bestPriority = 0;
    let bestZoneDist = Infinity;

    for (const z of opp.zones) {
      const priority = dangerZonePriority(z.kind);
      if (priority <= 0) continue;
      const zDist = horizontalDistance(self.position, z.position);
      if (zDist <= z.radius + 0.35) {
        if (priority > bestPriority || (priority === bestPriority && zDist < bestZoneDist)) {
          bestPriority = priority;
          bestZoneDist = zDist;
          inEnemyDangerZone = true;
          enemyDangerZoneKind = z.kind;
          enemyArcCoilFramesToPulse = z.kind === 'arc_coil' ? framesUntilNextArcPulse(z) : null;
          const esc = computeSafeEscapeDir(
            self.position.x,
            self.position.z,
            z.position.x,
            z.position.z,
            -toOpp.x,
            -toOpp.z,
          );
          escapeZoneDirX = esc.x;
          escapeZoneDirZ = esc.z;
        }
      }
    }

    let selfZoneNearOpp = false;
    for (const z of self.zones) {
      if (z.kind === 'smoke_screen') continue;
      if (Math.hypot(oppX - z.position.x, oppZ - z.position.z) <= z.radius + 1.5) {
        selfZoneNearOpp = true;
        break;
      }
    }

    const available = {} as Record<AttackActionState, boolean>;
    for (const slot of ATTACK_ACTION_STATES) {
      available[slot] = canStartMove(self, slot);
    }

    return {
      tick: state.tick,
      phase: state.phase,
      selfId: self.fighterId,
      oppId: opp.fighterId,
      selfX: self.position.x,
      selfZ: self.position.z,
      oppX,
      oppZ,
      distance,
      toOppX: toOpp.x,
      toOppZ: toOpp.z,
      relativeAngle,

      selfAction: self.action.state,
      selfActionPhase: self.action.phase,
      selfActionFrame: self.action.frame,
      selfActionInstance: self.action.instanceId,
      selfGrounded: self.grounded,
      selfHpRatio: self.maxHp > 0 ? self.hp / self.maxHp : 0,
      selfMeter: self.meter,
      selfGuard: self.guard,
      selfMechanicValue: self.mechanic.value,
      selfMechanicActive: self.mechanic.active,
      selfMechanicCooldown: self.mechanic.cooldownFrames,
      selfHasAdrenaline: self.statusEffects.some((s) => s.kind === 'adrenaline'),
      selfHasFortify: self.statusEffects.some((s) => s.kind === 'fortify'),
      selfHasHotOilZone: self.zones.some((z) => z.kind === 'hot_oil'),
      selfZoneNearOpp,

      oppAction: opp.action.state,
      oppActionPhase: opp.action.phase,
      oppActionFrame: opp.action.frame,
      oppActionInstance: opp.action.instanceId,
      oppGrounded: opp.grounded,
      oppHpRatio: opp.maxHp > 0 ? opp.hp / opp.maxHp : 0,
      oppMeter: opp.meter,
      oppGuard: opp.guard,
      oppHasSuperArmor: opp.statusEffects.some((s) => s.kind === 'super_armor'),
      oppInCounterStance,
      oppInSmoke,
      oppMoveId,
      oppMoveReach,
      oppMoveGuardBreak,
      oppMoveUnblockable,
      oppMoveGroundShockwave,
      oppMoveIsUltimate,

      incomingProjectile,
      inEnemyDangerZone,
      enemyDangerZoneKind,
      enemyArcCoilFramesToPulse,
      escapeZoneDirX,
      escapeZoneDirZ,
      available,
    };
  };

  return {
    observe(state: DeepReadonly<MatchState>, selfSlot: PlayerSlot): AIObservation {
      const obs = buildObservation(state, selfSlot);
      if (ring.length < capacity) {
        ring.push(obs);
        return ring[0] ?? obs;
      }
      // 環形緩衝：寫入 head 位置，該處覆寫前的舊值即最舊（讀取寫入後的下一個 head）
      ring[head] = obs;
      head = (head + 1) % capacity;
      return ring[head] ?? obs;
    },
    reset(): void {
      ring = [];
      head = 0;
      lastKnownOppPos = null;
      lastRound = -1;
      prevOppMechanicActive = false;
      trackedOppInstance = -1;
      trackedEnhancedLumberjackSkill2 = false;
    },
  };
}
