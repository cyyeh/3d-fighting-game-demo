/**
 * 角色資產對外 API（整合層只需從這裡匯入）。
 *
 * ```ts
 * import { loadCharacterRig } from './assets/characters';
 * const rig = await loadCharacterRig('chef', { variant: 'primary', quality: 'medium' });
 * scene.add(rig.root);
 * // 每幀：rig.root.position ← FighterState.position；rig.root.rotation.y ← facingYaw
 * rig.playState({ action, actionInstance, drive, locomotion }, dt);
 * rig.getSocketWorldPosition('hand_r', tmp);            // 武器拖尾、命中火花
 * rig.getPropAnchorWorldPosition('water_nozzle', 'tip', tmp); // 水柱起點
 * rig.setVisualFlags({ superArmor: true, hitFlash: 0.8 });
 * rig.dispose();
 * ```
 */

import type { LoadCharacterRig } from '../../types/assets';
import { loadCharacterRig } from './loader';

export {
  characterCacheStats,
  loadCharacterRig,
  measurePelvisHeight,
  preloadCharacterAssets,
  releaseCharacterCache,
  resolveAssetUrl,
} from './loader';
export { CHARACTER_ASSETS, CHARACTER_MANIFEST } from './manifest';
export { createCharacterRig, type RigBuildOptions, type RigSources } from './rig';
export { warpProgress, unwarpProgress } from './animation/sync';
export { MOVE_TIMINGS, adrenalineSyncMarkers, impactMarkersOf } from './clips/timings';
export { DEFAULT_VISUAL_FLAGS } from './materials/rigFx';
export type {
  CharacterRigInstanceExt,
  LoadCharacterRigExt,
  PropAnchor,
  SyncedRigPlayState,
} from './types';

/** 契約型別檢查：擴充版載入函式可直接當作 `LoadCharacterRig` 使用。 */
export const loadCharacterRigContract: LoadCharacterRig = loadCharacterRig;
