/**
 * 遊戲流程狀態機（純邏輯）：標題 → 模式 → 選角 → 選場地 → 載入 → BO3 對戰 → 結算 → 再戰／換角／換場地／回標題。
 * 副作用（建立／釋放 BattleSession、展示台、音效）由 app.ts 依前後狀態差異執行。
 *
 * 區網對戰（mode 'pvp' 一律為 LAN）：模式選擇 → lan_lobby →（連線）→ 選角 → 選場地 → 載入 → 對戰 → 結算。
 * 連線後的換頁一律由系統事件驅動（lan_goto／lan_match_start／lan_exit，來源是 src/game/lan.ts 依房主權威與
 * 對手訊息決定），UI 的 confirm_fighters／confirm_stage／back／rematch／reselect_* 在 LAN 下不直接換頁。
 */

import type { AIDifficulty, FighterId, GameMode, PlayerSlot, StageId } from '../types/combat';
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
  /** 本機玩家欄位：PvE 與 LAN 房主為 0、LAN 加入方為 1（lan_connected 設定，離開房間後歸 0）。 */
  readonly localSlot: PlayerSlot;
  /** LAN：房主在 match_start 分發的決定性種子；PvE 為 null（由 app 自行取亂數）。 */
  readonly matchSeed: number | null;
}

/** game 內部事件（非 UI 發出）。 */
export type FlowSystemEvent =
  | { readonly type: 'battle_loaded' }
  | { readonly type: 'battle_load_failed' }
  | { readonly type: 'match_finished' }
  | { readonly type: 'toggle_pause' }
  /** LAN：DataChannel 開通（hello 握手完成）→ 進入選角。 */
  | { readonly type: 'lan_connected'; readonly localSlot: PlayerSlot }
  /** LAN：房主權威換頁（選角 ↔ 選場地、結算 → 選角／選場地）。進選場地時 fighters 為雙方鎖定結果。 */
  | {
      readonly type: 'lan_goto';
      readonly screen: 'character_select' | 'stage_select';
      readonly fighters?: readonly [FighterId, FighterId];
    }
  /** LAN：match_start（fighters／stageId／seed 為最終值）。同組合且已在對戰／結算 → 再戰，否則重新載入。 */
  | {
      readonly type: 'lan_match_start';
      readonly fighters: readonly [FighterId, FighterId];
      readonly stageId: StageId;
      readonly seed: number;
    }
  /** LAN：離開房間、斷線、心跳逾時或 desync → 回大廳（大廳面板內容由 lan.ts 的 LanLobbyModel 決定）。 */
  | { readonly type: 'lan_exit' };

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
  localSlot: 0,
  matchSeed: null,
};

const BATTLE_SCREENS: readonly ScreenId[] = ['loading', 'battle', 'result'];
/** 連線後的 LAN 畫面（lan_goto／lan_match_start 的合法起點）。 */
const LAN_ROOM_SCREENS: readonly ScreenId[] = ['character_select', 'stage_select', 'loading', 'battle', 'result'];

export function isBattleScreen(screen: ScreenId): boolean {
  return BATTLE_SCREENS.includes(screen);
}

export function usesShowroom(screen: ScreenId): boolean {
  return screen === 'character_select' || screen === 'stage_select';
}

/** 區網對戰流程中（大廳或連線後任一畫面）。 */
export function isLanFlow(state: FlowState): boolean {
  return state.mode === 'pvp' && (state.screen === 'lan_lobby' || LAN_ROOM_SCREENS.includes(state.screen));
}

/** 區網房間內（已連線：選角、選場地、載入、對戰、結算）。 */
export function isLanRoom(state: FlowState): boolean {
  return state.mode === 'pvp' && LAN_ROOM_SCREENS.includes(state.screen);
}

function bothFighters(state: FlowState): readonly [FighterId, FighterId] | null {
  const [a, b] = state.fighters;
  return a && b ? [a, b] : null;
}

