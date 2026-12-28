#!/usr/bin/env node
/**
 * 端對端整合驗收（Playwright + Chromium WebGL，對 `vite preview` 的生產建置執行）。
 *
 * 用法：
 *   npm run build && npm run e2e                 完整驗收（12 職業 × 12 場地：標題／選角／選場地遍歷、PvE 基礎／進階、
 *                                                區網雙頁 WebRTC PvP L1–L8 含 12 職業鏡像異色／BO3 Lockstep／暫停／投票／斷線零洩漏、
 *                                                12 職業出招表、60 FPS 與 24 場 GPU 零洩漏迴圈）；加入主畫面（e2e/installAudit.mjs）：
 *                                                manifest／icons HTTP 200、Web App meta、預覽 CSP 下 skipped_csp 與 Pages 情境 linked、
 *                                                桌機提示隱藏、教學常駐分頁 iOS／Android 3 步驟、R2、reduced-motion、零 Worker／Service Worker
 *   npm run e2e -- --quick                       快速冒煙（跳過 BO3 與 L8 重連循環）
 *   npm run e2e -- --headed                      開啟可視瀏覽器
 *   npm run e2e -- --swiftshader                 強制軟體算繪（沒有 GPU 的 CI）
 *   npm run e2e -- --lan-raw-ip                  停用 mDNS 隱藏本機 IP（預設啟用真實 mDNS）
 *   npm run e2e -- --no-csp                      不套用網頁預覽代理的 Content-Security-Policy（預設對所有同源 text/html 回應套用，含 HEAD／fetch）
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
import {
  BANNER,
  GUIDE_ROOT,
  auditInPageIcons,
  auditInstallGuide,
  auditReducedMotion,
  auditTitleBanner,
  auditWebAppFiles,
  auditWebAppHead,
  closeGuide,
  e2eGuardsInit,
  isHtmlResponse,
  openGuideFromMenu,
  workerSnapshot,
} from './installAudit.mjs';
import {
  LAN_CHROMIUM_ARGS,
  LAN_RAW_IP_ARG,
  PREVIEW_CSP,
  auditLanDisconnect,
  auditLanLobby,
  createLanKeyboardBot,
  createPeer,
  finalizePeer,
  lanConnect,
  lanFight,
  lanGuardsInit,
  lanPauseResume,
  lanResultVote,
  runDesktopRoom,
  lanSelect,
  peerFromPage,
} from './lanAudit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARGS = new Set(process.argv.slice(2));
const ROOM_ONLY = ARGS.has('--only=room');
const QUICK = ARGS.has('--quick');
const LAN_RAW_IP = ARGS.has('--lan-raw-ip');
// PREVIEW_CSP 唯一定義於 e2e/lanAudit.mjs，--no-csp 可關閉。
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

const FIGHTERS = {
  chef: '中華主廚',
  firefighter: '消防員',
  surgeon: '外科醫師',
  worker: '建築工人',
  police: '鎮暴警員',
  mechanic: '汽修技師',
  electrician: '高壓電工',
  courier: '城市外送員',
  boxer: '職業拳擊手',
  barista: '精品咖啡師',
  lumberjack: '伐木工',
  scientist: '化學研究員',
};
const FIGHTER_IDS = Object.keys(FIGHTERS);
const STAGES = {
  kitchen: '商用開放式廚房',
  warehouse: '火場倉庫／消防演練場',
  operating_room: '現代急診／手術室',
  construction_site: '高空鋼構工地',
  subway_station: '深夜捷運月台',
  auto_garage: '改裝汽修廠',
  substation: '變電所機房',
  night_market: '熱鬧夜市巷口',
  boxing_gym: '職業拳擊擂台館',
  coffee_roastery: '工業風咖啡烘焙館',
  lumber_mill: '原木鋸木廠',
  chemistry_lab: '現代化學實驗室',
};
const STAGE_IDS = Object.keys(STAGES);
/** 各場地的主場職業（src/data/stages.ts homeFighter，一對一）。 */
const STAGE_HOME = {
  kitchen: 'chef',
  warehouse: 'firefighter',
  operating_room: 'surgeon',
  construction_site: 'worker',
  subway_station: 'police',
  auto_garage: 'mechanic',
  substation: 'electrician',
  night_market: 'courier',
  boxing_gym: 'boxer',
  coffee_roastery: 'barista',
  lumber_mill: 'lumberjack',
  chemistry_lab: 'scientist',
};
/** 逐場地開戰陣容：主場職業 vs 往後第 5 張場地的主場職業（每組皆新舊職業交錯，12 職業各出場 2 次）。 */
const STAGE_PAIRS = Object.fromEntries(STAGE_IDS.map((id, i) => [id, [STAGE_HOME[id], STAGE_HOME[STAGE_IDS[(i + 5) % STAGE_IDS.length]]]]));
/** 60 FPS 目標（rAF 平均幀率與 p95 幀時間；主機 GPU 強於一般筆電，僅作回歸門檻）。 */
const FPS_TARGET = { avgFps: 55, p95Ms: 20 };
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
const COMMON_ARGS = [
  '--autoplay-policy=no-user-gesture-required',
  '--js-flags=--expose-gc',
  ...LAN_CHROMIUM_ARGS,
  ...(LAN_RAW_IP ? [LAN_RAW_IP_ARG] : []),
];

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
    let candidate;
    try {
      candidate = await chromium.launch({ headless: !HEADED, args: [...GPU_ARGS, ...COMMON_ARGS] });
      const renderer = await probeRenderer(candidate);
      if (renderer && !/swiftshader|llvmpipe|software/i.test(renderer)) return { browser: candidate, renderer, gpu: true };
      throw new Error(`硬體 WebGL 不可用（renderer=${renderer ?? 'null'}）`);
    } catch (error) {
      await candidate?.close().catch(() => {});
      if (GPU_MODE === 'hardware') throw error;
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
const issues = { consoleErrors: [], consoleWarnings: [], pageErrors: [], requestFailed: [], badStatus: [], status429: [], external: [], wasmRequests: [], workers: [], serviceWorkers: [] };
const requestedPaths = new Set();
/** 加入主畫面：Node 端讀到的 manifest 與全部引用圖示（供頁內經代理再驗一次）。 */
let webApp = { manifest: null, iconRefs: [] };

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

const rosterCard = (id) => page.locator(`.ui-roster-card[data-fighter-id="${id}"]`);
const stageCard = (id) => page.locator(`.ui-stage-card[data-stage-id="${id}"]`);

async function rectOf(selector) {
  return page.locator(selector).first().evaluate((node) => {
    const r = node.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  });
}

/**
 * 截取區域畫面並在頁面內降採樣：回傳亮度標準差、非背景像素比例與 RGB 陣列，
 * 供「3D 展示台有內容／換角或試演後畫面改變／異色材質與主色不同」比對。
 */
async function regionStats(rect) {
  const clip = {
    x: Math.max(0, Math.round(rect.left)),
    y: Math.max(0, Math.round(rect.top)),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  };
  const png = await page.screenshot({ clip, scale: 'css' });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const w = 64;
    const h = Math.max(1, Math.round((img.height / img.width) * 64));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    const lum = [];
    const rgb = [];
    for (let i = 0; i < px.length; i += 4) {
      lum.push(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]);
      rgb.push(px[i], px[i + 1], px[i + 2]);
    }
    const mean = lum.reduce((a, b) => a + b, 0) / lum.length;
    const std = Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length);
    const busy = lum.filter((v) => Math.abs(v - 13) > 18).length / lum.length;
    return { std: Math.round(std * 10) / 10, mean: Math.round(mean * 10) / 10, busy: Math.round(busy * 1000) / 1000, lum: lum.map((v) => Math.round(v)), rgb };
  }, png.toString('base64'));
}

function lumDiff(a, b) {
  const n = Math.min(a.lum.length, b.lum.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a.lum[i] - b.lum[i]);
  return Math.round((sum / Math.max(1, n)) * 10) / 10;
}

