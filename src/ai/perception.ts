/**
 * AI 觀察與反應延遲環形緩衝（SPEC §9.1）。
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
  FighterState,
  MatchPhase,
  MatchState,
  MoveId,
  MovePhase,
  PlayerSlot,
  ProjectileKind,
} from '../types/combat';
import { canStartMove } from '../core/availability';
import { CORE_CONSTANTS } from '../core/constants';
import { computeMoveMeleeReach, getMoveFrameData } from '../core/frameData';
import { angleDiff, horizontalDistance, normalizeXZ } from '../core/math';

export interface IncomingProjectileInfo {
  readonly id: number;
  readonly kind: ProjectileKind;
  readonly distance: number;
  readonly dirX: number;
  readonly dirZ: number;
  readonly etaFrames: number;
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
  readonly selfHasHotOilZone: boolean;

  readonly oppAction: ActionState;
  readonly oppActionPhase: MovePhase;
  readonly oppActionFrame: number;
  readonly oppActionInstance: number;
  readonly oppGrounded: boolean;
  readonly oppHpRatio: number;
  readonly oppMeter: number;
  readonly oppGuard: number;
  readonly oppHasSuperArmor: boolean;
  readonly oppInSmoke: boolean;
  readonly oppMoveId: MoveId | null;
  readonly oppMoveReach: number;
  readonly oppMoveGuardBreak: boolean;
  readonly oppMoveUnblockable: boolean;
  readonly oppMoveGroundShockwave: boolean;
  readonly oppMoveIsUltimate: boolean;

  readonly incomingProjectile: IncomingProjectileInfo | null;
  readonly inEnemyHotOil: boolean;
  readonly escapeOilDirX: number;
  readonly escapeOilDirZ: number;

  readonly available: Readonly<Record<AttackActionState, boolean>>;
}

function isInsideOwnSmoke(fighter: DeepReadonly<FighterState>): boolean {
  for (const z of fighter.zones) {
    if (z.kind === 'smoke_screen' && horizontalDistance(fighter.position, z.position) <= z.radius) {
      return true;
    }
  }
  return false;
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

  const buildObservation = (state: DeepReadonly<MatchState>, selfSlot: PlayerSlot): AIObservation => {
    const oppSlot: PlayerSlot = selfSlot === 0 ? 1 : 0;
    const self = state.fighters[selfSlot];
    const opp = state.fighters[oppSlot];

    // 回合切換時清除濃煙記憶
    if (state.round !== lastRound) {
      lastRound = state.round;
      lastKnownOppPos = { x: opp.position.x, z: opp.position.z };
    }

    const oppInSmoke = isInsideOwnSmoke(opp);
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

    // 解析對手當前招式資訊
    const oppMoveId = opp.action.moveId;
    let oppMoveReach = 0;
    let oppMoveGuardBreak = false;
    let oppMoveUnblockable = false;
    let oppMoveGroundShockwave = false;
    const oppMoveIsUltimate = opp.action.state === 'ultimate';

    if (oppMoveId) {
      const fd = getMoveFrameData(oppMoveId);
      oppMoveReach = computeMoveMeleeReach(fd) + CORE_CONSTANTS.HURTBOX_RADIUS;
      for (const w of fd.windows) {
        if (w.guardBreak) oppMoveGuardBreak = true;
        if (w.unblockable) oppMoveUnblockable = true;
        if (
          (w.shape.kind === 'sphere' && w.shape.yMax !== undefined && w.shape.yMax <= 1.0) ||
          (w.shape.kind === 'arc' && w.shape.yMax <= 1.0)
        ) {
          oppMoveGroundShockwave = true;
        }
      }
    }

    // 偵測來襲投射物
    let incomingProjectile: IncomingProjectileInfo | null = null;
    for (const p of opp.projectiles) {
      const pdx = self.position.x - p.position.x;
      const pdz = self.position.z - p.position.z;
      const pDist = Math.hypot(pdx, pdz);
      const speed = Math.hypot(p.velocity.x, p.velocity.z);
      if (speed <= 1e-4) continue;
      const vDirX = p.velocity.x / speed;
      const vDirZ = p.velocity.z / speed;
      const towardDot = (pdx * vDirX + pdz * vDirZ) / Math.max(1e-6, pDist);
      if (towardDot < 0.35) continue;
      // 垂直偏離距離檢查
      const perp = Math.abs(pdx * -vDirZ + pdz * vDirX);
      if (perp > p.radius + CORE_CONSTANTS.HURTBOX_RADIUS + 0.8) continue;
      const etaFrames = Math.max(0, Math.round((pDist / speed) * 60));
      if (!incomingProjectile || pDist < incomingProjectile.distance) {
        incomingProjectile = {
          id: p.id,
          kind: p.kind,
          distance: pDist,
          dirX: vDirX,
          dirZ: vDirZ,
          etaFrames,
        };
      }
    }

    // 偵測敵方熱油區
    let inEnemyHotOil = false;
    let escapeOilDirX = 0;
    let escapeOilDirZ = 0;
    for (const z of opp.zones) {
      if (z.kind !== 'hot_oil') continue;
      const zDist = horizontalDistance(self.position, z.position);
      if (zDist <= z.radius + 0.35) {
        inEnemyHotOil = true;
        const esc = normalizeXZ(
          self.position.x - z.position.x,
          self.position.z - z.position.z,
          -toOpp.x,
          -toOpp.z,
        );
        escapeOilDirX = esc.x;
        escapeOilDirZ = esc.z;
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
      selfHasHotOilZone: self.zones.some((z) => z.kind === 'hot_oil'),

      oppAction: opp.action.state,
      oppActionPhase: opp.action.phase,
      oppActionFrame: opp.action.frame,
      oppActionInstance: opp.action.instanceId,
      oppGrounded: opp.grounded,
      oppHpRatio: opp.maxHp > 0 ? opp.hp / opp.maxHp : 0,
      oppMeter: opp.meter,
      oppGuard: opp.guard,
      oppHasSuperArmor: opp.statusEffects.some((s) => s.kind === 'super_armor'),
      oppInSmoke,
      oppMoveId,
      oppMoveReach,
      oppMoveGuardBreak,
      oppMoveUnblockable,
      oppMoveGroundShockwave,
      oppMoveIsUltimate,

      incomingProjectile,
      inEnemyHotOil,
      escapeOilDirX,
      escapeOilDirZ,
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
      // 環形緩衝：寫入 head 位置，該處覆寫前的舊值即最舊（或讀取寫入後的下一個 head）
      ring[head] = obs;
      head = (head + 1) % capacity;
      return ring[head] ?? obs;
    },
    reset(): void {
      ring = [];
      head = 0;
      lastKnownOppPos = null;
      lastRound = -1;
    },
  };
}
