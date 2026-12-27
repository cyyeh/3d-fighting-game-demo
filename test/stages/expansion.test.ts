/**
 * 12 張場地整合守門（新增 8 場地規格 src/stages/EXPANSION_SPEC.md §3–§5 ＋ 全場地共通紅線）。
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DataTexture,
  DirectionalLight,
  Group,
  Light,
  Material,
  Mesh,
  PointLight,
  Points,
  RectAreaLight,
  SpotLight,
  type Object3D,
} from 'three';
import { STAGES } from '../../src/data/stages';
import {
  EXPANSION_STAGE_IDS,
  STAGE_IDS,
  type ExpansionStageId,
  type StageId,
} from '../../src/types/combat';
import { OCCLUDER_USERDATA_KEY } from '../../src/types/stage';
import { STAGE_CONTRACTS, buildStage, measureStage } from '../../src/stages/index';
import { kelvinToColor } from '../../src/stages/common/lighting';
import { collectMaterialTextures } from '../../src/stages/common/resources';
import {
  RecordingTextureSource,
  STAGES_LICENSE_FILE,
  STAGES_SRC_DIR,
  licenseIdsForPaths,
  parseStageLicenses,
  walkFiles,
} from './helpers';

const STAGE_SOURCE_FILES: Readonly<Record<StageId, string>> = {
  kitchen: 'kitchen.ts',
  warehouse: 'warehouse.ts',
  operating_room: 'operatingRoom.ts',
  construction_site: 'constructionSite.ts',
  subway_station: 'subwayStation.ts',
  auto_garage: 'autoGarage.ts',
  substation: 'substation.ts',
  night_market: 'nightMarket.ts',
  boxing_gym: 'boxingGym.ts',
  coffee_roastery: 'coffeeRoastery.ts',
  lumber_mill: 'lumberMill.ts',
  chemistry_lab: 'chemistryLab.ts',
};

/** EXPANSION_SPEC.md §3：主光、核心光（low 保留）與次要光名稱。 */
const EXPANSION_LIGHTS: Readonly<Record<ExpansionStageId, { key: string; core: string; secondary: readonly string[] }>> = {
  subway_station: { key: 'subway_key_ceiling_spot', core: 'subway_train_headlight_spot', secondary: ['subway_gate_sensor_light'] },
  auto_garage: { key: 'garage_key_work_spot', core: 'garage_beacon_amber_spot', secondary: ['garage_toolwall_led_light'] },
  substation: { key: 'substation_key_ceiling_spot', core: 'substation_arc_flash_light', secondary: ['substation_panel_status_light'] },
  night_market: { key: 'market_key_lamp_spot', core: 'market_neon_pink_light', secondary: ['market_neon_cyan_light'] },
  boxing_gym: { key: 'boxing_key_truss_spot', core: 'boxing_red_corner_spot', secondary: ['boxing_blue_corner_spot'] },
  coffee_roastery: { key: 'roastery_key_skylight_sun', core: 'roastery_roaster_fire_light', secondary: ['roastery_bar_pendant_light'] },
  lumber_mill: { key: 'mill_key_side_sun', core: 'mill_saw_work_light', secondary: [] },
  chemistry_lab: { key: 'lab_key_cleanroom_spot', core: 'lab_reagent_glow_light', secondary: ['lab_fumehood_blue_light'] },
};

/** EXPANSION_SPEC.md §5：新增場地單張配額（high 畫質）。 */
const EXPANSION_QUOTA = {
  triangles: 60_000,
  drawCalls: 70,
  particles: 1_200,
  fileBytes: 6 * 1024 * 1024,
  proceduralTextureSize: 512,
} as const;

function dynamicLights(root: Object3D): Light[] {
  const out: Light[] = [];
  root.traverse((o) => {
    if (o instanceof PointLight || o instanceof SpotLight || o instanceof DirectionalLight || o instanceof RectAreaLight) {
      out.push(o);
    }
  });
  return out;
}

function particleCount(root: Object3D): number {
  let n = 0;
  root.traverse((o) => {
    if (o instanceof Points) n += o.geometry.attributes.position?.count ?? 0;
  });
  return n;
}

function materialsOf(obj: Mesh | Points): Material[] {
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  return mats.filter((m): m is Material => m instanceof Material);
}