/** 操作教學「N 職業出招表與機制」分頁：逐一切換 12 職業分頁，檢查名稱、機制與 8 招（含 1 招必殺）。 */
async function auditMoveGuide(scope, highlighted = []) {
  const modal = page.locator('.ui-modal-backdrop:not(.is-hidden)');
  // 教學分頁為 role="tab"（上游 L2/L6 ARIA 修正：tablist／tab／tabpanel）
  await modal.getByRole('tab', { name: `${FIGHTER_IDS.length} 職業出招表與機制`, exact: true }).click();
  const tabs = modal.locator('.ui-fighter-tabs [role="tab"]');
  check(`${scope}：出招表分頁標籤「${FIGHTER_IDS.length} 職業出招表與機制」且有 ${FIGHTER_IDS.length} 個職業分頁`, (await tabs.count()) === FIGHTER_IDS.length, `${await tabs.count()} 個`);
  const bad = [];
  const starred = [];
  for (const id of FIGHTER_IDS) {
    const tab = modal.locator(`.ui-fighter-tabs [role="tab"][data-fighter-id="${id}"]`);
    await tab.click();
    const info = await page.evaluate((fighterId) => {
      const root = document.querySelector('.ui-modal-backdrop:not(.is-hidden)');
      const tabEl = root.querySelector(`.ui-fighter-tabs [data-fighter-id="${fighterId}"]`);
      const tr = tabEl.getBoundingClientRect();
      const bar = root.querySelector('.ui-fighter-tabs').getBoundingClientRect();
      return {
        head: root.querySelector('.ui-guide-fighter-head strong')?.textContent ?? '',
        mechanic: root.querySelector('.ui-mechanic-tag')?.textContent ?? '',
        cards: root.querySelectorAll('.ui-guide-move-card').length,
        ultimates: root.querySelectorAll('.ui-guide-move-card.is-ultimate').length,
        active: tabEl.classList.contains('is-active') && tabEl.getAttribute('aria-selected') === 'true',
        tabText: tabEl.textContent ?? '',
        tabInBar: tr.left >= bar.left - 1 && tr.right <= bar.right + 1 && tr.top >= bar.top - 1 && tr.bottom <= bar.bottom + 1,
      };
    }, id);
    if (info.tabText.includes('★')) starred.push(id);
    if (!(info.head.includes(FIGHTERS[id]) && /專屬機制/.test(info.mechanic) && info.cards === 8 && info.ultimates === 1 && info.active && info.tabInBar)) bad.push({ id, ...info });
  }
  check(`${scope}：逐一切換 ${FIGHTER_IDS.length} 職業分頁皆顯示名稱、專屬機制與 8 招（含 1 招必殺）且分頁捲入可視範圍`, bad.length === 0, bad.length ? bad.slice(0, 3) : `${FIGHTER_IDS.length}/${FIGHTER_IDS.length}`);
  if (highlighted.length) {
    check(`${scope}：對戰中的職業分頁標記 ★（${highlighted.join('／')}）`, highlighted.every((id) => starred.includes(id)) && starred.length === new Set(highlighted).size, starred);
  }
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
    async step(meterFull, me = null, foe = null) {
      const kb = page.keyboard;
      // 鏡頭相對移動：↑／↓ 為畫面深度方向，左／右才是朝向對手（依雙方胸口螢幕 X 判斷），近戰職業才貼得上去
      const towardRight = me?.chestScreen && foe?.chestScreen ? foe.chestScreen.x >= me.chestScreen.x : rng() < 0.5;
      const toward = towardRight ? keys.right : keys.left;
      const away = towardRight ? keys.left : keys.right;
      if (rng() < 0.2 || held.length === 0) {
        for (const k of held) await kb.up(k);
        const r = rng();
        held = r < 0.45 ? [toward] : r < 0.6 ? [toward, keys.up] : r < 0.75 ? [toward, keys.down] : r < 0.85 ? [keys.up] : r < 0.93 ? [keys.down] : [away];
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
      const tap = await bot.step(meter >= 100, s?.fighterDetail?.[slot] ?? null, s?.fighterDetail?.[1 - slot] ?? null);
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

/**
 * GitHub Pages 情境（無預覽 CSP，獨立 context 不經代理）：App 讀到無 CSP 的 HEAD 回應後把 manifest 連結插入 <head>，
 * Chromium Page.getAppManifest 解析零錯誤；全程零 Console 錯誤（併入全程統計）。
 */
async function scenarioPagesManifest(browser) {
  log('情境 0：GitHub Pages 情境（無 CSP）manifest 連結');
  const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
  await context.addInitScript(e2eGuardsInit, { logCsp: true });
  const p = await context.newPage();
  p.on('console', (m) => {
    if (m.type() === 'error') issues.consoleErrors.push(`[Pages] ${m.text()}`);
  });
  p.on('pageerror', (e) => issues.pageErrors.push(`[Pages] ${String(e?.stack ?? e)}`));
  p.on('response', (r) => {
    if (r.status() >= 400) issues.badStatus.push(`[Pages] ${r.status()} ${r.url()}`);
  });
  try {
    const c = await context.newCDPSession(p);
    await p.goto(`${ORIGIN}/`, { waitUntil: 'load' });
    await p.waitForFunction(() => window.__ARENA__?.snapshot?.().screen === 'title', null, { timeout: 30000 });
    await auditWebAppHead(p, check, { label: 'Pages（無 CSP）', csp: false, cdp: c, fighterNames: Object.values(FIGHTERS) });
  } finally {
    await context.close().catch(() => {});
  }
}

/** 桌機加入主畫面：環境偵測、提示隱藏、Web App meta／預覽 CSP 下不連結 manifest、常駐教學分頁與 reduced-motion。 */
async function scenarioDesktopInstall() {
  const s = await snap();
  const inst = s.install ?? {};
  check(
    '桌機加入主畫面偵測：os=other、formFactor=desktop、guide=unsupported、預設教學平台 iOS、非 standalone',
    inst.os === 'other' && inst.formFactor === 'desktop' && inst.guide === 'unsupported' && inst.guidePlatform === 'ios' && inst.standalone === false,
    inst,
  );
  await auditTitleBanner(page, check, { label: '桌機 1366×768', expect: { visible: false, reason: '桌機不顯示' } });
  await auditWebAppHead(page, check, { label: `桌機 1366×768${APPLY_CSP ? '（預覽 CSP）' : ''}`, csp: APPLY_CSP, cdp, fighterNames: Object.values(FIGHTERS) });
  await auditInPageIcons(page, check, { label: '桌機 1366×768', iconRefs: webApp.iconRefs });
}

async function scenarioTitleAndGuides() {
  log('情境 1：標題（12 職業展示）、教學出招表、系統設定');
  await page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
  const s = await waitScreen('title', 20000);
  check('標題畫面載入（__ARENA__ 快照 screen=title）', s.screen === 'title');
  await scenarioDesktopInstall();
  check('標題文字「職業競技場 3D 格鬥」', await page.getByRole('heading', { name: '職業競技場 3D 格鬥' }).isVisible());
  check('WebGL canvas 已掛載', (await page.locator('#stage-host canvas').count()) === 1);
  check(
    '桌機裝置偵測：非觸控、非行動，觸控介面預設停用，畫質維持 medium',
    s.device?.touch === false && s.device?.mobile === false && s.touch?.active === false && s.quality === 'medium',
    { device: s.device, touchActive: s.touch?.active, quality: s.quality },
  );
  const title = await page.evaluate(() => {
    const vw = innerWidth;
    const vh = innerHeight;
    const doc = document.documentElement;
    const crests = [...document.querySelectorAll('.ui-title-crest')];
    const outside = [];
    const clipped = [];
    const overlaps = [];
    const blockers = [...document.querySelectorAll('.ui-title-actions button, .ui-title-heading, h1')].map((n) => n.getBoundingClientRect());
    for (const c of crests) {
      const r = c.getBoundingClientRect();
      const name = c.querySelector('.ui-crest-name')?.textContent ?? '';
      if (r.width === 0 || r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) outside.push(`${name} ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
      for (const t of c.querySelectorAll('.ui-crest-role, .ui-crest-name, .ui-crest-stage')) {
        if (t.scrollWidth > t.clientWidth + 1 || t.scrollHeight > t.clientHeight + 2) clipped.push(`${t.textContent} ${t.scrollWidth}/${t.clientWidth}`);
      }
      for (const b of blockers) {
        const ix = Math.min(r.right, b.right) - Math.max(r.left, b.left);
        const iy = Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top);
        if (ix > 1 && iy > 1) overlaps.push(name);
      }
    }
    const strip = document.querySelector('.ui-title-roster-strip');
    // 副標行寬：以 Range 取每一行的寬度（末行不得只剩孤字）
    const sub = document.querySelector('.ui-title-sub');
    const range = document.createRange();
    if (sub) range.selectNodeContents(sub);
    const lineWidths = {};
    for (const r of sub ? range.getClientRects() : []) lineWidths[Math.round(r.top)] = (lineWidths[Math.round(r.top)] ?? 0) + r.width;
    return {
      subLines: Object.values(lineWidths).map(Math.round),
      count: crests.length,
      names: crests.map((c) => c.querySelector('.ui-crest-name')?.textContent ?? ''),
      ids: crests.map((c) => c.dataset.fighterId),
      strip: strip ? { scrollW: strip.scrollWidth, clientW: strip.clientWidth, scrollH: strip.scrollHeight, clientH: strip.clientHeight } : null,
      page: { scrollW: doc.scrollWidth, scrollH: doc.scrollHeight, vw, vh },
      outside,
      clipped,
      overlaps: [...new Set(overlaps)],
    };
  });
  check(
    `標題：${FIGHTER_IDS.length} 職業徽章依序展示（名稱與資料一致）`,
    title.count === FIGHTER_IDS.length && FIGHTER_IDS.every((id, i) => title.ids[i] === id && title.names[i] === FIGHTERS[id]),
    title.names.join('、'),
  );
  check(
    `標題：${FIGHTER_IDS.length} 職業展示零溢位（徽章在視口內、文字不截斷、不壓到標題與按鈕、頁面無捲動）`,
    title.outside.length === 0 && title.clipped.length === 0 && title.overlaps.length === 0 && title.page.scrollW <= title.page.vw + 1 && title.page.scrollH <= title.page.vh + 1 && title.strip && title.strip.scrollW <= title.strip.clientW + 1,
    { outside: title.outside.slice(0, 3), clipped: title.clipped.slice(0, 3), overlaps: title.overlaps.slice(0, 3), page: title.page, strip: title.strip },
  );
  const lines = title.subLines;
  check('標題副標無孤字換行（多行時末行 ≥ 首行 35%）', lines.length >= 1 && (lines.length === 1 || lines.at(-1) >= lines[0] * 0.35), lines);
  await screenshot('01-title');

  await clickButton('操作教學與出招表');
  check('操作教學與出招表彈窗開啟', await visible('.ui-modal-backdrop:not(.is-hidden) .ui-modal-title'));
  for (const tab of ['鍵位與手把配置', '行動觸控操作', `${FIGHTER_IDS.length} 職業出招表與機制`, '核心戰鬥規則']) {
    await page.locator('.ui-modal-backdrop:not(.is-hidden)').getByRole('tab', { name: tab, exact: true }).click();
    const text = await page.locator('.ui-modal-backdrop:not(.is-hidden) .ui-modal-body').innerText();
    check(`教學分頁「${tab}」有內容`, text.trim().length > 40, `${text.trim().length} 字`);
    if (tab.endsWith('職業出招表與機制')) {
      await screenshot('02-guide');
      await auditMoveGuide('標題教學');
    }
  }
  // 加入主畫面常駐分頁：桌機預設 iOS 3 步驟，可切 Android；自動播放、暫停、6 場景版面與 R2
  await page.locator('.ui-modal-backdrop:not(.is-hidden) [data-guide-tab="install"]').click();
  await auditInstallGuide(page, check, {
    label: '桌機 1366×768 教學',
    tap: false,
    autoAdvance: true,
    expect: { platform: 'ios', variant: 'unsupported', standalone: false, scene1: 'ios-step-1-bottom', otherScene1: 'android-step-1-menu', notice: { tone: 'info', re: /桌機預覽/ } },
  });
  await screenshot('02b-guide-install');
  await closeModal();
  check('教學彈窗關閉', !(await visible('.ui-modal-backdrop:not(.is-hidden)')));
  // prefers-reduced-motion: reduce 重新開啟教學：預設暫停、動畫全停、不自動前進
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await openGuideFromMenu(page, false);
  await auditReducedMotion(page, check, { label: '桌機 1366×768' });
  await closeGuide(page, false);
  await page.emulateMedia({ reducedMotion: 'no-preference' });

  await clickButton('系統設定');
  check('系統設定彈窗開啟', await visible('.ui-modal-backdrop:not(.is-hidden) .ui-settings-body'));
  const touchAuto = page
    .locator('.ui-modal-backdrop:not(.is-hidden) .ui-segmented', { has: page.getByRole('button', { name: '自動', exact: true }) })
    .getByRole('button', { name: '自動', exact: true });
  check('系統設定：觸控介面選項（自動／開啟／關閉）預設「自動」', (await touchAuto.count()) === 1 && (await touchAuto.evaluate((n) => n.classList.contains('is-active'))));
  await closeModal();

  await clickButton('開始對戰');
  await waitScreen('mode_select');
  check(
    '模式選擇：PvE 基礎／PvE 進階／同區網雙人／多人房間 三張卡',
    (await page.locator('.ui-mode-card').count()) === 3 && (await page.locator('.ui-mode-card', { hasText: '同區網雙人／多人房間' }).count()) === 1,
  );
  await screenshot('03-mode-select');
}

/** 選角列：12 張職業卡依序、桌機全部可見（6×2）且不與 3D 展示台重疊。 */
async function checkRosterDock(label) {
  const dock = await page.evaluate(() => {
    const win = document.querySelector('.ui-showroom-window').getBoundingClientRect();
    const cards = [...document.querySelectorAll('.ui-roster-card')];
    const vw = innerWidth;
    const vh = innerHeight;
    const out = [];
    const hits = [];
    const rows = new Set();
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      rows.add(Math.round(r.top));
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) out.push(c.dataset.fighterId);
      const ix = Math.min(win.right, r.right) - Math.max(win.left, r.left);
      const iy = Math.min(win.bottom, r.bottom) - Math.max(win.top, r.top);
      if (ix > 2 && iy > 2) hits.push(c.dataset.fighterId);
    }
    return { ids: cards.map((c) => c.dataset.fighterId), rows: rows.size, out, hits, win: [win.left, win.top, win.width, win.height].map(Math.round) };
  });
  check(
    `${label}：${FIGHTER_IDS.length} 張職業卡依序、全部在視口內（${dock.rows} 列）且不遮擋 3D 展示台`,
    dock.ids.length === FIGHTER_IDS.length && FIGHTER_IDS.every((id, i) => dock.ids[i] === id) && dock.out.length === 0 && dock.hits.length === 0 && dock.win[2] >= 400 && dock.win[3] >= 300,
    dock,
  );
}

async function scenarioCharacterSelectPve(difficulty, p1, p2, inspectRoster) {
  log(`情境：PvE（${difficulty}）選角 ${p1} vs ${p2}`);
  await page.locator('.ui-mode-card', { hasText: difficulty === 'basic' ? '單人對戰・基礎 AI' : '單人對戰・進階 AI' }).click();
  let s = await waitScreen('character_select');
  check(`選角畫面（PvE ${difficulty}）mode=pve`, s.mode === 'pve');
  check(`選角：${FIGHTER_IDS.length} 位職業卡`, (await page.locator('.ui-roster-card').count()) === FIGHTER_IDS.length);

  if (inspectRoster) {
    await checkRosterDock('選角列（PvE）');
    await sleep(800);
    let prev = null;
    const showroomStats = {};
    for (const [i, [id, name]] of Object.entries(FIGHTERS).entries()) {
      await rosterCard(id).click();
      await sleep(1000);
      const rows = await page.locator('.ui-select-move-row').count();
      s = await snap();
      const dossier = await page.locator('.ui-dossier-left .ui-dossier-name').first().innerText().catch(() => '');
      const win = await rectOf('.ui-showroom-window');
      const now = await regionStats(win);
      const diff = prev ? lumDiff(prev, now) : null;
      check(`選角預覽「${name}」：資訊欄更新、出招表 8 招、3D 展示台算繪且畫面隨換角改變`, dossier.includes(name) && rows === 8 && s.render.calls > 0 && s.render.triangles > 1000 && now.std > 8 && (diff === null || diff > 1.5), {
        moves: rows,
        drawCalls: s.render.calls,
        triangles: s.render.triangles,
        std: now.std,
        diffFromPrev: diff,
      });
      // 招式試演：依序試演不同招（技能一～三、必殺），取 3 個時間點最大畫面變化
      const rowIndex = 4 + (i % 4);
      const row = page.locator('.ui-select-move-row').nth(rowIndex);
      const moveName = (await row.locator('.ui-move-row-name').innerText().catch(() => '')).trim();
      const base = await regionStats(win);
      await row.click();
      let maxDiff = 0;
      for (let k = 0; k < 3; k += 1) {
        await sleep(220);
        maxDiff = Math.max(maxDiff, lumDiff(base, await regionStats(win)));
      }
      const previewing = await page.locator('.ui-select-move-row.is-previewing').count();
      check(`「${name}」招式試演「${moveName}」：is-previewing 且展示台動作改變`, previewing >= 1 && maxDiff > 1.0, { previewing, diff: maxDiff });
      showroomStats[id] = { calls: s.render.calls, triangles: s.render.triangles, std: now.std, previewDiff: maxDiff };
      if (i % 4 === 0) await screenshot(`04-select-${id}`);
      prev = await regionStats(win);
    }
    perf.showroom = showroomStats;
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
  await rosterCard(p1).click();
  await clickButton('鎖定職業・選擇對手 →');
  await rosterCard(p2).click();
  await clickButton('確認陣容・前往選場地 →');
  await waitScreen('stage_select');
}

/** 對戰中：暫停 → 重新選角 → 同陣容 → 指定場地開戰（暫停選單沒有「更換場地」，結算畫面才有）。 */
async function switchStage(p1, p2, stageId) {
  await pauseAnd('重新選角');
  await pickPve(p1, p2);
  return scenarioStageSelect(stageId, false);
}

/** 選場地：逐一點選 12 張場地卡，卡片與詳情（名稱、主場職業、描述、規格）同步且不裁切；鍵盤依欄數導覽。 */
async function inspectStageGrid() {
  check(`選場地：${STAGE_IDS.length} 張場地卡（依序）`, (await page.locator('.ui-stage-card').count()) === STAGE_IDS.length);
  const bad = [];
  for (const id of STAGE_IDS) {
    await stageCard(id).click();
    await sleep(250);
    const info = await page.evaluate((stageId) => {
      const card = document.querySelector(`.ui-stage-card[data-stage-id="${stageId}"]`);
      const selected = [...document.querySelectorAll('.ui-stage-card.is-selected')].map((n) => n.dataset.stageId);
      const grid = document.querySelector('.ui-stage-grid').getBoundingClientRect();
      const r = card.getBoundingClientRect();
      const hero = document.querySelector('.ui-stage-detail-hero');
      const actions = document.querySelector('.ui-stage-actions').getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      const hit = document.elementFromPoint(cx, cy);
      return {
        selected,
        pressed: card.getAttribute('aria-pressed'),
        heroTitle: hero?.querySelector('h3')?.textContent ?? '',
        heroBadge: hero?.querySelector('.ui-badge')?.textContent ?? '',
        homeTag: card.querySelector('.ui-stage-home-tag')?.textContent ?? '',
        desc: document.querySelector('.ui-stage-detail-desc')?.textContent?.length ?? 0,
        chips: document.querySelectorAll('.ui-stage-chips-block .ui-tag').length,
        specs: document.querySelectorAll('.ui-stage-specs .ui-spec-item').length,
        cardClipped: card.scrollHeight > card.clientHeight + 2,
        heroClipped: hero ? hero.scrollHeight > hero.clientHeight + 1 : true,
        inGrid: r.top >= grid.top - 1 && r.bottom <= grid.bottom + 1 && r.left >= grid.left - 1 && r.right <= grid.right + 1,
        hitSelf: !!hit && card.contains(hit),
        actionsVisible: actions.bottom <= innerHeight + 1 && actions.top >= 0,
      };
    }, id);
    const home = FIGHTERS[STAGE_HOME[id]];
    const ok =
      info.selected.length === 1 && info.selected[0] === id && info.pressed === 'true' && info.heroTitle === STAGES[id] && info.heroBadge.includes(home) && info.homeTag.includes(home) &&
      info.desc > 20 && info.chips >= 2 && info.specs === 3 && !info.cardClipped && !info.heroClipped && info.inGrid && info.hitSelf && info.actionsVisible;
    if (!ok) bad.push({ id, ...info });
  }
  check(`選場地：逐一點選 ${STAGE_IDS.length} 張場地卡，選取與詳情（名稱／主場職業／描述／規格／動態細節）同步、捲入可視且不裁切`, bad.length === 0, bad.length ? bad.slice(0, 2) : `${STAGE_IDS.length}/${STAGE_IDS.length}`);
  // 鍵盤導覽：依實際欄數上下移動、左右逐張、R 隨機
  await stageCard(STAGE_IDS[0]).click();
  const cols = await page.evaluate(() => getComputedStyle(document.querySelector('.ui-stage-grid')).gridTemplateColumns.split(' ').filter(Boolean).length);
  const selectedId = () => page.evaluate(() => document.querySelector('.ui-stage-card.is-selected')?.dataset.stageId);
  await page.keyboard.press('ArrowRight');
  const right = await selectedId();
  await page.keyboard.press('ArrowDown');
  const down = await selectedId();
  await page.keyboard.press('KeyR');
  const random = await selectedId();
  check(
    `選場地鍵盤導覽：→ 下一張、↓ 移動 ${cols} 欄、R 隨機換場地`,
    cols >= 2 && right === STAGE_IDS[1] && down === STAGE_IDS[1 + cols] && random && random !== down,
    { cols, right, down, random },
  );
  await sleep(500);
  await screenshot('05-stage-select');
}

async function scenarioStageSelect(stageId, inspect) {
  if (inspect) await inspectStageGrid();
  await stageCard(stageId).click();
  await clickButton('進入競技場開戰');
  const loadStart = Date.now();
  const s = await waitScreen('battle', 60000);
  const loadMs = Date.now() - loadStart;
  check(`場地「${STAGES[stageId]}」載入進入對戰`, s.stageId === stageId, `${loadMs} ms`);
  perf.stageLoads ??= {};
  (perf.stageLoads[stageId] ??= []).push(loadMs);
  if (perf[stageId]?.loadMs === undefined) perf[stageId] = { ...(perf[stageId] ?? {}), loadMs };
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
  log('情境：暫停選單、暫停內 12 職業出招表、繼續');
  await pause();
  check('Esc 暫停：pause overlay 顯示', await visible('.ui-pause-overlay:not(.is-hidden)'));
  const tickA = (await snap()).tick;
  await sleep(600);
  const tickB = (await snap()).tick;
  check('暫停期間模擬不前進', tickA === tickB, `${tickA} → ${tickB}`);
  await screenshot('pause-menu');
  await page.locator('.ui-pause-overlay').getByRole('button', { name: '操作教學與出招表', exact: true }).click();
  check('暫停內開啟教學與出招表', await visible('.ui-modal-backdrop:not(.is-hidden) .ui-modal-title'));
  const inMatch = (await snap()).fighters;
  await auditMoveGuide('暫停出招表', inMatch);
  await screenshot('pause-guide');
  // 對戰中：教學彈窗「加入主畫面」常駐分頁仍可重看，標題提示不出現
  await page.locator('.ui-modal-backdrop:not(.is-hidden) [data-guide-tab="install"]').click();
  const guideInBattle = await page.locator(GUIDE_ROOT).first().waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false);
  check('暫停內教學「加入主畫面」常駐分頁可重看，且對戰中標題提示不顯示', guideInBattle && !(await page.locator(BANNER).first().isVisible()) && (await snap()).screen === 'battle');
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

/**
 * 情境 8（L1–L8）：桌機 1366×768 × 2 雙頁本地 WebRTC 區網對連完整驗收。
 * 涵蓋：大廳四面板與錯碼恢復、雙頁同步選角與 12 職業鏡像異色、房主選場地唯讀同步、
 * 單人鍵盤與加入方虛擬手把實戰、輸入可見延遲、同步暫停探針、BO3 Lockstep 零 desync、
 * 結算雙端投票再戰／重新選角、3 次離房循環＋對端關頁斷線與 GPU／RTCPeerConnection 零洩漏。
 */
async function scenarioLanDualPage(browser, context, lanBaseline) {
  log('情境 8（L1–L8）：桌機 1366×768 × 2 雙頁本地 WebRTC 區網對連');
  const host = peerFromPage(page, {
    label: '桌機房主 P1',
    ctx: context,
    cdp,
    issues,
    proxyStats: EMULATE_PROXY ? proxyStats : null,
    isMobile: false,
    hasTouch: false,
    origin: ORIGIN,
  });
  const guest = await createPeer(browser, {
    label: '桌機加入方 P2',
    origin: ORIGIN,
    viewport: VIEWPORT,
    dpr: 1,
    isMobile: false,
    hasTouch: false,
    applyCsp: APPLY_CSP,
    emulateProxy: EMULATE_PROXY,
    proxyMaxInflight: PROXY_MAX_INFLIGHT,
    latencyMs: PROXY_ASSET_LATENCY_MS,
  });

  try {
    // L1：雙頁進大廳、稽核大廳與連線（含錯碼恢復、QR SVG、N1–N5）
    await guest.page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
    await guest.waitFor((s) => s.screen === 'title', 'guest title', 30000);
    await auditLanLobby(host, check, { label: '桌機房主大廳', mobile: false });
    const conn = await lanConnect(host, guest, { check, label: '桌機雙頁 L1', testWrongRole: true });
    await screenshot('08-lan-select-open');

    // L2 & L3：雙端同步選角（solo 鍵、試演招式、12 職業鏡像異色）→ 房主選場地（加入方唯讀）→ 同步開戰
    await checkRosterDock('選角列（LAN PvP）');
    const sel = await lanSelect(host, guest, check, {
      hostFighter: 'boxer',
      guestFighter: 'barista',
      stageId: 'coffee_roastery',
      mirrorIds: QUICK ? FIGHTER_IDS.slice(0, 4) : FIGHTER_IDS,
      label: '桌機雙頁 L2/L3',
      testKeyboardAndPreview: true,
      testStageReadonly: true,
      onMirrorShot: () => screenshot('08-pvp-mirror'),
      onSelectShot: () => screenshot('08-pvp-select'),
    });
    perf.mirrorAlt = sel.mirrorResults;

    // L4：雙頁各自 solo 鍵操作、遠端輸入可見延遲、加入方虛擬手把（pad 0 → slot 1）
    const [hHudTags, gHudTags] = await Promise.all([
      host.page.evaluate(() => ({
        tags: [...document.querySelectorAll('.hud-controller-tag')].map((n) => n.textContent?.trim() ?? ''),
        badge: document.querySelector('[data-lan-badge]')?.textContent?.trim() ?? '',
      })),
      guest.page.evaluate(() => ({
        tags: [...document.querySelectorAll('.hud-controller-tag')].map((n) => n.textContent?.trim() ?? ''),
        badge: document.querySelector('[data-lan-badge]')?.textContent?.trim() ?? '',
      })),
    ]);
    check(
      'L4 HUD 身分與區網徽章：房主標「你 (P1)／對手 (P2)」，加入方標「對手 (P1)／你 (P2)」，雙端顯示 [data-lan-badge]',
      /你\s*\(P1\)/.test(hHudTags.tags[0] ?? '') &&
        /對手\s*\(P2\)/.test(hHudTags.tags[1] ?? '') &&
        /對手\s*\(P1\)/.test(gHudTags.tags[0] ?? '') &&
        /你\s*\(P2\)/.test(gHudTags.tags[1] ?? '') &&
        /區網/.test(hHudTags.badge) &&
        /區網/.test(gHudTags.badge),
      { host: hHudTags, guest: gHudTags },
    );

    // 房主按 D 移動並量測遠端輸入可見延遲（從 keydown 到加入方快照 P1 位移 > 0.05 m）
    const p1StartH = (await host.snap()).fighterDetail[0];
    const p1StartG = (await guest.snap()).fighterDetail[0];
    const tKey = Date.now();
    await host.page.keyboard.down('KeyD');
    let inputLatencyMs = null;
    const latDeadline = Date.now() + 3000;
    while (Date.now() < latDeadline) {
      const curG = (await guest.snap()).fighterDetail[0];
      if (Math.hypot(curG.x - p1StartG.x, curG.z - p1StartG.z) > 0.05) {
        inputLatencyMs = Date.now() - tKey;
        break;
      }
      await sleep(16);
    }
    const remainHold = Math.max(0, 650 - (Date.now() - tKey));
    if (remainHold > 0) await sleep(remainHold);
    await host.page.keyboard.up('KeyD');
    await sleep(120);
    const p1EndH = (await host.snap()).fighterDetail[0];
    const p1EndG = (await guest.snap()).fighterDetail[0];
    const d1H = Math.hypot(p1EndH.x - p1StartH.x, p1EndH.z - p1StartH.z);
    const d1G = Math.hypot(p1EndG.x - p1StartG.x, p1EndG.z - p1StartG.z);
    check(
      'L4 房主 solo 移動（D）：雙端皆觀測到 P1 位移 > 0.4 m 且遠端輸入可見延遲 ≤ 400 ms',
      d1H > 0.4 && d1G > 0.4 && inputLatencyMs !== null && inputLatencyMs <= 400,
      { d1H: +d1H.toFixed(2), d1G: +d1G.toFixed(2), inputLatencyMs },
    );

    // 加入方 solo 移動（A）
    const p2StartH = (await host.snap()).fighterDetail[1];
    const p2StartG = (await guest.snap()).fighterDetail[1];
    await guest.page.keyboard.down('KeyA');
    await sleep(650);
    await guest.page.keyboard.up('KeyA');
    await sleep(120);
    const p2EndH = (await host.snap()).fighterDetail[1];
    const p2EndG = (await guest.snap()).fighterDetail[1];
    const d2H = Math.hypot(p2EndH.x - p2StartH.x, p2EndH.z - p2StartH.z);
    const d2G = Math.hypot(p2EndG.x - p2StartG.x, p2EndG.z - p2StartG.z);
    check(
      'L4 加入方 solo 移動（A）：雙端皆觀測到 P2 位移 > 0.4 m',
      d2H > 0.4 && d2G > 0.4,
      { d2H: +d2H.toFixed(2), d2G: +d2G.toFixed(2) },
    );

    // 雙端 solo 出招（J 輕攻、U 技能一）且雙方皆觀測到動作
    const verifyDualAction = async (actorPeer, slot, keyCode, pattern) => {
      let seenLocal = false;
      let seenRemote = false;
      const otherPeer = actorPeer === host ? guest : host;
      for (let attempt = 0; attempt < 5 && !(seenLocal && seenRemote); attempt += 1) {
        await actorPeer.page.keyboard.down(keyCode);
        await sleep(60);
        await actorPeer.page.keyboard.up(keyCode);
        for (let k = 0; k < 8; k += 1) {
          const [a, b] = await Promise.all([actorPeer.snap(), otherPeer.snap()]);
          if (pattern.test(a.fighterDetail[slot].action)) seenLocal = true;
          if (pattern.test(b.fighterDetail[slot].action)) seenRemote = true;
          if (seenLocal && seenRemote) break;
          await sleep(40);
        }
        await sleep(250);
      }
      return { seenLocal, seenRemote };
    };
    const hLight = await verifyDualAction(host, 0, 'KeyJ', /^light/);
    const hSkill1 = await verifyDualAction(host, 0, 'KeyU', /^skill_1$/);
    const gLight = await verifyDualAction(guest, 1, 'KeyJ', /^light/);
    const gSkill1 = await verifyDualAction(guest, 1, 'KeyU', /^skill_1$/);
    check(
      'L4 雙端 solo 出招同步：房主／加入方各自按 J（輕攻）與 U（技能一）雙頁皆見對應動作',
      hLight.seenLocal && hLight.seenRemote && hSkill1.seenLocal && hSkill1.seenRemote && gLight.seenLocal && gLight.seenRemote && gSkill1.seenLocal && gSkill1.seenRemote,
      { hLight, hSkill1, gLight, gSkill1 },
    );

    // 加入方虛擬手把（pad 0 → slot 1）操控 P2
    await guest.page.evaluate(() => window.__e2ePads.connect(0));
    await sleep(450);
    const gPill = await guest.page.locator('.hud-input-pill').innerText().catch(() => '');
    let padMovedG = 0;
    let padMovedH = 0;
    for (const [axis, val] of [[0, -1], [0, 1], [1, -1]]) {
      const bG = (await guest.snap()).fighterDetail[1];
      const bH = (await host.snap()).fighterDetail[1];
      await guest.page.evaluate(([a, v]) => window.__e2ePads.axis(0, a, v), [axis, val]);
      await sleep(850);
      await guest.page.evaluate((a) => window.__e2ePads.axis(0, a, 0), axis);
      await sleep(100);
      const aG = (await guest.snap()).fighterDetail[1];
      const aH = (await host.snap()).fighterDetail[1];
      padMovedG = Math.max(padMovedG, Math.hypot(aG.x - bG.x, aG.z - bG.z));
      padMovedH = Math.max(padMovedH, Math.hypot(aH.x - bH.x, aH.z - bH.z));
      if (padMovedG > 0.5 && padMovedH > 0.5) break;
    }
    let padAttack = false;
    for (let i = 0; i < 5 && !padAttack; i += 1) {
      await guest.page.evaluate(() => window.__e2ePads.button(0, 2, true));
      await sleep(70);
      await guest.page.evaluate(() => window.__e2ePads.button(0, 2, false));
      for (let j = 0; j < 5; j += 1) {
        if (/^light/.test((await guest.snap()).fighterDetail[1].action)) padAttack = true;
        await sleep(40);
      }
    }
    await guest.page.evaluate(() => window.__e2ePads.disconnect(0));
    check(
      'L4 加入方虛擬手把（pad 0 → slot 1）：HUD 顯示手把、左搖桿雙端移動 P2 > 0.5 m、X 鍵觸發輕攻',
      /手把/.test(gPill) && padMovedG > 0.5 && padMovedH > 0.5 && padAttack,
      { pill: gPill.slice(0, 60), padMovedG: +padMovedG.toFixed(2), padMovedH: +padMovedH.toFixed(2), padAttack },
    );
    await screenshot('09-pvp-battle');

    // L6：房主 Esc 暫停 → 同步探針一致、加入方恢復鈕停用 → 房主恢復
    await lanPauseResume(host, guest, check, { pauser: 'host', label: '桌機雙頁 L6 暫停' });

    // L5：Lockstep 實戰（完整模式打完 BO3 驗結算同步；--quick 跑 8 秒同步驗證）
    let fightStats;
    let resultSync = null;
    if (!QUICK) {
      log('L5：桌機雙頁 BO3 Lockstep 實戰');
      fightStats = await lanFight(host, guest, check, {
        durationMs: 6 * 60 * 1000,
        hostBot: createLanKeyboardBot(host, 0, 21),
        guestBot: createLanKeyboardBot(guest, 1, 37),
        stopWhen: (h, g) => h.screen === 'result' || g.screen === 'result' || h.phase === 'match_end' || g.phase === 'match_end',
      });
      // 等雙端播完 match_end 進入結算，同時紀錄 KO 慢動作
      let minTs = fightStats.minTimeScale;
      const endDeadline = Date.now() + 25000;
      let [hRes, gRes] = await Promise.all([host.snap(), guest.snap()]);
      while (Date.now() < endDeadline && (hRes.screen !== 'result' || gRes.screen !== 'result')) {
        if (hRes.timeScale !== null) minTs = Math.min(minTs, hRes.timeScale);
        if (gRes.timeScale !== null) minTs = Math.min(minTs, gRes.timeScale);
        await sleep(80);
        [hRes, gRes] = await Promise.all([host.snap(), guest.snap()]);
      }
      const hWinner = (hRes.roundWins?.[0] ?? 0) > (hRes.roundWins?.[1] ?? 0) ? 0 : (hRes.roundWins?.[1] ?? 0) > (hRes.roundWins?.[0] ?? 0) ? 1 : null;
      const gWinner = (gRes.roundWins?.[0] ?? 0) > (gRes.roundWins?.[1] ?? 0) ? 0 : (gRes.roundWins?.[1] ?? 0) > (gRes.roundWins?.[0] ?? 0) ? 1 : null;
      const delayBound = (hRes.lan?.inputDelayFrames ?? gRes.lan?.inputDelayFrames ?? 3) + 2;
      const tickDiff =
        typeof hRes.tick === 'number' && typeof gRes.tick === 'number' ? Math.abs(hRes.tick - gRes.tick) : Infinity;
      resultSync = {
        roundWins: hRes.roundWins,
        hp: hRes.hp,
        winner: hWinner,
        hostTick: hRes.tick,
        guestTick: gRes.tick,
        tickDiff,
        delayBound,
        hostDesynced: Boolean(hRes.lan?.desynced),
        guestDesynced: Boolean(gRes.lan?.desynced),
      };
      const exactResult =
        hRes.screen === 'result' &&
        gRes.screen === 'result' &&
        !hRes.lan?.desynced &&
        !gRes.lan?.desynced &&
        JSON.stringify(hRes.roundWins) === JSON.stringify(gRes.roundWins) &&
        JSON.stringify(hRes.hp) === JSON.stringify(gRes.hp) &&
        hWinner !== null &&
        hWinner === gWinner &&
        tickDiff <= delayBound;
      check(
        'L5 BO3 Lockstep：全程零 desync、lastSyncedTick 單調遞增（無回退）、tick 速率 ≥ 50/s、waitingRemote < 10%',
        fightStats.desyncCount === 0 &&
          fightStats.syncedTickRange.monotonic &&
          (fightStats.tickRate ?? 0) >= 50 &&
          fightStats.waitingRatio < 0.1,
        {
          desyncCount: fightStats.desyncCount,
          syncedTickRange: fightStats.syncedTickRange,
          tickRate: fightStats.tickRate,
          waitingRatio: fightStats.waitingRatio,
          rtt: fightStats.rtt,
          syncSamples: fightStats.syncSamples,
        },
      );
      check(
        `L5 BO3 結算雙端一致（roundWins、hp、勝者逐位相等，tick 差 ≤ D+2=${delayBound}；≥ 2 回合；KO 慢動作）`,
        exactResult && fightStats.rounds.length >= 2 && Math.max(...(hRes.roundWins ?? [0, 0])) >= 2 && minTs < 1,
        {
          host: { screen: hRes.screen, roundWins: hRes.roundWins, hp: hRes.hp, winner: hWinner, tick: hRes.tick },
          guest: { screen: gRes.screen, roundWins: gRes.roundWins, hp: gRes.hp, winner: gWinner, tick: gRes.tick },
          tickDiff,
          delayBound,
          rounds: fightStats.rounds,
          minTimeScale: minTs,
        },
      );
      await screenshot('result-LAN_PvP');

      // L7：結算投票（先單方再戰不推進 → 雙方同意重開第 1 回合 → 速戰進結算 → 房主點「重新選角」雙頁同回選角）
      await lanResultVote(host, guest, check, { vote: 'rematch', label: '桌機雙頁 L7 房主再戰' });
      await Promise.all([
        host.waitFor((s) => s.phase === 'fighting', 'host rematch fighting', 20000),
        guest.waitFor((s) => s.phase === 'fighting', 'guest rematch fighting', 20000),
      ]);
      const rematchQuick = await lanFight(host, guest, check, {
        durationMs: 3 * 60 * 1000,
        hostBot: createLanKeyboardBot(host, 0, 99, { aggressive: true }),
        guestBot: null,
        stopWhen: (h, g) => h.screen === 'result' && g.screen === 'result',
      });
      check(
        'L7 再戰對局全程零 desync、lastSyncedTick 單調遞增並進入結算',
        rematchQuick.desyncCount === 0 &&
          rematchQuick.syncedTickRange.monotonic &&
          rematchQuick.hostSnap.screen === 'result' &&
          rematchQuick.guestSnap.screen === 'result',
        {
          desyncCount: rematchQuick.desyncCount,
          syncedTickRange: rematchQuick.syncedTickRange,
          hostScreen: rematchQuick.hostSnap.screen,
          guestScreen: rematchQuick.guestSnap.screen,
        },
      );
      await lanResultVote(host, guest, check, { vote: 'character_select', label: '桌機雙頁 L7 重新選角' });
    } else {
      fightStats = await lanFight(host, guest, check, {
        durationMs: 8000,
        hostBot: createLanKeyboardBot(host, 0, 21),
        guestBot: createLanKeyboardBot(guest, 1, 37),
      });
      check(
        'L5（quick）8 秒 Lockstep：零 desync、lastSyncedTick 單調遞增（無回退）、tick 速率 ≥ 50/s、waitingRemote < 10%',
        fightStats.desyncCount === 0 &&
          fightStats.syncedTickRange.monotonic &&
          (fightStats.tickRate ?? 0) >= 50 &&
          fightStats.waitingRatio < 0.1,
        {
          desyncCount: fightStats.desyncCount,
          syncedTickRange: fightStats.syncedTickRange,
          tickRate: fightStats.tickRate,
          waitingRatio: fightStats.waitingRatio,
          rtt: fightStats.rtt,
        },
      );
    }

    // L8：斷線與資源釋放（完整模式先跑 3 次連線→開戰 3 s→加入方離開循環，再執行最終關頁斷線）
    const leakCycles = [];
    if (!QUICK) {
      for (let cycle = 1; cycle <= 3; cycle += 1) {
        log(`L8 重連／離房循環 #${cycle}/3`);
        if (cycle > 1) {
          await lanConnect(host, guest, { check, label: `L8 循環 #${cycle}`, testWrongRole: false });
        }
        await lanSelect(host, guest, check, {
          hostFighter: 'boxer',
          guestFighter: 'barista',
          stageId: 'coffee_roastery',
          label: `L8 循環 #${cycle}`,
        });
        await sleep(3000);
        const disc = await auditLanDisconnect(host, guest, check, { label: `L8 循環 #${cycle} 離房`, mode: 'leave' });
        await host.tap('[data-lan-action="reset"]');
        await host.waitFor((s) => s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'choose', `L8 cycle ${cycle} reset`, 5000);
        await sleep(400);
        const hs = await host.snap();
        const gl = await glLive();
        const pc = await host.page.evaluate(() => window.__e2eLan?.snapshot?.() ?? null);
        leakCycles.push({
          cycle,
          elapsedMs: disc.elapsedMs,
          geometries: hs.render.geometries,
          textures: hs.render.textures,
          gl,
          pc: pc && { created: pc.created, closed: pc.closed },
        });
      }
      const firstC = leakCycles[0];
      const lastC = leakCycles[leakCycles.length - 1];
      check(
        'L8 3 次離房循環：GPU（GL textures／buffers、three geometries）與 RTCPeerConnection 皆零成長',
        lastC.gl.textures <= firstC.gl.textures &&
          lastC.gl.buffers <= firstC.gl.buffers &&
          lastC.geometries <= firstC.geometries &&
          lastC.pc.created === lastC.pc.closed,
        { first: firstC, last: lastC },
      );

      // 最後一輪開戰，供直接關閉加入方分頁驗證
      await lanConnect(host, guest, { check, label: 'L8 關頁測試前連線', testWrongRole: false });
      await lanSelect(host, guest, check, {
        hostFighter: 'boxer',
        guestFighter: 'barista',
        stageId: 'coffee_roastery',
        label: 'L8 關頁測試前開戰',
      });
      await sleep(2000);
    }

    // 最後一輪直接 guest.page.close() → 房主 ≤ 10 s 內進入 failed 面板
    const closeDisc = await auditLanDisconnect(host, guest, check, { label: 'L8 關閉加入方分頁', mode: 'close' });
    await finalizePeer(guest, check, { label: '桌機加入方 P2', checkN9: false, checkProxy: EMULATE_PROXY });
    await guest.close();

    const finalGuest = await createPeer(browser, {
      label: '桌機 L8 房主離場探針', origin: ORIGIN, applyCsp: APPLY_CSP, emulateProxy: EMULATE_PROXY,
      proxyMaxInflight: PROXY_MAX_INFLIGHT, latencyMs: PROXY_ASSET_LATENCY_MS,
    });
    try {
      await finalGuest.page.goto(`${ORIGIN}/`, { waitUntil: 'domcontentloaded' });
      await finalGuest.waitFor((s) => s.screen === 'title', 'L8 加入方標題');
      await lanConnect(host, finalGuest, { check, label: 'L8 房主離場', enterSelect: false, testWrongRole: false });
      await auditLanDisconnect(finalGuest, host, check, { label: 'L8 房主離場', mode: 'host_leave', phase: 'lobby' });
      await finalizePeer(finalGuest, check);
    } finally {
      await finalGuest.close();
    }

    // 房主點「返回大廳」→「← 返回模式」→「← 返回標題」，確認資源回歸基準與 N9
    await host.tap('[data-lan-action="back"]');
    await waitScreen('mode_select');
    await page.getByRole('button', { name: '← 返回標題', exact: true }).click();
    await waitScreen('title');
    await sleep(800);

    const endSnap = await snap();
    const endGl = await glLive();
    const endPc = await page.evaluate(() => window.__e2eLan?.snapshot?.() ?? null);
    check(
      'L8 返回標題後資源釋放：three geometries／textures ≤ 5、GL live 回歸 LAN 前基準、N9 零殘留連線',
      endSnap.render.geometries <= 5 &&
        endSnap.render.textures <= 5 &&
        endGl.textures <= lanBaseline.gl.textures &&
        endGl.buffers <= lanBaseline.gl.buffers &&
        Boolean(endPc && endPc.created === endPc.closed),
      { render: endSnap.render, endGl, baselineGl: lanBaseline.gl, pc: endPc && { created: endPc.created, closed: endPc.closed } },
    );

    perf.lan = {
      handshakeMs: conn.handshakeMs,
      offerLen: conn.offerLen,
      answerLen: conn.answerLen,
      rtt: {
        p50: fightStats.rtt.p50 ?? conn.rttMs,
        max: fightStats.rtt.max ?? conn.rttMs,
      },
      inputLatencyMs,
      tickRate: fightStats.tickRate,
      waitingRatio: fightStats.waitingRatio,
      syncSamples: fightStats.syncSamples,
      syncedTickRange: fightStats.syncedTickRange,
      resultSync,
      candidates: host._lanNetStats,
      leak: {
        baselineGl: lanBaseline.gl,
        cycles: leakCycles,
        afterTitleGl: endGl,
        afterTitleRender: { geometries: endSnap.render.geometries, textures: endSnap.render.textures },
        pc: endPc && { created: endPc.created, closed: endPc.closed },
        closeDisconnect: closeDisc,
      },
    };
    log(`perf.lan: ${JSON.stringify(perf.lan)}`);
  } finally {
    await guest.close().catch(() => {});
  }
}

async function scenarioLeakLoop(stageCycle) {
  log(`情境：重複開戰 GPU 記憶體洩漏檢查（${stageCycle.length / 2} 場地 × 2 輪，新舊職業交錯）`);
  const samples = [];
  for (let i = 0; i < stageCycle.length; i += 1) {
    const stageId = stageCycle[i];
    const [p1, p2] = STAGE_PAIRS[stageId];
    await switchStage(p1, p2, stageId);
    await sleep(1500);
    const s = await snap();
    samples.push({ stageId, fighters: [p1, p2], geometries: s.render.geometries, textures: s.render.textures, programs: s.render.programs, gl: await glLive(), heapMB: await heapMB() });
  }
  log(`洩漏迴圈樣本：${JSON.stringify(samples)}`);
  // 同一場地＋同陣容第 1 輪與第 2 輪進場比較（存活 GL 物件與 three geometries 不應成長）
  const first = samples.slice(0, samples.length / 2);
  const second = samples.slice(samples.length / 2);
  let worst = { textures: 0, buffers: 0, geometries: 0 };
  const perStage = {};
  first.forEach((a, i) => {
    const b = second[i];
    const g = { textures: b.gl.textures - a.gl.textures, buffers: b.gl.buffers - a.gl.buffers, geometries: b.geometries - a.geometries };
    perStage[a.stageId] = g;
    worst = {
      textures: Math.max(worst.textures, g.textures),
      buffers: Math.max(worst.buffers, g.buffers),
      geometries: Math.max(worst.geometries, g.geometries),
    };
  });
  perf.leakLoop = { samples, perStage, worstGrowthSecondPass: worst };
  check(
    `重複開戰 ${first.length} 張場地 × 2 輪（新舊職業／場地）：GL texture／buffer 與 three geometries 成長皆 0`,
    worst.textures <= 0 && worst.buffers <= 0 && worst.geometries <= 0,
    { worst, perStage },
  );
}

/** 逐一載入 12 張場地：3D 場景實際算繪、量測幀率（60 FPS 目標）與 draw calls。 */
async function scenarioAllStages(bots, durationMs) {
  log(`情境：逐一載入 ${STAGE_IDS.length} 張場地（新舊職業交錯）並量測效能`);
  for (const stageId of STAGE_IDS) {
    const [p1, p2] = STAGE_PAIRS[stageId];
    const s0 = await switchStage(p1, p2, stageId);
    check(`場地「${STAGES[stageId]}」開戰陣容 ${FIGHTERS[p1]} vs ${FIGHTERS[p2]}`, s0.fighters[0] === p1 && s0.fighters[1] === p2, s0.fighters);
    await sleep(1500);
    await screenshot(`07-battle-${stageId}`);
    const s = await measurePerf(stageId, bots(), durationMs, { fighters: [p1, p2] });
    const p = perf[stageId];
    check(
      `場地「${STAGES[stageId]}」3D 場景算繪且 ≈60 FPS（avg ≥ ${FPS_TARGET.avgFps}、p95 ≤ ${FPS_TARGET.p95Ms} ms）`,
      s.screen === 'battle' && s.stageId === stageId && p.drawCallsAvg > 20 && p.trianglesAvg > 20000 && p.avgFps >= FPS_TARGET.avgFps && p.p95Ms <= FPS_TARGET.p95Ms,
      `${p.avgFps} FPS，p95 ${p.p95Ms} ms，calls ${p.drawCallsAvg}/${p.drawCallsMax}，tris ${p.trianglesAvg}/${p.trianglesMax}，載入 ${p.loadMs} ms`,
    );
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

async function scenarioMeasuredRoom(companionBrowser, companionRenderer) {
  const measurement = await launchBrowser();
  perf.room = {
    pairing: [], perf: {}, disconnects: [], standings: [], leaks: [],
    measurement: { isolated: true, renderer: measurement.renderer, companionRenderer, rawIp: LAN_RAW_IP },
  };
  try {
    log(`B2 房主獨立瀏覽器：${measurement.renderer}；陪測頁：${companionRenderer}`);
    await runDesktopRoom(companionBrowser, `${ORIGIN}/`, check, {
      measurementBrowser: measurement.browser, report: perf.room, quick: QUICK,
      options: { applyCsp: APPLY_CSP, emulateProxy: EMULATE_PROXY, latencyMs: PROXY_ASSET_LATENCY_MS },
      onProgress: log,
    });
  } finally {
    await measurement.browser.close();
  }
}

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
    if (ROOM_ONLY) {
      await scenarioMeasuredRoom(browser, renderer);
      return;
    }
    const context = await browser.newContext({ viewport: VIEWPORT, deviceScaleFactor: 1 });
    await context.addInitScript(pageInstrumentation);
    await context.addInitScript(e2eGuardsInit, { logCsp: false });
    await context.addInitScript(lanGuardsInit);
    context.on('serviceworker', (w) => issues.serviceWorkers.push(w.url()));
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
          // R1：與真實預覽代理一致，所有同源 text/html 回應（導覽、App 讀 CSP 的 HEAD／fetch）都帶 PREVIEW_CSP
          if (APPLY_CSP && isHtmlResponse(request, headers)) headers['content-security-policy'] = PREVIEW_CSP;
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
    page.on('worker', (w) => issues.workers.push(w.url()));
    page.on('requestfailed', (r) => issues.requestFailed.push(`${r.url()} ${r.failure()?.errorText ?? ''}`));
    page.on('response', (r) => {
      if (r.status() >= 400) issues.badStatus.push(`${r.status()} ${r.url()}`);
      if (r.status() === 429) issues.status429.push(`429 ${r.url()}`);
    });
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (url.protocol === 'data:' || url.protocol === 'blob:') return;
      if (/\.wasm(\?|$)/i.test(url.pathname)) issues.wasmRequests.push(r.url());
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

    // 0c. 加入主畫面：public/assets 僅 characters/stages、dist 零 Worker、manifest 與全部引用圖示 HTTP 200
    webApp = await auditWebAppFiles({ root: ROOT, origin: ORIGIN, check });
    // 0d. GitHub Pages 情境（無 CSP）：manifest 由 App 連結且 Chromium 解析零錯誤
    await scenarioPagesManifest(browser);

    // 1. 標題／模式
    await scenarioTitleAndGuides();
    const loadedThreeChunk = threeChunk ? [...requestedPaths].some((p) => p.endsWith(`/assets/${threeChunk}`)) : false;
    const loadedAppChunk = appChunk ? [...requestedPaths].some((p) => p.endsWith(`/assets/${appChunk}`)) : false;
    check('頁面實際載入獨立 three chunk 與應用主 chunk', loadedThreeChunk && loadedAppChunk, {
      loadedThreeChunk,
      loadedAppChunk,
    });

    // 2. PvE 基礎（新職業）：鎮暴警員 vs 汽修技師（基礎 AI）@ 深夜捷運月台，完整 BO3
    await scenarioCharacterSelectPve('basic', 'police', 'mechanic', true);
    await scenarioStageSelect('subway_station', true);
    await checkHud();
    await checkDesktopNoTouch();
    await screenshot('06-battle-subway_station');
    const soloBot = () => [{ bot: createBot('solo', 11), slot: 0 }];
    if (!QUICK) await playBo3(soloBot(), 'PvE基礎', 1);
    else await fight(soloBot(), { durationMs: 5000 });

    // 3. 再戰：回到第 1 回合 0–0；暫停選單與 12 職業出招表
    if (!QUICK) {
      await clickButton('再戰一場');
    } else {
      await pauseAnd('再戰一場');
    }
    const re = await waitFor((s) => s.screen === 'battle' && s.round === 1 && s.roundWins?.[0] === 0 && s.roundWins?.[1] === 0, 'rematch', 15000);
    check('再戰一場：回到第 1 回合、勝場 0–0', !!re);
    await sleep(2000);
    await scenarioPauseMenu();

    // 4. 逐一載入全部 12 張場地（3D 場景、60 FPS、draw calls）
    await scenarioAllStages(soloBot, QUICK ? 4000 : 10000);

    // 5. CPU 4× 降速（模擬一般筆電 CPU）下的幀率（最後一張：現代化學實驗室）
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const cpuKey = `${STAGE_IDS.at(-1)}_cpu4x`;
    await measurePerf(cpuKey, soloBot(), QUICK ? 5000 : 10000, { cpuThrottle: 4 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    check(`CPU 4× 降速（${STAGES[STAGE_IDS.at(-1)]}）≈60 FPS（avg ≥ ${FPS_TARGET.avgFps}）`, perf[cpuKey].avgFps >= FPS_TARGET.avgFps, `${perf[cpuKey].avgFps} FPS，p95 ${perf[cpuKey].p95Ms} ms`);

    // 6. 重複開戰洩漏檢查（12 場地 × 2 輪；快速模式 4 場地 × 2 輪）
    const leakStages = QUICK ? ['kitchen', 'subway_station', 'boxing_gym', 'chemistry_lab'] : STAGE_IDS;
    await scenarioLeakLoop([...leakStages, ...leakStages]);

    // 7. 重新選角 → PvE 進階（新職業）：高壓電工 vs 城市外送員（進階 AI）@ 熱鬧夜市巷口
    await pauseAnd('重新選角');
    await waitScreen('character_select');
    await page.getByRole('button', { name: '← 返回模式', exact: true }).click();
    await waitScreen('mode_select');
    const titleHeap = await heapMB();
    await scenarioCharacterSelectPve('advanced', 'electrician', 'courier', false);
    await scenarioStageSelect('night_market', false);
    if (!QUICK) await playBo3(soloBot(), 'PvE進階', 1);
    else {
      const ai = createAiTracker();
      await fight(soloBot(), { durationMs: 15000, sample: (x) => ai.sample(x, 1) });
      aiStats['PvE進階'] = ai.result();
    }

    // 8. 區網雙頁 WebRTC PvP（L1–L8）：1366×768 × 2（含 12 職業鏡像異色、BO3 Lockstep、暫停、投票與斷線零洩漏）
    if (!QUICK) await clickButton('返回標題');
    else await pauseAnd('返回標題');
    await waitScreen('title');
    await sleep(800);
    const lanBaseline = { gl: await glLive(), render: (await snap()).render };
    await scenarioLanDualPage(browser, context, lanBaseline);

    await scenarioMeasuredRoom(browser, renderer);

    // 9. 回標題後最終資源快照
    const endTitle = await snap();
    perf.titleAfterAll = { geometries: endTitle.render.geometries, textures: endTitle.render.textures, gl: await glLive(), heapMB: await heapMB(), heapAtModeSelectBeforeAdvanced: titleHeap };
    log(`回標題資源：${JSON.stringify(perf.titleAfterAll)}`);
    check('回標題後 three.js geometries／textures 已釋放（≤ 5）', endTitle.render.geometries <= 5 && endTitle.render.textures <= 5, perf.titleAfterAll);
  } catch (error) {
    fatal = String(error?.stack ?? error);
    console.error(fatal);
    await screenshot('zz-failure').catch(() => {});
  } finally {
    if (!ROOM_ONLY) {
      // 全程錯誤統計
      const glInvalidOps = [...issues.consoleErrors, ...issues.consoleWarnings].filter((m) => /INVALID_OPERATION/i.test(m));
      const cspErrors = [...issues.consoleErrors, ...issues.consoleWarnings].filter((m) => /\[CSP\]|Content Security Policy/i.test(m));
      check('全程零 Console error', issues.consoleErrors.length === 0, issues.consoleErrors.slice(0, 5).join(' | '));
      check(`全程零 CSP 違規（${APPLY_CSP ? '所有同源 HTML／HEAD 回應套用預覽 CSP' : '未套用 CSP'}）`, cspErrors.length === 0, cspErrors.slice(0, 5).join(' | '));
      const workerState = page ? await workerSnapshot(page).catch((e) => ({ error: String(e) })) : null;
      check(
        '全程零 Worker／Service Worker（Playwright worker／serviceworker 事件、建構攔截、getRegistrations）',
        issues.workers.length === 0 && issues.serviceWorkers.length === 0 && workerState?.guards && workerState.guards.worker === 0 && workerState.guards.sharedWorker === 0 && workerState.guards.serviceWorkerRegister === 0 && (workerState.registrations === 0 || workerState.registrations === null) && !workerState.controller,
        { workers: issues.workers, serviceWorkers: issues.serviceWorkers, ...workerState },
      );
      check('全程零 WebGL INVALID_OPERATION 錯誤或警告', glInvalidOps.length === 0, glInvalidOps.slice(0, 5).join(' | '));
      check('全程零未捕獲例外（pageerror）', issues.pageErrors.length === 0, issues.pageErrors.slice(0, 3).join(' | '));
      check('全程零 404／HTTP ≥ 400', issues.badStatus.length === 0, issues.badStatus.slice(0, 5).join(' | '));
      check('全程零失敗請求', issues.requestFailed.length === 0, issues.requestFailed.slice(0, 5).join(' | '));
      check('全程零外部網路請求（僅同源）', issues.external.length === 0, issues.external.slice(0, 5).join(' | '));
      let lanGuardError = null;
      const lanGuardState = page
        ? await page.evaluate(() => window.__e2eLan?.snapshot?.() ?? null).catch((e) => {
            lanGuardError = String(e?.message ?? e);
            return null;
          })
        : null;
      check(
        '全程零 WebAssembly 呼叫與 .wasm 請求（N4）',
        Boolean(lanGuardState) && lanGuardState.wasmCount === 0 && issues.wasmRequests.length === 0 && !issues.consoleErrors.some((m) => /\[E2E-WASM\]/.test(m)),
        lanGuardState
          ? { wasmCount: lanGuardState.wasmCount, wasmRequests: issues.wasmRequests }
          : { error: lanGuardError ?? 'missing __e2eLan snapshot', wasmRequests: issues.wasmRequests },
      );
      check(
        '全程 RTCPeerConnection 皆 iceServers: [] 且零殘留（N1／N9）',
        Boolean(lanGuardState) &&
          lanGuardState.iceServerViolations.length === 0 &&
          lanGuardState.configs.every((c) => c.iceServersLen === 0 && !c.hasStunTurn) &&
          lanGuardState.created === lanGuardState.closed,
        lanGuardState
          ? { created: lanGuardState.created, closed: lanGuardState.closed, violations: lanGuardState.iceServerViolations }
          : { error: lanGuardError ?? 'missing __e2eLan snapshot' },
      );
      if (EMULATE_PROXY) {
        check(`同時進行中的請求不超過預覽代理上限（< ${PROXY_MAX_INFLIGHT}），零 429`, proxyStats.rejected429 === 0, proxyStats);
      }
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
