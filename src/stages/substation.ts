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
import { createBoundaryBandTexture, createSignPanelTexture } from './common/proceduralTextures';
import { createRng } from './common/rng';
import { ResourceTracker } from './common/resources';
import { createSoftParticleTexture, loadStageNormal, loadStageTexture } from './common/textures';

const CABLE_REST_Y = 10.15;
const CABLE_HALF_SPAN = 14;
const CABLE_MAX_TILT = 0.018;

export function buildSubstationStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.substation;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(6301);
  const root = new Group();
  root.name = 'stage:substation';

  const cableDrop = CABLE_HALF_SPAN * Math.sin(CABLE_MAX_TILT);
  if (CABLE_REST_Y - cableDrop < 9.2) {
    throw new Error('substation cable clearance');
  }

  const epoxyColor = loadStageTexture(opts.textures, tracker, 'operating_room/epoxy_floor/color.jpg', 'srgb');
  const epoxyNormal = loadStageNormal(opts.textures, tracker, 'operating_room/epoxy_floor/normal.jpg', opts.quality);
  const epoxyRough = loadStageTexture(opts.textures, tracker, 'operating_room/epoxy_floor/roughness.jpg', 'linear');

  const plateColor = loadStageTexture(opts.textures, tracker, 'construction_site/diamond_plate/color.jpg', 'srgb');
  const plateNormal = loadStageNormal(opts.textures, tracker, 'construction_site/diamond_plate/normal.jpg', opts.quality);
  const plateRough = loadStageTexture(opts.textures, tracker, 'construction_site/diamond_plate/roughness.jpg', 'linear');
  const plateMetal = loadStageTexture(opts.textures, tracker, 'construction_site/diamond_plate/metalness.jpg', 'linear');

  const paintNormal = loadStageNormal(opts.textures, tracker, 'construction_site/painted_steel_red/normal.jpg', opts.quality);
  const paintRough = loadStageTexture(opts.textures, tracker, 'construction_site/painted_steel_red/roughness.jpg', 'linear');

  const concreteColor = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/color.jpg', 'srgb');
  const concreteNormal = loadStageNormal(opts.textures, tracker, 'shared/concrete_industrial/normal.jpg', opts.quality);
  const concreteRough = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/roughness.jpg', 'linear');

  const steelColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const steelNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const steelRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const steelMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  const hazardTex = createBoundaryBandTexture(tracker, {
    pattern: 'hazard',
    base: '#3A4148',
    primary: '#F5C400',
    secondary: '#1C2B3A',
    wear: 0.18,
    seed: 631,
  });
  const gaugeTex = createSignPanelTexture(tracker, {
    layout: 'gauges',
    width: 256,
    height: 160,
    background: '#0E1620',
    ink: ['#2EC4F1', '#F5C400', '#E8EEF2'],
    border: '#2EC4F1',
    seed: 641,
  });
  const waveTex = createSignPanelTexture(tracker, {
    layout: 'waveform',
    width: 256,
    height: 128,
    background: '#071018',
    ink: ['#2EC4F1', '#7EE0FF'],
    border: '#143044',
    seed: 647,
  });
  const particleTex = createSoftParticleTexture(tracker);

  const floorMat = mats.standard('substation_floor', {
    color: new Color('#3A4148'),
    map: epoxyColor,
    normalMap: epoxyNormal,
    normalScale: normalScaleVec(0.4),
    roughnessMap: epoxyRough,
    roughness: 0.45,
    metalness: 0.08,
  });
  const boundaryMat = mats.standard('substation_boundary', {
    map: hazardTex,
    roughness: 0.5,
    metalness: 0.12,
  });
  const plateMat = mats.standard('substation_plate', {
    color: new Color('#C5CCD2'),
    map: plateColor,
    normalMap: plateNormal,
    normalScale: normalScaleVec(0.7),
    roughnessMap: plateRough,
    metalnessMap: plateMetal,
    roughness: 0.38,
    metalness: 0.85,
  });
  const bollardMat = mats.standard('substation_bollard', {
    color: new Color('#F5C400'),
    roughness: 0.48,
    metalness: 0.2,
    emissive: new Color('#F5C400'),
    emissiveIntensity: 0.15,
  });
  const wallMat = mats.standard('substation_wall', {
    color: new Color('#2A3848'),
    map: concreteColor,
    normalMap: concreteNormal,
    normalScale: normalScaleVec(0.75),
    roughnessMap: concreteRough,
    roughness: 0.9,
    metalness: 0.02,
    side: BackSide,
  });
  const ceilingMat = mats.standard('substation_ceiling', {
    color: new Color('#243240'),
    map: concreteColor,
    roughnessMap: concreteRough,
    roughness: 0.84,
    metalness: 0.04,
  });
  const copperMat = mats.standard('substation_copper', {
    color: new Color('#B87333'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.35),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.3,
    metalness: 1,
  });
  const fanMat = mats.standard('substation_fan', {
    color: new Color('#8E98A2'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.3),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.32,
    metalness: 0.9,
  });

  const arena = createArenaFloorAndBoundary({
    outerRadius: 21.2,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.6,
    boundaryRepeats: 24,
    tracker,
  });
  root.add(arena.group);

  const tmpM = new Matrix4();
  const tmpP = new Vector3();
  const tmpQ = new Quaternion();
  const tmpE = new Euler();
  const tmpS = new Vector3();
  const place = (mesh: InstancedMesh, index: number, x: number, y: number, z: number, yaw: number): void => {
    tmpP.set(x, y, z);
    tmpE.set(0, yaw, 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    mesh.setMatrixAt(index, tmpM);
  };

  const coverGeo = tracker.track(createScaledBox(1.35, 0.04, 0.55, 0.6));
  const covers = new InstancedMesh(coverGeo, plateMat, 8);
  covers.name = 'substation_trench_covers';
  covers.frustumCulled = false;
  setStageRole(covers, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) + 0.2, 13.85);
    place(covers, i, pose.x, 0.03, pose.z, pose.yaw);
  }
  covers.instanceMatrix.needsUpdate = true;
  root.add(covers);

  const bollardGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.1, 0.12, 0.78, 8, 0.4), 0, 0.39, 0),
      transformGeo(createScaledCylinder(0.14, 0.14, 0.06, 8, 0.3), 0, 0.8, 0),
    ],
    tracker,
  );
  const bollards = new InstancedMesh(bollardGeo, bollardMat, 8);
  bollards.name = 'substation_warning_bollards';
  bollards.frustumCulled = false;
  setStageRole(bollards, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) - 0.24, 13.45 + rng.range(-0.05, 0.05));
    place(bollards, i, pose.x, 0, pose.z, 0);
  }
  bollards.instanceMatrix.needsUpdate = true;
  root.add(bollards);

  const occluders = new OccluderSectorBuilder('substation');
  const sparkOrigins: ParticleOrigin[] = [];
  for (let s = 0; s < 8; s++) {
    const pose = ringPose(sectorCenterAngle(s), 16.55);
    occluders.addGeometry(
      pose.sector,
      'xform',
      transformGeo(createScaledBox(2.5, 2.35, 1.45, 1.2), pose.x, 1.175, pose.z, 0, pose.yaw, 0),
      { role: 'structure', castShadow: true, receiveShadow: true },
    );
    for (let fin = -1; fin <= 1; fin++) {
      occluders.addGeometry(
        pose.sector,
        'xform',
        transformGeo(
          createScaledBox(0.08, 1.7, 0.16, 0.4),
          pose.x + pose.cos * 0.78 + pose.tx * fin * 0.55,
          1.2,
          pose.z + pose.sin * 0.78 + pose.tz * fin * 0.55,
          0,
          pose.yaw,
          0,
        ),
        { role: 'structure' },
      );
    }
    for (let k = -1; k <= 1; k++) {
      const ix = pose.x - pose.cos * 0.15 + pose.tx * k * 0.55;
      const iz = pose.z - pose.sin * 0.15 + pose.tz * k * 0.55;
      occluders.addGeometry(
        pose.sector,
        'glaze',
        transformGeo(createScaledCylinder(0.09, 0.13, 0.5, 8, 0.3), ix, 2.65, iz),
        { role: 'prop' },
      );
      if (k === 0) {
        sparkOrigins.push({ x: ix, y: 2.95, z: iz, spread: 0.2, height: 0.35 });
      }
    }
    const panel = ringPose(sectorCenterAngle(s), 15.15);
    const panelKey = s % 2 === 0 ? 'gauge' : 'wave';
    const panelH = s % 2 === 0 ? 0.72 : 0.5;
    occluders.addGeometry(
      panel.sector,
      panelKey,
      transformGeo(createScaledBox(1.15, panelH, 0.06, 0.6), panel.x, 1.55, panel.z, 0, panel.yaw, 0),
      { role: 'prop' },
    );
    occluders.addGeometry(
      panel.sector,
      'xform',
      transformGeo(createScaledBox(1.28, 1.5, 0.12, 0.6), panel.x + panel.cos * 0.12, 1.15, panel.z + panel.sin * 0.12, 0, panel.yaw, 0),
      { role: 'structure' },
    );
  }

  const panelMats: MeshStandardMaterial[] = [];
  occluders.build(
    root,
    (matKey) => {
      if (matKey === 'glaze') {
        return mats.sectorOpaque({
          color: new Color('#A67C52'),
          roughness: 0.15,
          metalness: 0.05,
          envMapIntensity: 1.3,
        });
      }
      if (matKey === 'gauge') {
        const mat = mats.sectorOpaque({
          color: new Color('#FFFFFF'),
          map: gaugeTex,
          emissive: new Color('#FFFFFF'),
          emissiveMap: gaugeTex,
          emissiveIntensity: 1.05,
          roughness: 0.28,
          metalness: 0.08,
          side: DoubleSide,
        });
        panelMats.push(mat);
        return mat;
      }
      if (matKey === 'wave') {
        const mat = mats.sectorOpaque({
          color: new Color('#FFFFFF'),
          map: waveTex,
          emissive: new Color('#FFFFFF'),
          emissiveMap: waveTex,
          emissiveIntensity: 1.15,
          roughness: 0.25,
          metalness: 0.06,
          side: DoubleSide,
        });
        panelMats.push(mat);
        return mat;
      }
      return mats.sectorOpaque({
        color: new Color('#5E7468'),
        normalMap: paintNormal,
        normalScale: normalScaleVec(0.55),
        roughnessMap: paintRough,
        roughness: 0.45,
        metalness: 0.65,
      });
    },
    tracker,
  );

  const wallGeo = tracker.track(createScaledCylinder(21.45, 21.45, 11.4, 36, 2.6, true));
  wallGeo.translate(0, 5.7, 0);
  const wall = new Mesh(wallGeo, wallMat);
  wall.name = 'substation_blast_wall';
  wall.receiveShadow = true;
  setStageRole(wall, 'structure');
  root.add(wall);

  const ceiling = new Mesh(tracker.track(new CylinderGeometry(21.4, 21.4, 0.26, 36)), ceilingMat);
  ceiling.name = 'substation_ceiling';
  ceiling.position.y = 11.2;
  setStageRole(ceiling, 'overhead');
  root.add(ceiling);

  const cableGroup = new Group();
  cableGroup.name = 'substation_busbar_rig';
  const cableGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(28, 0.08, 0.16, 1.2), 0, CABLE_REST_Y, 3.4),
      transformGeo(createScaledBox(28, 0.08, 0.16, 1.2), 0, CABLE_REST_Y, -3.4),
      transformGeo(createScaledBox(0.16, 0.08, 20, 1.2), 5.5, CABLE_REST_Y + 0.16, 0),
      transformGeo(createScaledBox(0.16, 0.08, 20, 1.2), -5.5, CABLE_REST_Y + 0.16, 0),
    ],
    tracker,
  );
  const cables = new Mesh(cableGeo, copperMat);
  cables.name = 'substation_copper_bus';
  setStageRole(cables, 'overhead');
  cableGroup.add(cables);
  root.add(cableGroup);

  const fanGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(1.7, 0.04, 0.16, 0.4), 0, 0, 0),
      transformGeo(createScaledBox(0.16, 0.04, 1.7, 0.4), 0, 0, 0),
      transformGeo(createScaledCylinder(0.14, 0.14, 0.08, 8, 0.3), 0, 0.02, 0),
    ],
    tracker,
  );
  const fan = new Mesh(fanGeo, fanMat);
  fan.name = 'substation_exhaust_fan';
  fan.position.set(0, 10.55, 0);
  setStageRole(fan, 'overhead');
  root.add(fan);

  const hemi = new HemisphereLight('#C9D6E2', '#101820', 0.32);
  hemi.name = 'substation_hemisphere';
  root.add(hemi);

  const key = new SpotLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 920, 38, Math.PI / 2.4, 0.42, 1.5);
  key.name = 'substation_key_ceiling_spot';
  key.position.set(0, 12.2, 0);
  key.target.position.set(0, 0, 0);
  configureSpotShadow(key, opts.quality, 2, 30);
  root.add(key, key.target);

  const arcGain = coreAccentGainForQuality(opts.quality);
  const arc = new PointLight('#E7F7FF', 48 * arcGain, 18, 2);
  arc.name = 'substation_arc_flash_light';
  const arcPose = ringPose(sectorCenterAngle(1), 15.4);
  arc.position.set(arcPose.x, 3.05, arcPose.z);
  root.add(arc);

  const secondary = buildsSecondaryLights(opts.quality);
  let panelLight: PointLight | null = null;
  let panelGreen = false;
  if (secondary) {
    panelLight = new PointLight('#D93829', 36, 12, 2);
    panelLight.name = 'substation_panel_status_light';
    const panelPose = ringPose(sectorCenterAngle(0), 14.6);
    panelLight.position.set(panelPose.x, 1.7, panelPose.z);
    root.add(panelLight);
  }

  const dustOrigins: ParticleOrigin[] = [];
  for (let i = 0; i < 4; i++) {
    const pose = ringPose((i / 4) * Math.PI * 2, 4);
    dustOrigins.push({ x: pose.x, y: 0.5, z: pose.z, spread: 4, height: 5.5 });
  }
  const sparks = new StageParticleEmitter({
    name: 'substation_arc_sparks',
    behavior: 'sparks',
    baseCount: 300,
    quality: opts.quality,
    size: 0.09,
    opacity: 0.9,
    texture: particleTex,
    origins: sparkOrigins,
    seed: 6601,
    tracker,
    tint: [0.65, 0.9, 1.15],
  });
  const dust = new StageParticleEmitter({
    name: 'substation_room_dust',
    behavior: 'dust',
    baseCount: 200,
    quality: opts.quality,
    size: 0.14,
    opacity: 0.18,
    texture: particleTex,
    origins: dustOrigins,
    seed: 6602,
    tracker,
    tint: [0.75, 0.85, 0.95],
  });
  root.add(sparks.points, dust.points);

  const envScene = createEnvScene({
    roomColor: '#1C2B3A',
    roomIntensity: 0.45,
    floorColor: '#2A343C',
    floorIntensity: 0.3,
    ceilingColor: '#243848',
    ceilingIntensity: 0.6,
    panels: [
      { position: [0, 6.4, 0], rotation: [Math.PI / 2, 0, 0], size: [8, 8], color: kelvinToColor(6000), intensity: 2.6 },
      { position: [0, 2.4, -8.8], rotation: [0, 0, 0], size: [5, 1.2], color: '#D7F4FF', intensity: 3.6 },
      { position: [8.4, 1.5, 0], rotation: [0, -Math.PI / 2, 0], size: [4, 2], color: '#B87333', intensity: 1.6 },
      { position: [-8.4, 1.8, 0], rotation: [0, Math.PI / 2, 0], size: [3, 1.4], color: '#2EC4F1', intensity: 2.2 },
    ],
  });

  let elapsed = 0;
  let koSurge = 0;
  let sway = 0.004;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 0.85);
    sway = Math.max(0.004, sway - dt * 0.02);
    const tilt = Math.min(CABLE_MAX_TILT, sway);
    cableGroup.rotation.z = Math.sin(elapsed * 1.7) * tilt;
    cableGroup.rotation.x = Math.cos(elapsed * 1.3) * tilt * 0.6;
    fan.rotation.y = elapsed * 4.5;
    const thresh = koSurge > 0.15 ? 0.15 : 0.9;
    const flash = Math.sin(elapsed * (7.5 + koSurge * 16)) > thresh ? 1 : 0.08;
    arc.intensity = (28 + flash * 460) * arcGain * (1 + koSurge * 2.4);
    if (panelLight) {
      const wantGreen = Math.sin(elapsed * 1.55) > 0;
      if (wantGreen !== panelGreen) {
        panelGreen = wantGreen;
        panelLight.color.setHex(wantGreen ? 0x2ee66a : 0xd93829);
      }
      panelLight.intensity = 28 + (wantGreen ? 14 : 8) + koSurge * 30;
    }
    const glow = 0.9 + Math.sin(elapsed * 5.5) * 0.18 + koSurge * 0.8;
    for (let i = 0; i < panelMats.length; i++) {
      panelMats[i]!.emissiveIntensity = glow;
    }
    sparks.update(dt);
    dust.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const strength = e.feedback.strength === 'ultimate' ? 1 : e.feedback.strength === 'heavy' ? 0.7 : 0.3;
      sway = Math.min(CABLE_MAX_TILT, sway + strength * 0.008);
      sparks.triggerBurst(strength);
      dust.triggerBurst(strength * 0.4);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      sway = Math.min(CABLE_MAX_TILT, sway + 0.01);
      sparks.triggerBurst(1.1);
      dust.triggerBurst(0.6);
    } else if (e.type === 'ko') {
      koSurge = 1.8;
      sway = CABLE_MAX_TILT;
      sparks.triggerBurst(2);
      dust.triggerBurst(1);
    }
  };

  return {
    root,
    envScene,
    background: new Color('#101820'),
    fog: new FogExp2(spec.fog.color, spec.fog.density),
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
