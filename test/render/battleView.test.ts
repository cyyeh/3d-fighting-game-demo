import { describe, expect, it } from 'vitest';
import { Group, Object3D } from 'three';
import { createBattleView } from '../../src/render/battleView';
import type { BattleFrame, BattleViewOptions, FighterPose, GameRenderer } from '../../src/game/contracts';
import type { CharacterRigInstanceExt } from '../../src/assets/characters';
import type { CombatEvent, DeepReadonly, MatchState } from '../../src/types/combat';
import type { RigPlayState, RigVisualFlags } from '../../src/types/assets';
import { CAMERA_CLEARANCE } from '../../src/types/stage';

function fighter(slot: 0 | 1, patch: Record<string, unknown> = {}) {
  return {
    slot,
    fighterId: slot === 0 ? 'chef' : 'firefighter',
    position: { x: slot === 0 ? -3.5 : 3.5, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    facingYaw: slot === 0 ? Math.PI / 2 : -Math.PI + 0.2,
    grounded: true,
    hp: 1000,
    maxHp: 1000,
    meter: 100,
    maxMeter: 100,
    guard: 100,
    maxGuard: 100,
    action: {
      state: slot === 0 ? 'move' : 'idle',
      moveId: null,
      instanceId: 1,
      frame: 0,
      totalFrames: 0,
      normalized: 0,
      phase: 'none',
      loop: true,
    },
    hitstop: { remainingFrames: slot === 0 ? 4 : 0, isDefender: slot === 0 },
    stunFrames: 0,
    invulnerableFrames: 0,
    statusEffects: slot === 0 ? [{ kind: 'adrenaline', remainingFrames: 20, totalFrames: 40, magnitude: 0.2, source: 0 }] : [],
    mechanic: { kind: slot === 0 ? 'heat' : 'water_pressure', value: 0, max: 100, active: false, cooldownFrames: 0 },
    zones: slot === 1
      ? [{ id: 3, kind: 'smoke_screen', owner: 1, position: { x: -3.5, y: 0, z: 0 }, radius: 2, remainingFrames: 30, totalFrames: 90 }]
      : [],
    projectiles: [],
    combo: { hits: 0, damage: 0 },
    ...patch,
  };
}

function matchState(): DeepReadonly<MatchState> {
  return {
    tick: 12,
    phase: 'fighting',
    timeScale: 1,
    fighters: [fighter(0), fighter(1)],
  } as unknown as DeepReadonly<MatchState>;
}

describe('戰鬥畫面', () => {
  it('先設外觀再播動作，出生鏡頭朝向 π，釋放時不銷毀場地與骨架', () => {
    const log: string[] = [];
    const plays: RigPlayState[] = [];
    const flags: Array<Partial<RigVisualFlags>> = [];
    let stageDisposed = 0;
    let rigDisposed = 0;
    const stageUpdates: number[] = [];
    const stageEvents: string[] = [];
    let clearedStage: unknown = 'pending';

    const makeRig = (slot: 0 | 1): CharacterRigInstanceExt => {
      const root = new Object3D();
      return {
        root,
        playState(state: RigPlayState) {
          log.push(`play:${slot}`);
          plays[slot] = state;
        },
        setVisualFlags(next: Partial<RigVisualFlags>) {
          log.push(`flags:${slot}`);
          flags[slot] = next;
        },
        pulseReaction(kind: 'hit' | 'guard') {
          log.push(kind);
        },
        getPropAnchorWorldPosition(_id: string, _anchor: string, target?: { set: (x: number, y: number, z: number) => unknown }) {
          return target?.set(0, 1, 0) ?? { x: 0, y: 1, z: 0 };
        },
        getSocketWorldPosition(_socket: string, target?: { set: (x: number, y: number, z: number) => unknown }) {
          return target?.set(0, 1.2, 0) ?? { x: 0, y: 1.2, z: 0 };
        },
        dispose() {
          rigDisposed += 1;
        },
      } as unknown as CharacterRigInstanceExt;
    };

    const stageRoot = new Group();
    const rigs = [makeRig(0), makeRig(1)] as const;
    const stage = {
      stageId: 'kitchen',
      root: stageRoot,
      envMap: null,
      background: null,
      fog: null,
      exposure: 1.1,
      update(dt: number) {
        stageUpdates.push(dt);
      },
      onCombatEvent(event: CombatEvent) {
        stageEvents.push(event.type);
      },
      dispose() {
        stageDisposed += 1;
      },
    };

    const renderer = {
      aspect: 16 / 9,
      onResize: () => () => {},
      applyStage(_scene: unknown, next: unknown) {
        clearedStage = next;
      },
      render() {},
    } as unknown as GameRenderer;

    const initial = matchState();
    const view = createBattleView({
      gameRenderer: renderer,
      stage,
      rigs,
      quality: 'low',
      initialState: initial,
    } as unknown as BattleViewOptions);

    expect(view.inputYaw).toBeCloseTo(Math.PI, 2);
    expect(Math.hypot(view.camera.position.x, view.camera.position.z)).toBeLessThanOrEqual(CAMERA_CLEARANCE.orbitMaxRadius);
    expect(view.camera.position.y).toBeGreaterThanOrEqual(CAMERA_CLEARANCE.minHeight);
    expect(view.camera.position.y).toBeLessThanOrEqual(CAMERA_CLEARANCE.maxHeight);
    expect(view.camera.position.z).toBeGreaterThan(1);

    const prev: [FighterPose, FighterPose] = [
      { x: -4.5, y: 0, z: 0, yaw: Math.PI / 2 },
      { x: 3, y: 0, z: 0, yaw: Math.PI - 0.2 },
    ];
    const frame: BattleFrame = {
      state: initial,
      prevPoses: prev,
      alpha: 0.5,
      dt: 1 / 60,
      scaledDt: 1 / 60,
      paused: false,
      events: [{
        type: 'hit',
        tick: 12,
        attacker: 1,
        defender: 0,
        moveId: 'firefighter:heavy',
        source: 'melee',
        position: { x: -3.5, y: 1, z: 0 },
        direction: { x: -1, y: 0, z: 0 },
        damage: 16,
        counter: false,
        comboCount: 1,
        reaction: 'hit_heavy',
        feedback: { strength: 'heavy', hitstopFrames: 8, shake: { amplitude: 0.05, durationFrames: 10 } },
      }],
    };
    view.update(frame);

    expect(log[0]).toBe('hit');
    expect(log.indexOf('flags:0')).toBeLessThan(log.indexOf('play:0'));
    expect(log.indexOf('flags:1')).toBeLessThan(log.indexOf('play:1'));
    expect(plays[0]?.drive).toEqual({ mode: 'timestep', timeScale: 0 });
    expect(flags[0]?.adrenaline).toBe(true);
    expect(flags[0]?.opacity).toBeCloseTo(0.55);
    expect(flags[0]?.meterFull).toBe(true);
    expect(rigs[0].root.position.x).toBeCloseTo(-4);
    expect(Math.abs(rigs[1].root.rotation.y)).toBeGreaterThan(2.5);
    expect(stageUpdates).toEqual([1 / 60]);
    expect(stageEvents).toEqual(['hit']);
    expect(view.scene.children).toContain(stageRoot);

    view.resetRound(initial);
    view.render();
    view.dispose();
    view.dispose();
    expect(stageDisposed).toBe(0);
    expect(rigDisposed).toBe(0);
    expect(view.scene.children).not.toContain(stageRoot);
    expect(view.scene.children).not.toContain(rigs[0].root);
    expect(clearedStage).toBeNull();
  });
});
