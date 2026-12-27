/**
 * 場地實測報表（預設略過）。用法：
 *   STAGE_MEASURE=1 npx vitest run test/stages/measure.report.test.ts
 * 輸出每張場地 high 畫質的 measureStage、fileBytes、依實際請求貼圖反查的 licenseRefs，
 * 以及 low／medium／high 動態光與粒子數，供填寫 src/stages/contracts.ts 的 measured 與 licenseRefs。
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Points, type Object3D } from 'three';
import { STAGE_IDS } from '../../src/types/combat';
import { QUALITY_TIERS } from '../../src/types/assets';
import { buildStage, measureStage } from '../../src/stages/index';
import {
  RecordingTextureSource,
  STAGES_LICENSE_FILE,
  licenseIdsForPaths,
  parseStageLicenses,
  sumUniqueFileBytes,
} from './helpers';

function countParticles(root: Object3D): number {
  let n = 0;
  root.traverse((o) => {
    if (o instanceof Points) n += o.geometry.attributes.position?.count ?? 0;
  });
  return n;
}

describe.skipIf(!process.env.STAGE_MEASURE)('場地實測報表（STAGE_MEASURE=1）', () => {
  it('輸出 12 張場地 measured／fileBytes／licenseRefs', () => {
    const licenses = parseStageLicenses(readFileSync(STAGES_LICENSE_FILE, 'utf8'));
    const report: Record<string, unknown> = {};
    for (const id of STAGE_IDS) {
      const recorder = new RecordingTextureSource();
      const build = buildStage(id, { quality: 'high', textures: recorder });
      const measured = { ...measureStage(build.root), fileBytes: sumUniqueFileBytes(recorder.uniquePaths) };
      const refs = [...licenseIdsForPaths(licenses, recorder.uniquePaths)].sort();
      build.tracker.disposeAll();

      const perTier: Record<string, { lights: number; particles: number }> = {};
      for (const tier of QUALITY_TIERS) {
        const b = buildStage(id, { quality: tier, textures: new RecordingTextureSource() });
        perTier[tier] = { lights: measureStage(b.root).dynamicLights, particles: countParticles(b.root) };
        b.tracker.disposeAll();
      }
      report[id] = { measured, licenseRefs: [...refs, 'STG-PROC'], textures: [...recorder.uniquePaths].sort(), perTier };
    }
    // 直接寫 stdout（vitest 預設 reporter 會吞掉通過測試的 console.log）
    process.stdout.write(`\nSTAGE_MEASURE_REPORT ${JSON.stringify(report, null, 2)}\n`);
    expect(Object.keys(report)).toHaveLength(STAGE_IDS.length);
  });
});
