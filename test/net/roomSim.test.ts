import { describe, expect, it } from 'vitest';

import { createCombatSimulation, createMultiMatchConfig } from '../../src/core';
import { GUEST_SEAT_INDICES } from '../../src/types/combat';
import type {
  FighterId,
  FighterSlot,
  GuestSeatIndex,
  MultiCombatEvent,
  MultiMatchState,
} from '../../src/types/combat';
import { INPUT_BUTTONS } from '../../src/types/input';
import type { ButtonState, InputButton, PlayerInputState } from '../../src/types/input';
import {
  buildRoomInputMessage,
  createLanRoomHost,
  createRoomInputMerger,
  createSnapshotBuffer,
  decodeRoomSnapshot,
  encodeRoomSnapshot,
  joinLanRoom,
} from '../../src/net';
import type { LanCloseInfo, LanRoomGuest, SnapshotBuffer } from '../../src/net';
import { createMockRtcHarness } from './mockRtc';
import type { MockPeerConnection } from './mockRtc';
import { makeMinimalSdp } from './sdpFixtures';

function makeAggressiveInput(tick: number, slot: number): PlayerInputState {
  const buttons = {} as Record<InputButton, ButtonState>;
  const phase = (tick + slot * 5) % 18;
  for (const b of INPUT_BUTTONS) {
    const active =
      (b === 'heavy' && phase === 0) ||
      (b === 'light' && phase === 6) ||
      (b === 'skill_1' && phase === 12);
    buttons[b] = { held: active, pressed: active, released: false };
  }
  return {
    tick,
    move: { x: 0, y: 1 }, // 朝目標前進
    buttons,
    source: 'keyboard',
  };
}

