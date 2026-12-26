import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { STAGE_IDS } from '../../src/types/combat';
import { STAGE_PERF_BUDGET } from '../../src/types/stage';
import { STAGE_CONTRACTS, buildStage } from '../../src/stages/index';
import {
  RecordingTextureSource,
  STAGES_LICENSE_FILE,
  STAGES_PUBLIC_DIR,
  STAGES_SRC_DIR,
  parseImageDimensions,
  sumUniqueFileBytes,
  toPosixRel,
  walkFiles,
} from './helpers';

interface LicenseEntry {
  headingId: string;
  fields: Record<string, string>;
}

const REQUIRED_LICENSE_FIELDS = ['ID', '名稱', '作者', '來源網址', '授權', '使用檔案', '修改說明'] as const;

function parseStageLicenses(markdown: string): Map<string, LicenseEntry> {
  const entries = new Map<string, LicenseEntry>();
  const sections = markdown.split(/^###\s+/m).slice(1);
  for (const section of sections) {
    const lines = section.split(/\r?\n/);
    const headingId = (lines[0] ?? '').trim();
    if (!headingId) continue;
    const fields: Record<string, string> = {};
    for (const line of lines.slice(1)) {
      const m = line.match(/^-\s+\*\*(.+?)\*\*:\s*(.+)$/);
      if (m && m[1] && m[2]) {
        fields[m[1].trim()] = m[2].trim();
      }
    }
    entries.set(headingId, { headingId, fields });
  }
  return entries;
}

describe('離線貼圖資源、檔案體積與零熱連驗證', () => {
  it('每張場地請求的貼圖檔案皆存在於本地、邊長 ≤ 2048、無開頭斜線、體積與契約一致', () => {
    const allUsedPaths = new Set<string>();

    for (const id of STAGE_IDS) {
      const recorder = new RecordingTextureSource();
      const build = buildStage(id, { quality: 'high', textures: recorder });

      expect(recorder.uniquePaths.size).toBeGreaterThan(0);

      let maxDiskDim = 0;
      for (const relPath of recorder.uniquePaths) {
        expect(relPath.startsWith('/')).toBe(false);
        expect(relPath).not.toMatch(/https?:\/\/|\/\/cdn|\.\./i);

        const fullPath = join(STAGES_PUBLIC_DIR, relPath);
        expect(existsSync(fullPath)).toBe(true);

        const dim = parseImageDimensions(fullPath);
        expect(dim.width).toBeGreaterThan(0);
        expect(dim.height).toBeGreaterThan(0);
        expect(dim.width).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxTextureSize);
        expect(dim.height).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxTextureSize);
        maxDiskDim = Math.max(maxDiskDim, dim.width, dim.height);

        allUsedPaths.add(relPath);
      }

      const fileBytes = sumUniqueFileBytes(recorder.uniquePaths);
      const contract = STAGE_CONTRACTS[id];
      expect(fileBytes).toBeGreaterThan(0);
      expect(fileBytes).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxFileBytes);
      expect(fileBytes).toBe(contract.measured.fileBytes);
      expect(maxDiskDim).toBeLessThanOrEqual(contract.measured.maxTextureSize);

      build.tracker.disposeAll();
    }

    // 確認 public/assets/stages/ 內無未被使用的孤兒檔案
    const diskFiles = walkFiles(STAGES_PUBLIC_DIR).map((p) => toPosixRel(STAGES_PUBLIC_DIR, p));
    expect(diskFiles.length).toBeGreaterThan(0);
    for (const diskRel of diskFiles) {
      expect(allUsedPaths.has(diskRel)).toBe(true);
    }
  });

  it('src/stages/ 程式碼與 public/assets/stages/ 內禁止出現外部熱連網址', () => {
    const forbidden = /https?:\/\/|\/\/cdn/i;
    const srcFiles = walkFiles(STAGES_SRC_DIR).filter((p) => !p.endsWith('.md'));
    expect(srcFiles.length).toBeGreaterThan(0);
    for (const file of srcFiles) {
      const content = readFileSync(file, 'utf8');
      expect(content, `${file} 含有禁止的外部 URL`).not.toMatch(forbidden);
    }

    const assetFiles = walkFiles(STAGES_PUBLIC_DIR);
    for (const file of assetFiles) {
      // 僅對非圖片文字檔掃描（圖片為二進位 JPG）
      if (/\.(json|txt|gltf|svg|css|js|html|md)$/i.test(file)) {
        const content = readFileSync(file, 'utf8');
        expect(content, `${file} 含有禁止的外部 URL`).not.toMatch(forbidden);
      }
    }
  });
});

describe('licenses/stages.md 授權紀錄稽核', () => {
  it('所有 licenseRefs 皆存在、七欄完整、第三方皆為 CC0，且涵蓋所有離線資產檔案', () => {
    expect(existsSync(STAGES_LICENSE_FILE)).toBe(true);
    const md = readFileSync(STAGES_LICENSE_FILE, 'utf8');
    const entries = parseStageLicenses(md);

    expect(entries.size).toBeGreaterThan(0);
    expect(entries.has('STG-PROC')).toBe(true);

    // 每個條目七欄完整，且第三方素材皆標明 CC0
    for (const [id, entry] of entries) {
      for (const field of REQUIRED_LICENSE_FIELDS) {
        expect(entry.fields[field], `${id} 缺少欄位 ${field}`).toBeDefined();
        expect(entry.fields[field]!.length, `${id} 欄位 ${field} 為空`).toBeGreaterThan(0);
      }
      expect(entry.fields['ID']).toBe(id);
      if (id !== 'STG-PROC') {
        expect(entry.fields['授權']).toMatch(/CC0/i);
        expect(entry.fields['來源網址']).toMatch(/^https:\/\//);
      }
    }

    // 每張場地契約所列的 licenseRefs 皆存在於 licenses/stages.md
    for (const stageId of STAGE_IDS) {
      const refs = STAGE_CONTRACTS[stageId].licenseRefs;
      expect(refs.length).toBeGreaterThan(0);
      for (const ref of refs) {
        expect(entries.has(ref), `${stageId} 參照的授權 ID ${ref} 不存在`).toBe(true);
      }
    }

    // public/assets/stages/ 的每個檔案都必須出現在某筆「使用檔案」欄位中
    const listedFiles = new Set<string>();
    for (const entry of entries.values()) {
      const used = entry.fields['使用檔案'] ?? '';
      const matches = used.matchAll(/public\/assets\/stages\/[^\s`,]+/g);
      for (const m of matches) {
        listedFiles.add(m[0]);
      }
    }

    const diskFiles = walkFiles(STAGES_PUBLIC_DIR).map(
      (p) => `public/assets/stages/${toPosixRel(STAGES_PUBLIC_DIR, p)}`,
    );
    expect(diskFiles.length).toBeGreaterThan(0);
    for (const diskFile of diskFiles) {
      expect(listedFiles.has(diskFile), `${diskFile} 未列於 licenses/stages.md 的使用檔案`).toBe(true);
    }
  });
});
