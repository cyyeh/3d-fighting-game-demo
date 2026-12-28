#!/usr/bin/env node
/**
 * 行動裝置端對端驗收（Playwright + Chromium／可選 WebKit WebGL，對 `vite preview` 的生產建置執行）。
 *
 * Chromium 以 CDP Input.dispatchTouchEvent 送出真實多點觸控與捏合手勢；WebKit（--engine=webkit）無 CDP，
 * 改以合成 PointerEvent(pointerType=touch) 與 zoomGuard 事件驗證。12 職業 × 12 場地：各視口選角列（12 卡、行動單排橫滑自動捲入、
 * 不遮擋 3D 展示台）、選場地網格逐一觸控 12 張（不被底部操作列遮擋、不截字）、手機橫向 12 場地巡檢（開局構圖、low 預算、效能）。涵蓋：
 *   - 手機橫向（iPhone 13 844×390、DPR 3、安全區）：行動低畫質（DPR 1.0、陰影 512、零 normal 貼圖）、
 *     標題 → 模式 → 選角（3D 展示台可見、切角、試演）→ 場地（操作列不透字、卡片不裁切）→ BO3 與結算（頂部不裁切）；
 *     開局右側對手構圖不被 9 鍵遮擋、無 backdrop-filter、防捏合／雙擊縮放、旋轉×2＋網址列伸縮對齊、
 *     WebGL context 遺失→恢復反射復原與零 INVALID_OPERATION、360° 搖桿、9 鍵、多指與中斷防卡鍵、各場地效能。
 *   - 超矮橫屏（780×320，模擬 iOS Chrome／Safari 網址列＋工具列壓縮高度）：全流程零重疊／零裁切、
 *     開局構圖、防縮放、旋轉與網址列伸縮復原、context 恢復、多指觸控與倉庫場地效能。
 *   - 手機直向（390×844）：橫屏引導、選單可略過、直向選場地卡片不截字、對戰中轉直向自動暫停並清空觸控。
 *   - 平板（iPad 1180×820、Android 平板 1024×768）：選角 3D 展示台、觸控覆層與對戰構圖。
 *   - 區網大廳與掃碼降級（e2e/lanAudit.mjs）：5 個行動／平板視口全面稽核區網大廳 4 個面板（choose／host_offer／guest 輸入／failed）零重疊、零水平溢位與 N8 零 backdrop-filter，
 *     並跨 5 視口涵蓋 5 種相機降級模式（insecure／unsupported／denied／no_camera／error）；另於 844×390 執行桌機 1366×768 房主 P1 ↔ 手機 844×390 加入方 P2（slot=1）跨比例雙頁 WebRTC 實戰（取代舊同機觸控實驗場），
 *     驗證多點觸控操控 P2、HUD 身分與滿氣必殺鍵發光、不同螢幕比例下 playerViewYaws 零 desync、暫停與斷線釋放及 N1–N9。
 *   - 加入主畫面（e2e/installAudit.mjs）：上述 5 視口標題提示零重疊零裁切、教學彈窗預設平台 3 步驟＋切換、R2、R3、
 *     橫屏引導與對戰中不顯示；--only=install 矩陣：iPadOS Macintosh UA（Safari／Chrome＋5 觸控點）、Mac 無觸控、
 *     Android 手機 Chrome（844×390、780×320、一鍵安裝）、Facebook／LINE 站內瀏覽器、standalone（navigator／display-mode）、
 *     提示關閉持久化、reduced-motion、GitHub Pages 情境（無 CSP → manifest linked）。預覽 CSP 套用於所有同源 text/html 回應（R1）。
 *
 * 用法：
 *   npm run build && npm run e2e:mobile                 完整行動驗收（含 844×390 BO3 與跨比例雙頁 WebRTC、780×320、直向、平板與加入主畫面）
 *   npm run e2e:mobile -- --quick                       快速（不打滿 BO3）
 *   npm run e2e:mobile -- --only=landscape,short        只跑指定裝置（landscape / short / portrait / tablet / tablet-android / install）
 *   npm run e2e:mobile -- --engine=webkit               以 WebKit 執行（選配；主機未安裝或 WebRTC 不支援時誠實標記邊界）
 *   npm run e2e:mobile -- --lan-raw-ip                  停用 mDNS 隱藏本機 IP（預設啟用真實 mDNS）
 *   npm run e2e:mobile -- --headed | --swiftshader | --no-csp | --no-proxy   同 e2e/acceptance.mjs
 *   E2E_MOBILE_PORT=4320                                預覽埠
 *
 * 產物：e2e/artifacts/mobile/report.json（WebKit 輸出至 e2e/artifacts/mobile-webkit/report.json）與各階段截圖。
 * 結束碼：0 = 全部檢核通過；1 = 有檢核失敗或 Console 致命錯誤／未捕獲例外／404／429／外部請求／INVALID_OPERATION。
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium, webkit } from 'playwright';
import {
  BANNER,
  auditHintDismiss,
  auditInPageIcons,
  auditInstallGuide,
  auditOneTapPrompt,
  auditReducedMotion,
  auditTitleBanner,
  auditWebAppFiles,
  auditWebAppHead,
  closeGuide,
  dispatchBeforeInstallPrompt,
  e2eGuardsInit,
  isHtmlResponse,
  maxTouchPointsInit,
  openGuideFromBanner,
  openGuideFromMenu,
  standaloneInit,
  waitManifestLink,
} from './installAudit.mjs';
import {
  LAN_CHROMIUM_ARGS,
  LAN_RAW_IP_ARG,
  LanWebRtcConnectError,
  RoomPageResourceError,
  PREVIEW_CSP,
  auditLanDisconnect,
  auditLanLobby,
  auditScanFallback,
  createPeer,
  finalizePeer,
  lanConnect,
  lanGuardsInit,
  lanPauseResume,
  peerFromPage,
  scanFallbackInit,
  auditCrowdHud,
  auditMobileBackdrop,
  auditRoomLayout,
  auditSpectatorBar,
  auditStandings,
  auditTargetSwitch,
  createLanKeyboardBot,
  disbandRoom,
  lanSelect,
  openRoomPeers,
  roomAssemble,
  roomFight,
  roomLineup,
  roomDisconnect,
  roomPairSeat,
  roomPageResourceError,
  roomRotate,
  roomSelect,
  roomSetRole,
} from './lanAudit.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ARGV = process.argv.slice(2);
const ARGS = new Set(ARGV);
const QUICK = ARGS.has('--quick');
const HEADED = ARGS.has('--headed');
const LAN_RAW_IP = ARGS.has('--lan-raw-ip');
const ENGINE = (ARGV.find((a) => a.startsWith('--engine=')) ?? '--engine=chromium').slice('--engine='.length);
const ONLY = (ARGV.find((a) => a.startsWith('--only=')) ?? '').slice('--only='.length).split(',').filter(Boolean);
const GPU_MODE = ARGS.has('--swiftshader') ? 'swiftshader' : (process.env.E2E_GPU ?? 'auto');
const PORT = Number(process.env.E2E_MOBILE_PORT ?? (ENGINE === 'webkit' ? 4322 : 4320));
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ART = path.join(ROOT, 'e2e', 'artifacts', ENGINE === 'webkit' ? 'mobile-webkit' : 'mobile');
/**
 * 實戰幀時間 p95 預算：Chromium 34 ms（≈ 2 個 60 Hz vsync，計時精度 0.1 ms）。
 * WebKit（WPE headless）另訂 40 ms：其 performance.now()／rAF 時間戳粗化至 1 ms，2-vsync 幀量得 33–35 ms；
 * 且觸控只能逐一以 page.evaluate 派送合成 PointerEvent，IPC 與 WPE 合成器共用主執行緒。
 * 實測（e2e/artifacts/diag/wkhitch.mjs，原木鋸木廠 844×390）：遊戲 rAF 回呼 JS p95 3 ms、零 > 3 ms WebGL 呼叫、
 * 待機 60 FPS（p95 18 ms）；頁內直接派送觸控（無 IPC）實戰 p95 20–27 ms；經 IPC 派送時 p95 落在 27–35 ms。
 * 平均 FPS ≥ 30、draw calls、三角面等其餘預算兩引擎一致。
 */
const FRAME_P95_BUDGET_MS = ENGINE === 'webkit' ? 40 : 34;

// PREVIEW_CSP 唯一定義於 e2e/lanAudit.mjs，--no-csp 可關閉。
const APPLY_CSP = !ARGS.has('--no-csp');
const EMULATE_PROXY = !ARGS.has('--no-proxy');
const PROXY_MAX_INFLIGHT = 12;
const PROXY_ASSET_LATENCY_MS = Number(process.env.E2E_ASSET_LATENCY_MS ?? 120);
const proxyStats = { requests: 0, peakInflight: 0, rejected429: 0 };

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPAD_UA =
  'Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID_TABLET_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ANDROID_PHONE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const ANDROID_FB_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/478.0.0.40.86;]';
/** iPadOS 13+ 預設「桌面版網站」：UA 為 Macintosh，只能以多點觸控辨識。 */
const IPADOS_DESKTOP_SAFARI_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const IPADOS_DESKTOP_CHROME_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
const IPHONE_LINE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.9.0';

const DEVICES = {
  landscape: {
    label: 'iPhone 13 橫向',
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_UA,
    // iPhone 13 橫向：左右瀏海 47px、底部 Home 指示條 21px
    safeArea: { top: 0, left: 47, bottom: 21, right: 47 },
  },
  short: {
    label: 'iPhone 超矮橫屏 780×320',
    viewport: { width: 780, height: 320 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_UA,
    safeArea: { top: 0, left: 47, bottom: 21, right: 47 },
  },
  portrait: {
    label: 'iPhone 13 直向',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_UA,
    safeArea: { top: 47, left: 0, bottom: 34, right: 0 },
  },
  tablet: {
    label: 'iPad Air 橫向 1180×820',
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 2,
    userAgent: IPAD_UA,
    safeArea: { top: 24, left: 0, bottom: 20, right: 0 },
  },
  'tablet-android': {
    label: 'Android 平板 1024×768',
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 2,
    userAgent: ANDROID_TABLET_UA,
    safeArea: null,
  },
};

/**
 * 加入主畫面情境矩陣（--only=install）：只驗標題提示與教學彈窗，不進對戰。
 * 欄位：maxTouchPoints（init script 覆寫，兩引擎一致）、standalone（'navigator' | 'media'）、reducedMotion、
 * csp（false = GitHub Pages 情境不套預覽 CSP）、mobile（false = 桌機 Mac，免行動 low 畫質檢核）。
 */
const INSTALL_DEVICES = {
  'ipados-safari': {
    label: 'iPadOS 桌面版 UA（Macintosh＋5 觸控點）Safari 1180×820',
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 2,
    userAgent: IPADOS_DESKTOP_SAFARI_UA,
    maxTouchPoints: 5,
    safeArea: null,
  },
  'ipados-chrome': {
    label: 'iPadOS 桌面版 UA（Macintosh＋5 觸控點）Chrome 1180×820',
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 2,
    userAgent: IPADOS_DESKTOP_CHROME_UA,
    maxTouchPoints: 5,
    safeArea: null,
  },
  'mac-safari': {
    label: 'Mac Safari（Macintosh、無觸控）1180×820',
    viewport: { width: 1180, height: 820 },
    deviceScaleFactor: 2,
    userAgent: IPADOS_DESKTOP_SAFARI_UA,
    mobile: false,
    safeArea: null,
  },
  'android-phone': {
    label: 'Android 手機 Chrome 844×390',
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 2.625,
    userAgent: ANDROID_PHONE_UA,
    safeArea: { top: 0, left: 32, bottom: 0, right: 0 },
  },
  'android-phone-short': {
    label: 'Android 手機 Chrome 超矮橫屏 780×320',
    viewport: { width: 780, height: 320 },
    deviceScaleFactor: 2.625,
    userAgent: ANDROID_PHONE_UA,
    safeArea: { top: 0, left: 32, bottom: 0, right: 0 },
  },
  'android-in-app': {
    label: 'Android Facebook 站內瀏覽器 780×320',
    viewport: { width: 780, height: 320 },
    deviceScaleFactor: 2.625,
    userAgent: ANDROID_FB_UA,
    safeArea: null,
  },
  'ios-line': {
    label: 'iPhone LINE 站內瀏覽器 844×390',
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_LINE_UA,
    safeArea: { top: 0, left: 47, bottom: 21, right: 47 },
  },
  'ios-standalone': {
    label: 'iPhone 主畫面 standalone（navigator.standalone）844×390',
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_UA,
    standalone: 'navigator',
    safeArea: { top: 0, left: 47, bottom: 21, right: 47 },
  },
  'android-standalone': {
    label: 'Android 平板 standalone（display-mode）1024×768',
    viewport: { width: 1024, height: 768 },
    deviceScaleFactor: 2,
    userAgent: ANDROID_TABLET_UA,
    standalone: 'media',
    safeArea: null,
  },
  'iphone-dismiss': {
    label: 'iPhone 提示關閉持久化 844×390',
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_UA,
    safeArea: { top: 0, left: 47, bottom: 21, right: 47 },
  },
  'reduced-motion': {
    label: 'iPhone 直向 reduced-motion 390×844',
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_UA,
    reducedMotion: 'reduce',
    safeArea: { top: 47, left: 0, bottom: 34, right: 0 },
  },
  'pages-ios': {
    label: 'GitHub Pages 情境（無 CSP）iPhone 844×390',
    viewport: { width: 844, height: 390 },
    deviceScaleFactor: 3,
    userAgent: IPHONE_UA,
    csp: false,
    safeArea: { top: 0, left: 47, bottom: 21, right: 47 },
  },
};
Object.assign(DEVICES, INSTALL_DEVICES);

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
/** 行動 12 場地巡檢陣容：主場職業 vs 往後第 5 張場地的主場職業（新舊職業交錯）。 */
const STAGE_PAIRS = Object.fromEntries(STAGE_IDS.map((id, i) => [id, [STAGE_HOME[id], STAGE_HOME[STAGE_IDS[(i + 5) % STAGE_IDS.length]]]]));
const TOUCH_BUTTONS = ['light', 'heavy', 'guard', 'jump', 'dash', 'skill_1', 'skill_2', 'skill_3', 'ultimate'];
/** 行動 low 畫質的 DPR 上限與陰影貼圖（src/render/renderer.ts MOBILE_PROFILES.low）。 */
const MOBILE_LOW_BUDGET = { maxPixelRatio: 1, shadowMapSize: 512 };

// ---------------------------------------------------------------------------
// 檢核紀錄
// ---------------------------------------------------------------------------

const checks = [];
const perf = {};
const uncovered = [];
const lanGuardSamples = [];
const timeline = [];

function recordLanGuards(device, snap, error = null) {
  lanGuardSamples.push({
    device,
    ok: Boolean(snap),
    error,
    wasmCount: snap?.wasmCount ?? null,
    created: snap?.created ?? null,
    closed: snap?.closed ?? null,
    iceServerViolations: snap?.iceServerViolations ?? null,
    configsOk: snap ? snap.configs.every((c) => c.iceServersLen === 0 && !c.hasStunTurn) : false,
  });
}

function recordUncovered(area, reason, detail = {}) {
  uncovered.push({ device: currentDevice || 'global', area, reason, detail });
}
const t0 = Date.now();
let currentDevice = '';

function log(message) {
  const line = `[mobile +${((Date.now() - t0) / 1000).toFixed(1)}s] ${message}`;
  timeline.push(line);
  console.log(line);
}

function check(name, ok, detail = '') {
  const text = typeof detail === 'string' ? detail : JSON.stringify(detail);
  const full = currentDevice ? `[${currentDevice}] ${name}` : name;
  checks.push({ name: full, ok: !!ok, detail: text });
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${full}${text ? `  — ${text}` : ''}`);
  return !!ok;
}

// ---------------------------------------------------------------------------
// 預覽伺服器與瀏覽器
// ---------------------------------------------------------------------------

async function startPreview() {
  if (!existsSync(path.join(ROOT, 'dist', 'index.html'))) throw new Error('找不到 dist/index.html：請先執行 npm run build');
  const vite = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(process.execPath, [vite, 'preview', '--port', String(PORT), '--strictPort', '--host', '127.0.0.1'], {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) throw new Error(`vite preview 結束（${child.exitCode}）：${output}`);
    try {
      if ((await fetch(`${ORIGIN}/`)).ok) return child;
    } catch {
      /* 尚未就緒 */
    }
    await sleep(150);
  }
  child.kill();
  throw new Error(`vite preview 啟動逾時：${output}`);
}

const GPU_ARGS = ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu-rasterization'];
const COMMON_ARGS = [
  '--autoplay-policy=no-user-gesture-required',
  '--js-flags=--expose-gc',
  ...LAN_CHROMIUM_ARGS,
  ...(LAN_RAW_IP ? [LAN_RAW_IP_ARG] : []),
];

async function probeRenderer(browser) {
  const p = await browser.newPage();
  try {
    return await p.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return null;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    });
  } finally {
    await p.close();
  }
}

async function launchBrowser() {
  if (ENGINE === 'webkit') {
    const browser = await webkit.launch({ headless: !HEADED });
    try {
      const renderer = await probeRenderer(browser);
      return { browser, renderer, gpu: Boolean(renderer && !/swiftshader|llvmpipe/i.test(renderer)) };
    } catch (error) {
      await browser.close().catch(() => {});
      throw error;
    }
  }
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

/** 注入頁面：幀時間紀錄與 pointer 事件統計（確認觸控事件真的走 pointerType=touch、每指獨立 pointerId）。 */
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
  const pointer = { down: 0, cancel: 0, touchDown: 0, ids: new Set(), maxConcurrent: 0, active: new Set() };
  window.addEventListener(
    'pointerdown',
    (e) => {
      pointer.down += 1;
      if (e.pointerType === 'touch') pointer.touchDown += 1;
      pointer.ids.add(e.pointerId);
      pointer.active.add(e.pointerId);
      pointer.maxConcurrent = Math.max(pointer.maxConcurrent, pointer.active.size);
    },
    true,
  );
  const off = (e) => pointer.active.delete(e.pointerId);
  window.addEventListener('pointerup', off, true);
  window.addEventListener(
    'pointercancel',
    (e) => {
      pointer.cancel += 1;
      off(e);
    },
    true,
  );
  window.__e2ePointer = {
    stats: () => ({ down: pointer.down, cancel: pointer.cancel, touchDown: pointer.touchDown, distinctIds: pointer.ids.size, maxConcurrent: pointer.maxConcurrent }),
  };
  document.addEventListener('securitypolicyviolation', (e) => {
    console.error(`[CSP] ${e.violatedDirective} blocked ${e.blockedURI || '(inline/eval)'}`);
  });
}

// ---------------------------------------------------------------------------
// 單一裝置工作階段
// ---------------------------------------------------------------------------

const issues = { consoleErrors: [], consoleWarnings: [], pageErrors: [], requestFailed: [], badStatus: [], status429: [], external: [], wasmRequests: [], normalTextures: [], workers: [], serviceWorkers: [], manifestFetches: [] };
/** 加入主畫面：Node 端讀到的全部引用圖示（供頁內經代理再驗一次）。 */
let webApp = { manifest: null, iconRefs: [] };

async function openDevice(browser, id) {
  const dev = DEVICES[id];
  currentDevice = dev.label;
  log(`=== 裝置：${dev.label}（${dev.viewport.width}×${dev.viewport.height}，DPR ${dev.deviceScaleFactor}，引擎 ${ENGINE}）===`);
  const mobile = dev.mobile !== false;
  const applyCsp = APPLY_CSP && dev.csp !== false;
  const context = await browser.newContext({
    viewport: dev.viewport,
    screen: dev.viewport,
    deviceScaleFactor: dev.deviceScaleFactor,
    isMobile: mobile,
    hasTouch: mobile,
    userAgent: dev.userAgent,
    locale: 'zh-TW',
    ...(dev.reducedMotion ? { reducedMotion: dev.reducedMotion } : {}),
  });
  await context.addInitScript(pageInstrumentation);
  await context.addInitScript(e2eGuardsInit, { logCsp: true });
  await context.addInitScript(lanGuardsInit);
  if (dev.maxTouchPoints) await context.addInitScript(maxTouchPointsInit, dev.maxTouchPoints);
  if (dev.standalone) await context.addInitScript(standaloneInit, dev.standalone);
  context.on('serviceworker', (w) => issues.serviceWorkers.push(`[${dev.label}] ${w.url()}`));
  if (applyCsp || EMULATE_PROXY) {
    let inflight = 0;
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      // blob:/data: 與頁面同源但不可經 route.fetch 代理（WebKit 會回 Blocked by Web Inspector）
      if (url.protocol === 'blob:' || url.protocol === 'data:' || url.origin !== ORIGIN) return route.continue();
      if (/normal/i.test(url.pathname) && mobile) issues.normalTextures.push(`[${dev.label}] ${url.pathname}`);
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
        if (applyCsp && isHtmlResponse(request, headers)) headers['content-security-policy'] = PREVIEW_CSP;
        await route.fulfill({ response, headers });
      } catch {
        await route.abort().catch(() => {});
      } finally {
        if (EMULATE_PROXY) inflight -= 1;
      }
    });
  }
  const page = await context.newPage();
  const cdp = ENGINE === 'chromium' ? await context.newCDPSession(page) : null;
  const tag = dev.label;
  page.on('console', (m) => {
    const entry = `[${tag}] ${m.type()}: ${m.text()}`;
    if (m.type() === 'error') issues.consoleErrors.push(entry);
    else if (m.type() === 'warning') issues.consoleWarnings.push(entry);
  });
  page.on('pageerror', (e) => issues.pageErrors.push(`[${tag}] ${String(e?.stack ?? e)}`));
  page.on('worker', (w) => issues.workers.push(`[${tag}] ${w.url()}`));
  page.on('requestfailed', (r) => issues.requestFailed.push(`[${tag}] ${r.url()} ${r.failure()?.errorText ?? ''}`));
  page.on('response', (r) => {
    if (r.status() >= 400) issues.badStatus.push(`[${tag}] ${r.status()} ${r.url()}`);
    if (r.status() === 429) issues.status429.push(`[${tag}] 429 ${r.url()}`);
    if (/\/manifest\.webmanifest$/.test(new URL(r.url()).pathname)) issues.manifestFetches.push(`[${tag}] ${r.status()} ${r.request().resourceType()}`);
  });
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.protocol === 'data:' || url.protocol === 'blob:') return;
    if (/\.wasm(\?|$)/i.test(url.pathname)) issues.wasmRequests.push(`[${tag}] ${r.url()}`);
    if (url.origin !== ORIGIN) issues.external.push(`[${tag}] ${r.url()}`);
  });

  if (cdp && dev.maxTouchPoints) {
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: dev.maxTouchPoints }).catch(() => {});
  }
  let safeAreaEmulated = false;
  if (cdp && dev.safeArea) {
    try {
      await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: dev.safeArea });
      safeAreaEmulated = true;
    } catch (error) {
      log(`此 Chromium 不支援 Emulation.setSafeAreaInsetsOverride（${String(error?.message ?? error).split('\n')[0]}），改為檢查 CSS env() 宣告`);
    }
  }
  return new Session(id, dev, context, page, cdp, safeAreaEmulated);
}

class Session {
  constructor(id, dev, context, page, cdp, safeAreaEmulated) {
    this.id = id;
    this.dev = dev;
    this.context = context;
    this.page = page;
    this.cdp = cdp;
    this.safeAreaEmulated = safeAreaEmulated;
    /** 本機操作欄位（預設 0=P1；區網加入方跨比例測試時改為 1=P2）。 */
    this.slot = 0;
    /** 進行中的觸控點：id → {x, y}（CDP touchPoints 必須每次帶上全部仍按著的點）。 */
    this.points = new Map();
  }

  async close() {
    if (!this.page.isClosed()) {
      let guardError = null;
      const snap = await this.page
        .evaluate(() => window.__e2eLan?.snapshot?.() ?? null)
        .catch((e) => {
          guardError = String(e?.message ?? e);
          return null;
        });
      recordLanGuards(this.dev.label, snap, guardError);
    }
    await this.context.close().catch(() => {});
  }

  snap() {
    return this.page.evaluate(() => (window.__ARENA__ ? window.__ARENA__.snapshot() : null));
  }

  async waitFor(predicate, label, timeout = 30000, interval = 80) {
    const deadline = Date.now() + timeout;
    let last = null;
    while (Date.now() < deadline) {
      last = await this.snap();
      if (last && predicate(last)) return last;
      await sleep(interval);
    }
    throw new Error(`等待逾時：${label}（最後狀態 ${JSON.stringify(last && { screen: last.screen, phase: last.phase, paused: last.paused, round: last.round })}）`);
  }

  waitScreen(screen, timeout = 30000) {
    return this.waitFor((s) => s.screen === screen, `screen=${screen}`, timeout);
  }

  button(name, scope = null) {
    return (scope ? this.page.locator(scope) : this.page).getByRole('button', { name, exact: true }).first();
  }

  /** 以真實觸控點擊（Playwright tap → touchstart/touchend，瀏覽器合成 pointer 與 click）。 */
  async tapButton(name, scope = null) {
    await this.button(name, scope).tap();
  }

  async tap(locator) {
    await locator.first().tap();
  }

  async screenshot(name) {
    await this.page.screenshot({ path: path.join(ART, `${this.id}-${name}.png`) });
  }

  // ---- 多點觸控：Chromium 走 CDP 真實觸控；WebKit 無 CDP 改以合成 PointerEvent(pointerType=touch) ----

  async #dispatch(type) {
    const touchPoints = [...this.points.entries()].map(([id, p]) => ({ x: p.x, y: p.y, id, radiusX: 6, radiusY: 6, force: 1 }));
    await this.cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  }

  async touchStart(id, x, y) {
    this.points.set(id, { x, y });
    if (this.cdp) return this.#dispatch('touchStart');
    await this.page.evaluate(
      ({ id: pid, x: px, y: py, count }) => {
        const target = document.elementFromPoint(px, py) ?? document.body;
        (window.__e2eWkTargets ??= {})[pid] = target;
        target.dispatchEvent(
          new PointerEvent('pointerdown', {
            pointerId: 100 + pid,
            pointerType: 'touch',
            isPrimary: count === 1,
            clientX: px,
            clientY: py,
            buttons: 1,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      },
      { id, x, y, count: this.points.size },
    );
  }

  async touchMove(id, x, y) {
    this.points.set(id, { x, y });
    if (this.cdp) return this.#dispatch('touchMove');
    await this.page.evaluate(
      ({ id: pid, x: px, y: py }) => {
        const target = window.__e2eWkTargets?.[pid] ?? document.body;
        target.dispatchEvent(
          new PointerEvent('pointermove', {
            pointerId: 100 + pid,
            pointerType: 'touch',
            clientX: px,
            clientY: py,
            buttons: 1,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
      },
      { id, x, y },
    );
  }

  /** CDP 的 touchEnd 只放開列出的觸控點（其餘仍按著），因此只帶這一指。 */
  async touchEnd(id) {
    const p = this.points.get(id);
    if (!p) return;
    this.points.delete(id);
    if (this.cdp) {
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: p.x, y: p.y, id, radiusX: 6, radiusY: 6, force: 1 }] });
      return;
    }
    await this.page.evaluate(
      ({ id: pid, x: px, y: py }) => {
        const target = window.__e2eWkTargets?.[pid] ?? document.body;
        target.dispatchEvent(
          new PointerEvent('pointerup', {
            pointerId: 100 + pid,
            pointerType: 'touch',
            clientX: px,
            clientY: py,
            bubbles: true,
            cancelable: true,
            composed: true,
          }),
        );
        if (window.__e2eWkTargets) delete window.__e2eWkTargets[pid];
      },
      { id, x: p.x, y: p.y },
    );
  }

  /** touchCancel：瀏覽器對全部進行中的指頭送 pointercancel（模擬系統手勢／來電中斷）。 */
  async touchCancel() {
    const ids = [...this.points.keys()];
    this.points.clear();
    if (this.cdp) {
      await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
      return;
    }
    await this.page.evaluate((activeIds) => {
      for (const pid of activeIds) {
        const target = window.__e2eWkTargets?.[pid];
        target?.dispatchEvent(
          new PointerEvent('pointercancel', {
            pointerId: 100 + pid,
            pointerType: 'touch',
            bubbles: true,
            composed: true,
          }),
        );
        if (window.__e2eWkTargets) delete window.__e2eWkTargets[pid];
      }
    }, ids);
  }

  async releaseAll() {
    for (const id of [...this.points.keys()]) await this.touchEnd(id);
  }

  async rect(selector) {
    return this.page.locator(selector).first().evaluate((node) => {
      const r = node.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    });
  }

  async center(selector) {
    const r = await this.rect(selector);
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  }

  async visible(selector) {
    return this.page.locator(selector).first().isVisible().catch(() => false);
  }
}

// ---------------------------------------------------------------------------
// 共用量測
// ---------------------------------------------------------------------------

function intersectArea(a, b) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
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
    over33ms: valid.filter((f) => f > 33.4).length,
  };
}

/** 頁面不得有橫向／縱向捲動溢位，指定元素需完全落在視口內。 */
async function checkNoOverflow(s, label, selectors) {
  const result = await s.page.evaluate((sels) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const doc = document.documentElement;
    const out = { vw, vh, scrollW: doc.scrollWidth, scrollH: doc.scrollHeight, outside: [], scrollable: [] };
    for (const sel of sels) {
      for (const node of document.querySelectorAll(sel)) {
        const r = node.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const style = getComputedStyle(node);
        if (style.visibility === 'hidden' || style.display === 'none') continue;
        if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
          // 位於可觸控捲動的容器內（overflow auto/scroll 且確實可捲）視為可到達；否則就是被裁掉、手指碰不到
          let scroller = null;
          for (let a = node.parentElement; a; a = a.parentElement) {
            const st = getComputedStyle(a);
            const canY = /(auto|scroll)/.test(st.overflowY) && a.scrollHeight > a.clientHeight + 1;
            const canX = /(auto|scroll)/.test(st.overflowX) && a.scrollWidth > a.clientWidth + 1;
            if (canY || canX) {
              const ar = a.getBoundingClientRect();
              if (ar.top >= -1 && ar.bottom <= vh + 1 && ar.left >= -1 && ar.right <= vw + 1) scroller = a;
              break;
            }
          }
          if (scroller) out.scrollable.push(sel);
          else out.outside.push(`${sel} ${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
        }
      }
    }
    return out;
  }, selectors);
  check(`${label}：頁面無溢位，主要元素在視口內或位於可觸控捲動的容器內（無裁切）`, result.scrollW <= result.vw + 1 && result.scrollH <= result.vh + 1 && result.outside.length === 0, {
    viewport: `${result.vw}×${result.vh}`,
    scroll: `${result.scrollW}×${result.scrollH}`,
    outside: result.outside.slice(0, 4),
    inScroller: [...new Set(result.scrollable)],
  });
}

