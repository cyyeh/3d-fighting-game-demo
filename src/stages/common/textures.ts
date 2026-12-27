import {
  ClampToEdgeWrapping,
  DataTexture,
  EquirectangularReflectionMapping,
  LinearFilter,
  LinearMipmapLinearFilter,
  NoColorSpace,
  RGBAFormat,
  RepeatWrapping,
  SRGBColorSpace,
  Texture as ThreeTexture,
  UnsignedByteType,
  type LoadingManager,
  type Texture,
} from 'three';
import type { QualityTier } from '../../types/assets';
import type { TextureSource } from '../types';
import type { ResourceTracker } from './resources';
import { loadImageQueued } from '../../assets/requestQueue';
import { createRng } from './rng';

/** 磁碟上所有 1K PBR JPG 的標稱最大邊長（與實際檔案標頭一致，供 Node 無頭量測與契約比對）。 */
export const STAGE_DISK_TEXTURE_NOMINAL_SIZE = 1024;

function createAbortError(signal?: AbortSignal): Error {
  const reason = signal?.reason;
  if (reason instanceof Error) return reason;
  const err = new Error('Stage loading aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * 瀏覽器執行期貼圖載入器：以 import.meta.env.BASE_URL + 'assets/stages/' 組合相對路徑，
 * 同步回傳 Texture 並收集載入 Promise 供 createStageScene 等待與中斷。
 * 圖片經全域 assetRequestQueue 限流與重試（預覽代理同時超過 12 個請求會回 429）。
 */
export class BrowserTextureSource implements TextureSource {
  private readonly manager: LoadingManager | undefined;
  private readonly cache = new Map<string, Texture>();
  private readonly pending: Promise<Texture>[] = [];
  private readonly tracker: ResourceTracker;

  constructor(tracker: ResourceTracker, manager?: LoadingManager) {
    this.tracker = tracker;
    this.manager = manager;
  }

  load(relPath: string, colorSpace: 'srgb' | 'linear'): Texture {
    if (relPath.startsWith('/')) {
      throw new Error(`Stage texture path must be relative, got: ${relPath}`);
    }
    const key = `${relPath}|${colorSpace}`;
    const cached = this.cache.get(key);
    if (cached) return cached;

    const baseUrl = import.meta.env?.BASE_URL ?? './';
    const url = `${baseUrl}assets/stages/${relPath}`;

    const texture: Texture = new ThreeTexture();
    const promise = loadImageQueued(url, this.manager).then(
      (image) => {
        texture.image = image;
        texture.needsUpdate = true;
        return texture;
      },
      (err: unknown) => {
        throw err instanceof Error && err.name === 'AbortError' ? err : new Error(`Failed to load stage texture: ${url}`);
      },
    );
    this.pending.push(promise);
    texture.colorSpace = colorSpace === 'srgb' ? SRGBColorSpace : NoColorSpace;
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.userData.nominalSize = STAGE_DISK_TEXTURE_NOMINAL_SIZE;
    this.tracker.track(texture);
    this.cache.set(key, texture);
    return texture;
  }

  async waitAll(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      throw createAbortError(signal);
    }
    if (this.pending.length === 0) return;

    if (!signal) {
      await Promise.all(this.pending);
      return;
    }

    let onAbort: (() => void) | undefined;
    try {
      await Promise.race([
        Promise.all(this.pending),
        new Promise<never>((_, reject) => {
          onAbort = () => reject(createAbortError(signal));
          signal.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } finally {
      if (onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }
}

/**
 * 透過 TextureSource 載入離線 PBR 貼圖並套用標準重複包裝與色彩空間，同時登記進 ResourceTracker。
 */
export function loadStageTexture(
  source: TextureSource,
  tracker: ResourceTracker,
  relPath: string,
  colorSpace: 'srgb' | 'linear',
): Texture {
  const tex = source.load(relPath, colorSpace);
  tex.colorSpace = colorSpace === 'srgb' ? SRGBColorSpace : NoColorSpace;
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  if (tex.userData.nominalSize === undefined) {
    tex.userData.nominalSize = STAGE_DISK_TEXTURE_NOMINAL_SIZE;
  }
  return tracker.track(tex);
}

/**
 * 載入 normal 貼圖（線性色彩空間）。`low` 畫質完全不建立也不向 TextureSource 請求（省下載、省 GPU 記憶體與
 * 著色器 normal 取樣），回傳 null 供材質 `normalMap` 直接使用；medium／high 等同 `loadStageTexture(..., 'linear')`。
 */
export function loadStageNormal(
  source: TextureSource,
  tracker: ResourceTracker,
  relPath: string,
  quality: QualityTier,
): Texture | null {
  if (quality === 'low') return null;
  return loadStageTexture(source, tracker, relPath, 'linear');
}

export function finalizeDataTexture(
  data: Uint8Array,
  width: number,
  height: number,
  colorSpace: 'srgb' | 'linear',
  tracker: ResourceTracker,
  wrap: 'repeat' | 'clamp' = 'repeat',
): DataTexture {
  const tex = new DataTexture(data, width, height, RGBAFormat, UnsignedByteType);
  tex.colorSpace = colorSpace === 'srgb' ? SRGBColorSpace : NoColorSpace;
  tex.wrapS = wrap === 'repeat' ? RepeatWrapping : ClampToEdgeWrapping;
  tex.wrapT = wrap === 'repeat' ? RepeatWrapping : ClampToEdgeWrapping;
  tex.magFilter = LinearFilter;
  tex.minFilter = wrap === 'repeat' ? LinearMipmapLinearFilter : LinearFilter;
  tex.generateMipmaps = wrap === 'repeat';
  tex.needsUpdate = true;
  return tracker.track(tex);
}

/** 黃黑斜紋安全警示線（廚房與工地 12–12.8m 邊界標示）。 */
export function createHazardStripeTexture(tracker: ResourceTracker, seed = 101, size = 256): DataTexture {
  const rng = createRng(seed);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    const isEdge = v < 0.08 || v > 0.92;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const stripe = ((x + y) >> 5) & 1;
      const grain = (rng.next() - 0.5) * 14;
      let r: number;
      let g: number;
      let b: number;
      if (isEdge) {
        r = 30;
        g = 30;
        b = 34;
      } else if (stripe === 0) {
        r = 238;
        g = 188;
        b = 18;
      } else {
        r = 28;
        g = 28;
        b = 32;
      }
      data[idx] = Math.max(0, Math.min(255, Math.round(r + grain)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g + grain)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b + grain)));
      data[idx + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'repeat');
}

/** 淺藍色醫療無菌區界線貼圖（手術室 12–12.8m 邊界標示）。 */
export function createSterileBoundaryTexture(tracker: ResourceTracker, size = 256): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const isOuterLine = (v >= 0.08 && v <= 0.24) || (v >= 0.76 && v <= 0.92);
      const isCenterDash = v >= 0.44 && v <= 0.56 && ((x >> 4) & 1) === 0;
      if (isOuterLine) {
        data[idx] = 88;
        data[idx + 1] = 190;
        data[idx + 2] = 212;
        data[idx + 3] = 255;
      } else if (isCenterDash) {
        data[idx] = 154;
        data[idx + 1] = 219;
        data[idx + 2] = 232;
        data[idx + 3] = 255;
      } else {
        data[idx] = 224;
        data[idx + 1] = 238;
        data[idx + 2] = 240;
        data[idx + 3] = 255;
      }
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'repeat');
}

/** 褪色黃色演練標線與灰燼磨損貼圖（火場倉庫 12–12.8m 邊界標示）。 */
export function createDrillBoundaryTexture(tracker: ResourceTracker, seed = 202, size = 256): DataTexture {
  const rng = createRng(seed);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const u = x / size;
      const wear = Math.sin(u * Math.PI * 6 + v * 4) * 0.5 + 0.5;
      const noise = rng.next();
      const isStripe = v >= 0.14 && v <= 0.86;
      const isStencilGap = v >= 0.34 && v <= 0.66 && ((x >> 5) & 3) === 0;
      const chipped = noise > 0.76 && wear > 0.45;
      if (isStripe && !isStencilGap && !chipped) {
        const grime = 0.72 + 0.25 * rng.next();
        data[idx] = Math.round(212 * grime);
        data[idx + 1] = Math.round(162 * grime);
        data[idx + 2] = Math.round(36 * grime);
      } else {
        const ash = 38 + Math.round(rng.next() * 24);
        data[idx] = ash + 4;
        data[idx + 1] = ash + 2;
        data[idx + 2] = ash;
      }
      data[idx + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'repeat');
}

/**
 * 程序化積水／油漬粗糙度遮罩（線性 DataTexture）：
 * 透過多頻平滑雜訊在乾燥高粗糙度地板上產生低粗糙度反光斑塊（例：倉庫積水 r=0.05、廚房油漬 r=0.14）。
 */
export function createPuddleRoughnessTexture(
  tracker: ResourceTracker,
  seed: number,
  options: {
    dryRoughness: number;
    wetRoughness: number;
    threshold: number;
    size?: number;
  },
): DataTexture {
  const size = options.size ?? 256;
  const rng = createRng(seed);
  const gridSize = 16;
  const grid = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < grid.length; i++) {
    grid[i] = rng.next();
  }

  const sampleGrid = (gx: number, gy: number): number => {
    const x0 = Math.floor(gx);
    const y0 = Math.floor(gy);
    const fx = gx - x0;
    const fy = gy - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const ix0 = ((x0 % gridSize) + gridSize) % gridSize;
    const iy0 = ((y0 % gridSize) + gridSize) % gridSize;
    const ix1 = (ix0 + 1) % gridSize;
    const iy1 = (iy0 + 1) % gridSize;
    const v00 = grid[iy0 * gridSize + ix0] ?? 0;
    const v10 = grid[iy0 * gridSize + ix1] ?? 0;
    const v01 = grid[iy1 * gridSize + ix0] ?? 0;
    const v11 = grid[iy1 * gridSize + ix1] ?? 0;
    const top = v00 + (v10 - v00) * sx;
    const bot = v01 + (v11 - v01) * sx;
    return top + (bot - top) * sy;
  };

  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const v = y / size;
      const n1 = sampleGrid(u * 6, v * 6);
      const n2 = sampleGrid(u * 12 + 3.1, v * 12 + 5.7);
      const val = n1 * 0.68 + n2 * 0.32;
      const t = Math.max(0, Math.min(1, (val - options.threshold) / 0.14));
      const smoothT = t * t * (3 - 2 * t);
      const rough = options.dryRoughness + (options.wetRoughness - options.dryRoughness) * smoothT;
      const byteVal = Math.max(0, Math.min(255, Math.round(rough * 255)));
      const idx = (y * size + x) * 4;
      data[idx] = byteVal;
      data[idx + 1] = byteVal;
      data[idx + 2] = byteVal;
      data[idx + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, size, 'linear', tracker, 'repeat');
}

/** 綠色尼龍工地安全網貼圖（含透明網格 Alpha）。 */
export function createSafetyNetTexture(tracker: ResourceTracker, size = 128): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const step = 8;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const onGrid = x % step <= 1 || y % step <= 1;
      const onBorder = x < 4 || y < 4 || x >= size - 4 || y >= size - 4;
      if (onGrid || onBorder) {
        data[idx] = onBorder ? 26 : 38;
        data[idx + 1] = onBorder ? 118 : 138;
        data[idx + 2] = onBorder ? 58 : 74;
        data[idx + 3] = onBorder ? 240 : 195;
      } else {
        data[idx] = 24;
        data[idx + 1] = 80;
        data[idx + 2] = 44;
        data[idx + 3] = 26;
      }
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'repeat');
}

