import { Color, Matrix4, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createCombatSimulation, createMultiMatchConfig } from '../../src/core';
import { createCrowdMarkers } from '../../src/render/crowdMarkers';
import type { MultiMatchState } from '../../src/types/combat';

describe('InstancedMesh 腳底陰影與隊伍標記', () => {
  it('壓縮存活實例、依離地高度縮淡、重傳 WebGL 屬性並完整釋放', () => {
    const state = createCombatSimulation(createMultiMatchConfig({
      fighters: ['chef', 'chef', 'chef', 'chef'], format: 'team_2v2', teams: [0, 0, 1, 1],
    })).state as MultiMatchState;
    const poses = state.fighters.map((f, i) => ({ ...f.position, y: i * 1.25, yaw: f.facingYaw }));
    state.fighters[2]!.eliminated = true;
    const markers = createCrowdMarkers();
    const { shadows, rings, root } = markers;
    markers.update(state.fighters, poses, Uint8Array.of(1, 1, 1, 1), 1, 0);
    expect(root.children).toEqual([shadows, rings]);
    expect(shadows.count).toBe(3);
    expect(rings.count).toBe(3);

    const matrix = new Matrix4();
    const scale = new Vector3();
    shadows.getMatrixAt(0, matrix);
    const grounded = scale.setFromMatrixScale(matrix).x;
    shadows.getMatrixAt(1, matrix);
    expect(grounded).toBeCloseTo(0.55);
    expect(scale.setFromMatrixScale(matrix).x).toBeLessThan(grounded);
    const opacity = shadows.geometry.getAttribute('instanceOpacity');
    expect(opacity.getX(0)).toBeCloseTo(0.5);
    expect(opacity.getX(1)).toBeLessThan(opacity.getX(0));
    expect(opacity.getX(2)).toBeCloseTo(0.1);
    const color = new Color();
    rings.getColorAt(1, color);
    expect(color.getHexString()).toBe('e8473b');
    rings.getColorAt(2, color);
    expect(color.getHexString()).toBe('3b82e8');

    const version = shadows.instanceMatrix.version;
    markers.handleContextRestored();
    expect(shadows.instanceMatrix.version).toBe(version + 1);
    const disposals = [shadows, rings, shadows.geometry, rings.geometry, shadows.material,
      rings.material, shadows.material.alphaMap!].map((resource) => vi.spyOn(resource, 'dispose'));
    markers.dispose();
    markers.dispose();
    expect(root.children).toHaveLength(0);
    for (const dispose of disposals) expect(dispose).toHaveBeenCalledOnce();
  });
});
