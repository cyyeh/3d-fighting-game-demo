#!/usr/bin/env node
/**
 * 端對端整合驗收（Playwright + Chromium WebGL，對 `vite preview` 的生產建置執行）。
 *
 * 用法：
 *   npm run build && npm run e2e                 完整驗收（PvE 基礎／進階、PvP、4 場地、BO3、KO、再戰／換角）
 *   npm run e2e -- --quick                       快速冒煙（不打滿 BO3）
 *   npm run e2e -- --headed                      開啟可視瀏覽器
 *   npm run e2e -- --swiftshader                 強制軟體算繪（沒有 GPU 的 CI）
 *   npm run e2e -- --no-csp                      不套用網頁預覽代理的 Content-Security-Policy（預設套用）
 *   npm run e2e -- --no-proxy                    不模擬預覽代理的併發上限（預設：同時 ≥ 12 個請求回 429，素材延遲 120 ms）
 *   E2E_PORT=4319 E2E_GPU=auto|swiftshader       環境變數覆寫
 *
 * 產物：e2e/artifacts/report.json（全部檢核與效能數據）、各階段截圖 *.png。
 * 結束碼：0 = 全部檢核通過；1 = 有檢核失敗或 Console 致命錯誤／未捕獲例外／404／外部請求。
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARGS = new Set(process.argv.slice(2));
const QUICK = ARGS.has('--quick');
// 與 Harness Relay 網頁預覽代理相同的 Content-Security-Policy（無 wasm-unsafe-eval、connect-src 僅 self、禁止 worker）。
// 預設套用，讓 E2E 直接抓出預覽環境才會出現的違規；--no-csp 可關閉。
const PREVIEW_CSP =
  "sandbox allow-scripts allow-forms allow-same-origin; default-src 'none'; script-src 'self' 'unsafe-inline'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; " +
  "connect-src 'self'; form-action 'self'; base-uri 'self'; worker-src 'none'";
const APPLY_CSP = !ARGS.has('--no-csp');
// 模擬預覽代理的併發上限：同時進行中的請求 ≥ 12 時直接回 429；素材請求另加延遲模擬遠端網路。
// --no-proxy 可關閉（同時也不套用 CSP）。
const EMULATE_PROXY = !ARGS.has('--no-proxy');
const PROXY_MAX_INFLIGHT = 12;
const PROXY_ASSET_LATENCY_MS = Number(process.env.E2E_ASSET_LATENCY_MS ?? 120);
const proxyStats = { requests: 0, peakInflight: 0, rejected429: 0 };
const HEADED = ARGS.has('--headed');
const GPU_MODE = ARGS.has('--swiftshader') ? 'swiftshader' : (process.env.E2E_GPU ?? 'auto');
const PORT = Number(process.env.E2E_PORT ?? 4319);
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ART = path.join(ROOT, 'e2e', 'artifacts');
const VIEWPORT = { width: 1366, height: 768 }; // 常見筆電解析度

const FIGHTERS = { chef: '中華主廚', firefighter: '消防員', surgeon: '外科醫師', worker: '建築工人' };
const STAGES = {
  kitchen: '商用開放式廚房',
  warehouse: '火場倉庫／消防演練場',
  operating_room: '現代急診／手術室',
  construction_site: '高空鋼構工地',
};
const ARENA_RADIUS = 12;

// ---------------------------------------------------------------------------
// 檢核紀錄
// ---------------------------------------------------------------------------

const checks = [];
const perf = {};
const aiStats = {};
const timeline = [];
const t0 = Date.now();

function log(message) {
  const line = `[e2e +${((Date.now() - t0) / 1000).toFixed(1)}s] ${message}`;
  timeline.push(line);
  console.log(line);
}

function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
  return !!ok;
}

// ---------------------------------------------------------------------------
// 預覽伺服器
// ---------------------------------------------------------------------------

async function startPreview() {
  if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) {
    throw new Error('找不到 dist/index.html：請先執行 npm run build');
  }
  const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [vite, 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env },
  });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) throw new Error(`vite preview 結束（${child.exitCode}）：${output}`);
    try {
      const res = await fetch(`${ORIGIN}/`);
      if (res.ok) return child;
    } catch {
      /* 尚未就緒 */
    }
    await sleep(150);
  }
  child.kill();
  throw new Error(`vite preview 啟動逾時：${output}`);
}

// ---------------------------------------------------------------------------
// 瀏覽器（GPU 優先，失敗退回 SwiftShader）
// ---------------------------------------------------------------------------

const GPU_ARGS = ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const COMMON_ARGS = ['--autoplay-policy=no-user-gesture-required', '--js-flags=--expose-gc'];

async function probeRenderer(browser) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return null;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    });
  } finally {
    await page.close();
  }
}

async function launchBrowser() {
  if (GPU_MODE !== 'swiftshader') {
    try {
      const browser = await chromium.launch({ headless: !HEADED, args: [...GPU_ARGS, ...COMMON_ARGS] });
      const renderer = await probeRenderer(browser);
      if (renderer && !/swiftshader/i.test(renderer)) return { browser, renderer, gpu: true };
      await browser.close();
    } catch {
      /* 退回軟體算繪 */
    }
  }
  const browser = await chromium.launch({ headless: !HEADED, args: COMMON_ARGS });
  return { browser, renderer: await probeRenderer(browser), gpu: false };
}

