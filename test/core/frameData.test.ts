import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  ATTACK_ACTION_STATES,
  COMBAT_BASELINE,
  EXPANSION_FIGHTER_IDS,
  FIGHTER_IDS,
  moveIdOf,
  type MoveId,
} from '../../src/types/combat';
import { ROSTER } from '../../src/data/roster';
import {
  FIGHTER_TUNING,
  FRAME_DATA,
  computeMoveMeleeReach,
  getMoveFrameData,
  scaleFrameDataForAdrenaline,
  type MoveFrameData,
} from '../../src/core';
import {
  BOXER_SKILL2_FULL_RHYTHM,
  COURIER_SKILL1_ENHANCED,
  ELECTRICIAN_ULTIMATE_WEAK,
  LUMBERJACK_HEAVY_ARMORED,
  LUMBERJACK_SKILL2_ENHANCED,
  MECHANIC_SKILL1_OVERDRIVE,
  POLICE_SKILL1_FULL_STANCE,
  SCIENTIST_ULTIMATE_WEAK,
} from '../../src/core/frameData/variants';

interface SpecTimelineRow {
  moveId: MoveId;
  totalFrames: number;
  hits: number[];
  activeEnd: number;
  whiffJumpTo: number | null;
  jumpTo: number | null;
  reach: number;
  tags: string[];
}

/** 解析 docs/expansion-12-spec.md §2.1 機器可讀基準表（64 招）。 */
function parseSpecTimeline(): SpecTimelineRow[] {
  const md = readFileSync(fileURLToPath(new URL('../../docs/expansion-12-spec.md', import.meta.url)), 'utf8');
  const start = md.indexOf('### 2.1');
  const end = md.indexOf('### 2.2');
  const rows: SpecTimelineRow[] = [];
  for (const line of md.slice(start, end).split('\n')) {
    const m = /^\| `([a-z_]+:[a-z_0-9]+)` \|/.exec(line);
    if (!m) continue;
    const cells = line.split('|').map((c) => c.trim());
    // cells[0] = ''；1 MoveId、2 招式名、3 T、4 hits、5 activeEnd、6 whiffJumpTo、7 jumpTo、8 hitCount、9 reach、10 weaponId、11 tags
    const num = (c: string): number | null => (c === '—' ? null : Number(c));
    rows.push({
      moveId: m[1] as MoveId,
      totalFrames: Number(cells[3]),
      hits: cells[4]!.split(',').map((x) => Number(x.trim())),
      activeEnd: Number(cells[5]),
      whiffJumpTo: num(cells[6]!),
      jumpTo: num(cells[7]!),
      reach: Number(cells[9]),
      tags: cells[11]!.split(',').map((x) => x.trim()),
    });
  }
  return rows;
}

/** 由核心幀數據推回 §2.0 定義的事件幀（判定窗起始、同窗多段、生成幀）。 */
function eventFramesOf(data: MoveFrameData): number[] {
  const set = new Set<number>();
  for (const w of data.windows) {
    set.add(w.start);
    const n = w.maxHits ?? 1;
    for (let k = 1; k < n; k++) set.add(w.start + k * (w.hitInterval ?? 1));
  }
  for (const sp of data.spawns ?? []) set.add(sp.frame);
  return [...set].sort((a, b) => a - b);
}

function activeEndOf(data: MoveFrameData): number {
  let last = -1;
  for (const w of data.windows) last = Math.max(last, w.end);
  for (const sp of data.spawns ?? []) last = Math.max(last, sp.frame);
  return last;
}

function collectTsFiles(dir: string): string[] {
  const result: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      result.push(...collectTsFiles(full));
    } else if (full.endsWith('.ts')) {
      result.push(full);
    }
  }
  return result;
}

