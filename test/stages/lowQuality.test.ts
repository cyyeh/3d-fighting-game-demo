import { describe, expect, it } from 'vitest';
import {
  DirectionalLight,
  InstancedMesh,
  Light,
  Material,
  Mesh,
  PointLight,
  Points,
  RectAreaLight,
  SpotLight,
  type Object3D,
} from 'three';
import { STAGE_IDS, type CombatEvent, type StageId } from '../../src/types/combat';
import type { QualityTier } from '../../src/types/assets';
import { buildStage, measureStage, type StageBuild } from '../../src/stages/index';
import { RecordingTextureSource } from './helpers';
/** low 畫質保留的唯一核心氛圍光（陰影主光以外）；新增 8 場地命名見 src/stages/EXPANSION_SPEC.md §3。 */
const LOW_CORE_ACCENT: Readonly<Record<StageId, string>> = {
  kitchen: 'kitchen_burner_fire_light_a',
  warehouse: 'warehouse_burn_pit_light',
  operating_room: 'or_monitor_cyan_green_light',
  construction_site: 'cs_welding_arc_light',
  subway_station: 'subway_train_headlight_spot',
  auto_garage: 'garage_beacon_amber_spot',
  substation: 'substation_arc_flash_light',
  night_market: 'market_neon_pink_light',
  boxing_gym: 'boxing_red_corner_spot',
  coffee_roastery: 'roastery_roaster_fire_light',
  lumber_mill: 'mill_saw_work_light',
  chemistry_lab: 'lab_reagent_glow_light',
};

function makeSampleCombatEvents(): CombatEvent[] {
  return [
    {
      type: 'hit',
      tick: 120,
      attacker: 0,
      defender: 1,
      moveId: 'chef:heavy',
      source: 'melee',
      position: { x: 1, y: 1.1, z: 0 },
      direction: { x: 1, y: 0, z: 0 },
      damage: 140,
      counter: false,
      comboCount: 3,
      reaction: 'hit_heavy',
      feedback: { strength: 'heavy', hitstopFrames: 6, shake: { amplitude: 0.2, durationFrames: 8 } },
    },
    {
      type: 'hit',
      tick: 180,
      attacker: 1,
      defender: 0,
      moveId: 'worker:ultimate',
      source: 'melee',
      position: { x: -1, y: 1.0, z: 0.5 },
      direction: { x: -1, y: 0, z: 0 },
      damage: 280,
      counter: true,
      comboCount: 1,
      reaction: 'launch',
      feedback: { strength: 'ultimate', hitstopFrames: 12, shake: { amplitude: 0.4, durationFrames: 15 } },
    },
    {
      type: 'guard_break',
      tick: 240,
      slot: 1,
      position: { x: 2.2, y: 1.0, z: -0.4 },
      feedback: { strength: 'heavy', hitstopFrames: 8, shake: { amplitude: 0.25, durationFrames: 10 } },
    },
    {
      type: 'boundary_impact',
      tick: 300,
      slot: 0,
      position: { x: -12, y: 0.8, z: 0 },
      normal: { x: 1, y: 0, z: 0 },
      feedback: { strength: 'heavy', hitstopFrames: 6, shake: { amplitude: 0.3, durationFrames: 10 } },
    },
    {
      type: 'ko',
      tick: 360,
      round: 1,
      winner: 0,
      loser: 1,
      position: { x: 3.1, y: 0.5, z: 1.2 },
    },
    {
      type: 'round_start',
      tick: 361,
      round: 2,
    },
  ];
}

function build(id: StageId, quality: QualityTier): { build: StageBuild; textures: RecordingTextureSource } {
  const textures = new RecordingTextureSource();
  return { build: buildStage(id, { quality, textures }), textures };
}

function collectMaterials(root: Object3D): Material[] {
  const out = new Set<Material>();
  root.traverse((obj) => {
    if (obj instanceof Mesh || obj instanceof Points) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m instanceof Material) out.add(m);
      }
    }
  });
  return [...out];
}

function countStageParticles(root: Object3D): number {
  let total = 0;
  root.traverse((obj) => {
    if (obj instanceof Points) {
      total += obj.geometry.attributes.position?.count ?? 0;
    }
  });
  return total;
}

function dynamicLightNames(root: Object3D): string[] {
  const names: string[] = [];
  root.traverse((obj) => {
    if (
      obj instanceof PointLight ||
      obj instanceof SpotLight ||
      obj instanceof DirectionalLight ||
      obj instanceof RectAreaLight
    ) {
      names.push(obj.name);
    }
  });
  return names;
}

const isNormalPath = (relPath: string): boolean => relPath.includes('/normal.');

