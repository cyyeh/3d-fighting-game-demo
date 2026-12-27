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
  PlaneGeometry,
  PointLight,
  Quaternion,
  SpotLight,
  Vector3,
  type BufferGeometry,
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
import {
  OCCLUDER_SECTOR_COUNT,
  OccluderSectorBuilder,
  ringPose,
  sectorCenterAngle,
} from './common/occluders';
import { StageParticleEmitter, type ParticleOrigin } from './common/particles';
import {
  createBoundaryBandTexture,
  createSignPanelTexture,
} from './common/proceduralTextures';
import { ResourceTracker } from './common/resources';
import { PendulumSwing, pendulumWorstLowestY } from './common/sway';
import {
  createSoftParticleTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

const SENSOR_PIVOT_Y = 10.75;
const SENSOR_HANG = 0.85;
const SENSOR_HALF_W = 0.24;

const _tmpM = new Matrix4();
const _tmpP = new Vector3();
const _tmpQ = new Quaternion();
const _tmpE = new Euler();
const _tmpS = new Vector3(1, 1, 1);

export function buildChemistryLabStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.chemistry_lab;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const root = new Group();
  root.name = 'stage:chemistry_lab';

  const sensorClear = pendulumWorstLowestY(SENSOR_PIVOT_Y, SENSOR_HANG, SENSOR_HALF_W);
  if (sensorClear < 9.15) {
    throw new Error(`lab overhead sensor clearance ${sensorClear.toFixed(3)}`);
  }

  // --- 複用既有 CC0 1K PBR 貼圖 ---
  const epoxyColor = loadStageTexture(opts.textures, tracker, 'operating_room/epoxy_floor/color.jpg', 'srgb');
  const epoxyNormal = loadStageNormal(opts.textures, tracker, 'operating_room/epoxy_floor/normal.jpg', opts.quality);
  const epoxyRough = loadStageTexture(opts.textures, tracker, 'operating_room/epoxy_floor/roughness.jpg', 'linear');

  const hplColor = loadStageTexture(opts.textures, tracker, 'operating_room/hpl_wall/color.jpg', 'srgb');
  const hplNormal = loadStageNormal(opts.textures, tracker, 'operating_room/hpl_wall/normal.jpg', opts.quality);
  const hplRough = loadStageTexture(opts.textures, tracker, 'operating_room/hpl_wall/roughness.jpg', 'linear');

  const steelColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const steelNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const steelRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const steelMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  // --- 程序化 DataTexture（STG-PROC，皆 ≤ 512） ---
  const ticksTex = createBoundaryBandTexture(tracker, {
    pattern: 'ticks',
    base: '#E4EFF4',
    primary: '#00D2FF',
    secondary: '#143A52',
    wear: 0.04,
    seed: 961,
  });
  const spectrumTex = createSignPanelTexture(tracker, {
    layout: 'waveform',
    width: 256,
    height: 128,
    background: '#061520',
    ink: ['#2EE6A6', '#00D2FF', '#1E5B75'],
    border: '#00D2FF',
    seed: 967,
  });
  const chartTex = createSignPanelTexture(tracker, {
    layout: 'glyphRows',
    width: 256,
    height: 128,
    background: '#0A1E2E',
    ink: ['#00D2FF', '#EBF4F8', '#F2C94C'],
    border: '#2EE6A6',
    rows: 3,
    seed: 973,
  });
  const particleTex = createSoftParticleTexture(tracker);

  // --- 共用材質 ---
  const floorMat = mats.standard('lab_epoxy_floor', {
    color: new Color('#EEF3F5'),
    map: epoxyColor,
    normalMap: epoxyNormal,
    normalScale: normalScaleVec(0.26),
    roughnessMap: epoxyRough,
    roughness: 0.18,
    metalness: 0.08,
  });
  const boundaryMat = mats.standard('lab_boundary_ticks', {
    map: ticksTex,
    emissive: new Color('#00D2FF'),
    emissiveMap: ticksTex,
    emissiveIntensity: 0.22,
    roughness: 0.35,
    metalness: 0.08,
  });
  const steelMat = mats.standard('lab_stainless_steel', {
    color: new Color('#DCE5EA'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.3),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.22,
    metalness: 0.98,
  });
  const cryoMat = mats.standard('lab_cryo_dewar', {
    color: new Color('#CBD9E2'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.28),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.25,
    metalness: 0.94,
  });
  const safetyPipeMat = mats.standard('lab_safety_pipes', {
    color: new Color('#F2C94C'),
    roughness: 0.38,
    metalness: 0.3,
  });
  const hplWallMat = mats.standard('lab_cleanroom_wall', {
    color: new Color('#E8F1F5'),
    map: hplColor,
    normalMap: hplNormal,
    normalScale: normalScaleVec(0.35),
    roughnessMap: hplRough,
    roughness: 0.45,
    metalness: 0.04,
    side: BackSide,
  });
  const hepaCeilingMat = mats.standard('lab_hepa_ceiling', {
    color: new Color('#DCE8EE'),
    map: hplColor,
    roughnessMap: hplRough,
    roughness: 0.42,
    metalness: 0.1,
  });
  const hepaLampMat = mats.standard('lab_hepa_led_panels', {
    color: new Color('#F4FCFF'),
    emissive: kelvinToColor(6500),
    emissiveIntensity: 2.3,
    roughness: 0.2,
    metalness: 0.05,
  });
  const scanBarMat = mats.standard('lab_airlock_scan_bar', {
    color: new Color('#0A2433'),
    emissive: new Color('#00D2FF'),
    emissiveIntensity: 2.4,
    roughness: 0.22,
    metalness: 0.2,
  });
  const corridorBackdropMat = mats.standard('lab_backdrop_corridor', {
    color: new Color('#0D2436'),
    roughness: 0.55,
    metalness: 0.12,
    side: BackSide,
  });
  const chartBackdropMat = mats.standard('lab_backdrop_charts', {
    color: new Color('#FFFFFF'),
    map: chartTex,
    emissive: new Color('#FFFFFF'),
    emissiveMap: chartTex,
    emissiveIntensity: 1.05,
    roughness: 0.32,
    metalness: 0.08,
    side: DoubleSide,
  });

  // --- 1. 無縫耐酸鹼環氧地坪 + 冰藍安全刻度邊界 ---
  const arena = createArenaFloorAndBoundary({
    outerRadius: 21.0,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.0,
    boundaryRepeats: 16,
    tracker,
  });
  root.add(arena.group);

  const placeInstance = (
    mesh: InstancedMesh,
    index: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
  ): void => {
    _tmpP.set(x, y, z);
    _tmpE.set(0, yaw, 0);
    _tmpQ.setFromEuler(_tmpE);
    _tmpS.set(1, 1, 1);
    _tmpM.compose(_tmpP, _tmpQ, _tmpS);
    mesh.setMatrixAt(index, _tmpM);
  };

  // --- 2. 低矮不鏽鋼實驗長桌、離心機與低溫液氮儲罐（12.8 ≤ r < 20，所有頂點 y ≤ 1.2m） ---
  const benchGeo = mergeAndDispose(
    [
      // 實驗長桌（高 0.86m）
      transformGeo(createScaledBox(2.5, 0.08, 0.86, 1.0), 0, 0.84, 0),
      transformGeo(createScaledBox(0.08, 0.82, 0.78, 0.6), -1.16, 0.41, 0),
      transformGeo(createScaledBox(0.08, 0.82, 0.78, 0.6), 1.16, 0.41, 0),
      transformGeo(createScaledBox(2.24, 0.06, 0.7, 1.0), 0, 0.24, 0),
      // 桌上型離心機（頂面 y = 1.16m ≤ 1.2m）
      transformGeo(createScaledBox(0.46, 0.28, 0.42, 0.5), -0.62, 1.02, 0),
      transformGeo(createScaledCylinder(0.16, 0.18, 0.22, 12, 0.4), 0.55, 0.99, 0),
    ],
    tracker,
  );
  const labBenches = new InstancedMesh(benchGeo, steelMat, 8);
  labBenches.name = 'lab_stainless_benches';
  labBenches.receiveShadow = true;
  labBenches.frustumCulled = false;
  setStageRole(labBenches, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) - 0.14, 13.8);
    placeInstance(labBenches, i, pose.x, 0, pose.z, pose.yaw);
  }
  labBenches.instanceMatrix.needsUpdate = true;
  root.add(labBenches);

  // 低溫液氮儲罐（8 座，高 1.12m ≤ 1.2m，兼作冷霧發射源）
  const dewarGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.32, 0.34, 0.86, 14, 0.8), 0, 0.43, 0),
      transformGeo(createScaledCylinder(0.18, 0.32, 0.14, 14, 0.5), 0, 0.93, 0),
      transformGeo(createScaledCylinder(0.12, 0.12, 0.1, 10, 0.4), 0, 1.05, 0),
    ],
    tracker,
  );
  const cryoTanks = new InstancedMesh(dewarGeo, cryoMat, 8);
  cryoTanks.name = 'lab_cryo_tanks';
  cryoTanks.receiveShadow = true;
  cryoTanks.frustumCulled = false;
  setStageRole(cryoTanks, 'prop');

  const mistOrigins: ParticleOrigin[] = [];
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) + 0.22, 14.55);
    placeInstance(cryoTanks, i, pose.x, 0, pose.z, pose.yaw);
    mistOrigins.push({ x: pose.x - pose.cos * 0.6, y: 0.08, z: pose.z - pose.sin * 0.6, spread: 1.6, height: 0.18 });
  }
  for (let i = 0; i < 4; i++) {
    const pose = ringPose((i / 4) * Math.PI * 2 + 0.35, 11.8);
    mistOrigins.push({ x: pose.x, y: 0.06, z: pose.z, spread: 2.8, height: 0.12 });
  }
  cryoTanks.instanceMatrix.needsUpdate = true;
  root.add(cryoTanks);

  // --- 3. 8 扇區 cameraOccluder（潔淨室鋁柱、高透反光玻璃通風櫥、發光試劑反應柱、光譜螢幕、庫板） ---
  const occluders = new OccluderSectorBuilder('chemistry_lab');
  const reagentMats: MeshStandardMaterial[] = [];
  const screenMats: MeshStandardMaterial[] = [];

  for (let s = 0; s < OCCLUDER_SECTOR_COUNT; s++) {
    const theta = sectorCenterAngle(s);
    const colPose = ringPose(theta - 0.18, 17.1);
    // 鋁合金潔淨室立柱（高 10.2m）
    occluders.addGeometry(
      s,
      'steel',
      transformGeo(createScaledBox(0.56, 10.2, 0.56, 1.4), colPose.x, 5.1, colPose.z, 0, colPose.yaw, 0),
      { role: 'structure', castShadow: true },
    );

    // 高通風櫥不鏽鋼外框（r = 16.5m，y = 0..3.6m）
    const hoodPose = ringPose(theta, 16.55);
    occluders.addGeometry(
      s,
      'steel',
      transformGeo(createScaledBox(2.5, 0.9, 1.05, 1.0), hoodPose.x, 0.45, hoodPose.z, 0, hoodPose.yaw, 0),
      { role: 'structure', castShadow: true },
    );
    occluders.addGeometry(
      s,
      'steel',
      transformGeo(createScaledBox(2.5, 0.72, 1.05, 1.0), hoodPose.x, 3.15, hoodPose.z, 0, hoodPose.yaw, 0),
      { role: 'structure' },
    );
    for (const ox of [-1.18, 1.18]) {
      occluders.addGeometry(
        s,
        'steel',
        transformGeo(
          createScaledBox(0.14, 1.9, 1.0, 0.8),
          hoodPose.x + hoodPose.tx * ox,
          1.85,
          hoodPose.z + hoodPose.tz * ox,
          0,
          hoodPose.yaw,
          0,
        ),
        { role: 'structure' },
      );
    }

    // 通風櫥玻璃窗面（深色高光不透明，無 transmission）
    occluders.addGeometry(
      s,
      'glass',
      transformGeo(
        createScaledBox(2.22, 1.82, 0.06, 1.0),
        hoodPose.x - hoodPose.cos * 0.44,
        1.85,
        hoodPose.z - hoodPose.sin * 0.44,
        0,
        hoodPose.yaw,
        0,
      ),
      { role: 'structure' },
    );

    // 潔淨室消光白 HPL 庫板段（r = 18.7m，y = 0..8.8m）
    const wallPose = ringPose(theta + 0.08, 18.75);
    occluders.addGeometry(
      s,
      'hpl',
      transformGeo(createScaledBox(3.4, 8.8, 0.34, 2.0), wallPose.x, 4.4, wallPose.z, 0, wallPose.yaw, 0),
      { role: 'structure' },
    );

    if (s % 2 === 0) {
      // 發光樣本試劑反應柱（雙管青綠／冰藍發光柱，r = 15.75m，y = 1.05..2.95m）
      const rackPose = ringPose(theta + 0.16, 15.75);
      for (const ox of [-0.26, 0.26]) {
        occluders.addGeometry(
          s,
          'reagent',
          transformGeo(
            createScaledCylinder(0.13, 0.13, 1.85, 12, 0.6),
            rackPose.x + rackPose.tx * ox,
            1.98,
            rackPose.z + rackPose.tz * ox,
          ),
          { role: 'prop' },
        );
      }
      occluders.addGeometry(
        s,
        'steel',
        transformGeo(createScaledBox(0.82, 0.14, 0.42, 0.5), rackPose.x, 0.98, rackPose.z, 0, rackPose.yaw, 0),
        { role: 'prop' },
      );
      occluders.addGeometry(
        s,
        'steel',
        transformGeo(createScaledBox(0.82, 0.14, 0.42, 0.5), rackPose.x, 2.98, rackPose.z, 0, rackPose.yaw, 0),
        { role: 'prop' },
      );
    } else {
      // 數位光譜儀螢幕（r = 16.0m，y = 1.6..2.7m）
      const scrPose = ringPose(theta + 0.16, 16.0);
      occluders.addGeometry(
        s,
        'screen',
        transformGeo(createScaledBox(1.55, 0.88, 0.08, 0.8), scrPose.x, 2.15, scrPose.z, 0, scrPose.yaw, 0),
        { role: 'prop' },
      );
    }
  }

  occluders.build(
    root,
    (matKey, sector) => {
      if (matKey === 'glass') {
        return mats.sectorOpaque({
          color: new Color('#0E2532'),
          metalness: 0.88,
          roughness: 0.06,
          envMapIntensity: 1.65,
        });
      }
      if (matKey === 'hpl') {
        return mats.sectorOpaque({
          color: new Color('#EBF4F8'),
          map: hplColor,
          normalMap: hplNormal,
          normalScale: normalScaleVec(0.35),
          roughnessMap: hplRough,
          roughness: 0.45,
          metalness: 0.04,
        });
      }
      if (matKey === 'reagent') {
        const isEmerald = sector % 4 === 0;
        const mat = mats.sectorOpaque({
          color: new Color(isEmerald ? '#1D9C72' : '#0E8BB8'),
          emissive: new Color(isEmerald ? '#2EE6A6' : '#00D2FF'),
          emissiveIntensity: 2.3,
          roughness: 0.15,
          metalness: 0.1,
        });
        reagentMats.push(mat);
        return mat;
      }
      if (matKey === 'screen') {
        const mat = mats.sectorOpaque({
          color: new Color('#FFFFFF'),
          map: spectrumTex,
          emissive: new Color('#FFFFFF'),
          emissiveMap: spectrumTex,
          emissiveIntensity: 1.45,
          roughness: 0.25,
          metalness: 0.08,
          side: DoubleSide,
        });
        screenMats.push(mat);
        return mat;
      }
      return mats.sectorOpaque({
        color: new Color('#DCE5EA'),
        map: steelColor,
        normalMap: steelNormal,
        normalScale: normalScaleVec(0.32),
        roughnessMap: steelRough,
        metalnessMap: steelMetal,
        roughness: 0.22,
        metalness: 0.96,
      });
    },
    tracker,
  );

  // --- 4. 外圍無塵室庫板主牆（r = 21.2m，32 邊，弦中點 21.1m ≥ 20m） ---
  const outerWallGeo = tracker.track(createScaledCylinder(21.2, 21.2, 11.2, 32, 2.4, true));
  outerWallGeo.translate(0, 5.6, 0);
  const outerWall = new Mesh(outerWallGeo, hplWallMat);
  outerWall.name = 'lab_cleanroom_perimeter_wall';
  outerWall.receiveShadow = true;
  setStageRole(outerWall, 'structure');
  root.add(outerWall);

  // --- 5. 天花板 HEPA 無塵濾網燈盤、安全氣體管線架與感測掃描燈條（所有頂點 y ≥ 9.2m） ---
  const ceilingParts: BufferGeometry[] = [
    transformGeo(new CylinderGeometry(21.1, 21.1, 0.24, 36), 0, 11.05, 0),
    transformGeo(createScaledBox(36, 0.22, 0.4, 2.0), 0, 10.65, 5.0),
    transformGeo(createScaledBox(36, 0.22, 0.4, 2.0), 0, 10.65, -5.0),
    transformGeo(createScaledBox(0.4, 0.22, 36, 2.0), 5.0, 10.65, 0),
    transformGeo(createScaledBox(0.4, 0.22, 36, 2.0), -5.0, 10.65, 0),
  ];
  const hepaCeiling = new Mesh(mergeAndDispose(ceilingParts, tracker), hepaCeilingMat);
  hepaCeiling.name = 'lab_hepa_ceiling';
  setStageRole(hepaCeiling, 'overhead');
  root.add(hepaCeiling);

  // HEPA 無塵室高色溫 LED 燈盤（y = 10.35m）
  const lampParts: BufferGeometry[] = [];
  for (let ix = -1; ix <= 1; ix++) {
    for (let iz = -1; iz <= 1; iz++) {
      lampParts.push(transformGeo(createScaledBox(2.8, 0.08, 2.8, 1.4), ix * 5.2, 10.42, iz * 5.2));
    }
  }
  const hepaLamps = new Mesh(mergeAndDispose(lampParts, tracker), hepaLampMat);
  hepaLamps.name = 'lab_hepa_lamps';
  setStageRole(hepaLamps, 'overhead');
  root.add(hepaLamps);

  // 亮黃實驗安全氣體管線架（y = 9.75..10.1m）
  const pipeParts: BufferGeometry[] = [
    transformGeo(createScaledCylinder(0.09, 0.09, 30, 8, 1.5), 0, 9.85, 3.1, 0, 0, Math.PI / 2),
    transformGeo(createScaledCylinder(0.09, 0.09, 30, 8, 1.5), 0, 9.85, -3.1, 0, 0, Math.PI / 2),
    transformGeo(createScaledCylinder(0.08, 0.08, 30, 8, 1.5), 3.1, 10.05, 0, Math.PI / 2, 0, 0),
    transformGeo(createScaledCylinder(0.08, 0.08, 30, 8, 1.5), -3.1, 10.05, 0, Math.PI / 2, 0, 0),
  ];
  const safetyPipes = new Mesh(mergeAndDispose(pipeParts, tracker), safetyPipeMat);
  safetyPipes.name = 'lab_overhead_safety_pipes';
  setStageRole(safetyPipes, 'overhead');
  root.add(safetyPipes);

  // 懸吊氣密狀態感測臂（4 組，支點 y = 10.75m，最低點 ≥ 9.83m ≥ 9.0m）
  const sensorGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.03, 0.03, 0.62, 6, 0.3), 0, -0.31, 0),
      transformGeo(createScaledBox(0.46, 0.16, 0.18, 0.4), 0, -0.74, 0),
    ],
    tracker,
  );
  const sensorBooms = new InstancedMesh(sensorGeo, steelMat, 4);
  sensorBooms.name = 'lab_overhead_sensor_booms';
  sensorBooms.frustumCulled = false;
  setStageRole(sensorBooms, 'overhead');
  const sensorPivots = [];
  for (let i = 0; i < 4; i++) {
    const pose = ringPose(i * (Math.PI / 2) + Math.PI / 4, 6.2);
    sensorPivots.push({ x: pose.x, y: SENSOR_PIVOT_Y, z: pose.z, yaw: pose.yaw });
  }
  const sensorSwing = PendulumSwing.forInstances(sensorBooms, sensorPivots, {
    idleAmplitude: 0.01,
    maxAmplitude: 0.22,
    frequency: 0.6,
    damping: 0.95,
    seed: 979,
  });
  root.add(sensorBooms);

  // 循環掃描氣密門狀態燈條（固定於 y = 9.55m 軌道巡航，絕不低於 9m）
  const scanPuckGeo = tracker.track(createScaledBox(1.8, 0.12, 0.14, 0.8));
  const scanPuck = new Mesh(scanPuckGeo, scanBarMat);
  scanPuck.name = 'lab_airlock_scan_puck';
  scanPuck.position.set(7.4, 9.55, 0);
  setStageRole(scanPuck, 'overhead');
  root.add(scanPuck);

  // --- 6. 遠景深藍儀器監控走廊與分子結構牆面（backdrop，3D 距離 ≥ 26.8m ≥ 25m） ---
  const corridorGeo = tracker.track(new CylinderGeometry(28.0, 28.0, 12.0, 32, 1, true));
  corridorGeo.translate(0, 6.0, 0);
  const corridorBackdrop = new Mesh(corridorGeo, corridorBackdropMat);
  corridorBackdrop.name = 'lab_backdrop_corridor';
  setStageRole(corridorBackdrop, 'backdrop');
  root.add(corridorBackdrop);

  const chartGeo = tracker.track(new PlaneGeometry(3.4, 1.8));
  const chartPanels = new InstancedMesh(chartGeo, chartBackdropMat, 6);
  chartPanels.name = 'lab_backdrop_molecular_charts';
  chartPanels.frustumCulled = false;
  setStageRole(chartPanels, 'backdrop');
  for (let i = 0; i < 6; i++) {
    const pose = ringPose((i / 6) * Math.PI * 2, 27.1);
    placeInstance(chartPanels, i, pose.x, 5.2, pose.z, pose.yaw);
  }
  chartPanels.instanceMatrix.needsUpdate = true;
  root.add(chartPanels);

  // --- 7. 光影（1 無塵室冷白頂燈陰影主光 + 試劑青綠核心光 + 通風櫥冷藍次要光 = 3 動態光源；low = 2） ---
  const hemi = new HemisphereLight('#EBF4F8', '#83A8BC', 0.56);
  hemi.name = 'lab_hemisphere';
  root.add(hemi);

  const key = new SpotLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 1080, 42, Math.PI / 2.2, 0.4, 1.45);
  key.name = 'lab_key_cleanroom_spot';
  key.position.set(0, 12.8, 0);
  key.target.position.set(0, 0, 0);
  configureSpotShadow(key, opts.quality, 2, 30);
  root.add(key, key.target);

  const reagentGain = coreAccentGainForQuality(opts.quality);
  const reagentPose = ringPose(sectorCenterAngle(0) + 0.16, 14.5);
  const reagentLight = new PointLight('#2EE6A6', 86 * reagentGain, 20, 2);
  reagentLight.name = 'lab_reagent_glow_light';
  reagentLight.position.set(reagentPose.x, 2.1, reagentPose.z);
  root.add(reagentLight);

  const secondary = buildsSecondaryLights(opts.quality);
  let fumeHoodLight: PointLight | null = null;
  if (secondary) {
    const hoodLightPose = ringPose(sectorCenterAngle(3), 14.5);
    fumeHoodLight = new PointLight('#00C2FF', 78, 20, 2);
    fumeHoodLight.name = 'lab_fumehood_blue_light';
    fumeHoodLight.position.set(hoodLightPose.x, 2.4, hoodLightPose.z);
    root.add(fumeHoodLight);
  }

  // --- 8. 液氮貼地低空白色冷霧（high = 700） ---
  const cryoMist = new StageParticleEmitter({
    name: 'lab_liquid_nitrogen_mist',
    behavior: 'mist',
    baseCount: 700,
    quality: opts.quality,
    size: 1.35,
    opacity: 0.28,
    texture: particleTex,
    origins: mistOrigins,
    seed: 9801,
    tracker,
    tint: [0.88, 0.97, 1.0],
  });
  root.add(cryoMist.points);

  // --- 9. PMREM 環境場景（高亮度冷調無塵室 + 青綠／冰藍科研面板反射） ---
  const envScene = createEnvScene({
    roomColor: '#C8E0EA',
    roomIntensity: 0.72,
    floorColor: '#DCEBF0',
    floorIntensity: 0.65,
    ceilingColor: '#E4F4FA',
    ceilingIntensity: 0.88,
    panels: [
      { position: [0, 6.6, 0], rotation: [Math.PI / 2, 0, 0], size: [12, 12], color: kelvinToColor(6500), intensity: 3.1 },
      { position: [8.8, 1.8, 2.0], rotation: [0, -Math.PI / 2, 0], size: [4.5, 2.2], color: '#2EE6A6', intensity: 2.6 },
      { position: [-8.8, 2.2, -2.0], rotation: [0, Math.PI / 2, 0], size: [4.5, 2.2], color: '#00D2FF', intensity: 2.6 },
    ],
  });

  // --- 10. 執行動態與戰鬥事件反應（零每幀配置） ---
  let elapsed = 0;
  let koSurge = 0;
  let reagentAlert = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 0.55);
    reagentAlert = Math.max(0, reagentAlert - dt * 1.8);

    // 氣密門掃描狀態燈條環繞軌道巡航（y 恆定 9.55m ≥ 9m）
    const scanAngle = elapsed * (0.9 + koSurge * 2.2);
    scanPuck.position.set(Math.cos(scanAngle) * 7.4, 9.55, Math.sin(scanAngle) * 7.4);
    scanPuck.rotation.y = Math.atan2(-Math.cos(scanAngle), -Math.sin(scanAngle));

    const pulseA = 0.85 + Math.sin(elapsed * 2.6) * 0.15;
    const koOsc = koSurge > 0.01 ? 0.5 + 0.5 * Math.sin(elapsed * 20) : 0;

    reagentLight.intensity = 86 * reagentGain * (pulseA + koSurge * (0.5 + koOsc * 1.1) + reagentAlert * 0.45);
    if (fumeHoodLight) {
      fumeHoodLight.intensity = 78 * (0.9 + Math.cos(elapsed * 2.1) * 0.1 + koSurge * (0.4 + (1 - koOsc) * 0.9));
    }

    scanBarMat.emissiveIntensity = 2.0 + Math.sin(elapsed * 5.2) * 0.4 + koSurge * 2.2;
    const reagentGlow = 2.1 + Math.sin(elapsed * 3.1) * 0.35 + koSurge * 1.8 + reagentAlert * 0.7;
    for (let i = 0; i < reagentMats.length; i++) {
      reagentMats[i]!.emissiveIntensity = reagentGlow;
    }
    const screenGlow = 1.35 + Math.sin(elapsed * 4.4) * 0.12 + koSurge * 0.7;
    for (let i = 0; i < screenMats.length; i++) {
      screenMats[i]!.emissiveIntensity = screenGlow;
    }

    sensorSwing.update(dt);
    cryoMist.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const s = e.feedback.strength === 'ultimate' ? 1.0 : e.feedback.strength === 'heavy' ? 0.65 : 0.3;
      sensorSwing.impulse(s);
      cryoMist.triggerBurst(s * 0.9);
      reagentAlert = Math.min(1, reagentAlert + s * 0.45);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      sensorSwing.impulse(0.85);
      cryoMist.triggerBurst(1.2);
      reagentAlert = 0.85;
    } else if (e.type === 'ko') {
      koSurge = 2.0;
      reagentAlert = 1.0;
      sensorSwing.impulse(1.0);
      cryoMist.triggerBurst(1.9);
    }
  };

  return {
    root,
    envScene,
    background: new Color('#C5DFE8'),
    fog: new FogExp2(spec.fog.color, spec.fog.density),
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