/**
 * 截取區域畫面並在頁面內解碼統計亮度標準差與「非背景」像素比例：
 * 3D 展示台若被隱藏、裁掉或只剩清除色，標準差會接近 0。回傳 {std, mean, busy, data}。
 */
async function regionStats(s, rect) {
  const clip = {
    x: Math.max(0, Math.round(rect.left)),
    y: Math.max(0, Math.round(rect.top)),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  };
  const png = await s.page.screenshot({ clip, scale: 'css' });
  return s.page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const w = 96;
    const h = Math.max(1, Math.round((img.height / img.width) * 96));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0, w, h);
    const px = g.getImageData(0, 0, w, h).data;
    const lum = [];
    for (let i = 0; i < px.length; i += 4) lum.push(0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]);
    const mean = lum.reduce((a, b) => a + b, 0) / lum.length;
    const std = Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length);
    // 清除色 #0b0d12 亮度約 13：與之差 > 18 視為有內容
    const busy = lum.filter((v) => Math.abs(v - 13) > 18).length / lum.length;
    return { std: Math.round(std * 10) / 10, mean: Math.round(mean * 10) / 10, busy: Math.round(busy * 1000) / 1000, lum: lum.map((v) => Math.round(v)) };
  }, png.toString('base64'));
}

function lumDiff(a, b) {
  const n = Math.min(a.lum.length, b.lum.length);
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += Math.abs(a.lum[i] - b.lum[i]);
  return Math.round((sum / Math.max(1, n)) * 10) / 10;
}

/** 行動端全畫面不得套用疊在 WebGL 上方的 backdrop-filter / -webkit-backdrop-filter。 */
async function checkZeroBackdropFilter(s, label) {
  const offenders = await s.page.evaluate(() =>
    [...document.querySelectorAll('*')]
      .filter((n) => {
        const st = getComputedStyle(n);
        if (st.display === 'none' || st.visibility === 'hidden') return false;
        return (st.backdropFilter && st.backdropFilter !== 'none') || (st.webkitBackdropFilter && st.webkitBackdropFilter !== 'none');
      })
      .map((n) => n.className || n.tagName)
      .slice(0, 8),
  );
  check(`${label}：行動端零 backdrop-filter`, offenders.length === 0, offenders);
}

/** 防雙擊與防雙指捏合縮放檢核（visualViewport.scale = 1、視口偏移 0）。 */
async function checkAntiZoom(s, label, tapPoint, pinchPoint = { x: s.dev.viewport.width * 0.5, y: s.dev.viewport.height * 0.5 }) {
  await s.page.touchscreen.tap(Math.round(tapPoint.x), Math.round(tapPoint.y));
  await sleep(60);
  await s.page.touchscreen.tap(Math.round(tapPoint.x), Math.round(tapPoint.y));
  await sleep(400);
  const afterTap = await s.page.evaluate(() => ({
    scale: window.visualViewport?.scale ?? 1,
    ox: window.visualViewport?.offsetLeft ?? 0,
    oy: window.visualViewport?.offsetTop ?? 0,
    sx: window.scrollX,
    sy: window.scrollY,
  }));
  check(
    `${label}：雙擊不觸發縮放與視口偏移（scale=1、offset=0）`,
    Math.abs(afterTap.scale - 1) < 0.01 && Math.abs(afterTap.ox) < 1 && Math.abs(afterTap.oy) < 1 && afterTap.sx === 0 && afterTap.sy === 0,
    afterTap,
  );
  if (s.cdp) {
    let pinchError = null;
    try {
      await s.cdp.send('Input.synthesizePinchGesture', {
        x: Math.round(pinchPoint.x),
        y: Math.round(pinchPoint.y),
        scaleFactor: 2.5,
        relativeSpeed: 800,
        gestureSourceType: 'touch',
      });
    } catch (err) {
      pinchError = String(err?.message ?? err).split('\n')[0];
    }
    await sleep(400);
    const afterPinch = await s.page.evaluate(() => ({
      scale: window.visualViewport?.scale ?? 1,
      ox: window.visualViewport?.offsetLeft ?? 0,
      oy: window.visualViewport?.offsetTop ?? 0,
      sx: window.scrollX,
      sy: window.scrollY,
    }));
    check(
      `${label}：雙指捏合 ×2.5 不觸發縮放與視口偏移（scale=1、offset=0）`,
      pinchError === null &&
        Math.abs(afterPinch.scale - 1) < 0.01 &&
        Math.abs(afterPinch.ox) < 1 &&
        Math.abs(afterPinch.oy) < 1 &&
        afterPinch.sx === 0 &&
        afterPinch.sy === 0,
      pinchError ? { pinchError, ...afterPinch } : afterPinch,
    );
  } else {
    const guard = await s.page.evaluate(() => {
      const fire = (type, touchesLen) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        if (touchesLen !== null) Object.defineProperty(e, 'touches', { value: { length: touchesLen } });
        document.body.dispatchEvent(e);
        return e.defaultPrevented;
      };
      return {
        gestureStart: fire('gesturestart', null),
        gestureChange: fire('gesturechange', null),
        twoStart: fire('touchstart', 2),
        twoMove: fire('touchmove', 2),
        oneStart: fire('touchstart', 1),
        scale: window.visualViewport?.scale ?? 1,
        ox: window.visualViewport?.offsetLeft ?? 0,
        oy: window.visualViewport?.offsetTop ?? 0,
      };
    });
    check(
      `${label}：WebKit zoomGuard 攔截 gesture* 與雙指觸控、放行單指且 scale=1`,
      guard.gestureStart && guard.gestureChange && guard.twoStart && guard.twoMove && !guard.oneStart && Math.abs(guard.scale - 1) < 0.01 && Math.abs(guard.ox) < 1 && Math.abs(guard.oy) < 1,
      guard,
    );
  }
}

/** D3/D4 回歸：選場地操作列不透明且與詳情文字零疊合；場地卡片無攔腰裁切。 */
async function checkStageSelectUi(s) {
  const audit = await s.page.evaluate(() => {
    const actions = document.querySelector('.ui-stage-actions');
    const bg = actions ? getComputedStyle(actions).backgroundColor : '';
    const m = bg.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    const alpha = m ? (m[4] === undefined ? 1 : Number(m[4])) : 0;
    const textHits = [];
    for (const label of ['隨機場地', '進入競技場開戰']) {
      const btn = [...document.querySelectorAll('.ui-stage-actions button')].find((b) => b.textContent.trim() === label);
      if (!btn) continue;
      const r = btn.getBoundingClientRect();
      for (const y of [r.top + 3, r.top + r.height / 2, r.bottom - 3]) {
        for (const x of [r.left + 8, r.left + r.width / 2, r.right - 8]) {
          for (const el of document.elementsFromPoint(x, y)) {
            if (el.closest('.ui-stage-detail-body')) {
              textHits.push(`${label}@(${Math.round(x)},${Math.round(y)})→${el.className || el.tagName}`);
              break;
            }
          }
        }
      }
    }
    const clippedCards = [...document.querySelectorAll('.ui-stage-card')]
      .filter((c) => c.clientHeight > 0 && c.scrollHeight > c.clientHeight + 2)
      .map((c) => `${c.textContent.trim().slice(0, 14)} ${c.clientHeight}/${c.scrollHeight}`);
    return { bg, alpha, textHits: textHits.slice(0, 6), clippedCards };
  });
  check(
    '選場地（D3 回歸）：底部操作列實色不透明且按鈕區 elementsFromPoint 零命中詳情文字',
    audit.alpha >= 0.98 && audit.textHits.length === 0,
    audit,
  );
  check(`選場地（D4 回歸）：${STAGE_IDS.length} 張場地卡無內容裁切（scrollHeight ≤ clientHeight）`, audit.clippedCards.length === 0, audit.clippedCards);
}

/** 開局構圖檢核：畫面右側角色胸口投影 X 嚴格位於右側 9 鍵叢集左緣以左（不被按鍵遮擋）。 */
async function checkOpeningFraming(s, stageId) {
  const snap = await s.waitFor(
    (x) => x.screen === 'battle' && (x.phase === 'round_intro' || x.phase === 'fighting') && !x.paused && x.fighterDetail?.[0]?.chestScreen != null && x.fighterDetail?.[1]?.chestScreen != null,
    'opening framing ready',
    25000,
    50,
  );
  await sleep(120);
  const fresh = await s.snap();
  const cluster = await s.page.evaluate(() => {
    const btns = [...document.querySelectorAll('.ui-touch-btn')].filter((n) => n.getBoundingClientRect().width > 0);
    const stick = document.querySelector('.ui-touch-stick-base')?.getBoundingClientRect();
    return {
      padLeft: btns.length ? Math.round(Math.min(...btns.map((n) => n.getBoundingClientRect().left)) * 10) / 10 : null,
      stickRight: stick ? Math.round(stick.right * 10) / 10 : null,
      vw: innerWidth,
      vh: innerHeight,
    };
  });
  const f0 = fresh.fighterDetail?.[0]?.chestScreen ?? snap.fighterDetail[0].chestScreen;
  const f1 = fresh.fighterDetail?.[1]?.chestScreen ?? snap.fighterDetail[1].chestScreen;
  const leftF = f0.x <= f1.x ? f0 : f1;
  const rightF = f0.x <= f1.x ? f1 : f0;
  const info = { stageId, slot: s.slot, viewport: `${cluster.vw}×${cluster.vh}`, leftChestX: leftF?.x, rightChestX: rightF?.x, padLeft: cluster.padLeft, stickRight: cluster.stickRight };
  perf[`${s.id}-opening-${stageId}`] = info;
  check(
    `開局構圖（${stageId}）：右側角色胸口（x=${rightF?.x}）位於 9 鍵叢集左緣（x=${cluster.padLeft}）以左且雙方完整入鏡`,
    Boolean(leftF?.inFront && rightF?.inFront && cluster.padLeft !== null && rightF.x < cluster.padLeft && leftF.x > 0 && leftF.x < rightF.x && rightF.y > 0 && rightF.y < cluster.vh),
    info,
  );
}

/** 對戰中直↔橫旋轉 ×2 與網址列伸縮後畫布／容器／UI／visualViewport 對齊檢核。 */
async function checkRotationAndToolbarAlignment(s, landVp, portVp, stageId) {
  const readAlign = () =>
    s.page.evaluate(() => {
      const host = document.querySelector('#stage-host').getBoundingClientRect();
      const canvas = document.querySelector('#stage-host canvas');
      const cr = canvas.getBoundingClientRect();
      const ui = document.querySelector('.ui-root')?.getBoundingClientRect();
      const cs = getComputedStyle(document.documentElement);
      return {
        inner: [innerWidth, innerHeight],
        vv: [visualViewport?.width ?? innerWidth, visualViewport?.height ?? innerHeight, visualViewport?.offsetLeft ?? 0, visualViewport?.offsetTop ?? 0, visualViewport?.scale ?? 1],
        scroll: [scrollX, scrollY],
        host: [host.left, host.top, host.width, host.height].map(Math.round),
        canvas: [cr.left, cr.top, cr.width, cr.height].map(Math.round),
        buf: [canvas.width, canvas.height],
        ui: ui ? [ui.left, ui.top, ui.width, ui.height].map(Math.round) : null,
        vars: ['--app-vv-width', '--app-vv-height', '--app-vv-left', '--app-vv-top'].map((k) => cs.getPropertyValue(k).trim()),
      };
    });
  const isAligned = (a, w, h, pr) =>
    a.host.join() === `0,0,${w},${h}` &&
    a.canvas.join() === `0,0,${w},${h}` &&
    (!a.ui || a.ui.join() === `0,0,${w},${h}`) &&
    Math.abs(a.buf[0] - Math.round(w * pr)) <= 2 &&
    Math.abs(a.buf[1] - Math.round(h * pr)) <= 2 &&
    a.vars[0] === `${w}px` &&
    a.vars[1] === `${h}px` &&
    Math.abs(a.vv[2]) < 1 &&
    Math.abs(a.vv[3]) < 1 &&
    a.scroll[0] === 0 &&
    a.scroll[1] === 0 &&
    Math.abs(a.vv[4] - 1) < 0.01;

  const pr = (await s.snap()).render.pixelRatio;
  const steps = [];
  for (let r = 0; r < 2; r += 1) {
    await s.page.setViewportSize(portVp);
    await sleep(750);
    const ap = await readAlign();
    steps.push({ step: `portrait#${r}`, ok: isAligned(ap, portVp.width, portVp.height, pr), host: ap.host, canvas: ap.canvas, buf: ap.buf, vars: ap.vars, vv: ap.vv });
    await s.page.setViewportSize(landVp);
    await sleep(800);
    const al = await readAlign();
    steps.push({ step: `landscape#${r}`, ok: isAligned(al, landVp.width, landVp.height, pr), host: al.host, canvas: al.canvas, buf: al.buf, vars: al.vars, vv: al.vv });
  }
  check(`${stageId} 旋轉復原 ×2：畫布、容器、UI 與 --app-vv-* 對齊視口、偏移 0、scale 1`, steps.every((x) => x.ok), steps);

  const shrinkVp = { width: landVp.width, height: landVp.height - 70 };
  await s.page.setViewportSize(shrinkVp);
  await sleep(650);
  const as = await readAlign();
  await s.page.setViewportSize(landVp);
  await sleep(650);
  const ar = await readAlign();
  check(
    `${stageId} 網址列伸縮（高 ${landVp.height}→${shrinkVp.height}→${landVp.height}）：畫布與容器對齊`,
    isAligned(as, shrinkVp.width, shrinkVp.height, pr) && isAligned(ar, landVp.width, landVp.height, pr),
    { shrink: { host: as.host, canvas: as.canvas, vars: as.vars }, restore: { host: ar.host, canvas: ar.canvas, vars: ar.vars } },
  );

  // 轉回橫向後若處於暫停，點擊繼續並驗證搖桿可移動
  const afterRot = await s.snap();
  if (afterRot.paused) {
    await s.tapButton('繼續對戰', '.ui-pause-overlay');
    await s.waitFor((x) => !x.paused && x.touch.live, 'resume after rotate', 5000);
  }
  const rotDirs = [[0, -1], [-1, 0], [0, 1], [1, 0]];
  let moved = 0;
  for (let i = 0; i < rotDirs.length && moved <= 0.5; i += 1) {
    await waitActionable(s);
    const [ux, uy] = rotDirs[i];
    moved = Math.max(moved, (await pushStick(s, ux, uy, 600)).dist);
  }
  check(`${stageId} 旋轉復原後搖桿仍可正常移動（> 0.5 m）`, moved > 0.5, `${moved.toFixed(2)} m`);
}

/** D1 回歸：WebGL context 遺失→恢復後場地環境反射亮度一致、操作正常且全程零 INVALID_OPERATION。 */
async function checkWebglContextRecovery(s, stageId) {
  const hasExt = await s.page.evaluate(() => Boolean(document.querySelector('#stage-host canvas')?.getContext('webgl2')?.getExtension('WEBGL_lose_context')));
  if (!hasExt) {
    check(`${stageId} WebGL context 遺失／恢復（WEBGL_lose_context 擴充可用）`, false, 'WEBGL_lose_context 擴充不可用');
    return;
  }
  if (!(await s.snap()).paused) {
    await s.tap(s.page.locator('.hud-pause-trigger'));
    await s.waitFor((x) => x.paused, 'paused for ctx recovery', 5000);
  }
  await sleep(300);
  const hideUi = await s.page.addStyleTag({ content: '#ui-host{visibility:hidden!important}' });
  await sleep(250);
  const full = { left: 0, top: 0, width: s.dev.viewport.width, height: s.dev.viewport.height };
  const before = await regionStats(s, full);
  await s.page.evaluate(() => {
    const gl = document.querySelector('#stage-host canvas').getContext('webgl2');
    window.__e2eLoseCtx = gl.getExtension('WEBGL_lose_context');
    window.__e2eLoseCtx.loseContext();
  });
  const lost = await s.waitFor((x) => x.contextLost === true, 'contextLost=true', 5000).catch(() => null);
  await sleep(500);
  await s.page.evaluate(() => window.__e2eLoseCtx.restoreContext());
  const restored = await s.waitFor((x) => x.contextLost === false, 'contextLost=false', 10000).catch(() => null);
  await sleep(1600);
  const after = await regionStats(s, full);
  await hideUi.evaluate((n) => n.remove());
  const diff = lumDiff(before, after);
  const meanRelDiff = Math.abs(after.mean - before.mean) / Math.max(1, before.mean);
  perf[`${s.id}-ctx-${stageId}`] = { lost: Boolean(lost), restored: Boolean(restored), before: { mean: before.mean, std: before.std }, after: { mean: after.mean, std: after.std }, diff };
  check(
    `${stageId} WebGL context 遺失→恢復：場地反射與曝光復原（diff < 6、平均亮度差 < 8%）`,
    Boolean(lost && restored && diff < 6 && meanRelDiff < 0.08),
    perf[`${s.id}-ctx-${stageId}`],
  );
  await s.tapButton('繼續對戰', '.ui-pause-overlay');
  await s.waitFor((x) => !x.paused && x.touch.live, 'resume after ctx recovery', 8000);
  const ctxDirs = [[-1, 0], [0, -1], [0, 1], [1, 0]];
  let moved = 0;
  for (let i = 0; i < ctxDirs.length && moved <= 0.5; i += 1) {
    await waitActionable(s);
    const [ux, uy] = ctxDirs[i];
    moved = Math.max(moved, (await pushStick(s, ux, uy, 600)).dist);
  }
  check(`${stageId} context 恢復後搖桿操作正常（> 0.5 m）`, moved > 0.5, `${moved.toFixed(2)} m`);
}

