import { describe, expect, it } from 'vitest';
import { pixelRatioForQuality, shadowMapSizeForQuality } from '../../src/render/renderer';
import { RENDER_CONVENTIONS } from '../../src/types/assets';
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