/** 注入頁面：幀時間紀錄、WebGL 物件存活計數、可程式化虛擬手把（Gamepad API）。 */
function pageInstrumentation() {
  const frames = [];
  let last = 0;
  const tick = (now) => {
    if (last) frames.push(now - last);
    last = now;
    if (frames.length > 60000) frames.splice(0, 30000);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__e2eFrames = {
    take() {
      const out = frames.slice();
      frames.length = 0;
      return out;
    },
  };

  const live = { textures: 0, buffers: 0, programs: 0, framebuffers: 0, renderbuffers: 0, vertexArrays: 0 };
  const wrap = (proto, create, remove, key) => {
    const c = proto[create];
    const d = proto[remove];
    if (typeof c !== 'function' || typeof d !== 'function') return;
    proto[create] = function (...args) {
      const object = c.apply(this, args);
      if (object) live[key] += 1;
      return object;
    };
    proto[remove] = function (object) {
      if (object) live[key] -= 1;
      return d.call(this, object);
    };
  };
  for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype]) {
    wrap(proto, 'createTexture', 'deleteTexture', 'textures');
    wrap(proto, 'createBuffer', 'deleteBuffer', 'buffers');
    wrap(proto, 'createProgram', 'deleteProgram', 'programs');
    wrap(proto, 'createFramebuffer', 'deleteFramebuffer', 'framebuffers');
    wrap(proto, 'createRenderbuffer', 'deleteRenderbuffer', 'renderbuffers');
  }
  wrap(WebGL2RenderingContext.prototype, 'createVertexArray', 'deleteVertexArray', 'vertexArrays');
  window.__e2eGl = { live: () => ({ ...live }) };

  const pads = [null, null, null, null];
  const makePad = (index) => ({
    id: 'E2E Virtual Gamepad (STANDARD GAMEPAD Vendor: e2e)',
    index,
    connected: true,
    mapping: 'standard',
    timestamp: performance.now(),
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
  });
  window.__e2ePads = {
    connect(index) {
      pads[index] = makePad(index);
    },
    disconnect(index) {
      pads[index] = null;
    },
    button(index, button, down) {
      const pad = pads[index];
      if (!pad) return;
      pad.buttons[button] = { pressed: down, touched: down, value: down ? 1 : 0 };
      pad.timestamp = performance.now();
    },
    axis(index, axis, value) {
      const pad = pads[index];
      if (!pad) return;
      pad.axes[axis] = value;
      pad.timestamp = performance.now();
    },
  };
  Object.defineProperty(Navigator.prototype, 'getGamepads', {
    configurable: true,
    value() {
      return pads.map((pad) =>
        pad ? { ...pad, axes: pad.axes.slice(), buttons: pad.buttons.map((b) => ({ ...b })) } : null,
      );
    },
  });
}

// ---------------------------------------------------------------------------
// 頁面輔助
// ---------------------------------------------------------------------------

let page;
let cdp;
const issues = { consoleErrors: [], consoleWarnings: [], pageErrors: [], requestFailed: [], badStatus: [], external: [] };
const requestedPaths = new Set();

const snap = () => page.evaluate(() => (window.__ARENA__ ? window.__ARENA__.snapshot() : null));
const glLive = () => page.evaluate(() => window.__e2eGl.live());
const takeFrames = () => page.evaluate(() => window.__e2eFrames.take());
const heapMB = () =>
  page.evaluate(() => {
    if (typeof window.gc === 'function') window.gc();
    const memory = performance.memory;
    return memory ? Math.round((memory.usedJSHeapSize / 1048576) * 10) / 10 : null;
  });

async function waitFor(predicate, label, timeout = 30000, interval = 100) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    last = await snap();
    if (last && predicate(last)) return last;
    await sleep(interval);
  }
  throw new Error(`等待逾時：${label}（最後狀態 ${JSON.stringify(last && { screen: last.screen, phase: last.phase, round: last.round })}）`);
}

const waitScreen = (screen, timeout = 30000) => waitFor((s) => s.screen === screen, `screen=${screen}`, timeout);
const button = (name) => page.getByRole('button', { name, exact: true });

async function clickButton(name) {
  await button(name).first().click();
}

/** 關閉目前彈窗（標題列「關閉」鈕；系統設定的觸控介面選項也有「關閉」，需區分）。 */
async function closeModal() {
  await page.locator('.ui-modal-backdrop:not(.is-hidden) button.ui-btn-ghost', { hasText: /^關閉$/ }).first().click();
}

async function visible(selector) {
  return page.locator(selector).first().isVisible();
}

async function screenshot(name) {
  await page.screenshot({ path: path.join(ART, `${name}.png`) });
}

function frameStats(frames) {
  const valid = frames.filter((f) => f > 0 && f < 1000);
  if (valid.length === 0) return { frames: 0 };
  const sorted = valid.slice().sort((a, b) => a - b);
  const mean = valid.reduce((a, b) => a + b, 0) / valid.length;
  const pct = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
  return {
    frames: valid.length,
    avgFps: Math.round((1000 / mean) * 10) / 10,
    avgMs: Math.round(mean * 100) / 100,
    p95Ms: Math.round(pct(0.95) * 100) / 100,
    p99Ms: Math.round(pct(0.99) * 100) / 100,
    over33ms: valid.filter((f) => f > 33.4).length,
  };
}

// ---------------------------------------------------------------------------
// 實戰輸入機器人
// ---------------------------------------------------------------------------

const LAYOUTS = {
  solo: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', light: 'KeyJ', heavy: 'KeyK', guard: 'KeyL', s1: 'KeyU', s2: 'KeyI', s3: 'KeyO', ult: 'Semicolon', jump: 'Space', dash: 'ShiftLeft' },
  split_p1: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', light: 'KeyF', heavy: 'KeyG', guard: 'KeyH', s1: 'KeyR', s2: 'KeyT', s3: 'KeyY', ult: 'KeyB', jump: 'Space', dash: 'ShiftLeft' },
  split_p2: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', light: 'KeyK', heavy: 'KeyL', guard: 'Semicolon', s1: 'KeyI', s2: 'KeyO', s3: 'KeyP', ult: 'Comma', jump: 'Slash', dash: 'Period' },
};

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 一個玩家的鍵盤機器人：持續前進／側移，隨機輕重攻、技能、防禦、衝刺、跳躍，滿氣放必殺。 */
function createBot(layoutId, seed) {
  const keys = LAYOUTS[layoutId];
  const rng = mulberry32(seed);
  let held = [];
  return {
    async step(meterFull) {
      const kb = page.keyboard;
      if (rng() < 0.2 || held.length === 0) {
        for (const k of held) await kb.up(k);
        const r = rng();
        held = r < 0.55 ? [keys.up] : r < 0.7 ? [keys.up, keys.left] : r < 0.85 ? [keys.up, keys.right] : r < 0.93 ? [keys.left] : [keys.down];
        for (const k of held) await kb.down(k);
      }
      const r = rng();
      const tap =
        meterFull && r < 0.3
          ? keys.ult
          : r < 0.3
            ? keys.light
            : r < 0.45
              ? keys.heavy
              : r < 0.55
                ? keys.s1
                : r < 0.63
                  ? keys.s2
                  : r < 0.7
                    ? keys.s3
                    : r < 0.78
                      ? keys.guard
                      : r < 0.83
                        ? keys.dash
                        : r < 0.86
                          ? keys.jump
                          : null;
      return tap;
    },
    async release() {
      for (const k of held) await page.keyboard.up(k);
      held = [];
    },
  };
}

