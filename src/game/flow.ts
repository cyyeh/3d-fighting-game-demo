/**
 * 遊戲流程狀態機（純邏輯）：標題 → 模式 → 選角 → 選場地 → 載入 → BO3 對戰 → 結算 → 再戰／換角／換場地／回標題。
 * 副作用（建立／釋放 BattleSession、展示台、音效）由 app.ts 依前後狀態差異執行。
 *
 * 區網換頁由房主控制器透過 lan_room_screen、lan_match_start 與 lan_exit 驅動。
 * 配對期間留在大廳，房主確認參戰名冊後才開始選角。
 */

import type { AIDifficulty, FighterId, GameMode, PlayerSlot, StageId } from '../types/combat';
import type { BattleRoomInfo, ScreenId, ScreenModel, UiIntent } from './contracts';

export interface FlowState {
  readonly screen: ScreenId;
  readonly mode: GameMode;
  readonly aiDifficulty: AIDifficulty | null;
  readonly fighters: readonly [FighterId | null, FighterId | null];
  readonly stageId: StageId | null;
  readonly paused: boolean;
  /** 每次進入對戰載入（含區網再戰就緒握手）時遞增。 */
  readonly battleId: number;
  /** PvE 同組合再戰時遞增。 */
  readonly rematchId: number;
  /** 相容雙欄位畫面：PvE／房主 0、加入方 1。實際戰鬥欄位見 room.localSlot。 */
  readonly localSlot: PlayerSlot;
  /** LAN：房主在 room_match_start 分發的決定性種子；PvE 為 null（由 app 自行取亂數）。 */
  readonly matchSeed: number | null;
  readonly room?: BattleRoomInfo;
  readonly roomFighters?: readonly [FighterId, FighterId, ...FighterId[]];
}

/** game 內部事件（非 UI 發出）。 */
export type FlowSystemEvent =
  | { readonly type: 'battle_loaded' }
  | { readonly type: 'battle_load_failed' }
  | { readonly type: 'match_finished' }
  | { readonly type: 'toggle_pause' }
  | {
      readonly type: 'lan_room_screen';
      readonly screen: 'lan_lobby' | 'character_select' | 'stage_select';
      readonly localSlot: PlayerSlot;
      readonly selection: FlowState['fighters'];
      readonly fighters?: FlowState['roomFighters'];
      readonly stageId: StageId | null;
    }
  | {
      readonly type: 'lan_match_start';
      readonly fighters: NonNullable<FlowState['roomFighters']>;
      readonly room: BattleRoomInfo;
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
/** 大廳之後的房間畫面。 */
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
          return { ...state, screen: 'mode_select', localSlot: 0, matchSeed: null, room: undefined, roomFighters: undefined };
        case 'character_select':
          // LAN：返回＝離開房間，由 lan.ts 改發 lan_exit；這裡不換頁（加入方的 back 也不換頁）。
          return lan ? state : { ...state, screen: 'mode_select' };
        case 'stage_select':
          return lan ? state : { ...state, screen: 'character_select' };
        default:
          return state;
      }

    case 'lan_room_screen':
      if (!isLanFlow(state)) return state;
      if (event.screen === 'stage_select' && (!event.fighters || !isLanRoom(state))) return state;
      return {
        ...state,
        screen: event.screen,
        fighters: event.fighters ? [event.fighters[0], event.fighters[1]] : event.selection,
        roomFighters: event.fighters,
        room: undefined,
        matchSeed: null,
        stageId: event.stageId,
        localSlot: event.localSlot,
        paused: false,
      };

    case 'lan_match_start':
      if (!isLanRoom(state)) return state;
      return {
        ...state,
        screen: 'loading',
        fighters: [event.fighters[0], event.fighters[1]],
        roomFighters: event.fighters,
        room: event.room,
        stageId: event.stageId,
        matchSeed: event.seed,
        paused: false,
        battleId: state.battleId + 1,
      };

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
        room: undefined,
        roomFighters: undefined,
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
      // 房間暫停由房主控制器同步。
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
        : { ...state, screen: 'title', paused: false, localSlot: 0, matchSeed: null, room: undefined, roomFighters: undefined };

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
    case 'lan_open_seat':
    case 'lan_release_seat':
    case 'lan_close_pairing':
    case 'lan_set_role':
    case 'lan_set_team':
    case 'lan_set_format':
    case 'lan_start_select':
    case 'lan_return_room':
    case 'target_select':
    case 'spectator_view':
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
      const fighters = state.roomFighters ?? bothFighters(state);
      return fighters
        ? { id: 'stage_select', mode: state.mode, fighters, selected: state.stageId, localSlot: state.localSlot }
        : null;
    }
    case 'loading':
      return { id: 'loading', label: '載入場地與角色中…' };
    case 'battle': {
      const fighters = state.roomFighters ?? bothFighters(state);
      if (!fighters || !state.stageId) return null;
      return {
        id: 'battle',
        mode: state.mode,
        aiDifficulty: state.aiDifficulty,
        fighters,
        stageId: state.stageId,
        localSlot: state.localSlot,
        ...(state.room ? { room: state.room } : {}),
      };
    }
    case 'result':
      return null;
  }
}
