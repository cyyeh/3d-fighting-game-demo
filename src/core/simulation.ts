/**
 * 60 Hz 固定步長戰鬥模擬主迴圈（SPEC §1–§2）。
 */

import {
  DEFAULT_MATCH_RULES,
  secondsToFrames,
} from '../types/combat';
import type {
  AIDifficulty,
  CombatEvent,
  CombatEventType,
  CombatSimulation,
  ControllerKind,
  DeepReadonly,
  FighterId,
  GameMode,
  MatchConfig,
  MatchRules,
  MatchState,
  SimulationInput,
  StageId,
} from '../types/combat';
import { ROSTER } from '../data/roster';
import {
  advanceAction,
  processActionInput,
  syncInvulnerableFrames,
} from './actions';
import { processMoveSpawns, resolveCombatHits } from './combat';
import { createInternalFighter } from './fighter';
import type { InternalFighter } from './fighter';
import { recordInputToBuffer } from './inputBuffer';
import {
  advanceMatchPhaseStart,
  createMatchFlowInternal,
  evaluateRoundOutcome,
} from './match';
import type { MatchFlowInternal } from './match';
import { updateFighterMechanicsAndRegen } from './mechanics';
import { integrateFighterMovement, resolvePushAndBoundary } from './movement';
import { finalizeProjectileDetonations, updateProjectiles } from './projectiles';
import type { ProjectileIdAllocator } from './projectiles';
import { tickStatusEffects } from './status';
import { updateGroundZones } from './zones';

/** 事件類別排序優先級（SPEC §2）。 */
const EVENT_ORDER_RANK: Readonly<Record<CombatEventType, number>> = {
  round_start: 0,
  round_fight: 0,
  move_start: 1,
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

function cloneConfig(config: MatchConfig): MatchConfig {
  return {
    mode: config.mode,
    aiDifficulty: config.aiDifficulty,
    controllers: [config.controllers[0], config.controllers[1]],
    fighters: [config.fighters[0], config.fighters[1]],
    stageId: config.stageId,
    rules: {
      roundsToWin: config.rules.roundsToWin,
      roundTimeSeconds: config.rules.roundTimeSeconds,
    },
    seed: config.seed,
  };
}

export function createCombatSimulation(initialConfig: MatchConfig): CombatSimulation {
  let internalFighters: [InternalFighter, InternalFighter];
  let matchState: MatchState;
  let flow: MatchFlowInternal;
  let nextProjId = 1;
  let nextZoneId = 1;

  const allocator: ProjectileIdAllocator = {
    nextProjectileId: () => nextProjId++,
    nextZoneId: () => nextZoneId++,
  };

  const init = (config: MatchConfig): void => {
    const cfg = cloneConfig(config);
    nextProjId = 1;
    nextZoneId = 1;
    const f0 = createInternalFighter(0, cfg.fighters[0]);
    const f1 = createInternalFighter(1, cfg.fighters[1]);
    internalFighters = [f0, f1];
    flow = createMatchFlowInternal();
    matchState = {
      config: cfg,
      tick: 0,
      phase: 'round_intro',
      phaseFrame: 0,
      round: 1,
      roundTimerFrames: secondsToFrames(cfg.rules.roundTimeSeconds),
      roundWins: [0, 0],
      results: [],
      fighters: [f0.state, f1.state],
      winner: null,
      timeScale: 1,
    };
  };

  init(initialConfig);

  const step = (input: SimulationInput): readonly CombatEvent[] => {
    const events: CombatEvent[] = [];

    // 步驟 1：state.tick++ 與階段計時
    matchState.tick += 1;
    const tick = matchState.tick;
    advanceMatchPhaseStart(matchState, flow, internalFighters, tick, events);

    const allowInput = matchState.phase === 'fighting';

    // 步驟 2：寫入輸入緩衝（頓幀中照常緩衝；非 fighting 忽略玩家輸入）
    if (allowInput) {
      recordInputToBuffer(internalFighters[0].inputBuffer, input.players[0], tick);
      recordInputToBuffer(internalFighters[1].inputBuffer, input.players[1], tick);
    }

    // 步驟 3：每位角色（先 slot 0 再 slot 1）處理頓幀、狀態遞減、動作推進與輸入轉移
    for (let slot = 0; slot < 2; slot++) {
      const self = internalFighters[slot as 0 | 1];
      const opp = internalFighters[(slot === 0 ? 1 : 0) as 0 | 1];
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

      if (f.stunFrames > 0) {
        f.stunFrames -= 1;
      }
      if (self.wakeupInvulnFrames > 0) {
        self.wakeupInvulnFrames -= 1;
      }

      tickStatusEffects(f, tick, events);
      syncInvulnerableFrames(self);
      advanceAction(self, opp, tick, events);
      processActionInput(
        self,
        opp,
        input.players[slot as 0 | 1],
        input.playerViewYaws?.[slot as 0 | 1] ?? input.viewYaw,
        allowInput,
        tick,
        events,
      );
    }

    // 步驟 4：移動積分、重力、招式位移與鎖定面向（頓幀角色跳過）
    for (let slot = 0; slot < 2; slot++) {
      const self = internalFighters[slot as 0 | 1];
      if (self.inHitstopThisTick) continue;
      const opp = internalFighters[(slot === 0 ? 1 : 0) as 0 | 1];
      integrateFighterMovement(self, opp, tick, events);
    }

    // 步驟 5：推擠分離 → 競技場夾限 → boundary_impact
    resolvePushAndBoundary(internalFighters[0], internalFighters[1], tick, events);

    // 步驟 6：招式生成物、投射物前進、地面區域計時與傷害
    for (let slot = 0; slot < 2; slot++) {
      const self = internalFighters[slot as 0 | 1];
      processMoveSpawns(self, allocator, tick, events);
    }
    for (let slot = 0; slot < 2; slot++) {
      const self = internalFighters[slot as 0 | 1];
      const opp = internalFighters[(slot === 0 ? 1 : 0) as 0 | 1];
      updateProjectiles(self, opp, allocator, tick, events);
      updateGroundZones(self, opp, matchState.phase, tick, events);
    }

    // 步驟 7–8：命中偵測與統一結算（僅在 fighting 階段結算傷害，避免 KO 後再觸發）
    if (matchState.phase === 'fighting') {
      resolveCombatHits(internalFighters, allocator, tick, events);
    }
    // flashbang 本 tick 爆閃但未命中者於結算後結束（docs/expansion-12-spec.md §4.3）
    for (let slot = 0; slot < 2; slot++) {
      const self = internalFighters[slot as 0 | 1];
      const opp = internalFighters[(slot === 0 ? 1 : 0) as 0 | 1];
      finalizeProjectileDetonations(self, opp, allocator, tick, events);
    }

    // 步驟 9：職業機制更新與防禦值回復（僅在 fighting 階段推進；頓幀中亦照常執行，對齊 SPEC §2）
    if (matchState.phase === 'fighting') {
      for (let slot = 0; slot < 2; slot++) {
        const self = internalFighters[slot as 0 | 1];
        updateFighterMechanicsAndRegen(self, tick, events);
      }
    }

    // 步驟 10：KO / 時間到判定
    evaluateRoundOutcome(matchState, flow, internalFighters, tick, events);

    // 依 SPEC §2 規定之事件類別順序穩定排序
    events.sort((a, b) => EVENT_ORDER_RANK[a.type] - EVENT_ORDER_RANK[b.type]);

    return events;
  };

  return {
    get state(): DeepReadonly<MatchState> {
      return matchState;
    },
    step,
    reset(config: MatchConfig): void {
      init(config);
    },
  };
}
