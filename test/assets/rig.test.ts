/**
 * CharacterRigInstance 執行期行為（以真實 GLB 在 Node 建立完整實例）：
 * 尺寸與朝向、8 個掛載點、所有 ActionState 播放、標準化進度同步（含腎上腺素、跳幀交叉淡化）、
 * 四向混合、道具 activeIn 搬移、狀態視覺提示、效能預算與 dispose。
 */

import * as THREE from 'three';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MOVE_TIMINGS } from '../../src/assets/characters/clips/timings';
import { CHARACTER_ASSETS } from '../../src/assets/characters/manifest';
import { debugRig } from '../../src/assets/characters/rig';
import type { CharacterRigInstanceExt, SyncedRigPlayState } from '../../src/assets/characters/types';
import { CHARACTER_PERF_BUDGET, CHARACTER_SCALE, CHARACTER_VARIANTS, SOCKET_NAMES, type SocketName } from '../../src/types/assets';
import { ACTION_STATES, ATTACK_ACTION_STATES, FIGHTER_IDS, LOOPING_ACTION_STATES, type ActionState } from '../../src/types/combat';
import { createTestRig, type TestRig } from './helpers/rigFixture';

let nextInstance = 100;

function play(rig: CharacterRigInstanceExt, action: ActionState, progress: number, extra: Partial<SyncedRigPlayState> = {}, dt = 1 / 60): void {
  const looping = (LOOPING_ACTION_STATES as readonly ActionState[]).includes(action);
  rig.playState(
    {
      action,
      actionInstance: extra.actionInstance ?? nextInstance++,
      drive: looping ? { mode: 'timestep', timeScale: 1 } : { mode: 'normalized', progress },
      fadeSeconds: 0,
      ...extra,
    },
    dt,
  );
  rig.root.updateMatrixWorld(true);
}

function topAction(rig: CharacterRigInstanceExt): { clip: string; weight: number; time: number } {
  const acts = actions(rig);
  const top = acts[acts.length - 1];
  if (!top) throw new Error('no active action');
  return top;
}

