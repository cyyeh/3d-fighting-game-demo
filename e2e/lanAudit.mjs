#!/usr/bin/env node
/**
 * 區網雙人對戰（LAN PvP）雙頁 WebRTC 端對端共用稽核模組（兼線上實測 CLI）。
 *
 * 匯出介面（見 docs/lan-e2e-plan.md §1）：
 *   PREVIEW_CSP（全專案 E2E 唯一定義，acceptance.mjs 與 mobile.mjs 共用）
 *   LAN_CHROMIUM_ARGS / LAN_RAW_IP_ARG / lanGuardsInit / scanFallbackInit
 *   createPeer / peerFromPage / createLanKeyboardBot
 *   auditLanLobby / auditScanFallback / lanConnect / lanSelect / lanFight
 *   lanSyncProbe / lanPauseResume / lanResultVote / auditLanDisconnect
 *   auditLanNetwork / finalizePeer
 *
 * CLI 線上實測模式（對 GitHub Pages 執行，不套用 PREVIEW_CSP、不模擬代理）：
 *   node e2e/lanAudit.mjs --base=https://cyyeh.github.io/3d-fighting-game-demo/
 *   選配參數：--headed | --swiftshader | --lan-raw-ip | --out=e2e/artifacts/live-lan-report.json
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { e2eGuardsInit, isHtmlResponse, workerSnapshot } from './installAudit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 與 Harness Relay 網頁預覽代理相同的 Content-Security-Policy
 * （無 wasm-unsafe-eval、connect-src 僅 self、無 manifest-src、禁止 worker）。
 * 唯一定義處：e2e/acceptance.mjs 與 e2e/mobile.mjs 一律自此匯入。
 */
export const PREVIEW_CSP =
  "sandbox allow-scripts allow-forms allow-same-origin; default-src 'none'; script-src 'self' 'unsafe-inline'; " +
  "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; " +
  "connect-src 'self'; form-action 'self'; base-uri 'self'; worker-src 'none'";

/** 防止 Chromium 節流雙頁中非前景分頁的 rAF／計時器（雙頁 Lockstep 實戰必需）。 */
export const LAN_CHROMIUM_ARGS = [
  '--disable-renderer-backgrounding',
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
];

/** 選配除錯旗標（--lan-raw-ip）：停用 mDNS 隱藏本機 IP，預設不啟用。 */
export const LAN_RAW_IP_ARG = '--disable-features=WebRtcHideLocalIpsWithMdns';

export const SOLO_KEYS = {
  up: 'KeyW',
  down: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  light: 'KeyJ',
  heavy: 'KeyK',
  guard: 'KeyL',
  s1: 'KeyU',
  s2: 'KeyI',
  s3: 'KeyO',
  ult: 'Semicolon',
  jump: 'Space',
  dash: 'ShiftLeft',
};

const FIGHTER_NAMES = {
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

/** 關閉對端分頁時的心跳逾時預期視窗（src/net/peer.ts 預設心跳逾時 6000 ms）。 */
const CLOSE_TIMEOUT_MIN_MS = 4000;
const CLOSE_TIMEOUT_MAX_MS = 10000;

/**
 * 專供 WebKit 跨比例邊界區分「WebRTC 建構／ICE／DataChannel 開通失敗」與一般 UI／選角／同步斷言失敗。
 */
export class LanWebRtcConnectError extends Error {
  constructor(reason, detail = '') {
    super(detail ? `${reason}: ${detail}` : reason);
    this.name = 'LanWebRtcConnectError';
    this.lanConnectReason = reason;
  }
}

// ---------------------------------------------------------------------------
// Init Scripts（須自包含，不可閉包參照外部 Node 變數）
// ---------------------------------------------------------------------------

/**
 * 注入頁面（須在 e2eGuardsInit 之後）：
 * - 包裝 RTCPeerConnection：紀錄建構 config（N1）、created/closed 次數（N9）、
 *   icecandidate 事件與 getStats 候選（N2）、支援一次性的 failNextRtc 測試 failed 面板。
 * - 包裝 WebAssembly.{compile, instantiate, compileStreaming, instantiateStreaming, Module}（N4）。
 * - 結果掛於 window.__e2eLan。
 */
export function lanGuardsInit() {
  if (window.__e2eLan) return;

  const classifyAddr = (addr) => {
    if (!addr) return 'empty';
    if (/\.local$/i.test(addr)) return 'mdns';
    if (addr.includes(':')) return 'ipv6';
    if (/^\d+\.\d+\.\d+\.\d+$/.test(addr)) return 'ipv4';
    return 'other';
  };

  const parseCandidateLine = (line) => {
    const str = String(line ?? '');
    const typMatch = /\btyp\s+(\w+)/i.exec(str);
    const addrMatch = /candidate:\S+\s+\d+\s+(\S+)\s+\d+\s+(\S+)\s+\d+/i.exec(str);
    const protocol = (addrMatch?.[1] ?? '').toLowerCase();
    const addr = addrMatch?.[2] ?? '';
    return {
      type: (typMatch?.[1] ?? 'unknown').toLowerCase(),
      protocol,
      addr,
      addrKind: classifyAddr(addr),
    };
  };

  const state = {
    rtcSupported: typeof window.RTCPeerConnection === 'function',
    created: 0,
    closed: 0,
    configs: [],
    iceServerViolations: [],
    iceEvents: [],
    statsSnapshots: [],
    wasmCount: 0,
    wasmCalls: [],
    failNextRtc: false,
  };

  const livePcs = new Map();

  const OrigPC = window.RTCPeerConnection;
  if (typeof OrigPC === 'function') {
    const WrappedPC = function RTCPeerConnection(config, ...rest) {
      if (state.failNextRtc) {
        state.failNextRtc = false;
        throw new Error('E2E simulated RTCPeerConnection failure');
      }
      const servers = config && Array.isArray(config.iceServers) ? config.iceServers : [];
      let hasStunTurn = false;
      for (const entry of servers) {
        const urls = Array.isArray(entry?.urls)
          ? entry.urls
          : entry?.urls
            ? [entry.urls]
            : entry?.url
              ? [entry.url]
              : [];
        if (urls.some((u) => /^(stuns?|turns?):/i.test(String(u).trim()))) hasStunTurn = true;
      }
      state.created += 1;
      const pcIndex = state.created;
      const cfgRec = { index: pcIndex, iceServersLen: servers.length, hasStunTurn };
      state.configs.push(cfgRec);
      if (servers.length > 0 || hasStunTurn) {
        state.iceServerViolations.push(cfgRec);
        console.error(`[E2E-LAN-ICE] non-empty iceServers: ${JSON.stringify(cfgRec)}`);
      }

      const pc = new OrigPC(config, ...rest);
      livePcs.set(pc, pcIndex);

      const recordCand = (candObj) => {
        if (!candObj || !candObj.candidate) return;
        const parsed = parseCandidateLine(candObj.candidate);
        const type = String(candObj.type || parsed.type || 'unknown').toLowerCase();
        const addr = candObj.address || parsed.addr || '';
        const protocol = String(candObj.protocol || parsed.protocol || '').toLowerCase();
        state.iceEvents.push({
          pcIndex,
          type,
          protocol,
          addrKind: classifyAddr(addr),
          addr: addr ? addr.slice(0, 64) : '',
        });
      };

      try {
        pc.addEventListener('icecandidate', (ev) => recordCand(ev?.candidate));
      } catch {
        /* ignore */
      }

      const origClose = pc.close;
      let isClosed = false;
      pc.close = function close(...args) {
        if (!isClosed) {
          isClosed = true;
          state.closed += 1;
          livePcs.delete(pc);
        }
        return origClose.apply(this, args);
      };

      return pc;
    };
    WrappedPC.prototype = OrigPC.prototype;
    try {
      Object.setPrototypeOf(WrappedPC, OrigPC);
    } catch {
      /* ignore */
    }
    window.RTCPeerConnection = WrappedPC;
  }

  // N4：包裝 WebAssembly 全部編譯／實例化 API
  if (typeof window.WebAssembly === 'object' && window.WebAssembly !== null) {
    const wasm = window.WebAssembly;
    for (const method of ['compile', 'instantiate', 'compileStreaming', 'instantiateStreaming']) {
      const orig = wasm[method];
      if (typeof orig !== 'function') continue;
      try {
        wasm[method] = function (...args) {
          state.wasmCount += 1;
          state.wasmCalls.push(method);
          console.error(`[E2E-WASM] WebAssembly.${method}()`);
          return orig.apply(this, args);
        };
      } catch {
        /* ignore non-writable */
      }
    }
    const OrigModule = wasm.Module;
    if (typeof OrigModule === 'function') {
      try {
        const WrappedModule = function Module(...args) {
          state.wasmCount += 1;
          state.wasmCalls.push('Module');
          console.error('[E2E-WASM] new WebAssembly.Module()');
          return new OrigModule(...args);
        };
        WrappedModule.prototype = OrigModule.prototype;
        Object.setPrototypeOf(WrappedModule, OrigModule);
        wasm.Module = WrappedModule;
      } catch {
        /* ignore non-writable */
      }
    }
  }

  window.__e2eLan = {
    get failNextRtc() {
      return state.failNextRtc;
    },
    set failNextRtc(v) {
      state.failNextRtc = Boolean(v);
    },
    snapshot() {
      return {
        rtcSupported: state.rtcSupported,
        created: state.created,
        closed: state.closed,
        liveCount: livePcs.size,
        configs: state.configs.slice(),
        iceServerViolations: state.iceServerViolations.slice(),
        iceEvents: state.iceEvents.slice(),
        wasmCount: state.wasmCount,
        wasmCalls: state.wasmCalls.slice(),
      };
    },
    async collectStats() {
      const candidates = [];
      const pairs = [];
      for (const [pc, pcIndex] of [...livePcs]) {
        try {
          const report = await pc.getStats();
          report.forEach((stat) => {
            if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
              const addr = stat.address || stat.ip || '';
              candidates.push({
                pcIndex,
                dir: stat.type,
                candidateType: String(stat.candidateType ?? 'unknown').toLowerCase(),
                protocol: String(stat.protocol ?? '').toLowerCase(),
                addrKind: classifyAddr(addr),
                address: addr ? String(addr).slice(0, 64) : '',
              });
            } else if (stat.type === 'candidate-pair' && (stat.nominated || stat.state === 'succeeded')) {
              pairs.push({
                state: stat.state,
                nominated: Boolean(stat.nominated),
                currentRoundTripTime: stat.currentRoundTripTime ?? null,
              });
            }
          });
        } catch {
          /* pc may have closed mid-stats */
        }
      }
      if (candidates.length > 0) state.statsSnapshots.push({ at: Date.now(), candidates, pairs });
      return {
        ...this.snapshot(),
        statsCandidates: candidates,
        statsPairs: pairs,
        livePcIds: [...livePcs.values()],
      };
    },
  };
}

/** 輕量儀表（供獨立 Peer 使用：WebGL live 物件計數＋虛擬手把＋幀時間）。若頁面已注入則略過。 */
function peerExtraInstrumentationInit() {
  if (!window.__e2eFrames) {
    const frames = [];
    let last = 0;
    const nativeRaf = window.requestAnimationFrame.bind(window);
    let frameWork = null;
    window.requestAnimationFrame = function (callback) {
      return nativeRaf((timestamp) => {
        if (frameWork === null) {
          callback(timestamp);
          return;
        }
        const start = performance.now();
        try {
          callback(timestamp);
        } finally {
          const elapsed = performance.now() - start;
          frameWork.set(timestamp, (frameWork.get(timestamp) ?? 0) + elapsed);
        }
      });
    };
    const tick = (now) => {
      if (last) frames.push(now - last);
      last = now;
      if (frames.length > 60000) frames.splice(0, 30000);
      nativeRaf(tick);
    };
    nativeRaf(tick);
    window.__e2eFrames = {
      startMeasurement() {
        frames.length = 0;
        frameWork = new Map();
      },
      finishMeasurement() {
        const jsWork = [...(frameWork?.values() ?? [])];
        frameWork = null;
        return { frames: this.take(), jsWork };
      },
      take() {
        const out = frames.slice();
        frames.length = 0;
        return out;
      },
    };
  }

  if (!window.__e2eGl) {
    const live = { textures: 0, buffers: 0, programs: 0, framebuffers: 0, renderbuffers: 0, vertexArrays: 0 };
    const wrap = (proto, create, remove, key) => {
      if (!proto) return;
      const c = proto[create];
      const d = proto[remove];
      if (typeof c !== 'function' || typeof d !== 'function') return;
      proto[create] = function (...args) {
        const obj = c.apply(this, args);
        if (obj) live[key] += 1;
        return obj;
      };
      proto[remove] = function (obj) {
        if (obj) live[key] -= 1;
        return d.call(this, obj);
      };
    };
    for (const proto of [globalThis.WebGL2RenderingContext?.prototype, globalThis.WebGLRenderingContext?.prototype]) {
      wrap(proto, 'createTexture', 'deleteTexture', 'textures');
      wrap(proto, 'createBuffer', 'deleteBuffer', 'buffers');
      wrap(proto, 'createProgram', 'deleteProgram', 'programs');
      wrap(proto, 'createFramebuffer', 'deleteFramebuffer', 'framebuffers');
      wrap(proto, 'createRenderbuffer', 'deleteRenderbuffer', 'renderbuffers');
    }
    wrap(globalThis.WebGL2RenderingContext?.prototype, 'createVertexArray', 'deleteVertexArray', 'vertexArrays');
    window.__e2eGl = { live: () => ({ ...live }) };
  }

  if (!window.__e2ePads) {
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
}

/**
 * 相機掃碼降級模擬 init script（須於建立 Peer 時經 extraInit 注入）。
 * mode: 'insecure' | 'unsupported' | 'denied' | 'no_camera' | 'error'
 */
export function scanFallbackInit(mode) {
  if (mode === 'insecure') {
    Object.defineProperty(window, 'isSecureContext', { configurable: true, get: () => false });
    return;
  }
  if (mode === 'unsupported') {
    try {
      Object.defineProperty(Navigator.prototype, 'mediaDevices', { configurable: true, get: () => undefined });
    } catch {
      /* fallback */
    }
    try {
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, get: () => undefined });
    } catch {
      /* ignore */
    }
    return;
  }
  const errName =
    mode === 'denied' ? 'NotAllowedError' : mode === 'no_camera' ? 'NotFoundError' : 'NotReadableError';
  const fakeDevices = {
    getUserMedia() {
      const err = new Error(`E2E simulated camera ${mode}`);
      err.name = errName;
      return Promise.reject(err);
    },
  };
  try {
    Object.defineProperty(Navigator.prototype, 'mediaDevices', { configurable: true, get: () => fakeDevices });
  } catch {
    /* fallback */
  }
  try {
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, get: () => fakeDevices });
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Peer 建立與包裝
// ---------------------------------------------------------------------------

function makeIssues() {
  return {
    consoleErrors: [],
    consoleWarnings: [],
    pageErrors: [],
    requestFailed: [],
    badStatus: [],
    status429: [],
    external: [],
    wasmRequests: [],
    workers: [],
    serviceWorkers: [],
    normalTextures: [],
    crashes: [],
  };
}

function makePeerObject({
  label,
  ctx,
  page,
  cdp,
  issues,
  proxyStats,
  isMobile,
  hasTouch,
  engine,
  origin,
  ownContext,
  seatHint = null,
}) {
  const peer = {
    label,
    seat: seatHint,
    ctx,
    page,
    cdp,
    issues,
    proxyStats,
    isMobile: Boolean(isMobile),
    hasTouch: Boolean(hasTouch),
    engine: engine ?? 'chromium',
    origin,
    _ownContext: Boolean(ownContext),
    _closedByPageClose: false,
    _finalLanSnapshot: null,
    _finalWorkerSnapshot: null,
    _uncovered: [],
    _lanNetStats: {
      host: 0,
      srflx: 0,
      prflx: 0,
      relay: 0,
      other: 0,
      otherTypes: [],
      localHost: 0,
      remoteHost: 0,
      localNonHost: 0,
      remoteNonHost: 0,
      remotePrflx: 0,
      mdns: 0,
      ipv4: 0,
      ipv6: 0,
      samples: 0,
    },

    async snap() {
      return page.evaluate(() => (window.__ARENA__ ? window.__ARENA__.snapshot() : null));
    },

    async lan() {
      const s = await peer.snap();
      return s?.lan ?? null;
    },

    async room() { return (await peer.lan())?.room ?? null; },
    async multi() { return (await peer.snap())?.multi ?? null; },
    async crowd() { return (await peer.snap())?.crowd ?? null; },
    async camera() { return (await peer.snap())?.camera ?? null; },
    async pc() { return page.evaluate(() => window.__e2eLan.snapshot()); },
    async gl() { return peer.glLive(); },

    async glLive() {
      return page.evaluate(() => (window.__e2eGl ? window.__e2eGl.live() : null));
    },

    async waitFor(predicate, waitLabel, timeout = 30000, interval = 80) {
      const deadline = Date.now() + timeout;
      let last = null;
      while (Date.now() < deadline) {
        last = await peer.snap();
        if (last && predicate(last)) return last;
        await sleep(interval);
      }
      throw new Error(
        `[${label}] 等待逾時：${waitLabel}（最後狀態 ${JSON.stringify(
          last && { screen: last.screen, phase: last.phase, paused: last.paused, lan: last.lan },
        )}）`,
      );
    },

    keys(layout = 'solo') {
      const map = layout === 'solo' ? SOLO_KEYS : SOLO_KEYS;
      return {
        map,
        async press(code) {
          await page.keyboard.press(code);
        },
        async down(code) {
          await page.keyboard.down(code);
        },
        async up(code) {
          await page.keyboard.up(code);
        },
        async hold(code, ms = 120) {
          await page.keyboard.down(code);
          await sleep(ms);
          await page.keyboard.up(code);
        },
      };
    },

    async tap(target) {
      const loc = typeof target === 'string' ? page.locator(target).first() : target.first();
      await loc.scrollIntoViewIfNeeded().catch(() => {});
      if (peer.hasTouch) await loc.tap();
      else await loc.click();
    },

    async captureFinalGuards() {
      if (page.isClosed()) return;
      try {
        peer._finalLanSnapshot = await page.evaluate(() => window.__e2eLan?.snapshot?.() ?? null);
      } catch {
        /* ignore */
      }
      try {
        peer._finalWorkerSnapshot = await workerSnapshot(page);
      } catch {
        /* ignore */
      }
    },

    async close() {
      await peer.captureFinalGuards();
      if (peer._ownContext && ctx) {
        await ctx.close().catch(() => {});
      }
    },
  };
  return peer;
}

/**
 * 建立獨立裝置 Peer（獨立 BrowserContext、獨立代理 12 併發計數、零外部請求／WASM／Worker 守衛）。
 * opts: { label, origin, viewport, isMobile, hasTouch, userAgent, dpr, applyCsp, emulateProxy,
 *         proxyMaxInflight, latencyMs, extraInit[], engine, safeArea, maxTouchPoints, reducedMotion, locale }
 */
