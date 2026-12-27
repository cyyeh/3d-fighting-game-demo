/**
 * 遊戲流程狀態機（純邏輯）：標題 → 模式 → 選角 → 選場地 → 載入 → BO3 對戰 → 結算 → 再戰／換角／換場地／回標題。
 * 副作用（建立／釋放 BattleSession、展示台、音效）由 app.ts 依前後狀態差異執行。
 */

import type { AIDifficulty, FighterId, GameMode, StageId } from '../types/combat';
import type { ScreenId, ScreenModel, UiIntent } from './contracts';

export interface FlowState {
  readonly screen: ScreenId;
  readonly mode: GameMode;
  readonly aiDifficulty: AIDifficulty | null;
  readonly fighters: readonly [FighterId | null, FighterId | null];
  readonly stageId: StageId | null;
  readonly paused: boolean;
  /** 每次需要新的 BattleSession（新角色或新場地）時遞增。 */
  readonly battleId: number;
  /** 每次同組合再戰時遞增。 */
  readonly rematchId: number;
}

/** game 內部事件（非 UI 發出）。 */
export type FlowSystemEvent =
  | { readonly type: 'battle_loaded' }
  | { readonly type: 'battle_load_failed' }
  | { readonly type: 'match_finished' }
  | { readonly type: 'toggle_pause' };

export type FlowEvent = UiIntent | FlowSystemEvent;

export const INITIAL_FLOW: FlowState = {
  screen: 'title',
  mode: 'pve',
  aiDifficulty: 'basic',
  fighters: [null, null],
  stageId: null,
  paused: false,
  battleId: 0,
  rematchId: 0,
};

const BATTLE_SCREENS: readonly ScreenId[] = ['loading', 'battle', 'result'];

export function isBattleScreen(screen: ScreenId): boolean {
  return BATTLE_SCREENS.includes(screen);
}

export function usesShowroom(screen: ScreenId): boolean {
  return screen === 'character_select' || screen === 'stage_select';
}

function bothFighters(state: FlowState): readonly [FighterId, FighterId] | null {
  const [a, b] = state.fighters;
  return a && b ? [a, b] : null;
}

export function reduceFlow(state: FlowState, event: FlowEvent): FlowState {
  switch (event.type) {
    case 'open_mode_select':
      return state.screen === 'title' ? { ...state, screen: 'mode_select' } : state;

    case 'select_mode':
      if (state.screen !== 'mode_select') return state;
      return {
        ...state,
        screen: 'character_select',
        mode: event.mode,
        aiDifficulty: event.mode === 'pve' ? (event.aiDifficulty ?? 'basic') : null,
        fighters: state.mode === event.mode ? state.fighters : [null, null],
      };

    case 'confirm_fighters':
      if (state.screen !== 'character_select') return state;
      return { ...state, screen: 'stage_select', fighters: [event.fighters[0], event.fighters[1]] };

    case 'confirm_stage':
      if (state.screen !== 'stage_select' || !bothFighters(state)) return state;
      return { ...state, screen: 'loading', stageId: event.stageId, paused: false, battleId: state.battleId + 1 };

    case 'back':
      switch (state.screen) {
        case 'mode_select':
          return { ...state, screen: 'title' };
        case 'character_select':
          return { ...state, screen: 'mode_select' };
        case 'stage_select':
          return { ...state, screen: 'character_select' };
        default:
          return state;
      }

    case 'battle_loaded':
      return state.screen === 'loading' ? { ...state, screen: 'battle', paused: false } : state;

    case 'battle_load_failed':
      return state.screen === 'loading' ? { ...state, screen: 'stage_select', paused: false } : state;

    case 'pause':
      return state.screen === 'battle' && !state.paused ? { ...state, paused: true } : state;

    case 'resume':
      return state.screen === 'battle' && state.paused ? { ...state, paused: false } : state;

    case 'toggle_pause':
      return state.screen === 'battle' ? { ...state, paused: !state.paused } : state;

    case 'match_finished':
      return state.screen === 'battle' ? { ...state, screen: 'result', paused: false } : state;

    case 'rematch':
      if ((state.screen === 'battle' && state.paused) || state.screen === 'result') {
        return { ...state, screen: 'battle', paused: false, rematchId: state.rematchId + 1 };
      }
      return state;

    case 'reselect_fighters':
      if ((state.screen === 'battle' && state.paused) || state.screen === 'result') {
        return { ...state, screen: 'character_select', paused: false };
      }
      return state;

    case 'reselect_stage':
      if ((state.screen === 'battle' && state.paused) || state.screen === 'result') {
        return { ...state, screen: 'stage_select', paused: false };
      }
      return state;

    case 'to_title':
      return state.screen === 'title' ? state : { ...state, screen: 'title', paused: false };

    case 'preview_fighters':
    case 'update_settings':
    case 'showroom_viewport':
    case 'ui_sound':
    case 'dismiss_install_hint':
    case 'request_install':
      return state;
  }
}

/** 由流程狀態產生 UI 畫面模型（battle / result 的細節由 app 補上）。 */
export function screenModelFor(state: FlowState): ScreenModel | null {
  switch (state.screen) {
    case 'title':
      return { id: 'title' };
    case 'mode_select':
      return { id: 'mode_select' };
    case 'character_select':
      return { id: 'character_select', mode: state.mode, aiDifficulty: state.aiDifficulty, selection: state.fighters };
    case 'stage_select': {
      const fighters = bothFighters(state);
      return fighters ? { id: 'stage_select', mode: state.mode, fighters, selected: state.stageId } : null;
    }
    case 'loading':
      return { id: 'loading', label: '載入場地與角色中…' };
    case 'battle': {
      const fighters = bothFighters(state);
      if (!fighters || !state.stageId) return null;
      return {
        id: 'battle',
        mode: state.mode,
        aiDifficulty: state.aiDifficulty,
        fighters,
        stageId: state.stageId,
      };
    }
    case 'result':
      return null;
  }
}
