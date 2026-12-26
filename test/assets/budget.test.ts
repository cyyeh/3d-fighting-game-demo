/**
 * GLB 結構與效能預算：骨架語意骨骼齊全、綁定姿勢慣例（解剖右側 = -X）、單組 4 權重、
 * 骨骼 / 面數 / 材質 / 貼圖 / 檔案體積不超出 CHARACTER_PERF_BUDGET，UAL 片段齊全。
 */

import { statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CHARACTER_ASSETS } from '../../src/assets/characters/manifest';
import { measureFighterProps } from '../../src/assets/characters/props';
import { UAL_CLIP_NAMES, UBC_BONE_MAP } from '../../src/assets/characters/rigBones';
import { SEMANTIC_BONES } from '../../src/assets/characters/types';
import { CHARACTER_PERF_BUDGET } from '../../src/types/assets';
import { FIGHTER_IDS } from '../../src/types/combat';
import type * as THREE_ from 'three';
import { imageSize, loadGltfWithoutImages, publicPath, readGlb, type GlbJson } from './helpers/glb';

const baseModels = [...new Set(FIGHTER_IDS.map((f) => CHARACTER_ASSETS[f].modelUrl))];
const animFiles = [...new Set(FIGHTER_IDS.flatMap((f) => CHARACTER_ASSETS[f].animationUrls ?? []))];

function triangleCount(json: GlbJson): number {
  let tris = 0;
  for (const m of json.meshes ?? []) {
    for (const p of m.primitives) {
      const idx = p.indices !== undefined ? json.accessors?.[p.indices]?.count : json.accessors?.[p.attributes.POSITION ?? -1]?.count;
      tris += Math.floor((idx ?? 0) / 3);
    }
  }
  return tris;
}

describe.each(baseModels)('base model %s', (url) => {
  const { json, bin, bytes } = readGlb(publicPath(url));

  it('contains every semantic bone and one skin within the bone budget', () => {
    const names = new Set((json.nodes ?? []).map((n) => n.name));
    for (const b of SEMANTIC_BONES) expect(names.has(UBC_BONE_MAP[b]), UBC_BONE_MAP[b]).toBe(true);
    expect(json.skins?.length ?? 0).toBeGreaterThanOrEqual(1);
    for (const s of json.skins ?? []) expect(s.joints.length).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxBones);
  });

  it('uses a single 4-weight influence set (no JOINTS_1 / WEIGHTS_1)', () => {
    for (const m of json.meshes ?? []) {
      for (const p of m.primitives) {
        expect(p.attributes.JOINTS_1, m.name).toBeUndefined();
        expect(p.attributes.WEIGHTS_1, m.name).toBeUndefined();
      }
    }
    expect(CHARACTER_PERF_BUDGET.maxSkinInfluencesPerVertex).toBe(4);
  });

  it('bind pose follows the contract (+Y up, anatomical right on -X)', async () => {
    const THREE = await import('three');
    const scene = (await loadGltfWithoutImages(url)).scene;
    scene.updateMatrixWorld(true);
    const at = (name: string) => {
      const o = scene.getObjectByName(name);
      expect(o, name).toBeDefined();
      return (o as THREE_.Object3D).getWorldPosition(new THREE.Vector3());
    };
    for (const bone of ['hand_r', 'foot_r', 'upperarm_r', 'thigh_r']) expect(at(bone).x, bone).toBeLessThan(0);
    for (const bone of ['hand_l', 'foot_l']) expect(at(bone).x, bone).toBeGreaterThan(0);
    expect(at(UBC_BONE_MAP.head).y - at(UBC_BONE_MAP.foot_l).y).toBeGreaterThan(1.2);
  });

  it('stays inside triangle, texture and file-size budgets', () => {
    expect(triangleCount(json)).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxTriangles);
    for (const im of json.images ?? []) {
      if (im.bufferView === undefined) continue;
      const bv = json.bufferViews?.[im.bufferView];
      if (!bv) continue;
      const { width, height } = imageSize(bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength));
      expect(Math.max(width, height)).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxTextureSize);
    }
    expect(bytes.length).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxFileBytes);
  });
});

describe.each(animFiles)('animation library %s', (url) => {
  const { json } = readGlb(publicPath(url));
  it('contains every UAL clip the manifest relies on', () => {
    const names = new Set((json.animations ?? []).map((a) => a.name));
    for (const n of UAL_CLIP_NAMES) expect(names.has(n), n).toBe(true);
  });
  it('fits the per-character file budget', () => {
    expect(statSync(publicPath(url)).size).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxFileBytes);
  });
});

describe.each(FIGHTER_IDS)('%s measured stats', (fid) => {
  const c = CHARACTER_ASSETS[fid];
  it('declared stats are within CHARACTER_PERF_BUDGET', () => {
    const m = c.measured;
    expect(m.triangles).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxTriangles);
    expect(m.drawCalls).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxDrawCalls);
    expect(m.materials).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxMaterials);
    expect(m.bones).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxBones);
    expect(m.maxTextureSize).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxTextureSize);
    expect(m.fileBytes).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxFileBytes);
  });
  it('declared file bytes cover the real model + animation files', () => {
    const real = [c.modelUrl, ...(c.animationUrls ?? [])].reduce((s, u) => s + statSync(publicPath(u)).size, 0);
    expect(c.measured.fileBytes).toBeGreaterThanOrEqual(real);
  });
  it('procedural props stay under 3k triangles each', () => {
    const props = measureFighterProps(fid);
    for (const [pid, tris] of Object.entries(props.perProp)) expect(tris, pid).toBeLessThanOrEqual(3000);
  });
});