/**
 * 以機器人操作 durationMs（或直到 stopWhen 成立），期間取樣快照與 renderer 統計。
 * bots: [{ bot, slot }]，slot 為對應 FighterState 索引（判斷是否滿氣）。
 */
async function fight(bots, { durationMs, stopWhen, sample }) {
  const deadline = Date.now() + durationMs;
  let s = await snap();
  let lastSample = 0;
  while (Date.now() < deadline) {
    if (stopWhen && stopWhen(s)) break;
    const taps = [];
    for (const { bot, slot } of bots) {
      const meter = s?.fighterDetail?.[slot]?.meter ?? 0;
      const tap = await bot.step(meter >= 100);
      if (tap) taps.push(tap);
    }
    for (const k of taps) await page.keyboard.down(k);
    await sleep(55);
    for (const k of taps) await page.keyboard.up(k);
    await sleep(25);
    if (Date.now() - lastSample > 250) {
      lastSample = Date.now();
      s = await snap();
      if (sample) sample(s);
    }
  }
  for (const { bot } of bots) await bot.release();
  return snap();
}

// ---------------------------------------------------------------------------
// 驗收情境
// ---------------------------------------------------------------------------

async function scenarioTitleAndGuides() {
  log('情境 1：標題、教學出招表、系統設定');
  await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
  const s = await waitScreen('title', 20000);
  check('標題畫面載入（__ARENA__ 快照 screen=title）', s.screen === 'title');
  check('標題文字「職業競技場 3D 格鬥」', await page.getByRole('heading', { name: '職業競技場 3D 格鬥' }).isVisible());
  check('WebGL canvas 已掛載', (await page.locator('#stage-host canvas').count()) === 1);
  check(
    '桌機裝置偵測：非觸控、非行動，觸控介面預設停用，畫質維持 medium',
    s.device?.touch === false && s.device?.mobile === false && s.touch?.active === false && s.quality === 'medium',
    { device: s.device, touchActive: s.touch?.active, quality: s.quality },
  );
  await screenshot('01-title');

  await clickButton('操作教學與出招表');
  check('操作教學與出招表彈窗開啟', await visible('.ui-modal-backdrop:not(.is-hidden) .ui-modal-title'));
  for (const tab of ['鍵位與手把配置', '4 職業出招表與機制', '核心戰鬥規則']) {
    await clickButton(tab);
    const text = await page.locator('.ui-modal-backdrop:not(.is-hidden) .ui-modal-body').innerText();
    check(`教學分頁「${tab}」有內容`, text.trim().length > 40, `${text.trim().length} 字`);
    if (tab === '4 職業出招表與機制') {
      const names = Object.values(FIGHTERS).filter((n) => text.includes(n));
      check('出招表分頁可切換 4 職業', (await page.locator('.ui-modal-backdrop:not(.is-hidden) button').count()) >= 4 + 3, names.join('、'));
    }
  }
  await screenshot('02-guide');
  await closeModal();
  check('教學彈窗關閉', !(await visible('.ui-modal-backdrop:not(.is-hidden)')));

  await clickButton('系統設定');
  check('系統設定彈窗開啟', await visible('.ui-modal-backdrop:not(.is-hidden) .ui-settings-body'));
  const touchAuto = page
    .locator('.ui-modal-backdrop:not(.is-hidden) .ui-segmented', { has: page.getByRole('button', { name: '自動', exact: true }) })
    .getByRole('button', { name: '自動', exact: true });
  check('系統設定：觸控介面選項（自動／開啟／關閉）預設「自動」', (await touchAuto.count()) === 1 && (await touchAuto.evaluate((n) => n.classList.contains('is-active'))));
  await closeModal();

  await clickButton('開始對戰');
  await waitScreen('mode_select');
  check('模式選擇：PvE 基礎／PvE 進階／Local PvP 三張卡', (await page.locator('.ui-mode-card').count()) === 3);
  await screenshot('03-mode-select');
}

async function scenarioCharacterSelectPve(difficulty, p1, p2, inspectRoster) {
  log(`情境：PvE（${difficulty}）選角 ${p1} vs ${p2}`);
  await page.locator('.ui-mode-card', { hasText: difficulty === 'basic' ? '單人對戰・基礎 AI' : '單人對戰・進階 AI' }).click();
  let s = await waitScreen('character_select');
  check(`選角畫面（PvE ${difficulty}）mode=pve`, s.mode === 'pve');
  check('選角：4 位職業卡', (await page.locator('.ui-roster-card').count()) === 4);

  if (inspectRoster) {
    for (const [id, name] of Object.entries(FIGHTERS)) {
      await page.locator('.ui-roster-card', { hasText: name }).click();
      await sleep(900);
      const rows = await page.locator('.ui-select-move-row').count();
      s = await snap();
      check(`選角預覽「${name}」：出招表 ≥ 8 招、3D 展示台算繪`, rows >= 8 && s.render.calls > 0 && s.render.triangles > 1000, {
        moves: rows,
        drawCalls: s.render.calls,
        triangles: s.render.triangles,
      });
      await screenshot(`04-select-${id}`);
    }
    // 試演招式
    await page.locator('.ui-select-move-row').nth(4).click();
    await sleep(700);
    check('點擊招式可於展示台試演（is-previewing）', (await page.locator('.ui-select-move-row.is-previewing').count()) >= 1);
    await clickButton('完整出招表');
    check('選角畫面開啟完整出招表', await visible('.ui-modal-backdrop:not(.is-hidden) .ui-modal-title'));
    await closeModal();
  }

  await pickPve(p1, p2);
  s = await snap();
  check(`選角確認陣容 ${p1} vs ${p2}`, s.fighters[0] === p1 && s.fighters[1] === p2, s.fighters);
}

