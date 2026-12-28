/**
 * 加入主畫面（Web App）E2E 共用檢核：e2e/acceptance.mjs（桌機 1366×768）與 e2e/mobile.mjs（行動 5 視口＋UA 矩陣）共用。
 *
 * - auditWebAppFiles：public/assets/ 僅 characters/ 與 stages/、dist 零 Worker／Service Worker、
 *   manifest.webmanifest（standalone、landscape、相對路徑 ./ 與 ./icons/...）與全部引用 icons/*.png HTTP 200＋PNG 尺寸。
 * - auditWebAppHead：index.html Web App meta、template#app-manifest-link 與 manifestLink（預覽 CSP → skipped_csp；無 CSP → linked）。
 * - auditTitleBanner：標題頁非阻塞提示（顯示／隱藏、零重疊、零裁切、按鈕未被遮擋）。
 * - auditInstallGuide：操作教學「加入主畫面」常駐分頁（預設平台 3 步驟、步驟導覽、暫停、切換平台、
 *   各場景零重疊零裁切、R2 點擊提示圓點不遮擋「⋮／新增／安裝／分享」）。
 * - auditReducedMotion、auditHintDismiss、auditOneTapPrompt：reduced-motion、提示關閉持久化、一鍵安裝（合成 beforeinstallprompt）。
 *
 * 選擇器一律使用 data-*（見上游交付說明），不依賴按鈕文字（除彈窗「關閉」與標題「操作教學與出招表」）。
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

export const HINT_KEY = 'pro-arena-fighter.install-hint.v1';
export const INSTALLED_KEY = 'pro-arena-fighter.installed.v1';
export const BANNER = '.ui-install-banner[data-install-banner="title"]';
export const MODAL = '.ui-modal-backdrop:not(.is-hidden)';
export const GUIDE_ROOT = `${MODAL} .ui-install-guide[data-install-guide-root="true"]`;
const PLATFORM_NAME = { ios: 'iOS', android: 'Android' };
/** 各平台 3 步驟的第 2、3 步場景（第 1 步依情境變化）。 */
const LATER_SCENES = { ios: ['ios-step-2', 'ios-step-3'], android: ['android-step-2', 'android-step-3'] };
/** CSS keyframes 驅動的 SVG 動畫節點（reduced-motion 須全部停用）。 */
const ANIMATED_SVG = '.ig-pulse-ring, .ig-pulse-ring-delayed, .ig-tap-dot, .ig-sheet-slide, .ig-scroll-up, .ig-dropdown-pop, .ig-row-highlight, .ig-flow-arrow, .ig-app-launch';

// ---------------------------------------------------------------------------
// init script：Worker／Service Worker 攔截與 CSP 違規回報（console.error 讓全程零錯誤檢核一併擋下）
// ---------------------------------------------------------------------------

export function e2eGuardsInit(opts) {
  const counters = (window.__e2eGuards = { worker: 0, sharedWorker: 0, serviceWorkerRegister: 0, csp: [] });
  const wrap = (name, key) => {
    const Orig = window[name];
    if (typeof Orig !== 'function') return;
    const Wrapped = function (...args) {
      counters[key] += 1;
      console.error(`[E2E-WORKER] new ${name}(${String(args[0])})`);
      return new Orig(...args);
    };
    Wrapped.prototype = Orig.prototype;
    window[name] = Wrapped;
  };
  wrap('Worker', 'worker');
  wrap('SharedWorker', 'sharedWorker');
  try {
    const sw = navigator.serviceWorker;
    const proto = sw && Object.getPrototypeOf(sw);
    if (proto && typeof proto.register === 'function') {
      const orig = proto.register;
      proto.register = function (...args) {
        counters.serviceWorkerRegister += 1;
        console.error(`[E2E-WORKER] serviceWorker.register(${String(args[0])})`);
        return orig.apply(this, args);
      };
    }
  } catch {
    /* sandbox 無 allow-same-origin 時 navigator.serviceWorker 會丟 SecurityError */
  }
  document.addEventListener('securitypolicyviolation', (e) => {
    counters.csp.push(`${e.effectiveDirective || e.violatedDirective} ${e.blockedURI || '(inline)'}`);
    if (opts?.logCsp) console.error(`[CSP] ${e.violatedDirective} blocked ${e.blockedURI || '(inline/eval)'}`);
  });
}

/** 標準化 iPadOS／觸控點數（WebKit 無 CDP；Chromium 也以 init script 覆寫，兩引擎一致）。 */
export function maxTouchPointsInit(points) {
  Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { configurable: true, get: () => points });
}

/** standalone 模擬：'navigator' = iOS navigator.standalone；'media' = matchMedia('(display-mode: standalone)')（Chromium CDP 無法模擬 display-mode）。 */
export function standaloneInit(kind) {
  if (kind === 'navigator') {
    Object.defineProperty(Navigator.prototype, 'standalone', { configurable: true, get: () => true });
    return;
  }
  const orig = window.matchMedia.bind(window);
  window.matchMedia = (query) => {
    if (/display-mode\s*:\s*standalone/i.test(String(query))) {
      return {
        matches: true,
        media: String(query),
        onchange: null,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        dispatchEvent() {
          return false;
        },
      };
    }
    return orig(query);
  };
}

/** 同源 HTML 回應（含 HEAD、fetch）一律套用預覽 CSP（R1：與 Harness Relay 真實預覽代理一致）。 */
export function isHtmlResponse(request, headers) {
  return request.resourceType() === 'document' || /text\/html/i.test(headers['content-type'] ?? '');
}

export async function workerSnapshot(page) {
  return page.evaluate(async () => {
    const g = window.__e2eGuards ?? null;
    let registrations = null;
    let controller = null;
    try {
      if (navigator.serviceWorker) {
        registrations = (await navigator.serviceWorker.getRegistrations()).length;
        controller = Boolean(navigator.serviceWorker.controller);
      }
    } catch (error) {
      registrations = `error: ${error?.name ?? error}`;
    }
    return { guards: g && { worker: g.worker, sharedWorker: g.sharedWorker, serviceWorkerRegister: g.serviceWorkerRegister, csp: g.csp.slice(0, 5), cspCount: g.csp.length }, registrations, controller };
  });
}

