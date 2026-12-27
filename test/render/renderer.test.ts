import { describe, expect, it } from 'vitest';
import { DirectionalLight, Group, PointLight } from 'three';
import {
  WEBGL_UNAVAILABLE_MESSAGE,
  invalidateShadowMaps,
  pixelRatioForQuality,
  renderProfileFor,
  resolveCanvasSize,
  sameCanvasSize,
  shadowMapSizeForQuality,
  syncShadowMapSize,
} from '../../src/render/renderer';
import { QUALITY_TIERS, RENDER_CONVENTIONS } from '../../src/types/assets';
import { STAGE_PERF_BUDGET } from '../../src/types/stage';

describe('畫質縮放', () => {
  it('pixel ratio 依畫質封頂，且不高過 RENDER_CONVENTIONS', () => {
    expect(pixelRatioForQuality('low', 3)).toBe(1);
    expect(pixelRatioForQuality('medium', 3)).toBe(1.5);
    expect(pixelRatioForQuality('high', 3)).toBe(RENDER_CONVENTIONS.maxPixelRatio);
    expect(pixelRatioForQuality('high', 1)).toBe(1);
    expect(pixelRatioForQuality('high', Number.NaN)).toBe(1);
  });

  it('陰影貼圖低畫質 1024，其餘不超過場地上限', () => {
    expect(shadowMapSizeForQuality('low')).toBe(Math.min(1024, STAGE_PERF_BUDGET.maxShadowMapSize));
    expect(shadowMapSizeForQuality('medium')).toBe(Math.min(2048, STAGE_PERF_BUDGET.maxShadowMapSize));
    expect(shadowMapSizeForQuality('high')).toBe(Math.min(2048, STAGE_PERF_BUDGET.maxShadowMapSize));
  });
});

