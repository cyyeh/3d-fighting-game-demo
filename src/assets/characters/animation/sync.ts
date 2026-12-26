/**
 * 標準化進度同步（分段線性時間扭曲）。
 *
 * 核心給的 `progress`（frame / totalFrames）經過以 `(syncMarkers[i] → impactMarkers[i])`
 * 為節點的分段線性映射，得到片段的標準化時間；兩端固定 0→0、1→1。
 * 段數不符、非遞增或缺值時退回線性。
 */

export function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function strictlyIncreasingInside(m: readonly number[]): boolean {
  let prev = 0;
  for (const v of m) {
    if (!(v > prev) || v >= 1) return false;
    prev = v;
  }
  return true;
}

/** 核心進度 → 片段標準化時間。 */
export function warpProgress(
  progress: number,
  impactMarkers: readonly number[] | undefined,
  syncMarkers: readonly number[] | undefined,
): number {
  const p = clamp01(Number.isFinite(progress) ? progress : 0);
  if (!impactMarkers || !syncMarkers) return p;
  if (impactMarkers.length === 0 || impactMarkers.length !== syncMarkers.length) return p;
  if (!strictlyIncreasingInside(impactMarkers) || !strictlyIncreasingInside(syncMarkers)) return p;
  let x0 = 0;
  let y0 = 0;
  for (let i = 0; i <= syncMarkers.length; i++) {
    const x1 = i < syncMarkers.length ? (syncMarkers[i] as number) : 1;
    const y1 = i < impactMarkers.length ? (impactMarkers[i] as number) : 1;
    if (p <= x1) return y0 + ((p - x0) / (x1 - x0)) * (y1 - y0);
    x0 = x1;
    y0 = y1;
  }
  return 1;
}

/** 片段標準化時間 → 核心進度（warpProgress 的反函數）。 */
export function unwarpProgress(
  clipTime: number,
  impactMarkers: readonly number[] | undefined,
  syncMarkers: readonly number[] | undefined,
): number {
  return warpProgress(clipTime, syncMarkers, impactMarkers);
}
