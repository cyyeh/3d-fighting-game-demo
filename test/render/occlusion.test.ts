import { describe, expect, it } from 'vitest';
import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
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