/** 手術室生命徵象監視器心電圖螢幕貼圖（自發光青綠波形）。 */
export function createEcgScreenTexture(tracker: ResourceTracker, size = 256): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      // 深暗藍黑底 + 細格線
      const grid = x % 32 === 0 || y % 32 === 0 ? 14 : 0;
      let r = 8 + grid;
      let g = 18 + grid;
      let b = 22 + grid;

      // 主心電圖（P-QRS-T 尖峰）
      const phase = (u * 2.5) % 1;
      let ecgY = 0.68;
      if (phase > 0.12 && phase < 0.2) {
        ecgY += Math.sin(((phase - 0.12) / 0.08) * Math.PI) * 0.04;
      } else if (phase >= 0.25 && phase < 0.29) {
        ecgY -= 0.05;
      } else if (phase >= 0.29 && phase < 0.34) {
        ecgY += Math.sin(((phase - 0.29) / 0.05) * Math.PI) * 0.22;
      } else if (phase >= 0.34 && phase < 0.38) {
        ecgY -= 0.07;
      } else if (phase >= 0.48 && phase < 0.62) {
        ecgY += Math.sin(((phase - 0.48) / 0.14) * Math.PI) * 0.07;
      }
      const dEcg = Math.abs(v - ecgY);
      if (dEcg < 0.016) {
        const glow = 1 - dEcg / 0.016;
        r = Math.min(255, r + Math.round(47 * glow));
        g = Math.min(255, g + Math.round(235 * glow));
        b = Math.min(255, b + Math.round(130 * glow));
      }

      // 第二道血氧波形（青色）
      const spoY = 0.32 + Math.sin(u * Math.PI * 5) * 0.06 + Math.sin(u * Math.PI * 10) * 0.02;
      const dSpo = Math.abs(v - spoY);
      if (dSpo < 0.014) {
        const glow = 1 - dSpo / 0.014;
        r = Math.min(255, r + Math.round(80 * glow));
        g = Math.min(255, g + Math.round(210 * glow));
        b = Math.min(255, b + Math.round(235 * glow));
      }

      // 右側數字方塊區塊
      if (u > 0.78 && u < 0.94 && ((v > 0.6 && v < 0.78) || (v > 0.24 && v < 0.42))) {
        const block = ((x >> 3) + (y >> 3)) & 1;
        if (block === 0) {
          r = v > 0.5 ? 45 : 85;
          g = v > 0.5 ? 215 : 210;
          b = v > 0.5 ? 120 : 230;
        }
      }

      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'clamp');
}

