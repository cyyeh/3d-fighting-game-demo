import {
  CircleGeometry,
  Color,
  CylinderGeometry,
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
  createIBeamParts,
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
import type { ResourceTracker } from './common/resources';
import { ResourceTracker as Tracker } from './common/resources';
import { PendulumSwing, pendulumWorstLowestY } from './common/sway';
import {
  createPuddleRoughnessTexture,
  createSoftParticleTexture,
  finalizeDataTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

const CHAIN_PIVOT_Y = 10.7;
const CHAIN_HANG = 0.9;
const CHAIN_HALF_W = 0.06;

function createPegboardTexture(tracker: ResourceTracker) {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hx = (x + 8) % 16 - 8;
      const hy = (y + 8) % 16 - 8;
      const hole = hx * hx + hy * hy < 9;
      const shade = hole ? 32 : 176;
      const i = (y * size + x) * 4;
      data[i] = shade;
      data[i + 1] = hole ? 34 : 178;
      data[i + 2] = hole ? 38 : 182;
      data[i + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'repeat');
}

export function buildAutoGarageStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.auto_garage;
  const tracker = new Tracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(5201);
  const root = new Group();
  root.name = 'stage:auto_garage';

  const chainClear = pendulumWorstLowestY(CHAIN_PIVOT_Y, CHAIN_HANG, CHAIN_HALF_W);
  if (chainClear < 9.15) {
    throw new Error(`garage chain clearance ${chainClear.toFixed(3)}`);
  }

  const concreteColor = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/color.jpg', 'srgb');
  const concreteNormal = loadStageNormal(opts.textures, tracker, 'shared/concrete_industrial/normal.jpg', opts.quality);
  const concreteRough = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/roughness.jpg', 'linear');

  const redColor = loadStageTexture(opts.textures, tracker, 'construction_site/painted_steel_red/color.jpg', 'srgb');
  const redNormal = loadStageNormal(opts.textures, tracker, 'construction_site/painted_steel_red/normal.jpg', opts.quality);
  const redRough = loadStageTexture(opts.textures, tracker, 'construction_site/painted_steel_red/roughness.jpg', 'linear');
  const redMetal = loadStageTexture(opts.textures, tracker, 'construction_site/painted_steel_red/metalness.jpg', 'linear');

  const steelColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const steelNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const steelRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const steelMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  const rustColor = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/color.jpg', 'srgb');
  const rustNormal = loadStageNormal(opts.textures, tracker, 'shared/rust_steel/normal.jpg', opts.quality);
  const rustRough = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/roughness.jpg', 'linear');
  const rustMetal = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/metalness.jpg', 'linear');

  const hazardTex = createBoundaryBandTexture(tracker, {
    pattern: 'hazard',
    base: '#3A4046',
    primary: '#F2B705',
    secondary: '#1B1F23',
    wear: 0.28,
    seed: 521,
  });
  const oilRough = createPuddleRoughnessTexture(tracker, 527, {
    dryRoughness: 0.26,
    wetRoughness: 0.08,
    threshold: 0.42,
  });
  const gaugeTex = createSignPanelTexture(tracker, {
    layout: 'gauges',
    width: 256,
    height: 160,
    background: '#1A1E22',
    ink: ['#F2B705', '#E8EEF2', '#D93829'],
    border: '#F2B705',
    seed: 533,
  });
  const pegTex = createPegboardTexture(tracker);
  const particleTex = createSoftParticleTexture(tracker);

  const floorMat = mats.standard('garage_floor', {
    // 貼圖均值約 184，再乘工作燈增益；色票深灰要再壓一階，畫面才落在 #3A4046 附近。
    color: new Color('#0C1420'),
    map: concreteColor,
    normalMap: concreteNormal,
    normalScale: normalScaleVec(0.8),
    roughnessMap: concreteRough,
    roughness: 1,
    metalness: 0.04,
  });
  const boundaryMat = mats.standard('garage_boundary', {
    map: hazardTex,
    roughness: 0.55,
    metalness: 0.08,
  });
  const oilMat = mats.standard('garage_oil', {
    color: new Color('#0A0908'),
    roughnessMap: oilRough,
    roughness: 1,
    metalness: 0.74,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const rustMat = mats.standard('garage_rust', {
    color: new Color('#8A5A3C'),
    map: rustColor,
    normalMap: rustNormal,
    normalScale: normalScaleVec(0.7),
    roughnessMap: rustRough,
    metalnessMap: rustMetal,
    roughness: 0.72,
    metalness: 0.7,
  });
  const rubberMat = mats.standard('garage_rubber', {
    color: new Color('#1A1C1E'),
    roughness: 0.9,
    metalness: 0.02,
  });
  const cartMat = mats.standard('garage_cart', {
    color: new Color('#C5CED6'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.35),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.28,
    metalness: 0.95,
  });
  const wallMat = mats.standard('garage_wall', {
    color: new Color('#8B9298'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.55),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.48,
    metalness: 0.72,
  });
  const amberMat = mats.standard('garage_amber', {
    color: new Color('#F2B705'),
    emissive: new Color('#F2B705'),
    emissiveIntensity: 2.4,
    roughness: 0.3,
    metalness: 0.15,
  });
  const gaugeMat = mats.standard('garage_gauge_face', {
    color: new Color('#FFFFFF'),
    map: gaugeTex,
    emissive: new Color('#FFFFFF'),
    emissiveMap: gaugeTex,
    emissiveIntensity: 0.9,
    roughness: 0.35,
    metalness: 0.1,
  });
  const streetMat = mats.standard('garage_street', {
    color: new Color('#9AA4AE'),
    map: concreteColor,
    emissive: new Color('#FFB25A'),
    emissiveIntensity: 0.15,
    roughness: 0.8,
    metalness: 0.02,
  });

  const arena = createArenaFloorAndBoundary({
    outerRadius: 20.6,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.8,
    boundaryRepeats: 24,
    tracker,
  });
  root.add(arena.group);

  const oilGeo = tracker.track(new CircleGeometry(1, 14));
  oilGeo.rotateX(-Math.PI / 2);
  const oilMesh = new InstancedMesh(oilGeo, oilMat, 12);
  oilMesh.name = 'garage_floor_oil_patches';
  oilMesh.frustumCulled = false;
  setStageRole(oilMesh, 'floor');
  const tmpM = new Matrix4();
  const tmpP = new Vector3();
  const tmpQ = new Quaternion();
  const tmpE = new Euler();
  const tmpS = new Vector3();
  for (let i = 0; i < 12; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(1.6, 9.2);
    tmpP.set(Math.cos(a) * r, 0.0007, Math.sin(a) * r);
    tmpE.set(0, rng.range(0, Math.PI), 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(rng.range(0.7, 1.6), 1, rng.range(0.55, 1.35));
    tmpM.compose(tmpP, tmpQ, tmpS);
    oilMesh.setMatrixAt(i, tmpM);
  }
  oilMesh.instanceMatrix.needsUpdate = true;
  root.add(oilMesh);

  const place = (mesh: InstancedMesh, index: number, x: number, y: number, z: number, yaw: number): void => {
    tmpP.set(x, y, z);
    tmpE.set(0, yaw, 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    mesh.setMatrixAt(index, tmpM);
  };

  const tireGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.34, 0.34, 0.16, 10, 0.4), 0, 0.1, 0),
      transformGeo(createScaledCylinder(0.34, 0.34, 0.16, 10, 0.4), 0, 0.28, 0),
      transformGeo(createScaledCylinder(0.34, 0.34, 0.16, 10, 0.4), 0, 0.46, 0),
    ],
    tracker,
  );
  const tires = new InstancedMesh(tireGeo, rubberMat, 8);
  tires.name = 'garage_tire_stacks';
  tires.frustumCulled = false;
  setStageRole(tires, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) - 0.28, 13.7);
    place(tires, i, pose.x, 0, pose.z, pose.yaw);
  }
  tires.instanceMatrix.needsUpdate = true;
  root.add(tires);

  const cartGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(0.85, 0.62, 0.48, 0.6), 0, 0.46, 0),
      transformGeo(createScaledBox(0.9, 0.05, 0.52, 0.5), 0, 0.8, 0),
      transformGeo(createScaledCylinder(0.06, 0.06, 0.08, 8, 0.2), -0.3, 0.06, 0.16),
      transformGeo(createScaledCylinder(0.06, 0.06, 0.08, 8, 0.2), 0.3, 0.06, -0.16),
    ],
    tracker,
  );
  const carts = new InstancedMesh(cartGeo, cartMat, 8);
  carts.name = 'garage_tool_carts';
  carts.frustumCulled = false;
  setStageRole(carts, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) + 0.18, 14.15);
    place(carts, i, pose.x, 0, pose.z, pose.yaw);
  }
  carts.instanceMatrix.needsUpdate = true;
  root.add(carts);

  const drumGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.28, 0.28, 0.7, 10, 0.5), 0, 0.35, 0),
      transformGeo(createScaledCylinder(0.3, 0.3, 0.06, 10, 0.4), 0, 0.7, 0),
    ],
    tracker,
  );
  const drums = new InstancedMesh(drumGeo, rustMat, 6);
  drums.name = 'garage_oil_drums';
  drums.frustumCulled = false;
  setStageRole(drums, 'prop');
  for (let i = 0; i < 6; i++) {
    const pose = ringPose((i / 6) * Math.PI * 2 + 0.4, 13.95);
    place(drums, i, pose.x, 0, pose.z, pose.yaw);
  }
  drums.instanceMatrix.needsUpdate = true;
  root.add(drums);

  const occluders = new OccluderSectorBuilder('garage');
  for (let s = 0; s < 8; s++) {
    const pose = ringPose(sectorCenterAngle(s), 15.7);
    occluders.addGeometry(
      pose.sector,
      'lift',
      transformGeo(
        createScaledBox(0.16, 3.55, 0.16, 0.6),
        pose.x + pose.tx * 1.15,
        1.775,
        pose.z + pose.tz * 1.15,
        0,
        pose.yaw,
        0,
      ),
      { role: 'structure', castShadow: true, receiveShadow: true },
    );
    occluders.addGeometry(
      pose.sector,
      'lift',
      transformGeo(
        createScaledBox(0.16, 3.55, 0.16, 0.6),
        pose.x - pose.tx * 1.15,
        1.775,
        pose.z - pose.tz * 1.15,
        0,
        pose.yaw,
        0,
      ),
      { role: 'structure', castShadow: true },
    );
    occluders.addGeometry(
      pose.sector,
      'lift',
      transformGeo(createScaledBox(2.5, 0.14, 0.16, 0.6), pose.x, 3.48, pose.z, 0, pose.yaw, 0),
      { role: 'structure' },
    );
    if (s % 2 === 0) {
      const car = ringPose(sectorCenterAngle(s), 16.85);
      occluders.addGeometry(
        car.sector,
        'body',
        transformGeo(createScaledBox(3.4, 0.85, 1.55, 1.4), car.x, 1.85, car.z, 0, car.yaw, 0),
        { role: 'prop', castShadow: true, receiveShadow: true },
      );
      occluders.addGeometry(
        car.sector,
        'body',
        transformGeo(createScaledBox(1.7, 0.55, 1.4, 1), car.x - car.cos * 0.05, 2.45, car.z - car.sin * 0.05, 0, car.yaw, 0),
        { role: 'prop' },
      );
    } else {
      const cab = ringPose(sectorCenterAngle(s), 17.35);
      occluders.addGeometry(
        cab.sector,
        'chrome',
        transformGeo(createScaledBox(1.7, 1.9, 0.5, 0.8), cab.x, 0.95, cab.z, 0, cab.yaw, 0),
        { role: 'prop', castShadow: true, receiveShadow: true },
      );
      const peg = ringPose(sectorCenterAngle(s), 18.45);
      occluders.addGeometry(
        peg.sector,
        'peg',
        transformGeo(createScaledBox(2.3, 1.7, 0.06, 0.5), peg.x, 1.35, peg.z, 0, peg.yaw, 0),
        { role: 'structure', receiveShadow: true },
      );
    }
  }
  const comp = ringPose(sectorCenterAngle(2), 17.1);
  occluders.addGeometry(
    comp.sector,
    'chrome',
    transformGeo(createScaledBox(1.15, 1.05, 0.75, 0.7), comp.x, 0.55, comp.z, 0, comp.yaw, 0),
    { role: 'prop', castShadow: true },
  );
  occluders.addGeometry(
    comp.sector,
    'gauge',
    transformGeo(createScaledBox(0.7, 0.42, 0.04, 0.5), comp.x - comp.cos * 0.4, 1.15, comp.z - comp.sin * 0.4, 0, comp.yaw, 0),
    { role: 'prop' },
  );

  const gaugeMats: MeshStandardMaterial[] = [];
  occluders.build(
    root,
    (matKey) => {
      if (matKey === 'body') {
        return mats.sectorOpaque({
          color: new Color('#2C343C'),
          map: steelColor,
          normalMap: steelNormal,
          normalScale: normalScaleVec(0.4),
          roughnessMap: steelRough,
          metalnessMap: steelMetal,
          roughness: 0.28,
          metalness: 0.86,
        });
      }
      if (matKey === 'chrome') {
        return mats.sectorOpaque({
          color: new Color('#E4E8EC'),
          map: steelColor,
          normalMap: steelNormal,
          normalScale: normalScaleVec(0.3),
          roughnessMap: steelRough,
          metalnessMap: steelMetal,
          roughness: 0.25,
          metalness: 1,
        });
      }
      if (matKey === 'peg') {
        return mats.sectorOpaque({
          color: new Color('#FFFFFF'),
          map: pegTex,
          roughness: 0.72,
          metalness: 0.08,
        });
      }
      if (matKey === 'gauge') {
        const mat = mats.sectorOpaque({
          color: new Color('#FFFFFF'),
          map: gaugeTex,
          emissive: new Color('#FFFFFF'),
          emissiveMap: gaugeTex,
          emissiveIntensity: 0.85,
          roughness: 0.32,
          metalness: 0.12,
        });
        gaugeMats.push(mat);
        return mat;
      }
      return mats.sectorOpaque({
        color: new Color('#E8EEF2'),
        map: redColor,
        normalMap: redNormal,
        normalScale: normalScaleVec(0.45),
        roughnessMap: redRough,
        metalnessMap: redMetal,
        roughness: 0.35,
        metalness: 0.75,
      });
    },
    tracker,
  );

  const wallParts = [];
  for (let i = 1; i <= 14; i++) {
    const pose = ringPose((i / 16) * Math.PI * 2, 21.4);
    wallParts.push(transformGeo(createScaledBox(7.4, 6.6, 0.22, 2), pose.x, 3.3, pose.z, 0, pose.yaw, 0));
  }
  const header = ringPose(0, 21.4);
  wallParts.push(transformGeo(createScaledBox(8.2, 0.45, 0.24, 1.5), header.x, 6.35, header.z, 0, header.yaw, 0));
  const wall = new Mesh(mergeAndDispose(wallParts, tracker), wallMat);
  wall.name = 'garage_corrugated_wall';
  wall.receiveShadow = true;
  setStageRole(wall, 'structure');
  root.add(wall);

  const street = new Mesh(tracker.track(createScaledBox(12, 6.2, 0.2, 2)), streetMat);
  street.name = 'garage_street_backdrop';
  street.position.set(33, 3.2, 0);
  street.rotation.y = header.yaw;
  setStageRole(street, 'backdrop');
  root.add(street);

  const trussParts = [
    ...createIBeamParts(36, 0.38, 0.26, 0.04, 0.05, 2).map((g) => transformGeo(g, 0, 10.45, 0)),
    ...createIBeamParts(36, 0.38, 0.26, 0.04, 0.05, 2).map((g) => transformGeo(g, 0, 10.45, 0, 0, Math.PI / 2, 0)),
    transformGeo(createScaledBox(34, 0.12, 0.35, 2), 0, 10.15, 6.5),
    transformGeo(createScaledBox(34, 0.12, 0.35, 2), 0, 10.15, -6.5),
  ];
  const trussMat = mats.standard('garage_truss', {
    color: new Color('#6E4A38'),
    map: rustColor,
    normalMap: rustNormal,
    normalScale: normalScaleVec(0.6),
    roughnessMap: rustRough,
    metalnessMap: rustMetal,
    roughness: 0.68,
    metalness: 0.62,
  });
  const truss = new Mesh(mergeAndDispose(trussParts, tracker), trussMat);
  truss.name = 'garage_roof_truss';
  setStageRole(truss, 'overhead');
  root.add(truss);

  const roofMat = mats.standard('garage_roof', {
    color: new Color('#4E555C'),
    map: steelColor,
    roughnessMap: steelRough,
    roughness: 0.62,
    metalness: 0.4,
  });
  const roof = new Mesh(tracker.track(new CylinderGeometry(21.6, 21.6, 0.18, 32)), roofMat);
  roof.position.y = 10.85;
  roof.name = 'garage_roof_deck';
  setStageRole(roof, 'overhead');
  root.add(roof);

  const chainGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(0.07, 0.14, 0.04, 0.2), 0, -0.12, 0),
      transformGeo(createScaledBox(0.07, 0.14, 0.04, 0.2), 0, -0.28, 0),
      transformGeo(createScaledBox(0.07, 0.14, 0.04, 0.2), 0, -0.44, 0),
      transformGeo(createScaledBox(0.07, 0.14, 0.04, 0.2), 0, -0.6, 0),
      transformGeo(createScaledBox(0.07, 0.14, 0.04, 0.2), 0, -0.76, 0),
    ],
    tracker,
  );
  const chains = new InstancedMesh(chainGeo, rustMat, 8);
  chains.name = 'garage_hanging_chains';
  chains.frustumCulled = false;
  setStageRole(chains, 'overhead');
  const pivots = [];
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i), i % 2 === 0 ? 5.2 : 8.4);
    pivots.push({ x: pose.x, y: CHAIN_PIVOT_Y, z: pose.z, yaw: pose.yaw });
  }
  const chainSwing = PendulumSwing.forInstances(chains, pivots, {
    idleAmplitude: 0.02,
    maxAmplitude: 0.32,
    frequency: 0.55,
    damping: 0.8,
    seed: 544,
  });
  root.add(chains);

  const beaconGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.07, 0.07, 0.2, 8, 0.2), 0, 0, 0),
      transformGeo(createScaledBox(0.16, 0.1, 0.1, 0.2), 0.28, 0, 0),
    ],
    tracker,
  );
  const beaconMesh = new Mesh(beaconGeo, amberMat);
  beaconMesh.name = 'garage_beacon_housing';
  beaconMesh.position.set(18.2, 9.62, 0);
  setStageRole(beaconMesh, 'overhead');
  root.add(beaconMesh);

  const hemi = new HemisphereLight('#6E767C', '#1B1F23', 0.2);
  hemi.name = 'garage_hemisphere';
  root.add(hemi);

  const key = new SpotLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 680, 36, Math.PI / 2.5, 0.4, 1.5);
  key.name = 'garage_key_work_spot';
  key.position.set(0.4, 11.6, 0.2);
  key.target.position.set(0, 0, 0);
  configureSpotShadow(key, opts.quality, 2, 28);
  root.add(key, key.target);

  const beaconGain = coreAccentGainForQuality(opts.quality);
  const beacon = new SpotLight('#F2B705', 180 * beaconGain, 42, Math.PI / 6, 0.45, 1.2);
  beacon.name = 'garage_beacon_amber_spot';
  beacon.position.set(18.2, 9.45, 0);
  beacon.target.position.set(0, 0.4, 0);
  root.add(beacon, beacon.target);

  const secondary = buildsSecondaryLights(opts.quality);
  let toolLed: PointLight | null = null;
  if (secondary) {
    toolLed = new PointLight(kelvinToColor(6500), 70, 18, 2);
    toolLed.name = 'garage_toolwall_led_light';
    toolLed.position.set(-15.5, 2.4, 4.2);
    root.add(toolLed);
  }

  const mistOrigins: ParticleOrigin[] = [
    { x: comp.x, y: 0.35, z: comp.z, spread: 0.45, height: 0.4 },
    { x: comp.x + 1.2, y: 0.2, z: comp.z - 0.4, spread: 0.3, height: 0.25 },
  ];
  const mist = new StageParticleEmitter({
    name: 'garage_air_mist',
    behavior: 'mist',
    baseCount: 250,
    quality: opts.quality,
    size: 0.7,
    opacity: 0.28,
    texture: particleTex,
    origins: mistOrigins,
    seed: 5501,
    tracker,
  });
  root.add(mist.points);

  const envScene = createEnvScene({
    roomColor: '#2A3036',
    roomIntensity: 0.28,
    floorColor: '#1B1F23',
    floorIntensity: 0.16,
    ceilingColor: '#2A3036',
    ceilingIntensity: 0.22,
    panels: [
      { position: [0, 6.3, 0], rotation: [Math.PI / 2, 0, 0], size: [9, 9], color: kelvinToColor(5000), intensity: 1.15 },
      { position: [8.8, 2.5, 0], rotation: [0, -Math.PI / 2, 0], size: [4, 1.5], color: '#F2B705', intensity: 1.55 },
      { position: [-8.4, 1.6, 0], rotation: [0, Math.PI / 2, 0], size: [6, 1.2], color: '#E8EEF4', intensity: 1.05 },
      { position: [0, 1.2, 8.6], rotation: [0, Math.PI, 0], size: [5, 2], color: '#D93829', intensity: 0.85 },
    ],
  });

  let elapsed = 0;
  let koSurge = 0;
  let ripple = 0;
  let sweep = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 0.7);
    ripple = Math.max(0, ripple - dt * 1.3);
    sweep += dt * (2.3 + koSurge * 7);
    beacon.target.position.set(Math.cos(sweep) * 7, 0.35, Math.sin(sweep) * 7);
    beacon.intensity = (150 + Math.sin(elapsed * 3) * 18) * beaconGain * (1 + koSurge * 1.3);
    beaconMesh.rotation.y = sweep;
    amberMat.emissiveIntensity = 1.8 + Math.sin(sweep * 2) * 0.7 + koSurge * 1.5;
    if (toolLed) {
      toolLed.intensity = 68 + koSurge * 20;
    }
    oilMat.opacity = 0.88 + ripple * 0.08;
    const gaugePulse = 0.75 + Math.sin(elapsed * 9) * 0.12 + koSurge * 0.4;
    gaugeMat.emissiveIntensity = gaugePulse;
    for (let i = 0; i < gaugeMats.length; i++) {
      gaugeMats[i]!.emissiveIntensity = gaugePulse;
    }
    chainSwing.update(dt);
    mist.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const strength = e.feedback.strength === 'ultimate' ? 1 : e.feedback.strength === 'heavy' ? 0.7 : 0.32;
      chainSwing.impulse(strength);
      mist.triggerBurst(strength * 0.8);
      ripple = Math.min(1, ripple + strength * 0.45);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      chainSwing.impulse(0.85);
      mist.triggerBurst(1);
      ripple = 1;
    } else if (e.type === 'ko') {
      koSurge = 1.7;
      chainSwing.impulse(1);
      mist.triggerBurst(1.5);
      ripple = 1;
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

