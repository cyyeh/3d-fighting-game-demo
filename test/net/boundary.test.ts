import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');

function walkTs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walkTs(full);
    return full.endsWith('.ts') ? [full] : [];
  });
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('src/net 靜態邊界與離線合規守衛（SPEC §2、§11）', () => {
  const netFiles = walkTs(path.join(ROOT, 'src', 'net'));

  it('src/net 包含規格所定 15 支 TypeScript 模組（既有 10 支 + 2–8 人星狀 5 支）', () => {
    const names = netFiles.map((f) => path.basename(f)).sort();
    expect(names).toEqual([
      'encoding.ts',
      'errors.ts',
      'index.ts',
      'interpolation.ts',
      'lockstep.ts',
      'peer.ts',
      'protocol.ts',
      'quantize.ts',
      'roomInput.ts',
      'roomPeer.ts',
      'roomProtocol.ts',
      'rtc.ts',
      'sdpCodec.ts',
      'snapshot.ts',
      'stateHash.ts',
    ]);
  });

  it('src/net 僅允許匯入同目錄或 ../types/*，嚴禁依賴 three／核心／渲染／UI／其他模組', () => {
    const violations: string[] = [];
    for (const file of netFiles) {
      const rel = path.relative(ROOT, file);
      const code = stripComments(readFileSync(file, 'utf8'));
      const importLines = code.match(/^(?:import|export)\s+[^;]*?\s+from\s+['"][^'"]+['"]/gm) ?? [];
      for (const line of importLines) {
        const spec = line.match(/from\s+['"]([^'"]+)['"]/)?.[1] ?? '';
        const allowed = spec.startsWith('./') || spec === '../types' || spec.startsWith('../types/');
        if (!allowed) {
          violations.push(`${rel}: disallowed import "${spec}"`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it('src/net 不含 DOM 全域、Math.random、Date.now、Worker、WASM、Service Worker 與外部 URL／STUN／TURN 字面值', () => {
    const forbiddenPatterns: readonly { readonly label: string; readonly re: RegExp }[] = [
      { label: 'three', re: /['"]three(?:\/[^'"]*)?['"]/ },
      { label: 'DOM global', re: /\b(window|document|navigator|localStorage|HTMLElement|requestAnimationFrame)\b/ },
      { label: 'Math.random', re: /\bMath\.random\b/ },
      { label: 'Date.now', re: /\bDate\.now\b/ },
      { label: 'setInterval', re: /\bsetInterval\b/ },
      { label: 'Worker', re: /\bnew\s+Worker\s*\(/ },
      { label: 'WebAssembly', re: /\bWebAssembly\b/ },
      { label: 'serviceWorker', re: /\bserviceWorker\b/ },
      { label: 'Node Buffer / atob / btoa', re: /\b(Buffer|atob|btoa)\b/ },
      { label: 'http(s) URL', re: /https?:\/\//i },
      { label: 'STUN/TURN URI', re: /\b(stuns?|turns?):/i },
    ];

    const hits: string[] = [];
    for (const file of netFiles) {
      const rel = path.relative(ROOT, file);
      const code = stripComments(readFileSync(file, 'utf8'));
      for (const { label, re } of forbiddenPatterns) {
        if (re.test(code)) {
          hits.push(`${rel}: matched ${label}`);
        }
      }
    }
    expect(hits).toEqual([]);
  });

  it('src/net 內出現的所有 iceServers 皆固定為空陣列 iceServers: []', () => {
    let occurrences = 0;
    const invalid: string[] = [];
    for (const file of netFiles) {
      const rel = path.relative(ROOT, file);
      const code = stripComments(readFileSync(file, 'utf8'));
      const matches = code.matchAll(/iceServers\s*:\s*([^\n},;]+)/g);
      for (const m of matches) {
        occurrences += 1;
        const val = m[1]!.trim();
        if (val !== '[]') {
          invalid.push(`${rel}: iceServers: ${val}`);
        }
      }
    }
    expect(occurrences).toBeGreaterThanOrEqual(2);
    expect(invalid).toEqual([]);
  });

  it('src/ui/** 對 src/net 僅允許 import type，禁止任何執行期匯入', () => {
    const uiFiles = walkTs(path.join(ROOT, 'src', 'ui'));
    const violations: string[] = [];
    for (const file of uiFiles) {
      const rel = path.relative(ROOT, file);
      const code = stripComments(readFileSync(file, 'utf8'));
      const imports = code.match(/^import\s+[^;]*?from\s+['"][^'"]*\/net(?:\/[^'"]*)?['"]/gm) ?? [];
      for (const line of imports) {
        if (!line.startsWith('import type ')) {
          violations.push(`${rel}: ${line}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