// ---------------------------------------------------------------------------
// 靜態與 HTTP：manifest、圖示、public/assets、dist 零 Worker
// ---------------------------------------------------------------------------

function pngSize(buf) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length < 24 || !sig.every((b, i) => buf[i] === b)) return null;
  return `${buf.readUInt32BE(16)}x${buf.readUInt32BE(20)}`;
}

/** Node 端（直接 HTTP，不經瀏覽器代理）：manifest 與全部引用圖示 HTTP 200、public/assets 僅 characters/stages、dist 零 Worker。 */
export async function auditWebAppFiles({ root, origin, check, label = '加入主畫面' }) {
  const assetDir = path.join(root, 'public', 'assets');
  const entries = existsSync(assetDir) ? readdirSync(assetDir).sort() : [];
  check(
    `${label}：public/assets/ 僅含 characters/ 與 stages/（圖示另置 public/icons/）`,
    entries.join(',') === 'characters,stages' && entries.every((e) => statSync(path.join(assetDir, e)).isDirectory()),
    entries.join(','),
  );

  const dist = path.join(root, 'dist');
  const distAssets = path.join(dist, 'assets');
  const jsFiles = existsSync(distAssets) ? readdirSync(distAssets).filter((f) => f.endsWith('.js')) : [];
  const workerHits = jsFiles.filter((f) => /serviceWorker\s*\.\s*register|new\s+(?:Shared)?Worker\s*\(/.test(readFileSync(path.join(distAssets, f), 'utf8')));
  const swFiles = existsSync(dist) ? readdirSync(dist).filter((f) => /^(sw|service-?worker)[\w.-]*\.js$/i.test(f)) : [];
  check('dist 建置零 Worker／Service Worker（無 serviceWorker.register、new Worker、sw.js）', jsFiles.length > 0 && workerHits.length === 0 && swFiles.length === 0, {
    jsFiles: jsFiles.length,
    workerHits,
    swFiles,
  });

  const res = await fetch(`${origin}/manifest.webmanifest`);
  const ctype = res.headers.get('content-type') ?? '';
  const text = await res.text();
  let m = null;
  try {
    m = JSON.parse(text);
  } catch {
    /* 下方檢核失敗 */
  }
  check(`${label}：manifest.webmanifest HTTP 200 且為合法 JSON`, res.status === 200 && m !== null, `${res.status} ${ctype} ${text.length} bytes`);
  m ??= {};
  check(`${label}：manifest display="standalone"、orientation="landscape"`, m.display === 'standalone' && m.orientation === 'landscape', { display: m.display, orientation: m.orientation });
  check(`${label}：manifest id／start_url／scope 皆為相對路徑 "./"（GitHub Pages 子路徑可用）`, m.id === './' && m.start_url === './' && m.scope === './', { id: m.id, start_url: m.start_url, scope: m.scope });
  check(
    `${label}：manifest name／short_name／theme_color／background_color／lang 齊備`,
    Boolean(m.name && m.short_name && m.theme_color && m.background_color && m.lang),
    { name: m.name, short_name: m.short_name, theme: m.theme_color, bg: m.background_color, lang: m.lang },
  );
  const icons = Array.isArray(m.icons) ? m.icons : [];
  const has = (purpose, size) => icons.some((i) => i.purpose === purpose && i.sizes === size);
  check(
    `${label}：manifest icons 皆為 ./icons/*.png（any 192/512＋maskable 192/512）`,
    icons.length >= 4 && icons.every((i) => /^\.\/icons\/[\w-]+\.png$/.test(i.src) && i.type === 'image/png') && has('any', '192x192') && has('any', '512x512') && has('maskable', '192x192') && has('maskable', '512x512'),
    icons.map((i) => `${i.src} ${i.sizes} ${i.purpose}`),
  );

  // 全部引用的圖示：manifest icons ∪ dist/index.html 的 ./icons/*.png（apple-touch-icon）
  const html = existsSync(path.join(dist, 'index.html')) ? readFileSync(path.join(dist, 'index.html'), 'utf8') : '';
  const fromHtml = [...html.matchAll(/<link[^>]+href="(\.\/icons\/[\w-]+\.png)"[^>]*>/g)].map((x) => {
    const sizes = /sizes="(\d+x\d+)"/.exec(x[0]);
    return { src: x[1], sizes: sizes ? sizes[1] : null, from: 'index.html' };
  });
  const refs = new Map();
  for (const i of [...icons.map((x) => ({ src: x.src, sizes: x.sizes, from: 'manifest' })), ...fromHtml]) if (!refs.has(i.src)) refs.set(i.src, i);
  const results = [];
  for (const ref of refs.values()) {
    const r = await fetch(`${origin}/${ref.src.replace(/^\.\//, '')}`);
    const buf = Buffer.from(await r.arrayBuffer());
    results.push({ src: ref.src, status: r.status, type: r.headers.get('content-type'), size: pngSize(buf), expect: ref.sizes, from: ref.from });
  }
  const bad = results.filter((x) => x.status !== 200 || !/image\/png/.test(x.type ?? '') || (x.expect && x.size !== x.expect));
  const publicIcons = existsSync(path.join(root, 'public', 'icons')) ? readdirSync(path.join(root, 'public', 'icons')).filter((f) => f.endsWith('.png')).sort() : [];
  check(
    `${label}：全部引用 icons/*.png（${results.length} 張，含 apple-touch-icon）HTTP 200、image/png 且像素尺寸相符`,
    results.length >= 5 && bad.length === 0 && fromHtml.some((x) => x.src === './icons/icon-180.png'),
    { icons: results.map((x) => `${x.src} ${x.status} ${x.size}`), bad, publicIcons },
  );
  return { manifest: m, iconRefs: [...refs.keys()] };
}

/** 頁內（經模擬預覽代理與 CSP）：connect-src 'self' 的 fetch 與 img-src 'self' 的 <img> 載入 manifest／圖示皆 200。 */
export async function auditInPageIcons(page, check, { label, iconRefs }) {
  const r = await page.evaluate(async (refs) => {
    const out = { fetch: {}, img: {} };
    for (const ref of ['./manifest.webmanifest', ...refs]) {
      try {
        const res = await fetch(new URL(ref, document.baseURI).href, { cache: 'no-store' });
        out.fetch[ref] = res.status;
      } catch (error) {
        out.fetch[ref] = `error ${error}`;
      }
    }
    for (const ref of refs) {
      out.img[ref] = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(`${img.naturalWidth}x${img.naturalHeight}`);
        img.onerror = () => resolve('error');
        img.src = new URL(ref, document.baseURI).href;
      });
    }
    return out;
  }, iconRefs);
  const ok = Object.values(r.fetch).every((v) => v === 200) && Object.values(r.img).every((v) => /^\d+x\d+$/.test(v));
  check(`${label}：頁內經預覽代理 fetch manifest 與 ${iconRefs.length} 張圖示皆 200、<img> 皆可解碼`, ok, r);
}

