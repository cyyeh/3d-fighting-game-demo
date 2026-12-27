import { describe, expect, it } from 'vitest';
import {
  BoxGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Vector3,
  type Object3D,
} from 'three';
import { createOcclusionFader, rayHitsBeforeTarget } from '../../src/render/occlusion';
import { OCCLUDER_USERDATA_KEY } from '../../src/types/stage';

describe('遮擋淡出', () => {
  it('射線被扇區擋住時降到 0.15 並關掉 depthWrite，離開後還原', () => {
    const root = new Group();
    const sector = new Group();
    sector.userData[OCCLUDER_USERDATA_KEY] = true;
    const material = new MeshBasicMaterial({ transparent: true, opacity: 1, depthWrite: true });
    const wall = new Mesh(new BoxGeometry(4, 3, 0.4), material);
    wall.position.set(0, 1.5, 4);
    sector.add(wall);
    root.add(sector);
    root.updateMatrixWorld(true);

    const fader = createOcclusionFader(root);
    fader.update({ x: 0, y: 1.5, z: 9 }, [{ x: 0, y: 1.2, z: 0 }], 1 / 60);
    expect(material.opacity).toBeLessThan(1);
    expect(material.opacity).toBeGreaterThan(0.5);
    expect(material.depthWrite).toBe(false);
    for (let step = 0; step < 40; step += 1) {
      fader.update({ x: 0, y: 1.5, z: 9 }, [{ x: 0, y: 1.2, z: 0 }], 1 / 30);
    }
    expect(material.opacity).toBeCloseTo(0.15, 1);

    for (let step = 0; step < 40; step += 1) {
      fader.update({ x: 0, y: 1.5, z: 2 }, [{ x: 0, y: 1.2, z: 0 }], 1 / 30);
    }
    expect(material.opacity).toBeCloseTo(1, 1);
    expect(material.depthWrite).toBe(true);

    fader.dispose();
    fader.dispose();
    wall.geometry.dispose();
    material.dispose();
  });

  it('命中距離的判斷留有間隙', () => {
    expect(rayHitsBeforeTarget(2, 5)).toBe(true);
    expect(rayHitsBeforeTarget(4.9, 5)).toBe(false);
    expect(new Vector3(0, 1, 0).y).toBe(1);
  });
});

function makeSectorRing(count: number): { root: Group; materials: MeshStandardMaterial[]; walls: Mesh[] } {
  const root = new Group();
  const materials: MeshStandardMaterial[] = [];
  const walls: Mesh[] = [];
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    const sector = new Group();
    sector.userData[OCCLUDER_USERDATA_KEY] = true;
    const material = new MeshStandardMaterial({ color: 0x888888 });
    const wall = new Mesh(new BoxGeometry(6, 4, 0.4), material);
    wall.position.set(Math.sin(angle) * 15, 2, Math.cos(angle) * 15);
    wall.rotation.y = angle;
    sector.add(wall);
    root.add(sector);
    materials.push(material);
    walls.push(wall);
  }
  return { root, materials, walls };
}

