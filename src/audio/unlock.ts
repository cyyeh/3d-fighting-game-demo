/**
 * Web Audio 解鎖（行動瀏覽器、iOS Safari）。
 *
 * - 自動播放政策：AudioContext 一開始是 'suspended'，必須在使用者手勢的事件處理中 resume()。
 * - iOS Safari 另有 'interrupted'：來電、鎖屏、切到其他 App 或分頁後出現，同樣要 resume()，
 *   而且回到前景時不一定會自己恢復。
 * - 舊版 iOS 只呼叫 resume() 不夠，還要在同一個手勢內啟動一個來源節點；這裡播 1 個取樣的靜音緩衝區。
 *
 * 全程吞掉例外與 promise rejection：解鎖失敗只代表下一次手勢再試，不能中斷遊戲。
 * 只依賴下方最小介面，可在 Node 測試以假 context 驅動。
 */

/** 註冊解鎖的使用者手勢事件（capture + passive）。touchend / pointerup 是觸控裝置上真正算使用者啟動的事件。 */
export const AUDIO_UNLOCK_EVENTS = ['touchstart', 'touchend', 'pointerdown', 'pointerup', 'keydown'] as const;

export interface UnlockSourceNode {
  buffer: unknown;
  onended?: unknown;
  connect(destination: unknown): unknown;
  disconnect?(): void;
  start(when?: number): void;
}

export interface UnlockableAudioContext {
  readonly state: string;
  readonly sampleRate: number;
  readonly destination: unknown;
  resume(): Promise<void> | void;
  createBuffer(channels: number, length: number, sampleRate: number): unknown;
  createBufferSource(): UnlockSourceNode;
}

export interface AudioUnlocker {
  /** 使用者手勢或回到前景時呼叫；可重複呼叫，不丟錯。 */
  unlock(): void;
  /** 已成功啟動過靜音緩衝區，且之後沒有再被暫停／中斷。 */
  readonly warmed: boolean;
}

/** AudioContext.state 是否需要 resume()（'suspended' 或 iOS 的 'interrupted'）。 */
export function needsResume(state: string): boolean {
  return state === 'suspended' || state === 'interrupted';
}

export function createAudioUnlocker(context: UnlockableAudioContext): AudioUnlocker {
  let warmed = false;
  let silentBuffer: unknown = null;

  const playSilence = (): boolean => {
    try {
      silentBuffer ??= context.createBuffer(1, 1, context.sampleRate > 0 ? context.sampleRate : 22050);
      const source = context.createBufferSource();
      source.buffer = silentBuffer;
      source.connect(context.destination);
      source.onended = () => {
        try {
          source.disconnect?.();
        } catch {
          // 已斷開時忽略。
        }
      };
      source.start(0);
      return true;
    } catch {
      return false;
    }
  };

  return {
    unlock() {
      let state: string;
      try {
        state = context.state;
      } catch {
        return;
      }
      if (state === 'closed') return;
      const resuming = needsResume(state);
      if (resuming) {
        // 被暫停或中斷過：恢復後要重新暖機。
        warmed = false;
        try {
          const pending = context.resume();
          if (pending && typeof pending.then === 'function') pending.then(undefined, () => undefined);
        } catch {
          // 不在手勢內或裝置拒絕：下一次手勢再試。
        }
      }
      if (resuming || !warmed) warmed = playSilence();
    },
    get warmed() {
      return warmed;
    },
  };
}
