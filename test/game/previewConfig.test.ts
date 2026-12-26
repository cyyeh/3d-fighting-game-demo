import { describe, expect, it } from 'vitest';
import config from '../../vite.config';

// 網頁預覽經由代理以外部網域轉發；若 Vite 擋下非 localhost 的 Host，畫面會是空白（403 Blocked request）。
describe('vite preview config', () => {
  it('放行任意 Host（預覽代理）並維持相對 base', () => {
    expect(config.preview?.allowedHosts).toBe(true);
    expect(config.server?.allowedHosts).toBe(true);
    expect(config.base).toBe('./');
  });
});
