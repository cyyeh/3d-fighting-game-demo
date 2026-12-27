#!/usr/bin/env node
/**
 * 離線產生「職業競技場 3D 格鬥」Web App 原創 PNG 圖示（本專案原創，CC0 1.0）。
 *
 * 只用 Node 內建 zlib，不下載任何素材：深色圓角底＋橘色競技場圓環、12 色職業刻點與兩道交錯的打擊斬痕。
 * 執行：node scripts/generate-icons.mjs   → 寫入 public/icons/
 *       node scripts/generate-icons.mjs --check → 只比對現有檔案像素是否與程式輸出一致（不寫檔）
 *
 * 變體：
 * - any：圓角方形、四角透明（RGBA）。
 * - maskable：滿版不透明（RGB），所有圖樣落在中心 80% 安全區（半徑 0.4）內。
 * - apple：滿版不透明（RGB），iOS 自行裁圓角；圖樣略放大。
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

export const ICON_THEME_COLOR = '#0b0d12';

/** 產物清單：檔名、邊長、變體（manifest.webmanifest 與 index.html 依此引用）。 */
export const ICON_SPECS = [
  { file: 'icon-180.png', size: 180, variant: 'apple' },
  { file: 'icon-192.png', size: 192, variant: 'any' },
  { file: 'icon-512.png', size: 512, variant: 'any' },
  { file: 'icon-maskable-192.png', size: 192, variant: 'maskable' },
  { file: 'icon-maskable-512.png', size: 512, variant: 'maskable' },
];

/** maskable 安全區半徑（相對邊長）。 */
export const MASKABLE_SAFE_RADIUS = 0.4;

const SUPERSAMPLE = 4;

function hex(color) {
  const n = Number.parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function hslToRgb(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

const BG_TOP = hex('#1c2333');
const BG_BOTTOM = hex(ICON_THEME_COLOR);
const RING = hex('#f2672a');
const GLOW = hex('#f2672a');
const SLASH_A = hex('#ffc145');
const SLASH_B = hex('#f4f1ea');
const GAP = hex(ICON_THEME_COLOR);
/** 12 職業刻點：色相均分，從 12 點鐘方向順時針。 */
const TICK_COLORS = Array.from({ length: 12 }, (_, i) => hslToRgb((i * 30 + 18) % 360, 0.78, 0.62));

function layoutFor(variant) {
  // 圖樣縮放：apple 無圓形遮罩，略放大填滿。
  const scale = variant === 'apple' ? 1.1 : 1;
  return {
    rounded: variant === 'any',
    cornerRadius: 0.2,
    ringRadius: 0.29 * scale,
    ringWidth: 0.034 * scale,
    tickRadius: 0.355 * scale,
    tickDot: 0.024 * scale,
    slashHalf: 0.185 * scale,
    slashWide: 0.052 * scale,
    slashThin: 0.012 * scale,
    gap: 0.022 * scale,
  };
}

function insideRoundedSquare(x, y, radius) {
  const ax = Math.abs(x) - (0.5 - radius);
  const ay = Math.abs(y) - (0.5 - radius);
  if (ax <= 0 || ay <= 0) return Math.abs(x) <= 0.5 && Math.abs(y) <= 0.5;
  return ax * ax + ay * ay <= radius * radius;
}

/** 線段 a→b 上、半徑由 r0 線性漸變到 r1 的錐形筆觸。 */
function insideTaper(x, y, ax, ay, bx, by, r0, r1) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2));
  const px = ax + dx * t - x;
  const py = ay + dy * t - y;
  const r = r0 + (r1 - r0) * t;
  return px * px + py * py <= r * r;
}

/** 單一取樣點的顏色與覆蓋（[r, g, b, a]，0–255 / 0–1）。座標原點在中心、y 向下，範圍 ±0.5。 */
function sample(x, y, layout) {
  if (layout.rounded && !insideRoundedSquare(x, y, layout.cornerRadius)) return null;
  const t = y + 0.5;
  let r = BG_TOP[0] + (BG_BOTTOM[0] - BG_TOP[0]) * t;
  let g = BG_TOP[1] + (BG_BOTTOM[1] - BG_TOP[1]) * t;
  let b = BG_TOP[2] + (BG_BOTTOM[2] - BG_TOP[2]) * t;
  const mix = (color, alpha) => {
    r += (color[0] - r) * alpha;
    g += (color[1] - g) * alpha;
    b += (color[2] - b) * alpha;
  };
  const dist = Math.hypot(x, y);
  mix(GLOW, 0.3 * Math.exp(-((dist / 0.24) ** 2)));
  if (Math.abs(dist - layout.ringRadius) <= layout.ringWidth / 2) mix(RING, 1);
  for (let i = 0; i < 12; i += 1) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 6;
    const cx = Math.cos(angle) * layout.tickRadius;
    const cy = Math.sin(angle) * layout.tickRadius;
    if ((x - cx) ** 2 + (y - cy) ** 2 <= layout.tickDot ** 2) mix(TICK_COLORS[i], 1);
  }
  const h = layout.slashHalf;
  // 後層斬痕：左下粗 → 右上細（琥珀）。
  if (insideTaper(x, y, -h, h, h, -h, layout.slashWide, layout.slashThin)) mix(SLASH_A, 1);
  // 前層斬痕：左上細 → 右下粗（米白），外圈留深色縫隙以呈現交錯。
  if (insideTaper(x, y, -h, -h, h, h, layout.slashThin + layout.gap, layout.slashWide + layout.gap)) mix(GAP, 1);
  if (insideTaper(x, y, -h, -h, h, h, layout.slashThin, layout.slashWide)) mix(SLASH_B, 1);
  return [r, g, b];
}

