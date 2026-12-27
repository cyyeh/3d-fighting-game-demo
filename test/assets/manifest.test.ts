/**
 * 12 位角色資產設定：契約欄位、身高比例、20 個 ActionState、8 個骨骼掛載點、道具與配色版本完整註冊。
 */

import { describe, expect, it } from 'vitest';
import { ROSTER } from '../../src/data/roster';
import { CHARACTER_ASSETS, CHARACTER_MANIFEST, KNOCKDOWN_GROUND_MARKER } from '../../src/assets/characters/manifest';
import { impactMarkersOf, MOVE_TIMINGS } from '../../src/assets/characters/clips/timings';
import { UBC_ALL_BONES, UBC_BONE_MAP } from '../../src/assets/characters/rigBones';
import { SEMANTIC_BONES } from '../../src/assets/characters/types';
import { CHARACTER_SCALE, CHARACTER_VARIANTS, SOCKET_NAMES } from '../../src/types/assets';
import { ACTION_STATES, ATTACK_ACTION_STATES, FIGHTER_IDS, LOOPING_ACTION_STATES, type ActionState } from '../../src/types/combat';

const boneSet = new Set<string>(UBC_ALL_BONES);

describe('character manifest', () => {
  it('registers exactly the 12 roster fighters', () => {
    expect(FIGHTER_IDS).toHaveLength(12);
    expect(Object.keys(CHARACTER_ASSETS).sort()).toEqual([...FIGHTER_IDS].sort());
    expect(Object.keys(CHARACTER_MANIFEST).sort()).toEqual([...FIGHTER_IDS].sort());
  });

  it('semantic bone map points at real UBC bones', () => {
    for (const b of SEMANTIC_BONES) expect(boneSet.has(UBC_BONE_MAP[b]), b).toBe(true);
  });

  describe.each(FIGHTER_IDS)('%s', (fid) => {
    const c = CHARACTER_ASSETS[fid];
    const spec = ROSTER[fid];

    it('matches roster scale contract (1u = 1m, height ± tolerance, collision radius)', () => {
      expect(c.fighterId).toBe(fid);
      expect(c.heightMeters).toBe(spec.visual.heightMeters);
      expect(Math.abs(c.heightMeters - CHARACTER_SCALE.standingHeight)).toBeLessThanOrEqual(CHARACTER_SCALE.heightTolerance);
      expect(c.collisionRadius).toBe(CHARACTER_SCALE.collisionRadius);
    });

    it('registers all 8 sockets on existing bones', () => {
      expect(Object.keys(c.sockets).sort()).toEqual([...SOCKET_NAMES].sort());
      for (const s of SOCKET_NAMES) {
        const sock = c.sockets[s];
        expect(sock.boneName, s).toBeTruthy();
        expect(boneSet.has(sock.boneName), `${s} → ${sock.boneName}`).toBe(true);
        for (const v of [...(sock.offset ?? []), ...(sock.rotation ?? [])]) expect(Number.isFinite(v)).toBe(true);
      }
    });

    it('binds a clip for every ActionState (in-place, correct loop flag)', () => {
      expect(Object.keys(c.clips).sort()).toEqual([...ACTION_STATES].sort());
      for (const a of ACTION_STATES) {
        const b = c.clips[a];
        expect(b.clip, a).toMatch(/^(ual:|kf:)/);
        expect(b.rootMotion, a).toBe('in_place');
        expect(b.loop, a).toBe((LOOPING_ACTION_STATES as readonly ActionState[]).includes(a));
      }
    });

    it('attack impact markers equal the core frame table (active start / total)', () => {
      for (const a of ATTACK_ACTION_STATES) {
        const markers = c.clips[a].impactMarkers ?? [];
        const timing = MOVE_TIMINGS[fid][a];
        expect(markers, a).toEqual(impactMarkersOf(fid, a));
        expect(markers.length, a).toBe(timing.hits.length);
        markers.forEach((m, i) => {
          expect(m).toBeGreaterThan(0);
          expect(m).toBeLessThan(1);
          if (i > 0) expect(m).toBeGreaterThan(markers[i - 1] ?? 0);
          expect(m).toBeCloseTo((timing.hits[i] ?? 0) / timing.total, 6);
        });
      }
    });

    it('marks the knockdown ground contact', () => {
      expect(c.clips.knockdown.impactMarkers).toEqual([KNOCKDOWN_GROUND_MARKER]);
    });

    it('declares 4-way move and dash clips', () => {
      for (const key of ['move', 'dash'] as const) {
        const set = c.directionalClips?.[key];
        expect(set, key).toBeDefined();
        for (const d of ['forward', 'backward', 'left', 'right'] as const) {
          expect(set?.[d].clip, `${key}.${d}`).toMatch(/^(ual:|kf:)/);
          expect(set?.[d].rootMotion).toBe('in_place');
        }
      }
    });

    it('mirrors roster props (socket, stowed socket, activeIn) with placements', () => {
      expect(c.props.map((p) => p.propId).sort()).toEqual(spec.visual.props.map((p) => p.id).sort());
      for (const rp of spec.visual.props) {
        const mp = c.props.find((p) => p.propId === rp.id);
        expect(mp?.socket, rp.id).toBe(rp.socket);
        expect(mp?.stowedSocket, rp.id).toBe(rp.stowedSocket);
        expect(mp?.activeIn, rp.id).toEqual(rp.activeIn);
        expect(CHARACTER_MANIFEST[fid].placements.some((pl) => pl.propId === rp.id), rp.id).toBe(true);
      }
    });

    it('defines both palette variants', () => {
      for (const v of CHARACTER_VARIANTS) expect(c.variants[v]?.label, v).toBeTruthy();
    });
  });
});
