import { describe, expect, it } from 'vitest';
import { createFreeList } from '../../src/vfx/pool';

describe('特效索引池', () => {
  it('固定容量、忽略重複歸還，reset 後可再借滿', () => {
    const pool = createFreeList(3);
    expect(pool.capacity).toBe(3);
    const a = pool.acquire();
    const b = pool.acquire();
    const c = pool.acquire();
    expect(pool.acquire()).toBeNull();
    expect(pool.activeCount).toBe(3);
    pool.release(a ?? -1);
    pool.release(a ?? -1);
    expect(pool.activeCount).toBe(2);
    expect(pool.acquire()).toBe(a);
    pool.release(b ?? -1);
    pool.release(c ?? -1);
    pool.release(a ?? -1);
    pool.reset();
    expect(pool.activeCount).toBe(0);
    expect([pool.acquire(), pool.acquire(), pool.acquire()].sort()).toEqual([0, 1, 2]);
  });
});
