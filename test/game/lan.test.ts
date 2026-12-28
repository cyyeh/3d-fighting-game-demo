import { describe, expect, it } from 'vitest';
import { NetError, hashMatchState } from '../../src/net/index';
import { GUEST_SEAT_INDICES, type BattleFormat, type MatchState } from '../../src/types/combat';
import { buildMatchSummary, createMatchStats } from '../../src/game/summary';
import {
  LAN_WAIT_HINT_STEPS,
  LAN_READY_TIMEOUT_MS,
  resolveSubmittedCode,
} from '../../src/game/lan';
import { createLanRig, scriptedInput, type LanRig, type Side } from './lanHarness';

const both = (rig: LanRig): Side[] => [rig.host, rig.guest];
const screens = (rig: LanRig): string[] => both(rig).map((side) => side.flow.screen);

/** 兩端都在對戰畫面並完成握手的房間。 */
async function battleRig(options: Parameters<typeof createLanRig>[0] = {}): Promise<LanRig> {
  const rig = createLanRig(options);
  await rig.connect();
  rig.startSelect();
  rig.lockFighters();
  await rig.startBattle();
  expect(screens(rig)).toEqual(['battle', 'battle']);
  return rig;
}

function expectNoLeak(rig: LanRig): void {
  // 送達中的訊息也掛在同一個手動時鐘上：先讓它們到期。
  rig.advance(rig.delayMs + 1);
  expect(rig.rtc.clock.activeTimerCount).toBe(0);
  for (const pc of rig.rtc.pcs) {
    expect(pc.closeCount).toBeGreaterThanOrEqual(1);
    expect(pc.listenerCount).toBe(0);
    expect(pc.dataChannel?.listenerCount ?? 0).toBe(0);
  }
}

describe('連線碼擷取（resolveSubmittedCode）', () => {
  it('接受純連線碼、被空白或換行切斷的連線碼，以及夾在網址／文字中的連線碼', async () => {
    const rig = createLanRig();
    rig.host.intent({ type: 'open_mode_select' });
    rig.host.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
    rig.host.intent({ type: 'lan_create' });
    await rig.settle();
    const offer = rig.host.lobby.localCode ?? '';
    expect(offer.startsWith('AR1O.')).toBe(true);

    expect(resolveSubmittedCode(offer, 'offer')).toEqual({ ok: true, code: offer });
    const wrapped = `${offer.slice(0, 40)}\n ${offer.slice(40, 90)}\r\n${offer.slice(90)}  `;
    expect(resolveSubmittedCode(wrapped, 'offer')).toEqual({ ok: true, code: offer });
    expect(resolveSubmittedCode(`加入我的房間：https://example.test/play#${offer} 快來`, 'offer')).toEqual({ ok: true, code: offer });

    expect(resolveSubmittedCode('   ', 'offer')).toEqual({ ok: false, error: 'code_empty' });
    expect(resolveSubmittedCode('hello world', 'offer')).toEqual({ ok: false, error: 'code_malformed' });
    expect(resolveSubmittedCode(offer, 'answer')).toEqual({ ok: false, error: 'code_wrong_role' });
    expect(resolveSubmittedCode(`看這個 ${offer.slice(0, -6)}`, 'offer')).toEqual({ ok: false, error: 'code_checksum_mismatch' });
    rig.dispose();
  });
});

