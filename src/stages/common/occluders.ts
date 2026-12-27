import {
  Group,
  Mesh,
  type BufferGeometry,
  type Material,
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

/** 第 i 扇區的中心角（rad）：(i + 0.5) × 45°。 */
export function sectorCenterAngle(sectorIndex: number): number {
  return (sectorIndex + 0.5) * SECTOR_ARC;
}

export interface RingPose {
  readonly x: number;
  readonly z: number;
  readonly cos: number;
  readonly sin: number;
  /** 讓物件本地 +Z 朝向場地中心的 rotation.y（與既有 4 場地相同慣例）。 */
  readonly yaw: number;
  /** 圓周切線方向（逆時針）。 */
  readonly tx: number;
  readonly tz: number;
  readonly sector: number;
}

/** 計算環上一點的位置、朝心 yaw、切線與所屬扇區（建置期使用，可配置）。 */
export function ringPose(theta: number, radius: number): RingPose {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  return {
    x: cos * radius,
    z: sin * radius,
    cos,
    sin,
    yaw: Math.atan2(-cos, -sin),
    tx: -sin,
    tz: cos,
    sector: sectorIndexForAngle(theta),
  };
}

/**
 * 以 n 段直牆／直板圍成一圈時，弦中點（最靠近場地中心處）的半徑 = radius · cos(π / n)。
 * 回傳要讓弦中點 ≥ minRadius（預設 12.8m）所需的最小外接半徑。
 */
export function minRingRadiusForSegments(segments: number, minRadius = 12.8): number {
  const n = Math.max(3, Math.floor(segments));
  return minRadius / Math.cos(Math.PI / n);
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

  /**
   * 掛入動態網格（自動門、布簾、安全網…）。材質維持建立時的 transparent／depthWrite：
   * 不透明者走 opaque pass（Early-Z），淡出時才由 src/render/occlusion.ts 切成透明並預熱透明版 shader。
   */
  addObject(sectorIndex: number, object: Object3D): void {
    const idx = ((sectorIndex % OCCLUDER_SECTOR_COUNT) + OCCLUDER_SECTOR_COUNT) % OCCLUDER_SECTOR_COUNT;
    this.sectors[idx]!.add(object);
  }

  /** 尚未放入任何幾何或物件的扇區索引（test/stages 要求 8 扇區全部非空）。 */
  emptySectors(): number[] {
    const out: number[] = [];
    for (let s = 0; s < OCCLUDER_SECTOR_COUNT; s++) {
      if (this.buckets[s]!.size === 0 && this.sectors[s]!.children.length === 0) out.push(s);
    }
    return out;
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
        // 常態維持建立時的不透明狀態（transparent = false、depthWrite = true），啟用 GPU Early-Z、
        // 避免 8 個扇區常駐透明 overdraw；淡出由整合層按需切換。
        const mat = createMaterial(matKey, s);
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