/** 商用廚房點單螢幕貼圖（暖橘／綠／白點單列）。 */
export function createOrderScreenTexture(tracker: ResourceTracker, size = 256): DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = (y * size + x) * 4;
      let r = 20;
      let g = 22;
      let b = 26;
      if (v > 0.85) {
        // 頂部標題欄
        r = 215;
        g = 98;
        b = 26;
      } else {
        const col = Math.floor(u * 4);
        const localU = u * 4 - col;
        const row = Math.floor((v / 0.85) * 6);
        const localV = (v / 0.85) * 6 - row;
        if (localU > 0.08 && localU < 0.92 && localV > 0.14 && localV < 0.84) {
          if (localV > 0.62) {
            r = col === 0 ? 230 : 48;
            g = col === 0 ? 115 : 152;
            b = col === 0 ? 30 : 88;
          } else {
            const stripe = localV > 0.35 && localU < 0.72;
            r = stripe ? 235 : 44;
            g = stripe ? 228 : 48;
            b = stripe ? 210 : 54;
          }
        }
      }
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'clamp');
}

/**
 * 程序化等距圓柱都市夜景天空貼圖（高空鋼構工地背景，1024×512）：
 * 深藍天頂、稀疏星點、地平線暖橘都市光害漸層與下方深暗夜色。
 */
