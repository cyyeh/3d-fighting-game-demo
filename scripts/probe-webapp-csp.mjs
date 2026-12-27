#!/usr/bin/env node
/**
 * 加入主畫面資源 CSP 實測（無頭 Chromium，可選 WebKit）：以 dist/ 建置產物比較
 *   A. preview-csp：所有同源 HTML 回應（含 App 的 HEAD／fetch）都帶 e2e 的 PREVIEW_CSP
 *      （default-src 'none'、無 manifest-src）＝ Harness Relay 真實預覽代理的行為（2026-12-27 以 preview_verify 實測確認）
 *   B. preview-csp-document-only：只有導覽請求（Sec-Fetch-Dest: document）帶 CSP＝e2e/acceptance.mjs、e2e/mobile.mjs
 *      現行 route 寫法（isDocument 才加標頭）。App 的 HEAD 讀不到 CSP 而誤判可連結 → 重現 E2E 落差（預期 REPRODUCED）
 *   C. pages：無 CSP、子路徑 /3d-fighting-game-demo/（模擬 GitHub Pages）
 *   D. preview-csp+manifest-src：PREVIEW_CSP 只多加 manifest-src 'self'（worker-src／script-src 不變）
 * 記錄 manifest.webmanifest 與 icons/*.png 的 HTTP 狀態、CSP 違規、Console 錯誤與 window.__ARENA__.snapshot().install，
 * 最後依各情境預期輸出 PASS／FAIL／REPRODUCED；A、C、D 任一 FAIL 時 exit 1。
 *
 * 用法：npx vite build && node scripts/probe-webapp-csp.mjs [--webkit] [--json out.json]
 * 需要 Playwright Chromium／WebKit（PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 可略過主機檢查）。
 * Chromium 無頭模式不會主動抓 manifest，本腳本以 CDP Page.getAppManifest 觸發；WebKit 載入時即主動抓取。
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const BASE = '/3d-fighting-game-demo/';

/** 與 e2e/acceptance.mjs、e2e/mobile.mjs 的 PREVIEW_CSP 逐字相同（下游擁有 e2e/，此處僅複製供比較）。 */
const PREVIEW_CSP =
  "sandbox allow-scripts allow-forms allow-same-origin; default-src 'none'; script-src 'self' 'unsafe-inline'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; " +
  "connect-src 'self'; form-action 'self'; base-uri 'self'; worker-src 'none'";

/**
 * cspOn：'all-html' = 所有 HTML 回應（GET／HEAD、導覽與 fetch）帶 CSP；'document-only' = 只有導覽請求帶 CSP。
 * expect：manifestLink 預期值；pitfall = 預期重現 E2E 落差（manifestLink 誤判 linked 且出現 manifest-src 違規）。
 */
const SCENARIOS = [
  { id: 'preview-csp', csp: PREVIEW_CSP, cspOn: 'all-html', expect: 'skipped_csp' },
  { id: 'preview-csp-document-only', csp: PREVIEW_CSP, cspOn: 'document-only', expect: 'linked', pitfall: true },
  { id: 'pages', csp: null, cspOn: 'all-html', expect: 'linked' },
  { id: 'preview-csp+manifest-src', csp: `${PREVIEW_CSP}; manifest-src 'self'`, cspOn: 'all-html', expect: 'linked' },
];
const ENGINE = process.argv.includes('--webkit') ? 'webkit' : 'chromium';

const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const IPAD_DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';

