import { describe, expect, it, vi } from 'vitest';
import {
  BoxGeometry,
  DirectionalLight,
  Group,
  InstancedMesh,
  MeshStandardMaterial,
  SpotLight,
} from 'three';
import { ResourceTracker } from '../../src/stages/common/resources';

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