describe('驗收 1：幀數據完整性與觸及一致性', () => {
  it('96 個 MoveId（12 職業 × 8 招）皆有完整幀數據且所有 window 皆在 totalFrames 內', () => {
    expect(Object.keys(FRAME_DATA)).toHaveLength(96);
    expect(FIGHTER_IDS).toHaveLength(12);

    for (const fighterId of FIGHTER_IDS) {
      const tuning = FIGHTER_TUNING[fighterId];
      expect(tuning.maxHp).toBeGreaterThan(0);
      expect(tuning.maxGuard).toBeGreaterThan(0);
      expect(tuning.walkSpeed).toBeGreaterThan(0);

      for (const slot of ATTACK_ACTION_STATES) {
        const moveId = moveIdOf(fighterId, slot);
        const data = getMoveFrameData(moveId);
        expect(data).toBe(FRAME_DATA[moveId]);
        expect(data.moveId).toBe(moveId);
        expect(data.totalFrames).toBeGreaterThan(0);
        expect(data.startup).toBeGreaterThanOrEqual(0);
        expect(data.startup).toBeLessThan(data.totalFrames);

        if (data.windows.length > 0) {
          let firstStart = Infinity;
          for (const w of data.windows) {
            expect(w.start).toBeGreaterThanOrEqual(0);
            expect(w.end).toBeGreaterThanOrEqual(w.start);
            expect(w.end).toBeLessThan(data.totalFrames);
            if (w.start < firstStart) firstStart = w.start;
          }
          expect(data.startup).toBe(firstStart);
        } else if (data.spawns && data.spawns.length > 0) {
          const firstSpawn = Math.min(...data.spawns.map((s) => s.frame));
          expect(data.startup).toBe(firstSpawn);
        }
      }
    }
  });

  it('非投射物近戰招式觸及與 roster.reachMeters 誤差 ≤ 0.15m，且必殺消耗一致', () => {
    for (const fighterId of FIGHTER_IDS) {
      const spec = ROSTER[fighterId];
      for (const slot of ATTACK_ACTION_STATES) {
        const moveSpec = spec.moves[slot];
        const moveId = moveIdOf(fighterId, slot);
        const data = getMoveFrameData(moveId);

        expect(moveSpec.meterCost).toBe(
          slot === 'ultimate' ? COMBAT_BASELINE.ultimateMeterCost : 0,
        );

        const isProjectile = moveSpec.tags.includes('projectile');
        if (!isProjectile && moveSpec.reachMeters > 0) {
          const reach = computeMoveMeleeReach(data);
          expect(Math.abs(reach - moveSpec.reachMeters)).toBeLessThanOrEqual(0.15);
        }
      }
    }
  });

  it('新增 8 職業 64 招時間軸與 docs/expansion-12-spec.md §2.1 逐欄一致（T、hits、activeEnd、whiffJumpTo、jumpTo）', () => {
    const rows = parseSpecTimeline();
    expect(rows).toHaveLength(64);
    const expected = new Set(EXPANSION_FIGHTER_IDS.flatMap((id) => ATTACK_ACTION_STATES.map((slot) => moveIdOf(id, slot))));
    expect(new Set(rows.map((r) => r.moveId))).toEqual(expected);

    for (const row of rows) {
      const data = getMoveFrameData(row.moveId);
      expect(data.totalFrames, `${row.moveId} T`).toBe(row.totalFrames);
      expect(data.startup, `${row.moveId} startup = hits[0]`).toBe(row.hits[0]);
      expect(eventFramesOf(data), `${row.moveId} hits`).toEqual(row.hits);
      expect(activeEndOf(data), `${row.moveId} activeEnd`).toBe(row.activeEnd);
      expect(data.whiffJumpTo ?? null, `${row.moveId} whiffJumpTo`).toBe(row.whiffJumpTo);
      expect(data.counterJumpTo ?? data.armorCounterJumpTo ?? null, `${row.moveId} jumpTo`).toBe(row.jumpTo);
      // 非投射物近戰觸及：與 §2.1 reach（= ROSTER.reachMeters）差 ≤ 0.15m
      if (!row.tags.includes('projectile') && row.reach > 0) {
        expect(Math.abs(computeMoveMeleeReach(data) - row.reach), `${row.moveId} reach`).toBeLessThanOrEqual(0.15);
      }
    }
  });

  it('新增 8 職業調校值與 §2.3 一致', () => {
    const expected = {
      police: [1050, 120, 4.2, 3.6, 19],
      mechanic: [1000, 100, 4.8, 4.2, 18],
      electrician: [980, 100, 4.5, 4.0, 18],
      courier: [920, 90, 5.6, 5.0, 16],
      boxer: [1000, 110, 5.0, 4.0, 16],
      barista: [950, 95, 4.8, 4.4, 18],
      lumberjack: [1120, 115, 3.7, 3.3, 20],
      scientist: [940, 95, 4.7, 4.6, 18],
    } as const;
    for (const id of EXPANSION_FIGHTER_IDS) {
      const t = FIGHTER_TUNING[id];
      expect([t.maxHp, t.maxGuard, t.walkSpeed, t.dashDistance, t.dashFrames], id).toEqual([...expected[id]]);
    }
  });

  it('機制驅動變體只改 guardBreak／霸體／半徑／傷害，時間軸與觸及不變', () => {
    const variants: readonly MoveFrameData[] = [
      COURIER_SKILL1_ENHANCED,
      POLICE_SKILL1_FULL_STANCE,
      MECHANIC_SKILL1_OVERDRIVE,
      BOXER_SKILL2_FULL_RHYTHM,
      LUMBERJACK_HEAVY_ARMORED,
      LUMBERJACK_SKILL2_ENHANCED,
      ELECTRICIAN_ULTIMATE_WEAK,
      SCIENTIST_ULTIMATE_WEAK,
    ];
    for (const v of variants) {
      const base = getMoveFrameData(v.moveId);
      expect(v.totalFrames).toBe(base.totalFrames);
      expect(v.startup).toBe(base.startup);
      expect(eventFramesOf(v)).toEqual(eventFramesOf(base));
      expect(activeEndOf(v)).toBe(activeEndOf(base));
    }
    expect(POLICE_SKILL1_FULL_STANCE.windows.every((w) => w.guardBreak)).toBe(true);
    expect(MECHANIC_SKILL1_OVERDRIVE.windows.map((w) => w.guardBreak === true)).toEqual([false, false, false, true]);
    expect(BOXER_SKILL2_FULL_RHYTHM.windows[0]?.guardBreak).toBe(true);
    expect(LUMBERJACK_HEAVY_ARMORED.armor).toEqual([8, 22]);
    expect(getMoveFrameData('lumberjack:heavy').armor).toBeUndefined();
    expect(computeMoveMeleeReach(LUMBERJACK_SKILL2_ENHANCED)).toBeCloseTo(6.0, 6);
    expect(computeMoveMeleeReach(ELECTRICIAN_ULTIMATE_WEAK)).toBeCloseTo(3.0, 6);
    expect(computeMoveMeleeReach(SCIENTIST_ULTIMATE_WEAK)).toBeCloseTo(2.8, 6);
    expect(ELECTRICIAN_ULTIMATE_WEAK.windows.reduce((a, w) => a + w.damage, 0)).toBe(Math.round(40 * 0.6) * 4 + Math.round(140 * 0.6));
  });

  it('鎖定型必殺總傷 310、範圍型與投射型必殺無 whiffJumpTo', () => {
    for (const id of ['police', 'mechanic', 'courier', 'boxer', 'lumberjack'] as const) {
      const d = getMoveFrameData(moveIdOf(id, 'ultimate'));
      expect(d.windows.filter((w) => w.lockTrigger)).toHaveLength(1);
      expect(d.windows.reduce((a, w) => a + w.damage, 0), id).toBe(310);
      expect(d.whiffJumpTo).toBeDefined();
    }
    expect(getMoveFrameData('electrician:ultimate').windows.reduce((a, w) => a + w.damage, 0)).toBe(300);
    expect(getMoveFrameData('scientist:ultimate').windows.reduce((a, w) => a + w.damage, 0)).toBe(310);
    for (const id of ['electrician:ultimate', 'scientist:ultimate', 'barista:ultimate'] as const) {
      expect(getMoveFrameData(id).whiffJumpTo).toBeUndefined();
    }
  });

  it('腎上腺素時間軸縮放：縮短 startup 與 recovery，保持 active 窗長度不變', () => {
    for (const slot of [...ATTACK_ACTION_STATES.map((s) => ['surgeon', s] as const), ...ATTACK_ACTION_STATES.map((s) => ['boxer', s] as const)]) {
      const base = getMoveFrameData(moveIdOf(slot[0], slot[1]));
      const scaled = scaleFrameDataForAdrenaline(base);
      expect(scaled.startup).toBeLessThanOrEqual(base.startup);
      expect(scaled.totalFrames).toBeLessThanOrEqual(base.totalFrames);
      expect(scaled.windows).toHaveLength(base.windows.length);
      for (let i = 0; i < base.windows.length; i++) {
        const bw = base.windows[i]!;
        const sw = scaled.windows[i]!;
        expect(sw.end - sw.start).toBe(bw.end - bw.start);
        expect(sw.end).toBeLessThan(scaled.totalFrames);
      }
    }
    expect(scaleFrameDataForAdrenaline(getMoveFrameData('surgeon:light_1')).startup).toBe(4);
    expect(scaleFrameDataForAdrenaline(getMoveFrameData('surgeon:heavy')).startup).toBe(12);
  });

  it('硬性規則：src/core 與 src/ai 禁止引用 three、Math.random、Date.now、performance.now', () => {
    const coreDir = fileURLToPath(new URL('../../src/core', import.meta.url));
    const aiDir = fileURLToPath(new URL('../../src/ai', import.meta.url));
    const files = [...collectTsFiles(coreDir), ...collectTsFiles(aiDir)];
    expect(files.length).toBeGreaterThan(15);

    for (const file of files) {
      const raw = readFileSync(file, 'utf8');
      const src = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(src, `${file} must not import three`).not.toMatch(/from\s+['"]three['"]/);
      expect(src, `${file} must not call Math.random`).not.toMatch(/\bMath\.random\b/);
      expect(src, `${file} must not call Date.now`).not.toMatch(/\bDate\.now\b/);
      expect(src, `${file} must not call performance\.now`).not.toMatch(/\bperformance\.now\b/);
    }
  });
});
