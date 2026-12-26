import type { Color, FogExp2, Group, Scene, Texture, WebGLRenderer } from 'three';
import type { CombatEvent } from '../types/combat';
import type { QualityTier } from '../types/assets';
import type { ResourceTracker } from './common/resources';

export const STAGE_ROLE_USERDATA_KEY = 'stageRole';

export type StageRole =
  | 'floor'
  | 'boundaryMarker'
  | 'structure'
  | 'prop'
  | 'overhead'
  | 'backdrop'
  | 'particles';

export interface TextureSource {
  /** relPath 相對 'assets/stages/'，例：'shared/metal_brushed/color.jpg'。同步回傳 Texture（影像稍後填入）。 */
  load(relPath: string, colorSpace: 'srgb' | 'linear'): Texture;
  /** 可選：等待全部非同步貼圖載入完成（支援 AbortSignal 取消）。 */
  waitAll?(signal?: AbortSignal): Promise<void>;
}

export interface StageBuildOptions {
  quality: QualityTier;
  textures: TextureSource;
}

export interface StageBuild {
  root: Group;
  envScene: Scene;
  background: Color | Texture | null;
  fog: FogExp2 | null;
  exposure: number;
  update(dt: number): void;
  onCombatEvent?(e: CombatEvent): void;
  tracker: ResourceTracker;
}

export type StageBuilder = (opts: StageBuildOptions) => StageBuild;

export interface BakedEnvHandle {
  texture: Texture;
  dispose(): void;
}

export type BakeEnvFn = (renderer: WebGLRenderer, envScene: Scene) => BakedEnvHandle;

export interface StageCreateDeps {
  textures?: TextureSource;
  bakeEnv?: BakeEnvFn;
}
