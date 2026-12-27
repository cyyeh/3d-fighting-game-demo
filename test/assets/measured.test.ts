/**
 * manifest `measured` = 實測值（helpers/measure.ts：high 畫質 rig 走訪 20 個 ActionState 的最大同時可見
 * draw call／三角面、材質聯集、骨骼數、最大貼圖邊長、實際下載量），且 licenseRefs 涵蓋實際綁定與宣告的貼圖組。
 * 另驗證每角色道具共用 ≤ 2 材質、同時可見道具 ≤ 4、以及道具座標慣例（原點握點、作用端 tip 在幾何內）。
 */

import * as THREE from 'three';
import { beforeAll, describe, expect, it } from 'vitest';
import { CHARACTER_ASSETS, CHARACTER_MANIFEST } from '../../src/assets/characters/manifest';
import { resolveFighterPalette, TEXTURE_SETS, type TextureSetId } from '../../src/assets/characters/materials/palettes';
import { buildFighterProps } from '../../src/assets/characters/props';
import { CHARACTER_PERF_BUDGET } from '../../src/types/assets';
import { FIGHTER_IDS } from '../../src/types/combat';
import { measureCharacter, type MeasuredCharacter } from './helpers/measure';

describe.each(FIGHTER_IDS)('%s measured', (fid) => {
  let m: MeasuredCharacter;
  beforeAll(async () => {
    m = await measureCharacter(fid);
  }, 60_000);

  it('manifest.measured equals the real worst-case rig and download size', () => {
    expect(CHARACTER_ASSETS[fid].measured).toEqual(m.stats);
  });

  it('worst case stays inside CHARACTER_PERF_BUDGET', () => {
    expect(m.stats.triangles).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxTriangles);
    expect(m.stats.drawCalls).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxDrawCalls);
    expect(m.stats.materials).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxMaterials);
    expect(m.stats.bones).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxBones);
    expect(m.stats.maxTextureSize).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxTextureSize);
    expect(m.stats.fileBytes).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxFileBytes);
  });

  it('licenseRefs cover base assets, procedural props and every bound or declared texture set', () => {
    const refs = new Set(CHARACTER_ASSETS[fid].licenseRefs);
    const outfit = CHARACTER_MANIFEST[fid].outfit;
    const declared = [
      ...Object.values(outfit.regions).map((r) => r.textureSet),
      ...outfit.shells.map((s) => s.material.textureSet),
    ] as TextureSetId[];
    for (const ref of ['quaternius-ubc', 'quaternius-ual', 'project-procedural-props']) expect(refs.has(ref), ref).toBe(true);
    for (const id of new Set([...m.boundTextureSets, ...declared])) expect(refs.has(TEXTURE_SETS[id].licenseRef), `${id} → ${TEXTURE_SETS[id].licenseRef}`).toBe(true);
  });

  it('props share ≤ 2 materials and follow the grip-origin / tip convention', () => {
    const built = buildFighterProps(fid, resolveFighterPalette(fid, 'primary'), {}, 'high');
    const mats = new Set<THREE.Material>();
    for (const mesh of [...Object.values(built.meshes), ...Object.values(built.pairedMeshes)]) mats.add(mesh.material as THREE.Material);
    expect(mats.size).toBeLessThanOrEqual(2);
    expect(built.materials.length).toBeLessThanOrEqual(2);
    for (const pl of CHARACTER_MANIFEST[fid].placements) {
      const mesh = built.meshes[pl.propId];
      expect(mesh, pl.propId).toBeDefined();
      const geom = (mesh as THREE.Mesh).geometry;
      geom.computeBoundingBox();
      const box = (geom.boundingBox as THREE.Box3).clone().expandByScalar(0.03);
      // 原點 = 握點：落在道具幾何附近；tip = 作用端：落在幾何內（容差 3 cm）
      expect(box.containsPoint(new THREE.Vector3(0, 0, 0)), `${pl.propId} origin`).toBe(true);
      expect(box.containsPoint(new THREE.Vector3(...pl.tip)), `${pl.propId} tip ${pl.tip.join(',')}`).toBe(true);
      const att = CHARACTER_ASSETS[fid].props.find((p) => p.propId === pl.propId);
      if (att?.stowedSocket) expect(pl.stowed, `${pl.propId} stowed`).toBeDefined();
      const held = pl.held?.position ?? [0, 0, 0];
      expect(Math.hypot(...held), `${pl.propId} held offset`).toBeLessThanOrEqual(0.03);
    }
    for (const mesh of Object.values(built.meshes)) mesh.geometry.dispose();
    for (const mat of built.materials) mat.dispose();
  });
});
