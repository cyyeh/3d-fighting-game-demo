import {
  BackSide,
  Color,
  CylinderGeometry,
  DoubleSide,
  Euler,
  FogExp2,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  Quaternion,
  SpotLight,
  Vector3,
} from 'three';
import { STAGES } from '../data/stages';
import type { CombatEvent } from '../types/combat';
import type { StageBuild, StageBuildOptions } from './types';
import { createArenaFloorAndBoundary } from './common/arena';
import { createEnvScene } from './common/env';
import {
  createScaledBox,
  createScaledCylinder,
  mergeAndDispose,
  setStageRole,
  transformGeo,
} from './common/geometry';
import {
  buildsSecondaryLights,
  configureSpotShadow,
  coreAccentGainForQuality,
  kelvinToColor,
} from './common/lighting';
import { MaterialLibrary, normalScaleVec } from './common/materials';
import { OccluderSectorBuilder, ringPose, sectorCenterAngle } from './common/occluders';
import { StageParticleEmitter, type ParticleOrigin } from './common/particles';
import { createRng } from './common/rng';
import { PendulumSwing, pendulumWorstLowestY } from './common/sway';
import { ResourceTracker } from './common/resources';
import {
  createBoundaryBandTexture,
  createDigitDisplayTexture,
  createSignPanelTexture,
} from './common/proceduralTextures';
import { createSoftParticleTexture, loadStageNormal, loadStageTexture } from './common/textures';

/** 90 秒倒數，模組載入時建一次；update 只取既有字串。 */
const SUBWAY_COUNTDOWN: readonly string[] = Array.from({ length: 91 }, (_, i) => {
  const left = 90 - i;
  const mins = Math.floor(left / 60);
  const secs = left % 60;
  return mins.toString() + ':' + (secs < 10 ? '0' : '') + secs.toString();
});

const SIGN_PIVOT_Y = 10.8;
const SIGN_HANG = 0.65;
const SIGN_HALF_W = 0.68;