/** D2 回歸：結算畫面在 scrollTop=0 時頂部元素完全不被裁切（top ≥ 0），且 4 顆操作鈕免捲動可點。 */
async function checkResultScreenLayout(s, label) {
  await checkZeroBackdropFilter(s, label);
  const audit = await s.page.evaluate(() => {
    const screen = document.querySelector('.ui-screen-result');
    if (!screen) return null;
    screen.scrollTop = 0;
    const above = [...screen.querySelectorAll('*')]
      .filter((n) => n.getClientRects().length > 0 && n.childElementCount === 0 && n.textContent.trim())
      .filter((n) => n.getBoundingClientRect().top < -1)
      .map((n) => `${n.className}「${n.textContent.trim().slice(0, 14)}」top=${Math.round(n.getBoundingClientRect().top)}`);
    const panel = document.querySelector('.ui-result-panel')?.getBoundingClientRect();
    const st = getComputedStyle(screen);
    return {
      vw: innerWidth,
      vh: innerHeight,
      scrollW: document.documentElement.scrollWidth,
      justify: st.justifyContent,
      panelTop: panel ? Math.round(panel.top) : null,
      above,
    };
  });
  check(
    `${label}（D2 回歸）：頂部不裁切（scrollTop=0 所有文字 top ≥ 0、面板 top ≥ 0）`,
    Boolean(audit && audit.above.length === 0 && audit.panelTop !== null && audit.panelTop >= 0 && audit.scrollW <= audit.vw + 1),
    audit,
  );
  for (const name of ['再戰一場', '重新選角', '更換場地', '返回標題']) {
    await checkCtaReachable(s, label, name);
  }
}

// ---------------------------------------------------------------------------
// 情境：標題、裝置預設、安全區、防縮放、系統設定觸控開關
// ---------------------------------------------------------------------------

async function scenarioBoot(s, { expectPortraitPrompt = false } = {}) {
  await s.page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
  const snap = await s.waitScreen('title', 30000);
  check('標題畫面載入（screen=title）', snap.screen === 'title');
  check('裝置偵測為行動觸控（device.mobile && device.touch）', snap.device.mobile === true && snap.device.touch === true, snap.device);
  check('觸控介面預設啟用（設定自動 → touch.active）', snap.touch.active === true && snap.touch.live === false, snap.touch);
  check('行動裝置預設低負載畫質 quality=low', snap.quality === 'low', snap.quality);
  const canvas = await s.page.evaluate(() => {
    const c = document.querySelector('#stage-host canvas');
    return c ? { w: c.width, h: c.height, cw: c.clientWidth, ch: c.clientHeight, dpr: window.devicePixelRatio } : null;
  });
  const pr = snap.render?.pixelRatio ?? 0;
  check(
    `行動 DPR 預算：pixelRatio ≤ ${MOBILE_LOW_BUDGET.maxPixelRatio}（裝置 DPR ${s.dev.deviceScaleFactor}）且畫布像素 = CSS × pixelRatio`,
    pr > 0 && pr <= MOBILE_LOW_BUDGET.maxPixelRatio && canvas && Math.abs(canvas.w - Math.round(canvas.cw * pr)) <= 2,
    { pixelRatio: pr, canvas },
  );
  check(`行動陰影貼圖預算 shadowMapSize = ${MOBILE_LOW_BUDGET.shadowMapSize}`, snap.render?.shadowMapSize === MOBILE_LOW_BUDGET.shadowMapSize, String(snap.render?.shadowMapSize));
  perf[`${s.id}-budget`] = { quality: snap.quality, pixelRatio: pr, shadowMapSize: snap.render?.shadowMapSize, canvas };

  // 防縮放與長按選取
  const zoom = await s.page.evaluate(() => {
    const meta = document.querySelector('meta[name="viewport"]')?.getAttribute('content') ?? '';
    const html = getComputedStyle(document.documentElement);
    const body = getComputedStyle(document.body);
    const canvasEl = document.querySelector('#stage-host canvas');
    return {
      meta,
      htmlTouchAction: html.touchAction,
      bodyUserSelect: body.userSelect || body.webkitUserSelect,
      overscroll: html.overscrollBehaviorY || html.overscrollBehavior,
      canvasTouchAction: canvasEl ? getComputedStyle(canvasEl).touchAction : null,
    };
  });
  check(
    '防誤觸縮放：viewport-fit=cover、minimum/maximum-scale=1、user-scalable=no、touch-action manipulation、user-select none、overscroll none',
    /viewport-fit=cover/.test(zoom.meta) && /maximum-scale=1/.test(zoom.meta) && /user-scalable=no/.test(zoom.meta) && zoom.htmlTouchAction === 'manipulation' && zoom.bodyUserSelect === 'none' && /none/.test(zoom.overscroll) && zoom.canvasTouchAction === 'none',
    zoom,
  );
  await checkZeroBackdropFilter(s, '標題畫面');
  const subLines = await s.page.evaluate(() => {
    const sub = document.querySelector('.ui-title-sub');
    if (!sub) return [];
    const range = document.createRange();
    range.selectNodeContents(sub);
    const widths = {};
    for (const r of range.getClientRects()) widths[Math.round(r.top)] = (widths[Math.round(r.top)] ?? 0) + r.width;
    return Object.values(widths).map(Math.round);
  });
  check('標題副標無孤字換行（多行時末行 ≥ 首行 35%）', subLines.length >= 1 && (subLines.length === 1 || subLines.at(-1) >= subLines[0] * 0.35), subLines);
  if (expectPortraitPrompt) return snap;
  // 標題空白處防雙擊與防雙指捏合縮放檢核
  const vp = s.dev.viewport;
  await checkAntiZoom(s, '標題畫面', { x: vp.width * 0.5, y: vp.height * 0.08 });

  // 安全區
  if (s.safeAreaEmulated) {
    const inset = await s.page.evaluate(() => {
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:0;top:0;padding-left:env(safe-area-inset-left);padding-bottom:env(safe-area-inset-bottom)';
      document.body.appendChild(probe);
      const st = getComputedStyle(probe);
      const out = { left: parseFloat(st.paddingLeft), bottom: parseFloat(st.paddingBottom) };
      probe.remove();
      return out;
    });
    check('安全區模擬生效（env(safe-area-inset-*) 有值）', inset.left === s.dev.safeArea.left && inset.bottom === s.dev.safeArea.bottom, inset);
    if (s.dev.safeArea.left > 0) {
      const actions = await s.rect('.ui-title-actions');
      check('標題按鈕避開左側瀏海安全區', actions.left >= s.dev.safeArea.left - 1, `left ${Math.round(actions.left)} ≥ ${s.dev.safeArea.left}`);
    }
  } else {
    const css = await s.page.evaluate(() =>
      [...document.styleSheets].flatMap((sheet) => {
        try {
          return [...sheet.cssRules].map((r) => r.cssText);
        } catch {
          return [];
        }
      }).join('\n'),
    );
    check('樣式宣告 env(safe-area-inset-*) 安全區留白', /safe-area-inset-left/.test(css) && /safe-area-inset-bottom/.test(css));
  }
  await s.screenshot('01-title');
  return snap;
}

// ---------------------------------------------------------------------------
// 加入主畫面：環境偵測、標題提示、教學彈窗（Android／iOS 3 步驟）、standalone、持久化、reduced-motion
// ---------------------------------------------------------------------------

const IPHONE_SAFARI_ENV = { os: 'ios', formFactor: 'phone', browser: 'safari', guide: 'ios_safari' };
/** 各裝置預期的安裝環境（src/game/device.ts detectInstallEnvironment）。 */
const INSTALL_ENV = {
  landscape: IPHONE_SAFARI_ENV,
  short: IPHONE_SAFARI_ENV,
  portrait: IPHONE_SAFARI_ENV,
  tablet: { os: 'ios', formFactor: 'tablet', browser: 'safari', guide: 'ios_safari' },
  'tablet-android': { os: 'android', formFactor: 'tablet', browser: 'chrome', guide: 'android_menu' },
  'ipados-safari': { os: 'ios', formFactor: 'tablet', browser: 'safari', guide: 'ios_safari' },
  'ipados-chrome': { os: 'ios', formFactor: 'tablet', browser: 'chrome', guide: 'ios_other_browser' },
  'mac-safari': { os: 'other', formFactor: 'desktop', browser: 'safari', guide: 'unsupported' },
  'android-phone': { os: 'android', formFactor: 'phone', browser: 'chrome', guide: 'android_menu' },
  'android-phone-short': { os: 'android', formFactor: 'phone', browser: 'chrome', guide: 'android_menu' },
  'android-in-app': { os: 'android', formFactor: 'phone', browser: 'in_app', inApp: 'facebook', guide: 'android_in_app' },
  'ios-line': { os: 'ios', formFactor: 'phone', browser: 'in_app', inApp: 'line', guide: 'ios_in_app' },
  'ios-standalone': { ...IPHONE_SAFARI_ENV, standalone: true },
  'android-standalone': { os: 'android', formFactor: 'tablet', browser: 'chrome', guide: 'android_menu', standalone: true },
  'iphone-dismiss': IPHONE_SAFARI_ENV,
  'reduced-motion': IPHONE_SAFARI_ENV,
  'pages-ios': IPHONE_SAFARI_ENV,
};

function checkInstallEnv(snap, env) {
  const i = snap?.install ?? {};
  check(
    `加入主畫面偵測：${env.os}／${env.formFactor}／${env.browser}${env.inApp ? `(${env.inApp})` : ''}／${env.guide}、standalone=${Boolean(env.standalone)}`,
    i.os === env.os && i.formFactor === env.formFactor && i.browser === env.browser && (i.inAppBrowser ?? null) === (env.inApp ?? null) && i.guide === env.guide && i.standalone === Boolean(env.standalone) && i.guidePlatform === (env.os === 'android' ? 'android' : 'ios'),
    i,
  );
}

/** 依環境推導教學預設平台、第 1 步場景、切換平台後的第 1 步場景與環境提示語氣（src/ui/installGuideModel.ts）。 */
function guideExpect(env) {
  const platform = env.os === 'android' ? 'android' : 'ios';
  const iosScene = env.guide === 'ios_in_app' ? 'ios-step-1-in-app' : env.os === 'ios' && (env.formFactor === 'tablet' || env.guide === 'ios_other_browser') ? 'ios-step-1-top' : 'ios-step-1-bottom';
  const androidScene = env.guide === 'android_in_app' ? 'android-step-1-in-app' : 'android-step-1-menu';
  let notice;
  if (env.standalone) notice = { tone: 'ok', re: /獨立全螢幕/ };
  else if (env.guide === 'ios_in_app' || env.guide === 'android_in_app') notice = { tone: 'warn', re: env.inApp === 'line' ? /LINE/ : /Facebook/ };
  else if (env.guide === 'ios_other_browser') notice = { tone: 'warn', re: /Safari/ };
  else if (env.os === 'other') notice = { tone: 'info', re: /桌機預覽/ };
  else notice = { tone: 'info', re: env.os === 'android' ? /Android/ : env.formFactor === 'tablet' ? /iPadOS/ : /iOS Safari/ };
  return {
    platform,
    variant: env.guide,
    standalone: Boolean(env.standalone),
    scene1: platform === 'ios' ? iosScene : androidScene,
    otherScene1: platform === 'ios' ? 'android-step-1-menu' : 'ios-step-1-bottom',
    notice,
  };
}

function safeOf(s) {
  return s.safeAreaEmulated && s.dev.safeArea ? s.dev.safeArea : { left: 0, right: 0, top: 0, bottom: 0 };
}

/**
 * 標題頁加入主畫面：偵測、提示條版面（顯示時）、開啟教學（提示條「動畫教學」或「操作教學與出招表」常駐分頁）、
 * 預設平台 3 步驟＋切換另一平台＋6 場景零重疊零裁切＋R2、彈窗零 backdrop-filter。
 */
async function scenarioInstallTitle(s, { banner = true, oneTap = false, hiddenReason = '', via = banner ? 'banner' : 'menu', autoAdvance = false, reducedMotion = false, tap = true } = {}) {
  const env = INSTALL_ENV[s.id];
  checkInstallEnv(await s.snap(), env);
  await auditTitleBanner(s.page, check, { label: '標題', expect: { visible: banner, os: env.os, guide: env.guide, oneTap, reason: hiddenReason }, safe: safeOf(s) });
  if (banner && !oneTap) await s.screenshot('00-install-banner');
  if (via === 'banner') await openGuideFromBanner(s.page, tap);
  else await openGuideFromMenu(s.page, tap);
  if (s.dev.mobile !== false) await checkZeroBackdropFilter(s, '加入主畫面教學彈窗');
  if (reducedMotion) {
    await auditReducedMotion(s.page, check, { label: '教學' });
  } else {
    await auditInstallGuide(s.page, check, { label: `${via === 'banner' ? '提示條開啟' : '常駐分頁'}教學`, tap, expect: guideExpect(env), autoAdvance });
  }
  await s.screenshot(`00-install-guide${oneTap ? '-onetap' : ''}`);
  await closeGuide(s.page, tap);
}

async function checkBannerHidden(s, where) {
  check(`${where}：不顯示加入主畫面提示（僅限標題頁）`, !(await s.page.locator(BANNER).first().isVisible()));
}

/** 直向橫屏引導顯示時：引導在最上層（按鈕可點），加入主畫面提示不穿透、不搶點擊。 */
async function checkPortraitOverlayOnTop(s) {
  const r = await s.page.evaluate((sel) => {
    const overlay = document.querySelector('.ui-portrait-overlay:not(.is-hidden)');
    if (!overlay) return { overlay: false };
    const hitOk = (btn) => {
      const q = btn.getBoundingClientRect();
      const h = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2);
      return Boolean(h && (h === btn || btn.contains(h)));
    };
    const btns = [...overlay.querySelectorAll('button')].filter((b) => b.getBoundingClientRect().width > 0);
    const b = document.querySelector(sel);
    const bannerButtons = b ? [...b.querySelectorAll('button')].filter((x) => x.getBoundingClientRect().width > 0) : [];
    const bannerReachable = bannerButtons.filter((x) => {
      const q = x.getBoundingClientRect();
      if (q.bottom < 0 || q.top > innerHeight) return false;
      const h = document.elementFromPoint(q.left + q.width / 2, Math.min(innerHeight - 1, Math.max(0, q.top + q.height / 2)));
      return Boolean(h && !overlay.contains(h));
    }).length;
    return { overlay: true, buttons: btns.length, buttonsHit: btns.every(hitOk), bannerButtons: bannerButtons.length, bannerReachable };
  }, BANNER);
  check('直向橫屏引導在最上層：引導按鈕可點，加入主畫面提示不穿透遮擋', r.overlay && r.buttons >= 1 && r.buttonsHit && r.bannerReachable === 0, r);
}

/** R3：390×844 直向標題零溢位（h1 不超出容器與視口、頁面無橫向捲動）。 */
async function checkBlockingRoomPortrait(peer) {
  const overlay = await peer.page.locator('.ui-portrait-overlay.is-blocking:not(.is-hidden)').evaluate((node) => {
    const card = node.querySelector('.ui-portrait-card');
    const box = card.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      onTop: card.contains(hit), dismiss: Boolean(node.querySelector('.ui-portrait-dismiss')?.getClientRects().length),
      text: card.querySelector('.ui-portrait-title')?.textContent?.trim(),
    };
  });
  check('T2 直向對戰引導位於上層且隱藏選單略過鈕', overlay.onTop && !overlay.dismiss && Boolean(overlay.text), overlay);
  await auditRoomLayout(peer, check, 'T2 直向提示', ['.ui-portrait-overlay.is-blocking .ui-portrait-card']);
}

async function checkPortraitTitleR3(s) {
  const r = await s.page.evaluate(() => {
    const h = document.querySelector('.ui-screen-title .ui-title-heading');
    const r0 = h.getBoundingClientRect();
    return { sw: h.scrollWidth, cw: h.clientWidth, left: Math.round(r0.left), right: Math.round(r0.right), vw: innerWidth, docW: document.documentElement.scrollWidth };
  });
  check('R3 直向 390×844 標題零溢位（h1 未超出容器與視口、頁面無橫向捲動）', r.sw <= r.cw + 1 && r.left >= -1 && r.right <= r.vw + 1 && r.docW <= r.vw + 1, r);
  await checkNoOverflow(s, '直向標題（R3）', ['.ui-title-heading', '.ui-title-sub', '.ui-title-actions button', BANNER]);
}

async function bootInstall(s) {
  await s.page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
  await s.waitScreen('title', 30000);
  await waitManifestLink(s.page);
  await sleep(300);
  if (await s.visible('.ui-portrait-overlay:not(.is-hidden)')) {
    await checkPortraitOverlayOnTop(s);
    await s.tapButton('仍以直向繼續');
    await sleep(250);
  }
}

/** 加入主畫面情境矩陣：每個情境獨立 context（獨立 localStorage），只在標題頁與教學彈窗操作。 */
const INSTALL_SCENARIOS = {
  async 'ipados-safari'(s) {
    await scenarioInstallTitle(s);
  },
  async 'ipados-chrome'(s) {
    await scenarioInstallTitle(s);
    const detail = await s.page.locator(`${BANNER} .ui-install-banner-detail`).first().textContent();
    check('iPadOS 非 Safari（Chrome）：提示條改提示右上「分享」或改用 Safari', /Safari/.test(detail ?? ''), detail);
  },
  async 'mac-safari'(s) {
    await scenarioInstallTitle(s, { banner: false, hiddenReason: 'Mac 無多點觸控視為桌機', tap: false });
  },
  async 'android-phone'(s) {
    await scenarioInstallTitle(s);
    const bip = await dispatchBeforeInstallPrompt(s.page);
    check('Android Chrome：收到 beforeinstallprompt 後提供一鍵安裝（promptAvailable）', bip?.promptAvailable === true, bip && { promptAvailable: bip.promptAvailable });
    await auditTitleBanner(s.page, check, { label: '標題（一鍵安裝）', expect: { visible: true, os: 'android', guide: 'android_menu', oneTap: true }, safe: safeOf(s) });
    await openGuideFromBanner(s.page, true);
    const bar = await s.page.locator('.ui-modal-backdrop:not(.is-hidden) [data-install-onetap="true"]').first().isVisible();
    check('教學彈窗顯示一鍵安裝列（Android 支援 beforeinstallprompt）', bar);
    await closeGuide(s.page, true);
    await auditOneTapPrompt(s.page, check, { label: '標題', tap: true });
  },
  async 'android-phone-short'(s) {
    const bip = await dispatchBeforeInstallPrompt(s.page);
    check('Android Chrome 超矮橫屏：一鍵安裝可用', bip?.promptAvailable === true);
    await scenarioInstallTitle(s, { oneTap: true });
  },
  async 'android-in-app'(s) {
    await scenarioInstallTitle(s);
  },
  async 'ios-line'(s) {
    await scenarioInstallTitle(s);
  },
  async 'ios-standalone'(s) {
    await scenarioInstallTitle(s, { banner: false, hiddenReason: 'standalone（navigator.standalone）已從主畫面開啟' });
  },
  async 'android-standalone'(s) {
    await scenarioInstallTitle(s, { banner: false, hiddenReason: 'standalone（display-mode）已從主畫面開啟' });
  },
  async 'iphone-dismiss'(s) {
    await auditTitleBanner(s.page, check, { label: '標題', expect: { visible: true, os: 'ios', guide: 'ios_safari' }, safe: safeOf(s) });
    await auditHintDismiss(s.page, check, { label: '標題', tap: true, waitTitle: () => s.waitScreen('title', 30000) });
    await openGuideFromMenu(s.page, true);
    const st = await s.page.locator('.ui-modal-backdrop:not(.is-hidden) .ui-install-guide[data-install-guide-root="true"]').first().getAttribute('data-platform');
    check('提示關閉後：操作教學「加入主畫面」常駐分頁仍可重看（iOS 3 步驟）', st === 'ios', st);
    await closeGuide(s.page, true);
    await s.tapButton('開始對戰');
    await s.waitScreen('mode_select');
    await checkBannerHidden(s, '模式選擇');
    await s.tapButton('← 返回標題');
    await s.waitScreen('title');
    await sleep(200);
    const back = await s.snap();
    check('返回標題後提示仍維持關閉（不重新跳出）', back.install.hintDismissed === true && !(await s.page.locator(BANNER).first().isVisible()), back.install);
  },
  async 'reduced-motion'(s) {
    await scenarioInstallTitle(s, { reducedMotion: true });
  },
  async 'pages-ios'(s) {
    await auditWebAppHead(s.page, check, { label: 'Pages（無 CSP）', csp: false, cdp: s.cdp, fighterNames: Object.values(FIGHTERS) });
    if (!s.cdp) {
      await sleep(800);
      const fetched = issues.manifestFetches.filter((x) => x.startsWith(`[${s.dev.label}]`) && !/ fetch$/.test(x));
      check('WebKit 依 <head> 連結自動抓取 manifest.webmanifest 且 HTTP 200', fetched.length >= 1 && fetched.every((x) => / 200 /.test(x)), fetched);
    }
    await auditInPageIcons(s.page, check, { label: 'Pages（無 CSP）', iconRefs: webApp.iconRefs });
    await auditTitleBanner(s.page, check, { label: 'Pages 標題', expect: { visible: true, os: 'ios', guide: 'ios_safari' }, safe: safeOf(s) });
  },
};

async function runInstallMatrix(browser) {
  const ids = QUICK ? ['ipados-chrome', 'android-phone', 'ios-standalone', 'iphone-dismiss', 'pages-ios'] : Object.keys(INSTALL_SCENARIOS);
  for (const id of ids) {
    const s = await openDevice(browser, id);
    try {
      await bootInstall(s);
      await INSTALL_SCENARIOS[id](s);
    } catch (error) {
      const msg = String(error?.stack ?? error);
      console.error(msg);
      check('情境腳本無中斷', false, msg.split('\n')[0]);
      await s.screenshot('zz-failure').catch(() => {});
    } finally {
      await s.close();
    }
  }
}

const MODAL = '.ui-modal-backdrop:not(.is-hidden)';

/** 系統設定「行動觸控介面」三態分段按鈕（與彈窗標題列的「關閉」鈕區分）。 */
function touchOption(s, label) {
  return s.page
    .locator(`${MODAL} .ui-segmented`, { has: s.page.getByRole('button', { name: '自動', exact: true }) })
    .getByRole('button', { name: label, exact: true })
    .first();
}

async function closeModal(s) {
  await s.page.locator(`${MODAL} button.ui-btn-ghost`, { hasText: '關閉' }).first().tap();
  await sleep(150);
}

