import { describe, expect, it } from 'vitest';

import { createCombatSimulation, createMatchConfig } from '../../src/core';
import { GUEST_SEAT_INDICES } from '../../src/types/combat';
import type { GuestSeatIndex } from '../../src/types/combat';
import { neutralInput } from '../../src/types/input';
import {
  NetError,
  createLanHost,
  createLanRoomHost,
  createLockstepSession,
  hashMatchState,
  joinLanHost,
  joinLanRoom,
} from '../../src/net';
import type {
  LanCloseInfo,
  LanRoomGuest,
  RoomGuestMessage,
  RoomHostMessage,
} from '../../src/net';
import { createMockRtcHarness } from './mockRtc';
import type { MockDataChannel, MockPeerConnection } from './mockRtc';
import { makeMinimalSdp } from './sdpFixtures';

function makeUniqueSdpFactory(harness: ReturnType<typeof createMockRtcHarness>) {
  let counter = 0;
  return harness.createFactory(() => {
    counter += 1;
    const tag = String(counter).padStart(3, '0');
    return {
      offerSdp: makeMinimalSdp({
        kind: 'offer',
        ufrag: `HostU${tag}`,
        pwd: `HostPassword0123456789A${tag}`,
        candidates: [`1 1 udp 2122260223 192.168.1.${10 + (counter % 200)} ${50000 + counter} typ host generation 0`],
      }),
      answerSdp: makeMinimalSdp({
        kind: 'answer',
        ufrag: `GuesU${tag}`,
        pwd: `GuestPassword0123456789${tag}`,
        candidates: [`1 1 udp 2122260223 192.168.1.${50 + (counter % 200)} ${51000 + counter} typ host generation 0`],
      }),
    };
  });
}

function countLivePcs(pcs: readonly MockPeerConnection[]): number {
  return pcs.filter((pc) => pc.closeCount === 0).length;
}

