import { describe, expect, it } from 'vitest';

import {
  INPUT_BUTTONS,
  type ButtonState,
  type InputButton,
  type MoveAxes,
  type PlayerInputState,
} from '../../src/types/input';
import { createCombatSimulation, createMatchConfig, createRng } from '../../src/core';
import {
  createLockstepSession,
  hashMatchState,
} from '../../src/net';
import type { InputFrameMessage, StateHashMessage } from '../../src/net';

type WirePacket = InputFrameMessage | StateHashMessage;

interface ScheduledPacket {
  readonly deliverAtStep: number;
  readonly to: 0 | 1;
  readonly msg: WirePacket;
}

function makeInput(
  tick: number,
  opts: {
    move: MoveAxes;
    pressed?: readonly InputButton[];
    held?: readonly InputButton[];
    source: 'keyboard' | 'touch';
  },
): PlayerInputState {
  const buttons = {} as Record<InputButton, ButtonState>;
  const pressedSet = new Set(opts.pressed ?? []);
  const heldSet = new Set([...(opts.held ?? []), ...(opts.pressed ?? [])]);
  for (const b of INPUT_BUTTONS) {
    buttons[b] = {
      held: heldSet.has(b),
      pressed: pressedSet.has(b),
      released: false,
    };
  }
  return {
    tick,
    move: opts.move,
    buttons,
    source: opts.source,
  };
}

/** 依目前雙方相對位置產生貼近實戰的腳本輸入（含走近、連段、招式、衝刺、滿氣必殺）。 */
function scriptedAction(
  stepIdx: number,
  slot: 0 | 1,
  rng: ReturnType<typeof createRng>,
  meterFull: boolean,
): PlayerInputState {
  const moveAngle = rng.next() * Math.PI * 2;
  const moveMag = rng.next() < 0.8 ? 0.5 + rng.next() * 0.5 : 0;
  const pressed: InputButton[] = [];
  const held: InputButton[] = [];

  if (meterFull && rng.next() < 0.35) {
    pressed.push('ultimate');
  } else {
    const roll = rng.next();
    if (roll < 0.08) pressed.push('light');
    else if (roll < 0.13) pressed.push('heavy');
    else if (roll < 0.17) pressed.push('skill_1');
    else if (roll < 0.2) pressed.push('skill_2');
    else if (roll < 0.23) pressed.push('skill_3');
    else if (roll < 0.26) pressed.push('dash');
    else if (roll < 0.28) pressed.push('jump');
    if (rng.next() < 0.07) held.push('guard');
  }

  return makeInput(stepIdx, {
    move: { x: Math.cos(moveAngle) * moveMag, y: Math.sin(moveAngle) * moveMag },
    pressed,
    held,
    source: slot === 0 ? 'keyboard' : 'touch',
  });
}

/** 模擬不同螢幕比例／構圖（P1 16:9 桌機、P2 19.5:9 行動觸控偏角）每幀不同的 viewYaw。 */
function viewYawForSlot(slot: 0 | 1, frame: number): number {
  if (slot === 0) {
    // 16:9 桌機鏡頭緩慢環繞
    return Math.PI + 0.42 * Math.sin(frame * 0.013);
  }
  // 19.5:9 行動觸控構圖額外偏移 + 獨立波動
  return Math.PI * 0.72 + 0.55 * Math.cos(frame * 0.019 + 0.8);
}

