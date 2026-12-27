import { describe, expect, it, vi } from 'vitest';
import {
  DirectionalLight,
  InstancedMesh,
  Light,
  Material,
  Mesh,
  MeshStandardMaterial,
  Points,
  Scene,
  SpotLight,
  Texture,
  type WebGLRenderer,
} from 'three';
import { STAGES } from '../../src/data/stages';
import { QUALITY_TIERS } from '../../src/types/assets';
import { STAGE_IDS, type CombatEvent, type StageId } from '../../src/types/combat';
import {
  ARENA_GEOMETRY,
  CAMERA_CLEARANCE,
  STAGE_PERF_BUDGET,
} from '../../src/types/stage';
import {
  STAGE_CONTRACTS,
  buildStage,
  createStageSceneWith,
  measureStage,
  type BakeEnvFn,
} from '../../src/stages/index';
import { collectMaterialTextures } from '../../src/stages/common/resources';
import { RecordingTextureSource } from './helpers';

const FAKE_RENDERER = {} as unknown as WebGLRenderer;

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

function countStageParticles(root: Scene | Mesh | object): number {
  let total = 0;
  (root as { traverse(cb: (o: unknown) => void): void }).traverse((obj) => {
    if (obj instanceof Points) {
      total += obj.geometry.attributes.position?.count ?? 0;
    }
  });
  return total;
}

describe('場地註冊與契約一致性', () => {
  it('12 張場地皆有 builder 與 STAGE_CONTRACTS，且直接引用共用常數', () => {
    for (const id of STAGE_IDS) {
      const contract = STAGE_CONTRACTS[id];
      expect(contract).toBeDefined();
      expect(contract.stageId).toBe(id);
      expect(contract.arena).toBe(ARENA_GEOMETRY);
      expect(contract.cameraClearance).toBe(CAMERA_CLEARANCE);
      expect(contract.assetBaseUrl).toBe(`assets/stages/${id}/`);
      expect(contract.licenseRefs.length).toBeGreaterThan(0);

      const build = buildStage(id, { quality: 'high', textures: new RecordingTextureSource() });
      expect(build.root.name).toBe(`stage:${id}`);
      expect(build.exposure).toBe(STAGES[id].exposure);
      expect(build.fog).not.toBeNull();
      expect(build.fog!.density).toBeCloseTo(STAGES[id].fog.density, 6);
      build.tracker.disposeAll();
    }
  });
});

describe('效能預算與實測數據驗證', () => {
  for (const id of STAGE_IDS) {
    it(`${id}：measureStage 不超預算且與 STAGE_CONTRACTS.measured 完全一致`, () => {
      const build = buildStage(id, { quality: 'high', textures: new RecordingTextureSource() });
      const measured = measureStage(build.root);
      const contract = STAGE_CONTRACTS[id];
      const spec = STAGES[id];

      expect(measured.triangles).toBeGreaterThan(0);
      expect(measured.triangles).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxTriangles);
      expect(measured.drawCalls).toBeGreaterThan(0);
      expect(measured.drawCalls).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxDrawCalls);

      const expectedLights = 1 + spec.lighting.accents.reduce((sum, a) => sum + a.count, 0);
      expect(measured.dynamicLights).toBe(expectedLights);
      expect(measured.dynamicLights).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxDynamicLights);
      expect(measured.shadowCastingLights).toBe(1);
      expect(measured.shadowCastingLights).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxShadowCastingLights);
      expect(measured.maxTextureSize).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxTextureSize);

      expect(measured).toEqual({
        triangles: contract.measured.triangles,
        drawCalls: contract.measured.drawCalls,
        dynamicLights: contract.measured.dynamicLights,
        shadowCastingLights: contract.measured.shadowCastingLights,
        maxTextureSize: contract.measured.maxTextureSize,
      });

      // 確認唯一陰影主光型別與陰影貼圖尺寸符合規格
      const shadowLights: Light[] = [];
      build.root.traverse((obj) => {
        if (obj instanceof Light && obj.castShadow) {
          shadowLights.push(obj);
        }
      });
      expect(shadowLights).toHaveLength(1);
      const key = shadowLights[0]!;
      if (spec.lighting.key.type === 'spot') {
        expect(key).toBeInstanceOf(SpotLight);
        const spot = key as SpotLight;
        expect(spot.shadow.mapSize.x).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxShadowMapSize);
        expect(spot.shadow.mapSize.y).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxShadowMapSize);
      } else {
        expect(key).toBeInstanceOf(DirectionalLight);
        const dir = key as DirectionalLight;
        expect(dir.shadow.mapSize.x).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxShadowMapSize);
        expect(dir.shadow.mapSize.y).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxShadowMapSize);
      }

      // 粒子容量上限與畫質分級倍率
      const highParticles = countStageParticles(build.root);
      expect(highParticles).toBeGreaterThan(0);
      expect(highParticles).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxAmbientParticles);
      build.tracker.disposeAll();

      const countsByTier: Record<string, number> = {};
      for (const tier of QUALITY_TIERS) {
        const b = buildStage(id, { quality: tier, textures: new RecordingTextureSource() });
        countsByTier[tier] = countStageParticles(b.root);
        let tierShadowSize = 0;
        b.root.traverse((o) => {
          if ((o instanceof SpotLight || o instanceof DirectionalLight) && o.castShadow) {
            tierShadowSize = Math.max(tierShadowSize, o.shadow.mapSize.x, o.shadow.mapSize.y);
          }
        });
        expect(tierShadowSize).toBe(tier === 'low' ? 1024 : 2048);
        b.tracker.disposeAll();
      }
      expect(countsByTier.low!).toBeLessThan(countsByTier.medium!);
      expect(countsByTier.medium!).toBeLessThan(countsByTier.high!);
    });
  }
});