/** 在 PvE 選角畫面（pveStep 0）選定雙方並前往選場地。 */
async function pickPve(p1, p2) {
  await waitScreen('character_select');
  await page.locator('.ui-roster-card', { hasText: FIGHTERS[p1] }).click();
  await clickButton('鎖定職業・選擇對手 →');
  await page.locator('.ui-roster-card', { hasText: FIGHTERS[p2] }).click();
  await clickButton('確認陣容・前往選場地 →');
  await waitScreen('stage_select');
}

/** 對戰中：暫停 → 重新選角 → 同陣容 → 指定場地開戰（暫停選單沒有「更換場地」，結算畫面才有）。 */
async function switchStage(p1, p2, stageId) {
  await pauseAnd('重新選角');
  await pickPve(p1, p2);
  return scenarioStageSelect(stageId, false);
}

async function scenarioStageSelect(stageId, inspect) {
  if (inspect) {
    check('選場地：4 張場地卡', (await page.locator('.ui-stage-card').count()) === 4);
    for (const name of Object.values(STAGES)) {
      await page.locator('.ui-stage-card', { hasText: name }).click();
      const selected = await page.locator('.ui-stage-card.is-selected').innerText();
      check(`場地卡可選取「${name}」`, selected.includes(name));
    }
    await screenshot('05-stage-select');
  }
  await page.locator('.ui-stage-card', { hasText: STAGES[stageId] }).click();
  await clickButton('進入競技場開戰');
  const loadStart = Date.now();
  const s = await waitScreen('battle', 60000);
  const loadMs = Date.now() - loadStart;
  check(`場地「${STAGES[stageId]}」載入進入對戰`, s.stageId === stageId, `${loadMs} ms`);
  perf[stageId] = { ...(perf[stageId] ?? {}), loadMs };
  return s;
}

/** 桌機回歸：預設不顯示虛擬觸控覆層與直向引導，暫停鈕保留 Esc 提示。 */
async function checkDesktopNoTouch() {
  const s = await snap();
  check('桌機對戰：預設不顯示虛擬觸控覆層（搖桿＋9 鍵）', !(await visible('.ui-touch-overlay:not(.is-hidden)')) && !(await visible('.ui-touch-btn')) && s.touch.active === false && s.touch.live === false, s.touch);
  check('桌機對戰：不顯示橫屏引導、暫停鈕保留 Esc 提示', !(await visible('.ui-portrait-overlay:not(.is-hidden)')) && (await visible('.hud-pause-key')));
}

async function checkHud() {
  const parts = {
    '血條': '.hud-hp-fill',
    '氣條': '.hud-meter-track',
    '防禦值': '.hud-guard-track',
    '職業機制': '.hud-mech-track',
    '倒數計時': '.hud-timer-value',
    '回合勝場': '.hud-win-pips',
  };
  for (const [label, selector] of Object.entries(parts)) {
    const count = await page.locator(selector).count();
    check(`HUD ${label}`, count >= 1 && (await page.locator(selector).first().isVisible()), `${count} 個`);
  }
}

/** 在目前對戰取樣效能 durationMs。 */
async function measurePerf(key, bots, durationMs, extra = {}) {
  const renderSamples = [];
  await takeFrames();
  const s = await fight(bots, {
    durationMs,
    sample: (x) => {
      if (x?.render && x.screen === 'battle') renderSamples.push(x.render);
    },
  });
  const frames = frameStats(await takeFrames());
  const max = (k) => Math.max(...renderSamples.map((r) => r[k]));
  const avg = (k) => Math.round(renderSamples.reduce((a, r) => a + r[k], 0) / Math.max(1, renderSamples.length));
  perf[key] = {
    ...(perf[key] ?? {}),
    ...extra,
    ...frames,
    drawCallsAvg: avg('calls'),
    drawCallsMax: max('calls'),
    trianglesAvg: avg('triangles'),
    trianglesMax: max('triangles'),
    geometries: renderSamples.at(-1)?.geometries,
    textures: renderSamples.at(-1)?.textures,
    programs: renderSamples.at(-1)?.programs,
    pixelRatio: renderSamples.at(-1)?.pixelRatio,
    shadowMapSize: renderSamples.at(-1)?.shadowMapSize,
    glLive: await glLive(),
  };
  log(`效能 ${key}: ${JSON.stringify(perf[key])}`);
  return s;
}

/** 打完一整場 BO3：記錄回合切換、KO 慢動作、勝場與結算。 */
async function playBo3(bots, label, aiSlot = null) {
  log(`BO3：${label}`);
  const rounds = new Set();
  const phases = new Set();
  let minTimeScale = 1;
  let maxWins = [0, 0];
  const ai = aiSlot === null ? null : createAiTracker();
  const deadline = 6 * 60 * 1000;
  if ((await snap()).paused) {
    check(`${label}：開打前不應處於暫停`, false);
    await page.keyboard.press('Escape');
  }
  let lastTick = -1;
  let lastTickAt = Date.now();
  const s = await fight(bots, {
    durationMs: deadline,
    // 結束、或模擬 10 秒未前進（卡住）即停止
    stopWhen: (x) => x && (x.screen === 'result' || x.phase === 'match_end' || Date.now() - lastTickAt > 10000),
    sample: (x) => {
      if (!x) return;
      if (x.tick !== lastTick) {
        lastTick = x.tick;
        lastTickAt = Date.now();
      }
      if (x.round) rounds.add(x.round);
      if (x.phase) phases.add(x.phase);
      if (x.timeScale !== null) minTimeScale = Math.min(minTimeScale, x.timeScale);
      if (x.roundWins) maxWins = [Math.max(maxWins[0], x.roundWins[0]), Math.max(maxWins[1], x.roundWins[1])];
      if (ai) ai.sample(x, aiSlot);
    },
  });
  // 等 match_end → 結算（含 KO 慢動作與勝利動作）。期間持續取樣 timeScale。
  const endDeadline = Date.now() + 20000;
  let last = s;
  while (Date.now() < endDeadline && last.screen !== 'result') {
    if (last.timeScale !== null) minTimeScale = Math.min(minTimeScale, last.timeScale);
    if (last.phase) phases.add(last.phase);
    await sleep(80);
    last = await snap();
  }
  check(`${label}：BO3 跑完進入結算畫面`, last.screen === 'result', { rounds: [...rounds], phases: [...phases] });
  check(`${label}：有回合切換（≥ 2 回合）`, rounds.size >= 2, [...rounds].join(','));
  check(`${label}：勝方取得 2 勝`, Math.max(maxWins[0], maxWins[1], ...(last.roundWins ?? [0, 0])) >= 2, maxWins);
  check(`${label}：KO 慢動作（timeScale < 1）`, minTimeScale < 1, `最低 timeScale ${minTimeScale}`);
  if (ai) aiStats[label] = ai.result();
  await screenshot(`result-${label.replace(/[^\w-]+/g, '_')}`);
  const buttons = ['再戰一場', '重新選角', '更換場地', '返回標題'];
  for (const b of buttons) check(`${label}：結算畫面按鈕「${b}」`, await button(b).first().isVisible());
  return last;
}