// ---------------------------------------------------------------------------
// <head>：Web App meta 與 manifest 連結狀態
// ---------------------------------------------------------------------------

export async function waitManifestLink(page, timeout = 15000) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(() => ({
      status: window.__ARENA__?.snapshot?.().install?.manifestLink ?? null,
      headLinks: [...document.querySelectorAll('head link[rel="manifest"]')].map((l) => l.getAttribute('href')),
    }));
    if (last.status === 'linked' || last.status === 'skipped_csp') return last;
    await sleep(150);
  }
  return last;
}

export async function auditWebAppHead(page, check, { label, csp, cdp = null, fighterNames = [] }) {
  const head = await page.evaluate(() => {
    const meta = (n) => document.querySelector(`meta[name="${n}"]`)?.getAttribute('content') ?? null;
    const tpl = document.getElementById('app-manifest-link');
    const tplLink = tpl?.content?.querySelector?.('link[rel="manifest"]');
    const apple = document.querySelector('link[rel="apple-touch-icon"]');
    return {
      viewport: meta('viewport'),
      themeColor: meta('theme-color'),
      applicationName: meta('application-name'),
      mobileCapable: meta('mobile-web-app-capable'),
      appleCapable: meta('apple-mobile-web-app-capable'),
      appleStatusBar: meta('apple-mobile-web-app-status-bar-style'),
      appleTitle: meta('apple-mobile-web-app-title'),
      description: meta('description') ?? '',
      templateTag: tpl?.tagName ?? null,
      templateHref: tplLink?.getAttribute('href') ?? null,
      appleIcon: apple ? { href: apple.getAttribute('href'), sizes: apple.getAttribute('sizes') } : null,
    };
  });
  check(
    `${label}：Web App meta（theme-color、application-name、mobile-web-app-capable=yes、apple-mobile-web-app-capable=yes／status-bar black-translucent／title）`,
    /^#[0-9a-f]{6}$/i.test(head.themeColor ?? '') && Boolean(head.applicationName) && head.mobileCapable === 'yes' && head.appleCapable === 'yes' && head.appleStatusBar === 'black-translucent' && Boolean(head.appleTitle) && /viewport-fit=cover/.test(head.viewport ?? ''),
    { ...head, description: undefined },
  );
  const missing = fighterNames.filter((n) => !head.description.includes(n));
  check(`${label}：meta description 列出 ${fighterNames.length} 職業與加入主畫面`, missing.length === 0 && /主畫面/.test(head.description), missing.length ? `缺 ${missing.join('、')}` : `${head.description.length} 字`);
  check(
    `${label}：manifest 連結置於 template#app-manifest-link（./manifest.webmanifest），apple-touch-icon ./icons/icon-180.png 180×180`,
    head.templateTag === 'TEMPLATE' && head.templateHref === './manifest.webmanifest' && head.appleIcon?.href === './icons/icon-180.png' && head.appleIcon?.sizes === '180x180',
    { template: head.templateHref, appleIcon: head.appleIcon },
  );
  const link = await waitManifestLink(page);
  if (csp) {
    check(`${label}：預覽 CSP（default-src 'none'、無 manifest-src）下 manifestLink=skipped_csp 且 <head> 未插入 manifest`, link?.status === 'skipped_csp' && link.headLinks.length === 0, link);
  } else {
    check(`${label}：無 CSP（GitHub Pages）下 manifestLink=linked 且 <head> 僅 1 個 ./manifest.webmanifest`, link?.status === 'linked' && link.headLinks.length === 1 && link.headLinks[0] === './manifest.webmanifest', link);
  }
  if (cdp) {
    const m = await cdp.send('Page.getAppManifest').catch((e) => ({ error: String(e) }));
    const errors = m.errors ?? (m.error ? [m.error] : []);
    if (csp) {
      check(`${label}：Chromium Page.getAppManifest：預覽 CSP 下無 manifest 連結（未觸發 manifest-src 違規）`, !m.url && errors.length === 0, { url: m.url ?? null, errors });
    } else {
      check(`${label}：Chromium Page.getAppManifest：manifest 已連結並解析零錯誤`, /\/manifest\.webmanifest$/.test(m.url ?? '') && errors.length === 0 && (m.data?.length ?? 0) > 0, {
        url: m.url,
        errors,
        bytes: m.data?.length ?? 0,
      });
    }
  }
  return link;
}

// ---------------------------------------------------------------------------
// 標題頁非阻塞提示
// ---------------------------------------------------------------------------