describe('區網大廳', () => {
  it('非區網時的除錯快照：role null、idle、none，欄位齊全', () => {
    const rig = createLanRig();
    expect(rig.host.lan.snapshot()).toEqual({
      role: null,
      localSlot: 0,
      connectionState: 'idle',
      dataChannelState: 'none',
      rttMs: null,
      inputDelayFrames: 3,
      waitingRemote: false,
      desynced: false,
      pausedBy: null,
      lastSyncedTick: null,
      lobbyStep: 'choose',
      localCode: null,
      matchId: null,
      lastError: null,
      room: null,
    });
    expect(rig.host.lobby).toEqual({ step: 'choose', role: null, localCode: null, expects: null, error: null });
    expect(rig.host.status).toBeNull();
    expect(rig.host.lan.driver).toBeNull();
    // 非區網流程不啟動房間控制器。
    expect(rig.host.lan.handleIntent({ type: 'lan_create' })).toBe(false);
    expect(rig.host.lan.handleIntent({ type: 'open_mode_select' })).toBe(false);
    expect(rig.host.lobby.step).toBe('choose');
    rig.dispose();
  });

  it('連線碼貼錯／貼反是可恢復錯誤：步驟與房間保留（不重建 peer），改貼正確的碼即可連線', async () => {
    const rig = createLanRig();
    const { host, guest } = rig;
    for (const side of both(rig)) {
      side.intent({ type: 'open_mode_select' });
      side.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
    }
    host.intent({ type: 'lan_create' });
    await rig.settle();
    const offer = host.lobby.localCode ?? '';

    guest.intent({ type: 'lan_join' });
    guest.intent({ type: 'lan_submit_code', text: '' });
    expect(guest.lobby).toMatchObject({ step: 'guest_scan', expects: 'offer' });
    expect(guest.lobby.error).toMatchObject({ code: 'code_empty', category: 'code', recoverable: true, phase: 'lobby' });
    guest.intent({ type: 'lan_submit_code', text: 'not a code' });
    expect(guest.lobby.error).toMatchObject({ code: 'code_malformed', recoverable: true });
    expect(guest.lobby.error?.message.length).toBeGreaterThan(0);
    expect(guest.lan.snapshot().lastError).toBe('code_malformed');
    expect(guest.pcs).toHaveLength(0); // 錯碼不建立 RTCPeerConnection
    guest.intent({ type: 'lan_submit_code', text: offer });
    await rig.settle();
    expect(guest.lobby).toMatchObject({ step: 'guest_answer', error: null });
    const answer = guest.lobby.localCode ?? '';

    // 房主把自己的 Offer 貼回去（貼反）與貼到截斷的碼。
    host.intent({ type: 'lan_submit_code', text: offer });
    expect(host.lobby).toMatchObject({ step: 'host_offer', localCode: offer, expects: 'answer' });
    expect(host.lobby.error).toMatchObject({ code: 'code_wrong_role', recoverable: true, phase: 'lobby' });
    host.intent({ type: 'lan_submit_code', text: answer.slice(0, -5) });
    expect(host.lobby.error).toMatchObject({ code: 'code_checksum_mismatch', recoverable: true });
    expect(host.pcs).toHaveLength(1);
    expect(host.pcs[0]?.closeCount).toBe(0);
    expect(host.flow.screen).toBe('lan_lobby');

    host.intent({ type: 'lan_submit_code', text: answer });
    expect(host.lobby.error).toBeNull();
    await rig.settle();
    expect(screens(rig)).toEqual(['lan_lobby', 'lan_lobby']);
    expect(host.lan.snapshot().lastError).toBeNull();
    rig.dispose();
    expectNoLeak(rig);
  });

  it('重新產生：房主換新 Offer、加入方以同一份 Offer 換新 Answer，舊 peer 立即釋放；重設回到 choose', async () => {
    const rig = createLanRig();
    const { host, guest } = rig;
    for (const side of both(rig)) {
      side.intent({ type: 'open_mode_select' });
      side.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
    }
    host.intent({ type: 'lan_create' });
    await rig.settle();
    host.intent({ type: 'lan_regenerate' });
    expect(host.lobby).toMatchObject({ step: 'host_gathering', localCode: null });
    expect(host.pcs[0]?.closeCount).toBe(1);
    await rig.settle();
    expect(host.lobby.step).toBe('host_offer');
    expect(host.pcs).toHaveLength(2);

    guest.intent({ type: 'lan_join' });
    guest.intent({ type: 'lan_submit_code', text: host.lobby.localCode ?? '' });
    await rig.settle();
    guest.intent({ type: 'lan_regenerate' });
    expect(guest.lobby.step).toBe('guest_gathering');
    expect(guest.pcs[0]?.closeCount).toBe(1);
    await rig.settle();
    expect(guest.lobby.step).toBe('guest_answer');
    expect(guest.pcs).toHaveLength(2);

    // 新 Answer 仍可與房主目前的 Offer 連線。
    host.intent({ type: 'lan_submit_code', text: guest.lobby.localCode ?? '' });
    await rig.settle();
    expect(screens(rig)).toEqual(['lan_lobby', 'lan_lobby']);

    // 收集途中重設：過期的 createLanHost 結果會被釋放，不會復活。
    const other = createLanRig();
    other.host.intent({ type: 'open_mode_select' });
    other.host.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
    other.host.intent({ type: 'lan_create' });
    other.host.intent({ type: 'lan_reset' });
    expect(other.host.lobby).toEqual({ step: 'choose', role: null, localCode: null, expects: null, error: null });
    await other.settle();
    expect(other.host.lobby.step).toBe('choose');
    expect(other.host.lan.snapshot()).toMatchObject({ connectionState: 'idle', dataChannelState: 'none', role: null });
    expectNoLeak(other);
    rig.dispose();
    expectNoLeak(rig);
  });

  it('從大廳返回模式選擇或回標題：釋放 peer 與計時器；再進大廳是全新的 choose', async () => {
    for (const leave of ['back', 'to_title'] as const) {
      const rig = createLanRig();
      const { host } = rig;
      host.intent({ type: 'open_mode_select' });
      host.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
      host.intent({ type: 'lan_create' });
      await rig.settle();
      host.intent({ type: leave });
      expect(host.flow.screen).toBe(leave === 'back' ? 'mode_select' : 'title');
      expect(host.lobby.step).toBe('choose');
      expectNoLeak(rig);
      if (leave === 'to_title') host.intent({ type: 'open_mode_select' });
      host.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
      expect(host.flow.screen).toBe('lan_lobby');
      expect(host.lobby).toEqual({ step: 'choose', role: null, localCode: null, expects: null, error: null });
      rig.dispose();
    }
  });

  it('連線逾時：failed（phase lobby、不可恢復），留在大廳；重設後可重來', async () => {
    const rig = createLanRig();
    const { host, guest } = rig;
    rig.autoLink = false;
    for (const side of both(rig)) {
      side.intent({ type: 'open_mode_select' });
      side.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
    }
    host.intent({ type: 'lan_create' });
    await rig.settle();
    guest.intent({ type: 'lan_join' });
    guest.intent({ type: 'lan_submit_code', text: host.lobby.localCode ?? '' });
    await rig.settle();
    host.intent({ type: 'lan_submit_code', text: guest.lobby.localCode ?? '' });
    await rig.settle();
    expect(host.lobby.step).toBe('host_connecting');
    rig.advance(15000);
    await rig.settle();
    expect(host.lobby.step).toBe('failed');
    expect(host.lobby.error).toMatchObject({ code: 'connect_timeout', category: 'network', recoverable: false, phase: 'lobby' });
    expect(host.flow.screen).toBe('lan_lobby');
    expect(host.lan.snapshot()).toMatchObject({ connectionState: 'closed', dataChannelState: 'closed', lastError: 'connect_timeout' });
    expect(host.pcs[0]?.closeCount).toBe(1);

    host.intent({ type: 'lan_reset' });
    expect(host.lobby).toEqual({ step: 'choose', role: null, localCode: null, expects: null, error: null });
    expect(host.lan.snapshot().lastError).toBeNull();
    rig.dispose();
    expectNoLeak(rig);
  });

  it('環境不支援 WebRTC 與雙方版本不同：failed 並帶對應錯誤碼', async () => {
    const unsupported = createLanRig({
      host: { createHost: () => { throw new NetError('webrtc_unsupported'); } },
    });
    unsupported.host.intent({ type: 'open_mode_select' });
    unsupported.host.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
    unsupported.host.intent({ type: 'lan_create' });
    await unsupported.settle();
    expect(unsupported.host.lobby).toMatchObject({ step: 'failed', role: 'host' });
    expect(unsupported.host.lobby.error).toMatchObject({ code: 'webrtc_unsupported', category: 'environment', recoverable: false });
    expect(unsupported.host.lan.snapshot().dataChannelState).toBe('closed');
    unsupported.dispose();

    const mismatch = createLanRig({ delayMs: 5, host: { build: 'index-aaa.js' }, guest: { build: 'index-bbb.js' } });
    await mismatch.connect();
    expect(screens(mismatch)).toEqual(['lan_lobby', 'lan_lobby']);
    for (const side of both(mismatch)) {
      expect(side.lobby.step).toBe('failed');
      expect(side.lobby.error).toMatchObject({ code: 'build_mismatch', category: 'protocol', phase: 'lobby' });
    }
    mismatch.dispose();
    expectNoLeak(mismatch);
  });
});