describe('生命週期：dispose 完整釋放與 AbortSignal 取消', () => {
  for (const id of STAGE_IDS) {
    it(`${id}：createStageSceneWith + dispose() 釋放所有 GPU 資源並支援冪等呼叫`, async () => {
      const envTexture = new Texture();
      const envHandleDispose = vi.fn();
      const fakeBakeEnv: BakeEnvFn = vi.fn(() => ({
        texture: envTexture,
        dispose: envHandleDispose,
      }));

      const instance = await createStageSceneWith(
        id,
        { renderer: FAKE_RENDERER, quality: 'medium' },
        { textures: new RecordingTextureSource(), bakeEnv: fakeBakeEnv },
      );

      expect(fakeBakeEnv).toHaveBeenCalledTimes(1);
      expect(instance.stageId).toBe(id);
      expect(instance.envMap).toBe(envTexture);

      // 模擬整合層掛載到 Scene
      const hostScene = new Scene();
      hostScene.add(instance.root);
      expect(instance.root.parent).toBe(hostScene);

      // 對 root 內所有 geometry / material / texture、background 貼圖與 envMap 監聽 dispose 事件
      const disposedGeo = new Map<object, number>();
      const disposedMat = new Map<object, number>();
      const disposedTex = new Map<object, number>();

      const watch = (target: { addEventListener(t: 'dispose', cb: () => void): void }, map: Map<object, number>) => {
        if (map.has(target)) return;
        map.set(target, 0);
        target.addEventListener('dispose', () => {
          map.set(target, (map.get(target) ?? 0) + 1);
        });
      };

      instance.root.traverse((obj) => {
        if (obj instanceof Mesh || obj instanceof Points) {
          if (obj.geometry) watch(obj.geometry, disposedGeo);
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            if (m instanceof Material) {
              watch(m, disposedMat);
              for (const t of collectMaterialTextures(m)) {
                watch(t, disposedTex);
              }
            }
          }
        }
      });
      if (instance.background instanceof Texture) {
        watch(instance.background, disposedTex);
      }
      watch(envTexture, disposedTex);

      expect(disposedGeo.size).toBeGreaterThan(0);
      expect(disposedMat.size).toBeGreaterThan(0);
      expect(disposedTex.size).toBeGreaterThan(0);

      // 首次 dispose
      instance.dispose();

      expect(instance.root.parent).toBeNull();
      expect(envHandleDispose).toHaveBeenCalledTimes(1);
      for (const [, count] of disposedGeo) expect(count).toBe(1);
      for (const [, count] of disposedMat) expect(count).toBe(1);
      for (const [, count] of disposedTex) expect(count).toBe(1);

      // 重複呼叫 dispose 不拋錯且不重複釋放
      expect(() => instance.dispose()).not.toThrow();
      expect(envHandleDispose).toHaveBeenCalledTimes(1);
      for (const [, count] of disposedGeo) expect(count).toBe(1);
      for (const [, count] of disposedMat) expect(count).toBe(1);
      for (const [, count] of disposedTex) expect(count).toBe(1);
    });
  }

  it('預先 abort 的 AbortSignal 會立即 reject 且不呼叫 bakeEnv 或殘留資源', async () => {
    for (const id of STAGE_IDS) {
      const controller = new AbortController();
      controller.abort();
      const bakeSpy = vi.fn(() => ({ texture: new Texture(), dispose: vi.fn() }));
      const texSource = new RecordingTextureSource();

      await expect(
        createStageSceneWith(
          id,
          { renderer: FAKE_RENDERER, quality: 'low', signal: controller.signal },
          { textures: texSource, bakeEnv: bakeSpy },
        ),
      ).rejects.toThrow();

      expect(bakeSpy).not.toHaveBeenCalled();
      expect(texSource.requests).toHaveLength(0);
    }
  });

  it('bakeEnv 失敗時自動釋放已建立的場地資源', async () => {
    const texSource = new RecordingTextureSource();
    const failingBake: BakeEnvFn = () => {
      throw new Error('WebGL context lost');
    };
    const disposedTextures: string[] = [];
    const trackingSource = {
      load(relPath: string, colorSpace: 'srgb' | 'linear'): Texture {
        const t = texSource.load(relPath, colorSpace);
        t.addEventListener('dispose', () => disposedTextures.push(relPath));
        return t;
      },
    };

    await expect(
      createStageSceneWith(
        'kitchen',
        { renderer: FAKE_RENDERER, quality: 'medium' },
        { textures: trackingSource, bakeEnv: failingBake },
      ),
    ).rejects.toThrow('WebGL context lost');

    expect(disposedTextures.length).toBeGreaterThan(0);
  });

  it('非同步載入中途 abort 會 reject 並釋放已建立的貼圖與暫存 envScene', async () => {
    const controller = new AbortController();
    const inner = new RecordingTextureSource();
    const disposedTextures = new Set<string>();
    const bakeSpy = vi.fn(() => ({ texture: new Texture(), dispose: vi.fn() }));

    const asyncSource = {
      load(relPath: string, colorSpace: 'srgb' | 'linear'): Texture {
        const tex = inner.load(relPath, colorSpace);
        tex.addEventListener('dispose', () => disposedTextures.add(relPath));
        return tex;
      },
      waitAll(signal?: AbortSignal): Promise<void> {
        return new Promise<void>((_, reject) => {
          signal?.addEventListener(
            'abort',
            () => {
              const err = new Error('aborted mid-load');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true },
          );
          controller.abort();
        });
      },
    };

    await expect(
      createStageSceneWith(
        'warehouse',
        { renderer: FAKE_RENDERER, quality: 'medium', signal: controller.signal },
        { textures: asyncSource, bakeEnv: bakeSpy },
      ),
    ).rejects.toThrow();

    expect(bakeSpy).not.toHaveBeenCalled();
    expect(disposedTextures.size).toBe(inner.uniquePaths.size);
  });

  it('烘焙 envMap 後立即釋放 envScene 的 GPU 幾何與材質，但保留場景圖供 context 恢復重烘；dispose 後清空', async () => {
    let envSceneRef: Scene | null = null;
    const envGeoDisposed: boolean[] = [];
    const envMatDisposed: boolean[] = [];

    const fakeBakeEnv: BakeEnvFn = (_renderer, envScene) => {
      envSceneRef = envScene;
      envScene.traverse((obj) => {
        if (obj instanceof Mesh) {
          let gDone = false;
          obj.geometry.addEventListener('dispose', () => {
            gDone = true;
            envGeoDisposed.push(gDone);
          });
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const m of mats) {
            m.addEventListener('dispose', () => envMatDisposed.push(true));
          }
        }
      });
      return { texture: new Texture(), dispose: vi.fn() };
    };

    const instance = await createStageSceneWith(
      'construction_site',
      { renderer: FAKE_RENDERER, quality: 'medium' },
      { textures: new RecordingTextureSource(), bakeEnv: fakeBakeEnv },
    );

    expect(envSceneRef).not.toBeNull();
    expect(envSceneRef!.children.length).toBeGreaterThan(0);
    expect(envGeoDisposed.length).toBeGreaterThan(0);
    expect(envMatDisposed.length).toBeGreaterThan(0);

    instance.dispose();
    expect(envSceneRef!.children).toHaveLength(0);
  });
});

