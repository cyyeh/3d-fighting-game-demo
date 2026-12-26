/**
 * Node 測試用 rig 工廠：以真實 GLB（移除貼圖）建立完整角色實例，走與瀏覽器相同的 createCharacterRig 管線。
 */

import type * as THREE from 'three';
import { CHARACTER_ASSETS } from '../../../src/assets/characters/manifest';
import { measurePelvisHeight } from '../../../src/assets/characters/loader';
import { createCharacterRig } from '../../../src/assets/characters/rig';
import type { CharacterRigInstanceExt } from '../../../src/assets/characters/types';
import type { CharacterVariant, QualityTier } from '../../../src/types/assets';
import type { FighterId } from '../../../src/types/combat';
import { loadGltfWithoutImages } from './glb';

export interface TestRig {
  readonly rig: CharacterRigInstanceExt;
  readonly released: () => number;
}

export async function loadUal(): Promise<{ clips: readonly THREE.AnimationClip[]; pelvisHeight: number }> {
  const url = CHARACTER_ASSETS.chef.animationUrls?.[0] ?? 'assets/characters/anims/ual_core.glb';
  const ual = await loadGltfWithoutImages(url);
  return { clips: ual.animations, pelvisHeight: measurePelvisHeight(ual.scene) };
}

export async function createTestRig(
  fighterId: FighterId,
  variant: CharacterVariant = 'primary',
  quality: QualityTier = 'medium',
): Promise<TestRig> {
  const contract = CHARACTER_ASSETS[fighterId];
  const base = await loadGltfWithoutImages(contract.modelUrl);
  const ual = await loadUal();
  let releases = 0;
  const rig = createCharacterRig(
    fighterId,
    { variant, quality },
    {
      template: base.scene,
      baseKey: contract.modelUrl,
      ualClips: ual.clips,
      ualPelvisHeight: ual.pelvisHeight,
      textures: {},
      release: () => {
        releases++;
      },
    },
  );
  return { rig, released: () => releases };
}
