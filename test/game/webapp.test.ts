import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROSTER } from '../../src/data/roster';
import { FIGHTER_IDS } from '../../src/types/combat';
import { ICON_SPECS, MASKABLE_SAFE_RADIUS, decodePng, renderIconPixels } from '../../scripts/generate-icons.mjs';

const url = (path: string): URL => new URL(`../../${path}`, import.meta.url);
const read = (path: string): string => readFileSync(url(path), 'utf8');

const html = read('index.html');
/** 去掉 inert <template> 內容後的 head（瀏覽器實際會處理的部分）。 */
const activeHtml = html.replace(/<template[\s\S]*?<\/template>/g, '').replace(/<!--[\s\S]*?-->/g, '');

function metaContent(name: string): string | null {
  const match = activeHtml.match(new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"\\s*/?>`));
  return match?.[1] ?? null;
}

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
  purpose: string;
}

const manifest = JSON.parse(read('public/manifest.webmanifest')) as Record<string, unknown> & { icons: ManifestIcon[] };

describe('index.html Web App 設定', () => {
  it('iOS／Android 加入主畫面 meta 完整', () => {
    expect(metaContent('apple-mobile-web-app-capable')).toBe('yes');
    expect(metaContent('apple-mobile-web-app-status-bar-style')).toBe('black-translucent');
    expect(metaContent('apple-mobile-web-app-title')).toBeTruthy();
    expect(metaContent('mobile-web-app-capable')).toBe('yes');
    expect(metaContent('theme-color')).toBe('#0b0d12');
  });

  it('apple-touch-icon 以相對路徑指向存在的 180×180 圖示', () => {
    const match = activeHtml.match(/<link\s+rel="apple-touch-icon"[^>]*href="([^"]+)"/);
    expect(match?.[1]).toBe('./icons/icon-180.png');
    expect(existsSync(url('public/icons/icon-180.png'))).toBe(true);
  });

  it('manifest 連結寫在 inert <template id="app-manifest-link">，由執行期依 CSP 決定是否加入 <head>', () => {
    expect(html).toMatch(/<template id="app-manifest-link"><link rel="manifest" href="\.\/manifest\.webmanifest" \/><\/template>/);
    // 不得有會被瀏覽器直接處理的 manifest 連結（網頁預覽 CSP default-src 'none' 會產生違規）
    expect(activeHtml).not.toMatch(/rel="manifest"/);
  });

  it('description 涵蓋 12 位職業名稱', () => {
    const description = metaContent('description') ?? '';
    expect(FIGHTER_IDS.length).toBe(12);
    for (const id of FIGHTER_IDS) expect(description, id).toContain(ROSTER[id].name);
    expect(description).toContain('12');
  });

  it('沒有外部 CDN／網路資源（src／href 皆為相對路徑或 data:）', () => {
    const refs = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((m) => m[1] ?? '');
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(ref, ref).toMatch(/^(\.\/|\/src\/|data:)/);
  });
});

describe('public/manifest.webmanifest', () => {
  it('standalone／landscape／相對路徑與 #0b0d12 主題色', () => {
    expect(manifest).toMatchObject({
      id: './',
      display: 'standalone',
      orientation: 'landscape',
      start_url: './',
      scope: './',
      theme_color: '#0b0d12',
      background_color: '#0b0d12',
      lang: 'zh-Hant',
    });
    expect(typeof manifest.name).toBe('string');
    expect(typeof manifest.short_name).toBe('string');
    expect((manifest.short_name as string).length).toBeLessThanOrEqual(12);
    expect(JSON.stringify(manifest)).not.toMatch(/https?:\/\/|"\/(?!\/)/);
  });

  it('192 與 512 皆提供 any 與 maskable，src 為 ./icons/ 相對路徑且檔案存在', () => {
    for (const size of ['192x192', '512x512']) {
      const purposes = manifest.icons.filter((icon) => icon.sizes === size).map((icon) => icon.purpose);
      expect(purposes.sort(), size).toEqual(['any', 'maskable']);
    }
    for (const icon of manifest.icons) {
      expect(icon.src).toMatch(/^\.\/icons\/[a-z0-9-]+\.png$/);
      expect(icon.type).toBe('image/png');
      expect(existsSync(url(`public/${icon.src.slice(2)}`)), icon.src).toBe(true);
    }
  });

  it('manifest 宣告的 sizes 與 PNG 實際尺寸一致', () => {
    for (const icon of manifest.icons) {
      const png = decodePng(readFileSync(url(`public/${icon.src.slice(2)}`)));
      expect(`${png.width}x${png.height}`, icon.src).toBe(icon.sizes);
    }
  });
});

describe('public/icons 原創離線 PNG 圖示', () => {
  const files = readdirSync(url('public/icons/')).sort();

  it('目錄只含產生器清單內的 5 個 PNG（不在 public/assets/）', () => {
    expect(files).toEqual(ICON_SPECS.map((spec) => spec.file).sort());
    expect(existsSync(url('public/assets/icons'))).toBe(false);
  });

  it('檔案像素與 scripts/generate-icons.mjs 輸出逐一相同（可重現、無外部素材）', () => {
    for (const spec of ICON_SPECS) {
      const png = decodePng(readFileSync(url(`public/icons/${spec.file}`)));
      expect([png.width, png.height], spec.file).toEqual([spec.size, spec.size]);
      const expected = renderIconPixels(spec.size, spec.variant);
      expect(Buffer.from(png.pixels).equals(Buffer.from(expected)), spec.file).toBe(true);
    }
  }, 30_000);

  it('any：四角透明、中心不透明；maskable／apple：滿版不透明（iOS 以黑色填透明區）', () => {
    for (const spec of ICON_SPECS) {
      const { pixels } = decodePng(readFileSync(url(`public/icons/${spec.file}`)));
      const alphaAt = (x: number, y: number): number => pixels[(y * spec.size + x) * 4 + 3] ?? -1;
      const center = Math.floor(spec.size / 2);
      expect(alphaAt(center, center), spec.file).toBe(255);
      if (spec.variant === 'any') {
        expect(alphaAt(0, 0), spec.file).toBe(0);
        expect(alphaAt(spec.size - 1, spec.size - 1), spec.file).toBe(0);
      } else {
        let minAlpha = 255;
        for (let i = 3; i < pixels.length; i += 4) minAlpha = Math.min(minAlpha, pixels[i] ?? 0);
        expect(minAlpha, spec.file).toBe(255);
      }
    }
  });

  it('maskable 圖樣全部落在中心 80% 安全區內（安全區外只有深色底）', () => {
    for (const spec of ICON_SPECS.filter((s) => s.variant === 'maskable')) {
      const { pixels } = decodePng(readFileSync(url(`public/icons/${spec.file}`)));
      let brightestOutside = 0;
      let brightestInside = 0;
      for (let y = 0; y < spec.size; y += 1) {
        for (let x = 0; x < spec.size; x += 1) {
          const dx = (x + 0.5) / spec.size - 0.5;
          const dy = (y + 0.5) / spec.size - 0.5;
          const o = (y * spec.size + x) * 4;
          const max = Math.max(pixels[o] ?? 0, pixels[o + 1] ?? 0, pixels[o + 2] ?? 0);
          if (Math.hypot(dx, dy) > MASKABLE_SAFE_RADIUS) brightestOutside = Math.max(brightestOutside, max);
          else brightestInside = Math.max(brightestInside, max);
        }
      }
      expect(brightestOutside, spec.file).toBeLessThan(70);
      expect(brightestInside, spec.file).toBeGreaterThan(200);
    }
  });
});
