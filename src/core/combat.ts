/**
 * 命中收集、防禦／破防／霸體／反擊／連段補正／頓幀與擊退結算（SPEC §2 步驟 6–8, §5.3, §6.3–§6.5）。
 */

import {
  forwardFromYaw,
  MAX_BATTLE_FIGHTERS,
  isAttackAction,
  yawFromDirection,
} from '../types/combat';
import type {
  ActionState,
  FighterSlot,
  MultiCombatEvent as CombatEvent,
  HitReaction,
  HitSource,
  ImpactStrength,
  MoveId,
  ProjectileKind,
  ProjectileState,
  StatusEffectKind,
  Vec3,
} from '../types/combat';
import {
  enterAction,
  isReactionAction,
  syncActionProgress,
} from './actions';
import { CORE_CONSTANTS, makeFeedback } from './constants';
import { isOpponent, type InternalFighter } from './fighter';
import {
  checkHitWindowGeometry,
  checkProjectileGeometry,
  getShapeWorldCenter,
  isDefenderUnhittable,
} from './hitDetection';
import { DEG_TO_RAD, angleDiff, cloneVec3, normalizeXZ } from './math';
import {
  absorbWithWorkerHelmet,
  addMeter,
  addSurgeonAed,
  applyMoveMechanicDelta,
  onChefMeleeHit,
  onExpansionArmorAbsorb,
  onExpansionGuardSuccess,
  onExpansionHitTaken,
  onExpansionMeleeContact,
} from './mechanics';
import { detonateFlashbang, endProjectile, spawnProjectile } from './projectiles';
import type { ProjectileIdAllocator } from './projectiles';
import type { ProjectileMeta } from './fighter';
import {
  applyStatusEffect,
  hasStatus,
  incomingDamageFactor,
  removeStatusEffect,
  syncSuperArmorStatus,
} from './status';
import { spawnGroundZone } from './zones';

interface PendingHit {
  attackerSlot: FighterSlot;
  defenderSlot: FighterSlot;
  source: HitSource;
  moveId: MoveId;
  isSkillOrUlt: boolean;
  isUltimate: boolean;
  rawDamage: number;
  guardDamage: number;
  hitstun: number;
  blockstun: number;
  reaction: HitReaction;
  strength: ImpactStrength;
  hitstopFrames: number;
  knockback: number;
  launchVy?: number;
  launchVh?: number;
  guardBreak: boolean;
  unblockable: boolean;
  lockTrigger: boolean;
  requiresLock: boolean;
  isFinalLockedHit: boolean;
  contactPoint: Vec3;
  threatOrigin: Vec3;
  hitDirection: Vec3;
  projectileId?: number;
  projectileKind?: ProjectileKind;
  projectileWeak?: boolean;
  projectileVelocity?: Vec3;
  /** 命中時守方速度直接設為此值（水柱／蒸氣／噴流帶著走）；未指定則依 knockback。 */
  pushVelocity?: Vec3;
  /** 被防時守方速度直接設為此值（防禦也推）；未指定則取半擊退。 */
  guardPushVelocity?: Vec3;
  appliesStatus?: {
    kind: StatusEffectKind;
    durationFrames: number;
    magnitude: number;
  };
}

interface DefenderPreSnapshot {
  actionState: ActionState;
  inStartup: boolean;
  inReaction: boolean;
  inCounterStance: boolean;
  grounded: boolean;
  facingYaw: number;
  position: Readonly<Vec3>;
  verticalVelocity: number;
  superArmor: boolean;
}

function takePreSnapshot(internal: InternalFighter): DefenderPreSnapshot {
  const f = internal.state;
  const counterRange = internal.activeMoveData?.counterStance;
  const frame = f.action.frame;
  const inCounterStance =
    counterRange !== undefined && frame >= counterRange[0] && frame <= counterRange[1];

  return {
    actionState: f.action.state,
    inStartup: isAttackAction(f.action.state) && f.action.phase === 'startup',
    inReaction: isReactionAction(f.action.state),
    inCounterStance,
    grounded: f.grounded,
    facingYaw: f.facingYaw,
    position: cloneVec3(f.position),
    verticalVelocity: f.velocity.y,
    superArmor: hasStatus(f, 'super_armor'),
  };
}