describe('新增 8 場地：光源命名、型別與色溫符合 EXPANSION_SPEC §3', () => {
  for (const id of EXPANSION_STAGE_IDS) {
    it(`${id}：high 光源集合 = 主光 + 核心光 + 次要光；low 只剩主光 + 核心光`, () => {
      const spec = STAGES[id].lighting;
      const names = EXPANSION_LIGHTS[id];
      const high = buildStage(id, { quality: 'high', textures: new RecordingTextureSource() });
      const highLights = dynamicLights(high.root);
      expect(highLights.map((l) => l.name).sort()).toEqual([names.key, names.core, ...names.secondary].sort());
      expect(highLights).toHaveLength(1 + spec.accents.reduce((sum, a) => sum + a.count, 0));

      const key = highLights.find((l) => l.name === names.key)!;
      expect(key.castShadow).toBe(true);
      expect(key).toBeInstanceOf(spec.key.type === 'spot' ? SpotLight : DirectionalLight);
      expect(key.color.equals(kelvinToColor(spec.key.colorTemperatureK))).toBe(true);
      for (const l of highLights) if (l !== key) expect(l.castShadow, l.name).toBe(false);
      high.tracker.disposeAll();

      const low = buildStage(id, { quality: 'low', textures: new RecordingTextureSource() });
      expect(dynamicLights(low.root).map((l) => l.name).sort()).toEqual([names.key, names.core].sort());
      low.tracker.disposeAll();
    });
  }
});

describe('新增 8 場地：單張配額（EXPANSION_SPEC §5）與遮擋扇區嚴格不透明', () => {
  for (const id of EXPANSION_STAGE_IDS) {
    it(`${id}：三角面／draw call／粒子／檔案量／程序化貼圖邊長皆在配額內`, () => {
      const build = buildStage(id, { quality: 'high', textures: new RecordingTextureSource() });
      const stats = measureStage(build.root);
      expect(stats.triangles).toBeLessThanOrEqual(EXPANSION_QUOTA.triangles);
      expect(stats.drawCalls).toBeLessThanOrEqual(EXPANSION_QUOTA.drawCalls);
      expect(particleCount(build.root)).toBeLessThanOrEqual(EXPANSION_QUOTA.particles);
      expect(STAGE_CONTRACTS[id].measured.fileBytes).toBeLessThanOrEqual(EXPANSION_QUOTA.fileBytes);

      const dataTextures = new Set<DataTexture>();
      build.root.traverse((o) => {
        if (o instanceof Mesh || o instanceof Points) {
          for (const m of materialsOf(o)) {
            for (const t of collectMaterialTextures(m)) if (t instanceof DataTexture) dataTextures.add(t);
          }
        }
      });
      if (build.background instanceof DataTexture) dataTextures.add(build.background);
      expect(dataTextures.size).toBeGreaterThan(0);
      for (const t of dataTextures) {
        expect(Math.max(t.image.width, t.image.height), t.name).toBeLessThanOrEqual(EXPANSION_QUOTA.proceduralTextureSize);
      }
      build.tracker.disposeAll();
    });

    it(`${id}：8 個遮擋扇區的材質一律 transparent=false、depthWrite=true、opacity=1（淡出交給 occlusion.ts）`, () => {
      const build = buildStage(id, { quality: 'high', textures: new RecordingTextureSource() });
      const sectors: Group[] = [];
      build.root.traverse((o) => {
        if (o instanceof Group && o.userData[OCCLUDER_USERDATA_KEY] === true) sectors.push(o);
      });
      expect(sectors).toHaveLength(8);
      for (const sector of sectors) {
        sector.traverse((o) => {
          if (!(o instanceof Mesh)) return;
          for (const m of materialsOf(o)) {
            expect(m.transparent, `${sector.name}/${o.name}`).toBe(false);
            expect(m.depthWrite, `${sector.name}/${o.name}`).toBe(true);
            expect(m.opacity, `${sector.name}/${o.name}`).toBe(1);
          }
        });
      }
      build.tracker.disposeAll();
    });
  }
});

