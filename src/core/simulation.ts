/**
 * 60 Hz 固定步長戰鬥模擬主迴圈（SPEC §1–§2）。
 */

import {
  DEFAULT_MATCH_RULES,
  defaultMatchRulesFor,
  isTeamFormat,
  validateBattleLineup,
  secondsToFrames,
} from '../types/combat';
import type {
  AIDifficulty,
  BattleFormat,
  MultiCombatEvent as CombatEvent,
  CombatEventType,
  CombatSimulation,
  ControllerKind,
  DeepReadonly,
  FighterId,
  GameMode,
  MatchConfig,
  MatchRules,
  MultiMatchConfig,
  MultiMatchState as MatchState,
  MultiSimulationInput as SimulationInput,
  MultiCombatSimulation,
  StageId,
  TeamId,
} from '../types/combat';
import { ROSTER } from '../data/roster';
import { arenaSpawnLayout } from '../types/stage';
import {
  advanceAction,
  processActionInput,
  syncInvulnerableFrames,
} from './actions';
import { processMoveSpawns, resolveCombatHits } from './combat';
import { createInternalFighter, mapSlots } from './fighter';
import type { InternalFighter } from './fighter';
import { recordInputToBuffer } from './inputBuffer';
import {
  advanceMatchPhaseStart,
  createMatchFlowInternal,
  evaluateRoundOutcome,
  recordForfeits,
} from './match';
import type { MatchFlowInternal } from './match';
import { updateFighterMechanicsAndRegen } from './mechanics';
import { integrateFighterMovement, resolveMultiplayerPush, resolvePushAndBoundary, separateMultiplayerFighters } from './movement';
import { finalizeProjectileDetonations, updateProjectiles } from './projectiles';
import type { ProjectileIdAllocator } from './projectiles';
import { tickStatusEffects } from './status';
import { updateGroundZones } from './zones';
import { initializeTargets, updateTargets } from './targets';

/** 事件類別排序優先級（SPEC §2）。 */
const EVENT_ORDER_RANK: Readonly<Record<CombatEventType, number>> = {
  round_start: 0,
  round_fight: 0,
  move_start: 1,
  target_changed: 1,
  ultimate_start: 1,
  dash: 1,
  jump: 1,
  land: 1,
  knockdown: 1,
  wakeup: 1,
  boundary_impact: 1,
  attack_active: 2,
  hit: 3,
  guard: 3,
  guard_break: 3,
  super_armor_absorb: 3,
  projectile_spawn: 4,
  projectile_end: 4,
  zone_spawn: 4,
  zone_end: 4,
  status_applied: 5,
  status_ended: 5,
  mechanic: 6,
  meter_full: 7,
  eliminated: 8,
  ko: 8,
  time_up: 8,
  slow_motion: 8,
  round_end: 8,
  match_end: 8,
};

export interface MatchConfigPartial {
  mode?: GameMode;
  aiDifficulty?: AIDifficulty | null;
  controllers?: readonly [ControllerKind, ControllerKind];
  fighters: readonly [FighterId, FighterId];
  stageId?: StageId;
  rules?: Partial<MatchRules>;
  seed?: number;
}

export function createMatchConfig(partial: MatchConfigPartial): MatchConfig {
  const mode: GameMode = partial.mode ?? 'pve';
  const aiDifficulty: AIDifficulty | null =
    partial.aiDifficulty !== undefined ? partial.aiDifficulty : mode === 'pve' ? 'basic' : null;
  const controllers: readonly [ControllerKind, ControllerKind] =
    partial.controllers ?? (mode === 'pve' ? ['human', 'ai'] : ['human', 'human']);
  const stageId: StageId = partial.stageId ?? ROSTER[partial.fighters[0]].homeStage;
  const rules: MatchRules = {
    roundsToWin: partial.rules?.roundsToWin ?? DEFAULT_MATCH_RULES.roundsToWin,
    roundTimeSeconds: partial.rules?.roundTimeSeconds ?? DEFAULT_MATCH_RULES.roundTimeSeconds,
  };
  return {
    mode,
    aiDifficulty,
    controllers: [controllers[0], controllers[1]],
    fighters: [partial.fighters[0], partial.fighters[1]],
    stageId,
    rules,
    seed: partial.seed ?? 1,
  };
}