/** 作用中 action（片段名去掉 A/B 重播池的 `#n` 複本後綴）。 */
function actions(rig: CharacterRigInstanceExt): { clip: string; weight: number; time: number }[] {
  return (debugRig(rig)?.animator.debugActions() ?? []).map((a) => ({ ...a, clip: a.clip.replace(/#\d+$/, '') }));
}

function socket(rig: CharacterRigInstanceExt, s: SocketName): THREE.Vector3 {
  return rig.getSocketWorldPosition(s, new THREE.Vector3());
}

function bonesFinite(rig: CharacterRigInstanceExt): boolean {
  let ok = true;
  rig.root.traverse((o) => {
    if ((o as THREE.Bone).isBone) {
      const q = o.quaternion;
      if (![q.x, q.y, q.z, q.w, o.position.x, o.position.y, o.position.z].every(Number.isFinite)) ok = false;
    }
  });
  return ok;
}

describe.each(FIGHTER_IDS)('%s rig instance', (fid) => {
  let t: TestRig;
  let rig: CharacterRigInstanceExt;
  const contract = CHARACTER_ASSETS[fid];

  beforeAll(async () => {
    t = await createTestRig(fid);
    rig = t.rig;
  });
  afterAll(() => rig.dispose());

  it('matches the scale contract and faces +Z with anatomical right on -X', () => {
    expect(rig.fighterId).toBe(fid);
    expect(Math.abs(rig.heightMeters - contract.heightMeters)).toBeLessThan(0.03);
    expect(Math.abs(rig.heightMeters - CHARACTER_SCALE.standingHeight)).toBeLessThanOrEqual(CHARACTER_SCALE.heightTolerance + 0.01);
    play(rig, 'idle', 0);
    expect(socket(rig, 'foot_r').x).toBeLessThan(0);
    expect(socket(rig, 'foot_l').x).toBeGreaterThan(0);
    expect(Math.min(socket(rig, 'foot_r').y, socket(rig, 'foot_l').y)).toBeLessThan(0.2);
    const head = socket(rig, 'head');
    expect(head.y).toBeGreaterThan(socket(rig, 'chest').y);
    expect(socket(rig, 'chest').y).toBeGreaterThan(socket(rig, 'hips').y);
    expect(head.y).toBeGreaterThan(contract.heightMeters * 0.8);
    expect(Math.hypot(head.x, head.z)).toBeLessThan(0.3);
  });

  it('registers all 8 sockets as bone-attached objects with finite world positions', () => {
    for (const s of SOCKET_NAMES) {
      const obj = rig.getSocketObject(s);
      expect(obj.name, s).toBe(`Socket_${s}`);
      expect(obj.parent && (obj.parent as THREE.Bone).isBone, s).toBe(true);
      expect(obj.parent?.name, s).toBe(contract.sockets[s].boneName);
      const p = socket(rig, s);
      expect([p.x, p.y, p.z].every(Number.isFinite), s).toBe(true);
      const target = new THREE.Vector3();
      expect(rig.getSocketWorldPosition(s, target)).toBe(target);
    }
  });

  it('plays every ActionState across its normalized range without NaN', () => {
    for (const a of ACTION_STATES) {
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        play(rig, a, p);
        expect(bonesFinite(rig), `${a}@${p}`).toBe(true);
        expect(rig.getSocketWorldPosition('hand_r').y, `${a}@${p}`).toBeGreaterThan(-0.2);
      }
      const names = actions(rig).map((x) => x.clip);
      expect(names, a).toContain(a === 'dash' ? contract.directionalClips?.dash?.forward.clip : contract.clips[a].clip);
    }
  });

  it('maps core normalized progress so impact markers land on the active start frame', () => {
    for (const a of ATTACK_ACTION_STATES) {
      const markers = contract.clips[a].impactMarkers ?? [];
      const instance = nextInstance++;
      for (const m of markers) {
        play(rig, a, m, { actionInstance: instance });
        const top = topAction(rig);
        expect(top.clip).toBe(`kf:${fid}/${a}`);
        expect(top.time / (MOVE_TIMINGS[fid][a].total / 60), a).toBeCloseTo(m, 4);
      }
    }
  });

  it('warps explicit syncMarkers onto the clip impact', () => {
    const a = 'heavy';
    const impact = contract.clips[a].impactMarkers?.[0] ?? 0.4;
    const sync = impact * 0.7;
    play(rig, a, sync, { syncMarkers: [sync] });
    expect(topAction(rig).time / (MOVE_TIMINGS[fid][a].total / 60)).toBeCloseTo(impact, 4);
  });

  it('latches the adrenaline timeline at action start so hits still sync', () => {
    rig.setVisualFlags({ adrenaline: true });
    const a = ATTACK_ACTION_STATES.find((x) => Math.abs((rig.getImpactMarkers(x)[0] ?? 0) - (contract.clips[x].impactMarkers?.[0] ?? 0)) > 1e-3);
    if (!a) throw new Error('no attack with a distinct adrenaline timeline');
    const fast = rig.getImpactMarkers(a);
    const impact = contract.clips[a].impactMarkers?.[0] ?? 0;
    const instance = nextInstance++;
    play(rig, a, 0, { actionInstance: instance });
    play(rig, a, fast[0] ?? 0, { actionInstance: instance });
    expect(topAction(rig).time / (MOVE_TIMINGS[fid][a].total / 60)).toBeCloseTo(impact, 4);
    // 中途關閉腎上腺素不改變本次動作的時間軸
    rig.setVisualFlags({ adrenaline: false });
    play(rig, a, fast[0] ?? 0, { actionInstance: instance });
    expect(topAction(rig).time / (MOVE_TIMINGS[fid][a].total / 60)).toBeCloseTo(impact, 4);
    expect(rig.getImpactMarkers(a)).toEqual(contract.clips[a].impactMarkers);
  });

  it('cross-fades replays of the same action and normalized jumps (absorb / whiff)', () => {
    const dbg = debugRig(rig);
    expect(dbg).toBeDefined();
    play(rig, 'idle', 0, { fadeSeconds: 0 });
    const i1 = nextInstance++;
    play(rig, 'light_1', 0.5, { actionInstance: i1, fadeSeconds: 0 });
    expect(dbg?.animator.layerCount).toBe(1);
    // 同動作新 instance → 重播並短暫交叉淡化
    const i2 = nextInstance++;
    rig.playState({ action: 'light_1', actionInstance: i2, drive: { mode: 'normalized', progress: 0 } }, 1 / 60);
    expect(dbg?.animator.layerCount).toBe(2);
    const weights = dbg?.animator.debugActions().reduce((s, x) => s + x.weight, 0) ?? 0;
    expect(weights).toBeCloseTo(1, 4);
    for (let i = 0; i < 20; i++) rig.playState({ action: 'light_1', actionInstance: i2, drive: { mode: 'normalized', progress: (i + 1) / 40 } }, 1 / 60);
    expect(dbg?.animator.layerCount).toBe(1);
    // 同 instance 進度大幅跳躍（核心 jumpTo / whiffJumpTo）→ 交叉淡化而非瞬切
    rig.playState({ action: 'light_1', actionInstance: i2, drive: { mode: 'normalized', progress: 0.95 } }, 1 / 60);
    expect(dbg?.animator.layerCount).toBe(2);
    expect(dbg?.animator.current?.progress).toBeCloseTo(0.95, 6);
  });

  it('advances looping states by timestep and blends 4-way locomotion', () => {
    play(rig, 'idle', 0, { fadeSeconds: 0 });
    const t0 = topAction(rig).time;
    rig.playState({ action: 'idle', actionInstance: nextInstance - 1, drive: { mode: 'timestep', timeScale: 1 } }, 0.25);
    expect(topAction(rig).time).toBeGreaterThan(t0);

    const move = (forward: number, right: number) => {
      const inst = nextInstance++;
      for (let i = 0; i < 30; i++) rig.playState({ action: 'move', actionInstance: inst, drive: { mode: 'timestep', timeScale: 1 }, locomotion: { forward, right }, fadeSeconds: 0 }, 1 / 60);
      const acts = actions(rig);
      return acts.reduce((best, a) => (a.weight > best.weight ? a : best), { clip: '', weight: -1, time: 0 });
    };
    const set = contract.directionalClips?.move;
    expect(move(3, 0).clip).toBe(set?.forward.clip);
    expect(move(-3, 0).clip).toBe(set?.backward.clip);
    expect(move(0, 3).clip).toBe(set?.right.clip);
    expect(move(0, -3).clip).toBe(set?.left.clip);
  });

  it('moves activeIn props between stowed socket and hand', () => {
    const switching = contract.props.filter((p) => p.activeIn && p.activeIn.length > 0);
    for (const p of switching) {
      play(rig, 'idle', 0);
      expect(rig.getActiveProps(), p.propId).not.toContain(p.propId);
      const action = p.activeIn?.[0] as ActionState;
      play(rig, action, 0.5);
      expect(rig.getActiveProps(), `${p.propId} in ${action}`).toContain(p.propId);
      const grip = rig.getPropAnchorWorldPosition(p.propId, 'grip', new THREE.Vector3());
      expect(grip.distanceTo(socket(rig, p.socket)), p.propId).toBeLessThan(0.05);
    }
    play(rig, 'idle', 0);
    expect(rig.getActiveProps()).toEqual([]);
  });

  it('reaches forward toward the opponent on light_1 and heavy impacts', () => {
    const limbs = (): number => Math.max(...(['hand_r', 'hand_l', 'foot_r', 'foot_l'] as const).map((s) => socket(rig, s).z));
    const tips = (): number => Math.max(...contract.props.map((p) => rig.getPropAnchorWorldPosition(p.propId, 'tip', new THREE.Vector3()).z));
    play(rig, 'idle', 0);
    const idleLimbs = limbs();
    for (const a of ['light_1', 'heavy'] as const) {
      play(rig, a, contract.clips[a].impactMarkers?.[0] ?? 0.5);
      const limb = limbs();
      const tip = tips();
      // 出手：手腳明顯前伸，或武器作用端遠伸至對手判定距離
      expect(limb > idleLimbs + 0.12 || tip > 0.9, `${a}: limb ${limb.toFixed(2)} (idle ${idleLimbs.toFixed(2)}), tip ${tip.toFixed(2)}`).toBe(true);
      expect(Math.max(limb, tip), a).toBeGreaterThan(0.5);
    }
  });

  it('drives status visuals: rim priority, hit / guard pulses, visibility', () => {
    rig.setVisualFlags({ adrenaline: false, superArmor: false, paralysis: false, burn: false, meterFull: false });
    play(rig, 'idle', 0);
    expect(rig.getRimChannel()).toBe('none');
    rig.setVisualFlags({ meterFull: true });
    play(rig, 'idle', 0);
    expect(rig.getRimChannel()).toBe('meterFull');
    rig.setVisualFlags({ adrenaline: true });
    play(rig, 'idle', 0);
    expect(rig.getRimChannel()).toBe('adrenaline');
    rig.setVisualFlags({ superArmor: true });
    play(rig, 'idle', 0);
    expect(rig.getRimChannel()).toBe('superArmor');
    rig.pulseReaction('guard', 1);
    play(rig, 'guard', 0);
    expect(rig.getRimChannel()).toBe('guard');
    rig.pulseReaction('hit', 1);
    rig.setVisualFlags({ hitFlash: 1, superArmor: false, adrenaline: false, meterFull: false });
    for (let i = 0; i < 60; i++) play(rig, 'idle', 0);
    expect(rig.getRimChannel()).toBe('none');
    rig.setVisualFlags({ visible: false });
    expect(rig.root.visible).toBe(false);
    rig.setVisualFlags({ visible: true, hitFlash: 0 });
    expect(rig.root.visible).toBe(true);
  });

  it('stays inside the per-character render budget', () => {
    play(rig, 'idle', 0);
    const materials = new Set<THREE.Material>();
    let draws = 0;
    let tris = 0;
    const bones = new Set<THREE.Bone>();
    rig.root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh || !mesh.visible) return;
      draws++;
      (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach((m) => materials.add(m));
      const g = mesh.geometry;
      tris += Math.floor((g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3);
      const skinned = o as THREE.SkinnedMesh;
      if (skinned.isSkinnedMesh) skinned.skeleton.bones.forEach((b) => bones.add(b));
    });
    expect(draws).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxDrawCalls);
    expect(materials.size).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxMaterials);
    expect(tris).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxTriangles);
    expect(bones.size).toBeLessThanOrEqual(CHARACTER_PERF_BUDGET.maxBones);
  });
});