export function reduceFlow(state: FlowState, event: FlowEvent): FlowState {
  /** 區網房間內：選角／選場地／再戰的換頁只接受 lan_* 系統事件。 */
  const lan = isLanRoom(state);
  switch (event.type) {
    case 'open_mode_select':
      return state.screen === 'title' ? { ...state, screen: 'mode_select' } : state;

    case 'select_mode':
      if (state.screen !== 'mode_select') return state;
      if (event.mode === 'pvp') {
        // 區網對戰：先進大廳建立連線；每次進大廳都是新房間，不沿用上一場的選角。
        return {
          ...state,
          screen: 'lan_lobby',
          mode: 'pvp',
          aiDifficulty: null,
          fighters: [null, null],
          stageId: null,
          localSlot: 0,
          matchSeed: null,
        };
      }
      return {
        ...state,
        screen: 'character_select',
        mode: event.mode,
        aiDifficulty: event.aiDifficulty ?? 'basic',
        fighters: state.mode === event.mode ? state.fighters : [null, null],
        localSlot: 0,
        matchSeed: null,
      };

    case 'confirm_fighters':
      if (lan || state.screen !== 'character_select') return state;
      return { ...state, screen: 'stage_select', fighters: [event.fighters[0], event.fighters[1]] };

    case 'confirm_stage':
      if (lan || state.screen !== 'stage_select' || !bothFighters(state)) return state;
      return { ...state, screen: 'loading', stageId: event.stageId, paused: false, battleId: state.battleId + 1 };

    case 'back':
      switch (state.screen) {
        case 'mode_select':
          return { ...state, screen: 'title' };
        case 'lan_lobby':
          return { ...state, screen: 'mode_select', localSlot: 0, matchSeed: null };
        case 'character_select':
          // LAN：返回＝離開房間，由 lan.ts 改發 lan_exit；這裡不換頁（加入方的 back 也不換頁）。
          return lan ? state : { ...state, screen: 'mode_select' };
        case 'stage_select':
          return lan ? state : { ...state, screen: 'character_select' };
        default:
          return state;
      }

    case 'lan_connected':
      if (state.screen !== 'lan_lobby') return state;
      return {
        ...state,
        screen: 'character_select',
        mode: 'pvp',
        aiDifficulty: null,
        fighters: [null, null],
        stageId: null,
        paused: false,
        localSlot: event.localSlot,
        matchSeed: null,
      };

    case 'lan_goto': {
      if (!isLanRoom(state) || state.screen === event.screen) return state;
      const fighters = event.fighters ?? bothFighters(state);
      if (event.screen === 'stage_select') {
        if (!fighters) return state;
        return { ...state, screen: 'stage_select', fighters: [fighters[0], fighters[1]], paused: false };
      }
      return {
        ...state,
        screen: 'character_select',
        fighters: fighters ? [fighters[0], fighters[1]] : state.fighters,
        paused: false,
      };
    }

    case 'lan_match_start': {
      if (!isLanRoom(state)) return state;
      const next = {
        ...state,
        fighters: [event.fighters[0], event.fighters[1]] as const,
        stageId: event.stageId,
        matchSeed: event.seed,
        paused: false,
      };
      const sameSetup =
        state.fighters[0] === event.fighters[0] &&
        state.fighters[1] === event.fighters[1] &&
        state.stageId === event.stageId;
      // 已載入同一組角色與場地（對戰中或結算）→ 只重置再戰；其餘一律重新載入。
      if (sameSetup && (state.screen === 'battle' || state.screen === 'result')) {
        return { ...next, screen: 'battle', rematchId: state.rematchId + 1 };
      }
      return { ...next, screen: 'loading', battleId: state.battleId + 1 };
    }

    case 'lan_exit':
      if (!isLanRoom(state)) return state;
      return {
        ...state,
        screen: 'lan_lobby',
        paused: false,
        fighters: [null, null],
        stageId: null,
        localSlot: 0,
        matchSeed: null,
      };

    case 'battle_loaded':
      return state.screen === 'loading' ? { ...state, screen: 'battle', paused: false } : state;

    case 'battle_load_failed':
      // LAN 載入失敗由 lan.ts 釋放連線並發 lan_exit，不回選場地。
      return state.screen === 'loading' && !lan ? { ...state, screen: 'stage_select', paused: false } : state;

    case 'pause':
      return state.screen === 'battle' && !state.paused ? { ...state, paused: true } : state;

    case 'resume':
      return state.screen === 'battle' && state.paused ? { ...state, paused: false } : state;

    case 'toggle_pause':
      // LAN 的暫停由雙方旗標合成（lan.ts 以 pause／resume 同步），不接受本機直接切換。
      return state.screen === 'battle' && !lan ? { ...state, paused: !state.paused } : state;

    case 'match_finished':
      return state.screen === 'battle' ? { ...state, screen: 'result', paused: false } : state;

    case 'rematch':
      if (lan) return state;
      if ((state.screen === 'battle' && state.paused) || state.screen === 'result') {
        return { ...state, screen: 'battle', paused: false, rematchId: state.rematchId + 1 };
      }
      return state;

    case 'reselect_fighters':
      if (lan) return state;
      if ((state.screen === 'battle' && state.paused) || state.screen === 'result') {
        return { ...state, screen: 'character_select', paused: false };
      }
      return state;

    case 'reselect_stage':
      if (lan) return state;
      if ((state.screen === 'battle' && state.paused) || state.screen === 'result') {
        return { ...state, screen: 'stage_select', paused: false };
      }
      return state;

    case 'to_title':
      return state.screen === 'title'
        ? state
        : { ...state, screen: 'title', paused: false, localSlot: 0, matchSeed: null };

    case 'preview_fighters':
    case 'update_settings':
    case 'showroom_viewport':
    case 'ui_sound':
    case 'dismiss_install_hint':
    case 'request_install':
    // 以下 LAN 意圖由 lan.ts 處理（送訊息或改發 lan_* 系統事件），不直接改變流程。
    case 'lan_create':
    case 'lan_join':
    case 'lan_submit_code':
    case 'lan_regenerate':
    case 'lan_reset':
    case 'lan_leave':
    case 'lan_select_cursor':
    case 'lan_select_lock':
    case 'lan_stage_cursor':
      return state;
  }
}

/**
 * 由流程狀態產生 UI 畫面模型。lan_lobby（需要 LanLobbyModel）與 result（需要賽後摘要）回傳 null，由 app 補上。
 */
export function screenModelFor(state: FlowState): ScreenModel | null {
  switch (state.screen) {
    case 'title':
      return { id: 'title' };
    case 'mode_select':
      return { id: 'mode_select' };
    case 'lan_lobby':
      return null;
    case 'character_select':
      return {
        id: 'character_select',
        mode: state.mode,
        aiDifficulty: state.aiDifficulty,
        selection: state.fighters,
        localSlot: state.localSlot,
      };
    case 'stage_select': {
      const fighters = bothFighters(state);
      return fighters
        ? { id: 'stage_select', mode: state.mode, fighters, selected: state.stageId, localSlot: state.localSlot }
        : null;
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
        localSlot: state.localSlot,
      };
    }
    case 'result':
      return null;
  }
}