/** 步驟 6a：處理本 tick 到達 spawn 幀的投射物／地面區域／自我狀態。 */
export function processMoveSpawns(
  internal: InternalFighter,
  allocator: ProjectileIdAllocator,
  tick: number,
  events: CombatEvent[],
): void {
  if (internal.inHitstopThisTick) return;
  const move = internal.activeMoveData;
  if (!move?.spawns || !isAttackAction(internal.state.action.state)) return;

  const f = internal.state;
  const frame = f.action.frame;

  for (let i = 0; i < move.spawns.length; i++) {
    const sp = move.spawns[i];
    if (!sp || sp.frame !== frame || internal.executedSpawns.has(i)) continue;
    internal.executedSpawns.add(i);

    if (sp.projectile) {
      spawnProjectile(internal, sp.projectile, move.moveId, allocator, tick, events);
    }
    if (sp.zone) {
      const pos = cloneVec3(f.position);
      if (sp.zoneForward !== undefined) {
        const fwd = forwardFromYaw(f.facingYaw);
        pos.x += fwd.x * sp.zoneForward;
        pos.z += fwd.z * sp.zoneForward;
      }
      const opts: { radius?: number; durationFrames?: number } = {};
      if (sp.zoneRadius !== undefined) opts.radius = sp.zoneRadius;
      if (sp.zoneDurationFrames !== undefined) opts.durationFrames = sp.zoneDurationFrames;
      spawnGroundZone(internal, sp.zone, pos, allocator, tick, events, opts);
    }
    if (sp.status === 'adrenaline') {
      applyStatusEffect(
        f,
        'adrenaline',
        sp.statusFrames ?? CORE_CONSTANTS.SURGEON_ADRENALINE_FRAMES,
        sp.statusMagnitude ?? CORE_CONSTANTS.SURGEON_ADRENALINE_MAGNITUDE,
        f.slot,
        tick,
        events,
      );
    }
    if (sp.mechanicDelta !== undefined) {
      applyMoveMechanicDelta(internal, sp.mechanicDelta, tick, events);
    }
    if (sp.counterBuffAfterEnd !== undefined) {
      // 「招式結束後 N 幀內」：剩餘招式幀 + N（沿用 smoke_screen 反擊旗標）
      internal.smokeCounterFrames = Math.max(
        internal.smokeCounterFrames,
        sp.counterBuffAfterEnd + Math.max(0, move.totalFrames - frame),
      );
    }
  }
}

function isSkillOrUltimateMove(moveId: MoveId): boolean {
  return (
    moveId.endsWith(':skill_1') ||
    moveId.endsWith(':skill_2') ||
    moveId.endsWith(':skill_3') ||
    moveId.endsWith(':ultimate')
  );
}

function isUltimateMove(moveId: MoveId): boolean {
  return moveId.endsWith(':ultimate');
}

function defaultHitstop(strength: ImpactStrength, isSkill: boolean, isUlt: boolean): number {
  if (isUlt) return CORE_CONSTANTS.HITSTOP_ULTIMATE_HIT;
  if (isSkill) return CORE_CONSTANTS.HITSTOP_SKILL;
  return strength === 'heavy' ? CORE_CONSTANTS.HITSTOP_HEAVY : CORE_CONSTANTS.HITSTOP_LIGHT;
}

function collectMeleeHits(
  attacker: InternalFighter,
  defender: InternalFighter,
  defSnap: DefenderPreSnapshot,
  tick: number,
  events: CombatEvent[],
  out: PendingHit[],
  duel: boolean,
): void {
  if (attacker.inHitstopThisTick || attacker.state.eliminated) return;
  const att = attacker.state;
  const def = defender.state;
  const move = attacker.activeMoveData;
  if (!move || !isAttackAction(att.action.state)) return;

  const frame = att.action.frame;
  const isSkillOrUlt = isSkillOrUltimateMove(move.moveId);
  const isUlt = isUltimateMove(move.moveId);

  // 找出最後一個 requiresLock 視窗的索引，供解除必殺鎖定使用
  let lastLockedWindowIdx = -1;
  for (let i = 0; i < move.windows.length; i++) {
    if (move.windows[i]?.requiresLock) lastLockedWindowIdx = i;
  }

  for (let wi = 0; wi < move.windows.length; wi++) {
    const w = move.windows[wi];
    if (!w) continue;
    if ((w.requiresHeatEnhanced || w.requiresEnhanced) && !attacker.enhancedMove) continue;
    if (frame < w.start || frame > w.end) continue;

    if (w.requiresLock) {
      if (attacker.ultimateLockedTarget !== def.slot) continue;
    }

    if (!attacker.activeEmittedWindows.has(wi)) {
      attacker.activeEmittedWindows.add(wi);
      events.push({
        type: 'attack_active',
        tick,
        slot: att.slot,
        moveId: move.moveId,
        position: getShapeWorldCenter(att, w.shape),
      });
    }

    const maxHits = duel ? w.maxHits ?? 1 : 1;
    const interval = w.hitInterval ?? 1;
    const recordKey = wi * MAX_BATTLE_FIGHTERS + def.slot;
    const rec = attacker.hitRecords.get(recordKey);
    if (rec && (rec.count >= maxHits || frame - rec.lastActionFrame < interval)) {
      continue;
    }

    if (w.hitsAirborneOnly && def.grounded) continue;

    let hit = false;
    let contactPoint: Vec3;

    if (w.requiresLock) {
      hit = true;
      contactPoint = {
        x: (att.position.x + def.position.x) * 0.5,
        y: def.position.y + 1.0,
        z: (att.position.z + def.position.z) * 0.5,
      };
    } else {
      // 若守方處於反制架式（counterStance），忽略無敵檢查並正常判定幾何相交
      if (!defSnap.inCounterStance && isDefenderUnhittable(defender)) continue;
      const geom = checkHitWindowGeometry(att, def, w);
      hit = geom.hit;
      contactPoint = geom.contactPoint;
    }

    if (!hit) continue;

    attacker.hitRecords.set(recordKey, {
      count: (rec?.count ?? 0) + 1,
      lastActionFrame: frame,
    });

    const fwd = forwardFromYaw(att.facingYaw);
    const dirXZ = normalizeXZ(
      def.position.x - att.position.x,
      def.position.z - att.position.z,
      fwd.x,
      fwd.z,
    );

    // 拳擊手連擊節奏滿值：輕攻擊擊中硬直 +4（docs/expansion-12-spec.md §3）
    const rhythmBonus =
      att.fighterId === 'boxer' &&
      att.mechanic.active &&
      (att.action.state === 'light_1' || att.action.state === 'light_2' || att.action.state === 'light_3')
        ? CORE_CONSTANTS.BOXER_RHYTHM_LIGHT_HITSTUN_BONUS
        : 0;

    out.push({
      attackerSlot: att.slot,
      defenderSlot: def.slot,
      source: 'melee',
      moveId: move.moveId,
      isSkillOrUlt,
      isUltimate: isUlt,
      rawDamage: w.damage,
      guardDamage: w.guardDamage,
      hitstun: w.hitstun + rhythmBonus,
      blockstun: w.blockstun,
      reaction: w.reaction,
      strength: w.strength,
      hitstopFrames: w.hitstopFrames ?? defaultHitstop(w.strength, isSkillOrUlt && !isUlt, isUlt),
      knockback: w.knockback,
      launchVy: w.launchVy,
      guardBreak: w.guardBreak === true,
      unblockable: w.unblockable === true,
      lockTrigger: w.lockTrigger === true && (duel || att.targetSlot === def.slot),
      requiresLock: w.requiresLock === true,
      isFinalLockedHit: w.requiresLock === true && wi === lastLockedWindowIdx,
      contactPoint,
      threatOrigin: cloneVec3(att.position),
      hitDirection: { x: dirXZ.x, y: 0, z: dirXZ.z },
      appliesStatus: w.appliesStatus,
    });
  }
}