const DEVICES = [
  { id: 'desktop-1366x768', options: { viewport: { width: 1366, height: 768 } } },
  {
    id: 'android-844x390',
    options: { viewport: { width: 844, height: 390 }, userAgent: ANDROID_UA, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  },
  {
    id: 'ipad-desktop-ua-1180x820',
    options: { viewport: { width: 1180, height: 820 }, userAgent: IPAD_DESKTOP_UA, hasTouch: true, deviceScaleFactor: 2 },
    maxTouchPoints: 5,
  },
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.glb': 'model/gltf-binary',
  '.md': 'text/markdown; charset=utf-8',
};

function startServer(csp, cspOn) {
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith(BASE)) {
      res.writeHead(404).end();
      return;
    }
    let rel = decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html';
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(DIST, rel);
    if (!file.startsWith(DIST)) {
      res.writeHead(403).end();
      return;
    }
    try {
      if (!(await stat(file)).isFile()) throw new Error('not file');
      const body = await readFile(file);
      const ext = path.extname(file);
      const headers = { 'content-type': MIME[ext] ?? 'application/octet-stream' };
      const navigation = (req.headers['sec-fetch-dest'] ?? '') === 'document';
      if (ext === '.html' && csp && (cspOn === 'all-html' || navigation)) headers['content-security-policy'] = csp;
      res.writeHead(200, headers).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

const ICONS = ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png'];

async function probe(browser, scenario, device, origin) {
  const context = await browser.newContext(device.options);
  await context.addInitScript(() => {
    window.__cspViolations = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__cspViolations.push({ directive: e.effectiveDirective || e.violatedDirective, blocked: e.blockedURI });
    });
  });
  if (ENGINE === 'webkit' && device.maxTouchPoints) {
    // WebKit 沒有 CDP 觸控點模擬：以 init script 提供 iPadOS 桌面版 UA 辨識所需的 maxTouchPoints。
    await context.addInitScript((points) => {
      Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => points, configurable: true });
    }, device.maxTouchPoints);
  }
  const page = await context.newPage();
  const cdp = ENGINE === 'chromium' ? await context.newCDPSession(page) : null;
  if (cdp && device.maxTouchPoints) {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: device.maxTouchPoints });
  }
  const consoleErrors = [];
  const responses = [];
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => {
    const u = r.url();
    if (/manifest\.webmanifest|\/icons\//.test(u)) responses.push({ url: u.replace(origin, ''), status: r.status() });
  });
  page.on('requestfailed', (r) => {
    const u = r.url();
    if (/manifest\.webmanifest|\/icons\//.test(u)) responses.push({ url: u.replace(origin, ''), failed: r.failure()?.errorText ?? 'failed' });
  });
  await page.goto(`${origin}${BASE}`, { waitUntil: 'load' });
  await page.waitForTimeout(800);

  // App 的 HEAD 讀 CSP 是非同步：等 manifestLink 離開 pending 再讓 Chromium 抓 manifest。
  await page
    .waitForFunction(() => window.__ARENA__?.snapshot?.().install.manifestLink !== 'pending', null, { timeout: 5000 })
    .catch(() => {});
  const manifest = cdp ? await cdp.send('Page.getAppManifest').catch((e) => ({ error: String(e) })) : { skipped: ENGINE };
  const installability = cdp
    ? await cdp.send('Page.getInstallabilityErrors').catch((e) => ({ error: String(e) }))
    : { installabilityErrors: [] };
  await page.waitForTimeout(500);

  const inPage = await page.evaluate(async (icons) => {
    const out = { fetch: {}, img: {} };
    for (const name of [...icons, '../manifest.webmanifest']) {
      const url = new URL(`./icons/${name}`, document.baseURI).href;
      try {
        const r = await fetch(url, { cache: 'no-store' });
        out.fetch[name] = r.status;
      } catch (e) {
        out.fetch[name] = `error: ${e}`;
      }
    }
    for (const name of icons) {
      out.img[name] = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(`${img.naturalWidth}x${img.naturalHeight}`);
        img.onerror = () => resolve('error');
        img.src = new URL(`./icons/${name}`, document.baseURI).href;
      });
    }
    const snap = window.__ARENA__?.snapshot?.();
    return { ...out, install: snap?.install ?? null, violations: window.__cspViolations };
  }, ICONS);

  // GitHub Pages／預覽直接 GET（不經 CSP）：HTTP 狀態
  const direct = {};
  for (const rel of ['manifest.webmanifest', ...ICONS.map((n) => `icons/${n}`)]) {
    const r = await fetch(`${origin}${BASE}${rel}`);
    direct[rel] = `${r.status} ${r.headers.get('content-type')}`;
  }
  await context.close();
  return {
    engine: ENGINE,
    scenario: scenario.id,
    device: device.id,
    manifestLink: manifest.url ? manifest.url.replace(origin, '') : null,
    manifestErrors: manifest.errors ?? manifest.error ?? null,
    manifestParsed: Boolean(manifest.data && manifest.data.length > 0),
    installabilityErrors: (installability.installabilityErrors ?? []).map((e) => e.errorId),
    browserFetchedResponses: responses,
    inPageFetch: inPage.fetch,
    inPageImg: inPage.img,
    cspViolations: inPage.violations,
    consoleErrors,
    install: inPage.install,
    directGet: direct,
  };
}

function verdict(scenario, result) {
  const manifestLink = result.install?.manifestLink ?? null;
  const violations = result.cspViolations.length;
  const assetsOk =
    Object.values(result.directGet).every((v) => v.startsWith('200 ')) &&
    Object.values(result.inPageImg).every((v) => v !== 'error');
  if (scenario.pitfall) {
    // 只對導覽加 CSP：App 讀不到 CSP → 誤判 linked，Chromium 抓 manifest（或 WebKit 載入）時產生 manifest-src 違規。
    return manifestLink === 'linked' && violations > 0 ? 'REPRODUCED' : 'NOT_REPRODUCED';
  }
  return manifestLink === scenario.expect && violations === 0 && result.consoleErrors.length === 0 && assetsOk ? 'PASS' : 'FAIL';
}

async function main() {
  const jsonIndex = process.argv.indexOf('--json');
  const browser =
    ENGINE === 'webkit'
      ? await webkit.launch()
      : await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const results = [];
  try {
    for (const scenario of SCENARIOS) {
      const server = await startServer(scenario.csp, scenario.cspOn);
      const origin = `http://127.0.0.1:${server.address().port}`;
      try {
        for (const device of DEVICES) {
          const result = await probe(browser, scenario, device, origin);
          result.verdict = verdict(scenario, result);
          results.push(result);
        }
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    }
  } finally {
    await browser.close();
  }
  if (jsonIndex > 0 && process.argv[jsonIndex + 1]) writeFileSync(process.argv[jsonIndex + 1], JSON.stringify(results, null, 2));
  console.log(`engine: ${ENGINE}`);
  for (const r of results) {
    const http = [...new Set(Object.values(r.directGet).map((v) => v.split(' ')[0]))].join(',');
    console.log(
      [
        r.verdict.padEnd(14),
        r.scenario.padEnd(26),
        r.device.padEnd(25),
        `manifestLink=${r.install?.manifestLink}`,
        `http=${http}`,
        `csp=${r.cspViolations.length}`,
        `console=${r.consoleErrors.length}`,
        `env=${r.install?.os}/${r.install?.formFactor}/${r.install?.browser}/${r.install?.guide}`,
      ].join('  '),
    );
  }
  const failed = results.filter((r) => r.verdict === 'FAIL' || r.verdict === 'NOT_REPRODUCED');
  if (failed.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
