import { describe, expect, it } from 'vitest';

import {
  NetError,
  createBrowserRtcPeerFactory,
  createLanHost,
  encodeMessage,
  joinLanHost,
} from '../../src/net';
import type { AppMessage, LanCloseInfo } from '../../src/net';
import { createMockRtcHarness } from './mockRtc';
import { CHROME_OFFER_SDP, FIREFOX_OFFER_SDP, SAFARI_ANSWER_SDP, makeMinimalSdp } from './sdpFixtures';

describe('peer（WebRTC DataChannel 握手、逾時、心跳、斷線與冪等釋放）', () => {
  it('成功雙端握手（Chrome Offer ↔ Safari Answer 與 Firefox 非標準 mid），factory 一律收到 { iceServers: [] }', async () => {
    for (const offerSdp of [CHROME_OFFER_SDP, FIREFOX_OFFER_SDP]) {
      const harness = createMockRtcHarness();
      const hostFactory = harness.createFactory({ offerSdp });
      const guestFactory = harness.createFactory({ answerSdp: SAFARI_ANSWER_SDP });

      const host = await createLanHost({ factory: hostFactory, timers: harness.clock, build: 'build-1' });
      expect(host.role).toBe('host');
      expect(host.localSlot).toBe(0);
      expect(host.state).toBe('connecting');
      expect(host.localCode.startsWith('AR1O.')).toBe(true);

      const guest = await joinLanHost(host.localCode, {
        factory: guestFactory,
        timers: harness.clock,
        build: 'build-1',
      });
      expect(guest.role).toBe('guest');
      expect(guest.localSlot).toBe(1);
      expect(guest.localCode.startsWith('AR1A.')).toBe(true);

      // 驗證兩端 factory 皆收到恰為 { iceServers: [] }
      expect(harness.configs).toEqual([{ iceServers: [] }, { iceServers: [] }]);

      const [hostPc, guestPc] = harness.pcs;
      let hostOpened = 0;
      let guestOpened = 0;
      host.on('open', () => (hostOpened += 1));
      guest.on('open', () => (guestOpened += 1));

      const hostReceived: AppMessage[] = [];
      const guestReceived: AppMessage[] = [];
      host.on('message', (m) => hostReceived.push(m));
      guest.on('message', (m) => guestReceived.push(m));

      // 當房主套用 Answer 時模擬連線開啟
      hostPc!.behavior.onSetRemoteDescription = () => {
        harness.linkPeers(hostPc!, guestPc!);
      };

      const guestWait = guest.waitForOpen();
      await host.acceptAnswer(guest.localCode);
      await guestWait;

      // 確認房主重建 Answer 時沿用本機 Offer 的 a=mid
      const expectedMid = offerSdp === FIREFOX_OFFER_SDP ? 'data' : '0';
      expect(hostPc!.remoteDescription?.sdp).toContain(`a=mid:${expectedMid}\r\n`);
      expect(host.state).toBe('open');
      expect(guest.state).toBe('open');
      expect(hostOpened).toBe(1);
      expect(guestOpened).toBe(1);

      // 雙向傳送應用層訊息
      expect(host.send({ type: 'stage_confirm', stageId: 'kitchen' })).toBe(true);
      expect(guest.send({ type: 'select_cursor', fighterId: 'chef' })).toBe(true);
      expect(guestReceived).toEqual([{ type: 'stage_confirm', stageId: 'kitchen' }]);
      expect(hostReceived).toEqual([{ type: 'select_cursor', fighterId: 'chef' }]);

      // guest 試圖發送 host-only 訊息 -> 丟出 NetError('protocol_invalid_message')
      expect(() => guest.send({ type: 'stage_confirm', stageId: 'kitchen' })).toThrowError(NetError);

      host.dispose();
      guest.dispose();
      expect(harness.clock.activeTimerCount).toBe(0);
    }
  });

  it('非 trickle 收集：軟逾時已有 host 候選即提前完成；硬逾時仍無 host 候選回 ice_no_host_candidates 且關閉 PC', async () => {
    // 1. 軟逾時提前完成（收集過程卡在 gathering，但已有 1 筆 host 候選）
    const h1 = createMockRtcHarness();
    const offerWithHost = makeMinimalSdp({ kind: 'offer' });
    const hostPromise = createLanHost({
      factory: h1.createFactory({ offerSdp: offerWithHost, gatheringMode: 'manual' }),
      timers: h1.clock,
      gatherSoftTimeoutMs: 1500,
      gatherHardTimeoutMs: 5000,
    });
    await Promise.resolve();
    await Promise.resolve();
    h1.clock.advance(1500);
    const host = await hostPromise;
    expect(host.localCode.startsWith('AR1O.')).toBe(true);
    host.dispose();
    expect(h1.clock.activeTimerCount).toBe(0);

    // 2. 硬逾時仍 0 筆 host 候選 -> ice_no_host_candidates 且 PC 已關閉、無殘留計時器／監聽器
    const h2 = createMockRtcHarness();
    const noCandSdp = makeMinimalSdp({ kind: 'offer', candidates: [] });
    const failPromise = createLanHost({
      factory: h2.createFactory({ offerSdp: noCandSdp, gatheringMode: 'manual' }),
      timers: h2.clock,
      gatherSoftTimeoutMs: 1000,
      gatherHardTimeoutMs: 3000,
    });
    await Promise.resolve();
    await Promise.resolve();
    h2.clock.advance(1000);
    h2.clock.advance(2000);
    await expect(failPromise).rejects.toMatchObject({ code: 'ice_no_host_candidates' });
    expect(h2.pcs[0]!.closeCount).toBe(1);
    expect(h2.pcs[0]!.listenerCount).toBe(0);
    expect(h2.clock.activeTimerCount).toBe(0);
  });

  it('acceptAnswer 貼錯碼與角色誤貼不關閉 peer（可重貼成功）；重複 acceptAnswer 回 invalid_state；joinLanHost 錯碼不建 PC', async () => {
    const harness = createMockRtcHarness();
    const host = await createLanHost({
      factory: harness.createFactory({ offerSdp: CHROME_OFFER_SDP }),
      timers: harness.clock,
    });

    // joinLanHost 傳入無效連線碼 -> 絕不呼叫 factory.create
    const guestSpyConfigsStart = harness.configs.length;
    await expect(
      joinLanHost('NOT_A_CODE', { factory: harness.createFactory(), timers: harness.clock }),
    ).rejects.toMatchObject({ code: 'code_malformed' });
    expect(harness.configs.length).toBe(guestSpyConfigsStart);

    // acceptAnswer 貼 Offer 碼 -> code_wrong_role，peer 保持 connecting 不關閉
    await expect(host.acceptAnswer(host.localCode)).rejects.toMatchObject({ code: 'code_wrong_role' });
    await expect(host.acceptAnswer('')).rejects.toMatchObject({ code: 'code_empty' });
    expect(host.state).toBe('connecting');
    expect(harness.pcs[0]!.closeCount).toBe(0);

    // 重貼合法 Answer 成功
    const guest = await joinLanHost(host.localCode, {
      factory: harness.createFactory({ answerSdp: SAFARI_ANSWER_SDP }),
      timers: harness.clock,
    });
    harness.pcs[0]!.behavior.onSetRemoteDescription = () => {
      harness.linkPeers(harness.pcs[0]!, harness.pcs[1]!);
    };
    await host.acceptAnswer(guest.localCode);
    await guest.waitForOpen();
    expect(host.state).toBe('open');

    // 重複 acceptAnswer -> invalid_state 且不影響已開啟連線
    await expect(host.acceptAnswer(guest.localCode)).rejects.toMatchObject({ code: 'invalid_state' });
    expect(host.state).toBe('open');

    host.dispose();
    guest.dispose();
  });

  it('connectTimeout（host）與 answerWaitTimeout（guest）逾時回 connect_timeout', async () => {
    const harness = createMockRtcHarness();
    const host = await createLanHost({
      factory: harness.createFactory({ offerSdp: CHROME_OFFER_SDP }),
      timers: harness.clock,
      connectTimeoutMs: 4000,
    });
    const guest = await joinLanHost(host.localCode, {
      factory: harness.createFactory({ answerSdp: SAFARI_ANSWER_SDP }),
      timers: harness.clock,
      answerWaitTimeoutMs: 6000,
    });

    const hostCloses: LanCloseInfo[] = [];
    const guestCloses: LanCloseInfo[] = [];
    host.on('close', (i) => hostCloses.push(i));
    guest.on('close', (i) => guestCloses.push(i));

    const acceptPromise = host.acceptAnswer(guest.localCode);
    const waitPromise = guest.waitForOpen();

    await Promise.resolve();
    harness.clock.advance(4000);
    await expect(acceptPromise).rejects.toMatchObject({ code: 'connect_timeout' });
    expect(hostCloses).toHaveLength(1);
    expect(hostCloses[0]!.code).toBe('connect_timeout');

    harness.clock.advance(2000);
    await expect(waitPromise).rejects.toMatchObject({ code: 'connect_timeout' });
    expect(guestCloses).toHaveLength(1);
    expect(guestCloses[0]!.code).toBe('connect_timeout');
    expect(harness.clock.activeTimerCount).toBe(0);
  });

  it('hello 握手異常：版本不符、build 不符、角色衝突皆拒絕並關閉', async () => {
    // 1. protocol_version_mismatch
    {
      const h = createMockRtcHarness();
      const host = await createLanHost({ factory: h.createFactory(), timers: h.clock });
      const guest = await joinLanHost(host.localCode, { factory: h.createFactory(), timers: h.clock });
      const p = host.acceptAnswer(guest.localCode);
      await Promise.resolve();
      const hostDc = h.pcs[0]!.dataChannel!;
      hostDc.open();
      hostDc.injectIncoming(encodeMessage({ type: 'hello', protocol: 99, role: 'guest', build: '' }));
      await expect(p).rejects.toMatchObject({ code: 'protocol_version_mismatch' });
      guest.dispose();
    }

    // 2. build_mismatch（雙端併發送出 hello 後各自偵測 build 不符並關閉）
    {
      const h = createMockRtcHarness();
      const host = await createLanHost({ factory: h.createFactory(), timers: h.clock, build: 'rev-A' });
      const guest = await joinLanHost(host.localCode, { factory: h.createFactory(), timers: h.clock, build: 'rev-B' });
      h.pcs[0]!.behavior.onSetRemoteDescription = () => h.linkPeers(h.pcs[0]!, h.pcs[1]!, { delayMs: 5 });
      const gwCheck = expect(guest.waitForOpen()).rejects.toMatchObject({ code: 'build_mismatch' });
      const haCheck = expect(host.acceptAnswer(guest.localCode)).rejects.toMatchObject({ code: 'build_mismatch' });
      await Promise.resolve();
      h.clock.advance(10);
      await haCheck;
      await gwCheck;
    }

    // 3. role_conflict
    {
      const h = createMockRtcHarness();
      const host = await createLanHost({ factory: h.createFactory(), timers: h.clock });
      const guest = await joinLanHost(host.localCode, { factory: h.createFactory(), timers: h.clock });
      const p = host.acceptAnswer(guest.localCode);
      await Promise.resolve();
      const hostDc = h.pcs[0]!.dataChannel!;
      hostDc.open();
      hostDc.injectIncoming(encodeMessage({ type: 'hello', protocol: 1, role: 'host', build: '' }));
      await expect(p).rejects.toMatchObject({ code: 'role_conflict' });
      guest.dispose();
    }
  });

  it('心跳估計 RTT（EWMA α=0.25）與心跳逾時（peer_timeout）', async () => {
    const h = createMockRtcHarness();
    const host = await createLanHost({
      factory: h.createFactory(),
      timers: h.clock,
      heartbeatIntervalMs: 1000,
      heartbeatTimeoutMs: 3500,
    });
    const guest = await joinLanHost(host.localCode, {
      factory: h.createFactory(),
      timers: h.clock,
      heartbeatIntervalMs: 1000,
      heartbeatTimeoutMs: 3500,
    });

    let linked!: ReturnType<typeof h.linkPeers>;
    h.pcs[0]!.behavior.onSetRemoteDescription = () => {
      linked = h.linkPeers(h.pcs[0]!, h.pcs[1]!, { delayMs: 10 });
    };

    const rttSamples: number[] = [];
    host.on('rtt', (ms) => rttSamples.push(ms));
    const hostCloses: LanCloseInfo[] = [];
    host.on('close', (info) => hostCloses.push(info));

    const acceptP = host.acceptAnswer(guest.localCode);
    const waitP = guest.waitForOpen();
    await Promise.resolve();
    h.clock.advance(20); // 讓 hello 往返送達
    await acceptP;
    await waitP;

    // 第一次心跳：往返 20ms → 首筆直接採用 20
    h.clock.advance(1020);
    expect(rttSamples[0]).toBe(20);
    expect(host.rttMs).toBe(20);

    // 改單程延遲為 30ms（往返 60ms）→ EWMA = 20*0.75 + 60*0.25 = 30
    linked.hostDc.deliveryDelayMs = 30;
    linked.guestDc.deliveryDelayMs = 30;
    h.clock.advance(1060);
    expect(rttSamples[1]).toBe(30);
    expect(host.rttMs).toBe(30);

    // 中斷對手封包投遞 → 超過 heartbeatTimeoutMs 觸發 peer_timeout
    linked.guestDc.dropOutbound = true;
    h.clock.advance(3600);
    expect(host.state).toBe('closed');
    expect(hostCloses).toHaveLength(1);
    expect(hostCloses[0]!.code).toBe('peer_timeout');

    guest.dispose();
    expect(h.clock.activeTimerCount).toBe(0);
  });

  it('斷線偵測：DC close／error、ICE failed、ICE disconnected 寬限內恢復 vs 超時關閉、遠端 leave 與非法訊息', async () => {
    const setupOpenPair = async (iceDisconnectGraceMs = 2500) => {
      const h = createMockRtcHarness();
      const host = await createLanHost({
        factory: h.createFactory(),
        timers: h.clock,
        iceDisconnectGraceMs,
      });
      const guest = await joinLanHost(host.localCode, {
        factory: h.createFactory(),
        timers: h.clock,
        iceDisconnectGraceMs,
      });
      let linked!: ReturnType<typeof h.linkPeers>;
      h.pcs[0]!.behavior.onSetRemoteDescription = () => {
        linked = h.linkPeers(h.pcs[0]!, h.pcs[1]!);
      };
      const gw = guest.waitForOpen();
      await host.acceptAnswer(guest.localCode);
      await gw;
      return { h, host, guest, hostPc: h.pcs[0]!, guestPc: h.pcs[1]!, ...linked };
    };

    // 1. DC close
    {
      const ctx = await setupOpenPair();
      const closes: LanCloseInfo[] = [];
      ctx.host.on('close', (i) => closes.push(i));
      ctx.hostDc.emitRemoteClose();
      expect(closes[0]?.code).toBe('channel_closed');
      ctx.guest.dispose();
    }

    // 2. DC error
    {
      const ctx = await setupOpenPair();
      const closes: LanCloseInfo[] = [];
      ctx.host.on('close', (i) => closes.push(i));
      ctx.hostDc.emitError();
      expect(closes[0]?.code).toBe('channel_error');
      ctx.guest.dispose();
    }

    // 3. ICE failed
    {
      const ctx = await setupOpenPair();
      const closes: LanCloseInfo[] = [];
      ctx.host.on('close', (i) => closes.push(i));
      ctx.hostPc.setIceConnectionState('failed');
      expect(closes[0]?.code).toBe('ice_failed');
      ctx.guest.dispose();
    }

    // 4. ICE disconnected：寬限內恢復不關閉；再次 disconnected 超時則關閉
    {
      const ctx = await setupOpenPair(2500);
      const closes: LanCloseInfo[] = [];
      ctx.host.on('close', (i) => closes.push(i));
      ctx.hostPc.setIceConnectionState('disconnected');
      ctx.h.clock.advance(2000);
      expect(ctx.host.state).toBe('open');
      ctx.hostPc.setIceConnectionState('connected');
      ctx.h.clock.advance(1000);
      expect(ctx.host.state).toBe('open');
      expect(closes).toHaveLength(0);

      // 再次中斷且不恢復
      ctx.hostPc.setIceConnectionState('disconnected');
      ctx.h.clock.advance(2500);
      expect(ctx.host.state).toBe('closed');
      expect(closes[0]?.code).toBe('ice_disconnected');
      ctx.guest.dispose();
    }

    // 5. 遠端 leave（透過 dispose 或直接送 leave { reason: 'desync' }）
    {
      const ctx = await setupOpenPair();
      const closes: LanCloseInfo[] = [];
      ctx.host.on('close', (i) => closes.push(i));
      ctx.hostDc.injectIncoming(encodeMessage({ type: 'leave', reason: 'desync' }));
      expect(closes[0]?.code).toBe('peer_left');
      expect(closes[0]?.remoteReason).toBe('desync');
      ctx.guest.dispose();
    }

    // 6. 非法入站訊息 -> protocol_invalid_message
    {
      const ctx = await setupOpenPair();
      const closes: LanCloseInfo[] = [];
      ctx.host.on('close', (i) => closes.push(i));
      ctx.hostDc.injectIncoming('{"type":"bogus"}');
      expect(closes[0]?.code).toBe('protocol_invalid_message');
      ctx.guest.dispose();
    }
  });

  it('dispose 冪等：計時器 0、監聽器 0、pc.close 1 次、close 事件 1 次、pending 以 disposed reject、之後 send 回 false', async () => {
    const h = createMockRtcHarness();
    const host = await createLanHost({ factory: h.createFactory(), timers: h.clock });
    const guest = await joinLanHost(host.localCode, { factory: h.createFactory(), timers: h.clock });

    const closeEvents: LanCloseInfo[] = [];
    guest.on('close', (info) => closeEvents.push(info));

    const pendingOpen = guest.waitForOpen();
    guest.dispose();
    guest.dispose(); // 第二次呼叫必須無副作用

    await expect(pendingOpen).rejects.toMatchObject({ code: 'disposed' });
    expect(closeEvents).toHaveLength(1);
    expect(closeEvents[0]!.code).toBe('disposed');
    expect(guest.state).toBe('closed');
    expect(guest.send({ type: 'select_cursor', fighterId: 'chef' })).toBe(false);

    const guestPc = h.pcs[1]!;
    expect(guestPc.closeCount).toBe(1);
    expect(guestPc.listenerCount).toBe(0);

    // 開放中 dispose 應盡力送出 leave { reason: 'user' }，讓對方收到 peer_left 並清零所有資源
    const h2 = createMockRtcHarness();
    const host2 = await createLanHost({ factory: h2.createFactory(), timers: h2.clock });
    const guest2 = await joinLanHost(host2.localCode, { factory: h2.createFactory(), timers: h2.clock });
    h2.pcs[0]!.behavior.onSetRemoteDescription = () => h2.linkPeers(h2.pcs[0]!, h2.pcs[1]!);
    const gw2 = guest2.waitForOpen();
    await host2.acceptAnswer(guest2.localCode);
    await gw2;

    const guest2Closes: LanCloseInfo[] = [];
    guest2.on('close', (i) => guest2Closes.push(i));

    host2.dispose();
    host2.dispose();
    expect(guest2Closes).toHaveLength(1);
    expect(guest2Closes[0]!.code).toBe('peer_left');
    expect(guest2Closes[0]!.remoteReason).toBe('user');
    expect(h2.pcs[0]!.closeCount).toBe(1);
    expect(h2.pcs[0]!.listenerCount).toBe(0);
    expect(h2.pcs[0]!.dataChannel!.closeCount).toBe(1);
    expect(h2.pcs[0]!.dataChannel!.listenerCount).toBe(0);
    expect(h2.pcs[1]!.closeCount).toBe(1);
    expect(h2.pcs[1]!.listenerCount).toBe(0);
    expect(h2.clock.activeTimerCount).toBe(0);

    host.dispose();
    host.dispose();
    const hostPc = h.pcs[0]!;
    expect(hostPc.closeCount).toBe(1);
    expect(hostPc.listenerCount).toBe(0);
    expect(hostPc.dataChannel!.closeCount).toBe(1);
    expect(hostPc.dataChannel!.listenerCount).toBe(0);
    expect(h.clock.activeTimerCount).toBe(0);
  });

  it('無 RTCPeerConnection 時 createBrowserRtcPeerFactory 與 createLanHost 回 webrtc_unsupported；webrtc 拋錯包成 webrtc_failed 並關閉 PC', async () => {
    const prev = (globalThis as Record<string, unknown>).RTCPeerConnection;
    delete (globalThis as Record<string, unknown>).RTCPeerConnection;
    try {
      expect(() => createBrowserRtcPeerFactory()).toThrowError(NetError);
      try {
        createBrowserRtcPeerFactory();
      } catch (e) {
        expect((e as NetError).code).toBe('webrtc_unsupported');
      }
      await expect(createLanHost()).rejects.toMatchObject({ code: 'webrtc_unsupported' });
    } finally {
      if (prev !== undefined) {
        (globalThis as Record<string, unknown>).RTCPeerConnection = prev;
      }
    }

    const h = createMockRtcHarness();
    await expect(
      createLanHost({
        factory: h.createFactory({ failOn: 'createOffer' }),
        timers: h.clock,
      }),
    ).rejects.toMatchObject({ code: 'webrtc_failed' });
    expect(h.pcs[0]!.closeCount).toBe(1);
    expect(h.pcs[0]!.listenerCount).toBe(0);
    expect(h.clock.activeTimerCount).toBe(0);
  });
});
