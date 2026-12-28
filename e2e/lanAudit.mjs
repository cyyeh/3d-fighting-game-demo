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

  const livePcs = new Set();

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
      livePcs.add(pc);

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
      for (const pc of [...livePcs]) {
        try {
          const report = await pc.getStats();
          report.forEach((stat) => {
            if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
              const addr = stat.address || stat.ip || '';
              candidates.push({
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
      };
    },
  };
}

/** 輕量儀表（供獨立 Peer 使用：WebGL live 物件計數＋虛擬手把＋幀時間）。若頁面已注入則略過。 */
function peerExtraInstrumentationInit() {
  if (!window.__e2eFrames) {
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
}) {
  const peer = {
    label,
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
    viewport = { width: 1366, height: 768 },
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
    await peer.tap(peer.page.locator('.ui-mode-card', { hasText: '同區網雙人對戰' }));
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

/**
 * 雙頁真實 WebRTC DataChannel 連線（iceServers: []）：
 * 房主建立 Offer（檢核 SVG QR 與 AR1O 碼，選配測一次錯碼 code_wrong_role 恢復）→
 * 加入方貼入 Offer 產生 Answer（檢核 SVG QR 與 AR1A 碼）→ 房主套用 Answer →
 * 雙方 connectionState/dataChannelState === 'open' 並自動進入選角。
 */
export async function lanConnect(host, guest, { check, label = '區網連線', testWrongRole = true, onUncovered = null } = {}) {
  const vis = await Promise.all([
    host.page.evaluate(() => document.visibilityState),
    guest.page.evaluate(() => document.visibilityState),
  ]);
  check(`${label}：雙頁皆為前景可見（visibilityState === 'visible'）`, vis[0] === 'visible' && vis[1] === 'visible', vis);

  await Promise.all([gotoLanLobby(host), gotoLanLobby(guest)]);
  const tStart = Date.now();

  // 1. 房主建立房間（僅 ICE 收集／失敗歸類為 LanWebRtcConnectError）
  await host.tap('[data-lan-action="create"]');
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
  const offerCode = hostOffer.lan.localCode;
  const hostQr = await probeQr(host.page);
  check(
    `${label}：房主 Offer QR SVG（單一 path、正方形、≥ 148 px）與精簡碼（AR1O、≤ 240 字）`,
    hostQr.exists && hostQr.paths === 1 && hostQr.square && hostQr.svgW >= 148 && hostQr.codeText === offerCode && /^AR1O\./.test(offerCode) && offerCode.length <= 240,
    { ...hostQr, codeText: undefined, offerLen: offerCode.length },
  );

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

  // 3. 房主貼入 Answer → 雙端連通進入選角（ICE／DataChannel 開通逾時歸類為 LanWebRtcConnectError）
  await host.page.locator('textarea[data-lan-code-input]').fill(answerCode);
  await host.tap('[data-lan-action="submit"]');

  let hOpen;
  let gOpen;
  try {
    [hOpen, gOpen] = await Promise.all([
      host.waitFor(
        (s) =>
          (s.lan?.connectionState === 'open' && s.lan?.dataChannelState === 'open' && s.screen === 'character_select') ||
          (s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'failed'),
        'host open → character_select',
        20000,
      ),
      guest.waitFor(
        (s) =>
          (s.lan?.connectionState === 'open' && s.lan?.dataChannelState === 'open' && s.screen === 'character_select') ||
          (s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'failed'),
        'guest open → character_select',
        20000,
      ),
    ]);
  } catch (err) {
    throw new LanWebRtcConnectError('datachannel_open_timeout', String(err?.message ?? err));
  }
  if (hOpen.lan?.lobbyStep === 'failed' || gOpen.lan?.lobbyStep === 'failed') {
    throw new LanWebRtcConnectError(
      'datachannel_open_failed',
      `host=${hOpen.lan?.lastError ?? 'ok'}, guest=${gOpen.lan?.lastError ?? 'ok'}`,
    );
  }
  const handshakeMs = Date.now() - tStart;

  // 等待至少一次心跳 RTT 量測（心跳週期 1000 ms）
  const rttDeadline = Date.now() + 3000;
  let hostRtt = hOpen.lan.rttMs;
  let guestRtt = gOpen.lan.rttMs;
  while (Date.now() < rttDeadline && (hostRtt === null || guestRtt === null)) {
    await sleep(200);
    hostRtt = (await host.lan())?.rttMs ?? null;
    guestRtt = (await guest.lan())?.rttMs ?? null;
  }

  check(
    `${label}：雙端 WebRTC DataChannel 開通（open）並同步進入選角（slot 0 / 1）`,
    hOpen.lan.localSlot === 0 && gOpen.lan.localSlot === 1 && hOpen.lan.dataChannelState === 'open' && gOpen.lan.dataChannelState === 'open',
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
  const strictN2 =
    Boolean(stats) &&
    allStatsAreHost &&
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
export function createLanKeyboardBot(peer, slot, seed = 17, { aggressive = false } = {}) {
  const keys = SOLO_KEYS;
  const rng = mulberry32(seed);
  let held = [];
  return {
    async step(snap) {
      const kb = peer.page.keyboard;
      const me = snap?.fighterDetail?.[slot] ?? null;
      const foe = snap?.fighterDetail?.[1 - slot] ?? null;
      const meterFull = (me?.meter ?? 0) >= 100;
      const towardRight = me?.chestScreen && foe?.chestScreen ? foe.chestScreen.x >= me.chestScreen.x : slot === 0;
      const toward = towardRight ? keys.right : keys.left;
      const away = towardRight ? keys.left : keys.right;

      if (rng() < 0.25 || held.length === 0) {
        for (const k of held) await kb.up(k);
        if (aggressive) {
          const dist = me && foe ? Math.hypot(me.x - foe.x, me.z - foe.z) : 5;
          held = dist > 1.7 ? [toward] : rng() < 0.7 ? [toward] : [];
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

      const r = rng();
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

/**
 * 結算投票（plan §2 L7）：
 * - vote === 'rematch'：先只投房主，驗證不推進；加入方再投後雙端同步重開第 1 回合 0–0（matchId 遞增）。
 * - vote === 'character_select' | 'stage_select'：房主點選後雙端同步換頁。
 */
export async function lanResultVote(host, guest, check, { vote = 'rematch', label = '區網結算投票' } = {}) {
  await Promise.all([
    host.waitFor((s) => s.screen === 'result', 'host result', 15000),
    guest.waitFor((s) => s.screen === 'result', 'guest result', 15000),
  ]);

  if (vote === 'rematch') {
    const prevMatchId = (await host.lan())?.matchId ?? 0;
    await host.tap(host.page.getByRole('button', { name: '再戰一場', exact: true }));
    await sleep(900);
    const [hMid, gMid] = await Promise.all([host.snap(), guest.snap()]);
    check(
      `${label}：僅單方投「再戰一場」不推進（雙端仍停於結算畫面）`,
      hMid.screen === 'result' && gMid.screen === 'result',
      { host: hMid.screen, guest: gMid.screen },
    );

    await guest.tap(guest.page.getByRole('button', { name: '再戰一場', exact: true }));
    const [hNext, gNext] = await Promise.all([
      host.waitFor((s) => s.screen === 'battle' && s.round === 1 && s.roundWins?.[0] === 0 && s.roundWins?.[1] === 0, 'host rematch battle', 20000),
      guest.waitFor((s) => s.screen === 'battle' && s.round === 1 && s.roundWins?.[0] === 0 && s.roundWins?.[1] === 0, 'guest rematch battle', 20000),
    ]);
    check(
      `${label}：雙方皆投「再戰一場」後同步重開第 1 回合 0–0（matchId 遞增）`,
      hNext.lan.matchId > prevMatchId && hNext.lan.matchId === gNext.lan.matchId,
      { prevMatchId, hostMatchId: hNext.lan.matchId, guestMatchId: gNext.lan.matchId },
    );
    return;
  }

  const btnText = vote === 'character_select' ? '重新選角' : '更換場地';
  const targetScreen = vote;
  await host.tap(host.page.getByRole('button', { name: btnText, exact: true }));
  const [hTarget, gTarget] = await Promise.all([
    host.waitFor((s) => s.screen === targetScreen, `host ${targetScreen}`, 15000),
    guest.waitFor((s) => s.screen === targetScreen, `guest ${targetScreen}`, 15000),
  ]);
  check(
    `${label}：房主選擇「${btnText}」後雙端同步切換至 ${targetScreen}`,
    hTarget.screen === targetScreen && gTarget.screen === targetScreen,
    { host: hTarget.screen, guest: gTarget.screen },
  );
}

/**
 * 稽核斷線與安全釋放（plan §2 L8）：
 * - mode === 'leave'：closer 主動離開房間（自按下「離開房間」起算）→ survivor ≤ 3 s 內回大廳 failed 且 lastError === 'peer_left'。
 * - mode === 'close'：直接關閉 closer.page → survivor 於心跳逾時窗（4–10 s）內回大廳 failed 且 lastError === 'peer_timeout'，[data-lan-error] 可見。
 */
export async function auditLanDisconnect(survivor, closer, check, { label = '區網斷線', mode = 'leave', baseline = null } = {}) {
  await closer.captureFinalGuards();

  if (mode === 'leave') {
    const cs = await closer.snap();
    if (cs?.screen === 'battle' && !cs.paused) {
      if (closer.hasTouch) await closer.tap('.hud-pause-trigger');
      else await closer.page.keyboard.press('Escape');
      await closer.waitFor((s) => s.paused === true, 'closer pause before leave', 5000);
    }
    const tLeave = Date.now();
    await closer.tap('[data-lan-action="leave"]');
    let elapsedMs = 0;
    const [, sFail] = await Promise.all([
      closer.waitFor((s) => s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'choose', 'closer returned lobby', 5000),
      survivor
        .waitFor((s) => s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'failed', 'survivor failed on peer_left', 6000)
        .then((snap) => {
          elapsedMs = Date.now() - tLeave;
          return snap;
        }),
    ]);
    const errVis = await survivor.page.locator('[data-lan-error]').first().isVisible();
    check(
      `${label}（主動離開）：存活方 ≤ 3 s 內回到 failed 面板（lastError=peer_left）且錯誤提示可見`,
      elapsedMs <= 3000 && sFail.lan?.lastError === 'peer_left' && errVis,
      { elapsedMs, lastError: sFail.lan?.lastError, errVis },
    );
    if (survivor.isMobile) {
      const bf = await probeBackdropFilter(survivor.page);
      check(`${label}：行動端斷線失敗面板 N8 零 backdrop-filter`, bf.length === 0, bf);
    }
    if (baseline) {
      await sleep(300);
      const gl = await survivor.glLive();
      const lanG = await survivor.page.evaluate(() => window.__e2eLan?.snapshot?.() ?? null).catch(() => null);
      check(
        `${label}：離房後 RTCPeerConnection 零殘留（created===closed）且 GL 資源回歸基準`,
        Boolean(lanG && lanG.created === lanG.closed && (!gl || (gl.textures <= baseline.gl.textures && gl.buffers <= baseline.gl.buffers))),
        { pc: lanG ? { created: lanG.created, closed: lanG.closed } : { error: 'missing __e2eLan snapshot' }, gl, baseline: baseline.gl },
      );
    }
    return { elapsedMs, lastError: sFail.lan?.lastError ?? null };
  }

  // mode === 'close'：直接關閉對端分頁 → 必為心跳逾時 peer_timeout 且落於 4–10 s 視窗
  closer._closedByPageClose = true;
  await closer.captureFinalGuards();
  const tClose = Date.now();
  await closer.page.close();

  const sFail = await survivor.waitFor(
    (s) => s.screen === 'lan_lobby' && s.lan?.lobbyStep === 'failed',
    'survivor failed on page close',
    12000,
  );
  const elapsedMs = Date.now() - tClose;
  const errVis = await survivor.page.locator('[data-lan-error]').first().isVisible();
  const code = sFail.lan?.lastError ?? '';
  check(
    `${label}（關閉對端分頁）：存活方於心跳逾時窗（${CLOSE_TIMEOUT_MIN_MS / 1000}–${CLOSE_TIMEOUT_MAX_MS / 1000} s）內回到 failed 面板（lastError=peer_timeout）且 [data-lan-error] 可見`,
    code === 'peer_timeout' && elapsedMs >= CLOSE_TIMEOUT_MIN_MS && elapsedMs <= CLOSE_TIMEOUT_MAX_MS && errVis,
    { elapsedMs, lastError: code, errVis },
  );
  if (survivor.isMobile) {
    const bf = await probeBackdropFilter(survivor.page);
    check(`${label}：行動端斷線失敗面板 N8 零 backdrop-filter`, bf.length === 0, bf);
  }
  return { elapsedMs, lastError: code };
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
      issues.requestFailed.length === 0,
    {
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
  if (checkProxy && peer.proxyStats) {
    check(`${label}（結算）：代理 12 併發模擬零 429`, peer.proxyStats.rejected429 === 0, peer.proxyStats);
  }
  if (peer.isMobile) {
    check(`${label}（結算）：行動 low 畫質零 normal 貼圖`, issues.normalTextures.length === 0, issues.normalTextures.slice(0, 4));
  }
}

// ---------------------------------------------------------------------------
// 線上實測 CLI 模式（--base=https://cyyeh.github.io/3d-fighting-game-demo/）
// ---------------------------------------------------------------------------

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
      const disc = await auditLanDisconnect(xGuest, xHost, check, { label: '線上跨比例斷線', mode: 'leave' });
      metrics.crossRatioPair = { conn, stats: { rtt: stats.rtt, tickRate: stats.tickRate, waitingRatio: stats.waitingRatio, desyncCount: stats.desyncCount }, disc, candidates: xGuest._lanNetStats };
      await finalizePeer(xHost, check, { checkProxy: false });
      await finalizePeer(xGuest, check, { checkProxy: false });
    } finally {
      await Promise.all([xHost.close(), xGuest.close()]);
    }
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
