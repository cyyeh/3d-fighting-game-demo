/**
 * 決定性偽亂數產生器（mulberry32）。
 * 核心與 AI 禁止使用 Math.random，一律由此模組以 MatchConfig.seed 衍生。
 */

export interface SeededRng {
  /** 回傳 [0, 1) 均勻分布浮點數。 */
  next(): number;
  /** 回傳 [0, n) 均勻分布整數（n <= 0 回傳 0）。 */
  int(n: number): number;
  /** 目前內部 uint32 狀態，供除錯或決定性檢驗。 */
  state(): number;
}

export function createRng(seed: number): SeededRng {
  let s = seed >>> 0;

  const next = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  return {
    next,
    int(n: number): number {
      if (n <= 0) return 0;
      return Math.floor(next() * n);
    },
    state(): number {
      return s;
    },
  };
}
