/**
 * 12 職業服裝規格與蒙皮外殼工廠入口（每職業一檔：`outfits/<id>.ts` 匯出 `<ID>_OUTFIT` 與 `build<Id>Shell`）。
 */

import type * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { FighterId } from '../../../types/combat';
import type { BodyVertexClassification, LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette } from '../materials/palettes';
import type { OutfitSpec } from '../types';
import { buildBaristaShell, BARISTA_OUTFIT } from './barista';
import { buildBoxerShell, BOXER_OUTFIT } from './boxer';
import { buildChefShell, CHEF_OUTFIT } from './chef';
import { buildCourierShell, COURIER_OUTFIT } from './courier';
import { buildElectricianShell, ELECTRICIAN_OUTFIT } from './electrician';
import { buildFirefighterShell, FIREFIGHTER_OUTFIT } from './firefighter';
import { buildLumberjackShell, LUMBERJACK_OUTFIT } from './lumberjack';
import { buildMechanicShell, MECHANIC_OUTFIT } from './mechanic';
import { buildPoliceShell, POLICE_OUTFIT } from './police';
import { buildScientistShell, SCIENTIST_OUTFIT } from './scientist';
import { buildSurgeonShell, SURGEON_OUTFIT } from './surgeon';
import { buildWorkerShell, WORKER_OUTFIT } from './worker';
import type { BuiltShellResult } from './shellBuilder';
export type { BuiltShellResult } from './shellBuilder';

export const OUTFIT_SPECS: Readonly<Record<FighterId, OutfitSpec>> = {
  chef: CHEF_OUTFIT,
  firefighter: FIREFIGHTER_OUTFIT,
  surgeon: SURGEON_OUTFIT,
  worker: WORKER_OUTFIT,
  police: POLICE_OUTFIT,
  mechanic: MECHANIC_OUTFIT,
  electrician: ELECTRICIAN_OUTFIT,
  courier: COURIER_OUTFIT,
  boxer: BOXER_OUTFIT,
  barista: BARISTA_OUTFIT,
  lumberjack: LUMBERJACK_OUTFIT,
  scientist: SCIENTIST_OUTFIT,
};

export type FighterShellBuilder = (
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
) => BuiltShellResult | null;

const SHELL_BUILDERS: Readonly<Record<FighterId, FighterShellBuilder>> = {
  chef: buildChefShell,
  firefighter: buildFirefighterShell,
  surgeon: buildSurgeonShell,
  worker: buildWorkerShell,
  police: buildPoliceShell,
  mechanic: buildMechanicShell,
  electrician: buildElectricianShell,
  courier: buildCourierShell,
  boxer: buildBoxerShell,
  barista: buildBaristaShell,
  lumberjack: buildLumberjackShell,
  scientist: buildScientistShell,
};

export function buildFighterShell(
  fighterId: FighterId,
  bodyMesh: THREE.SkinnedMesh,
  classification: BodyVertexClassification,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltShellResult | null {
  return SHELL_BUILDERS[fighterId](bodyMesh, classification, palette, textures, quality);
}
