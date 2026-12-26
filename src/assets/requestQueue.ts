/**
 * 全域素材請求佇列：限制同時進行的網路請求數，失敗時退避重試。
 *
 * 網頁預覽代理對同一預覽同時進行中的請求數設有上限（超過 12 個直接回 429），
 * 而進入對戰時場地與角色會同時發出約 30 個貼圖／GLB 請求（HTTP/2 下瀏覽器不會自行限流），
 * 因此所有走網路的素材載入（角色 GLB、角色貼圖、場地貼圖）都必須經過這個佇列。
 * GLB 內嵌貼圖走 blob: 網址、不經網路，不需要排隊。
 */

import { ImageLoader, type LoadingManager } from 'three';

/** 同時進行的素材請求上限（低於預覽代理的 12，並與 HTTP/1.1 每主機 6 條連線一致）。 */
export const MAX_CONCURRENT_ASSET_REQUESTS = 6;
/** 每個請求最多嘗試次數（含第一次）。 */
export const ASSET_REQUEST_ATTEMPTS = 4;
/** 第 n 次重試前等待 base × 2^(n-1) 毫秒。 */
export const ASSET_RETRY_BASE_DELAY_MS = 250;

export interface RequestQueueStats {
  readonly active: number;
  readonly waiting: number;
  /** 歷來同時進行的最大請求數。 */
  readonly peak: number;
  /** 歷來重試次數。 */
  readonly retries: number;
}

export interface RequestQueueOptions {
  readonly limit?: number;
  readonly attempts?: number;
  readonly baseDelayMs?: number;
  readonly sleep?: (ms: number) => Promise<void>;
}

export interface RequestQueue {
  run<T>(task: () => Promise<T>): Promise<T>;
  stats(): RequestQueueStats;
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

const defaultSleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export function createRequestQueue(options: RequestQueueOptions = {}): RequestQueue {
  const limit = Math.max(1, options.limit ?? MAX_CONCURRENT_ASSET_REQUESTS);
  const attempts = Math.max(1, options.attempts ?? ASSET_REQUEST_ATTEMPTS);
  const baseDelayMs = options.baseDelayMs ?? ASSET_RETRY_BASE_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;
  let active = 0;
  let peak = 0;
  let retries = 0;
  const waiting: (() => void)[] = [];

  const acquire = async (): Promise<void> => {
    if (active < limit) {
      active += 1;
    } else {
      // release() 直接把名額轉交給排隊者，active 不變。
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    peak = Math.max(peak, active);
  };

  const release = (): void => {
    const next = waiting.shift();
    if (next) next();
    else active -= 1;
  };

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      let lastError: unknown = new Error('asset request failed');
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        if (attempt > 0) {
          retries += 1;
          await sleep(baseDelayMs * 2 ** (attempt - 1));
        }
        await acquire();
        try {
          return await task();
        } catch (error) {
          if (isAbortError(error)) throw error;
          lastError = error;
        } finally {
          release();
        }
      }
      throw lastError;
    },
    stats() {
      return { active, waiting: waiting.length, peak, retries };
    },
  };
}

/** 全專案共用的素材請求佇列。 */
export const assetRequestQueue: RequestQueue = createRequestQueue();

/** 經佇列載入圖片（<img>，屬 CSP img-src；不用 fetch）。 */
export function loadImageQueued(url: string, manager?: LoadingManager): Promise<HTMLImageElement> {
  return assetRequestQueue.run(() => new ImageLoader(manager).loadAsync(url));
}
