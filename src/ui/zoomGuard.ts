/**
 * iOS Safari / Chrome WebKit 防捏合縮放守護：
 * - 攔截 WebKit 專屬手勢事件 gesturestart / gesturechange / gestureend（preventDefault）。
 * - 以 { passive: false, capture: true } 監聽 touchstart / touchmove，僅在多指（touches.length > 1）
 *   時呼叫 preventDefault()，避免雙手同時操作搖桿與戰鬥鍵觸發瀏覽器縮放或畫面偏移。
 * - 單指觸控一律放行，確保選單與彈窗的單指捲動正常運作；不碰 PointerEvent。
 */

export const ZOOM_GUARD_GESTURE_EVENTS = ['gesturestart', 'gesturechange', 'gestureend'] as const;
export const ZOOM_GUARD_TOUCH_EVENTS = ['touchstart', 'touchmove'] as const;

export interface ZoomGuardEventLike {
  readonly touches?: { readonly length: number };
  readonly cancelable?: boolean;
  preventDefault(): void;
}

export interface ZoomGuardTarget {
  addEventListener(
    type: string,
    listener: (event: ZoomGuardEventLike) => void,
    options?: boolean | AddEventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: (event: ZoomGuardEventLike) => void,
    options?: boolean | EventListenerOptions,
  ): void;
}

const ADD_OPTIONS: AddEventListenerOptions = { passive: false, capture: true };
const REMOVE_OPTIONS: EventListenerOptions = { capture: true };

/** 僅多指觸控（touches.length > 1）需要攔截；單指一律放行以維持選單捲動。 */
export function shouldPreventTouchZoom(event: ZoomGuardEventLike): boolean {
  return (event.touches?.length ?? 0) > 1;
}

function preventIfCancelable(event: ZoomGuardEventLike): void {
  if (event.cancelable !== false) {
    event.preventDefault();
  }
}

export function installZoomGuard(target: ZoomGuardTarget): () => void {
  let disposed = false;

  const onGesture = (event: ZoomGuardEventLike): void => {
    preventIfCancelable(event);
  };

  const onTouch = (event: ZoomGuardEventLike): void => {
    if (shouldPreventTouchZoom(event)) {
      preventIfCancelable(event);
    }
  };

  for (const type of ZOOM_GUARD_GESTURE_EVENTS) {
    target.addEventListener(type, onGesture, ADD_OPTIONS);
  }
  for (const type of ZOOM_GUARD_TOUCH_EVENTS) {
    target.addEventListener(type, onTouch, ADD_OPTIONS);
  }

  return () => {
    if (disposed) return;
    disposed = true;
    for (const type of ZOOM_GUARD_GESTURE_EVENTS) {
      target.removeEventListener(type, onGesture, REMOVE_OPTIONS);
    }
    for (const type of ZOOM_GUARD_TOUCH_EVENTS) {
      target.removeEventListener(type, onTouch, REMOVE_OPTIONS);
    }
  };
}
