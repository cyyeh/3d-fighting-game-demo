import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cspAllowsSameOriginManifest, linkManifestWhenAllowed, MANIFEST_HREF } from '../../src/game/install';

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

// ---------------------------------------------------------------------------
// 加入主畫面：無 Service Worker、manifest 依 CSP 連結
// ---------------------------------------------------------------------------


/** 從 e2e 腳本「唯讀」取出 PREVIEW_CSP（若為自 ./lanAudit.mjs 匯入則解析至該單一定義來源）。 */
function previewCspFrom(file: string): string {
  const full = path.join(ROOT, file);
  const text = readFileSync(full, 'utf8');
  const block = text.match(/(?:export\s+)?const PREVIEW_CSP =([\s\S]*?);\n/)?.[1];
  if (block) return [...block.matchAll(/"([^"]*)"/g)].map((m) => m[1]).join('');
  const imported = text.match(/import\s*\{[^}]*\bPREVIEW_CSP\b[^}]*\}\s*from\s*['"]([^'"]+)['"]/);
  if (imported?.[1]) {
    const resolved = path.relative(ROOT, path.resolve(path.dirname(full), imported[1]));
    return previewCspFrom(resolved);
  }
  return '';
}

describe('加入主畫面與預覽 CSP（worker-src none、無 manifest-src）', () => {
  const runtimeSources = walk(path.join(ROOT, 'src'), (f) => f.endsWith('.ts') && !f.includes(`${path.sep}dev${path.sep}`));
  const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('不引入 Service Worker：執行期程式、index.html 與 public/ 皆無註冊或 SW 檔案', () => {
    const hits = runtimeSources.filter((file) => /serviceWorker|ServiceWorkerContainer/.test(stripComments(readFileSync(file, 'utf8'))));
    expect(hits.map((f) => path.relative(ROOT, f))).toEqual([]);
    expect(readFileSync(path.join(ROOT, 'index.html'), 'utf8')).not.toMatch(/serviceWorker/);
    const swFiles = walk(path.join(ROOT, 'public'), (f) => /(^|[\\/])(sw|service-worker|workbox[^\\/]*)\.js$/i.test(f));
    expect(swFiles).toEqual([]);
  });

  it('e2e 的 PREVIEW_CSP 仍為 worker-src none 且不允許 manifest（因此 manifest 不可寫成直接生效的 <link>）', () => {
    for (const file of ['e2e/lanAudit.mjs', 'e2e/acceptance.mjs', 'e2e/mobile.mjs']) {
      const csp = previewCspFrom(file);
      expect(csp, file).toContain("default-src 'none'");
      expect(csp, file).toContain("worker-src 'none'");
      expect(cspAllowsSameOriginManifest([csp]), file).toBe(false);
      expect(cspAllowsSameOriginManifest([`${csp}; manifest-src 'self'`]), file).toBe(true);
    }
  });

  it('cspAllowsSameOriginManifest：manifest-src 優先、退回 default-src、多重政策皆須允許', () => {
    const origin = 'https://cyyeh.github.io';
    expect(cspAllowsSameOriginManifest([null])).toBe(true);
    expect(cspAllowsSameOriginManifest([''])).toBe(true);
    expect(cspAllowsSameOriginManifest(["script-src 'self'"])).toBe(true);
    expect(cspAllowsSameOriginManifest(["default-src 'self'"])).toBe(true);
    expect(cspAllowsSameOriginManifest(['default-src *'])).toBe(true);
    expect(cspAllowsSameOriginManifest(["default-src 'none'"])).toBe(false);
    expect(cspAllowsSameOriginManifest(["default-src 'none'; manifest-src 'self'"])).toBe(true);
    expect(cspAllowsSameOriginManifest(["default-src *; manifest-src 'none'"])).toBe(false);
    expect(cspAllowsSameOriginManifest(["DEFAULT-SRC 'NONE'; MANIFEST-SRC 'SELF'"])).toBe(true);
    expect(cspAllowsSameOriginManifest(['manifest-src https:'], origin)).toBe(true);
    expect(cspAllowsSameOriginManifest([`manifest-src ${origin}`], origin)).toBe(true);
    expect(cspAllowsSameOriginManifest(['manifest-src https://cdn.example.com'], origin)).toBe(false);
    // Headers.get() 以「, 」串接多個 CSP 標頭：每個政策都要允許
    expect(cspAllowsSameOriginManifest(["default-src 'self', default-src 'none'"])).toBe(false);
    expect(cspAllowsSameOriginManifest(["default-src 'self'", "manifest-src 'none'"])).toBe(false);
    // 重複指令以第一次為準
    expect(cspAllowsSameOriginManifest(["manifest-src 'none'; manifest-src 'self'"])).toBe(false);
  });

  function fakeDocument(options: { template?: boolean; existing?: boolean } = {}) {
    const appended: Record<string, string>[] = [];
    const templateLink = { rel: 'manifest', href: MANIFEST_HREF, cloneNode: () => ({ rel: 'manifest', href: MANIFEST_HREF, fromTemplate: true }) };
    const doc = {
      URL: 'https://cyyeh.github.io/3d-fighting-game-demo/',
      head: { appendChild: (node: Record<string, string>) => appended.push(node) },
      getElementById: (id: string) =>
        options.template !== false && id === 'app-manifest-link' ? { content: { querySelector: () => templateLink } } : null,
      createElement: () => {
        const attrs: Record<string, string> = {};
        return { rel: '', setAttribute: (k: string, v: string) => (attrs[k] = v), attrs };
      },
      querySelector: (selector: string) => (selector.includes('manifest') && (options.existing || appended.length > 0) ? {} : null),
      querySelectorAll: () => [],
    };
    return { doc: doc as unknown as Parameters<typeof linkManifestWhenAllowed>[0]['document'], appended };
  }
  const respond = (csp: string | null, status = 200) => async () => ({
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(csp ? { 'content-security-policy': csp } : {}),
  });

  it('linkManifestWhenAllowed：GitHub Pages（無 CSP）複製 template 連結到 <head>；預覽 CSP 略過', async () => {
    const origin = 'https://cyyeh.github.io';
    const pages = fakeDocument();
    await expect(linkManifestWhenAllowed({ document: pages.doc, fetch: respond(null), origin })).resolves.toBe('linked');
    expect(pages.appended).toEqual([{ rel: 'manifest', href: MANIFEST_HREF, fromTemplate: true }]);

    const preview = fakeDocument();
    const csp = previewCspFrom('e2e/mobile.mjs');
    await expect(linkManifestWhenAllowed({ document: preview.doc, fetch: respond(csp), origin })).resolves.toBe('skipped_csp');
    expect(preview.appended).toEqual([]);

    const fixed = fakeDocument();
    await expect(
      linkManifestWhenAllowed({ document: fixed.doc, fetch: respond(`${csp}; manifest-src 'self'`), origin }),
    ).resolves.toBe('linked');
  });

  it('linkManifestWhenAllowed：取不到回應時保守不連結；已有連結不重複；缺 template 時以常數 href 建立', async () => {
    const origin = 'https://cyyeh.github.io';
    const offline = fakeDocument();
    const fail = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(linkManifestWhenAllowed({ document: offline.doc, fetch: fail, origin })).resolves.toBe('skipped_error');
    expect(offline.appended).toEqual([]);

    let fetched = false;
    const existing = fakeDocument({ existing: true });
    const spy = async () => {
      fetched = true;
      return { ok: true, status: 200, headers: new Headers() };
    };
    await expect(linkManifestWhenAllowed({ document: existing.doc, fetch: spy, origin })).resolves.toBe('linked');
    expect(fetched).toBe(false);
    expect(existing.appended).toEqual([]);

    // 預覽代理併發上限 429／5xx 的回應不帶文件 CSP：不可誤判為允許
    for (const status of [429, 500, 503]) {
      const busy = fakeDocument();
      await expect(linkManifestWhenAllowed({ document: busy.doc, fetch: respond(null, status), origin })).resolves.toBe('skipped_error');
      expect(busy.appended).toEqual([]);
    }

    // 不支援 HEAD（405）時改用 GET 讀 CSP
    const methods: string[] = [];
    const noHead = fakeDocument();
    const csp = previewCspFrom('e2e/acceptance.mjs');
    const headless = async (_input: string, init?: RequestInit) => {
      methods.push(init?.method ?? 'GET');
      return init?.method === 'HEAD' ? await respond(null, 405)() : await respond(csp)();
    };
    await expect(linkManifestWhenAllowed({ document: noHead.doc, fetch: headless, origin })).resolves.toBe('skipped_csp');
    expect(methods).toEqual(['HEAD', 'GET']);

    const noTemplate = fakeDocument({ template: false });
    await expect(linkManifestWhenAllowed({ document: noTemplate.doc, fetch: respond(null), origin })).resolves.toBe('linked');
    expect(noTemplate.appended[0]).toMatchObject({ rel: 'manifest', attrs: { href: MANIFEST_HREF } });
  });
});