export interface MultiMatchConfigPartial {
  fighters: readonly FighterId[];
  format?: BattleFormat;
  teams?: readonly TeamId[] | null;
  controllers?: readonly ControllerKind[];
  mode?: GameMode;
  stageId?: StageId;
  rules?: Partial<MatchRules>;
  seed?: number;
}

/** The caller has already validated the roster and controller counts. */
function lineup<T>(values: readonly T[]): [T, T, ...T[]] {
  return [values[0]!, values[1]!, ...values.slice(2)];
}

export function createMultiMatchConfig(partial: MultiMatchConfigPartial): MultiMatchConfig {
  const format = partial.format ?? 'ffa';
  const count = partial.fighters.length;
  const issue = validateBattleLineup(format, count, partial.teams);
  if (issue) throw new RangeError(issue);
  if (partial.controllers && partial.controllers.length !== count) {
    throw new RangeError('A controller is required for each fighter');
  }

  const fighters = lineup(partial.fighters);
  const defaults = defaultMatchRulesFor(format, count);
  return {
    mode: partial.mode ?? 'pvp',
    aiDifficulty: null,
    controllers: partial.controllers ? lineup(partial.controllers) : mapSlots(fighters, () => 'human'),
    fighters,
    stageId: partial.stageId ?? ROSTER[fighters[0]].homeStage,
    rules: {
      roundsToWin: partial.rules?.roundsToWin ?? defaults.roundsToWin,
      roundTimeSeconds: partial.rules?.roundTimeSeconds ?? defaults.roundTimeSeconds,
    },
    seed: partial.seed ?? 1,
    format,
    teams: partial.teams ? lineup(partial.teams) : null,
  };
}

function cloneConfig(config: MultiMatchConfig): MultiMatchConfig {
  return {
    ...config,
    controllers: [...config.controllers],
    fighters: [...config.fighters],
    rules: { ...config.rules },
    ...(config.teams ? { teams: lineup(config.teams) } : {}),
  };
}