describe('12 張場地：low 畫質陰影降載', () => {
  for (const id of STAGE_IDS) {
    it(`${id}：low 場地網格零 castShadow，僅陰影主光保留（陰影貼圖 1024）`, () => {
      const low = buildStage(id, { quality: 'low', textures: new RecordingTextureSource() });
      const casters: string[] = [];
      low.root.traverse((o) => {
        if (o instanceof Mesh && o.castShadow) casters.push(o.name || o.type);
      });
      expect(casters).toEqual([]);
      const shadowLights = dynamicLights(low.root).filter((l) => l.castShadow);
      expect(shadowLights).toHaveLength(1);
      const shadow = (shadowLights[0] as SpotLight | DirectionalLight).shadow;
      expect(shadow.mapSize.x).toBe(1024);
      low.tracker.disposeAll();
    });
  }
});

describe('12 張場地：契約與授權一致性', () => {
  it('STAGE_CONTRACTS.licenseRefs 恰為實際請求貼圖所屬授權 + STG-PROC（不多列、不漏列）', () => {
    const licenses = parseStageLicenses(readFileSync(STAGES_LICENSE_FILE, 'utf8'));
    for (const id of STAGE_IDS) {
      const recorder = new RecordingTextureSource();
      const build = buildStage(id, { quality: 'high', textures: recorder });
      const derived = [...licenseIdsForPaths(licenses, recorder.uniquePaths), 'STG-PROC'].sort();
      expect([...STAGE_CONTRACTS[id].licenseRefs].sort(), id).toEqual(derived);
      build.tracker.disposeAll();
    }
  });

  it('暫時 fallback 已移除：src/stages 與 test/stages 無 12-expansion 暫借標記，expansionFallback.ts 不存在', () => {
    // 動態組字串，避免本檔自身命中
    const todoTag = ['TODO', '(12-expansion)'].join('');
    const fallbackImport = new RegExp(['from ', "'[^']*", 'expansion', "Fallback'"].join(''));
    expect(existsSync(join(STAGES_SRC_DIR, 'expansionFallback.ts'))).toBe(false);
    const files = [...walkFiles(STAGES_SRC_DIR), ...walkFiles(join(STAGES_SRC_DIR, '../../test/stages'))].filter((p) =>
      p.endsWith('.ts'),
    );
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      expect(content.includes(todoTag), file).toBe(false);
      expect(fallbackImport.test(content), file).toBe(false);
    }
  });
});

describe('12 張場地：原始碼靜態守門', () => {
  it('src/stages 禁用 Math.random（決定性 measured）', () => {
    for (const file of walkFiles(STAGES_SRC_DIR).filter((p) => p.endsWith('.ts'))) {
      expect(readFileSync(file, 'utf8'), file).not.toMatch(/Math\.random\s*\(/);
    }
  });

  for (const id of STAGE_IDS) {
    it(`${id}：update(dt) 本體零配置（無 new／閉包／樣板字串／陣列複製），開頭 dt 防護`, () => {
      const src = readFileSync(join(STAGES_SRC_DIR, STAGE_SOURCE_FILES[id]), 'utf8');
      const start = src.indexOf('const update = (rawDt: number): void => {');
      expect(start, `${id} 找不到 update 定義`).toBeGreaterThanOrEqual(0);
      const end = src.indexOf('\n  };\n', start);
      expect(end).toBeGreaterThan(start);
      const body = src.slice(src.indexOf('{', start) + 1, end);
      expect(body).toMatch(/if \(!Number\.isFinite\(rawDt\) \|\| rawDt <= 0\) return;/);
      expect(body).toMatch(/Math\.min\(rawDt, 0\.1\)/);
      const forbidden: Array<[RegExp, string]> = [
        [/\bnew\s+[A-Za-z_]/, 'new'],
        [/=>/, '閉包'],
        [/`/, '樣板字串'],
        [/\.(map|filter|slice|concat|forEach|reduce|flatMap)\(/, '陣列配置方法'],
        [/\.\.\./, '展開運算子'],
        [/\bclone\(\)/, 'clone()'],
        [/Array\.from|Object\.assign|JSON\./, '物件配置'],
      ];
      for (const [re, label] of forbidden) {
        expect(re.test(body), `${id} update() 含 ${label}`).toBe(false);
      }
    });
  }
});