describe('行動低負載渲染預設', () => {
  it('桌機表不變：mobile 省略或為 false 時與原本的數值相同', () => {
    expect(renderProfileFor('low')).toEqual({ maxPixelRatio: 1, shadowMapSize: 1024, antialias: false });
    expect(renderProfileFor('medium', false)).toEqual({ maxPixelRatio: 1.5, shadowMapSize: 2048, antialias: true });
    expect(renderProfileFor('high', false)).toEqual({
      maxPixelRatio: RENDER_CONVENTIONS.maxPixelRatio,
      shadowMapSize: Math.min(2048, STAGE_PERF_BUDGET.maxShadowMapSize),
      antialias: true,
    });
    for (const quality of QUALITY_TIERS) {
      expect(pixelRatioForQuality(quality, 3, false)).toBe(pixelRatioForQuality(quality, 3));
      expect(shadowMapSizeForQuality(quality, false)).toBe(shadowMapSizeForQuality(quality));
    }
  });

  it('行動表：DPR 上限、陰影貼圖與 antialias', () => {
    expect(renderProfileFor('low', true)).toEqual({ maxPixelRatio: 1, shadowMapSize: 512, antialias: false });
    expect(renderProfileFor('medium', true)).toEqual({ maxPixelRatio: 1.5, shadowMapSize: 1024, antialias: true });
    expect(renderProfileFor('high', true)).toEqual({
      maxPixelRatio: RENDER_CONVENTIONS.maxPixelRatio,
      shadowMapSize: Math.min(2048, STAGE_PERF_BUDGET.maxShadowMapSize),
      antialias: true,
    });
  });

  it('行動預設（low）：高 DPR 手機封頂 1.0，陰影貼圖 512，不開 MSAA', () => {
    for (const dpr of [1.25, 2, 2.625, 3, 3.5]) expect(pixelRatioForQuality('low', dpr, true)).toBe(1);
    expect(pixelRatioForQuality('low', 1, true)).toBe(1);
    expect(pixelRatioForQuality('low', Number.NaN, true)).toBe(1);
    expect(pixelRatioForQuality('low', 0, true)).toBe(1);
    expect(shadowMapSizeForQuality('low', true)).toBe(512);
    expect(renderProfileFor('low', true).antialias).toBe(false);
    // 844×390 的手機在行動 low 下的像素量（329,160），不到桌機 low 在 1366×768 的三成五。
    const phonePixels = 844 * 390 * pixelRatioForQuality('low', 3, true) ** 2;
    const laptopPixels = 1366 * 768 * pixelRatioForQuality('low', 1) ** 2;
    expect(phonePixels).toBe(844 * 390);
    expect(phonePixels).toBeLessThan(laptopPixels * 0.35);
  });

  it('行動裝置仍可手動調高：負載隨畫質遞增，且任何畫質都不超過全域上限', () => {
    for (const mobile of [false, true]) {
      const [low, medium, high] = QUALITY_TIERS.map((quality) => renderProfileFor(quality, mobile));
      expect(QUALITY_TIERS).toEqual(['low', 'medium', 'high']);
      expect(low!.maxPixelRatio).toBeLessThan(medium!.maxPixelRatio);
      expect(medium!.maxPixelRatio).toBeLessThanOrEqual(high!.maxPixelRatio);
      expect(low!.shadowMapSize).toBeLessThanOrEqual(medium!.shadowMapSize);
      expect(medium!.shadowMapSize).toBeLessThanOrEqual(high!.shadowMapSize);
      for (const profile of [low!, medium!, high!]) {
        expect(profile.maxPixelRatio).toBeLessThanOrEqual(RENDER_CONVENTIONS.maxPixelRatio);
        expect(profile.shadowMapSize).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxShadowMapSize);
      }
    }
    // 行動表的陰影貼圖不大於同畫質的桌機表。
    for (const quality of QUALITY_TIERS) {
      expect(shadowMapSizeForQuality(quality, true)).toBeLessThanOrEqual(shadowMapSizeForQuality(quality, false));
    }
    expect(pixelRatioForQuality('high', 3, true)).toBe(RENDER_CONVENTIONS.maxPixelRatio);
  });

  it('syncShadowMapSize 依行動表調整投影光源，並釋放舊的陰影貼圖', () => {
    const root = new Group();
    const sun = new DirectionalLight(0xffffff, 1);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    let disposed = 0;
    sun.shadow.map = { dispose: () => (disposed += 1) } as unknown as typeof sun.shadow.map;
    const lamp = new PointLight(0xffffff, 1);
    lamp.shadow.mapSize.set(2048, 2048);
    root.add(sun, lamp);

    syncShadowMapSize(root, 'low', true);
    expect(sun.shadow.mapSize.x).toBe(512);
    expect(sun.shadow.mapSize.y).toBe(512);
    expect(sun.shadow.map).toBeNull();
    expect(disposed).toBe(1);
    // 不投影的光源不動。
    expect(lamp.shadow.mapSize.x).toBe(2048);

    syncShadowMapSize(root, 'low');
    expect(sun.shadow.mapSize.x).toBe(1024);
  });

  it('context 恢復後標記所有投影光源重畫陰影', () => {
    const root = new Group();
    const sun = new DirectionalLight(0xffffff, 1);
    sun.castShadow = true;
    sun.shadow.needsUpdate = false;
    const fill = new DirectionalLight(0xffffff, 1);
    fill.shadow.needsUpdate = false;
    root.add(sun, fill);
    invalidateShadowMaps(root);
    expect(sun.shadow.needsUpdate).toBe(true);
    expect(fill.shadow.needsUpdate).toBe(false);
  });

  it('WebGL 無法建立時的文案不限定桌機', () => {
    expect(WEBGL_UNAVAILABLE_MESSAGE).toContain('WebGL');
    expect(WEBGL_UNAVAILABLE_MESSAGE).not.toContain('桌機');
  });
});

describe('syncViewport 的尺寸比對', () => {
  it('resolveCanvasSize 保底 1px、四捨五入並套用畫質 DPR 上限', () => {
    expect(resolveCanvasSize(844, 390, 'low', 3, true)).toEqual({ width: 844, height: 390, pixelRatio: 1 });
    expect(resolveCanvasSize(0, Number.NaN, 'high', 2)).toEqual({
      width: 1,
      height: 1,
      pixelRatio: Math.min(2, RENDER_CONVENTIONS.maxPixelRatio),
    });
    expect(resolveCanvasSize(843.6, 319.4, 'medium', 1)).toMatchObject({ width: 844, height: 319 });
  });

  it('sameCanvasSize：尺寸與 DPR 都相同才算未變（未變則不通知 onResize）', () => {
    const a = resolveCanvasSize(844, 390, 'low', 3, true);
    expect(sameCanvasSize(null, a)).toBe(false);
    expect(sameCanvasSize(a, { ...a })).toBe(true);
    expect(sameCanvasSize(a, { ...a, height: 320 })).toBe(false);
    expect(sameCanvasSize(a, { ...a, pixelRatio: 1.5 })).toBe(false);
  });
});
