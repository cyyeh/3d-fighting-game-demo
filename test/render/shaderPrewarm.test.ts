import { describe, expect, it } from 'vitest';
import {
  BoxGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PerspectiveCamera,
  Scene,
  Sprite,
  SpriteMaterial,
  type Material,
  type Object3D,
} from 'three';
import { RIG_OPACITY_VARIANTS } from '../../src/assets/characters/materials/rigFx';
import { createCrowdMarkers } from '../../src/render/crowdMarkers';
import { prewarmBattleShaders } from '../../src/render/shaderPrewarm';

/** 記錄每次 compile 的目標，以及當下各材質的 transparent 狀態（模擬 three 依材質現況取 program）。 */
function recordingRenderer(watch: readonly Material[]) {
  const calls: { target: Object3D; targetScene: Scene | null | undefined; transparent: boolean[] }[] = [];
  return {
    calls,
    compile(target: Object3D, _camera: unknown, targetScene?: Scene | null) {
      calls.push({ target, targetScene, transparent: watch.map((m) => m.transparent) });
      return new Set();
    },
  };
}

function rig(material: Material): Group {
  const root = new Group();
  root.add(new Mesh(new BoxGeometry(0.4, 1.8, 0.3), material));
  return root;
}

describe('對戰 shader 預熱（避免戰鬥中第一次切換透明／VFX 入鏡時同步編譯頓幀）', () => {
  it('先編譯整個場景（含隱藏的物件池 VFX），再以透明狀態編譯 rig 材質並還原為不透明＋needsUpdate', () => {
    const scene = new Scene();
    const camera = new PerspectiveCamera();
    const body = new MeshStandardMaterial({ name: 'Mat_Body' });
    const eyes = new MeshStandardMaterial({ name: 'MI_Eyes' });
    const glass = new MeshStandardMaterial({ name: 'Glass', transparent: true, opacity: 0.4 });
    const r0 = rig(body);
    r0.add(new Mesh(new BoxGeometry(0.05, 0.05, 0.05), [eyes, glass]));
    const r1 = rig(body); // 兩具 rig 共用材質時只切換一次
    const vfxMaterial = new SpriteMaterial({ transparent: true });
    const vfx = new Sprite(vfxMaterial);
    vfx.visible = false;
    scene.add(r0, r1, vfx);
    const versions = [body.version, eyes.version, glass.version];

    const renderer = recordingRenderer([body, eyes, glass]);
    const toggled = prewarmBattleShaders(renderer, scene, camera, [r0, r1]);

    expect(toggled).toBe(2);
    expect(renderer.calls).toHaveLength(3);
    expect(renderer.calls[0]!.target).toBe(scene);
    expect(renderer.calls[0]!.transparent).toEqual([false, false, true]);
    expect(renderer.calls[1]!.target).toBe(r0);
    expect(renderer.calls[1]!.targetScene).toBe(scene);
    expect(renderer.calls[1]!.transparent).toEqual([true, true, true]);
    expect(renderer.calls[2]!.target).toBe(r1);
    // 還原：原本不透明者回到不透明並要求重新取 program；原本就透明者不動。
    expect([body.transparent, eyes.transparent, glass.transparent]).toEqual([false, false, true]);
    expect(body.version).toBeGreaterThan(versions[0]!);
    expect(eyes.version).toBeGreaterThan(versions[1]!);
    expect(glass.version).toBe(versions[2]);
    expect(new MeshBasicMaterial().transparent).toBe(false);
  });

  it('renderer 不可用、沒有 compile 或編譯丟例外（context 遺失）時安全略過，材質狀態不變', () => {
    const scene = new Scene();
    const camera = new PerspectiveCamera();
    const body = new MeshStandardMaterial();
    const root = rig(body);
    scene.add(root);
    expect(prewarmBattleShaders(null, scene, camera, [root])).toBe(0);
    expect(prewarmBattleShaders({} as never, scene, camera, [root])).toBe(0);
    expect(
      prewarmBattleShaders({ compile: () => { throw new Error('context lost'); } }, scene, camera, [root]),
    ).toBe(0);
    expect(body.transparent).toBe(false);

    // 場景編譯成功、rig 編譯失敗：仍須還原為不透明。
    let n = 0;
    const flaky = {
      compile() {
        n += 1;
        if (n > 1) throw new Error('lost mid-way');
      },
    };
    expect(prewarmBattleShaders(flaky, scene, camera, [root])).toBe(1);
    expect(body.transparent).toBe(false);
  });
});

it('context 恢復期間已淡出的動態骨架材質會預熱不透明版，兩個實例化物件走場景預熱', () => {
  const scene = new Scene();
  const body = new MeshStandardMaterial({ transparent: true, opacity: 0.5 });
  body.userData[RIG_OPACITY_VARIANTS] = true;
  const root = rig(body);
  const markers = createCrowdMarkers();
  scene.add(root, markers.root);
  const renderer = recordingRenderer([body, markers.shadows.material, markers.rings.material]);
  expect(prewarmBattleShaders(renderer, scene, new PerspectiveCamera(), [root])).toBe(1);
  expect(renderer.calls.map((call) => call.transparent)).toEqual([[true, true, true], [false, true, true]]);
  expect(body.transparent).toBe(true);
  markers.dispose();
});