/** 系統設定觸控介面：自動／開啟／關閉三態皆可點選，且立即反映在 touch.active。 */
async function scenarioTouchSetting(s, scope, { expectAuto }) {
  check(`${scope}：系統設定彈窗開啟`, await s.visible(`${MODAL} .ui-settings-body`));
  for (const [label, expected] of [['關閉', false], ['開啟', true], ['自動', expectAuto]]) {
    await touchOption(s, label).tap();
    const snap = await s.waitFor((x) => x.touch.active === expected, `touch.active=${expected}`, 3000).catch(() => null);
    const active = await touchOption(s, label).evaluate((n) => n.classList.contains('is-active'));
    check(`${scope}：系統設定觸控「${label}」→ touch.active=${expected}`, snap !== null && active, { touchActive: snap?.touch.active ?? null, buttonActive: active });
  }
  const stored = await s.page.evaluate(() => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const v = localStorage.getItem(localStorage.key(i)) ?? '';
      if (v.includes('touchControls')) return v;
    }
    return '';
  });
  check(`${scope}：觸控設定寫入 localStorage`, /"touchControls":"auto"/.test(stored), stored.slice(0, 160));
  await closeModal(s);
  check(`${scope}：系統設定彈窗可觸控關閉`, !(await s.visible(MODAL)));
}

const rosterCard = (s, id) => s.page.locator(`.ui-roster-card[data-fighter-id="${id}"]`);
const stageCard = (s, id) => s.page.locator(`.ui-stage-card[data-stage-id="${id}"]`);

/** 選角列（12 職業）：卡片依序；行動視口單排橫滑軌道，點選後段卡片自動捲入；卡片與按鈕不遮擋 3D 展示台。 */
async function auditRosterRail(s, label, focusId = null) {
  const info = await s.page.evaluate((fid) => {
    const vw = innerWidth;
    const vh = innerHeight;
    const rail = document.querySelector('.ui-roster-cards');
    const win = document.querySelector('.ui-showroom-window').getBoundingClientRect();
    const rr = rail.getBoundingClientRect();
    const cards = [...rail.querySelectorAll('.ui-roster-card')];
    const rows = new Set(cards.map((c) => Math.round(c.getBoundingClientRect().top)));
    const hits = [];
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      // 只計入畫面上真的看得到的部分（橫滑軌道外的卡片被裁掉，不會遮到展示台）
      const left = Math.max(r.left, rr.left);
      const right = Math.min(r.right, rr.right);
      if (right - left <= 0) continue;
      const ix = Math.min(win.right, right) - Math.max(win.left, left);
      const iy = Math.min(win.bottom, r.bottom) - Math.max(win.top, r.top);
      if (ix > 2 && iy > 2) hits.push(c.dataset.fighterId);
    }
    let focus = null;
    if (fid) {
      const fc = rail.querySelector(`.ui-roster-card[data-fighter-id="${fid}"]`).getBoundingClientRect();
      focus = { inRail: fc.left >= rr.left - 1 && fc.right <= rr.right + 1, inView: fc.left >= -1 && fc.right <= vw + 1 && fc.top >= -1 && fc.bottom <= vh + 1 };
    }
    const st = getComputedStyle(rail);
    return {
      ids: cards.map((c) => c.dataset.fighterId),
      rows: rows.size,
      scrollable: rail.scrollWidth > rail.clientWidth + 1,
      overflowX: st.overflowX,
      railInView: rr.left >= -1 && rr.right <= vw + 1 && rr.bottom <= vh + 1,
      railBelowWindow: rr.top >= win.bottom - 2,
      hits,
      focus,
      rail: [rr.left, rr.top, rr.width, rr.height].map(Math.round),
      win: [win.left, win.top, win.width, win.height].map(Math.round),
    };
  }, focusId);
  const orderOk = info.ids.length === FIGHTER_IDS.length && FIGHTER_IDS.every((id, i) => info.ids[i] === id);
  const scrollOk = info.rows === 1 ? info.scrollable && /(auto|scroll)/.test(info.overflowX) : true;
  check(
    `${label}：${FIGHTER_IDS.length} 職業選角列依序（${info.rows} 排${info.scrollable ? '・橫滑' : ''}）、在視口內且不遮擋 3D 展示台`,
    orderOk && scrollOk && info.railInView && info.hits.length === 0 && (info.focus === null || (info.focus.inRail && info.focus.inView)),
    info,
  );
  return info;
}

/** 選場地：逐一觸控 12 張場地卡（自動捲入），卡片與詳情同步、不被底部操作列遮擋、無裁切。 */
async function auditStageGrid(s, label) {
  const cols = await s.page.evaluate(() => getComputedStyle(document.querySelector('.ui-stage-grid')).gridTemplateColumns.split(' ').filter(Boolean).length);
  const bad = [];
  for (const id of STAGE_IDS) {
    await s.tap(stageCard(s, id));
    await sleep(320);
    const info = await s.page.evaluate((stageId) => {
      const card = document.querySelector(`.ui-stage-card[data-stage-id="${stageId}"]`);
      const grid = document.querySelector('.ui-stage-grid').getBoundingClientRect();
      const actions = document.querySelector('.ui-stage-actions').getBoundingClientRect();
      const r = card.getBoundingClientRect();
      const title = card.querySelector('.ui-stage-card-body h3');
      const tr = title.getBoundingClientRect();
      // 卡片標題的三個取樣點必須命中卡片本身（未被操作列、詳情欄或其他元素蓋住）
      const pts = [
        [tr.left + 4, tr.top + tr.height / 2],
        [tr.left + tr.width / 2, tr.top + tr.height / 2],
        [Math.min(tr.right, r.right) - 4, tr.top + tr.height / 2],
      ];
      const covered = pts.filter(([x, y]) => {
        const hit = document.elementFromPoint(x, y);
        return !hit || !card.contains(hit);
      }).length;
      return {
        selected: [...document.querySelectorAll('.ui-stage-card.is-selected')].map((n) => n.dataset.stageId),
        heroTitle: document.querySelector('.ui-stage-detail-hero h3')?.textContent ?? '',
        titleClipped: title.scrollWidth > title.clientWidth + 1,
        cardClipped: card.scrollHeight > card.clientHeight + 2,
        inGrid: r.top >= grid.top - 1 && r.bottom <= grid.bottom + 1,
        inView: r.top >= -1 && r.bottom <= innerHeight + 1 && r.left >= -1 && r.right <= innerWidth + 1,
        overActions: Math.min(r.bottom, actions.bottom) - Math.max(r.top, actions.top) > 1 && Math.min(r.right, actions.right) - Math.max(r.left, actions.left) > 1,
        covered,
      };
    }, id);
    const ok = info.selected.length === 1 && info.selected[0] === id && info.heroTitle === STAGES[id] && !info.titleClipped && !info.cardClipped && info.inGrid && info.inView && !info.overActions && info.covered === 0;
    if (!ok) bad.push({ id, ...info });
  }
  check(
    `${label}：${cols} 欄網格逐一觸控 ${STAGE_IDS.length} 張場地卡，自動捲入、詳情同步、標題不截字且不被底部操作列遮擋`,
    cols >= 1 && bad.length === 0,
    bad.length ? bad.slice(0, 2) : `${cols} 欄、${STAGE_IDS.length}/${STAGE_IDS.length}`,
  );
  perf[`${s.id}-stageGrid`] = { cols };
  return cols;
}

// ---------------------------------------------------------------------------
// 情境：選角 3D 展示台
// ---------------------------------------------------------------------------

async function scenarioCharacterSelect(s, { inspectAll = true } = {}) {
  await s.tap(s.page.locator('.ui-mode-card', { hasText: '單人對戰・基礎 AI' }));
  await s.waitScreen('character_select');
  check(`選角：${FIGHTER_IDS.length} 位職業卡`, (await s.page.locator('.ui-roster-card').count()) === FIGHTER_IDS.length);
  await sleep(1500);
  await auditRosterRail(s, '選角列');
  const win = await s.rect('.ui-showroom-window');
  const vp = s.dev.viewport;
  const display = await s.page.locator('.ui-showroom-window').first().evaluate((n) => getComputedStyle(n).display);
  check(
    '3D 展示台 .ui-showroom-window 未隱藏且尺寸足夠（≥ 200×150）並在視口內',
    display !== 'none' && win.width >= 200 && win.height >= 150 && win.left >= -1 && win.top >= -1 && win.right <= vp.width + 1 && win.bottom <= vp.height + 1,
    { display, rect: [win.left, win.top, win.width, win.height].map(Math.round) },
  );
  // 不與資訊欄、選角卡重疊
  const overlaps = await s.page.evaluate(() => {
    const w = document.querySelector('.ui-showroom-window').getBoundingClientRect();
    const out = [];
    for (const sel of ['.ui-roster-card', '.ui-dossier', '.ui-select-actions button', '.ui-select-topbar']) {
      for (const n of document.querySelectorAll(sel)) {
        const r = n.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || getComputedStyle(n).visibility === 'hidden') continue;
        const ix = Math.min(w.right, r.right) - Math.max(w.left, r.left);
        const iy = Math.min(w.bottom, r.bottom) - Math.max(w.top, r.top);
        if (ix > 2 && iy > 2) out.push(`${sel} ${Math.round(ix)}×${Math.round(iy)}`);
      }
    }
    return out;
  });
  check('3D 展示台不與職業資訊欄／選角卡／按鈕重疊', overlaps.length === 0, overlaps.slice(0, 4).join(' | '));
  await checkNoOverflow(s, '選角畫面', ['.ui-roster-card', '.ui-showroom-window', '.ui-select-actions button', '.ui-select-topbar']);

  const snap = await s.snap();
  check('展示台實際算繪（draw calls > 0、三角形 > 1000）', snap.render.calls > 0 && snap.render.triangles > 1000, snap.render);
  const before = await regionStats(s, win);
  check('展示台區域畫面有 3D 內容（亮度標準差 > 10、非背景像素 > 15%）', before.std > 10 && before.busy > 0.15, { std: before.std, mean: before.mean, busy: before.busy });
  perf[`${s.id}-showroom`] = { rect: [win.left, win.top, win.width, win.height].map(Math.round), std: before.std, busy: before.busy };
  await s.screenshot('02-select');

  if (inspectAll) {
    let prev = before;
    const railFails = [];
    for (const [id, name] of Object.entries(FIGHTERS)) {
      if (id === 'chef') continue;
      await s.tap(rosterCard(s, id));
      await sleep(1200);
      const selected = await s.page.locator('.ui-dossier-left .ui-dossier-name').first().innerText().catch(() => '');
      const now = await regionStats(s, await s.rect('.ui-showroom-window'));
      const diff = lumDiff(prev, now);
      check(`觸控切換角色「${name}」：選取更新且展示台畫面改變`, selected.includes(name) && diff > 2 && now.std > 10, { diff, std: now.std });
      // 後段卡片點選後須自動捲入軌道可視範圍，且軌道仍不遮擋展示台
      const rail = await s.page.evaluate((fid) => {
        const railEl = document.querySelector('.ui-roster-cards').getBoundingClientRect();
        const win = document.querySelector('.ui-showroom-window').getBoundingClientRect();
        const c = document.querySelector(`.ui-roster-card[data-fighter-id="${fid}"]`).getBoundingClientRect();
        return { inRail: c.left >= railEl.left - 1 && c.right <= railEl.right + 1, inView: c.right <= innerWidth + 1 && c.left >= -1 && c.bottom <= innerHeight + 1, clear: railEl.top >= win.bottom - 2 || railEl.left >= win.right - 2 || railEl.right <= win.left + 2 };
      }, id);
      if (!rail.inRail || !rail.inView || !rail.clear) railFails.push({ id, ...rail });
      prev = now;
    }
    check(`觸控逐一切換 ${FIGHTER_IDS.length - 1} 位職業：選中卡片自動捲入選角列可視範圍且選角列不遮擋 3D 展示台`, railFails.length === 0, railFails.slice(0, 3));
    await s.screenshot('03-select-last');
    // 試演招式（T4：短招播完快，於 180 ms 與 360 ms 兩點取樣最大變化量）
    const rows = s.page.locator('.ui-select-move-row');
    check('出招表 ≥ 8 招', (await rows.count()) >= 8, String(await rows.count()));
    const a = await regionStats(s, await s.rect('.ui-showroom-window'));
    await rows.nth(4).scrollIntoViewIfNeeded().catch(() => {});
    await s.tap(rows.nth(4));
    await sleep(180);
    const b1 = await regionStats(s, await s.rect('.ui-showroom-window'));
    await sleep(180);
    const b2 = await regionStats(s, await s.rect('.ui-showroom-window'));
    const previewing = await s.page.locator('.ui-select-move-row.is-previewing').count();
    const diffMax = Math.max(lumDiff(a, b1), lumDiff(a, b2));
    check('觸控點擊招式於展示台試演（is-previewing 且畫面變化）', previewing >= 1 && diffMax > 1.2, { previewing, diff: diffMax });
    await s.screenshot('04-select-preview');
  }
  await checkZeroBackdropFilter(s, '選角畫面');
}

/** 主要按鈕不需捲動即完整可見，且中心點未被其他元素遮住（真人手指點得到）。 */
async function checkCtaReachable(s, label, name) {
  const r = await s.page.evaluate((text) => {
    const b = [...document.querySelectorAll('button')].find((n) => n.textContent.trim() === text && n.getClientRects().length > 0);
    if (!b) return null;
    const rc = b.getBoundingClientRect();
    const hit = document.elementFromPoint(rc.left + rc.width / 2, rc.top + rc.height / 2);
    return { rect: [rc.left, rc.top, rc.right, rc.bottom].map(Math.round), inView: rc.top >= 0 && rc.left >= 0 && rc.bottom <= innerHeight && rc.right <= innerWidth, hit: !!hit && b.contains(hit), h: Math.round(rc.height) };
  }, name);
  check(`${label}：「${name}」不需捲動即可見且可點（≥ 34px 高）`, !!r && r.inView && r.hit && r.h >= 34, r);
}

async function pickAndStart(s, p1, p2, stageId, { inspectStages = true } = {}) {
  await s.tap(rosterCard(s, p1));
  await checkCtaReachable(s, '選角', '鎖定職業・選擇對手 →');
  await s.tapButton('鎖定職業・選擇對手 →');
  await s.tap(rosterCard(s, p2));
  await sleep(250);
  await auditRosterRail(s, `選角列（CPU 對手 ${FIGHTERS[p2]}）`, p2);
  await s.tapButton('確認陣容・前往選場地 →');
  await s.waitScreen('stage_select');
  if (!inspectStages) {
    await s.tap(stageCard(s, stageId));
    await s.tapButton('進入競技場開戰');
    const quick = await s.waitScreen('battle', 90000);
    check(`場地「${STAGES[stageId]}」載入進入對戰（${FIGHTERS[p1]} vs ${FIGHTERS[p2]}）`, quick.stageId === stageId && quick.fighters[0] === p1 && quick.fighters[1] === p2, quick.fighters);
    return quick;
  }
  check(`選場地：${STAGE_IDS.length} 張場地卡`, (await s.page.locator('.ui-stage-card').count()) === STAGE_IDS.length);
  await checkNoOverflow(s, '選場地畫面', ['.ui-stage-card', '.ui-btn']);
  await auditStageGrid(s, '選場地網格');
  await s.tap(stageCard(s, stageId));
  await checkStageSelectUi(s);
  await checkZeroBackdropFilter(s, '選場地畫面');
  await checkCtaReachable(s, '選場地', '進入競技場開戰');
  const hero = await s.page.locator('.ui-stage-detail-hero').first().evaluate((n) => ({ h: Math.round(n.getBoundingClientRect().height), sh: n.scrollHeight }));
  check('選場地：詳情欄場地標題區未被壓扁裁切', hero.h + 1 >= hero.sh && hero.h >= 40, hero);
  await s.screenshot('05-stage-select');
  await s.tapButton('進入競技場開戰');
  const started = Date.now();
  const snap = await s.waitScreen('battle', 90000);
  check(`場地「${STAGES[stageId]}」載入進入對戰（${FIGHTERS[p1]} vs ${FIGHTERS[p2]}）`, snap.stageId === stageId && snap.fighters[0] === p1 && snap.fighters[1] === p2, `${Date.now() - started} ms`);
  return snap;
}

// ---------------------------------------------------------------------------
// 情境：對戰觸控
// ---------------------------------------------------------------------------

const STICK_ID = 1;
const ACTIONABLE = /^(idle|move|guard)$/;

async function waitActionable(s, timeout = 6000) {
  const me = s.slot;
  return s
    .waitFor((x) => x.phase === 'fighting' && !x.paused && ACTIONABLE.test(x.fighterDetail[me].action) && x.fighterDetail[me].y < 0.05, `P${me + 1} 可操作`, timeout, 50)
    .catch(() => null);
}

/** 檢查觸控覆層構圖：9 鍵、搖桿、HUD 互不重疊、皆在視口與安全區內、觸控目標 ≥ 44px。 */
async function checkBattleLayout(s) {
  const layout = await s.page.evaluate(() => {
    const rect = (n) => {
      const r = n.getBoundingClientRect();
      return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const visible = (n) => {
      if (n.closest('.is-hidden')) return false;
      const st = getComputedStyle(n);
      if (st.display === 'none' || st.visibility === 'hidden' || Number(st.opacity) === 0) return false;
      const r = n.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const overlay = document.querySelector('.ui-touch-overlay');
    const buttons = [...document.querySelectorAll('.ui-touch-btn')].map((n) => ({ id: n.dataset.touchButton, label: n.textContent.trim(), rect: rect(n), visible: visible(n) }));
    const zone = document.querySelector('.ui-touch-stick-zone');
    const base = document.querySelector('.ui-touch-stick-base');
    const hudSelectors = [
      '.hud-top-bar .hud-hp-track',
      '.hud-fighter-name',
      '.hud-subbars',
      '.hud-clock',
      '.hud-pause-trigger',
      '.hud-meter-track',
      '.hud-meter-head',
      '.hud-input-pill',
      '.hud-win-pips',
      '.hud-status-row',
      '.hud-lan-badge',
      '.hud-lan-wait',
    ];
    const hud = [];
    for (const sel of hudSelectors) for (const n of document.querySelectorAll(sel)) if (visible(n)) hud.push({ sel, rect: rect(n) });
    const pauseKey = document.querySelector('.hud-pause-key');
    return {
      overlayVisible: overlay ? visible(overlay) && !overlay.classList.contains('is-hidden') : false,
      buttons,
      zone: zone && visible(zone) ? rect(zone) : null,
      base: base ? rect(base) : null,
      hud,
      pauseKeyVisible: pauseKey ? visible(pauseKey) : false,
      pause: document.querySelector('.hud-pause-trigger') ? rect(document.querySelector('.hud-pause-trigger')) : null,
      vw: innerWidth,
      vh: innerHeight,
    };
  });
  check('對戰中顯示觸控覆層（搖桿＋9 鍵）', layout.overlayVisible && layout.zone !== null && layout.buttons.filter((b) => b.visible).length === 9, `${layout.buttons.filter((b) => b.visible).length} 鍵`);
  check('9 個戰鬥鍵順序與標籤（輕攻／重攻／防禦／跳躍／衝刺／技能一～三／必殺）', TOUCH_BUTTONS.every((id) => layout.buttons.some((b) => b.id === id)), layout.buttons.map((b) => `${b.id}:${b.label}`).join(' '));
  const small = layout.buttons.filter((b) => b.rect.width < 44 || b.rect.height < 44).map((b) => b.id);
  check('觸控按鍵 ≥ 44×44 px', small.length === 0, small.join(',') || layout.buttons.map((b) => `${Math.round(b.rect.width)}×${Math.round(b.rect.height)}`)[0]);
  const pairs = [];
  for (let i = 0; i < layout.buttons.length; i += 1)
    for (let j = i + 1; j < layout.buttons.length; j += 1)
      if (intersectArea(layout.buttons[i].rect, layout.buttons[j].rect) > 0) pairs.push(`${layout.buttons[i].id}/${layout.buttons[j].id}`);
  if (layout.zone) for (const b of layout.buttons) if (intersectArea(b.rect, layout.zone) > 0) pairs.push(`stick/${b.id}`);
  check('9 鍵彼此及與搖桿區互不重疊', pairs.length === 0, pairs.join(','));
  const sa = s.safeAreaEmulated && s.dev.safeArea ? s.dev.safeArea : { left: 0, right: 0, top: 0, bottom: 0 };
  const outside = [];
  for (const b of layout.buttons) {
    const r = b.rect;
    if (r.left < sa.left - 0.5 || r.right > layout.vw - sa.right + 0.5 || r.bottom > layout.vh - sa.bottom + 0.5 || r.top < sa.top - 0.5) outside.push(b.id);
  }
  if (layout.zone) {
    const r = layout.zone;
    if (r.left < sa.left - 0.5 || r.bottom > layout.vh - sa.bottom + 0.5) outside.push('stick');
  }
  check(`觸控區完整落在視口與安全區內（左 ${sa.left}／右 ${sa.right}／下 ${sa.bottom}）`, outside.length === 0, outside.join(','));
  const hudHits = [];
  const touchRects = [...layout.buttons.map((b) => ({ id: b.id, rect: b.rect })), ...(layout.zone ? [{ id: 'stick-zone', rect: layout.zone }] : [])];
  for (const h of layout.hud) for (const t of touchRects) if (intersectArea(h.rect, t.rect) > 4) hudHits.push(`${h.sel}×${t.id}`);
  check('精簡 HUD（血條／防禦／機制／計時／氣條／暫停鈕）與搖桿及 9 鍵無重疊', hudHits.length === 0, hudHits.slice(0, 5).join(' | ') || `${layout.hud.length} 個 HUD 元件`);
  const hudOutside = layout.hud.filter((h) => h.rect.left < -1 || h.rect.right > layout.vw + 1 || h.rect.top < -1 || h.rect.bottom > layout.vh + 1).map((h) => h.sel);
  check('HUD 元件完整落在視口內', hudOutside.length === 0, hudOutside.join(','));
  check('觸控暫停鈕 ≥ 44px 高且隱藏 Esc 字樣', layout.pause && layout.pause.height >= 44 && !layout.pauseKeyVisible, layout.pause && `${Math.round(layout.pause.width)}×${Math.round(layout.pause.height)}，Esc 顯示=${layout.pauseKeyVisible}`);
  await checkZeroBackdropFilter(s, '對戰畫面');
  await checkBannerHidden(s, '對戰畫面');
  perf[`${s.id}-layout`] = {
    stickZone: layout.zone && [layout.zone.left, layout.zone.top, layout.zone.width, layout.zone.height].map(Math.round),
    button: layout.buttons[0] && [Math.round(layout.buttons[0].rect.width), Math.round(layout.buttons[0].rect.height)],
    pause: layout.pause && [Math.round(layout.pause.width), Math.round(layout.pause.height)],
  };
  return layout;
}

/** 以搖桿推往 (ux, uy)（單位向量，螢幕座標 y 向下）holdMs，回傳本機角色（s.slot）位移向量與搖桿讀值。 */
async function pushStick(s, ux, uy, holdMs = 900) {
  const meIdx = s.slot;
  const foeIdx = 1 - s.slot;
  const zone = await s.rect('.ui-touch-stick-zone');
  const cx = zone.left + zone.width / 2;
  const cy = zone.top + zone.height / 2;
  const startSnap = await s.snap();
  const start = startSnap.fighterDetail[meIdx];
  const foe = startSnap.fighterDetail[foeIdx];
  const t0Push = Date.now();
  let early = null;
  await s.touchStart(STICK_ID, cx, cy);
  // 分段拖曳到 56px 外（超過死區，達半徑上限）
  for (let k = 1; k <= 4; k += 1) {
    await s.touchMove(STICK_ID, cx + ux * 14 * k, cy + uy * 14 * k);
    await sleep(16);
  }
  await sleep(120);
  const mid = await s.snap();
  const deadline = Date.now() + holdMs;
  // 期間只出現 idle／move 才算「純搖桿位移」（被 AI 打中擊退的位移不採計）
  let clean = /^(idle|move)$/.test(mid.fighterDetail[meIdx].action);
  while (Date.now() < deadline) {
    await s.touchMove(STICK_ID, cx + ux * 56 + (Math.random() - 0.5), cy + uy * 56 + (Math.random() - 0.5));
    const x = await s.snap();
    if (!/^(idle|move)$/.test(x.fighterDetail[meIdx].action) || x.phase !== 'fighting') clean = false;
    // 推滿後約 0.3 s 的初段位移：繞場弧線尚短，方向最接近輸入方向（整段可能繞行 60° 以上）
    if (!early && Date.now() - t0Push >= 330) early = { dx: x.fighterDetail[meIdx].x - start.x, dz: x.fighterDetail[meIdx].z - start.z };
    await sleep(60);
  }
  const end = (await s.snap()).fighterDetail[meIdx];
  await s.touchEnd(STICK_ID);
  await sleep(80);
  const after = await s.snap();
  return {
    dx: end.x - start.x,
    dz: end.z - start.z,
    dist: Math.hypot(end.x - start.x, end.z - start.z),
    early: early ?? { dx: end.x - start.x, dz: end.z - start.z },
    debug: { me: [start.x, start.z, end.x, end.z].map((n) => Math.round(n * 100) / 100), foe: [foe.x, foe.z].map((n) => Math.round(n * 100) / 100), slot: meIdx },
    stick: mid.touch.stick,
    released: !after.touch.stick.active,
    clean,
  };
}

/**
 * 一指按住搖桿不放、在死區外依序轉 8 個方向（螢幕 0°=右，逆時針每 45°），每段約 0.24 s。
 * 鏡頭跟隨在短時間內轉動很小，相鄰兩段的行進方向應以同一旋向相差約 45°；接著不放開直接反推驗證相反方向。
 * 被 AI 打中（出現 idle／move 以外的動作）就重試。
 */
async function stickSweep(s) {
  const meIdx = s.slot;
  const zone = await s.rect('.ui-touch-stick-zone');
  const cx = zone.left + zone.width / 2;
  const cy = zone.top + zone.height / 2;
  const seg = async (angleDeg, ms) => {
    const a = (angleDeg * Math.PI) / 180;
    await s.touchMove(STICK_ID, cx + Math.cos(a) * 56, cy - Math.sin(a) * 56);
    const from = (await s.snap()).fighterDetail[meIdx];
    let clean = true;
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      await sleep(50);
      await s.touchMove(STICK_ID, cx + Math.cos(a) * 56 + (Math.random() - 0.5), cy - Math.sin(a) * 56);
      const x = await s.snap();
      if (!/^(idle|move)$/.test(x.fighterDetail[meIdx].action) || x.phase !== 'fighting') clean = false;
    }
    const to = (await s.snap()).fighterDetail[meIdx];
    return { dx: to.x - from.x, dz: to.z - from.z, d: Math.hypot(to.x - from.x, to.z - from.z), clean };
  };
  const cos = (a, b) => (a.dx * b.dx + a.dz * b.dz) / Math.max(1e-6, a.d * b.d);
  let best = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    await waitActionable(s);
    await s.touchStart(STICK_ID, cx, cy);
    const segs = [];
    for (let i = 0; i < 8; i += 1) segs.push(await seg(i * 45, 240));
    const lr = [await seg(0, 300), await seg(180, 300)];
    const ud = [await seg(90, 300), await seg(270, 300)];
    await s.touchEnd(STICK_ID);
    const turns = [];
    for (let i = 1; i < segs.length; i += 1) {
      const a = segs[i - 1];
      const b = segs[i];
      const cross = a.dx * b.dz - a.dz * b.dx;
      turns.push(Math.round((Math.sign(cross) * Math.acos(Math.max(-1, Math.min(1, cos(a, b)))) * 180) / Math.PI));
    }
    const clean = [...segs, ...lr, ...ud].every((x) => x.clean);
    // 鏡頭會跟著繞行轉動（貼近對手時每秒可轉數十度），因此允許少數段落被鏡頭旋轉抵銷：
    // 7 次轉向中至少 5 次與多數旋向一致且落在 15°–90°。
    const dominant = Math.sign(turns.reduce((a, t) => a + Math.sign(t), 0)) || 1;
    const goodTurns = turns.filter((t) => Math.sign(t) === dominant && Math.abs(t) >= 15 && Math.abs(t) <= 90).length;
    const allMoved = segs.every((x) => x.d > 0.3);
    const result = {
      ok: clean && goodTurns >= 5 && allMoved,
      goodTurns,
      clean,
      moved: segs.map((x) => Math.round(x.d * 100) / 100),
      turns,
      reverseLr: cos(lr[0], lr[1]),
      reverseUd: cos(ud[0], ud[1]),
    };
    best = result;
    if (clean) break;
    await sleep(600);
  }
  return best;
}