export function createNightSkyEquirectTexture(tracker: ResourceTracker, seed = 404): DataTexture {
  const width = 1024;
  const height = 512;
  const rng = createRng(seed);
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    // DataTexture row 0 為底部（-90°），row height-1 為天頂（+90°）
    const v = y / (height - 1);
    const elev = (v - 0.5) * 2; // -1 .. +1
    let r: number;
    let g: number;
    let b: number;
    if (elev >= 0) {
      // 上半球：地平線暖藍灰光暈 → 中空深靛藍 → 天頂極暗深藍
      const tSky = Math.pow(elev, 0.55);
      const horizonGlow = Math.exp(-elev * 9.5);
      r = 12 + (24 - 12) * (1 - tSky) + horizonGlow * 54;
      g = 18 + (34 - 18) * (1 - tSky) + horizonGlow * 36;
      b = 34 + (58 - 34) * (1 - tSky) + horizonGlow * 22;
    } else {
      // 下半球：地平線下方都市暖色霧霾 → 深暗夜谷
      const below = -elev;
      const cityBand = Math.exp(-below * 6.5);
      r = 10 + cityBand * 62;
      g = 12 + cityBand * 38;
      b = 20 + cityBand * 18;
    }
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const azGlow = 0.85 + 0.15 * Math.sin((x / width) * Math.PI * 6 + 0.7);
      const factor = Math.abs(elev) < 0.25 ? azGlow : 1;
      data[idx] = Math.min(255, Math.round(r * factor));
      data[idx + 1] = Math.min(255, Math.round(g * factor));
      data[idx + 2] = Math.min(255, Math.round(b * factor));
      data[idx + 3] = 255;
    }
  }

  // 撒上清晰稀疏星點（上半球 elev > 0.12）
  const starCount = 340;
  for (let s = 0; s < starCount; s++) {
    const sx = rng.int(0, width - 1);
    const sy = rng.int(Math.floor(height * 0.56), height - 3);
    const brightness = 160 + rng.int(0, 95);
    const warm = rng.next() > 0.7;
    const idx = (sy * width + sx) * 4;
    data[idx] = Math.min(255, brightness + (warm ? 18 : -8));
    data[idx + 1] = Math.min(255, brightness);
    data[idx + 2] = Math.min(255, brightness + (warm ? -15 : 22));
    if (brightness > 225 && sx + 1 < width) {
      const idx2 = (sy * width + sx + 1) * 4;
      data[idx2] = Math.min(255, Math.round(brightness * 0.55));
      data[idx2 + 1] = Math.min(255, Math.round(brightness * 0.55));
      data[idx2 + 2] = Math.min(255, Math.round(brightness * 0.65));
    }
  }

  const tex = finalizeDataTexture(data, width, height, 'srgb', tracker, 'clamp');
  tex.mapping = EquirectangularReflectionMapping;
  return tex;
}

