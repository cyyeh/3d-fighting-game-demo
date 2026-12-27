/**
 * 道具作用端朝向（供整合層 VFX 以 getPropAnchorWorldPosition(propId, 'tip') 發射投射物）：
 * 不離手的投射／噴射招式在第一命中幀，握點 → tip 方向須朝角色前方（+Z），避免水柱、電弧、蒸氣、冷霧往天上或身後噴。
 * 投擲類道具（閃光彈、杜瓦瓶）在出手瞬間離手，朝向不限。
 */

import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { CHARACTER_ASSETS } from '../../src/assets/characters/manifest';
import { ROSTER } from '../../src/data/roster';
import { ATTACK_ACTION_STATES, FIGHTER_IDS, type ActionState, type FighterId } from '../../src/types/combat';
import { createTestRig } from './helpers/rigFixture';

const THROWN_WEAPONS = new Set(['flash_grenade', 'ln2_flask']);

function emitterMoves(fid: FighterId): { action: ActionState; propId: string }[] {
  const out: { action: ActionState; propId: string }[] = [];
  for (const action of ATTACK_ACTION_STATES) {
    const move = ROSTER[fid].moves[action];
    if (!move || !move.tags.includes('projectile') || !move.weaponId || THROWN_WEAPONS.has(move.weaponId)) continue;
    const prop = ROSTER[fid].visual.props.find((p) => p.weaponId === move.weaponId);
    if (prop) out.push({ action, propId: prop.id });
  }
  return out;
}

const cases = FIGHTER_IDS.flatMap((fid) => emitterMoves(fid).map((m) => [fid, m.action, m.propId] as const));

describe('projectile emitters point forward at the first impact frame', () => {
  it('covers every non-thrown projectile move', () => {
    expect(cases.length).toBeGreaterThanOrEqual(6);
  });

  it.each(cases)('%s %s → %s tip faces the opponent', async (fid, action, propId) => {
    const t = await createTestRig(fid);
    const p = CHARACTER_ASSETS[fid].clips[action].impactMarkers?.[0] ?? 0.5;
    t.rig.playState({ action, actionInstance: 1, drive: { mode: 'normalized', progress: p }, fadeSeconds: 0 }, 1 / 60);
    t.rig.root.updateMatrixWorld(true);
    const grip = t.rig.getPropAnchorWorldPosition(propId, 'grip', new THREE.Vector3());
    const tip = t.rig.getPropAnchorWorldPosition(propId, 'tip', new THREE.Vector3());
    const dir = tip.clone().sub(grip).normalize();
    t.rig.dispose();
    expect(dir.z, `${fid} ${action} ${propId}: grip→tip ${dir.toArray().map((v) => v.toFixed(2)).join(',')}`).toBeGreaterThanOrEqual(0.5);
    expect(tip.z, `${fid} ${action} ${propId}: tip z`).toBeGreaterThan(0.3);
  });
});