async function scenarioStick(s) {
  log('情境：360° 虛擬類比搖桿');
  const dirs = { 右: [1, 0], 左: [-1, 0], 上: [0, -1], 下: [0, 1], 右上: [Math.SQRT1_2, -Math.SQRT1_2] };
  const results = {};
  for (const [name, [ux, uy]] of Object.entries(dirs)) {
    let best = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await waitActionable(s);
      const r = await pushStick(s, ux, uy, 500);
      if (!best || (r.clean && !best.clean) || (r.clean === best.clean && r.dist > best.dist)) best = r;
      if (r.clean && r.dist > 0.6) break;
    }
    results[name] = best;
    const axisOk = Math.abs(best.stick.x - ux) < 0.25 && Math.abs(best.stick.y + uy) < 0.25;
    check(`搖桿推「${name}」：讀值方向正確且 P${s.slot + 1} 位移 > 0.6 m、放開後歸零`, best.stick.active && axisOk && best.dist > 0.6 && best.released, {
      stick: [best.stick.x.toFixed(2), best.stick.y.toFixed(2)],
      moved: best.dist.toFixed(2),
    });
  }
  const sweep = await stickSweep(s);
  check(
    '搖桿不放開連續轉一圈（8 方向各 0.24 s）：每段皆位移，行進方向依序同向旋轉約 45°（≥ 5/7 段）',
    sweep.ok,
    { moved: sweep.moved, turnDeg: sweep.turns, goodTurns: sweep.goodTurns, clean: sweep.clean },
  );
  check('搖桿不放開直接反推（右→左、上→下）：行進方向相反', sweep.reverseLr < -0.5 && sweep.reverseUd < -0.5, `左右 cos ${sweep.reverseLr.toFixed(2)}、上下 cos ${sweep.reverseUd.toFixed(2)}`);
  perf[`${s.id}-stickSweep`] = sweep;
  perf[`${s.id}-stick`] = Object.fromEntries(
    Object.entries(results).map(([k, v]) => [k, { stick: [v.stick.x, v.stick.y].map((n) => Math.round(n * 100) / 100), moved: Math.round(v.dist * 100) / 100, early: [v.early.dx, v.early.dz].map((n) => Math.round(n * 100) / 100), ...v.debug }]),
  );
}

const BUTTON_ACTION = {
  light: (d) => /^light_/.test(d.action),
  heavy: (d) => /^heavy/.test(d.action),
  guard: (d) => d.action === 'guard',
  jump: (d) => d.action === 'jump' || d.y > 0.15,
  dash: (d) => d.action === 'dash',
  skill_1: (d) => d.action === 'skill_1',
  skill_2: (d) => d.action === 'skill_2',
  skill_3: (d) => d.action === 'skill_3',
  ultimate: (d) => d.action === 'ultimate',
};

/** 按住按鍵 holdMs，期間取樣 held 與本機角色（s.slot）動作；回傳是否觸發對應動作。 */
async function pressButton(s, id, fingerId, holdMs = 120) {
  const meIdx = s.slot;
  const c = await s.center(`.ui-touch-btn[data-touch-button="${id}"]`);
  await s.touchStart(fingerId, c.x, c.y);
  let held = false;
  let fired = false;
  let pressedClass = false;
  const deadline = Date.now() + holdMs;
  do {
    const x = await s.snap();
    if (x.touch.held.includes(id)) held = true;
    if (BUTTON_ACTION[id](x.fighterDetail[meIdx])) fired = true;
    if (!pressedClass) pressedClass = await s.page.locator(`.ui-touch-btn[data-touch-button="${id}"]`).evaluate((n) => n.classList.contains('is-held'));
  } while (Date.now() < deadline);
  await s.touchEnd(fingerId);
  for (let i = 0; i < 8 && !fired; i += 1) {
    const x = await s.snap();
    if (BUTTON_ACTION[id](x.fighterDetail[meIdx])) fired = true;
    await sleep(30);
  }
  const after = await s.snap();
  return { held, fired, pressedClass, releasedClean: !after.touch.held.includes(id) };
}

/**
 * 以觸控輕攻擊連續命中站樁的對手（必要時先推搖桿靠近），累積職業資源（例：拳擊手／咖啡師資源）。
 * 回傳命中次數（對手血量下降的次數）。
 */
async function primeByHits(s, hits = 5, timeoutMs = 15000) {
  const meIdx = s.slot;
  const foeIdx = 1 - s.slot;
  const light = await s.center('.ui-touch-btn[data-touch-button="light"]');
  const deadline = Date.now() + timeoutMs;
  let landed = 0;
  let dir = meIdx === 0 ? 1 : -1;
  let finger = 0;
  let x = await s.snap();
  let lastHp = x.hp?.[foeIdx] ?? 0;
  while (Date.now() < deadline && landed < hits) {
    const me = x.fighterDetail[meIdx];
    const foe = x.fighterDetail[foeIdx];
    const dist = Math.hypot(me.x - foe.x, me.z - foe.z);
    if (x.phase !== 'fighting') {
      await sleep(150);
    } else if (dist > 1.5) {
      await pushStick(s, dir, 0, 260);
      const after = (await s.snap()).fighterDetail;
      if (Math.hypot(after[meIdx].x - after[foeIdx].x, after[meIdx].z - after[foeIdx].z) >= dist - 0.1) dir = -dir;
    } else {
      const f = 2 + (finger++ % 6);
      await s.touchStart(f, light.x, light.y);
      await sleep(50);
      await s.touchEnd(f);
      await sleep(150);
    }
    x = await s.snap();
    if ((x.hp?.[foeIdx] ?? lastHp) < lastHp) landed += 1;
    lastHp = x.hp?.[foeIdx] ?? lastHp;
  }
  return landed;
}

async function scenarioButtons(s) {
  log('情境：9 個戰鬥按鍵');
  const meIdx = s.slot;
  const results = {};
  for (const id of TOUCH_BUTTONS) {
    if (id === 'ultimate') continue;
    let best = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      // 技能可能受職業資源門檻限制（例：拳擊手技能三需節奏 ≥ 30）：第 2 次起先以輕攻擊命中累積資源再按
      if (attempt > 0 && id.startsWith('skill_')) await primeByHits(s);
      await waitActionable(s);
      // 技能與跳躍需要冷卻／落地：每次間隔 0.6 s
      const r = await pressButton(s, id, 2 + attempt, id === 'guard' ? 400 : 140);
      best = r;
      if (r.fired) break;
      await sleep(600);
    }
    results[id] = best;
    check(`觸控「${id}」鍵：按住登錄 held、按下回饋 is-held、觸發對應動作、放開清除`, best.held && best.pressedClass && best.fired && best.releasedClean, best);
    await sleep(350);
  }
  // 必殺：氣條未滿時按下只登錄不發動；滿氣後於 scenarioUltimate 再驗證發動
  const meter = (await s.snap()).fighterDetail[meIdx].meter;
  const ult = await pressButton(s, 'ultimate', 8, 140);
  check('觸控「ultimate」鍵：按住登錄 held 且放開清除（未滿氣不發動）', ult.held && ult.releasedClean && (meter >= 100 || !ult.fired), { ...ult, meter });
  return results;
}

async function scenarioMultiTouch(s) {
  log('情境：多指同時移動＋攻擊、中斷防卡鍵');
  const meIdx = s.slot;
  await waitActionable(s);
  const zone = await s.rect('.ui-touch-stick-zone');
  const cx = zone.left + zone.width / 2;
  const cy = zone.top + zone.height / 2;
  const light = await s.center('.ui-touch-btn[data-touch-button="light"]');
  const heavy = await s.center('.ui-touch-btn[data-touch-button="heavy"]');
  const startPos = (await s.snap()).fighterDetail[meIdx];
  const before = await s.page.evaluate(() => window.__e2ePointer.stats());
  await s.touchStart(STICK_ID, cx, cy);
  await s.touchMove(STICK_ID, cx + 30, cy - 30);
  await s.touchMove(STICK_ID, cx + 50, cy - 40);
  await s.touchStart(2, light.x, light.y);
  await s.touchStart(3, heavy.x, heavy.y);
  await sleep(150);
  const during = await s.snap();
  let attacked = false;
  for (let i = 0; i < 10; i += 1) {
    const x = await s.snap();
    if (/^(light_|heavy)/.test(x.fighterDetail[meIdx].action)) attacked = true;
    await s.touchMove(STICK_ID, cx + 50 + (i % 2), cy - 40);
    await sleep(60);
  }
  const ptr = await s.page.evaluate(() => window.__e2ePointer.stats());
  check(
    '三指同時：搖桿推動中且同時按住輕攻＋重攻（獨立 pointerId）',
    during.touch.stick.active && during.touch.held.includes('light') && during.touch.held.includes('heavy') && ptr.maxConcurrent >= 3 && ptr.touchDown - before.touchDown >= 3,
    { stick: during.touch.stick, held: during.touch.held, maxConcurrentPointers: ptr.maxConcurrent },
  );
  check(`三指同時：P${meIdx + 1} 出招（輕攻或重攻）`, attacked);
  // 放開輕攻那隻指頭：只釋放該 pointer
  await s.touchEnd(2);
  await sleep(60);
  const partial = await s.snap();
  check('放開其中一指只釋放該鍵（重攻與搖桿仍按住）', !partial.touch.held.includes('light') && partial.touch.held.includes('heavy') && partial.touch.stick.active, partial.touch);
  // 系統中斷（touchcancel → pointercancel）：全部清空
  await s.touchStart(4, (await s.center('.ui-touch-btn[data-touch-button="guard"]')).x, (await s.center('.ui-touch-btn[data-touch-button="guard"]')).y);
  await sleep(60);
  const preCancel = await s.snap();
  await s.touchCancel();
  await sleep(120);
  const afterCancel = await s.snap();
  const ptrAfter = await s.page.evaluate(() => window.__e2ePointer.stats());
  check(
    'touchcancel（pointercancel）中斷後搖桿與所有按鍵立即放開不卡鍵',
    preCancel.touch.held.includes('guard') && !afterCancel.touch.stick.active && afterCancel.touch.held.length === 0 && ptrAfter.cancel > ptr.cancel,
    { before: preCancel.touch.held, after: afterCancel.touch, pointercancel: ptrAfter.cancel - ptr.cancel },
  );
  // move／guard 只可能由玩家輸入產生
  await sleep(250);
  const residual = new Set();
  for (let i = 0; i < 12; i += 1) {
    const a = (await s.snap()).fighterDetail[meIdx].action;
    if (a === 'move' || a === 'guard') residual.add(a);
    await sleep(70);
  }
  check(`中斷後 P${meIdx + 1} 不再出現移動或防禦動作（無殘留輸入）`, residual.size === 0, [...residual].join(',') || 'idle／受擊以外無輸入動作');
  void startPos;

  // 視窗失焦（切 App）：clearAll
  await waitActionable(s);
  await s.touchStart(STICK_ID, cx, cy);
  await s.touchMove(STICK_ID, cx + 50, cy);
  const g = await s.center('.ui-touch-btn[data-touch-button="guard"]');
  await s.touchStart(5, g.x, g.y);
  await sleep(100);
  const preBlur = await s.snap();
  await s.page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await sleep(80);
  const afterBlur = await s.snap();
  check('視窗 blur 時清空仍按住的搖桿與按鍵', preBlur.touch.stick.active && preBlur.touch.held.includes('guard') && !afterBlur.touch.stick.active && afterBlur.touch.held.length === 0, { before: preBlur.touch.held, after: afterBlur.touch.held });
  await s.releaseAll();
  await sleep(200);
}

async function scenarioPause(s) {
  log('情境：觸控暫停選單（按住按鍵中暫停防卡鍵）');
  await waitActionable(s);
  const zone = await s.rect('.ui-touch-stick-zone');
  const cx = zone.left + zone.width / 2;
  const cy = zone.top + zone.height / 2;
  await s.touchStart(STICK_ID, cx, cy);
  await s.touchMove(STICK_ID, cx - 50, cy);
  const g = await s.center('.ui-touch-btn[data-touch-button="guard"]');
  await s.touchStart(6, g.x, g.y);
  await sleep(100);
  const pre = await s.snap();
  // 第三指點暫停鈕
  const p = await s.center('.hud-pause-trigger');
  await s.touchStart(7, p.x, p.y);
  await sleep(40);
  await s.touchEnd(7);
  const paused = await s.waitFor((x) => x.paused, 'paused', 3000).catch(() => null);
  check('觸控暫停鈕：對戰暫停且暫停選單顯示', !!paused && (await s.visible('.ui-pause-overlay:not(.is-hidden)')));
  check('暫停時觸控停用並清空仍按住的搖桿與防禦鍵', pre.touch.held.includes('guard') && pre.touch.stick.active && paused && !paused.touch.live && paused.touch.held.length === 0 && !paused.touch.stick.active, { before: pre.touch, after: paused?.touch });
  check('暫停時隱藏觸控覆層', !(await s.visible('.ui-touch-overlay:not(.is-hidden)')));
  await s.releaseAll();
  const tickA = (await s.snap()).tick;
  await sleep(500);
  check('暫停期間模擬不前進', (await s.snap()).tick === tickA);
  await checkNoOverflow(s, '暫停選單', ['.ui-pause-card', '.ui-pause-actions button']);
  await s.screenshot('07-pause');
  // 暫停內系統設定觸控三態
  await s.tapButton('系統設定', '.ui-pause-overlay');
  await scenarioTouchSetting(s, '暫停選單', { expectAuto: true });
  // 暫停內出招表
  await s.tapButton('操作教學與出招表', '.ui-pause-overlay');
  check('暫停內開啟出招表彈窗', await s.visible('.ui-modal-backdrop:not(.is-hidden) .ui-modal-title'));
  const touchTab = s.page.locator('.ui-modal-backdrop:not(.is-hidden)').getByRole('tab', { name: '行動觸控操作', exact: true });
  if (await touchTab.count()) {
    await s.tap(touchTab);
    const text = await s.page.locator('.ui-modal-backdrop:not(.is-hidden) .ui-modal-body').innerText();
    check('教學「行動觸控操作」分頁列出搖桿與 9 鍵', /搖桿/.test(text) && /必殺/.test(text) && /技能/.test(text), `${text.length} 字`);
  } else check('教學「行動觸控操作」分頁存在', false);
  await closeModal(s);
  await s.tapButton('繼續對戰', '.ui-pause-overlay');
  const resumed = await s.waitFor((x) => !x.paused && x.touch.live, 'resume', 3000).catch(() => null);
  check('觸控「繼續對戰」恢復且觸控重新接受輸入、無殘留按鍵', !!resumed && resumed.touch.held.length === 0 && !resumed.touch.stick.active, resumed?.touch);
  check('恢復後觸控覆層重新顯示', await s.visible('.ui-touch-overlay:not(.is-hidden)'));
}

/** 觸控機器人：搖桿往前（偶爾斜向），第二指隨機點按鍵，滿氣放必殺。 */
async function touchFight(s, { durationMs, stopWhen, onSample }) {
  const zone = await s.rect('.ui-touch-stick-zone');
  const cx = zone.left + zone.width / 2;
  const cy = zone.top + zone.height / 2;
  const centers = {};
  for (const id of TOUCH_BUTTONS) centers[id] = await s.center(`.ui-touch-btn[data-touch-button="${id}"]`);
  let stickOn = false;
  let angle = -Math.PI / 2;
  let tapCount = 0;
  let ultimateFired = false;
  let ultimateAttempts = 0;
  const deadline = Date.now() + durationMs;
  let x = await s.snap();
  let lastSample = 0;
  while (Date.now() < deadline) {
    if (stopWhen && stopWhen(x)) break;
    const live = x.touch.live;
    if (!live) {
      if (stickOn) {
        await s.releaseAll();
        stickOn = false;
      }
      await sleep(150);
      x = await s.snap();
      continue;
    }
    if (Math.random() < 0.15) angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.6;
    const px = cx + Math.cos(angle) * 54;
    const py = cy + Math.sin(angle) * 54;
    if (!stickOn) {
      await s.touchStart(STICK_ID, cx, cy);
      stickOn = true;
    }
    await s.touchMove(STICK_ID, px, py);
    const meterFull = (x.fighterDetail?.[s.slot]?.meter ?? 0) >= 100;
    const r = Math.random();
    const id = meterFull && r < 0.5 ? 'ultimate' : r < 0.35 ? 'light' : r < 0.5 ? 'heavy' : r < 0.6 ? 'skill_1' : r < 0.68 ? 'skill_2' : r < 0.75 ? 'skill_3' : r < 0.82 ? 'guard' : r < 0.86 ? 'dash' : r < 0.88 ? 'jump' : null;
    if (id) {
      // CDP 觸控點 id 有上限：第二指在 2–9 之間輪替（搖桿固定 1）
      const finger = 2 + (tapCount++ % 8);
      await s.touchStart(finger, centers[id].x, centers[id].y);
      await sleep(55);
      await s.touchEnd(finger);
      if (id === 'ultimate') {
        ultimateAttempts += 1;
        for (let i = 0; i < 6 && !ultimateFired; i += 1) {
          const y = await s.snap();
          if (y.fighterDetail?.[s.slot]?.action === 'ultimate') ultimateFired = true;
          await sleep(40);
        }
      }
    }
    await sleep(30);
    if (Date.now() - lastSample > 250) {
      lastSample = Date.now();
      x = await s.snap();
      if (onSample) onSample(x);
    }
  }
  await s.releaseAll();
  return { last: await s.snap(), ultimateFired, ultimateAttempts };
}

async function scenarioBo3(s) {
  log('情境：觸控打完 BO3');
  const rounds = new Set();
  let minTimeScale = 1;
  let maxWins = [0, 0];
  let ultReadySeen = false;
  let lastTick = -1;
  let lastTickAt = Date.now();
  const result = await touchFight(s, {
    durationMs: 7 * 60 * 1000,
    stopWhen: (x) => x && (x.screen === 'result' || x.phase === 'match_end' || Date.now() - lastTickAt > 12000),
    onSample: (x) => {
      if (!x) return;
      if (x.tick !== lastTick) {
        lastTick = x.tick;
        lastTickAt = Date.now();
      }
      if (x.round) rounds.add(x.round);
      if (x.timeScale !== null) minTimeScale = Math.min(minTimeScale, x.timeScale);
      if (x.roundWins) maxWins = [Math.max(maxWins[0], x.roundWins[0]), Math.max(maxWins[1], x.roundWins[1])];
      if ((x.fighterDetail?.[s.slot]?.meter ?? 0) >= 100) ultReadySeen = true;
    },
  });
  if (ultReadySeen) {
    // 滿氣時必殺鍵應發光
    void 0;
  }
  let last = result.last;
  const endDeadline = Date.now() + 25000;
  while (Date.now() < endDeadline && last.screen !== 'result') {
    if (last.timeScale !== null) minTimeScale = Math.min(minTimeScale, last.timeScale);
    await sleep(80);
    last = await s.snap();
  }
  check('觸控 BO3 跑完進入結算畫面', last.screen === 'result', [...rounds].join(','));
  check('BO3 有回合切換（≥ 2 回合）且勝方 2 勝', rounds.size >= 2 && Math.max(...maxWins, ...(last.roundWins ?? [0, 0])) >= 2, { rounds: [...rounds], wins: maxWins });
  check('KO 慢動作（timeScale < 1）', minTimeScale < 1, String(minTimeScale));
  check('滿氣時觸控「必殺」鍵發動必殺技', !ultReadySeen || result.ultimateFired, { ultReadySeen, attempts: result.ultimateAttempts, fired: result.ultimateFired });
  check('結算畫面隱藏觸控覆層', !(await s.visible('.ui-touch-overlay:not(.is-hidden)')) && !last.touch.live);
  await checkNoOverflow(s, '結算畫面', ['.ui-btn']);
  await checkResultScreenLayout(s, '結算畫面（844×390）');
  await s.screenshot('08-result');
  // 驗證超矮橫屏 780×320 下的結算畫面（D2 回歸：頂部不被裁切且 4 顆操作鈕免捲動可點）
  await s.page.setViewportSize(DEVICES.short.viewport);
  await sleep(500);
  await checkResultScreenLayout(s, '結算畫面（780×320）');
  await s.screenshot('08b-result-780x320');
  await s.page.setViewportSize(s.dev.viewport);
  await sleep(400);
  perf[`${s.id}-bo3`] = { rounds: [...rounds], wins: last.roundWins, ultimate: { ready: ultReadySeen, fired: result.ultimateFired } };
  return last;
}