describe('roomPeer（星狀 1 對 7 席位連線管理、不炸房、冪等釋放與 2P Lockstep）', () => {
  it('1 對 7 星狀連線：7 席同時 openSeat 碼各異、強制 iceServers:[]、亂序 acceptSeatAnswer 全數連通並廣播', async () => {
    const harness = createMockRtcHarness();
    const factory = makeUniqueSdpFactory(harness);
    const host = createLanRoomHost({ factory, timers: harness.clock, build: 'b8p' });

    expect(host.role).toBe('host');
    expect(host.seat).toBe(0);
    expect(host.disposed).toBe(false);
    expect(host.openSeats()).toEqual([]);
    // 同步建立時不得預建 PC
    expect(harness.pcs).toHaveLength(0);

    // 7 席同時 openSeat
    const offerCodes = await Promise.all(GUEST_SEAT_INDICES.map((seat) => host.openSeat(seat)));
    expect(new Set(offerCodes).size).toBe(7);
    for (const code of offerCodes) {
      expect(code.startsWith('AR1O.')).toBe(true);
    }

    const hostPcs = new Map<GuestSeatIndex, MockPeerConnection>();
    GUEST_SEAT_INDICES.forEach((seat, idx) => {
      expect(host.seatState(seat)).toBe('offering');
      hostPcs.set(seat, harness.pcs[idx]!);
    });
    expect(countLivePcs(harness.pcs)).toBe(7);

    // 7 位加入方建立 Answer
    const guests = new Map<GuestSeatIndex, LanRoomGuest>();
    const guestPcs = new Map<GuestSeatIndex, MockPeerConnection>();
    const guestMsgs = new Map<GuestSeatIndex, RoomHostMessage[]>();
    for (let i = 0; i < GUEST_SEAT_INDICES.length; i++) {
      const seat = GUEST_SEAT_INDICES[i]!;
      const pcBefore = harness.pcs.length;
      const guest = await joinLanRoom(offerCodes[i]!, { factory, timers: harness.clock, build: 'b8p' });
      expect(guest.localCode.startsWith('AR1A.')).toBe(true);
      expect(guest.seat).toBeNull();
      guests.set(seat, guest);
      guestPcs.set(seat, harness.pcs[pcBefore]!);
      const bucket: RoomHostMessage[] = [];
      guestMsgs.set(seat, bucket);
      guest.on('message', (m) => bucket.push(m));
    }

    // 驗證全部 14 次 factory.create 一律收到 { iceServers: [] }
    expect(harness.configs).toHaveLength(14);
    for (const cfg of harness.configs) {
      expect(cfg).toEqual({ iceServers: [] });
    }

    // 亂序 acceptSeatAnswer
    const hostOpened: GuestSeatIndex[] = [];
    const hostMsgs: Array<{ seat: GuestSeatIndex; msg: RoomGuestMessage }> = [];
    host.on('seat_open', (seat) => hostOpened.push(seat));
    host.on('message', (seat, msg) => hostMsgs.push({ seat, msg }));

    const acceptOrder: GuestSeatIndex[] = [5, 2, 7, 1, 6, 3, 4];
    for (const seat of acceptOrder) {
      const hPc = hostPcs.get(seat)!;
      const gPc = guestPcs.get(seat)!;
      const guest = guests.get(seat)!;
      hPc.behavior.onSetRemoteDescription = () => {
        harness.linkPeers(hPc, gPc);
      };
      const gOpen = guest.waitForOpen();
      await host.acceptSeatAnswer(seat, guest.localCode);
      const assigned = await gOpen;
      expect(assigned).toBe(seat);
      expect(guest.seat).toBe(seat);
      expect(host.seatState(seat)).toBe('open');
    }

    expect(hostOpened).toEqual(acceptOrder);
    expect(host.openSeats()).toEqual([1, 2, 3, 4, 5, 6, 7]);

    // 廣播送達全 7 席；filter 只送達奇數席位
    expect(host.broadcast({ type: 'room_stage', stageId: 'kitchen', confirmed: false })).toBe(7);
    expect(host.broadcast({ type: 'room_pause', paused: true, reason: 'user' }, (s) => s % 2 === 1)).toBe(4);
    for (const seat of GUEST_SEAT_INDICES) {
      const expectedCount = seat % 2 === 1 ? 2 : 1;
      expect(guestMsgs.get(seat)).toHaveLength(expectedCount);
    }

    // 各加入方回傳訊息，房主由連線得知來源席位
    for (const seat of GUEST_SEAT_INDICES) {
      expect(guests.get(seat)!.send({ type: 'room_set_role', role: seat <= 4 ? 'fighter' : 'spectator' })).toBe(true);
    }
    expect(hostMsgs.map((x) => x.seat)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    // 清理
    host.dispose();
    for (const guest of guests.values()) guest.dispose();
    expect(countLivePcs(harness.pcs)).toBe(0);
    expect(harness.clock.activeTimerCount).toBe(0);
  });

  it('錯誤 Answer 不關閉席位、regenerateSeat 使舊碼失效、非法／忙碌席位報錯、2P 與房間握手混用報 room_protocol_mismatch', async () => {
    const harness = createMockRtcHarness();
    const factory = makeUniqueSdpFactory(harness);
    const host = createLanRoomHost({ factory, timers: harness.clock });

    // 無效席位 0 / 8 → room_seat_invalid；joinLanRoom 錯碼不建 PC
    await expect(host.openSeat(0 as GuestSeatIndex)).rejects.toMatchObject({ code: 'room_seat_invalid' });
    await expect(host.openSeat(8 as GuestSeatIndex)).rejects.toMatchObject({ code: 'room_seat_invalid' });
    await expect(joinLanRoom('BAD_CODE', { factory, timers: harness.clock })).rejects.toMatchObject({
      code: 'code_malformed',
    });
    expect(harness.pcs).toHaveLength(0);

    const code1 = await host.openSeat(1);
    const oldPc = harness.pcs[0]!;
    // 重複 openSeat(1) → room_seat_busy，不新增 PC
    await expect(host.openSeat(1)).rejects.toMatchObject({ code: 'room_seat_busy' });
    expect(harness.pcs).toHaveLength(1);

    // 錯誤 Answer（貼 Offer 碼或空字串）只 reject，席位保持 offering 且 PC 未關閉
    await expect(host.acceptSeatAnswer(1, code1)).rejects.toMatchObject({ code: 'code_wrong_role' });
    await expect(host.acceptSeatAnswer(1, '')).rejects.toMatchObject({ code: 'code_empty' });
    expect(host.seatState(1)).toBe('offering');
    expect(oldPc.closeCount).toBe(0);

    // regenerateSeat 釋放舊 PC 並產生新碼（舊 PC closeCount = 1）
    const code1New = await host.regenerateSeat(1);
    expect(code1New).not.toBe(code1);
    expect(oldPc.closeCount).toBe(1);
    expect(oldPc.listenerCount).toBe(0);
    expect(host.seatState(1)).toBe('offering');
    expect(countLivePcs(harness.pcs)).toBe(1);

    // 房間房主與 2P 加入方混用 → 兩端皆以 room_protocol_mismatch 關閉
    const legacyGuest = await joinLanHost(code1New, { factory, timers: harness.clock });
    const newHostPc = harness.pcs[1]!;
    const legacyGuestPc = harness.pcs[2]!;
    const legacyCloses: LanCloseInfo[] = [];
    legacyGuest.on('close', (info) => legacyCloses.push(info));
    const seatCloses: Array<{ seat: GuestSeatIndex; info: LanCloseInfo }> = [];
    host.on('seat_closed', (seat, info) => seatCloses.push({ seat, info }));

    newHostPc.behavior.onSetRemoteDescription = () => {
      harness.linkPeers(newHostPc, legacyGuestPc, { delayMs: 5 });
    };
    const acceptCheck = expect(host.acceptSeatAnswer(1, legacyGuest.localCode)).rejects.toMatchObject({
      code: 'room_protocol_mismatch',
    });
    const waitCheck = expect(legacyGuest.waitForOpen()).rejects.toMatchObject({
      code: 'room_protocol_mismatch',
    });
    await Promise.resolve();
    harness.clock.advance(10);
    await acceptCheck;
    await waitCheck;
    expect(legacyCloses[0]?.code).toBe('room_protocol_mismatch');
    expect(seatCloses.at(-1)?.info.code).toBe('room_protocol_mismatch');

    // 反向：2P 房主與房間加入方混用 → 兩端亦報 room_protocol_mismatch
    const legacyHost = await createLanHost({ factory, timers: harness.clock });
    const roomGuest = await joinLanRoom(legacyHost.localCode, { factory, timers: harness.clock });
    const lhPc = harness.pcs[3]!;
    const rgPc = harness.pcs[4]!;
    lhPc.behavior.onSetRemoteDescription = () => harness.linkPeers(lhPc, rgPc, { delayMs: 5 });
    const lhCheck = expect(legacyHost.acceptAnswer(roomGuest.localCode)).rejects.toMatchObject({
      code: 'room_protocol_mismatch',
    });
    const rgCheck = expect(roomGuest.waitForOpen()).rejects.toMatchObject({
      code: 'room_protocol_mismatch',
    });
    await Promise.resolve();
    harness.clock.advance(10);
    await lhCheck;
    await rgCheck;

    host.dispose();
    legacyHost.dispose();
    legacyGuest.dispose();
    roomGuest.dispose();
    expect(countLivePcs(harness.pcs)).toBe(0);
    expect(harness.clock.activeTimerCount).toBe(0);
  });

  it('單端斷線不炸房：席位 3 心跳逾時、席位 5 ICE 失敗、席位 2 被踢除均不影響其餘席位，且席位 3 可重開成功', async () => {
    const harness = createMockRtcHarness();
    const factory = makeUniqueSdpFactory(harness);
    const host = createLanRoomHost({
      factory,
      timers: harness.clock,
      heartbeatIntervalMs: 1000,
      heartbeatTimeoutMs: 3500,
    });

    const hostPcs = new Map<GuestSeatIndex, MockPeerConnection>();
    const guestDcs = new Map<GuestSeatIndex, MockDataChannel>();
    const guests = new Map<GuestSeatIndex, LanRoomGuest>();
    const guestCloses = new Map<GuestSeatIndex, LanCloseInfo[]>();
    const guestReceived = new Map<GuestSeatIndex, RoomHostMessage[]>();

    const connectSeat = async (seat: GuestSeatIndex): Promise<void> => {
      const hPcIdx = harness.pcs.length;
      const offer = await host.openSeat(seat);
      const hPc = harness.pcs[hPcIdx]!;
      const gPcIdx = harness.pcs.length;
      const guest = await joinLanRoom(offer, {
        factory,
        timers: harness.clock,
        heartbeatIntervalMs: 1000,
        heartbeatTimeoutMs: 3500,
      });
      const gPc = harness.pcs[gPcIdx]!;
      let linked!: ReturnType<typeof harness.linkPeers>;
      hPc.behavior.onSetRemoteDescription = () => {
        linked = harness.linkPeers(hPc, gPc, { delayMs: 5 });
      };
      const gw = guest.waitForOpen();
      const ha = host.acceptSeatAnswer(seat, guest.localCode);
      await Promise.resolve();
      harness.clock.advance(15);
      await ha;
      await gw;

      hostPcs.set(seat, hPc);
      guestDcs.set(seat, linked.guestDc);
      guests.set(seat, guest);
      const closes: LanCloseInfo[] = [];
      const msgs: RoomHostMessage[] = [];
      guestCloses.set(seat, closes);
      guestReceived.set(seat, msgs);
      guest.on('close', (i) => closes.push(i));
      guest.on('message', (m) => msgs.push(m));
    };

    for (const seat of GUEST_SEAT_INDICES) {
      await connectSeat(seat);
    }
    expect(host.openSeats()).toEqual([1, 2, 3, 4, 5, 6, 7]);

    const seatClosedEvents: Array<{ seat: GuestSeatIndex; info: LanCloseInfo }> = [];
    host.on('seat_closed', (seat, info) => seatClosedEvents.push({ seat, info }));

    // 1. 席位 3 斷訊 → 心跳逾時，僅席位 3 關閉，其餘 6 席不受影響
    guestDcs.get(3)!.dropOutbound = true;
    harness.clock.advance(4000);
    expect(host.seatState(3)).toBe('empty');
    expect(host.openSeats()).toEqual([1, 2, 4, 5, 6, 7]);
    expect(seatClosedEvents).toHaveLength(1);
    expect(seatClosedEvents[0]!.seat).toBe(3);
    expect(seatClosedEvents[0]!.info.code).toBe('peer_timeout');

    // 其餘 6 席可照常收發訊息
    expect(host.broadcast({ type: 'room_seat_event', seat: 3, event: 'timeout' })).toBe(6);
    harness.clock.advance(10);
    for (const s of [1, 2, 4, 5, 6, 7] as GuestSeatIndex[]) {
      expect(guestReceived.get(s)!.some((m) => m.type === 'room_seat_event' && m.seat === 3)).toBe(true);
    }

    // 重開席位 3 並成功連入新加入方
    const oldGuest3 = guests.get(3)!;
    oldGuest3.dispose();
    await connectSeat(3);
    expect(host.seatState(3)).toBe('open');
    expect(host.openSeats()).toEqual([1, 2, 3, 4, 5, 6, 7]);

    // 2. 席位 5 ICE failed → 僅席位 5 關閉
    hostPcs.get(5)!.setIceConnectionState('failed');
    expect(host.seatState(5)).toBe('empty');
    expect(host.openSeats()).toEqual([1, 2, 3, 4, 6, 7]);
    expect(seatClosedEvents.at(-1)?.seat).toBe(5);
    expect(seatClosedEvents.at(-1)?.info.code).toBe('ice_failed');

    // 3. 踢除席位 2 → 加入方 2 收到 room_kicked，其餘 5 席正常
    host.releaseSeat(2, 'kick');
    harness.clock.advance(10);
    expect(host.seatState(2)).toBe('empty');
    expect(seatClosedEvents.at(-1)?.seat).toBe(2);
    expect(seatClosedEvents.at(-1)?.info.code).toBe('room_kicked');
    expect(guestCloses.get(2)![0]?.code).toBe('room_kicked');
    expect(host.openSeats()).toEqual([1, 3, 4, 6, 7]);

    // 4. 冪等 releaseSeat 與房主 dispose → 全體剩餘加入方收到 room_host_left，零殘留
    // 確認心跳期間已量測到各席位 RTT
    expect(host.seatRttMs(1)).toBeGreaterThanOrEqual(0);
    expect(guests.get(1)!.rttMs).toBeGreaterThanOrEqual(0);

    host.releaseSeat(2, 'kick'); // 重複釋放為 no-op
    host.dispose();
    host.dispose(); // 冪等
    guests.get(5)!.dispose();
    // 讓 mock 通道 5ms 在途投遞計時器排空
    harness.clock.advance(10);

    for (const s of [1, 3, 4, 6, 7] as GuestSeatIndex[]) {
      expect(guestCloses.get(s)![0]?.code).toBe('room_host_left');
      expect(guests.get(s)!.state).toBe('closed');
    }

    expect(countLivePcs(harness.pcs)).toBe(0);
    expect(harness.clock.activeTimerCount).toBe(0);
    for (const pc of harness.pcs) {
      expect(pc.closeCount).toBe(1);
      expect(pc.listenerCount).toBe(0);
      if (pc.dataChannel) {
        expect(pc.dataChannel.closeCount).toBe(1);
        expect(pc.dataChannel.listenerCount).toBe(0);
      }
    }
  });

  it('ICE 收集期間呼叫 releaseSeat / dispose 不會洩漏 PC 或計時器', async () => {
    const harness = createMockRtcHarness();
    const host = createLanRoomHost({
      factory: harness.createFactory({
        offerSdp: makeMinimalSdp({ kind: 'offer' }),
        gatheringMode: 'manual',
      }),
      timers: harness.clock,
    });

    const p1 = host.openSeat(1);
    const p2 = host.openSeat(2);
    await Promise.resolve();
    await Promise.resolve();

    host.releaseSeat(1, 'user');
    await expect(p1).rejects.toMatchObject({ code: 'disposed' });
    expect(host.seatState(1)).toBe('empty');

    host.dispose();
    await expect(p2).rejects.toMatchObject({ code: 'disposed' });
    expect(countLivePcs(harness.pcs)).toBe(0);
    expect(harness.clock.activeTimerCount).toBe(0);
    for (const pc of harness.pcs) {
      expect(pc.closeCount).toBe(1);
      expect(pc.listenerCount).toBe(0);
    }
  });

  it('2 人房間走 LockstepSession：room_match_start(lockstep) + room_go 後雙端逐幀雜湊一致', async () => {
    const harness = createMockRtcHarness();
    const factory = makeUniqueSdpFactory(harness);
    const host = createLanRoomHost({ factory, timers: harness.clock });

    const offer = await host.openSeat(1);
    const guest = await joinLanRoom(offer, { factory, timers: harness.clock });
    harness.pcs[0]!.behavior.onSetRemoteDescription = () => harness.linkPeers(harness.pcs[0]!, harness.pcs[1]!);
    const gw = guest.waitForOpen();
    await host.acceptSeatAnswer(1, guest.localCode);
    await gw;

    // 尚未 room_go 前不允許送 input_frame
    expect(() =>
      guest.send({
        type: 'input_frame',
        matchId: 1,
        frame: 1,
        move: [0, 0],
        buttons: 0,
        viewYaw: 32768,
      }),
    ).toThrowError(NetError);

    const hostSession = createLockstepSession({
      localSlot: 0,
      matchId: 1,
      inputDelayFrames: 3,
      hashIntervalFrames: 30,
    });
    const guestSession = createLockstepSession({
      localSlot: 1,
      matchId: 1,
      inputDelayFrames: 3,
      hashIntervalFrames: 30,
    });

    const matchConfig = createMatchConfig({
      mode: 'pvp',
      fighters: ['chef', 'boxer'],
      stageId: 'kitchen',
      seed: 123,
    });
    const hostSim = createCombatSimulation(matchConfig);
    const guestSim = createCombatSimulation(matchConfig);

    host.on('message', (_seat, msg) => {
      if (msg.type === 'input_frame' || msg.type === 'state_hash') {
        expect(hostSession.receive(msg).ok).toBe(true);
      }
    });
    guest.on('message', (msg) => {
      if (msg.type === 'input_frame' || msg.type === 'state_hash') {
        expect(guestSession.receive(msg).ok).toBe(true);
      }
    });

    // 開戰流程：room_match_start(lockstep) → room_ready → room_go
    expect(
      host.broadcast({
        type: 'room_match_start',
        matchId: 1,
        syncMode: 'lockstep',
        format: 'ffa',
        fighters: ['chef', 'boxer'],
        teams: null,
        slotSeats: [0, 1],
        stageId: 'kitchen',
        seed: 123,
        rules: { roundsToWin: 2, roundTimeSeconds: 60 },
        snapshotHz: 30,
        inputDelayFrames: 3,
        hashIntervalFrames: 30,
      }),
    ).toBe(1);
    expect(guest.send({ type: 'room_ready', matchId: 1 })).toBe(true);
    expect(host.broadcast({ type: 'room_go', matchId: 1 })).toBe(1);

    // 雙端各跑 180 幀 Lockstep
    for (let t = 1; t <= 180; t++) {
      if (hostSession.canSubmitLocal()) {
        const msg = hostSession.submitLocal(neutralInput(t), Math.PI);
        if (msg) expect(host.send(1, msg)).toBe(true);
      }
      if (guestSession.canSubmitLocal()) {
        const msg = guestSession.submitLocal(neutralInput(t), Math.PI * 0.75);
        if (msg) expect(guest.send(msg)).toBe(true);
      }

      const hStep = hostSession.advance();
      const gStep = guestSession.advance();
      expect(hStep.status).toBe('ready');
      expect(gStep.status).toBe('ready');
      if (hStep.status === 'ready' && gStep.status === 'ready') {
        hostSim.step(hStep.input);
        guestSim.step(gStep.input);
        const hHash = hashMatchState(hostSim.state);
        const gHash = hashMatchState(guestSim.state);
        expect(hHash).toBe(gHash);
        if (hStep.hashDue) {
          expect(host.send(1, hostSession.commitLocalHash(hStep.frame, hHash))).toBe(true);
        }
        if (gStep.hashDue) {
          expect(guest.send(guestSession.commitLocalHash(gStep.frame, gHash))).toBe(true);
        }
      }
    }

    expect(hostSession.desync).toBeNull();
    expect(guestSession.desync).toBeNull();
    expect(hashMatchState(hostSim.state)).toBe(hashMatchState(guestSim.state));

    host.dispose();
    guest.dispose();
    expect(harness.clock.activeTimerCount).toBe(0);
  });
});
