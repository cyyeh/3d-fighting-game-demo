import { describe, expect, it } from 'vitest';
import config from '../../vite.config';

// 網頁預覽經由代理以外部網域轉發；若 Vite 擋下非 localhost 的 Host，畫面會是空白（403 Blocked request）。
describe('vite preview config', () => {
  it('放行任意 Host（預覽代理）並維持相對 base', () => {
    expect(config.preview?.allowedHosts).toBe(true);
    expect(config.server?.allowedHosts).toBe(true);
    expect(config.base).toBe('./');
  });

  it('將 three 拆為獨立 chunk 以縮減應用主套件與改善快取', () => {
    const output = config.build?.rolldownOptions?.output;
    const single = Array.isArray(output) ? output[0] : output;
    const codeSplitting = single?.codeSplitting;
    expect(codeSplitting && typeof codeSplitting === 'object').toBe(true);
    const groups = codeSplitting && typeof codeSplitting === 'object' ? codeSplitting.groups ?? [] : [];
    const threeGroup = groups.find((g) => g.name === 'three');
    expect(threeGroup).toBeDefined();
    expect(threeGroup?.test).toBeInstanceOf(RegExp);
    const pattern = threeGroup?.test as RegExp;
    expect(pattern.test('node_modules/three/build/three.module.js')).toBe(true);
    expect(pattern.test('node_modules\\three\\build\\three.module.js')).toBe(true);
    expect(pattern.test('src/render/renderer.ts')).toBe(false);
  });
});
