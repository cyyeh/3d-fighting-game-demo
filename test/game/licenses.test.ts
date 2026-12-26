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
    for (const id of ['INT-PROC-VFX', 'INT-PROC-SFX', 'INT-UI', 'LIB-THREE', 'LIB-MESHOPT']) {
      expect(root).toContain(`- **ID**: ${id}`);
    }
  });

  it('MIT 全文收錄，且 public/LICENSES.md 與根目錄逐字一致（建置後成為 dist/LICENSES.md）', () => {
    expect(root).toContain('Copyright © 2010-2026 three.js authors');
    expect(root).toContain('Copyright (C) 2016-2026, by Arseny Kapoulkine');
    expect(root.match(/Permission is hereby granted, free of charge/g)?.length).toBe(2);
    expect(read('public/LICENSES.md')).toBe(root);
  });

  it('沒有未記錄的整合層素材目錄（public/assets 只有角色與場地）', async () => {
    const { readdirSync } = await import('node:fs');
    const dirs = readdirSync(new URL('../../public/assets/', import.meta.url));
    expect(dirs.sort()).toEqual(['characters', 'stages']);
  });
});
