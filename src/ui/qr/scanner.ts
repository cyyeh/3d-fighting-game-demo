/**
 * HTTPS 相機後置鏡頭 QR 掃碼器與降級狀態機。
 *
 * 規格要點（docs/lan-integration-plan.md §6）：
 * - 僅於安全環境（isSecureContext）且具 navigator.mediaDevices.getUserMedia 時啟用。
 * - 優先使用原生 BarcodeDetector（需支援 qr_code）；不支援時才以動態 import('qr/decode.js') 載入純 JS 回退解碼器（獨立 chunk、零 WASM／零 Worker）。
 * - 約每 120 ms 掃描一次；fallback 繪製於長邊 ≤ 480 px 的畫布。
 * - 抓到 AR1[OA]. 即立刻停止掃描、釋放所有鏡頭 track，並回呼 onDetect(text)。
 * - 關閉、切頁、visibilitychange 隱藏或 dispose 時保證停止全部 track 並清 video.srcObject = null。
 * - 所有 Promise 皆妥善 catch，絕不拋出未捕獲錯誤。
 */

export type QrScanState =
  | 'idle'
  | 'insecure'
  | 'unsupported'
  | 'requesting'
  | 'scanning'
  | 'denied'
  | 'no_camera'
  | 'error';

export const QR_SCAN_INTERVAL_MS = 120;
export const QR_SCAN_MAX_CANVAS_SIDE = 480;
export const LAN_CODE_MARKER_RE = /AR1[OA]\./;

export function containsLanConnectionCode(text: string): boolean {
  return LAN_CODE_MARKER_RE.test(text);
}

export interface MediaTrackLike {
  stop(): void;
}

export interface MediaStreamLike {
  getTracks(): readonly MediaTrackLike[];
}

export interface MediaDevicesLike {
  getUserMedia?(constraints: MediaStreamConstraints): Promise<MediaStreamLike>;
}

export interface NativeBarcodeResultLike {
  readonly rawValue?: string;
}

export interface NativeBarcodeDetectorLike {
  detect(source: unknown): Promise<readonly NativeBarcodeResultLike[]>;
}

export interface NativeBarcodeDetectorCtorLike {
  new (options?: { formats?: string[] }): NativeBarcodeDetectorLike;
  getSupportedFormats?: () => Promise<readonly string[]>;
}

export interface ScanVideoLike {
  muted: boolean;
  playsInline: boolean;
  autoplay: boolean;
  srcObject: unknown;
  readonly readyState: number;
  readonly videoWidth: number;
  readonly videoHeight: number;
  play(): Promise<void> | void;
  pause(): void;
  setAttribute?(name: string, value: string): void;
}

export interface ScanCanvasContextLike {
  drawImage(source: unknown, dx: number, dy: number, dw: number, dh: number): void;
  getImageData(sx: number, sy: number, sw: number, sh: number): {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray | Uint8Array;
  };
}

export interface ScanCanvasLike {
  width: number;
  height: number;
  getContext(type: '2d', options?: { willReadFrequently?: boolean }): ScanCanvasContextLike | null;
}

export interface ScanDocumentLike {
  readonly hidden?: boolean;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
  createElement?(tag: 'canvas'): ScanCanvasLike;
}

export type FallbackDecodeFn = (img: {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array;
}) => string;

export interface QrScannerProbeEnv {
  readonly isSecureContext?: boolean;
  readonly mediaDevices?: MediaDevicesLike | null;
}

export interface QrScannerEnv extends QrScannerProbeEnv {
  readonly BarcodeDetector?: NativeBarcodeDetectorCtorLike | null;
  readonly document?: ScanDocumentLike | null;
  readonly setTimeout?: (fn: () => void, ms: number) => unknown;
  readonly clearTimeout?: (handle: unknown) => void;
  readonly createCanvas?: () => ScanCanvasLike | null;
  readonly loadFallbackDecoder?: () => Promise<FallbackDecodeFn>;
}

export interface QrCameraScannerOptions {
  readonly video: ScanVideoLike;
  readonly onStateChange: (state: QrScanState) => void;
  readonly onDetect: (rawText: string) => void;
  readonly intervalMs?: number;
  readonly maxCanvasSide?: number;
  readonly env?: QrScannerEnv;
}

export interface QrCameraScanner {
  readonly state: QrScanState;
  start(): Promise<void>;
  stop(nextState?: QrScanState): void;
  dispose(): void;
}

/** 偵測目前環境是否可請求相機（不彈出權限視窗）。 */
export function probeQrScannerSupport(env?: QrScannerProbeEnv): 'ready' | 'insecure' | 'unsupported' {
  const secure =
    env && 'isSecureContext' in env
      ? Boolean(env.isSecureContext)
      : typeof window !== 'undefined'
        ? Boolean(window.isSecureContext)
        : false;
  if (!secure) return 'insecure';

  const mediaDevices =
    env && 'mediaDevices' in env
      ? env.mediaDevices
      : typeof navigator !== 'undefined'
        ? (navigator.mediaDevices as MediaDevicesLike | undefined)
        : undefined;
  if (!mediaDevices || typeof mediaDevices.getUserMedia !== 'function') {
    return 'unsupported';
  }
  return 'ready';
}

