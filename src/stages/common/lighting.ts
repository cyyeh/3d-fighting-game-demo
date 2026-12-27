import {
  Color,
  DirectionalLight,
  Mesh,
  SRGBColorSpace,
  SpotLight,
  type Object3D,
} from 'three';
import type { QualityTier } from '../../types/assets';
import { STAGE_PERF_BUDGET } from '../../types/stage';

/**
 * 依色溫（Kelvin，1000K–15000K）轉換為線性空間 THREE.Color（Tanner Helland 近似）。
 */
export function kelvinToColor(kelvin: number): Color {
  const temp = Math.max(1000, Math.min(15000, kelvin)) / 100;
  let r: number;
  let g: number;
  let b: number;

  if (temp <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(temp) - 161.1195681661;
    b = temp <= 19 ? 0 : 138.5177312231 * Math.log(temp - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(temp - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(temp - 60, -0.0755148492);
    b = 255;
  }

  const clamp01 = (v: number): number => Math.max(0, Math.min(255, v)) / 255;
  return new Color().setRGB(clamp01(r), clamp01(g), clamp01(b), SRGBColorSpace);
}

/**
 * 是否建立次要動態光（陰影主光與唯一核心氛圍光以外的 Point／Spot／Directional／RectArea 光）。
 * `low` 畫質省略以降低每像素光照成本；medium／high 維持完整光源配置（STAGE_CONTRACTS.measured 以 high 量測）。
 */
export function buildsSecondaryLights(quality: QualityTier): boolean {
  return quality !== 'low';
}

/** `low` 畫質保留的唯一核心氛圍光之強度補償倍率（彌補被省略的補光）；medium／high 恆為 1。 */
export function coreAccentGainForQuality(quality: QualityTier): number {
  return quality === 'low' ? 1.25 : 1;
}

/**
 * 場地靜態網格是否投射陰影：`low` 畫質一律關閉（陰影主光仍保留，只投射角色陰影），
 * 省下陰影 pass 的 draw call 與 fill-rate；medium／high 依各場地設定。
 */
export function stageMeshesCastShadow(quality: QualityTier): boolean {
  return quality !== 'low';
}

/** 關閉 root 底下所有網格的 castShadow（燈光不受影響），回傳被關閉的網格數。建置期使用。 */
export function disableMeshShadowCasting(root: Object3D): number {
  let changed = 0;
  root.traverse((obj) => {
    if (obj instanceof Mesh && obj.castShadow) {
      obj.castShadow = false;
      changed += 1;
    }
  });
  return changed;
}

export function shadowMapSizeForQuality(quality: QualityTier): number {
  const desired = quality === 'low' ? 1024 : 2048;
  return Math.min(desired, STAGE_PERF_BUDGET.maxShadowMapSize);
}

export function configureDirectionalShadow(
  light: DirectionalLight,
  quality: QualityTier,
  extent = 15,
): void {
  const mapSize = shadowMapSizeForQuality(quality);
  light.castShadow = true;
  light.shadow.mapSize.set(mapSize, mapSize);
  light.shadow.camera.near = 1;
  light.shadow.camera.far = 60;
  light.shadow.camera.left = -extent;
  light.shadow.camera.right = extent;
  light.shadow.camera.top = extent;
  light.shadow.camera.bottom = -extent;
  light.shadow.bias = -0.0005;
  light.shadow.normalBias = 0.03;
}

export function configureSpotShadow(
  light: SpotLight,
  quality: QualityTier,
  near = 2,
  far = 36,
): void {
  const mapSize = shadowMapSizeForQuality(quality);
  light.castShadow = true;
  light.shadow.mapSize.set(mapSize, mapSize);
  light.shadow.camera.near = near;
  light.shadow.camera.far = far;
  light.shadow.bias = -0.0004;
  light.shadow.normalBias = 0.035;
}