async function measureBattlePerf(s, key, ms) {
  await s.page.evaluate(() => window.__e2eFrames.take());
  const samples = [];
  await touchFight(s, { durationMs: ms, onSample: (x) => x?.render && samples.push(x.render) });
  const frames = frameStats(await s.page.evaluate(() => window.__e2eFrames.take()));
  const last = samples.at(-1) ?? {};
  perf[key] = {
    ...frames,
    drawCallsAvg: Math.round(samples.reduce((a, r) => a + r.calls, 0) / Math.max(1, samples.length)),
    drawCallsMax: Math.max(0, ...samples.map((r) => r.calls)),
    trianglesMax: Math.max(0, ...samples.map((r) => r.triangles)),
    pixelRatio: last.pixelRatio,
    shadowMapSize: last.shadowMapSize,
    textures: last.textures,
    geometries: last.geometries,
  };
  log(`效能 ${key}: ${JSON.stringify(perf[key])}`);
  return perf[key];
}

function checkStagePerf(label, stats) {
  check(
    `${label} 效能預算（FPS ≥ 30、p95 ≤ ${FRAME_P95_BUDGET_MS} ms、draw calls ≤ 80、三角面 ≤ 100k）`,
    stats.avgFps >= 30 && stats.p95Ms <= FRAME_P95_BUDGET_MS && stats.drawCallsAvg <= 80 && stats.trianglesMax <= 100000,
    `${stats.avgFps} FPS，p95 ${stats.p95Ms} ms，calls ${stats.drawCallsAvg}/${stats.drawCallsMax}，tris ${stats.trianglesMax}`,
  );
}

// ---------------------------------------------------------------------------
// 各裝置流程
// ---------------------------------------------------------------------------

/**
 * 行動／平板區網大廳 4 面板與相機掃碼降級檢核（於標題頁執行後返回標題）：
 * - 在現有裝置 Session 上執行 auditLanLobby（choose／host_offer／guest 輸入／failed，零重疊、零溢位、N8）。
 * - 另起獨立降級 Peer（帶 scanFallbackInit(fallbackMode)）驗證該視口對應之降級模式與 N8／零 pageerror。
 */
async function runLanLobbyAndFallback(browser, s, fallbackMode) {
  log(`情境：區網大廳四面板與掃碼降級（${fallbackMode}）`);
  const peer = peerFromPage(s.page, {
    label: `${s.dev.label} 大廳`,
    ctx: s.context,
    cdp: s.cdp,
    issues,
    proxyStats: EMULATE_PROXY ? proxyStats : null,
    isMobile: true,
    hasTouch: true,
    engine: ENGINE,
    origin: ORIGIN,
  });
  await auditLanLobby(peer, check, {
    label: '區網大廳',
    mobile: true,
    onUncovered: (entry) => recordUncovered(entry.area, entry.reason, entry),
  });
  await s.screenshot('01c-lan-lobby');
  await peer.tap('[data-lan-action="back"]');
  await s.waitScreen('mode_select');
  await s.tapButton('← 返回標題');
  await s.waitScreen('title');

  const fbPeer = await createPeer(browser, {
    label: `${s.dev.label} 降級(${fallbackMode})`,
    origin: ORIGIN,
    viewport: s.dev.viewport,
    dpr: s.dev.deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
    userAgent: s.dev.userAgent,
    applyCsp: APPLY_CSP,
    emulateProxy: EMULATE_PROXY,
    proxyMaxInflight: PROXY_MAX_INFLIGHT,
    latencyMs: PROXY_ASSET_LATENCY_MS,
    engine: ENGINE,
    safeArea: s.safeAreaEmulated ? s.dev.safeArea : null,
    extraInit: [[scanFallbackInit, fallbackMode]],
  });
  try {
    await fbPeer.page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
    await fbPeer.waitFor((x) => x.screen === 'title', 'fallback peer title', 30000);
    await auditScanFallback(fbPeer, check, { label: `掃碼降級(${fallbackMode})`, mode: fallbackMode });
    await finalizePeer(fbPeer, check, { label: `掃碼降級(${fallbackMode})`, checkN9: true, checkProxy: EMULATE_PROXY });
  } finally {
    await fbPeer.close();
  }
}

async function runLandscape(browser) {
  const s = await openDevice(browser, 'landscape');
  try {
    await scenarioBoot(s);
    await auditWebAppHead(s.page, check, { label: `標題${APPLY_CSP ? '（預覽 CSP）' : ''}`, csp: APPLY_CSP, cdp: s.cdp, fighterNames: Object.values(FIGHTERS) });
    await auditInPageIcons(s.page, check, { label: '標題', iconRefs: webApp.iconRefs });
    await scenarioInstallTitle(s, { autoAdvance: true });
    await runLanLobbyAndFallback(browser, s, 'insecure');
    await s.tapButton('系統設定');
    await scenarioTouchSetting(s, '標題', { expectAuto: true });
    await s.tapButton('開始對戰');
    await s.waitScreen('mode_select');
    check('觸控「開始對戰」→ 模式選擇三張卡', (await s.page.locator('.ui-mode-card').count()) === 3);
    await checkBannerHidden(s, '模式選擇');
    await checkNoOverflow(s, '模式選擇', ['.ui-mode-card']);
    await s.screenshot('01b-mode');
    await scenarioCharacterSelect(s, { inspectAll: true });
    await pickAndStart(s, 'police', 'mechanic', 'subway_station');
    await checkOpeningFraming(s, 'subway_station');
    await s.waitFor((x) => x.phase === 'fighting', 'fighting', 20000);
    const snap = await s.snap();
    check('對戰中觸控啟用（touch.active && touch.live）', snap.touch.active && snap.touch.live, snap.touch);
    check('對戰中 DPR 仍符合行動預算', snap.render.pixelRatio <= MOBILE_LOW_BUDGET.maxPixelRatio && snap.render.shadowMapSize === MOBILE_LOW_BUDGET.shadowMapSize, snap.render);
    await checkBattleLayout(s);
    await s.screenshot('06-battle');
    // 戰鬥覆層上雙擊與雙指捏合不得縮放或偏移視口
    const z = await s.rect('.ui-touch-overlay .ui-touch-stick-zone');
    await checkAntiZoom(s, '對戰中', { x: z.left + z.width / 2, y: z.top + z.height / 2 });
    await s.releaseAll();
    // 對 AI 的觸控冒煙（精準輸入驗證在後面的跨比例區網雙頁：房主 P1 站樁、加入方 P2 觸控操作）
    const pveDirs = [[-1, 0], [0, -1], [0, 1], [1, 0]];
    let movedPve = 0;
    for (let i = 0; i < pveDirs.length && movedPve <= 0.6; i += 1) {
      await waitActionable(s);
      const [ux, uy] = pveDirs[i];
      movedPve = Math.max(movedPve, (await pushStick(s, ux, uy, 600)).dist);
    }
    check('PvE 對戰：觸控搖桿可移動 P1', movedPve > 0.6, `${movedPve.toFixed(2)} m`);
    await scenarioPause(s);
    await checkWebglContextRecovery(s, 'subway_station');
    await checkRotationAndToolbarAlignment(s, { width: 844, height: 390 }, { width: 390, height: 844 }, 'subway_station');
    const p = await measureBattlePerf(s, 'landscape-subway_station', QUICK ? 5000 : 10000);
    checkStagePerf('行動橫向（深夜捷運月台）', p);
    if (s.cdp) {
      await s.cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const t = await measureBattlePerf(s, 'landscape-subway_station-cpu4x', QUICK ? 4000 : 8000);
      await s.cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      check('CPU 4× 降速（模擬中階手機）仍可運行 ≥ 20 FPS', t.avgFps >= 20, `${t.avgFps} FPS`);
    }
    if (!QUICK) {
      // 從 0–0 重新開始以完整跑 BO3
      await s.tap(s.page.locator('.hud-pause-trigger'));
      await s.waitFor((x) => x.paused, 'paused');
      await s.tapButton('再戰一場', '.ui-pause-overlay');
      await s.waitFor((x) => x.screen === 'battle' && x.round === 1 && !x.paused && x.roundWins?.[0] === 0 && x.roundWins?.[1] === 0, 'rematch', 15000);
      await scenarioBo3(s);
      await s.tapButton('更換場地');
      await s.waitScreen('stage_select');
      await s.tap(stageCard(s, 'night_market'));
      await s.tapButton('進入競技場開戰');
      await s.waitScreen('battle', 90000);
      await checkOpeningFraming(s, 'night_market');
      await s.waitFor((x) => x.phase === 'fighting', 'fighting', 20000);
      await checkBattleLayout(s);
      await s.screenshot('09-battle-night_market');
      const p2 = await measureBattlePerf(s, 'landscape-night_market', 6000);
      checkStagePerf('行動橫向（熱鬧夜市巷口）', p2);
    }
    // 設定觸控「關閉」→ 對戰中覆層隱藏；改回「自動」恢復
    await s.tap(s.page.locator('.hud-pause-trigger'));
    await s.waitFor((x) => x.paused, 'paused');
    await s.tapButton('系統設定', '.ui-pause-overlay');
    await touchOption(s, '關閉').tap();
    await closeModal(s);
    await s.tapButton('繼續對戰', '.ui-pause-overlay');
    await s.waitFor((x) => !x.paused, 'resume');
    await sleep(300);
    const off = await s.snap();
    check('觸控設定「關閉」：對戰中隱藏觸控覆層且不接受觸控', !(await s.visible('.ui-touch-overlay:not(.is-hidden)')) && !off.touch.active && !off.touch.live, off.touch);
    await s.tap(s.page.locator('.hud-pause-trigger'));
    await s.waitFor((x) => x.paused, 'paused');
    await s.tapButton('系統設定', '.ui-pause-overlay');
    await touchOption(s, '自動').tap();
    await closeModal(s);
    await s.tapButton('繼續對戰', '.ui-pause-overlay');
    const on = await s.waitFor((x) => !x.paused && x.touch.live, 'touch live', 3000).catch(() => null);
    check('觸控設定改回「自動」：對戰中觸控覆層恢復', !!on && (await s.visible('.ui-touch-overlay:not(.is-hidden)')));
    // 返回標題資源釋放
    await s.tap(s.page.locator('.hud-pause-trigger'));
    await s.waitFor((x) => x.paused, 'paused');
    await s.tapButton('返回標題', '.ui-pause-overlay');
    await s.waitScreen('title');
    await sleep(800);
    const end = await s.snap();
    check('返回標題：觸控停用、three.js geometries／textures 已釋放（≤ 5）', !end.touch.live && end.render.geometries <= 5 && end.render.textures <= 5, end.render);
    await runStageTour(s, QUICK ? ['auto_garage', 'boxing_gym', 'lumber_mill', 'chemistry_lab'] : STAGE_IDS);
    await runLanCrossRatio(browser, s);
  } finally {
    await s.releaseAll().catch(() => {});
    await s.close();
  }
}

/**
 * 行動 12 場地巡檢（PvE 基礎，新舊職業交錯）：逐張載入，驗證開局右側對手不被 9 鍵遮擋、
 * 行動 low 預算（DPR 1.0、陰影 512）、觸控覆層構圖與短時實戰效能預算。全程 normal 貼圖由請求攔截統計。
 */
async function runStageTour(s, stageIds) {
  log(`情境：行動 ${stageIds.length} 場地巡檢（${s.dev.label}）`);
  await s.tapButton('開始對戰');
  await s.waitScreen('mode_select');
  await s.tap(s.page.locator('.ui-mode-card', { hasText: '單人對戰・基礎 AI' }));
  await s.waitScreen('character_select');
  const tour = {};
  for (const [i, stageId] of stageIds.entries()) {
    const [p1, p2] = STAGE_PAIRS[stageId];
    if (i > 0) {
      await s.tap(s.page.locator('.hud-pause-trigger'));
      await s.waitFor((x) => x.paused, 'paused', 5000);
      await s.tapButton('重新選角', '.ui-pause-overlay');
      await s.waitScreen('character_select');
    }
    await s.tap(rosterCard(s, p1));
    await s.tapButton('鎖定職業・選擇對手 →');
    await s.tap(rosterCard(s, p2));
    await s.tapButton('確認陣容・前往選場地 →');
    await s.waitScreen('stage_select');
    await s.tap(stageCard(s, stageId));
    await sleep(200);
    const started = Date.now();
    await s.tapButton('進入競技場開戰');
    const snap = await s.waitScreen('battle', 90000);
    const loadMs = Date.now() - started;
    await checkOpeningFraming(s, stageId);
    const fighting = await s.waitFor((x) => x.phase === 'fighting', 'fighting', 20000);
    const r = fighting.render;
    const layout = await s.page.evaluate(() => ({
      buttons: [...document.querySelectorAll('.ui-touch-btn')].filter((n) => n.getBoundingClientRect().width > 0).length,
      overlay: !document.querySelector('.ui-touch-overlay')?.classList.contains('is-hidden'),
    }));
    const p = await measureBattlePerf(s, `${s.id}-tour-${stageId}`, QUICK ? 2500 : 3500);
    tour[stageId] = { fighters: [p1, p2], loadMs, fps: p.avgFps, p95: p.p95Ms, calls: p.drawCallsAvg, tris: p.trianglesMax, pixelRatio: r.pixelRatio, shadow: r.shadowMapSize };
    check(
      `場地巡檢「${STAGES[stageId]}」（${FIGHTERS[p1]} vs ${FIGHTERS[p2]}）：載入對戰、low DPR ≤ 1.0／陰影 512、觸控 9 鍵、FPS ≥ 30、p95 ≤ ${FRAME_P95_BUDGET_MS} ms、calls ≤ 80、三角面 ≤ 100k`,
      snap.stageId === stageId && fighting.fighters[0] === p1 && fighting.fighters[1] === p2 && r.pixelRatio <= MOBILE_LOW_BUDGET.maxPixelRatio && r.shadowMapSize === MOBILE_LOW_BUDGET.shadowMapSize &&
        layout.overlay && layout.buttons === 9 && p.avgFps >= 30 && p.p95Ms <= FRAME_P95_BUDGET_MS && p.drawCallsAvg <= 80 && p.trianglesMax <= 100000,
      tour[stageId],
    );
    if (i % 3 === 0) await s.screenshot(`11-tour-${stageId}`);
  }
  perf[`${s.id}-tour`] = tour;
  await s.tap(s.page.locator('.hud-pause-trigger'));
  await s.waitFor((x) => x.paused, 'paused', 5000);
  await s.tapButton('返回標題', '.ui-pause-overlay');
  await s.waitScreen('title');
}

/**
 * 跨螢幕比例雙頁 WebRTC 實戰（取代舊同機觸控實驗場，plan §3 #4–#5）：
 * - 房主 P1：桌機 1366×768（不按鍵，等同站樁）
 * - 加入方 P2：手機橫向 844×390（s.slot = 1，啟用觸控構圖）
 * 驗證多點觸控操控 P2（360° 搖桿、9 鍵、多指防卡鍵、滿氣必殺發光）、HUD 依 localSlot=1 標示、
 * 房主頁即時同步 P2 移動、雙頁不同比例下（1.78 vs 2.16）獨立量化 playerViewYaws 全程零 desync、
 * 暫停同步探針、斷線與 N1–N9。WebKit 若無法建立雙頁 WebRTC 則如實記錄未覆蓋邊界不報錯。
 */
