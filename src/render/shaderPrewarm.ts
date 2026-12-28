/**
 * 開戰前預先編譯對戰中才會用到的 shader 變體，避免第一次出現時在戰鬥中同步編譯造成頓幀。
 *
 * 實測（桌機 ANGLE／GL-EGL）：未預熱時，角色第一次進入無敵閃爍或被蒸氣／濃煙遮蔽時，
 * rigFx 把 rig 材質切成 transparent（OPAQUE define 改變 → 新 program），單幀卡 67–417 ms；
 * 物件池 VFX（預設隱藏）與開局時在鏡頭外的場地／道具材質第一次入鏡也會現場編譯。
 *
 * - `renderer.compile(scene, camera)` 走 `scene.traverse`（含隱藏與視錐外物件），一次編好現況下的全部材質。
 * - rig 材質另以 transparent 狀態再編一次（three 每個材質以 programs Map 保留各變體，之後切換不再編譯），
 *   context 恢復時若 rig 已淡出，也預熱其不透明變體。編完還原 transparent 並標記 needsUpdate。
 */

import type { Camera, Material, Object3D, Scene } from 'three';
import { RIG_OPACITY_VARIANTS } from '../assets/characters/materials/rigFx';

export interface ShaderPrewarmRenderer {
  compile(scene: Object3D, camera: Camera, targetScene?: Scene | null): unknown;
}

function collectOpacityVariants(root: Object3D, out: Set<Material>): void {
  root.traverse((object) => {
    const material = (object as { material?: Material | Material[] }).material;
    if (!material) return;
    const list = Array.isArray(material) ? material : [material];
    for (const m of list) {
      if (m && (!m.transparent || m.userData[RIG_OPACITY_VARIANTS])) out.add(m);
    }
  });
}

/**
 * 預熱對戰場景 shader：場景全部材質＋角色 rig 的透明變體。
 * 回傳以透明狀態額外預熱的 rig 材質數；renderer 不可用或編譯失敗（context 遺失等）時安全略過並回傳 0。
 */
export function prewarmBattleShaders(
  renderer: ShaderPrewarmRenderer | null | undefined,
  scene: Scene,
  camera: Camera,
  rigRoots: readonly Object3D[],
): number {
  if (!renderer || typeof renderer.compile !== 'function') return 0;
  try {
    renderer.compile(scene, camera);
  } catch {
    // context 遺失等：放棄預熱，第一次使用時現場編譯（功能不受影響）。
    return 0;
  }
  const toggled = new Set<Material>();
  for (const root of rigRoots) collectOpacityVariants(root, toggled);
  if (toggled.size === 0) return 0;
  for (const m of toggled) m.transparent = !m.transparent;
  try {
    for (const root of rigRoots) renderer.compile(root, camera, scene);
  } catch {
    // 同上：預熱失敗只影響第一次切換透明的流暢度。
  } finally {
    for (const m of toggled) {
      m.transparent = !m.transparent;
      m.needsUpdate = true;
    }
  }
  return toggled.size;
}
