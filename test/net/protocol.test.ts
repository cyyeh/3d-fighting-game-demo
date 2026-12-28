import { describe, expect, it } from 'vitest';

import {
  HOST_ONLY_MESSAGE_TYPES,
  MAX_MESSAGE_CHARS,
  NET_PROTOCOL_VERSION,
  NetError,
  decodeMessage,
  encodeMessage,
} from '../../src/net';
import type { NetMessage } from '../../src/net';

const ALL_VALID_MESSAGES: readonly { readonly msg: NetMessage; readonly hostOnly?: boolean }[] = [
  { msg: { type: 'hello', protocol: NET_PROTOCOL_VERSION, role: 'host', build: 'v1.0.0' } },
  { msg: { type: 'select_cursor', fighterId: 'chef' } },
  { msg: { type: 'select_lock', fighterId: 'scientist', locked: true } },
  { msg: { type: 'stage_cursor', stageId: 'kitchen' }, hostOnly: true },
  { msg: { type: 'stage_confirm', stageId: 'chemistry_lab' }, hostOnly: true },
  {
    msg: {
      type: 'match_start',
      matchId: 1,
      fighters: ['police', 'barista'],
      stageId: 'subway_station',
      seed: 0xdeadbeef,
      inputDelayFrames: 3,
      hashIntervalFrames: 30,
    },
    hostOnly: true,
  },
  { msg: { type: 'match_ready', matchId: 1 } },
  {
    msg: {
      type: 'input_frame',
      matchId: 1,
      frame: 42,
      move: [-127, 127],
      buttons: (1 << 0) | (1 << 9) | (3 << 27),
      viewYaw: 65535,
    },
  },
  { msg: { type: 'state_hash', matchId: 1, frame: 30, hash: 0xabcdef01 } },
  { msg: { type: 'pause_state', paused: true, reason: 'orientation' } },
  { msg: { type: 'rematch_vote', matchId: 1, choice: 'rematch' } },
  { msg: { type: 'return_to', screen: 'character_select' }, hostOnly: true },
  { msg: { type: 'heartbeat', seq: 7, sentAt: 1234.5 } },
  { msg: { type: 'heartbeat_ack', seq: 7, sentAt: 1234.5 } },
  { msg: { type: 'leave', reason: 'desync' } },
];

