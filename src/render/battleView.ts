/**
 * 戰鬥畫面：把 60 Hz 狀態映到兩具骨架、場地、鏡頭、遮擋與 VFX。
 * 每幀順序見 src/game/PLAN.md §3。
 *
 * 熱路徑規則：每幀不配置姿態／旗標／RigPlayState（實例級暫存），不對整個場景 updateMatrixWorld(true)：
 * 場地與遮擋扇區在建立時更新一次，每幀只更新兩具骨架（VFX 讀骨骼世界座標前），其餘交給 renderer.render 的自動更新。
 */

import { PerspectiveCamera, Scene, Vector3 } from 'three';
import type { BattleFrame, BattleView, BattleViewOptions, CreateBattleView, FighterPose } from '../game/contracts';
import type { CharacterRigInstanceExt } from '../assets/characters';
import type { CombatEvent, DeepReadonly, FighterState, ImpactStrength, MatchState } from '../types/combat';
import { createVfxSystem } from '../vfx/index';
import { LOCK_CAMERA, createLockCamera, framingProjection, touchFramingInsets } from './camera';
import {
  buildRigPlayInto,
  buildVisualFlagsInto,
  isConcealingZone,
  createFighterPose,
  createRigPlayScratch,
  createVisualFlagState,
  decayHitFlash,
  hitstopJitterInto,
  interpolatePoseInto,
  poseFromSampleInto,
  type FighterViewSample,
} from './fighterView';
import { createOcclusionFader } from './occlusion';
import { prewarmBattleShaders } from './shaderPrewarm';

function asSample(fighter: DeepReadonly<FighterState> | FighterState): FighterViewSample {
  return fighter;
}

function pulseStrength(strength: ImpactStrength): number {
  if (strength === 'ultimate') return 1;
  if (strength === 'heavy') return 0.75;
  return 0.45;
}

/** 胸口高度（遮擋射線與構圖投影目標）。 */
const CHEST_HEIGHT = 1.15;
const projectScratch = new Vector3();

/** 將世界座標投影到畫布 CSS 像素座標（原點左上；供驗收快照確認開局角色構圖）。 */
export function projectPointToCss(
  camera: PerspectiveCamera,
  point: { readonly x: number; readonly y: number; readonly z: number },
  width: number,
  height: number,
): { x: number; y: number; inFront: boolean } | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return null;
  camera.updateMatrixWorld();
  projectScratch.set(point.x, point.y, point.z).project(camera);
  if (!Number.isFinite(projectScratch.x) || !Number.isFinite(projectScratch.y) || !Number.isFinite(projectScratch.z)) {
    return null;
  }
  return {
    x: Math.round(((projectScratch.x + 1) * 0.5) * width * 10) / 10,
    y: Math.round(((1 - projectScratch.y) * 0.5) * height * 10) / 10,
    inFront: projectScratch.z >= -1 && projectScratch.z <= 1,
  };
}