export function bannerProbe({ sel, safe }) {
  const R = (n) => n.getBoundingClientRect();
  const box = (r) => [r.left, r.top, r.right, r.bottom].map(Math.round).join(',');
  const shown = (n) => {
    if (!n || n.closest('.is-hidden')) return false;
    const st = getComputedStyle(n);
    if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
    const r = R(n);
    return r.width > 0 && r.height > 0;
  };
  const name = (n) => {
    const act = n.getAttribute('data-install-action');
    const cls = typeof n.className === 'string' ? n.className.split(/\s+/).filter((c) => c.startsWith('ui-')).slice(-1)[0] : '';
    return `${cls || n.tagName.toLowerCase()}${act ? `[${act}]` : ''}`;
  };
  const inter = (a, b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
  const b = document.querySelector(sel);
  const vw = innerWidth;
  const vh = innerHeight;
  const out = { exists: Boolean(b), dataset: b ? { ...b.dataset } : null, vw, vh, page: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight } };
  if (!b) return out;
  out.visible = shown(b) && b.dataset.installVisible === 'true';
  out.rendered = shown(b);
  if (!out.rendered) return out;
  const r = R(b);
  out.rect = box(r);
  out.inViewport = r.left >= safe.left - 1 && r.top >= -1 && r.right <= vw - safe.right + 1 && r.bottom <= vh + 1;
  const others = [
    ...document.querySelectorAll(
      '.ui-screen-title .ui-kicker, .ui-screen-title .ui-title-heading, .ui-screen-title .ui-title-sub, .ui-title-actions button, .ui-title-crest, .ui-title-roster-strip, .ui-title-footer > *',
    ),
  ].filter((n) => !b.contains(n) && !n.contains(b) && shown(n));
  out.overlaps = others.filter((n) => inter(R(n), r)).map((n) => `${name(n)} ${box(R(n))}`);
  const parts = [...b.querySelectorAll('.ui-install-banner-icon, .ui-install-banner-badge, .ui-install-banner-title, .ui-install-banner-detail, .ui-install-banner-actions button')].filter(shown);
  out.innerOverlaps = [];
  for (let i = 0; i < parts.length; i += 1)
    for (let j = i + 1; j < parts.length; j += 1) {
      if (parts[i].contains(parts[j]) || parts[j].contains(parts[i])) continue;
      if (inter(R(parts[i]), R(parts[j]))) out.innerOverlaps.push(`${name(parts[i])}×${name(parts[j])}`);
    }
  out.clipped = parts.filter((n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 2).map((n) => `${name(n)} ${n.scrollWidth}/${n.clientWidth}×${n.scrollHeight}/${n.clientHeight}「${n.textContent.trim()}」`);
  out.outside = parts.filter((n) => {
    const p = R(n);
    return p.left < r.left - 0.5 || p.right > r.right + 0.5 || p.top < r.top - 0.5 || p.bottom > r.bottom + 0.5;
  }).map(name);
  const buttons = [...b.querySelectorAll('button')].filter(shown);
  out.buttons = buttons.map((btn) => {
    const q = R(btn);
    const hit = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
    return { action: btn.getAttribute('data-install-action'), w: Math.round(q.width), h: Math.round(q.height), hit: Boolean(hit && (hit === btn || btn.contains(hit))), hitBy: hit ? name(hit) : null };
  });
  out.headline = b.querySelector('.ui-install-banner-title')?.textContent ?? '';
  out.detailShown = shown(b.querySelector('.ui-install-banner-detail'));
  return out;
}

/**
 * expect：{ visible, os, guide, oneTap }；safe：安全區（模擬時）。
 * visible=false 時只檢核隱藏與 titleHint=false。
 */
export async function auditTitleBanner(page, check, { label, expect, safe = { left: 0, right: 0 }, minButton = 32 }) {
  const snap = await page.evaluate(() => window.__ARENA__?.snapshot?.() ?? null);
  const inst = snap?.install ?? {};
  const p = await page.evaluate(bannerProbe, { sel: BANNER, safe });
  if (!expect.visible) {
    check(`${label}：標題頁加入主畫面提示隱藏（${expect.reason}）`, p.exists && !p.rendered && inst.titleHint === false, { titleHint: inst.titleHint, dataset: p.dataset, standalone: inst.standalone, hintDismissed: inst.hintDismissed });
    return p;
  }
  check(
    `${label}：標題頁顯示非阻塞加入主畫面提示（os=${expect.os}、guide=${expect.guide}${expect.oneTap ? '、一鍵安裝' : ''}）`,
    p.visible && inst.titleHint === true && p.dataset.installOs === expect.os && p.dataset.installGuide === expect.guide && (p.dataset.promptAvailable === 'true') === Boolean(expect.oneTap) && p.buttons.some((x) => x.action === 'one-tap') === Boolean(expect.oneTap),
    { dataset: p.dataset, titleHint: inst.titleHint, headline: p.headline, buttons: p.buttons?.map((x) => x.action) },
  );
  check(
    `${label}：提示條在視口與安全區內、與標題／副標／按鈕／職業徽章零重疊、頁面無捲動溢位`,
    p.inViewport && p.overlaps.length === 0 && p.page.w <= p.vw + 1 && p.page.h <= p.vh + 1,
    { rect: p.rect, viewport: `${p.vw}×${p.vh}`, overlaps: p.overlaps.slice(0, 4), page: p.page },
  );
  const small = p.buttons.filter((x) => x.h < minButton);
  const occluded = p.buttons.filter((x) => !x.hit);
  check(
    `${label}：提示條內部零重疊、零裁切（標題「${p.headline}」完整）、按鈕 ≥ ${minButton}px 且未被遮擋`,
    p.innerOverlaps.length === 0 && p.clipped.length === 0 && p.outside.length === 0 && small.length === 0 && occluded.length === 0,
    { innerOverlaps: p.innerOverlaps, clipped: p.clipped, outside: p.outside, small, occluded, buttons: p.buttons.map((x) => `${x.action} ${x.w}×${x.h}`) },
  );
  return p;
}

// ---------------------------------------------------------------------------
// 操作教學「加入主畫面」分頁
// ---------------------------------------------------------------------------

function guideStateProbe(sel) {
  const r = document.querySelector(sel);
  if (!r) return null;
  const svg = r.querySelector('svg.ui-install-svg[data-scene]');
  const tab = document.querySelector('.ui-modal-backdrop:not(.is-hidden) [data-guide-tab="install"]');
  const panel = document.getElementById('ui-guide-tabpanel');
  const notice = r.querySelector('.ui-install-env-notice');
  const play = r.querySelector('[data-install-action="toggle-play"]');
  const dotEl = r.querySelector('.ig-tap-dot');
  return {
    platform: r.dataset.platform,
    step: r.dataset.step,
    playing: r.dataset.playing,
    variant: r.dataset.guideVariant,
    standalone: r.dataset.standalone,
    paused: r.classList.contains('is-paused'),
    scene: svg?.dataset.scene ?? null,
    tabSelected: tab?.getAttribute('aria-selected') ?? null,
    inPanel: Boolean(panel && (panel === r || panel.contains(r))),
    steps: [...r.querySelectorAll('[data-install-step]')].map((n) => ({
      n: n.dataset.installStep,
      title: n.querySelector('.ui-install-step-title')?.textContent ?? '',
      desc: n.querySelector('.ui-install-step-desc')?.textContent ?? '',
      active: n.classList.contains('is-active'),
    })),
    dots: r.querySelectorAll('[data-install-dot]').length,
    activeDot: r.querySelector('[data-install-dot].is-active')?.dataset.installDot ?? null,
    notice: { tone: notice?.dataset.tone ?? null, badge: r.querySelector('.ui-install-env-badge')?.textContent ?? '', text: r.querySelector('.ui-install-env-text')?.textContent ?? '' },
    pressed: {
      ios: r.querySelector('[data-install-platform="ios"]')?.getAttribute('aria-pressed') ?? null,
      android: r.querySelector('[data-install-platform="android"]')?.getAttribute('aria-pressed') ?? null,
    },
    playPressed: play?.getAttribute('aria-pressed') ?? null,
    dotPlayState: dotEl ? getComputedStyle(dotEl).animationPlayState : null,
    dotAnimation: dotEl ? getComputedStyle(dotEl).animationName : null,
  };
}

export function guideLayoutProbe(sel) {
  const root = document.querySelector(sel);
  if (!root) return { missing: true };
  const R = (n) => n.getBoundingClientRect();
  const box = (r) => [r.left, r.top, r.right, r.bottom].map(Math.round).join(',');
  const shown = (n) => {
    if (n.closest('.is-hidden')) return false;
    const st = getComputedStyle(n);
    if (st.display === 'none' || st.visibility === 'hidden') return false;
    const r = R(n);
    return r.width > 0 && r.height > 0;
  };
  const name = (n) => {
    const tag = n.getAttribute('data-install-action') ?? n.getAttribute('data-install-platform') ?? n.getAttribute('data-install-step') ?? n.getAttribute('data-install-dot');
    const cls = typeof n.className === 'string' ? n.className.split(/\s+/).filter((c) => c.startsWith('ui-')).slice(-1)[0] : '';
    return `${cls || n.tagName.toLowerCase()}${tag ? `[${tag}]` : ''}`;
  };
  const vw = innerWidth;
  const vh = innerHeight;
  const body = root.closest('.ui-modal-body');
  const dialog = root.closest('.ui-modal-dialog');
  const d = R(dialog);
  const out = {
    dialog: box(d),
    dialogInViewport: d.left >= -1 && d.top >= -1 && d.right <= vw + 1 && d.bottom <= vh + 1,
    bodyScroll: Math.max(0, body.scrollHeight - body.clientHeight),
    page: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight, vw, vh },
    outsideX: [],
    clipped: [],
    overlaps: [],
    occluded: [],
  };
  const html = [root, ...root.querySelectorAll('*')].filter((n) => !(n instanceof SVGElement) && shown(n));
  const b = R(body);
  for (const n of html) {
    const r = R(n);
    if (r.left < b.left - 1 || r.right > b.right + 1) out.outsideX.push(`${name(n)} ${box(r)}`);
  }
  const svg = root.querySelector('svg.ui-install-svg');
  if (svg) {
    const s = R(svg);
    const c = R(svg.parentElement);
    if (s.width < 60 || s.left < c.left - 1 || s.right > c.right + 1 || s.top < c.top - 1 || s.bottom > c.bottom + 1) out.clipped.push(`svg ${box(s)} ⊄ ${box(c)}`);
  }
  for (const n of html) {
    const st = getComputedStyle(n);
    if (st.display === 'inline') continue;
    if (n.scrollWidth > n.clientWidth + 1) out.clipped.push(`${name(n)} w ${n.scrollWidth}/${n.clientWidth}`);
    if (/(hidden|clip)/.test(st.overflowY) && n !== root && n.scrollHeight > n.clientHeight + 2) out.clipped.push(`${name(n)} h ${n.scrollHeight}/${n.clientHeight}`);
  }
  for (const parent of html) {
    const kids = [...parent.children].filter((k) => !(k instanceof SVGElement) && shown(k) && !/(absolute|fixed)/.test(getComputedStyle(k).position));
    for (let i = 0; i < kids.length; i += 1)
      for (let j = i + 1; j < kids.length; j += 1) {
        const a = R(kids[i]);
        const c = R(kids[j]);
        if (Math.min(a.right, c.right) - Math.max(a.left, c.left) > 1 && Math.min(a.bottom, c.bottom) - Math.max(a.top, c.top) > 1) out.overlaps.push(`${name(kids[i])}×${name(kids[j])}`);
      }
  }
  const scroll0 = body.scrollTop;
  for (const btn of root.querySelectorAll('button')) {
    if (!shown(btn)) continue;
    btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = R(btn);
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !(hit === btn || btn.contains(hit))) out.occluded.push(`${name(btn)}→${hit ? name(hit) : 'null'}`);
  }
  body.scrollTop = body.scrollHeight;
  out.reachBottom = R(root).bottom <= R(body).bottom + 1.5;
  body.scrollTop = scroll0;
  return out;
}

