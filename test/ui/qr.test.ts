import { describe, expect, it } from 'vitest';
import { decodeQR } from 'qr/decode.js';
import { encodeQrMatrix, qrPathData } from '../../src/ui/qr/qrSvg';
import {
  classifyCameraError,
  containsLanConnectionCode,
  createQrCameraScanner,
  fitScanCanvasSize,
  probeQrScannerSupport,
  type MediaStreamLike,
  type QrScanState,
  type ScanCanvasLike,
  type ScanDocumentLike,
  type ScanVideoLike,
} from '../../src/ui/qr/scanner';

/** 將布林 QR 矩陣柵格化成白底黑字的 RGBA 像素緩衝區（每模組 scale×scale px），供 decodeQR 實測往返。 */
function rasterizeQrMatrix(
  matrix: readonly (readonly boolean[])[],
  scale = 4,
): { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray } {
  const size = matrix.length;
  const width = size * scale;
  const height = size * scale;
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < size; y += 1) {
    const row = matrix[y]!;
    for (let x = 0; x < size; x += 1) {
      const val = row[x] ? 0 : 255;
      for (let dy = 0; dy < scale; dy += 1) {
        const py = y * scale + dy;
        for (let dx = 0; dx < scale; dx += 1) {
          const px = x * scale + dx;
          const idx = (py * width + px) * 4;
          data[idx] = val;
          data[idx + 1] = val;
          data[idx + 2] = val;
          data[idx + 3] = 255;
        }
      }
    }
  }
  return { width, height, data };
}

function makeFakeVideo(width = 1280, height = 720): ScanVideoLike {
  return {
    muted: false,
    playsInline: false,
    autoplay: false,
    srcObject: null,
    readyState: 4,
    videoWidth: width,
    videoHeight: height,
    play: async () => {},
    pause: () => {},
    setAttribute: () => {},
  };
}

function makeFakeStream(): { readonly stream: MediaStreamLike; readonly stopCount: () => number } {
  let stops = 0;
  const tracks = [
    { stop: () => { stops += 1; } },
    { stop: () => { stops += 1; } },
  ];
  return {
    stream: { getTracks: () => tracks },
    stopCount: () => stops,
  };
}

function makeFakeTimers() {
  let nextId = 1;
  const tasks = new Map<number, () => void>();
  return {
    setTimeout: (fn: () => void, _ms: number) => {
      const id = nextId;
      nextId += 1;
      tasks.set(id, fn);
      return id;
    },
    clearTimeout: (handle: unknown) => {
      tasks.delete(handle as number);
    },
    pendingCount: () => tasks.size,
    flushOne: async () => {
      const first = tasks.entries().next();
      if (first.done) return false;
      const [id, fn] = first.value;
      tasks.delete(id);
      fn();
      await new Promise((r) => setTimeout(r, 0));
      return true;
    },
  };
}

describe('ui/qr/qrSvg', () => {
  it('merges contiguous dark modules into compact single-path SVG data', () => {
    expect(qrPathData([])).toBe('');
    expect(
      qrPathData([
        [false, false],
        [false, false],
      ]),
    ).toBe('');
    expect(
      qrPathData([
        [true, true, false, true],
        [false, true, true, true],
      ]),
    ).toBe('M0 0h2v1h-2ZM3 0h1v1h-1ZM1 1h3v1h-3Z');
  });

  it('round-trips a 240-character AR1O connection code through encodeQrMatrix -> rasterize -> decodeQR', () => {
    const payload = `AR1O.${'AbCdEf0123456789-_'.repeat(13)}XYZ12`;
    expect(payload.length).toBeGreaterThanOrEqual(238);

    const matrix = encodeQrMatrix(payload);
    // 240 chars at ECC medium = version 11 (61 modules) + border 4*2 = 69 modules
    expect(matrix.length).toBeGreaterThanOrEqual(61);
    expect(matrix.length).toBe(matrix[0]?.length);

    const d = qrPathData(matrix);
    expect(d.length).toBeGreaterThan(100);
    expect(d.startsWith('M')).toBe(true);

    const img = rasterizeQrMatrix(matrix, 4);
    expect(decodeQR(img)).toBe(payload);
  });
});

