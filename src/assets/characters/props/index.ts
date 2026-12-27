/**
 * 12 職業道具建構工廠與靜態三角面量測輔助函式。
 * 每位角色的道具共享 ≤ 2 個材質（metal + composite），每件道具為 1 個 draw call、三角面 ≤ 3,000。
 */

import * as THREE from 'three';
import type { QualityTier } from '../../../types/assets';
import type { FighterId } from '../../../types/combat';
import type { LoadedTextureLibrary } from '../materials/bodyMaterial';
import type { ResolvedFighterPalette, TextureSetId } from '../materials/palettes';
import { resolveFighterPalette } from '../materials/palettes';
import { buildChefHatGeometry, buildSpatulaGeometry, buildWokGeometry } from './chefProps';
import {
  buildFireAxeGeometry,
  buildFireHelmetGeometry,
  buildWaterNozzleGeometry,
  buildWaterTankGeometry,
} from './firefighterProps';
import {
  buildAdrenalinePenGeometry,
  buildAedPaddleGeometry,
  buildScalpelGeometry,
  buildStethoscopeGeometry,
} from './surgeonProps';
import {
  buildHardHatGeometry,
  buildImpactDrillGeometry,
  buildSledgehammerGeometry,
} from './workerProps';
import { BARISTA_PROP_KIT } from './baristaProps';
import { BOXER_PROP_KIT } from './boxerProps';
import { COURIER_PROP_KIT } from './courierProps';
import { ELECTRICIAN_PROP_KIT } from './electricianProps';
import { LUMBERJACK_PROP_KIT } from './lumberjackProps';
import { MECHANIC_PROP_KIT } from './mechanicProps';
import { POLICE_PROP_KIT } from './policeProps';
import { SCIENTIST_PROP_KIT } from './scientistProps';
import {
  createPropMaterialPair,
  geometryTriangleCount,
  makePropMesh,
  type FighterPropKit,
} from './propBuilder';

export type { FighterPropKit, PropBuildEntry } from './propBuilder';

export interface BuiltFighterProps {
  /** 主道具節點（以 propId 為鍵）。 */
  readonly meshes: Record<string, THREE.Mesh>;
  /** 雙手對稱件（例如 surgeon 的第二片 AED 電擊板，共用同一幾何與材質）。 */
  readonly pairedMeshes: Record<string, THREE.Mesh>;
  /** 該角色建立的所有道具材質（至多 2 個），供 dispose 與 rigFx 統一控管。 */
  readonly materials: readonly THREE.MeshStandardMaterial[];
  /** 各道具實測三角面數。 */
  readonly triangleCounts: Readonly<Record<string, number>>;
  readonly totalTriangles: number;
}