describe('雙端同步選角與選場地（房主權威）', () => {
  it('游標與鎖定即時同步到對手；只有本機欄位可操作，鎖定後游標不再移動', async () => {
    const rig = createLanRig({ delayMs: 5 });
    await rig.connect();
    rig.startSelect();
    const { host, guest } = rig;

    host.intent({ type: 'lan_select_cursor', fighterId: 'chef' });
    guest.intent({ type: 'lan_select_cursor', fighterId: 'police' });
    expect(guest.status?.remoteSelect).toEqual({ cursor: null, locked: false }); // 尚未送達
    rig.advance(6);
    expect(guest.status?.remoteSelect).toEqual({ cursor: 'chef', locked: false });
    expect(host.status?.remoteSelect).toEqual({ cursor: 'police', locked: false });

    guest.intent({ type: 'lan_select_lock', fighterId: 'boxer', locked: true });
    guest.intent({ type: 'lan_select_cursor', fighterId: 'barista' }); // 已鎖定：忽略
    rig.advance(6);
    expect(host.status?.remoteSelect).toEqual({ cursor: 'boxer', locked: true });
    expect(screens(rig)).toEqual(['character_select', 'character_select']);

    // 單機的一次確認在區網不生效。
    guest.intent({ type: 'confirm_fighters', fighters: ['chef', 'boxer'] });
    host.intent({ type: 'confirm_fighters', fighters: ['chef', 'boxer'] });
    expect(screens(rig)).toEqual(['character_select', 'character_select']);

    guest.intent({ type: 'lan_select_lock', fighterId: 'boxer', locked: false });
    rig.advance(6);
    expect(host.status?.remoteSelect).toEqual({ cursor: 'boxer', locked: false });
    rig.dispose();
  });

  it('雙方皆鎖定後由房主推進到選場地，角色依欄位排列（含鏡像同角色）', async () => {
    for (const [hostFighter, guestFighter] of [
      ['chef', 'police'],
      ['surgeon', 'surgeon'],
    ] as const) {
      const rig = createLanRig({ delayMs: 5 });
      await rig.connect();
      rig.startSelect();
      const { host, guest } = rig;
      host.intent({ type: 'lan_select_lock', fighterId: hostFighter, locked: true });
      rig.advance(6);
      expect(screens(rig)).toEqual(['character_select', 'character_select']);
      guest.intent({ type: 'lan_select_lock', fighterId: guestFighter, locked: true });
      expect(screens(rig)).toEqual(['character_select', 'character_select']); // 加入方不自行換頁
      rig.advance(6);
      expect(host.flow.screen).toBe('stage_select');
      rig.advance(6);
      expect(screens(rig)).toEqual(['stage_select', 'stage_select']);
      for (const side of both(rig)) expect(side.flow.fighters).toEqual([hostFighter, guestFighter]);
      rig.dispose();
    }
  });

  it('競態：加入方在房主換頁的同一刻解除鎖定 → 房主退回選角，兩端最終一致且可重新鎖定', async () => {
    const rig = createLanRig({ delayMs: 20 });
    await rig.connect();
    rig.startSelect();
    const { host, guest } = rig;
    guest.intent({ type: 'lan_select_lock', fighterId: 'police', locked: true });
    rig.advance(21);
    host.intent({ type: 'lan_select_lock', fighterId: 'chef', locked: true });
    expect(host.flow.screen).toBe('stage_select'); // 新名冊仍在路上
    guest.intent({ type: 'lan_select_lock', fighterId: 'police', locked: false });
    rig.advance(21);
    // 房主收到解除並發布新名冊，加入方收到後跟隨回選角。
    expect(host.flow.screen).toBe('character_select');
    rig.advance(100);
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    expect(host.status?.remoteSelect.locked).toBe(false);
    expect(guest.status?.remoteSelect.locked).toBe(true);

    rig.lockFighters('chef', 'boxer');
    rig.advance(100);
    expect(screens(rig)).toEqual(['stage_select', 'stage_select']);
    for (const side of both(rig)) expect(side.flow.fighters).toEqual(['chef', 'boxer']);
    rig.dispose();
  });

  it('競態：加入方解除後又立刻重新鎖定 → 兩端對彼此鎖定狀態的認知仍一致，依最後一份有效名冊前進', async () => {
    const rig = createLanRig({ delayMs: 20 });
    await rig.connect();
    rig.startSelect();
    const { host, guest } = rig;
    guest.intent({ type: 'lan_select_lock', fighterId: 'police', locked: true });
    rig.advance(21);
    host.intent({ type: 'lan_select_lock', fighterId: 'chef', locked: true });
    guest.intent({ type: 'lan_select_lock', fighterId: 'police', locked: false });
    guest.intent({ type: 'lan_select_lock', fighterId: 'courier', locked: true });
    rig.advance(200);
    expect(screens(rig)).toEqual(['stage_select', 'stage_select']);
    expect(host.status?.remoteSelect).toEqual({ cursor: 'courier', locked: true });
    expect(guest.status?.remoteSelect).toEqual({ cursor: 'chef', locked: true });
    expect(guest.flow.roomFighters).toEqual(['chef', 'courier']);
    rig.dispose();
  });

});