describe('ui/qr/scanner', () => {
  it('probes environment support, classifies errors, checks LAN code markers, and scales scan canvas ≤ 480px', () => {
    expect(probeQrScannerSupport({ isSecureContext: false, mediaDevices: { getUserMedia: async () => makeFakeStream().stream } })).toBe('insecure');
    expect(probeQrScannerSupport({ isSecureContext: true, mediaDevices: null })).toBe('unsupported');
    expect(probeQrScannerSupport({ isSecureContext: true, mediaDevices: {} })).toBe('unsupported');
    expect(probeQrScannerSupport({ isSecureContext: true, mediaDevices: { getUserMedia: async () => makeFakeStream().stream } })).toBe('ready');

    expect(classifyCameraError({ name: 'NotAllowedError' })).toBe('denied');
    expect(classifyCameraError({ name: 'PermissionDeniedError' })).toBe('denied');
    expect(classifyCameraError({ name: 'NotFoundError' })).toBe('no_camera');
    expect(classifyCameraError({ name: 'OverconstrainedError' })).toBe('no_camera');
    expect(classifyCameraError(new Error('boom'))).toBe('error');

    expect(containsLanConnectionCode('AR1O.abc123')).toBe(true);
    expect(containsLanConnectionCode('https://example.invalid/#AR1A.xyz789')).toBe(true);
    expect(containsLanConnectionCode('https://example.invalid/hello')).toBe(false);

    expect(fitScanCanvasSize(1920, 1080, 480)).toEqual({ width: 480, height: 270 });
    expect(fitScanCanvasSize(720, 1280, 480)).toEqual({ width: 270, height: 480 });
    expect(fitScanCanvasSize(320, 240, 480)).toEqual({ width: 320, height: 240 });
    expect(fitScanCanvasSize(0, 0, 480)).toEqual({ width: 1, height: 1 });
  });

  it('degrades cleanly on insecure, unsupported, denied, no_camera, and generic errors without throwing', async () => {
    const cases: readonly {
      readonly expected: QrScanState;
      readonly isSecureContext: boolean;
      readonly getUserMedia?: () => Promise<MediaStreamLike>;
    }[] = [
      { expected: 'insecure', isSecureContext: false, getUserMedia: async () => makeFakeStream().stream },
      { expected: 'unsupported', isSecureContext: true },
      {
        expected: 'denied',
        isSecureContext: true,
        getUserMedia: async () => {
          throw Object.assign(new Error('denied'), { name: 'NotAllowedError' });
        },
      },
      {
        expected: 'no_camera',
        isSecureContext: true,
        getUserMedia: async () => {
          throw Object.assign(new Error('none'), { name: 'NotFoundError' });
        },
      },
      {
        expected: 'error',
        isSecureContext: true,
        getUserMedia: async () => {
          throw new Error('hardware busy');
        },
      },
    ];

    for (const c of cases) {
      const states: QrScanState[] = [];
      const scanner = createQrCameraScanner({
        video: makeFakeVideo(),
        onStateChange: (s) => states.push(s),
        onDetect: () => {},
        env: {
          isSecureContext: c.isSecureContext,
          mediaDevices: c.getUserMedia ? { getUserMedia: c.getUserMedia } : null,
          document: null,
        },
      });
      await expect(scanner.start()).resolves.toBeUndefined();
      expect(scanner.state).toBe(c.expected);
      expect(states.at(-1)).toBe(c.expected);
      scanner.dispose();
    }
  });

  it('prefers native BarcodeDetector when qr_code is supported, stops tracks immediately on detect', async () => {
    const video = makeFakeVideo();
    const fakeStream = makeFakeStream();
    const timers = makeFakeTimers();
    const states: QrScanState[] = [];
    const detected: string[] = [];
    let fallbackLoaded = false;

    class FakeBarcodeDetector {
      static async getSupportedFormats() {
        return ['qr_code'];
      }
      async detect() {
        return [{ rawValue: 'AR1O.native_detected_code' }];
      }
    }

    const scanner = createQrCameraScanner({
      video,
      onStateChange: (s) => states.push(s),
      onDetect: (text) => detected.push(text),
      env: {
        isSecureContext: true,
        mediaDevices: { getUserMedia: async () => fakeStream.stream },
        BarcodeDetector: FakeBarcodeDetector,
        document: null,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        loadFallbackDecoder: async () => {
          fallbackLoaded = true;
          return decodeQR;
        },
      },
    });

    await scanner.start();
    expect(states).toEqual(['requesting', 'scanning']);
    expect(video.muted).toBe(true);
    expect(video.playsInline).toBe(true);
    expect(video.srcObject).toBe(fakeStream.stream);

    await timers.flushOne();
    expect(detected).toEqual(['AR1O.native_detected_code']);
    expect(fallbackLoaded).toBe(false);
    expect(fakeStream.stopCount()).toBe(2);
    expect(video.srcObject).toBeNull();
    expect(timers.pendingCount()).toBe(0);
    expect(scanner.state).toBe('idle');
  });

  it('falls back to dynamic decodeQR with ≤ 480px canvas when BarcodeDetector is absent', async () => {
    const payload = 'AR1A.fallback_decoded_answer_payload_0123456789';
    const raster = rasterizeQrMatrix(encodeQrMatrix(payload), 4);
    const video = makeFakeVideo(1280, 720);
    const fakeStream = makeFakeStream();
    const timers = makeFakeTimers();
    const detected: string[] = [];
    let drawnSize = { width: 0, height: 0 };

    const fakeCanvas: ScanCanvasLike = {
      width: 0,
      height: 0,
      getContext: () => ({
        drawImage: (_src, _dx, _dy, dw, dh) => {
          drawnSize = { width: dw, height: dh };
        },
        getImageData: () => raster,
      }),
    };

    const scanner = createQrCameraScanner({
      video,
      onStateChange: () => {},
      onDetect: (text) => detected.push(text),
      env: {
        isSecureContext: true,
        mediaDevices: { getUserMedia: async () => fakeStream.stream },
        BarcodeDetector: null,
        document: null,
        createCanvas: () => fakeCanvas,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
        loadFallbackDecoder: async () => decodeQR,
      },
    });

    await scanner.start();
    await timers.flushOne();
    expect(Math.max(drawnSize.width, drawnSize.height)).toBeLessThanOrEqual(480);
    expect(detected).toEqual([payload]);
    expect(fakeStream.stopCount()).toBe(2);
    expect(video.srcObject).toBeNull();
  });

  it('stops all tracks on visibilitychange hidden and when stopped during pending getUserMedia', async () => {
    const video = makeFakeVideo();
    const fakeStream = makeFakeStream();
    const timers = makeFakeTimers();
    let visHandler: (() => void) | null = null;
    const fakeDoc: ScanDocumentLike & { hidden: boolean } = {
      hidden: false,
      addEventListener: (_type, fn) => {
        visHandler = fn;
      },
      removeEventListener: (_type, fn) => {
        if (visHandler === fn) visHandler = null;
      },
    };

    const scanner = createQrCameraScanner({
      video,
      onStateChange: () => {},
      onDetect: () => {},
      env: {
        isSecureContext: true,
        mediaDevices: { getUserMedia: async () => fakeStream.stream },
        BarcodeDetector: null,
        document: fakeDoc,
        setTimeout: timers.setTimeout,
        clearTimeout: timers.clearTimeout,
      },
    });

    await scanner.start();
    expect(scanner.state).toBe('scanning');
    expect(visHandler).not.toBeNull();

    // Switching tab hides document -> immediately releases tracks & timer
    fakeDoc.hidden = true;
    visHandler!();
    expect(fakeStream.stopCount()).toBe(2);
    expect(video.srcObject).toBeNull();
    expect(timers.pendingCount()).toBe(0);
    expect(visHandler).toBeNull();

    // Stopping while getUserMedia is still pending stops late-arriving stream tracks
    let resolveLate!: (s: MediaStreamLike) => void;
    const lateStream = makeFakeStream();
    const scanner2 = createQrCameraScanner({
      video: makeFakeVideo(),
      onStateChange: () => {},
      onDetect: () => {},
      env: {
        isSecureContext: true,
        mediaDevices: {
          getUserMedia: () => new Promise<MediaStreamLike>((resolve) => { resolveLate = resolve; }),
        },
        document: null,
      },
    });
    const startPromise = scanner2.start();
    expect(scanner2.state).toBe('requesting');
    scanner2.dispose();
    resolveLate(lateStream.stream);
    await startPromise;
    expect(lateStream.stopCount()).toBe(2);
  });
});