/** 產生未壓縮像素（RGBA，每像素 4 bytes）。 */
export function renderIconPixels(size, variant) {
  const layout = layoutFor(variant);
  const pixels = new Uint8Array(size * size * 4);
  const n = SUPERSAMPLE;
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let covered = 0;
      for (let sy = 0; sy < n; sy += 1) {
        for (let sx = 0; sx < n; sx += 1) {
          const x = (px + (sx + 0.5) / n) / size - 0.5;
          const y = (py + (sy + 0.5) / n) / size - 0.5;
          const color = sample(x, y, layout);
          if (!color) continue;
          r += color[0];
          g += color[1];
          b += color[2];
          covered += 1;
        }
      }
      const o = (py * size + px) * 4;
      if (covered > 0) {
        pixels[o] = Math.round(r / covered);
        pixels[o + 1] = Math.round(g / covered);
        pixels[o + 2] = Math.round(b / covered);
      }
      pixels[o + 3] = variant === 'any' ? Math.round((covered / (n * n)) * 255) : 255;
    }
  }
  return pixels;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'ascii');
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** 依變體編碼：any 為 RGBA（色彩類型 6），其餘不透明圖示為 RGB（色彩類型 2）以縮小體積。 */
export function encodePng(pixels, size, alpha) {
  const channels = alpha ? 4 : 3;
  const stride = size * channels + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 1; // filter: Sub
    for (let x = 0; x < size; x += 1) {
      for (let c = 0; c < channels; c += 1) {
        const value = pixels[(y * size + x) * 4 + c];
        const left = x > 0 ? pixels[(y * size + x - 1) * 4 + c] : 0;
        raw[y * stride + 1 + x * channels + c] = (value - left + 256) & 255;
      }
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = alpha ? 6 : 2;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function renderIconPng(size, variant) {
  return encodePng(renderIconPixels(size, variant), size, variant === 'any');
}

/**
 * 解碼本程式輸出的 PNG（8-bit RGB／RGBA、無交錯；支援 None/Sub/Up/Average/Paeth 濾波）為 RGBA 像素。
 * 供測試與 --check 以像素比對（壓縮位元組可能隨 zlib 版本不同）。
 */
export function decodePng(buffer) {
  const bytes = Buffer.from(buffer);
  if (bytes.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG');
  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  let bitDepth = 0;
  let interlace = 0;
  const idat = [];
  while (offset < bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== bytes.readUInt32BE(offset + 8 + length)) {
      throw new Error(`${type} CRC 錯誤`);
    }
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    offset += 12 + length;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) {
    throw new Error(`不支援的 PNG 格式（bitDepth ${bitDepth}, colorType ${colorType}, interlace ${interlace}）`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(idat));
  const out = new Uint8Array(width * height * 4);
  let prev = new Uint8Array(stride);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = new Uint8Array(stride);
    for (let i = 0; i < stride; i += 1) {
      const a = i >= channels ? cur[i - channels] : 0;
      const b = prev[i];
      const c = i >= channels ? prev[i - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = a;
      else if (filter === 2) predictor = b;
      else if (filter === 3) predictor = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        predictor = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = (line[i] + predictor) & 255;
    }
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      out[o] = cur[x * channels];
      out[o + 1] = cur[x * channels + 1];
      out[o + 2] = cur[x * channels + 2];
      out[o + 3] = channels === 4 ? cur[x * channels + 3] : 255;
    }
    prev = cur;
  }
  return { width, height, colorType, pixels: out };
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ICON_DIR = path.join(ROOT, 'public', 'icons');

function main(argv) {
  const check = argv.includes('--check');
  mkdirSync(ICON_DIR, { recursive: true });
  let mismatched = 0;
  for (const spec of ICON_SPECS) {
    const target = path.join(ICON_DIR, spec.file);
    if (check) {
      const expected = renderIconPixels(spec.size, spec.variant);
      const actual = decodePng(readFileSync(target)).pixels;
      const same = actual.length === expected.length && actual.every((v, i) => v === expected[i]);
      if (!same) mismatched += 1;
      console.log(`${same ? 'ok  ' : 'DIFF'} ${spec.file}`);
      continue;
    }
    const png = renderIconPng(spec.size, spec.variant);
    writeFileSync(target, png);
    console.log(`wrote ${path.relative(ROOT, target)} (${spec.size}×${spec.size} ${spec.variant}, ${png.length} bytes)`);
  }
  if (mismatched > 0) process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