/** R2：點擊提示圓點（含 igTapDot 最大 scale 1.1）不得與任何 SVG 文字、「⋮」小圓點符號或「分享」圖示重疊。 */
export function tapDotProbe(sel) {
  const root = document.querySelector(sel);
  const svg = root?.querySelector('svg.ui-install-svg[data-scene]');
  if (!svg) return { missing: true };
  const freeze = document.createElement('style');
  freeze.textContent = '.ui-install-svg, .ui-install-svg * { animation: none !important; transition: none !important; }';
  document.head.appendChild(freeze);
  try {
    const R = (n) => n.getBoundingClientRect();
    const indicator = new Set(svg.querySelectorAll('.ig-tap-indicator, .ig-tap-indicator *'));
    const dots = [...svg.querySelectorAll('.ig-tap-dot')];
    const texts = [...svg.querySelectorAll('text')].filter((t) => t.textContent.trim());
    const targets = [
      ...texts.map((t) => ({ kind: 'text', label: t.textContent.trim(), node: t })),
      ...[...svg.querySelectorAll('circle')]
        .filter((c) => !indicator.has(c) && Number(c.getAttribute('r')) <= 2.5)
        .map((c) => ({ kind: 'glyph', label: `○(${c.getAttribute('cx')},${c.getAttribute('cy')})`, node: c })),
      ...[...svg.querySelectorAll('.ig-share-glyph')].map((g) => ({ kind: 'share', label: '分享圖示', node: g })),
    ];
    const hits = [];
    for (const dot of dots) {
      const d = R(dot);
      const cx = (d.left + d.right) / 2;
      const cy = (d.top + d.bottom) / 2;
      const hw = (d.width / 2) * 1.1;
      const hh = (d.height / 2) * 1.1;
      for (const t of targets) {
        const r = R(t.node);
        if (Math.min(cx + hw, r.right) - Math.max(cx - hw, r.left) > 0.2 && Math.min(cy + hh, r.bottom) - Math.max(cy - hh, r.top) > 0.2) hits.push(`${t.kind}:${t.label}`);
      }
    }
    const keyTargets = targets.filter((t) => (t.kind === 'text' && /新增|安裝|⋮|分享|主畫面/.test(t.label)) || t.kind !== 'text').map((t) => t.label);
    return { scene: svg.dataset.scene, dots: dots.length, rings: svg.querySelectorAll('.ig-pulse-ring').length, texts: texts.length, keyTargets: [...new Set(keyTargets)].slice(0, 8), hits };
  } finally {
    freeze.remove();
  }
}