describe('環境動態 update(dt) 與 onCombatEvent 穩定性', () => {
  const sampleEvents = makeSampleCombatEvents();

  for (const id of STAGE_IDS as readonly StageId[]) {
    it(`${id}：連跑 600 幀、大 dt 跳幀與各類戰鬥事件後無 NaN 且粒子數不超限`, () => {
      const build = buildStage(id, { quality: 'high', textures: new RecordingTextureSource() });
      const initialParticles = countStageParticles(build.root);

      for (let frame = 0; frame < 600; frame++) {
        build.update(1 / 60);
      }
      // 異常大 dt、0、負值、NaN 皆須安全處理
      build.update(5);
      build.update(0);
      build.update(-0.5);
      build.update(Number.NaN);

      for (const ev of sampleEvents) {
        expect(() => build.onCombatEvent?.(ev)).not.toThrow();
        build.update(1 / 60);
      }
      for (let frame = 0; frame < 60; frame++) {
        build.update(1 / 60);
      }

      // 驗證粒子數未超限且全數頂點、矩陣與光源強度無 NaN / Infinity
      expect(countStageParticles(build.root)).toBe(initialParticles);
      expect(initialParticles).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxAmbientParticles);

      build.root.updateMatrixWorld(true);
      build.root.traverse((obj) => {
        for (const v of obj.position.toArray()) expect(Number.isFinite(v)).toBe(true);
        for (const v of obj.rotation.toArray().slice(0, 3)) expect(Number.isFinite(v as number)).toBe(true);
        for (const v of obj.scale.toArray()) expect(Number.isFinite(v)).toBe(true);

        if (obj instanceof Light) {
          expect(Number.isFinite(obj.intensity)).toBe(true);
        }
        if (obj instanceof Points) {
          const pos = obj.geometry.attributes.position;
          const col = obj.geometry.attributes.color;
          if (pos) {
            for (let i = 0; i < pos.array.length; i++) {
              expect(Number.isFinite(pos.array[i])).toBe(true);
            }
          }
          if (col) {
            for (let i = 0; i < col.array.length; i++) {
              expect(Number.isFinite(col.array[i])).toBe(true);
            }
          }
        }
        if (obj instanceof InstancedMesh) {
          for (let i = 0; i < obj.instanceMatrix.array.length; i++) {
            expect(Number.isFinite(obj.instanceMatrix.array[i])).toBe(true);
          }
        }
      });

      build.tracker.disposeAll();
    });
  }

  it('積水／油漬反光材質 roughness 設為 1，避免與絕對粗糙度貼圖重複相乘', () => {
    const cases: Array<{ id: StageId; meshName: string }> = [
      { id: 'warehouse', meshName: 'warehouse_floor_puddles' },
      { id: 'kitchen', meshName: 'kitchen_floor_oil_patches' },
    ];
    for (const { id, meshName } of cases) {
      const build = buildStage(id, { quality: 'high', textures: new RecordingTextureSource() });
      const target = build.root.getObjectByName(meshName);
      expect(target).toBeInstanceOf(Mesh);
      const mat = (target as Mesh).material;
      expect(mat).toBeInstanceOf(MeshStandardMaterial);
      const std = mat as MeshStandardMaterial;
      expect(std.roughnessMap).not.toBeNull();
      expect(std.roughness).toBe(1);
      build.tracker.disposeAll();
    }
  });
});
