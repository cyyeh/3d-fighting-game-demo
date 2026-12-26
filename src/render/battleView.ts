/**
 * 戰鬥畫面：把 60 Hz 狀態映到兩具骨架、場地、鏡頭、遮擋與 VFX。
 * 每幀順序見 src/game/PLAN.md §3。
 */

import { PerspectiveCamera, Scene } from 'three';
import type { BattleFrame, BattleView, BattleViewOptions, CreateBattleView, FighterPose } from '../game/contracts';
import type { CharacterRigInstanceExt } from '../assets/characters';
import type { CombatEvent, DeepReadonly, FighterState, ImpactStrength, MatchState } from '../types/combat';
import { createVfxSystem } from '../vfx/index';
import { LOCK_CAMERA, createLockCamera } from './camera';
import {
  buildRigPlay,
  buildVisualFlags,
  decayHitFlash,
  hitstopJitter,
  interpolatePose,
  poseFromSample,
  type FighterViewSample,
} from './fighterView';
import { createOcclusionFader } from './occlusion';

function asSample(fighter: DeepReadonly<FighterState> | FighterState): FighterViewSample {
  return fighter;
}

function pulseStrength(strength: ImpactStrength): number {
  if (strength === 'ultimate') return 1;
  if (strength === 'heavy') return 0.75;
  return 0.45;
}

function posesOf(state: DeepReadonly<MatchState>): [FighterPose, FighterPose] {
  return [poseFromSample(asSample(state.fighters[0])), poseFromSample(asSample(state.fighters[1]))];
}

export const createBattleView: CreateBattleView = (options: BattleViewOptions): BattleView => {
  const scene = new Scene();
  scene.add(options.stage.root);
  scene.add(options.rigs[0].root);
  scene.add(options.rigs[1].root);

  const camera = new PerspectiveCamera(LOCK_CAMERA.fovDeg, Math.max(options.gameRenderer.aspect, 0.2), 0.1, 80);
  const vfx = createVfxSystem({ quality: options.quality });
  scene.add(vfx.root);
  const occlusion = createOcclusionFader(options.stage.root);
  const lock = createLockCamera();
  const flashes: [number, number] = [0, 0];
  let disposed = false;

  options.gameRenderer.applyStage(scene, options.stage);

  const unsubscribe = options.gameRenderer.onResize((width, height, aspect) => {
    if (width < 1 || height < 1) return;
    camera.aspect = Math.max(aspect, 0.2);
    camera.updateProjectionMatrix();
  });

  const placeCamera = (framing: {
    position: { x: number; y: number; z: number };
    lookAt: { x: number; y: number; z: number };
    fov: number;
  }): void => {
    camera.position.set(framing.position.x, framing.position.y, framing.position.z);
    camera.lookAt(framing.lookAt.x, framing.lookAt.y, framing.lookAt.z);
    if (Math.abs(camera.fov - framing.fov) > 0.05) {
      camera.fov = framing.fov;
      camera.updateProjectionMatrix();
    }
  };

  const snap = (state: DeepReadonly<MatchState>): void => {
    const [p0, p1] = posesOf(state);
    lock.reset(p0, p1, camera.aspect);
    const framing = lock.update({
      p0,
      p1,
      dt: 0,
      aspect: camera.aspect,
      tick: state.tick,
      timeScale: state.timeScale,
      phase: state.phase,
      smoke: false,
    });
    placeCamera(framing);
  };

  const dispatch = (event: CombatEvent, state: DeepReadonly<MatchState>): void => {
    vfx.handleEvent(event, { state, rigs: options.rigs, camera });
    options.stage.onCombatEvent?.(event);
    if (event.type === 'hit') {
      flashes[event.defender] = 1;
      options.rigs[event.defender].pulseReaction('hit', pulseStrength(event.feedback.strength));
    } else if (event.type === 'guard') {
      options.rigs[event.defender].pulseReaction('guard', pulseStrength(event.feedback.strength));
    }
  };

  const applyFighter = (
    slot: 0 | 1,
    state: DeepReadonly<MatchState>,
    pose: FighterPose,
    dt: number,
  ): void => {
    const fighter = asSample(state.fighters[slot]);
    const rig: CharacterRigInstanceExt = options.rigs[slot];
    const opponent = state.fighters[slot === 0 ? 1 : 0];
    rig.root.position.set(pose.x, pose.y, pose.z);
    rig.root.rotation.y = pose.yaw;
    rig.setVisualFlags(buildVisualFlags(fighter, opponent.zones, flashes[slot]));
    rig.playState(buildRigPlay(fighter, state.timeScale), dt);
  };

  snap(options.initialState);

  return {
    scene,
    camera,
    get inputYaw() {
      return lock.inputYaw;
    },
    update(frame: BattleFrame) {
      if (disposed) return;
      const state = frame.state;
      const current = posesOf(state);
      flashes[0] = decayHitFlash(flashes[0], frame.dt);
      flashes[1] = decayHitFlash(flashes[1], frame.dt);
      lock.consumeEvents(frame.events, current);
      for (const event of frame.events) dispatch(event, state);

      const present = (slot: 0 | 1): FighterPose => {
        const interpolated = interpolatePose(frame.prevPoses[slot], current[slot], frame.alpha);
        const fighter = state.fighters[slot];
        return hitstopJitter(
          interpolated,
          state.tick,
          fighter.hitstop.isDefender,
          fighter.hitstop.remainingFrames > 0,
        );
      };
      const posed: [FighterPose, FighterPose] = [present(0), present(1)];
      applyFighter(0, state, posed[0], frame.dt);
      applyFighter(1, state, posed[1], frame.dt);

      scene.updateMatrixWorld(true);
      options.stage.update(frame.scaledDt);
      vfx.update({ state, rigs: options.rigs, camera }, frame.scaledDt);

      const smoke = state.fighters.some((fighter) => fighter.zones.some((zone) => zone.kind === 'smoke_screen'));

      const framing = lock.update({
        p0: posed[0],
        p1: posed[1],
        dt: frame.dt,
        aspect: camera.aspect,
        tick: state.tick,
        timeScale: state.timeScale,
        phase: state.phase,
        smoke,
      });
      const chest = [
        { x: posed[0].x, y: posed[0].y + 1.15, z: posed[0].z },
        { x: posed[1].x, y: posed[1].y + 1.15, z: posed[1].z },
      ];
      occlusion.update(framing.position, chest, frame.dt);
      placeCamera(framing);
    },
    render() {
      if (disposed) return;
      options.gameRenderer.render(scene, camera);
    },
    resetRound(state) {
      if (disposed) return;
      vfx.clear();
      flashes[0] = 0;
      flashes[1] = 0;
      snap(state);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      occlusion.dispose();
      vfx.dispose();
      scene.remove(options.stage.root);
      scene.remove(options.rigs[0].root);
      scene.remove(options.rigs[1].root);
      options.gameRenderer.applyStage(scene, null);
      scene.environment = null;
      scene.background = null;
      scene.fog = null;
    },
  };
};
