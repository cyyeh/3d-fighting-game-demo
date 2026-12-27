import { describe, expect, it } from 'vitest';
import { INITIAL_FLOW, isBattleScreen, reduceFlow, screenModelFor, usesShowroom, type FlowEvent, type FlowState } from '../../src/game/flow';

function run(events: readonly FlowEvent[], from: FlowState = INITIAL_FLOW): FlowState {
  return events.reduce(reduceFlow, from);
}

const TO_BATTLE: readonly FlowEvent[] = [
  { type: 'open_mode_select' },
  { type: 'select_mode', mode: 'pve', aiDifficulty: 'advanced' },
  { type: 'confirm_fighters', fighters: ['chef', 'worker'] },
  { type: 'confirm_stage', stageId: 'kitchen' },
  { type: 'battle_loaded' },
];

describe('遊戲流程狀態機', () => {
  it('標題 → 模式 → 選角 → 選場地 → 載入 → 對戰', () => {
    const screens: string[] = [];
    let state = INITIAL_FLOW;
    for (const event of TO_BATTLE) {
      state = reduceFlow(state, event);
      screens.push(state.screen);
    }
    expect(screens).toEqual(['mode_select', 'character_select', 'stage_select', 'loading', 'battle']);
    expect(state).toMatchObject({ mode: 'pve', aiDifficulty: 'advanced', fighters: ['chef', 'worker'], stageId: 'kitchen', battleId: 1 });
    expect(screenModelFor(state)).toEqual({
      id: 'battle',
      mode: 'pve',
      aiDifficulty: 'advanced',
      fighters: ['chef', 'worker'],
      stageId: 'kitchen',
    });
  });

  it('PvP 不帶 AI 難度；返回鍵逐層回退', () => {
    const pvp = run([{ type: 'open_mode_select' }, { type: 'select_mode', mode: 'pvp', aiDifficulty: 'basic' }]);
    expect(pvp.aiDifficulty).toBeNull();
    expect(run([{ type: 'confirm_fighters', fighters: ['surgeon', 'surgeon'] }, { type: 'back' }, { type: 'back' }, { type: 'back' }], pvp).screen).toBe('title');
  });

  it('暫停只在對戰中有效；結算後可再戰、換角、換場地、回標題', () => {
    const battle = run(TO_BATTLE);
    expect(reduceFlow(battle, { type: 'rematch' })).toBe(battle);
    const paused = reduceFlow(battle, { type: 'toggle_pause' });
    expect(paused.paused).toBe(true);
    expect(reduceFlow(paused, { type: 'resume' }).paused).toBe(false);
    const restarted = reduceFlow(paused, { type: 'rematch' });
    expect(restarted).toMatchObject({ screen: 'battle', paused: false, rematchId: 1, battleId: 1 });

    const result = reduceFlow(battle, { type: 'match_finished' });
    expect(result.screen).toBe('result');
    expect(reduceFlow(result, { type: 'rematch' })).toMatchObject({ screen: 'battle', rematchId: 1 });
    expect(reduceFlow(result, { type: 'reselect_fighters' }).screen).toBe('character_select');
    const stage = reduceFlow(result, { type: 'reselect_stage' });
    expect(stage.screen).toBe('stage_select');
    expect(reduceFlow(stage, { type: 'confirm_stage', stageId: 'warehouse' })).toMatchObject({ screen: 'loading', battleId: 2 });
    expect(reduceFlow(result, { type: 'to_title' }).screen).toBe('title');
    expect(reduceFlow(INITIAL_FLOW, { type: 'pause' })).toBe(INITIAL_FLOW);
  });

  it('載入失敗回到選場地；非法轉移保持原狀態', () => {
    const loading = run(TO_BATTLE.slice(0, 4));
    expect(reduceFlow(loading, { type: 'battle_load_failed' }).screen).toBe('stage_select');
    expect(reduceFlow(INITIAL_FLOW, { type: 'confirm_stage', stageId: 'kitchen' })).toBe(INITIAL_FLOW);
    expect(reduceFlow(INITIAL_FLOW, { type: 'match_finished' })).toBe(INITIAL_FLOW);
    expect(reduceFlow(INITIAL_FLOW, { type: 'ui_sound', cue: 'hover' })).toBe(INITIAL_FLOW);
  });

  it('資源歸屬：展示台只在選角／選場地；BattleSession 只在載入／對戰／結算', () => {
    expect((['character_select', 'stage_select'] as const).every((s) => usesShowroom(s))).toBe(true);
    expect(usesShowroom('battle')).toBe(false);
    expect(['loading', 'battle', 'result'].every((s) => isBattleScreen(s as FlowState['screen']))).toBe(true);
    expect(isBattleScreen('stage_select')).toBe(false);
  });
});

describe('展示台可見區回報', () => {
  it('showroom_viewport 不改變流程狀態（任何畫面都回傳同一個物件）', () => {
    const rect = { x: 0.3, y: 0.1, width: 0.4, height: 0.6 };
    const states = [
      INITIAL_FLOW,
      run([{ type: 'open_mode_select' }, { type: 'select_mode', mode: 'pvp', aiDifficulty: null }]),
      run(TO_BATTLE),
    ];
    for (const state of states) {
      expect(reduceFlow(state, { type: 'showroom_viewport', rect })).toBe(state);
      expect(reduceFlow(state, { type: 'showroom_viewport', rect: null })).toBe(state);
    }
  });
});
