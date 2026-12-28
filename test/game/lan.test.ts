import { describe, expect, it } from 'vitest';
import { NetError, hashMatchState } from '../../src/net/index';
import type { MatchState } from '../../src/types/combat';
import { INITIAL_FLOW } from '../../src/game/flow';
import {
  LAN_READY_TIMEOUT_MS,
  LAN_WAIT_HINT_STEPS,
  createLanController,
  resolveSubmittedCode,
} from '../../src/game/lan';
import { createLanRig, scriptedInput, type LanRig, type Side } from './lanHarness';

const both = (rig: LanRig): Side[] => [rig.host, rig.guest];
const screens = (rig: LanRig): string[] => both(rig).map((side) => side.flow.screen);

/** 兩端都在對戰畫面並完成握手的房間。 */
async function battleRig(options: Parameters<typeof createLanRig>[0] = {}): Promise<LanRig> {
  const rig = createLanRig(options);
  await rig.connect();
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
    });
    expect(rig.host.lobby).toEqual({ step: 'choose', role: null, localCode: null, expects: null, error: null });
    expect(rig.host.status).toBeNull();
    expect(rig.host.lan.driver).toBeNull();
    // 非區網流程：lan_* 意圖被吞掉，其餘照常交給流程。
    expect(rig.host.lan.handleIntent({ type: 'lan_create' })).toBe(true);
    expect(rig.host.lan.handleIntent({ type: 'open_mode_select' })).toBe(false);
    expect(rig.host.lobby.step).toBe('choose');
    rig.dispose();
  });

  it('建立房間 → Offer；加入房間 → 貼 Offer → Answer；房主貼 Answer → 雙方連線並進選角（localSlot 0／1）', async () => {
    const rig = createLanRig({ delayMs: 5 });
    const { host, guest } = rig;
    for (const side of both(rig)) {
      side.intent({ type: 'open_mode_select' });
      side.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
      expect(side.flow.screen).toBe('lan_lobby');
    }

    host.intent({ type: 'lan_create' });
    expect(host.lobby).toMatchObject({ step: 'host_gathering', role: 'host', localCode: null, expects: null });
    expect(host.lan.snapshot().connectionState).toBe('gathering');
    await rig.settle();
    expect(host.lobby).toMatchObject({ step: 'host_offer', role: 'host', expects: 'answer', error: null });
    expect(host.lobby.localCode?.startsWith('AR1O.')).toBe(true);
    expect(host.lan.snapshot()).toMatchObject({
      role: 'host',
      connectionState: 'awaiting_answer',
      dataChannelState: 'connecting',
      localCode: host.lobby.localCode,
    });

    guest.intent({ type: 'lan_join' });
    expect(guest.lobby).toMatchObject({ step: 'guest_scan', role: 'guest', localCode: null, expects: 'offer' });
    guest.intent({ type: 'lan_submit_code', text: `掃到的網址 https://example.test/#${host.lobby.localCode}` });
    expect(guest.lobby.step).toBe('guest_gathering');
    await rig.settle();
    expect(guest.lobby).toMatchObject({ step: 'guest_answer', expects: null, error: null });
    expect(guest.lobby.localCode?.startsWith('AR1A.')).toBe(true);
    expect(guest.lan.snapshot()).toMatchObject({ role: 'guest', connectionState: 'connecting', dataChannelState: 'connecting' });

    host.intent({ type: 'lan_submit_code', text: guest.lobby.localCode ?? '' });
    expect(host.lobby.step).toBe('host_connecting');
    expect(host.lan.snapshot().connectionState).toBe('connecting');
    await rig.settle();
    // DataChannel 已開、hello 握手還在路上：仍在大廳等待。
    expect(screens(rig)).toEqual(['lan_lobby', 'lan_lobby']);
    expect(host.lobby.step).toBe('host_connecting');
    rig.advance(6);

    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    expect(host.flow.localSlot).toBe(0);
    expect(guest.flow.localSlot).toBe(1);
    expect(host.lobby.step).toBe('connected');
    expect(host.status).toMatchObject({
      role: 'host',
      localSlot: 0,
      connection: 'open',
      inputDelayFrames: 3,
      remoteSelect: { cursor: null, locked: false },
      stageCursor: null,
      wait: 'none',
      pausedBy: null,
      votes: [null, null],
    });
    expect(guest.status).toMatchObject({ role: 'guest', localSlot: 1, connection: 'open' });
    expect(host.lan.snapshot()).toMatchObject({ connectionState: 'open', dataChannelState: 'open', localSlot: 0, localCode: null });
    expect(guest.lan.snapshot()).toMatchObject({ connectionState: 'open', dataChannelState: 'open', localSlot: 1 });
    // 先推狀態再換頁：UI 建立選角畫面時已拿到 LanStatus。
    expect(host.statuses.length).toBeGreaterThanOrEqual(1);
    expect(host.flowEvents.at(-1)).toEqual({ type: 'lan_connected', localSlot: 0 });
    // 連線碼只含區網直連資訊：factory 一律收到空的 iceServers。
    expect(rig.rtc.configs).toEqual([{ iceServers: [] }, { iceServers: [] }]);
    rig.dispose();
    expectNoLeak(rig);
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
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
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
    expect(screens(rig)).toEqual(['character_select', 'character_select']);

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
      host: { createHost: () => Promise.reject(new NetError('webrtc_unsupported')) },
    });
    unsupported.host.intent({ type: 'open_mode_select' });
    unsupported.host.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
    unsupported.host.intent({ type: 'lan_create' });
    await unsupported.settle();
    expect(unsupported.host.lobby).toMatchObject({ step: 'failed', role: 'host' });
    expect(unsupported.host.lobby.error).toMatchObject({ code: 'webrtc_unsupported', category: 'environment', recoverable: false });
    expect(unsupported.host.lan.snapshot().dataChannelState).toBe('none');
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
    const { host, guest } = rig;
    guest.intent({ type: 'lan_select_lock', fighterId: 'police', locked: true });
    rig.advance(21);
    host.intent({ type: 'lan_select_lock', fighterId: 'chef', locked: true });
    expect(host.flow.screen).toBe('stage_select'); // 房主已換頁，return_to 還在路上
    guest.intent({ type: 'lan_select_lock', fighterId: 'police', locked: false });
    rig.advance(21);
    // 加入方收到 return_to 時已解除：不跟進；房主收到解除：退回選角。
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    rig.advance(100);
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    expect(host.status?.remoteSelect.locked).toBe(false);
    expect(guest.status?.remoteSelect.locked).toBe(false);

    rig.lockFighters('chef', 'boxer');
    rig.advance(100);
    expect(screens(rig)).toEqual(['stage_select', 'stage_select']);
    for (const side of both(rig)) expect(side.flow.fighters).toEqual(['chef', 'boxer']);
    rig.dispose();
  });

  it('競態：加入方解除後又立刻重新鎖定 → 兩端對彼此鎖定狀態的認知仍一致，房主再鎖定即可前進', async () => {
    const rig = createLanRig({ delayMs: 20 });
    await rig.connect();
    const { host, guest } = rig;
    guest.intent({ type: 'lan_select_lock', fighterId: 'police', locked: true });
    rig.advance(21);
    host.intent({ type: 'lan_select_lock', fighterId: 'chef', locked: true });
    guest.intent({ type: 'lan_select_lock', fighterId: 'police', locked: false });
    guest.intent({ type: 'lan_select_lock', fighterId: 'courier', locked: true });
    rig.advance(200);
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    // 兩端都回到選角且鎖定全部清除：房主不會誤以為加入方（較早送出的重新鎖定）仍鎖定。
    expect(host.status?.remoteSelect).toEqual({ cursor: 'courier', locked: false });
    expect(guest.status?.remoteSelect.locked).toBe(false);

    // 房主單方鎖定不會前進（加入方的鎖定已清除）；加入方再鎖定後才一起進選場地。
    host.intent({ type: 'lan_select_lock', fighterId: 'chef', locked: true });
    rig.advance(200);
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    expect(guest.status?.remoteSelect).toEqual({ cursor: 'chef', locked: true });
    guest.intent({ type: 'lan_select_lock', fighterId: 'courier', locked: true });
    rig.advance(200);
    expect(screens(rig)).toEqual(['stage_select', 'stage_select']);
    for (const side of both(rig)) expect(side.flow.fighters).toEqual(['chef', 'courier']);
    rig.dispose();
  });

  it('選場地：房主游標即時同步給加入方（加入方唯讀）；返回由房主執行、加入方只能提出請求', async () => {
    const rig = createLanRig({ delayMs: 5 });
    await rig.connect();
    rig.lockFighters();
    rig.advance(20);
    const { host, guest } = rig;
    expect(screens(rig)).toEqual(['stage_select', 'stage_select']);

    host.intent({ type: 'lan_stage_cursor', stageId: 'warehouse' });
    expect(host.status?.stageCursor).toBe('warehouse');
    rig.advance(6);
    expect(guest.status?.stageCursor).toBe('warehouse');

    // 加入方不能移動場地游標、不能開戰。
    guest.intent({ type: 'lan_stage_cursor', stageId: 'kitchen' });
    guest.intent({ type: 'confirm_stage', stageId: 'kitchen' });
    rig.advance(20);
    expect(host.status?.stageCursor).toBe('warehouse');
    expect(guest.status?.stageCursor).toBe('warehouse');
    expect(screens(rig)).toEqual(['stage_select', 'stage_select']);

    // 加入方按返回：自己不換頁，等房主退回。
    guest.intent({ type: 'back' });
    expect(guest.flow.screen).toBe('stage_select');
    rig.advance(6);
    expect(host.flow.screen).toBe('character_select');
    rig.advance(6);
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    for (const side of both(rig)) {
      expect(side.flow.fighters).toEqual(['chef', 'police']); // 回選角時保留上一輪選擇作為初始游標
      expect(side.status?.remoteSelect.locked).toBe(false);
      expect(side.status?.stageCursor).toBeNull();
    }

    // 房主按返回：立即退回並通知加入方。
    rig.lockFighters('worker', 'boxer');
    rig.advance(20);
    expect(screens(rig)).toEqual(['stage_select', 'stage_select']);
    host.intent({ type: 'back' });
    expect(host.flow.screen).toBe('character_select');
    rig.advance(6);
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    rig.dispose();
  });

  it('選角畫面按返回＝離開房間：自己回大廳起點，對手顯示「對手已離開」', async () => {
    const rig = createLanRig({ delayMs: 5 });
    await rig.connect();
    const { host, guest } = rig;
    guest.intent({ type: 'back' });
    expect(guest.flow).toMatchObject({ screen: 'lan_lobby', localSlot: 0 });
    expect(guest.lobby).toEqual({ step: 'choose', role: null, localCode: null, expects: null, error: null });
    expect(guest.status).toBeNull();
    rig.advance(6);
    expect(host.flow.screen).toBe('lan_lobby');
    expect(host.lobby.step).toBe('failed');
    expect(host.lobby.error).toMatchObject({ code: 'peer_left', category: 'network', recoverable: false, phase: 'match' });
    expect(host.status).toBeNull();
    expect(host.statuses.at(-1)).toBeNull();
    expectNoLeak(rig);
    rig.dispose();
  });
});

