import { Matrix4, type Skeleton, type SkinnedMesh } from 'three';

/**
 * Three 在渲染時自動呼叫 Skeleton.update。多人模式只在 playState 推進後重建骨骼貼圖。
 * 略過時沿用當時的 bindMatrixInverse，讓目前 modelMatrix 仍帶動上一份蒙皮姿勢。
 * 每次 draw 後還原 CPU 用的 bindMatrixInverse，掛載點與現行世界矩陣仍可照常查詢。
 */
export function throttleSkeletonUploads(meshes: readonly SkinnedMesh[]) {
  const groups = new Map<Skeleton, { needsUpdate: boolean; restore: () => void }>();
  for (const mesh of meshes) {
    const skeleton = mesh.skeleton;
    if (groups.has(skeleton)) continue;
    const update = skeleton.update;
    const skins = meshes.filter((skin) => skin.skeleton === skeleton).map((skin) => ({
      skin,
      before: skin.onBeforeRender,
      after: skin.onAfterRender,
      animatedInverse: new Matrix4(),
      currentInverse: new Matrix4(),
    }));
    const group = {
      needsUpdate: true,
      restore() {
        skeleton.update = update;
        for (const entry of skins) {
          entry.skin.onBeforeRender = entry.before;
          entry.skin.onAfterRender = entry.after;
        }
      },
    };
    groups.set(skeleton, group);
    skeleton.update = () => {
      if (!group.needsUpdate) return;
      update.call(skeleton);
      for (const entry of skins) entry.animatedInverse.copy(entry.skin.bindMatrixInverse);
      group.needsUpdate = false;
    };
    for (const entry of skins) {
      const { skin } = entry;
      skin.onBeforeRender = (renderer, scene, camera, geometry, material, drawGroup) => {
        entry.before.call(skin, renderer, scene, camera, geometry, material, drawGroup);
        entry.currentInverse.copy(skin.bindMatrixInverse);
        skin.bindMatrixInverse.copy(entry.animatedInverse);
      };
      skin.onAfterRender = (renderer, scene, camera, geometry, material, drawGroup) => {
        skin.bindMatrixInverse.copy(entry.currentInverse);
        entry.after.call(skin, renderer, scene, camera, geometry, material, drawGroup);
      };
    }
  }
  const updates = [...groups.values()];
  return {
    poseChanged() {
      for (const group of updates) group.needsUpdate = true;
    },
    restore() {
      for (const group of updates) group.restore();
    },
  };
}
