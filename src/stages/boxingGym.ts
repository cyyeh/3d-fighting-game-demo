import {
  BackSide,
  BoxGeometry,
  CircleGeometry,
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
  Quaternion,
  SpotLight,
  Vector3,
  type BufferGeometry,
  type DataTexture,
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
  createDigitDisplayTexture,
  createSignPanelTexture,
} from './common/proceduralTextures';
import { createRng } from './common/rng';
import { ResourceTracker } from './common/resources';
import {
  PendulumSwing,
  pendulumWorstLowestY,
  pendulumWorstReach,
} from './common/sway';
import {
  createPuddleRoughnessTexture,
  createSoftParticleTexture,
  finalizeDataTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

/** 3 分鐘回合倒數表（180..0 秒），模組載入期預先生成，確保 update(dt) 零配置。 */
const BOXING_CLOCK_LABELS: readonly string[] = Array.from({ length: 181 }, (_, i) => {
  const left = 180 - i;
  const mins = Math.floor(left / 60);
  const secs = left % 60;
  return mins.toString() + ':' + (secs < 10 ? '0' : '') + secs.toString();
});

const MIC_PIVOT_Y = 11.4;
const MIC_HANG = 1.15;
const MIC_HALF_W = 0.14;

const BAG_PIVOT_R = 16.6;
const BAG_PIVOT_Y = 4.95;
const BAG_HANG = 2.65;
const BAG_HALF_W = 0.28;
const BAG_MAX_AMP = 0.3;

const _tmpM = new Matrix4();
const _tmpP = new Vector3();
const _tmpQ = new Quaternion();
const _tmpE = new Euler();
const _tmpS = new Vector3(1, 1, 1);

/** 中央低對比職業拳擊擂台賽徽貼圖（256×256，STG-PROC）。 */
function createCenterEmblemTexture(tracker: ResourceTracker): DataTexture {
  const size = 256;
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);
      const idx = (y * size + x) * 4;

      if (r > 0.98) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }

      const outerRing = r > 0.84 && r < 0.95;
      const midRing = r > 0.62 && r < 0.68;
      const innerCore = r < 0.34;
      const crossBand = Math.abs(dy) < 0.085 && r < 0.84;
      const diagWing = Math.abs(Math.abs(dx) - Math.abs(dy)) < 0.05 && r > 0.34 && r < 0.78;
      const radialTick = Math.abs(Math.sin(angle * 8)) < 0.08 && r > 0.68 && r < 0.84;

      let cr = 228;
      let cg = 222;
      let cb = 212;
      let alpha = 22;

      if (outerRing) {
        const isRedSide = dx >= 0;
        cr = isRedSide ? 168 : 28;
        cg = isRedSide ? 32 : 66;
        cb = isRedSide ? 48 : 142;
        alpha = 220;
      } else if (midRing || radialTick) {
        cr = 166;
        cg = 132;
        cb = 56;
        alpha = 205;
      } else if (innerCore) {
        const diamond = Math.abs(dx) + Math.abs(dy) < 0.24;
        cr = diamond ? 174 : 32;
        cg = diamond ? 140 : 40;
        cb = diamond ? 58 : 58;
        alpha = diamond ? 220 : 185;
      } else if (crossBand) {
        cr = 34;
        cg = 42;
        cb = 58;
        alpha = 175;
      } else if (diagWing) {
        cr = 128;
        cg = 118;
        cb = 104;
        alpha = 155;
      }

      const edgeFade = r > 0.92 ? Math.max(0, (0.98 - r) / 0.06) : 1;
      data[idx] = cr;
      data[idx + 1] = cg;
      data[idx + 2] = cb;
      data[idx + 3] = Math.round(alpha * edgeFade);
    }
  }

  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'clamp');
}