async function press(page, selector, tap) {
  const loc = page.locator(selector).first();
  await loc.scrollIntoViewIfNeeded().catch(() => {});
  if (tap) await loc.tap();
  else await loc.click();
}

async function waitGuide(page, predicate, timeout = 3000) {
  const deadline = Date.now() + timeout;
  let st = null;
  while (Date.now() < deadline) {
    st = await page.evaluate(guideStateProbe, GUIDE_ROOT);
    if (st && predicate(st)) return st;
    await sleep(60);
  }
  return st;
}

/** 開啟教學彈窗當下立刻擷取的初始狀態（避免開窗與 auditInstallGuide 之間的其他檢核耗時超過 4.2 s 自動換步造成競態）。 */
const INITIAL_GUIDE_STATE = new WeakMap();

async function captureInitialGuideState(page) {
  const st = await waitGuide(page, (x) => x.platform !== undefined);
  if (st) INITIAL_GUIDE_STATE.set(page, st);
  else INITIAL_GUIDE_STATE.delete(page);
}

export async function openGuideFromBanner(page, tap) {
  INITIAL_GUIDE_STATE.delete(page);
  await press(page, `${BANNER} [data-install-action="open-guide"]`, tap);
  await page.locator(GUIDE_ROOT).first().waitFor({ state: 'visible', timeout: 5000 });
  await captureInitialGuideState(page);
}

/** 從標題「操作教學與出招表」開啟，再點「加入主畫面」常駐分頁。 */
export async function openGuideFromMenu(page, tap, scope = '.ui-screen-title') {
  INITIAL_GUIDE_STATE.delete(page);
  const btn = page.locator(scope).getByRole('button', { name: '操作教學與出招表', exact: true }).first();
  if (tap) await btn.tap();
  else await btn.click();
  await page.locator(`${MODAL} [data-guide-tab]`).first().waitFor({ state: 'visible', timeout: 5000 });
  await press(page, `${MODAL} [data-guide-tab="install"]`, tap);
  await page.locator(GUIDE_ROOT).first().waitFor({ state: 'visible', timeout: 5000 });
  await captureInitialGuideState(page);
}

export async function closeGuide(page, tap) {
  INITIAL_GUIDE_STATE.delete(page);
  const btn = page.locator(`${MODAL} button.ui-btn-ghost`, { hasText: /^關閉$/ }).first();
  if (tap) await btn.tap();
  else await btn.click();
  await page.locator(MODAL).first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
}

/**
 * expect：{ platform, variant, standalone, scene1, otherScene1, notice: { tone, re } }。
 * 依序：預設平台 → （選配）自動播放前進 → 暫停 → 3 步驟逐一（版面＋R2）→ 循環／上一步／圓點／步驟卡 → 切換另一平台 3 步驟 → 切回 → 恢復播放。
 */