describe('遮擋扇區按需透明（Early-Z）與射線粗篩', () => {
  it('常態不透明；只在開始淡出與完全還原兩個轉換幀切 transparent 並各設一次 needsUpdate', () => {
    const { root, materials } = makeSectorRing(8);
    const front = materials[0]!;
    expect(front.transparent).toBe(false);
    expect(front.depthWrite).toBe(true);
    const fader = createOcclusionFader(root);
    const version0 = front.version;

    // 鏡頭在 +Z 牆外、看向中心：擋住。
    const blockedOrigin = { x: 0, y: 2.5, z: 18 };
    const clearOrigin = { x: 0, y: 2.5, z: 8 };
    const chest = [{ x: 0, y: 1.15, z: 0 }];
    fader.update(blockedOrigin, chest, 1 / 60);
    expect(front.transparent).toBe(true);
    expect(front.depthWrite).toBe(false);
    expect(front.version).toBe(version0 + 1);
    for (let i = 0; i < 30; i += 1) fader.update(blockedOrigin, chest, 1 / 60);
    expect(front.opacity).toBeCloseTo(0.15, 2);
    // 淡出中只改 opacity（uniform），不再觸發 program 重取。
    expect(front.version).toBe(version0 + 1);

    for (let i = 0; i < 60; i += 1) fader.update(clearOrigin, chest, 1 / 60);
    expect(front.opacity).toBe(1);
    expect(front.transparent).toBe(false);
    expect(front.depthWrite).toBe(true);
    expect(front.version).toBe(version0 + 2);
    for (let i = 0; i < 10; i += 1) fader.update(clearOrigin, chest, 1 / 60);
    expect(front.version).toBe(version0 + 2);

    // 其他扇區從頭到尾沒被碰過。
    for (const other of materials.slice(1)) {
      expect(other.transparent).toBe(false);
      expect(other.version).toBe(0);
    }
    fader.dispose();
  });

  it('原本就半透明的材質（玻璃）淡出時不切 transparent、不設 needsUpdate，還原回原本 opacity', () => {
    const root = new Group();
    const sector = new Group();
    sector.userData[OCCLUDER_USERDATA_KEY] = true;
    const glass = new MeshStandardMaterial({ transparent: true, opacity: 0.3, depthWrite: false });
    const pane = new Mesh(new BoxGeometry(4, 3, 0.1), glass);
    pane.position.set(0, 1.5, 6);
    sector.add(pane);
    root.add(sector);
    const fader = createOcclusionFader(root);
    for (let i = 0; i < 40; i += 1) fader.update({ x: 0, y: 1.5, z: 10 }, [{ x: 0, y: 1.2, z: 0 }], 1 / 30);
    expect(glass.opacity).toBeCloseTo(0.3 * 0.15, 3);
    expect(glass.version).toBe(0);
    fader.restoreAll();
    expect(glass.opacity).toBe(0.3);
    expect(glass.transparent).toBe(true);
    expect(glass.depthWrite).toBe(false);
    expect(glass.version).toBe(0);
    fader.dispose();
  });

  it('射線先以扇區世界包圍盒粗篩：只有射線段穿過的扇區才做網格相交', () => {
    const { root } = makeSectorRing(8);
    const fader = createOcclusionFader(root);
    // 鏡頭在場中央看向雙方：射線段完全在 8 個扇區包圍盒之外。
    fader.update({ x: 0, y: 3, z: 6 }, [{ x: -3.5, y: 1.15, z: 0 }, { x: 3.5, y: 1.15, z: 0 }], 1 / 60);
    expect(fader.stats.candidates).toBe(16);
    expect(fader.stats.meshTests).toBe(0);
    // 鏡頭退到牆外：只有正後方的扇區通過粗篩（並被判定擋住，第二條射線直接略過）。
    fader.update({ x: 0, y: 2.5, z: 18 }, [{ x: -3.5, y: 1.15, z: 0 }, { x: 3.5, y: 1.15, z: 0 }], 1 / 60);
    expect(fader.stats.meshTests).toBeGreaterThanOrEqual(1);
    expect(fader.stats.meshTests).toBeLessThanOrEqual(3);
    fader.dispose();
  });

  it('不在 update 內強制 updateMatrixWorld(true)：只在建立（與 refreshBounds）時更新一次', () => {
    const { root } = makeSectorRing(4);
    let forced = 0;
    const original = root.updateMatrixWorld.bind(root);
    root.updateMatrixWorld = (force?: boolean) => {
      if (force) forced += 1;
      original(force);
    };
    const fader = createOcclusionFader(root);
    expect(forced).toBe(1);
    for (let i = 0; i < 20; i += 1) fader.update({ x: 0, y: 2.5, z: 18 }, [{ x: 0, y: 1.15, z: 0 }], 1 / 60);
    expect(forced).toBe(1);
    fader.refreshBounds();
    expect(forced).toBe(2);
    fader.dispose();
  });

  it('prewarm 以透明狀態編譯扇區材質（用目標場景的光源），之後恢復原狀態；dispose 後與無 compile 時 no-op', () => {
    const { root, materials } = makeSectorRing(3);
    const curtain = new MeshStandardMaterial({ side: DoubleSide });
    const curtainMesh = new Mesh(new BoxGeometry(2, 2, 0.05), curtain);
    root.children[0]!.add(curtainMesh);
    const scene = new Scene();
    scene.add(root);
    const camera = new PerspectiveCamera();
    const fader = createOcclusionFader(root);
    const compiled: { states: boolean[]; target: Scene | null | undefined; roots: Object3D[] } = {
      states: [],
      target: undefined,
      roots: [],
    };
    const renderer = {
      compile(object: Object3D, _camera: unknown, target?: Scene | null) {
        compiled.target = target;
        compiled.roots.push(object);
        object.traverse((child) => {
          if (child instanceof Mesh) {
            const material = child.material as MeshStandardMaterial;
            compiled.states.push(material.transparent && !material.depthWrite);
          }
        });
        return new Set();
      },
    };
    fader.prewarm(renderer as never, camera, scene);
    expect(compiled.target).toBe(scene);
    expect(compiled.roots).toHaveLength(3);
    expect(compiled.states.length).toBe(4);
    expect(compiled.states.every(Boolean)).toBe(true);
    for (const material of [...materials, curtain]) {
      expect(material.transparent).toBe(false);
      expect(material.depthWrite).toBe(true);
    }
    expect(() => fader.prewarm(null, camera, scene)).not.toThrow();
    expect(() => fader.prewarm({ compile: () => { throw new Error('lost'); } } as never, camera, scene)).not.toThrow();
    expect(materials[0]!.transparent).toBe(false);
    fader.dispose();
    const before = compiled.roots.length;
    fader.prewarm(renderer as never, camera, scene);
    expect(compiled.roots.length).toBe(before);
  });

  it('dispose 會把淡出中的扇區還原為不透明', () => {
    const { root, materials } = makeSectorRing(8);
    const fader = createOcclusionFader(root);
    for (let i = 0; i < 5; i += 1) fader.update({ x: 0, y: 2.5, z: 18 }, [{ x: 0, y: 1.15, z: 0 }], 1 / 60);
    expect(materials[0]!.transparent).toBe(true);
    fader.dispose();
    expect(materials[0]!.transparent).toBe(false);
    expect(materials[0]!.depthWrite).toBe(true);
    expect(materials[0]!.opacity).toBe(1);
    fader.update({ x: 0, y: 2.5, z: 18 }, [{ x: 0, y: 1.15, z: 0 }], 1 / 60);
    expect(materials[0]!.transparent).toBe(false);
  });
});