/** 將 getUserMedia 錯誤分類為降級狀態。 */
export function classifyCameraError(error: unknown): 'denied' | 'no_camera' | 'error' {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name?: unknown }).name ?? '')
      : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return 'denied';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') {
    return 'no_camera';
  }
  return 'error';
}

/** 計算 fallback 掃碼畫布尺寸：長邊不超過 maxSide 且維持等比例。 */
export function fitScanCanvasSize(
  videoWidth: number,
  videoHeight: number,
  maxSide = QR_SCAN_MAX_CANVAS_SIDE,
): { readonly width: number; readonly height: number } {
  if (!Number.isFinite(videoWidth) || !Number.isFinite(videoHeight) || videoWidth <= 0 || videoHeight <= 0) {
    return { width: 1, height: 1 };
  }
  const limit = Math.max(1, Math.trunc(maxSide));
  const longest = Math.max(videoWidth, videoHeight);
  const scale = longest > limit ? limit / longest : 1;
  return {
    width: Math.max(1, Math.round(videoWidth * scale)),
    height: Math.max(1, Math.round(videoHeight * scale)),
  };
}

function stopMediaStream(stream: MediaStreamLike | null): void {
  if (!stream) return;
  try {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        // 忽略單一 track 停止失敗
      }
    }
  } catch {
    // 忽略 getTracks 異常
  }
}

function defaultLoadFallbackDecoder(): Promise<FallbackDecodeFn> {
  // 動態 import('qr/decode.js') 讓 Vite 拆為獨立 chunk，僅在缺少原生 BarcodeDetector 時按需載入
  return import('qr/decode.js').then((mod) => mod.decodeQR);
}