describe('lockstepSim（真實 CombatSimulation 雙端 Lockstep 整合）', () => {
  it('雙端不同螢幕比例 viewYaw + 延遲 2–6 幀含抖動亂序，跑完 ≥ 3,600 幀或 match_end 全程零 desync 且逐幀雜湊相等', () => {
    const cfg = createMatchConfig({
      mode: 'pvp',
      fighters: ['chef', 'electrician'],
      stageId: 'kitchen',
      seed: 20261228,
    });
    const sim0 = createCombatSimulation(cfg);
    const sim1 = createCombatSimulation(cfg);

    const delayFrames = 4;
    const hashInterval = 30;
    const ls0 = createLockstepSession({
      localSlot: 0,
      matchId: 1,
      inputDelayFrames: delayFrames,
      hashIntervalFrames: hashInterval,
    });
    const ls1 = createLockstepSession({
      localSlot: 1,
      matchId: 1,
      inputDelayFrames: delayFrames,
      hashIntervalFrames: hashInterval,
    });

    const rng0 = createRng(1001);
    const rng1 = createRng(2002);
    const netRng = createRng(3003);

    const inFlight: ScheduledPacket[] = [];
    const hashes0 = new Map<number, number>();
    const hashes1 = new Map<number, number>();

    const sendWithJitter = (nowStep: number, to: 0 | 1, msg: WirePacket): void => {
      // 固定延遲 2..6 幀（固定 seed 抖動，自然產生亂序）
      const latency = 2 + netRng.int(5);
      inFlight.push({ deliverAtStep: nowStep + latency, to, msg });
    };

    let hostStep = 0;
    const maxLoopSteps = 5000;
    let totalWaitingSteps = 0;
    let hashChecks = 0;

    while (
      hostStep < maxLoopSteps &&
      (sim0.state.tick < 3600 || sim1.state.tick < 3600) &&
      !(sim0.state.phase === 'match_end' && sim1.state.phase === 'match_end')
    ) {
      hostStep += 1;

      // 投遞到期封包（同 tick 到期者以固定 seed 稍微交錯順序）
      for (let i = inFlight.length - 1; i >= 0; i--) {
        const pkt = inFlight[i]!;
        if (pkt.deliverAtStep <= hostStep) {
          inFlight.splice(i, 1);
          const target = pkt.to === 0 ? ls0 : ls1;
          const res = target.receive(pkt.msg);
          expect(res.ok, res.ok ? '' : `${res.error.code}: ${res.error.detail}`).toBe(true);
        }
      }

      // 雙端各嘗試提交本機輸入並推進（追幀上限 4 步）
      const pairs = [
        { slot: 0 as const, sim: sim0, ls: ls0, rng: rng0, hashes: hashes0 },
        { slot: 1 as const, sim: sim1, ls: ls1, rng: rng1, hashes: hashes1 },
      ];
      for (const peer of pairs) {
        for (let catchup = 0; catchup < 4; catchup++) {
          if (peer.sim.state.phase === 'match_end') break;
          if (peer.ls.canSubmitLocal()) {
            const selfFighter = peer.sim.state.fighters[peer.slot];
            const inp = scriptedAction(
              peer.ls.nextFrame,
              peer.slot,
              peer.rng,
              selfFighter.meter >= selfFighter.maxMeter,
            );
            const msg = peer.ls.submitLocal(inp, viewYawForSlot(peer.slot, peer.ls.nextFrame));
            if (msg) sendWithJitter(hostStep, peer.slot === 0 ? 1 : 0, msg);
          }

          const step = peer.ls.advance();
          expect(step.status).not.toBe('desync');
          if (step.status === 'waitingRemote') {
            totalWaitingSteps += 1;
            break;
          }
          if (step.status === 'ready') {
            // 確認雙方玩家使用各自不同的 playerViewYaws
            if (step.frame > delayFrames) {
              expect(step.input.playerViewYaws?.[0]).not.toBe(step.input.playerViewYaws?.[1]);
            }
            peer.sim.step(step.input);
            const h = hashMatchState(peer.sim.state);
            peer.hashes.set(step.frame, h);
            if (step.hashDue) {
              const hashMsg = peer.ls.commitLocalHash(step.frame, h);
              sendWithJitter(hostStep, peer.slot === 0 ? 1 : 0, hashMsg);
              hashChecks += 1;
            }
          }
        }
      }
    }

    // 清空剩餘在途 state_hash 並做最終檢查
    for (const pkt of inFlight) {
      const target = pkt.to === 0 ? ls0 : ls1;
      if (pkt.msg.type === 'state_hash') {
        expect(target.receive(pkt.msg).ok).toBe(true);
      }
    }

    expect(ls0.desync).toBeNull();
    expect(ls1.desync).toBeNull();
    expect(totalWaitingSteps).toBeGreaterThan(0);
    expect(hashChecks).toBeGreaterThanOrEqual(20);

    const commonTicks = Math.min(sim0.state.tick, sim1.state.tick);
    expect(sim0.state.phase === 'match_end' || commonTicks >= 3600).toBe(true);
    expect(commonTicks).toBeGreaterThan(300);

    for (let f = 1; f <= commonTicks; f++) {
      expect(hashes0.get(f), `frame ${f} hash mismatch`).toBe(hashes1.get(f));
    }
  });

  it('單 bit 擾動偵測：fighting 中翻轉單一 input_frame 1 bit（僅影響接收端）→ 雙端於下個檢查點立即偵測 desync', () => {
    const cfg = createMatchConfig({ mode: 'pvp', fighters: ['chef', 'worker'], seed: 77 });
    const sim0 = createCombatSimulation(cfg);
    const sim1 = createCombatSimulation(cfg);
    const ls0 = createLockstepSession({ localSlot: 0, matchId: 1, inputDelayFrames: 3, hashIntervalFrames: 15 });
    const ls1 = createLockstepSession({ localSlot: 1, matchId: 1, inputDelayFrames: 3, hashIntervalFrames: 15 });

    const rng0 = createRng(11);
    const rng1 = createRng(22);

    let injected = false;
    let injectFrame = -1;
    let detectedBothAt = -1;

    for (let step = 1; step <= 400; step++) {
      if (ls0.canSubmitLocal()) {
        const m0 = ls0.submitLocal(scriptedAction(step, 0, rng0, false), viewYawForSlot(0, step));
        if (m0) {
          // 進入 fighting 且 P1 可行動時翻轉 1 個按鍵 bit（light.pressed = bit 9，只改傳給 slot 1 的封包）
          if (!injected && sim0.state.phase === 'fighting' && sim0.state.fighters[0].action.state === 'idle') {
            injected = true;
            injectFrame = m0.frame;
            const flipped: InputFrameMessage = {
              ...m0,
              buttons: m0.buttons ^ (1 << 9),
            };
            expect(ls1.receive(flipped).ok).toBe(true);
          } else {
            expect(ls1.receive(m0).ok).toBe(true);
          }
        }
      }
      if (ls1.canSubmitLocal()) {
        const m1 = ls1.submitLocal(scriptedAction(step, 1, rng1, false), viewYawForSlot(1, step));
        if (m1) expect(ls0.receive(m1).ok).toBe(true);
      }

      const s0 = ls0.advance();
      const s1 = ls1.advance();
      if (s0.status === 'ready') {
        sim0.step(s0.input);
        if (s0.hashDue) {
          const hm0 = ls0.commitLocalHash(s0.frame, hashMatchState(sim0.state));
          expect(ls1.receive(hm0).ok).toBe(true);
        }
      }
      if (s1.status === 'ready') {
        sim1.step(s1.input);
        if (s1.hashDue) {
          const hm1 = ls1.commitLocalHash(s1.frame, hashMatchState(sim1.state));
          expect(ls0.receive(hm1).ok).toBe(true);
        }
      }

      if (ls0.desync !== null && ls1.desync !== null) {
        detectedBothAt = ls0.desync.frame;
        break;
      }
    }

    expect(injected).toBe(true);
    expect(detectedBothAt).toBeGreaterThanOrEqual(injectFrame);
    // 應於下一個 15 幀檢查點（不超過 injectFrame + 15）即偵測
    expect(detectedBothAt).toBeLessThanOrEqual(Math.ceil(injectFrame / 15) * 15);
    expect(ls0.advance().status).toBe('desync');
    expect(ls1.advance().status).toBe('desync');
  });

  it('暫停一方 120 步時另一方全程 waitingRemote 且不推進，恢復後零 desync；再戰新 matchId 丟棄舊場次殘留訊息', () => {
    const cfg = createMatchConfig({ mode: 'pvp', fighters: ['police', 'courier'], seed: 333 });
    const sim0 = createCombatSimulation(cfg);
    const sim1 = createCombatSimulation(cfg);
    const ls0 = createLockstepSession({ localSlot: 0, matchId: 1, inputDelayFrames: 3, hashIntervalFrames: 30 });
    const ls1 = createLockstepSession({ localSlot: 1, matchId: 1, inputDelayFrames: 3, hashIntervalFrames: 30 });

    const rng0 = createRng(55);
    const rng1 = createRng(66);

    const runStep = (pauseP2: boolean): { s0Status: string } => {
      if (ls0.canSubmitLocal()) {
        const m0 = ls0.submitLocal(scriptedAction(ls0.nextFrame, 0, rng0, false), viewYawForSlot(0, ls0.nextFrame));
        if (m0) expect(ls1.receive(m0).ok).toBe(true);
      }
      if (!pauseP2 && ls1.canSubmitLocal()) {
        const m1 = ls1.submitLocal(scriptedAction(ls1.nextFrame, 1, rng1, false), viewYawForSlot(1, ls1.nextFrame));
        if (m1) expect(ls0.receive(m1).ok).toBe(true);
      }

      const s0 = ls0.advance();
      if (s0.status === 'ready') {
        sim0.step(s0.input);
        if (s0.hashDue) {
          expect(ls1.receive(ls0.commitLocalHash(s0.frame, hashMatchState(sim0.state))).ok).toBe(true);
        }
      }
      if (!pauseP2) {
        const s1 = ls1.advance();
        if (s1.status === 'ready') {
          sim1.step(s1.input);
          if (s1.hashDue) {
            expect(ls0.receive(ls1.commitLocalHash(s1.frame, hashMatchState(sim1.state))).ok).toBe(true);
          }
        }
      }
      return { s0Status: s0.status };
    };

    // 先同步跑 120 幀
    for (let i = 0; i < 120; i++) runStep(false);
    expect(sim0.state.tick).toBe(120);
    expect(sim1.state.tick).toBe(120);

    // 暫停 P2 120 步：P1 最多只會推進完已收到的延遲緩衝，其餘全程 waitingRemote 不前進
    let stalledCount = 0;
    let frozenTick = -1;
    for (let i = 0; i < 120; i++) {
      const { s0Status } = runStep(true);
      if (s0Status === 'waitingRemote') {
        stalledCount += 1;
        if (frozenTick === -1) frozenTick = sim0.state.tick;
        expect(sim0.state.tick).toBe(frozenTick);
      }
    }
    expect(stalledCount).toBeGreaterThanOrEqual(116);
    expect(sim1.state.tick).toBe(120);

    // 恢復後補跑 120 步並對齊，雙端完全一致無 desync
    for (let i = 0; i < 125; i++) runStep(false);
    expect(ls0.desync).toBeNull();
    expect(ls1.desync).toBeNull();
    // 追平至同一 tick
    while (sim1.state.tick < sim0.state.tick) {
      const s1 = ls1.advance();
      if (s1.status !== 'ready') break;
      sim1.step(s1.input);
      if (s1.hashDue) {
        expect(ls0.receive(ls1.commitLocalHash(s1.frame, hashMatchState(sim1.state))).ok).toBe(true);
      }
    }
    expect(sim0.state.tick).toBe(sim1.state.tick);
    expect(hashMatchState(sim0.state)).toBe(hashMatchState(sim1.state));

    // 再戰：新 matchId = 2 建立新 session，舊 matchId = 1 殘留訊息被靜默丟棄
    const rematchSession = createLockstepSession({ localSlot: 0, matchId: 2, inputDelayFrames: 3 });
    expect(
      rematchSession.receive({
        type: 'input_frame',
        matchId: 1,
        frame: 250,
        move: [100, -100],
        buttons: 1,
        viewYaw: 0,
      }).ok,
    ).toBe(true);
    expect(
      rematchSession.receive({
        type: 'state_hash',
        matchId: 1,
        frame: 30,
        hash: 0x12345678,
      }).ok,
    ).toBe(true);
    expect(rematchSession.desync).toBeNull();
    expect(rematchSession.nextFrame).toBe(1);
  });
});
