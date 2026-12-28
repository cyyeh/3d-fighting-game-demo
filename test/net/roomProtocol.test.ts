import { describe, expect, it } from 'vitest';

import {
  NetError,
  ROOM_GUEST_ONLY_MESSAGE_TYPES,
  ROOM_HOST_ONLY_MESSAGE_TYPES,
  ROOM_LOCKSTEP_MESSAGE_TYPES,
  ROOM_MAX_MESSAGE_CHARS,
  ROOM_PROTOCOL_VERSION,
  decodeRoomMessage,
  encodeRoomMessage,
} from '../../src/net';
import type { RoomMessage, RoomRosterSeats } from '../../src/net';

function makeRosterSeats(): RoomRosterSeats {
  return [
    { occupied: true, connected: true, role: 'fighter', team: 0, fighterId: 'chef', locked: true },
    { occupied: true, connected: true, role: 'fighter', team: 1, fighterId: 'boxer', locked: true },
    { occupied: true, connected: true, role: 'spectator', team: null, fighterId: null, locked: false },
    { occupied: false, connected: false, role: 'fighter', team: null, fighterId: null, locked: false },
    { occupied: false, connected: false, role: 'fighter', team: null, fighterId: null, locked: false },
    { occupied: false, connected: false, role: 'fighter', team: null, fighterId: null, locked: false },
    { occupied: false, connected: false, role: 'fighter', team: null, fighterId: null, locked: false },
    { occupied: false, connected: false, role: 'fighter', team: null, fighterId: null, locked: false },
  ];
}

interface SampleCase {
  readonly msg: RoomMessage;
  readonly allowedFrom: 'host' | 'guest' | 'both';
  readonly lockstepOnly?: boolean;
}

const ALL_ROOM_MESSAGES: readonly SampleCase[] = [
  {
    msg: { type: 'room_hello', protocol: ROOM_PROTOCOL_VERSION, role: 'host', build: 'v2.0', seat: 3 },
    allowedFrom: 'both',
  },
  { msg: { type: 'heartbeat', seq: 10, sentAt: 1234.5 }, allowedFrom: 'both' },
  { msg: { type: 'heartbeat_ack', seq: 10, sentAt: 1234.5 }, allowedFrom: 'both' },
  { msg: { type: 'leave', reason: 'user' }, allowedFrom: 'both' },
  {
    msg: {
      type: 'room_roster',
      rev: 5,
      phase: 'lobby',
      format: 'ffa',
      seats: makeRosterSeats(),
    },
    allowedFrom: 'host',
  },
  { msg: { type: 'room_set_role', role: 'spectator' }, allowedFrom: 'guest' },
  { msg: { type: 'room_set_team', team: 1 }, allowedFrom: 'guest' },
  { msg: { type: 'room_select', fighterId: 'scientist', locked: true }, allowedFrom: 'guest' },
  { msg: { type: 'room_stage', stageId: 'chemistry_lab', confirmed: true }, allowedFrom: 'host' },
  {
    msg: {
      type: 'room_match_start',
      matchId: 7,
      syncMode: 'host_snapshot',
      format: 'team_2v2',
      fighters: ['chef', 'firefighter', 'boxer', 'scientist'],
      teams: [0, 0, 1, 1],
      slotSeats: [0, 2, 4, 7],
      stageId: 'kitchen',
      seed: 0x12345678,
      rules: { roundsToWin: 2, roundTimeSeconds: 99 },
      snapshotHz: 30,
      inputDelayFrames: 3,
      hashIntervalFrames: 30,
    },
    allowedFrom: 'host',
  },
  { msg: { type: 'room_ready', matchId: 7 }, allowedFrom: 'guest' },
  { msg: { type: 'room_go', matchId: 7 }, allowedFrom: 'host' },
  {
    msg: {
      type: 'room_input',
      matchId: 7,
      seq: 42,
      move: [-127, 127],
      buttons: (1 << 0) | (1 << 9) | (2 << 27),
      viewYaw: 65535,
      target: 1,
      select: 0,
    },
    allowedFrom: 'guest',
  },
  {
    msg: { type: 'room_snapshot', matchId: 7, seq: 15, data: 'AQIDBA' },
    allowedFrom: 'host',
  },
  { msg: { type: 'room_pause', paused: true, reason: 'user' }, allowedFrom: 'host' },
  { msg: { type: 'room_seat_event', seat: 3, event: 'timeout' }, allowedFrom: 'host' },
  { msg: { type: 'room_return_to', screen: 'lobby' }, allowedFrom: 'host' },
  {
    msg: {
      type: 'input_frame',
      matchId: 1,
      frame: 12,
      move: [0, -127],
      buttons: 1 << 3,
      viewYaw: 32768,
    },
    allowedFrom: 'both',
    lockstepOnly: true,
  },
  {
    msg: { type: 'state_hash', matchId: 1, frame: 30, hash: 0xabcdef01 },
    allowedFrom: 'both',
    lockstepOnly: true,
  },
];

