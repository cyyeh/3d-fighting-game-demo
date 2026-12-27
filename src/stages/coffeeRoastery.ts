import {
  BackSide,
  Color,
  CylinderGeometry,
  DirectionalLight,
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
import {
  createBoundaryBandTexture,
  createSignPanelTexture,
} from './common/proceduralTextures';
import { createRng } from './common/rng';
import { ResourceTracker } from './common/resources';
import { PendulumSwing, pendulumWorstLowestY } from './common/sway';
import {
  createSoftParticleTexture,
  finalizeDataTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

const LAMP_PIVOT_Y = 11.25;
const LAMP_HANG = 1.32;
const LAMP_HALF_W = 0.34;

const _tmpM = new Matrix4();
const _tmpP = new Vector3();
const _tmpQ = new Quaternion();
const _tmpE = new Euler();
const _tmpS = new Vector3(1, 1, 1);

/** 咖啡生豆粗織麻布袋程序化貼圖（128×128，STG-PROC）。 */
function createBurlapTexture(tracker: ResourceTracker, seed = 861): DataTexture {
  const size = 128;
  const rng = createRng(seed);
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const weave = ((x >> 1) + (y >> 1)) & 1;
      const stripe = y > 50 && y < 62;
      const grain = (rng.next() - 0.5) * 18;
      let r = 178 + (weave ? 10 : -12) + grain;
      let g = 148 + (weave ? 8 : -10) + grain;
      let b = 108 + (weave ? 6 : -8) + grain;
      if (stripe) {
        r = 126 + grain * 0.5;
        g = 54 + grain * 0.5;
        b = 40 + grain * 0.5;
      }
      const idx = (y * size + x) * 4;
      data[idx] = Math.max(0, Math.min(255, Math.round(r)));
      data[idx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[idx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[idx + 3] = 255;
    }
  }
  return finalizeDataTexture(data, size, size, 'srgb', tracker, 'repeat');
}

export function buildCoffeeRoasteryStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.coffee_roastery;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(8501);
  const root = new Group();
  root.name = 'stage:coffee_roastery';

  const lampClear = pendulumWorstLowestY(LAMP_PIVOT_Y, LAMP_HANG, LAMP_HALF_W);
  if (lampClear < 9.15) {
    throw new Error(`roastery pendant clearance ${lampClear.toFixed(3)}`);
  }

  // --- 複用既有 CC0 1K PBR 貼圖 ---
  const woodColor = loadStageTexture(opts.textures, tracker, 'kitchen/wood_oak/color.jpg', 'srgb');
  const woodNormal = loadStageNormal(opts.textures, tracker, 'kitchen/wood_oak/normal.jpg', opts.quality);
  const woodRough = loadStageTexture(opts.textures, tracker, 'kitchen/wood_oak/roughness.jpg', 'linear');

  const brickColor = loadStageTexture(opts.textures, tracker, 'warehouse/brick_wall/color.jpg', 'srgb');
  const brickNormal = loadStageNormal(opts.textures, tracker, 'warehouse/brick_wall/normal.jpg', opts.quality);
  const brickRough = loadStageTexture(opts.textures, tracker, 'warehouse/brick_wall/roughness.jpg', 'linear');

  const copperColor = loadStageTexture(opts.textures, tracker, 'kitchen/copper_oxidized/color.jpg', 'srgb');
  const copperNormal = loadStageNormal(opts.textures, tracker, 'kitchen/copper_oxidized/normal.jpg', opts.quality);
  const copperRough = loadStageTexture(opts.textures, tracker, 'kitchen/copper_oxidized/roughness.jpg', 'linear');
  const copperMetal = loadStageTexture(opts.textures, tracker, 'kitchen/copper_oxidized/metalness.jpg', 'linear');

  const steelColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const steelNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const steelRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const steelMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  // --- 程序化 DataTexture（STG-PROC，皆 ≤ 512） ---
  const brassInlayTex = createBoundaryBandTexture(tracker, {
    pattern: 'inlay',
    base: '#6E472E',
    primary: '#C9A227',
    wear: 0.08,
    seed: 851,
  });
  const chalkboardTex = createSignPanelTexture(tracker, {
    layout: 'glyphRows',
    width: 256,
    height: 144,
    background: '#1E2321',
    ink: ['#F2E4D2', '#D8B894', '#E6A85C'],
    border: '#5A3A24',
    rows: 4,
    seed: 857,
  });
  const burlapTex = createBurlapTexture(tracker, 861);
  const particleTex = createSoftParticleTexture(tracker);

  // --- 共用材質 ---
  const floorMat = mats.standard('roastery_walnut_floor', {
    color: new Color('#7A5134'),
    map: woodColor,
    normalMap: woodNormal,
    normalScale: normalScaleVec(0.55),
    roughnessMap: woodRough,
    roughness: 0.45,
    metalness: 0.04,
  });
  const boundaryMat = mats.standard('roastery_brass_inlay', {
    map: brassInlayTex,
    roughness: 0.28,
    metalness: 0.8,
  });
  const steelBarMat = mats.standard('roastery_espresso_bar', {
    color: new Color('#D6DCE0'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.32),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.25,
    metalness: 0.98,
  });
  const castIronMat = mats.standard('roastery_cast_iron', {
    color: new Color('#2A2523'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.45),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.48,
    metalness: 0.85,
  });
  const copperMat = mats.standard('roastery_copper', {
    color: new Color('#D98F60'),
    map: copperColor,
    normalMap: copperNormal,
    normalScale: normalScaleVec(0.4),
    roughnessMap: copperRough,
    metalnessMap: copperMetal,
    roughness: 0.3,
    metalness: 0.95,
  });
  const burlapMat = mats.standard('roastery_burlap_sacks', {
    map: burlapTex,
    roughness: 0.95,
    metalness: 0.02,
  });
  const beanBedMat = mats.standard('roastery_roasted_beans', {
    color: new Color('#3B2114'),
    map: woodColor,
    roughnessMap: woodRough,
    roughness: 0.72,
    metalness: 0.05,
  });
  const outerBrickMat = mats.standard('roastery_outer_brick', {
    color: new Color('#9A5B42'),
    map: brickColor,
    normalMap: brickNormal,
    normalScale: normalScaleVec(0.85),
    roughnessMap: brickRough,
    roughness: 0.88,
    metalness: 0.02,
    side: BackSide,
  });
  const skylightMat = mats.standard('roastery_skylight_glaze', {
    color: new Color('#FFF2DF'),
    emissive: kelvinToColor(4500),
    emissiveIntensity: 2.3,
    roughness: 0.25,
    metalness: 0.05,
    side: DoubleSide,
  });
  const backdropLoftMat = mats.standard('roastery_backdrop_loft', {
    color: new Color('#5A3B2B'),
    map: brickColor,
    roughnessMap: brickRough,
    roughness: 0.9,
    metalness: 0.02,
    side: BackSide,
  });

  // --- 1. 胡桃木地板 + 嵌入式黃銅飾條邊界 ---
  const arena = createArenaFloorAndBoundary({
    outerRadius: 21.0,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.2,
    boundaryRepeats: 32,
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

  // --- 2. 低矮吧台與冷卻盤、麻布豆袋（12.8 ≤ r < 20，所有頂點 y ≤ 1.2m） ---
  const barGeo = mergeAndDispose(
    [
      // 不鏽鋼精品吧台主體（高 0.9m）
      transformGeo(createScaledBox(3.1, 0.86, 0.85, 1.2), 0, 0.43, 0),
      transformGeo(createScaledBox(3.2, 0.06, 0.94, 1.2), 0, 0.89, 0),
      // 雙孔義式咖啡機（頂面 y = 1.18m ≤ 1.2m）
      transformGeo(createScaledBox(0.86, 0.26, 0.5, 0.6), -0.55, 1.05, -0.05),
      transformGeo(createScaledBox(0.42, 0.22, 0.34, 0.5), 0.72, 1.03, 0),
    ],
    tracker,
  );
  const espressoBars = new InstancedMesh(barGeo, steelBarMat, 4);
  espressoBars.name = 'roastery_espresso_bars';
  espressoBars.receiveShadow = true;
  espressoBars.frustumCulled = false;
  setStageRole(espressoBars, 'prop');

  const steamOrigins: ParticleOrigin[] = [];
  for (let i = 0; i < 4; i++) {
    const pose = ringPose(sectorCenterAngle(i * 2), 13.85);
    placeInstance(espressoBars, i, pose.x, 0, pose.z, pose.yaw);
    steamOrigins.push({ x: pose.x, y: 1.16, z: pose.z, spread: 0.45, height: 0.2 });
  }
  espressoBars.instanceMatrix.needsUpdate = true;
  root.add(espressoBars);

  // 兩座烘豆冷卻盤與旋轉攪拌臂（y ≤ 0.92m ≤ 1.2m）
  const trayBaseGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.95, 0.88, 0.68, 18, 1.0), 0, 0.34, 0),
      transformGeo(createScaledCylinder(1.02, 1.02, 0.14, 18, 1.0), 0, 0.72, 0),
    ],
    tracker,
  );
  const beanBedGeo = tracker.track(createScaledCylinder(0.92, 0.92, 0.08, 16, 0.8));
  const stirArmGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.08, 0.08, 0.22, 8, 0.3), 0, 0.8, 0),
      transformGeo(createScaledBox(1.72, 0.06, 0.09, 0.8), 0, 0.84, 0),
      transformGeo(createScaledBox(0.06, 0.12, 0.16, 0.3), -0.62, 0.78, 0),
      transformGeo(createScaledBox(0.06, 0.12, 0.16, 0.3), 0.62, 0.78, 0),
      transformGeo(createScaledBox(0.06, 0.12, 0.16, 0.3), -0.28, 0.78, 0),
      transformGeo(createScaledBox(0.06, 0.12, 0.16, 0.3), 0.28, 0.78, 0),
    ],
    tracker,
  );

  const coolingTrays = new InstancedMesh(trayBaseGeo, copperMat, 2);
  coolingTrays.name = 'roastery_cooling_trays';
  coolingTrays.receiveShadow = true;
  coolingTrays.frustumCulled = false;
  setStageRole(coolingTrays, 'prop');

  const beanBeds = new InstancedMesh(beanBedGeo, beanBedMat, 2);
  beanBeds.name = 'roastery_cooling_beans';
  beanBeds.frustumCulled = false;
  setStageRole(beanBeds, 'prop');

  const stirArms: Mesh[] = [];
  const roasterSectors = [1, 5] as const;
  for (let i = 0; i < roasterSectors.length; i++) {
    const pose = ringPose(sectorCenterAngle(roasterSectors[i]!), 14.35);
    placeInstance(coolingTrays, i, pose.x, 0, pose.z, pose.yaw);
    placeInstance(beanBeds, i, pose.x, 0.74, pose.z, pose.yaw);
    steamOrigins.push({ x: pose.x, y: 0.85, z: pose.z, spread: 0.7, height: 0.25 });

    const arm = new Mesh(stirArmGeo, steelBarMat);
    arm.name = `roastery_cooling_stirrer_${i}`;
    arm.position.set(pose.x, 0, pose.z);
    setStageRole(arm, 'prop');
    root.add(arm);
    stirArms.push(arm);
  }
  coolingTrays.instanceMatrix.needsUpdate = true;
  beanBeds.instanceMatrix.needsUpdate = true;
  root.add(coolingTrays, beanBeds);

  // 生豆麻布袋堆（24 袋，頂面 y ≤ 0.92m ≤ 1.2m）
  const sackGeo = tracker.track(createScaledCylinder(0.28, 0.34, 0.32, 10, 0.6));
  const sacks = new InstancedMesh(sackGeo, burlapMat, 24);
  sacks.name = 'roastery_burlap_sacks';
  sacks.receiveShadow = true;
  sacks.frustumCulled = false;
  setStageRole(sacks, 'prop');
  for (let i = 0; i < 24; i++) {
    const cluster = Math.floor(i / 3);
    const layer = i % 3;
    const baseAngle = sectorCenterAngle(cluster) + (layer === 2 ? 0.21 : 0.16 + layer * 0.08);
    const r = 14.5 + (layer === 1 ? 0.55 : 0.15) + rng.range(-0.1, 0.1);
    const y = layer === 2 ? 0.46 : 0.16;
    const pose = ringPose(baseAngle, r);
    placeInstance(sacks, i, pose.x, y, pose.z, rng.range(0, Math.PI * 2), 1.05, 1.0, 0.82);
  }
  sacks.instanceMatrix.needsUpdate = true;
  root.add(sacks);

  // --- 3. 8 扇區 cameraOccluder（紅磚牆柱、黑鐵玻璃隔框、大型紅銅烘豆機、木質展示架與手寫豆單黑板） ---
  const occluders = new OccluderSectorBuilder('coffee_roastery');
  const fireboxMats: MeshStandardMaterial[] = [];

  for (let s = 0; s < OCCLUDER_SECTOR_COUNT; s++) {
    const theta = sectorCenterAngle(s);
    const pier = ringPose(theta - 0.18, 18.2);
    // 復古紅磚承重牆柱（高 10.2m）
    occluders.addGeometry(
      s,
      'brick',
      transformGeo(createScaledBox(1.15, 10.2, 1.1, 2.0), pier.x, 5.1, pier.z, 0, pier.yaw, 0),
      { role: 'structure', castShadow: true },
    );

    // 黑鐵工業隔框（r = 18.8m，y = 0..8.4m）
    const frame = ringPose(theta + 0.1, 18.8);
    occluders.addGeometry(
      s,
      'iron',
      transformGeo(createScaledBox(2.6, 0.14, 0.16, 1.0), frame.x, 4.2, frame.z, 0, frame.yaw, 0),
      { role: 'structure' },
    );
    occluders.addGeometry(
      s,
      'iron',
      transformGeo(createScaledBox(2.6, 0.14, 0.16, 1.0), frame.x, 8.2, frame.z, 0, frame.yaw, 0),
      { role: 'structure' },
    );
    for (const ox of [-1.25, 0, 1.25]) {
      occluders.addGeometry(
        s,
        'iron',
        transformGeo(
          createScaledBox(0.12, 8.2, 0.16, 1.0),
          frame.x + frame.tx * ox,
          4.1,
          frame.z + frame.tz * ox,
          0,
          frame.yaw,
          0,
        ),
        { role: 'structure' },
      );
    }

    if (s === 1 || s === 5) {
      // 大型復古紅銅滾筒烘豆機與高排煙管（r = 16.4m）
      const roaster = ringPose(theta, 16.4);
      // 鑄鐵機座
      occluders.addGeometry(
        s,
        'iron',
        transformGeo(createScaledBox(2.1, 1.15, 1.45, 1.0), roaster.x, 0.575, roaster.z, 0, roaster.yaw, 0),
        { role: 'structure', castShadow: true },
      );
      // 拋光紅銅滾筒主體（軸線朝場心橫躺圓筒）
      const drumGeo = createScaledCylinder(0.76, 0.76, 2.05, 16, 1.0);
      drumGeo.rotateX(Math.PI / 2);
      occluders.addGeometry(
        s,
        'copper',
        transformGeo(drumGeo, roaster.x, 1.85, roaster.z, 0, roaster.yaw, 0),
        { role: 'structure', castShadow: true },
      );
      // 頂部進豆漏斗與排煙銅管（直達 y = 9.8m）
      occluders.addGeometry(
        s,
        'copper',
        transformGeo(createScaledCylinder(0.55, 0.24, 0.75, 12, 0.8), roaster.x, 2.95, roaster.z),
        { role: 'structure' },
      );
      occluders.addGeometry(
        s,
        'copper',
        transformGeo(
          createScaledCylinder(0.22, 0.22, 7.2, 12, 1.5),
          roaster.x + roaster.cos * 0.55,
          6.2,
          roaster.z + roaster.sin * 0.55,
        ),
        { role: 'structure' },
      );
      // 觀火窗自發光爐火面
      occluders.addGeometry(
        s,
        'firebox',
        transformGeo(
          createScaledBox(0.54, 0.32, 0.08, 0.4),
          roaster.x - roaster.cos * 1.04,
          1.72,
          roaster.z - roaster.sin * 1.04,
          0,
          roaster.yaw,
          0,
        ),
        { role: 'prop' },
      );
    } else if (s % 2 === 0) {
      // 吧台後方木質烘焙展示架與黑板產區豆單（r = 16.9m）
      const shelf = ringPose(theta, 16.95);
      for (const ox of [-1.45, 0, 1.45]) {
        occluders.addGeometry(
          s,
          'iron',
          transformGeo(
            createScaledBox(0.1, 3.8, 0.52, 1.0),
            shelf.x + shelf.tx * ox,
            1.9,
            shelf.z + shelf.tz * ox,
            0,
            shelf.yaw,
            0,
          ),
          { role: 'prop' },
        );
      }
      for (const sy of [1.1, 1.85, 2.6, 3.35]) {
        occluders.addGeometry(
          s,
          'wood',
          transformGeo(createScaledBox(3.0, 0.08, 0.5, 1.0), shelf.x, sy, shelf.z, 0, shelf.yaw, 0),
          { role: 'prop' },
        );
      }
      occluders.addGeometry(
        s,
        'chalkboard',
        transformGeo(
          createScaledBox(2.35, 1.25, 0.06, 1.0),
          shelf.x - shelf.cos * 0.28,
          4.45,
          shelf.z - shelf.sin * 0.28,
          0,
          shelf.yaw,
          0,
        ),
        { role: 'prop' },
      );
    } else {
      // 扇區 3 與 7：紅銅咖啡生豆儲槽筒與鐵梯架
      const silo = ringPose(theta, 16.8);
      occluders.addGeometry(
        s,
        'copper',
        transformGeo(createScaledCylinder(0.72, 0.72, 4.4, 14, 1.2), silo.x, 3.4, silo.z),
        { role: 'structure', castShadow: true },
      );
      occluders.addGeometry(
        s,
        'copper',
        transformGeo(createScaledCylinder(0.72, 0.18, 0.9, 14, 1.0), silo.x, 0.75, silo.z),
        { role: 'structure' },
      );
      occluders.addGeometry(
        s,
        'iron',
        transformGeo(
          createScaledBox(1.55, 0.12, 1.55, 1.0),
          silo.x,
          1.25,
          silo.z,
          0,
          silo.yaw,
          0,
        ),
        { role: 'structure' },
      );
    }
  }

  occluders.build(
    root,
    (matKey) => {
      if (matKey === 'brick') {
        return mats.sectorOpaque({
          color: new Color('#9C5B42'),
          map: brickColor,
          normalMap: brickNormal,
          normalScale: normalScaleVec(0.85),
          roughnessMap: brickRough,
          roughness: 0.88,
          metalness: 0.02,
        });
      }
      if (matKey === 'copper') {
        return mats.sectorOpaque({
          color: new Color('#D98F60'),
          map: copperColor,
          normalMap: copperNormal,
          normalScale: normalScaleVec(0.4),
          roughnessMap: copperRough,
          metalnessMap: copperMetal,
          roughness: 0.3,
          metalness: 0.95,
        });
      }
      if (matKey === 'wood') {
        return mats.sectorOpaque({
          color: new Color('#85583A'),
          map: woodColor,
          normalMap: woodNormal,
          normalScale: normalScaleVec(0.55),
          roughnessMap: woodRough,
          roughness: 0.52,
          metalness: 0.04,
        });
      }
      if (matKey === 'chalkboard') {
        return mats.sectorOpaque({
          color: new Color('#FFFFFF'),
          map: chalkboardTex,
          emissive: new Color('#F2E4D2'),
          emissiveMap: chalkboardTex,
          emissiveIntensity: 0.32,
          roughness: 0.82,
          metalness: 0.02,
          side: DoubleSide,
        });
      }
      if (matKey === 'firebox') {
        const mat = mats.sectorOpaque({
          color: new Color('#3A180C'),
          emissive: new Color('#FF8A3D'),
          emissiveIntensity: 3.4,
          roughness: 0.3,
          metalness: 0.1,
        });
        fireboxMats.push(mat);
        return mat;
      }
      return mats.sectorOpaque({
        color: new Color('#292422'),
        map: steelColor,
        normalMap: steelNormal,
        normalScale: normalScaleVec(0.45),
        roughnessMap: steelRough,
        metalnessMap: steelMetal,
        roughness: 0.48,
        metalness: 0.86,
      });
    },
    tracker,
  );

  // --- 4. 外圍老紅磚圍牆（r = 21.2m，32 邊，弦中點 21.1m ≥ 20m） ---
  const outerWallGeo = tracker.track(createScaledCylinder(21.2, 21.2, 12.2, 32, 2.6, true));
  outerWallGeo.translate(0, 6.1, 0);
  const outerWall = new Mesh(outerWallGeo, outerBrickMat);
  outerWall.name = 'roastery_outer_brick_wall';
  outerWall.receiveShadow = true;
  setStageRole(outerWall, 'structure');
  root.add(outerWall);

  // --- 5. 挑高鋸齒天窗鋼梁、紅銅排煙總管與銅罩吊燈（所有頂點 y ≥ 9.2m） ---
  const roofBeamParts: BufferGeometry[] = [];
  for (const zPos of [-11, -5.5, 0, 5.5, 11]) {
    const span = Math.sqrt(Math.max(16, 20.8 * 20.8 - zPos * zPos)) * 2;
    roofBeamParts.push(transformGeo(createScaledBox(span, 0.34, 0.24, 2.2), 0, 10.6, zPos));
    roofBeamParts.push(transformGeo(createScaledBox(span, 0.22, 0.2, 2.2), 0, 12.1, zPos + 1.4));
  }
  const roofBeams = new Mesh(mergeAndDispose(roofBeamParts, tracker), castIronMat);
  roofBeams.name = 'roastery_sawtooth_beams';
  setStageRole(roofBeams, 'overhead');
  root.add(roofBeams);

  // 鋸齒天窗採光發光帶（y = 11.7..12.2m）
  const skyParts: BufferGeometry[] = [];
  for (const zPos of [-8.2, -2.7, 2.8, 8.3]) {
    skyParts.push(transformGeo(createScaledBox(26, 0.14, 1.9, 2.0), 0, 11.95, zPos, 0.35, 0, 0));
  }
  const skylights = new Mesh(mergeAndDispose(skyParts, tracker), skylightMat);
  skylights.name = 'roastery_skylight_strips';
  setStageRole(skylights, 'overhead');
  root.add(skylights);

  // 高空紅銅烘豆排煙總管（y = 9.75m）
  const ductParts: BufferGeometry[] = [
    transformGeo(createScaledCylinder(0.26, 0.26, 33, 12, 2.0), 0, 9.85, 0, 0, 0, Math.PI / 2),
    transformGeo(createScaledCylinder(0.22, 0.22, 33, 12, 2.0), 0, 10.25, 0, Math.PI / 2, 0, 0),
  ];
  const overheadDucts = new Mesh(mergeAndDispose(ductParts, tracker), copperMat);
  overheadDucts.name = 'roastery_overhead_copper_ducts';
  setStageRole(overheadDucts, 'overhead');
  root.add(overheadDucts);

  // 工業風銅罩吊燈（8 盞，支點 y = 11.25m，單擺最低點 ≥ 9.8m ≥ 9.0m）
  const pendantGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.018, 0.018, 0.92, 6, 0.4), 0, -0.46, 0),
      transformGeo(createScaledCylinder(0.11, 0.34, 0.34, 12, 0.6), 0, -1.08, 0),
      transformGeo(createScaledCylinder(0.07, 0.07, 0.1, 8, 0.3), 0, -1.24, 0),
    ],
    tracker,
  );
  const pendants = new InstancedMesh(pendantGeo, copperMat, 8);
  pendants.name = 'roastery_copper_pendants';
  pendants.frustumCulled = false;
  setStageRole(pendants, 'overhead');
  const lampPivots = [];
  for (let i = 0; i < 8; i++) {
    const pose = ringPose(sectorCenterAngle(i), i % 2 === 0 ? 4.8 : 8.4);
    lampPivots.push({ x: pose.x, y: LAMP_PIVOT_Y, z: pose.z, yaw: pose.yaw });
  }
  const pendantSwing = PendulumSwing.forInstances(pendants, lampPivots, {
    idleAmplitude: 0.016,
    maxAmplitude: 0.28,
    frequency: 0.48,
    damping: 0.82,
    seed: 873,
  });
  root.add(pendants);

  // --- 6. 遠景挑高紅磚夾層背景（backdrop，3D 距離 ≥ 28m ≥ 25m） ---
  const backdropGeo = tracker.track(new CylinderGeometry(28.5, 28.5, 16, 28, 1, true));
  backdropGeo.translate(0, 8, 0);
  const backdropWall = new Mesh(backdropGeo, backdropLoftMat);
  backdropWall.name = 'roastery_backdrop_loft';
  setStageRole(backdropWall, 'backdrop');
  root.add(backdropWall);

  // --- 7. 光影（1 午後陽光陰影主光 + 烘豆機觀火窗核心光 + 吧台暖黃吊燈次要光 = 3 動態光源；low = 2） ---
  const hemi = new HemisphereLight('#F2D8B8', '#3B2618', 0.48);
  hemi.name = 'roastery_hemisphere';
  root.add(hemi);

  const key = new DirectionalLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 2.65);
  key.name = 'roastery_key_skylight_sun';
  key.position.set(14, 22, -10);
  key.target.position.set(0, 0, 0);
  configureDirectionalShadow(key, opts.quality, 15);
  root.add(key, key.target);

  const fireGain = coreAccentGainForQuality(opts.quality);
  const firePose = ringPose(sectorCenterAngle(1), 14.9);
  const roasterFire = new PointLight('#FF8A3D', 125 * fireGain, 22, 2);
  roasterFire.name = 'roastery_roaster_fire_light';
  roasterFire.position.set(firePose.x, 1.75, firePose.z);
  root.add(roasterFire);

  const secondary = buildsSecondaryLights(opts.quality);
  let barPendantLight: PointLight | null = null;
  if (secondary) {
    const barPose = ringPose(sectorCenterAngle(0), 13.6);
    barPendantLight = new PointLight('#FFD284', 88, 20, 2);
    barPendantLight.name = 'roastery_bar_pendant_light';
    barPendantLight.position.set(barPose.x, 3.2, barPose.z);
    root.add(barPendantLight);
  }

  // --- 8. 環境動態粒子（蒸氣 300 + 光束烘焙粉塵 400 = high 700） ---
  const steam = new StageParticleEmitter({
    name: 'roastery_espresso_steam',
    behavior: 'steam',
    baseCount: 300,
    quality: opts.quality,
    size: 0.72,
    opacity: 0.3,
    texture: particleTex,
    origins: steamOrigins,
    seed: 8801,
    tracker,
  });

  const dustOrigins: ParticleOrigin[] = [];
  for (let i = 0; i < 6; i++) {
    const pose = ringPose((i / 6) * Math.PI * 2, 5.4);
    dustOrigins.push({ x: pose.x, y: 0.5, z: pose.z, spread: 3.6, height: 7.2 });
  }
  const dust = new StageParticleEmitter({
    name: 'roastery_sunbeam_dust',
    behavior: 'dust',
    baseCount: 400,
    quality: opts.quality,
    size: 0.14,
    opacity: 0.24,
    texture: particleTex,
    origins: dustOrigins,
    seed: 8802,
    tracker,
    tint: [1.0, 0.88, 0.68],
  });
  root.add(steam.points, dust.points);

  // --- 9. PMREM 環境場景（溫暖紅磚工業風 Loft + 天窗日光 + 紅銅暖光） ---
  const envScene = createEnvScene({
    roomColor: '#523426',
    roomIntensity: 0.55,
    floorColor: '#7A5134',
    floorIntensity: 0.5,
    ceilingColor: '#4A362B',
    ceilingIntensity: 0.6,
    panels: [
      { position: [2, 6.6, -2], rotation: [Math.PI / 2, 0, 0], size: [12, 6], color: kelvinToColor(4500), intensity: 3.2 },
      { position: [8.8, 1.5, 4.5], rotation: [0, -Math.PI * 0.65, 0], size: [4, 2.2], color: '#FF8A3D', intensity: 2.8 },
      { position: [-8.6, 2.6, 0], rotation: [0, Math.PI / 2, 0], size: [7, 2.2], color: '#FFD89E', intensity: 1.9 },
    ],
  });

  // --- 10. 執行動態與戰鬥事件反應（零每幀配置） ---
  let elapsed = 0;
  let koSurge = 0;
  let roastBoost = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 0.55);
    roastBoost = Math.max(0, roastBoost - dt * 1.4);

    // 冷卻盤攪拌臂緩慢平穩轉動（取模歸零避免長時浮點累積）
    const stirSpeed = 0.85 + koSurge * 1.6 + roastBoost * 0.6;
    const twoPi = Math.PI * 2;
    for (let i = 0; i < stirArms.length; i++) {
      stirArms[i]!.rotation.y = (stirArms[i]!.rotation.y + dt * (i === 0 ? stirSpeed : -stirSpeed * 0.9)) % twoPi;
    }

    // 烘豆機觀火窗火勢呼吸
    const fireBreath = 0.86 + Math.sin(elapsed * 2.4) * 0.14 + Math.cos(elapsed * 6.3) * 0.06;
    roasterFire.intensity = 125 * fireGain * fireBreath * (1 + koSurge * 0.9 + roastBoost * 0.35);
    const fireboxGlow = 3.1 * fireBreath + koSurge * 2.4 + roastBoost * 0.8;
    for (let i = 0; i < fireboxMats.length; i++) {
      fireboxMats[i]!.emissiveIntensity = fireboxGlow;
    }

    if (barPendantLight) {
      barPendantLight.intensity = 86 + Math.sin(elapsed * 1.8) * 6 + koSurge * 48;
    }

    pendantSwing.update(dt);
    steam.update(dt);
    dust.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const s = e.feedback.strength === 'ultimate' ? 1.0 : e.feedback.strength === 'heavy' ? 0.65 : 0.3;
      pendantSwing.impulse(s);
      steam.triggerBurst(s * 0.85);
      dust.triggerBurst(s * 0.8);
      roastBoost = Math.min(1, roastBoost + s * 0.45);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      pendantSwing.impulse(0.85);
      steam.triggerBurst(1.1);
      dust.triggerBurst(1.0);
      roastBoost = 0.85;
    } else if (e.type === 'ko') {
      koSurge = 1.8;
      roastBoost = 1.0;
      pendantSwing.impulse(1.0);
      steam.triggerBurst(1.8);
      dust.triggerBurst(1.6);
    }
  };

  return {
    root,
    envScene,
    background: new Color('#36261E'),
    fog: new FogExp2(spec.fog.color, spec.fog.density),
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