describe('match_start 與 match_ready 握手', () => {
  it('房主確認場地 → 雙端以同一份 match_start（角色、場地、種子、延遲幀）載入；雙方都就緒才同時開打', async () => {
    const rig = createLanRig({ delayMs: 5 });
    await rig.connect();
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
    expect(guest.flow.screen).toBe('battle'); // 已收到房主的 ready，本機一就緒就開打
    rig.advance(6);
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

  it('對手遲遲沒有 match_ready：逾時後安全離場（peer_timeout、phase match），對手收到離開通知', async () => {
    const rig = createLanRig({ delayMs: 5 });
    await rig.connect();
    rig.lockFighters();
    rig.advance(20);
    const { host, guest } = rig;
    guest.loadGate = new Promise<void>(() => undefined); // 永遠載入不完
    host.intent({ type: 'confirm_stage', stageId: 'kitchen' });
    rig.advance(6);
    await rig.settle();
    expect(screens(rig)).toEqual(['loading', 'loading']);

    rig.advance(LAN_READY_TIMEOUT_MS - 1000);
    expect(screens(rig)).toEqual(['loading', 'loading']);
    rig.advance(2000);
    for (const side of both(rig)) {
      expect(side.flow.screen).toBe('lan_lobby');
      expect(side.lobby.step).toBe('failed');
      expect(side.lobby.error?.phase).toBe('match');
      expect(side.session).toBeNull();
    }
    // 兩端的逾時計時器同時到期：各自以 peer_timeout 離場。
    expect(host.lobby.error?.code).toBe('peer_timeout');
    expect(host.released).toEqual(['view', 'rig:chef:primary', 'rig:police:primary', 'stage:kitchen', 'input']);
    expectNoLeak(rig);
    rig.dispose();
  });

  it('本機素材載入失敗：釋放連線回大廳並說明原因；對手收到離開通知也回大廳', async () => {
    const rig = createLanRig({ delayMs: 5 });
    await rig.connect();
    rig.lockFighters();
    rig.advance(20);
    const { host, guest } = rig;
    guest.failNextLoad = true;
    host.intent({ type: 'confirm_stage', stageId: 'kitchen' });
    rig.advance(6);
    await rig.settle();
    expect(guest.flow.screen).toBe('lan_lobby');
    expect(guest.lobby.error).toMatchObject({ code: 'invalid_state', category: 'local', phase: 'match', recoverable: false });
    expect(guest.lobby.error?.message).toContain('載入失敗');
    expect(guest.session).toBeNull();
    rig.advance(6);
    expect(host.flow.screen).toBe('lan_lobby');
    expect(host.lobby.error).toMatchObject({ code: 'peer_left', phase: 'match' });
    expect(host.session).toBeNull();
    expect(host.released).toContain('view');
    expectNoLeak(rig);
    rig.dispose();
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

describe('同步暫停（雙方各一個旗標，只有暫停方能恢復）', () => {
  const tickOf = (side: Side): number => side.session?.state.tick ?? -1;

  it('任一方暫停 → 兩端同時停止推進並標示暫停者；對手不能代為恢復；雙方都暫停時要兩邊都恢復', async () => {
    const rig = await battleRig({ delayMs: 5 });
    const { host, guest } = rig;
    rig.run(90);

    guest.intent({ type: 'pause' }); // 觸控暫停鈕
    expect(guest.flow.paused).toBe(true);
    expect(guest.status?.pausedBy).toBe(1);
    rig.advance(6);
    expect(host.flow.paused).toBe(true);
    expect(host.status?.pausedBy).toBe(1);
    expect(host.lan.snapshot().pausedBy).toBe(1);
    expect(host.lan.localPaused).toBe(false);

    const frozen = [tickOf(host), tickOf(guest)];
    rig.run(30);
    expect([tickOf(host), tickOf(guest)]).toEqual(frozen);

    // 房主（非暫停方）按恢復：無效。
    host.intent({ type: 'resume' });
    rig.advance(6);
    expect(screens(rig)).toEqual(['battle', 'battle']);
    expect(both(rig).map((side) => side.flow.paused)).toEqual([true, true]);

    // 房主也按 Esc：變成雙方暫停。
    host.lan.togglePause();
    rig.advance(6);
    expect(both(rig).map((side) => side.status?.pausedBy)).toEqual(['both', 'both']);

    guest.intent({ type: 'resume' });
    rig.advance(6);
    expect(both(rig).map((side) => side.flow.paused)).toEqual([true, true]);
    expect(both(rig).map((side) => side.status?.pausedBy)).toEqual([0, 0]);

    host.lan.togglePause(); // 房主再按 Esc 恢復
    rig.advance(6);
    expect(both(rig).map((side) => side.flow.paused)).toEqual([false, false]);
    expect(both(rig).map((side) => side.status?.pausedBy)).toEqual([null, null]);

    rig.run(90);
    expect(tickOf(host)).toBeGreaterThan(frozen[0] ?? 0);
    expect(Math.abs(tickOf(host) - tickOf(guest))).toBeLessThanOrEqual(3);
    for (const side of both(rig)) expect(side.lan.snapshot().desynced).toBe(false);
    rig.dispose();
  });

  it('切頁隱藏／轉直向／WebGL context lost 都以本機暫停送出；match_end 演出期間不可暫停', async () => {
    const rig = await battleRig({ delayMs: 5 });
    const { host, guest } = rig;
    rig.run(30);
    for (const reason of ['hidden', 'orientation', 'context_lost'] as const) {
      guest.lan.requestPause(reason);
      guest.lan.requestPause(reason); // 重複要求不重送
      rig.advance(6);
      expect(both(rig).map((side) => side.status?.pausedBy)).toEqual([1, 1]);
      guest.intent({ type: 'resume' });
      rig.advance(6);
      expect(both(rig).map((side) => side.flow.paused)).toEqual([false, false]);
    }
    host.canPause = false;
    host.lan.requestPause('user');
    host.lan.togglePause();
    host.intent({ type: 'pause' });
    rig.advance(6);
    expect(both(rig).map((side) => side.flow.paused)).toEqual([false, false]);
    expect(host.lan.localPaused).toBe(false);
    rig.dispose();
  });

  it('暫停選單不提供再戰／換角／換場地（區網只有結算畫面可投票）；暫停中離開房間會通知對手', async () => {
    const rig = await battleRig({ delayMs: 5 });
    const { host, guest } = rig;
    rig.run(30);
    host.intent({ type: 'pause' });
    rig.advance(6);
    for (const type of ['rematch', 'reselect_fighters', 'reselect_stage'] as const) host.intent({ type });
    rig.advance(6);
    expect(screens(rig)).toEqual(['battle', 'battle']);
    expect(host.status?.votes).toEqual([null, null]);

    host.intent({ type: 'lan_leave' });
    expect(host.flow).toMatchObject({ screen: 'lan_lobby', paused: false });
    expect(host.lobby.step).toBe('choose');
    expect(host.session).toBeNull();
    rig.advance(6);
    expect(guest.flow).toMatchObject({ screen: 'lan_lobby', paused: false });
    expect(guest.lobby.error).toMatchObject({ code: 'peer_left', phase: 'match' });
    expect(guest.session).toBeNull();
    expectNoLeak(rig);
    rig.dispose();
  });
});

describe('結算投票：再戰、重新選角、更換場地', () => {
  async function resultRig(delayMs = 5): Promise<LanRig> {
    const rig = await battleRig({ delayMs });
    rig.run(60);
    for (const side of both(rig)) side.dispatch({ type: 'match_finished' });
    expect(screens(rig)).toEqual(['result', 'result']);
    return rig;
  }

  it('再戰需雙方同意：房主分發新 matchId 與新種子，兩端只重置不重新載入，握手後繼續同步', async () => {
    const rig = await resultRig();
    const { host, guest } = rig;
    const firstSeed = host.flow.matchSeed;
    const sessions = [host.session, guest.session];

    guest.intent({ type: 'rematch' });
    expect(guest.status?.votes).toEqual([null, 'rematch']);
    rig.advance(6);
    expect(host.status?.votes).toEqual([null, 'rematch']);
    expect(screens(rig)).toEqual(['result', 'result']);

    host.intent({ type: 'rematch' });
    rig.advance(20);
    expect(screens(rig)).toEqual(['battle', 'battle']);
    for (const side of both(rig)) {
      expect(side.flow).toMatchObject({ rematchId: 1, battleId: 1, paused: false });
      expect(side.lan.snapshot()).toMatchObject({ matchId: 2, desynced: false, lastSyncedTick: null });
      expect(side.status?.votes).toEqual([null, null]);
      expect(side.status?.wait).toBe('none');
      expect(side.session?.state.tick).toBe(0);
    }
    expect([host.session, guest.session]).toEqual(sessions); // 同一個 BattleSession（資源沿用）
    expect(host.flow.matchSeed).toBe(guest.flow.matchSeed);
    expect(host.flow.matchSeed).not.toBe(firstSeed);
    expect(host.session?.config.seed).toBe(host.flow.matchSeed);
    expect(guest.session?.config.seed).toBe(host.flow.matchSeed);

    host.script = (tick) => scriptedInput(tick, { x: 1, y: 0 });
    rig.run(200);
    expect(host.session?.state.tick).toBeGreaterThan(150);
    for (const side of both(rig)) {
      expect(side.lan.snapshot().desynced).toBe(false);
      expect(side.lan.snapshot().lastSyncedTick).toBeGreaterThanOrEqual(150);
    }
    rig.dispose();
    expectNoLeak(rig);
  });

  it('任一方選重新選角即由房主執行（鎖定清除、保留上一輪角色作為初始游標），並釋放對戰資源', async () => {
    const rig = await resultRig();
    const { host, guest } = rig;
    guest.intent({ type: 'reselect_fighters' });
    rig.advance(20);
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    for (const side of both(rig)) {
      expect(side.flow.fighters).toEqual(['chef', 'police']);
      expect(side.status?.remoteSelect.locked).toBe(false);
      expect(side.status?.votes).toEqual([null, null]);
      expect(side.session).toBeNull();
      expect(side.lan.driver).toBeNull();
      expect(side.lan.snapshot().matchId).toBeNull();
    }
    expect(host.released).toEqual(['view', 'rig:chef:primary', 'rig:police:primary', 'stage:kitchen', 'input']);
    rig.dispose();
  });

  it('任一方選更換場地即回選場地（角色保留）；房主再開戰會重新載入並用新的 matchId', async () => {
    const rig = await resultRig();
    const { host, guest } = rig;
    host.intent({ type: 'reselect_stage' });
    expect(host.flow.screen).toBe('stage_select');
    rig.advance(6);
    expect(screens(rig)).toEqual(['stage_select', 'stage_select']);
    for (const side of both(rig)) expect(side.flow.fighters).toEqual(['chef', 'police']);

    host.intent({ type: 'confirm_stage', stageId: 'warehouse' });
    rig.advance(6);
    await rig.settle();
    rig.advance(20);
    await rig.settle();
    expect(screens(rig)).toEqual(['battle', 'battle']);
    for (const side of both(rig)) {
      expect(side.flow).toMatchObject({ stageId: 'warehouse', battleId: 2 });
      expect(side.lan.snapshot().matchId).toBe(2);
    }
    rig.run(120);
    expect(guest.lan.snapshot().desynced).toBe(false);
    rig.dispose();
  });

  it('重新選角優先於更換場地；單方投再戰不會開局；過期對局的投票被忽略', async () => {
    const rig = await resultRig(20);
    const { host, guest } = rig;
    // 兩邊幾乎同時投不同選項：房主的重新選角生效。
    guest.intent({ type: 'reselect_stage' });
    host.intent({ type: 'reselect_fighters' });
    rig.advance(200);
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    rig.dispose();

    const other = await resultRig(20);
    // 加入方的更換場地先送達房主後才被房主的重新選角覆蓋：最終仍一致。
    other.guest.intent({ type: 'reselect_stage' });
    other.advance(21);
    expect(other.host.flow.screen).toBe('stage_select');
    other.advance(200);
    expect(screens(other)).toEqual(['stage_select', 'stage_select']);
    other.dispose();

    const third = await resultRig(5);
    third.host.intent({ type: 'rematch' });
    third.advance(50);
    expect(screens(third)).toEqual(['result', 'result']);
    expect(third.guest.status?.votes).toEqual(['rematch', null]);
    third.dispose();
  });
});

describe('斷線、心跳逾時與 desync：安全停戰並釋放資源', () => {
  it('desync：兩端都顯示「不同步」（不是「對手離開」），回大廳、清空對戰資源', async () => {
    const rig = await battleRig({ delayMs: 5 });
    const { host } = rig;
    rig.run(45);
    // 竄改房主端的模擬狀態（模擬浮點或邏輯分歧）。
    (host.session?.state as unknown as MatchState).fighters[0].hp -= 7;
    rig.run(60);

    for (const side of both(rig)) {
      expect(side.flow).toMatchObject({ screen: 'lan_lobby', paused: false, localSlot: 0 });
      expect(side.lobby.step).toBe('failed');
      expect(side.lobby.error).toMatchObject({ code: 'desync', category: 'sync', recoverable: false, phase: 'match' });
      expect(side.lobby.error?.message).toContain('不同步');
      expect(side.session).toBeNull();
      expect(side.status).toBeNull();
      expect(side.lan.driver).toBeNull();
      expect(side.lan.snapshot()).toMatchObject({
        desynced: true,
        lastError: 'desync',
        lobbyStep: 'failed',
        connectionState: 'closed',
        dataChannelState: 'closed',
        pausedBy: null,
        waitingRemote: false,
      });
      // 不同步之前最後一次雙方一致的雜湊幀仍保留供檢核。
      expect(side.lan.snapshot().lastSyncedTick).toBe(30);
      expect(side.released).toEqual(['view', 'rig:chef:primary', 'rig:police:primary', 'stage:kitchen', 'input']);
    }
    expectNoLeak(rig);

    // 返回大廳（重設）後可重新建立房間，不同步旗標清除。
    host.intent({ type: 'lan_reset' });
    expect(host.lan.snapshot()).toMatchObject({ desynced: false, lastError: null, lobbyStep: 'choose', lastSyncedTick: null });
    rig.dispose();
  });

  it('心跳逾時：對手完全沒有回應 → peer_timeout，停戰回大廳', async () => {
    const rig = await battleRig({ delayMs: 5 });
    const { host, guest } = rig;
    rig.run(30);
    const channel = rig.channels.at(-1);
    if (channel) {
      channel.guestDc.dropOutbound = true; // 加入方送出的封包全部遺失
      channel.hostDc.dropOutbound = true;
    }
    rig.run(450); // 7.2 秒
    for (const side of both(rig)) {
      expect(side.flow.screen).toBe('lan_lobby');
      expect(side.lobby.error).toMatchObject({ code: 'peer_timeout', category: 'network', phase: 'match' });
      expect(side.session).toBeNull();
    }
    expect(host.lan.snapshot()).toMatchObject({ desynced: false, lastError: 'peer_timeout' });
    expectNoLeak(rig);
    expect(guest.lan.handleIntent({ type: 'lan_reset' })).toBe(true);
    rig.dispose();
  });

  it('對手對戰中回標題（離開房間）：本機立即停戰、顯示對手已離開', async () => {
    const rig = await battleRig({ delayMs: 5 });
    const { host, guest } = rig;
    rig.run(30);
    guest.intent({ type: 'to_title' });
    expect(guest.flow.screen).toBe('title');
    expect(guest.session).toBeNull();
    expect(guest.lobby.step).toBe('choose');
    rig.advance(6);
    expect(host.flow.screen).toBe('lan_lobby');
    expect(host.lobby.error).toMatchObject({ code: 'peer_left', phase: 'match' });
    expect(host.session).toBeNull();
    expectNoLeak(rig);
    rig.dispose();
  });

  it('同步協定錯誤（幀號超出視窗）：立即停止並以對應錯誤碼離場', async () => {
    const rig = await battleRig({ delayMs: 5 });
    const { host, guest } = rig;
    rig.run(30);
    const channel = rig.channels.at(-1);
    channel?.hostDc.injectIncoming(
      JSON.stringify({ type: 'input_frame', matchId: 1, frame: 9000, move: [0, 0], buttons: 0, viewYaw: 0 }),
    );
    expect(host.flow.screen).toBe('lan_lobby');
    expect(host.lobby.error).toMatchObject({ code: 'lockstep_frame_out_of_window', category: 'sync', phase: 'match' });
    rig.advance(6);
    expect(guest.lobby.error).toMatchObject({ code: 'peer_left', phase: 'match' });
    // 舊對局（matchId 不符）的殘留輸入不影響下一場：另開一個房間驗證忽略行為。
    const other = await battleRig({ delayMs: 5 });
    other.run(10);
    other.channels
      .at(-1)
      ?.hostDc.injectIncoming(JSON.stringify({ type: 'input_frame', matchId: 99, frame: 9000, move: [0, 0], buttons: 0, viewYaw: 0 }));
    expect(other.host.flow.screen).toBe('battle');
    other.dispose();
    expectNoLeak(rig);
    rig.dispose();
  });
});

describe('生命週期與同步送達', () => {
  it('dispose：釋放 peer、Lockstep 與所有計時器，可重複呼叫；之後的意圖與回呼都不再生效', async () => {
    const rig = await battleRig({ delayMs: 5 });
    const { host, guest } = rig;
    rig.run(20);
    const statusCount = host.statuses.length;
    host.lan.dispose();
    host.lan.dispose();
    expect(host.lan.handleIntent({ type: 'lan_reset' })).toBe(false);
    expect(host.lan.driver).toBeNull();
    host.lan.requestPause('user');
    host.lan.notifyLocalReady();
    host.lan.syncPause();
    expect(host.statuses.length).toBe(statusCount);
    // 釋放時對手收到 leave。
    rig.advance(6);
    expect(guest.lobby.error).toMatchObject({ code: 'peer_left' });
    guest.lan.dispose();
    expectNoLeak(rig);
  });

  it('尚未連線就 dispose：收集途中的 peer 在完成後被釋放', async () => {
    const rig = createLanRig();
    rig.host.intent({ type: 'open_mode_select' });
    rig.host.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
    rig.host.intent({ type: 'lan_create' });
    rig.host.lan.dispose();
    await rig.settle();
    expectNoLeak(rig);
  });

  it('訊息同步送達（零延遲）也不會亂序：連線、選角、開戰、同步推進與再戰都成立', async () => {
    const rig = await battleRig({ delayMs: 0 });
    const { host, guest } = rig;
    host.script = (tick) => scriptedInput(tick, { x: 1, y: 0 }, tick % 30 === 0 ? ['light'] : []);
    guest.script = (tick) => scriptedInput(tick, { x: -1, y: 0 });
    rig.run(150);
    expect(host.session?.state.tick).toBeGreaterThan(140);
    expect(Math.abs((host.session?.state.tick ?? 0) - (guest.session?.state.tick ?? 0))).toBeLessThanOrEqual(3);
    for (const side of both(rig)) expect(side.lan.snapshot()).toMatchObject({ desynced: false, lastSyncedTick: 150 });

    for (const side of both(rig)) side.dispatch({ type: 'match_finished' });
    host.intent({ type: 'rematch' });
    guest.intent({ type: 'rematch' });
    expect(screens(rig)).toEqual(['battle', 'battle']);
    for (const side of both(rig)) expect(side.lan.snapshot().matchId).toBe(2);
    rig.run(90);
    expect(host.session?.state.tick).toBeGreaterThan(80);
    for (const side of both(rig)) expect(side.lan.snapshot().desynced).toBe(false);

    // 對戰中（非結算）投票無效；結算後重新選角、鎖定、返回在零延遲下同樣收斂。
    guest.intent({ type: 'reselect_fighters' });
    expect(screens(rig)).toEqual(['battle', 'battle']);
    for (const side of both(rig)) side.dispatch({ type: 'match_finished' });
    guest.intent({ type: 'reselect_fighters' });
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    rig.lockFighters('worker', 'boxer');
    expect(screens(rig)).toEqual(['stage_select', 'stage_select']);
    guest.intent({ type: 'back' });
    expect(screens(rig)).toEqual(['character_select', 'character_select']);
    rig.dispose();
    expectNoLeak(rig);
  });

  it('控制器不依賴全域計時器或 DOM：以注入的 timers 與 peer 工廠即可在 Node 建立', () => {
    const scheduled: number[] = [];
    const lan = createLanController(
      {
        createHost: () => Promise.reject(new NetError('webrtc_unsupported')),
        joinHost: () => Promise.reject(new NetError('webrtc_unsupported')),
        random: () => 1,
        build: '',
        timers: {
          setTimeout: (_callback, ms) => {
            scheduled.push(ms);
            return scheduled.length;
          },
          clearTimeout: () => undefined,
        },
      },
      {
        getFlow: () => INITIAL_FLOW,
        dispatch: () => undefined,
        onLobby: () => undefined,
        onStatus: () => undefined,
        canPause: () => false,
      },
    );
    expect(lan.connected).toBe(false);
    expect(lan.localPaused).toBe(false);
    expect(lan.snapshot().lobbyStep).toBe('choose');
    lan.dispose();
    expect(scheduled).toEqual([]);
  });
});