/** 12 職業道具套件：composite 貼圖組 + 道具清單（新增 8 職業由 `props/<id>Props.ts` 匯出 `<ID>_PROP_KIT`）。 */
const PROP_KITS: Readonly<Record<FighterId, FighterPropKit>> = {
  chef: {
    compositeTexture: 'cotton_fabric',
    defs: [
      { id: 'spatula', materialKind: 'metal', buildGeometry: () => buildSpatulaGeometry() },
      { id: 'wok', materialKind: 'metal', buildGeometry: () => buildWokGeometry() },
      { id: 'chef_hat', materialKind: 'composite', buildGeometry: (p) => buildChefHatGeometry(p) },
    ],
  },
  firefighter: {
    compositeTexture: 'rubber_plastic',
    defs: [
      { id: 'fire_axe', materialKind: 'metal', buildGeometry: (p) => buildFireAxeGeometry(p) },
      { id: 'water_nozzle', materialKind: 'metal', buildGeometry: () => buildWaterNozzleGeometry() },
      { id: 'water_tank', materialKind: 'metal', buildGeometry: (p) => buildWaterTankGeometry(p) },
      { id: 'helmet', materialKind: 'composite', buildGeometry: (p) => buildFireHelmetGeometry(p) },
    ],
  },
  surgeon: {
    compositeTexture: 'rubber_plastic',
    defs: [
      { id: 'scalpel', materialKind: 'metal', buildGeometry: () => buildScalpelGeometry() },
      { id: 'aed_paddles', materialKind: 'composite', buildGeometry: (p) => buildAedPaddleGeometry(p), paired: true },
      { id: 'adrenaline_pen', materialKind: 'composite', buildGeometry: (p) => buildAdrenalinePenGeometry(p) },
      { id: 'stethoscope', materialKind: 'metal', buildGeometry: () => buildStethoscopeGeometry() },
    ],
  },
  worker: {
    compositeTexture: 'rubber_plastic',
    defs: [
      { id: 'sledgehammer', materialKind: 'metal', buildGeometry: (p) => buildSledgehammerGeometry(p) },
      { id: 'impact_drill', materialKind: 'composite', buildGeometry: (p) => buildImpactDrillGeometry(p) },
      { id: 'hard_hat', materialKind: 'composite', buildGeometry: (p) => buildHardHatGeometry(p), markHardHat: true },
    ],
  },
  police: POLICE_PROP_KIT,
  mechanic: MECHANIC_PROP_KIT,
  electrician: ELECTRICIAN_PROP_KIT,
  courier: COURIER_PROP_KIT,
  boxer: BOXER_PROP_KIT,
  barista: BARISTA_PROP_KIT,
  lumberjack: LUMBERJACK_PROP_KIT,
  scientist: SCIENTIST_PROP_KIT,
};

/** 某角色道具套件的 composite 貼圖組（loader 的 normal 表與測試對照用）。 */
export function propCompositeTextureOf(fighterId: FighterId): TextureSetId {
  return PROP_KITS[fighterId].compositeTexture;
}

export function buildFighterProps(
  fighterId: FighterId,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltFighterProps {
  const mats = createPropMaterialPair(
    fighterId,
    PROP_KITS[fighterId].compositeTexture,
    palette,
    textures,
    quality,
  );
  const defs = PROP_KITS[fighterId].defs;
  const meshes: Record<string, THREE.Mesh> = {};
  const pairedMeshes: Record<string, THREE.Mesh> = {};
  const triangleCounts: Record<string, number> = {};
  let totalTriangles = 0;

  for (const def of defs) {
    const geom = def.buildGeometry(palette);
    const tris = geometryTriangleCount(geom);
    triangleCounts[def.id] = tris;
    totalTriangles += tris;

    const mat = def.materialKind === 'metal' ? mats.metal : mats.composite;
    const mesh = makePropMesh(def.id, geom, mat, quality);
    if (def.markHardHat) {
      mesh.userData.isHardHat = true;
    }
    meshes[def.id] = mesh;

    if (def.paired) {
      const paired = makePropMesh(`${def.id}_paired`, geom, mat, quality);
      paired.visible = false;
      pairedMeshes[def.id] = paired;
    }
  }

  return {
    meshes,
    pairedMeshes,
    materials: [mats.metal, mats.composite],
    triangleCounts,
    totalTriangles,
  };
}

/**
 * 在無貼圖環境（例如 Node QA 腳本或 Vitest 預算測試）下精準量測某角色所有道具的三角面數。
 */
export function measureFighterProps(fighterId: FighterId): {
  readonly perProp: Readonly<Record<string, number>>;
  readonly totalTriangles: number;
  readonly propDrawCalls: number;
  readonly propMaterials: number;
} {
  const palette = resolveFighterPalette(fighterId, 'primary');
  const defs = PROP_KITS[fighterId].defs;
  const perProp: Record<string, number> = {};
  let totalTriangles = 0;
  for (const def of defs) {
    const geom = def.buildGeometry(palette);
    const tris = geometryTriangleCount(geom);
    perProp[def.id] = tris;
    totalTriangles += tris;
    geom.dispose();
  }
  return {
    perProp,
    totalTriangles,
    propDrawCalls: defs.length,
    propMaterials: 2,
  };
}
