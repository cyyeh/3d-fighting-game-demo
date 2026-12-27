import { describe, expect, it } from 'vitest';
import {
  AUDIO_UNLOCK_EVENTS,
  createAudioUnlocker,
  needsResume,
  type UnlockableAudioContext,
} from '../../src/audio/unlock';
import { createAudioSystem } from '../../src/audio/system';

interface FakeOptions {
  state: string;
  /** resume() 的行為：成功後切到 running、回傳 rejected promise，或同步丟錯。 */
  resume?: 'ok' | 'reject' | 'throw';
  sourceThrows?: boolean;
  startThrows?: boolean;
}

function fakeContext(options: FakeOptions) {
  const log = { resumes: 0, buffers: [] as number[], sources: 0, starts: 0, connects: 0, rejections: 0 };
  const ctx = {
    state: options.state,
    sampleRate: 48000,
    destination: { id: 'destination' },
    resume(): Promise<void> {
      log.resumes += 1;
      if (options.resume === 'throw') throw new Error('InvalidStateError');
      if (options.resume === 'reject') {
        log.rejections += 1;
        return Promise.reject(new Error('NotAllowedError'));
      }
      ctx.state = 'running';
      return Promise.resolve();
    },
    createBuffer(_channels: number, length: number): unknown {
      log.buffers.push(length);
      return { length };
    },
    createBufferSource() {
      if (options.sourceThrows) throw new Error('NotSupportedError');
      log.sources += 1;
      return {
        buffer: null as unknown,
        onended: null as unknown,
        connect(destination: unknown) {
          if (destination === ctx.destination) log.connects += 1;
        },
        disconnect() {},
        start() {
          if (options.startThrows) throw new Error('InvalidStateError');
          log.starts += 1;
        },
      };
    },
  };
  return { ctx: ctx as UnlockableAudioContext & { state: string }, log };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe('Web Audio 解鎖（iOS Safari）', () => {
  it("needsResume：'suspended' 與 iOS 的 'interrupted' 需要 resume，其餘不用", () => {
    expect(needsResume('suspended')).toBe(true);
    expect(needsResume('interrupted')).toBe(true);
    expect(needsResume('running')).toBe(false);
    expect(needsResume('closed')).toBe(false);
    expect(needsResume('unavailable')).toBe(false);
  });

  it('解鎖手勢涵蓋 touchstart / touchend / pointerdown / keydown', () => {
    for (const type of ['touchstart', 'touchend', 'pointerdown', 'keydown']) {
      expect(AUDIO_UNLOCK_EVENTS as readonly string[]).toContain(type);
    }
  });

  for (const state of ['suspended', 'interrupted']) {
    it(`${state}：resume() 並在同一次呼叫內播 1 個取樣的靜音緩衝區`, async () => {
      const { ctx, log } = fakeContext({ state });
      const unlocker = createAudioUnlocker(ctx);
      expect(unlocker.warmed).toBe(false);
      unlocker.unlock();
      expect(log.resumes).toBe(1);
      expect(log.buffers).toEqual([1]);
      expect(log.sources).toBe(1);
      expect(log.connects).toBe(1);
      expect(log.starts).toBe(1);
      await flush();
      expect(ctx.state).toBe('running');
      expect(unlocker.warmed).toBe(true);
    });
  }

  it('running 且已暖機：重複手勢不再 resume 也不重播', () => {
    const { ctx, log } = fakeContext({ state: 'suspended' });
    const unlocker = createAudioUnlocker(ctx);
    unlocker.unlock();
    expect(ctx.state).toBe('running');
    for (let i = 0; i < 5; i += 1) unlocker.unlock();
    expect(log.resumes).toBe(1);
    expect(log.starts).toBe(1);
    // 靜音緩衝區只建立一次。
    expect(log.buffers).toEqual([1]);
  });

  it('一開始就是 running（桌機已允許自動播放）：暖機一次，不呼叫 resume', () => {
    const { ctx, log } = fakeContext({ state: 'running' });
    const unlocker = createAudioUnlocker(ctx);
    unlocker.unlock();
    unlocker.unlock();
    expect(log.resumes).toBe(0);
    expect(log.starts).toBe(1);
    expect(unlocker.warmed).toBe(true);
  });

  it('解鎖後又被 iOS 中斷（來電、切到背景）：下一次手勢重新 resume 並重播靜音緩衝區', () => {
    const { ctx, log } = fakeContext({ state: 'suspended' });
    const unlocker = createAudioUnlocker(ctx);
    unlocker.unlock();
    expect(log.starts).toBe(1);

    ctx.state = 'interrupted';
    unlocker.unlock();
    expect(log.resumes).toBe(2);
    expect(log.starts).toBe(2);
    expect(ctx.state).toBe('running');
    expect(log.buffers).toEqual([1]);

    ctx.state = 'suspended';
    unlocker.unlock();
    expect(log.resumes).toBe(3);
    expect(log.starts).toBe(3);
  });

  it('closed：不做任何事', () => {
    const { ctx, log } = fakeContext({ state: 'closed' });
    const unlocker = createAudioUnlocker(ctx);
    unlocker.unlock();
    expect(log).toEqual({ resumes: 0, buffers: [], sources: 0, starts: 0, connects: 0, rejections: 0 });
    expect(unlocker.warmed).toBe(false);
  });

  it('resume() 被拒絕（不在手勢內）：不外拋、沒有未處理的 rejection，下一次手勢再試', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown): void => void unhandled.push(reason);
    process.on('unhandledRejection', onUnhandled);
    try {
      const { ctx, log } = fakeContext({ state: 'interrupted', resume: 'reject' });
      const unlocker = createAudioUnlocker(ctx);
      expect(() => unlocker.unlock()).not.toThrow();
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(log.rejections).toBe(1);
      expect(ctx.state).toBe('interrupted');
      expect(() => unlocker.unlock()).not.toThrow();
      await flush();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(log.resumes).toBe(2);
      expect(log.starts).toBe(2);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('resume() 同步丟錯、createBufferSource 或 start 丟錯都不外拋，且之後仍會重試', () => {
    const thrown = fakeContext({ state: 'suspended', resume: 'throw' });
    const a = createAudioUnlocker(thrown.ctx);
    expect(() => a.unlock()).not.toThrow();
    expect(thrown.log.resumes).toBe(1);

    const noSource = fakeContext({ state: 'suspended', sourceThrows: true });
    const b = createAudioUnlocker(noSource.ctx);
    expect(() => b.unlock()).not.toThrow();
    expect(noSource.log.resumes).toBe(1);
    expect(b.warmed).toBe(false);
    // resume 成功但靜音緩衝區沒播成：下一次仍會嘗試暖機。
    expect(noSource.ctx.state).toBe('running');
    expect(() => b.unlock()).not.toThrow();
    expect(noSource.log.resumes).toBe(1);
    expect(noSource.log.buffers).toEqual([1]);

    const noStart = fakeContext({ state: 'running', startThrows: true });
    const c = createAudioUnlocker(noStart.ctx);
    expect(() => c.unlock()).not.toThrow();
    expect(c.warmed).toBe(false);
  });

  it('讀取 state 就丟錯的環境也不外拋', () => {
    const broken = {
      get state(): string {
        throw new Error('gone');
      },
      sampleRate: 0,
      destination: {},
      resume: () => Promise.resolve(),
      createBuffer: () => ({}),
      createBufferSource: () => ({ buffer: null, connect() {}, start() {} }),
    } as UnlockableAudioContext;
    expect(() => createAudioUnlocker(broken).unlock()).not.toThrow();
  });
});

describe('AudioSystem.state', () => {
  it("沒有 AudioContext 的環境回報 'unavailable'，unlock 可重複呼叫", () => {
    const audio = createAudioSystem({ masterVolume: 0.5, muted: false });
    expect(audio.state).toBe('unavailable');
    expect(() => {
      audio.unlock();
      audio.unlock();
    }).not.toThrow();
    audio.dispose();
  });

  it('有 AudioContext 時回報即時狀態（含 iOS interrupted），unlock 會 resume 並播靜音緩衝區', () => {
    const log = { resumes: 0, starts: 0, closed: 0 };
    const param = () => ({
      value: 0,
      setValueAtTime() {},
      setTargetAtTime() {},
      cancelScheduledValues() {},
      exponentialRampToValueAtTime() {},
    });
    const node = () => ({ connect() {}, disconnect() {}, gain: param(), frequency: param(), Q: param(), type: 'lowpass' });
    class FakeAudioContext {
      state = 'suspended';
      sampleRate = 8000;
      currentTime = 0;
      destination = {};
      createGain() {
        return node();
      }
      createBiquadFilter() {
        return node();
      }
      createBuffer(_channels: number, length: number) {
        return { getChannelData: () => new Float32Array(length) };
      }
      createBufferSource() {
        return {
          ...node(),
          buffer: null,
          loop: false,
          onended: null,
          start: () => {
            log.starts += 1;
          },
          stop() {},
        };
      }
      resume() {
        log.resumes += 1;
        this.state = 'running';
        return Promise.resolve();
      }
      close() {
        log.closed += 1;
        this.state = 'closed';
        return Promise.resolve();
      }
    }
    const host = globalThis as { AudioContext?: unknown };
    const previous = host.AudioContext;
    let instance: FakeAudioContext | null = null;
    host.AudioContext = class extends FakeAudioContext {
      constructor() {
        super();
        instance = this;
      }
    };
    try {
      const audio = createAudioSystem({ masterVolume: 0.5, muted: false });
      expect(audio.state).toBe('suspended');
      audio.unlock();
      expect(log.resumes).toBe(1);
      expect(log.starts).toBe(1);
      expect(audio.state).toBe('running');

      (instance as unknown as FakeAudioContext).state = 'interrupted';
      expect(audio.state).toBe('interrupted');
      audio.unlock();
      expect(log.resumes).toBe(2);
      expect(log.starts).toBe(2);
      expect(audio.state).toBe('running');

      audio.dispose();
      expect(log.closed).toBe(1);
      expect(audio.state).toBe('closed');
      expect(() => audio.unlock()).not.toThrow();
      expect(log.resumes).toBe(2);
    } finally {
      host.AudioContext = previous;
    }
  });
});