type ProjectileHitParams = Pick<
  PendingHit,
  | 'isUltimate'
  | 'rawDamage'
  | 'guardDamage'
  | 'hitstun'
  | 'blockstun'
  | 'reaction'
  | 'strength'
  | 'hitstopFrames'
  | 'knockback'
  | 'launchVy'
  | 'launchVh'
  | 'appliesStatus'
  | 'pushVelocity'
  | 'guardPushVelocity'
>;

function scaleVec(v: Vec3, k: number): Vec3 {
  return { x: v.x * k, y: 0, z: v.z * k };
}

/** 投射物每段命中參數（SPEC §6.5、docs/expansion-12-spec.md §4.3）。 */
function projectileHitParams(proj: ProjectileState<FighterSlot>, meta: ProjectileMeta, dir: Vec3): ProjectileHitParams {
  const isFinalHit = proj.hitsRemaining === 1;
  switch (proj.kind) {
    case 'oil_splash':
      return {
        isUltimate: false,
        rawDamage: 40,
        guardDamage: 10,
        hitstun: 18,
        blockstun: 12,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: CORE_CONSTANTS.HITSTOP_LIGHT,
        knockback: 2.5,
      };
    case 'water_jet': {
      const push = scaleVec(proj.velocity, meta.weak ? 0.5 : 1.0);
      return {
        isUltimate: false,
        rawDamage: 12,
        guardDamage: 6,
        hitstun: 10,
        blockstun: 8,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: CORE_CONSTANTS.HITSTOP_MULTI_PROJECTILE,
        knockback: meta.weak ? 6 : 12,
        pushVelocity: push,
        guardPushVelocity: push,
      };
    }
    case 'water_dragon': {
      const dmgMult = meta.weak ? 0.6 : 1.0;
      return {
        isUltimate: true,
        rawDamage: Math.round((isFinalHit ? 100 : 40) * dmgMult),
        guardDamage: 12,
        hitstun: 16,
        blockstun: 10,
        reaction: isFinalHit ? 'launch' : 'hit_heavy',
        strength: 'ultimate',
        hitstopFrames: isFinalHit ? CORE_CONSTANTS.HITSTOP_ULTIMATE_FINAL : CORE_CONSTANTS.HITSTOP_MULTI_PROJECTILE,
        knockback: isFinalHit ? 14 : 15,
        launchVy: isFinalHit ? 5 : undefined,
        launchVh: isFinalHit ? 14 : undefined,
        pushVelocity: scaleVec(proj.velocity, 1),
        guardPushVelocity: scaleVec(proj.velocity, 0.7),
      };
    }
    case 'flashbang':
      // 爆閃：未防禦 30 + hit_light + paralysis 40；被防削血 10%、bs 12、無麻痺
      return {
        isUltimate: false,
        rawDamage: 30,
        guardDamage: 8,
        hitstun: CORE_CONSTANTS.FLASHBANG_PARALYSIS_FRAMES,
        blockstun: 12,
        reaction: 'hit_light',
        strength: 'heavy',
        hitstopFrames: CORE_CONSTANTS.HITSTOP_SINGLE_PROJECTILE,
        knockback: 1.5,
        appliesStatus: { kind: 'paralysis', durationFrames: CORE_CONSTANTS.FLASHBANG_PARALYSIS_FRAMES, magnitude: 1 },
      };
    case 'arc_bolt':
      // 55 + hit_heavy（kb 3）+ paralysis 30（弱化時無麻痺）；被防 gd 15、bs 14
      return {
        isUltimate: false,
        rawDamage: 55,
        guardDamage: 15,
        hitstun: meta.weak ? 20 : CORE_CONSTANTS.ARC_BOLT_PARALYSIS_FRAMES,
        blockstun: 14,
        reaction: 'hit_heavy',
        strength: 'heavy',
        hitstopFrames: CORE_CONSTANTS.HITSTOP_SINGLE_PROJECTILE,
        knockback: 3,
        appliesStatus: meta.weak
          ? undefined
          : { kind: 'paralysis', durationFrames: CORE_CONSTANTS.ARC_BOLT_PARALYSIS_FRAMES, magnitude: 1 },
      };
    case 'steam_blast': {
      if (meta.moveId === 'barista:ultimate') {
        const mult = meta.weak ? CORE_CONSTANTS.STEAM_BLAST_ULT_WEAK_DAMAGE : 1;
        return {
          isUltimate: true,
          rawDamage: Math.round((isFinalHit ? 125 : 35) * mult),
          guardDamage: 12,
          hitstun: 16,
          blockstun: 10,
          reaction: isFinalHit ? 'launch' : 'hit_heavy',
          strength: 'ultimate',
          hitstopFrames: isFinalHit ? CORE_CONSTANTS.HITSTOP_ULTIMATE_FINAL : CORE_CONSTANTS.HITSTOP_MULTI_PROJECTILE,
          knockback: isFinalHit ? 14 : 16,
          launchVy: isFinalHit ? 5 : undefined,
          launchVh: isFinalHit ? 14 : undefined,
          pushVelocity: scaleVec(proj.velocity, 1),
          guardPushVelocity: scaleVec(proj.velocity, 0.7),
        };
      }
      // skill_1：每段 14，接觸時守方速度 = 6 m/s 沿投射方向（防禦也推）
      const push = scaleVec(dir, CORE_CONSTANTS.STEAM_BLAST_PUSH_SPEED);
      return {
        isUltimate: false,
        rawDamage: 14,
        guardDamage: 6,
        hitstun: 14,
        blockstun: 10,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: CORE_CONSTANTS.HITSTOP_MULTI_PROJECTILE,
        knockback: CORE_CONSTANTS.STEAM_BLAST_PUSH_SPEED,
        pushVelocity: push,
        guardPushVelocity: push,
      };
    }
    case 'cryo_flask':
      return {
        isUltimate: false,
        rawDamage: 35,
        guardDamage: 8,
        hitstun: 18,
        blockstun: 12,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: CORE_CONSTANTS.HITSTOP_SINGLE_PROJECTILE,
        knockback: 2,
      };
    case 'cryo_beam': {
      // 每段 12 + chill_slow（60、0.25；被防無緩速）；接觸後噴流減速壓住守方
      const press = scaleVec(dir, CORE_CONSTANTS.CRYO_BEAM_PRESS_SPEED);
      return {
        isUltimate: false,
        rawDamage: 12,
        guardDamage: 5,
        hitstun: 12,
        blockstun: 8,
        reaction: 'hit_light',
        strength: 'light',
        hitstopFrames: CORE_CONSTANTS.HITSTOP_MULTI_PROJECTILE,
        knockback: CORE_CONSTANTS.CRYO_BEAM_PRESS_SPEED,
        appliesStatus: {
          kind: 'chill_slow',
          durationFrames: CORE_CONSTANTS.CRYO_BEAM_CHILL_FRAMES,
          magnitude: CORE_CONSTANTS.CRYO_BEAM_CHILL_MAGNITUDE,
        },
        pushVelocity: press,
        guardPushVelocity: press,
      };
    }
  }
}

