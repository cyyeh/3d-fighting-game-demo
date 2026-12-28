import { describe, expect, it } from 'vitest';
import {
  INITIAL_FLOW,
  isBattleScreen,
  isLanFlow,
  isLanRoom,
  reduceFlow,
  screenModelFor,
  usesShowroom,
  type FlowEvent,
  type FlowState,
} from '../../src/game/flow';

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
    expect(state).toMatchObject({ localSlot: 0, matchSeed: null });
    expect(screenModelFor(state)).toEqual({
      id: 'battle',
      mode: 'pve',
      aiDifficulty: 'advanced',
      fighters: ['chef', 'worker'],
      stageId: 'kitchen',
      localSlot: 0,
    });
  });

  it('PvE 畫面模型一律帶 localSlot 0；返回鍵逐層回退', () => {
    const select = run(TO_BATTLE.slice(0, 2));
    expect(screenModelFor(select)).toEqual({
      id: 'character_select',
      mode: 'pve',
      aiDifficulty: 'advanced',
      selection: [null, null],
      localSlot: 0,
    });
    const stage = run(TO_BATTLE.slice(0, 3));
    expect(screenModelFor(stage)).toEqual({
      id: 'stage_select',
      mode: 'pve',
      fighters: ['chef', 'worker'],
      selected: null,
      localSlot: 0,
    });
    expect(run([{ type: 'back' }, { type: 'back' }, { type: 'back' }], stage).screen).toBe('title');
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
      run([
        { type: 'open_mode_select' },
        { type: 'select_mode', mode: 'pvp', aiDifficulty: null },
        { type: 'lan_connected', localSlot: 1 },
      ]),
      run(TO_BATTLE),
    ];
    for (const state of states) {
      expect(reduceFlow(state, { type: 'showroom_viewport', rect })).toBe(state);
      expect(reduceFlow(state, { type: 'showroom_viewport', rect: null })).toBe(state);
    }
  });
});

