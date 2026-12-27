/**
 * 12 場地共用的程序化 DataTexture 產生器（STG-PROC，本專案程序化生成、零外部檔案）。
 *
 * - createBoundaryBandTexture：12–12.8m 邊界標示環貼圖（u 沿圓周重複、v 由內圈 12m → 外圈 12.8m）。
 * - createSignPanelTexture：招牌／看板／儀表／螢幕面板（map + emissiveMap 共用）。
 * - createDigitDisplayTexture：可零配置重繪的七段數字顯示（列車倒數、回合計時鐘、壓力錶數值）。
 *
 * 全部以 createRng 決定性生成（禁用 Math.random），邊長 ≤ 512，經 ResourceTracker 追蹤，dispose 一併釋放。
 */

import { Color, type DataTexture } from 'three';
import { finalizeDataTexture } from './textures';
import type { ResourceTracker } from './resources';
import { createRng } from './rng';

const MAX_PROC_TEXTURE_SIZE = 512;

function clampSize(v: number | undefined, fallback: number): number {
  const n = Math.round(v ?? fallback);
  return Math.max(8, Math.min(MAX_PROC_TEXTURE_SIZE, n));
}

/** sRGB hex → 0–255 位元組三元組（直接寫入 sRGB DataTexture）。 */
function hexBytes(hex: string): [number, number, number] {
  // Color 內部為線性；getHexString 會轉回 sRGB，roundtrip 與輸入 hex 一致
  const h = new Color(hex).getHexString();
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function smooth01(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

/** 可平鋪的 2D value noise（周期 period 格）。 */
function makeTileNoise(seed: number, period: number): (u: number, v: number) => number {
  const rng = createRng(seed);
  const grid = new Float32Array(period * period);
  for (let i = 0; i < grid.length; i++) grid[i] = rng.next();
  return (u: number, v: number): number => {
    const gx = u * period;
    const gy = v * period;
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const sx = smooth01(gx - x0);
    const sy = smooth01(gy - y0);
    const ix0 = ((x0 % period) + period) % period;
    const iy0 = ((y0 % period) + period) % period;
    const ix1 = (ix0 + 1) % period;
    const iy1 = (iy0 + 1) % period;
    const a = grid[iy0 * period + ix0]!;
    const b = grid[iy0 * period + ix1]!;
    const c = grid[iy1 * period + ix0]!;
    const d = grid[iy1 * period + ix1]!;
    const top = a + (b - a) * sx;
    const bot = c + (d - c) * sx;
    return top + (bot - top) * sy;
  };
}

class PixelCanvas {
  readonly data: Uint8Array;
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8Array(width * height * 4);
  }

  fill(rgb: readonly [number, number, number]): void {
    for (let i = 0; i < this.width * this.height; i++) {
      this.data[i * 4] = rgb[0];
      this.data[i * 4 + 1] = rgb[1];
      this.data[i * 4 + 2] = rgb[2];
      this.data[i * 4 + 3] = 255;
    }
  }

  /** 以 alpha（0–1）把顏色混入像素。 */
  blend(x: number, y: number, rgb: readonly [number, number, number], alpha: number): void {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height || alpha <= 0) return;
    const a = Math.min(1, alpha);
    const i = (y * this.width + x) * 4;
    this.data[i] = Math.round(this.data[i]! + (rgb[0] - this.data[i]!) * a);
    this.data[i + 1] = Math.round(this.data[i + 1]! + (rgb[1] - this.data[i + 1]!) * a);
    this.data[i + 2] = Math.round(this.data[i + 2]! + (rgb[2] - this.data[i + 2]!) * a);
  }

  rect(x0: number, y0: number, w: number, h: number, rgb: readonly [number, number, number], alpha = 1): void {
    const xs = Math.max(0, Math.floor(x0));
    const ys = Math.max(0, Math.floor(y0));
    const xe = Math.min(this.width, Math.ceil(x0 + w));
    const ye = Math.min(this.height, Math.ceil(y0 + h));
    for (let y = ys; y < ye; y++) for (let x = xs; x < xe; x++) this.blend(x, y, rgb, alpha);
  }

  disc(cx: number, cy: number, r: number, rgb: readonly [number, number, number], alpha = 1, feather = 1): void {
    const xs = Math.max(0, Math.floor(cx - r - feather));
    const ys = Math.max(0, Math.floor(cy - r - feather));
    const xe = Math.min(this.width - 1, Math.ceil(cx + r + feather));
    const ye = Math.min(this.height - 1, Math.ceil(cy + r + feather));
    for (let y = ys; y <= ye; y++) {
      for (let x = xs; x <= xe; x++) {
        const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
        const cover = Math.max(0, Math.min(1, (r + feather * 0.5 - d) / Math.max(0.001, feather)));
        this.blend(x, y, rgb, cover * alpha);
      }
    }
  }

  ring(cx: number, cy: number, r: number, thickness: number, rgb: readonly [number, number, number], alpha = 1): void {
    const xs = Math.max(0, Math.floor(cx - r - thickness));
    const ys = Math.max(0, Math.floor(cy - r - thickness));
    const xe = Math.min(this.width - 1, Math.ceil(cx + r + thickness));
    const ye = Math.min(this.height - 1, Math.ceil(cy + r + thickness));
    for (let y = ys; y <= ye; y++) {
      for (let x = xs; x <= xe; x++) {
        const d = Math.abs(Math.hypot(x + 0.5 - cx, y + 0.5 - cy) - r);
        const cover = Math.max(0, Math.min(1, thickness * 0.5 + 0.5 - d));
        this.blend(x, y, rgb, cover * alpha);
      }
    }
  }

  line(x0: number, y0: number, x1: number, y1: number, thickness: number, rgb: readonly [number, number, number], alpha = 1): void {
    const len = Math.max(1, Math.hypot(x1 - x0, y1 - y0));
    const steps = Math.ceil(len * 2);
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      this.disc(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, thickness * 0.5, rgb, alpha, 1);
    }
  }

  /** 霓虹光暈：距離衰減的加亮。 */
  glowLine(x0: number, y0: number, x1: number, y1: number, core: number, halo: number, rgb: readonly [number, number, number]): void {
    const xs = Math.max(0, Math.floor(Math.min(x0, x1) - halo));
    const ys = Math.max(0, Math.floor(Math.min(y0, y1) - halo));
    const xe = Math.min(this.width - 1, Math.ceil(Math.max(x0, x1) + halo));
    const ye = Math.min(this.height - 1, Math.ceil(Math.max(y0, y1) + halo));
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len2 = Math.max(1e-6, dx * dx + dy * dy);
    for (let y = ys; y <= ye; y++) {
      for (let x = xs; x <= xe; x++) {
        const px = x + 0.5 - x0;
        const py = y + 0.5 - y0;
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / len2));
        const d = Math.hypot(px - dx * t, py - dy * t);
        if (d <= core) {
          this.blend(x, y, [255, 255, 255], 0.55);
          this.blend(x, y, rgb, 0.6);
        } else if (d <= halo) {
          const k = 1 - (d - core) / Math.max(0.001, halo - core);
          this.blend(x, y, rgb, k * k * 0.7);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 邊界標示環
// ---------------------------------------------------------------------------

export type BoundaryBandPattern =
  /** 捷運：黃色立體導盲點陣 + 內外反光白邊。 */
  | 'tactile'
  /** 汽修廠／變電所：雙色 45° 斜紋警戒帶。 */
  | 'hazard'
  /** 拳擊館：內緣主色線 + 外緣副色線 + 角區白色刻記（u = 0）。 */
  | 'dualLine'
  /** 咖啡館：嵌入式黃銅飾條（中央亮帶 + 兩側深色溝槽）。 */
  | 'inlay'
  /** 鋸木廠：斷續粉筆放樣線 + 週期鐵軌枕木刻記。 */
  | 'chalk'
  /** 化學實驗室：隔離貼線 + 象限長刻度與等距短刻度。 */
  | 'ticks'
  /** 夜市：斑駁虛線 + 外側小燈泡串（亮點可兼作 emissiveMap）。 */
  | 'dashedBulbs';

export interface BoundaryBandOptions {
  pattern: BoundaryBandPattern;
  /** 環帶底色（通常接近地板色）。 */
  base: string;
  /** 主標示色。 */
  primary: string;
  /** 副色（斜紋暗色、外緣線、燈泡、反光邊…），預設白。 */
  secondary?: string;
  /** 0–1 磨損／褪色程度（以可平鋪雜訊把標示混回底色），預設 0.25。 */
  wear?: number;
  seed?: number;
  /** 邊長（預設 256，≤ 512）。 */
  size?: number;
}

/**
 * 建立 12–12.8m 邊界標示環貼圖（sRGB、RepeatWrapping）。搭配 createArenaFloorAndBoundary 的
 * `boundaryRepeats`（每圈重複次數）使用：u 沿圓周、v = 0 內圈（12m）→ v = 1 外圈（12.8m）。
 */
export function createBoundaryBandTexture(tracker: ResourceTracker, opts: BoundaryBandOptions): DataTexture {
  const size = clampSize(opts.size, 256);
  const seed = opts.seed ?? 517;
  const wear = Math.max(0, Math.min(1, opts.wear ?? 0.25));
  const base = hexBytes(opts.base);
  const primary = hexBytes(opts.primary);
  const secondary = hexBytes(opts.secondary ?? '#F2F2F2');
  const dark: [number, number, number] = [Math.round(base[0] * 0.45), Math.round(base[1] * 0.45), Math.round(base[2] * 0.45)];
  const noise = makeTileNoise(seed, 8);
  const fine = makeTileNoise(seed + 77, 32);

  const cv = new PixelCanvas(size, size);
  cv.fill(base);

  for (let y = 0; y < size; y++) {
    const v = (y + 0.5) / size;
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      // 磨損遮罩：高於門檻的區塊把標示退回底色
      const worn = noise(u, v) * 0.7 + fine(u, v) * 0.3;
      const keep = 1 - wear * smooth01((worn - 0.35) / 0.4);
      let mark: readonly [number, number, number] | null = null;
      let alpha = 0;

      switch (opts.pattern) {
        case 'tactile': {
          if (v < 0.08 || v > 0.92) {
            mark = secondary;
            alpha = 1;
          } else if (v > 0.14 && v < 0.86) {
            mark = primary;
            alpha = 1;
          }
          break;
        }
        case 'hazard': {
          if (v < 0.07 || v > 0.93) {
            mark = dark;
            alpha = 1;
          } else {
            const diag = (u * 4 + v) % 1;
            mark = diag < 0.5 ? primary : secondary;
            alpha = 1;
          }
          break;
        }
        case 'dualLine': {
          if (v > 0.12 && v < 0.42) {
            mark = primary;
            alpha = 1;
          } else if (v > 0.58 && v < 0.88) {
            mark = secondary;
            alpha = 1;
          }
          if (u < 0.035) {
            mark = [242, 242, 242];
            alpha = 1;
          }
          break;
        }
        case 'inlay': {
          if (v > 0.3 && v < 0.7) {
            const hl = 1 - Math.abs(v - 0.5) / 0.2;
            const lift = 0.78 + 0.32 * hl;
            mark = [
              Math.min(255, Math.round(primary[0] * lift)),
              Math.min(255, Math.round(primary[1] * lift)),
              Math.min(255, Math.round(primary[2] * lift)),
            ];
            alpha = 1;
          } else if ((v > 0.24 && v <= 0.3) || (v >= 0.7 && v < 0.76)) {
            mark = dark;
            alpha = 1;
          }
          break;
        }
        case 'chalk': {
          if (v > 0.38 && v < 0.62) {
            const grain = fine(u * 3, v * 3);
            mark = primary;
            alpha = grain > 0.22 ? 0.9 : 0.35;
          }
          if (u % 0.25 < 0.04 && v > 0.12 && v < 0.88) {
            mark = secondary;
            alpha = 1;
          }
          break;
        }
        case 'ticks': {
          if (v > 0.4 && v < 0.6) {
            mark = primary;
            alpha = 1;
          }
          const longTick = u < 0.02 && v > 0.08 && v < 0.92;
          const shortTick = u % 0.125 < 0.012 && v > 0.25 && v < 0.75;
          if (longTick || shortTick) {
            mark = secondary;
            alpha = 1;
          }
          break;
        }
        case 'dashedBulbs': {
          if (v > 0.18 && v < 0.48 && u % 0.5 < 0.32) {
            mark = primary;
            alpha = 1;
          }
          break;
        }
      }
      if (mark && alpha > 0) {
        // 磨損不影響小燈泡與刻度等「硬標記」以外的區域
        cv.blend(x, y, mark, alpha * (opts.pattern === 'inlay' ? 1 : keep));
      }
    }
  }

  // 圓點類標記以 disc 繪製（抗鋸齒）
  if (opts.pattern === 'tactile') {
    const cols = 8;
    const rows = 3;
    const r = size * 0.035;
    for (let j = 0; j < rows; j++) {
      for (let i = 0; i < cols; i++) {
        const cx = ((i + 0.5 + (j % 2) * 0.5) / cols) * size;
        const cy = (0.24 + j * 0.26) * size;
        cv.disc(cx + r * 0.25, cy - r * 0.25, r, dark, 0.35, 1.5);
        cv.disc(cx, cy, r, primary, 1, 1.5);
        cv.disc(cx - r * 0.3, cy + r * 0.3, r * 0.35, [255, 255, 255], 0.35, 1.5);
      }
    }
  } else if (opts.pattern === 'dashedBulbs') {
    for (let i = 0; i < 4; i++) {
      const cx = ((i + 0.5) / 4) * size;
      const cy = 0.74 * size;
      cv.disc(cx, cy, size * 0.045, secondary, 0.35, size * 0.04);
      cv.disc(cx, cy, size * 0.022, [255, 250, 230], 1, 1.5);
    }
  }

  return finalizeDataTexture(cv.data, size, size, 'srgb', tracker, 'repeat');
}

// ---------------------------------------------------------------------------
// 招牌／看板／儀表面板
// ---------------------------------------------------------------------------

export type SignPanelLayout =
  /** 偽文字列（燈箱招牌、黑板豆單、賽場橫幅、警告立牌）。 */
  | 'glyphRows'
  /** 捷運路線圖：主線＋站點圓＋站名偽文字，可加第二條支線。 */
  | 'routeMap'
  /** 配電盤／壓力錶：2×4 圓形儀表與底部 LED 指示燈列。 */
  | 'gauges'
  /** 光譜／示波器曲線與格線（化學實驗室光譜螢幕、配電波形）。 */
  | 'waveform'
  /** 霓虹燈管外框＋內部燈管筆畫（夜市直招、咖啡館霓虹）。 */
  | 'neonFrame';

export interface SignPanelOptions {
  layout: SignPanelLayout;
  /** 預設 256×128，各邊 ≤ 512。 */
  width?: number;
  height?: number;
  background: string;
  /** 墨色調色盤（至少 1 色；第 1 色為主色）。 */
  ink: readonly string[];
  /** 外框色（省略則無框）。 */
  border?: string;
  /** glyphRows 列數（預設 3）。 */
  rows?: number;
  seed?: number;
}

/** 在 (x, y, w, h) 格內畫一個決定性的偽方塊字（橫豎筆畫）。 */
function drawPseudoGlyph(
  cv: PixelCanvas,
  x: number,
  y: number,
  w: number,
  h: number,
  rgb: readonly [number, number, number],
  rng: ReturnType<typeof createRng>,
): void {
  const stroke = Math.max(1, Math.round(Math.min(w, h) * 0.14));
  const strokes = 2 + rng.int(0, 3);
  for (let s = 0; s < strokes; s++) {
    if (rng.chance(0.5)) {
      const yy = y + rng.range(0.1, 0.9) * h;
      const xa = x + rng.range(0, 0.35) * w;
      const xb = x + rng.range(0.65, 1) * w;
      cv.rect(xa, yy - stroke / 2, xb - xa, stroke, rgb);
    } else {
      const xx = x + rng.range(0.1, 0.9) * w;
      const ya = y + rng.range(0, 0.3) * h;
      const yb = y + rng.range(0.7, 1) * h;
      cv.rect(xx - stroke / 2, ya, stroke, yb - ya, rgb);
    }
  }
  if (rng.chance(0.35)) cv.rect(x + w * 0.1, y + h * 0.1, stroke, h * 0.8, rgb);
}

/**
 * 建立招牌／看板／儀表面板貼圖（sRGB、ClampToEdge）。建議同時設為材質 `map` 與 `emissiveMap`
 * （emissive 設白色、以 emissiveIntensity 控制亮度／閃爍），一張貼圖兼顧白天色與夜間發光。
 */
export function createSignPanelTexture(tracker: ResourceTracker, opts: SignPanelOptions): DataTexture {
  const w = clampSize(opts.width, 256);
  const h = clampSize(opts.height, 128);
  const rng = createRng(opts.seed ?? 733);
  const inks = (opts.ink.length > 0 ? opts.ink : ['#FFFFFF']).map(hexBytes);
  const ink0 = inks[0]!;
  const inkAt = (i: number): [number, number, number] => inks[i % inks.length]!;
  const cv = new PixelCanvas(w, h);
  cv.fill(hexBytes(opts.background));

  const pad = Math.round(Math.min(w, h) * 0.08);

  switch (opts.layout) {
    case 'glyphRows': {
      const rows = Math.max(1, Math.min(8, opts.rows ?? 3));
      const rowH = (h - pad * 2) / rows;
      for (let r = 0; r < rows; r++) {
        const gh = rowH * 0.72;
        const gw = gh * 0.9;
        const count = Math.max(1, Math.floor((w - pad * 2) / (gw * 1.15)));
        const lineInk = inkAt(r);
        const used = rng.int(Math.max(1, Math.floor(count * 0.55)), count);
        for (let c = 0; c < used; c++) {
          drawPseudoGlyph(cv, pad + c * gw * 1.15, pad + r * rowH + (rowH - gh) / 2, gw, gh, lineInk, rng);
        }
      }
      break;
    }
    case 'routeMap': {
      const lineY = h * 0.5;
      const thick = Math.max(3, Math.round(h * 0.09));
      cv.rect(pad, lineY - thick / 2, w - pad * 2, thick, ink0);
      if (inks.length > 2) {
        const branch = inkAt(2);
        const bx = w * 0.62;
        cv.line(bx, lineY, bx + w * 0.16, lineY - h * 0.28, thick * 0.8, branch);
        cv.rect(bx + w * 0.16, lineY - h * 0.28 - thick * 0.4, w - pad - (bx + w * 0.16), thick * 0.8, branch);
      }
      const stations = Math.max(4, Math.round(w / 36));
      const label = inkAt(1);
      for (let s = 0; s < stations; s++) {
        const sx = pad + ((s + 0.5) / stations) * (w - pad * 2);
        const big = s === Math.floor(stations / 2);
        cv.disc(sx, lineY, thick * (big ? 1.05 : 0.75), [255, 255, 255], 1, 1.2);
        cv.ring(sx, lineY, thick * (big ? 1.05 : 0.75), Math.max(1.5, thick * 0.3), ink0);
        const gy = s % 2 === 0 ? lineY - thick * 3.2 : lineY + thick * 1.6;
        drawPseudoGlyph(cv, sx - thick * 0.8, gy, thick * 1.6, thick * 1.6, label, rng);
      }
      break;
    }
    case 'gauges': {
      const cols = 4;
      const rows = 2;
      const cellW = (w - pad * 2) / cols;
      const cellH = (h - pad * 3) / rows;
      const radius = Math.min(cellW, cellH) * 0.4;
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const cx = pad + cellW * (c + 0.5);
          const cy = pad + cellH * (r + 0.5);
          cv.disc(cx, cy, radius, [236, 238, 232], 1, 1.2);
          cv.ring(cx, cy, radius, Math.max(1.5, radius * 0.12), ink0);
          for (let t = 0; t <= 8; t++) {
            const a = Math.PI * 0.75 + (t / 8) * Math.PI * 1.5;
            cv.line(
              cx + Math.cos(a) * radius * 0.72,
              cy + Math.sin(a) * radius * 0.72,
              cx + Math.cos(a) * radius * 0.88,
              cy + Math.sin(a) * radius * 0.88,
              1.2,
              [40, 44, 48],
            );
          }
          const needle = Math.PI * 0.75 + rng.range(0.15, 0.85) * Math.PI * 1.5;
          cv.line(cx, cy, cx + Math.cos(needle) * radius * 0.8, cy + Math.sin(needle) * radius * 0.8, 1.8, [200, 30, 24]);
          cv.disc(cx, cy, radius * 0.1, [30, 30, 30], 1, 1);
        }
      }
      const leds = 8;
      for (let i = 0; i < leds; i++) {
        const lx = pad + ((i + 0.5) / leds) * (w - pad * 2);
        const ly = h - pad * 1.1;
        cv.disc(lx, ly, Math.max(2, h * 0.035), inkAt(1 + (i % Math.max(1, inks.length - 1))), 1, 1.5);
      }
      break;
    }
    case 'waveform': {
      const gridInk = inkAt(inks.length > 2 ? 2 : 0);
      for (let gx = 0; gx <= 8; gx++) cv.rect(pad + (gx / 8) * (w - pad * 2), pad, 1, h - pad * 2, gridInk, 0.22);
      for (let gy = 0; gy <= 4; gy++) cv.rect(pad, pad + (gy / 4) * (h - pad * 2), w - pad * 2, 1, gridInk, 0.22);
      const curves = Math.min(2, inks.length);
      for (let k = 0; k < curves; k++) {
        const col = inkAt(k);
        const peaks = [rng.range(0.15, 0.4), rng.range(0.45, 0.6), rng.range(0.65, 0.9)];
        let prevX = pad;
        let prevY = h - pad;
        for (let x = pad; x <= w - pad; x += 2) {
          const t = (x - pad) / Math.max(1, w - pad * 2);
          let val = 0.08 + 0.04 * Math.sin(t * 60 + k);
          for (const p of peaks) val += Math.exp(-((t - p) * (t - p)) / 0.0012) * (0.55 + 0.3 * k);
          const y = h - pad - Math.min(1, val) * (h - pad * 2) * (k === 0 ? 0.9 : 0.6);
          cv.line(prevX, prevY, x, y, 2, col);
          prevX = x;
          prevY = y;
        }
      }
      break;
    }
    case 'neonFrame': {
      const tube = inkAt(0);
      const inner = inkAt(1);
      const core = Math.max(1.2, Math.min(w, h) * 0.018);
      const halo = core * 4.5;
      const x0 = pad;
      const y0 = pad;
      const x1 = w - pad;
      const y1 = h - pad;
      cv.glowLine(x0, y0, x1, y0, core, halo, tube);
      cv.glowLine(x1, y0, x1, y1, core, halo, tube);
      cv.glowLine(x1, y1, x0, y1, core, halo, tube);
      cv.glowLine(x0, y1, x0, y0, core, halo, tube);
      const glyphs = Math.max(2, Math.floor((w - pad * 4) / (h * 0.5)));
      const gw = (w - pad * 4) / glyphs;
      for (let g = 0; g < glyphs; g++) {
        const gx = pad * 2 + g * gw + gw * 0.15;
        const gy = h * 0.28;
        const gh = h * 0.44;
        const strokes = 2 + rng.int(0, 2);
        for (let s = 0; s < strokes; s++) {
          if (rng.chance(0.5)) {
            const yy = gy + rng.range(0.1, 0.9) * gh;
            cv.glowLine(gx, yy, gx + gw * 0.7, yy, core, halo, inner);
          } else {
            const xx = gx + rng.range(0.1, 0.6) * gw;
            cv.glowLine(xx, gy, xx, gy + gh, core, halo, inner);
          }
        }
      }
      break;
    }
  }

  if (opts.border) {
    const b = hexBytes(opts.border);
    const t = Math.max(2, Math.round(Math.min(w, h) * 0.03));
    cv.rect(0, 0, w, t, b);
    cv.rect(0, h - t, w, t, b);
    cv.rect(0, 0, t, h, b);
    cv.rect(w - t, 0, t, h, b);
  }

  return finalizeDataTexture(cv.data, w, h, 'srgb', tracker, 'clamp');
}

