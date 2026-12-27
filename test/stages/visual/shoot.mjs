/**
 * 場地 WebGL 實機截圖與健檢（非 vitest；手動執行）：
 *   PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS=1 node test/stages/visual/shoot.mjs [輸出資料夾] [stageId,stageId…]
 * 以 Vite dev server 載入 render.html，於 headless Chromium（SwiftShader WebGL2）逐張建立場地、
 * 跑 90 幀（含 KO 事件）、截 high 兩個視角＋ low 一個視角、重烘 envMap 後 dispose，
 * 輸出 JPG、實際 draw call／三角面、renderer.info.memory 與 Console 錯誤／404。
 * 預設輸出到 test/stages/visual/out/（暫存，用完請刪除，勿提交）。
 */
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../..');
const outDir = resolve(process.argv[2] ?? join(here, 'out'));
const only = process.argv[3] ? process.argv[3].split(',') : null;
mkdirSync(outDir, { recursive: true });

const server = await createServer({ root, logLevel: 'error', server: { port: 0, host: '127.0.0.1', strictPort: false } });
await server.listen();
const address = server.httpServer.address();
const url = `http://127.0.0.1:${address.port}/test/stages/visual/render.html`;
const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`[requestfailed] ${r.url()}`));
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`[http ${r.status()}] ${r.url()}`);
  });
  await page.goto(url);
  await page.waitForFunction(() => window.ready === true, null, { timeout: 120000 });
  const results = await page.evaluate((ids) => window.runAll(ids), only);
  for (const r of results) {
    if (r.url) {
      writeFileSync(join(outDir, `${r.id}_${r.quality}_${r.view}.jpg`), Buffer.from(r.url.split(',')[1], 'base64'));
      console.log(`${r.id} ${r.quality} v${r.view} calls=${r.info.calls} tris=${r.info.tris} rebuilt=${r.rebuilt} mem=${JSON.stringify(r.mem)}`);
    } else {
      console.log(JSON.stringify(r));
    }
  }
} finally {
  await browser.close();
  await server.close();
}
console.log(`輸出：${outDir}`);
console.log('ERRORS:', errors.length ? `\n${errors.join('\n')}` : 'none');
process.exitCode = errors.length ? 1 : 0;
