/**
 * `licenses/characters.md` 無遺漏：每筆條目 7 欄齊全、ID 唯一、授權為 CC0／開源或本專案原創，
 * 所有 licenseRef 皆已登錄，public/assets/characters 底下每個檔案都逐筆列出。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CHARACTER_ASSETS } from '../../src/assets/characters/manifest';
import { TEXTURE_SETS } from '../../src/assets/characters/materials/palettes';
import { FIGHTER_IDS } from '../../src/types/combat';
import { REPO_ROOT, repoRelative, walkFiles } from './helpers/glb';

const REQUIRED_FIELDS = ['ID', '名稱', '作者', '來源網址', '授權', '使用檔案', '修改說明'] as const;
const text = readFileSync(path.join(REPO_ROOT, 'licenses/characters.md'), 'utf8');
const sections = text.split(/^###\s+/m).slice(1);

function field(section: string, name: string): string {
  const m = section.match(new RegExp(`\\*\\*${name}\\*\\*:\\s*([^\\n]*)`));
  return m?.[1]?.trim() ?? '';
}

const ids = sections.map((s) => s.match(/\*\*ID\*\*:\s*`([^`]+)`/)?.[1] ?? '');

describe('licenses/characters.md', () => {
  it('has entries with all 7 required fields', () => {
    expect(sections.length).toBeGreaterThanOrEqual(3);
    for (const sec of sections) {
      for (const f of REQUIRED_FIELDS) expect(sec.includes(`**${f}**:`), `${sec.slice(0, 40)} → ${f}`).toBe(true);
    }
  });

  it('uses unique, parseable IDs', () => {
    expect(ids.every((id) => id.length > 0)).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('only lists CC0 / open-source / original licences and no Mixamo sources', () => {
    for (const sec of sections) {
      const licence = field(sec, '授權');
      expect(licence, sec.slice(0, 40)).toMatch(/CC0|CC[- ]BY|MIT|Apache|原創|本專案/i);
      expect(field(sec, '來源網址').toLowerCase()).not.toContain('mixamo');
    }
  });

  it.each(FIGHTER_IDS)('registers every licenseRef of %s', (fid) => {
    const refs = CHARACTER_ASSETS[fid].licenseRefs;
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) expect(ids, ref).toContain(ref);
  });

  it('registers every texture set licenseRef', () => {
    for (const t of Object.values(TEXTURE_SETS)) expect(ids, t.licenseRef).toContain(t.licenseRef);
  });

  it('lists every file under public/assets/characters', () => {
    const files = walkFiles(path.join(REPO_ROOT, 'public/assets/characters')).map(repoRelative);
    expect(files.length).toBeGreaterThan(0);
    const missing = files.filter((f) => !text.includes(f));
    expect(missing).toEqual([]);
  });

  it.each(FIGHTER_IDS)('lists the procedural prop / outfit / clip sources of %s under project-procedural-props', (fid) => {
    const sec = sections.find((x) => x.includes('`project-procedural-props`')) ?? '';
    for (const f of [`props/${fid}Props.ts`, `outfits/${fid}.ts`, `clips/${fid}.ts`]) {
      expect(existsSync(path.join(REPO_ROOT, 'src/assets/characters', f)), f).toBe(true);
      expect(sec.includes(`src/assets/characters/${f}`), f).toBe(true);
    }
  });

  it('lists every runtime URL referenced by the manifest and texture sets', () => {
    const urls = new Set<string>();
    for (const fid of FIGHTER_IDS) {
      urls.add(CHARACTER_ASSETS[fid].modelUrl);
      for (const u of CHARACTER_ASSETS[fid].animationUrls ?? []) urls.add(u);
    }
    for (const t of Object.values(TEXTURE_SETS)) [t.baseColorUrl, t.normalUrl, t.ormUrl].forEach((u) => urls.add(u));
    const missing = [...urls].filter((u) => !text.includes(`public/${u}`));
    expect(missing).toEqual([]);
  });
});