export function buildSubwayStationStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.subway_station;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(4101);
  const root = new Group();
  root.name = 'stage:subway_station';

  const signClear = pendulumWorstLowestY(SIGN_PIVOT_Y, SIGN_HANG, SIGN_HALF_W);
  if (signClear < 9.15) {
    throw new Error(`subway sign clearance ${signClear.toFixed(3)}`);
  }

  const epoxyColor = loadStageTexture(opts.textures, tracker, 'operating_room/epoxy_floor/color.jpg', 'srgb');
  const epoxyNormal = loadStageNormal(opts.textures, tracker, 'operating_room/epoxy_floor/normal.jpg', opts.quality);
  const epoxyRough = loadStageTexture(opts.textures, tracker, 'operating_room/epoxy_floor/roughness.jpg', 'linear');

  const tileColor = loadStageTexture(opts.textures, tracker, 'kitchen/subway_tile/color.jpg', 'srgb');
  const tileNormal = loadStageNormal(opts.textures, tracker, 'kitchen/subway_tile/normal.jpg', opts.quality);
  const tileRough = loadStageTexture(opts.textures, tracker, 'kitchen/subway_tile/roughness.jpg', 'linear');

  const steelColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const steelNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const steelRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const steelMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  const concreteColor = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/color.jpg', 'srgb');
  const concreteNormal = loadStageNormal(opts.textures, tracker, 'shared/concrete_industrial/normal.jpg', opts.quality);
  const concreteRough = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/roughness.jpg', 'linear');

  const tactileTex = createBoundaryBandTexture(tracker, {
    pattern: 'tactile',
    base: '#C9CFD5',
    primary: '#F2C94C',
    secondary: '#F4F7FA',
    wear: 0.12,
    seed: 411,
  });
  const routeTex = createSignPanelTexture(tracker, {
    layout: 'routeMap',
    width: 256,
    height: 160,
    background: '#0E1A24',
    ink: ['#F2C94C', '#38C6B6', '#F7F4EA'],
    border: '#38C6B6',
    seed: 418,
  });
  const countdown = createDigitDisplayTexture(tracker, {
    maxChars: 4,
    text: '1:30',
    width: 256,
    height: 96,
    background: '#101820',
    lit: '#F2C94C',
    ghost: 0.14,
  });
  const particleTex = createSoftParticleTexture(tracker);

  const floorMat = mats.standard('subway_floor', {
    color: new Color('#C9CFD5'),
    map: epoxyColor,
    normalMap: epoxyNormal,
    normalScale: normalScaleVec(0.35),
    roughnessMap: epoxyRough,
    roughness: 0.25,
    metalness: 0.12,
  });
  const boundaryMat = mats.standard('subway_boundary', {
    map: tactileTex,
    roughness: 0.62,
    metalness: 0.04,
  });
  const concreteMat = mats.standard('subway_concrete', {
    color: new Color('#3A4654'),
    map: concreteColor,
    normalMap: concreteNormal,
    normalScale: normalScaleVec(0.7),
    roughnessMap: concreteRough,
    roughness: 0.86,
    metalness: 0.02,
    side: BackSide,
  });
  const ceilingMat = mats.standard('subway_ceiling', {
    color: new Color('#2A3340'),
    map: concreteColor,
    roughnessMap: concreteRough,
    roughness: 0.78,
    metalness: 0.04,
  });
  const lampMat = mats.standard('subway_lamp', {
    color: new Color('#F4F7FB'),
    emissive: kelvinToColor(4000),
    emissiveIntensity: 1.8,
    roughness: 0.25,
    metalness: 0.05,
  });
  const hangMat = mats.standard('subway_hang_sign', {
    color: new Color('#FFFFFF'),
    map: routeTex,
    emissive: new Color('#FFFFFF'),
    emissiveMap: routeTex,
    emissiveIntensity: 1.15,
    roughness: 0.32,
    metalness: 0.08,
    side: DoubleSide,
  });
  const digitMat = mats.standard('subway_digit', {
    color: new Color('#FFFFFF'),
    map: countdown.texture,
    emissive: new Color('#F2C94C'),
    emissiveMap: countdown.texture,
    emissiveIntensity: 1.7,
    roughness: 0.35,
    metalness: 0.04,
  });
  const trainMat = mats.standard('subway_train', {
    color: new Color('#C5CCD4'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.4),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.32,
    metalness: 0.9,
  });
  const headlampMat = mats.standard('subway_headlamp', {
    color: new Color('#FFF6E4'),
    emissive: kelvinToColor(3800),
    emissiveIntensity: 3.2,
    roughness: 0.2,
    metalness: 0.1,
  });

  const arena = createArenaFloorAndBoundary({
    outerRadius: 21.2,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.2,
    boundaryRepeats: 28,
    tracker,
  });
  root.add(arena.group);

  const tmpM = new Matrix4();
  const tmpP = new Vector3();
  const tmpQ = new Quaternion();
  const tmpE = new Euler();
  const tmpS = new Vector3();
  const place = (
    mesh: InstancedMesh,
    index: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
  ): void => {
    tmpP.set(x, y, z);
    tmpE.set(0, yaw, 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    mesh.setMatrixAt(index, tmpM);
  };

  const benchGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(1.4, 0.07, 0.38, 0.7), 0, 0.4, 0),
      transformGeo(createScaledBox(1.4, 0.28, 0.06, 0.5), 0, 0.22, -0.14),
      transformGeo(createScaledBox(0.08, 0.4, 0.34, 0.4), -0.6, 0.2, 0),
      transformGeo(createScaledBox(0.08, 0.4, 0.34, 0.4), 0.6, 0.2, 0),
    ],
    tracker,
  );
  const benchMat = mats.standard('subway_bench', {
    color: new Color('#D5DDE6'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.35),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.34,
    metalness: 0.82,
  });
  const benches = new InstancedMesh(benchGeo, benchMat, 8);
  benches.name = 'subway_benches';
  benches.frustumCulled = false;
  setStageRole(benches, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) + rng.range(-0.05, 0.05), 13.65);
    place(benches, i, pose.x, 0, pose.z, pose.yaw);
  }
  benches.instanceMatrix.needsUpdate = true;
  root.add(benches);

  const postGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(0.14, 1.02, 0.14, 0.4), 0, 0.51, 0),
      transformGeo(createScaledBox(0.22, 0.16, 0.05, 0.3), 0, 0.86, 0.08),
    ],
    tracker,
  );
  const postMat = mats.standard('subway_intercom', {
    color: new Color('#1C2836'),
    roughness: 0.45,
    metalness: 0.35,
    emissive: new Color('#38C6B6'),
    emissiveIntensity: 0.35,
  });
  const posts = new InstancedMesh(postGeo, postMat, 8);
  posts.name = 'subway_intercoms';
  posts.frustumCulled = false;
  setStageRole(posts, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) + 0.22, 14.35);
    place(posts, i, pose.x, 0, pose.z, pose.yaw);
  }
  posts.instanceMatrix.needsUpdate = true;
  root.add(posts);

  const occluders = new OccluderSectorBuilder('subway');
  for (let s = 0; s < 8; s++) {
    const col = ringPose(sectorCenterAngle(s), 16.55);
    occluders.addGeometry(
      col.sector,
      'tile',
      transformGeo(createScaledBox(0.7, 10.2, 0.7, 1.4), col.x, 5.1, col.z, 0, col.yaw, 0),
      { role: 'structure', castShadow: true, receiveShadow: true },
    );
    const door = ringPose(sectorCenterAngle(s), 14.85);
    occluders.addGeometry(
      door.sector,
      'glass',
      transformGeo(createScaledBox(2.05, 2.05, 0.05, 1.2), door.x, 1.18, door.z, 0, door.yaw, 0),
      { role: 'structure', receiveShadow: true },
    );
    occluders.addGeometry(
      door.sector,
      'steel',
      transformGeo(createScaledBox(2.25, 0.14, 0.14, 0.8), door.x, 2.28, door.z, 0, door.yaw, 0),
      { role: 'structure', castShadow: true },
    );
    occluders.addGeometry(
      door.sector,
      'steel',
      transformGeo(
        createScaledBox(0.1, 2.2, 0.12, 0.6),
        door.x + door.tx * 1.02,
        1.15,
        door.z + door.tz * 1.02,
        0,
        door.yaw,
        0,
      ),
      { role: 'structure' },
    );
    occluders.addGeometry(
      door.sector,
      'steel',
      transformGeo(
        createScaledBox(0.1, 2.2, 0.12, 0.6),
        door.x - door.tx * 1.02,
        1.15,
        door.z - door.tz * 1.02,
        0,
        door.yaw,
        0,
      ),
      { role: 'structure' },
    );
    occluders.addGeometry(
      door.sector,
      'steel',
      transformGeo(createScaledBox(2.1, 0.06, 0.08, 0.5), door.x, 1.02, door.z, 0, door.yaw, 0),
      { role: 'structure' },
    );
    const sign = ringPose(sectorCenterAngle(s), 16.12);
    occluders.addGeometry(
      sign.sector,
      'sign',
      transformGeo(createScaledBox(0.86, 0.52, 0.04, 0.8), sign.x, 2.25, sign.z, 0, sign.yaw, 0),
      { role: 'prop' },
    );
  }

  const signMats: MeshStandardMaterial[] = [];
  occluders.build(
    root,
    (matKey) => {
      if (matKey === 'glass') {
        return mats.sectorOpaque({
          color: new Color('#101820'),
          metalness: 0.9,
          roughness: 0.07,
          envMapIntensity: 1.5,
        });
      }
      if (matKey === 'sign') {
        const mat = mats.sectorOpaque({
          color: new Color('#FFFFFF'),
          map: routeTex,
          emissive: new Color('#FFFFFF'),
          emissiveMap: routeTex,
          emissiveIntensity: 1.2,
          roughness: 0.3,
          metalness: 0.06,
          side: DoubleSide,
        });
        signMats.push(mat);
        return mat;
      }
      if (matKey === 'tile') {
        return mats.sectorOpaque({
          color: new Color('#F3F6F8'),
          map: tileColor,
          normalMap: tileNormal,
          normalScale: normalScaleVec(0.5),
          roughnessMap: tileRough,
          roughness: 0.2,
          metalness: 0.04,
        });
      }
      return mats.sectorOpaque({
        color: new Color('#D5DCE3'),
        map: steelColor,
        normalMap: steelNormal,
        normalScale: normalScaleVec(0.4),
        roughnessMap: steelRough,
        metalnessMap: steelMetal,
        roughness: 0.3,
        metalness: 0.96,
      });
    },
    tracker,
  );

  const wallGeo = tracker.track(createScaledCylinder(21.4, 21.4, 11.2, 40, 2.4, true));
  wallGeo.translate(0, 5.6, 0);
  const wall = new Mesh(wallGeo, concreteMat);
  wall.name = 'subway_tunnel_wall';
  wall.receiveShadow = true;
  setStageRole(wall, 'structure');
  root.add(wall);

  const ceilingGeo = mergeAndDispose(
    [
      transformGeo(new CylinderGeometry(21.3, 21.3, 0.28, 40), 0, 11.15, 0),
      transformGeo(createScaledBox(40, 0.32, 0.55, 2.4), 0, 10.55, 0),
      transformGeo(createScaledBox(0.55, 0.32, 40, 2.4), 0, 10.35, 0),
      transformGeo(createScaledBox(36, 0.22, 0.4, 2), 0, 10.22, 5.2),
      transformGeo(createScaledBox(36, 0.22, 0.4, 2), 0, 10.22, -5.2),
    ],
    tracker,
  );
  const ceiling = new Mesh(ceilingGeo, ceilingMat);
  ceiling.name = 'subway_ceiling';
  setStageRole(ceiling, 'overhead');
  root.add(ceiling);

  const lampParts = [];
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i), 7.2);
    lampParts.push(transformGeo(createScaledBox(2.4, 0.08, 0.28, 1.2), pose.x, 10.05, pose.z, 0, pose.yaw, 0));
  }
  const lamps = new Mesh(mergeAndDispose(lampParts, tracker), lampMat);
  lamps.name = 'subway_ceiling_lamps';
  setStageRole(lamps, 'overhead');
  root.add(lamps);

  const digitGeo = tracker.track(createScaledBox(1.35, 0.4, 0.08, 1.2));
  const digitBoard = new Mesh(digitGeo, digitMat);
  digitBoard.name = 'subway_countdown_board';
  digitBoard.position.set(0, 9.85, -2.4);
  setStageRole(digitBoard, 'overhead');
  root.add(digitBoard);

  const hangGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.02, 0.02, 0.18, 6, 0.2), 0, -0.06, 0),
      transformGeo(createScaledBox(1.36, 0.5, 0.05, 0.8), 0, -0.4, 0),
    ],
    tracker,
  );
  const hangSigns = new InstancedMesh(hangGeo, hangMat, 6);
  hangSigns.name = 'subway_hanging_signs';
  hangSigns.frustumCulled = false;
  setStageRole(hangSigns, 'overhead');
  const signPivots = [];
  for (let i = 0; i < 6; i++) {
    const pose = ringPose((i / 6) * Math.PI * 2, i % 2 === 0 ? 4.4 : 7.6);
    signPivots.push({ x: pose.x, y: SIGN_PIVOT_Y, z: pose.z, yaw: pose.yaw });
  }
  const signSwing = PendulumSwing.forInstances(hangSigns, signPivots, {
    idleAmplitude: 0.015,
    maxAmplitude: 0.28,
    frequency: 0.42,
    damping: 0.85,
    seed: 422,
  });
  root.add(hangSigns);

  const trainGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(3.4, 2.5, 6.2, 1.6), 0, 1.7, -40),
      transformGeo(createScaledBox(3.1, 0.7, 0.35, 1), 0, 2.55, -36.7),
      transformGeo(createScaledBox(3.5, 0.28, 0.4, 1), 0, 0.5, -36.8),
    ],
    tracker,
  );
  const train = new Mesh(trainGeo, trainMat);
  train.name = 'subway_approaching_train';
  setStageRole(train, 'backdrop');
  root.add(train);
  const lampL = new Mesh(tracker.track(createScaledBox(0.42, 0.28, 0.12, 0.4)), headlampMat);
  lampL.name = 'subway_train_lamp_l';
  lampL.position.set(-0.85, 2.15, -36.55);
  setStageRole(lampL, 'backdrop');
  const lampR = new Mesh(tracker.track(createScaledBox(0.42, 0.28, 0.12, 0.4)), headlampMat);
  lampR.name = 'subway_train_lamp_r';
  lampR.position.set(0.85, 2.15, -36.55);
  setStageRole(lampR, 'backdrop');
  root.add(lampL, lampR);

  const hemi = new HemisphereLight('#D5DEE8', '#1A2430', 0.42);
  hemi.name = 'subway_hemisphere';
  root.add(hemi);

  const key = new SpotLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 860, 40, Math.PI / 2.35, 0.45, 1.6);
  key.name = 'subway_key_ceiling_spot';
  key.position.set(0, 12.4, 0.6);
  key.target.position.set(0, 0, 0);
  configureSpotShadow(key, opts.quality, 2, 30);
  root.add(key, key.target);

  const headGain = coreAccentGainForQuality(opts.quality);
  const head = new SpotLight(kelvinToColor(3800), 220 * headGain, 70, Math.PI / 8, 0.35, 1.1);
  head.name = 'subway_train_headlight_spot';
  head.position.set(0, 2.3, -28);
  head.target.position.set(0, 1.1, 4);
  root.add(head, head.target);

  const secondary = buildsSecondaryLights(opts.quality);
  let gate: PointLight | null = null;
  if (secondary) {
    gate = new PointLight('#38C6B6', 46, 16, 2);
    gate.name = 'subway_gate_sensor_light';
    gate.position.set(13.4, 1.35, 2.2);
    root.add(gate);
  }

  const dustOrigins: ParticleOrigin[] = [];
  for (let i = 0; i < 6; i++) {
    const pose = ringPose((i / 6) * Math.PI * 2, 5.5);
    dustOrigins.push({ x: pose.x, y: 0.4, z: pose.z, spread: 3.4, height: 6.5 });
  }
  const dust = new StageParticleEmitter({
    name: 'subway_platform_dust',
    behavior: 'dust',
    baseCount: 400,
    quality: opts.quality,
    size: 0.16,
    opacity: 0.22,
    texture: particleTex,
    origins: dustOrigins,
    seed: 4301,
    tracker,
    tint: [0.82, 0.88, 0.94],
  });
  root.add(dust.points);

  const envScene = createEnvScene({
    roomColor: '#243140',
    roomIntensity: 0.55,
    floorColor: '#8E99A6',
    floorIntensity: 0.45,
    ceilingColor: '#3A4654',
    ceilingIntensity: 0.7,
    panels: [
      { position: [0, 6.4, 0], rotation: [Math.PI / 2, 0, 0], size: [10, 10], color: kelvinToColor(4000), intensity: 2.8 },
      { position: [0, 2.2, -9.2], rotation: [0, 0, 0], size: [6, 1.4], color: '#FFE6C2', intensity: 3.4 },
      { position: [8.6, 1.4, 2], rotation: [0, -Math.PI / 2, 0], size: [3, 1.2], color: '#38C6B6', intensity: 2.2 },
      { position: [-8.6, 2.4, 0], rotation: [0, Math.PI / 2, 0], size: [8, 2], color: '#D5DEE8', intensity: 1.4 },
    ],
  });

  let elapsed = 0;
  let koSurge = 0;
  let shownSecond = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 0.55);
    const approach = 0.42 + 0.58 * (0.5 + 0.5 * Math.sin(elapsed * 0.28));
    const flicker = 1 + Math.sin(elapsed * 6.5) * 0.04;
    head.intensity = 210 * approach * flicker * headGain * (1 + koSurge * 1.6);
    headlampMat.emissiveIntensity = 2.2 + approach * 1.6 + koSurge * 2.4;
    if (gate) {
      gate.intensity = 34 + Math.sin(elapsed * 2.4) * 10 + koSurge * 40;
    }
    const signPulse = 1.05 + Math.sin(elapsed * 1.7) * 0.12 + koSurge * 0.7;
    hangMat.emissiveIntensity = signPulse;
    for (let i = 0; i < signMats.length; i++) {
      signMats[i]!.emissiveIntensity = signPulse;
    }
    digitMat.emissiveIntensity = 1.4 + approach * 0.5;
    const second = Math.floor(elapsed) % SUBWAY_COUNTDOWN.length;
    if (second !== shownSecond) {
      shownSecond = second;
      countdown.setText(SUBWAY_COUNTDOWN[second]!);
    }
    signSwing.update(dt);
    dust.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const strength = e.feedback.strength === 'ultimate' ? 1 : e.feedback.strength === 'heavy' ? 0.65 : 0.3;
      signSwing.impulse(strength);
      dust.triggerBurst(strength);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      signSwing.impulse(0.8);
      dust.triggerBurst(0.9);
    } else if (e.type === 'ko') {
      koSurge = 1.8;
      signSwing.impulse(1);
      dust.triggerBurst(1.6);
    }
  };

  return {
    root,
    envScene,
    background: new Color(spec.fog.color),
    fog: new FogExp2(spec.fog.color, spec.fog.density),
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