describe('match_start 與 match_ready 握手', () => {
  it('房主確認場地 → 雙端以同一份 match_start（角色、場地、種子、延遲幀）載入；雙方都就緒才同時開打', async () => {
    const rig = createLanRig({ delayMs: 5 });
    await rig.connect();
    rig.startSelect();
    rig.lockFighters('chef', 'police');
    rig.advance(20);
    const { host, guest } = rig;

    let releaseGuest: () => void = () => undefined;
    guest.loadGate = new Promise<void>((resolve) => {
      releaseGuest = resolve;
    });
    host.intent({ type: 'confirm_stage', stageId: 'warehouse' });
    rig.advance(6);
    expect(screens(rig)).toEqual(['loading', 'loading']);
    for (const side of both(rig)) {
      expect(side.flow).toMatchObject({ fighters: ['chef', 'police'], stageId: 'warehouse', battleId: 1 });
      expect(side.lan.snapshot()).toMatchObject({ matchId: 1, inputDelayFrames: 3, waitingRemote: false });
      expect(side.lan.driver).not.toBeNull();
    }
    expect(host.flow.matchSeed).toBe(guest.flow.matchSeed);
    expect(Number.isInteger(host.flow.matchSeed)).toBe(true);
    expect(guest.status?.stageCursor).toBe('warehouse');

    // 房主先載入完成：送出 match_ready 後等對手，不得先開打。
    await rig.settle();
    rig.advance(6);
    expect(host.session).not.toBeNull();
    expect(screens(rig)).toEqual(['loading', 'loading']);
    expect(host.status?.wait).toBe('loading');
    expect(host.lan.snapshot().waitingRemote).toBe(true);
    expect(guest.status?.wait).toBe('none');

    releaseGuest();
    await rig.settle();
    expect(guest.flow.screen).toBe('loading'); // 加入方等待房主廣播 room_go。
    rig.advance(12);
    expect(screens(rig)).toEqual(['battle', 'battle']);
    for (const side of both(rig)) {
      expect(side.status?.wait).toBe('none');
      expect(side.lan.snapshot().waitingRemote).toBe(false);
      expect(side.session?.config).toMatchObject({
        mode: 'pvp',
        fighters: ['chef', 'police'],
        stageId: 'warehouse',
        seed: host.flow.matchSeed,
        controllers: ['human', 'human'],
      });
    }
    rig.dispose();
    expectNoLeak(rig);
  });

});

