/**
 * 四職業道具建構工廠與靜態三角面量測輔助函式。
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
import {
  createPropMaterialPair,
  geometryTriangleCount,
  makePropMesh,
} from './propBuilder';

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

const COMPOSITE_TEX_BY_FIGHTER: Readonly<Record<FighterId, TextureSetId>> = {
  chef: 'cotton_fabric',
  firefighter: 'rubber_plastic',
  surgeon: 'rubber_plastic',
  worker: 'rubber_plastic',
};

interface PropBuildEntry {
  readonly id: string;
  readonly materialKind: 'metal' | 'composite';
  readonly buildGeometry: (palette: ResolvedFighterPalette) => THREE.BufferGeometry;
  readonly paired?: boolean;
  readonly markHardHat?: boolean;
}

const PROP_DEFINITIONS: Readonly<Record<FighterId, readonly PropBuildEntry[]>> = {
  chef: [
    { id: 'spatula', materialKind: 'metal', buildGeometry: () => buildSpatulaGeometry() },
    { id: 'wok', materialKind: 'metal', buildGeometry: () => buildWokGeometry() },
    { id: 'chef_hat', materialKind: 'composite', buildGeometry: (p) => buildChefHatGeometry(p) },
  ],
  firefighter: [
    { id: 'fire_axe', materialKind: 'metal', buildGeometry: (p) => buildFireAxeGeometry(p) },
    { id: 'water_nozzle', materialKind: 'metal', buildGeometry: () => buildWaterNozzleGeometry() },
    { id: 'water_tank', materialKind: 'metal', buildGeometry: (p) => buildWaterTankGeometry(p) },
    { id: 'helmet', materialKind: 'composite', buildGeometry: (p) => buildFireHelmetGeometry(p) },
  ],
  surgeon: [
    { id: 'scalpel', materialKind: 'metal', buildGeometry: () => buildScalpelGeometry() },
    {
      id: 'aed_paddles',
      materialKind: 'composite',
      buildGeometry: (p) => buildAedPaddleGeometry(p),
      paired: true,
    },
    {
      id: 'adrenaline_pen',
      materialKind: 'composite',
      buildGeometry: (p) => buildAdrenalinePenGeometry(p),
    },
    { id: 'stethoscope', materialKind: 'metal', buildGeometry: () => buildStethoscopeGeometry() },
  ],
  worker: [
    { id: 'sledgehammer', materialKind: 'metal', buildGeometry: (p) => buildSledgehammerGeometry(p) },
    { id: 'impact_drill', materialKind: 'composite', buildGeometry: (p) => buildImpactDrillGeometry(p) },
    {
      id: 'hard_hat',
      materialKind: 'composite',
      buildGeometry: (p) => buildHardHatGeometry(p),
      markHardHat: true,
    },
  ],
};

export function buildFighterProps(
  fighterId: FighterId,
  palette: ResolvedFighterPalette,
  textures: LoadedTextureLibrary,
  quality: QualityTier,
): BuiltFighterProps {
  const mats = createPropMaterialPair(
    fighterId,
    COMPOSITE_TEX_BY_FIGHTER[fighterId],
    palette,
    textures,
    quality,
  );
  const defs = PROP_DEFINITIONS[fighterId];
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
  const defs = PROP_DEFINITIONS[fighterId];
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
