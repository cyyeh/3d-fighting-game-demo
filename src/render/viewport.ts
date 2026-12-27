/**
 * 可視範圍（visualViewport）同步：純函式 + 可注入環境的監聽器。
 *
 * iOS Safari／Chrome 的網址列伸縮與旋轉只改 visualViewport，不一定觸發容器 ResizeObserver；
 * 這裡把 innerWidth/innerHeight 與 visualViewport 合成單一 ViewportBox，供 app.ts 寫入外殼 CSS 變數，
 * 再依序通知 GameRenderer.syncViewport() 與 GameUi.syncViewport()。不 import DOM 型別以外的執行期實作，
 * 可直接在 Node 以假環境測試。
 */

import type { ViewportBox } from '../game/contracts';

export interface ViewportSample {
  innerWidth: number;
  innerHeight: number;
  visual: { width: number; height: number; offsetLeft: number; offsetTop: number; scale: number } | null;
}

/** visualViewport.scale 超過此值視為縮放失守（防縮放沒擋住）。 */
export const VIEWPORT_ZOOM_EPSILON = 1.01;

/** 旋轉後的重取樣時間點（毫秒）：iOS 旋轉動畫與網址列回穩約需 300–600ms。最後一拍強制通知。 */
export const ORIENTATION_SETTLE_MS: readonly number[] = Object.freeze([0, 120, 300, 600]);

function positive(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * 規則：
 * - 無 visualViewport：layout 尺寸、位移 0、scale 1。
 * - zoomed（scale > 1.01）：寬高取 layout（innerWidth/innerHeight）、位移 0，避免縮放時斷點來回跳。
 * - 其餘：寬高取 visualViewport（iOS 網址列伸縮），位移取 offsetLeft/Top。
 */
export function resolveViewportBox(sample: ViewportSample): ViewportBox {
  const layoutWidth = positive(sample.innerWidth, 1);
  const layoutHeight = positive(sample.innerHeight, 1);
  const visual = sample.visual;
  const scale = visual ? positive(visual.scale, 1) : 1;
  const zoomed = scale > VIEWPORT_ZOOM_EPSILON;
  let width = layoutWidth;
  let height = layoutHeight;
  let offsetLeft = 0;
  let offsetTop = 0;
  if (visual && !zoomed) {
    width = positive(visual.width, layoutWidth);
    height = positive(visual.height, layoutHeight);
    offsetLeft = Math.max(0, finiteOr(visual.offsetLeft, 0));
    offsetTop = Math.max(0, finiteOr(visual.offsetTop, 0));
  }
  return {
    width,
    height,
    offsetLeft,
    offsetTop,
    scale,
    zoomed,
    landscape: width > height,
  };
}

/** 尺寸與位移差在 epsilonPx 內、scale 差 < 0.001、旗標相同才算相等。 */
export function viewportBoxesEqual(a: ViewportBox | null, b: ViewportBox | null, epsilonPx = 0.5): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    Math.abs(a.width - b.width) <= epsilonPx &&
    Math.abs(a.height - b.height) <= epsilonPx &&
    Math.abs(a.offsetLeft - b.offsetLeft) <= epsilonPx &&
    Math.abs(a.offsetTop - b.offsetTop) <= epsilonPx &&
    Math.abs(a.scale - b.scale) < 0.001 &&
    a.zoomed === b.zoomed &&
    a.landscape === b.landscape
  );
}

export type ViewportCssVarName = '--app-vv-width' | '--app-vv-height' | '--app-vv-left' | '--app-vv-top';

function px(value: number): string {
  return `${Math.round(value * 100) / 100}px`;
}

/** 寫到 document.documentElement.style 的外殼 CSS 變數（四捨五入到 0.01px）。 */
export function viewportCssVars(box: ViewportBox): Readonly<Record<ViewportCssVarName, string>> {
  return {
    '--app-vv-width': px(box.width),
    '--app-vv-height': px(box.height),
    '--app-vv-left': px(box.offsetLeft),
    '--app-vv-top': px(box.offsetTop),
  };
}

type Listener = () => void;

interface EventTargetLike {
  addEventListener(type: string, listener: Listener, options?: boolean | AddEventListenerOptions): void;
  removeEventListener(type: string, listener: Listener, options?: boolean | EventListenerOptions): void;
}