/** 倉庫破損天窗外暗紅夜空背景貼圖（512×256）。 */
export function createWarehouseSkyTexture(tracker: ResourceTracker, seed = 205): DataTexture {
  const width = 512;
  const height = 256;
  const rng = createRng(seed);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    const elev = Math.max(0, (v - 0.45) / 0.55);
    const glow = Math.exp(-elev * 3.2);
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const plume = 0.8 + 0.2 * Math.sin((x / width) * Math.PI * 8 + elev * 3);
      const grain = (rng.next() - 0.5) * 6;
      data[idx] = Math.max(0, Math.min(255, Math.round((24 + glow * 64) * plume + grain)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round((18 + glow * 26) * plume + grain)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round((22 + glow * 16) * plume + grain)));
      data[idx + 3] = 255;
    }
  }
  const tex = finalizeDataTexture(data, width, height, 'srgb', tracker, 'clamp');
  tex.mapping = EquirectangularReflectionMapping;
  return tex;
}

/** 柔和圓形粒子精靈貼圖（避免正方形點粒子，供火焰／蒸氣／煙霧／餘燼／火花共用）。 */
export function createSoftParticleTexture(tracker: ResourceTracker, size = 64): DataTexture {
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const dist = Math.hypot(dx, dy);
      const alpha = Math.max(0, 1 - dist);
      const smooth = alpha * alpha * (3 - 2 * alpha);
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.round(smooth * 255);
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'clamp');
}

/** 遠景都市摩天樓發光窗戶貼圖（高空鋼構工地城市燈海 backdrop）。 */
export function createCityWindowTexture(tracker: ResourceTracker, seed = 409, size = 256): DataTexture {
  const rng = createRng(seed);
  const data = new Uint8Array(size * size * 4);
  const cols = 16;
  const rows = 32;
  const lit = new Uint8Array(cols * rows);
  for (let i = 0; i < lit.length; i++) {
    const r = rng.next();
    lit[i] = r < 0.34 ? 1 : r < 0.46 ? 2 : r < 0.52 ? 3 : 0;
  }

  for (let y = 0; y < size; y++) {
    const ry = Math.floor((y / size) * rows);
    const localY = (y / size) * rows - ry;
    for (let x = 0; x < size; x++) {
      const cx = Math.floor((x / size) * cols);
      const localX = (x / size) * cols - cx;
      const idx = (y * size + x) * 4;
      const inPane = localX > 0.18 && localX < 0.82 && localY > 0.22 && localY < 0.78;
      const kind = inPane ? (lit[ry * cols + cx] ?? 0) : 0;
      if (kind === 1) {
        // 暖琥珀燈光
        data[idx] = 255;
        data[idx + 1] = 186;
        data[idx + 2] = 88;
      } else if (kind === 2) {
        // 暖白辦公燈
        data[idx] = 250;
        data[idx + 1] = 232;
        data[idx + 2] = 192;
      } else if (kind === 3) {
        // 冷藍白燈光
        data[idx] = 166;
        data[idx + 1] = 208;
        data[idx + 2] = 255;
      } else {
        // 深暗玻璃幕牆
        data[idx] = 14;
        data[idx + 1] = 18;
        data[idx + 2] = 28;
      }
      data[idx + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'repeat');
}
