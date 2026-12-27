/**
 * MOVE_TIMINGS 與 docs/expansion-12-spec.md §2.1 機器可讀基準表逐招一致（新增 8 職業 64 招），
 * 並檢查 12 職業 96 招的時間軸結構（hits 遞增、active 區間、跳幀位置），
 * 確保 `impactMarkersOf` = hits / T 精準對齊核心 active 起始幀。
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { impactMarkersOf, MOVE_TIMINGS } from '../../src/assets/characters/clips/timings';
import { ATTACK_ACTION_STATES, EXPANSION_FIGHTER_IDS, FIGHTER_IDS, type AttackActionState, type FighterId } from '../../src/types/combat';

interface SpecRow {
  readonly total: number;
  readonly hits: readonly number[];
  readonly activeEnd: number;
  readonly whiffJumpTo?: number;
  readonly jumpTo?: number;
}

function parseSpecTable(): Map<string, SpecRow> {
  const doc = readFileSync(resolve(__dirname, '../../docs/expansion-12-spec.md'), 'utf8');
  const section = doc.split('### 2.1')[1]?.split('### 2.2')[0] ?? '';
  const rows = new Map<string, SpecRow>();
  const opt = (v: string | undefined): number | undefined => (v && v !== '—' ? Number(v) : undefined);
  for (const line of section.split('\n')) {
    const m = /^\|\s*`([a-z_]+:[a-z_0-9]+)`\s*\|/.exec(line);
    if (!m) continue;
    const cells = line.split('|').map((c) => c.trim());
    // cells: ['', moveId, name, T, hits, activeEnd, whiffJumpTo, jumpTo, ...]
    rows.set(m[1] as string, {
      total: Number(cells[3]),
      hits: (cells[4] ?? '').split(',').map((h) => Number(h.trim())),
      activeEnd: Number(cells[5]),
      whiffJumpTo: opt(cells[6]),
      jumpTo: opt(cells[7]),
    });
  }
  return rows;
}

const spec = parseSpecTable();

describe('MOVE_TIMINGS ↔ docs/expansion-12-spec.md §2.1', () => {
  it('parses all 64 expansion moves from the spec table', () => {
    expect(spec.size).toBe(EXPANSION_FIGHTER_IDS.length * ATTACK_ACTION_STATES.length);
  });

  it.each(EXPANSION_FIGHTER_IDS)('%s copies T / hits / activeEnd / whiffJumpTo / jumpTo verbatim', (fid) => {
    for (const slot of ATTACK_ACTION_STATES) {
      const row = spec.get(`${fid}:${slot}`);
      expect(row, `${fid}:${slot}`).toBeDefined();
      const m = MOVE_TIMINGS[fid][slot];
      expect(m.total, `${fid}:${slot} T`).toBe(row?.total);
      expect(m.hits, `${fid}:${slot} hits`).toEqual(row?.hits);
      expect(m.activeStart, `${fid}:${slot} activeStart`).toBe(row?.hits[0]);
      expect(m.activeEnd, `${fid}:${slot} activeEnd`).toBe(row?.activeEnd);
      expect(m.whiffJumpTo, `${fid}:${slot} whiffJumpTo`).toBe(row?.whiffJumpTo);
      expect(m.jumpTo, `${fid}:${slot} jumpTo`).toBe(row?.jumpTo);
    }
  });
});

describe.each(FIGHTER_IDS)('%s timeline structure', (fid: FighterId) => {
  it('has strictly increasing hits inside the active window and sane jump frames', () => {
    for (const slot of ATTACK_ACTION_STATES as readonly AttackActionState[]) {
      const m = MOVE_TIMINGS[fid][slot];
      const tag = `${fid}:${slot}`;
      expect(m.hits.length, tag).toBeGreaterThan(0);
      m.hits.forEach((h, i) => {
        expect(Number.isInteger(h), tag).toBe(true);
        expect(h, tag).toBeGreaterThan(0);
        expect(h, tag).toBeLessThanOrEqual(m.activeEnd);
        if (i > 0) expect(h, tag).toBeGreaterThan(m.hits[i - 1] ?? 0);
      });
      expect(m.activeEnd, tag).toBeLessThan(m.total);
      if (m.whiffJumpTo !== undefined) {
        expect(m.whiffJumpTo, tag).toBeGreaterThan(m.activeEnd);
        expect(m.whiffJumpTo, tag).toBeLessThan(m.total);
      }
      if (m.jumpTo !== undefined) {
        expect(m.jumpTo, tag).toBeLessThan(m.activeStart);
        expect(m.jumpTo, tag).toBeGreaterThan(0);
      }
      const markers = impactMarkersOf(fid, slot);
      markers.forEach((v, i) => expect(v * m.total, tag).toBeCloseTo(m.hits[i] ?? -1, 9));
    }
  });
});
