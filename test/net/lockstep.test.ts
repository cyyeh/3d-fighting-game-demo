import { describe, expect, it } from 'vitest';

import { neutralInput } from '../../src/types/input';
import {
  DEFAULT_HASH_INTERVAL_FRAMES,
  DEFAULT_INPUT_DELAY_FRAMES,
  NetError,
  createLockstepSession,
  dequantizeViewYaw,
  quantizeViewYaw,
} from '../../src/net';
import type { InputFrameMessage } from '../../src/net';

describe('lockstep（固定輸入延遲排程與雜湊比對）', () => {
  it('選項越界時拋出 NetError(invalid_state)', () => {
    const badOpts = [
      { localSlot: 2 as 0, matchId: 1 },
      { localSlot: 0 as const, matchId: -1 },
      { localSlot: 0 as const, matchId: 0x100000000 },
      { localSlot: 0 as const, matchId: 1, inputDelayFrames: 0 },
      { localSlot: 0 as const, matchId: 1, inputDelayFrames: 11 },
      { localSlot: 0 as const, matchId: 1, inputDelayFrames: 2.5 },
      { localSlot: 0 as const, matchId: 1, hashIntervalFrames: 0 },
      { localSlot: 0 as const, matchId: 1, hashIntervalFrames: 601 },
    ];
    for (const opts of badOpts) {
      expect(() => createLockstepSession(opts)).toThrowError(NetError);
      try {
        createLockstepSession(opts);
      } catch (e) {
        expect((e as NetError).code).toBe('invalid_state');
      }
    }
  });

  it('預填第 1..D 幀中立輸入與 0 rad 視角，且可於不等待遠端下推進第 1..D 幀', () => {
    const session = createLockstepSession({ localSlot: 0, matchId: 7 });
    expect(session.inputDelayFrames).toBe(DEFAULT_INPUT_DELAY_FRAMES);
    expect(session.hashIntervalFrames).toBe(DEFAULT_HASH_INTERVAL_FRAMES);
    expect(session.nextFrame).toBe(1);

    for (let f = 1; f <= DEFAULT_INPUT_DELAY_FRAMES; f++) {
      const step = session.advance();
      expect(step.status).toBe('ready');
      if (step.status !== 'ready') return;
      expect(step.frame).toBe(f);
      expect(step.input.tick).toBe(f);
      expect(step.input.viewYaw).toBe(0);
      expect(step.input.playerViewYaws).toEqual([0, 0]);
      expect(step.input.players[0].move).toEqual({ x: 0, y: 0 });
      expect(step.input.players[1].move).toEqual({ x: 0, y: 0 });
    }
    expect(session.nextFrame).toBe(DEFAULT_INPUT_DELAY_FRAMES + 1);
  });

  it('提交視窗受 canSubmitLocal 限制，遠端未到時 waitingRemote 不跳幀並累計 stalledSteps', () => {
    const s = createLockstepSession({ localSlot: 0, matchId: 1, inputDelayFrames: 3 });

    // 初始 nextFrame=1, localScheduledUpTo=3 -> 僅可提交第 4 幀
    expect(s.canSubmitLocal()).toBe(true);
    const m4 = s.submitLocal(neutralInput(1, 'keyboard'), 1.25);
    expect(m4).not.toBeNull();
    expect(m4?.frame).toBe(4);
    expect(s.canSubmitLocal()).toBe(false);
    expect(s.submitLocal(neutralInput(2, 'keyboard'), 1.25)).toBeNull();

    // 推進預填的 1..3 幀，每推進一幀都釋出一個提交名額
    expect(s.advance().status).toBe('ready'); // 1 -> nextFrame=2
    expect(s.canSubmitLocal()).toBe(true);
    const m5 = s.submitLocal(neutralInput(2, 'keyboard'), 0.5);
    expect(m5?.frame).toBe(5);
    expect(s.advance().status).toBe('ready'); // 2
    expect(s.advance().status).toBe('ready'); // 3 -> nextFrame=4

    // 第 4 幀遠端未到 -> waitingRemote，絕不跳幀
    const w1 = s.advance();
    expect(w1).toEqual({ status: 'waitingRemote', frame: 4, stalledSteps: 1 });
    const w2 = s.advance();
    expect(w2).toEqual({ status: 'waitingRemote', frame: 4, stalledSteps: 2 });
    expect(s.nextFrame).toBe(4);

    // 亂序收到遠端第 5 幀、再收第 4 幀
    const r5: InputFrameMessage = {
      type: 'input_frame',
      matchId: 1,
      frame: 5,
      move: [10, -20],
      buttons: 0,
      viewYaw: quantizeViewYaw(-0.75),
    };
    const r4: InputFrameMessage = {
      type: 'input_frame',
      matchId: 1,
      frame: 4,
      move: [-50, 0],
      buttons: 1,
      viewYaw: quantizeViewYaw(-1.1),
    };
    expect(s.receive(r5).ok).toBe(true);
    // 仍缺第 4 幀
    expect(s.advance()).toEqual({ status: 'waitingRemote', frame: 4, stalledSteps: 3 });

    expect(s.receive(r4).ok).toBe(true);
    const ready4 = s.advance();
    expect(ready4.status).toBe('ready');
    if (ready4.status === 'ready') {
      expect(ready4.frame).toBe(4);
      // viewYaw 一律取 slot 0 量化還原值
      const expectedY0 = dequantizeViewYaw(quantizeViewYaw(1.25));
      const expectedY1 = dequantizeViewYaw(quantizeViewYaw(-1.1));
      expect(ready4.input.viewYaw).toBe(expectedY0);
      expect(ready4.input.playerViewYaws).toEqual([expectedY0, expectedY1]);
    }

    // 第 5 幀已就緒
    const ready5 = s.advance();
    expect(ready5.status).toBe('ready');
    if (ready5.status === 'ready') expect(ready5.frame).toBe(5);
  });

  it('驗證視窗外拒收、重複相同忽略、同幀衝突拒收、不同 matchId 靜默丟棄', () => {
    const s = createLockstepSession({ localSlot: 1, matchId: 5, inputDelayFrames: 3 });
    // nextFrame = 1，可接受 [1, 8]
    expect(s.advance().status).toBe('ready'); // frame 1 -> nextFrame = 2，可接受 [2, 9]

    // 視窗外（太舊與太遠）
    const tooOld = s.receive({ type: 'input_frame', matchId: 5, frame: 1, move: [0, 0], buttons: 0, viewYaw: 32768 });
    expect(tooOld.ok).toBe(false);
    if (!tooOld.ok) expect(tooOld.error.code).toBe('lockstep_frame_out_of_window');

    // 上界幀 9 (= 2 + 2*3 + 1) 應接受，幀 10 應拒收
    const atUpperEdge = s.receive({ type: 'input_frame', matchId: 5, frame: 9, move: [0, 0], buttons: 0, viewYaw: 32768 });
    expect(atUpperEdge.ok).toBe(true);

    const tooFar = s.receive({ type: 'input_frame', matchId: 5, frame: 10, move: [0, 0], buttons: 0, viewYaw: 32768 });
    expect(tooFar.ok).toBe(false);
    if (!tooFar.ok) expect(tooFar.error.code).toBe('lockstep_frame_out_of_window');

    // 正常存入第 4 幀，同內容重複忽略，不同內容報衝突
    const msg4: InputFrameMessage = { type: 'input_frame', matchId: 5, frame: 4, move: [12, 34], buttons: 7, viewYaw: 1234 };
    expect(s.receive(msg4).ok).toBe(true);
    expect(s.receive({ ...msg4 }).ok).toBe(true);

    const conflict = s.receive({ ...msg4, buttons: 8 });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe('lockstep_input_conflict');

    // 不同 matchId 一律靜默忽略（ok: true）
    expect(s.receive({ ...msg4, matchId: 4, frame: 9999 }).ok).toBe(true);
    expect(s.receive({ type: 'state_hash', matchId: 4, frame: 9999, hash: 123 }).ok).toBe(true);
  });

  it('hashDue 準時觸發、待比對雜湊上限 8 筆溢位報錯、desync 具黏著性', () => {
    const s = createLockstepSession({
      localSlot: 0,
      matchId: 1,
      inputDelayFrames: 3,
      hashIntervalFrames: 2,
    });

    const step1 = s.advance();
    expect(step1.status === 'ready' && step1.hashDue).toBe(false);
    const step2 = s.advance();
    expect(step2.status === 'ready' && step2.hashDue).toBe(true);

    // 暫存待比對遠端雜湊上限 8 筆，第 9 筆溢位
    for (let i = 1; i <= 8; i++) {
      expect(s.receive({ type: 'state_hash', matchId: 1, frame: i * 2, hash: i }).ok).toBe(true);
    }
    const overflow = s.receive({ type: 'state_hash', matchId: 1, frame: 18, hash: 9 });
    expect(overflow.ok).toBe(false);
    if (!overflow.ok) expect(overflow.error.code).toBe('lockstep_frame_out_of_window');

    // 提交第 2 幀本地雜湊與遠端不符 -> 觸發 desync 且後續 advance 黏著回報 desync
    s.commitLocalHash(2, 999);
    expect(s.desync).toEqual({ frame: 2, localHash: 999, remoteHash: 1 });
    expect(s.canSubmitLocal()).toBe(false);
    expect(s.advance()).toEqual({ status: 'desync', frame: 2, localHash: 999, remoteHash: 1 });
    expect(s.advance()).toEqual({ status: 'desync', frame: 2, localHash: 999, remoteHash: 1 });
  });
});
