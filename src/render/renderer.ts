/**
 * 全程唯一的 WebGLRenderer。UI 疊在畫布上方，不在這裡建立。
 */

import {
  ACESFilmicToneMapping,
  PCFShadowMap,
  SRGBColorSpace,
  WebGLRenderer,
  type Camera,
  type Light,
  type Object3D,
  type Scene,
  type WebGLRendererParameters,
} from 'three';
import type { CreateGameRenderer, GameRenderer } from '../game/contracts';
import { RENDER_CONVENTIONS, type QualityTier } from '../types/assets';
import { STAGE_PERF_BUDGET, type StageSceneInstance } from '../types/stage';
import { createContextGuard, installGlHandleGuard, type GlContextLike } from './contextGuard';

const CLEAR = 0x0b0d12;

/** 依畫質與裝置類別決定的渲染負載上限。 */
export interface RenderProfile {
  /** devicePixelRatio 上限（另受 RENDER_CONVENTIONS.maxPixelRatio 限制）。 */
  maxPixelRatio: number;
  /** 陰影貼圖邊長（另受 STAGE_PERF_BUDGET.maxShadowMapSize 限制）。 */
  shadowMapSize: number;
  /** 建立 WebGL context 時是否開 MSAA（之後切換畫質不會重建 context）。 */
  antialias: boolean;
}

const DESKTOP_PROFILES: Readonly<Record<QualityTier, RenderProfile>> = {
  low: { maxPixelRatio: 1, shadowMapSize: 1024, antialias: false },
  medium: { maxPixelRatio: 1.5, shadowMapSize: 2048, antialias: true },
  high: { maxPixelRatio: RENDER_CONVENTIONS.maxPixelRatio, shadowMapSize: 2048, antialias: true },
};

/**
 * 行動低負載表。手機 CSS 視口小（約 844×390），low 封頂 DPR 1.0 約 33 萬像素，約桌機 low
 * 在 1366×768 的三成；行動 GPU 的填充率與頻寬是主要瓶頸。陰影貼圖各降一級，low 不開 MSAA。
 */
const MOBILE_PROFILES: Readonly<Record<QualityTier, RenderProfile>> = {
  low: { maxPixelRatio: 1, shadowMapSize: 512, antialias: false },
  medium: { maxPixelRatio: 1.5, shadowMapSize: 1024, antialias: true },
  high: { maxPixelRatio: RENDER_CONVENTIONS.maxPixelRatio, shadowMapSize: 2048, antialias: true },
};

export function renderProfileFor(quality: QualityTier, mobile = false): RenderProfile {
  const profile = (mobile ? MOBILE_PROFILES : DESKTOP_PROFILES)[quality];
  return {
    maxPixelRatio: Math.min(profile.maxPixelRatio, RENDER_CONVENTIONS.maxPixelRatio),
    shadowMapSize: Math.min(profile.shadowMapSize, STAGE_PERF_BUDGET.maxShadowMapSize),
    antialias: profile.antialias,
  };
}

export function pixelRatioForQuality(quality: QualityTier, devicePixelRatio: number, mobile = false): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return Math.min(dpr, renderProfileFor(quality, mobile).maxPixelRatio);
}

export function shadowMapSizeForQuality(quality: QualityTier, mobile = false): number {
  return renderProfileFor(quality, mobile).shadowMapSize;
}

function isShadowLight(object: Object3D): object is Light & { shadow: { mapSize: { set(x: number, y: number): void; x: number }; map: { dispose(): void } | null; needsUpdate: boolean } } {
  const light = object as Light;
  return light.isLight === true && 'shadow' in light && light.castShadow === true;
}

export function syncShadowMapSize(root: Object3D, quality: QualityTier, mobile = false): void {
  const size = shadowMapSizeForQuality(quality, mobile);
  root.traverse((object) => {
    if (!isShadowLight(object)) return;
    if (object.shadow.mapSize.x === size) return;
    object.shadow.mapSize.set(size, size);
    object.shadow.map?.dispose();
    object.shadow.map = null;
    object.shadow.needsUpdate = true;
  });
}

/** context 恢復後陰影貼圖內容已失效：標記全部投影光源重畫。 */
export function invalidateShadowMaps(root: Object3D): void {
  root.traverse((object) => {
    if (isShadowLight(object)) object.shadow.needsUpdate = true;
  });
}

/** 畫布 CSS 尺寸與 pixel ratio（renderer.setSize／setPixelRatio 的輸入）。 */
export interface CanvasSize {
  width: number;
  height: number;
  pixelRatio: number;
}

/** 由容器 client 尺寸與 DPR 求畫布尺寸；0 或非有限值一律保底 1。 */
export function resolveCanvasSize(
  clientWidth: number,
  clientHeight: number,
  quality: QualityTier,
  devicePixelRatio: number,
  mobile = false,
): CanvasSize {
  const width = Number.isFinite(clientWidth) ? Math.max(Math.round(clientWidth), 1) : 1;
  const height = Number.isFinite(clientHeight) ? Math.max(Math.round(clientHeight), 1) : 1;
  return { width, height, pixelRatio: pixelRatioForQuality(quality, devicePixelRatio, mobile) };
}

export function sameCanvasSize(a: CanvasSize | null, b: CanvasSize): boolean {
  return a !== null && a.width === b.width && a.height === b.height && Math.abs(a.pixelRatio - b.pixelRatio) < 1e-6;
}

