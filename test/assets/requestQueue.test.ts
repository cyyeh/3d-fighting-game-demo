import { describe, expect, it } from 'vitest';
import { MAX_CONCURRENT_ASSET_REQUESTS, createRequestQueue } from '../../src/assets/requestQueue';

const noSleep = (): Promise<void> => Promise.resolve();
const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('素材請求佇列（預覽代理同時 ≥ 12 個請求回 429）', () => {
  it('預設上限低於預覽代理的 12', () => {
    expect(MAX_CONCURRENT_ASSET_REQUESTS).toBeLessThan(12);
  });

  it('同時進行的請求不超過上限，全部完成', async () => {
    const queue = createRequestQueue({ limit: 6, sleep: noSleep });
    let inflight = 0;
    let peak = 0;
    const tasks = Array.from({ length: 33 }, (_, i) =>
      queue.run(async () => {
        inflight += 1;
        peak = Math.max(peak, inflight);
        await tick();
        inflight -= 1;
        return i;
      }),
    );
    const results = await Promise.all(tasks);
    expect(results).toEqual(Array.from({ length: 33 }, (_, i) => i));
    expect(peak).toBe(6);
    expect(queue.stats()).toMatchObject({ active: 0, waiting: 0, peak: 6 });
  });

  it('失敗會退避重試，重試期間不佔名額', async () => {
    const delays: number[] = [];
    const queue = createRequestQueue({ limit: 1, attempts: 4, baseDelayMs: 100, sleep: async (ms) => void delays.push(ms) });
    let calls = 0;
    const value = await queue.run(async () => {
      calls += 1;
      if (calls < 3) throw new Error('HTTP 429');
      return 'ok';
    });
    expect(value).toBe('ok');
    expect(calls).toBe(3);
    expect(delays).toEqual([100, 200]);
    expect(queue.stats()).toMatchObject({ active: 0, retries: 2 });
  });

  it('超過嘗試次數拋出最後的錯誤並釋放名額', async () => {
    const queue = createRequestQueue({ limit: 1, attempts: 2, sleep: noSleep });
    await expect(queue.run(async () => Promise.reject(new Error('gone')))).rejects.toThrow('gone');
    await expect(queue.run(async () => 'next')).resolves.toBe('next');
    expect(queue.stats().active).toBe(0);
  });

  it('AbortError 不重試', async () => {
    const queue = createRequestQueue({ limit: 1, attempts: 4, sleep: noSleep });
    let calls = 0;
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    await expect(
      queue.run(async () => {
        calls += 1;
        throw abort;
      }),
    ).rejects.toBe(abort);
    expect(calls).toBe(1);
  });
});