describe('roomProtocol（2–8 人房間訊息協議驗證、方向隔離與 Lockstep 階段限制）', () => {
  it('全部 19 種房間訊息型別可無損往返且嚴格強制方向權限', () => {
    expect(ALL_ROOM_MESSAGES).toHaveLength(19);
    expect(new Set(ALL_ROOM_MESSAGES.map((c) => c.msg.type)).size).toBe(19);
    expect(ROOM_HOST_ONLY_MESSAGE_TYPES).toHaveLength(8);
    expect(ROOM_GUEST_ONLY_MESSAGE_TYPES).toHaveLength(5);
    expect(ROOM_LOCKSTEP_MESSAGE_TYPES).toEqual(['input_frame', 'state_hash']);

    const lockstepCtx = { syncMode: 'lockstep' as const, phase: 'battle' as const };
    const snapshotCtx = { syncMode: 'host_snapshot' as const, phase: 'battle' as const };

    for (const tc of ALL_ROOM_MESSAGES) {
      const encoded = encodeRoomMessage(tc.msg);
      const ctx = tc.lockstepOnly ? lockstepCtx : snapshotCtx;

      const asHost = decodeRoomMessage(encoded, 'host', ctx);
      const asGuest = decodeRoomMessage(encoded, 'guest', ctx);

      if (tc.allowedFrom === 'host' || tc.allowedFrom === 'both') {
        expect(asHost.ok, `host may send ${tc.msg.type}`).toBe(true);
        if (asHost.ok) expect(asHost.value).toEqual(tc.msg);
      } else {
        expect(asHost.ok, `host cannot send ${tc.msg.type}`).toBe(false);
        if (!asHost.ok) expect(asHost.error.code).toBe('protocol_invalid_message');
      }

      if (tc.allowedFrom === 'guest' || tc.allowedFrom === 'both') {
        expect(asGuest.ok, `guest may send ${tc.msg.type}`).toBe(true);
        if (asGuest.ok) expect(asGuest.value).toEqual(tc.msg);
      } else {
        expect(asGuest.ok, `guest cannot send ${tc.msg.type}`).toBe(false);
        if (!asGuest.ok) expect(asGuest.error.code).toBe('protocol_invalid_message');
      }
    }
  });

  it('lockstep 專用訊息（input_frame / state_hash）只在 syncMode=lockstep 且 battle 階段接受', () => {
    const inputFrameRaw = encodeRoomMessage({
      type: 'input_frame',
      matchId: 1,
      frame: 5,
      move: [0, 0],
      buttons: 0,
      viewYaw: 32768,
    });
    const stateHashRaw = encodeRoomMessage({
      type: 'state_hash',
      matchId: 1,
      frame: 30,
      hash: 123,
    });

    for (const raw of [inputFrameRaw, stateHashRaw]) {
      // 預設（未提供 context）拒收
      expect(decodeRoomMessage(raw, 'guest').ok).toBe(false);
      // host_snapshot 拒收
      expect(decodeRoomMessage(raw, 'guest', { syncMode: 'host_snapshot', phase: 'battle' }).ok).toBe(false);
      // lockstep 但非 battle（lobby / loading / result）拒收
      expect(decodeRoomMessage(raw, 'guest', { syncMode: 'lockstep', phase: 'lobby' }).ok).toBe(false);
      expect(decodeRoomMessage(raw, 'guest', { syncMode: 'lockstep', phase: 'loading' }).ok).toBe(false);
      expect(decodeRoomMessage(raw, 'guest', { syncMode: 'lockstep', phase: 'result' }).ok).toBe(false);
      // lockstep + battle 接受
      expect(decodeRoomMessage(raw, 'guest', { syncMode: 'lockstep', phase: 'battle' }).ok).toBe(true);
      expect(decodeRoomMessage(raw, 'host', { syncMode: 'lockstep', phase: 'battle' }).ok).toBe(true);
    }
  });

  it('拒絕超長封包、缺鍵、多鍵、越界、非法列舉與不合法陣容', () => {
    const oversized = JSON.stringify({
      type: 'room_snapshot',
      matchId: 1,
      seq: 1,
      data: 'A'.repeat(ROOM_MAX_MESSAGE_CHARS),
    });
    expect(oversized.length).toBeGreaterThan(ROOM_MAX_MESSAGE_CHARS);

    const validMatchStart = {
      type: 'room_match_start',
      matchId: 1,
      syncMode: 'host_snapshot',
      format: 'ffa',
      fighters: ['chef', 'boxer', 'worker'],
      teams: null,
      slotSeats: [0, 1, 2],
      stageId: 'kitchen',
      seed: 1,
      rules: { roundsToWin: 1, roundTimeSeconds: 99 },
      snapshotHz: 30,
      inputDelayFrames: 3,
      hashIntervalFrames: 30,
    };

    const invalidCases: readonly { readonly name: string; readonly raw: unknown; readonly from: 'host' | 'guest' }[] = [
      { name: 'oversized > 16384', raw: oversized, from: 'host' },
      { name: 'empty string', raw: '', from: 'host' },
      { name: 'non-string', raw: 42, from: 'host' },
      { name: 'malformed JSON', raw: '{bad', from: 'host' },
      { name: 'extra key on room_set_role', raw: JSON.stringify({ type: 'room_set_role', role: 'fighter', seat: 1 }), from: 'guest' },
      { name: 'missing key on room_select', raw: JSON.stringify({ type: 'room_select', fighterId: 'chef' }), from: 'guest' },
      { name: 'room_hello host seat 0', raw: JSON.stringify({ type: 'room_hello', protocol: 1, role: 'host', build: '', seat: 0 }), from: 'host' },
      { name: 'room_hello host seat 8', raw: JSON.stringify({ type: 'room_hello', protocol: 1, role: 'host', build: '', seat: 8 }), from: 'host' },
      { name: 'room_hello guest seat 1', raw: JSON.stringify({ type: 'room_hello', protocol: 1, role: 'guest', build: '', seat: 1 }), from: 'guest' },
      {
        name: 'room_roster 7 seats instead of 8',
        raw: JSON.stringify({ type: 'room_roster', rev: 1, phase: 'lobby', format: 'ffa', seats: makeRosterSeats().slice(0, 7) }),
        from: 'host',
      },
      {
        name: 'room_roster seat extra key',
        raw: JSON.stringify({
          type: 'room_roster',
          rev: 1,
          phase: 'lobby',
          format: 'ffa',
          seats: [{ ...makeRosterSeats()[0], extra: 1 }, ...makeRosterSeats().slice(1)],
        }),
        from: 'host',
      },
      { name: 'room_set_team value 2', raw: JSON.stringify({ type: 'room_set_team', team: 2 }), from: 'guest' },
      {
        name: 'room_match_start team_2v2 unbalanced teams',
        raw: JSON.stringify({
          ...validMatchStart,
          format: 'team_2v2',
          fighters: ['chef', 'boxer', 'worker', 'surgeon'],
          teams: [0, 0, 0, 1],
          slotSeats: [0, 1, 2, 3],
        }),
        from: 'host',
      },
      {
        name: 'room_match_start non-ascending slotSeats',
        raw: JSON.stringify({ ...validMatchStart, slotSeats: [0, 3, 2] }),
        from: 'host',
      },
      {
        name: 'room_match_start duplicate slotSeats',
        raw: JSON.stringify({ ...validMatchStart, slotSeats: [0, 2, 2] }),
        from: 'host',
      },
      {
        name: 'room_match_start lockstep with 3 fighters',
        raw: JSON.stringify({ ...validMatchStart, syncMode: 'lockstep' }),
        from: 'host',
      },
      {
        name: 'room_match_start lockstep without host seat 0',
        raw: JSON.stringify({ ...validMatchStart, syncMode: 'lockstep', fighters: ['chef', 'boxer'], slotSeats: [1, 2] }),
        from: 'host',
      },
      {
        name: 'room_match_start snapshotHz 19',
        raw: JSON.stringify({ ...validMatchStart, snapshotHz: 19 }),
        from: 'host',
      },
      {
        name: 'room_match_start snapshotHz 31',
        raw: JSON.stringify({ ...validMatchStart, snapshotHz: 31 }),
        from: 'host',
      },
      {
        name: 'room_match_start rules roundTimeSeconds 29',
        raw: JSON.stringify({ ...validMatchStart, rules: { roundsToWin: 1, roundTimeSeconds: 29 } }),
        from: 'host',
      },
      {
        name: 'room_match_start rules roundsToWin 6',
        raw: JSON.stringify({ ...validMatchStart, rules: { roundsToWin: 6, roundTimeSeconds: 60 } }),
        from: 'host',
      },
      {
        name: 'room_input target 3',
        raw: JSON.stringify({ type: 'room_input', matchId: 1, seq: 1, move: [0, 0], buttons: 0, viewYaw: 0, target: 3, select: -1 }),
        from: 'guest',
      },
      {
        name: 'room_input select -2',
        raw: JSON.stringify({ type: 'room_input', matchId: 1, seq: 1, move: [0, 0], buttons: 0, viewYaw: 0, target: 0, select: -2 }),
        from: 'guest',
      },
      {
        name: 'room_input select 8',
        raw: JSON.stringify({ type: 'room_input', matchId: 1, seq: 1, move: [0, 0], buttons: 0, viewYaw: 0, target: 0, select: 8 }),
        from: 'guest',
      },
      {
        name: 'room_snapshot empty data',
        raw: JSON.stringify({ type: 'room_snapshot', matchId: 1, seq: 1, data: '' }),
        from: 'host',
      },
      {
        name: 'room_seat_event seat 8',
        raw: JSON.stringify({ type: 'room_seat_event', seat: 8, event: 'joined' }),
        from: 'host',
      },
      {
        name: 'room_seat_event invalid event',
        raw: JSON.stringify({ type: 'room_seat_event', seat: 1, event: 'banned' }),
        from: 'host',
      },
    ];

    for (const tc of invalidCases) {
      const res = decodeRoomMessage(tc.raw, tc.from);
      expect(res.ok, tc.name).toBe(false);
      if (!res.ok) {
        expect(res.error.code, tc.name).toBe('protocol_invalid_message');
      }
    }

    // encodeRoomMessage 超長應拋出 NetError('protocol_invalid_message')
    expect(() =>
      encodeRoomMessage({
        type: 'room_snapshot',
        matchId: 1,
        seq: 1,
        data: 'A'.repeat(ROOM_MAX_MESSAGE_CHARS),
      }),
    ).toThrowError(NetError);
  });
});