// ---------------------------------------------------------------------------
// 七段數字顯示（零配置重繪）
// ---------------------------------------------------------------------------

/** 七段 a–g 位元遮罩（bit0 = a 上、bit1 = b 右上、bit2 = c 右下、bit3 = d 下、bit4 = e 左下、bit5 = f 左上、bit6 = g 中）。 */
const SEVEN_SEG: readonly number[] = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];

export interface DigitDisplayOptions {
  /** 最多顯示字元數（數字 0–9、':'、'.'、'-'、' '）。 */
  maxChars: number;
  /** 初始文字。 */
  text: string;
  /** 預設 256×96，各邊 ≤ 512。 */
  width?: number;
  height?: number;
  background: string;
  /** 點亮段顏色。 */
  lit: string;
  /** 未點亮段的殘影亮度（0–1，預設 0.12）。 */
  ghost?: number;
}

export interface DigitDisplay {
  readonly texture: DataTexture;
  /**
   * 重繪顯示文字（與上次相同則略過；直接覆寫既有 Uint8Array 並設 needsUpdate，全程零配置）。
   * 建議每秒或數值改變時呼叫一次，不要每幀呼叫。
   */
  setText(text: string): void;
}

/**
 * 建立可零配置重繪的七段數字顯示貼圖（列車倒數、回合計時鐘、儀表數值）。
 * 回傳的 texture 已登記於 tracker。
 */