export async function createPeer(browser, opts) {
  const {
    label = 'peer',
    origin,
    light = false,
    seatHint = null,
    viewport = light ? { width: 640, height: 360 } : { width: 1366, height: 768 },
    isMobile = false,
    hasTouch = false,
    userAgent,
    dpr = 1,
    applyCsp = true,
    emulateProxy = true,
    proxyMaxInflight = 12,
    latencyMs = 120,
    extraInit = [],
    engine = 'chromium',
    safeArea = null,
    maxTouchPoints = null,
    reducedMotion = null,
    locale = 'zh-TW',
  } = opts;

  const allowedOrigin = new URL(origin).origin;
  const ctx = await browser.newContext({
    viewport,
    screen: viewport,
    deviceScaleFactor: dpr,
    isMobile,
    hasTouch,
    locale,
    ...(userAgent ? { userAgent } : {}),
    ...(reducedMotion ? { reducedMotion } : {}),
  });

  if (light) {
    await ctx.addInitScript(() => {
      localStorage.setItem('pro-arena-fighter.settings.v1', JSON.stringify({ quality: 'low' }));
    });
  }
  await ctx.addInitScript(peerExtraInstrumentationInit);
  await ctx.addInitScript(e2eGuardsInit, { logCsp: true });
  await ctx.addInitScript(lanGuardsInit);
  for (const entry of extraInit) {
    if (Array.isArray(entry)) await ctx.addInitScript(entry[0], entry[1]);
    else if (typeof entry === 'function') await ctx.addInitScript(entry);
  }

  const issues = makeIssues();
  const proxyStats = { requests: 0, peakInflight: 0, rejected429: 0 };

  ctx.on('serviceworker', (w) => issues.serviceWorkers.push(`[${label}] ${w.url()}`));

  if (applyCsp || emulateProxy) {
    let inflight = 0;
    await ctx.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.protocol === 'blob:' || url.protocol === 'data:' || url.origin !== allowedOrigin) {
        return route.continue();
      }
      if (isMobile && /normal/i.test(url.pathname)) issues.normalTextures.push(`[${label}] ${url.pathname}`);
      if (emulateProxy) {
        proxyStats.requests += 1;
        if (inflight >= proxyMaxInflight) {
          proxyStats.rejected429 += 1;
          return route.fulfill({ status: 429, body: '' });
        }
        inflight += 1;
        proxyStats.peakInflight = Math.max(proxyStats.peakInflight, inflight);
      }
      try {
        if (emulateProxy && url.pathname.includes('/assets/') && latencyMs > 0) await sleep(latencyMs);
        const response = await route.fetch();
        const headers = { ...response.headers() };
        if (applyCsp && isHtmlResponse(request, headers)) headers['content-security-policy'] = PREVIEW_CSP;
        await route.fulfill({ response, headers });
      } catch {
        await route.abort().catch(() => {});
      } finally {
        if (emulateProxy) inflight -= 1;
      }
    });
  }

  const page = await ctx.newPage();
  const cdp = engine === 'chromium' ? await ctx.newCDPSession(page).catch(() => null) : null;

  page.on('console', (m) => {
    const entry = `[${label}] ${m.type()}: ${m.text()}`;
    if (m.type() === 'error') issues.consoleErrors.push(entry);
    else if (m.type() === 'warning') issues.consoleWarnings.push(entry);
  });
  page.on('crash', () => issues.crashes.push(label));
  page.on('pageerror', (e) => issues.pageErrors.push(`[${label}] ${String(e?.stack ?? e)}`));
  page.on('worker', (w) => issues.workers.push(`[${label}] ${w.url()}`));
  page.on('requestfailed', (r) => issues.requestFailed.push(`[${label}] ${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => {
    if (r.status() >= 400) issues.badStatus.push(`[${label}] ${r.status()} ${r.url()}`);
    if (r.status() === 429) issues.status429.push(`[${label}] 429 ${r.url()}`);
  });
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return;
    if (/\.wasm(\?|$)/i.test(url.pathname)) issues.wasmRequests.push(`[${label}] ${r.url()}`);
    if (url.origin !== allowedOrigin) issues.external.push(`[${label}] ${r.url()}`);
  });

  if (cdp && maxTouchPoints) {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints }).catch(() => {});
  }
  if (cdp && safeArea) {
    await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: safeArea }).catch(() => {});
  }

  return makePeerObject({
    label,
    ctx,
    page,
    cdp,
    issues,
    proxyStats: emulateProxy ? proxyStats : null,
    isMobile,
    hasTouch,
    engine,
    origin: allowedOrigin,
    ownContext: true,
    seatHint,
  });
}

/** 將既有的全域 page（如 acceptance.mjs 或 mobile.mjs 的 Session）包裝為 Peer，共用既有的 issues 收集器。 */
export function peerFromPage(page, opts = {}) {
  const issues = opts.issues ?? makeIssues();
  if (!issues.wasmRequests) issues.wasmRequests = [];
  if (!issues.status429) issues.status429 = [];
  if (!issues.normalTextures) issues.normalTextures = [];
  return makePeerObject({
    label: opts.label ?? 'host',
    ctx: opts.ctx ?? page.context(),
    page,
    cdp: opts.cdp ?? null,
    issues,
    proxyStats: opts.proxyStats ?? null,
    isMobile: opts.isMobile ?? false,
    hasTouch: opts.hasTouch ?? false,
    engine: opts.engine ?? 'chromium',
    origin: opts.origin ?? '',
    ownContext: Boolean(opts.ownContext),
  });
}

// ---------------------------------------------------------------------------
// 共用畫面導覽與版面探針
// ---------------------------------------------------------------------------

async function dismissPortraitIfVisible(peer) {
  const prompt = peer.page.locator('.ui-portrait-overlay:not(.is-hidden)');
  if (await prompt.isVisible().catch(() => false)) {
    const btn = peer.page.getByRole('button', { name: '仍以直向繼續', exact: true }).first();
    if (await btn.isVisible().catch(() => false)) {
      await peer.tap(btn);
      await sleep(200);
    }
  }
}

export async function gotoLanLobby(peer) {
  await dismissPortraitIfVisible(peer);
  let s = await peer.snap();
  if (s?.screen === 'lan_lobby') {
    if (s.lan?.lobbyStep !== 'choose') {
      const reset = peer.page.locator('[data-lan-action="reset"]').first();
      if (await reset.isVisible().catch(() => false)) {
        await peer.tap(reset);
        await peer.waitFor((x) => x.screen === 'lan_lobby' && x.lan?.lobbyStep === 'choose', 'lobby choose', 5000);
      }
    }
    return;
  }
  if (s?.screen === 'title') {
    await peer.tap(peer.page.getByRole('button', { name: '開始對戰', exact: true }));
    await peer.waitFor((x) => x.screen === 'mode_select', 'mode_select', 10000);
    s = await peer.snap();
  }
  if (s?.screen === 'mode_select') {
    await peer.tap(peer.page.locator('.ui-mode-card', { hasText: '同區網雙人／多人房間' }));
    await peer.waitFor((x) => x.screen === 'lan_lobby', 'lan_lobby', 10000);
  }
}

async function probeBackdropFilter(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('*')]
      .filter((n) => {
        const st = getComputedStyle(n);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        return (st.backdropFilter && st.backdropFilter !== 'none') || (st.webkitBackdropFilter && st.webkitBackdropFilter !== 'none');
      })
      .map((n) => n.className || n.tagName)
      .slice(0, 8),
  );
}

async function probeLanLayout(page) {
  return page.evaluate(() => {
    const R = (n) => n.getBoundingClientRect();
    const shown = (n) => {
      if (!n || n.closest('.is-hidden')) return false;
      const closedDetails = n.closest('details:not([open])');
      if (closedDetails && !n.closest('summary')) return false;
      const st = getComputedStyle(n);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
      const r = R(n);
      return r.width > 0 && r.height > 0;
    };
    const name = (n) => {
      const act = n.getAttribute('data-lan-action');
      const cls = typeof n.className === 'string' ? n.className.split(/\s+/).filter((c) => c.startsWith('ui-')).slice(-1)[0] : '';
      return `${cls || n.tagName.toLowerCase()}${act ? `[${act}]` : ''}`;
    };
    const root = document.querySelector('[data-screen="lan_lobby"] .ui-screen-lan') ?? document.querySelector('.ui-screen-lan');
    if (!root) return { missing: true };
    const vw = innerWidth;
    const vh = innerHeight;
    const docScrollW = document.documentElement.scrollWidth;
    const body = root.querySelector('.ui-lan-body');
    const bodyScrollW = body ? body.scrollWidth : 0;
    const bodyClientW = body ? body.clientWidth : vw;

    const outsideX = [];
    const overlaps = [];
    const nodes = [root, ...root.querySelectorAll('*')].filter((n) => !(n instanceof SVGElement) && shown(n));
    for (const n of nodes) {
      const r = R(n);
      if (r.left < -1.5 || r.right > vw + 1.5) outsideX.push(`${name(n)} [${Math.round(r.left)},${Math.round(r.right)}]`);
    }
    for (const parent of nodes) {
      const kids = [...parent.children].filter((k) => {
        if (k instanceof SVGElement || !shown(k)) return false;
        const st = getComputedStyle(k);
        return st.display !== 'inline' && !/(absolute|fixed)/.test(st.position);
      });
      for (let i = 0; i < kids.length; i += 1) {
        for (let j = i + 1; j < kids.length; j += 1) {
          const a = R(kids[i]);
          const b = R(kids[j]);
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1.5 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1.5) {
            overlaps.push(`${name(kids[i])}×${name(kids[j])}`);
          }
        }
      }
    }
    const qrBox = root.querySelector('[data-lan-qr]');
    const qrSvg = root.querySelector('[data-lan-qr] svg');
    let qr = null;
    if (qrBox && shown(qrBox)) {
      const br = R(qrBox);
      const sr = qrSvg ? R(qrSvg) : null;
      const paths = qrSvg ? qrSvg.querySelectorAll('path').length : 0;
      qr = {
        boxW: Math.round(br.width),
        boxH: Math.round(br.height),
        svgW: sr ? Math.round(sr.width) : 0,
        svgH: sr ? Math.round(sr.height) : 0,
        paths,
        square: sr ? Math.abs(sr.width - sr.height) <= 1.5 : false,
      };
    }
    const details = root.querySelector('details.ui-lan-troubleshoot');
    return {
      missing: false,
      vw,
      vh,
      docScrollW,
      bodyScrollW,
      bodyClientW,
      horizontalOverflow: docScrollW > vw + 1 || bodyScrollW > bodyClientW + 1,
      outsideX: outsideX.slice(0, 6),
      overlaps: overlaps.slice(0, 6),
      qr,
      hasTroubleshoot: Boolean(details),
    };
  });
}

async function probeQr(page) {
  return page.evaluate(() => {
    const box = document.querySelector('[data-lan-qr]');
    const svg = document.querySelector('[data-lan-qr] svg');
    const codeEl = document.querySelector('[data-lan-local-code]');
    if (!box || !svg) return { exists: false, codeText: codeEl?.textContent?.trim() ?? '' };
    const br = box.getBoundingClientRect();
    const sr = svg.getBoundingClientRect();
    const paths = svg.querySelectorAll('path').length;
    return {
      exists: true,
      paths,
      boxW: Math.round(br.width),
      boxH: Math.round(br.height),
      svgW: Math.round(sr.width),
      svgH: Math.round(sr.height),
      square: Math.abs(sr.width - sr.height) <= 1.5 && Math.abs(br.width - br.height) <= 1.5,
      codeText: codeEl?.textContent?.trim() ?? '',
    };
  });
}

// ---------------------------------------------------------------------------
// 核心匯出函式
// ---------------------------------------------------------------------------

/**
 * 稽核區網大廳四個面板（choose、host_offer、guest_scan 含錯碼提示、failed）：
 * 零重疊、零水平溢位、QR SVG 規格、排錯 <details>、行動端 N8 零 backdrop-filter。
 * 結束後重置回 choose 面板。
 */
export async function auditLanLobby(peer, check, { label = peer.label, mobile = peer.isMobile, onUncovered = null } = {}) {
  const markUncovered = (area, reason, detail = {}) => {
    const entry = { area, label, reason, ...detail };
    peer._uncovered.push(entry);
    onUncovered?.(entry);
    console.log(`  UNCOVERED  ${label}（${area}）：${reason} ${JSON.stringify(detail)}`);
  };

  await gotoLanLobby(peer);
  const rootVisible = await peer.page.locator('[data-screen="lan_lobby"]').first().isVisible();
  check(`${label}：進入區網大廳（[data-screen="lan_lobby"]）`, rootVisible);

  // 1. choose 面板
  const chooseLay = await probeLanLayout(peer.page);
  const chooseBf = mobile ? await probeBackdropFilter(peer.page) : [];
  check(
    `${label}：大廳 choose 面板零水平溢位、零重疊且含排錯 <details>`,
    !chooseLay.missing && !chooseLay.horizontalOverflow && chooseLay.outsideX.length === 0 && chooseLay.overlaps.length === 0 && chooseLay.hasTroubleshoot,
    chooseLay,
  );
  if (mobile) check(`${label}：大廳 choose 面板 N8 零 backdrop-filter`, chooseBf.length === 0, chooseBf);

  // 展開排錯 <details> 檢查無溢位與零 backdrop-filter
  await peer.tap('details.ui-lan-troubleshoot > summary');
  await sleep(120);
  const tipsLay = await probeLanLayout(peer.page);
  const tipsText = await peer.page.locator('details.ui-lan-troubleshoot').innerText();
  check(
    `${label}：區網排錯 <details> 展開涵蓋 Wi-Fi／AP 隔離／mDNS／UDP／HTTPS／30 秒且零水平溢位`,
    !tipsLay.horizontalOverflow && /Wi-Fi/.test(tipsText) && /AP 隔離/.test(tipsText) && /mDNS/.test(tipsText) && /UDP/.test(tipsText) && /HTTPS/.test(tipsText) && /30 秒/.test(tipsText),
    { horizontalOverflow: tipsLay.horizontalOverflow, len: tipsText.length },
  );
  await peer.tap('details.ui-lan-troubleshoot > summary');
  await sleep(80);

  // 2. host_offer 面板（建立房間 → 收集本機 host 候選並產生 Offer QR 與連線碼）
  const guardInfo = await peer.page.evaluate(() => {
    const snap = window.__e2eLan?.snapshot?.() ?? null;
    return {
      hasGuard: Boolean(snap),
      rtcSupported: Boolean(snap ? snap.rtcSupported : typeof RTCPeerConnection === 'function'),
    };
  });
  check(`${label}：__e2eLan 守衛已掛載（不可缺失）`, guardInfo.hasGuard, guardInfo);

  if (!guardInfo.rtcSupported) {
    if (peer.engine === 'webkit') {
      markUncovered('lobby_host_offer', 'RTCPeerConnection 不可用，host_offer 面板未覆蓋', guardInfo);
    } else {
      check(`${label}：host_offer 面板（RTCPeerConnection 必須可用）`, false, { ...guardInfo, engine: peer.engine });
    }
  } else {
    await peer.tap('[data-lan-action="create"]');
    const offerSnap = await peer.waitFor(
      (s) => s.screen === 'lan_lobby' && (s.lan?.lobbyStep === 'host_offer' || s.lan?.lobbyStep === 'failed'),
      'host_offer',
      15000,
    );
    if (offerSnap.lan?.lobbyStep === 'host_offer') {
      const offerLay = await probeLanLayout(peer.page);
      const qr = await probeQr(peer.page);
      const offerBf = mobile ? await probeBackdropFilter(peer.page) : [];
      const code = offerSnap.lan.localCode ?? '';
      check(
        `${label}：host_offer 面板 QR SVG（單一 path、正方形、box ≥ 148px）與 AR1O 連線碼（≤ 240 字）`,
        qr.exists && qr.paths === 1 && qr.square && qr.boxW >= 148 && qr.svgW >= 128 && qr.codeText === code && /^AR1O\./.test(code) && code.length <= 240,
        { qr, codeLen: code.length },
      );
      check(
        `${label}：host_offer 面板零水平溢位、零重疊`,
        !offerLay.horizontalOverflow && offerLay.outsideX.length === 0 && offerLay.overlaps.length === 0,
        offerLay,
      );
      if (mobile) check(`${label}：host_offer 面板 N8 零 backdrop-filter`, offerBf.length === 0, offerBf);
    } else {
      check(`${label}：host_offer 順利產生 Offer 連線碼`, false, offerSnap.lan);
    }
    await peer.tap('[data-lan-action="reset"]');
    await peer.waitFor((s) => s.lan?.lobbyStep === 'choose', 'reset after host_offer', 5000);
  }

  // 3. guest_scan 面板（加入方輸入＋可恢復錯碼）
  await peer.tap('[data-lan-action="join"]');
  await peer.waitFor((s) => s.lan?.lobbyStep === 'guest_scan', 'guest_scan', 5000);
  const guestLay = await probeLanLayout(peer.page);
  const guestBf = mobile ? await probeBackdropFilter(peer.page) : [];
  check(
    `${label}：guest 輸入面板（guest_scan）零水平溢位、零重疊`,
    !guestLay.horizontalOverflow && guestLay.outsideX.length === 0 && guestLay.overlaps.length === 0,
    guestLay,
  );
  if (mobile) check(`${label}：guest 輸入面板 N8 零 backdrop-filter`, guestBf.length === 0, guestBf);

  // 可恢復錯誤（格式錯誤）提示檢核
  await peer.page.locator('textarea[data-lan-code-input]').fill('NOT-A-VALID-CODE');
  await peer.tap('[data-lan-action="submit"]');
  const errSnap = await peer.waitFor((s) => s.lan?.lastError === 'code_malformed', 'code_malformed', 5000);
  const errVisible = await peer.page.locator('[data-lan-error]').first().isVisible();
  check(
    `${label}：guest 輸入無效碼回報可恢復錯誤（code_malformed）且維持 guest_scan`,
    errSnap.lan?.lobbyStep === 'guest_scan' && errVisible,
    errSnap.lan,
  );
  await peer.tap('[data-lan-action="reset"]');
  await peer.waitFor((s) => s.lan?.lobbyStep === 'choose', 'reset after guest_scan', 5000);

  // 4. failed 面板（透過一次性 failNextRtc 觸發非 code 類別失敗，零 PC 洩漏、零 Console error）
  if (!guardInfo.rtcSupported) {
    if (peer.engine === 'webkit') {
      markUncovered('lobby_failed', 'RTCPeerConnection 不可用，failed 面板（failNextRtc 路徑）未覆蓋', guardInfo);
    } else {
      check(`${label}：failed 面板（RTCPeerConnection 必須可用）`, false, { ...guardInfo, engine: peer.engine });
    }
  } else if (!guardInfo.hasGuard) {
    check(`${label}：failed 面板（缺少 __e2eLan 守衛無法注入 failNextRtc）`, false, guardInfo);
  } else {
    await peer.page.evaluate(() => {
      window.__e2eLan.failNextRtc = true;
    });
    await peer.tap('[data-lan-action="create"]');
    const failSnap = await peer.waitFor((s) => s.lan?.lobbyStep === 'failed', 'lobby failed panel', 5000);
    const failLay = await probeLanLayout(peer.page);
    const failBf = mobile ? await probeBackdropFilter(peer.page) : [];
    const failErrVis = await peer.page.locator('[data-lan-error]').first().isVisible();
    const resetVis = await peer.page.locator('[data-lan-action="reset"]').first().isVisible();
    const toTitleVis = await peer.page.locator('[data-lan-action="to-title"]').first().isVisible();
    check(
      `${label}：failed 面板顯示錯誤與返回大廳／回標題按鈕、零水平溢位、零重疊`,
      failSnap.lan?.lobbyStep === 'failed' && failErrVis && resetVis && toTitleVis && !failLay.horizontalOverflow && failLay.outsideX.length === 0 && failLay.overlaps.length === 0,
      { lastError: failSnap.lan?.lastError, ...failLay },
    );
    if (mobile) check(`${label}：failed 面板 N8 零 backdrop-filter`, failBf.length === 0, failBf);
    await peer.tap('[data-lan-action="reset"]');
    await peer.waitFor((s) => s.lan?.lobbyStep === 'choose', 'reset after failed', 5000);
  }
}

const SCAN_STATE_PATTERNS = {
  insecure: /HTTPS|安全連線/,
  unsupported: /未開放相機|預覽沙盒/,
  denied: /拒絕/,
  no_camera: /未偵測到可用鏡頭/,
  error: /啟動失敗|其他程式/,
};

/**
 * 稽核相機掃碼降級（mode: insecure | unsupported | denied | no_camera | error | live）：
 * - [data-lan-scan-state] 狀態碼與引導文案正確
 * - 排錯 <details> 存在
 * - 貼碼路徑可用（textarea 可填入、送出有反應）
 * - 行動頁零 backdrop-filter（N8）且零 pageerror
 */
export async function auditScanFallback(peer, check, { label = peer.label, mode = 'denied' } = {}) {
  await gotoLanLobby(peer);
  await peer.tap('[data-lan-action="join"]');
  await peer.waitFor((s) => s.lan?.lobbyStep === 'guest_scan', 'guest_scan for fallback', 5000);

  const pageErrorsBefore = peer.issues.pageErrors.length;
  await peer.tap('[data-lan-action="scan"]');

  const deadline = Date.now() + 5000;
  let stateInfo = { state: '', text: '', tone: '' };
  while (Date.now() < deadline) {
    stateInfo = await peer.page.evaluate(() => {
      const el = document.querySelector('[data-lan-scan-state]');
      return {
        state: el?.getAttribute('data-lan-scan-state') ?? '',
        text: el?.textContent?.trim() ?? '',
        tone: el?.getAttribute('data-tone') ?? '',
      };
    });
    if (mode === 'live') {
      if (stateInfo.state === 'denied' || stateInfo.state === 'no_camera' || stateInfo.state === 'unsupported' || stateInfo.state === 'error') break;
    } else if (stateInfo.state === mode) {
      break;
    }
    await sleep(60);
  }

  if (mode === 'live') {
    const okLive = (stateInfo.state === 'denied' || stateInfo.state === 'no_camera') && /複製|貼上/.test(stateInfo.text);
    check(`${label}：HTTPS 相機降級（無相機回 denied 或 no_camera）並引導複製貼上`, okLive, stateInfo);
  } else {
    const re = SCAN_STATE_PATTERNS[mode];
    const okState = stateInfo.state === mode && stateInfo.tone === 'warn' && re.test(stateInfo.text) && /複製|貼上/.test(stateInfo.text);
    check(`${label}：掃碼降級（${mode}）顯示對應降級文案與 warn 樣式`, okState, stateInfo);
  }

  // 排錯 <details> 存在、貼碼路徑可用、無 pageerror
  const detailsCount = await peer.page.locator('details.ui-lan-troubleshoot').count();
  const inputLoc = peer.page.locator('textarea[data-lan-code-input]').first();
  await inputLoc.fill('AR1O.test-paste-check');
  const pastedVal = await inputLoc.inputValue();
  const lay = await probeLanLayout(peer.page);
  const bf = peer.isMobile ? await probeBackdropFilter(peer.page) : [];
  const newPageErrors = peer.issues.pageErrors.length - pageErrorsBefore;
  check(
    `${label}：掃碼降級（${mode}）排錯 <details> 存在、貼碼輸入可用、零水平溢位、零 pageerror`,
    detailsCount === 1 && pastedVal === 'AR1O.test-paste-check' && !lay.horizontalOverflow && newPageErrors === 0,
    { detailsCount, pastedLen: pastedVal.length, horizontalOverflow: lay.horizontalOverflow, newPageErrors },
  );
  if (peer.isMobile) check(`${label}：掃碼降級（${mode}）N8 零 backdrop-filter`, bf.length === 0, bf);
}

/** 以真實 Offer／Answer 交換配對指定席位，保持已開通的其他通道。 */
export async function roomPairSeat(host, guest, seat, {
  check, label = `房間席 ${seat}`, testWrongRole = false, testRegenerate = false, onUncovered = null, onOffer,
} = {}) {
  const vis = await Promise.all([host, guest].map((peer) => peer.page.evaluate(() => document.visibilityState)));
  check(`${label}：配對雙頁均為前景可見`, vis.every((state) => state === 'visible'), vis);
  const room = await host.room();
  if (!room) await gotoLanLobby(host);
  else check(`${label}：配對前是空席`, room.seats[seat]?.state === 'empty');
  await gotoLanLobby(guest);

  const tStart = Date.now();
  if (!room) {
    if (seat !== 1) throw new Error('首次配對須從席 1 開始');
    await host.tap('[data-lan-action="create"]');
  } else {
    await host.tap(`[data-lan-seat="${seat}"] [data-lan-action="open-seat"]`);
  }
  let hostOffer;
  try {
    hostOffer = await host.waitFor(
      (s) => s.screen === 'lan_lobby' && ((s.lan?.lobbyStep === 'host_offer' && Boolean(s.lan?.localCode)) || s.lan?.lobbyStep === 'failed'),
      'host_offer',
      15000,
    );
  } catch (err) {
    throw new LanWebRtcConnectError('host_offer_ice_timeout', String(err?.message ?? err));
  }
  if (hostOffer.lan?.lobbyStep === 'failed') {
    throw new LanWebRtcConnectError('host_offer_failed', `lastError=${hostOffer.lan?.lastError}`);
  }
  if (testRegenerate) {
    const oldCode = hostOffer.lan.localCode;
    const oldPc = await host.pc();
    await host.tap('[data-lan-action="regenerate"]');
    hostOffer = await host.waitFor((s) => s.lan?.lobbyStep === 'host_offer' && s.lan.localCode && s.lan.localCode !== oldCode, '新席位 Offer', 15000);
    const pc = await host.pc();
    check(`${label}：重產 Offer 並關閉舊連線`, pc.created === oldPc.created + 1 && pc.closed === oldPc.closed + 1);
  }
  const pairingShown = await host.page.locator(`[data-lan-pairing-seat="${seat}"]`).isVisible();
  check(`${label}：交換面板及 offering 對應指定席位`, pairingShown && hostOffer.lan.room?.seats[seat]?.state === 'offering');
  const offerCode = hostOffer.lan.localCode;
  const hostQr = await probeQr(host.page);
  check(
    `${label}：房主 Offer QR SVG（單一 path、正方形、≥ 148 px）與精簡碼（AR1O、≤ 240 字）`,
    hostQr.exists && hostQr.paths === 1 && hostQr.square && hostQr.svgW >= 148 && hostQr.codeText === offerCode && /^AR1O\./.test(offerCode) && offerCode.length <= 240,
    { ...hostQr, codeText: undefined, offerLen: offerCode.length },
  );

  if (onOffer) await onOffer(host, seat);

  // 錯碼負向測試：房主誤貼 Offer 給自己 → code_wrong_role 且房間保留可恢復
  if (testWrongRole) {
    await host.page.locator('textarea[data-lan-code-input]').fill(offerCode);
    await host.tap('[data-lan-action="submit"]');
    const wrong = await host.waitFor((s) => s.lan?.lastError === 'code_wrong_role', 'code_wrong_role', 5000);
    const errVis = await host.page.locator('[data-lan-error]').first().isVisible();
    check(
      `${label}：房主貼錯角色碼回報 code_wrong_role、顯示錯誤且房間保留可恢復`,
      wrong.lan?.lobbyStep === 'host_offer' && wrong.lan?.localCode === offerCode && errVis,
      { step: wrong.lan?.lobbyStep, lastError: wrong.lan?.lastError, errVis },
    );
  }

  // 2. 加入方加入房間並貼入 Offer 產生 Answer
  await guest.tap('[data-lan-action="join"]');
  await guest.waitFor((s) => s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'guest_scan', 'guest_scan', 5000);
  await guest.page.locator('textarea[data-lan-code-input]').fill(offerCode);
  await guest.tap('[data-lan-action="submit"]');
  let guestAnswer;
  try {
    guestAnswer = await guest.waitFor(
      (s) => s.screen === 'lan_lobby' && ((s.lan?.lobbyStep === 'guest_answer' && Boolean(s.lan?.localCode)) || s.lan?.lobbyStep === 'failed'),
      'guest_answer',
      15000,
    );
  } catch (err) {
    throw new LanWebRtcConnectError('guest_answer_ice_timeout', String(err?.message ?? err));
  }
  if (guestAnswer.lan?.lobbyStep === 'failed') {
    throw new LanWebRtcConnectError('guest_answer_failed', `lastError=${guestAnswer.lan?.lastError}`);
  }
  const answerCode = guestAnswer.lan.localCode;
  const guestQr = await probeQr(guest.page);
  check(
    `${label}：加入方 Answer QR SVG（單一 path、正方形、≥ 148 px）與精簡碼（AR1A、≤ 240 字）`,
    guestQr.exists && guestQr.paths === 1 && guestQr.square && guestQr.svgW >= 148 && guestQr.codeText === answerCode && /^AR1A\./.test(answerCode) && answerCode.length <= 240,
    { ...guestQr, codeText: undefined, answerLen: answerCode.length },
  );

  // Immediately after the click handler, the native transport is accepting the Answer.
  const submit = host.page.locator('[data-lan-action="submit"]');
  await host.page.locator('textarea[data-lan-code-input]').fill(answerCode);
  await submit.evaluate((button, seatIndex) => {
    button.addEventListener('click', () => {
      const state = window.__ARENA__.snapshot();
      window.__e2ePairingState = {
        step: state.lan.lobbyStep,
        state: state.lan.room.seats[seatIndex].state,
      };
    }, { once: true });
  }, seat);
  await host.tap(submit);
  let hOpen;
  let gOpen;
  try {
    [hOpen, gOpen] = await Promise.all([host, guest].map((peer) => peer.waitFor(
      (s) => s.lan?.lobbyStep === 'failed' ||
        (s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'room' && s.lan?.room?.seats[seat]?.state === 'open'),
      'DataChannel open → room', 20000,
    )));
  } catch (err) {
    throw new LanWebRtcConnectError('datachannel_open_timeout', String(err?.message ?? err));
  }
  if ([hOpen, gOpen].some((s) => s.lan.lobbyStep === 'failed')) {
    throw new LanWebRtcConnectError('datachannel_open_failed', `host=${hOpen.lan.lastError}, guest=${gOpen.lan.lastError}`);
  }
  const connecting = await host.page.evaluate(() => window.__e2ePairingState);
  check(`${label}：Offer 已套用 Answer，指定席位先進入 connecting 再開通`,
    connecting?.step === 'host_connecting' && connecting?.state === 'connecting', connecting);
  host.seat = 0;
  guest.seat = seat;
  const handshakeMs = Date.now() - tStart;

  // 等待至少一次心跳 RTT 量測（心跳週期 1000 ms）
  const rttDeadline = Date.now() + 3000;
  let hostRtt = hOpen.lan.room.seats[seat].rttMs;
  let guestRtt = gOpen.lan.rttMs;
  while (Date.now() < rttDeadline && (hostRtt === null || guestRtt === null)) {
    await sleep(200);
    hostRtt = (await host.room())?.seats[seat].rttMs ?? null;
    guestRtt = (await guest.lan())?.rttMs ?? null;
  }

  check(
    `${label}：雙端 WebRTC DataChannel 開通（open）並同步進入房間，席位與 RTT 正確`,
    hOpen.lan.room.selfSeat === 0 && gOpen.lan.room.selfSeat === seat && hOpen.lan.dataChannelState === 'open' && gOpen.lan.dataChannelState === 'open' && hostRtt !== null && guestRtt !== null,
    { handshakeMs, offerLen: offerCode.length, answerLen: answerCode.length, hostRtt, guestRtt },
  );

  await auditLanNetwork(host, check, { label: `${label} 房主`, onUncovered });
  await auditLanNetwork(guest, check, { label: `${label} 加入方`, onUncovered });

  return {
    handshakeMs,
    offerLen: offerCode.length,
    answerLen: answerCode.length,
    rttMs: hostRtt,
    guestRttMs: guestRtt,
  };
}

export async function lanConnect(host, guest, {
  check, label = '區網連線', testWrongRole = true, onUncovered = null, enterSelect = true,
} = {}) {
  const pairing = await roomPairSeat(host, guest, 1, { check, label, testWrongRole, onUncovered });
  const rooms = await Promise.all([host.room(), guest.room()]);
  check(`${label}：房主與加入方先留在大廳，2 名參戰使用 lockstep`,
    rooms.every((room) => room.phase === 'lobby' && room.syncMode === 'lockstep' && room.fighterCount === 2));
  if (enterSelect) {
    await host.tap('[data-lan-action="start-select"]');
    const states = await Promise.all([host, guest].map((peer) =>
      peer.waitFor((s) => s.screen === 'character_select', '房主開始選角', 15000)));
    check(`${label}：房主開始選角後雙頁同時進入選角（slot 0 / 1）`,
      states.every((s, slot) => s.lan.localSlot === slot && s.lan.room.syncMode === 'lockstep'));
  }
  return pairing;
}

/**
 * 稽核 N1–N5 網路與執行期邊界（須於連線開通中呼叫以擷取 getStats 候選）：
 * N1: iceServers 皆為空、無 stun:/turn:（且 __e2eLan 不可缺失）
 * N2: 每一筆 getStats local/remote 候選皆為 typ host（localHost ≥ 1、remoteHost ≥ 1、srflx/prflx/relay/other 皆為 0）；
 *     WebKit 若於本機出現 prflx（且零 srflx/relay/other），改標記該頁 N2 未覆蓋並附計數，不計入通過。
 * N3: 零外部請求
 * N4: 零 WASM（且 __e2eLan 不可缺失）
 * N5: 零 Worker／Service Worker
 */
export async function auditLanNetwork(peer, check, { label = peer.label, onUncovered = null } = {}) {
  const stats = await peer.page.evaluate(() => window.__e2eLan?.collectStats?.() ?? null).catch(() => null);
  const wSnap = await workerSnapshot(peer.page).catch(() => null);
  const cands = stats?.statsCandidates ?? [];
  const iceEvents = stats?.iceEvents ?? [];

  const counts = {
    host: 0,
    srflx: 0,
    prflx: 0,
    relay: 0,
    other: 0,
    otherTypes: [],
    localHost: 0,
    remoteHost: 0,
    localNonHost: 0,
    remoteNonHost: 0,
    remotePrflx: 0,
    mdns: 0,
    ipv4: 0,
    ipv6: 0,
  };
  for (const c of cands) {
    if (c.candidateType === 'host') {
      counts.host += 1;
      if (c.dir === 'local-candidate') counts.localHost += 1;
      if (c.dir === 'remote-candidate') counts.remoteHost += 1;
    } else {
      if (c.dir === 'local-candidate') counts.localNonHost += 1;
      if (c.dir === 'remote-candidate') counts.remoteNonHost += 1;
      if (c.candidateType === 'srflx') counts.srflx += 1;
      else if (c.candidateType === 'prflx') {
        counts.prflx += 1;
        if (c.dir === 'remote-candidate') counts.remotePrflx += 1;
      } else if (c.candidateType === 'relay') counts.relay += 1;
      else {
        counts.other += 1;
        if (!counts.otherTypes.includes(c.candidateType)) counts.otherTypes.push(c.candidateType);
      }
    }
  }
  for (const ev of iceEvents) {
    if (ev.addrKind === 'mdns') counts.mdns += 1;
    else if (ev.addrKind === 'ipv4') counts.ipv4 += 1;
    else if (ev.addrKind === 'ipv6') counts.ipv6 += 1;
  }

  peer._lanNetStats = {
    ...counts,
    samples: (peer._lanNetStats?.samples ?? 0) + 1,
  };

  // N1
  const n1Ok =
    Boolean(stats) &&
    stats.created >= 1 &&
    stats.iceServerViolations.length === 0 &&
    stats.configs.every((c) => c.iceServersLen === 0 && !c.hasStunTurn);
  check(
    `${label}：N1 所有 RTCPeerConnection 皆 iceServers: []（零 STUN／TURN）`,
    n1Ok,
    stats ? { created: stats.created, violations: stats.iceServerViolations } : { error: 'missing __e2eLan stats' },
  );

  // N2：每一筆 getStats 候選皆為 host 且 localHost ≥ 1、remoteHost ≥ 1；
  // WebKit 若僅因本機 mDNS 競速出現 prflx（零 srflx/relay/other），改標未覆蓋附計數、不計為通過。
  const localEventsAllHost = iceEvents.length > 0 && iceEvents.every((e) => e.type === 'host');
  const allStatsAreHost = cands.length > 0 && cands.every((c) => c.candidateType === 'host');
  const allConnectionsHaveBothHosts = stats?.livePcIds?.length > 0 && stats.livePcIds.every((pcIndex) =>
    ['local-candidate', 'remote-candidate'].every((dir) =>
      cands.some((candidate) => candidate.pcIndex === pcIndex && candidate.dir === dir && candidate.candidateType === 'host')));

  const strictN2 =
    Boolean(stats) &&
    allStatsAreHost && allConnectionsHaveBothHosts &&
    counts.localHost >= 1 &&
    counts.remoteHost >= 1 &&
    counts.srflx === 0 &&
    counts.prflx === 0 &&
    counts.relay === 0 &&
    counts.other === 0 &&
    localEventsAllHost;
  const webkitPrflxUncovered =
    peer.engine === 'webkit' &&
    Boolean(stats) &&
    counts.prflx > 0 &&
    counts.localHost >= 1 &&
    counts.srflx === 0 &&
    counts.relay === 0 &&
    counts.other === 0 &&
    localEventsAllHost;

  if (webkitPrflxUncovered) {
    const entry = {
      area: 'N2',
      label,
      reason: 'WebKit getStats 出現 prflx 候選，該頁 N2 標記未覆蓋（不計為通過）',
      counts,
    };
    peer._uncovered.push(entry);
    onUncovered?.(entry);
    console.log(`  UNCOVERED  ${label}：N2 未覆蓋（WebKit 出現 prflx=${counts.prflx}，srflx=0、relay=0） — ${JSON.stringify(counts)}`);
  } else {
    check(
      `${label}：N2 所有 getStats ICE 候選皆為 host（localHost ≥ 1、remoteHost ≥ 1、srflx=0、prflx=0、relay=0、other=0）`,
      strictN2,
      stats ? counts : { error: 'missing __e2eLan stats' },
    );
  }

  // N3
  check(`${label}：N3 零外部網路請求（僅同源）`, peer.issues.external.length === 0, peer.issues.external.slice(0, 4));
  // N4
  check(
    `${label}：N4 零 WebAssembly 呼叫與 .wasm 請求`,
    Boolean(stats) && stats.wasmCount === 0 && peer.issues.wasmRequests.length === 0,
    stats ? { wasmCount: stats.wasmCount, wasmCalls: stats.wasmCalls, wasmRequests: peer.issues.wasmRequests } : { error: 'missing __e2eLan stats', wasmRequests: peer.issues.wasmRequests },
  );
  // N5
  const n5Ok =
    peer.issues.workers.length === 0 &&
    peer.issues.serviceWorkers.length === 0 &&
    wSnap?.guards?.worker === 0 &&
    wSnap?.guards?.sharedWorker === 0 &&
    wSnap?.guards?.serviceWorkerRegister === 0 &&
    (wSnap?.registrations === 0 || wSnap?.registrations === null) &&
    !wSnap?.controller;
  check(`${label}：N5 零 Worker／SharedWorker／Service Worker`, n5Ok, {
    workers: peer.issues.workers,
    serviceWorkers: peer.issues.serviceWorkers,
    guards: wSnap?.guards,
    registrations: wSnap?.registrations,
  });

  return counts;
}

/** 選角／展示台局部截圖降採樣（與 acceptance.mjs 一致），供鏡像異色檢核使用。 */
async function regionStatsOf(page, rect) {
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
    return { std: Math.round(std * 10) / 10, rgb };
  }, png.toString('base64'));
}

function rgbDiff(a, b) {
  const n = Math.min(a.rgb.length, b.rgb.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a.rgb[i] - b.rgb[i]);
  return Math.round((sum / Math.max(1, n)) * 100) / 100;
}

async function waitDossierName(peer, side, expectedName, timeout = 5000) {
  const sel = side === 0 ? '.ui-dossier-left .ui-dossier-name' : '.ui-dossier-right .ui-dossier-name';
  const deadline = Date.now() + timeout;
  let last = '';
  while (Date.now() < deadline) {
    last = (await peer.page.locator(sel).first().innerText().catch(() => '')).trim();
    if (last.includes(expectedName)) return last;
    await sleep(50);
  }
  return last;
}

/**
 * 雙端同步選角（含選配 solo 鍵游標同步、招式試演、12 職業鏡像異色迴圈）與同步選場地 → 同步載入開戰。
 */
export async function lanSelect(
  host,
  guest,
  check,
  {
    hostFighter = 'boxer',
    guestFighter = 'barista',
    stageId = 'coffee_roastery',
    mirrorIds = [],
    label = '區網選角與場地',
    testKeyboardAndPreview = false,
    testStageReadonly = false,
    onMirrorShot = null,
    onSelectShot = null,
  } = {},
) {
  await Promise.all([
    host.waitFor((s) => s.screen === 'character_select', 'host character_select', 15000),
    guest.waitFor((s) => s.screen === 'character_select', 'guest character_select', 15000),
  ]);

  // 1. Solo 鍵游標同步、鎖定／解除、試演招式
  if (testKeyboardAndPreview) {
    const hBefore = (await host.page.locator('.ui-dossier-left .ui-dossier-name').first().innerText()).trim();
    await host.page.keyboard.press('KeyD');
    await sleep(250);
    const hAfter = (await host.page.locator('.ui-dossier-left .ui-dossier-name').first().innerText()).trim();
    const gSawHost = await waitDossierName(guest, 0, hAfter, 4000);
    check(
      `${label}：房主 solo 鍵（D）移動 P1 游標並即時同步至加入方`,
      hAfter !== hBefore && gSawHost.includes(hAfter),
      `${hBefore} → ${hAfter}（加入方見 ${gSawHost}）`,
    );

    const gBefore = (await guest.page.locator('.ui-dossier-right .ui-dossier-name').first().innerText()).trim();
    await guest.page.keyboard.press('KeyD');
    await sleep(250);
    const gAfter = (await guest.page.locator('.ui-dossier-right .ui-dossier-name').first().innerText()).trim();
    const hSawGuest = await waitDossierName(host, 1, gAfter, 4000);
    check(
      `${label}：加入方 solo 鍵（D）移動 P2 游標並即時同步至房主`,
      gAfter !== gBefore && hSawGuest.includes(gAfter),
      `${gBefore} → ${gAfter}（房主見 ${hSawGuest}）`,
    );

    // 房主 F 鎖定 → 雙端見鎖定 → G 解除
    await host.page.keyboard.press('KeyF');
    await sleep(250);
    const hLockBadge = await host.page.locator('.ui-dossier-left .ui-lock-badge').isVisible().catch(() => false);
    const gSeeHLock = await guest.page.locator('.ui-dossier-left .ui-lock-badge').isVisible().catch(() => false);
    await host.page.keyboard.press('KeyG');
    await sleep(250);
    const hUnlockDone = !(await host.page.locator('.ui-dossier-left .ui-lock-badge').isVisible().catch(() => false));
    check(`${label}：房主 F 鎖定／G 解除並即時同步至加入方`, hLockBadge && gSeeHLock && hUnlockDone, {
      hLockBadge,
      gSeeHLock,
      hUnlockDone,
    });

    // 招式試演（is-previewing）
    const hMoveRow = host.page.locator('.ui-dossier-left .ui-select-move-row').nth(4);
    await hMoveRow.scrollIntoViewIfNeeded().catch(() => {});
    await hMoveRow.click();
    await sleep(150);
    const hPreviewing = await host.page.locator('.ui-dossier-left .ui-select-move-row.is-previewing').count();
    const gMoveRow = guest.page.locator('.ui-dossier-right .ui-select-move-row').nth(4);
    await gMoveRow.scrollIntoViewIfNeeded().catch(() => {});
    await gMoveRow.click();
    await sleep(150);
    const gPreviewing = await guest.page.locator('.ui-dossier-right .ui-select-move-row.is-previewing').count();
    check(`${label}：雙端各自試演招式列出現 is-previewing`, hPreviewing >= 1 && gPreviewing >= 1, {
      hPreviewing,
      gPreviewing,
    });
  }

  // 2. 鏡像異色迴圈（雙頁各自選到同職業，驗證異色徽章與展示台材質差異）
  const mirrorResults = [];
  if (mirrorIds.length > 0) {
    const allIds = Object.keys(FIGHTER_NAMES);
    for (const [idx, id] of mirrorIds.entries()) {
      const iAll = allIds.indexOf(id);
      const otherA = allIds[(iAll + 1) % allIds.length];
      const otherB = allIds[(iAll + 2) % allIds.length];
      await host.tap(`.ui-roster-card[data-fighter-id="${id}"]`);
      await guest.tap(`.ui-roster-card[data-fighter-id="${id}"]`);
      // 等待雙端同步顯示同一職業與異色徽章
      const deadline = Date.now() + 5000;
      let altBadgeH = false;
      let altBadgeG = false;
      while (Date.now() < deadline) {
        altBadgeH = await host.page.locator('.ui-dossier-right .ui-alt-badge').isVisible().catch(() => false);
        altBadgeG = await guest.page.locator('.ui-dossier-right .ui-alt-badge').isVisible().catch(() => false);
        if (altBadgeH && altBadgeG) break;
        await sleep(80);
      }
      await sleep(1100);
      if (idx === 0 && onMirrorShot) await onMirrorShot();
      const win = await host.page.locator('.ui-showroom-window').first().evaluate((n) => {
        const r = n.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      });
      const p2Half = { left: win.left + win.width * 0.56, top: win.top, width: win.width * 0.44, height: win.height };
      const plate = await host.page.locator('.ui-stage-plate.is-p2 .ui-plate-tag').innerText().catch(() => '');
      const alt = await regionStatsOf(host.page, p2Half);

      await host.tap(`.ui-roster-card[data-fighter-id="${otherA}"]`);
      await sleep(1100);
      const primary = await regionStatsOf(host.page, p2Half);
      const badgeAfter = await host.page.locator('.ui-dossier-right .ui-alt-badge').isVisible().catch(() => false);

      await host.tap(`.ui-roster-card[data-fighter-id="${otherB}"]`);
      await sleep(1100);
      const control = await regionStatsOf(host.page, p2Half);

      const altVsPrimary = rgbDiff(alt, primary);
      const controlDiff = rgbDiff(primary, control);
      const ok =
        altBadgeH &&
        altBadgeG &&
        /異色/.test(plate) &&
        !badgeAfter &&
        alt.std > 8 &&
        altVsPrimary > Math.max(2, controlDiff * 1.5);
      mirrorResults.push({ id, altVsPrimary, controlDiff, ok });
      check(
        `雙頁鏡像異色「${FIGHTER_NAMES[id]}」：雙端同角 P2 顯示異色塗裝且展示台材質不同（差異 > 對照組 ×1.5）`,
        ok,
        { altBadgeH, altBadgeG, plate, badgeAfter, altVsPrimary, controlDiff, std: alt.std },
      );
    }
  }

  // 3. 雙端選定目標職業並鎖定
  await host.tap(`.ui-roster-card[data-fighter-id="${hostFighter}"]`);
  await guest.tap(`.ui-roster-card[data-fighter-id="${guestFighter}"]`);
  await Promise.all([
    waitDossierName(host, 1, FIGHTER_NAMES[guestFighter], 5000),
    waitDossierName(guest, 0, FIGHTER_NAMES[hostFighter], 5000),
  ]);
  if (onSelectShot) await onSelectShot();

  // 鎖定雙方：房主先鎖、加入方後鎖
  const lockPeer = async (peer) => {
    const lockBtn = peer.page.getByRole('button', { name: '鎖定我的職業 (F)', exact: true }).first();
    if (await lockBtn.isVisible().catch(() => false)) await peer.tap(lockBtn);
    else await peer.page.keyboard.press('KeyF');
  };
  await lockPeer(host);
  await sleep(150);
  await lockPeer(guest);

  const [hStage, gStage] = await Promise.all([
    host.waitFor((s) => s.screen === 'stage_select', 'host stage_select', 15000),
    guest.waitFor((s) => s.screen === 'stage_select', 'guest stage_select', 15000),
  ]);
  check(
    `${label}：雙方鎖定後同步進入選場地（${FIGHTER_NAMES[hostFighter]} vs ${FIGHTER_NAMES[guestFighter]}）`,
    hStage.fighters[0] === hostFighter &&
      hStage.fighters[1] === guestFighter &&
      gStage.fighters[0] === hostFighter &&
      gStage.fighters[1] === guestFighter,
    { host: hStage.fighters, guest: gStage.fighters },
  );

  // 4. 房主選場地且加入方即時同步、唯讀
  await host.tap(`.ui-stage-card[data-stage-id="${stageId}"]`);
  const gSyncedStage = await (async () => {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const sel = await guest.page.evaluate(() => document.querySelector('.ui-stage-card.is-selected')?.dataset.stageId ?? null);
      if (sel === stageId) return sel;
      await sleep(60);
    }
    return null;
  })();
  check(`${label}：房主選擇場地「${stageId}」即時同步至加入方`, gSyncedStage === stageId, gSyncedStage);

  if (testStageReadonly) {
    const waitBtn = guest.page.getByRole('button', { name: /等待房主開戰/ }).first();
    const waitVisible = await waitBtn.isVisible().catch(() => false);
    const waitDisabled = await waitBtn.isDisabled().catch(() => false);
    const otherStage = stageId === 'kitchen' ? 'warehouse' : 'kitchen';
    await guest.page.locator(`.ui-stage-card[data-stage-id="${otherStage}"]`).click({ force: true }).catch(() => {});
    await guest.page.keyboard.press('ArrowRight');
    await guest.page.keyboard.press('Enter');
    await sleep(250);
    const afterSel = await guest.page.evaluate(() => document.querySelector('.ui-stage-card.is-selected')?.dataset.stageId ?? null);
    const stillStage = (await guest.snap())?.screen === 'stage_select';
    check(
      `${label}：加入方選場地為唯讀（顯示「等待房主開戰」停用鈕，按鍵與點擊皆無效）`,
      waitVisible && waitDisabled && afterSel === stageId && stillStage,
      { waitVisible, waitDisabled, afterSel, stillStage },
    );
  }

  // 5. 房主開戰 → match_start / match_ready 握手同步載入進入對戰
  await host.tap(host.page.getByRole('button', { name: '進入競技場開戰', exact: true }));
  const [hBattle, gBattle] = await Promise.all([
    host.waitFor((s) => s.screen === 'battle' && s.phase === 'fighting', 'host battle fighting', 90000),
    guest.waitFor((s) => s.screen === 'battle' && s.phase === 'fighting', 'guest battle fighting', 90000),
  ]);
  check(
    `${label}：match_start／match_ready 握手後雙端同步載入進入對戰（matchId 一致）`,
    hBattle.stageId === stageId &&
      gBattle.stageId === stageId &&
      hBattle.lan.matchId !== null &&
      hBattle.lan.matchId === gBattle.lan.matchId,
    { stageId, hostMatchId: hBattle.lan.matchId, guestMatchId: gBattle.lan.matchId },
  );

  return { mirrorResults, hostBattle: hBattle, guestBattle: gBattle };
}

// ---------------------------------------------------------------------------
// 同步探針、雙頁鍵盤機器人與 Lockstep 戰鬥量測
// ---------------------------------------------------------------------------

/** 同時取樣雙端快照並計算 tickDelta、血量相等、最大位置誤差與雜湊同步進度。 */
export async function lanSyncProbe(host, guest) {
  const [h, g] = await Promise.all([host.snap(), guest.snap()]);
  const tickDelta = Math.abs((h?.tick ?? 0) - (g?.tick ?? 0));
  const hpEqual = Boolean(h?.hp && g?.hp && h.hp[0] === g.hp[0] && h.hp[1] === g.hp[1]);
  let posMaxErr = 0;
  if (h?.fighterDetail && g?.fighterDetail) {
    for (const slot of [0, 1]) {
      for (const axis of ['x', 'y', 'z']) {
        posMaxErr = Math.max(posMaxErr, Math.abs(h.fighterDetail[slot][axis] - g.fighterDetail[slot][axis]));
      }
    }
  }
  return {
    tickDelta,
    hpEqual,
    posMaxErr: Math.round(posMaxErr * 10000) / 10000,
    desynced: Boolean(h?.lan?.desynced || g?.lan?.desynced),
    lastSyncedTick: [h?.lan?.lastSyncedTick ?? null, g?.lan?.lastSyncedTick ?? null],
    hostSnap: h,
    guestSnap: g,
  };
}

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

/** 給單一 Peer 使用的 solo 鍵盤機器人（slot = 0 房主或 1 加入方）。 */
export function createLanKeyboardBot(peer, slot, seed = 17, { aggressive = false, skills = true, idle = false, openingMove = null } = {}) {
  const keys = SOLO_KEYS;
  const rng = mulberry32(seed);
  let held = [];
  let openingDone = false;
  const centerX = (peer.page.viewportSize()?.width ?? 1366) / 2;
  return {
    async step(snap) {
      const kb = peer.page.keyboard;
      if (idle) return null;
      const localSlot = snap?.lan?.room?.localFighterSlot ?? slot;
      const target = snap?.multi?.targetSlots[localSlot] ?? 1 - localSlot;
      const me = snap?.fighterDetail?.[localSlot] ?? null;
      const foe = snap?.fighterDetail?.[target] ?? null;
      const crowd = (snap?.multi?.fighterCount ?? 2) > 2;
      const meterFull = (me?.meter ?? 0) >= 100;
      const dist = me && foe ? Math.hypot(me.x - foe.x, me.z - foe.z) : null;
      // The focused camera frames the local fighter and their target on either side of its centre.
      const towardRight = me?.chestScreen && (foe?.chestScreen || crowd)
        ? (foe?.chestScreen?.x ?? centerX) >= me.chestScreen.x
        : crowd ? (Math.floor(snap.tick / 100) + localSlot) % 2 === 0 : slot === 0;
      const toward = towardRight ? keys.right : keys.left;
      const away = towardRight ? keys.left : keys.right;

      if (crowd && aggressive) {
        const desired = dist === null || dist > 1.7 ? [toward] : [];
        if (!same(desired, held)) {
          for (const key of held) await kb.up(key);
          for (const key of desired) await kb.down(key);
          held = desired;
        }
      } else if (rng() < 0.25 || held.length === 0) {
        for (const k of held) await kb.up(k);
        if (aggressive) {
          held = dist === null || dist > 1.7 ? [toward] : rng() < 0.7 ? [toward] : [];
        } else {
          const r = rng();
          held =
            r < 0.5
              ? [toward]
              : r < 0.65
                ? [toward, keys.up]
                : r < 0.8
                  ? [toward, keys.down]
                  : r < 0.88
                    ? [keys.up]
                    : r < 0.94
                      ? [keys.down]
                      : [away];
        }
        for (const k of held) await kb.down(k);
      }

      if (crowd && aggressive) {
        if (openingMove && !openingDone) {
          openingDone = me?.action === 'skill_1';
          // Close the initial gap before the ranged opener.
          if (!openingDone) return snap.tick >= 155 ? openingMove : null;
        }
        if (dist !== null && dist > 2.2) return dist <= 4 && rng() < 0.22 ? keys.s1 : null;
        if (dist === null && snap.tick % 190 < 90) return null;
      }
      const r = rng();
      if (!skills) return r < 0.6 ? keys.light : keys.heavy;
      if (aggressive) {
        return meterFull && r < 0.45
          ? keys.ult
          : r < 0.4
            ? keys.light
            : r < 0.65
              ? keys.heavy
              : r < 0.8
                ? keys.s1
                : r < 0.9
                  ? keys.s2
                  : keys.s3;
      }
      return meterFull && r < 0.3
        ? keys.ult
        : r < 0.32
          ? keys.light
          : r < 0.48
            ? keys.heavy
            : r < 0.58
              ? keys.s1
              : r < 0.66
                ? keys.s2
                : r < 0.73
                  ? keys.s3
                  : r < 0.8
                    ? keys.guard
                    : r < 0.85
                      ? keys.dash
                      : r < 0.88
                        ? keys.jump
                        : null;
    },
    async tapKey(code) {
      await peer.page.keyboard.down(code);
      await sleep(50);
      await peer.page.keyboard.up(code);
    },
    async release() {
      for (const k of held) await peer.page.keyboard.up(k).catch(() => {});
      held = [];
    },
  };
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

/**
 * 雙頁 Lockstep 實戰迴圈：並發驅動 hostBot／guestBot、週期取樣 RTT／tick 速率／等待占比／雜湊同步進度。
 */
export async function lanFight(host, guest, check, { durationMs = 15000, hostBot = null, guestBot = null, stopWhen = null, onSample = null } = {}) {
  const deadline = Date.now() + durationMs;
  const rttSamples = [];
  let syncSamples = 0;
  let fightingSamples = 0;
  let waitingSamples = 0;
  let desyncCount = 0;
  const rounds = new Set();
  let minTimeScale = 1;
  let maxWins = [0, 0];

  let firstFightTick = null;
  let firstFightAt = null;
  let lastFightTick = null;
  let lastFightAt = null;
  let initialSyncedHost = null;
  let initialSyncedGuest = null;
  let prevSyncedHost = null;
  let prevSyncedGuest = null;
  let syncedProgressHost = 0;
  let syncedProgressGuest = 0;
  let syncedRegressionsHost = 0;
  let syncedRegressionsGuest = 0;
  const regressionSamples = [];

  let [h, g] = await Promise.all([host.snap(), guest.snap()]);
  let lastSampleAt = 0;

  const trackSyncedSide = (side, val, curTick) => {
    if (side === 'host') {
      if (initialSyncedHost === null) {
        const init = val ?? 0;
        initialSyncedHost = init;
        prevSyncedHost = init;
        return;
      }
      if (val === null) {
        if (prevSyncedHost > 0) {
          syncedRegressionsHost += 1;
          regressionSamples.push({ side, from: prevSyncedHost, to: null, tick: curTick });
        }
        return;
      }
      if (val < prevSyncedHost) {
        syncedRegressionsHost += 1;
        regressionSamples.push({ side, from: prevSyncedHost, to: val, tick: curTick });
      } else if (val > prevSyncedHost) {
        syncedProgressHost += 1;
      }
      prevSyncedHost = val;
    } else {
      if (initialSyncedGuest === null) {
        const init = val ?? 0;
        initialSyncedGuest = init;
        prevSyncedGuest = init;
        return;
      }
      if (val === null) {
        if (prevSyncedGuest > 0) {
          syncedRegressionsGuest += 1;
          regressionSamples.push({ side, from: prevSyncedGuest, to: null, tick: curTick });
        }
        return;
      }
      if (val < prevSyncedGuest) {
        syncedRegressionsGuest += 1;
        regressionSamples.push({ side, from: prevSyncedGuest, to: val, tick: curTick });
      } else if (val > prevSyncedGuest) {
        syncedProgressGuest += 1;
      }
      prevSyncedGuest = val;
    }
  };

  const recordSample = (hs, gs) => {
    if (!hs || !gs) return;
    syncSamples += 1;
    if (hs.lan?.desynced || gs.lan?.desynced) desyncCount += 1;
    if (typeof hs.lan?.rttMs === 'number') rttSamples.push(hs.lan.rttMs);
    if (typeof gs.lan?.rttMs === 'number') rttSamples.push(gs.lan.rttMs);
    if (hs.round) rounds.add(hs.round);
    if (hs.timeScale !== null) minTimeScale = Math.min(minTimeScale, hs.timeScale);
    if (hs.roundWins) maxWins = [Math.max(maxWins[0], hs.roundWins[0]), Math.max(maxWins[1], hs.roundWins[1])];

    if (hs.screen === 'battle' && hs.phase === 'fighting' && !hs.paused && !gs.paused) {
      fightingSamples += 1;
      if (hs.lan?.waitingRemote || gs.lan?.waitingRemote) waitingSamples += 1;
      if (typeof hs.tick === 'number') {
        const now = Date.now();
        if (firstFightTick === null || hs.tick < firstFightTick) {
          firstFightTick = hs.tick;
          firstFightAt = now;
        }
        lastFightTick = hs.tick;
        lastFightAt = now;
      }
    }

    trackSyncedSide('host', hs.lan?.lastSyncedTick ?? null, hs.tick);
    trackSyncedSide('guest', gs.lan?.lastSyncedTick ?? null, gs.tick);
    if (onSample) onSample(hs, gs);
  };

  recordSample(h, g);
  try {
    while (Date.now() < deadline) {
      if (stopWhen && stopWhen(h, g)) break;
      const [hTap, gTap] = await Promise.all([
        hostBot && h?.screen === 'battle' && h?.phase === 'fighting' && !h?.paused ? hostBot.step(h) : Promise.resolve(null),
        guestBot && g?.screen === 'battle' && g?.phase === 'fighting' && !g?.paused ? guestBot.step(g) : Promise.resolve(null),
      ]);
      await Promise.all([
        hTap && hostBot?.tapKey ? hostBot.tapKey(hTap) : Promise.resolve(),
        gTap && guestBot?.tapKey ? guestBot.tapKey(gTap) : Promise.resolve(),
      ]);
      await sleep(35);
      if (Date.now() - lastSampleAt >= 220) {
        lastSampleAt = Date.now();
        [h, g] = await Promise.all([host.snap(), guest.snap()]);
        recordSample(h, g);
      }
    }
  } finally {
    await Promise.all([hostBot?.release?.(), guestBot?.release?.()]);
  }

  [h, g] = await Promise.all([host.snap(), guest.snap()]);
  recordSample(h, g);

  const elapsedSec =
    firstFightAt !== null && lastFightAt !== null && lastFightAt > firstFightAt ? (lastFightAt - firstFightAt) / 1000 : 0;
  const tickRate =
    elapsedSec > 0.5 && firstFightTick !== null && lastFightTick !== null
      ? Math.round(((lastFightTick - firstFightTick) / elapsedSec) * 10) / 10
      : null;
  const waitingRatio = fightingSamples > 0 ? Math.round((waitingSamples / fightingSamples) * 1000) / 1000 : 0;

  const totalRegressions = syncedRegressionsHost + syncedRegressionsGuest;
  const monotonic =
    totalRegressions === 0 &&
    initialSyncedHost !== null &&
    prevSyncedHost !== null &&
    prevSyncedHost > initialSyncedHost &&
    initialSyncedGuest !== null &&
    prevSyncedGuest !== null &&
    prevSyncedGuest > initialSyncedGuest &&
    syncedProgressHost >= 1 &&
    syncedProgressGuest >= 1;

  void check;
  return {
    hostSnap: h,
    guestSnap: g,
    syncSamples,
    fightingSamples,
    desyncCount,
    rtt: {
      p50: percentile(rttSamples, 0.5),
      max: rttSamples.length ? Math.max(...rttSamples) : null,
      count: rttSamples.length,
    },
    tickRate,
    waitingRatio,
    syncedTickRange: {
      host: [initialSyncedHost, prevSyncedHost],
      guest: [initialSyncedGuest, prevSyncedGuest],
      progressSteps: Math.min(syncedProgressHost, syncedProgressGuest),
      progressHost: syncedProgressHost,
      progressGuest: syncedProgressGuest,
      regressions: totalRegressions,
      regressionSamples,
      monotonic,
    },
    rounds: [...rounds],
    minTimeScale,
    maxWins,
  };
}

/**
 * 雙端同步暫停與恢復（plan §2 L6）：
 * pauser 按暫停 → 雙方 pausedBy === pauserSlot、tick 停止、lanSyncProbe 一致、
 * 對方恢復鈕 disabled 且 [data-lan-paused-by] 可見、暫停選單無「再戰／重新選角」→ pauser 恢復後雙方推進。
 */
export async function lanPauseResume(host, guest, check, { pauser = 'host', label = '區網暫停' } = {}) {
  const pauserPeer = pauser === 'host' ? host : guest;
  const otherPeer = pauser === 'host' ? guest : host;
  const pauserSlot = pauser === 'host' ? 0 : 1;

  if (pauserPeer.hasTouch) await pauserPeer.tap('.hud-pause-trigger');
  else await pauserPeer.page.keyboard.press('Escape');

  await Promise.all([
    host.waitFor((s) => s.paused === true && s.lan?.pausedBy === pauserSlot, 'host paused', 5000),
    guest.waitFor((s) => s.paused === true && s.lan?.pausedBy === pauserSlot, 'guest paused', 5000),
  ]);
  await sleep(250);

  const probeA = await lanSyncProbe(host, guest);
  await sleep(500);
  const probeB = await lanSyncProbe(host, guest);

  const ticksStopped = probeA.hostSnap.tick === probeB.hostSnap.tick && probeA.guestSnap.tick === probeB.guestSnap.tick;
  check(`${label}：雙方同步暫停（pausedBy=${pauserSlot}）且暫停期間 tick 停止`, ticksStopped, {
    host: [probeA.hostSnap.tick, probeB.hostSnap.tick],
    guest: [probeA.guestSnap.tick, probeB.guestSnap.tick],
  });

  const delayBound = (probeB.hostSnap.lan?.inputDelayFrames ?? 3) + 2;
  const probeOk =
    !probeB.desynced &&
    (probeB.tickDelta === 0 ? probeB.hpEqual && probeB.posMaxErr === 0 : probeB.tickDelta <= delayBound);
  check(
    `${label}：暫停同步探針一致（tickDelta=0 時血量與位置逐位相等；否則 ≤ D+2 且零 desync）`,
    probeOk,
    {
      tickDelta: probeB.tickDelta,
      hpEqual: probeB.hpEqual,
      posMaxErr: probeB.posMaxErr,
      desynced: probeB.desynced,
      lastSyncedTick: probeB.lastSyncedTick,
      delayBound,
    },
  );

  // 對方頁 [data-lan-paused-by] 可見且恢復鈕 disabled；LAN 暫停選單不含再戰／重新選角
  const otherPauseUi = await otherPeer.page.evaluate(() => {
    const by = document.querySelector('[data-lan-paused-by]');
    const overlay = document.querySelector('.ui-pause-overlay:not(.is-hidden)');
    const btns = overlay ? [...overlay.querySelectorAll('.ui-pause-actions button')] : [];
    const resumeBtn = btns[0] ?? null;
    const labels = btns.map((b) => b.textContent?.trim() ?? '');
    return {
      overlayVisible: Boolean(overlay),
      byVisible: Boolean(by && !by.classList.contains('is-hidden') && by.textContent?.trim()),
      byText: by?.textContent?.trim() ?? '',
      resumeDisabled: Boolean(resumeBtn?.disabled),
      labels,
    };
  });
  check(
    `${label}：非暫停方顯示 [data-lan-paused-by]、恢復鈕停用，且暫停選單不含再戰／重新選角`,
    otherPauseUi.overlayVisible &&
      otherPauseUi.byVisible &&
      otherPauseUi.resumeDisabled &&
      !otherPauseUi.labels.includes('再戰一場') &&
      !otherPauseUi.labels.includes('重新選角') &&
      otherPauseUi.labels.includes('離開房間'),
    otherPauseUi,
  );
  if (otherPeer.isMobile) {
    const bf = await probeBackdropFilter(otherPeer.page);
    check(`${label}：行動端暫停覆層 N8 零 backdrop-filter`, bf.length === 0, bf);
  }

  // 暫停方恢復
  await pauserPeer.tap(pauserPeer.page.locator('.ui-pause-overlay').getByRole('button', { name: '繼續對戰', exact: true }));
  await Promise.all([
    host.waitFor((s) => s.paused === false && s.lan?.pausedBy === null, 'host resumed', 5000),
    guest.waitFor((s) => s.paused === false && s.lan?.pausedBy === null, 'guest resumed', 5000),
  ]);
  await sleep(450);
  const [hResumed, gResumed] = await Promise.all([host.snap(), guest.snap()]);
  check(
    `${label}：暫停方恢復後雙端模擬持續推進`,
    hResumed.tick > probeB.hostSnap.tick && gResumed.tick > probeB.guestSnap.tick,
    { host: `${probeB.hostSnap.tick}→${hResumed.tick}`, guest: `${probeB.guestSnap.tick}→${gResumed.tick}` },
  );

  return probeB;
}

/** 2P 結算後由房主決定下一個畫面。 */
export async function lanResultVote(host, guest, check, { vote = 'rematch', label = '區網賽後決定' } = {}) {
  const [before] = await Promise.all([host, guest].map((peer) => peer.waitFor((s) => s.screen === 'result', 'result', 15000)));
  await auditHostResultControls(host, [host, guest], check, label);
  const button = { rematch: '再戰一場', character_select: '重新選角', stage_select: '更換場地' }[vote];
  await host.tap(host.page.getByRole('button', { name: button, exact: true }));
  const [h, g] = await Promise.all([host, guest].map((peer) => peer.waitFor((s) =>
    vote === 'rematch' ? s.screen === 'battle' && s.round === 1 && s.roundWins?.every((wins) => wins === 0) : s.screen === vote,
  button, 20000)));
  check(`${label}：房主「${button}」同步推進雙端`, vote !== 'rematch' ||
    (h.lan.matchId > before.lan.matchId && h.lan.matchId === g.lan.matchId), { host: h.lan.matchId, guest: g.lan.matchId });
}

async function auditHostResultControls(host, peers, check, label) {
  const controls = await Promise.all(peers.map(async (peer) => {
    const buttons = peer.page.getByRole('button', { name: /^(再戰一場|重新選角|更換場地|回房間大廳)$/ });
    const enabled = await buttons.evaluateAll((nodes) => nodes.filter((n) => !n.disabled && n.getClientRects().length).length);
    return { host: host === peer, enabled, voteIndicators: await peer.page.locator('.is-voted:visible').count() };
  }));
  check(`${label}：只有房主操作賽後流程，無投票`,
    controls.every((v) => (v.host ? v.enabled > 0 : v.enabled === 0) && v.voteIndicators === 0), controls);
}

async function triggerRoomExit(peer, mode, onExit = () => {}) {
  if (mode === 'close') {
    await peer.captureFinalGuards();
    peer._closedByPageClose = true;
    const start = Date.now();
    onExit();
    if (peer.cdp) {
      // A killed renderer cannot send a graceful SCTP close or pagehide notice.
      // The host must then detect the lost page through the heartbeat timeout.
      const crash = peer.page.waitForEvent('crash', { timeout: 5000 });
      void peer.cdp.send('Page.crash').catch(() => {});
      await crash;
    }
    await peer.page.close();
    return start;
  }
  const screen = (await peer.snap()).screen;
  const leave = peer.page.locator(screen === 'lan_lobby' ? '[data-lan-action="reset"]' : '[data-lan-action="leave"]').first();
  if (screen === 'battle' && !(await leave.isVisible())) {
    if (peer.hasTouch && await peer.page.locator('.hud-pause-trigger').isVisible()) await peer.tap('.hud-pause-trigger');
    else await peer.page.keyboard.press('Escape');
  }
  await leave.waitFor({ state: 'visible', timeout: 5000 });
  const start = Date.now();
  onExit();
  await peer.tap(leave);
  await peer.waitFor((s) => s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'choose', '退出回大廳', 5000);
  return start;
}

function checkDisconnectWindow(elapsedMs, mode) {
  return mode === 'close' ? elapsedMs >= CLOSE_TIMEOUT_MIN_MS && elapsedMs <= CLOSE_TIMEOUT_MAX_MS : elapsedMs <= 3000;
}

/** 2P 房主保留房間與結算，房主離開時加入方顯示失敗。 */
export async function auditLanDisconnect(survivor, closer, check, {
  label = '區網斷線', mode = 'leave', phase = 'battle', baseline = null,
} = {}) {
  const seat = (await closer.room())?.selfSeat;
  const start = await triggerRoomExit(closer, mode);
  const survivorState = await survivor.waitFor((s) => {
    if (mode === 'host_leave') return s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'failed';
    return phase === 'battle' ? s.screen === 'result' : s.lan?.room?.seats[seat]?.state === 'empty';
  }, label, mode === 'close' ? 12000 : 6000);
  const elapsedMs = Date.now() - start;
  const lastError = survivorState.lan?.lastError;
  if (mode === 'host_leave') {
    const errorVisible = await survivor.page.locator('[data-lan-error]').first().isVisible();
    check(`${label}：加入方 3 s 內顯示 room_host_left`,
      checkDisconnectWindow(elapsedMs, mode) && lastError === 'room_host_left' && errorVisible, { elapsedMs, lastError, errorVisible });
  } else {
    check(`${label}：於${mode === 'close' ? ' 4–10 s 心跳窗' : ' 3 s 內'}處理加入方離線`,
      checkDisconnectWindow(elapsedMs, mode) && (phase !== 'battle' || survivorState.multi?.winner === 0) &&
      (mode !== 'close' || survivorState.lan?.room?.notice?.event === 'timeout'),
      { elapsedMs, winner: survivorState.multi?.winner, phase });
    if (phase === 'battle') {
      await survivor.tap('[data-lan-action="return-room"]');
      const room = await survivor.waitFor((s) => s.lan?.lobbyStep === 'room' && s.lan?.room?.seats[seat]?.state === 'empty',
        '房主回房間，離線席釋放', 5000);
      check(`${label}：返回大廳保留房間並清空離線席`, room.lan.room.memberCount === 1);
    }
  }
  if (survivor.isMobile) await auditMobileBackdrop(survivor, check, label);
  if (mode !== 'close') {
    const pc = await closer.pc();
    check(`${label}：主動離房後無殘留 PeerConnection`, pc.created === pc.closed, { created: pc.created, closed: pc.closed });
  }
  if (baseline) {
    const gl = await survivor.gl();
    const pc = await survivor.pc();
    check(`${label}：留房方無殘留 PeerConnection，GL 資源回歸基準`, pc.created === pc.closed &&
      gl.textures <= baseline.gl.textures && gl.buffers <= baseline.gl.buffers, { gl, baseline: baseline.gl });
  }
  return { elapsedMs, lastError };
}

export async function auditMobileBackdrop(peer, check, label = peer.label) {
  const filters = await probeBackdropFilter(peer.page);
  check(`${label}：N8 零行動 backdrop-filter`, filters.length === 0, filters);
}

/**
 * 單一 Peer 結束階段全程斷言（N1、N3、N4、N5、N6、N7、N9 與代理 429）。
 * __e2eLan 快照缺失一律判定失敗，不跳過或假設為 0。
 */
export async function finalizePeer(peer, check, { label = peer.label, checkN9 = true, checkProxy = true } = {}) {
  await peer.captureFinalGuards();
  const lan = peer._finalLanSnapshot;
  const ws = peer._finalWorkerSnapshot;
  const { issues } = peer;

  const unexpectedCrashes = peer._closedByPageClose ? [] : (issues.crashes ?? []);
  const glInvalidOps = [...issues.consoleErrors, ...issues.consoleWarnings].filter((m) => /INVALID_OPERATION/i.test(m));
  const cspErrors = [...issues.consoleErrors, ...issues.consoleWarnings].filter((m) => /\[CSP\]|Content Security Policy/i.test(m));

  // N1（__e2eLan 缺失即失敗）
  check(
    `${label}（結算）：N1 全程 RTCPeerConnection iceServers 為空`,
    Boolean(lan) && lan.iceServerViolations.length === 0 && lan.configs.every((c) => c.iceServersLen === 0 && !c.hasStunTurn),
    lan ? { created: lan.created, violations: lan.iceServerViolations } : { error: 'missing __e2eLan snapshot' },
  );
  // N3
  check(`${label}（結算）：N3 全程零外部網路請求`, issues.external.length === 0, issues.external.slice(0, 5));
  // N4（__e2eLan 缺失即失敗）
  check(
    `${label}（結算）：N4 全程零 WASM`,
    Boolean(lan) && lan.wasmCount === 0 && issues.wasmRequests.length === 0 && !issues.consoleErrors.some((m) => /\[E2E-WASM\]/.test(m)),
    lan ? { wasmCount: lan.wasmCount, wasmRequests: issues.wasmRequests } : { error: 'missing __e2eLan snapshot', wasmRequests: issues.wasmRequests },
  );
  // N5
  const n5Ok =
    issues.workers.length === 0 &&
    issues.serviceWorkers.length === 0 &&
    !issues.consoleErrors.some((m) => /\[E2E-WORKER\]/.test(m)) &&
    (!ws?.guards || (ws.guards.worker === 0 && ws.guards.sharedWorker === 0 && ws.guards.serviceWorkerRegister === 0)) &&
    (!ws || ws.registrations === 0 || ws.registrations === null) &&
    !ws?.controller;
  check(`${label}（結算）：N5 全程零 Worker／Service Worker`, n5Ok, {
    workers: issues.workers,
    serviceWorkers: issues.serviceWorkers,
    guards: ws?.guards,
  });
  // N6
  check(
    `${label}（結算）：N6 全程零 Console error／pageerror／404／429／requestfailed`,
    issues.consoleErrors.length === 0 &&
      issues.pageErrors.length === 0 &&
      issues.badStatus.length === 0 &&
      issues.status429.length === 0 &&
      issues.requestFailed.length === 0 && unexpectedCrashes.length === 0,
    {
      unexpectedCrashes,
      consoleErrors: issues.consoleErrors.slice(0, 4),
      pageErrors: issues.pageErrors.slice(0, 3),
      badStatus: issues.badStatus.slice(0, 4),
      requestFailed: issues.requestFailed.slice(0, 4),
    },
  );
  // N7
  check(
    `${label}（結算）：N7 全程零 WebGL INVALID_OPERATION 與 CSP 違規`,
    glInvalidOps.length === 0 && cspErrors.length === 0,
    { glInvalidOps: glInvalidOps.slice(0, 4), cspErrors: cspErrors.slice(0, 4) },
  );
  // N9（__e2eLan 缺失即失敗）
  if (checkN9 && !peer._closedByPageClose) {
    check(
      `${label}（結算）：N9 零殘留 RTCPeerConnection（created === closed）`,
      Boolean(lan) && lan.created === lan.closed,
      lan ? { created: lan.created, closed: lan.closed, liveCount: lan.liveCount } : { error: 'missing __e2eLan snapshot' },
    );
  }
  if (peer._closedByPageClose) {
    check(`${label}（結算）：N9 關頁前只有本席連線，關頁後該隔離頁已終止`,
      Boolean(lan && lan.liveCount === 1 && lan.created - lan.closed === 1 && peer.page.isClosed() &&
      peer.ctx.pages().length === 0), lan ? { created: lan.created, closed: lan.closed, liveCount: lan.liveCount } : '缺少關頁前量測');
  }
  if (checkProxy && peer.proxyStats) {
    check(`${label}（結算）：代理 12 併發模擬零 429`, peer.proxyStats.rejected429 === 0, peer.proxyStats);
  }
  if (peer.isMobile) {
    check(`${label}（結算）：行動 low 畫質零 normal 貼圖`, issues.normalTextures.length === 0, issues.normalTextures.slice(0, 4));
  }
  return lan;
}

const lanAction = (action) => `[data-lan-action="${action}"]`;
const same = (first, second) => JSON.stringify(first) === JSON.stringify(second);
const waitPeers = (peers, predicate, label, timeout) =>
  Promise.all(peers.map((peer) => peer.waitFor((s) => predicate(s, peer), label, timeout)));
const openSeats = (room) => room.seats.filter((seat) => seat.state === 'open');
const rosterKey = (room) => room.seats.map(({ seat, state, role, team }) => ({ seat, state, role, team }));
const validTarget = (multi, slot, target) => Number.isInteger(target) && target !== slot &&
  multi.eliminated[target] === null && (!multi.teams || multi.teams[slot] !== multi.teams[target]);

export async function auditRoomRoster(peers, check, { expect = peers.length, label = '房間名冊' } = {}) {
  const states = await waitPeers(peers, (s) => s.lan?.room?.memberCount === expect && s.lan.lobbyStep === 'room', label, 5000);
  const expected = rosterKey(states[0].lan.room);
  const ui = await Promise.all(peers.map((peer) => peer.page.evaluate(() => ({
    seats: [...document.querySelectorAll('[data-lan-seat]')].map(({ dataset }) => ({
      seat: Number(dataset.lanSeat), state: dataset.lanSeatState, role: dataset.lanRole || null,
      team: dataset.lanTeam ? Number(dataset.lanTeam === 'b') : null, self: dataset.lanSelf === 'true',
    })),
    counts: document.querySelector('[data-lan-counts]')?.dataset,
  }))));
  check(`${label}：${expect} 頁同一份 8 席名冊，角色、隊色、自己席位、計數與 RTT 正確`,
    states.every(({ lan: { room } }, index) => {
      const { seats, counts } = ui[index];
      return same(rosterKey(room), expected) && room.selfSeat === peers[index].seat &&
        seats.length === 8 && seats.every(({ self, ...seat }) =>
          same(seat, expected[seat.seat]) && self === (seat.seat === room.selfSeat)) &&
        Number(counts?.fighters) === room.fighterCount && Number(counts?.spectators) === room.spectatorCount &&
        room.seats.every(({ seat, state, rttMs }) =>
          (state === 'open' && (room.isHost ? seat !== 0 : seat === room.selfSeat)) ? Number.isFinite(rttMs) : rttMs === null);
    }), { seats: expected, counts: ui.map((view) => view.counts) });
}

export async function roomAssemble(host, guests, check, { label = 'M1', testPairing = true, onUncovered = null, onPairing, onOffer } = {}) {
  const pairing = [];
  for (const [i, guest] of guests.entries()) {
    const connected = guests.slice(0, i);
    const before = await Promise.all(connected.map((peer) => peer.pc()));
    const seat = i + 1;
    const record = await roomPairSeat(host, guest, seat, {
      check, label: `${label} 席 ${seat}`, onUncovered, onOffer,
      testWrongRole: testPairing && seat === 3, testRegenerate: testPairing && seat === 5,
    });
    pairing.push({ seat, ...record });
    const after = await Promise.all(connected.map((peer) => peer.pc()));
    check(`${label} 席 ${seat}：既有加入方未重新連線`,
      after.every((pc, j) => pc.created === before[j].created && pc.closed === before[j].closed));
    await auditRoomRoster([host, ...connected, guest], check, { label: `${label} 席 ${seat}` });
    if (onPairing) await onPairing(host, guest, seat);
  }
  if (guests.length === 7) {
    check(`${label}：8 席已滿且無可用配對鈕`, (await host.room()).memberCount === 8 &&
      await host.page.locator(`${lanAction('open-seat')}:visible`).count() === 0);
  }
  return pairing;
}

export async function roomSetFormat(host, format, check, peers = [host]) {
  const select = `[data-lan-format="${format}"]`;
  await host.tap(select);
  await waitPeers(peers, (s) => s.lan?.room?.format === format, `格式同步 ${format}`, 1000);
  check(`房間格式 ${format} 已選取並同步到 ${peers.length} 頁`,
    await host.page.locator(select).getAttribute('aria-pressed') === 'true');
}

export async function roomSetRole(peer, role) {
  await peer.tap(`${lanAction(`role-${role}`)}:visible`);
  await peer.waitFor((s) => s.lan?.room?.localRole === role, `席 ${peer.seat} ${role}`, 1000);
}

export async function roomSetTeam(peer, team, { seat = peer.seat } = {}) {
  const btn = lanAction(team === 0 ? 'team-a' : 'team-b');
  await peer.tap(`[data-lan-seat="${seat}"] ${btn}:visible`);
  await peer.waitFor((s) => s.lan?.room?.seats[seat]?.team === team, `席 ${seat} 隊伍 ${team}`, 1000);
}

export async function roomLineup(host, peers, check, { fighters, format = 'ffa', teams = null }) {
  await roomSetFormat(host, format, check, peers);
  for (const peer of peers) {
    const role = fighters.includes(peer.seat) ? 'fighter' : 'spectator';
    if ((await peer.room()).localRole !== role) await roomSetRole(peer, role);
  }
  if (teams) {
    for (const [i, seat] of fighters.entries()) await roomSetTeam(host, teams[i], { seat });
  }
  const snapshots = await waitPeers(peers, (s) =>
    s.lan?.room?.fighterCount === fighters.length && fighters.every((seat, index) =>
      s.lan.room.seats[seat].role === 'fighter' && (!teams || s.lan.room.seats[seat].team === teams[index])),
  '各頁身分與隊伍同步', 1000);
  check(`房間 ${format}：全頁身分與隊伍在 1 s 內同步`, snapshots.length === peers.length);
  await auditRoomRoster(peers, check, { label: `房間 ${format}` });
}

export async function auditLineupGate(host, peers, check) {
  const assertGate = async (issue) => {
    const room = await host.room();
    const start = host.page.locator(lanAction('start-select'));
    const attr = await host.page.locator('[data-lan-lineup-issue]').getAttribute('data-lan-lineup-issue');
    const disabled = await start.isDisabled();
    if (issue) await start.evaluate((button) => button.click());
    check(`M2 ${room.format} ${room.fighterCount} 人：開戰條件 ${issue ?? '有效'}`,
      room.lineupIssue === issue && room.canStart === !issue && disabled === Boolean(issue) &&
      (attr || null) === issue && (await host.snap()).screen === 'lan_lobby', { issue, roomIssue: room.lineupIssue, disabled, attr });
  };
  await roomLineup(host, peers, check, { fighters: [0] });
  await assertGate('too_few_fighters');
  await roomLineup(host, peers, check, { fighters: [0, 1] });
  await assertGate(null);
  check('M2 兩人參戰時仍可容納六位觀戰者', (await host.room()).spectatorCount === peers.length - 2);
  if (peers.length === 8) {
    const guestFormats = peers.slice(1).map((p) => p.page.locator('[data-lan-format="team_2v2"]'));
    const disabled = await Promise.all(guestFormats.map((button) => button.isDisabled()));
    await guestFormats[0].evaluate((button) => button.click());
    check('M2 加入方格式鈕為唯讀，點擊後房主格式仍為 ffa',
      disabled.every(Boolean) && (await host.room()).format === 'ffa');
    await roomLineup(host, peers, check, { fighters: [0, 1, 2], format: 'team_2v2', teams: [0, 0, 1] });
    await assertGate('too_few_fighters');
    await roomLineup(host, peers, check, { fighters: [0, 1, 2, 3], format: 'team_2v2', teams: [0, 0, 0, 1] });
    await assertGate('team_size_mismatch');
    await roomLineup(host, peers, check, { fighters: [0, 1, 2, 3], format: 'team_2v2', teams: [0, 0, 1, 1] });
    await assertGate(null);
    await roomLineup(host, peers, check, { fighters: [0, 1, 2, 3, 4, 5], format: 'team_3v3', teams: [0, 0, 0, 1, 1, 1] });
    await assertGate(null);
    await roomLineup(host, peers, check, { fighters: [0, 1, 2, 3, 4, 5, 6, 7], format: 'team_4v4', teams: [0, 0, 0, 0, 1, 1, 1, 1] });
    await assertGate(null);
    await roomSetFormat(host, 'ffa', check, peers);
    const rooms = await Promise.all(peers.map((peer) => peer.room()));
    check('M2 切回大亂鬥會清除隊伍', rooms.every((room) => room.seats.every((row) => row.team === null)));
  }
}

export async function roomSelect(host, peers, check, { picks, stageId, label = '多頁選角' }) {
  const initial = await host.snap();
  const fighters = openSeats(initial.lan.room).filter((seat) => seat.role === 'fighter').map(({ seat }) => seat);
  if (initial.screen === 'lan_lobby') await host.tap(lanAction('start-select'));
  await waitPeers(peers, (s) => s.screen === 'character_select', label, 15000);
  const views = await Promise.all(peers.map(async (peer) => ({
    seats: await peer.page.locator('[data-lan-select-seat][data-role="fighter"]').evaluateAll((nodes) => nodes.map((n) => Number(n.dataset.lanSelectSeat))),
    dossiers: await peer.page.locator('.ui-dossier:visible').count(),
  })));
  check(`${label}：選角名冊只列參戰席位、每頁最多兩個展示欄`,
    views.every((view) => same(view.seats, fighters) && view.dossiers <= 2), views);
  for (const seat of fighters) {
    const peer = peers.find((p) => p.seat === seat);
    const fighter = picks?.[seat] ?? Object.keys(FIGHTER_NAMES)[seat];
    await peer.tap(`.ui-roster-card[data-fighter-id="${fighter}"]`);
    if (peer.hasTouch) await peer.tap(peer.page.getByRole('button', { name: '鎖定我的職業 (F)', exact: true }));
    else await peer.page.keyboard.press('KeyF');
    await waitPeers(peers, (s) => {
      const row = s.lan?.room?.seats[seat];
      return row?.locked && row.fighterId === fighter;
    }, `${label} 席 ${seat} 鎖定 ${fighter}`, 5000);
    if (seat !== fighters.at(-1)) {
      const locks = await Promise.all(peers.map((p) => p.page.locator(`[data-lan-select-seat="${seat}"]`).getAttribute('data-locked')));
      check(`${label}：席 ${seat} 鎖定即時同步`, locks.every((value) => value === 'true'), locks);
    }
  }
  await waitPeers(peers, (s) => s.screen === 'stage_select', label, 15000);
  await host.tap(`.ui-stage-card[data-stage-id="${stageId}"]`);
  await Promise.all(peers.filter((p) => p !== host).map((p) =>
    p.page.locator(`.ui-stage-card.is-selected[data-stage-id="${stageId}"]`).waitFor({ state: 'attached', timeout: 5000 })));
  const readOnly = await Promise.all(peers.filter((p) => p !== host).map((p) =>
    p.page.getByRole('button', { name: /等待房主開戰/ }).isDisabled()));
  check(`${label}：各頁同步場地，加入方等待房主開戰`, readOnly.every(Boolean));
  const started = Date.now();
  await host.tap(host.page.getByRole('button', { name: '進入競技場開戰', exact: true }));
  const loaded = await waitPeers(peers, (s) => s.screen === 'battle' && s.multi !== null, label, 22000);
  const readyMs = Date.now() - started;
  const battle = await waitPeers(peers, (s) => s.phase === 'fighting', `${label} fighting`, 10000);
  check(`${label}：20 s 內全頁開局，參戰席、場地、同步模式與身分吻合`,
    readyMs <= 20000 && battle.every((s, index) => {
      const slot = fighters.indexOf(peers[index].seat);
      return s.stageId === stageId && s.lan.matchId === loaded[0].lan.matchId && s.multi.fighterCount === fighters.length &&
        s.lan.room.syncMode === (peers.length === 2 ? 'lockstep' : 'host_snapshot') &&
        s.multi.eliminated.every((reason) => reason === null) &&
        s.multi.localSlot === (slot < 0 ? null : slot) &&
        same(s.lan.room.seats.filter((row) => row.fighterSlot !== null).map((row) => row.seat), fighters);
    }), { readyMs, fighters, matchId: loaded[0].lan.matchId, stageId });
  if (fighters.length >= 3) {
    check(`${label}：尚未施放技能時，腳底陰影與辨識環各等於存活角色數`,
      battle.every((s) => s.crowd?.blobShadowInstances === fighters.length &&
        s.crowd?.markerInstances === fighters.length && s.crowd.vfx.activeZones === 0),
      battle.map((s) => ({ seat: s.lan.room.selfSeat, shadows: s.crowd?.blobShadowInstances, rings: s.crowd?.markerInstances })));
  }
  return battle;
}

const PERF_WARMUP_MS = 1000;
const PERF_WINDOW_MS = 5000;

export async function roomFight(host, peers, check, {
  durationMs, bots = new Map(), stopWhen, onSample, checkSync = true, label = '房主快照', measure = null,
}) {
  const first = await Promise.all(peers.map((peer) => peer.snap()));
  const lag = [];
  const previous = first.map((s) => s?.lan?.room?.snapshotSeq ?? null);
  const lastPlaybackTick = first.map((s) => s?.tick ?? null);
  const delaySamples = first.slice(1).map((s) => new Set([s?.lan?.room?.interpDelayTicks]));
  const lostPeers = new Map();
  const matchId = first[0]?.lan?.matchId;
  const start = performance.now();
  let advancing = true;
  let playbackMonotonic = true;
  let ended = false;
  let states = first;
  let lastBattle = first[0];
  let sampledAt = start;
  const measurePeer = measure?.peer ?? host;
  const measureIndex = peers.indexOf(measurePeer);
  const perf = measure ? { list: [], frames: [], jsWork: [], start: null, end: null, inputs: 0 } : null;
  try {
    while (performance.now() - start < durationMs) {
      states = await Promise.all(peers.map((peer) => peer.page.isClosed() ? null : peer.snap()));
      for (const [index, state] of states.entries()) {
        if (state?.lan?.room && state.lan.matchId === matchId) continue;
        const seat = peers[index].seat;
        if (!lostPeers.has(seat)) {
          lostPeers.set(seat, { seat, label: peers[index].label, screen: state?.screen ?? null,
            connection: state?.lan?.connectionState ?? null, lastError: state?.lan?.lastError ?? null });
        }
      }
      if (lostPeers.has(host.seat)) break;
      if (states[0].screen === 'battle') {
        lastBattle = states[0];
        sampledAt = performance.now();
      }
      if (checkSync && states[0].screen === 'battle') {
        for (const [i, s] of states.entries()) {
          if (lostPeers.has(peers[i].seat)) continue;
          const seq = s.lan.room.snapshotSeq;
          advancing &&= Number.isInteger(seq) && (previous[i] === null || seq >= previous[i]);
          previous[i] = seq;
          if (i > 0) {
            delaySamples[i - 1].add(s.lan.room.interpDelayTicks);
            playbackMonotonic &&= Number.isInteger(s.tick) && s.tick >= lastPlaybackTick[i];
            lastPlaybackTick[i] = s.tick;
            lag.push(Math.max(0, states[0].lan.room.snapshotSeq - seq));
          }
        }
      }
      if (perf && perf.end === null && !measurePeer.page.isClosed() && performance.now() - start >= PERF_WARMUP_MS) {
        if (perf.start === null) {
          await measurePeer.page.evaluate(() => window.__e2eFrames.startMeasurement());
          perf.start = performance.now();
        }
        if (!lostPeers.has(measurePeer.seat)) perf.list.push(states[measureIndex]);
        if (performance.now() - perf.start >= PERF_WINDOW_MS) {
          const measured = await measurePeer.page.evaluate(() => window.__e2eFrames.finishMeasurement());
          perf.frames = measured.frames;
          perf.jsWork = measured.jsWork;
          perf.end = performance.now();
        }
      }
      if (onSample) await onSample(states);
      if (stopWhen?.(states) || states[0].screen === 'result') {
        ended = true;
        break;
      }
      await Promise.all(peers.map(async (peer, index) => {
        const bot = bots.get(peer);
        if (bot && !lostPeers.has(peer.seat) && states[index]?.phase === 'fighting' && states[index].multi?.eliminated[states[index].multi.localSlot] === null) {
          const key = await bot.step(states[index]);
          if (key) {
            await bot.tapKey(key);
            if (perf && perf.start !== null && perf.end === null) perf.inputs += 1;
          }
        }
      }));
      await sleep(55);
    }
  } finally {
    await Promise.all([...bots.values()].map((bot) => bot.release()));
  }
  const seconds = (sampledAt - start) / 1000;
  const snapshotRate = seconds && lastBattle?.lan?.room ?
    (lastBattle.lan.room.snapshotSeq - first[0].lan.room.snapshotSeq) / seconds : null;
  const tickRate = seconds && lastBattle?.tick !== null ? (lastBattle.tick - first[0].tick) / seconds : null;
  const interpDelayTicks = delaySamples.map((values) => {
    const delays = [...values];
    const valid = delays.every((delay) => Number.isInteger(delay) && delay >= 2 && delay <= 10);
    return { min: valid ? Math.min(...delays) : null, max: valid ? Math.max(...delays) : null, valid };
  });
  const stats = {
    snapshotRate, tickRate, seqLag: { p50: percentile(lag, 0.5), max: Math.max(0, ...lag) },
    interpDelayTicks, advancing, playbackMonotonic, samples: lag.length, ended, lostPeers: [...lostPeers.values()],
  };
  check(`${label}：實戰期間全頁維持預期房間與對局`, lostPeers.size === 0, stats.lostPeers);
  if (checkSync) check(`${label}：≥25 快照/s、≥50 tick/s、序號及播放進度單調、落差 ≤6、插值延遲 2–10 ticks`,
    snapshotRate >= 25 && tickRate >= 50 && advancing && playbackMonotonic && lostPeers.size === 0 &&
    interpDelayTicks.every((delay) => delay.valid) && lag.length > 0 && stats.seqLag.max <= 6, stats);
  if (measure) stats.render = auditCrowdPerf(measurePeer, check, { ...measure, samples: perf });
  return stats;
}

export async function roomSyncProbe(host, peers, check, label = '多人同步') {
  const guest = peers.find((peer) => peer !== host && !peer.hasTouch) ?? peers[1];
  const start = (await host.snap()).tick;
  if (guest.hasTouch) await guest.tap('.hud-pause-trigger');
  else await guest.page.keyboard.press('Escape');
  const localMenu = await guest.page.locator('.ui-pause-overlay:not(.is-hidden)').isVisible();
  await host.waitFor((s) => s.tick >= start + 15, '加入方暫停選單期間房主繼續', 3000);
  check(`${label}：加入方只開本機選單`, localMenu && !(await host.snap()).paused);
  await guest.tap(guest.page.getByRole('button', { name: '繼續對戰', exact: true }));
  if (host.hasTouch) await host.tap('.hud-pause-trigger');
  else await host.page.keyboard.press('Escape');
  await waitPeers(peers, (s) => s.paused, '房主暫停同步', 5000);
  await sleep(500);
  const [authority, ...replicas] = await Promise.all(peers.map((peer) => peer.snap()));
  const errors = replicas.map((s) => ({
    hp: same(s.multi.hp, authority.multi.hp), eliminated: same(s.multi.eliminated, authority.multi.eliminated),
    targetSlots: same(s.multi.targetSlots, authority.multi.targetSlots),
    maxPositionError: Math.max(...s.fighterDetail.map((f, i) =>
      Math.hypot(f.x - authority.fighterDetail[i].x, f.y - authority.fighterDetail[i].y, f.z - authority.fighterDetail[i].z))),
  }));
  check(`${label}：暫停 500 ms 後血量、淘汰與鎖定一致，前兩位位置誤差 ≤0.05 m`,
    errors.every((e) => e.hp && e.eliminated && e.targetSlots && e.maxPositionError <= 0.05), errors);
  await host.tap(host.page.getByRole('button', { name: '繼續對戰', exact: true }));
  await waitPeers(peers, (s) => !s.paused, '房主恢復同步', 5000);
  return errors;
}

export async function auditRoomInputLatency(host, actor, observer, check) {
  const targets = [host, observer];
  const [fromHost, fromObserver] = await Promise.all(targets.map((p) => p.snap()));
  const start = performance.now();
  await actor.page.keyboard.down('KeyD');
  try {
    const [authority, replica] = await Promise.all(targets.map(async (peer, i) => {
      const base = [fromHost, fromObserver][i].fighterDetail[1];
      const seen = await peer.waitFor((s) => Math.hypot(s.fighterDetail[1].x - base.x, s.fighterDetail[1].z - base.z) > 0.05,
        '觀察到遠端席 1 的位移', 1500, 10);
      return { elapsedMs: performance.now() - start, delay: seen.lan.room.interpDelayTicks };
    }));
    const latency = { host: authority.elapsedMs, observer: replica.elapsedMs, interpDelayTicks: replica.delay };
    check('M3 遠端 D 鍵位移：房主 ≤400 ms、第三方 ≤400 ms＋當下插值延遲',
      latency.host <= 400 && Number.isInteger(replica.delay) && replica.delay >= 2 && replica.delay <= 10 &&
      latency.observer <= 400 + replica.delay * 16.7, latency);
    return latency;
  } finally {
    await actor.page.keyboard.up('KeyD');
  }
}

export async function auditTargetSwitch(peer, host, check, { via }) {
  const slot = (await peer.multi()).localSlot;
  const before = (await host.multi()).targetSlots[slot];
  let wanted = null;
  if (via === 'key') await peer.keys().hold('KeyE', 80);
  if (via === 'pad') {
    await peer.page.evaluate(() => window.__e2ePads.connect(0));
    try {
      await sleep(100);
      await peer.page.evaluate(() => window.__e2ePads.button(0, 10, true));
      await sleep(100);
      await peer.page.evaluate(() => window.__e2ePads.button(0, 10, false));
    } finally {
      await peer.page.evaluate(() => window.__e2ePads.disconnect(0));
    }
  }
  if (via === 'touch') await peer.tap(`[data-lan-action="target-cycle"]:visible`);
  if (via === 'minibar') {
    const multi = await host.multi();
    wanted = multi.hp.findIndex((_, i) => i !== before && validTarget(multi, slot, i));
    await peer.tap(`[data-lan-minibar="${wanted}"]`);
  }
  const s = await host.waitFor((x) => x.multi?.targetSlots[slot] !== before, `${via} 切換鎖定`, 3000);
  const target = s.multi.targetSlots[slot];
  check(`席 ${peer.seat} ${via}：房主見鎖定有效敵人`,
    validTarget(s.multi, slot, target) && (wanted === null || wanted === target), { before, target, wanted });
}

export async function auditRoomLayout(peer, check, label, selectors, { scrollable = false } = {}) {
  const data = await peer.page.evaluate(({ selectors, scrollable }) => {
    const documentWidth = document.documentElement.clientWidth;
    const elements = [...document.querySelectorAll(selectors.join(','))].filter((node) =>
      node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden');
    const bounds = elements.map((node) => ({ node, rect: node.getBoundingClientRect() }));
    const outside = bounds.filter(({ rect }) => rect.left < -1 || rect.right > documentWidth + 1 ||
      (!scrollable && (rect.top < -1 || rect.bottom > innerHeight + 1)));
    const boxes = bounds.map(({ node, rect }) => {
      let { left, top, right, bottom } = rect;
      for (let parent = node.parentElement; parent; parent = parent.parentElement) {
        const style = getComputedStyle(parent);
        const clip = parent.getBoundingClientRect();
        if (style.overflowX !== 'visible') {
          left = Math.max(left, clip.left + parent.clientLeft);
          right = Math.min(right, clip.left + parent.clientLeft + parent.clientWidth);
        }
        if (style.overflowY !== 'visible') {
          top = Math.max(top, clip.top + parent.clientTop);
          bottom = Math.min(bottom, clip.top + parent.clientTop + parent.clientHeight);
        }
      }
      return { node, rect: { left, top, right, bottom } };
    }).filter(({ rect }) => rect.right > rect.left && rect.bottom > rect.top);
    const overlap = [];
    for (const [i, a] of boxes.entries()) {
      for (const b of boxes.slice(i + 1)) {
        if (a.node.contains(b.node) || b.node.contains(a.node)) continue;
        if (Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left) > 1 &&
            Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top) > 1) {
          overlap.push([a.node.outerHTML.slice(0, 120), b.node.outerHTML.slice(0, 120)]);
        }
      }
    }
    return { total: boxes.length, overflow: document.documentElement.scrollWidth - documentWidth,
      outside: outside.map(({ node }) => node.outerHTML.slice(0, 120)), overlap };
  }, { selectors, scrollable });
  check(`${label}：零溢位與元件重疊`, data.total > 0 && data.overflow <= 1 && data.outside.length === 0 && data.overlap.length === 0, data);
}

export async function auditCrowdHud(peer, check, { mobile = peer.isMobile } = {}) {
  const multi = await peer.multi();
  const bars = await peer.page.locator('[data-lan-minibar]').evaluateAll((nodes) =>
    nodes.map((n) => ({ slot: Number(n.dataset.lanMinibar), team: n.dataset.team, state: n.dataset.state })));
  const layout = multi.localSlot === null ? 'spectator' : 'crowd';
  check(`${peer.label}：${layout} HUD 的迷你血條與隊色符合名單`,
    await peer.page.locator(`[data-lan-hud-layout="${layout}"]`).isVisible() &&
    bars.length === multi.fighterCount &&
    bars.every((b) => b.team === (multi.teams ? (multi.teams[b.slot] ? 'b' : 'a') : '') &&
      b.state === (multi.eliminated[b.slot] ?? 'alive')), { bars, multi });
  if (mobile) {
    const selectors = ['[data-lan-local-panel]', '[data-lan-target-panel]', '[data-lan-minibar]', '[data-lan-spectator-bar]'];
    if (layout === 'crowd') {
      selectors.push('.ui-touch-stick-zone', '[data-touch-button]', '[data-lan-action="target-cycle"]');
      const [sticks, buttons, cycle] = await Promise.all(selectors.slice(-3).map((selector) => peer.page.locator(`${selector}:visible`).count()));
      check(`${peer.label}：參戰顯示搖桿、9 顆戰鬥鍵及目標切換`, sticks === 1 && buttons === 9 && cycle === 1, { sticks, buttons, cycle });
    }
    await auditRoomLayout(peer, check, `${peer.label} 戰鬥 HUD`, selectors);
    await auditMobileBackdrop(peer, check, `${peer.label} 戰鬥 HUD`);
  }
}

export async function auditSpectatorBar(peer, check, { mobile = peer.isMobile } = {}) {
  const controls = peer.page.locator('[data-lan-spectator-bar]');
  const touchMatches = await peer.page.locator('.ui-touch-stick-zone:visible, [data-touch-button]:visible').count();
  check(`${peer.label}：觀戰視角列顯示 5 項功能且隱藏觸控戰鬥鍵`,
    await controls.isVisible() && await controls.locator('button:visible').count() === 5 && (!mobile || touchMatches === 0));
  const read = async (expected) => (await peer.waitFor((s) => s.camera?.spectatorMode === expected, `觀戰 ${expected}`, 2500)).camera;
  await peer.tap(lanAction('spectate-overview'));
  const overview = await read('overview');
  await peer.tap(lanAction('spectate-follow'));
  const follow = await read('follow');
  const living = (await peer.multi()).eliminated.flatMap((reason, slot) => reason === null ? [slot] : []);
  await peer.tap(lanAction('spectate-next'));
  const next = await read('follow');
  await peer.tap(lanAction('spectate-prev'));
  const prev = await read('follow');
  await peer.tap(lanAction('spectate-auto'));
  const auto = await read('auto');
  check(`${peer.label}：鳥瞰、跟隨、上／下一位與自動焦點可操作`,
    overview.followSlot === null && living.includes(follow.followSlot) && prev.followSlot === follow.followSlot &&
    next.followSlot === living[(living.indexOf(follow.followSlot) + 1) % living.length], { overview, follow, next, prev, auto });
  return auto;
}

export async function roomDisconnect(host, peer, check, { mode = 'leave', role = 'fighter', survivors } = {}) {
  const slot = (await host.room()).seats[peer.seat].fighterSlot;
  const before = await host.snap();
  const final = survivors !== undefined;
  const timeout = mode === 'close' ? 12000 : 6000;
  let elimination;
  let outcome;
  const start = await triggerRoomExit(peer, mode, () => {
    // Install the observers immediately before departure, after the pause menu is ready.
    elimination = host.waitFor((s) => role === 'spectator'
      ? s.lan?.room?.seats[peer.seat]?.state === 'empty'
      : s.multi?.eliminated[slot] === 'disconnect', `席 ${peer.seat} 離場`, timeout, 20)
      .then((state) => ({ state, at: Date.now() }));
    outcome = final ? Promise.all(survivors.map(async (survivor) => {
      await survivor.waitFor((s) => s.screen === 'result' && s.multi?.eliminated[slot] === 'disconnect',
        '最後一人／隊提前結算', timeout, 20);
      return { seat: survivor.seat, at: Date.now() };
    })) : null;
    void elimination.catch(() => {});
    void outcome?.catch(() => {});
  });
  const { state: after, at: eliminatedAt } = await elimination;
  const elapsedMs = eliminatedAt - start;
  check(`席 ${peer.seat} ${mode}：${role} 離場時保留房間且斷線時間符合門檻`,
    checkDisconnectWindow(elapsedMs, mode) && (role === 'spectator' || after.lan.room.seats[peer.seat].state === 'closed') &&
    (final || after.screen === 'battle') && (mode !== 'close' || after.lan.room.notice?.event === 'timeout'), { slot, elapsedMs, role, final, tick: after.tick });
  let results;
  if (outcome) {
    results = (await outcome).map(({ seat, at }) => ({ seat, elapsedMs: Math.max(0, at - eliminatedAt) }));
    check('最後一人／隊淘汰後，所有留房頁在 1 s 內結算',
      results.length > 0 && results.every((result) => result.elapsedMs <= 1000), results);
  } else {
    await host.waitFor((s) => s.tick > after.tick + 10 && s.lan.room.snapshotSeq > before.lan.room.snapshotSeq,
      '單端退出後房主繼續廣播', 2000);
  }
  if (mode === 'leave') {
    const pc = await peer.pc();
    check(`席 ${peer.seat} 離房後 PC 無殘留`, pc.created === pc.closed, { created: pc.created, closed: pc.closed });
  }
  return { slot, seat: peer.seat, role, mode, elapsedMs, results };
}

export async function auditStandings(peers, check, { expect = {}, label = '多頁結算' } = {}) {
  const states = await waitPeers(peers, (s) => s.screen === 'result' && s.multi !== null, label, 25000);
  const keys = ['hp', 'eliminated', 'placements', 'winner', 'winnerTeam'];
  const result = Object.fromEntries(keys.map((key) => [key, states[0].multi[key]]));
  const views = await Promise.all(peers.map((peer) => peer.page.evaluate(() => ({
    rows: [...document.querySelectorAll('[data-lan-standing]')].map(({ dataset }) =>
      ({ slot: Number(dataset.lanStanding), placement: Number(dataset.placement), reason: dataset.reason || null })),
    team: document.querySelector('[data-lan-winner-team]')?.dataset.lanWinnerTeam ?? null,
  }))));
  const expectedRows = states[0].multi.fighterCount;
  check(`${label}：各頁血量、淘汰、排名、勝者與名次 DOM 全部一致`,
    states.every((s) => keys.every((key) => same(s.multi[key], result[key]))) &&
    views.every((v) => same(v, views[0]) && v.rows.length === expectedRows &&
      v.rows.every((r) => r.reason === result.eliminated[r.slot])) &&
    Object.entries(expect).every(([key, value]) => same(result[key], value)), { result, view: views[0], expect });
  if (result.winnerTeam !== null) check(`${label}：勝隊 DOM 與快照一致`, views.every((v) => v.team === (result.winnerTeam === 0 ? 'a' : 'b')));
  return { ...result, rows: views[0].rows };
}

export async function roomRotate(host, peers, check, { roles = {}, decision }) {
  await auditHostResultControls(host, peers, check, 'M7 賽後流程');
  const before = await Promise.all(peers.map((peer) => peer.pc()));
  for (const [seat, role] of Object.entries(roles)) {
    await roomSetRole(peers.find((p) => p.seat === Number(seat)), role);
  }
  const choices = {
    rematch: ['再戰一場', 'battle'], reselect_fighters: ['重新選角', 'character_select'], return_room: ['回房間大廳', 'lan_lobby'],
  };
  const [button, screen] = choices[decision];
  await host.tap(host.page.getByRole('button', { name: button, exact: true }));
  const states = await waitPeers(peers, (s) => s.screen === screen && (screen !== 'battle' || s.phase === 'fighting'), button, 22000);
  const after = await Promise.all(peers.map((peer) => peer.pc()));
  check(`M7 ${button}：全頁角色同步，連線持續使用`,
    after.every((pc, i) => pc.created === before[i].created && pc.closed === before[i].closed) &&
    states.every((s) => Object.entries(roles).every(([seat, role]) => s.lan.room.seats[seat].role === role)) &&
    (decision !== 'return_room' || states.every((s) => s.lan.room.phase === 'lobby' && s.lan.room.seats.every((row) => row.state !== 'closed'))));
  return states;
}

function auditCrowdPerf(peer, check, { label, baseline2p, budget, samples, baseline = false }) {
  const durationMs = samples.start !== null && samples.end !== null ? samples.end - samples.start : 0;
  check(`${label}：對戰暖機 1 s 後，有 ≥5 s 渲染樣本與持續實際按鍵`,
    durationMs >= PERF_WINDOW_MS && samples.list.length > 1 && samples.inputs > 0 &&
    samples.list.every((s) => s?.phase === 'fighting'), { durationMs, samples: samples.list.length, inputs: samples.inputs });
  if (samples.list.length === 0) return { durationMs, inputs: samples.inputs, samples: 0 };
  const peak = samples.list.reduce((max, sample) => sample.render.calls > max.render.calls ? sample : max);
  const frames = samples.frames;
  const stats = {
    durationMs, inputs: samples.inputs, samples: samples.list.length,
    avgFps: frames.length * 1000 / frames.reduce((sum, frame) => sum + frame, 0), p95Ms: percentile(frames, 0.95),
    calls: Math.max(...samples.list.map((s) => s.render.calls)), triangles: Math.max(...samples.list.map((s) => s.render.triangles)),
    frames: frames.length, quality: samples.list[0].quality,
    jsFrameWork: {
      samples: samples.jsWork.length,
      p50Ms: percentile(samples.jsWork, 0.5), p95Ms: percentile(samples.jsWork, 0.95),
      maxMs: samples.jsWork.length ? Math.max(...samples.jsWork) : null,
      atLeast16ms: samples.jsWork.filter((duration) => duration >= 16).length,
    },
    vfxAtPeakCalls: peak.crowd?.vfx ?? null,
  };
  if (baseline) {
    check(`${label}：2P 使用 duel，且無腳底假陰影`,
      samples.list.every((s) => s.crowd?.tier === 'duel' && s.crowd.blobShadowInstances === 0));
    return stats;
  }
  if (budget.avgFps !== undefined) {
    check(`${label}：JavaScript 回呼 p95 < 16 ms`,
      stats.jsFrameWork.samples > 0 && stats.jsFrameWork.p95Ms < 16, stats.jsFrameWork);
  }
  check(`${label}：多人畫面幀率、p95、繪圖呼叫與三角面符合預算`,
    frames.length > 0 && stats.jsFrameWork.samples > 0 && stats.calls <= budget.calls && stats.triangles <= budget.triangles &&
    (budget.avgFps === undefined || stats.avgFps >= budget.avgFps && stats.p95Ms <= budget.p95Ms) &&
    samples.list.every((s) => s.screen === 'battle' && !s.contextLost), { ...stats, budget });
  const markerSamples = samples.list.flatMap(({ crowd, multi }) => crowd && multi ? [{
    living: multi.eliminated.filter((reason) => reason === null).length,
    shadows: crowd.blobShadowInstances, rings: crowd.markerInstances, zones: crowd.vfx.activeZones,
  }] : []);
  const violations = samples.list.flatMap((s) => {
    if (!s.crowd || !s.camera || !s.multi) return ['缺多人快照'];
    const { profile, fighterCount: n, vfx } = s.crowd;
    const tier = n <= 4 ? 'squad' : 'crowd';
    const low = s.quality === 'low';
    const live = s.multi.eliminated.filter((x) => x === null).length;
    const focus = s.camera.focusSlots.length;
    return [
      s.crowd.tier !== tier && 'tier',
      (profile.characterCastShadow !== false || !profile.blobShadows || s.crowd.blobShadowInstances > live || s.crowd.markerInstances !== s.crowd.blobShadowInstances) && '影子／辨識環',
      (profile.nonFocusSkeletonHz !== 30 || focus > 3 || s.crowd.occlusionRays > 3) && '骨架節流／遮擋',
      (s.crowd.skeletonUpdates > focus + Math.ceil((n - focus) / 2)) && '骨架更新量',
      (tier === 'crowd' && live === n && s.crowd.reducedDetailRigs < n - focus) && '細節減量',
      (tier === 'squad' && (low || peer.isMobile) && live > focus && s.crowd.reducedDetailRigs === 0) && 'squad 次要網格減量',
      Math.abs(profile.vfxEmissionScale - (tier === 'squad' ? 0.7 : 0.45) * (low || peer.isMobile ? 0.7 : 1)) > 1e-6 && 'VFX 倍率',
      (vfx.activeParticles > { low: 80, medium: 120, high: 160 }[s.quality] || vfx.activeZones > 12 || vfx.activeBeams > 10) && 'VFX 池',
      (profile.sameCueMinIntervalMs !== (tier === 'squad' ? 50 : 80) || profile.maxConcurrentVoices !== 8) && '音效上限',
    ].filter(Boolean);
  });
  check(`${label}：B4 結構性降載`, violations.length === 0, {
    violations: [...new Set(violations)],
    markerMismatches: markerSamples.filter((sample) => sample.shadows > sample.living || sample.shadows !== sample.rings).slice(0, 5),
  });
  const n = samples.list[0].multi?.fighterCount;
  if (baseline2p) {
    const delta = { calls: stats.calls - baseline2p.calls, triangles: stats.triangles - baseline2p.triangles };
    check(`${label}：同頁同畫質相對 2P 的 GPU 規模增量受控`, stats.quality === baseline2p.quality &&
      delta.calls <= (n - 2) * 8 + 2 && delta.triangles <= (n - 2) * 22214, delta);
  }
  return stats;
}

export class RoomPageResourceError extends Error {
  constructor(cause) {
    super('多頁瀏覽器資源不足', { cause });
  }
}

export function roomPageResourceError(error, peers, browser) {
  if (error instanceof RoomPageResourceError) return error;
  if (peers.some((peer) => peer.issues.crashes?.length) || !browser.isConnected() ||
      /(?:out of memory|ENOMEM|resource temporarily unavailable|browserContext\.newPage: Target page, context or browser has been closed)/i.test(String(error))) {
    return new RoomPageResourceError(error);
  }
  return error;
}

export async function openRoomPeers(browser, url, configs, options = {}) {
  const peers = [];
  let owner = browser;
  try {
    for (const [seat, config] of configs.entries()) {
      const { browser: isolatedBrowser, ...device } = config;
      owner = isolatedBrowser ?? browser;
      const peer = await createPeer(owner, { origin: url, label: `房間席 ${seat}`, ...options, ...device, seatHint: seat });
      peers.push(peer);
      await peer.page.goto(url, { waitUntil: 'domcontentloaded' });
      await peer.waitFor((s) => s.screen === 'title', '載入標題', 30000);
    }
    return peers;
  } catch (error) {
    const cause = roomPageResourceError(error, peers, owner);
    await Promise.all(peers.map((peer) => peer.close()));
    throw cause;
  }
}

export async function disbandRoom(host, peers, check) {
  const connected = peers.filter((peer) => peer !== host && !peer.page.isClosed());
  const active = [];
  for (const peer of connected) {
    if ((await peer.room())?.selfSeat !== undefined && (await peer.lan())?.lobbyStep === 'room') active.push(peer);
  }
  const started = Date.now();
  await triggerRoomExit(host, 'host_leave');
  const failed = await waitPeers(active, (s) => s.lan?.lastError === 'room_host_left' && s.lan?.lobbyStep === 'failed',
    '房主離開，全頁回失敗面板', 5000);
  const elapsedMs = Date.now() - started;
  check(`房主離開：${active.length} 頁在 3 s 內顯示 room_host_left`, failed.length > 0 && elapsedMs <= 3000 &&
    (await Promise.all(active.map((peer) => peer.page.locator('[data-lan-error]').first().isVisible()))).every(Boolean), { elapsedMs });
  for (const peer of active.filter((p) => p.isMobile)) await auditMobileBackdrop(peer, check, `${peer.label} 失敗面板`);
}

export async function auditTeamBattle(host, peers, check, {
  teams, durationMs, label, activeTeam = 0, checkFriendly = true, onSample, measure = null,
}) {
  const initial = await host.multi();
  const bots = new Map(peers.flatMap((p) => {
    const slot = p.seat;
    if (slot >= initial.fighterCount || (activeTeam !== null && teams[slot] !== activeTeam)) return [];
    return [[p, createLanKeyboardBot(p, undefined, 417 + p.seat, {
      aggressive: true, openingMove: checkFriendly && slot < 2 ? SOLO_KEYS.s1 : null,
    })]];
  }));
  const friend = [];
  const enemy = [];
  let targetViolations = 0;
  const hotOilAndWater = { zones: 0, beams: 0 };
  const stats = await roomFight(host, peers, check, {
    durationMs, bots, label, measure,
    async onSample(states) {
      const m = states[0].multi;
      if (!m) return;
      const vfx = states[0].crowd?.vfx;
      if (vfx) {
        hotOilAndWater.zones = Math.max(hotOilAndWater.zones, vfx.activeZones);
        hotOilAndWater.beams = Math.max(hotOilAndWater.beams, vfx.activeBeams);
      }
      for (const [slot, target] of m.targetSlots.entries()) {
        if (m.eliminated[slot] === null && !validTarget(m, slot, target)) targetViolations += 1;
      }
      friend.push(m.hp.reduce((sum, hp, slot) => sum + (teams[slot] === activeTeam ? hp : 0), 0));
      enemy.push(m.hp.reduce((sum, hp, slot) => sum + (teams[slot] !== activeTeam ? hp : 0), 0));
      if (onSample) await onSample(states);
    },
  });
  check(`${label}：存活角色的鎖定目標屬於敵隊`, targetViolations === 0, { targetViolations });
  if (checkFriendly) {
    const hp = { friendlyStart: friend[0], friendlyMin: Math.min(...friend), enemyStart: enemy[0], enemyMin: Math.min(...enemy) };
    check(`${label}：含區域與投射物攻擊，同隊 HP 全程不減、敵隊 HP 下降`,
      hp.friendlyMin === hp.friendlyStart && hp.enemyMin < hp.enemyStart &&
      hotOilAndWater.zones > 0 && hotOilAndWater.beams > 0, { ...hp, ...hotOilAndWater });
    stats.hp = hp;
  }
  return stats;
}

async function inspectDisconnect(host, remaining, check, record, { clearArena = false } = {}) {
  const { seat, slot } = record;
  const states = await waitPeers(remaining, (s) => s.multi?.eliminated[slot] === 'disconnect', `席 ${seat} 淘汰同步`, 5000);
  const markers = await Promise.all(remaining.map(async (p) => {
    const layout = (await p.multi()).localSlot;
    return layout === null || await p.page.locator(`[data-lan-minibar="${slot}"]`).getAttribute('data-state') === 'disconnect';
  }));
  check(`M4 席 ${seat}：斷線名冊、迷你血條與假陰影同步縮減`, markers.every(Boolean) &&
    states.every((s) => {
      const living = s.multi.eliminated.filter((reason) => reason === null).length;
      return s.lan.room.seats[seat].state === 'closed' && s.crowd.blobShadowInstances === s.crowd.markerInstances &&
        (clearArena ? s.crowd.blobShadowInstances === living : s.crowd.blobShadowInstances <= living);
    }));
}

export async function runDesktopRoom(browser, url, check, {
  quick = false, options = {}, measurementBrowser = browser,
  budget = { avgFps: 55, p95Ms: 20, calls: 120, triangles: 250000 },
  onProgress = () => {}, report = { pairing: [], perf: {}, disconnects: [], standings: [], leaks: [] },
} = {}) {
  const configs = [{ browser: measurementBrowser }, {}, ...Array.from({ length: 6 }, () => ({ light: true }))];
  const peers = await openRoomPeers(browser, url, configs, options);
  const [host, first, second, observer] = peers;
  if (measurementBrowser !== browser) {
    check('B2 房主是量測瀏覽器的唯一頁面，7 位陪測者使用另一個瀏覽器',
      host.ctx.browser() === measurementBrowser && measurementBrowser.contexts().flatMap((ctx) => ctx.pages()).length === 1 &&
      peers.slice(1).every((peer) => peer.ctx.browser() === browser));
  }
  const stageId = 'coffee_roastery';
  const picks = ['chef', 'firefighter', 'boxer', 'barista', 'lumberjack', 'mechanic', 'courier', 'police'];
  let baselineGL;
  const botsFor = (actors, seed = 80) => new Map(actors.map((p) => [p, createLanKeyboardBot(p, undefined, seed + p.seat, { aggressive: true })]));
  try {
    onProgress('B1：同頁、同場地、同畫質 2P 基準');
    await lanConnect(host, first, { check, label: 'B1 多人量測對照', testWrongRole: false });
    await lanSelect(host, first, check, { hostFighter: picks[0], guestFighter: picks[1], stageId, label: 'B1' });
    const baseline = await roomFight(host, [host, first], check, {
      durationMs: 6400, bots: botsFor([host, first]), checkSync: false, measure: { label: 'B1 桌機 2P', baseline: true },
    });
    report.perf.baseline2p = baseline.render;
    report.disconnects.push(await auditLanDisconnect(host, first, check, { label: 'B1 回大廳' }));
    // A first battle initializes renderer-wide resources retained throughout the page lifetime.
    await host.tap(lanAction('reset'));
    await host.tap(lanAction('back'));
    await host.tap(host.page.getByRole('button', { name: '← 返回標題', exact: true }));
    await host.waitFor((s) => s.screen === 'title', 'B1 暖機後的標題基準', 5000);
    baselineGL = await host.gl();
    report.baselineGL = baselineGL;
    onProgress('M1：8 席逐席配對');
    report.pairing = await roomAssemble(host, peers.slice(1), check);
    const otherSeats = await Promise.all(peers.slice(1, -1).map((p) => p.pc()));
    const last = peers.at(-1);
    await host.tap(`[data-lan-seat="7"] ${lanAction('release-seat')}`);
    await host.waitFor((s) => s.lan.room.seats[7].state === 'empty', '釋放席 7', 3000);
    await last.waitFor((s) => s.lan?.lobbyStep === 'failed', '席 7 收到釋放', 3000);
    report.pairing.push({ seat: 7, ...await roomPairSeat(host, last, 7, { check, label: 'M1 釋放後重配席 7' }) });
    const remainingPc = await Promise.all(peers.slice(1, -1).map((p) => p.pc()));
    check('M1 釋放、重配席 7 不影響其他 6 頁', remainingPc.every((pc, i) => pc.created === otherSeats[i].created));
    await auditRoomRoster(peers, check);
    await auditLineupGate(host, peers, check);

    onProgress('M3/M6：3 人大亂鬥與 5 位觀戰');
    await roomLineup(host, peers, check, { fighters: [0, 1, 2] });
    await roomSelect(host, peers, check, { picks, stageId, label: 'M3' });
    await Promise.all(peers.map((p) => auditCrowdHud(p, check)));
    const auto = await auditSpectatorBar(observer, check);
    report.inputLatencyMs = await auditRoomInputLatency(host, first, observer, check);
    await auditTargetSwitch(host, host, check, { via: 'key' });
    await auditTargetSwitch(first, host, check, { via: 'pad' });
    await auditTargetSwitch(second, host, check, { via: 'minibar' });
    for (const actor of [host, first]) {
      const target = actor === host ? 1 : 0;
      if ((await host.multi()).targetSlots[actor.seat] !== target) {
        await actor.tap(`[data-lan-minibar="${target}"]`);
        await host.waitFor((s) => s.multi.targetSlots[actor.seat] === target, '交戰者互相鎖定', 3000);
      }
    }
    report.convergence = await roomSyncProbe(host, peers, check, 'M3');
    let changedFocus = false;
    report.snapshot = await roomFight(host, peers, check, {
      durationMs: 6400, bots: botsFor(peers.slice(0, 3)), label: 'M3',
      measure: { label: 'B2 桌機 3 人', baseline2p: report.perf.baseline2p, budget },
      onSample(states) {
        changedFocus ||= states[3]?.camera?.followSlot != null && states[3].camera.followSlot !== auto.followSlot;
      },
    });
    report.perf.ffa3 = report.snapshot.render;
    check('M6 自動視角於 8 s 內依實戰事件切換焦點', changedFocus);
    if (!quick) {
      let playerBecameSpectator = false;
      await roomFight(host, peers, check, {
        durationMs: 135000, bots: botsFor(peers.slice(0, 3), 421), checkSync: false,
        onSample(states) {
          playerBecameSpectator ||= states.slice(0, 3).some((s) =>
            s?.camera?.localEliminated && s.camera.role === 'spectator' && s.camera.spectatorMode === 'follow');
        },
      });
      check('M6 本機角色被 KO 後自動轉為跟隨觀戰', playerBecameSpectator);
      const natural = await auditStandings(peers, check, { label: 'M3 自然 KO' });
      check('M3 自然 KO 產生 1–3 唯一名次', natural.eliminated.filter((e) => e === 'ko').length === 2 &&
        same(natural.rows.map((row) => row.placement).sort(), [1, 2, 3]), natural);
      report.standings.push(natural);
      await roomRotate(host, peers, check, { decision: 'rematch' });
      await auditCrowdHud(first, check);
      // 以最後存活者結算，保持觀戰者連線並實際使用賽後換位。
    }
    let remaining = peers.filter((p) => p !== second && p !== first);
    await observer.tap(lanAction('spectate-follow'));
    for (let step = 0; (await observer.camera()).followSlot !== 2 && step < 3; step += 1) {
      await observer.tap(lanAction('spectate-next'));
    }
    check('M6 觀戰者先跟隨即將離場的席 2', (await observer.camera()).followSlot === 2);
    const firstDrop = await roomDisconnect(host, second, check);
    report.disconnects.push(firstDrop);
    await inspectDisconnect(host, peers.filter((p) => p !== second), check, firstDrop);
    check('M6 跟隨對象離場後鏡頭跟隨其他存活者',
      (await observer.camera()).followSlot !== 2 && (await observer.camera()).followSlot !== null);
    report.disconnects.push(await roomDisconnect(host, first, check, { survivors: remaining }));
    report.standings.push(await auditStandings(remaining, check, { expect: { winner: 0 } }));
    await roomRotate(host, remaining, check, { roles: { 0: 'spectator', 3: 'fighter', 4: 'fighter' }, decision: 'reselect_fighters' });
    await roomSelect(host, remaining, check, { picks, stageId, label: 'M7 房主觀戰' });
    check('M7 房主觀戰，兩名加入方以 host_snapshot 參戰',
      (await host.camera()).role === 'spectator' && (await host.room()).syncMode === 'host_snapshot');
    await auditSpectatorBar(host, check);
    remaining = remaining.filter((p) => p !== peers[4]);
    report.disconnects.push(await roomDisconnect(host, peers[4], check, { survivors: remaining }));
    await auditStandings(remaining, check);
    await roomRotate(host, remaining, check, { decision: 'return_room' });
    for (const p of [first, second, peers[4]]) {
      report.pairing.push({ seat: p.seat, ...await roomPairSeat(host, p, p.seat, { check, label: 'M7 回補空席' }) });
    }

    onProgress('M4：4 人大亂鬥與多端離線');
    await roomLineup(host, peers, check, { fighters: [0, 1, 2, 3] });
    await roomSelect(host, peers, check, { picks, stageId, label: 'M4' });
    const replay = [peers[3], peers[7], peers[2], peers[1]];
    remaining = [...peers];
    for (const [i, peer] of replay.entries()) {
      remaining = remaining.filter((p) => p !== peer);
      const record = await roomDisconnect(host, peer, check, { role: i === 1 ? 'spectator' : 'fighter',
        mode: i === 1 || i === 2 ? 'close' : 'leave', survivors: i === 3 ? remaining : undefined });
      report.disconnects.push(record);
      if (i === 0 || i === 2) await inspectDisconnect(host, remaining, check, record, { clearArena: true });
    }
    const dropped = await auditStandings(remaining, check, { expect: { winner: 0, eliminated: [null, 'disconnect', 'disconnect', 'disconnect'] }, label: 'M4' });
    check('M4 越晚淘汰名次越前', same(dropped.rows.map((r) => [r.slot, r.placement]), [[0, 1], [1, 2], [2, 3], [3, 4]]), dropped.rows);
    report.standings.push(dropped);
    await roomRotate(host, remaining, check, { decision: 'return_room' });
    for (const p of replay) {
      const seat = p.seat;
      if (p.page.isClosed()) {
        await finalizePeer(p, check);
        await p.close();
        peers[seat] = await createPeer(browser, { origin: url, ...options, ...configs[seat], seatHint: seat, label: `房間補席 ${seat}` });
        await peers[seat].page.goto(url, { waitUntil: 'domcontentloaded' });
        await peers[seat].waitFor((s) => s.screen === 'title', '補席標題', 30000);
      }
      report.pairing.push({ seat, ...await roomPairSeat(host, peers[seat], seat, { check, label: 'M4 回補空席' }) });
    }

    onProgress('M5：2v2、3v3、4v4 與 8 人效能');
    for (const size of [2, 3, 4]) {
      const num = size * 2;
      const label = `M5 ${size}v${size}`;
      const fighters = peers.slice(0, num).map((p) => p.seat);
      const teams = fighters.map((slot) => slot < size ? 0 : 1);
      await roomLineup(host, peers, check, { fighters, teams, format: `team_${size}v${size}` });
      await roomSelect(host, peers, check, { picks, stageId, label });
      await Promise.all(peers.map((p) => auditCrowdHud(p, check)));
      report.perf[`team${size}`] = await auditTeamBattle(host, peers, check, {
        teams, durationMs: quick || size === 3 ? 6400 : 8200, label, activeTeam: size < 4 ? 0 : null, checkFriendly: size < 4,
        measure: size === 4 ? { label: 'B2 桌機 8 人', baseline2p: report.perf.baseline2p, budget } : null,
      });
      if (size === 4) await roomSyncProbe(host, peers, check, label);
      remaining = [...peers];
      for (const [i, p] of peers.slice(size, num).entries()) {
        const mode = size === 4 && i === size - 1 ? 'close' : 'leave';
        remaining = remaining.filter((peer) => peer !== p);
        report.disconnects.push(await roomDisconnect(host, p, check, { survivors: i === size - 1 ? remaining : undefined, mode }));
      }
      report.standings.push(await auditStandings(remaining, check, { expect: { winnerTeam: 0 }, label }));
      await roomRotate(host, remaining, check, { decision: 'return_room' });
      for (const p of peers.slice(size, num)) {
        const seat = p.seat;
        if (p.page.isClosed()) {
          await finalizePeer(p, check);
          await p.close();
          peers[seat] = await createPeer(browser, { origin: url, ...options, ...configs[seat], seatHint: seat, label: `房間再補席 ${seat}` });
          await peers[seat].page.goto(url, { waitUntil: 'domcontentloaded' });
          await peers[seat].waitFor((s) => s.screen === 'title', '補席標題', 30000);
        }
        report.pairing.push({ seat, ...await roomPairSeat(host, peers[seat], seat, { check, label: `${label} 回補空席` }) });
      }
    }

    onProgress('M7：解散滿席房間');
    await disbandRoom(host, peers, check);
    await Promise.all(peers.map((peer) => finalizePeer(peer, check)));
    await host.tap(lanAction('back'));
    await host.tap(host.page.getByRole('button', { name: '← 返回標題', exact: true }));
    if (!quick) {
      onProgress('M8：三輪多人斷線與 GPU／PC 回收');
      for (let cycle = 1; cycle <= 3; cycle += 1) {
        const companions = await openRoomPeers(browser, url, [{ light: true }, { light: true }, { light: true }], options);
        const group = [host, ...companions];
        try {
          await roomAssemble(host, companions, check, { label: `M8 第 ${cycle} 輪`, testPairing: false });
          await roomSelect(host, group, check, { picks, stageId, label: `M8 第 ${cycle} 輪` });
          await sleep(4000);
          await roomDisconnect(host, companions[0], check);
          await roomDisconnect(host, companions[1], check, { mode: 'close' });
          await roomDisconnect(host, companions[2], check, { survivors: [host] });
          await roomRotate(host, [host], check, { decision: 'return_room' });
          const { render } = await host.snap();
          const gl = await host.gl();
          const pc = await host.pc();
          check(`M8 第 ${cycle} 輪：PC 存活數等於名冊的加入方人數`, pc.liveCount === (await host.room()).memberCount - 1 &&
            pc.created - pc.closed === pc.liveCount);
          report.leaks.push({ cycle, render, gl, pc: { created: pc.created, closed: pc.closed } });
          await Promise.all(companions.map((peer) => finalizePeer(peer, check)));
          await host.tap(lanAction('reset'));
          await host.tap(lanAction('back'));
          await host.tap(host.page.getByRole('button', { name: '← 返回標題', exact: true }));
        } finally {
          await Promise.all(companions.map((p) => p.close()));
        }
      }
      const [, second, third] = report.leaks;
      check('M8 第 2→3 輪 GL textures／buffers、three textures／geometries 零成長',
        third.gl.textures <= second.gl.textures && third.gl.buffers <= second.gl.buffers &&
        third.render.textures <= second.render.textures && third.render.geometries <= second.render.geometries, report.leaks);
    }
    const [{ render }, gl, pc] = await Promise.all([host.snap(), host.gl(), host.pc()]);
    check('多人房解散回標題後 three textures／geometries ≤5、GL 回到基準、PC 零殘留',
      render.textures <= 5 && render.geometries <= 5 && gl.textures <= baselineGL.textures &&
      gl.buffers <= baselineGL.buffers && pc.created === pc.closed, { render, gl, baselineGL });
    await finalizePeer(host, check);
    return report;
  } finally {
    await Promise.all(peers.map((peer) => peer.close()));
  }
}

// ---------------------------------------------------------------------------
// 線上實測 CLI 模式（--base=https://cyyeh.github.io/3d-fighting-game-demo/）
// ---------------------------------------------------------------------------

async function runLiveRoom(browser, baseUrl, check, phoneUA) {
  const opts = { applyCsp: false, emulateProxy: false };
  const configs = [
    {},
    { isMobile: true, hasTouch: true, dpr: 3, userAgent: phoneUA, viewport: { width: 844, height: 390 } },
    { isMobile: true, hasTouch: true, dpr: 2,
      userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1',
      viewport: { width: 1180, height: 820 } },
    ...Array.from({ length: 5 }, () => ({ light: true })),
  ];
  const peers = await openRoomPeers(browser, baseUrl, configs, opts);
  const [host, phone, tablet, fourth, observer] = peers;
  const metrics = {};
  const picks = ['chef', 'firefighter', 'boxer', 'barista', 'lumberjack', 'mechanic', 'courier', 'police'];
  const stageId = 'coffee_roastery';
  try {
    metrics.pairing = await roomAssemble(host, peers.slice(1), check, { label: 'O3', testPairing: false });
    await roomLineup(host, peers, check, { fighters: [0] });
    check('O3 單人參戰時開始選角停用',
      (await host.room()).lineupIssue === 'too_few_fighters' && await host.page.locator(lanAction('start-select')).isDisabled());
    await roomLineup(host, peers, check, { fighters: [0, 1, 2, 3], format: 'team_2v2', teams: [0, 0, 1, 1] });
    await roomSelect(host, peers, check, { picks, stageId, label: 'O3 2v2＋4 位觀戰' });
    await auditCrowdHud(phone, check);
    await auditSpectatorBar(observer, check);
    metrics.team2v2 = await auditTeamBattle(host, peers, check, { teams: [0, 0, 1, 1], durationMs: 6200, label: 'O3 2v2' });
    const tabletDrop = await roomDisconnect(host, tablet, check, { mode: 'close' });
    await inspectDisconnect(host, peers.filter((p) => p !== tablet), check, tabletDrop);
    const survivors = peers.filter((p) => p !== tablet && p !== fourth);
    await roomDisconnect(host, fourth, check, { survivors });
    metrics.standings = await auditStandings(survivors, check, { expect: { winnerTeam: 0 }, label: 'O3 2v2' });
    await roomRotate(host, survivors, check, { roles: { 4: 'fighter', 5: 'fighter', 6: 'fighter', 7: 'fighter' }, decision: 'return_room' });
    await finalizePeer(tablet, check);
    await tablet.close();
    peers[2] = await createPeer(browser, { origin: baseUrl, ...opts, ...configs[2], label: 'O3 補位平板', seatHint: 2 });
    await peers[2].page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await peers[2].waitFor((s) => s.screen === 'title', 'O3 補位平板標題');
    for (const peer of [peers[2], fourth]) {
      await roomPairSeat(host, peer, peer.seat, { check, label: 'O3 斷線後回補' });
    }
    await roomLineup(host, peers, check, { fighters: peers.map((p) => p.seat) });
    await roomSelect(host, peers, check, { picks, stageId, label: 'O3 八人 FFA' });
    const bots = new Map(peers.map((p) => [p, createLanKeyboardBot(p, undefined, 151 + p.seat, { aggressive: true })]));
    metrics.snapshot = await roomFight(host, peers, check, {
      durationMs: 6400, bots, label: 'O3 八人 FFA', checkSync: false,
      measure: { label: 'O3 線上八人（FPS 記錄）', budget: { calls: 120, triangles: 250000 } },
    });
    metrics.ffa8 = metrics.snapshot.render;
    await disbandRoom(host, peers, check);
    await Promise.all(peers.map((peer) => finalizePeer(peer, check)));
    return metrics;
  } finally {
    await Promise.all(peers.map((p) => p.close()));
  }
}

async function runLiveCli() {
  const argv = process.argv.slice(2);
  const args = new Set(argv);
  const baseArg = argv.find((a) => a.startsWith('--base='));
  if (!baseArg) {
    console.error('用法：node e2e/lanAudit.mjs --base=https://cyyeh.github.io/3d-fighting-game-demo/ [--headed] [--swiftshader] [--lan-raw-ip] [--out=path]');
    process.exit(2);
  }
  const baseUrl = baseArg.slice('--base='.length).replace(/\/+$/, '') + '/';
  const origin = new URL(baseUrl).origin;
  const headed = args.has('--headed');
  const rawIp = args.has('--lan-raw-ip');
  const gpuMode = args.has('--swiftshader') ? 'swiftshader' : (process.env.E2E_GPU ?? 'auto');
  const outArg = argv.find((a) => a.startsWith('--out='));
  const outPath = outArg ? path.resolve(ROOT, outArg.slice('--out='.length)) : path.join(ROOT, 'e2e', 'artifacts', 'live-lan-report.json');

  mkdirSync(path.dirname(outPath), { recursive: true });
  const checks = [];
  const t0 = Date.now();
  const check = (name, ok, detail = '') => {
    const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
    checks.push({ name, ok: !!ok, detail: text });
    console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}${text ? `  — ${text}` : ''}`);
    return !!ok;
  };

  console.log(`[lanAudit CLI] 線上實測目標：${baseUrl}（origin=${origin}，mDNS=${rawIp ? 'disabled(--lan-raw-ip)' : 'default'}）`);

  // 1. 線上 LICENSES.md SHA-256 與本機逐位元組一致 + manifest.webmanifest HTTP 200
  const localLicensePath = path.join(ROOT, 'LICENSES.md');
  const localSha = existsSync(localLicensePath) ? createHash('sha256').update(readFileSync(localLicensePath)).digest('hex') : null;
  const licRes = await fetch(`${baseUrl}LICENSES.md`);
  const licBuf = Buffer.from(await licRes.arrayBuffer());
  const liveSha = createHash('sha256').update(licBuf).digest('hex');
  check(
    '線上 LICENSES.md HTTP 200 且 SHA-256 與本機一致',
    licRes.status === 200 && localSha !== null && liveSha === localSha,
    { status: licRes.status, bytes: licBuf.length, liveSha, localSha },
  );

  const manRes = await fetch(`${baseUrl}manifest.webmanifest`);
  check('線上 manifest.webmanifest HTTP 200', manRes.status === 200, `${manRes.status} ${manRes.headers.get('content-type')}`);

  const commonArgs = ['--autoplay-policy=no-user-gesture-required', ...LAN_CHROMIUM_ARGS, ...(rawIp ? [LAN_RAW_IP_ARG] : [])];
  const gpuArgs = ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
  let browser;
  if (gpuMode !== 'swiftshader') {
    try {
      browser = await chromium.launch({ headless: !headed, args: [...gpuArgs, ...commonArgs] });
    } catch {
      browser = await chromium.launch({ headless: !headed, args: commonArgs });
    }
  } else {
    browser = await chromium.launch({ headless: !headed, args: commonArgs });
  }

  const metrics = { baseUrl, liveSha, localSha };
  const IPHONE_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

  try {
    // 2. 桌機 1366×768 冒煙 + HTTPS 掃碼降級
    const desk = await createPeer(browser, {
      label: '線上桌機 1366×768',
      origin,
      viewport: { width: 1366, height: 768 },
      isMobile: false,
      hasTouch: false,
      applyCsp: false,
      emulateProxy: false,
    });
    try {
      await desk.page.goto(baseUrl, { waitUntil: 'load' });
      const s = await desk.waitFor((x) => x.screen === 'title', 'live desktop title', 30000);
      await desk.waitFor((x) => x.install?.manifestLink === 'linked', 'live desktop manifest linked', 15000);
      check('線上桌機 1366×768：標題載入、manifestLink=linked、12 職業徽章', s.screen === 'title' && (await desk.page.locator('.ui-title-crest').count()) === 12);
      await auditLanLobby(desk, check, { label: '線上桌機大廳', mobile: false });
      await auditScanFallback(desk, check, { label: '線上桌機 HTTPS', mode: 'live' });
      await finalizePeer(desk, check, { checkProxy: false });
    } finally {
      await desk.close();
    }

    // 3. 行動 844×390 與 390×844 冒煙
    for (const [label, vp] of [
      ['線上行動橫向 844×390', { width: 844, height: 390 }],
      ['線上行動直向 390×844', { width: 390, height: 844 }],
    ]) {
      const mob = await createPeer(browser, {
        label,
        origin,
        viewport: vp,
        dpr: 3,
        isMobile: true,
        hasTouch: true,
        userAgent: IPHONE_UA,
        applyCsp: false,
        emulateProxy: false,
      });
      try {
        await mob.page.goto(baseUrl, { waitUntil: 'load' });
        const s = await mob.waitFor((x) => x.screen === 'title', `${label} title`, 30000);
        await mob.waitFor((x) => x.install?.manifestLink === 'linked', `${label} manifest linked`, 15000);
        check(`${label}：行動 low 畫質、觸控啟用、manifestLink=linked`, s.quality === 'low' && s.touch.active === true);
        await auditLanLobby(mob, check, { label, mobile: true });
        await finalizePeer(mob, check, { checkProxy: false });
      } finally {
        await mob.close();
      }
    }

    // 4. 線上桌機↔桌機雙頁 WebRTC（連線→選角→開戰→同步取樣→暫停→斷線）
    const dHost = await createPeer(browser, {
      label: '線上桌機房主 P1',
      origin,
      viewport: { width: 1366, height: 768 },
      applyCsp: false,
      emulateProxy: false,
    });
    const dGuest = await createPeer(browser, {
      label: '線上桌機加入方 P2',
      origin,
      viewport: { width: 1366, height: 768 },
      applyCsp: false,
      emulateProxy: false,
    });
    try {
      await Promise.all([
        dHost.page.goto(baseUrl, { waitUntil: 'load' }),
        dGuest.page.goto(baseUrl, { waitUntil: 'load' }),
      ]);
      await Promise.all([
        dHost.waitFor((s) => s.screen === 'title', 'dHost title', 30000),
        dGuest.waitFor((s) => s.screen === 'title', 'dGuest title', 30000),
      ]);
      const conn = await lanConnect(dHost, dGuest, { check, label: '線上桌機↔桌機', testWrongRole: true });
      await lanSelect(dHost, dGuest, check, {
        hostFighter: 'boxer',
        guestFighter: 'barista',
        stageId: 'coffee_roastery',
        label: '線上桌機↔桌機',
        testStageReadonly: true,
      });
      const stats = await lanFight(dHost, dGuest, check, {
        durationMs: 6000,
        hostBot: createLanKeyboardBot(dHost, 0, 101),
        guestBot: createLanKeyboardBot(dGuest, 1, 202),
      });
      check(
        '線上桌機↔桌機：6 秒 Lockstep 實戰零 desync 且 lastSyncedTick 單調遞增（無回退）',
        stats.desyncCount === 0 && stats.syncedTickRange.monotonic,
        stats,
      );
      await lanPauseResume(dHost, dGuest, check, { pauser: 'host', label: '線上桌機↔桌機暫停' });
      const disc = await auditLanDisconnect(dHost, dGuest, check, { label: '線上桌機↔桌機斷線', mode: 'close' });
      metrics.desktopPair = { conn, stats: { rtt: stats.rtt, tickRate: stats.tickRate, waitingRatio: stats.waitingRatio, desyncCount: stats.desyncCount }, disc, candidates: dHost._lanNetStats };
      await finalizePeer(dHost, check, { checkProxy: false });
      await finalizePeer(dGuest, check, { checkN9: false, checkProxy: false });
    } finally {
      await Promise.all([dHost.close(), dGuest.close()]);
    }

    // 5. 線上桌機（1366×768）↔ 行動（844×390）跨比例雙頁 WebRTC
    const xHost = await createPeer(browser, {
      label: '線上跨比例房主(桌機)',
      origin,
      viewport: { width: 1366, height: 768 },
      applyCsp: false,
      emulateProxy: false,
    });
    const xGuest = await createPeer(browser, {
      label: '線上跨比例加入方(844×390)',
      origin,
      viewport: { width: 844, height: 390 },
      dpr: 3,
      isMobile: true,
      hasTouch: true,
      userAgent: IPHONE_UA,
      applyCsp: false,
      emulateProxy: false,
    });
    try {
      await Promise.all([
        xHost.page.goto(baseUrl, { waitUntil: 'load' }),
        xGuest.page.goto(baseUrl, { waitUntil: 'load' }),
      ]);
      await Promise.all([
        xHost.waitFor((s) => s.screen === 'title', 'xHost title', 30000),
        xGuest.waitFor((s) => s.screen === 'title', 'xGuest title', 30000),
      ]);
      const conn = await lanConnect(xHost, xGuest, { check, label: '線上桌機↔行動跨比例', testWrongRole: false });
      await lanSelect(xHost, xGuest, check, {
        hostFighter: 'boxer',
        guestFighter: 'barista',
        stageId: 'boxing_gym',
        label: '線上桌機↔行動跨比例',
      });
      const stats = await lanFight(xHost, xGuest, check, {
        durationMs: 5000,
        hostBot: createLanKeyboardBot(xHost, 0, 303),
      });
      const gSnap = await xGuest.snap();
      check(
        '線上跨比例：加入方 P2（localSlot=1、touch.active=true）與桌機房主全程零 desync 且 lastSyncedTick 單調遞增',
        gSnap.lan.localSlot === 1 && gSnap.touch.active === true && stats.desyncCount === 0 && stats.syncedTickRange.monotonic,
        { localSlot: gSnap.lan.localSlot, touch: gSnap.touch, desyncCount: stats.desyncCount, synced: stats.syncedTickRange },
      );
      await lanPauseResume(xHost, xGuest, check, { pauser: 'host', label: '線上跨比例暫停' });
      const disc = await auditLanDisconnect(xGuest, xHost, check, { label: '線上跨比例斷線', mode: 'host_leave' });
      metrics.crossRatioPair = { conn, stats: { rtt: stats.rtt, tickRate: stats.tickRate, waitingRatio: stats.waitingRatio, desyncCount: stats.desyncCount }, disc, candidates: xGuest._lanNetStats };
      await finalizePeer(xHost, check, { checkProxy: false });
      await finalizePeer(xGuest, check, { checkProxy: false });
    } finally {
      await Promise.all([xHost.close(), xGuest.close()]);
    }
    metrics.room = await runLiveRoom(browser, baseUrl, check, IPHONE_UA);
  } finally {
    await browser.close().catch(() => {});
  }

  const failed = checks.filter((c) => !c.ok);
  const report = {
    when: new Date().toISOString(),
    durationSeconds: Math.round((Date.now() - t0) / 1000),
    summary: { total: checks.length, passed: checks.length - failed.length, failed: failed.length },
    metrics,
    checks,
  };
  writeFileSync(outPath, JSON.stringify(report, null, 2));
  console.log(`\n線上 LAN 實測結果：${report.summary.passed}/${report.summary.total} 通過（${report.durationSeconds}s）→ ${path.relative(ROOT, outPath)}`);
  if (failed.length) {
    console.log(`失敗項目：\n${failed.map((c) => `  - ${c.name} ${c.detail}`).join('\n')}`);
    process.exitCode = 1;
  }
}

const isCli = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isCli) {
  runLiveCli().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