export function createQrCameraScanner(options: QrCameraScannerOptions): QrCameraScanner {
  const env = options.env;
  const intervalMs = options.intervalMs ?? QR_SCAN_INTERVAL_MS;
  const maxCanvasSide = options.maxCanvasSide ?? QR_SCAN_MAX_CANVAS_SIDE;
  const scheduleTimer = env?.setTimeout ?? ((fn: () => void, ms: number) => globalThis.setTimeout(fn, ms));
  const cancelTimer = env?.clearTimeout ?? ((handle: unknown) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>));
  const doc: ScanDocumentLike | null =
    env && 'document' in env
      ? (env.document ?? null)
      : typeof document !== 'undefined'
        ? (document as unknown as ScanDocumentLike)
        : null;

  let currentState: QrScanState = 'idle';
  let disposed = false;
  let generation = 0;
  let activeStream: MediaStreamLike | null = null;
  let tickTimer: unknown | null = null;
  let visibilityAttached = false;
  let nativeDetector: NativeBarcodeDetectorLike | null = null;
  let fallbackDecoder: FallbackDecodeFn | null = null;
  let canvas: ScanCanvasLike | null = null;
  let canvasCtx: ScanCanvasContextLike | null = null;

  const setState = (next: QrScanState): void => {
    if (currentState === next) return;
    currentState = next;
    if (!disposed) {
      options.onStateChange(next);
    }
  };

  const detachVisibility = (): void => {
    if (!visibilityAttached || !doc) return;
    visibilityAttached = false;
    doc.removeEventListener?.('visibilitychange', handleVisibilityChange);
  };

  const handleVisibilityChange = (): void => {
    if (doc?.hidden) {
      stop('idle');
    }
  };

  const clearTickTimer = (): void => {
    if (tickTimer !== null) {
      cancelTimer(tickTimer);
      tickTimer = null;
    }
  };

  const releaseVideoAndStream = (): void => {
    stopMediaStream(activeStream);
    activeStream = null;
    try {
      options.video.pause();
    } catch {
      // 忽略 pause 異常
    }
    try {
      options.video.srcObject = null;
    } catch {
      // 忽略 srcObject 清除異常
    }
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
      canvas = null;
      canvasCtx = null;
    }
  };

  const stop = (nextState: QrScanState = 'idle'): void => {
    generation += 1;
    clearTickTimer();
    detachVisibility();
    releaseVideoAndStream();
    nativeDetector = null;
    setState(nextState);
  };

  const resolveNativeDetector = async (): Promise<NativeBarcodeDetectorLike | null> => {
    const Ctor: NativeBarcodeDetectorCtorLike | null | undefined =
      env && 'BarcodeDetector' in env
        ? env.BarcodeDetector
        : (globalThis as { BarcodeDetector?: NativeBarcodeDetectorCtorLike }).BarcodeDetector;
    if (typeof Ctor !== 'function') return null;
    try {
      if (typeof Ctor.getSupportedFormats === 'function') {
        const formats = await Ctor.getSupportedFormats();
        if (!Array.isArray(formats) || !formats.includes('qr_code')) {
          return null;
        }
      }
      return new Ctor({ formats: ['qr_code'] });
    } catch {
      return null;
    }
  };

  const ensureFallbackDecoder = async (): Promise<FallbackDecodeFn | null> => {
    if (fallbackDecoder) return fallbackDecoder;
    try {
      const loader = env?.loadFallbackDecoder ?? defaultLoadFallbackDecoder;
      fallbackDecoder = await loader();
      return fallbackDecoder;
    } catch {
      return null;
    }
  };

  const ensureCanvasContext = (width: number, height: number): ScanCanvasContextLike | null => {
    if (!canvas) {
      canvas = env?.createCanvas
        ? env.createCanvas()
        : doc?.createElement
          ? doc.createElement('canvas')
          : null;
      canvasCtx = canvas ? canvas.getContext('2d', { willReadFrequently: true }) : null;
    }
    if (!canvas || !canvasCtx) return null;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    return canvasCtx;
  };

  const decodeFrame = async (token: number): Promise<string | null> => {
    const video = options.video;
    if (video.readyState < 2 || video.videoWidth <= 0 || video.videoHeight <= 0) {
      return null;
    }

    if (nativeDetector) {
      try {
        const barcodes = await nativeDetector.detect(video);
        if (token !== generation || disposed) return null;
        for (const item of barcodes) {
          const raw = item?.rawValue ?? '';
          if (containsLanConnectionCode(raw)) return raw;
        }
        return null;
      } catch {
        // 原生偵測器若拋錯，切換至純 JS 回退解碼器
        nativeDetector = null;
      }
    }

    const decode = await ensureFallbackDecoder();
    if (!decode || token !== generation || disposed) return null;

    const { width, height } = fitScanCanvasSize(video.videoWidth, video.videoHeight, maxCanvasSide);
    const ctx = ensureCanvasContext(width, height);
    if (!ctx) return null;

    try {
      ctx.drawImage(video, 0, 0, width, height);
      const imageData = ctx.getImageData(0, 0, width, height);
      const raw = decode({ width: imageData.width, height: imageData.height, data: imageData.data });
      if (typeof raw === 'string' && containsLanConnectionCode(raw)) {
        return raw;
      }
    } catch {
      // 畫面中尚未對準 QR Code 時 decodeQR 會拋錯，屬正常情況
    }
    return null;
  };

  const scheduleNextScan = (token: number): void => {
    if (disposed || token !== generation) return;
    tickTimer = scheduleTimer(() => {
      tickTimer = null;
      if (disposed || token !== generation) return;
      void decodeFrame(token)
        .then((detected) => {
          if (disposed || token !== generation) return;
          if (detected !== null) {
            stop('idle');
            options.onDetect(detected);
            return;
          }
          scheduleNextScan(token);
        })
        .catch(() => {
          if (disposed || token !== generation) return;
          scheduleNextScan(token);
        });
    }, intervalMs);
  };

  const requestCameraStream = async (mediaDevices: MediaDevicesLike): Promise<MediaStreamLike> => {
    const getUserMedia = mediaDevices.getUserMedia!.bind(mediaDevices);
    try {
      return await getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
    } catch (firstError) {
      const name =
        typeof firstError === 'object' && firstError !== null && 'name' in firstError
          ? String((firstError as { name?: unknown }).name ?? '')
          : '';
      if (name === 'OverconstrainedError') {
        return await getUserMedia({ video: true, audio: false });
      }
      throw firstError;
    }
  };

  const start = async (): Promise<void> => {
    if (disposed) return;
    if (currentState === 'requesting' || currentState === 'scanning') return;

    const support = probeQrScannerSupport(env);
    if (support === 'insecure') {
      setState('insecure');
      return;
    }
    if (support === 'unsupported') {
      setState('unsupported');
      return;
    }

    const mediaDevices =
      env && 'mediaDevices' in env
        ? env.mediaDevices!
        : (navigator.mediaDevices as unknown as MediaDevicesLike);

    const token = ++generation;
    setState('requesting');

    let stream: MediaStreamLike;
    try {
      stream = await requestCameraStream(mediaDevices);
    } catch (error) {
      if (disposed || token !== generation) return;
      setState(classifyCameraError(error));
      return;
    }

    if (disposed || token !== generation) {
      stopMediaStream(stream);
      return;
    }

    activeStream = stream;
    const video = options.video;
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.setAttribute?.('playsinline', '');
    video.srcObject = stream;

    try {
      await Promise.resolve(video.play());
    } catch {
      // 某些瀏覽器或測試環境在資料載入前 play() 可能拒絕，不中斷流程
    }

    if (disposed || token !== generation) {
      releaseVideoAndStream();
      return;
    }

    if (doc && !visibilityAttached) {
      visibilityAttached = true;
      doc.addEventListener?.('visibilitychange', handleVisibilityChange);
    }

    nativeDetector = await resolveNativeDetector();
    if (disposed || token !== generation) {
      detachVisibility();
      releaseVideoAndStream();
      return;
    }

    setState('scanning');
    scheduleNextScan(token);
  };

  return {
    get state() {
      return currentState;
    },
    start,
    stop,
    dispose() {
      if (disposed) return;
      stop('idle');
      disposed = true;
    },
  };
}
