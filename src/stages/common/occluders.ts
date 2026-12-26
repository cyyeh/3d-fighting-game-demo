import {
  Group,
  Material,
  Mesh,
  type BufferGeometry,
  type Object3D,
} from 'three';
import { OCCLUDER_USERDATA_KEY } from '../../types/stage';
import type { StageRole } from '../types';
import { mergeAndDispose, setStageRole } from './geometry';
import type { ResourceTracker } from './resources';

export const OCCLUDER_SECTOR_COUNT = 8;

const TWO_PI = Math.PI * 2;
const SECTOR_ARC = TWO_PI / OCCLUDER_SECTOR_COUNT;

export function sectorIndexForAngle(angleRad: number): number {
  const norm = ((angleRad % TWO_PI) + TWO_PI) % TWO_PI;
  return Math.floor(norm / SECTOR_ARC) % OCCLUDER_SECTOR_COUNT;
}

export function sectorIndexForPoint(x: number, z: number): number {
  return sectorIndexForAngle(Math.atan2(z, x));
}

interface SectorBucket {
  role: StageRole;
  geometries: BufferGeometry[];
  castShadow: boolean;
  receiveShadow: boolean;
}

/**
 * 扇區化遮擋物建置器：
 * 將 12.8–20m 環帶內跨越 1.2–9m 高度的外環建築切成 8 個 45° 扇區 Group，
 * 各標記 userData.cameraOccluder = true 並使用獨立材質實例，
 * 讓整合層在鏡頭被遮擋時可逐扇區淡出 opacity，同時透過按扇區合併幾何控管 draw call。
 */
export class OccluderSectorBuilder {
  private readonly sectors: Group[] = [];
  private readonly buckets: Map<string, SectorBucket>[] = [];

  constructor(stagePrefix: string) {
    for (let i = 0; i < OCCLUDER_SECTOR_COUNT; i++) {
      const g = new Group();
      g.name = `${stagePrefix}_occluder_sector_${i}`;
      g.userData[OCCLUDER_USERDATA_KEY] = true;
      this.sectors.push(g);
      this.buckets.push(new Map());
    }
  }

  addGeometry(
    sectorIndex: number,
    materialKey: string,
    geometry: BufferGeometry,
    options?: { role?: StageRole; castShadow?: boolean; receiveShadow?: boolean },
  ): void {
    const idx = ((sectorIndex % OCCLUDER_SECTOR_COUNT) + OCCLUDER_SECTOR_COUNT) % OCCLUDER_SECTOR_COUNT;
    const map = this.buckets[idx]!;
    let bucket = map.get(materialKey);
    if (!bucket) {
      bucket = {
        role: options?.role ?? 'structure',
        geometries: [],
        castShadow: options?.castShadow ?? false,
        receiveShadow: options?.receiveShadow ?? true,
      };
      map.set(materialKey, bucket);
    }
    bucket.geometries.push(geometry);
  }

  addObject(sectorIndex: number, object: Object3D): void {
    const idx = ((sectorIndex % OCCLUDER_SECTOR_COUNT) + OCCLUDER_SECTOR_COUNT) % OCCLUDER_SECTOR_COUNT;
    // 確保掛進遮擋物扇區的動態網格亦預先啟用 transparent，整合層調整 opacity 即生效且不觸發 shader 重編
    object.traverse((child) => {
      if (child instanceof Mesh) {
        const mats = Array.isArray(child.material) ? child.material : [child.material];
        for (const m of mats) {
          if (m instanceof Material) {
            m.transparent = true;
          }
        }
      }
    });
    this.sectors[idx]!.add(object);
  }

  getSectorGroup(sectorIndex: number): Group {
    const idx = ((sectorIndex % OCCLUDER_SECTOR_COUNT) + OCCLUDER_SECTOR_COUNT) % OCCLUDER_SECTOR_COUNT;
    return this.sectors[idx]!;
  }

  /**
   * 合併各扇區同材質幾何並為每一扇區呼叫 createMaterial(materialKey, sectorIndex)
   * 產生**獨立材質實例**，最後掛載至 root。
   */
  build(
    root: Group,
    createMaterial: (materialKey: string, sectorIndex: number) => Material,
    tracker: ResourceTracker,
  ): readonly Group[] {
    for (let s = 0; s < OCCLUDER_SECTOR_COUNT; s++) {
      const sectorGroup = this.sectors[s]!;
      const map = this.buckets[s]!;
      for (const [matKey, bucket] of map.entries()) {
        if (bucket.geometries.length === 0) continue;
        const merged = mergeAndDispose(bucket.geometries, tracker);
        const mat = createMaterial(matKey, s);
        // 預先開啟 transparent（保留既有 opacity 與 depthWrite），使整合層逐扇區調整 opacity 時立即淡出且無重編頓挫
        mat.transparent = true;
        tracker.trackMaterial(mat);
        const mesh = new Mesh(merged, mat);
        mesh.name = `${sectorGroup.name}_${matKey}`;
        mesh.castShadow = bucket.castShadow;
        mesh.receiveShadow = bucket.receiveShadow;
        setStageRole(mesh, bucket.role);
        sectorGroup.add(mesh);
      }
      map.clear();
      if (sectorGroup.children.length > 0) {
        root.add(sectorGroup);
      }
    }
    return this.sectors;
  }
}