describe('固定輸入延遲 Lockstep 對戰（兩端各跑一個真實模擬）', () => {
  const stateOf = (side: Side): MatchState => side.session?.state as unknown as MatchState;

  it('各機只送本機輸入；兩端逐 tick 推進到相同狀態，定期雜湊一致（即使兩端鏡頭 yaw 不同）', async () => {
    const rig = await battleRig({ delayMs: 4, host: { inputYaw: Math.PI }, guest: { inputYaw: 0.6 } });
    const { host, guest } = rig;
    // 房主持續往右走並出輕攻擊；加入方往上走並防禦（各自以自己的鏡頭方向解讀）。
    host.script = (tick) => scriptedInput(tick, { x: 1, y: 0 }, tick % 40 === 0 ? ['light'] : []);
    guest.script = (tick) => scriptedInput(tick, { x: 0, y: 1 }, tick % 55 === 0 ? ['heavy'] : []);

    rig.run(400);
    const hostState = stateOf(host);
    const guestState = stateOf(guest);
    expect(hostState.tick).toBeGreaterThan(350);
    expect(Math.abs(hostState.tick - guestState.tick)).toBeLessThanOrEqual(3);

    // 讓落後的一端追到同一個 tick 再比對完整狀態。
    for (let i = 0; i < 20 && stateOf(host).tick !== stateOf(guest).tick; i += 1) {
      const behind = stateOf(host).tick < stateOf(guest).tick ? host : guest;
      behind.frame();
      rig.advance(16);
    }
    expect(stateOf(host).tick).toBe(stateOf(guest).tick);
    expect(hashMatchState(stateOf(host))).toBe(hashMatchState(stateOf(guest)));
    expect(stateOf(host).phase).toBe('fighting');

    // 雙方都真的被自己的玩家操控過（離開出生點），且兩端看到的位置完全相同。
    for (const slot of [0, 1] as const) {
      const a = stateOf(host).fighters[slot].position;
      const b = stateOf(guest).fighters[slot].position;
      expect(a).toEqual(b);
    }
    const spawn = stateOf(host).fighters.map((fighter) => fighter.position.x);
    expect(spawn[0]).not.toBe(spawn[1]);

    for (const side of both(rig)) {
      const snapshot = side.lan.snapshot();
      expect(snapshot.desynced).toBe(false);
      expect(snapshot.lastSyncedTick).not.toBeNull();
      expect((snapshot.lastSyncedTick ?? 0) % 30).toBe(0);
      expect(snapshot.lastSyncedTick).toBeGreaterThanOrEqual(330);
      expect(snapshot.rttMs).toBe(8);
      expect(side.status?.rttMs).toBe(8);
      expect(side.flow.screen).toBe('battle');
    }
    rig.dispose();
    expectNoLeak(rig);
  });

  it('加入方（P2）的輸入確實驅動雙端模擬中的 P2，房主的輸入驅動 P1', async () => {
    const rig = await battleRig({ delayMs: 4 });
    const { host, guest } = rig;
    rig.run(200); // 進入 fighting
    const p1Before = { ...stateOf(host).fighters[0].position };
    const p2Before = { ...stateOf(host).fighters[1].position };

    guest.script = (tick) => scriptedInput(tick, { x: 1, y: 0 });
    rig.run(60);
    const p2Moved = Math.hypot(
      stateOf(host).fighters[1].position.x - p2Before.x,
      stateOf(host).fighters[1].position.z - p2Before.z,
    );
    const p1Moved = Math.hypot(
      stateOf(host).fighters[0].position.x - p1Before.x,
      stateOf(host).fighters[0].position.z - p1Before.z,
    );
    expect(p2Moved).toBeGreaterThan(0.5);
    expect(p1Moved).toBeLessThan(0.05);

    guest.script = (tick) => scriptedInput(tick, { x: 0, y: 0 });
    host.script = (tick) => scriptedInput(tick, { x: -1, y: 0 });
    const p1Mid = { ...stateOf(guest).fighters[0].position };
    rig.run(60);
    expect(
      Math.hypot(stateOf(guest).fighters[0].position.x - p1Mid.x, stateOf(guest).fighters[0].position.z - p1Mid.z),
    ).toBeGreaterThan(0.5);
    rig.dispose();
  });

  it('對手輸入延遲時不推進模擬；連續等待達門檻才顯示等待提示，輸入到齊後恢復並清除提示', async () => {
    const rig = await battleRig({ delayMs: 4 });
    const { host, guest } = rig;
    rig.run(60);
    const [channel] = rig.channels.slice(-1);
    expect(channel).toBeDefined();

    // 加入方的封包開始延遲 600 ms（房主這邊收不到新輸入）。
    if (channel) channel.guestDc.deliveryDelayMs = 600;
    const tickBefore = stateOf(host).tick;
    for (let i = 0; i < LAN_WAIT_HINT_STEPS - 2; i += 1) {
      host.frame();
      guest.frame();
      rig.advance(16);
    }
    // 只多跑完已收到輸入的那幾幀（輸入延遲 3 幀），之後停住；未達門檻前不顯示提示。
    expect(stateOf(host).tick - tickBefore).toBeLessThanOrEqual(4);
    const stalledAt = stateOf(host).tick;
    expect(host.lan.snapshot().waitingRemote).toBe(true);
    expect(host.status?.wait).toBe('none');

    for (let i = 0; i < 12; i += 1) {
      host.frame();
      guest.frame();
      rig.advance(16);
    }
    expect(stateOf(host).tick).toBe(stalledAt);
    expect(host.status?.wait).toBe('input');
    expect(host.flow.paused).toBe(false);

    // 延遲的封包送達後恢復推進，提示消失，兩端仍同步。
    if (channel) channel.guestDc.deliveryDelayMs = 4;
    rig.advance(700);
    rig.run(120);
    expect(stateOf(host).tick).toBeGreaterThan(stalledAt + 60);
    expect(host.status?.wait).toBe('none');
    expect(host.lan.snapshot()).toMatchObject({ waitingRemote: false, desynced: false });
    expect(guest.lan.snapshot().desynced).toBe(false);
    expect(screens(rig)).toEqual(['battle', 'battle']);
    rig.dispose();
  });
});


const roster = (side: Side) => side.lan.snapshot().room!;
const lock = (side: Side, fighterId = 'chef' as const) =>
  side.intent({ type: 'lan_select_lock', fighterId, locked: true });