function projectileContact(
  proj: ProjectileState<FighterSlot>,
  defender: InternalFighter,
  snapshot: DefenderPreSnapshot,
): Vec3 | undefined {
  // A projectile can advance past a fighter in hitstop, but cannot hit that fighter again yet.
  if (defender.inHitstopThisTick) return;
  if (!snapshot.inCounterStance && isDefenderUnhittable(defender)) return;
  const geom = checkProjectileGeometry(proj, defender.state);
  return geom.hit ? geom.contactPoint : undefined;
}

function makeProjectileHit(
  attacker: InternalFighter,
  defender: InternalFighter,
  proj: ProjectileState<FighterSlot>,
  meta: ProjectileMeta,
  contactPoint: Vec3,
): PendingHit {
  const att = attacker.state;
  const def = defender.state;
  const fwd = forwardFromYaw(att.facingYaw);
  const dirXZ = normalizeXZ(proj.velocity.x, proj.velocity.z, fwd.x, fwd.z);
  const dir: Vec3 = { x: dirXZ.x, y: 0, z: dirXZ.z };
  // 爆閃中的 flashbang 已停住：方向改為爆心 → 守方
  const hitDir =
    proj.kind === 'flashbang' && meta.detonating
      ? (() => {
          const d = normalizeXZ(def.position.x - proj.position.x, def.position.z - proj.position.z, dir.x, dir.z);
          return { x: d.x, y: 0, z: d.z };
        })()
      : dir;
  const params = projectileHitParams(proj, meta, hitDir);

  return {
    attackerSlot: att.slot,
    defenderSlot: def.slot,
    source: 'projectile',
    moveId: meta.moveId,
    isSkillOrUlt: true,
    guardBreak: false,
    unblockable: false,
    lockTrigger: false,
    requiresLock: false,
    isFinalLockedHit: false,
    contactPoint,
    threatOrigin: cloneVec3(proj.position),
    hitDirection: hitDir,
    projectileId: proj.id,
    projectileKind: proj.kind,
    projectileWeak: meta.weak,
    projectileVelocity: cloneVec3(proj.velocity),
    ...params,
  };
}