export async function auditInstallGuide(page, check, { label, tap, expect, autoAdvance = false, reducedMotion = false }) {
  const other = expect.platform === 'ios' ? 'android' : 'ios';
  const captured = INITIAL_GUIDE_STATE.get(page) ?? null;
  INITIAL_GUIDE_STATE.delete(page);
  let st = captured ?? (await waitGuide(page, (x) => x.platform !== undefined));
  check(`${label}：操作教學「加入主畫面」常駐分頁開啟（aria-selected、tabpanel 內含教學）`, Boolean(st && st.tabSelected === 'true' && st.inPanel), st && { tab: st.tabSelected, inPanel: st.inPanel });
  check(
    `${label}：預設顯示 ${PLATFORM_NAME[expect.platform]} 3 步驟動畫教學（步驟 1、場景 ${expect.scene1}）`,
    Boolean(st && st.platform === expect.platform && st.step === '1' && st.scene === expect.scene1 && st.steps.length === 3 && st.steps.every((x) => x.title && x.desc) && st.dots === 3 && st.pressed[expect.platform] === 'true' && st.pressed[other] === 'false'),
    st && { platform: st.platform, step: st.step, scene: st.scene, titles: st.steps.map((x) => x.title) },
  );
  check(
    `${label}：情境 guide=${expect.variant}、standalone=${expect.standalone}、環境提示 ${expect.notice.tone}`,
    Boolean(st && st.variant === expect.variant && st.standalone === String(expect.standalone) && st.notice.tone === expect.notice.tone && (!expect.notice.re || expect.notice.re.test(`${st.notice.badge} ${st.notice.text}`))),
    st && { variant: st.variant, standalone: st.standalone, notice: st.notice },
  );
  if (!reducedMotion) {
    check(`${label}：步驟動畫預設播放（data-playing=true、SVG keyframes 運作）`, st?.playing === 'true' && !st.paused && st.dotAnimation && st.dotAnimation !== 'none', st && { playing: st.playing, dotAnimation: st.dotAnimation });
  }
  if (autoAdvance && !reducedMotion) {
    const adv = await waitGuide(page, (x) => x.step === '2', 6500);
    check(`${label}：播放中約 4.2 秒自動前進至步驟 2`, adv?.step === '2' && adv.scene === LATER_SCENES[expect.platform][0], adv && { step: adv.step, scene: adv.scene });
    await press(page, `${GUIDE_ROOT} [data-install-dot="1"]`, tap);
    st = await waitGuide(page, (x) => x.step === '1');
  }
  // 暫停（避免逐步檢核時自動前進）
  if (st?.playing === 'true') {
    await press(page, `${GUIDE_ROOT} [data-install-action="toggle-play"]`, tap);
    st = await waitGuide(page, (x) => x.playing === 'false');
    check(`${label}：暫停鈕停住步驟與 SVG 動畫（data-playing=false、animation-play-state paused）`, st?.playing === 'false' && st.paused && st.playPressed === 'false' && st.dotPlayState === 'paused', st && { playing: st.playing, playState: st.dotPlayState });
    // 若於開窗後、暫停前的外部檢核（如全頁 backdrop-filter 掃描）耗時逾 4.2 s 而自動切至後續步驟，
    // 暫停後切回步驟 1 再逐一走查 1→2→3（開窗預設步驟 1 已由上方 captured 初始快照嚴格驗證）。
    if (!reducedMotion && st?.step !== '1') {
      await press(page, `${GUIDE_ROOT} [data-install-dot="1"]`, tap);
      st = await waitGuide(page, (x) => x.step === '1');
    }
  }

  const layoutIssues = [];
  const r2Hits = [];
  const r2Scenes = [];
  let maxScroll = 0;
  const audit = async () => {
    const lay = await page.evaluate(guideLayoutProbe, GUIDE_ROOT);
    const dot = await page.evaluate(tapDotProbe, GUIDE_ROOT);
    maxScroll = Math.max(maxScroll, lay.bodyScroll ?? 0);
    const problems = [
      ...(lay.missing ? ['root missing'] : []),
      ...(lay.dialogInViewport === false ? [`dialog ${lay.dialog} 超出視口`] : []),
      ...(lay.page && (lay.page.w > lay.page.vw + 1 || lay.page.h > lay.page.vh + 1) ? [`頁面溢位 ${lay.page.w}×${lay.page.h}`] : []),
      ...(lay.reachBottom === false ? ['捲動無法到底'] : []),
      ...(lay.outsideX ?? []).map((x) => `出界 ${x}`),
      ...(lay.clipped ?? []).map((x) => `裁切 ${x}`),
      ...(lay.overlaps ?? []).map((x) => `重疊 ${x}`),
      ...(lay.occluded ?? []).map((x) => `遮擋 ${x}`),
    ];
    if (problems.length) layoutIssues.push(`${dot.scene}: ${problems.slice(0, 4).join(' | ')}`);
    r2Scenes.push(`${dot.scene}(${dot.dots}點/${dot.keyTargets.join('、')})`);
    if (dot.missing || dot.dots === 0) r2Hits.push(`${dot.scene ?? '?'}: 無點擊提示`);
    for (const h of dot.hits ?? []) r2Hits.push(`${dot.scene}: ${h}`);
  };
  const walk = async (platform, scene1) => {
    const scenes = [];
    for (let i = 1; i <= 3; i += 1) {
      if (i > 1) await press(page, `${GUIDE_ROOT} [data-install-action="next-step"]`, tap);
      st = await waitGuide(page, (x) => x.step === String(i) && x.platform === platform);
      scenes.push(st?.scene);
      await audit();
    }
    return scenes;
  };

  const scenesA = await walk(expect.platform, expect.scene1);
  const wantA = [expect.scene1, ...LATER_SCENES[expect.platform]];
  check(`${label}：${PLATFORM_NAME[expect.platform]} 3 步驟場景依序切換（下一步）`, scenesA.join(',') === wantA.join(','), scenesA);
  // 循環與其他導覽
  const nav = [];
  await press(page, `${GUIDE_ROOT} [data-install-action="next-step"]`, tap);
  nav.push(['next 3→1', (await waitGuide(page, (x) => x.step === '1'))?.step === '1']);
  await press(page, `${GUIDE_ROOT} [data-install-action="prev-step"]`, tap);
  nav.push(['prev 1→3', (await waitGuide(page, (x) => x.step === '3'))?.step === '3']);
  await press(page, `${GUIDE_ROOT} [data-install-dot="2"]`, tap);
  nav.push(['dot 2', (await waitGuide(page, (x) => x.step === '2' && x.activeDot === '2'))?.activeDot === '2']);
  await press(page, `${GUIDE_ROOT} [data-install-step="1"]`, tap);
  const back1 = await waitGuide(page, (x) => x.step === '1' && x.steps[0]?.active);
  nav.push(['card 1', back1?.step === '1' && back1.steps[0].active]);
  check(`${label}：步驟導覽（下一步循環、上一步、圓點、步驟卡）`, nav.every(([, ok]) => ok), nav.map(([k, ok]) => `${k}:${ok ? 'ok' : 'x'}`).join(' '));

  await press(page, `${GUIDE_ROOT} [data-install-platform="${other}"]`, tap);
  st = await waitGuide(page, (x) => x.platform === other && x.step === '1');
  const switched = st?.platform === other && st.pressed[other] === 'true' && st.pressed[expect.platform] === 'false' && st.scene === expect.otherScene1;
  const scenesB = await walk(other, expect.otherScene1);
  const wantB = [expect.otherScene1, ...LATER_SCENES[other]];
  await press(page, `${GUIDE_ROOT} [data-install-platform="${expect.platform}"]`, tap);
  const back = await waitGuide(page, (x) => x.platform === expect.platform && x.step === '1');
  check(
    `${label}：可切換檢視 ${PLATFORM_NAME[other]} 3 步驟（場景 ${expect.otherScene1} 起）並切回 ${PLATFORM_NAME[expect.platform]}`,
    switched && scenesB.join(',') === wantB.join(',') && back?.platform === expect.platform && back.scene === expect.scene1,
    { scenes: scenesB, back: back && { platform: back.platform, scene: back.scene } },
  );
  check(`${label}：教學彈窗 6 個場景零重疊、零裁切、按鈕未被遮擋（彈窗在視口內，內容可捲到底，最大捲動 ${maxScroll}px）`, layoutIssues.length === 0, layoutIssues.slice(0, 4).join(' ‖ ') || `${r2Scenes.length} 場景`);
  check(`${label}：R2 點擊提示圓點不遮擋「⋮／新增／安裝／分享」等文字與符號（${r2Scenes.length} 場景）`, r2Hits.length === 0 && r2Scenes.length === 6, r2Hits.length ? r2Hits.slice(0, 6) : r2Scenes);

  if (!reducedMotion) {
    await press(page, `${GUIDE_ROOT} [data-install-action="toggle-play"]`, tap);
    st = await waitGuide(page, (x) => x.playing === 'true');
    check(`${label}：播放鈕恢復步驟動畫（data-playing=true）`, st?.playing === 'true' && !st.paused && st.dotPlayState === 'running', st && { playing: st.playing, playState: st.dotPlayState });
  }
  return { scenes: [...scenesA, ...scenesB], maxScroll };
}

