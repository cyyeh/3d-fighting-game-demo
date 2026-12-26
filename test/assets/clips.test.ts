/**
 * 片段庫：每位角色 manifest 參照的片段（20 個 ActionState + 四向 move/dash）全部可解析，
 * 軌道只指向真實骨骼、全部 in-place（無 root 位移、pelvis 水平不動）、關鍵幀片段長度 = 核心總幀，
 * 以及標準化進度 → 片段時間的同步扭曲（impact / adrenaline / knockdown）。
 */

import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { measureHorizontalRootMotion } from '../../src/assets/characters/animation/rootMotion';
import { clamp01, unwarpProgress, warpProgress } from '../../src/assets/characters/animation/sync';
import { adrenalineSyncMarkers, MOVE_TIMINGS, REACTION_SYNC } from '../../src/assets/characters/clips/timings';
import { CHARACTER_ASSETS, CHARACTER_MANIFEST } from '../../src/assets/characters/manifest';
import { debugRig, type RigDebugHandle } from '../../src/assets/characters/rig';
import { ACTION_STATES, ATTACK_ACTION_STATES, FIGHTER_IDS, type ActionState } from '../../src/types/combat';
import { createTestRig, type TestRig } from './helpers/rigFixture';

const FIXED_FRAMES: Partial<Record<ActionState, number>> = {
  wakeup: 24,
  guard_break: 50,
  victory: 90,
  defeat: 90,
  dash: 18,
};

describe('progress sync helpers', () => {
  it('clamps', () => {
    expect(clamp01(-1)).toBe(0);
    expect(clamp01(2)).toBe(1);
    expect(warpProgress(Number.NaN, [0.3], [0.2])).toBe(0);
  });

  it('maps sync markers onto clip impact markers piecewise-linearly', () => {
    const impact = [0.3, 0.6];
    const sync = [0.2, 0.7];
    expect(warpProgress(0, impact, sync)).toBe(0);
    expect(warpProgress(1, impact, sync)).toBe(1);
    expect(warpProgress(0.2, impact, sync)).toBeCloseTo(0.3, 9);
    expect(warpProgress(0.7, impact, sync)).toBeCloseTo(0.6, 9);
    expect(warpProgress(0.45, impact, sync)).toBeCloseTo(0.45, 9);
    let prev = -1;
    for (let p = 0; p <= 1.0001; p += 0.01) {
      const w = warpProgress(p, impact, sync);
      expect(w).toBeGreaterThanOrEqual(prev);
      expect(unwarpProgress(w, impact, sync)).toBeCloseTo(Math.min(1, p), 6);
      prev = w;
    }
  });

  it('falls back to identity on missing or invalid markers', () => {
    expect(warpProgress(0.4, [0.3], undefined)).toBeCloseTo(0.4, 9);
    expect(warpProgress(0.4, [0.3, 0.5], [0.2])).toBeCloseTo(0.4, 9);
    expect(warpProgress(0.4, [0.5, 0.3], [0.2, 0.6])).toBeCloseTo(0.4, 9);
    expect(warpProgress(0.4, [0.3], [1.2])).toBeCloseTo(0.4, 9);
  });

  it('adrenaline timelines keep hits inside (0, 1) and shift them earlier or equal', () => {
    for (const fid of FIGHTER_IDS) {
      for (const a of ATTACK_ACTION_STATES) {
        const m = MOVE_TIMINGS[fid][a];
        const fast = adrenalineSyncMarkers(fid, a);
        expect(fast.length).toBe(m.hits.length);
        fast.forEach((v, i) => {
          expect(v).toBeGreaterThan(0);
          expect(v).toBeLessThan(1);
          if (i > 0) expect(v).toBeGreaterThan(fast[i - 1] ?? 0);
        });
        const startup = Math.round(m.activeStart / 1.2);
        const total = startup + (m.activeEnd + 1 - m.activeStart) + Math.round((m.total - m.activeEnd - 1) / 1.2);
        expect(fast[0]).toBeCloseTo(((m.hits[0] ?? 0) - m.activeStart + startup) / total, 9);
      }
    }
  });
});

