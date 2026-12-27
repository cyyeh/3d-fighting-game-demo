import { describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  DirectionalLight,
  Group,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  SpotLight,
  Texture,
  type Scene,
  type WebGLRenderer,
} from 'three';
import { ResourceTracker } from '../../src/stages/common/resources';
import { createStageSceneWith, type BakeEnvFn } from '../../src/stages/index';
import { STAGE_IDS } from '../../src/types/combat';
import { RecordingTextureSource } from './helpers';

const FAKE_RENDERER = {} as unknown as WebGLRenderer;

interface BakeLedger {
  bake: BakeEnvFn;
  textures: Texture[];
  handleDisposes: number[];
  textureDisposes: number[];
  scenes: Scene[];
  failNext: boolean;
}

function makeBakeLedger(): BakeLedger {
  const ledger: BakeLedger = {
    textures: [],
    handleDisposes: [],
    textureDisposes: [],
    scenes: [],
    failNext: false,
    bake: (_renderer, envScene) => {
      if (ledger.failNext) {
        ledger.failNext = false;
        throw new Error('context lost during bake');
      }
      const index = ledger.textures.length;
      const texture = new Texture();
      ledger.textures.push(texture);
      ledger.handleDisposes.push(0);
      ledger.textureDisposes.push(0);
      ledger.scenes.push(envScene);
      texture.addEventListener('dispose', () => {
        ledger.textureDisposes[index]! += 1;
      });
      return {
        texture,
        dispose: () => {
          ledger.handleDisposes[index]! += 1;
        },
      };
    },
  };
  return ledger;
}

describe('ResourceTracker 釋放實例緩衝與陰影貼圖', () => {
  it('disposeAll 呼叫 InstancedMesh.dispose 與 castShadow 燈光的 shadow.dispose，且只一次', () => {
    const tracker = new ResourceTracker();
    const geometry = new BoxGeometry(1, 1, 1);
    const material = new MeshStandardMaterial();
    const mesh = new InstancedMesh(geometry, material, 6);
    const key = new SpotLight();
    key.castShadow = true;
    const fill = new DirectionalLight();
    fill.castShadow = false;

    let meshDisposes = 0;
    let geometryDisposes = 0;
    mesh.addEventListener('dispose', () => {
      meshDisposes += 1;
    });
    geometry.addEventListener('dispose', () => {
      geometryDisposes += 1;
    });
    const keyShadow = vi.spyOn(key.shadow, 'dispose');
    const fillShadow = vi.spyOn(fill.shadow, 'dispose');

    const root = new Group();
    root.add(mesh, key, fill);
    tracker.trackObject(root);
    tracker.disposeAll();

    expect(meshDisposes).toBe(1);
    expect(geometryDisposes).toBe(1);
    expect(keyShadow).toHaveBeenCalledTimes(1);
    expect(fillShadow).not.toHaveBeenCalled();

    tracker.disposeAll();
    expect(meshDisposes).toBe(1);
    expect(geometryDisposes).toBe(1);
    expect(keyShadow).toHaveBeenCalledTimes(1);
  });
});