function readDevicePixelRatio(): number {
  if (typeof window === 'undefined') return 1;
  return window.devicePixelRatio || 1;
}

export const WEBGL_UNAVAILABLE_MESSAGE = '此瀏覽器無法建立 WebGL 環境，請改用支援 WebGL 2 的瀏覽器，或關閉其他分頁後重新整理。';

export const createGameRenderer: CreateGameRenderer = (container, options) => {
  let renderer: WebGLRenderer;
  const mobile = options.mobile === true;
  const parameters: WebGLRendererParameters = {
    antialias: renderProfileFor(options.quality, mobile).antialias,
    alpha: false,
    powerPreference: 'high-performance',
  };
  try {
    renderer = new WebGLRenderer(parameters);
    if (!renderer.getContext()) {
      renderer.dispose();
      throw new Error('WebGL context missing');
    }
  } catch {
    throw new Error(WEBGL_UNAVAILABLE_MESSAGE);
  }

  const glGuard = installGlHandleGuard(renderer.getContext() as unknown as GlContextLike);

  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = RENDER_CONVENTIONS.toneMappingExposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.setClearColor(CLEAR, 1);
  const canvas = renderer.domElement;
  canvas.style.display = 'block';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  container.appendChild(canvas);

  let quality = options.quality;
  let width = 1;
  let height = 1;
  let aspect = 1;
  const listeners = new Set<(w: number, h: number, nextAspect: number) => void>();
  let sceneForShadows: Scene | null = null;

  let applied: CanvasSize | null = null;

  /**
   * 重量測容器與 DPR。force（建立、context 恢復）一律重套並通知；
   * 否則尺寸與 pixel ratio 都沒變就不碰 renderer、不通知（ResizeObserver 與 syncViewport 可能同幀重複觸發）。
   */
  const applySize = (force = false): void => {
    const next = resolveCanvasSize(container.clientWidth || 0, container.clientHeight || 0, quality, readDevicePixelRatio(), mobile);
    if (!force && sameCanvasSize(applied, next)) return;
    applied = next;
    width = next.width;
    height = next.height;
    aspect = next.width / next.height;
    renderer.setPixelRatio(next.pixelRatio);
    renderer.setSize(next.width, next.height, false);
    for (const listener of [...listeners]) listener(width, height, aspect);
  };

  applySize(true);
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => applySize()) : null;
  observer?.observe(container);

  let disposed = false;

  // three 的 WebGLRenderer 先註冊自己的監聽（lost 時 preventDefault、restored 時重建 GL 狀態），
  // 這裡的監聽排在後面：restored 回呼執行時 GL 狀態已重建，可以安全重套尺寸。
  const contextListeners = new Set<(status: 'lost' | 'restored') => void>();
  const notifyContext = (status: 'lost' | 'restored'): void => {
    for (const listener of [...contextListeners]) listener(status);
  };
  const guard = createContextGuard(canvas, {
    onLost: () => {
      // 在 webglcontextrestored 觸發 three.js initGLContext() 之前先切世代，
      // 之後舊世代 dispose 監聽器呼叫 gl.delete* 時不會拿遺失前的 handle 去刪而引發 INVALID_OPERATION。
      glGuard.invalidate();
      notifyContext('lost');
    },
    onRestored: () => {
      if (disposed) return;
      applySize(true);
      renderer.shadowMap.needsUpdate = true;
      if (sceneForShadows) invalidateShadowMaps(sceneForShadows);
      notifyContext('restored');
    },
  });

  const api: GameRenderer = {
    renderer,
    canvas,
    get aspect() {
      return aspect;
    },
    mobile,
    get contextLost() {
      return guard.lost;
    },
    onContextChange(listener) {
      contextListeners.add(listener);
      return () => {
        contextListeners.delete(listener);
      };
    },
    setQuality(next) {
      if (disposed) return;
      quality = next;
      applySize();
      if (sceneForShadows) syncShadowMapSize(sceneForShadows, quality, mobile);
    },
    syncViewport() {
      if (disposed) return;
      applySize();
    },
    onResize(listener) {
      listeners.add(listener);
      listener(width, height, aspect);
      return () => {
        listeners.delete(listener);
      };
    },
    applyStage(scene, stage: StageSceneInstance | null) {
      if (disposed) return;
      sceneForShadows = stage ? scene : null;
      if (!stage) {
        scene.environment = null;
        scene.background = null;
        scene.fog = null;
        renderer.toneMappingExposure = RENDER_CONVENTIONS.toneMappingExposure;
        return;
      }
      scene.environment = stage.envMap;
      scene.background = stage.background;
      scene.fog = stage.fog;
      renderer.toneMappingExposure = RENDER_CONVENTIONS.toneMappingExposure * stage.exposure;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = PCFShadowMap;
      syncShadowMapSize(stage.root, quality, mobile);
    },
    render(scene: Scene, camera: Camera) {
      if (disposed) return;
      sceneForShadows = scene;
      if (guard.lost) return;
      renderer.render(scene, camera);
    },
    clear() {
      if (disposed || guard.lost) return;
      renderer.setClearColor(CLEAR, 1);
      renderer.clear();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      guard.dispose();
      contextListeners.clear();
      listeners.clear();
      sceneForShadows = null;
      canvas.remove();
      renderer.dispose();
      glGuard.dispose();
    },
  };
  return api;
};
