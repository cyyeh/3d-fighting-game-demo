import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string): string => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

function idsOf(markdown: string): string[] {
  return [...markdown.matchAll(/- \*\*ID\*\*: `?([A-Za-z0-9_-]+)`?/g)].map((match) => match[1] ?? '');
}

describe('根目錄 LICENSES.md 彙整', () => {
  const root = read('LICENSES.md');

  it('角色與場地分項清單的每個 ID 都列在總覽表', () => {
    const ids = [...idsOf(read('licenses/characters.md')), ...idsOf(read('licenses/stages.md'))];
    expect(ids.length).toBeGreaterThanOrEqual(22);
    for (const id of ids) expect(root, `缺少 ${id}`).toContain(`| \`${id}\` |`);
  });

  it('整合層新增資產與隨建置打包的程式庫都有記錄', () => {
    for (const id of ['INT-PROC-VFX', 'INT-PROC-SFX', 'INT-UI', 'LIB-THREE', 'LIB-MESHOPT', 'LIB-QR']) {
      expect(root).toContain(`- **ID**: ${id}`);
      expect(root).toContain(`| \`${id}\` |`);
    }
  });

  it('MIT 全文收錄，且 public/LICENSES.md 與根目錄逐字一致（建置後成為 dist/LICENSES.md）', () => {
    expect(root).toContain('Copyright © 2010-2026 three.js authors');
    expect(root).toContain('Copyright (C) 2016-2026, by Arseny Kapoulkine');
    expect(root).toContain('Copyright (c) 2023 Paul Miller (https://paulmillr.com)');
    expect(root.match(/Permission is hereby granted, free of charge/g)?.length).toBe(3);
    expect(read('public/LICENSES.md')).toBe(root);
  });

  it('加入主畫面原創圖示與 manifest（INT-WEBAPP）逐檔記錄，且兩份副本 SHA-256 一致', async () => {
    const { createHash } = await import('node:crypto');
    const { readdirSync } = await import('node:fs');
    expect(root).toContain('- **ID**: INT-WEBAPP');
    expect(root).toContain('| `INT-WEBAPP` |');
    const icons = readdirSync(new URL('../../public/icons/', import.meta.url)).filter((f) => f.endsWith('.png'));
    expect(icons.length).toBeGreaterThanOrEqual(5);
    for (const file of icons) expect(root, file).toContain(`public/icons/${file}`);
    expect(root).toContain('public/manifest.webmanifest');
    expect(root).toContain('scripts/generate-icons.mjs');
    const sha = (path: string) => createHash('sha256').update(readFileSync(new URL(`../../${path}`, import.meta.url))).digest('hex');
    expect(sha('public/LICENSES.md')).toBe(sha('LICENSES.md'));
  });

  it('沒有未記錄的整合層素材目錄（public/assets 只有角色與場地）', async () => {
    const { readdirSync } = await import('node:fs');
    const dirs = readdirSync(new URL('../../public/assets/', import.meta.url));
    expect(dirs.sort()).toEqual(['characters', 'stages']);
  });
});