describe('8 席名冊與房主權限', () => {
  it('逐席配對 1 到 7，房主可收合配對面板、重配與移除任一席', async () => {
    const rig = createLanRig();
    await rig.connect();
    const { host } = rig;
    host.intent({ type: 'lan_open_seat', seat: 4 });
    await rig.settle();
    const firstOffer = host.lobby.localCode;
    expect(roster(host).seats[4]?.state).toBe('offering');
    host.intent({ type: 'lan_close_pairing' });
    expect(host.lobby.step).toBe('room');
    host.intent({ type: 'lan_open_seat', seat: 4 });
    expect(host.lobby.localCode).toBe(firstOffer);
    host.intent({ type: 'lan_regenerate' });
    await rig.settle();
    expect(host.lobby.localCode).not.toBe(firstOffer);
    expect(host.pcs[1]?.closeCount).toBe(1);

    for (const seat of GUEST_SEAT_INDICES.slice(1)) {
      const peer = await rig.pair(seat);
      expect(roster(peer).selfSeat).toBe(seat);
      expect(peer.lobby.step).toBe('room');
    }
    for (const side of [host, ...rig.guests]) {
      expect(roster(side).seats).toHaveLength(8);
      expect(roster(side).memberCount).toBe(8);
      expect(roster(side).seats.every((seat) => seat.state === 'open')).toBe(true);
      expect(side.flow.screen).toBe('lan_lobby');
    }
    const removed = rig.guests[3]!;
    host.intent({ type: 'lan_release_seat', seat: 4 });
    expect(removed.lobby.error?.code).toBe('room_kicked');
    expect(roster(host).seats[4]?.state).toBe('empty');
    expect(roster(rig.guests[5]!).memberCount).toBe(7);
    const replacement = await rig.pair(4);
    expect(roster(replacement).selfSeat).toBe(4);
    expect(roster(host).memberCount).toBe(8);
    expect(rig.rtc.configs.every((config) => config.iceServers.length === 0)).toBe(true);
    rig.dispose();
    expectNoLeak(rig);
  });

  it('少於兩位參戰者或不合隊伍編制時阻擋開始，觀戰可在選角階段改為參戰', async () => {
    const rig = createLanRig();
    await rig.connect();
    const { host, guest } = rig;
    guest.intent({ type: 'lan_set_role', role: 'spectator' });
    expect(roster(host)).toMatchObject({ fighterCount: 1, spectatorCount: 1, lineupIssue: 'too_few_fighters', canStart: false });
    rig.startSelect();
    expect(screens(rig)).toEqual(['lan_lobby', 'lan_lobby']);
    guest.intent({ type: 'lan_set_role', role: 'fighter' });
    const observer = await rig.pair(3);
    observer.intent({ type: 'lan_set_role', role: 'spectator' });
    host.intent({ type: 'lan_set_format', format: 'team_2v2' });
    expect(roster(host).canStart).toBe(false);
    rig.startSelect();
    expect(host.flow.screen).toBe('lan_lobby');
    guest.intent({ type: 'lan_set_format', format: 'team_4v4' });
    expect(roster(host).format).toBe('team_2v2');
    host.intent({ type: 'lan_set_format', format: 'ffa' });
    rig.startSelect();
    lock(observer);
    expect(roster(host).seats[3]).toMatchObject({ role: 'spectator', locked: false });
    observer.intent({ type: 'lan_set_role', role: 'fighter' });
    lock(host);
    lock(guest);
    expect(host.flow.screen).toBe('character_select');
    lock(observer);
    expect(host.flow.screen).toBe('stage_select');
    expect(host.flow.roomFighters).toHaveLength(3);
    rig.dispose();
    expectNoLeak(rig);
  });

  it.each([
    ['team_2v2', 4], ['team_3v3', 6], ['team_4v4', 8],
  ] as const)('驗證 %s 隊伍並建立全員場次', async (format: BattleFormat, size) => {
    const rig = createLanRig();
    await rig.connect();
    const { host } = rig;
    for (const seat of GUEST_SEAT_INDICES.slice(1, size - 1)) await rig.pair(seat);
    host.intent({ type: 'lan_set_format', format });
    expect(roster(host).lineupIssue).toBe('teams_required');
    const sides = [host, ...rig.guests];
    for (const side of sides) side.intent({ type: 'lan_set_team', team: 0 });
    expect(roster(host).lineupIssue).toBe('team_size_mismatch');
    for (let i = size / 2; i < size; i++) sides[i]!.intent({ type: 'lan_set_team', team: 1 });
    expect(roster(host).canStart).toBe(true);
    rig.startSelect();
    for (const side of sides) lock(side);
    await rig.startBattle();
    expect(sides.every((side) => side.flow.screen === 'battle')).toBe(true);
    expect(host.session?.state.fighters).toHaveLength(size);
    expect(host.session?.config.teams).toEqual(sides.map((_, i) => i < size / 2 ? 0 : 1));
    rig.run(110);
    expect(rig.guests.at(-1)?.session?.state.fighters).toHaveLength(size);
    rig.dispose();
    expectNoLeak(rig);
  });
});