export function createDigitDisplayTexture(tracker: ResourceTracker, opts: DigitDisplayOptions): DigitDisplay {
  const w = clampSize(opts.width, 256);
  const h = clampSize(opts.height, 96);
  const maxChars = Math.max(1, Math.min(12, Math.floor(opts.maxChars)));
  const bg = hexBytes(opts.background);
  const lit = hexBytes(opts.lit);
  const ghostK = Math.max(0, Math.min(1, opts.ghost ?? 0.12));
  const ghost: [number, number, number] = [
    Math.round(bg[0] + (lit[0] - bg[0]) * ghostK),
    Math.round(bg[1] + (lit[1] - bg[1]) * ghostK),
    Math.round(bg[2] + (lit[2] - bg[2]) * ghostK),
  ];
  const data = new Uint8Array(w * h * 4);
  const texture = finalizeDataTexture(data, w, h, 'srgb', tracker, 'clamp');

  const padX = w * 0.06;
  const padY = h * 0.14;
  const cellW = (w - padX * 2) / maxChars;
  const segT = Math.max(2, Math.round(Math.min(cellW * 0.16, h * 0.09)));
  const digitW = cellW * 0.72;
  const digitH = h - padY * 2;

  const fillRect = (x0: number, y0: number, rw: number, rh: number, rgb: readonly [number, number, number]): void => {
    const xs = Math.max(0, Math.floor(x0));
    const ys = Math.max(0, Math.floor(y0));
    const xe = Math.min(w, Math.ceil(x0 + rw));
    const ye = Math.min(h, Math.ceil(y0 + rh));
    for (let y = ys; y < ye; y++) {
      for (let x = xs; x < xe; x++) {
        const i = (y * w + x) * 4;
        data[i] = rgb[0];
        data[i + 1] = rgb[1];
        data[i + 2] = rgb[2];
        data[i + 3] = 255;
      }
    }
  };

  const drawSeg = (cx: number, seg: number, on: boolean): void => {
    const col = on ? lit : ghost;
    const x0 = cx;
    const x1 = cx + digitW;
    const yTop = padY;
    const yMid = padY + digitH / 2 - segT / 2;
    const yBot = padY + digitH - segT;
    const half = digitH / 2;
    switch (seg) {
      case 0: fillRect(x0 + segT, yTop, digitW - segT * 2, segT, col); break;
      case 1: fillRect(x1 - segT, yTop + segT * 0.5, segT, half - segT * 0.5, col); break;
      case 2: fillRect(x1 - segT, yTop + half, segT, half - segT * 0.5, col); break;
      case 3: fillRect(x0 + segT, yBot, digitW - segT * 2, segT, col); break;
      case 4: fillRect(x0, yTop + half, segT, half - segT * 0.5, col); break;
      case 5: fillRect(x0, yTop + segT * 0.5, segT, half - segT * 0.5, col); break;
      case 6: fillRect(x0 + segT, yMid, digitW - segT * 2, segT, col); break;
    }
  };

  let current = '\u0000';
  const render = (text: string): void => {
    fillRect(0, 0, w, h, bg);
    for (let c = 0; c < maxChars; c++) {
      const cx = padX + c * cellW + (cellW - digitW) / 2;
      const code = c < text.length ? text.charCodeAt(c) : 32;
      if (code === 58 /* : */ || code === 46 /* . */) {
        const dot = segT * 1.1;
        const dx = cx + digitW / 2 - dot / 2;
        if (code === 58) fillRect(dx, padY + digitH * 0.28, dot, dot, lit);
        fillRect(dx, padY + digitH * 0.72 - dot / 2, dot, dot, lit);
        continue;
      }
      const mask = code >= 48 && code <= 57 ? SEVEN_SEG[code - 48]! : code === 45 /* - */ ? 0x40 : 0;
      for (let s = 0; s < 7; s++) drawSeg(cx, s, (mask & (1 << s)) !== 0);
    }
    texture.needsUpdate = true;
  };

  const display: DigitDisplay = {
    texture,
    setText(text: string): void {
      if (text === current) return;
      current = text;
      render(text);
    },
  };
  display.setText(opts.text);
  return display;
}
