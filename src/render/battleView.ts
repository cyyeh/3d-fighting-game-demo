/** 戰鬥呈現：依欄位重用姿態、骨架與 VFX 暫存，場地矩陣交給 renderer。 */
import { PerspectiveCamera, Scene, Vector3 } from 'three';
import type { BattleCameraStatus, BattleFrame, BattleView, BattleViewOptions, CreateBattleView, FighterPose } from '../game/contracts';
import type { CombatEvent, FighterSlot, ImpactStrength } from '../types/combat';
import { fighterMarkerColor } from '../types/assets';
import { createVfxSystem } from '../vfx/index';
import { LOCK_CAMERA, createLockCamera, framingProjection, touchFramingInsets, type LockCameraUpdate } from './camera';
import { createCrowdCamera } from './crowdCamera';
import { createCrowdMarkers } from './crowdMarkers';
import { eventInFocus, isConcealed, resolveCrowdProfile, shouldStepSkeleton } from './crowd';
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
} from './fighterView';
import { createOcclusionFader } from './occlusion';
import { prewarmBattleShaders } from './shaderPrewarm';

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
  const { rigs, gameRenderer, stage } = options;
  const count = rigs.length;
  const profile = resolveCrowdProfile(count, options.quality, options.mobile ?? gameRenderer.mobile);
  const crowd = profile.tier !== 'duel';
  const scene = new Scene();
  scene.add(stage.root);
  const rigRoots = rigs.map((rig) => rig.root);
  for (const rig of rigs) {
    scene.add(rig.root);
    if (crowd) {
      rig.setVisualFlags({ castShadow: false });
      rig.setSkeletonUploadThrottled?.(true);
    }
  }
  // 場地的靜態世界矩陣只在建立遮擋工具時更新。
  const camera = new PerspectiveCamera(LOCK_CAMERA.fovDeg, Math.max(gameRenderer.aspect, 0.2), 0.1, 80);
  const vfx = createVfxSystem({ quality: options.quality, crowd: profile });
  scene.add(vfx.root);
  const markers = profile.blobShadows ? createCrowdMarkers() : null;
  if (markers) scene.add(markers.root);
  const occlusion = createOcclusionFader(stage.root);
  const lock = createLockCamera();
  const director = createCrowdCamera(options.localSlot === null ? null : options.localSlot ?? 0, options.spectatorMode);
  const legacyView = !crowd && options.localSlot !== null;
  const duelStatus: BattleCameraStatus = {
    role: 'duel', spectatorMode: null, followSlot: null, focusSlots: [0, 1], localEliminated: false,
  };
  const cameraStatus = () => legacyView && !director.status.localEliminated ? duelStatus : director.status;
  let inputYaw = 0;
  let disposed = false;

  const flashes = new Float64Array(count);
  const pendingTime = new Float64Array(count);
  const forcedReaction = new Uint8Array(count);
  const visible = new Uint8Array(count);
  let skeletonClock = 0;
  let previousFrame = 0;
  let skeletonFrame = 0;
  const current = rigs.map(createFighterPose);
  const posed = rigs.map(createFighterPose);
  const duelPoses = [current[0]!, current[1]!] as const;
  const flagScratch = rigs.map(createVisualFlagState);
  const playScratch = rigs.map(createRigPlayScratch);
  const chest = Array.from({ length: profile.maxOcclusionRays }, () => ({ x: 0, y: 0, z: 0 }));
  const perf = {
    tier: profile.tier, profile, fighterCount: count, skeletonUpdates: 0,
    blobShadowInstances: 0, markerInstances: 0, occlusionRays: 0, reducedDetailRigs: 0, vfx: vfx.stats,
  };
  const vfxContext = { state: options.initialState, rigs, camera, focusSlots: duelStatus.focusSlots };
  const lockFrame: LockCameraUpdate = {
    p0: posed[0]!, p1: posed[1]!, dt: 0, aspect: camera.aspect,
    tick: 0, timeScale: 1, phase: 'round_intro', smoke: false,
  };
  const directorFrame = { state: options.initialState, dt: 0 };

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
    prewarmBattleShaders(gl, scene, camera, rigRoots);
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
    if (Math.abs(camera.fov - framing.fov) > (crowd ? 0.001 : 0.05)) {
      camera.fov = framing.fov;
      camera.updateProjectionMatrix();
    }
  };

  const readPoses = (state: BattleFrame['state']): void => {
    for (let slot = 0; slot < count; slot += 1) poseFromSampleInto(state.fighters[slot]!, current[slot]!);
  };

  const placeMarkers = (state: BattleFrame['state'], poses: readonly FighterPose[]): void => {
    if (!markers) return;
    markers.update(state.fighters, poses, visible, director.highlighted, state.tick);
    perf.blobShadowInstances = markers.shadows.count;
    perf.markerInstances = markers.rings.count;
  };

  const solveCamera = (state: BattleFrame['state'], dt: number, smoke: boolean, snap = false) => {
    lockFrame.dt = directorFrame.dt = dt;
    lockFrame.aspect = framingAspect;
    lockFrame.tick = state.tick;
    lockFrame.timeScale = state.timeScale;
    lockFrame.phase = state.phase;
    lockFrame.smoke = smoke;
    directorFrame.state = state;
    if (legacyView && !director.status.localEliminated) {
      const duel = lock.update(lockFrame);
      if (options.localSlot !== undefined) director.adoptDuelFraming(duel);
      inputYaw = lock.inputYaw;
      return duel;
    }
    const duelOverview = !crowd && director.overview ? lock.update(lockFrame) : undefined;
    const framing = director.update(posed, directorFrame, framingAspect, smoke, snap, duelOverview);
    if (!director.status.localEliminated) inputYaw = director.inputYaw;
    return framing;
  };

  const snap = (state: BattleFrame['state']): void => {
    readPoses(state);
    director.reset(state.fighters);
    if (!crowd) lock.reset(current[0]!, current[1]!, framingAspect);
    for (let index = 0; index < count; index += 1) {
      const slot = index as FighterSlot;
      const pose = current[slot]!;
      const target = posed[slot]!;
      interpolatePoseInto(pose, pose, 1, target);
      if (crowd) {
        const fighter = state.fighters[slot]!;
        visible[slot] = fighter.eliminated ? 0 : 1;
        const rig = rigs[slot]!;
        rig.root.position.set(pose.x, pose.y, pose.z);
        rig.root.rotation.y = pose.yaw;
      }
    }
    placeCamera(solveCamera(state, 0, false, true));
    placeMarkers(state, posed);
  };

  const dispatch = (event: CombatEvent<FighterSlot>, emit: boolean): void => {
    if (emit) vfx.handleEvent(event, vfxContext);
    stage.onCombatEvent?.(event);
    if (event.type === 'hit' || event.type === 'guard') {
      const slot = event.defender;
      if (event.type === 'hit') flashes[slot] = 1;
      rigs[slot]!.pulseReaction(event.type, pulseStrength(event.feedback.strength));
      forcedReaction[slot] = 1;
    }
  };

  const applyFighter = (slot: FighterSlot, frame: BattleFrame, animationSlot: FighterSlot): void => {
    const { state, dt } = frame;
    const fighter = state.fighters[slot]!;
    const rig = rigs[slot]!;
    const flags = flagScratch[slot]!;
    const play = playScratch[slot]!;
    const pose = posed[slot]!;
    interpolatePoseInto(frame.prevPoses[slot]!, current[slot]!, frame.alpha, pose);
    hitstopJitterInto(pose, state.tick, fighter.hitstop.isDefender, fighter.hitstop.remainingFrames > 0, pose);
    rig.root.position.set(pose.x, pose.y, pose.z);
    rig.root.rotation.y = pose.yaw;

    if (!crowd) {
      const opponent = state.fighters[slot === 0 ? 1 : 0];
      rig.setVisualFlags(buildVisualFlagsInto(fighter, opponent.zones, flashes[slot]!, flags));
      rig.playState(buildRigPlayInto(fighter, state.timeScale, play), dt);
      perf.skeletonUpdates += 1;
      return;
    }
    const focus = director.status.focusSlots.includes(slot);
    const concealed = isConcealed(state.fighters, slot);
    buildVisualFlagsInto(fighter, fighter.zones, flashes[slot]!, flags, concealed);
    const sinceKo = fighter.eliminated ? state.tick - (fighter.elimination?.tick ?? state.tick) : 0;
    flags.opacity *= 1 - Math.max(0, Math.min(1, (sinceKo - 60) / 30));
    flags.visible = flags.opacity > 0;
    flags.castShadow = profile.characterCastShadow;
    flags.reducedDetail = profile.reduceSecondaryMeshes && !focus;
    flags.slotMarkerColor = fighterMarkerColor(slot, fighter.teamId);
    visible[slot] = flags.visible && !concealed ? 1 : 0;
    rig.setVisualFlags(flags);
    if (!flags.visible) {
      pendingTime[slot] = forcedReaction[slot] = 0;
      return;
    }
    if (flags.reducedDetail) perf.reducedDetailRigs += 1;
    pendingTime[slot] = (pendingTime[slot] ?? 0) + (frame.paused ? 0 : dt);
    const changed = play.play.action !== fighter.action.state || play.play.actionInstance !== fighter.action.instanceId;
    // Secondary rigs share the frame's 30 Hz budget even when simulation
    // advances several steps or many fighters change actions at once.
    const schedule = shouldStepSkeleton(Math.max(previousFrame, skeletonFrame - 1), skeletonFrame, animationSlot, focus);
    if (((focus || frame.paused) && (changed || forcedReaction[slot])) || (!frame.paused && schedule)) {
      // 換招與 hitstop 的上一段時間不能套在新動作上。normalized 動作仍直接對齊模擬進度。
      rig.playState(buildRigPlayInto(fighter, state.timeScale, play), changed ? (frame.paused ? 0 : dt) : pendingTime[slot]!);
      pendingTime[slot] = forcedReaction[slot] = 0;
      perf.skeletonUpdates += 1;
      rig.root.updateMatrixWorld(true);
    } else {
      rig.root.updateWorldMatrix(false, false);
    }
  };

  snap(options.initialState);
  prewarm();

  return {
    scene,
    camera,
    localSlot: options.localSlot,
    get cameraStatus() { return cameraStatus(); },
    perf,
    get inputYaw() { return inputYaw; },
    update(frame: BattleFrame) {
      if (disposed) return;
      const state = frame.state;
      readPoses(state);
      previousFrame = skeletonFrame;
      if (!frame.paused) skeletonClock += frame.dt * 60;
      skeletonFrame = Math.floor(skeletonClock + 1e-8);
      for (let slot = 0; slot < count; slot += 1) flashes[slot] = decayHitFlash(flashes[slot]!, frame.dt);
      if (crowd || options.localSlot !== undefined) {
        director.read(state.fighters, frame.events, frame.paused ? 0 : frame.dt);
      }
      if (!crowd) {
        // 雙人場的狀態與事件維持原鎖定鏡頭的欄位順序。
        lock.consumeEvents(frame.events as readonly CombatEvent[], duelPoses);
      }
      const focus = cameraStatus().focusSlots;
      vfxContext.state = state;
      vfxContext.focusSlots = focus;
      if (crowd) {
        for (const event of frame.events) if (eventInFocus(event, focus)) vfx.handleEvent(event, vfxContext);
      }
      for (const event of frame.events) dispatch(event, !crowd || !eventInFocus(event, focus));

      perf.skeletonUpdates = perf.reducedDetailRigs = 0;
      let secondary = 0;
      for (let slot = 0; slot < count; slot += 1) {
        const fighterSlot = slot as FighterSlot;
        // Distribute the non-focus ranks evenly even if the focus pair shares a slot parity.
        const animationSlot = focus.includes(fighterSlot) ? fighterSlot : (secondary++ as FighterSlot);
        applyFighter(fighterSlot, frame, animationSlot);
      }
      if (!crowd) {
        rigs[0].root.updateMatrixWorld(true);
        rigs[1].root.updateMatrixWorld(true);
      }
      stage.update(frame.scaledDt);
      vfx.update(vfxContext, frame.scaledDt);
      placeMarkers(state, posed);

      let smoke = false;
      for (const fighter of state.fighters) {
        for (const zone of fighter.zones) {
          if (isConcealingZone(zone.kind)) {
            smoke = true;
            break;
          }
        }
        if (smoke) break;
      }
      const framing = solveCamera(state, frame.dt, smoke);
      const rays = Math.min(focus.length, profile.maxOcclusionRays);
      for (let i = 0; i < rays; i += 1) {
        const pose = posed[focus[i]!]!;
        const point = chest[i]!;
        point.x = pose.x;
        point.y = pose.y + CHEST_HEIGHT;
        point.z = pose.z;
      }
      occlusion.update(framing.position, chest, frame.dt, rays);
      perf.occlusionRays = occlusion.stats.rays;
      placeCamera(framing);
    },
    render() {
      if (disposed) return;
      options.gameRenderer.render(scene, camera);
    },
    resetRound(state) {
      if (disposed) return;
      vfx.clear();
      flashes.fill(0);
      pendingTime.fill(0);
      forcedReaction.fill(0);
      skeletonClock = skeletonFrame = 0;
      perf.skeletonUpdates = perf.occlusionRays = perf.reducedDetailRigs = 0;
      if (crowd) {
        for (const rig of rigs) rig.setVisualFlags({ visible: true, opacity: 1, reducedDetail: false, castShadow: false });
      }
      snap(state);
    },
    setSpectatorMode(mode) {
      if (!disposed) director.setSpectatorMode(mode);
    },
    cycleFollow(dir) {
      return disposed ? null : director.cycleFollow(dir);
    },
    followSlot(slot) {
      return !disposed && director.followSlot(slot);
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
      markers?.handleContextRestored();
      prewarm();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe();
      occlusion.dispose();
      vfx.dispose();
      scene.remove(options.stage.root);
      markers?.dispose();
      for (const rig of rigs) {
        scene.remove(rig.root);
        if (crowd) {
          rig.setSkeletonUploadThrottled?.(false);
          rig.setVisualFlags({ visible: true, opacity: 1, castShadow: true, reducedDetail: false, slotMarkerColor: null });
        }
      }
      options.gameRenderer.applyStage(scene, null);
      scene.environment = null;
      scene.background = null;
      scene.fog = null;
    },
  };
};