describe('場地 envMap 重建（webglcontextrestored）', () => {
  for (const id of STAGE_IDS) {
    it(`${id}：重建 N 次只留最新一份，dispose 後 renderTarget／貼圖釋放次數 = 建立次數`, async () => {
      const ledger = makeBakeLedger();
      const instance = await createStageSceneWith(
        id,
        { renderer: FAKE_RENDERER, quality: 'low' },
        { textures: new RecordingTextureSource(), bakeEnv: ledger.bake },
      );
      expect(instance.envMap).toBe(ledger.textures[0]);

      // 每次重烘用同一個保留的 envScene，且烘焙後 envScene 的 GPU 資源已釋放（dispose 事件）但場景圖仍在。
      const envScene = ledger.scenes[0]!;
      const envGeometries: number[] = [];
      envScene.traverse((obj) => {
        if (obj instanceof Mesh) {
          const index = envGeometries.length;
          envGeometries.push(0);
          obj.geometry.addEventListener('dispose', () => {
            envGeometries[index]! += 1;
          });
        }
      });
      expect(envGeometries.length).toBeGreaterThan(0);

      for (let round = 1; round <= 3; round += 1) {
        const texture = instance.rebuildEnvironment(FAKE_RENDERER);
        expect(texture).toBe(ledger.textures[round]);
        expect(instance.envMap).toBe(ledger.textures[round]);
        expect(ledger.scenes[round]).toBe(envScene);
        expect(envScene.children.length).toBeGreaterThan(0);
        // 舊的一份已釋放各一次，最新一份還沒釋放。
        for (let older = 0; older < round; older += 1) {
          expect(ledger.handleDisposes[older]).toBe(1);
          expect(ledger.textureDisposes[older]).toBe(1);
        }
        expect(ledger.handleDisposes[round]).toBe(0);
        expect(ledger.textureDisposes[round]).toBe(0);
      }
      for (const count of envGeometries) expect(count).toBe(3);

      instance.dispose();
      expect(ledger.textures).toHaveLength(4);
      expect(ledger.handleDisposes).toEqual([1, 1, 1, 1]);
      expect(ledger.textureDisposes).toEqual([1, 1, 1, 1]);
      expect(envScene.children).toHaveLength(0);
      expect(instance.envMap).toBeNull();

      // dispose 後 no-op：不再烘焙、回傳 null、重複 dispose 不重複釋放。
      expect(instance.rebuildEnvironment(FAKE_RENDERER)).toBeNull();
      instance.dispose();
      expect(ledger.textures).toHaveLength(4);
      expect(ledger.handleDisposes).toEqual([1, 1, 1, 1]);
      expect(ledger.textureDisposes).toEqual([1, 1, 1, 1]);
    });
  }

  it('重烘失敗時保留舊貼圖、不丟錯，之後仍可成功重建', async () => {
    const ledger = makeBakeLedger();
    const instance = await createStageSceneWith(
      'kitchen',
      { renderer: FAKE_RENDERER, quality: 'medium' },
      { textures: new RecordingTextureSource(), bakeEnv: ledger.bake },
    );
    const first = instance.envMap;
    ledger.failNext = true;
    expect(() => instance.rebuildEnvironment(FAKE_RENDERER)).not.toThrow();
    expect(instance.envMap).toBe(first);
    expect(ledger.handleDisposes[0]).toBe(0);

    expect(instance.rebuildEnvironment(FAKE_RENDERER)).toBe(ledger.textures[1]);
    expect(ledger.handleDisposes[0]).toBe(1);
    instance.dispose();
    expect(ledger.handleDisposes).toEqual([1, 1]);
    expect(ledger.textureDisposes).toEqual([1, 1]);
  });

  it('重複開戰（建立→重建→dispose）輪過全部 12 張場地：GPU 釋放次數與建立次數完全相等', async () => {
    const ledger = makeBakeLedger();
    for (let match = 0; match < STAGE_IDS.length; match += 1) {
      const instance = await createStageSceneWith(
        STAGE_IDS[match % STAGE_IDS.length]!,
        { renderer: FAKE_RENDERER, quality: 'low' },
        { textures: new RecordingTextureSource(), bakeEnv: ledger.bake },
      );
      if (match % 2 === 0) instance.rebuildEnvironment(FAKE_RENDERER);
      instance.dispose();
    }
    // 每場 1 次建立烘焙 + 偶數場 1 次重烘
    expect(ledger.textures).toHaveLength(STAGE_IDS.length + Math.ceil(STAGE_IDS.length / 2));
    expect(ledger.handleDisposes.every((count) => count === 1)).toBe(true);
    expect(ledger.textureDisposes.every((count) => count === 1)).toBe(true);
  });
});
