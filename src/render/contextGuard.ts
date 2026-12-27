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

/**
 * WebGL 2 建立／刪除成對函式表。
 * three.js 在 webglcontextrestored 時重建內部管理物件但不會移除舊物件上的 dispose 監聽器，
 * 之後對遺失前建立的資源呼叫 dispose() 會以舊世代 GL handle 呼叫 delete*，引發
 * `WebGL: INVALID_OPERATION: delete/deleteVertexArray: object does not belong to this context`
 * （WebKit 視為 Console error、Chromium 視為 warning）。
 */
export const GL_HANDLE_PAIRS = [
  ['createBuffer', 'deleteBuffer'],
  ['createTexture', 'deleteTexture'],
  ['createFramebuffer', 'deleteFramebuffer'],
  ['createRenderbuffer', 'deleteRenderbuffer'],
  ['createProgram', 'deleteProgram'],
  ['createShader', 'deleteShader'],
  ['createVertexArray', 'deleteVertexArray'],
  ['createQuery', 'deleteQuery'],
  ['createSampler', 'deleteSampler'],
  ['createTransformFeedback', 'deleteTransformFeedback'],
  ['fenceSync', 'deleteSync'],
] as const;

export interface GlContextLike {
  isContextLost?(): boolean;
  [method: string]: unknown;
}

export interface GlHandleGuard {
  /** 目前世代（初始 0；每次 context 遺失遞增）。 */
  readonly generation: number;
  /** 標記目前世代的 GL 物件全數失效（於 webglcontextlost 呼叫）。 */
  invalidate(): void;
  /** 還原被包裝的 GL 方法（於 renderer.dispose() 之後呼叫）。可重複呼叫。 */
  dispose(): void;
}

function isObjectHandle(value: unknown): value is object {
  return value !== null && (typeof value === 'object' || typeof value === 'function');
}

function defineGlMethod(target: GlContextLike, key: string, value: unknown): (() => void) | null {
  const hasOwn = Object.prototype.hasOwnProperty.call(target, key);
  const previous = hasOwn ? Object.getOwnPropertyDescriptor(target, key) : undefined;
  try {
    Object.defineProperty(target, key, {
      value,
      writable: true,
      configurable: true,
    });
  } catch {
    return null;
  }
  return () => {
    try {
      if (hasOwn && previous) Object.defineProperty(target, key, previous);
      else delete target[key];
    } catch {
      // 忽略受限環境的還原失敗
    }
  };
}

/**
 * 為單一 WebGL context 實例安裝世代守門：
 * - generation === 0（尚未遺失過）：原樣透傳（零額外查詢，亦兼容既有 GL 物件建立早於安裝的情況）。
 * - invalidate()（webglcontextlost）後進入新世代：只放行新世代建立且尚未刪除的 handle，
 *   對遺失前建立或已刪除的 handle 呼叫 delete* 直接跳過，避免 INVALID_OPERATION。
 */
export function installGlHandleGuard(gl: GlContextLike | null | undefined): GlHandleGuard {
  let generation = 0;
  let current = new WeakSet<object>();
  let disposed = false;
  const restorers: Array<() => void> = [];

  if (gl) {
    for (const [createName, deleteName] of GL_HANDLE_PAIRS) {
      const origCreate = gl[createName];
      const origDelete = gl[deleteName];
      if (typeof origCreate !== 'function' || typeof origDelete !== 'function') continue;

      const wrappedCreate = function (this: unknown, ...args: unknown[]): unknown {
        const handle = (origCreate as (...params: unknown[]) => unknown).apply(this, args);
        if (generation > 0 && isObjectHandle(handle) && gl.isContextLost?.() !== true) {
          current.add(handle);
        }
        return handle;
      };

      const wrappedDelete = function (this: unknown, handle: unknown, ...rest: unknown[]): unknown {
        if (handle === null || handle === undefined) {
          return (origDelete as (...params: unknown[]) => unknown).call(this, handle, ...rest);
        }
        if (generation > 0) {
          if (!isObjectHandle(handle)) {
            return (origDelete as (...params: unknown[]) => unknown).call(this, handle, ...rest);
          }
          if (!current.has(handle)) return undefined;
          current.delete(handle);
        }
        return (origDelete as (...params: unknown[]) => unknown).call(this, handle, ...rest);
      };

      const restoreCreate = defineGlMethod(gl, createName, wrappedCreate);
      if (!restoreCreate) continue;
      const restoreDelete = defineGlMethod(gl, deleteName, wrappedDelete);
      if (!restoreDelete) {
        restoreCreate();
        continue;
      }
      restorers.push(restoreCreate, restoreDelete);
    }
  }

  return {
    get generation() {
      return generation;
    },
    invalidate() {
      if (disposed) return;
      generation += 1;
      current = new WeakSet<object>();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const restore of restorers) restore();
      restorers.length = 0;
      current = new WeakSet<object>();
    },
  };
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
