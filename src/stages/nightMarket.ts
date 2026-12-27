import {
  BackSide,
  CircleGeometry,
  Color,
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
import { createBoundaryBandTexture, createSignPanelTexture } from './common/proceduralTextures';
import { createRng } from './common/rng';
import { ResourceTracker } from './common/resources';
import { PendulumSwing, pendulumWorstLowestY } from './common/sway';
import {
  createCityWindowTexture,
  createPuddleRoughnessTexture,
  createSoftParticleTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

const LANTERN_PIVOT_Y = 10.9;
const LANTERN_HANG = 0.55;
const LANTERN_HALF_W = 0.2;
const NEON_TINTS = ['#FF4F8B', '#38E8FF', '#FFB347'] as const;

export function buildNightMarketStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.night_market;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(7401);
  const root = new Group();
  root.name = 'stage:night_market';

  const lanternClear = pendulumWorstLowestY(LANTERN_PIVOT_Y, LANTERN_HANG, LANTERN_HALF_W);
  if (lanternClear < 9.15) {
    throw new Error(`market lantern clearance ${lanternClear.toFixed(3)}`);
  }

  const asphaltColor = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/color.jpg', 'srgb');
  const asphaltNormal = loadStageNormal(opts.textures, tracker, 'shared/concrete_industrial/normal.jpg', opts.quality);
  const asphaltRough = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/roughness.jpg', 'linear');

  const rustColor = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/color.jpg', 'srgb');
  const rustNormal = loadStageNormal(opts.textures, tracker, 'shared/rust_steel/normal.jpg', opts.quality);
  const rustRough = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/roughness.jpg', 'linear');
  const rustMetal = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/metalness.jpg', 'linear');

  const steelColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const steelNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const steelRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const steelMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  const brickColor = loadStageTexture(opts.textures, tracker, 'warehouse/brick_wall/color.jpg', 'srgb');
  const brickNormal = loadStageNormal(opts.textures, tracker, 'warehouse/brick_wall/normal.jpg', opts.quality);
  const brickRough = loadStageTexture(opts.textures, tracker, 'warehouse/brick_wall/roughness.jpg', 'linear');

  const bandTex = createBoundaryBandTexture(tracker, {
    pattern: 'dashedBulbs',
    base: '#2A2A30',
    primary: '#E8C547',
    secondary: '#FFB347',
    wear: 0.35,
    seed: 741,
  });
  const neonTex = createSignPanelTexture(tracker, {
    layout: 'neonFrame',
    width: 128,
    height: 256,
    background: '#09090C',
    ink: ['#FFFFFF', '#FFF6E8'],
    border: '#FFFFFF',
    seed: 749,
  });
  const glyphTex = createSignPanelTexture(tracker, {
    layout: 'glyphRows',
    width: 256,
    height: 96,
    background: '#1A1208',
    ink: ['#FFE7A8', '#FFB347'],
    border: '#E8C547',
    rows: 2,
    seed: 753,
  });
  const puddleRough = createPuddleRoughnessTexture(tracker, 757, {
    dryRoughness: 0.22,
    wetRoughness: 0.07,
    threshold: 0.4,
  });
  const cityTex = createCityWindowTexture(tracker, 761, 256);
  const particleTex = createSoftParticleTexture(tracker);

  const floorMat = mats.standard('market_floor', {
    // 暖色主燈會把中性水泥染棕；只留一點冷灰，避免整面變成飽和紫。
    color: new Color('#161C2A'),
    map: asphaltColor,
    normalMap: asphaltNormal,
    normalScale: normalScaleVec(0.65),
    roughnessMap: asphaltRough,
    roughness: 1,
    metalness: 0.06,
  });
  const boundaryMat = mats.standard('market_boundary', {
    map: bandTex,
    emissive: new Color('#FFB347'),
    emissiveMap: bandTex,
    emissiveIntensity: 0.35,
    roughness: 0.5,
    metalness: 0.05,
  });
  const puddleMat = mats.standard('market_puddle', {
    color: new Color('#080A10'),
    roughnessMap: puddleRough,
    roughness: 1,
    metalness: 0.78,
    transparent: true,
    opacity: 0.84,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const steelMat = mats.standard('market_steel', {
    color: new Color('#D5DCE2'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.35),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.32,
    metalness: 0.92,
  });
  const stoolMat = mats.standard('market_stool', {
    color: new Color('#D93829'),
    roughness: 0.62,
    metalness: 0.02,
  });
  const coneMat = mats.standard('market_cone', {
    color: new Color('#F2C200'),
    roughness: 0.55,
    metalness: 0.02,
  });
  const brickMat = mats.standard('market_brick', {
    color: new Color('#A07060'),
    map: brickColor,
    normalMap: brickNormal,
    normalScale: normalScaleVec(0.7),
    roughnessMap: brickRough,
    roughness: 0.82,
    metalness: 0.02,
  });
  const arcadeMat = mats.standard('market_arcade', {
    color: new Color('#4A3832'),
    map: brickColor,
    normalMap: brickNormal,
    normalScale: normalScaleVec(0.65),
    roughnessMap: brickRough,
    roughness: 0.8,
    metalness: 0.02,
    side: BackSide,
  });
  const lanternMat = mats.standard('market_lantern', {
    color: new Color('#F4E4CC'),
    emissive: new Color('#FFB347'),
    emissiveIntensity: 1.5,
    roughness: 0.45,
    metalness: 0.02,
  });
  const cableMat = mats.standard('market_cable', {
    color: new Color('#1C1A18'),
    roughness: 0.7,
    metalness: 0.15,
  });
  const cityMat = mats.standard('market_city', {
    color: new Color('#141018'),
    map: cityTex,
    emissive: new Color('#6A5844'),
    emissiveMap: cityTex,
    emissiveIntensity: 0.16,
    roughness: 0.92,
    metalness: 0.02,
    side: BackSide,
  });
  const lampMat = mats.standard('market_lamp', {
    color: new Color('#FFE0B0'),
    emissive: kelvinToColor(3200),
    emissiveIntensity: 2.2,
    roughness: 0.3,
    metalness: 0.05,
  });

  const arena = createArenaFloorAndBoundary({
    outerRadius: 20.8,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.5,
    boundaryRepeats: 26,
    tracker,
  });
  root.add(arena.group);

  const puddleGeo = tracker.track(new CircleGeometry(1, 14));
  puddleGeo.rotateX(-Math.PI / 2);
  const puddles = new InstancedMesh(puddleGeo, puddleMat, 10);
  puddles.name = 'market_floor_puddles';
  puddles.frustumCulled = false;
  setStageRole(puddles, 'floor');
  const tmpM = new Matrix4();
  const tmpP = new Vector3();
  const tmpQ = new Quaternion();
  const tmpE = new Euler();
  const tmpS = new Vector3();
  for (let i = 0; i < 10; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(1.4, 8.8);
    tmpP.set(Math.cos(a) * r, 0.0007, Math.sin(a) * r);
    tmpE.set(0, rng.range(0, Math.PI), 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(rng.range(0.6, 1.5), 1, rng.range(0.5, 1.3));
    tmpM.compose(tmpP, tmpQ, tmpS);
    puddles.setMatrixAt(i, tmpM);
  }
  puddles.instanceMatrix.needsUpdate = true;
  root.add(puddles);

  const place = (mesh: InstancedMesh, index: number, x: number, y: number, z: number, yaw: number): void => {
    tmpP.set(x, y, z);
    tmpE.set(0, yaw, 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    mesh.setMatrixAt(index, tmpM);
  };

  const stoolGeo = tracker.track(createScaledCylinder(0.16, 0.16, 0.42, 8, 0.4));
  stoolGeo.translate(0, 0.21, 0);
  const stools = new InstancedMesh(stoolGeo, stoolMat, 8);
  stools.name = 'market_stools';
  stools.frustumCulled = false;
  setStageRole(stools, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) - 0.22, 13.25);
    place(stools, i, pose.x, 0, pose.z, 0);
  }
  stools.instanceMatrix.needsUpdate = true;
  root.add(stools);

  const coneGeo = tracker.track(createScaledCylinder(0.02, 0.14, 0.42, 7, 0.3));
  coneGeo.translate(0, 0.21, 0);
  const cones = new InstancedMesh(coneGeo, coneMat, 8);
  cones.name = 'market_cones';
  cones.frustumCulled = false;
  setStageRole(cones, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) + 0.34, 13.4);
    place(cones, i, pose.x, 0, pose.z, 0);
  }
  cones.instanceMatrix.needsUpdate = true;
  root.add(cones);

  const grillGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(1.15, 0.7, 0.58, 0.6), 0, 0.35, 0),
      transformGeo(createScaledBox(1.2, 0.05, 0.64, 0.5), 0, 0.72, 0),
    ],
    tracker,
  );
  const grills = new InstancedMesh(grillGeo, steelMat, 8);
  grills.name = 'market_griddles';
  grills.frustumCulled = false;
  setStageRole(grills, 'prop');
  const steamOrigins: ParticleOrigin[] = [];
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i), 13.9);
    place(grills, i, pose.x, 0, pose.z, pose.yaw);
    steamOrigins.push({ x: pose.x, y: 0.82, z: pose.z, spread: 0.35, height: 0.2 });
  }
  grills.instanceMatrix.needsUpdate = true;
  root.add(grills);

  const walkGeo = tracker.track(createScaledBox(2.4, 0.05, 0.9, 1.2));
  const walks = new InstancedMesh(walkGeo, brickMat, 8);
  walks.name = 'market_sidewalk';
  walks.frustumCulled = false;
  setStageRole(walks, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i), 18.2);
    place(walks, i, pose.x, 0.03, pose.z, pose.yaw);
  }
  walks.instanceMatrix.needsUpdate = true;
  root.add(walks);

  const occluders = new OccluderSectorBuilder('market');
  for (let s = 0; s < 8; s++) {
    const pose = ringPose(sectorCenterAngle(s), 15.45);
    occluders.addGeometry(
      pose.sector,
      'frame',
      transformGeo(
        createScaledBox(0.1, 2.65, 0.1, 0.4),
        pose.x + pose.tx * 1.05,
        1.325,
        pose.z + pose.tz * 1.05,
        0,
        pose.yaw,
        0,
      ),
      { role: 'structure', castShadow: true },
    );
    occluders.addGeometry(
      pose.sector,
      'frame',
      transformGeo(
        createScaledBox(0.1, 2.65, 0.1, 0.4),
        pose.x - pose.tx * 1.05,
        1.325,
        pose.z - pose.tz * 1.05,
        0,
        pose.yaw,
        0,
      ),
      { role: 'structure', castShadow: true },
    );
    occluders.addGeometry(
      pose.sector,
      'frame',
      transformGeo(createScaledBox(2.3, 0.08, 1.35, 0.8), pose.x, 2.62, pose.z, 0, pose.yaw, 0),
      { role: 'structure' },
    );
    const neon = ringPose(sectorCenterAngle(s) + 0.28, 16.7);
    occluders.addGeometry(
      neon.sector,
      'neon',
      transformGeo(createScaledBox(0.95, 2.5, 0.08, 0.6), neon.x, 2.05, neon.z, 0, neon.yaw, 0),
      { role: 'structure' },
    );
    occluders.addGeometry(
      neon.sector,
      'frame',
      transformGeo(createScaledBox(0.1, 3.5, 0.1, 0.3), neon.x + neon.tx * 0.6, 1.75, neon.z + neon.tz * 0.6, 0, neon.yaw, 0),
      { role: 'structure' },
    );
    const box = ringPose(sectorCenterAngle(s), 14.85);
    occluders.addGeometry(
      box.sector,
      'box',
      transformGeo(createScaledBox(1.15, 0.42, 0.06, 0.6), box.x, 2.15, box.z, 0, box.yaw, 0),
      { role: 'prop' },
    );
  }

  const neonMats: MeshStandardMaterial[] = [];
  const boxMats: MeshStandardMaterial[] = [];
  occluders.build(
    root,
    (matKey, sector) => {
      if (matKey === 'neon') {
        const tint = NEON_TINTS[sector % NEON_TINTS.length]!;
        const mat = mats.sectorOpaque({
          color: new Color(tint),
          map: neonTex,
          emissive: new Color(tint),
          emissiveMap: neonTex,
          emissiveIntensity: 2.1,
          roughness: 0.32,
          metalness: 0.12,
          side: DoubleSide,
        });
        neonMats.push(mat);
        return mat;
      }
      if (matKey === 'box') {
        const mat = mats.sectorOpaque({
          color: new Color('#FFFFFF'),
          map: glyphTex,
          emissive: new Color('#FFB347'),
          emissiveMap: glyphTex,
          emissiveIntensity: 1.3,
          roughness: 0.4,
          metalness: 0.05,
          side: DoubleSide,
        });
        boxMats.push(mat);
        return mat;
      }
      return mats.sectorOpaque({
        color: new Color('#B7B0A6'),
        map: rustColor,
        normalMap: rustNormal,
        normalScale: normalScaleVec(0.65),
        roughnessMap: rustRough,
        metalnessMap: rustMetal,
        roughness: 0.62,
        metalness: 0.7,
      });
    },
    tracker,
  );

  const arcadeGeo = tracker.track(createScaledCylinder(21.7, 21.7, 3.4, 32, 2.2, true));
  arcadeGeo.translate(0, 1.7, 0);
  const arcade = new Mesh(arcadeGeo, arcadeMat);
  arcade.name = 'market_arcade_wall';
  arcade.receiveShadow = true;
  setStageRole(arcade, 'structure');
  root.add(arcade);

  const cityGeo = tracker.track(createScaledCylinder(28, 28, 16, 28, 4, true));
  cityGeo.translate(0, 8, 0);
  const city = new Mesh(cityGeo, cityMat);
  city.name = 'market_city_backdrop';
  setStageRole(city, 'backdrop');
  root.add(city);

  const cableGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(22, 0.04, 0.04, 0.3), 0, 10.95, 2.2),
      transformGeo(createScaledBox(22, 0.04, 0.04, 0.3), 0, 10.95, -2.2),
      transformGeo(createScaledBox(0.04, 0.04, 18, 0.3), 3.2, 10.95, 0),
      transformGeo(createScaledBox(0.04, 0.04, 18, 0.3), -3.2, 10.95, 0),
    ],
    tracker,
  );
  const cables = new Mesh(cableGeo, cableMat);
  cables.name = 'market_lantern_cables';
  setStageRole(cables, 'overhead');
  root.add(cables);

  const lamp = new Mesh(tracker.track(createScaledCylinder(0.55, 0.7, 0.22, 10, 0.5)), lampMat);
  lamp.name = 'market_overhead_lamp';
  lamp.position.set(0, 10.35, 0);
  setStageRole(lamp, 'overhead');
  root.add(lamp);

  const lanternGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.02, 0.02, 0.12, 5, 0.2), 0, -0.06, 0),
      transformGeo(createScaledCylinder(0.16, 0.2, 0.28, 8, 0.4), 0, -0.26, 0),
      transformGeo(createScaledCylinder(0.08, 0.16, 0.12, 8, 0.3), 0, -0.44, 0),
    ],
    tracker,
  );
  const lanterns = new InstancedMesh(lanternGeo, lanternMat, 10);
  lanterns.name = 'market_lanterns';
  lanterns.frustumCulled = false;
  setStageRole(lanterns, 'overhead');
  const pivots = [];
  for (let i = 0; i < 10; i++) {
    const pose = ringPose((i / 10) * Math.PI * 2, i % 2 === 0 ? 3.6 : 6.8);
    pivots.push({ x: pose.x, y: LANTERN_PIVOT_Y, z: pose.z, yaw: pose.yaw, scale: 1 });
  }
  const lanternSwing = PendulumSwing.forInstances(lanterns, pivots, {
    idleAmplitude: 0.03,
    maxAmplitude: 0.36,
    frequency: 0.38,
    damping: 0.75,
    seed: 771,
  });
  root.add(lanterns);

  const hemi = new HemisphereLight('#2A3038', '#101216', 0.18);
  hemi.name = 'market_hemisphere';
  root.add(hemi);

  const key = new SpotLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 460, 36, Math.PI / 2.2, 0.5, 1.4);
  key.name = 'market_key_lamp_spot';
  key.position.set(0, 11.2, 0);
  key.target.position.set(0, 0, 0);
  configureSpotShadow(key, opts.quality, 2, 28);
  root.add(key, key.target);

  const pinkGain = coreAccentGainForQuality(opts.quality);
  const pinkPose = ringPose(sectorCenterAngle(0), 15.8);
  const pink = new PointLight('#FF4F8B', 70 * pinkGain, 18, 2);
  pink.name = 'market_neon_pink_light';
  pink.position.set(pinkPose.x, 2.4, pinkPose.z);
  root.add(pink);

  const secondary = buildsSecondaryLights(opts.quality);
  let cyan: PointLight | null = null;
  if (secondary) {
    const cyanPose = ringPose(sectorCenterAngle(2), 15.8);
    cyan = new PointLight('#38E8FF', 62, 18, 2);
    cyan.name = 'market_neon_cyan_light';
    cyan.position.set(cyanPose.x, 2.4, cyanPose.z);
    root.add(cyan);
  }

  const steam = new StageParticleEmitter({
    name: 'market_grill_steam',
    behavior: 'steam',
    baseCount: 350,
    quality: opts.quality,
    size: 0.85,
    opacity: 0.32,
    texture: particleTex,
    origins: steamOrigins,
    seed: 7801,
    tracker,
  });
  root.add(steam.points);

  const envScene = createEnvScene({
    roomColor: '#1A1220',
    roomIntensity: 0.2,
    floorColor: '#101218',
    floorIntensity: 0.12,
    ceilingColor: '#140E18',
    ceilingIntensity: 0.14,
    panels: [
      { position: [0, 6.2, 0], rotation: [Math.PI / 2, 0, 0], size: [7, 7], color: kelvinToColor(3200), intensity: 0.7 },
      { position: [8.2, 2.2, 0], rotation: [0, -Math.PI / 2, 0], size: [4, 2.4], color: '#FF4F8B', intensity: 1.45 },
      { position: [-8.2, 2.2, 0], rotation: [0, Math.PI / 2, 0], size: [4, 2.4], color: '#38E8FF', intensity: 1.35 },
      { position: [0, 2.4, 8.4], rotation: [0, Math.PI, 0], size: [5, 1.6], color: '#FFB347', intensity: 1.05 },
    ],
  });

  let elapsed = 0;
  let koSurge = 0;
  let ripple = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 0.65);
    ripple = Math.max(0, ripple - dt * 1.2);
    const pinkFlicker = 0.82 + Math.sin(elapsed * 2.6) * 0.12 + koSurge * (0.5 + Math.sin(elapsed * 28) * 0.5);
    const cyanFlicker = 0.78 + Math.sin(elapsed * 3.1 + 1.2) * 0.14 + koSurge * 0.45;
    pink.intensity = 64 * pinkFlicker * pinkGain;
    if (cyan) cyan.intensity = 58 * cyanFlicker;
    lanternMat.emissiveIntensity = 1.25 + Math.sin(elapsed * 1.4) * 0.15 + koSurge * 0.6;
    for (let i = 0; i < neonMats.length; i++) {
      neonMats[i]!.emissiveIntensity = 1.7 + Math.sin(elapsed * 2.2 + i) * 0.25 + koSurge * 1.1;
    }
    for (let i = 0; i < boxMats.length; i++) {
      boxMats[i]!.emissiveIntensity = 1.15 + Math.sin(elapsed * 1.8) * 0.1 + koSurge * 0.4;
    }
    puddleMat.opacity = 0.84 + ripple * 0.1;
    lanternSwing.update(dt);
    steam.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const strength = e.feedback.strength === 'ultimate' ? 1 : e.feedback.strength === 'heavy' ? 0.68 : 0.3;
      lanternSwing.impulse(strength);
      steam.triggerBurst(strength * 0.7);
      ripple = Math.min(1, ripple + strength * 0.4);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      lanternSwing.impulse(0.85);
      steam.triggerBurst(1);
      ripple = 1;
    } else if (e.type === 'ko') {
      koSurge = 1.8;
      lanternSwing.impulse(1);
      steam.triggerBurst(1.6);
      ripple = 1;
    }
  };

  return {
    root,
    envScene,
    background: new Color('#140E18'),
    fog: new FogExp2(spec.fog.color, spec.fog.density),
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