function collectProjectileHits(
  attacker: InternalFighter,
  fighters: readonly InternalFighter[],
  snapshots: readonly DefenderPreSnapshot[],
  out: PendingHit[],
): void {
  if (!attacker.state.projectiles.length) return;

  const opponents = fighters.filter((defender) => isOpponent(attacker, defender));
  for (const proj of attacker.state.projectiles) {
    const meta = attacker.projectileMeta.get(proj.id);
    if (!meta || proj.hitsRemaining <= 0 || meta.hitCooldown > 0) continue;

    if (fighters.length > 2 && proj.kind === 'flashbang' && !meta.detonating &&
      opponents.some((defender) => projectileContact(proj, defender, snapshots[defender.state.slot]!))) {
      detonateFlashbang(proj, meta, 'hit');
    }

    // One pass per projectile segment gives each defender at most one contact.
    const single = proj.kind === 'oil_splash' || proj.kind === 'arc_bolt' || proj.kind === 'cryo_flask';
    let nearest: PendingHit | undefined;
    let distance = Infinity;
    for (const defender of opponents) {
      const contactPoint = projectileContact(proj, defender, snapshots[defender.state.slot]!);
      if (!contactPoint) continue;
      if (!single) {
        out.push(makeProjectileHit(attacker, defender, proj, meta, contactPoint));
      } else {
        const pos = defender.state.position;
        const next = Math.hypot(pos.x - proj.position.x, pos.z - proj.position.z);
        if (next < distance) {
          nearest = makeProjectileHit(attacker, defender, proj, meta, contactPoint);
          distance = next;
        }
      }
    }
    if (nearest) out.push(nearest);
  }
}

function applyHitstop(
  attacker: InternalFighter,
  defender: InternalFighter,
  frames: number,
  source: HitSource,
): void {
  if (frames <= 0) return;
  const defH = defender.state.hitstop;
  if (frames >= defH.remainingFrames) {
    defH.remainingFrames = frames;
    defH.totalFrames = frames;
    defH.isDefender = true;
  }
  if (source === 'melee') {
    const attH = attacker.state.hitstop;
    if (frames >= attH.remainingFrames) {
      attH.remainingFrames = frames;
      attH.totalFrames = frames;
      attH.isDefender = false;
    }
  }
}

function consumeProjectileHit(
  attacker: InternalFighter,
  projectileId: number | undefined,
  reason: 'hit' | 'guarded',
  allocator: ProjectileIdAllocator,
  tick: number,
  events: CombatEvent[],
): void {
  if (projectileId === undefined) return;
  const proj = attacker.state.projectiles.find((p) => p.id === projectileId);
  const meta = attacker.projectileMeta.get(projectileId);
  if (!proj || !meta) return;

  proj.hitsRemaining -= 1;
  meta.hitsDealt += 1;
  meta.hitCooldown = meta.hitInterval;

  // 急凍噴流接觸後減速壓住守方，並保證剩餘段數能在壽命內打完（核心調校，docs/expansion-12-spec.md §4.3）
  if (proj.kind === 'cryo_beam' && proj.hitsRemaining > 0) {
    const speed = Math.hypot(proj.velocity.x, proj.velocity.z);
    if (speed > 1e-6) {
      const k = CORE_CONSTANTS.CRYO_BEAM_PRESS_SPEED / speed;
      proj.velocity.x *= k;
      proj.velocity.z *= k;
    }
    meta.pressing = true;
    proj.remainingFrames = Math.max(proj.remainingFrames, proj.hitsRemaining * meta.hitInterval + 1);
  }

  if (proj.hitsRemaining <= 0) {
    endProjectile(attacker, proj.id, reason, allocator, tick, events);
  }
}

const REACTION_RANK: Readonly<Record<HitReaction, number>> = {
  hit_light: 1,
  hit_heavy: 2,
  knockdown: 3,
  launch: 4,
};

function applyDamage(defender: InternalFighter, amount: number, by: FighterSlot): void {
  if (amount > 0 && defender.state.hp > 0) defender.lastDamagedBy = by;
  defender.state.hp = Math.max(0, defender.state.hp - amount);
}

