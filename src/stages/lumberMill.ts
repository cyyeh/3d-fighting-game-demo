import {
  BackSide,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DirectionalLight,
  EquirectangularReflectionMapping,
  Euler,
  FogExp2,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  Quaternion,
  RingGeometry,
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
  configureDirectionalShadow,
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
import { createBoundaryBandTexture } from './common/proceduralTextures';
import { createRng } from './common/rng';
import { ResourceTracker } from './common/resources';
import { PendulumSwing, pendulumWorstLowestY } from './common/sway';
import {
  createSoftParticleTexture,
  finalizeDataTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

const HOIST_PIVOT_Y = 11.1;
const HOIST_HANG = 1.4;
const HOIST_HALF_W = 0.14;

const _tmpM = new Matrix4();
const _tmpP = new Vector3();
const _tmpQ = new Quaternion();
const _tmpE = new Euler();
const _tmpS = new Vector3(1, 1, 1);

/** 原木切面年輪程序化貼圖（256×256，STG-PROC）。 */
function createWoodRingsTexture(tracker: ResourceTracker, seed = 915): DataTexture {
  const size = 256;
  const rng = createRng(seed);
  const data = new Uint8Array(size * size * 4);
  const half = (size - 1) / 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r = Math.hypot(dx, dy);
      const ang = Math.atan2(dy, dx);
      const wobble = Math.sin(ang * 3 + 0.6) * 0.03 + Math.cos(ang * 5 - 0.4) * 0.018;
      const rr = r + wobble;
      const idx = (y * size + x) * 4;
      const grain = (rng.next() - 0.5) * 10;

      let cr: number;
      let cg: number;
      let cb: number;
      if (rr > 0.87) {
        // 外層深褐樹皮緣
        cr = 84 + grain;
        cg = 52 + grain * 0.7;
        cb = 34 + grain * 0.5;
      } else {
        // 淡黃年輪與心材漸層
        const ringWave = 0.5 + 0.5 * Math.sin(rr * Math.PI * 20);
        const heart = Math.max(0, 1 - rr * 1.4) * 24;
        const crack = Math.abs(Math.sin(ang * 2 + 0.5)) < 0.025 && rr > 0.12 && rr < 0.76 ? -48 : 0;
        cr = 212 - ringWave * 36 - heart + crack + grain;
        cg = 172 - ringWave * 34 - heart * 0.9 + crack + grain;
        cb = 116 - ringWave * 28 - heart * 0.8 + crack + grain;
      }
      data[idx] = Math.max(0, Math.min(255, Math.round(cr)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(cg)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(cb)));
      data[idx + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'clamp');
}

/** 晴朗山林針葉林日間天空等距圓柱貼圖（512×256，STG-PROC）。 */
function createForestDaySkyTexture(tracker: ResourceTracker, seed = 919): DataTexture {
  const width = 512;
  const height = 256;
  const rng = createRng(seed);
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    const v = y / (height - 1);
    const elev = (v - 0.5) * 2;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const ridge =
        0.04 +
        0.07 * Math.sin(u * Math.PI * 4 + 0.4) +
        0.035 * Math.cos(u * Math.PI * 10 - 0.8) +
        0.015 * Math.sin(u * Math.PI * 24);
      const idx = (y * width + x) * 4;
      const grain = (rng.next() - 0.5) * 4;

      let r: number;
      let g: number;
      let b: number;
      if (elev >= ridge) {
        // 晴朗山谷日間天色：地平線微霧淺藍灰 → 天頂澄澈藍
        const t = Math.min(1, Math.pow((elev - ridge) / Math.max(0.1, 1 - ridge), 0.65));
        const sunAz = Math.cos((u - 0.22) * Math.PI * 2);
        const sunGlow = Math.pow(Math.max(0, sunAz), 6) * Math.exp(-Math.max(0, elev - 0.15) * 3.5);
        r = 198 + (92 - 198) * t + sunGlow * 55;
        g = 212 + (142 - 212) * t + sunGlow * 42;
        b = 222 + (196 - 222) * t + sunGlow * 18;
      } else if (elev >= -0.05) {
        // 遠山針葉林帶
        const haze = Math.max(0, (elev + 0.05) / Math.max(0.05, ridge + 0.05));
        r = 56 + haze * 34;
        g = 76 + haze * 36;
        b = 62 + haze * 36;
      } else {
        // 下半球林地泥土暗棕反彈色
        r = 68;
        g = 56;
        b = 44;
      }

      data[idx] = Math.max(0, Math.min(255, Math.round(r + grain)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g + grain)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b + grain)));
      data[idx + 3] = 255;
    }
  }

  const tex = finalizeDataTexture(data, width, height, 'srgb', tracker, 'clamp');
  tex.mapping = EquirectangularReflectionMapping;
  return tex;
}