/** 統計 AI 動作分布、靜止最長時間與貼邊時間。 */
function createAiTracker() {
  const actions = {};
  let samples = 0;
  let idleStreak = 0;
  let maxIdleStreak = 0;
  let edgeSamples = 0;
  let maxEdgeStreak = 0;
  let edgeStreak = 0;
  let lastPos = null;
  let distSum = 0;
  let damageDealt = 0;
  let lastHp = null;
  return {
    sample(s, slot) {
      if (s.screen !== 'battle' || s.phase !== 'fighting' || !s.fighterDetail) {
        lastPos = null;
        return;
      }
      const me = s.fighterDetail[slot];
      const foe = s.fighterDetail[1 - slot];
      samples += 1;
      actions[me.action] = (actions[me.action] ?? 0) + 1;
      distSum += Math.hypot(me.x - foe.x, me.z - foe.z);
      const moved = lastPos ? Math.hypot(me.x - lastPos.x, me.z - lastPos.z) : 1;
      lastPos = { x: me.x, z: me.z };
      if (me.action === 'idle' && moved < 0.02) {
        idleStreak += 1;
        maxIdleStreak = Math.max(maxIdleStreak, idleStreak);
      } else idleStreak = 0;
      const r = Math.hypot(me.x, me.z);
      if (r > ARENA_RADIUS - 0.6) {
        edgeSamples += 1;
        edgeStreak += 1;
        maxEdgeStreak = Math.max(maxEdgeStreak, edgeStreak);
      } else edgeStreak = 0;
      if (s.hp && lastHp && s.hp[1 - slot] < lastHp[1 - slot]) damageDealt += lastHp[1 - slot] - s.hp[1 - slot];
      if (s.hp) lastHp = s.hp;
    },
    result() {
      return {
        samples,
        sampleIntervalMs: 250,
        actions,
        avgDistance: samples ? Math.round((distSum / samples) * 100) / 100 : null,
        maxIdleSeconds: maxIdleStreak * 0.25,
        edgeRatio: samples ? Math.round((edgeSamples / samples) * 1000) / 1000 : null,
        maxEdgeSeconds: maxEdgeStreak * 0.25,
        damageDealt: Math.round(damageDealt),
      };
    },
  };
}

async function pause() {
  await page.keyboard.press('Escape');
  await waitFor((s) => s.paused === true, 'paused');
}

async function scenarioPauseMenu() {
  log('情境：暫停選單、暫停內教學、繼續');
  await pause();
  check('Esc 暫停：pause overlay 顯示', await visible('.ui-pause-overlay:not(.is-hidden)'));
  const tickA = (await snap()).tick;
  await sleep(600);
  const tickB = (await snap()).tick;
  check('暫停期間模擬不前進', tickA === tickB, `${tickA} → ${tickB}`);
  await screenshot('pause-menu');
  await page.locator('.ui-pause-overlay').getByRole('button', { name: '操作教學與出招表', exact: true }).click();
  check('暫停內開啟教學與出招表', await visible('.ui-modal-backdrop:not(.is-hidden) .ui-modal-title'));
  await closeModal();
  await page.locator('.ui-pause-overlay').getByRole('button', { name: '繼續對戰', exact: true }).click();
  const s = await waitFor((x) => x.paused === false, 'resume');
  await sleep(400);
  check('繼續對戰後模擬前進', (await snap()).tick > s.tick);
}

async function pauseAnd(action) {
  await pause();
  await page.locator('.ui-pause-overlay').getByRole('button', { name: action, exact: true }).click();
}