describe('房主權威模擬與對局生命週期', () => {
  it('3 位參戰＋觀戰端對接，遠端移動／目標切換生效，觀戰不建輸入也不送出輸入', async () => {
    const rig = createLanRig({ delayMs: 5 });
    await rig.connect();
    const third = await rig.pair(3);
    const spectator = await rig.pair(7);
    const { host, guest } = rig;
    spectator.intent({ type: 'lan_set_role', role: 'spectator' });
    rig.advance(11);
    rig.startSelect();
    for (const side of [host, guest, third]) lock(side);
    rig.advance(11);
    await rig.startBattle();
    expect(host.flow.room).toMatchObject({ slotSeats: [0, 1, 3], syncMode: 'host_snapshot', localSlot: 0 });
    expect(spectator.flow.room?.localSlot).toBeNull();
    expect(spectator.inputsCreated).toBe(0);
    expect(guest.inputsCreated).toBe(1);
    rig.run(110);
    const before = { ...host.session!.state.fighters[2]!.position };
    third.script = (tick) => ({ ...scriptedInput(tick, { x: -1, y: 0 }), targetSelect: 0 });
    rig.run(50);
    expect(host.session?.state.tick).toBe(160);
    expect(host.session?.state.fighters[2]?.targetSlot).toBe(0);
    expect(host.session?.state.fighters[2]?.position).not.toEqual(before);
    expect(spectator.session?.state.fighters[2]?.targetSlot).toBe(0);
    expect(roster(spectator).snapshotSeq).toBeGreaterThan(70);
    expect(roster(spectator).interpDelayTicks).toBeGreaterThanOrEqual(4);
    expect(roster(host).interpDelayTicks).toBeNull();
    expect(rig.channels[2]?.guestDc.sent.every((raw) => !raw.includes('"room_input"'))).toBe(true);
    expect(rig.channels[1]?.guestDc.sent.some((raw) => raw.includes('"room_input"'))).toBe(true);
    expect(spectator.events.filter((event) => event === 'round_fight')).toHaveLength(1);
    rig.dispose();
    expectNoLeak(rig);
  });

  it('房主觀戰時兩個非連續席位可參戰，觀戰端尚未載入不阻擋已就緒的參戰者', async () => {
    const rig = createLanRig();
    await rig.connect();
    const third = await rig.pair(4);
    const observer = await rig.pair(7);
    rig.host.intent({ type: 'lan_set_role', role: 'spectator' });
    observer.intent({ type: 'lan_set_role', role: 'spectator' });
    let release = () => {};
    observer.loadGate = new Promise<void>((resolve) => { release = resolve; });
    rig.startSelect();
    lock(rig.guest);
    lock(third);
    await rig.startBattle();
    expect(rig.host.flow.room).toMatchObject({ localSlot: null, slotSeats: [1, 4], syncMode: 'host_snapshot' });
    expect(rig.host.inputsCreated).toBe(0);
    expect(rig.host.flow.screen).toBe('battle');
    expect(observer.flow.screen).toBe('loading');
    rig.run(20);
    release();
    await rig.settle();
    rig.run(20);
    expect(observer.flow.screen).toBe('battle');
    expect(observer.session?.state.tick).toBeGreaterThan(25);
    expect(observer.inputsCreated).toBe(0);
    rig.dispose();
    expectNoLeak(rig);
  });

  it('席 3 斷線只淘汰對應 fighter slot；再次失去一位參戰者才結算，連線可賽後換位再戰', async () => {
    const rig = createLanRig();
    await rig.connect();
    const third = await rig.pair(3);
    const spectator = await rig.pair(7);
    spectator.intent({ type: 'lan_set_role', role: 'spectator' });
    const { host, guest } = rig;
    rig.startSelect();
    for (const side of [host, guest, third]) lock(side);
    await rig.startBattle();
    rig.run(110);
    third.intent({ type: 'lan_leave' });
    rig.run(12);
    expect(host.flow.screen).toBe('battle');
    expect(host.session?.state.phase).toBe('fighting');
    expect(roster(host).seats[3]).toMatchObject({ state: 'closed', fighterSlot: 2 });
    expect(spectator.session?.state.fighters[2]?.elimination?.reason).toBe('disconnect');
    guest.intent({ type: 'lan_leave' });
    rig.run(12);
    const final = host.session!.state;
    expect(final.phase).toBe('match_end');
    expect(spectator.session?.state.phase).toBe('match_end');
    expect(spectator.events.filter((event) => event === 'match_end')).toHaveLength(1);
    expect(buildMatchSummary(final, createMatchStats(3), host.flow.room).players.map((p) => p.seat)).toEqual([0, 1, 3]);
    host.dispatch({ type: 'match_finished' });
    spectator.dispatch({ type: 'match_finished' });
    spectator.intent({ type: 'lan_set_role', role: 'fighter' });
    expect(roster(host).seats[7]?.role).toBe('fighter');
    spectator.intent({ type: 'rematch' });
    expect(host.flow.screen).toBe('result');
    host.intent({ type: 'rematch' });
    expect(host.flow.screen).toBe('character_select');
    lock(host);
    lock(spectator);
    await rig.startBattle();
    expect(host.flow.room).toMatchObject({ localSlot: 0, slotSeats: [0, 7], syncMode: 'lockstep' });
    expect(spectator.flow.room?.localSlot).toBe(1);
    expect(spectator.pcs).toHaveLength(1);
    rig.run(16);
    expect(host.session?.state.tick).toBeGreaterThan(10);
    rig.dispose();
    expectNoLeak(rig);
  });

  it('參戰方 20 秒未就緒時僅移除該席並以斷線淘汰，房主仍可完成 2P 結算', async () => {
    const rig = createLanRig();
    await rig.connect();
    rig.startSelect();
    rig.lockFighters();
    let release = () => {};
    rig.guest.loadGate = new Promise<void>((resolve) => { release = resolve; });
    await rig.startBattle();
    expect(rig.host.flow.screen).toBe('loading');
    rig.advance(LAN_READY_TIMEOUT_MS);
    expect(rig.host.flow.screen).toBe('battle');
    expect(rig.guest.flow.screen).toBe('lan_lobby');
    release();
    await rig.settle();
    rig.run(110);
    expect(rig.host.session?.state.phase).toBe('match_end');
    expect(rig.host.session?.state.fighters[1].elimination?.reason).toBe('disconnect');
    expect(rig.guest.session).toBeNull();
    rig.dispose();
    expectNoLeak(rig);
  });

  it('房主離開後各加入方安全退回大廳，釋放對戰資源、連線與計時器', async () => {
    const rig = createLanRig({ delayMs: 5 });
    await rig.connect();
    const observer = await rig.pair(2);
    observer.intent({ type: 'lan_set_role', role: 'spectator' });
    rig.advance(11);
    rig.startSelect();
    rig.lockFighters();
    await rig.startBattle();
    rig.host.intent({ type: 'lan_leave' });
    rig.advance(11);
    for (const guest of rig.guests) {
      expect(guest.flow.screen).toBe('lan_lobby');
      expect(guest.lobby.error?.code).toBe('room_host_left');
      expect(guest.session).toBeNull();
      expect(guest.released).toContain('view');
    }
    expect(rig.host.session).toBeNull();
    expectNoLeak(rig);
    rig.dispose();
  });

  it('Lockstep 結算等加入方確認並送達在途封包，房主可單獨發起再戰', async () => {
    const rig = await battleRig({ delayMs: 9 });
    rig.run(155);
    rig.host.dispatch({ type: 'match_finished' });
    rig.guest.frame();
    rig.guest.dispatch({ type: 'match_finished' });
    rig.advance(30);
    expect(roster(rig.host).phase).toBe('result');
    expect(rig.guest.lobby.error).toBeNull();
    rig.guest.intent({ type: 'rematch' });
    expect(rig.host.flow.screen).toBe('result');
    rig.host.intent({ type: 'rematch' });
    rig.advance(10);
    await rig.settle();
    rig.advance(30);
    await rig.settle();
    expect(screens(rig)).toEqual(['battle', 'battle']);
    expect(rig.host.lan.snapshot().matchId).toBe(2);
    rig.run(70);
    expect(rig.host.lan.snapshot().lastSyncedTick).toBeGreaterThanOrEqual(60);
    rig.dispose();
    expectNoLeak(rig);
  });
});