async function runLanCrossRatio(browser, s) {
  log(`情境：跨螢幕比例雙頁 WebRTC 實戰（桌機 1366×768 P1 ↔ 手機橫向 844×390 P2，引擎 ${ENGINE}）`);
  const host = await createPeer(browser, {
    label: '跨比例房主(桌機1366×768)',
    origin: ORIGIN,
    viewport: { width: 1366, height: 768 },
    dpr: 1,
    isMobile: false,
    hasTouch: false,
    applyCsp: APPLY_CSP,
    emulateProxy: EMULATE_PROXY,
    proxyMaxInflight: PROXY_MAX_INFLIGHT,
    latencyMs: PROXY_ASSET_LATENCY_MS,
    engine: ENGINE,
  });
  const guest = peerFromPage(s.page, {
    label: '跨比例加入方(844×390)',
    ctx: s.context,
    cdp: s.cdp,
    issues,
    proxyStats: EMULATE_PROXY ? proxyStats : null,
    isMobile: true,
    hasTouch: true,
    engine: ENGINE,
    origin: ORIGIN,
  });

  const enterCrossRatioBattle = async (connLabel, checkRail = false) => {
    const conn = await lanConnect(host, guest, {
      check,
      label: connLabel,
      testWrongRole: false,
      onUncovered: (entry) => recordUncovered(entry.area, entry.reason, entry),
    });
    await host.tap('.ui-roster-card[data-fighter-id="boxer"]');
    await guest.tap('.ui-roster-card[data-fighter-id="barista"]');
    await sleep(350);
    if (checkRail) await auditRosterRail(s, 'LAN 選角列（P2 精品咖啡師）', 'barista');
    await host.tap(host.page.getByRole('button', { name: '鎖定我的職業 (F)', exact: true }));
    await sleep(120);
    await guest.tap(guest.page.getByRole('button', { name: '鎖定我的職業 (F)', exact: true }));
    await Promise.all([
      host.waitFor((x) => x.screen === 'stage_select', 'cross host stage_select', 15000),
      guest.waitFor((x) => x.screen === 'stage_select', 'cross guest stage_select', 15000),
    ]);
    await host.tap('.ui-stage-card[data-stage-id="boxing_gym"]');
    await sleep(250);
    await host.tap(host.page.getByRole('button', { name: '進入競技場開戰', exact: true }));
    await Promise.all([
      host.waitFor((x) => x.screen === 'battle', 'cross host battle', 90000),
      guest.waitFor((x) => x.screen === 'battle', 'cross guest battle', 90000),
    ]);
    await checkOpeningFraming(s, 'boxing_gym');
    await Promise.all([
      host.waitFor((x) => x.phase === 'fighting', 'cross host fighting', 20000),
      guest.waitFor((x) => x.phase === 'fighting', 'cross guest fighting', 20000),
    ]);
    return conn;
  };

  // 每局獨立追蹤 lastSyncedTick 單調性（允許持平、禁止回退、須相對該局起點至少遞增一次）與全程 desynced 取樣
  const syncSegments = [];
  let curSeg = null;
  const startSyncSegment = (segLabel, hs, gs) => {
    const h0 = hs?.lan?.lastSyncedTick ?? 0;
    const g0 = gs?.lan?.lastSyncedTick ?? 0;
    curSeg = {
      label: segLabel,
      matchId: hs?.lan?.matchId ?? null,
      host: { start: h0, prev: h0, last: h0, advances: 0, regressions: 0 },
      guest: { start: g0, prev: g0, last: g0, advances: 0, regressions: 0 },
      samples: 0,
      desyncSamples: 0,
      regressionDetails: [],
    };
    syncSegments.push(curSeg);
  };
  const sampleSync = async (stageTag = '') => {
    if (!curSeg) return;
    const [hs, gs] = await Promise.all([host.snap(), guest.snap()]);
    if (!hs || !gs) return;
    curSeg.samples += 1;
    if (hs.lan?.desynced || gs.lan?.desynced) curSeg.desyncSamples += 1;
    for (const [side, snap] of [
      ['host', hs],
      ['guest', gs],
    ]) {
      const st = curSeg[side];
      const v = snap.lan?.lastSyncedTick ?? null;
      if (v === null) {
        if (st.last > 0) {
          st.regressions += 1;
          curSeg.regressionDetails.push({ stageTag, side, from: st.last, to: null });
        }
        continue;
      }
      if (v < st.prev) {
        st.regressions += 1;
        curSeg.regressionDetails.push({ stageTag, side, from: st.prev, to: v });
      } else if (v > st.prev) {
        st.advances += 1;
      }
      st.prev = v;
      st.last = v;
    }
  };
  const sampleDuring = async (stageTag, fn) => {
    let running = true;
    const poller = (async () => {
      while (running) {
        await sleep(550);
        if (!running) break;
        await sampleSync(stageTag).catch(() => {});
      }
    })();
    try {
      return await fn();
    } finally {
      running = false;
      await poller;
      await sampleSync(`${stageTag}:end`);
    }
  };

  try {
    await host.page.goto(`${ORIGIN}/`, { waitUntil: 'load' });
    await host.waitFor((x) => x.screen === 'title', 'cross host title', 30000);

    // 先探測雙頁 RTCPeerConnection 建構函式：僅缺失或 WebKit ICE／open 逾時才標未覆蓋，不吞掉其他斷言失敗
    const [hostRtc, guestRtc] = await Promise.all([
      host.page.evaluate(() => typeof window.RTCPeerConnection === 'function'),
      guest.page.evaluate(() => typeof window.RTCPeerConnection === 'function'),
    ]);
    if (!hostRtc || !guestRtc) {
      if (ENGINE === 'webkit') {
        const reason = `RTCPeerConnection 建構函式缺失（host=${hostRtc}, guest=${guestRtc}）`;
        log(`WebKit↔WebKit 跨比例雙頁未覆蓋：${reason}`);
        recordUncovered('lanCrossRatio', reason, { hostRtc, guestRtc });
        perf.lanCrossRatio = { engine: 'webkit', covered: false, reason };
        return;
      }
      check('跨比例雙頁：雙頁支援 RTCPeerConnection', false, { hostRtc, guestRtc });
      return;
    }

    let conn;
    try {
      conn = await lanConnect(host, guest, {
        check,
        label: '跨比例雙頁',
        testWrongRole: false,
        onUncovered: (entry) => recordUncovered(entry.area, entry.reason, entry),
      });
    } catch (error) {
      if (ENGINE === 'webkit' && error instanceof LanWebRtcConnectError) {
        const reason = String(error.message).split('\n')[0];
        log(`WebKit↔WebKit 跨比例 WebRTC ICE/open 未覆蓋（誠實記錄邊界，不吞掉其他斷言）：${reason}`);
        recordUncovered('lanCrossRatio', reason, { lanConnectReason: error.lanConnectReason });
        perf.lanCrossRatio = { engine: 'webkit', covered: false, reason };
        await guest.page.goto(`${ORIGIN}/`, { waitUntil: 'load' }).catch(() => {});
        await s.waitScreen('title', 30000).catch(() => {});
        return;
      }
      throw error;
    }

    // 連線成功後：選角、選場地、開局構圖皆不做未覆蓋降級，任何斷言失敗均如實失敗
    await host.tap('.ui-roster-card[data-fighter-id="boxer"]');
    await guest.tap('.ui-roster-card[data-fighter-id="barista"]');
    await sleep(350);
    await auditRosterRail(s, 'LAN 選角列（P2 精品咖啡師）', 'barista');
    await host.tap(host.page.getByRole('button', { name: '鎖定我的職業 (F)', exact: true }));
    await sleep(120);
    await guest.tap(guest.page.getByRole('button', { name: '鎖定我的職業 (F)', exact: true }));
    await Promise.all([
      host.waitFor((x) => x.screen === 'stage_select', 'cross host stage_select', 15000),
      guest.waitFor((x) => x.screen === 'stage_select', 'cross guest stage_select', 15000),
    ]);
    await host.tap('.ui-stage-card[data-stage-id="boxing_gym"]');
    await sleep(250);
    await host.tap(host.page.getByRole('button', { name: '進入競技場開戰', exact: true }));
    await Promise.all([
      host.waitFor((x) => x.screen === 'battle', 'cross host battle', 90000),
      guest.waitFor((x) => x.screen === 'battle', 'cross guest battle', 90000),
    ]);
    await checkOpeningFraming(s, 'boxing_gym');
    await Promise.all([
      host.waitFor((x) => x.phase === 'fighting', 'cross host fighting', 20000),
      guest.waitFor((x) => x.phase === 'fighting', 'cross guest fighting', 20000),
    ]);

    s.slot = 1;
    const [hReady, gReady] = await Promise.all([host.snap(), guest.snap()]);
    startSyncSegment('match-1', hReady, gReady);
    const hostAspect = +(1366 / 768).toFixed(2);
    const guestAspect = +(844 / 390).toFixed(2);
    check(
      '跨比例雙頁開戰：加入方 localSlot=1、觸控構圖啟用，與桌機房主畫面比例不同（1.78 vs 2.16）',
      gReady.mode === 'pvp' &&
        gReady.lan.localSlot === 1 &&
        gReady.fighters[0] === 'boxer' &&
        gReady.fighters[1] === 'barista' &&
        gReady.stageId === 'boxing_gym' &&
        gReady.touch.active &&
        gReady.touch.live &&
        Math.abs(guestAspect - hostAspect) > 0.3,
      { localSlot: gReady.lan.localSlot, hostAspect, guestAspect, touch: gReady.touch, hostMatchId: hReady.lan.matchId, guestMatchId: gReady.lan.matchId },
    );

    const gHud = await guest.page.evaluate(() => ({
      tags: [...document.querySelectorAll('.hud-controller-tag')].map((n) => n.textContent?.trim() ?? ''),
      badge: document.querySelector('[data-lan-badge]')?.textContent?.trim() ?? '',
    }));
    check(
      '跨比例 HUD（localSlot=1）：顯示「對手 (P1)／你 (P2)」與 [data-lan-badge] RTT',
      /對手\s*\(P1\)/.test(gHud.tags[0] ?? '') && /你\s*\(P2\)/.test(gHud.tags[1] ?? '') && /區網/.test(gHud.badge) && /ms|測速/.test(gHud.badge),
      gHud,
    );

    await checkBattleLayout(s);
    await s.screenshot('10a-lan-cross-battle');

    // 確認房主頁同步看見加入方 P2 觸控移動
    let hostSawMove = 0;
    for (const [ux, uy] of [[-1, 0], [0, -1], [0, 1], [1, 0]]) {
      await waitActionable(s);
      const hBefore = (await host.snap()).fighterDetail[1];
      await pushStick(s, ux, uy, 700);
      await sleep(120);
      const hAfter = (await host.snap()).fighterDetail[1];
      hostSawMove = Math.max(hostSawMove, Math.hypot(hAfter.x - hBefore.x, hAfter.z - hBefore.z));
      await sampleSync('move-probe');
      if (hostSawMove > 0.5) break;
    }
    check('跨比例同步：加入方 P2 觸控搖桿移動，桌機房主頁 fighterDetail[1] 同步位移 > 0.5 m', hostSawMove > 0.5, `${hostSawMove.toFixed(2)} m`);

    // 加入方 P2 完整觸控實驗（房主全程不按鍵，等同站樁）；搖桿／按鍵／多指期間皆持續取樣 desynced 與 lastSyncedTick
    await sampleDuring('stick', () => scenarioStick(s));
    await sampleDuring('buttons', () => scenarioButtons(s));
    await sampleDuring('multitouch', () => scenarioMultiTouch(s));
    const pOp = await measureBattlePerf(s, 'landscape-lan-boxing_gym', QUICK ? 3000 : 5000);
    await sampleSync('after-perf');
    checkStagePerf('行動橫向 LAN（職業拳擊擂台館）', pOp);

    // 必殺測試前若本局剩餘時間不足 25 秒或已進結算，改由結算再戰或重開新局取得充裕時間，並重設新局 lastSyncedTick 起點
    const preUlt = await s.snap();
    if (preUlt.screen === 'result') {
      await sampleSync('match-1-result');
      await host.tap(host.page.getByRole('button', { name: '再戰一場', exact: true }));
      await guest.tap(guest.page.getByRole('button', { name: '再戰一場', exact: true }));
      await Promise.all([
        host.waitFor((x) => x.screen === 'battle' && x.phase === 'fighting', 'cross rematch host', 20000),
        guest.waitFor((x) => x.screen === 'battle' && x.phase === 'fighting', 'cross rematch guest', 20000),
      ]);
      const [h2, g2] = await Promise.all([host.snap(), guest.snap()]);
      startSyncSegment('match-2-rematch', h2, g2);
    } else if (preUlt.screen !== 'battle' || (preUlt.timerFrames ?? 0) < 1500) {
      await sampleSync('match-1-before-restart');
      await auditLanDisconnect(guest, host, check, { label: '跨比例必殺前重開新局離房', mode: 'host_leave' });
      await guest.tap('[data-lan-action="reset"]');
      await guest.waitFor((x) => x.screen === 'lan_lobby' && x.lan?.lobbyStep === 'choose', 'guest reset for ult', 5000);
      await enterCrossRatioBattle('跨比例雙頁(必殺新局)', false);
      const [h2, g2] = await Promise.all([host.snap(), guest.snap()]);
      startSyncSegment('match-2-reopen', h2, g2);
    }

    // 暫停同步探針（於必殺測試前、確保處於 fighting 階段執行）
    const pauseProbe = await lanPauseResume(host, guest, check, { pauser: 'host', label: '跨比例雙頁暫停' });
    await sampleSync('after-pause');

    await sampleDuring('ultimate', () => scenarioUltimate(s));

    // 跨比例全程零 desync 且每一局 lastSyncedTick 皆單調不回退並相對該局起點至少遞增一次
    const [hAfter, gAfter] = await Promise.all([host.snap(), guest.snap()]);
    const syncedHost = hAfter.lan.lastSyncedTick ?? 0;
    const syncedGuest = gAfter.lan.lastSyncedTick ?? 0;
    const totalDesyncSamples = syncSegments.reduce((acc, seg) => acc + seg.desyncSamples, 0);
    const totalSyncSamples = syncSegments.reduce((acc, seg) => acc + seg.samples, 0);
    const allSegmentsMonotonic =
      syncSegments.length >= 1 &&
      syncSegments.every(
        (seg) =>
          seg.desyncSamples === 0 &&
          seg.host.regressions === 0 &&
          seg.guest.regressions === 0 &&
          seg.host.last > seg.host.start &&
          seg.guest.last > seg.guest.start,
      );
    check(
      '跨螢幕比例（1.78 vs 2.16，觸控構圖啟用）：搖桿／按鍵／必殺全程零 desync 且每局 lastSyncedTick 單調遞增無回退（playerViewYaws 獨立量化證據）',
      !hAfter.lan.desynced && !gAfter.lan.desynced && totalDesyncSamples === 0 && allSegmentsMonotonic,
      {
        hostAspect,
        guestAspect,
        guestTouchActive: gAfter.touch.active,
        totalSyncSamples,
        totalDesyncSamples,
        segments: syncSegments.map((seg) => ({
          label: seg.label,
          samples: seg.samples,
          desyncSamples: seg.desyncSamples,
          host: [seg.host.start, seg.host.last, `adv=${seg.host.advances}`, `reg=${seg.host.regressions}`],
          guest: [seg.guest.start, seg.guest.last, `adv=${seg.guest.advances}`, `reg=${seg.guest.regressions}`],
          regressionDetails: seg.regressionDetails,
        })),
        hostRtt: hAfter.lan.rttMs,
        guestRtt: gAfter.lan.rttMs,
      },
    );

    // 斷線收尾
    const disc = await auditLanDisconnect(guest, host, check, { label: '跨比例斷線（房主離開）', mode: 'host_leave' });

    // 加入方由失敗面板返回大廳 → 返回模式 → 返回標題，並確認 N9（created === closed）
    await guest.tap('[data-lan-action="reset"]');
    await guest.waitFor((x) => x.screen === 'lan_lobby' && x.lan?.lobbyStep === 'choose', 'guest reset', 5000);
    await guest.tap('[data-lan-action="back"]');
    await s.waitScreen('mode_select');
    await s.tapButton('← 返回標題');
    await s.waitScreen('title');
    await sleep(500);
    const gPc = await guest.page.evaluate(() => window.__e2eLan?.snapshot?.() ?? null).catch(() => null);
    check(
      '跨比例加入方（844×390）：N9 結束零殘留 RTCPeerConnection（created === closed）',
      Boolean(gPc && gPc.created >= 1 && gPc.created === gPc.closed),
      gPc ? { created: gPc.created, closed: gPc.closed } : { error: 'missing __e2eLan snapshot' },
    );

    await finalizePeer(host, check, { label: '跨比例房主(桌機1366×768)', checkN9: true, checkProxy: EMULATE_PROXY });

    perf.lanCrossRatio = {
      engine: ENGINE,
      covered: true,
      handshakeMs: conn.handshakeMs,
      rttMs: { host: hAfter.lan.rttMs ?? conn.rttMs, guest: gAfter.lan.rttMs ?? conn.guestRttMs },
      hostAspect,
      guestAspect,
      guestTouchActive: gAfter.touch.active,
      desynced: Boolean(hAfter.lan.desynced || gAfter.lan.desynced || totalDesyncSamples > 0),
      totalSyncSamples,
      segments: syncSegments,
      lastSyncedTick: [syncedHost, syncedGuest],
      pauseProbe: { tickDelta: pauseProbe.tickDelta, hpEqual: pauseProbe.hpEqual, posMaxErr: pauseProbe.posMaxErr },
      disconnect: disc,
      candidates: { host: host._lanNetStats, guest: guest._lanNetStats },
    };
    log(`perf.lanCrossRatio: ${JSON.stringify(perf.lanCrossRatio)}`);
  } finally {
    s.slot = 0;
    await host.close().catch(() => {});
  }
}

/** 靠近站樁的對手連續輕攻／重攻累積氣條，滿氣時必殺鍵發光（is-ready），按下發動必殺技。 */
async function scenarioUltimate(s) {
  log(`情境：觸控累積氣條與必殺技（slot=${s.slot}）`);
  const meIdx = s.slot;
  const foeIdx = 1 - s.slot;
  const deadline = Date.now() + 60000;
  let dir = meIdx === 0 ? 1 : -1;
  let taps = 0;
  const centers = {
    light: await s.center('.ui-touch-btn[data-touch-button="light"]'),
    heavy: await s.center('.ui-touch-btn[data-touch-button="heavy"]'),
  };
  let x = await s.snap();
  while (Date.now() < deadline && x.fighterDetail[meIdx].meter < 100) {
    const me = x.fighterDetail[meIdx];
    const foe = x.fighterDetail[foeIdx];
    const dist = Math.hypot(me.x - foe.x, me.z - foe.z);
    if (x.phase !== 'fighting') {
      await sleep(200);
    } else if (dist > 1.9) {
      const r = await pushStick(s, dir, 0, 300);
      const after = (await s.snap()).fighterDetail;
      if (Math.hypot(after[meIdx].x - after[foeIdx].x, after[meIdx].z - after[foeIdx].z) >= dist - 0.1) dir = -dir;
      void r;
    } else {
      const id = taps % 4 === 3 ? 'heavy' : 'light';
      const finger = 2 + (taps++ % 6);
      await s.touchStart(finger, centers[id].x, centers[id].y);
      await sleep(50);
      await s.touchEnd(finger);
      await sleep(140);
    }
    x = await s.snap();
  }
  const meter = x.fighterDetail[meIdx].meter;
  await sleep(150);
  const readyClass = await s.page.locator('.ui-touch-btn[data-touch-button="ultimate"]').evaluate((n) => n.classList.contains('is-ready'));
  check(`觸控攻擊累積 P${meIdx + 1} 氣條至 100%，必殺鍵發光（is-ready）`, meter >= 100 && readyClass, { slot: meIdx, meter, readyClass, taps });
  let fired = false;
  for (let i = 0; i < 4 && !fired && meter >= 100; i += 1) {
    await waitActionable(s);
    fired = (await pressButton(s, 'ultimate', 8, 140)).fired;
    if (!fired) await sleep(400);
  }
  check(`滿氣按觸控「必殺」鍵發動 P${meIdx + 1} 必殺技（action=ultimate）`, fired);
  await s.screenshot('10-ultimate');
}

async function runShort(browser) {
  const s = await openDevice(browser, 'short');
  try {
    await scenarioBoot(s);
    await checkNoOverflow(s, '超矮橫屏標題', ['.ui-title-actions button', '.ui-title-actions', 'h1', BANNER]);
    await scenarioInstallTitle(s);
    await runLanLobbyAndFallback(browser, s, 'unsupported');
    await s.tapButton('開始對戰');
    await s.waitScreen('mode_select');
    await checkNoOverflow(s, '超矮橫屏模式選擇', ['.ui-mode-card', '.ui-btn']);
    await s.screenshot('01b-mode');
    await scenarioCharacterSelect(s, { inspectAll: true });
    await pickAndStart(s, 'electrician', 'courier', 'substation');
    await checkOpeningFraming(s, 'substation');
    await s.waitFor((x) => x.phase === 'fighting', 'fighting', 20000);
    const snap = await s.snap();
    check('超矮橫屏對戰中觸控啟用且符合 low DPR 1.0／陰影 512', snap.touch.active && snap.touch.live && snap.render.pixelRatio <= MOBILE_LOW_BUDGET.maxPixelRatio && snap.render.shadowMapSize === MOBILE_LOW_BUDGET.shadowMapSize, snap.render);
    await checkBattleLayout(s);
    await s.screenshot('06-battle');
    const z = await s.rect('.ui-touch-overlay .ui-touch-stick-zone');
    await checkAntiZoom(s, '超矮橫屏對戰中', { x: z.left + z.width / 2, y: z.top + z.height / 2 });
    await s.releaseAll();

    const shortDirs = [[-1, 0], [0, -1], [0, 1], [1, 0]];
    let moved = 0;
    for (let i = 0; i < shortDirs.length && moved <= 0.6; i += 1) {
      await waitActionable(s);
      const [ux, uy] = shortDirs[i];
      moved = Math.max(moved, (await pushStick(s, ux, uy, 600)).dist);
    }
    check('超矮橫屏：觸控搖桿可移動 P1', moved > 0.6, `${moved.toFixed(2)} m`);

    // 暫停選單零溢位／零裁切與無 backdrop-filter
    await s.tap(s.page.locator('.hud-pause-trigger'));
    await s.waitFor((x) => x.paused, 'paused', 5000);
    await checkNoOverflow(s, '超矮橫屏暫停選單', ['.ui-pause-card', '.ui-pause-actions button']);
    await checkZeroBackdropFilter(s, '超矮橫屏暫停選單');
    await s.screenshot('07-pause');
    await checkWebglContextRecovery(s, 'substation');
    await checkRotationAndToolbarAlignment(s, { width: 780, height: 320 }, { width: 320, height: 780 }, 'substation');

    const pWh = await measureBattlePerf(s, 'short-substation', QUICK ? 4000 : 6000);
    checkStagePerf('超矮橫屏（變電所機房）', pWh);

    await s.tap(s.page.locator('.hud-pause-trigger'));
    await s.waitFor((x) => x.paused, 'paused', 5000);
    await s.tapButton('返回標題', '.ui-pause-overlay');
    await s.waitScreen('title');
    await sleep(800);
    const end = await s.snap();
    check('超矮橫屏返回標題：three.js geometries／textures 已釋放（≤ 5）', !end.touch.live && end.render.geometries <= 5 && end.render.textures <= 5, end.render);
  } finally {
    await s.releaseAll().catch(() => {});
    await s.close();
  }
}

async function runPortrait(browser) {
  const s = await openDevice(browser, 'portrait');
  try {
    await scenarioBoot(s, { expectPortraitPrompt: true });
    const prompt = '.ui-portrait-overlay:not(.is-hidden)';
    check('直向：顯示橫屏引導提示', await s.visible(prompt));
    check('直向選單：提供「仍以直向繼續」按鈕', await s.button('仍以直向繼續').isVisible());
    await checkNoOverflow(s, '直向橫屏引導', ['.ui-portrait-card']);
    await checkPortraitOverlayOnTop(s);
    await s.screenshot('01-portrait-prompt');
    await s.tapButton('仍以直向繼續');
    await sleep(200);
    check('直向：略過後引導關閉、標題可操作（不卡死）', !(await s.visible(prompt)) && (await s.button('開始對戰').isVisible()));
    await checkPortraitTitleR3(s);
    await scenarioInstallTitle(s);
    check('直向：關閉教學後橫屏引導不再跳出（略過狀態保留）', !(await s.visible(prompt)));
    await runLanLobbyAndFallback(browser, s, 'denied');
    await s.tapButton('開始對戰');
    await s.waitScreen('mode_select');
    check('直向：觸控進入模式選擇', true);
    await checkNoOverflow(s, '直向模式選擇', ['.ui-mode-card']);
    await scenarioCharacterSelect(s, { inspectAll: false });
    await s.screenshot('02-portrait-select');
    await pickAndStart(s, 'lumberjack', 'scientist', 'lumber_mill');
    const inBattle = await s.waitFor((x) => x.paused, '直向對戰自動暫停', 20000).catch(() => null);
    check('直向進入對戰：自動暫停、觸控停用', !!inBattle && !inBattle.touch.live, inBattle && { paused: inBattle.paused, touch: inBattle.touch });
    check('直向對戰：顯示不可略過的橫屏引導（無「仍以直向繼續」）', (await s.visible(`${prompt}.is-blocking`)) && !(await s.button('仍以直向繼續').isVisible()));
    check('直向對戰：觸控覆層隱藏', !(await s.visible('.ui-touch-overlay:not(.is-hidden)')));
    await checkBannerHidden(s, '直向對戰（橫屏引導）');
    await s.screenshot('03-portrait-battle-blocked');
    const tickA = (await s.snap()).tick;
    await sleep(600);
    check('直向引導期間模擬不前進', (await s.snap()).tick === tickA);

    // 轉為橫向
    await s.page.setViewportSize({ width: 844, height: 390 });
    await sleep(500);
    check('轉回橫向：橫屏引導自動消失', !(await s.visible(prompt)));
    check('轉回橫向：暫停選單可見可操作', await s.visible('.ui-pause-overlay:not(.is-hidden)'));
    await s.tapButton('繼續對戰', '.ui-pause-overlay');
    const resumed = await s.waitFor((x) => !x.paused && x.touch.live && x.phase === 'fighting', 'resume landscape', 15000).catch(() => null);
    check('轉回橫向後恢復對戰且觸控接受輸入', !!resumed);
    await checkBattleLayout(s);
    await s.screenshot('04-rotated-landscape');
    let moved = 0;
    for (let i = 0; i < 3 && moved <= 0.6; i += 1) {
      await waitActionable(s);
      moved = Math.max(moved, (await pushStick(s, 1, 0, 800)).dist);
    }
    check('轉回橫向後搖桿可移動 P1', moved > 0.6, `${moved.toFixed(2)} m`);

    // 對戰中按住按鍵轉直向：自動暫停並清空
    await waitActionable(s);
    const zone = await s.rect('.ui-touch-stick-zone');
    await s.touchStart(STICK_ID, zone.left + zone.width / 2, zone.top + zone.height / 2);
    await s.touchMove(STICK_ID, zone.left + zone.width / 2 + 50, zone.top + zone.height / 2);
    const g = await s.center('.ui-touch-btn[data-touch-button="guard"]');
    await s.touchStart(2, g.x, g.y);
    await sleep(100);
    const pre = await s.snap();
    await s.page.setViewportSize({ width: 390, height: 844 });
    const rotated = await s.waitFor((x) => x.paused, 'portrait auto pause', 3000).catch(() => null);
    check('對戰中轉直向：自動暫停、清空仍按住的搖桿與按鍵', pre.touch.held.includes('guard') && !!rotated && rotated.touch.held.length === 0 && !rotated.touch.stick.active && !rotated.touch.live, { before: pre.touch.held, after: rotated?.touch });
    check('對戰中轉直向：顯示橫屏引導', await s.visible(`${prompt}.is-blocking`));
    await s.touchCancel();
    await s.page.setViewportSize({ width: 844, height: 390 });
    await sleep(400);
    await s.tapButton('繼續對戰', '.ui-pause-overlay');
    const back = await s.waitFor((x) => !x.paused && x.touch.live, 'resume', 5000).catch(() => null);
    check('再轉回橫向並繼續：無殘留按鍵', !!back && back.touch.held.length === 0 && !back.touch.stick.active, back?.touch);
  } finally {
    await s.releaseAll().catch(() => {});
    await s.close();
  }
}