describe('區網對戰流程（mode pvp = LAN）', () => {
  const LOBBY: readonly FlowEvent[] = [
    { type: 'open_mode_select' },
    { type: 'select_mode', mode: 'pvp', aiDifficulty: 'basic' },
  ];
  const lobby = run(LOBBY);
  const roomAs = (localSlot: 0 | 1): FlowState => reduceFlow(lobby, { type: 'lan_connected', localSlot });
  const START: FlowEvent = { type: 'lan_match_start', fighters: ['chef', 'police'], stageId: 'kitchen', seed: 777 };
  const battleAs = (localSlot: 0 | 1): FlowState =>
    run(
      [{ type: 'lan_goto', screen: 'stage_select', fighters: ['chef', 'police'] }, START, { type: 'battle_loaded' }],
      roomAs(localSlot),
    );

  it('模式選擇選區網對戰 → lan_lobby（不帶 AI 難度、不沿用舊選角）；返回回模式選擇', () => {
    expect(lobby).toMatchObject({ screen: 'lan_lobby', mode: 'pvp', aiDifficulty: null, fighters: [null, null], localSlot: 0 });
    expect(screenModelFor(lobby)).toBeNull(); // 大廳模型由 app 帶入 LanLobbyModel
    expect(isLanFlow(lobby)).toBe(true);
    expect(isLanRoom(lobby)).toBe(false);
    expect(usesShowroom('lan_lobby')).toBe(false);
    expect(isBattleScreen('lan_lobby')).toBe(false);
    const back = reduceFlow(lobby, { type: 'back' });
    expect(back.screen).toBe('mode_select');
    expect(isLanFlow(back)).toBe(false);
    // 上一場 PvE 的選角不會帶進區網房間。
    const afterPve = run([...TO_BATTLE, { type: 'to_title' }, ...LOBBY]);
    expect(afterPve.fighters).toEqual([null, null]);
  });

  it('連線後進選角並帶入 localSlot（房主 0、加入方 1）；大廳以外的畫面不接受 lan_connected', () => {
    for (const slot of [0, 1] as const) {
      const room = roomAs(slot);
      expect(room).toMatchObject({ screen: 'character_select', mode: 'pvp', localSlot: slot, fighters: [null, null] });
      expect(screenModelFor(room)).toEqual({
        id: 'character_select',
        mode: 'pvp',
        aiDifficulty: null,
        selection: [null, null],
        localSlot: slot,
      });
      expect(isLanRoom(room)).toBe(true);
    }
    expect(reduceFlow(INITIAL_FLOW, { type: 'lan_connected', localSlot: 1 })).toBe(INITIAL_FLOW);
    const pve = run(TO_BATTLE.slice(0, 2));
    expect(reduceFlow(pve, { type: 'lan_connected', localSlot: 1 })).toBe(pve);
  });

  it('房間內 UI 的確認／返回／再戰不直接換頁（加入方的 back 也不換頁），只接受 lan_* 系統事件', () => {
    for (const slot of [0, 1] as const) {
      const room = roomAs(slot);
      expect(reduceFlow(room, { type: 'confirm_fighters', fighters: ['chef', 'police'] })).toBe(room);
      expect(reduceFlow(room, { type: 'back' })).toBe(room);
      const stage = reduceFlow(room, { type: 'lan_goto', screen: 'stage_select', fighters: ['chef', 'police'] });
      expect(stage).toMatchObject({ screen: 'stage_select', fighters: ['chef', 'police'], localSlot: slot });
      expect(screenModelFor(stage)).toEqual({
        id: 'stage_select',
        mode: 'pvp',
        fighters: ['chef', 'police'],
        selected: null,
        localSlot: slot,
      });
      expect(reduceFlow(stage, { type: 'back' })).toBe(stage);
      expect(reduceFlow(stage, { type: 'confirm_stage', stageId: 'kitchen' })).toBe(stage);
      expect(reduceFlow(stage, { type: 'lan_goto', screen: 'character_select' })).toMatchObject({
        screen: 'character_select',
        fighters: ['chef', 'police'],
      });
      const battle = battleAs(slot);
      expect(reduceFlow(battle, { type: 'toggle_pause' })).toBe(battle);
      const paused = reduceFlow(battle, { type: 'pause' });
      expect(paused.paused).toBe(true);
      for (const type of ['rematch', 'reselect_fighters', 'reselect_stage'] as const) {
        expect(reduceFlow(paused, { type })).toBe(paused);
        const result = reduceFlow(battle, { type: 'match_finished' });
        expect(reduceFlow(result, { type })).toBe(result);
      }
      expect(reduceFlow(paused, { type: 'resume' }).paused).toBe(false);
    }
  });

  it('lan_goto：缺角色不進選場地；同畫面不變；非區網流程忽略', () => {
    const room = roomAs(0);
    expect(reduceFlow(room, { type: 'lan_goto', screen: 'stage_select' })).toBe(room);
    expect(reduceFlow(room, { type: 'lan_goto', screen: 'character_select' })).toBe(room);
    expect(reduceFlow(lobby, { type: 'lan_goto', screen: 'stage_select', fighters: ['chef', 'chef'] })).toBe(lobby);
    const pve = run(TO_BATTLE.slice(0, 3));
    expect(reduceFlow(pve, { type: 'lan_goto', screen: 'character_select' })).toBe(pve);
    expect(reduceFlow(pve, START)).toBe(pve);
    expect(reduceFlow(pve, { type: 'lan_exit' })).toBe(pve);
  });

  it('match_start：選場地 → 載入（battleId+1、帶種子）→ battle_loaded 開打；畫面模型帶 localSlot', () => {
    const stage = reduceFlow(roomAs(1), { type: 'lan_goto', screen: 'stage_select', fighters: ['chef', 'police'] });
    const loading = reduceFlow(stage, START);
    expect(loading).toMatchObject({
      screen: 'loading',
      fighters: ['chef', 'police'],
      stageId: 'kitchen',
      matchSeed: 777,
      battleId: stage.battleId + 1,
      rematchId: stage.rematchId,
    });
    // 區網載入失敗不回選場地（由 lan_exit 回大廳）。
    expect(reduceFlow(loading, { type: 'battle_load_failed' })).toBe(loading);
    const battle = reduceFlow(loading, { type: 'battle_loaded' });
    expect(screenModelFor(battle)).toEqual({
      id: 'battle',
      mode: 'pvp',
      aiDifficulty: null,
      fighters: ['chef', 'police'],
      stageId: 'kitchen',
      localSlot: 1,
    });
  });

  it('match_start 的角色為最終值：加入方仍在選角（解除鎖定競態）也直接載入', () => {
    const loading = reduceFlow(roomAs(1), START);
    expect(loading).toMatchObject({ screen: 'loading', fighters: ['chef', 'police'], stageId: 'kitchen', matchSeed: 777 });
  });

  it('再戰：結算或對戰中收到同組合 match_start → rematchId+1、換新種子、不重新載入；組合不同則重新載入', () => {
    const battle = battleAs(0);
    const result = reduceFlow(battle, { type: 'match_finished' });
    for (const from of [result, reduceFlow(battle, { type: 'pause' })]) {
      const again = reduceFlow(from, { ...START, seed: 888 } as FlowEvent);
      expect(again).toMatchObject({
        screen: 'battle',
        paused: false,
        matchSeed: 888,
        rematchId: from.rematchId + 1,
        battleId: from.battleId,
      });
    }
    const other = reduceFlow(result, { type: 'lan_match_start', fighters: ['chef', 'police'], stageId: 'warehouse', seed: 5 });
    expect(other).toMatchObject({ screen: 'loading', stageId: 'warehouse', battleId: result.battleId + 1, rematchId: result.rematchId });
    // 載入中又收到 match_start：以最新的為準重新載入。
    const loading = run([{ type: 'lan_goto', screen: 'stage_select', fighters: ['chef', 'police'] }, START], roomAs(0));
    expect(reduceFlow(loading, { ...START, seed: 9 } as FlowEvent)).toMatchObject({
      screen: 'loading',
      matchSeed: 9,
      battleId: loading.battleId + 1,
    });
  });

  it('結算後房主權威換頁：重新選角／更換場地（保留角色）；對戰畫面中（match_end 演出）收到也接受', () => {
    const battle = battleAs(1);
    const result = reduceFlow(battle, { type: 'match_finished' });
    for (const from of [battle, result]) {
      expect(reduceFlow(from, { type: 'lan_goto', screen: 'character_select' })).toMatchObject({
        screen: 'character_select',
        fighters: ['chef', 'police'],
        localSlot: 1,
        paused: false,
      });
      expect(reduceFlow(from, { type: 'lan_goto', screen: 'stage_select' })).toMatchObject({
        screen: 'stage_select',
        fighters: ['chef', 'police'],
        stageId: 'kitchen',
      });
    }
  });

  it('lan_exit 可從任何房間畫面觸發，固定回 lan_lobby、解除暫停、localSlot 歸 0；大廳內再收到不變', () => {
    const room = roomAs(1);
    const stage = reduceFlow(room, { type: 'lan_goto', screen: 'stage_select', fighters: ['chef', 'police'] });
    const loading = reduceFlow(stage, START);
    const battle = reduceFlow(loading, { type: 'battle_loaded' });
    const paused = reduceFlow(battle, { type: 'pause' });
    const result = reduceFlow(battle, { type: 'match_finished' });
    for (const from of [room, stage, loading, battle, paused, result]) {
      const exited = reduceFlow(from, { type: 'lan_exit' });
      expect(exited).toMatchObject({
        screen: 'lan_lobby',
        mode: 'pvp',
        paused: false,
        localSlot: 0,
        matchSeed: null,
        fighters: [null, null],
        stageId: null,
      });
      expect(exited.battleId).toBe(from.battleId);
      expect(reduceFlow(exited, { type: 'lan_exit' })).toBe(exited);
    }
  });

  it('回標題：localSlot 與種子歸零；之後的 PvE 不受區網殘留影響', () => {
    const title = reduceFlow(battleAs(1), { type: 'to_title' });
    expect(title).toMatchObject({ screen: 'title', paused: false, localSlot: 0, matchSeed: null });
    const pve = run([{ type: 'open_mode_select' }, { type: 'select_mode', mode: 'pve', aiDifficulty: 'basic' }], title);
    expect(pve).toMatchObject({ screen: 'character_select', mode: 'pve', fighters: [null, null], localSlot: 0 });
    expect(reduceFlow(pve, { type: 'confirm_fighters', fighters: ['chef', 'worker'] }).screen).toBe('stage_select');
  });

  it('lan_* UI 意圖本身不改變流程（由 lan 控制器處理）', () => {
    const intents: FlowEvent[] = [
      { type: 'lan_create' },
      { type: 'lan_join' },
      { type: 'lan_submit_code', text: 'AR1O.x' },
      { type: 'lan_regenerate' },
      { type: 'lan_reset' },
      { type: 'lan_leave' },
      { type: 'lan_select_cursor', fighterId: 'chef' },
      { type: 'lan_select_lock', fighterId: 'chef', locked: true },
      { type: 'lan_stage_cursor', stageId: 'kitchen' },
    ];
    for (const state of [INITIAL_FLOW, lobby, roomAs(0), battleAs(1)]) {
      for (const intent of intents) expect(reduceFlow(state, intent)).toBe(state);
    }
  });
});
