import { describe, expect, it } from 'vitest';
import { createCombatSimulation, createMultiMatchConfig } from '../../src/core';
import { cameraTarget, resolveCrowdProfile, resolveFocusSlots, shouldStepSkeleton } from '../../src/render/crowd';
import type { FighterSlot, MultiMatchState } from '../../src/types/combat';

describe('多人降載檔位與焦點', () => {
  it.each([
    [2, 'duel', 1, false, true],
    [3, 'squad', 0.7, false, false],
    [4, 'squad', 0.7, false, false],
    [5, 'crowd', 0.45, true, false],
    [8, 'crowd', 0.45, true, false],
  ] as const)('%i 人套用 %s', (size, tier, scale, detail, shadow) => {
    const profile = resolveCrowdProfile(size, 'high', false);
    expect(profile).toMatchObject({ tier, vfxEmissionScale: scale, reduceSecondaryMeshes: detail, characterCastShadow: shadow });
    for (const device of [resolveCrowdProfile(size, 'high', true), resolveCrowdProfile(size, 'low', false)]) {
      expect(device.vfxEmissionScale).toBeCloseTo(size === 2 ? 1 : scale * 0.7);
      expect(device.reduceSecondaryMeshes).toBe(size !== 2);
      expect(device.maxOcclusionRays).toBe(size === 2 ? 2 : 3);
    }
  });

  it('備援鎖定略過隊友、遭淘汰者與煙幕內敵人，焦點寫回同一陣列', () => {
    const state = createCombatSimulation(createMultiMatchConfig({
      fighters: ['chef', 'chef', 'chef', 'chef'], format: 'team_2v2', teams: [0, 0, 1, 1],
    })).state as MultiMatchState;
    const fighters = state.fighters;
    fighters[0].targetSlot = null;
    fighters[2]!.eliminated = true;
    expect(cameraTarget(fighters, 0)).toBe(3);
    const focus: FighterSlot[] = [1, 2];
    resolveFocusSlots(fighters, 0, 3, focus);
    expect(focus).toEqual([0, 3]);
    fighters[1].zones.push({ id: 1, owner: 1, kind: 'smoke_screen', position: fighters[3]!.position, radius: 1, remainingFrames: 20, totalFrames: 30 });
    expect(cameraTarget(fighters, 0)).toBeNull();
    resolveFocusSlots(fighters, 2, 3, focus);
    expect(focus).toEqual([3]);
  });

  it('60 Hz 時槽每幀安排兩位焦點與 3 位非焦點，120 Hz 重複時槽略過', () => {
    const updates = new Uint8Array(8);
    for (let frame = 1; frame <= 60; frame += 1) {
      let total = 0;
      for (let slot = 0; slot < 8; slot += 1) {
        if (!shouldStepSkeleton(frame - 1, frame, slot as FighterSlot, slot < 2)) continue;
        updates[slot]! += 1;
        total += 1;
      }
      expect(total).toBe(5);
    }
    expect([...updates]).toEqual([60, 60, 30, 30, 30, 30, 30, 30]);
    expect(shouldStepSkeleton(10, 10, 7, false)).toBe(false);
    expect(shouldStepSkeleton(10, 12, 7, false)).toBe(true);
  });
});