async function runTablet(browser, id) {
  const s = await openDevice(browser, id);
  try {
    await scenarioBoot(s);
    await scenarioInstallTitle(s, { autoAdvance: id === 'tablet-android' });
    await runLanLobbyAndFallback(browser, s, id === 'tablet' ? 'no_camera' : 'error');
    await s.tapButton('開始對戰');
    await s.waitScreen('mode_select');
    await checkNoOverflow(s, '平板模式選擇', ['.ui-mode-card']);
    await scenarioCharacterSelect(s, { inspectAll: id === 'tablet' });
    if (id === 'tablet') await pickAndStart(s, 'scientist', 'boxer', 'chemistry_lab');
    else await pickAndStart(s, 'barista', 'lumberjack', 'coffee_roastery');
    await s.waitFor((x) => x.phase === 'fighting', 'fighting', 20000);
    const snap = await s.snap();
    check('平板對戰：觸控啟用', snap.touch.active && snap.touch.live, snap.touch);
    await checkBattleLayout(s);
    await s.screenshot('06-battle');
    let moved = 0;
    for (let i = 0; i < 3 && moved <= 0.6; i += 1) {
      await waitActionable(s);
      moved = Math.max(moved, (await pushStick(s, 0, -1, 800)).dist);
    }
    check('平板：搖桿可移動 P1', moved > 0.6, `${moved.toFixed(2)} m`);
    let fired = false;
    for (let i = 0; i < 5 && !fired; i += 1) {
      await waitActionable(s);
      fired = (await pressButton(s, 'light', 2 + i)).fired;
      await sleep(300);
    }
    check('平板：輕攻鍵觸發輕攻擊', fired);
    const p = await measureBattlePerf(s, `${id}-battle`, QUICK ? 4000 : 8000);
    check('平板對戰幀率 ≥ 30 FPS', p.avgFps >= 30, `${p.avgFps} FPS`);
    await s.tap(s.page.locator('.hud-pause-trigger'));
    const paused = await s.waitFor((x) => x.paused, 'paused', 3000).catch(() => null);
    check('平板：觸控暫停與暫停選單', !!paused && (await s.visible('.ui-pause-overlay:not(.is-hidden)')));
    await checkNoOverflow(s, '平板暫停選單', ['.ui-pause-card']);
    await s.tapButton('返回標題', '.ui-pause-overlay');
    await s.waitScreen('title');
  } finally {
    await s.releaseAll().catch(() => {});
    await s.close();
  }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

const ROOM_MOBILE_IDS = ['landscape', 'short', 'portrait', 'tablet', 'tablet-android'];
const ROOM_MOBILE_OPTIONS = {
  engine: ENGINE, applyCsp: APPLY_CSP, emulateProxy: EMULATE_PROXY,
  proxyMaxInflight: PROXY_MAX_INFLIGHT, latencyMs: PROXY_ASSET_LATENCY_MS,
};

async function finalizeMobileRoomPeer(peer) {
  const lan = await finalizePeer(peer, check);
  recordLanGuards(peer.label, lan);
}

function roomMobileDevice(id) {
  const { label, viewport, deviceScaleFactor, userAgent, safeArea } = DEVICES[id];
  return { label: `房間 ${label}`, viewport, dpr: deviceScaleFactor, userAgent, safeArea, isMobile: true, hasTouch: true };
}

async function auditMobileRoomLobby(host, guests, report) {
  const members = [host, ...guests];
  const pairing = await roomAssemble(host, guests, check, {
    label: `T1 ${host.label}`, onUncovered: (entry) => recordUncovered('room.N2', entry.reason, entry),
    async onOffer() {
      await auditRoomLayout(host, check, `${host.label} 配對面板`,
        ['[data-lan-pairing-seat]', '[data-lan-qr]', '[data-lan-code-input]'], { scrollable: true });
      await auditMobileBackdrop(host, check, `${host.label} 配對面板`);
    },
  });
  await checkCtaReachable(host, 'T1 滿席大廳', '開始選角 →');
  const rows = await host.page.locator('[data-lan-seat]').evaluateAll((nodes) => {
    const scrolls = [];
    for (let parent = nodes[0]?.parentElement; parent; parent = parent.parentElement) {
      if (parent.scrollHeight > parent.clientHeight) scrolls.push([parent, parent.scrollTop]);
    }
    const rows = nodes.map((node) => {
      node.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' });
      const rect = node.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return { seat: Number(node.dataset.lanSeat), inView: rect.top >= -1 && rect.bottom <= innerHeight + 1,
        hit: node.contains(hit) };
    });
    for (const [element, top] of scrolls) element.scrollTop = top;
    return rows;
  });
  check('T1 大廳名冊 8 席均可見或可縱向捲動到達', rows.length === 8 && rows.every((row) => row.inView && row.hit), rows);
  await auditRoomLayout(host, check, 'T1 滿席名冊與操作列',
    ['[data-lan-seat]', '[data-lan-format]', '[data-lan-counts]', '[data-lan-lineup-issue]', '[data-lan-action="start-select"]'],
    { scrollable: true });
  await auditMobileBackdrop(host, check, `${host.label} 8 席大廳`);
  for (const guest of guests) await roomSetRole(guest, 'spectator');
  const blocked = await host.waitFor((s) => s.lan.room.lineupIssue === 'too_few_fighters', 'T1 身分切換後開戰阻擋', 1000);
  const issue = await host.page.locator('[data-lan-lineup-issue]').isVisible();
  check('T1 改為一人參戰時名冊提示清楚並停用開戰', issue && !blocked.lan.room.canStart &&
    await host.page.locator('[data-lan-action="start-select"]').isDisabled());
  report.lobbies[host.label] = pairing;
  await disbandRoom(host, members, check);
  await Promise.all(members.map(finalizeMobileRoomPeer));
}

async function auditRoomTouchStick(peer, host) {
  const rect = await peer.page.locator('.ui-touch-stick-zone').boundingBox();
  if (!rect) throw new Error('T2 參戰搖桿未顯示');
  const { x, y, width, height } = rect;
  const center = { x: x + width / 2, y: y + height / 2 };
  const pointer = { ...center, id: 1 };
  const moved = { ...pointer, x: center.x + 45 };
  const from = (await host.snap()).fighterDetail[1];
  const dispatch = async (type, point) => {
    if (peer.cdp) {
      await peer.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
    } else {
      await peer.page.evaluate(({ type, point }) => {
        const node = document.querySelector('.ui-touch-stick-zone');
        const event = { touchStart: 'pointerdown', touchMove: 'pointermove', touchEnd: 'pointerup' }[type];
        node.dispatchEvent(new PointerEvent(event, {
          pointerId: 1, pointerType: 'touch', bubbles: true, cancelable: true,
          clientX: point?.x, clientY: point?.y, buttons: type === 'touchEnd' ? 0 : 1,
        }));
      }, { type, point });
    }
  };
  await dispatch('touchStart', pointer);
  try {
    await dispatch('touchMove', moved);
    const state = await host.waitFor((s) => Math.hypot(s.fighterDetail[1].x - from.x, s.fighterDetail[1].z - from.z) > 0.05,
      'T2 房主看到行動席 1 觸控位移', 1500, 16);
    check('T2 844×390 真實觸控拖曳驅動房主的席 1 位移',
      state.fighterDetail[1].action === 'move', state.fighterDetail[1].action);
  } finally {
    await dispatch('touchEnd');
  }
}

async function runMobileRoomBattle(browser, report) {
  const measurement = {};
  try {
    // Both devices stay connected across the role swap, each on its own GPU process.
    for (const id of ['landscape', 'tablet-android']) {
      measurement[id] = await launchBrowser();
    }
    report.measurement = {
      isolated: true, rawIp: LAN_RAW_IP,
      renderers: Object.fromEntries(Object.entries(measurement).map(([id, value]) => [id, value.renderer])),
    };
    await scenarioMobileRoomBattle(browser, report, measurement);
  } finally {
    await Promise.all(Object.values(measurement).map(({ browser: device }) => device.close()));
  }
}

async function scenarioMobileRoomBattle(browser, report, measurement) {
  const ids = ['landscape', 'short', 'tablet', 'tablet-android', 'portrait'];
  const peers = await openRoomPeers(browser, `${ORIGIN}/`, [
    {}, ...ids.map((id) => ({ ...roomMobileDevice(id), browser: measurement[id]?.browser })),
    { light: true }, { light: true },
  ], ROOM_MOBILE_OPTIONS);
  const [host, landscape, short, tablet, android, portrait] = peers;
  check('B3 兩個量測視口各佔一個瀏覽器，其他成員共用陪測瀏覽器',
    landscape.ctx.browser() === measurement.landscape.browser && android.ctx.browser() === measurement['tablet-android'].browser &&
    new Set([browser, landscape.ctx.browser(), android.ctx.browser()]).size === 3 &&
    [landscape, android].every((peer) => peer.ctx.browser().contexts().flatMap((ctx) => ctx.pages()).length === 1) &&
    [host, short, tablet, portrait, ...peers.slice(6)].every((peer) => peer.ctx.browser() === browser));
  const fighters1 = [0, 1, 2, 3, 6, 7];
  const fighters2 = [0, 4, 6, 7];
  const stageId = 'coffee_roastery';
  // 採同場地及相同職業組合，比較同一頁的 2P 與多人 GPU 資源。
  const picks = ['chef', 'firefighter', 'barista', 'boxer', 'firefighter', 'chef', 'mechanic', 'chef'];
  const budget = { avgFps: 30, p95Ms: FRAME_P95_BUDGET_MS, calls: 80, triangles: 250000 };
  const onUncovered = (entry) => recordUncovered('room.N2', entry.reason, entry);
  const botsFor = (seats) => new Map(seats.map((seat) =>
    [peers[seat], createLanKeyboardBot(peers[seat], undefined, 30 + seat, { aggressive: true })]));
  try {
    report.baseline = {};
    for (const actor of [landscape, android]) {
      await lanConnect(host, actor, { check, label: `B1 ${actor.label}`, testWrongRole: false, onUncovered });
      await lanSelect(host, actor, check, { hostFighter: picks[0], guestFighter: picks[1], stageId });
      const bots = new Map([host, actor].map((peer, index) =>
        [peer, createLanKeyboardBot(peer, index, 51 + index, { aggressive: true })]));
      const baseline = await roomFight(host, [host, actor], check, {
        durationMs: 6400, bots, checkSync: false, measure: { peer: actor, label: `B1 ${actor.label}`, baseline: true },
      });
      report.baseline[actor.label] = baseline.render;
      await auditLanDisconnect(host, actor, check, { label: `B1 回房間 ${actor.label}` });
    }
    report.pairing = await roomAssemble(host, peers.slice(1), check, { label: 'T2', onUncovered });
    await roomLineup(host, peers, check, { fighters: fighters1 });
    await roomSelect(host, peers, check, { picks, stageId, label: 'T2 第 1 局' });
    for (const peer of [landscape, short, tablet, android]) await auditCrowdHud(peer, check);
    await auditTargetSwitch(landscape, host, check, { via: 'touch' });
    await auditRoomTouchStick(landscape, host);
    const menuStart = (await host.snap()).tick;
    await short.tap('.hud-pause-trigger');
    await short.page.locator('.ui-pause-overlay:not(.is-hidden)').waitFor({ state: 'visible' });
    await auditMobileBackdrop(short, check, 'T2 行動暫停選單');
    check('T2 行動加入方暫停不暫停房主', (await host.snap()).tick > menuStart && !(await host.snap()).paused);
    await short.tap(short.page.getByRole('button', { name: '繼續對戰', exact: true }));
    await auditSpectatorBar(android, check);
    const portraitGate = portrait.page.locator('.ui-portrait-overlay:not(.is-hidden)');
    if (await portraitGate.isVisible()) {
      await checkBlockingRoomPortrait(portrait);
      const before = (await host.snap()).tick;
      await host.waitFor((s) => s.tick > before + 15, '直向引導不阻塞房間', 2000);
      check('T2 直向引導期間房主持續模擬', !(await host.snap()).paused);
    }
    await portrait.page.setViewportSize({ width: 844, height: 390 });
    await portraitGate.waitFor({ state: 'hidden', timeout: 5000 });
    await auditCrowdHud(portrait, check);
    await auditSpectatorBar(portrait, check);
    await portrait.page.setViewportSize(DEVICES.portrait.viewport);
    report.crowd = await roomFight(host, peers, check, {
      durationMs: 6400, bots: botsFor(fighters1), label: 'T2 第 1 局',
      measure: { peer: landscape, label: 'B3 844×390 六人', baseline2p: report.baseline[landscape.label], budget },
    });
    const complete = await roomFight(host, peers, check, {
      durationMs: 135000, bots: botsFor(fighters1), checkSync: false, label: 'T2 第 1 局完整對戰',
    });
    report.firstMatch = complete;
    if (complete.lostPeers.length) {
      check('T2 賽後輪替需要全體成員持續連線', false, complete.lostPeers);
      return;
    }
    report.standings = await auditStandings(peers, check, { label: 'T2 六人結算' });
    for (const peer of [landscape, short, tablet, android, portrait]) {
      await auditRoomLayout(peer, check, `${peer.label} 結算與賽後輪替`,
        ['[data-lan-standing]', '[data-lan-action="role-fighter"]', '[data-lan-action="role-spectator"]'], { scrollable: true });
      await auditMobileBackdrop(peer, check, `${peer.label} 結算`);
    }
    await roomRotate(host, peers, check, {
      roles: { 1: 'spectator', 2: 'spectator', 3: 'spectator', 4: 'fighter' }, decision: 'reselect_fighters',
    });
    await roomSelect(host, peers, check, { picks, stageId, label: 'T2 第 2 局' });
    for (const peer of [landscape, short, tablet, android]) await auditCrowdHud(peer, check);
    await auditSpectatorBar(landscape, check);
    report.squad = await roomFight(host, peers, check, {
      durationMs: 6400, bots: botsFor(fighters2), label: 'T2 第 2 局',
      measure: { peer: android, label: 'B3 1024×768 四人', baseline2p: report.baseline[android.label], budget },
    });
    await disbandRoom(host, peers, check);
    await Promise.all(peers.map(finalizeMobileRoomPeer));
  } catch (error) {
    throw roomPageResourceError(error, peers, browser);
  } finally {
    await Promise.all(peers.map((peer) => peer.close()));
  }
}

async function runWebKitRoomSubset(browser, measurementBrowser, report) {
  const url = `${ORIGIN}/`;
  const peers = await openRoomPeers(browser, url, [
    {}, { ...roomMobileDevice('landscape'), browser: measurementBrowser }, { light: true },
  ], ROOM_MOBILE_OPTIONS);
  const [host, phone, companion] = peers;
  const onUncovered = (entry) => recordUncovered('room.N2', entry.reason, entry);
  const picks = ['chef', 'firefighter', 'boxer'];
  const stageId = 'coffee_roastery';
  try {
    check('T3 行動量測頁使用獨立瀏覽器', phone.ctx.browser() === measurementBrowser &&
      measurementBrowser.contexts().flatMap((ctx) => ctx.pages()).length === 1 &&
      [host, companion].every((peer) => peer.ctx.browser() === browser));
    report.webkitSubset = { pairing: await roomAssemble(host, [phone, companion], check, {
      label: 'T3 三頁子集', onUncovered, testPairing: false,
    }) };
    await roomSelect(host, peers, check, { picks, stageId, label: 'T3 三人參戰' });
    await auditCrowdHud(phone, check);
    const bots = new Map(peers.map((peer, index) =>
      [peer, createLanKeyboardBot(peer, index, 29 + index, { aggressive: true })]));
    report.webkitSubset.fight = await roomFight(host, peers, check, {
      durationMs: 6400, bots, label: 'T3 三頁快照',
      measure: { peer: phone, label: 'T3 三頁 WebKit 行動 low', budget: {
        avgFps: 30, p95Ms: FRAME_P95_BUDGET_MS, calls: 80, triangles: 250000,
      } },
    });
    await roomDisconnect(host, companion, check);
    await roomDisconnect(host, phone, check, { survivors: [host] });
    await roomRotate(host, [host], check, { decision: 'return_room' });
    await roomPairSeat(host, phone, 1, { check, label: 'T3 回補行動席', onUncovered });
    await roomPairSeat(host, companion, 2, { check, label: 'T3 回補陪測席', onUncovered });
    await roomLineup(host, peers, check, { fighters: [0, 2] });
    await roomSelect(host, peers, check, { picks, stageId, label: 'T3 兩人參戰與行動觀戰' });
    await auditSpectatorBar(phone, check);
    await auditMobileBackdrop(phone, check, 'T3 WebKit 行動觀戰');
    await disbandRoom(host, peers, check);
    await Promise.all(peers.map(finalizeMobileRoomPeer));
  } finally {
    await Promise.all(peers.map((peer) => peer.close()));
  }
}

async function runMobileRooms(browser) {
  const report = { lobbies: {}, coverage: 'pending' };
  perf.room = report;
  const url = `${ORIGIN}/`;
  if (ENGINE === 'webkit') {
    const probe = await browser.newPage();
    let rtcAvailable;
    try {
      rtcAvailable = await probe.evaluate(() => typeof RTCPeerConnection === 'function');
    } finally {
      await probe.close();
    }
    if (!rtcAvailable) {
      recordUncovered('room', 'WebKit 沒有 RTCPeerConnection，無法執行八頁或三頁房間');
      report.coverage = 'unavailable';
      return;
    }
  }
  try {
    for (const id of ROOM_MOBILE_IDS) {
      currentDevice = DEVICES[id].label;
      log(`T1 8 席大廳：${currentDevice}`);
      const [host, ...guests] = await openRoomPeers(browser, url, [
        roomMobileDevice(id), ...Array.from({ length: 7 }, () => ({ light: true })),
      ], ROOM_MOBILE_OPTIONS);
      try {
        await auditMobileRoomLobby(host, guests, report);
      } catch (error) {
        throw roomPageResourceError(error, [host, ...guests], browser);
      } finally {
        await Promise.all([host, ...guests].map((peer) => peer.close()));
      }
    }
    currentDevice = 'T2 跨裝置多人';
    await runMobileRoomBattle(browser, report);
    report.coverage = uncovered.some((entry) => entry.area.startsWith('room')) ? 'partial' : 'full';
  } catch (error) {
    if (ENGINE !== 'webkit' || !(error instanceof RoomPageResourceError)) {
      report.coverage = 'failed';
      throw error;
    }
    recordUncovered('room', `WebKit 八頁房間資源不足，從三頁子集續測：${String(error.cause).split('\n')[0]}`);
    report.coverage = 'partial';
    currentDevice = 'T3 WebKit 三頁子集';
    await browser.close().catch(() => {});
    const subsetBrowser = await webkit.launch({ headless: !HEADED });
    let measurement;
    try {
      measurement = await launchBrowser();
      await runWebKitRoomSubset(subsetBrowser, measurement.browser, report);
    } finally {
      await Promise.all([subsetBrowser.close(), measurement?.browser.close()]);
    }
  } finally {
    currentDevice = '';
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
    if (ENGINE === 'webkit') {
      const msg = String(error?.message ?? error).split('\n')[0];
      console.error(`[mobile] WebKit 不可用（未覆蓋）：${msg}`);
      writeFileSync(
        path.join(ART, 'report.json'),
        JSON.stringify({ when: new Date().toISOString(), engine: 'webkit', available: false, reason: msg }, null, 2),
      );
      process.exitCode = 2;
      return;
    }
    throw error;
  }
  const { browser, renderer, gpu } = launched;
  log(`引擎：${ENGINE}；WebGL renderer：${renderer}（${gpu ? 'GPU' : '軟體算繪'}）；預覽 CSP：${APPLY_CSP ? '套用' : '未套用'}；預覽代理併發上限：${EMULATE_PROXY ? `${PROXY_MAX_INFLIGHT}（素材延遲 ${PROXY_ASSET_LATENCY_MS} ms）` : '未模擬'}`);
  const runs = {
    landscape: () => runLandscape(browser),
    short: () => runShort(browser),
    portrait: () => runPortrait(browser),
    tablet: () => runTablet(browser, 'tablet'),
    'tablet-android': () => runTablet(browser, 'tablet-android'),
    install: () => runInstallMatrix(browser),
    room: () => runMobileRooms(browser),
  };
  const selected = ONLY.length ? ONLY : Object.keys(runs);
  const fatal = [];
  try {
    // 加入主畫面靜態與 HTTP 檢核（Node 端直接請求）：public/assets、dist 零 Worker、manifest 與全部引用圖示
    webApp = await auditWebAppFiles({ root: ROOT, origin: ORIGIN, check });
    for (const id of selected) {
      if (!runs[id]) {
        fatal.push(`未知裝置 ${id}`);
        continue;
      }
      try {
        await runs[id]();
      } catch (error) {
        const msg = String(error?.stack ?? error);
        console.error(msg);
        fatal.push(`[${DEVICES[id]?.label ?? id}] ${msg.split('\n')[0]}`);
      }
    }
  } finally {
    currentDevice = '';
    const glInvalidOps = [...issues.consoleErrors, ...issues.consoleWarnings].filter((m) => /INVALID_OPERATION/i.test(m));
    check('全程零 Console error', issues.consoleErrors.length === 0, issues.consoleErrors.slice(0, 5).join(' | '));
    const cspErrors = [...issues.consoleErrors, ...issues.consoleWarnings].filter((m) => /\[CSP\]|Content Security Policy/i.test(m));
    check(`全程零 CSP 違規（${APPLY_CSP ? '所有同源 HTML／HEAD 回應套用預覽 CSP' : '未套用 CSP'}）`, cspErrors.length === 0, cspErrors.slice(0, 5).join(' | '));
    const pagesLabels = Object.entries(DEVICES).filter(([, d]) => d.csp === false).map(([, d]) => `[${d.label}]`);
    const cspManifestFetches = issues.manifestFetches.filter((x) => !pagesLabels.some((l) => x.startsWith(l)) && !/ fetch$/.test(x));
    if (APPLY_CSP) check('預覽 CSP 情境零瀏覽器自動 manifest 請求（未插入 <head> 連結）', cspManifestFetches.length === 0, cspManifestFetches.slice(0, 5));
    check('全程零 Worker／Service Worker（Playwright worker／serviceworker 事件與建構攔截）', issues.workers.length === 0 && issues.serviceWorkers.length === 0 && !issues.consoleErrors.some((m) => /\[E2E-WORKER\]/.test(m)), { workers: issues.workers, serviceWorkers: issues.serviceWorkers });
    check('全程零 WebGL INVALID_OPERATION 錯誤或警告（D1 回歸）', glInvalidOps.length === 0, glInvalidOps.slice(0, 5).join(' | '));
    check('全程零未捕獲例外（pageerror）', issues.pageErrors.length === 0, issues.pageErrors.slice(0, 3).join(' | '));
    check('全程零 404／HTTP ≥ 400', issues.badStatus.length === 0, issues.badStatus.slice(0, 5).join(' | '));
    check('全程零失敗請求', issues.requestFailed.length === 0, issues.requestFailed.slice(0, 5).join(' | '));
    check('全程零外部網路請求（僅同源）', issues.external.length === 0, issues.external.slice(0, 5).join(' | '));
    const missingGuards = lanGuardSamples.filter((x) => !x.ok);
    const wasmViolations = lanGuardSamples.filter((x) => !x.ok || x.wasmCount !== 0);
    const iceViolations = lanGuardSamples.filter((x) => !x.ok || !x.configsOk || (x.iceServerViolations?.length ?? 0) > 0);
    const pcLeaks = lanGuardSamples.filter((x) => !x.ok || x.created !== x.closed);
    check(
      '全程零 WebAssembly 呼叫與 .wasm 請求（N4，__e2eLan 守衛不可缺失）',
      lanGuardSamples.length > 0 && wasmViolations.length === 0 && issues.wasmRequests.length === 0 && !issues.consoleErrors.some((m) => /\[E2E-WASM\]/.test(m)),
      { sessions: lanGuardSamples.length, missingGuards, wasmViolations, wasmRequests: issues.wasmRequests.slice(0, 5) },
    );
    check(
      '全程 RTCPeerConnection 皆 iceServers: [] 且零殘留（N1／N9，__e2eLan 守衛不可缺失）',
      lanGuardSamples.length > 0 &&
        iceViolations.length === 0 &&
        pcLeaks.length === 0 &&
        !issues.consoleErrors.some((m) => /\[E2E-LAN-ICE\]/.test(m)),
      { sessions: lanGuardSamples.length, missingGuards, iceViolations, pcLeaks },
    );
    check('low 畫質貼圖精簡：行動全程零 normal 貼圖載入', issues.normalTextures.length === 0, issues.normalTextures.slice(0, 5).join(' | '));
    if (EMULATE_PROXY) check(`同時進行中的請求不超過預覽代理上限（< ${PROXY_MAX_INFLIGHT}），零 429`, proxyStats.rejected429 === 0, proxyStats);
    for (const f of fatal) check('情境腳本無中斷', false, f);
    const failed = checks.filter((c) => !c.ok);
    const report = {
      when: new Date().toISOString(),
      engine: ENGINE,
      mode: QUICK ? 'quick' : 'full',
      devices: selected.flatMap((id) => (id === 'install' ? Object.keys(INSTALL_DEVICES).map((k) => ({ id: k, ...INSTALL_DEVICES[k] })) : [{ id, ...DEVICES[id] }])),
      webglRenderer: renderer,
      gpu,
      budgets: { frameP95Ms: FRAME_P95_BUDGET_MS, minAvgFps: 30, maxDrawCalls: 80, maxTriangles: 100000 },
      durationSeconds: Math.round((Date.now() - t0) / 1000),
      summary: { total: checks.length, passed: checks.length - failed.length, failed: failed.length, uncovered: uncovered.length },
      checks,
      uncovered,
      perf,
      proxyStats,
      issues: { ...issues, consoleWarnings: issues.consoleWarnings.slice(0, 50) },
      timeline,
    };
    writeFileSync(path.join(ART, 'report.json'), JSON.stringify(report, null, 2));
    console.log(`\n行動驗收結果（${ENGINE}）：${report.summary.passed}/${report.summary.total} 通過、${uncovered.length} 未覆蓋（${report.durationSeconds}s）→ ${path.relative(ROOT, path.join(ART, 'report.json'))}`);
    if (uncovered.length) console.log(`未覆蓋項目：\n${uncovered.map((u) => `  - [${u.device}] ${u.area}: ${u.reason}`).join('\n')}`);
    if (failed.length) console.log(`失敗項目：\n${failed.map((c) => `  - ${c.name} ${c.detail}`).join('\n')}`);
    await browser.close().catch(() => {});
    cleanupServer();
    process.exitCode = failed.length > 0 ? 1 : uncovered.some((entry) => entry.area.startsWith('room')) ? 2 : 0;
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
