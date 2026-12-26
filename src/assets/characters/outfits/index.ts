/**
 * 四職業服裝規格與蒙皮外殼工廠入口。
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { FighterId } from '../../../types/combat';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildChefShell, CHEF_OUTFIT } from './chef';
import { buildFirefighterShell, FIREFIGHTER_OUTFIT } from './firefighter';
import { buildSurgeonShell, SURGEON_OUTFIT } from './surgeon';
import { buildWorkerShell, WORKER_OUTFIT } from './worker';
import type { BuiltShellResult } from './shellBuilder';

export type { BuiltShellResult } from './shellBuilder';

export const OUTFIT_SPECS: Readonly<Record<FighterId, OutfitSpec>> = {
  chef: CHEF_OUTFIT,
  firefighter: FIREFIGHTER_OUTFIT,
  surgeon: SURGEON_OUTFIT,
  worker: WORKER_OUTFIT,
};

export function buildFighterShell(
  fighterId: FighterId,
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  switch (fighterId) {
    case 'chef':
      return buildChefShell(bodyMesh, classification, palette, textures, quality);
    case 'firefighter':
      return buildFirefighterShell(bodyMesh, classification, palette, textures, quality);
    case 'surgeon':
      return buildSurgeonShell(bodyMesh, classification, palette, textures, quality);
    case 'worker':
      return buildWorkerShell(bodyMesh, classification, palette, textures, quality);
  }
}
