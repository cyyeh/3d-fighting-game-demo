import type { StageId } from '../types/combat';
import {
  ARENA_GEOMETRY,
  CAMERA_CLEARANCE,
  type StageSceneContract,
} from '../types/stage';

/**
 * 四張寫實主題場地的靜態資產契約與實測效能數據（high 畫質實測值，由 test/stages 嚴格核對）。
 * `arena` 與 `cameraClearance` 直接引用共用契約常數。
 */
export const STAGE_CONTRACTS: Readonly<Record<StageId, StageSceneContract>> = {
  kitchen: {
    stageId: 'kitchen',
    arena: ARENA_GEOMETRY,
    cameraClearance: CAMERA_CLEARANCE,
    assetBaseUrl: 'assets/stages/kitchen/',
    measured: {
      triangles: 14880,
      drawCalls: 36,
      dynamicLights: 4,
      shadowCastingLights: 1,
      maxTextureSize: 1024,
      fileBytes: 2216879,
    },
    licenseRefs: [
      'STG-001',
      'STG-004',
      'STG-005',
      'STG-006',
      'STG-007',
      'STG-PROC',
    ],
  },
  warehouse: {
    stageId: 'warehouse',
    arena: ARENA_GEOMETRY,
    cameraClearance: CAMERA_CLEARANCE,
    assetBaseUrl: 'assets/stages/warehouse/',
    measured: {
      triangles: 7424,
      drawCalls: 33,
      dynamicLights: 4,
      shadowCastingLights: 1,
      maxTextureSize: 1024,
      fileBytes: 2469791,
    },
    licenseRefs: [
      'STG-002',
      'STG-003',
      'STG-008',
      'STG-009',
      'STG-PROC',
    ],
  },
  operating_room: {
    stageId: 'operating_room',
    arena: ARENA_GEOMETRY,
    cameraClearance: CAMERA_CLEARANCE,
    assetBaseUrl: 'assets/stages/operating_room/',
    measured: {
      triangles: 5484,
      drawCalls: 48,
      dynamicLights: 3,
      shadowCastingLights: 1,
      maxTextureSize: 1024,
      fileBytes: 1504287,
    },
    licenseRefs: [
      'STG-001',
      'STG-010',
      'STG-011',
      'STG-PROC',
    ],
  },
  construction_site: {
    stageId: 'construction_site',
    arena: ARENA_GEOMETRY,
    cameraClearance: CAMERA_CLEARANCE,
    assetBaseUrl: 'assets/stages/construction_site/',
    measured: {
      triangles: 10208,
      drawCalls: 50,
      dynamicLights: 4,
      shadowCastingLights: 1,
      maxTextureSize: 1024,
      fileBytes: 3113080,
    },
    licenseRefs: [
      'STG-001',
      'STG-002',
      'STG-003',
      'STG-012',
      'STG-013',
      'STG-PROC',
    ],
  },
};
