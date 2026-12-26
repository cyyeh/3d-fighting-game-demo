/**
 * 本地檔案存在與零外部 URL 熱連：manifest / 貼圖網址皆為 BASE_URL 相對路徑且檔案存在，
 * GLB 內嵌資源無外部 uri，角色原始碼不含任何 http(s) 網址。
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHARACTER_ASSETS } from '../../src/assets/characters/manifest';
import { resolveAssetUrl } from '../../src/assets/characters/loader';
import { TEXTURE_SETS } from '../../src/assets/characters/materials/palettes';
import { CHARACTER_PERF_BUDGET } from '../../src/types/assets';
import { FIGHTER_IDS } from '../../src/types/combat';
import { imageSize, publicPath, readGlb, REPO_ROOT, repoRelative, walkFiles } from './helpers/glb';

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i;

function assetUrls(): string[] {
  const urls = new Set<string>();
  for (const fid of FIGHTER_IDS) {
    const c = CHARACTER_ASSETS[fid];
    urls.add(c.modelUrl);
    for (const u of c.animationUrls ?? []) urls.add(u);
  }
  return [...urls];
}

function textureUrls(): string[] {
  return Object.values(TEXTURE_SETS).flatMap((t) => [t.baseColorUrl, t.normalUrl, t.ormUrl]);
}

describe('local asset files', () => {
  it.each(assetUrls())('%s is BASE_URL-relative and exists under public/', (url) => {
    expect(url.startsWith('/')).toBe(false);
    expect(EXTERNAL.test(url)).toBe(false);
    expect(url.startsWith('assets/characters/')).toBe(true);
    const file = publicPath(url);
    expect(existsSync(file)).toBe(true);
    expect(statSync(file).size).toBeGreaterThan(1024);
  });

  it.each(textureUrls())('texture %s exists and fits the texture budget', (url) => {
    expect(url.startsWith('/')).toBe(false);
    expect(EXTERNAL.test(url)).toBe(false);
    const file = publicPath(url);
    expect(existsSync(file)).toBe(true);
    const { width, height } = imageSize(readFileSync(file));
    expect(Math.max(width, height)).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxTextureSize);
  });

  it.each(assetUrls())('%s embeds all buffers/images (no external uri)', (url) => {
    const { json } = readGlb(publicPath(url));
    for (const b of json.buffers ?? []) expect(b.uri === undefined || !EXTERNAL.test(b.uri), b.uri).toBe(true);
    for (const im of json.images ?? []) expect(im.uri === undefined || !EXTERNAL.test(im.uri), im.uri).toBe(true);
  });
});

describe('zero external hotlinks', () => {
  it('src/assets/characters contains no http(s) URLs or remote imports', () => {
    // pipeline/raw/ 為 git 忽略的離線下載暫存區（不進版控、不進建置），不屬於執行期程式碼。
    const dir = path.join(REPO_ROOT, 'src/assets/characters');
    const files = walkFiles(dir, new Set(['raw', 'node_modules'])).filter((f) => /\.(ts|mjs|js|html|json|md)$/.test(f));
    expect(files.length).toBeGreaterThan(10);
    const offenders: string[] = [];
    for (const f of files) {
      const txt = readFileSync(f, 'utf8');
      if (/https?:\/\//i.test(txt) || /from\s+['"]\/\//.test(txt) || /import\(\s*['"]https?:/.test(txt)) offenders.push(repoRelative(f));
    }
    expect(offenders).toEqual([]);
  });

  it('every public character file is a local, non-symlinked asset', () => {
    const files = walkFiles(path.join(REPO_ROOT, 'public/assets/characters'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) expect(statSync(f).isFile(), repoRelative(f)).toBe(true);
  });

  it('resolveAssetUrl rejects absolute and external URLs', () => {
    expect(resolveAssetUrl('assets/characters/base/ubc_male.glb')).toMatch(/assets\/characters\/base\/ubc_male\.glb$/);
    for (const bad of ['https://cdn.example.com/a.glb', '//cdn.example.com/a.glb', '/assets/characters/base/ubc_male.glb', 'data:model/gltf-binary;base64,AA']) {
      expect(() => resolveAssetUrl(bad), bad).toThrow();
    }
  });
});