/** prefers-reduced-motion: reduce：教學預設不播放、SVG 與步驟卡動畫全停、不自動前進。須在開啟教學前呼叫 emulateMedia。 */
export async function auditReducedMotion(page, check, { label }) {
  const st = await waitGuide(page, (x) => x.platform !== undefined);
  const anim = await page.evaluate(
    ({ sel, animated }) => {
      const root = document.querySelector(sel);
      const nodes = [...root.querySelectorAll(`${animated}, .ui-install-step-dot, .ui-install-step-card`)];
      const running = nodes.filter((n) => {
        const cs = getComputedStyle(n);
        return cs.animationName !== 'none' || (cs.transitionDuration && cs.transitionDuration.split(',').some((d) => parseFloat(d) > 0));
      });
      const live = typeof document.getAnimations === 'function' ? document.getAnimations().filter((a) => a.effect?.target && root.contains(a.effect.target)).length : 0;
      return { matches: matchMedia('(prefers-reduced-motion: reduce)').matches, nodes: nodes.length, running: running.map((n) => n.getAttribute('class')).slice(0, 4), live };
    },
    { sel: GUIDE_ROOT, animated: ANIMATED_SVG },
  );
  check(
    `${label}：prefers-reduced-motion: reduce → 教學預設暫停（data-playing=false）且 SVG／步驟卡動畫與轉場全停用`,
    anim.matches && st?.playing === 'false' && st.paused && anim.nodes > 0 && anim.running.length === 0 && anim.live === 0,
    { playing: st?.playing, ...anim },
  );
  await sleep(4800);
  const later = await waitGuide(page, () => true, 200);
  check(`${label}：reduced-motion 下 4.8 秒後仍停在步驟 1（不自動前進）`, later?.step === '1', later && { step: later.step });
}

// ---------------------------------------------------------------------------
// 提示關閉持久化、一鍵安裝
// ---------------------------------------------------------------------------

async function waitInstall(page, predicate, timeout = 5000) {
  const deadline = Date.now() + timeout;
  let last = null;
  while (Date.now() < deadline) {
    last = await page.evaluate(() => window.__ARENA__?.snapshot?.().install ?? null);
    if (last && predicate(last)) return last;
    await sleep(80);
  }
  return last;
}

export async function auditHintDismiss(page, check, { label, tap, waitTitle }) {
  await press(page, `${BANNER} [data-install-action="dismiss-hint"]`, tap);
  const after = await waitInstall(page, (x) => x.hintDismissed === true && x.titleHint === false);
  const stored = await page.evaluate((k) => localStorage.getItem(k), HINT_KEY);
  const hidden = !(await page.locator(BANNER).first().isVisible());
  check(`${label}：關閉提示立即隱藏並持久化（localStorage ${HINT_KEY}=dismissed）`, after?.hintDismissed === true && after.titleHint === false && stored === 'dismissed' && hidden, { install: after && { hintDismissed: after.hintDismissed, titleHint: after.titleHint }, stored, hidden });
  await page.reload({ waitUntil: 'load' });
  await waitTitle();
  await sleep(400);
  const reloaded = await waitInstall(page, (x) => x.hintDismissed === true, 3000);
  const hidden2 = !(await page.locator(BANNER).first().isVisible());
  check(`${label}：重新載入後提示維持隱藏（hintDismissed=true、titleHint=false）`, reloaded?.hintDismissed === true && reloaded.titleHint === false && hidden2, reloaded && { hintDismissed: reloaded.hintDismissed, titleHint: reloaded.titleHint, hidden: hidden2 });
}

/** 合成 beforeinstallprompt → 一鍵安裝按鈕 → prompt() 於點擊同輪呼叫 → accepted → appinstalled 後提示隱藏並記錄安裝。 */
export async function dispatchBeforeInstallPrompt(page) {
  await page.evaluate(() => {
    window.__e2ePromptCalls = 0;
    const ev = new Event('beforeinstallprompt', { cancelable: true });
    ev.prompt = () => {
      window.__e2ePromptCalls += 1;
      return Promise.resolve();
    };
    ev.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });
    window.dispatchEvent(ev);
  });
  return waitInstall(page, (x) => x.promptAvailable === true);
}

export async function auditOneTapPrompt(page, check, { label, tap }) {
  await press(page, `${BANNER} [data-install-action="one-tap"]`, tap);
  const accepted = await waitInstall(page, (x) => x.lastOutcome === 'accepted' && x.promptPending === false);
  const calls = await page.evaluate(() => window.__e2ePromptCalls ?? 0);
  check(`${label}：一鍵安裝於點擊同輪呼叫 prompt()，選擇 accepted 後結果回寫`, calls === 1 && accepted?.lastOutcome === 'accepted', { calls, lastOutcome: accepted?.lastOutcome });
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  const installed = await waitInstall(page, (x) => x.lastOutcome === 'installed' && x.titleHint === false);
  const stored = await page.evaluate((k) => localStorage.getItem(k), INSTALLED_KEY);
  const hidden = !(await page.locator(BANNER).first().isVisible());
  check(`${label}：appinstalled 後標題提示自動隱藏並記錄（${INSTALLED_KEY}=installed）`, installed?.lastOutcome === 'installed' && installed.titleHint === false && stored === 'installed' && hidden, { lastOutcome: installed?.lastOutcome, stored, hidden });
}