describe('low 畫質降載：normal 貼圖', () => {
  for (const id of STAGE_IDS as readonly StageId[]) {
    it(`${id}：low 不請求任何 normal 貼圖且所有材質 normalMap 為 null；high 仍請求 normal`, () => {
      const low = build(id, 'low');
      expect(low.textures.requests.length).toBeGreaterThan(0);
      expect(low.textures.requests.filter((r) => isNormalPath(r.relPath))).toEqual([]);
      for (const mat of collectMaterials(low.build.root)) {
        const normalMap = (mat as { normalMap?: unknown }).normalMap;
        expect(normalMap ?? null, `${id} 材質 ${mat.name || mat.type} 在 low 仍有 normalMap`).toBeNull();
      }
      low.build.tracker.disposeAll();

      const high = build(id, 'high');
      expect([...high.textures.uniquePaths].some(isNormalPath)).toBe(true);
      const highHasNormalMap = collectMaterials(high.build.root).some(
        (m) => ((m as { normalMap?: unknown }).normalMap ?? null) !== null,
      );
      expect(highHasNormalMap).toBe(true);
      high.build.tracker.disposeAll();
    });

    it(`${id}：medium 與 high 的貼圖請求序列與動態光源完全一致（降載只作用於 low）`, () => {
      const medium = build(id, 'medium');
      const high = build(id, 'high');
      expect(medium.textures.requests).toEqual(high.textures.requests);
      expect(dynamicLightNames(medium.build.root)).toEqual(dynamicLightNames(high.build.root));
      medium.build.tracker.disposeAll();
      high.build.tracker.disposeAll();
    });
  }
});

describe('low 畫質降載：次要動態光', () => {
  for (const id of STAGE_IDS as readonly StageId[]) {
    it(`${id}：low 只保留陰影主光 + 唯一核心氛圍光，有次要光時動態光少於 high`, () => {
      const low = build(id, 'low');
      const high = build(id, 'high');
      const lowStats = measureStage(low.build.root);
      const highStats = measureStage(high.build.root);

      // 規格只有主光 + 1 盞補光（例：lumber_mill）時沒有次要光可省，low = high = 2。
      expect(lowStats.dynamicLights).toBe(2);
      if (highStats.dynamicLights > 2) {
        expect(lowStats.dynamicLights).toBeLessThan(highStats.dynamicLights);
      } else {
        expect(lowStats.dynamicLights).toBe(highStats.dynamicLights);
      }
      expect(lowStats.shadowCastingLights).toBe(1);
      expect(lowStats.shadowCastingLights).toBe(highStats.shadowCastingLights);

      const names = dynamicLightNames(low.build.root);
      expect(names).toContain(LOW_CORE_ACCENT[id]);
      const shadowLights: Light[] = [];
      low.build.root.traverse((obj) => {
        if (obj instanceof Light && obj.castShadow) shadowLights.push(obj);
      });
      expect(shadowLights).toHaveLength(1);
      expect(names).toContain(shadowLights[0]!.name);

      low.build.tracker.disposeAll();
      high.build.tracker.disposeAll();
    });
  }
});

describe('low 畫質降載：update／onCombatEvent 對省略光源 null-safe', () => {
  const sampleEvents = makeSampleCombatEvents();

  for (const id of STAGE_IDS as readonly StageId[]) {
    it(`${id}：low 連跑 600 幀、大 dt 與各類戰鬥事件不拋錯且無 NaN`, () => {
      const { build: b } = build(id, 'low');

      expect(() => {
        for (let frame = 0; frame < 600; frame++) {
          b.update(1 / 60);
        }
        b.update(5);
        b.update(0);
        b.update(-0.5);
        b.update(Number.NaN);
      }).not.toThrow();

      for (const ev of sampleEvents) {
        expect(() => b.onCombatEvent?.(ev)).not.toThrow();
        expect(() => b.update(1 / 60)).not.toThrow();
      }
      for (let frame = 0; frame < 60; frame++) {
        b.update(1 / 60);
      }

      b.root.updateMatrixWorld(true);
      b.root.traverse((obj) => {
        for (const v of obj.position.toArray()) expect(Number.isFinite(v)).toBe(true);
        for (const v of obj.rotation.toArray().slice(0, 3)) expect(Number.isFinite(v as number)).toBe(true);
        if (obj instanceof Light) {
          expect(Number.isFinite(obj.intensity)).toBe(true);
        }
        if (obj instanceof Points) {
          const pos = obj.geometry.attributes.position;
          if (pos) {
            for (let i = 0; i < pos.array.length; i++) {
              expect(Number.isFinite(pos.array[i])).toBe(true);
            }
          }
        }
        if (obj instanceof InstancedMesh) {
          for (let i = 0; i < obj.instanceMatrix.array.length; i++) {
            expect(Number.isFinite(obj.instanceMatrix.array[i])).toBe(true);
          }
        }
      });

      b.tracker.disposeAll();
    });
  }
});

describe('low 畫質降載：粒子數', () => {
  for (const id of STAGE_IDS as readonly StageId[]) {
    it(`${id}：low 粒子 ≤ 0.3 × high（舊倍率 0.4），且 low < medium < high`, () => {
      const counts = {} as Record<QualityTier, number>;
      for (const tier of ['low', 'medium', 'high'] as const) {
        const { build: b } = build(id, tier);
        counts[tier] = countStageParticles(b.root);
        b.tracker.disposeAll();
      }
      expect(counts.low).toBeGreaterThan(0);
      expect(counts.low).toBeLessThanOrEqual(Math.ceil(counts.high * 0.3));
      expect(counts.low).toBeLessThan(counts.medium);
      expect(counts.medium).toBeLessThan(counts.high);
    });
  }
});