export function buildBoxingGymStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.boxing_gym;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(8101);
  const root = new Group();
  root.name = 'stage:boxing_gym';

  const micClear = pendulumWorstLowestY(MIC_PIVOT_Y, MIC_HANG, MIC_HALF_W);
  if (micClear < 9.15) {
    throw new Error(`boxing mic clearance ${micClear.toFixed(3)}`);
  }
  const bagMinR = BAG_PIVOT_R - pendulumWorstReach(BAG_HANG, BAG_HALF_W, BAG_MAX_AMP);
  if (bagMinR < 13.0) {
    throw new Error(`boxing heavy bag clearance r=${bagMinR.toFixed(3)}`);
  }

  // --- 複用既有 CC0 1K PBR 貼圖 ---
  const hplColor = loadStageTexture(opts.textures, tracker, 'operating_room/hpl_wall/color.jpg', 'srgb');
  const hplNormal = loadStageNormal(opts.textures, tracker, 'operating_room/hpl_wall/normal.jpg', opts.quality);
  const hplRough = loadStageTexture(opts.textures, tracker, 'operating_room/hpl_wall/roughness.jpg', 'linear');

  const steelColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const steelNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const steelRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const steelMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  const concreteColor = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/color.jpg', 'srgb');
  const concreteNormal = loadStageNormal(opts.textures, tracker, 'shared/concrete_industrial/normal.jpg', opts.quality);
  const concreteRough = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/roughness.jpg', 'linear');

  // --- 程序化 DataTexture（STG-PROC，皆 ≤ 512） ---
  const boundaryTex = createBoundaryBandTexture(tracker, {
    pattern: 'dualLine',
    base: '#C4BCB0',
    primary: '#C41E3A',
    secondary: '#1E4FA3',
    wear: 0.14,
    seed: 811,
  });
  const sweatRoughTex = createPuddleRoughnessTexture(tracker, 813, {
    dryRoughness: 0.92,
    wetRoughness: 0.16,
    threshold: 0.46,
  });
  const emblemTex = createCenterEmblemTexture(tracker);
  const bannerTex = createSignPanelTexture(tracker, {
    layout: 'glyphRows',
    width: 256,
    height: 96,
    background: '#141926',
    ink: ['#D4AF37', '#F2EFE8', '#C41E3A'],
    border: '#D4AF37',
    rows: 2,
    seed: 817,
  });
  const clockDisplay = createDigitDisplayTexture(tracker, {
    maxChars: 4,
    text: '3:00',
    width: 256,
    height: 96,
    background: '#0B0E14',
    lit: '#FF3B30',
    ghost: 0.12,
  });
  const particleTex = createSoftParticleTexture(tracker);

  // --- 共用材質 ---
  const floorMat = mats.standard('boxing_canvas_floor', {
    color: new Color('#CBC2B4'),
    map: hplColor,
    normalMap: hplNormal,
    normalScale: normalScaleVec(1.2),
    roughnessMap: hplRough,
    roughness: 0.9,
    metalness: 0.02,
    envMapIntensity: 0.5,
  });
  const boundaryMat = mats.standard('boxing_boundary', {
    map: boundaryTex,
    roughness: 0.82,
    metalness: 0.04,
    envMapIntensity: 0.5,
  });
  const emblemMat = mats.standard('boxing_center_emblem', {
    map: emblemTex,
    roughness: 0.88,
    metalness: 0.04,
    envMapIntensity: 0.5,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });
  const sweatMat = mats.standard('boxing_canvas_sweat', {
    color: new Color('#9A8B76'),
    map: particleTex,
    normalMap: hplNormal,
    normalScale: normalScaleVec(0.22),
    roughnessMap: sweatRoughTex,
    roughness: 1,
    metalness: 0.08,
    envMapIntensity: 1.25,
    transparent: true,
    opacity: 0.52,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const blackSteelMat = mats.standard('boxing_black_steel', {
    color: new Color('#262B34'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.4),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.35,
    metalness: 0.9,
  });
  const brassBellMat = mats.standard('boxing_brass_bell', {
    color: new Color('#D4AF37'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.25),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.24,
    metalness: 0.96,
  });
  const tableMat = mats.standard('boxing_judges_table', {
    color: new Color('#1B2230'),
    map: hplColor,
    roughnessMap: hplRough,
    roughness: 0.65,
    metalness: 0.08,
  });
  const stoolMat = mats.standard('boxing_corner_stool', {
    color: new Color('#8C242C'),
    roughness: 0.48,
    metalness: 0.2,
  });
  const concourseWallMat = mats.standard('boxing_concourse_wall', {
    color: new Color('#1C212D'),
    map: concreteColor,
    normalMap: concreteNormal,
    normalScale: normalScaleVec(0.75),
    roughnessMap: concreteRough,
    roughness: 0.9,
    metalness: 0.04,
    side: BackSide,
  });
  const floodPanelMat = mats.standard('boxing_flood_panels', {
    color: new Color('#F6FAFF'),
    emissive: kelvinToColor(5600),
    emissiveIntensity: 2.6,
    roughness: 0.2,
    metalness: 0.05,
  });
  const clockMat = mats.standard('boxing_clock_face', {
    color: new Color('#FFFFFF'),
    map: clockDisplay.texture,
    emissive: new Color('#FF453A'),
    emissiveMap: clockDisplay.texture,
    emissiveIntensity: 1.9,
    roughness: 0.3,
    metalness: 0.08,
  });
  const koStripMat = mats.standard('boxing_jumbotron_strip', {
    color: new Color('#242B38'),
    emissive: new Color('#D4AF37'),
    emissiveIntensity: 1.1,
    roughness: 0.32,
    metalness: 0.2,
  });
  const bleacherMat = mats.standard('boxing_bleachers', {
    color: new Color('#151923'),
    map: concreteColor,
    roughnessMap: concreteRough,
    roughness: 0.92,
    metalness: 0.04,
    side: DoubleSide,
  });
  const backdropFlagMat = mats.standard('boxing_championship_flags', {
    color: new Color('#FFFFFF'),
    map: bannerTex,
    emissive: new Color('#FFFFFF'),
    emissiveMap: bannerTex,
    emissiveIntensity: 0.42,
    roughness: 0.72,
    metalness: 0.05,
    side: DoubleSide,
  });

  // --- 1. 擂台帆布地板 + 紅藍雙色邊界 + 中央賽徽 + 汗漬磨痕 ---
  const arena = createArenaFloorAndBoundary({
    outerRadius: 21.0,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.0,
    boundaryRepeats: 16,
    tracker,
  });
  root.add(arena.group);

  const emblemGeo = tracker.track(new CircleGeometry(3.8, 48));
  emblemGeo.rotateX(-Math.PI / 2);
  const emblemMesh = new Mesh(emblemGeo, emblemMat);
  emblemMesh.name = 'boxing_floor_emblem';
  emblemMesh.position.y = 0.0008;
  emblemMesh.receiveShadow = true;
  setStageRole(emblemMesh, 'floor');
  root.add(emblemMesh);

  const sweatGeo = tracker.track(new CircleGeometry(1, 16));
  sweatGeo.rotateX(-Math.PI / 2);
  const sweatPatches = new InstancedMesh(sweatGeo, sweatMat, 8);
  sweatPatches.name = 'boxing_floor_sweat_patches';
  sweatPatches.frustumCulled = false;
  setStageRole(sweatPatches, 'floor');
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + rng.range(-0.22, 0.22);
    const r = rng.range(1.6, 9.2);
    _tmpP.set(Math.cos(a) * r, 0.0005, Math.sin(a) * r);
    _tmpE.set(0, rng.range(0, Math.PI * 2), 0);
    _tmpQ.setFromEuler(_tmpE);
    _tmpS.set(rng.range(0.8, 1.8), 1, rng.range(0.7, 1.6));
    _tmpM.compose(_tmpP, _tmpQ, _tmpS);
    sweatPatches.setMatrixAt(i, _tmpM);
  }
  sweatPatches.instanceMatrix.needsUpdate = true;
  root.add(sweatPatches);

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

  // --- 2. 低矮外環道具（12.8 ≤ r < 20，所有頂點 y ≤ 1.2m） ---
  // 裁判席與計時台（4 座，高 0.84m）
  const tableGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(2.8, 0.78, 0.72, 1.0), 0, 0.39, 0),
      transformGeo(createScaledBox(2.9, 0.06, 0.8, 1.0), 0, 0.81, 0),
    ],
    tracker,
  );
  const judgeTables = new InstancedMesh(tableGeo, tableMat, 4);
  judgeTables.name = 'boxing_judges_tables';
  judgeTables.receiveShadow = true;
  judgeTables.frustumCulled = false;
  setStageRole(judgeTables, 'prop');
  for (let i = 0; i < 4; i++) {
    const pose = ringPose(i * (Math.PI / 2) + Math.PI / 4, 15.6);
    placeInstance(judgeTables, i, pose.x, 0, pose.z, pose.yaw);
  }
  judgeTables.instanceMatrix.needsUpdate = true;
  root.add(judgeTables);

  // 黃銅擂台敲鐘（置於主計時台面上，頂面 y = 1.08m ≤ 1.2m）
  const bellPose = ringPose(Math.PI / 4, 15.45);
  const bellGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(0.32, 0.06, 0.32, 0.4), 0, 0.87, 0),
      transformGeo(createScaledCylinder(0.14, 0.18, 0.14, 14, 0.4), 0, 0.97, 0),
      transformGeo(createScaledCylinder(0.03, 0.03, 0.08, 8, 0.2), 0, 1.04, 0),
    ],
    tracker,
  );
  const ringBell = new Mesh(bellGeo, brassBellMat);
  ringBell.name = 'boxing_ring_bell';
  ringBell.position.set(bellPose.x, 0, bellPose.z);
  ringBell.rotation.y = bellPose.yaw;
  setStageRole(ringBell, 'prop');
  root.add(ringBell);

  // 選手角區圓凳與休息長凳（8 座，高 0.56m ≤ 1.2m）
  const stoolGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.22, 0.22, 0.07, 12, 0.4), 0, 0.52, 0),
      transformGeo(createScaledCylinder(0.035, 0.04, 0.5, 8, 0.4), -0.13, 0.25, -0.11),
      transformGeo(createScaledCylinder(0.035, 0.04, 0.5, 8, 0.4), 0.13, 0.25, -0.11),
      transformGeo(createScaledCylinder(0.035, 0.04, 0.5, 8, 0.4), 0, 0.25, 0.14),
      transformGeo(createScaledBox(1.5, 0.08, 0.4, 0.8), 1.1, 0.44, 0.25),
      transformGeo(createScaledBox(0.08, 0.42, 0.36, 0.4), 0.45, 0.21, 0.25),
      transformGeo(createScaledBox(0.08, 0.42, 0.36, 0.4), 1.75, 0.21, 0.25),
    ],
    tracker,
  );
  const stools = new InstancedMesh(stoolGeo, stoolMat, 8);
  stools.name = 'boxing_corner_stools';
  stools.frustumCulled = false;
  setStageRole(stools, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) - 0.16, 13.45);
    placeInstance(stools, i, pose.x, 0, pose.z, pose.yaw);
  }
  stools.instanceMatrix.needsUpdate = true;
  root.add(stools);

  // --- 3. 8 扇區 cameraOccluder（紅藍白角柱、四層擂台圍繩、重沙包架、賽場橫幅、動態吊掛重沙包） ---
  const occluders = new OccluderSectorBuilder('boxing_gym');
  const postRadius = 15.1;
  const ropeChordLen = 2 * postRadius * Math.sin(Math.PI / 8) - 0.26;
  const ropeMidRadius = postRadius * Math.cos(Math.PI / 8); // ≈ 13.95m ≥ 12.8m

  const bagGeo = mergeAndDispose(
    [
      // 懸吊鋼鍊與吊環（支點原點往 -Y 建模）
      transformGeo(createScaledCylinder(0.022, 0.022, 1.08, 6, 0.4), 0, -0.54, 0),
      transformGeo(createScaledCylinder(0.09, 0.19, 0.16, 10, 0.5), 0, -1.14, 0),
      // 磨舊皮革重沙包主體（-1.22 .. -2.62m）
      transformGeo(createScaledCylinder(0.24, 0.24, 1.4, 14, 0.8), 0, -1.92, 0),
    ],
    tracker,
  );

  const bagPivots: Mesh[] = [];
  const bannerMats: MeshStandardMaterial[] = [];

  for (let s = 0; s < OCCLUDER_SECTOR_COUNT; s++) {
    const centerAngle = sectorCenterAngle(s);
    const centerPose = ringPose(centerAngle, ropeMidRadius);

    // 扇區邊緣鋼製角柱（位在 centerAngle - π/8 + 0.03 確保所有點屬於該扇區，r = 15.1m，高 2.55m）
    const postPose = ringPose(centerAngle - Math.PI / 8 + 0.03, postRadius);
    occluders.addGeometry(
      s,
      'steel',
      transformGeo(createScaledCylinder(0.11, 0.12, 2.55, 10, 0.8), postPose.x, 1.275, postPose.z),
      { role: 'structure', castShadow: true },
    );
    // 乙烯基角柱護墊（紅／藍／象牙白）
    occluders.addGeometry(
      s,
      'pad',
      transformGeo(
        createScaledCylinder(0.16, 0.16, 1.9, 12, 0.8),
        postPose.x - postPose.cos * 0.18,
        1.22,
        postPose.z - postPose.sin * 0.18,
      ),
      { role: 'structure' },
    );

    // 四層彈性擂台圍繩（弦中點 r ≈ 13.95m ≥ 12.8m）與不鏽鋼扣環
    for (const ry of [0.58, 0.98, 1.38, 1.78]) {
      occluders.addGeometry(
        s,
        'pad',
        transformGeo(
          createScaledBox(ropeChordLen, 0.055, 0.055, 1.2),
          centerPose.x,
          ry,
          centerPose.z,
          0,
          centerPose.yaw,
          0,
        ),
        { role: 'structure' },
      );
      // 兩端金屬圍繩扣環
      for (const side of [-1, 1]) {
        const offset = side * (ropeChordLen * 0.47);
        occluders.addGeometry(
          s,
          'steel',
          transformGeo(
            createScaledBox(0.24, 0.08, 0.08, 0.4),
            centerPose.x + centerPose.tx * offset,
            ry,
            centerPose.z + centerPose.tz * offset,
            0,
            centerPose.yaw,
            0,
          ),
          { role: 'structure' },
        );
      }
    }

    // 外環重沙包龍門鋼架（r = 18.0m 立柱 + 懸臂伸至 r = 16.6m, y = 5.05m）
    const gantryPose = ringPose(centerAngle, 18.0);
    occluders.addGeometry(
      s,
      'steel',
      transformGeo(createScaledBox(0.22, 5.2, 0.22, 1.2), gantryPose.x, 2.6, gantryPose.z, 0, gantryPose.yaw, 0),
      { role: 'structure', castShadow: true },
    );
    const armMid = ringPose(centerAngle, 17.25);
    occluders.addGeometry(
      s,
      'steel',
      transformGeo(createScaledBox(0.18, 0.18, 1.7, 1.0), armMid.x, 5.08, armMid.z, 0, armMid.yaw, 0),
      { role: 'structure' },
    );
    // 速度球支撐橫桿
    const speedPose = ringPose(centerAngle + 0.18, 17.6);
    occluders.addGeometry(
      s,
      'steel',
      transformGeo(createScaledBox(0.14, 3.2, 0.14, 1.0), speedPose.x, 1.6, speedPose.z, 0, speedPose.yaw, 0),
      { role: 'prop' },
    );
    occluders.addGeometry(
      s,
      'steel',
      transformGeo(
        createScaledCylinder(0.36, 0.36, 0.06, 12, 0.6),
        speedPose.x - speedPose.cos * 0.32,
        2.6,
        speedPose.z - speedPose.sin * 0.32,
      ),
      { role: 'prop' },
    );

    // 賽場發光橫幅（r = 18.8m，y = 3.2..4.6m；BoxGeometry 保留完整 0..1 UV 避免夾邊拉伸）
    const bannerPose = ringPose(centerAngle, 18.85);
    occluders.addGeometry(
      s,
      'banner',
      transformGeo(new BoxGeometry(3.4, 1.2, 0.08), bannerPose.x, 3.9, bannerPose.z, 0, bannerPose.yaw, 0),
      { role: 'prop' },
    );

    // 動態擺盪皮革重沙包（掛於各扇區內，獨立不透明材質）
    const bagPose = ringPose(centerAngle, BAG_PIVOT_R);
    const bagMat = mats.sectorOpaque({
      color: new Color(s % 2 === 0 ? '#7E462B' : '#5E3422'),
      roughness: 0.56,
      metalness: 0.08,
    });
    const bagMesh = new Mesh(bagGeo, bagMat);
    bagMesh.name = `boxing_heavy_bag_${s}`;
    bagMesh.position.set(bagPose.x, BAG_PIVOT_Y, bagPose.z);
    bagMesh.rotation.y = bagPose.yaw;
    setStageRole(bagMesh, 'prop');
    occluders.addObject(s, bagMesh);
    bagPivots.push(bagMesh);
  }

  occluders.build(
    root,
    (matKey, sector) => {
      if (matKey === 'pad') {
        const isRed = sector === 0 || sector === 1;
        const isBlue = sector === 4 || sector === 5;
        const padHex = isRed ? '#C41E3A' : isBlue ? '#1E4FA3' : '#ECE8DF';
        return mats.sectorOpaque({
          color: new Color(padHex),
          roughness: 0.35,
          metalness: 0.06,
        });
      }
      if (matKey === 'banner') {
        const mat = mats.sectorOpaque({
          color: new Color('#FFFFFF'),
          map: bannerTex,
          emissive: new Color('#FFFFFF'),
          emissiveMap: bannerTex,
          emissiveIntensity: 0.85,
          roughness: 0.45,
          metalness: 0.08,
          side: DoubleSide,
        });
        bannerMats.push(mat);
        return mat;
      }
      return mats.sectorOpaque({
        color: new Color('#262C36'),
        map: steelColor,
        normalMap: steelNormal,
        normalScale: normalScaleVec(0.4),
        roughnessMap: steelRough,
        metalnessMap: steelMetal,
        roughness: 0.35,
        metalness: 0.9,
      });
    },
    tracker,
  );

  const bagSwing = PendulumSwing.forObjects(bagPivots, {
    idleAmplitude: 0.018,
    maxAmplitude: BAG_MAX_AMP,
    frequency: 0.52,
    damping: 0.72,
    seed: 825,
  });

  // --- 4. 體育館暗部圍牆（r = 21.2m，32 邊，弦中點 21.1m ≥ 20m） ---
  const concourseGeo = tracker.track(createScaledCylinder(21.2, 21.2, 12.6, 32, 3.0, true));
  concourseGeo.translate(0, 6.3, 0);
  const concourseWall = new Mesh(concourseGeo, concourseWallMat);
  concourseWall.name = 'boxing_concourse_wall';
  concourseWall.receiveShadow = true;
  setStageRole(concourseWall, 'structure');
  root.add(concourseWall);

  // --- 5. 正上方大型照明桁架、四面電子計時鐘與吊掛麥克風（所有頂點 y ≥ 9.2m） ---
  const trussParts: BufferGeometry[] = [];
  // 正方形主照明桁架（13m × 13m，y = 9.9..10.9m）
  for (const offset of [-6.5, 6.5]) {
    trussParts.push(transformGeo(createScaledBox(13.4, 0.24, 0.24, 1.5), 0, 9.95, offset));
    trussParts.push(transformGeo(createScaledBox(13.4, 0.24, 0.24, 1.5), 0, 10.85, offset));
    trussParts.push(transformGeo(createScaledBox(0.24, 0.24, 13.4, 1.5), offset, 9.95, 0));
    trussParts.push(transformGeo(createScaledBox(0.24, 0.24, 13.4, 1.5), offset, 10.85, 0));
  }
  // 桁架內十字樑與斜向懸吊桿
  trussParts.push(transformGeo(createScaledBox(13.0, 0.22, 0.28, 1.5), 0, 10.75, 0));
  trussParts.push(transformGeo(createScaledBox(0.28, 0.22, 13.0, 1.5), 0, 10.75, 0));
  for (const sx of [-6.5, 6.5]) {
    for (const sz of [-6.5, 6.5]) {
      trussParts.push(transformGeo(createScaledCylinder(0.06, 0.06, 2.2, 8, 1.0), sx, 11.9, sz));
    }
  }
  // 四面計時鐘箱體外殼（y = 10.1..11.2m）
  trussParts.push(transformGeo(createScaledBox(2.4, 1.05, 2.4, 1.2), 0, 10.65, 0));

  const trussMesh = new Mesh(mergeAndDispose(trussParts, tracker), blackSteelMat);
  trussMesh.name = 'boxing_overhead_truss';
  setStageRole(trussMesh, 'overhead');
  root.add(trussMesh);

  // 頂棚強光矩陣燈盤（y = 9.8m）
  const lampParts: BufferGeometry[] = [];
  for (let i = -2; i <= 2; i++) {
    const pos = i * 2.5;
    lampParts.push(transformGeo(createScaledBox(1.4, 0.08, 0.42, 0.8), pos, 9.82, -6.5));
    lampParts.push(transformGeo(createScaledBox(1.4, 0.08, 0.42, 0.8), pos, 9.82, 6.5));
    lampParts.push(transformGeo(createScaledBox(0.42, 0.08, 1.4, 0.8), -6.5, 9.82, pos));
    lampParts.push(transformGeo(createScaledBox(0.42, 0.08, 1.4, 0.8), 6.5, 9.82, pos));
  }
  const floodMesh = new Mesh(mergeAndDispose(lampParts, tracker), floodPanelMat);
  floodMesh.name = 'boxing_floodlight_matrix';
  setStageRole(floodMesh, 'overhead');
  root.add(floodMesh);

  // 四面電子回合計時鐘顯示面（y = 10.25..11.05m）
  const clockParts: BufferGeometry[] = [
    transformGeo(new PlaneGeometry(2.1, 0.72), 0, 10.65, 1.23),
    transformGeo(new PlaneGeometry(2.1, 0.72), 0, 10.65, -1.23, 0, Math.PI, 0),
    transformGeo(new PlaneGeometry(2.1, 0.72), 1.23, 10.65, 0, 0, Math.PI / 2, 0),
    transformGeo(new PlaneGeometry(2.1, 0.72), -1.23, 10.65, 0, 0, -Math.PI / 2, 0),
  ];
  const clockMesh = new Mesh(mergeAndDispose(clockParts, tracker), clockMat);
  clockMesh.name = 'boxing_round_clock';
  setStageRole(clockMesh, 'overhead');
  root.add(clockMesh);

  // 計時鐘底緣發光燈帶（y = 10.02m）
  const stripGeo = tracker.track(createScaledBox(2.54, 0.1, 2.54, 1.0));
  const stripMesh = new Mesh(stripGeo, koStripMat);
  stripMesh.name = 'boxing_jumbotron_led_strip';
  stripMesh.position.set(0, 10.06, 0);
  setStageRole(stripMesh, 'overhead');
  root.add(stripMesh);

  // 吊掛司儀麥克風（y ≥ 10.2m ≥ 9.0m）
  const micGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.015, 0.015, 0.92, 6, 0.3), 0, -0.46, 0),
      transformGeo(createScaledCylinder(0.055, 0.045, 0.22, 10, 0.3), 0, -1.02, 0),
    ],
    tracker,
  );
  const micMesh = new Mesh(micGeo, brassBellMat);
  micMesh.name = 'boxing_hanging_mic';
  micMesh.position.set(0, MIC_PIVOT_Y, 0);
  setStageRole(micMesh, 'overhead');
  root.add(micMesh);
  const micSwing = PendulumSwing.forObjects([micMesh], {
    idleAmplitude: 0.014,
    maxAmplitude: 0.26,
    frequency: 0.64,
    damping: 0.85,
    seed: 831,
  });

  // --- 6. 遠景暗調階梯看台與冠軍旗幟（backdrop，所有點 3D 距離 ≥ 26.5m ≥ 25m） ---
  const bleacherParts: BufferGeometry[] = [];
  for (let tier = 0; tier < 4; tier++) {
    const r = 27.5 + tier * 2.1;
    const h = 1.6;
    const y = 3.2 + tier * 2.1;
    bleacherParts.push(transformGeo(new CylinderGeometry(r, r, h, 32, 1, true), 0, y, 0));
  }
  const bleachers = new Mesh(mergeAndDispose(bleacherParts, tracker), bleacherMat);
  bleachers.name = 'boxing_backdrop_bleachers';
  setStageRole(bleachers, 'backdrop');
  root.add(bleachers);

  const flagGeo = tracker.track(new PlaneGeometry(2.6, 4.2));
  const flags = new InstancedMesh(flagGeo, backdropFlagMat, 8);
  flags.name = 'boxing_backdrop_flags';
  flags.frustumCulled = false;
  setStageRole(flags, 'backdrop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i), 27.0);
    placeInstance(flags, i, pose.x, 9.2, pose.z, pose.yaw);
  }
  flags.instanceMatrix.needsUpdate = true;
  root.add(flags);

  // --- 7. 光影（1 陰影主光 + 紅角核心光 + 藍角次要光 = 3 動態光源；low = 2） ---
  const hemi = new HemisphereLight('#4A5C7E', '#201D1A', 0.34);
  hemi.name = 'boxing_hemisphere';
  root.add(hemi);

  const key = new SpotLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 620, 44, Math.PI / 2.38, 0.58, 2);
  key.name = 'boxing_key_truss_spot';
  key.position.set(0, 13.4, 0);
  key.target.position.set(0, 0, 0);
  configureSpotShadow(key, opts.quality, 2, 32);
  root.add(key, key.target);

  const redGain = coreAccentGainForQuality(opts.quality);
  const redCorner = new SpotLight('#FF3B30', 220 * redGain, 34, Math.PI / 4.2, 0.58, 2);
  redCorner.name = 'boxing_red_corner_spot';
  redCorner.position.set(11.2, 9.5, 11.2);
  redCorner.target.position.set(3.2, 0.4, 3.2);
  root.add(redCorner, redCorner.target);

  const secondary = buildsSecondaryLights(opts.quality);
  let blueCorner: SpotLight | null = null;
  if (secondary) {
    blueCorner = new SpotLight('#2A7BFF', 210, 34, Math.PI / 4.2, 0.58, 2);
    blueCorner.name = 'boxing_blue_corner_spot';
    blueCorner.position.set(-11.2, 9.5, -11.2);
    blueCorner.target.position.set(-3.2, 0.4, -3.2);
    root.add(blueCorner, blueCorner.target);
  }

  // --- 8. 頂棚聚光束懸浮細塵粒子（high = 500） ---
  const dustOrigins: ParticleOrigin[] = [
    { x: 0, y: 0.7, z: 0, spread: 5.2, height: 7.4 },
    { x: 4.5, y: 0.8, z: 4.5, spread: 3.4, height: 6.8 },
    { x: -4.5, y: 0.8, z: -4.5, spread: 3.4, height: 6.8 },
    { x: 4.5, y: 0.8, z: -4.5, spread: 3.4, height: 6.8 },
    { x: -4.5, y: 0.8, z: 4.5, spread: 3.4, height: 6.8 },
  ];
  const dust = new StageParticleEmitter({
    name: 'boxing_spotlight_dust',
    behavior: 'dust',
    baseCount: 500,
    quality: opts.quality,
    size: 0.15,
    opacity: 0.28,
    texture: particleTex,
    origins: dustOrigins,
    seed: 8301,
    tracker,
    tint: [1.0, 0.96, 0.9],
  });
  root.add(dust.points);

  // --- 9. PMREM 環境場景（暗部觀眾席 + 頂棚強光矩陣 + 紅藍角燈反差） ---
  const envScene = createEnvScene({
    roomColor: '#161C2C',
    roomIntensity: 0.34,
    floorColor: '#BFB8AA',
    floorIntensity: 0.3,
    ceilingColor: '#1C2436',
    ceilingIntensity: 0.34,
    panels: [
      { position: [0, 6.5, 0], rotation: [Math.PI / 2, 0, 0], size: [9, 9], color: kelvinToColor(5600), intensity: 1.55 },
      { position: [8.8, 2.8, 8.8], rotation: [0, -Math.PI * 0.75, 0], size: [4.5, 2.2], color: '#FF3B30', intensity: 1.65 },
      { position: [-8.8, 2.8, -8.8], rotation: [0, Math.PI * 0.25, 0], size: [4.5, 2.2], color: '#2A7BFF', intensity: 1.65 },
      { position: [0, 4.6, -9.2], rotation: [0, 0, 0], size: [5, 1.2], color: '#D4AF37', intensity: 1.2 },
    ],
  });

  // --- 10. 執行動態與戰鬥事件反應（零每幀配置） ---
  let elapsed = 0;
  let koSurge = 0;
  let hitFlash = 0;
  let shownSecond = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 0.55);
    hitFlash = Math.max(0, hitFlash - dt * 2.4);

    const strobe = koSurge > 0.01 ? 0.5 + 0.5 * Math.sin(elapsed * 26) : 0;
    const redPulse = 0.92 + Math.sin(elapsed * 1.9) * 0.08 + koSurge * (0.25 + strobe * 0.65) + hitFlash * 0.25;
    const bluePulse = 0.92 + Math.cos(elapsed * 1.9) * 0.08 + koSurge * (0.25 + (1 - strobe) * 0.65) + hitFlash * 0.25;

    redCorner.intensity = 220 * redGain * redPulse;
    if (blueCorner) {
      blueCorner.intensity = 210 * bluePulse;
    }

    koStripMat.emissiveIntensity = 1.0 + Math.sin(elapsed * 3.2) * 0.2 + koSurge * (1.2 + strobe * 1.6) + hitFlash * 0.6;
    clockMat.emissiveIntensity = 1.7 + Math.sin(elapsed * 4.0) * 0.15 + koSurge * 0.9;
    const bannerGlow = 0.8 + Math.sin(elapsed * 1.6) * 0.08 + koSurge * 0.55;
    for (let i = 0; i < bannerMats.length; i++) {
      bannerMats[i]!.emissiveIntensity = bannerGlow;
    }

    const sec = Math.floor(elapsed) % BOXING_CLOCK_LABELS.length;
    if (sec !== shownSecond) {
      shownSecond = sec;
      clockDisplay.setText(BOXING_CLOCK_LABELS[sec]!);
    }

    bagSwing.update(dt);
    micSwing.update(dt);
    dust.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const s = e.feedback.strength === 'ultimate' ? 1.0 : e.feedback.strength === 'heavy' ? 0.68 : 0.3;
      bagSwing.impulse(s);
      micSwing.impulse(s * 0.75);
      dust.triggerBurst(s * 0.9);
      hitFlash = Math.min(1, hitFlash + s * 0.5);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      bagSwing.impulse(0.85);
      micSwing.impulse(0.75);
      dust.triggerBurst(1.1);
      hitFlash = 0.85;
    } else if (e.type === 'ko') {
      koSurge = 2.0;
      bagSwing.impulse(1.0);
      micSwing.impulse(1.0);
      dust.triggerBurst(1.8);
      hitFlash = 1.0;
    }
  };

  return {
    root,
    envScene,
    background: new Color('#0D1018'),
    fog: new FogExp2(spec.fog.color, spec.fog.density),
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