describe('alternate variants and instance lifecycle', () => {
  it.each(FIGHTER_IDS.flatMap((f) => CHARACTER_VARIANTS.map((v) => [f, v] as const)))('%s / %s builds', async (fid, variant) => {
    const { rig } = await createTestRig(fid, variant, 'low');
    expect(rig.variant).toBe(variant);
    play(rig, 'guard', 0);
    expect(bonesFinite(rig)).toBe(true);
    rig.dispose();
  });

  it('keeps two instances of the same fighter independent (mirror match)', async () => {
    const a = await createTestRig('worker', 'primary');
    const b = await createTestRig('worker', 'alternate');
    play(a.rig, 'idle', 0);
    play(b.rig, 'idle', 0);
    const before = socket(b.rig, 'hand_r');
    play(a.rig, 'heavy', 0.45);
    expect(socket(b.rig, 'hand_r').distanceTo(before)).toBeLessThan(1e-6);
    expect(socket(a.rig, 'hand_r').distanceTo(before)).toBeGreaterThan(0.1);
    const ca = debugRig(a.rig)?.table.heavy.clip;
    const cb = debugRig(b.rig)?.table.heavy.clip;
    expect(ca).toBe(cb);
    expect(debugRig(a.rig)?.animator.animationMixer).not.toBe(debugRig(b.rig)?.animator.animationMixer);
    a.rig.dispose();
    b.rig.dispose();
  });

  it('dispose() is idempotent, releases shared assets once and invalidates the instance', async () => {
    const { rig, released } = await createTestRig('chef');
    const parent = new THREE.Group();
    parent.add(rig.root);
    rig.dispose();
    rig.dispose();
    expect(released()).toBe(1);
    expect(rig.root.parent).toBeNull();
    expect(debugRig(rig)).toBeUndefined();
    expect(() => rig.getSocketWorldPosition('hand_r')).toThrow();
    expect(() => play(rig, 'idle', 0)).toThrow();
    expect(() => rig.setVisualFlags({ burn: true })).toThrow();
  });
});