export interface VisualViewportLike extends EventTargetLike {
  readonly width: number;
  readonly height: number;
  readonly offsetLeft: number;
  readonly offsetTop: number;
  readonly scale: number;
}

/** window 的最小子集（測試注入假物件）。 */
export interface ViewportWatcherEnv extends EventTargetLike {
  readonly innerWidth: number;
  readonly innerHeight: number;
  readonly visualViewport?: VisualViewportLike | null;
  setTimeout(handler: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
  requestAnimationFrame?(callback: (time: number) => void): unknown;
  cancelAnimationFrame?(handle: unknown): void;
}

export interface ViewportWatcher {
  /** 最近一次取樣（建立時即取樣一次）。 */
  readonly box: ViewportBox;
  /** 立即取樣；有變才通知。 */
  refresh(): void;
  /** 移除所有監聽、取消所有排程；之後 refresh() no-op。 */
  dispose(): void;
}

export function sampleViewport(env: Pick<ViewportWatcherEnv, 'innerWidth' | 'innerHeight' | 'visualViewport'>): ViewportSample {
  const visual = env.visualViewport ?? null;
  return {
    innerWidth: env.innerWidth,
    innerHeight: env.innerHeight,
    visual: visual
      ? {
          width: visual.width,
          height: visual.height,
          offsetLeft: visual.offsetLeft,
          offsetTop: visual.offsetTop,
          scale: visual.scale,
        }
      : null,
  };
}

/**
 * 監聽 window resize／orientationchange 與 visualViewport resize／scroll：
 * - 同一 rAF 內的多次事件合併成一次取樣（無 rAF 時以 setTimeout 0 代替）。
 * - orientationchange 依 ORIENTATION_SETTLE_MS 重取樣；最後一拍即使沒變也強制通知一次（供 app 做 scrollTo 回正）。
 * - 只在 box 改變時呼叫 onChange；建立時不呼叫（呼叫端以 watcher.box 自行初始化）。
 */
export function createViewportWatcher(
  env: ViewportWatcherEnv,
  onChange: (box: ViewportBox) => void,
): ViewportWatcher {
  let box = resolveViewportBox(sampleViewport(env));
  let disposed = false;
  let frameHandle: unknown = null;
  let frameIsTimeout = false;
  const settleHandles = new Set<unknown>();

  const sample = (force: boolean): void => {
    if (disposed) return;
    const next = resolveViewportBox(sampleViewport(env));
    if (!force && viewportBoxesEqual(box, next)) return;
    box = next;
    onChange(box);
  };

  const cancelFrame = (): void => {
    if (frameHandle === null) return;
    if (frameIsTimeout) env.clearTimeout(frameHandle);
    else env.cancelAnimationFrame?.(frameHandle);
    frameHandle = null;
  };

  const schedule = (): void => {
    if (disposed || frameHandle !== null) return;
    const run = (): void => {
      frameHandle = null;
      sample(false);
    };
    if (env.requestAnimationFrame && env.cancelAnimationFrame) {
      frameIsTimeout = false;
      frameHandle = env.requestAnimationFrame(run);
    } else {
      frameIsTimeout = true;
      frameHandle = env.setTimeout(run, 0);
    }
  };

  const clearSettle = (): void => {
    for (const handle of settleHandles) env.clearTimeout(handle);
    settleHandles.clear();
  };

  const onOrientation = (): void => {
    if (disposed) return;
    clearSettle();
    const last = ORIENTATION_SETTLE_MS.length - 1;
    ORIENTATION_SETTLE_MS.forEach((ms, index) => {
      const handle = env.setTimeout(() => {
        settleHandles.delete(handle);
        sample(index === last);
      }, ms);
      settleHandles.add(handle);
    });
  };

  const visual = env.visualViewport ?? null;
  env.addEventListener('resize', schedule);
  env.addEventListener('orientationchange', onOrientation);
  visual?.addEventListener('resize', schedule);
  visual?.addEventListener('scroll', schedule);

  return {
    get box() {
      return box;
    },
    refresh() {
      if (disposed) return;
      cancelFrame();
      sample(false);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelFrame();
      clearSettle();
      env.removeEventListener('resize', schedule);
      env.removeEventListener('orientationchange', onOrientation);
      visual?.removeEventListener('resize', schedule);
      visual?.removeEventListener('scroll', schedule);
    },
  };
}