describe('區網恢復與資源釋放', () => {
  it('加入方暫停鈕只開本機選單，房主暫停同步至各端，僅房主能恢復', async () => {
    const rig = await battleRig({ delayMs: 5 });
    const { host, guest } = rig;
    guest.intent({ type: 'pause' });
    expect(guest.lan.localPaused).toBe(true);
    expect(guest.flow.paused).toBe(false);
    expect(host.flow.paused).toBe(false);
    host.intent({ type: 'pause' });
    rig.advance(6);
    expect(both(rig).map((side) => side.flow.paused)).toEqual([true, true]);
    const tick = host.session?.state.tick;
    guest.intent({ type: 'resume' });
    rig.run(10);
    expect(host.session?.state.tick).toBe(tick);
    expect(guest.lan.localPaused).toBe(false);
    host.intent({ type: 'resume' });
    rig.advance(6);
    expect(both(rig).map((side) => side.flow.paused)).toEqual([false, false]);
    rig.run(10);
    expect(host.session?.state.tick).toBeGreaterThan(tick ?? 0);
    rig.dispose();
    expectNoLeak(rig);
  });

  it('雜湊不一致安全停戰，房主保留 desync 診斷', async () => {
    const rig = await battleRig({ delayMs: 5 });
    rig.run(45);
    const state = rig.host.session!.state as MatchState;
    state.fighters[0].hp -= 7;
    rig.run(60);
    expect(rig.host.lan.snapshot()).toMatchObject({ desynced: true, lastError: 'desync' });
    expect(screens(rig)).toEqual(['lan_lobby', 'lan_lobby']);
    expect(both(rig).every((side) => side.session === null)).toBe(true);
    rig.dispose();
    expectNoLeak(rig);
  });

  it('重設或釋放中的配對不會恢復已取消的房間', async () => {
    const rig = createLanRig();
    rig.openLobby(rig.host);
    rig.host.intent({ type: 'lan_create' });
    rig.host.intent({ type: 'lan_release_seat', seat: 1 });
    rig.host.intent({ type: 'lan_open_seat', seat: 1 });
    await rig.settle();
    expect(rig.host.lobby.step).toBe('host_offer');
    expect(rig.host.pcs[0]?.closeCount).toBe(1);
    rig.openLobby(rig.guest);
    rig.guest.intent({ type: 'lan_join' });
    rig.guest.intent({ type: 'lan_submit_code', text: rig.host.lobby.localCode! });
    rig.guest.intent({ type: 'lan_reset' });
    rig.host.lan.dispose();
    rig.host.lan.dispose();
    await rig.settle();
    expect(rig.guest.lobby.step).toBe('choose');
    expect(rig.host.lan.snapshot().room).toBeNull();
    expectNoLeak(rig);
    rig.dispose();
  });

  it('房主賽後回房間大廳，保留已連線的成員與可用席位', async () => {
    const rig = await battleRig();
    for (const side of both(rig)) side.dispatch({ type: 'match_finished' });
    expect(rig.host.status?.room?.phase).toBe('result');
    rig.host.intent({ type: 'lan_return_room' });
    expect(screens(rig)).toEqual(['lan_lobby', 'lan_lobby']);
    expect(both(rig).every((side) => side.session === null)).toBe(true);
    expect(roster(rig.host).memberCount).toBe(2);
    expect(roster(rig.guest).seats[1]?.locked).toBe(false);
    expect(roster(rig.guest).seats[1]?.fighterId).toBe('police');
    expect(rig.guest.pcs[0]?.closeCount).toBe(0);
    rig.dispose();
    expectNoLeak(rig);
  });
});