it('reducedDetail hides brows and only stowed attachments, then restores their visibility', async () => {
  const { rig } = await createTestRig('firefighter');
  try {
    const brows = rig.root.getObjectByName('Eyebrows')!;
    const eyes = rig.root.getObjectByName('Eyes')!;
    const nozzle = rig.root.getObjectByName('Prop_water_nozzle')!;
    expect(brows.visible).toBe(true);
    expect(nozzle.visible).toBe(true);
    rig.setVisualFlags({ reducedDetail: true, castShadow: false });
    expect(brows.visible).toBe(false);
    expect(eyes.visible).toBe(true);
    expect(nozzle.visible).toBe(false);
    play(rig, 'skill_1', 0.5);
    expect(nozzle.visible).toBe(true);
    play(rig, 'idle', 0);
    expect(nozzle.visible).toBe(false);
    rig.setVisualFlags({ reducedDetail: false });
    expect(brows.visible).toBe(true);
    expect(nozzle.visible).toBe(true);
  } finally {
    rig.dispose();
  }
});

it('crowd GPU palette uploads only after playState while the root maintains per-frame motion', async () => {
  const { rig } = await createTestRig('chef');
  try {
    const body = rig.root.getObjectByProperty('isSkinnedMesh', true) as THREE.SkinnedMesh;
    const before = body.onBeforeRender;
    const { skeleton } = body;
    const texture = skeleton.computeBoneTexture().boneTexture!;
    rig.setSkeletonUploadThrottled?.(true);
    skeleton.update();
    const first = texture.version;
    const previousMeshWorld = body.matrixWorld.clone();

    rig.root.position.x += 2;
    rig.root.rotation.y += 0.2;
    rig.root.updateMatrixWorld(true);
    skeleton.update();
    expect(texture.version).toBe(first);
    const renderer = {} as THREE.WebGLRenderer;
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    const material = body.material as THREE.Material;
    const group = new THREE.Group();
    body.onBeforeRender(renderer, scene, camera, body.geometry, material, group);
    const offset = body.matrixWorld.clone().multiply(body.bindMatrixInverse);
    const expected = body.matrixWorld.clone().multiply(previousMeshWorld.invert());
    expect(offset.elements).toEqual(expected.elements);
    body.onAfterRender(renderer, scene, camera, body.geometry, material, group);
    expect(body.bindMatrixInverse.elements).toEqual(body.matrixWorld.clone().invert().elements);

    play(rig, 'heavy', 0.5);
    skeleton.update();
    expect(texture.version).toBe(first + 1);
    rig.setSkeletonUploadThrottled?.(false);
    expect(body.onBeforeRender).toBe(before);
    skeleton.update();
    expect(texture.version).toBe(first + 2);
  } finally {
    rig.dispose();
  }
});