async function scenarioGamepad() {
  log('情境：Gamepad API（虛擬標準手把）');
  // PvP：手把 0 → P1。接上後 P1 由鍵盤＋手把合併輸入。
  const before = await snap();
  await page.evaluate(() => window.__e2ePads.connect(0));
  await sleep(500);
  const pill = await page.locator('.hud-input-pill').innerText().catch(() => '');
  check('手把連線後 HUD 輸入狀態更新', /手把/.test(pill), pill.replace(/\s+/g, ' ').slice(0, 80));
  // 左搖桿推 1 秒 → P1 應移動。先等 P1 可操作（非受擊／倒地），依序試右、左、上，
  // 避免剛好貼邊界或處於硬直時誤判（亂鬥後狀態不固定）。
  let moved = 0;
  for (const [axis, value] of [[0, 1], [0, -1], [1, -1]]) {
    await waitFor((x) => x.phase === 'fighting' && /^(idle|move|guard)$/.test(x.fighterDetail[0].action), 'P1 可操作', 5000).catch(() => {});
    const p0 = (await snap()).fighterDetail[0];
    await page.evaluate(([a, v]) => window.__e2ePads.axis(0, a, v), [axis, value]);
    await sleep(1000);
    await page.evaluate((a) => window.__e2ePads.axis(0, a, 0), axis);
    const p1 = (await snap()).fighterDetail[0];
    moved = Math.max(moved, Math.hypot(p1.x - p0.x, p1.z - p0.z));
    if (moved > 0.5) break;
  }
  check('手把左搖桿可移動 P1', moved > 0.5, `${moved.toFixed(2)} m`);
  // X = 輕攻擊
  let sawAttack = false;
  for (let i = 0; i < 6 && !sawAttack; i += 1) {
    await page.evaluate(() => window.__e2ePads.button(0, 2, true));
    await sleep(70);
    await page.evaluate(() => window.__e2ePads.button(0, 2, false));
    for (let j = 0; j < 4; j += 1) {
      const a = (await snap()).fighterDetail[0].action;
      if (/light|attack|heavy|skill/.test(a)) sawAttack = true;
      await sleep(40);
    }
  }
  check('手把 X 鍵觸發輕攻擊', sawAttack);
  // Start = 暫停 / 恢復
  await page.evaluate(() => window.__e2ePads.button(0, 9, true));
  await sleep(120);
  await page.evaluate(() => window.__e2ePads.button(0, 9, false));
  const paused = await waitFor((s) => s.paused, 'gamepad pause', 3000).then(() => true, () => false);
  check('手把 Start 暫停', paused);
  await sleep(400); // 放開後至少隔數幀再按（真人不可能 1 幀內連按兩次）
  await page.evaluate(() => window.__e2ePads.button(0, 9, true));
  await sleep(120);
  await page.evaluate(() => window.__e2ePads.button(0, 9, false));
  const resumed = await waitFor((s) => !s.paused, 'gamepad resume', 3000).then(() => true, () => false);
  check('手把 Start 恢復', resumed);
  await page.evaluate(() => window.__e2ePads.disconnect(0));
  void before;
}