describe.each(FIGHTER_IDS)('%s clip library', (fid) => {
  let t: TestRig;
  let dbg: RigDebugHandle;

  beforeAll(async () => {
    t = await createTestRig(fid);
    const d = debugRig(t.rig);
    if (!d) throw new Error('debug handle missing');
    dbg = d;
  });
  afterAll(() => t.rig.dispose());

  it('resolves every clip the manifest references', () => {
    expect(dbg.library.missing).toEqual([]);
    const c = CHARACTER_ASSETS[fid];
    for (const a of ACTION_STATES) expect(dbg.library.clips.has(c.clips[a].clip), `${a} → ${c.clips[a].clip}`).toBe(true);
    for (const key of ['move', 'dash'] as const) {
      const set = c.directionalClips?.[key];
      for (const d of ['forward', 'backward', 'left', 'right'] as const) {
        const name = set?.[d].clip ?? '';
        expect(dbg.library.clips.has(name), `${key}.${d} → ${name}`).toBe(true);
      }
    }
  });

  it('action table binds every ActionState with directional / sync metadata', () => {
    for (const a of ACTION_STATES) {
      const e = dbg.table[a];
      expect(e.clip.name, a).toBe(CHARACTER_ASSETS[fid].clips[a].clip);
      expect(e.clip.duration, a).toBeGreaterThan(0);
    }
    expect(dbg.table.move.directional).toBeDefined();
    expect(dbg.table.move.baseSpeed ?? 0).toBeGreaterThan(0.5);
    expect(dbg.table.dash.directional).toBeDefined();
    expect(dbg.table.knockdown.defaultSync).toEqual([REACTION_SYNC.knockdownLand]);
    for (const a of ATTACK_ACTION_STATES) expect(dbg.table[a].adrenalineSync, a).toEqual(adrenalineSyncMarkers(fid, a));
  });

  it('tracks only target real bones with finite values and unit quaternions', () => {
    const names = new Set(dbg.library.solver.rest.names);
    const pelvis = CHARACTER_MANIFEST[fid].bones.pelvis;
    for (const clip of dbg.library.clips.values()) {
      expect(clip.tracks.length, clip.name).toBeGreaterThan(10);
      for (const track of clip.tracks) {
        const dot = track.name.lastIndexOf('.');
        const node = track.name.slice(0, dot);
        const prop = track.name.slice(dot + 1);
        expect(names.has(node), `${clip.name}: ${track.name}`).toBe(true);
        expect(['quaternion', 'position'], `${clip.name}: ${track.name}`).toContain(prop);
        if (prop === 'position') expect(node, `${clip.name}: ${track.name}`).toBe(pelvis);
        for (const v of track.values) expect(Number.isFinite(v), `${clip.name}: ${track.name}`).toBe(true);
        if (prop === 'quaternion') {
          for (let i = 0; i < track.values.length; i += 4) {
            const len = Math.hypot(track.values[i] ?? 0, track.values[i + 1] ?? 0, track.values[i + 2] ?? 0, track.values[i + 3] ?? 0);
            expect(len).toBeCloseTo(1, 3);
          }
        }
      }
    }
  });

  it('every clip is in-place (no root translation, pelvis stays over the origin)', () => {
    const bones = CHARACTER_MANIFEST[fid].bones;
    for (const clip of dbg.library.clips.values()) {
      const r = measureHorizontalRootMotion(clip, dbg.library.pelvis, bones.pelvis, bones.root);
      expect(r.rootTracks, clip.name).toBe(0);
      expect(r.maxPelvisHorizontal, clip.name).toBeLessThan(0.005);
    }
  });

  it('keyframe attack clips last exactly the core total frames (60 Hz)', () => {
    for (const a of ATTACK_ACTION_STATES) {
      const clip = dbg.table[a].clip;
      expect(clip.name).toBe(`kf:${fid}/${a}`);
      expect(clip.duration * 60, a).toBeCloseTo(MOVE_TIMINGS[fid][a].total, 3);
    }
    for (const [a, frames] of Object.entries(FIXED_FRAMES) as [ActionState, number][]) {
      expect(dbg.table[a].clip.duration * 60, a).toBeCloseTo(frames, 3);
    }
  });

  it('attack poses actually move: the weapon hand travels between start and first impact', () => {
    const hand = CHARACTER_MANIFEST[fid].bones.hand_r;
    const handL = CHARACTER_MANIFEST[fid].bones.hand_l;
    for (const a of ATTACK_ACTION_STATES) {
      const clip = dbg.table[a].clip;
      const impact = (CHARACTER_ASSETS[fid].clips[a].impactMarkers?.[0] ?? 0.5) * clip.duration;
      const moved = [hand, handL, CHARACTER_MANIFEST[fid].bones.spine_03].some((bone) => {
        const track = clip.tracks.find((tr) => tr.name === `${bone}.quaternion`);
        if (!track) return false;
        const q0 = sampleQuat(track, 0);
        const q1 = sampleQuat(track, impact);
        return q0.angleTo(q1) > THREE.MathUtils.degToRad(8);
      });
      expect(moved, a).toBe(true);
    }
  });
});

function sampleQuat(track: THREE.KeyframeTrack, time: number): THREE.Quaternion {
  const times = track.times;
  let i = 0;
  while (i < times.length - 1 && (times[i + 1] ?? Infinity) <= time) i++;
  const a = new THREE.Quaternion().fromArray(track.values, i * 4);
  if (i >= times.length - 1) return a;
  const b = new THREE.Quaternion().fromArray(track.values, (i + 1) * 4);
  const t0 = times[i] ?? 0;
  const t1 = times[i + 1] ?? t0;
  return a.slerp(b, t1 > t0 ? (time - t0) / (t1 - t0) : 0);
}
