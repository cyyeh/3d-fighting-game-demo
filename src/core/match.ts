/**
 * BO3 回合流程狀態機與 KO 慢動作訊號（SPEC §7）。
 */

import { secondsToFrames } from '../types/combat';
import type {
  CombatEvent,
  MatchState,
  PlayerSlot,
  RoundResult,
  Vec3,
} from '../types/combat';
import { enterAction, syncActionProgress } from './actions';
import { CORE_CONSTANTS } from './constants';
import { resetFighterForRound } from './fighter';
import type { InternalFighter } from './fighter';
import { clearInputBuffer } from './inputBuffer';
import { cloneVec3 } from './math';
import { syncSuperArmorStatus } from './status';

export interface MatchFlowInternal {
  /** 本回合是否已發出 round_start。 */
  roundStartEmitted: boolean;
  /** KO 階段暫存本回合結算結果，於轉進 round_end 時寫入 results。 */
  pendingKoResult: RoundResult | null;
}

export function createMatchFlowInternal(): MatchFlowInternal {
  return {
    roundStartEmitted: false,
    pendingKoResult: null,
  };
}

function transitionToRoundEnd(
  state: MatchState,
  fighters: readonly [InternalFighter, InternalFighter],
  result: RoundResult,
  tick: number,
  events: CombatEvent[],
): void {
  if (result.winner === null) {
    // 平手回合：雙方各 +1 勝（SPEC §7）
    state.roundWins[0] += 1;
    state.roundWins[1] += 1;
  } else {
    state.roundWins[result.winner] += 1;
  }

  state.results.push(result);
  state.phase = 'round_end';
  state.phaseFrame = 0;
  state.timeScale = 1;

  for (const internal of fighters) {
    clearInputBuffer(internal.inputBuffer);
    internal.ultimateLockedTarget = null;
    internal.state.hitstop.remainingFrames = 0;
    internal.state.hitstop.totalFrames = 0;
    internal.state.stunFrames = 0;
    internal.state.velocity.x = 0;
    internal.state.velocity.y = 0;
    internal.state.velocity.z = 0;
    internal.state.position.y = 0;
    internal.state.grounded = true;
    const act = result.winner === internal.state.slot ? 'victory' : 'defeat';
    enterAction(internal, act, null, CORE_CONSTANTS.ROUND_END_FRAMES);
    syncSuperArmorStatus(internal, tick, events);
  }

  events.push({
    type: 'round_end',
    tick,
    result: {
      round: result.round,
      winner: result.winner,
      reason: result.reason,
      remainingHp: [result.remainingHp[0], result.remainingHp[1]],
    },
  });
}

/** 步驟 1：推進階段計時與 phase 轉移。 */
export function advanceMatchPhaseStart(
  state: MatchState,
  flow: MatchFlowInternal,
  fighters: readonly [InternalFighter, InternalFighter],
  tick: number,
  events: CombatEvent[],
): void {
  switch (state.phase) {
    case 'round_intro': {
      if (!flow.roundStartEmitted) {
        flow.roundStartEmitted = true;
        events.push({ type: 'round_start', tick, round: state.round });
      }
      state.phaseFrame += 1;
      if (state.phaseFrame >= CORE_CONSTANTS.ROUND_INTRO_FRAMES) {
        state.phase = 'fighting';
        state.phaseFrame = 0;
        events.push({ type: 'round_fight', tick, round: state.round });
      }
      break;
    }

    case 'fighting': {
      state.phaseFrame += 1;
      if (state.roundTimerFrames > 0) {
        state.roundTimerFrames -= 1;
      }
      break;
    }

    case 'ko': {
      state.phaseFrame += 1;
      if (state.phaseFrame >= CORE_CONSTANTS.KO_SLOWMO_FRAMES) {
        state.timeScale = 1;
      }
      if (state.phaseFrame >= CORE_CONSTANTS.KO_FRAMES) {
        const res = flow.pendingKoResult ?? {
          round: state.round,
          winner: null,
          reason: 'double_ko',
          remainingHp: [fighters[0].state.hp, fighters[1].state.hp],
        };
        flow.pendingKoResult = null;
        transitionToRoundEnd(state, fighters, res, tick, events);
      }
      break;
    }

    case 'round_end': {
      state.phaseFrame += 1;
      if (state.phaseFrame >= CORE_CONSTANTS.ROUND_END_FRAMES) {
        const target = state.config.rules.roundsToWin;
        const p0Won = state.roundWins[0] >= target;
        const p1Won = state.roundWins[1] >= target;
        if (p0Won || p1Won) {
          state.phase = 'match_end';
          state.phaseFrame = 0;
          state.timeScale = 1;
          state.winner = p0Won && p1Won ? null : p0Won ? 0 : 1;
          events.push({
            type: 'match_end',
            tick,
            winner: state.winner,
            roundWins: [state.roundWins[0], state.roundWins[1]],
          });
        } else {
          // 進入下一回合：保留氣量、重置其餘狀態
          state.round += 1;
          state.phase = 'round_intro';
          state.phaseFrame = 0;
          state.roundTimerFrames = secondsToFrames(state.config.rules.roundTimeSeconds);
          state.timeScale = 1;
          resetFighterForRound(fighters[0], true);
          resetFighterForRound(fighters[1], true);
          flow.roundStartEmitted = true;
          events.push({ type: 'round_start', tick, round: state.round });
        }
      }
      break;
    }

    case 'match_end': {
      state.phaseFrame += 1;
      break;
    }
  }
}

