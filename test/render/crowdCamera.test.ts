import { PerspectiveCamera, Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { createCombatSimulation, createMultiMatchConfig } from '../../src/core';
import { createCrowdCamera, solveOverviewFraming } from '../../src/render/crowdCamera';
import { threatWidening } from '../../src/render/camera';
import { yawFromDirection, type FighterId, type MultiCombatEvent, type MultiMatchState } from '../../src/types/combat';
import { CAMERA_CLEARANCE } from '../../src/types/stage';

function stateWith(count: number): MultiMatchState {
  const fighters: FighterId[] = Array.from({ length: count }, () => 'chef');
  const state = createCombatSimulation(createMultiMatchConfig({ fighters })).state as MultiMatchState;
  state.phase = 'fighting';
  return state;
}

const sizes = [3, 4, 5, 6, 7, 8];
const aspects = [16 / 9, 780 / 320, 390 / 844, 1.25];
const point = () => ({ x: 0, y: 0, z: 0 });

function checkPosition(position: ReturnType<typeof point>) {
  expect(Math.hypot(position.x, position.z)).toBeLessThanOrEqual(CAMERA_CLEARANCE.orbitMaxRadius);
  expect(position.y).toBeGreaterThanOrEqual(CAMERA_CLEARANCE.minHeight);
  expect(position.y).toBeLessThanOrEqual(CAMERA_CLEARANCE.maxHeight);
  expect(CAMERA_CLEARANCE.overheadClearHeight - position.y).toBeGreaterThanOrEqual(1);
}

function action(slot: 1 | 6): MultiCombatEvent {
  return {
    type: 'hit', tick: 1, attacker: slot, defender: 4, moveId: null, source: 'melee',
    position: { x: 0, y: 1, z: 0 }, direction: { x: 0, y: 0, z: 1 },
    damage: 1, counter: false, comboCount: 1, reaction: 'hit_light',
    feedback: { strength: 'light', hitstopFrames: 0, shake: null },
  };
}

describe('多人鎖定與觀戰構圖', () => {
  it.each(sizes)('%i 人換目標平滑，操作 yaw 與呈現前方一致', (count) => {
    const state = stateWith(count);
    const director = createCrowdCamera(0, undefined);
    const poses = state.fighters.map((f) => ({ ...f.position, yaw: f.facingYaw }));
    for (const aspect of aspects) {
      director.reset(state.fighters);
      state.fighters[0].targetSlot = 1;
      director.read(state.fighters, [], 0);
      const frame = { dt: 1 / 60, state };
      const out = director.update(poses, frame, aspect, false, true);
      expect(director.status.focusSlots).toEqual([0, 1]);
      state.fighters[0].targetSlot = 2;
      director.read(state.fighters, [], frame.dt);
      for (let i = 0; i < 60; i += 1) {
        const previous = { ...out.position };
        director.update(poses, frame, aspect, false);
        checkPosition(out.position);
        const moved = Math.hypot(out.position.x - previous.x, out.position.y - previous.y, out.position.z - previous.z);
        expect(moved).toBeLessThan(2);
        expect(director.inputYaw).toBeCloseTo(yawFromDirection(out.lookAt.x - out.position.x, out.lookAt.z - out.position.z), 9);
      }
      expect(director.status.focusSlots).toEqual([0, 2]);
    }
  });

  it.each(sizes)('%i 人在滿場環形與固定種子散點的腳、頭均入鏡', (count) => {
    const out = { position: point(), lookAt: point(), fov: 40 };
    const camera = new PerspectiveCamera(40, 1, 0.1, 80);
    const projected = new Vector3();
    const points = stateWith(count).fighters.map((f) => ({ ...f.position }));
    let seed = 23;
    for (let sample = 0; sample < 25; sample += 1) {
      if (sample > 0) {
        for (let slot = 0; slot < count; slot += 1) {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          const theta = sample === 1 ? slot * 2 * Math.PI / count : seed / 2 ** 32 * 2 * Math.PI;
          const radius = sample === 1 ? 12 : 12 * Math.sqrt((seed % 997) / 997);
          points[slot] = { x: radius * Math.cos(theta), y: (seed % 5) / 2, z: radius * Math.sin(theta) };
        }
      }
      for (const aspect of aspects) {
        solveOverviewFraming(points, count, aspect, sample * 0.31, out);
        checkPosition(out.position);
        camera.position.set(out.position.x, out.position.y, out.position.z);
        camera.lookAt(out.lookAt.x, out.lookAt.y, out.lookAt.z);
        camera.aspect = aspect;
        camera.fov = out.fov;
        camera.updateProjectionMatrix();
        camera.updateMatrixWorld();
        for (const p of points) {
          for (const y of [p.y, p.y + 1.75]) {
            projected.set(p.x, y, p.z).project(camera);
            expect(Math.max(Math.abs(projected.x), Math.abs(projected.y), Math.abs(projected.z))).toBeLessThanOrEqual(1);
          }
        }
      }
    }
  });

  it('第三方距離 2.5–5 m 內遞增拉遠量', () => {
    const weights = [6, 5, 4.5, 3.5, 2.5, 2].map(threatWidening);
    expect(weights[0]).toBe(0);
    expect(weights[2]).toBeCloseTo(0.104);
    expect(weights[3]).toBeCloseTo(0.648);
    expect(weights[5]).toBe(1);
  });

  it('觀戰跟隨循環略過淘汰者，auto 停留 2 s、必殺立即切、無交戰 6 s 回鳥瞰', () => {
    const state = stateWith(8);
    const director = createCrowdCamera(null, 'overview');
    director.reset(state.fighters);
    expect(director.status.followSlot).toBeNull();
    director.setSpectatorMode('follow');
    expect(director.status.followSlot).toBe(0);
    expect(director.cycleFollow(-1)).toBe(7);
    state.fighters[7]!.eliminated = true;
    director.read(state.fighters, [], 0);
    expect(director.status.followSlot).toBe(0);
    expect(director.followSlot(7)).toBe(false);
    director.setSpectatorMode('auto');
    director.read(state.fighters, [action(1)], 0);
    expect(director.status.followSlot).toBe(1);
    director.read(state.fighters, [action(6)], 1.9);
    expect(director.status.followSlot).toBe(1);
    director.read(state.fighters, [action(6)], 0.2);
    expect(director.status.followSlot).toBe(6);
    director.read(state.fighters, [{ type: 'ultimate_start', tick: 0, slot: 1, cinematicFrames: 30, moveId: 'chef:ultimate' }], 0.1);
    expect(director.status.followSlot).toBe(1);
    director.read(state.fighters, [], 6.1);
    expect(director.status.followSlot).toBeNull();
    expect(director.overview).toBe(true);
  });
});