async function scenarioLeakLoop(stageCycle) {
  log('情境：重複開戰 GPU 記憶體洩漏檢查');
  const samples = [];
  for (let i = 0; i < stageCycle.length; i += 1) {
    const stageId = stageCycle[i];
    await switchStage('chef', 'firefighter', stageId);
    await sleep(1500);
    const s = await snap();
    samples.push({ stageId, geometries: s.render.geometries, textures: s.render.textures, programs: s.render.programs, gl: await glLive(), heapMB: await heapMB() });
  }
  log(`洩漏迴圈樣本：${JSON.stringify(samples)}`);
  // 同一場地第 1 次與第 2 次進場比較（存活 GL 物件不應成長）
  const first = samples.slice(0, samples.length / 2);
  const second = samples.slice(samples.length / 2);
  let worst = { textures: 0, buffers: 0, geometries: 0 };
  first.forEach((a, i) => {
    const b = second[i];
    worst = {
      textures: Math.max(worst.textures, b.gl.textures - a.gl.textures),
      buffers: Math.max(worst.buffers, b.gl.buffers - a.gl.buffers),
      geometries: Math.max(worst.geometries, b.geometries - a.geometries),
    };
  });
  perf.leakLoop = { samples, worstGrowthSecondPass: worst };
  check('重複開戰同場地：GL texture／buffer 與 three geometries 不成長', worst.textures <= 0 && worst.buffers <= 0 && worst.geometries <= 0, worst);
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function main() {
  mkdirSync(ART, { recursive: true });
  const server = await startPreview();
  const cleanupServer = () => {
    try {
      server.kill();
    } catch {
      /* ignore */
    }
  };
  process.once('SIGINT', () => {
    cleanupServer();
    process.exit(130);
  });
  process.once('SIGTERM', () => {
    cleanupServer();
    process.exit(143);
  });
  let launched;
  try {
    launched = await launchBrowser();
  } catch (error) {
    cleanupServer();
    throw error;
  }
  const { browser, renderer, gpu } = launched;
  log(`WebGL renderer：${renderer}（${gpu ? 'GPU' : '軟體算繪'}）；預覽 CSP：${APPLY_CSP ? '套用' : '未套用'}；預覽代理併發上限：${EMULATE_PROXY ? `${PROXY_MAX_INFLIGHT}（素材延遲 ${PROXY_ASSET_LATENCY_MS} ms）` : '未模擬'}`);
  let fatal = null;
  try {
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    await context.addInitScript(pageInstrumentation);
    await context.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (e) => {
        console.error(`[CSP] ${e.violatedDirective} blocked ${e.blockedURI || '(inline/eval)'}`);
      });
    });
    if (APPLY_CSP || EMULATE_PROXY) {
      let inflight = 0;
      await context.route('**/*', async (route) => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.protocol === 'blob:' || url.protocol === 'data:' || url.origin !== ORIGIN) return route.continue();
        const isDocument = request.resourceType() === 'document';
        if (EMULATE_PROXY) {
          proxyStats.requests += 1;
          if (inflight >= PROXY_MAX_INFLIGHT) {
            proxyStats.rejected429 += 1;
            return route.fulfill({ status: 429, body: '' });
          }
          inflight += 1;
          proxyStats.peakInflight = Math.max(proxyStats.peakInflight, inflight);
        }
        try {
          if (EMULATE_PROXY && url.pathname.includes('/assets/') && PROXY_ASSET_LATENCY_MS > 0) await sleep(PROXY_ASSET_LATENCY_MS);
          const response = await route.fetch();
          const headers = { ...response.headers() };
          if (isDocument && APPLY_CSP) headers['content-security-policy'] = PREVIEW_CSP;
          await route.fulfill({ response, headers });
        } catch {
          await route.abort().catch(() => {});
        } finally {
          if (EMULATE_PROXY) inflight -= 1;
        }
      });
    }
    page = await context.newPage();
    cdp = await context.newCDPSession(page);
    page.on('console', (m) => {
      const entry = `${m.type()}: ${m.text()}`;
      if (m.type() === 'error') issues.consoleErrors.push(entry);
      else if (m.type() === 'warning') issues.consoleWarnings.push(entry);
    });
    page.on('pageerror', (e) => issues.pageErrors.push(String(e?.stack ?? e)));
    page.on('requestfailed', (r) => issues.requestFailed.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
    page.on('response', (r) => {
      if (r.status() >= 400) issues.badStatus.push(`${r.status()} ${r.url()}`);
    });
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (url.protocol === 'data:' || url.protocol === 'blob:') return;
      if (url.origin !== ORIGIN) issues.external.push(r.url());
      else requestedPaths.add(url.pathname);
    });

    // 0. 預覽代理以外部網域轉發時不得被 Vite host 檢查擋下（否則網頁預覽是空白頁）
    const foreignHostStatus = await new Promise((resolve) => {
      const req = http.request({ host: '127.0.0.1', port: PORT, path: '/', headers: { Host: 'relay-preview.example.test' } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on('error', () => resolve(0));
      req.end();
    });
    check('外部網域 Host 存取預覽回 200（非 403 Blocked request）', foreignHostStatus === 200, String(foreignHostStatus));

    // 0b. 建置產物檢查：dist/assets/ 已拆出 three 獨立 chunk（與主程式分開快取）
    const distAssetDir = path.join(ROOT, 'dist', 'assets');
    const distFiles = existsSync(distAssetDir) ? readdirSync(distAssetDir) : [];
    const threeChunk = distFiles.find((f) => /^three-[^.]+\.js$/.test(f));
    const appChunk = distFiles.find((f) => /^index-[^.]+\.js$/.test(f));
    const threeBytes = threeChunk ? statSync(path.join(distAssetDir, threeChunk)).size : 0;
    const appBytes = appChunk ? statSync(path.join(distAssetDir, appChunk)).size : 0;
    perf.chunks = {
      threeChunk: threeChunk ?? null,
      threeBytes,
      threeKB: +(threeBytes / 1000).toFixed(2),
      threeKiB: +(threeBytes / 1024).toFixed(2),
      appChunk: appChunk ?? null,
      appBytes,
      appKB: +(appBytes / 1000).toFixed(2),
      appKiB: +(appBytes / 1024).toFixed(2),
    };
    check(
      'dist/assets/ 已拆出獨立 three chunk 與應用主 chunk',
      Boolean(threeChunk && appChunk && threeChunk !== appChunk && threeBytes > 100_000 && appBytes > 50_000),
      perf.chunks,
    );

    // 1. 標題／模式
    await scenarioTitleAndGuides();
    const loadedThreeChunk = threeChunk ? [...requestedPaths].some((p) => p.endsWith(`/assets/${threeChunk}`)) : false;
    const loadedAppChunk = appChunk ? [...requestedPaths].some((p) => p.endsWith(`/assets/${appChunk}`)) : false;
    check('頁面實際載入獨立 three chunk 與應用主 chunk', loadedThreeChunk && loadedAppChunk, {
      loadedThreeChunk,
      loadedAppChunk,
    });

    // 2. PvE 基礎：主廚 vs 消防員 @ 廚房，完整 BO3
    await scenarioCharacterSelectPve('basic', 'chef', 'firefighter', true);
    await scenarioStageSelect('kitchen', true);
    await checkHud();
    await checkDesktopNoTouch();
    await screenshot('06-battle-kitchen');
    const soloBot = () => [{ bot: createBot('solo', 11), slot: 0 }];
    await measurePerf('kitchen', soloBot(), QUICK ? 6000 : 12000);
    if (!QUICK) await playBo3(soloBot(), 'PvE基礎', 1);

    // 3. 再戰：回到第 1 回合 0–0
    if (!QUICK) {
      await clickButton('再戰一場');
    } else {
      await pauseAnd('再戰一場');
    }
    const re = await waitFor((s) => s.screen === 'battle' && s.round === 1 && s.roundWins?.[0] === 0 && s.roundWins?.[1] === 0, 'rematch', 15000);
    check('再戰一場：回到第 1 回合、勝場 0–0', !!re);
    await sleep(2000);
    await scenarioPauseMenu();

    // 4. 其餘 3 張場地切換與效能（更換場地）
    for (const stageId of ['warehouse', 'operating_room', 'construction_site']) {
      await switchStage('chef', 'firefighter', stageId);
      await sleep(1500);
      await screenshot(`07-battle-${stageId}`);
      await measurePerf(stageId, soloBot(), QUICK ? 6000 : 12000);
    }

    // 5. CPU 4× 降速（模擬一般筆電 CPU）下的幀率
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await measurePerf('construction_site_cpu4x', soloBot(), QUICK ? 5000 : 10000, { cpuThrottle: 4 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });

    // 6. 重複開戰洩漏檢查（4 場地 × 2 輪）
    const cycle = QUICK ? ['kitchen', 'warehouse', 'kitchen', 'warehouse'] : ['kitchen', 'warehouse', 'operating_room', 'construction_site', 'kitchen', 'warehouse', 'operating_room', 'construction_site'];
    await scenarioLeakLoop(cycle);

    // 7. 重新選角 → PvE 進階：外科醫師 vs 建築工人 @ 工地
    await pauseAnd('重新選角');
    await waitScreen('character_select');
    await page.getByRole('button', { name: '← 返回模式', exact: true }).click();
    await waitScreen('mode_select');
    const titleHeap = await heapMB();
    await scenarioCharacterSelectPve('advanced', 'surgeon', 'worker', false);
    await scenarioStageSelect('construction_site', false);
    if (!QUICK) await playBo3(soloBot(), 'PvE進階', 1);
    else {
      const ai = createAiTracker();
      await fight(soloBot(), { durationMs: 15000, sample: (x) => ai.sample(x, 1) });
      aiStats['PvE進階'] = ai.result();
    }

    // 8. 換角 → Local PvP：建築工人 vs 外科醫師 @ 手術室
    if (!QUICK) await clickButton('返回標題');
    else await pauseAnd('返回標題');
    await waitScreen('title');
    await clickButton('開始對戰');
    await waitScreen('mode_select');
    await page.locator('.ui-mode-card', { hasText: '同機雙人對戰' }).click();
    await waitScreen('character_select');
    await page.locator('.ui-roster-card', { hasText: FIGHTERS.worker }).getByRole('button', { name: 'P1', exact: true }).click();
    await page.locator('.ui-roster-card', { hasText: FIGHTERS.surgeon }).getByRole('button', { name: 'P2', exact: true }).click();
    await screenshot('08-pvp-select');
    await clickButton('確認雙方並選場地 →');
    let s = await waitScreen('stage_select');
    check('PvP 選角：P1 建築工人、P2 外科醫師', s.mode === 'pvp' && s.fighters[0] === 'worker' && s.fighters[1] === 'surgeon', s.fighters);
    await scenarioStageSelect('operating_room', false);
    await waitFor((x) => x.phase === 'fighting', 'pvp fighting', 15000);
    // 單鍵盤雙人分區：先隔離測試移動與出招，再雙方同時亂鬥
    const pos0 = (await snap()).fighterDetail;
    await page.keyboard.down('KeyD');
    await page.keyboard.down('ArrowLeft');
    await sleep(1000);
    await page.keyboard.up('KeyD');
    await page.keyboard.up('ArrowLeft');
    const pos1 = (await snap()).fighterDetail;
    const d0 = Math.hypot(pos1[0].x - pos0[0].x, pos1[0].z - pos0[0].z);
    const d1 = Math.hypot(pos1[1].x - pos0[1].x, pos1[1].z - pos0[1].z);
    check('PvP 單鍵盤分區：P1（D）與 P2（←）同時按住皆可移動', d0 > 0.5 && d1 > 0.5, `P1 ${d0.toFixed(2)} m、P2 ${d1.toFixed(2)} m`);
    const sawAction = async (slot, key, pattern) => {
      for (let i = 0; i < 6; i += 1) {
        await page.keyboard.down(key);
        await sleep(60);
        await page.keyboard.up(key);
        for (let j = 0; j < 5; j += 1) {
          if (pattern.test((await snap()).fighterDetail[slot].action)) return true;
          await sleep(40);
        }
        await sleep(250);
      }
      return false;
    };
    check('PvP 分區出招：P1 F = 輕攻擊', await sawAction(0, 'KeyF', /^light/));
    check('PvP 分區出招：P2 K = 輕攻擊', await sawAction(1, 'KeyK', /^light/));
    const hpStart = (await snap()).hp;
    const pvpBots = () => [
      { bot: createBot('split_p1', 21), slot: 0 },
      { bot: createBot('split_p2', 37), slot: 1 },
    ];
    s = await fight(pvpBots(), { durationMs: 8000 });
    check('PvP 雙方同時操作皆造成傷害', s.hp[0] < hpStart[0] && s.hp[1] < hpStart[1], `${hpStart} → ${s.hp}`);
    await screenshot('09-pvp-battle');
    await scenarioGamepad();
    if (!QUICK) {
      await playBo3(pvpBots(), 'PvP');
      await clickButton('重新選角');
      s = await waitScreen('character_select');
      check('結算「重新選角」回到選角（PvP）', s.mode === 'pvp');
    } else {
      await pauseAnd('重新選角');
      s = await waitScreen('character_select');
      check('暫停「重新選角」回到選角（PvP）', s.mode === 'pvp');
    }

    // 9. 回標題後資源釋放
    await page.getByRole('button', { name: /返回模式/ }).first().click();
    await waitScreen('mode_select');
    await page.getByRole('button', { name: '← 返回標題', exact: true }).click();
    await waitScreen('title');
    await sleep(800);
    const endTitle = await snap();
    perf.titleAfterAll = { geometries: endTitle.render.geometries, textures: endTitle.render.textures, gl: await glLive(), heapMB: await heapMB(), heapAtModeSelectBeforeAdvanced: titleHeap };
    log(`回標題資源：${JSON.stringify(perf.titleAfterAll)}`);
    check('回標題後 three.js geometries／textures 已釋放（≤ 5）', endTitle.render.geometries <= 5 && endTitle.render.textures <= 5, perf.titleAfterAll);
  } catch (error) {
    fatal = String(error?.stack ?? error);
    console.error(fatal);
    await screenshot('zz-failure').catch(() => {});
  } finally {
    // 全程錯誤統計
    const glInvalidOps = [...issues.consoleErrors, ...issues.consoleWarnings].filter((m) => /INVALID_OPERATION/i.test(m));
    check('全程零 Console error', issues.consoleErrors.length === 0, issues.consoleErrors.slice(0, 5).join(' | '));
    check('全程零 WebGL INVALID_OPERATION 錯誤或警告', glInvalidOps.length === 0, glInvalidOps.slice(0, 5).join(' | '));
    check('全程零未捕獲例外（pageerror）', issues.pageErrors.length === 0, issues.pageErrors.slice(0, 3).join(' | '));
    check('全程零 404／HTTP ≥ 400', issues.badStatus.length === 0, issues.badStatus.slice(0, 5).join(' | '));
    check('全程零失敗請求', issues.requestFailed.length === 0, issues.requestFailed.slice(0, 5).join(' | '));
    check('全程零外部網路請求（僅同源）', issues.external.length === 0, issues.external.slice(0, 5).join(' | '));
    if (EMULATE_PROXY) {
      check(`同時進行中的請求不超過預覽代理上限（< ${PROXY_MAX_INFLIGHT}），零 429`, proxyStats.rejected429 === 0, proxyStats);
    }
    if (fatal) check('情境腳本無中斷', false, fatal.split('\n')[0]);
    const failed = checks.filter((c) => !c.ok);
    const report = {
      when: new Date().toISOString(),
      mode: QUICK ? 'quick' : 'full',
      webglRenderer: renderer,
      gpu,
      viewport: VIEWPORT,
      durationSeconds: Math.round((Date.now() - t0) / 1000),
      summary: { total: checks.length, passed: checks.length - failed.length, failed: failed.length },
      checks,
      perf,
      proxyStats,
      aiStats,
      issues: { ...issues, consoleWarnings: issues.consoleWarnings.slice(0, 50) },
      requestedPaths: [...requestedPaths].sort(),
      timeline,
    };
    writeFileSync(path.join(ART, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`\n驗收結果：${report.summary.passed}/${report.summary.total} 通過（${report.durationSeconds}s）→ e2e/artifacts/report.json`);
    if (failed.length) console.log(`失敗項目：\n${failed.map((c) => `  - ${c.name} ${c.detail}`).join('\n')}`);
    await browser.close().catch(() => {});
    cleanupServer();
    process.exitCode = failed.length === 0 ? 0 : 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