export const createBattleView: CreateBattleView = (options: BattleViewOptions): BattleView => {
  const scene = new Scene();
  scene.add(options.stage.root);
  scene.add(options.rigs[0].root);
  scene.add(options.rigs[1].root);
  // 靜態場地：建立時更新一次世界矩陣（遮擋包圍盒與第一幀射線用）；之後由 renderer.render 自動維持。
  options.stage.root.updateMatrixWorld(true);

  const camera = new PerspectiveCamera(LOCK_CAMERA.fovDeg, Math.max(options.gameRenderer.aspect, 0.2), 0.1, 80);
  const vfx = createVfxSystem({ quality: options.quality });
  scene.add(vfx.root);
  const occlusion = createOcclusionFader(options.stage.root);
  const lock = createLockCamera();
  const flashes: [number, number] = [0, 0];
  let disposed = false;

  // 每幀暫存（不得跨幀保存參照給外部）。
  const current: [FighterPose, FighterPose] = [createFighterPose(), createFighterPose()];
  const posed: [FighterPose, FighterPose] = [createFighterPose(), createFighterPose()];
  const flagScratch = [createVisualFlagState(), createVisualFlagState()] as const;
  const playScratch = [createRigPlayScratch(), createRigPlayScratch()] as const;
  const chest = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ];

  // 觸控安全構圖：只動投影（setViewOffset）與鎖定鏡頭的取景寬高比。
  let viewWidth = 0;
  let viewHeight = 0;
  let touchFraming = false;
  let framingAspect = camera.aspect;

  const applyProjection = (): void => {
    const insets = touchFraming && viewWidth > 0 && viewHeight > 0 ? touchFramingInsets(viewWidth, viewHeight) : null;
    if (insets) {
      const projection = framingProjection(viewWidth, viewHeight, insets);
      framingAspect = Math.max(projection.framingAspect, 0.2);
      // setViewOffset 會把 aspect 設為 viewWidth / viewHeight（橫屏 > 1）並更新投影矩陣。
      camera.setViewOffset(viewWidth, viewHeight, projection.offsetX, projection.offsetY, viewWidth, viewHeight);
    } else {
      framingAspect = camera.aspect;
      if (camera.view?.enabled) camera.clearViewOffset();
      else camera.updateProjectionMatrix();
    }
  };

  const prewarm = (): void => {
    const gl = options.gameRenderer.renderer;
    if (!gl || options.gameRenderer.contextLost) return;
    // 先編好場景全部材質（含隱藏的物件池 VFX 與鏡頭外道具）與 rig 透明變體，再預熱遮擋扇區透明版。
    prewarmBattleShaders(gl, scene, camera, [options.rigs[0].root, options.rigs[1].root]);
    occlusion.prewarm(gl, camera, scene);
  };

  options.gameRenderer.applyStage(scene, options.stage);

  const unsubscribe = options.gameRenderer.onResize((width, height, aspect) => {
    if (width < 1 || height < 1) return;
    viewWidth = width;
    viewHeight = height;
    camera.aspect = Math.max(aspect, 0.2);
    applyProjection();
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

  const readPoses = (state: DeepReadonly<MatchState>): [FighterPose, FighterPose] => {
    poseFromSampleInto(asSample(state.fighters[0]), current[0]);
    poseFromSampleInto(asSample(state.fighters[1]), current[1]);
    return current;
  };

  const snap = (state: DeepReadonly<MatchState>): void => {
    const [p0, p1] = readPoses(state);
    lock.reset(p0, p1, framingAspect);
    const framing = lock.update({
      p0,
      p1,
      dt: 0,
      aspect: framingAspect,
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
    rig.setVisualFlags(buildVisualFlagsInto(fighter, opponent.zones, flashes[slot], flagScratch[slot]));
    rig.playState(buildRigPlayInto(fighter, state.timeScale, playScratch[slot]), dt);
  };

  const present = (slot: 0 | 1, frame: BattleFrame): FighterPose => {
    const fighter = frame.state.fighters[slot];
    const out = posed[slot];
    interpolatePoseInto(frame.prevPoses[slot], current[slot], frame.alpha, out);
    return hitstopJitterInto(out, frame.state.tick, fighter.hitstop.isDefender, fighter.hitstop.remainingFrames > 0, out);
  };

  snap(options.initialState);
  prewarm();

  return {
    scene,
    camera,
    get inputYaw() {
      return lock.inputYaw;
    },
    update(frame: BattleFrame) {
      if (disposed) return;
      const state = frame.state;
      readPoses(state);
      flashes[0] = decayHitFlash(flashes[0], frame.dt);
      flashes[1] = decayHitFlash(flashes[1], frame.dt);
      lock.consumeEvents(frame.events, current);
      for (let i = 0; i < frame.events.length; i += 1) dispatch(frame.events[i]!, state);

      present(0, frame);
      present(1, frame);
      applyFighter(0, state, posed[0], frame.dt);
      applyFighter(1, state, posed[1], frame.dt);

      // 只更新兩具骨架的世界矩陣（VFX 讀骨骼／道具世界座標）；場地與 VFX 交給 render 的自動更新。
      options.rigs[0].root.updateMatrixWorld(true);
      options.rigs[1].root.updateMatrixWorld(true);
      options.stage.update(frame.scaledDt);
      vfx.update({ state, rigs: options.rigs, camera }, frame.scaledDt);

      let smoke = false;
      for (let f = 0; f < state.fighters.length && !smoke; f += 1) {
        const zones = state.fighters[f]!.zones;
        for (let z = 0; z < zones.length; z += 1) {
          if (isConcealingZone(zones[z]!.kind)) {
            smoke = true;
            break;
          }
        }
      }

      const framing = lock.update({
        p0: posed[0],
        p1: posed[1],
        dt: frame.dt,
        aspect: framingAspect,
        tick: state.tick,
        timeScale: state.timeScale,
        phase: state.phase,
        smoke,
      });
      for (let slot = 0; slot < 2; slot += 1) {
        const pose = posed[slot]!;
        const point = chest[slot]!;
        point.x = pose.x;
        point.y = pose.y + CHEST_HEIGHT;
        point.z = pose.z;
      }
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
    setTouchFraming(active) {
      if (disposed) return;
      const next = active === true;
      if (next === touchFraming) return;
      touchFraming = next;
      applyProjection();
    },
    handleContextRestored() {
      if (disposed || options.gameRenderer.contextLost) return;
      const gl = options.gameRenderer.renderer;
      if (gl) options.stage.rebuildEnvironment(gl);
      options.gameRenderer.applyStage(scene, options.stage);
      // context 重建後 GL program 全失效：遮擋材質回到不透明基準，再預熱一次透明版。
      occlusion.restoreAll();
      prewarm();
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