export function createCombatSimulation<C extends MultiMatchConfig>(
  initialConfig: C,
): C['fighters']['length'] extends 2 ? CombatSimulation : MultiCombatSimulation;
// ReturnType and Parameters in existing integrations use the last overload.
export function createCombatSimulation(initialConfig: MatchConfig): CombatSimulation;
export function createCombatSimulation(initialConfig: MultiMatchConfig): MultiCombatSimulation {
  let internalFighters: [InternalFighter, InternalFighter, ...InternalFighter[]];
  let matchState: MatchState;
  let flow: MatchFlowInternal;
  let duel: boolean;
  let nextProjId = 1;
  let nextZoneId = 1;

  const allocator: ProjectileIdAllocator = {
    nextProjectileId: () => nextProjId++,
    nextZoneId: () => nextZoneId++,
  };

  const init = (config: MultiMatchConfig): void => {
    const format = config.format ?? 'ffa';
    const count = config.fighters.length;
    const issue = validateBattleLineup(format, count, config.teams);
    if (issue) throw new RangeError(issue);
    if (config.controllers.length !== count) {
      throw new RangeError('A controller is required for each fighter');
    }

    const cfg = cloneConfig(config);
    const layout = arenaSpawnLayout(count, cfg.teams);
    const fighters = mapSlots(cfg.fighters, (id, slot) =>
      createInternalFighter(slot, id, layout[slot]!, cfg.teams?.[slot] ?? null),
    );
    initializeTargets(fighters);
    nextProjId = 1;
    nextZoneId = 1;
    duel = count === 2;
    internalFighters = fighters;
    flow = createMatchFlowInternal(layout);
    matchState = {
      config: cfg,
      tick: 0,
      phase: 'round_intro',
      phaseFrame: 0,
      round: 1,
      roundTimerFrames: secondsToFrames(cfg.rules.roundTimeSeconds),
      roundWins: mapSlots(fighters, () => 0),
      results: [],
      fighters: mapSlots(fighters, ({ state }) => state),
      winner: null,
      timeScale: 1,
      placements: null,
      teamRoundWins: isTeamFormat(format) ? [0, 0] : null,
      winnerTeam: null,
    };
  };

  init(initialConfig);

  const targetOf = (self: InternalFighter): InternalFighter | undefined => {
    const slot = self.state.targetSlot;
    if (slot == null) return;
    const target = internalFighters[slot];
    return target && !target.state.eliminated && !target.concealed ? target : undefined;
  };

  const isUltLocked = (self: InternalFighter): boolean => {
    const slot = self.state.slot;
    return duel
      ? internalFighters[slot === 0 ? 1 : 0].ultimateLockedTarget === slot
      : internalFighters.some((attacker) => attacker.ultimateLockedTarget === slot);
  };

  const step = (input: SimulationInput): readonly CombatEvent[] => {
    if (input.players.length !== internalFighters.length) {
      throw new RangeError('A player input is required for each fighter');
    }
    const events: CombatEvent[] = [];

    // 步驟 1–1.5：階段計時與斷線淘汰。
    matchState.tick += 1;
    const tick = matchState.tick;
    advanceMatchPhaseStart(matchState, flow, internalFighters, events);
    const endedByForfeit = recordForfeits(matchState, flow, internalFighters, input.forfeits, events);
    const allowInput = matchState.phase === 'fighting';

    // 步驟 2：頓幀中照常緩衝，淘汰者與非 fighting 階段不收輸入。
    if (allowInput) {
      for (const self of internalFighters) {
        if (!self.state.eliminated) recordInputToBuffer(self.inputBuffer, input.players[self.state.slot]!, tick);
      }
    }

    // 步驟 3：鎖定、頓幀與動作時間軸。
    if (!duel && !endedByForfeit) {
      updateTargets(internalFighters, allowInput ? input.players : undefined, tick, events);
    }
    for (const self of internalFighters) {
      const f = self.state;
      if (f.hitstop.remainingFrames > 0) {
        self.inHitstopThisTick = true;
        f.hitstop.remainingFrames -= 1;
        if (f.hitstop.remainingFrames === 0) {
          f.hitstop.totalFrames = 0;
          f.hitstop.isDefender = false;
        }
        continue;
      }

      self.inHitstopThisTick = false;
      if (endedByForfeit && !f.eliminated) continue;
      if (f.stunFrames > 0) f.stunFrames -= 1;
      if (self.wakeupInvulnFrames > 0) self.wakeupInvulnFrames -= 1;

      tickStatusEffects(f, tick, events);
      syncInvulnerableFrames(self);
      advanceAction(self, isUltLocked(self), internalFighters, tick, events);
      if (!f.eliminated) {
        const slot = f.slot;
        processActionInput(
          self,
          targetOf(self),
          internalFighters,
          input.players[slot]!,
          input.playerViewYaws?.[slot] ?? input.viewYaw,
          allowInput,
          tick,
          events,
        );
      }
    }

    // 步驟 4–5：移動積分、重力與推擠。
    for (const self of internalFighters) {
      if (!self.inHitstopThisTick) {
        integrateFighterMovement(self, targetOf(self), isUltLocked(self), tick, events);
      }
    }
    const [f0, f1] = internalFighters;
    if (duel && !f0.state.eliminated && !f1.state.eliminated) {
      resolvePushAndBoundary(f0, f1, tick, events);
    } else {
      resolveMultiplayerPush(internalFighters, tick, events);
    }

    // 步驟 6：所有生成物照常計時，包含已淘汰角色的生成物。
    for (const self of internalFighters) {
      if (!self.state.eliminated) processMoveSpawns(self, allocator, tick, events);
    }
    const projectileDefender = (self: InternalFighter): InternalFighter | undefined => {
      if (!duel) return;
      const other = self === f0 ? f1 : f0;
      return other.state.eliminated ? undefined : other;
    };
    for (const self of internalFighters) {
      updateProjectiles(self, projectileDefender(self), allocator, tick, events);
      updateGroundZones(self, internalFighters, matchState.phase, tick, events);
    }

    // 步驟 7–8：命中偵測與結算。
    if (allowInput && resolveCombatHits(internalFighters, allocator, tick, events)) {
      separateMultiplayerFighters(internalFighters);
    }
    for (const self of internalFighters) {
      finalizeProjectileDetonations(self, projectileDefender(self), allocator, tick, events);
    }

    // 步驟 9–10：職業機制、防禦回復與回合結算。
    if (allowInput) {
      for (const self of internalFighters) {
        if (!self.state.eliminated) updateFighterMechanicsAndRegen(self, tick, events);
      }
      evaluateRoundOutcome(matchState, flow, internalFighters, events);
    }
    events.sort((a, b) => EVENT_ORDER_RANK[a.type] - EVENT_ORDER_RANK[b.type]);
    return events;
  };

  return {
    get state(): DeepReadonly<MatchState> {
      return matchState;
    },
    step,
    reset: init,
  };
}