/** 步驟 7–8：先收集本 tick 全部命中，再依攻守欄位統一結算。 */
export function resolveCombatHits(
  fighters: readonly InternalFighter[],
  allocator: ProjectileIdAllocator,
  tick: number,
  events: CombatEvent[],
): boolean {
  const snaps = fighters.map(takePreSnapshot);
  const pending: PendingHit[] = [];
  const duel = fighters.length === 2;

  for (const attacker of fighters) {
    for (const defender of fighters) {
      if (!isOpponent(attacker, defender)) continue;
      collectMeleeHits(attacker, defender, snaps[defender.state.slot]!, tick, events, pending, duel);
    }
    collectProjectileHits(attacker, fighters, snaps, pending);
  }
  if (!duel) {
    pending.sort((a, b) => a.attackerSlot - b.attackerSlot || a.defenderSlot - b.defenderSlot);
  }
  const usedProjectiles = new Set<number>();
  const reactions: number[] = [];
  const sameTickLocks: (InternalFighter | undefined)[] = [];
  let groundedByLock = false;
  const consume = (attacker: InternalFighter, id: number | undefined, reason: 'hit' | 'guarded'): void => {
    if (id === undefined || usedProjectiles.has(id)) return;
    usedProjectiles.add(id);
    consumeProjectileHit(attacker, id, reason, allocator, tick, events);
  };

  for (const h of pending) {
    const attacker = fighters[h.attackerSlot]!;
    const defender = fighters[h.defenderSlot]!;
    const defSnap = snaps[h.defenderSlot]!;
    const att = attacker.state;
    const def = defender.state;
    if (!duel && defender.juggleInvulnerable && !h.requiresLock) continue;

    // 1. 反制架式（SPEC §5.2 外科醫師必殺；docs/expansion-12-spec.md §2.3 警員防線反制、咖啡師旋風打發）
    if (defSnap.inCounterStance && !h.requiresLock) {
      defender.counterTriggered = true;
      const stanceMove = defender.activeMoveData;
      if (stanceMove?.counterJumpTo !== undefined && def.action.frame < stanceMove.counterJumpTo) {
        // 吸收成功：不受傷，立即跳到反擊幀；下一次近戰命中算反擊（×1.2 + counter）
        def.action.frame = stanceMove.counterJumpTo;
        defender.counterArmed = true;
        syncActionProgress(defender);
        syncSuperArmorStatus(defender, tick, events);
        if (def.fighterId === 'police') {
          applyStatusEffect(
            def,
            'fortify',
            CORE_CONSTANTS.POLICE_FORTIFY_FRAMES,
            CORE_CONSTANTS.POLICE_FORTIFY_MAGNITUDE,
            def.slot,
            tick,
            events,
          );
        }
      }
      consume(attacker, h.projectileId, 'hit');
      continue;
    }

    const feedback = makeFeedback(h.strength, h.hitstopFrames);

    // 2. 防禦判定（SPEC §6.3；同幀只依結算前快照 defSnap 判斷，維持同幀對稱性）
    const isUnblockable = h.unblockable || (h.lockTrigger && attacker.counterTriggered);
    let guarded = false;
    if (defSnap.actionState === 'guard' && !isUnblockable && !h.requiresLock) {
      const position = duel ? def.position : defSnap.position;
      let dx = h.threatOrigin.x - position.x;
      let dz = h.threatOrigin.z - position.z;
      if (Math.hypot(dx, dz) <= 1e-6) {
        dx = -h.hitDirection.x;
        dz = -h.hitDirection.z;
      }
      const threatYaw = yawFromDirection(dx, dz);
      const diff = Math.abs(angleDiff(defSnap.facingYaw, threatYaw));
      if (diff <= CORE_CONSTANTS.GUARD_ARC_DEG * DEG_TO_RAD + 1e-9) {
        guarded = true;
      }
    }

    if (guarded) {
      const stillGuarding = def.action.state === 'guard';
      if (h.source === 'melee') attacker.hasConnected = true;

      const fortify = incomingDamageFactor(def);
      const chipDamage = h.isSkillOrUlt ? Math.round(h.rawDamage * CORE_CONSTANTS.CHIP_RATIO * fortify) : 0;
      // 削防修正：技師扭力超載近戰 ×1.5、警員防線韌性滿值受到 ×0.5、fortify ×(1 − m)
      let guardDamage = h.guardDamage;
      if (h.source === 'melee' && att.fighterId === 'mechanic' && att.mechanic.active) {
        guardDamage *= CORE_CONSTANTS.MECHANIC_OVERDRIVE_GUARD_DAMAGE_MULT;
      }
      if (def.fighterId === 'police' && def.mechanic.active) {
        guardDamage *= CORE_CONSTANTS.POLICE_RIOT_GUARD_DAMAGE_TAKEN_RATIO;
      }
      guardDamage = Math.round(guardDamage * fortify);
      applyDamage(defender, chipDamage, att.slot);
      def.guard = Math.max(0, def.guard - guardDamage);
      defender.framesSinceGuardDamage = 0;
      if (stillGuarding) {
        def.stunFrames = Math.max(def.stunFrames, h.blockstun);
      }

      // 防禦推擠（水柱／水龍／蒸氣／噴流帶著走，其他取半擊退）
      if (stillGuarding) {
        if (h.guardPushVelocity) {
          def.velocity.x = h.guardPushVelocity.x;
          def.velocity.z = h.guardPushVelocity.z;
        } else {
          def.velocity.x = h.hitDirection.x * h.knockback * 0.5;
          def.velocity.z = h.hitDirection.z * h.knockback * 0.5;
        }
      }

      addMeter(defender, CORE_CONSTANTS.METER_ON_GUARD_DEFENDER, tick, events);
      addMeter(attacker, CORE_CONSTANTS.METER_ON_GUARD_ATTACKER, tick, events);
      if (def.fighterId === 'surgeon') {
        addSurgeonAed(defender, CORE_CONSTANTS.SURGEON_AED_GUARD_GAIN, tick, events);
      }
      onExpansionGuardSuccess(defender, tick, events);
      if (h.source === 'melee') {
        onExpansionMeleeContact(attacker, h.moveId, 'guarded', tick, events);
      }

      applyHitstop(attacker, defender, h.hitstopFrames, h.source);

      events.push({
        type: 'guard',
        tick,
        attacker: att.slot,
        defender: def.slot,
        moveId: h.moveId,
        position: cloneVec3(h.contactPoint),
        guardDamage,
        chipDamage,
        feedback,
      });

      // 僅在守方即時仍處於 guard 時觸發 guard_break，避免同幀後續防禦命中改動 action 或重複發 guard_break
      if (stillGuarding && (def.guard <= 0 || h.guardBreak)) {
        def.guard = 0;
        enterAction(defender, 'guard_break', null, CORE_CONSTANTS.GUARD_BREAK_FRAMES);
        def.stunFrames = CORE_CONSTANTS.GUARD_BREAK_FRAMES;
        syncSuperArmorStatus(defender, tick, events);
        events.push({
          type: 'guard_break',
          tick,
          slot: def.slot,
          position: cloneVec3(h.contactPoint),
          feedback: makeFeedback('heavy', CORE_CONSTANTS.HITSTOP_HEAVY),
        });
      }

      // 必殺鎖定段被防禦 → 跳至 whiffJumpTo 收招
      if (h.lockTrigger && attacker.activeMoveData?.whiffJumpTo !== undefined) {
        att.action.frame = attacker.activeMoveData.whiffJumpTo;
        syncActionProgress(attacker);
      }

      consume(attacker, h.projectileId, 'guarded');
      continue;
    }

    // 3. 霸體吸收判定（必殺技可擊破霸體，SPEC §5.3 & §6.3）
    if (!h.isUltimate && (duel ? hasStatus(def, 'super_armor') : defSnap.superArmor)) {
      // 安全帽耐久只作用於建築工人；其他職業霸體不消耗機制（absorbWithWorkerHelmet 內判斷）
      const survived = absorbWithWorkerHelmet(defender, h.rawDamage, tick, events);
      if (survived) {
        if (h.source === 'melee') attacker.hasConnected = true;

        const armorMove = defender.activeMoveData;
        const ratio = armorMove?.armorDamageRatio ?? CORE_CONSTANTS.DEFAULT_ARMOR_DAMAGE_RATIO;
        const dmg = Math.round(h.rawDamage * ratio * incomingDamageFactor(def));
        applyDamage(defender, dmg, att.slot);

        addMeter(attacker, dmg * CORE_CONSTANTS.METER_ON_HIT, tick, events);
        addMeter(defender, dmg * CORE_CONSTANTS.METER_ON_TAKEN, tick, events);
        if (att.fighterId === 'chef' && h.source === 'melee') {
          onChefMeleeHit(attacker, tick, events);
        }
        if (h.source === 'melee') {
          onExpansionMeleeContact(attacker, h.moveId, 'absorbed', tick, events);
        }
        onExpansionArmorAbsorb(defender, tick, events);

        applyHitstop(attacker, defender, h.hitstopFrames, h.source);

        events.push({
          type: 'super_armor_absorb',
          tick,
          slot: def.slot,
          position: cloneVec3(h.contactPoint),
          damage: dmg,
        });

        // 霸體架式吸收攻擊 → 立即跳到反擊幀（建築工人安全帽硬抗第 72 幀、伐木工護林硬架第 44 幀；SPEC §5.2 & §11）
        const armorJumpTo = armorMove?.armorCounterJumpTo;
        if (armorJumpTo !== undefined && def.action.frame < armorJumpTo) {
          def.action.frame = armorJumpTo;
          defender.counterArmed = true;
          syncActionProgress(defender);
          syncSuperArmorStatus(defender, tick, events);
        }

        consume(attacker, h.projectileId, 'hit');
        continue;
      }
      // 耐久歸零：霸體已失效，該擊照常結算
    }

    // 4. 一般命中結算
    const isSmokeCounter = attacker.smokeCounterFrames > 0;
    // 架式吸收後的反擊（安全帽硬抗頭槌、護林硬架反揮、防線反制盾擊、旋風打發迴旋擊）
    const isStanceCounter =
      attacker.counterArmed && h.source === 'melee' && h.moveId === att.action.moveId;
    const isSurgeonUltCounter = h.lockTrigger && attacker.counterTriggered;
    const counter = defSnap.inStartup || isSmokeCounter || isStanceCounter || isSurgeonUltCounter;

    if (isSmokeCounter) attacker.smokeCounterFrames = 0;
    if (isStanceCounter) attacker.counterArmed = false;

    const continuesCombo = defSnap.inReaction || isReactionAction(def.action.state);
    if (continuesCombo && (duel || attacker.comboTarget === def.slot)) {
      att.combo.hits += 1;
    } else {
      att.combo.hits = 1;
      att.combo.damage = 0;
    }

    attacker.comboTarget = def.slot;
    const n = att.combo.hits;
    const counterMult = !counter
      ? 1
      : h.moveId === 'surgeon:skill_1'
        ? CORE_CONSTANTS.SURGEON_SKILL1_COUNTER_DAMAGE
        : CORE_CONSTANTS.COUNTER_DAMAGE;
    const minScale = h.isUltimate
      ? CORE_CONSTANTS.COMBO_SCALING_ULTIMATE_MIN
      : CORE_CONSTANTS.COMBO_SCALING_MIN;
    const comboScale = n <= 2 ? 1 : Math.max(minScale, 1 - CORE_CONSTANTS.COMBO_SCALING_STEP * (n - 2));

    const finalDamage = Math.round(h.rawDamage * counterMult * comboScale * incomingDamageFactor(def));
    applyDamage(defender, finalDamage, att.slot);
    att.combo.damage += finalDamage;

    if (h.source === 'melee') {
      attacker.hasConnected = true;
      attacker.hasHit = true;
    }

    // 氣量（必殺技命中不回氣）
    if (!h.isUltimate && !att.eliminated) {
      addMeter(attacker, finalDamage * CORE_CONSTANTS.METER_ON_HIT, tick, events);
    }
    addMeter(defender, finalDamage * CORE_CONSTANTS.METER_ON_TAKEN, tick, events);

    // 職業命中回充
    if (att.fighterId === 'chef' && h.source === 'melee') {
      onChefMeleeHit(attacker, tick, events);
    }
    if (h.source === 'melee') {
      onExpansionMeleeContact(attacker, h.moveId, 'hit', tick, events);
    }
    onExpansionHitTaken(defender, tick, events);
    if (h.moveId === 'surgeon:skill_1') {
      addSurgeonAed(
        attacker,
        counter ? CORE_CONSTANTS.SURGEON_AED_SKILL1_COUNTER_GAIN : CORE_CONSTANTS.SURGEON_AED_SKILL1_GAIN,
        tick,
        events,
      );
    }

    // 守方被打斷時解除守方原本可能持有的必殺鎖定
    defender.ultimateLockedTarget = null;

    // 必殺鎖定管理。較強受擊反應可蓋過本 tick 較早套用的鎖定。
    const rank = REACTION_RANK[h.reaction];
    const controlsReaction = duel || rank > (reactions[def.slot] ?? 0);
    const previousLocker = sameTickLocks[def.slot];
    if (!duel && controlsReaction && previousLocker?.ultimateLockedTarget === def.slot) {
      previousLocker.ultimateLockedTarget = null;
    }
    const canLock = h.lockTrigger && (duel ||
      (controlsReaction && att.action.moveId === h.moveId && attacker.ultimateLockedTarget === null &&
       !fighters.some((other) => other.ultimateLockedTarget === def.slot)));
    if (canLock) {
      attacker.ultimateLockedTarget = def.slot;
      sameTickLocks[def.slot] = attacker;
    }
    if (h.isFinalLockedHit) {
      attacker.ultimateLockedTarget = null;
    }

    // 浮空追打計數（守方原本已在空中倒地狀態）
    const wasAirborneKnockdown = !defSnap.grounded && defSnap.actionState === 'knockdown';
    if (wasAirborneKnockdown && attacker.ultimateLockedTarget !== def.slot) {
      defender.juggleCount += 1;
      if (defender.juggleCount >= CORE_CONSTANTS.JUGGLE_LIMIT) {
        defender.juggleInvulnerable = true;
      }
    }

    // 若本擊不附麻痺但守方原本在麻痺，解除舊麻痺
    if (!h.appliesStatus || h.appliesStatus.kind !== 'paralysis') {
      removeStatusEffect(def, 'paralysis', tick, events);
    }

    // 進入受擊反應與速度
    if (controlsReaction) {
      reactions[def.slot] = rank;
      if (attacker.ultimateLockedTarget === def.slot) {
        groundedByLock ||= !def.grounded;
        enterAction(defender, 'hit_heavy', null, 60);
        def.stunFrames = 60;
        def.grounded = true;
        def.position.y = 0;
        def.velocity.x = 0;
        def.velocity.y = 0;
        def.velocity.z = 0;
      } else if (h.reaction === 'launch' || wasAirborneKnockdown) {
        enterAction(defender, 'knockdown', null, CORE_CONSTANTS.KNOCKDOWN_TOTAL_FRAMES);
        def.stunFrames = 0;
        def.grounded = false;
        const vy =
          h.reaction === 'launch'
            ? (h.launchVy ?? CORE_CONSTANTS.LAUNCH_VY)
            : Math.max(duel ? def.velocity.y : defSnap.verticalVelocity, CORE_CONSTANTS.JUGGLE_POP_VY);
        const vh = h.launchVh ?? (h.knockback > 0 ? h.knockback : CORE_CONSTANTS.LAUNCH_VH);
        def.velocity.x = h.hitDirection.x * vh;
        def.velocity.y = vy;
        def.velocity.z = h.hitDirection.z * vh;
      } else if (h.reaction === 'knockdown') {
        enterAction(defender, 'knockdown', null, CORE_CONSTANTS.KNOCKDOWN_TOTAL_FRAMES);
        def.stunFrames = 0;
        def.grounded = false;
        const vh = h.knockback > 0 ? h.knockback : CORE_CONSTANTS.KNOCKDOWN_VH;
        def.velocity.x = h.hitDirection.x * vh;
        def.velocity.y = CORE_CONSTANTS.KNOCKDOWN_VY;
        def.velocity.z = h.hitDirection.z * vh;
      } else {
        const stun = h.hitstun + (counter ? CORE_CONSTANTS.COUNTER_HITSTUN_BONUS : 0);
        enterAction(defender, h.reaction, null, stun);
        def.stunFrames = stun;

        if (h.pushVelocity) {
          def.velocity.x = h.pushVelocity.x;
          def.velocity.z = h.pushVelocity.z;
        } else {
          def.velocity.x = h.hitDirection.x * h.knockback;
          def.velocity.z = h.hitDirection.z * h.knockback;
        }
      }
    }

    if (h.appliesStatus) {
      applyStatusEffect(
        def,
        h.appliesStatus.kind,
        h.appliesStatus.durationFrames,
        h.appliesStatus.magnitude,
        att.slot,
        tick,
        events,
      );
    }

    syncSuperArmorStatus(defender, tick, events);
    applyHitstop(attacker, defender, h.hitstopFrames, h.source);

    events.push({
      type: 'hit',
      tick,
      attacker: att.slot,
      defender: def.slot,
      moveId: h.moveId,
      source: h.source,
      position: cloneVec3(h.contactPoint),
      direction: cloneVec3(h.hitDirection),
      damage: finalDamage,
      counter,
      comboCount: att.combo.hits,
      reaction: h.reaction,
      feedback,
    });

    consume(attacker, h.projectileId, 'hit');
  }
  return !duel && groundedByLock;
}
