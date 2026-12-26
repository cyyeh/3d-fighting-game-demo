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

const CLEAR = 0x0b0d12;

export function pixelRatioForQuality(quality: QualityTier, devicePixelRatio: number): number {
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const cap = quality === 'low' ? 1 : quality === 'medium' ? 1.5 : RENDER_CONVENTIONS.maxPixelRatio;
  return Math.min(dpr, cap, RENDER_CONVENTIONS.maxPixelRatio);
}

export function shadowMapSizeForQuality(quality: QualityTier): number {
  const desired = quality === 'low' ? 1024 : 2048;
  return Math.min(desired, STAGE_PERF_BUDGET.maxShadowMapSize);
}

function isShadowLight(object: Object3D): object is Light & { shadow: { mapSize: { set(x: number, y: number): void; x: number }; map: { dispose(): void } | null; needsUpdate: boolean } } {
  const light = object as Light;
  return light.isLight === true && 'shadow' in light && light.castShadow === true;
}

export function syncShadowMapSize(root: Object3D, quality: QualityTier): void {
  const size = shadowMapSizeForQuality(quality);
  root.traverse((object) => {
    if (!isShadowLight(object)) return;
    if (object.shadow.mapSize.x === size) return;
    object.shadow.mapSize.set(size, size);
    object.shadow.map?.dispose();
    object.shadow.map = null;
    object.shadow.needsUpdate = true;
  });
}

function readDevicePixelRatio(): number {
  if (typeof window === 'undefined') return 1;
  return window.devicePixelRatio || 1;
}

export const createGameRenderer: CreateGameRenderer = (container, options) => {
  let renderer: WebGLRenderer;
  const parameters: WebGLRendererParameters = {
    antialias: options.quality !== 'low',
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
    throw new Error('此瀏覽器無法建立 WebGL 環境，請改用支援 WebGL 2 的桌機瀏覽器。');
  }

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

  const applySize = (): void => {
    const nextWidth = Math.max(container.clientWidth || 0, 1);
    const nextHeight = Math.max(container.clientHeight || 0, 1);
    width = nextWidth;
    height = nextHeight;
    aspect = nextWidth / nextHeight;
    renderer.setPixelRatio(pixelRatioForQuality(quality, readDevicePixelRatio()));
    renderer.setSize(nextWidth, nextHeight, false);
    for (const listener of [...listeners]) listener(width, height, aspect);
  };

  applySize();
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => applySize()) : null;
  observer?.observe(container);

  let disposed = false;

  const api: GameRenderer = {
    renderer,
    canvas,
    get aspect() {
      return aspect;
    },
    setQuality(next) {
      if (disposed) return;
      quality = next;
      applySize();
      if (sceneForShadows) syncShadowMapSize(sceneForShadows, quality);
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
      syncShadowMapSize(stage.root, quality);
    },
    render(scene: Scene, camera: Camera) {
      if (disposed) return;
      sceneForShadows = scene;
      renderer.render(scene, camera);
    },
    clear() {
      if (disposed) return;
      renderer.setClearColor(CLEAR, 1);
      renderer.clear();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      listeners.clear();
      sceneForShadows = null;
      canvas.remove();
      renderer.dispose();
    },
  };
  return api;
};
