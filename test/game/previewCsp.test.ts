import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// Harness Relay 網頁預覽的 CSP：script-src 'self' 'unsafe-inline'（無 wasm-unsafe-eval）、
// connect-src 'self'（不含 blob:）、worker-src 'none'。違反任一項，預覽中角色會載不進來。
const ROOT = path.resolve(__dirname, '../..');

function walk(dir: string, filter: (file: string) => boolean): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walk(full, filter);
    return filter(full) ? [full] : [];
  });
}

describe('網頁預覽 CSP 相容性', () => {
  const runtimeSources = walk(path.join(ROOT, 'src'), (f) => f.endsWith('.ts') && !f.includes(`${path.sep}dev${path.sep}`));

  it('執行期程式不使用 WASM 解碼器、ImageBitmapLoader 或 Worker', () => {
    const forbidden = [/meshopt_decoder/, /DRACOLoader/, /KTX2Loader/, /BasisTextureLoader/, /ImageBitmapLoader/, /new Worker\(/, /WebAssembly\./];
    const hits = runtimeSources.flatMap((file) => {
      // 去掉註解（說明文字可以提到這些名稱），只檢查程式碼本身
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      return forbidden.filter((re) => re.test(text)).map((re) => `${path.relative(ROOT, file)}: ${re}`);
    });
    expect(hits).toEqual([]);
  });

  it('角色載入器把 GLB 內嵌貼圖改走 TextureLoader', () => {
    const loader = readFileSync(path.join(ROOT, 'src/assets/characters/loader.ts'), 'utf8');
    expect(loader).toMatch(/parser\.textureLoader = new THREE\.TextureLoader/);
  });

  it('所有走網路的素材載入都經過 assetRequestQueue（預覽代理併發上限）', () => {
    const loader = readFileSync(path.join(ROOT, 'src/assets/characters/loader.ts'), 'utf8');
    expect(loader.match(/assetRequestQueue\.run\(/g)?.length ?? 0).toBeGreaterThanOrEqual(3);
    const stage = readFileSync(path.join(ROOT, 'src/stages/common/textures.ts'), 'utf8');
    expect(stage).toMatch(/loadImageQueued\(/);
    // 其餘執行期程式不得自行建立 TextureLoader／FileLoader 直接發網路請求（GLB 內嵌 blob: 貼圖除外）
    const direct = runtimeSources.flatMap((file) => {
      const rel = path.relative(ROOT, file);
      const text = readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
      const hits = (text.match(/new (THREE\.)?(TextureLoader|FileLoader|ImageLoader)\(/g) ?? []).length;
      const allowed = rel === path.join('src', 'assets', 'requestQueue.ts') ? 1 : rel === path.join('src', 'assets', 'characters', 'loader.ts') ? 2 : 0;
      return hits > allowed ? [`${rel}: ${hits}`] : [];
    });
    expect(direct).toEqual([]);
  });

  it('public/ 內所有 GLB 都不依賴需要解碼器的壓縮擴充', () => {
    const glbs = walk(path.join(ROOT, 'public'), (f) => f.endsWith('.glb'));
    expect(glbs.length).toBeGreaterThan(0);
    for (const file of glbs) {
      const bytes = readFileSync(file);
      const jsonLength = bytes.readUInt32LE(12);
      const json = JSON.parse(bytes.subarray(20, 20 + jsonLength).toString('utf8')) as {
        extensionsUsed?: string[];
        extensionsRequired?: string[];
      };
      const used = [...(json.extensionsUsed ?? []), ...(json.extensionsRequired ?? [])];
      expect(used.filter((e) => /meshopt|draco|KHR_texture_basisu/i.test(e)), path.relative(ROOT, file)).toEqual([]);
    }
  });
});