/** 步驟 10：KO 與時間到判定（僅在 fighting 階段執行）。 */
export function evaluateRoundOutcome(
  state: MatchState,
  flow: MatchFlowInternal,
  fighters: readonly [InternalFighter, InternalFighter],
  tick: number,
  events: CombatEvent[],
): void {
  if (state.phase !== 'fighting') return;

  const f0 = fighters[0].state;
  const f1 = fighters[1].state;
  const p0Dead = f0.hp <= 0;
  const p1Dead = f1.hp <= 0;

  if (p0Dead || p1Dead) {
    const doubleKo = p0Dead && p1Dead;
    const winner: PlayerSlot | null = doubleKo ? null : p0Dead ? 1 : 0;
    const loser: PlayerSlot | null = doubleKo ? null : p0Dead ? 0 : 1;
    const koPosition: Vec3 = doubleKo
      ? {
          x: (f0.position.x + f1.position.x) * 0.5,
          y: (f0.position.y + f1.position.y) * 0.5,
          z: (f0.position.z + f1.position.z) * 0.5,
        }
      : cloneVec3(loser === 0 ? f0.position : f1.position);

    // 解除必殺鎖定與確保敗者進入倒地
    fighters[0].ultimateLockedTarget = null;
    fighters[1].ultimateLockedTarget = null;
    clearInputBuffer(fighters[0].inputBuffer);
    clearInputBuffer(fighters[1].inputBuffer);

    for (const internal of fighters) {
      if (internal.state.hp <= 0 && internal.state.action.state !== 'knockdown') {
        enterAction(internal, 'knockdown', null, CORE_CONSTANTS.KNOCKDOWN_TOTAL_FRAMES);
        internal.state.grounded = false;
        internal.state.velocity.y = Math.max(internal.state.velocity.y, CORE_CONSTANTS.KNOCKDOWN_VY);
        syncSuperArmorStatus(internal, tick, events);
      }
    }

    state.phase = 'ko';
    state.phaseFrame = 0;
    state.timeScale = CORE_CONSTANTS.KO_TIME_SCALE;

    flow.pendingKoResult = {
      round: state.round,
      winner,
      reason: doubleKo ? 'double_ko' : 'ko',
      remainingHp: [f0.hp, f1.hp],
    };

    events.push({
      type: 'ko',
      tick,
      round: state.round,
      winner,
      loser,
      position: koPosition,
    });
    events.push({
      type: 'slow_motion',
      tick,
      timeScale: CORE_CONSTANTS.KO_TIME_SCALE,
      durationFrames: CORE_CONSTANTS.KO_SLOWMO_FRAMES,
    });
    return;
  }

  if (state.roundTimerFrames <= 0) {
    const ratio0 = f0.hp / f0.maxHp;
    const ratio1 = f1.hp / f1.maxHp;
    const eps = 1e-9;
    const winner: PlayerSlot | null =
      Math.abs(ratio0 - ratio1) <= eps ? null : ratio0 > ratio1 ? 0 : 1;

    events.push({
      type: 'time_up',
      tick,
      round: state.round,
    });

    const result: RoundResult = {
      round: state.round,
      winner,
      reason: 'timeout',
      remainingHp: [f0.hp, f1.hp],
    };
    transitionToRoundEnd(state, fighters, result, tick, events);
    // 時間到在步驟 10 才轉進 round_end（已過本 tick 步驟 3），補齊第 1 幀進度以與 KO 路徑對齊，
    // 確保回合重置前 victory / defeat 可完整播到 normalized = 1
    for (const internal of fighters) {
      internal.state.action.frame = 1;
      syncActionProgress(internal);
    }
  }
}