// ---------------------------------------------------------------------------
// QR 套件（qr@0.7.2）：零 Worker／零 WASM、邊界限縮於 src/ui/qr/ 且 decode.js 動態載入
// ---------------------------------------------------------------------------

describe('QR 編解碼套件 CSP 與模組邊界（docs/lan-integration-plan.md §7）', () => {
  const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

  it('node_modules/qr/{index,decode}.js 去註解後不含 new Worker( 與 WebAssembly.', () => {
    for (const rel of ['node_modules/qr/index.js', 'node_modules/qr/decode.js']) {
      const code = stripComments(readFileSync(path.join(ROOT, rel), 'utf8'));
      expect(code, `${rel}: new Worker(`).not.toMatch(/new\s+Worker\s*\(/);
      expect(code, `${rel}: WebAssembly.`).not.toMatch(/WebAssembly\./);
    }
  });

  it('qr 只在 src/ui/qr/ 被匯入，且 qr/decode.js 只以動態 import() 載入', () => {
    const allSrc = walk(path.join(ROOT, 'src'), (f) => f.endsWith('.ts'));
    const qrDir = path.join(ROOT, 'src', 'ui', 'qr') + path.sep;
    const staticQrImportRe = /^\s*(?:import|export)\s+[^;]*?\s+from\s+['"](qr(?:\/[^'"]*)?)['"]/gm;
    const dynamicQrImportRe = /import\(\s*['"](qr(?:\/[^'"]*)?)['"]\s*\)/g;

    const outsideViolations: string[] = [];
    const staticDecodeViolations: string[] = [];
    let dynamicDecodeCount = 0;

    for (const file of allSrc) {
      const rel = path.relative(ROOT, file);
      const inQrDir = file.startsWith(qrDir);
      const code = stripComments(readFileSync(file, 'utf8'));

      for (const match of code.matchAll(staticQrImportRe)) {
        const spec = match[1] ?? '';
        if (!inQrDir) outsideViolations.push(`${rel}: static import "${spec}"`);
        if (spec === 'qr/decode.js' || spec === 'qr/decode') {
          staticDecodeViolations.push(`${rel}: static import "${spec}"`);
        }
      }
      for (const match of code.matchAll(dynamicQrImportRe)) {
        const spec = match[1] ?? '';
        if (!inQrDir) outsideViolations.push(`${rel}: dynamic import "${spec}"`);
        if (spec === 'qr/decode.js') dynamicDecodeCount += 1;
      }
    }

    expect(outsideViolations).toEqual([]);
    expect(staticDecodeViolations).toEqual([]);
    expect(dynamicDecodeCount).toBeGreaterThanOrEqual(1);
  });
});
