/**
 * 決定性亂數（mulberry32）：場地建置與粒子系統禁用 Math.random，確保 measured 與測試完全可重現。
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SeededRng {
  next(): number;
  range(min: number, max: number): number;
  int(minInclusive: number, maxInclusive: number): number;
  chance(probability: number): boolean;
}

export function createRng(seed: number): SeededRng {
  const fn = mulberry32(seed);
  return {
    next: fn,
    range(min: number, max: number): number {
      return min + (max - min) * fn();
    },
    int(minInclusive: number, maxInclusive: number): number {
      return minInclusive + Math.floor(fn() * (maxInclusive - minInclusive + 1));
    },
    chance(probability: number): boolean {
      return fn() < probability;
    },
  };
}
