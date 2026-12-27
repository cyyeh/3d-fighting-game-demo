/**
 * OutfitSpec.exposure（資料驅動露膚，取代寫死職業 id）：每項規則只把對應部位改判為 skin，
 * 且首版主廚（赤手捲袖）與外科醫師（短袖）沿用原本的分區結果。
 */

import type * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { classifyBodyVertices } from '../../src/assets/characters/materials/bodyMaterial';
import { OUTFIT_SPECS } from '../../src/assets/characters/outfits';
import type { BodyExposure } from '../../src/assets/characters/types';
import { BODY_REGIONS } from '../../src/assets/characters/types';
import { loadGltfWithoutImages } from './helpers/glb';

const SKIN = BODY_REGIONS.indexOf('skin');
const GLOVES = BODY_REGIONS.indexOf('gloves');
const BOTTOM = BODY_REGIONS.indexOf('bottom');

function bodyOf(scene: THREE.Object3D): THREE.SkinnedMesh {
  let best: THREE.SkinnedMesh | undefined;
  scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isSkinnedMesh && (!best || m.geometry.getAttribute('position').count > best.geometry.getAttribute('position').count)) best = m;
  });
  if (!best) throw new Error('no body');
  return best;
}

const count = (regions: Uint8Array, idx: number): number => regions.reduce((n, r) => n + (r === idx ? 1 : 0), 0);

describe.each(['ubc_male', 'ubc_female'])('%s exposure rules', (base) => {
  let body: THREE.SkinnedMesh;
  beforeAll(async () => {
    body = bodyOf((await loadGltfWithoutImages(`assets/characters/base/${base}.glb`)).scene);
  });

  const skinWith = (e: BodyExposure): Uint8Array => classifyBodyVertices(body, e).regions;

  it('each rule only adds skin, in a monotonic chain', () => {
    const none = skinWith({});
    const hands = skinWith({ hands: true });
    const forearms = skinWith({ forearms: true });
    const sleeveless = skinWith({ forearms: true, upperArmsFromX: 0 });
    const shorts = skinWith({ forearms: true, upperArmsFromX: 0, legsBelowY: 0.62 });
    expect(count(hands, SKIN)).toBeGreaterThan(count(none, SKIN));
    expect(count(hands, GLOVES)).toBe(0);
    expect(count(forearms, SKIN)).toBeGreaterThan(count(none, SKIN));
    expect(count(sleeveless, SKIN)).toBeGreaterThan(count(forearms, SKIN));
    expect(count(shorts, SKIN)).toBeGreaterThan(count(sleeveless, SKIN));
    expect(count(shorts, BOTTOM)).toBeLessThan(count(sleeveless, BOTTOM));
    expect(count(shorts, BOTTOM)).toBeGreaterThan(0);
  });
});

describe('base fighters keep their original sleeve rules', () => {
  it('chef = bare hands + rolled sleeves, surgeon = short sleeves, firefighter / worker fully covered', () => {
    expect(OUTFIT_SPECS.chef.exposure).toEqual({ hands: true, forearms: true });
    expect(OUTFIT_SPECS.surgeon.exposure).toEqual({ forearms: true, upperArmsFromX: 0.36 });
    expect(OUTFIT_SPECS.firefighter.exposure).toBeUndefined();
    expect(OUTFIT_SPECS.worker.exposure).toBeUndefined();
  });
});