describe('roomSim（8 人房主權威端到端星狀模擬：30 Hz 廣播、第 300 tick 席位 3 斷線、match_end 狀態一致）', () => {
  it('房主跑 8 人核心以 30 Hz 廣播給 7 位 mock 加入方，第 300 tick 席位 3 斷線後其餘繼續至 match_end 且最終狀態一致', async () => {
    const harness = createMockRtcHarness(1000);
    let sdpSeq = 0;
    const factory = harness.createFactory(() => {
      sdpSeq += 1;
      const tag = String(sdpSeq).padStart(3, '0');
      return {
        offerSdp: makeMinimalSdp({
          kind: 'offer',
          ufrag: `SimH${tag}`,
          pwd: `SimHostPassword01234567${tag}`,
          candidates: [`1 1 udp 2122260223 192.168.10.${10 + sdpSeq} ${52000 + sdpSeq} typ host generation 0`],
        }),
        answerSdp: makeMinimalSdp({
          kind: 'answer',
          ufrag: `SimG${tag}`,
          pwd: `SimGuestPassword0123456${tag}`,
          candidates: [`1 1 udp 2122260223 192.168.10.${100 + sdpSeq} ${53000 + sdpSeq} typ host generation 0`],
        }),
      };
    });

    const host = createLanRoomHost({ factory, timers: harness.clock, build: 'sim-e2e' });

    const roster8: [FighterId, FighterId, ...FighterId[]] = [
      'chef',
      'firefighter',
      'surgeon',
      'worker',
      'police',
      'mechanic',
      'boxer',
      'scientist',
    ];
    const config = createMultiMatchConfig({
      fighters: roster8,
      format: 'ffa',
      stageId: 'kitchen',
      rules: { roundsToWin: 1, roundTimeSeconds: 30 },
      seed: 2026,
    });

    const sim = createCombatSimulation(config);
    const merger = createRoomInputMerger({
      matchId: 1,
      slotSeats: [0, 1, 2, 3, 4, 5, 6, 7],
    });

    const hostPcs = new Map<GuestSeatIndex, MockPeerConnection>();
    const guests = new Map<GuestSeatIndex, LanRoomGuest>();
    const buffers = new Map<GuestSeatIndex, SnapshotBuffer>();
    const guestEvents = new Map<GuestSeatIndex, MultiCombatEvent[]>();
    const guestCloses = new Map<GuestSeatIndex, LanCloseInfo[]>();

    // 建立 1 對 7 全數連線
    for (const seat of GUEST_SEAT_INDICES) {
      const hPcIdx = harness.pcs.length;
      const offer = await host.openSeat(seat);
      const hPc = harness.pcs[hPcIdx]!;
      const gPcIdx = harness.pcs.length;
      const guest = await joinLanRoom(offer, { factory, timers: harness.clock, build: 'sim-e2e' });
      const gPc = harness.pcs[gPcIdx]!;
      hPc.behavior.onSetRemoteDescription = () => harness.linkPeers(hPc, gPc);
      const gw = guest.waitForOpen();
      await host.acceptSeatAnswer(seat, guest.localCode);
      expect(await gw).toBe(seat);

      const buf = createSnapshotBuffer({ snapshotHz: 30, delayTicks: 4 });
      const evLog: MultiCombatEvent[] = [];
      const closeLog: LanCloseInfo[] = [];

      guest.on('message', (msg) => {
        if (msg.type === 'room_snapshot' && msg.matchId === 1) {
          const decoded = decodeRoomSnapshot(msg.data, config);
          expect(decoded.ok).toBe(true);
          if (decoded.ok) {
            buf.push(decoded.value, harness.clock.now());
          }
        }
      });
      guest.on('close', (info) => closeLog.push(info));

      hostPcs.set(seat, hPc);
      guests.set(seat, guest);
      buffers.set(seat, buf);
      guestEvents.set(seat, evLog);
      guestCloses.set(seat, closeLog);
    }

    const pendingForfeits: FighterSlot[] = [];
    const hostSeatClosed: GuestSeatIndex[] = [];

    host.on('message', (seat, msg) => {
      if (msg.type === 'room_input') {
        merger.push(seat, msg, harness.clock.now());
      }
    });
    host.on('seat_closed', (seat) => {
      hostSeatClosed.push(seat);
      merger.clearSeat(seat);
      pendingForfeits.push(seat);
      if (!host.disposed) {
        host.broadcast({ type: 'room_seat_event', seat, event: 'left' });
      }
    });

    // 房主開戰
    expect(
      host.broadcast({
        type: 'room_match_start',
        matchId: 1,
        syncMode: 'host_snapshot',
        format: 'ffa',
        fighters: roster8,
        teams: null,
        slotSeats: [0, 1, 2, 3, 4, 5, 6, 7],
        stageId: 'kitchen',
        seed: 2026,
        rules: { roundsToWin: 1, roundTimeSeconds: 30 },
        snapshotHz: 30,
        inputDelayFrames: 3,
        hashIntervalFrames: 30,
      }),
    ).toBe(7);
    expect(host.broadcast({ type: 'room_go', matchId: 1 })).toBe(7);

    let snapshotSeq = 0;
    let queuedEvents: MultiCombatEvent[] = [];
    let tick = 0;
    const MAX_TICKS = 3600;

    const isMatchEnded = (): boolean => sim.state.phase === 'match_end';

    while (!isMatchEnded() && tick < MAX_TICKS) {
      tick += 1;
      harness.clock.advance(1000 / 60);
      const nowMs = harness.clock.now();

      // 第 300 tick：模擬席位 3 斷線（ICE failed）
      if (tick === 300) {
        hostPcs.get(3)!.setIceConnectionState('failed');
        expect(host.seatState(3)).toBe('empty');
        expect(host.openSeats()).toEqual([1, 2, 4, 5, 6, 7]);
      }

      // 各連線中參戰加入方以 60 Hz 上行 room_input
      for (const seat of host.openSeats()) {
        const guest = guests.get(seat)!;
        const msg = buildRoomInputMessage(1, tick, makeAggressiveInput(tick, seat), Math.PI);
        expect(guest.send(msg)).toBe(true);
      }

      // 房主合併本機與遠端輸入並推進 1 tick
      const forfeitsThisTick = pendingForfeits.splice(0, pendingForfeits.length);
      const simInput = merger.consume(
        tick,
        nowMs,
        { input: makeAggressiveInput(tick, 0), viewYaw: Math.PI },
        forfeitsThisTick,
      );
      const events = sim.step(simInput);
      queuedEvents.push(...events);

      // 30 Hz（每 2 tick）或在 match_end 當下立即廣播全量快照
      if (tick % 2 === 0 || isMatchEnded()) {
        snapshotSeq += 1;
        const encoded = encodeRoomSnapshot(sim.state, queuedEvents, snapshotSeq);
        queuedEvents =
          encoded.carried > 0 ? queuedEvents.slice(queuedEvents.length - encoded.carried) : [];
        const sent = host.broadcast({
          type: 'room_snapshot',
          matchId: 1,
          seq: snapshotSeq,
          data: encoded.data,
        });
        expect(sent).toBe(tick >= 300 ? 6 : 7);
      }

      // 各在線加入方以 60 Hz 取樣插值緩衝並收集放出事件
      for (const seat of host.openSeats()) {
        const sampled = buffers.get(seat)!.sample(nowMs);
        if (sampled) {
          guestEvents.get(seat)!.push(...sampled.events);
        }
      }
    }

    // 若最後一筆快照仍有順延事件則補送
    while (queuedEvents.length > 0) {
      snapshotSeq += 1;
      const encoded = encodeRoomSnapshot(sim.state, queuedEvents, snapshotSeq);
      queuedEvents =
        encoded.carried > 0 ? queuedEvents.slice(queuedEvents.length - encoded.carried) : [];
      host.broadcast({ type: 'room_snapshot', matchId: 1, seq: snapshotSeq, data: encoded.data });
    }

    expect(sim.state.phase).toBe('match_end');
    expect(hostSeatClosed).toEqual([3]);
    expect(sim.state.fighters[3]!.eliminated).toBe(true);
    expect(sim.state.fighters[3]!.elimination?.reason).toBe('disconnect');

    // 推進 6 tick（超過 delayTicks = 4），讓所有存活加入方插值緩衝追到 match_end
    for (let i = 0; i < 6; i++) {
      harness.clock.advance(1000 / 60);
      const nowMs = harness.clock.now();
      for (const seat of host.openSeats()) {
        const sampled = buffers.get(seat)!.sample(nowMs);
        if (sampled) {
          guestEvents.get(seat)!.push(...sampled.events);
        }
      }
    }

    // 核對全部 6 位在線加入方的最終狀態與房主一致（在量化誤差內）
    const hostFinal = sim.state as MultiMatchState;
    for (const seat of [1, 2, 4, 5, 6, 7] as GuestSeatIndex[]) {
      const sampled = buffers.get(seat)!.sample(harness.clock.now())!;
      expect(sampled.state.phase).toBe('match_end');
      expect(sampled.state.winner).toBe(hostFinal.winner);
      expect(sampled.state.winnerTeam).toBe(hostFinal.winnerTeam);
      expect(sampled.state.roundWins).toEqual(hostFinal.roundWins);
      expect(sampled.state.placements).toEqual(hostFinal.placements);
      expect(sampled.state.results).toHaveLength(hostFinal.results.length);
      expect(sampled.state.fighters[3]!.eliminated).toBe(true);
      expect(sampled.state.fighters[3]!.elimination?.reason).toBe('disconnect');

      for (let slot = 0; slot < 8; slot++) {
        const gf = sampled.state.fighters[slot]!;
        const hf = hostFinal.fighters[slot]!;
        expect(Math.abs(gf.hp - hf.hp)).toBeLessThanOrEqual(1 / 32 + 1e-9);
        expect(Math.abs(gf.position.x - hf.position.x)).toBeLessThanOrEqual(0.001);
        expect(Math.abs(gf.position.z - hf.position.z)).toBeLessThanOrEqual(0.001);
        expect(gf.eliminated).toBe(hf.eliminated);
      }

      // 確認每位在線加入方皆恰好收到 1 次席位 3 斷線淘汰事件與 1 次 match_end 事件
      const evs = guestEvents.get(seat)!;
      const seat3Elims = evs.filter((e) => e.type === 'eliminated' && e.slot === 3 && e.reason === 'disconnect');
      const matchEnds = evs.filter((e) => e.type === 'match_end');
      expect(seat3Elims).toHaveLength(1);
      expect(matchEnds).toHaveLength(1);
    }

    // 房主離場清理：全部剩餘加入方收到 room_host_left、零殘留 PC 與計時器
    host.dispose();
    guests.get(3)!.dispose();
    for (const seat of [1, 2, 4, 5, 6, 7] as GuestSeatIndex[]) {
      expect(guestCloses.get(seat)![0]?.code).toBe('room_host_left');
    }
    expect(harness.clock.activeTimerCount).toBe(0);
    for (const pc of harness.pcs) {
      expect(pc.closeCount).toBe(1);
      expect(pc.listenerCount).toBe(0);
    }
  });
});