describe('protocol（訊息協議編解碼與嚴格驗證）', () => {
  it('15 種訊息型別皆可完整無損往返', () => {
    expect(ALL_VALID_MESSAGES).toHaveLength(15);
    expect(new Set(ALL_VALID_MESSAGES.map((x) => x.msg.type)).size).toBe(15);

    for (const { msg, hostOnly } of ALL_VALID_MESSAGES) {
      const encoded = encodeMessage(msg);
      const fromHost = decodeMessage(encoded, 'host');
      expect(fromHost.ok, msg.type).toBe(true);
      if (fromHost.ok) {
        expect(fromHost.value).toEqual(msg);
      }

      const fromGuest = decodeMessage(encoded, 'guest');
      if (hostOnly) {
        expect(fromGuest.ok, `guest should not send ${msg.type}`).toBe(false);
        if (!fromGuest.ok) {
          expect(fromGuest.error.code).toBe('protocol_invalid_message');
        }
      } else {
        expect(fromGuest.ok, `guest may send ${msg.type}`).toBe(true);
        if (fromGuest.ok) {
          expect(fromGuest.value).toEqual(msg);
        }
      }
    }
  });

  it('HOST_ONLY_MESSAGE_TYPES 涵蓋全部 4 種房主限定訊息', () => {
    expect(HOST_ONLY_MESSAGE_TYPES).toEqual([
      'stage_cursor',
      'stage_confirm',
      'match_start',
      'return_to',
    ]);
  });

  it('拒絕所有非法載荷、缺欄、多欄、越界、非整數與高位元遮罩', () => {
    const oversized = JSON.stringify({
      type: 'select_cursor',
      fighterId: 'chef',
      pad: 'x'.repeat(MAX_MESSAGE_CHARS),
    });
    expect(oversized.length).toBeGreaterThan(MAX_MESSAGE_CHARS);

    const invalidInputs: readonly { readonly name: string; readonly raw: unknown }[] = [
      { name: 'null', raw: null },
      { name: 'number', raw: 123 },
      { name: 'object (non-string)', raw: { type: 'select_cursor', fighterId: 'chef' } },
      { name: 'empty string', raw: '' },
      { name: 'malformed JSON', raw: '{not-json' },
      { name: 'JSON array', raw: '[]' },
      { name: 'JSON primitive', raw: '"hello"' },
      { name: 'oversized', raw: oversized },
      { name: 'unknown type', raw: JSON.stringify({ type: 'unknown_msg' }) },
      { name: 'missing field', raw: JSON.stringify({ type: 'select_lock', fighterId: 'chef' }) },
      { name: 'extra field', raw: JSON.stringify({ type: 'select_cursor', fighterId: 'chef', slot: 0 }) },
      { name: 'invalid fighterId', raw: JSON.stringify({ type: 'select_cursor', fighterId: 'ninja' }) },
      { name: 'invalid stageId', raw: JSON.stringify({ type: 'stage_cursor', stageId: 'moon' }) },
      { name: 'hello protocol 0', raw: JSON.stringify({ type: 'hello', protocol: 0, role: 'host', build: '' }) },
      { name: 'hello bad role', raw: JSON.stringify({ type: 'hello', protocol: 1, role: 'spectator', build: '' }) },
      {
        name: 'hello build > 64',
        raw: JSON.stringify({ type: 'hello', protocol: 1, role: 'host', build: 'a'.repeat(65) }),
      },
      {
        name: 'match_start delay out of range (0)',
        raw: JSON.stringify({
          type: 'match_start',
          matchId: 1,
          fighters: ['chef', 'worker'],
          stageId: 'kitchen',
          seed: 1,
          inputDelayFrames: 0,
          hashIntervalFrames: 30,
        }),
      },
      {
        name: 'match_start delay out of range (11)',
        raw: JSON.stringify({
          type: 'match_start',
          matchId: 1,
          fighters: ['chef', 'worker'],
          stageId: 'kitchen',
          seed: 1,
          inputDelayFrames: 11,
          hashIntervalFrames: 30,
        }),
      },
      {
        name: 'match_start hashInterval 601',
        raw: JSON.stringify({
          type: 'match_start',
          matchId: 1,
          fighters: ['chef', 'worker'],
          stageId: 'kitchen',
          seed: 1,
          inputDelayFrames: 3,
          hashIntervalFrames: 601,
        }),
      },
      {
        name: 'match_start seed negative',
        raw: JSON.stringify({
          type: 'match_start',
          matchId: 1,
          fighters: ['chef', 'worker'],
          stageId: 'kitchen',
          seed: -1,
          inputDelayFrames: 3,
          hashIntervalFrames: 30,
        }),
      },
      {
        name: 'input_frame frame=0',
        raw: JSON.stringify({
          type: 'input_frame',
          matchId: 1,
          frame: 0,
          move: [0, 0],
          buttons: 0,
          viewYaw: 32768,
        }),
      },
      {
        name: 'input_frame non-integer frame',
        raw: JSON.stringify({
          type: 'input_frame',
          matchId: 1,
          frame: 1.5,
          move: [0, 0],
          buttons: 0,
          viewYaw: 32768,
        }),
      },
      {
        name: 'input_frame frame > 2^31-1',
        raw: JSON.stringify({
          type: 'input_frame',
          matchId: 1,
          frame: 0x80000000,
          move: [0, 0],
          buttons: 0,
          viewYaw: 32768,
        }),
      },
      {
        name: 'input_frame move -128',
        raw: JSON.stringify({
          type: 'input_frame',
          matchId: 1,
          frame: 1,
          move: [-128, 0],
          buttons: 0,
          viewYaw: 32768,
        }),
      },
      {
        name: 'input_frame move 128',
        raw: JSON.stringify({
          type: 'input_frame',
          matchId: 1,
          frame: 1,
          move: [0, 128],
          buttons: 0,
          viewYaw: 32768,
        }),
      },
      {
        name: 'input_frame buttons high bit 30 set',
        raw: JSON.stringify({
          type: 'input_frame',
          matchId: 1,
          frame: 1,
          move: [0, 0],
          buttons: 0x40000000,
          viewYaw: 32768,
        }),
      },
      {
        name: 'input_frame buttons invalid source code 5',
        raw: JSON.stringify({
          type: 'input_frame',
          matchId: 1,
          frame: 1,
          move: [0, 0],
          buttons: 5 << 27,
          viewYaw: 32768,
        }),
      },
      {
        name: 'input_frame viewYaw 65536',
        raw: JSON.stringify({
          type: 'input_frame',
          matchId: 1,
          frame: 1,
          move: [0, 0],
          buttons: 0,
          viewYaw: 65536,
        }),
      },
      {
        name: 'state_hash hash > uint32',
        raw: JSON.stringify({ type: 'state_hash', matchId: 1, frame: 30, hash: 0x100000000 }),
      },
      {
        name: 'pause_state bad reason',
        raw: JSON.stringify({ type: 'pause_state', paused: true, reason: 'battery' }),
      },
      {
        name: 'rematch_vote bad choice',
        raw: JSON.stringify({ type: 'rematch_vote', matchId: 1, choice: 'quit' }),
      },
      {
        name: 'return_to bad screen',
        raw: JSON.stringify({ type: 'return_to', screen: 'title' }),
      },
      {
        name: 'heartbeat negative sentAt',
        raw: JSON.stringify({ type: 'heartbeat', seq: 1, sentAt: -1 }),
      },
      {
        name: 'leave bad reason',
        raw: JSON.stringify({ type: 'leave', reason: 'timeout' }),
      },
    ];

    for (const tc of invalidInputs) {
      const res = decodeMessage(tc.raw, 'host');
      expect(res.ok, tc.name).toBe(false);
      if (!res.ok) {
        expect(res.error.code, tc.name).toBe('protocol_invalid_message');
      }
    }
  });

  it('encodeMessage 對含 NaN 等無效訊息拋出 NetError(protocol_invalid_message)', () => {
    expect(() =>
      encodeMessage({ type: 'heartbeat', seq: 1, sentAt: Number.NaN }),
    ).toThrowError(NetError);
    try {
      encodeMessage({ type: 'heartbeat', seq: 1, sentAt: Number.POSITIVE_INFINITY });
    } catch (e) {
      expect(e).toBeInstanceOf(NetError);
      expect((e as NetError).code).toBe('protocol_invalid_message');
    }
  });
});