export function buildLumberMillStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.lumber_mill;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(9101);
  const root = new Group();
  root.name = 'stage:lumber_mill';

  const hoistClear = pendulumWorstLowestY(HOIST_PIVOT_Y, HOIST_HANG, HOIST_HALF_W);
  if (hoistClear < 9.15) {
    throw new Error(`mill hoist chain clearance ${hoistClear.toFixed(3)}`);
  }

  // --- 複用既有 CC0 1K PBR 貼圖 ---
  const oakColor = loadStageTexture(opts.textures, tracker, 'kitchen/wood_oak/color.jpg', 'srgb');
  const oakNormal = loadStageNormal(opts.textures, tracker, 'kitchen/wood_oak/normal.jpg', opts.quality);
  const oakRough = loadStageTexture(opts.textures, tracker, 'kitchen/wood_oak/roughness.jpg', 'linear');

  const dirtColor = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/color.jpg', 'srgb');
  const dirtNormal = loadStageNormal(opts.textures, tracker, 'shared/concrete_industrial/normal.jpg', opts.quality);
  const dirtRough = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/roughness.jpg', 'linear');

  const barkColor = loadStageTexture(opts.textures, tracker, 'warehouse/charred_wood/color.jpg', 'srgb');
  const barkNormal = loadStageNormal(opts.textures, tracker, 'warehouse/charred_wood/normal.jpg', opts.quality);
  const barkRough = loadStageTexture(opts.textures, tracker, 'warehouse/charred_wood/roughness.jpg', 'linear');

  const steelColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const steelNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const steelRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const steelMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  const rustColor = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/color.jpg', 'srgb');
  const rustNormal = loadStageNormal(opts.textures, tracker, 'shared/rust_steel/normal.jpg', opts.quality);
  const rustRough = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/roughness.jpg', 'linear');
  const rustMetal = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/metalness.jpg', 'linear');

  // --- 程序化 DataTexture（STG-PROC，皆 ≤ 512） ---
  const chalkBandTex = createBoundaryBandTexture(tracker, {
    pattern: 'chalk',
    base: '#8C5A35',
    primary: '#8E2F25',
    secondary: '#3A3A3A',
    wear: 0.3,
    seed: 911,
  });
  const woodRingsTex = createWoodRingsTexture(tracker, 915);
  const skyTex = createForestDaySkyTexture(tracker, 919);
  const particleTex = createSoftParticleTexture(tracker);

  // --- 共用材質 ---
  const floorMat = mats.standard('mill_plank_floor', {
    color: new Color('#8C5A35'),
    map: oakColor,
    normalMap: oakNormal,
    normalScale: normalScaleVec(0.75),
    roughnessMap: oakRough,
    roughness: 0.88,
    metalness: 0.02,
  });
  const boundaryMat = mats.standard('mill_chalk_boundary', {
    map: chalkBandTex,
    roughness: 0.86,
    metalness: 0.06,
  });
  const outerDirtMat = mats.standard('mill_outer_dirt', {
    color: new Color('#5A4634'),
    map: dirtColor,
    normalMap: dirtNormal,
    normalScale: normalScaleVec(0.85),
    roughnessMap: dirtRough,
    roughness: 0.94,
    metalness: 0.02,
  });
  const sawBladeMat = mats.standard('mill_saw_blade', {
    color: new Color('#E4ECF2'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.28),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.28,
    metalness: 1.0,
  });
  const timberRoofMat = mats.standard('mill_timber_roof', {
    color: new Color('#6E4A32'),
    map: barkColor,
    normalMap: barkNormal,
    normalScale: normalScaleVec(0.82),
    roughnessMap: barkRough,
    roughness: 0.84,
    metalness: 0.04,
  });
  const rustDuctMat = mats.standard('mill_rust_duct', {
    color: new Color('#85634E'),
    map: rustColor,
    normalMap: rustNormal,
    normalScale: normalScaleVec(0.72),
    roughnessMap: rustRough,
    metalnessMap: rustMetal,
    roughness: 0.7,
    metalness: 0.72,
  });
  const ironHardwareMat = mats.standard('mill_iron_hardware', {
    color: new Color('#32363A'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.45),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.58,
    metalness: 0.82,
  });
  const coniferMat = mats.standard('mill_conifer_trees', {
    color: new Color('#334930'),
    roughness: 0.92,
    metalness: 0.02,
  });
  const mountainMat = mats.standard('mill_backdrop_mountains', {
    color: new Color('#44564E'),
    roughness: 0.95,
    metalness: 0.02,
    side: BackSide,
  });

  // --- 1. 原木鋪板地板 + 暗紅粉筆放樣邊界 + 外圈壓實泥地 ---
  const arena = createArenaFloorAndBoundary({
    outerRadius: 21.4,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.6,
    boundaryRepeats: 28,
    tracker,
  });
  root.add(arena.group);

  // 外圈壓實泥地（r ∈ [12.86, 21.4]，y = 0.0008）
  const dirtRingGeo = tracker.track(new RingGeometry(12.88, 21.4, 64, 1));
  dirtRingGeo.rotateX(-Math.PI / 2);
  const dirtUv = dirtRingGeo.attributes.uv;
  const dirtPos = dirtRingGeo.attributes.position;
  if (dirtUv && dirtPos) {
    for (let i = 0; i < dirtPos.count; i++) {
      dirtUv.setXY(i, dirtPos.getX(i) / 3.4, dirtPos.getZ(i) / 3.4);
    }
    dirtUv.needsUpdate = true;
  }
  const dirtRing = new Mesh(dirtRingGeo, outerDirtMat);
  dirtRing.name = 'mill_outer_dirt_apron';
  dirtRing.position.y = 0.0008;
  dirtRing.receiveShadow = true;
  setStageRole(dirtRing, 'floor');
  root.add(dirtRing);

  const placeInstance = (
    mesh: InstancedMesh,
    index: number,
    x: number,
    y: number,
    z: number,
    yaw: number,
    sx = 1,
    sy = 1,
    sz = 1,
  ): void => {
    _tmpP.set(x, y, z);
    _tmpE.set(0, yaw, 0);
    _tmpQ.setFromEuler(_tmpE);
    _tmpS.set(sx, sy, sz);
    _tmpM.compose(_tmpP, _tmpQ, _tmpS);
    mesh.setMatrixAt(index, _tmpM);
  };

  // --- 2. 低矮圓鋸工作台、輸送滾輪台與伐木砧墩（12.8 ≤ r < 20，所有頂點 y ≤ 1.2m） ---
  const sawTableGeo = mergeAndDispose(
    [
      // 重型鋼木工作台面（頂面 y = 0.78m）
      transformGeo(createScaledBox(2.6, 0.14, 1.15, 1.2), 0, 0.71, 0),
      transformGeo(createScaledBox(0.16, 0.68, 1.05, 0.8), -1.12, 0.34, 0),
      transformGeo(createScaledBox(0.16, 0.68, 1.05, 0.8), 1.12, 0.34, 0),
      // 鋸屑收集斗
      transformGeo(createScaledBox(1.15, 0.56, 0.78, 0.8), 0, 0.34, 0),
      // 導向擋板
      transformGeo(createScaledBox(2.3, 0.18, 0.08, 0.8), 0, 0.87, -0.34),
    ],
    tracker,
  );
  const sawTables = new InstancedMesh(sawTableGeo, rustDuctMat, 2);
  sawTables.name = 'mill_saw_workbenches';
  sawTables.receiveShadow = true;
  sawTables.frustumCulled = false;
  setStageRole(sawTables, 'prop');

  // 旋轉大圓鋸片（中心 y = 0.74m，半徑 0.41m → 最高頂點 y = 1.15m ≤ 1.2m）
  const bladeGeo = tracker.track(createScaledCylinder(0.41, 0.41, 0.028, 24, 0.6));
  bladeGeo.rotateZ(Math.PI / 2);
  const sawBlades: Mesh[] = [];
  const sawdustOrigins: ParticleOrigin[] = [];

  const sawSectors = [0, 4] as const;
  for (let i = 0; i < sawSectors.length; i++) {
    const pose = ringPose(sectorCenterAngle(sawSectors[i]!), 14.35);
    placeInstance(sawTables, i, pose.x, 0, pose.z, pose.yaw);
    sawdustOrigins.push({ x: pose.x, y: 0.88, z: pose.z, spread: 0.75, height: 0.45 });

    const blade = new Mesh(bladeGeo, sawBladeMat);
    blade.name = `mill_circular_saw_blade_${i}`;
    blade.position.set(pose.x, 0.74, pose.z);
    blade.rotation.order = 'YXZ';
    blade.rotation.y = pose.yaw;
    setStageRole(blade, 'prop');
    root.add(blade);
    sawBlades.push(blade);
  }
  sawTables.instanceMatrix.needsUpdate = true;
  root.add(sawTables);

  // 原木輸送滾輪台（4 座，高 0.68m ≤ 1.2m）
  const conveyorParts: BufferGeometry[] = [
    transformGeo(createScaledBox(2.8, 0.12, 0.12, 1.0), 0, 0.56, -0.46),
    transformGeo(createScaledBox(2.8, 0.12, 0.12, 1.0), 0, 0.56, 0.46),
    transformGeo(createScaledBox(0.12, 0.54, 0.96, 0.8), -1.25, 0.27, 0),
    transformGeo(createScaledBox(0.12, 0.54, 0.96, 0.8), 1.25, 0.27, 0),
  ];
  for (let r = -1.05; r <= 1.06; r += 0.42) {
    conveyorParts.push(transformGeo(createScaledCylinder(0.08, 0.08, 0.86, 8, 0.4), r, 0.6, 0, Math.PI / 2, 0, 0));
  }
  const conveyorGeo = mergeAndDispose(conveyorParts, tracker);
  const conveyors = new InstancedMesh(conveyorGeo, ironHardwareMat, 4);
  conveyors.name = 'mill_log_conveyors';
  conveyors.frustumCulled = false;
  setStageRole(conveyors, 'prop');
  for (let i = 0; i < 4; i++) {
    const pose = ringPose(sectorCenterAngle(i * 2 + 1), 14.3);
    placeInstance(conveyors, i, pose.x, 0, pose.z, pose.yaw);
  }
  conveyors.instanceMatrix.needsUpdate = true;
  root.add(conveyors);

  // 外環矮木樁與工具木墩（8 組，高 0.66m ≤ 1.2m）
  const stumpGeo = tracker.track(createScaledCylinder(0.32, 0.38, 0.66, 10, 0.8));
  stumpGeo.translate(0, 0.33, 0);
  const stumps = new InstancedMesh(stumpGeo, timberRoofMat, 8);
  stumps.name = 'mill_chopping_stumps';
  stumps.receiveShadow = true;
  stumps.frustumCulled = false;
  setStageRole(stumps, 'prop');
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i) + 0.24, 13.55);
    placeInstance(stumps, i, pose.x, 0, pose.z, rng.range(0, Math.PI * 2));
  }
  stumps.instanceMatrix.needsUpdate = true;
  root.add(stumps);

  // --- 3. 8 扇區 cameraOccluder（粗壯紅木立柱、斜撐、堆疊原木垛＋年輪截面、鏽蝕集塵風管） ---
  const occluders = new OccluderSectorBuilder('lumber_mill');

  for (let s = 0; s < OCCLUDER_SECTOR_COUNT; s++) {
    const theta = sectorCenterAngle(s);
    const colPose = ringPose(theta - 0.16, 16.5);

    // 粗壯紅木棚柱與斜撐（高 10.2m）
    occluders.addGeometry(
      s,
      'bark',
      transformGeo(createScaledBox(0.68, 10.2, 0.68, 1.8), colPose.x, 5.1, colPose.z, 0, colPose.yaw, 0),
      { role: 'structure', castShadow: true },
    );
    // 柱基與上端黑鐵連接箍件
    occluders.addGeometry(
      s,
      'iron',
      transformGeo(createScaledBox(0.76, 0.36, 0.76, 0.8), colPose.x, 0.22, colPose.z, 0, colPose.yaw, 0),
      { role: 'structure' },
    );
    occluders.addGeometry(
      s,
      'iron',
      transformGeo(createScaledBox(0.76, 0.28, 0.76, 0.8), colPose.x, 8.6, colPose.z, 0, colPose.yaw, 0),
      { role: 'structure' },
    );

    if (s === 1 || s === 2 || s === 5 || s === 6) {
      // 巨型針葉原木垛（金字塔疊放 3 層共 6 根原木，切面使用年輪貼圖）
      const stackPose = ringPose(theta + 0.08, 17.8);
      const logLen = 3.2;
      const logRad = 0.44;
      const offsets: ReadonlyArray<readonly [number, number]> = [
        [-0.92, 0.44],
        [0, 0.44],
        [0.92, 0.44],
        [-0.46, 1.2],
        [0.46, 1.2],
        [0, 1.96],
      ];
      for (const [dr, ly] of offsets) {
        const lx = stackPose.x + stackPose.cos * dr;
        const lz = stackPose.z + stackPose.sin * dr;
        // 原木樹皮桶身（沿切線擺放：圓柱軸對齊切線）
        occluders.addGeometry(
          s,
          'bark',
          transformGeo(
            createScaledCylinder(logRad, logRad, logLen, 12, 1.4, true),
            lx,
            ly,
            lz,
            0,
            stackPose.yaw,
            Math.PI / 2,
          ),
          { role: 'prop', castShadow: true },
        );
        // 原木兩端年輪截面圓盤
        for (const endSide of [-1, 1]) {
          const ex = lx + stackPose.tx * (endSide * (logLen * 0.5 + 0.005));
          const ez = lz + stackPose.tz * (endSide * (logLen * 0.5 + 0.005));
          occluders.addGeometry(
            s,
            'rings',
            transformGeo(
              new CylinderGeometry(logRad * 0.99, logRad * 0.99, 0.02, 12),
              ex,
              ly,
              ez,
              0,
              stackPose.yaw,
              Math.PI / 2,
            ),
            { role: 'prop' },
          );
        }
      }
      // 兩側黑鐵原木護樁
      for (const endSide of [-1, 1]) {
        occluders.addGeometry(
          s,
          'iron',
          transformGeo(
            createScaledBox(0.14, 2.8, 0.14, 0.8),
            stackPose.x - stackPose.cos * 1.45 + stackPose.tx * (endSide * 1.25),
            1.4,
            stackPose.z - stackPose.sin * 1.45 + stackPose.tz * (endSide * 1.25),
            0,
            stackPose.yaw,
            0,
          ),
          { role: 'structure' },
        );
      }
    } else {
      // 扇區 0, 3, 4, 7：鏽蝕集塵風管立管與鋸木棚半高木牆
      const ductPose = ringPose(theta + 0.12, 17.6);
      occluders.addGeometry(
        s,
        'rust',
        transformGeo(createScaledCylinder(0.38, 0.42, 9.8, 12, 1.6), ductPose.x, 4.9, ductPose.z),
        { role: 'structure', castShadow: true },
      );
      // 集塵旋風筒（y = 1.6..4.4m）
      occluders.addGeometry(
        s,
        'rust',
        transformGeo(
          createScaledCylinder(0.75, 0.25, 1.8, 12, 1.2),
          ductPose.x + ductPose.tx * 0.8,
          2.2,
          ductPose.z + ductPose.tz * 0.8,
        ),
        { role: 'prop' },
      );
      occluders.addGeometry(
        s,
        'rust',
        transformGeo(
          createScaledCylinder(0.75, 0.75, 1.4, 12, 1.2),
          ductPose.x + ductPose.tx * 0.8,
          3.8,
          ductPose.z + ductPose.tz * 0.8,
        ),
        { role: 'prop' },
      );
      // 半高原木防風板牆（留出半開放式林間視野）
      const halfWallPose = ringPose(theta + 0.05, 18.8);
      occluders.addGeometry(
        s,
        'bark',
        transformGeo(createScaledBox(3.6, 2.4, 0.26, 1.6), halfWallPose.x, 1.2, halfWallPose.z, 0, halfWallPose.yaw, 0),
        { role: 'structure' },
      );
    }
  }

  occluders.build(
    root,
    (matKey) => {
      if (matKey === 'rings') {
        return mats.sectorOpaque({
          color: new Color('#E8CFA0'),
          map: woodRingsTex,
          roughness: 0.82,
          metalness: 0.02,
        });
      }
      if (matKey === 'rust') {
        return mats.sectorOpaque({
          color: new Color('#85634E'),
          map: rustColor,
          normalMap: rustNormal,
          normalScale: normalScaleVec(0.72),
          roughnessMap: rustRough,
          metalnessMap: rustMetal,
          roughness: 0.7,
          metalness: 0.72,
        });
      }
      if (matKey === 'iron') {
        return mats.sectorOpaque({
          color: new Color('#30353A'),
          map: steelColor,
          normalMap: steelNormal,
          normalScale: normalScaleVec(0.45),
          roughnessMap: steelRough,
          metalnessMap: steelMetal,
          roughness: 0.58,
          metalness: 0.82,
        });
      }
      return mats.sectorOpaque({
        color: new Color('#6E4A32'),
        map: barkColor,
        normalMap: barkNormal,
        normalScale: normalScaleVec(0.84),
        roughnessMap: barkRough,
        roughness: 0.84,
        metalness: 0.02,
      });
    },
    tracker,
  );

  // --- 4. 高處重型木桁架屋頂、集塵風管與原木吊運滑軌（所有頂點 y ≥ 9.2m） ---
  const roofParts: BufferGeometry[] = [];
  for (const zPos of [-11, -5.5, 0, 5.5, 11]) {
    const span = Math.sqrt(Math.max(16, 18.8 * 18.8 - zPos * zPos)) * 2;
    // 下弦重型木梁（底面 y = 9.53m ≥ 9.0m）
    roofParts.push(transformGeo(createScaledBox(span, 0.44, 0.34, 2.2), 0, 9.75, zPos));
    // 人字斜梁（半開放式天隙透入斜射林間日光，簷端最低點 ≥ 9.45m ≥ 9.0m）
    const halfSpan = span * 0.5;
    roofParts.push(transformGeo(createScaledBox(halfSpan * 1.04, 0.34, 0.3, 2.2), -halfSpan * 0.5, 11.95, zPos, 0, 0, 0.22));
    roofParts.push(transformGeo(createScaledBox(halfSpan * 1.04, 0.34, 0.3, 2.2), halfSpan * 0.5, 11.95, zPos, 0, 0, -0.22));
    // 中柱與斜撐
    roofParts.push(transformGeo(createScaledBox(0.32, 3.2, 0.3, 1.5), 0, 11.55, zPos));
  }
  // 縱向屋頂檁條（留出光縫讓斜射陽光形成光束）
  for (const xPos of [-12, -7.2, -2.8, 2.8, 7.2, 12]) {
    const y = 13.25 - Math.abs(xPos) * 0.21;
    roofParts.push(transformGeo(createScaledBox(1.5, 0.14, 30, 2.4), xPos, y, 0));
  }
  const timberRoof = new Mesh(mergeAndDispose(roofParts, tracker), timberRoofMat);
  timberRoof.name = 'mill_overhead_timber_roof';
  setStageRole(timberRoof, 'overhead');
  root.add(timberRoof);

  // 高空集塵鐵管與原木吊運滑軌
  const overheadMetalParts: BufferGeometry[] = [
    transformGeo(createScaledCylinder(0.3, 0.3, 33, 12, 2.0), 0, 10.35, -3.5, 0, 0, Math.PI / 2),
    transformGeo(createScaledBox(26, 0.28, 0.22, 1.8), 0, 11.2, 3.2),
  ];
  const overheadMetal = new Mesh(mergeAndDispose(overheadMetalParts, tracker), rustDuctMat);
  overheadMetal.name = 'mill_overhead_duct_and_rail';
  setStageRole(overheadMetal, 'overhead');
  root.add(overheadMetal);

  // 吊運滑軌鐵鍊與抓鉤（6 組，隨山風與重擊擺盪，最低點 ≥ 9.68m ≥ 9.0m）
  const chainGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.024, 0.024, 1.12, 6, 0.4), 0, -0.56, 0),
      transformGeo(createScaledBox(0.24, 0.22, 0.1, 0.3), 0, -1.24, 0),
    ],
    tracker,
  );
  const hoistChains = new InstancedMesh(chainGeo, ironHardwareMat, 6);
  hoistChains.name = 'mill_hoist_chains';
  hoistChains.frustumCulled = false;
  setStageRole(hoistChains, 'overhead');
  const chainPivots = [];
  for (let i = 0; i < 6; i++) {
    chainPivots.push({ x: -10 + i * 4.0, y: HOIST_PIVOT_Y, z: 3.2, yaw: 0 });
  }
  const chainSwing = PendulumSwing.forInstances(hoistChains, chainPivots, {
    idleAmplitude: 0.042,
    maxAmplitude: 0.34,
    frequency: 0.44,
    damping: 0.78,
    seed: 925,
  });
  root.add(hoistChains);

  // --- 5. 棚外遠景針葉林與遠山山脊（backdrop，所有點 3D 距離 ≥ 26.2m ≥ 25m） ---
  const pineGeo = mergeAndDispose(
    [
      transformGeo(new CylinderGeometry(0.28, 0.42, 4.2, 7), 0, 2.1, 0),
      transformGeo(new ConeGeometry(2.3, 5.2, 8), 0, 5.6, 0),
      transformGeo(new ConeGeometry(1.85, 4.6, 8), 0, 8.6, 0),
      transformGeo(new ConeGeometry(1.25, 3.8, 8), 0, 11.4, 0),
    ],
    tracker,
  );
  const pineCount = 48;
  const pines = new InstancedMesh(pineGeo, coniferMat, pineCount);
  pines.name = 'mill_backdrop_conifers';
  pines.frustumCulled = false;
  setStageRole(pines, 'backdrop');
  for (let i = 0; i < pineCount; i++) {
    const angle = (i / pineCount) * Math.PI * 2 + rng.range(-0.05, 0.05);
    const radius = 30.5 + (i % 4) * 5.8 + rng.range(0, 2.5);
    const scale = 0.85 + rng.range(0, 0.55);
    placeInstance(pines, i, Math.cos(angle) * radius, -0.4, Math.sin(angle) * radius, rng.range(0, Math.PI * 2), scale, scale, scale);
  }
  pines.instanceMatrix.needsUpdate = true;
  root.add(pines);

  const ridgeGeo = tracker.track(new CylinderGeometry(62, 68, 28, 32, 1, true));
  ridgeGeo.translate(0, 11, 0);
  const mountainRidge = new Mesh(ridgeGeo, mountainMat);
  mountainRidge.name = 'mill_backdrop_mountain_ridge';
  setStageRole(mountainRidge, 'backdrop');
  root.add(mountainRidge);

  // --- 6. 光影（1 側向林間日光陰影主光 + 1 圓鋸工作台暖白照明核心光 = 2 動態光源；無次要光，low = high = 2） ---
  const hemi = new HemisphereLight('#C9D6DF', '#5E4229', 0.62);
  hemi.name = 'mill_hemisphere';
  root.add(hemi);

  const key = new DirectionalLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 2.9);
  key.name = 'mill_key_side_sun';
  key.position.set(-18, 17, 11);
  key.target.position.set(0, 0, 0);
  configureDirectionalShadow(key, opts.quality, 15);
  root.add(key, key.target);

  const sawGain = coreAccentGainForQuality(opts.quality);
  const primarySawPose = ringPose(sectorCenterAngle(0), 14.35);
  const sawWorkLight = new SpotLight(kelvinToColor(4100), 270 * sawGain, 26, Math.PI / 3.2, 0.5, 1.4);
  sawWorkLight.name = 'mill_saw_work_light';
  sawWorkLight.position.set(primarySawPose.x, 4.8, primarySawPose.z);
  sawWorkLight.target.position.set(primarySawPose.x, 0.75, primarySawPose.z);
  root.add(sawWorkLight, sawWorkLight.target);

  // --- 7. 金黃木屑粒子（high = 700） ---
  for (let i = 0; i < 6; i++) {
    const pose = ringPose((i / 6) * Math.PI * 2, 5.6);
    sawdustOrigins.push({ x: pose.x, y: 0.35, z: pose.z, spread: 3.8, height: 7.4 });
  }
  const sawdust = new StageParticleEmitter({
    name: 'mill_golden_sawdust',
    behavior: 'dust',
    baseCount: 700,
    quality: opts.quality,
    size: 0.16,
    opacity: 0.36,
    texture: particleTex,
    origins: sawdustOrigins,
    seed: 9301,
    tracker,
    tint: [1.0, 0.8, 0.45],
  });
  root.add(sawdust.points);

  // --- 8. PMREM 環境場景（晴朗山林暖木與冷藍天色對比） ---
  const envScene = createEnvScene({
    roomColor: '#3B4D36',
    roomIntensity: 0.55,
    floorColor: '#8C5A35',
    floorIntensity: 0.55,
    ceilingColor: '#8FB0C9',
    ceilingIntensity: 0.75,
    panels: [
      { position: [-9.2, 4.2, 4.5], rotation: [0, Math.PI * 0.35, 0], size: [9, 6], color: kelvinToColor(5200), intensity: 3.4 },
      { position: [0, 6.7, 0], rotation: [Math.PI / 2, 0, 0], size: [11, 7], color: '#C9D6DF', intensity: 1.9 },
      { position: [9.0, 1.4, 2.0], rotation: [0, -Math.PI / 2, 0], size: [4, 2.2], color: '#FFE0AE', intensity: 1.8 },
    ],
  });

  // --- 9. 執行動態與戰鬥事件反應（零每幀配置） ---
  let elapsed = 0;
  let koSurge = 0;
  let sawRev = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 0.55);
    sawRev = Math.max(0, sawRev - dt * 1.4);

    // 外環大圓鋸片高速空轉反光（取模歸零避免長時浮點累積）
    const bladeOmega = 14.0 + sawRev * 10.0 + koSurge * 16.0;
    const twoPi = Math.PI * 2;
    for (let i = 0; i < sawBlades.length; i++) {
      sawBlades[i]!.rotation.x = (sawBlades[i]!.rotation.x + dt * (i === 0 ? bladeOmega : -bladeOmega * 0.92)) % twoPi;
    }

    const workFlicker = 0.96 + Math.sin(elapsed * 9.5) * 0.04 + koSurge * (0.45 + 0.35 * Math.sin(elapsed * 22));
    sawWorkLight.intensity = 270 * sawGain * workFlicker;

    chainSwing.update(dt);
    sawdust.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const s = e.feedback.strength === 'ultimate' ? 1.0 : e.feedback.strength === 'heavy' ? 0.68 : 0.3;
      chainSwing.impulse(s);
      sawdust.triggerBurst(s * 1.15);
      sawRev = Math.min(1, sawRev + s * 0.5);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      chainSwing.impulse(0.85);
      sawdust.triggerBurst(1.4);
      sawRev = 0.9;
    } else if (e.type === 'ko') {
      koSurge = 1.8;
      sawRev = 1.0;
      chainSwing.impulse(1.0);
      sawdust.triggerBurst(2.0);
    }
  };

  return {
    root,
    envScene,
    background: skyTex,
    fog: new FogExp2(spec.fog.color, spec.fog.density),
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
