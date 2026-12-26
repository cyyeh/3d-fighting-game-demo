import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  ATTACK_ACTION_STATES,
  COMBAT_BASELINE,
  FIGHTER_IDS,
  moveIdOf,
} from '../../src/types/combat';
import { ROSTER } from '../../src/data/roster';
import {
  FIGHTER_TUNING,
  FRAME_DATA,
  computeMoveMeleeReach,
  getMoveFrameData,
  scaleFrameDataForAdrenaline,
} from '../../src/core';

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
  it('32 個 MoveId 皆有完整幀數據且所有 window 皆在 totalFrames 內', () => {
    expect(Object.keys(FRAME_DATA)).toHaveLength(32);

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

  it('腎上腺素時間軸縮放：縮短 startup 與 recovery，保持 active 窗長度不變', () => {
    for (const slot of ATTACK_ACTION_STATES) {
      const base = getMoveFrameData(moveIdOf('surgeon', slot));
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
