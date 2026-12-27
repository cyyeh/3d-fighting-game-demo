/**
 * WebGL context 遺失／恢復防護。
 *
 * 行動瀏覽器在切到背景、記憶體吃緊或 GPU 重置時會丟掉 context。webglcontextlost 必須
 * preventDefault()，瀏覽器之後才會送 webglcontextrestored；否則畫布永久空白。
 * 只依賴 addEventListener / removeEventListener，可在 Node 測試以假物件驅動。
 */

export interface ContextEventTarget {
  addEventListener(type: string, listener: (event: Event) => void, options?: boolean): void;
  removeEventListener(type: string, listener: (event: Event) => void, options?: boolean): void;
}

export interface ContextGuardHandlers {
  onLost?(): void;
  onRestored?(): void;
}

export interface ContextGuard {
  /** context 遺失中。 */
  readonly lost: boolean;
  /** 移除監聽；之後事件不再觸發回呼。可重複呼叫。 */
  dispose(): void;
}

export const CONTEXT_LOST_EVENT = 'webglcontextlost';
export const CONTEXT_RESTORED_EVENT = 'webglcontextrestored';

export function createContextGuard(target: ContextEventTarget, handlers: ContextGuardHandlers = {}): ContextGuard {
  let lost = false;
  let disposed = false;

  const handleLost = (event: Event): void => {
    // 沒有 preventDefault 就不會有 restored 事件。
    event?.preventDefault?.();
    if (lost) return;
    lost = true;
    handlers.onLost?.();
  };

  const handleRestored = (): void => {
    if (!lost) return;
    lost = false;
    handlers.onRestored?.();
  };

  target.addEventListener(CONTEXT_LOST_EVENT, handleLost, false);
  target.addEventListener(CONTEXT_RESTORED_EVENT, handleRestored, false);

  return {
    get lost() {
      return lost;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      target.removeEventListener(CONTEXT_LOST_EVENT, handleLost, false);
      target.removeEventListener(CONTEXT_RESTORED_EVENT, handleRestored, false);
    },
  };
}
