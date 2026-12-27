import {
  BackSide,
  CircleGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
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
  TorusGeometry,
  Vector3,
  type BufferGeometry,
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
  configureDirectionalShadow,
  coreAccentGainForQuality,
  kelvinToColor,
} from './common/lighting';
import { MaterialLibrary, normalScaleVec } from './common/materials';
import { OccluderSectorBuilder, sectorIndexForAngle } from './common/occluders';
import { StageParticleEmitter, type ParticleOrigin } from './common/particles';
import { ResourceTracker } from './common/resources';
import { createRng } from './common/rng';
import {
  createDrillBoundaryTexture,
  createPuddleRoughnessTexture,
  createSoftParticleTexture,
  createWarehouseSkyTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

export function buildWarehouseStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.warehouse;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(2002);

  const root = new Group();
  root.name = 'stage:warehouse';

  // --- 離線 CC0 PBR 貼圖 ---
  const concreteColor = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/color.jpg', 'srgb');
  const concreteNormal = loadStageNormal(opts.textures, tracker, 'shared/concrete_industrial/normal.jpg', opts.quality);
  const concreteRough = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/roughness.jpg', 'linear');

  const rustColor = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/color.jpg', 'srgb');
  const rustNormal = loadStageNormal(opts.textures, tracker, 'shared/rust_steel/normal.jpg', opts.quality);
  const rustRough = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/roughness.jpg', 'linear');
  const rustMetal = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/metalness.jpg', 'linear');

  const brickColor = loadStageTexture(opts.textures, tracker, 'warehouse/brick_wall/color.jpg', 'srgb');
  const brickNormal = loadStageNormal(opts.textures, tracker, 'warehouse/brick_wall/normal.jpg', opts.quality);
  const brickRough = loadStageTexture(opts.textures, tracker, 'warehouse/brick_wall/roughness.jpg', 'linear');

  const woodColor = loadStageTexture(opts.textures, tracker, 'warehouse/charred_wood/color.jpg', 'srgb');
  const woodNormal = loadStageNormal(opts.textures, tracker, 'warehouse/charred_wood/normal.jpg', opts.quality);
  const woodRough = loadStageTexture(opts.textures, tracker, 'warehouse/charred_wood/roughness.jpg', 'linear');

  // --- 程序化輔助貼圖 ---
  const drillBoundaryTex = createDrillBoundaryTexture(tracker, 202);
  const puddleMaskTex = createPuddleRoughnessTexture(tracker, 209, {
    dryRoughness: 0.72,
    wetRoughness: 0.05,
    threshold: 0.44,
  });
  const skyTex = createWarehouseSkyTexture(tracker, 205);
  const particleTex = createSoftParticleTexture(tracker);

  // --- 共用 PBR 材質 ---
  const floorMat = mats.standard('wh_floor', {
    color: new Color('#585554'),
    map: concreteColor,
    normalMap: concreteNormal,
    normalScale: normalScaleVec(0.85),
    roughnessMap: concreteRough,
    roughness: 0.86,
    metalness: 0.04,
  });

  const puddleMat = mats.standard('wh_puddle', {
    color: new Color('#24272D'),
    normalMap: concreteNormal,
    normalScale: normalScaleVec(0.08),
    roughnessMap: puddleMaskTex,
    roughness: 1.0,
    metalness: 0.16,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const boundaryMat = mats.standard('wh_boundary', {
    map: drillBoundaryTex,
    roughness: 0.84,
    metalness: 0.02,
  });

  const rustSteelMat = mats.standard('wh_rust_steel', {
    color: new Color('#856556'),
    map: rustColor,
    normalMap: rustNormal,
    normalScale: normalScaleVec(0.75),
    roughnessMap: rustRough,
    metalnessMap: rustMetal,
    roughness: 0.75,
    metalness: 0.7,
  });

  const charredWoodMat = mats.standard('wh_charred_wood', {
    color: new Color('#2F2622'),
    map: woodColor,
    normalMap: woodNormal,
    normalScale: normalScaleVec(0.9),
    roughnessMap: woodRough,
    roughness: 0.98,
    metalness: 0.02,
  });

  const emberBedMat = mats.standard('wh_ember_bed', {
    color: new Color('#240B06'),
    emissive: new Color('#FF4500'),
    emissiveIntensity: 4.2,
    roughness: 0.95,
    metalness: 0.0,
  });

  const hydrantRedMat = mats.standard('wh_hydrant_red', {
    color: new Color('#B81D18'),
    roughness: 0.34,
    metalness: 0.45,
  });

  const outerBrickMat = mats.standard('wh_outer_brick', {
    color: new Color('#8F4A3A'),
    map: brickColor,
    normalMap: brickNormal,
    normalScale: normalScaleVec(0.95),
    roughnessMap: brickRough,
    roughness: 0.9,
    metalness: 0.02,
    side: BackSide,
  });

  const chimneyBackdropMat = mats.standard('wh_chimney_backdrop', {
    color: new Color('#1D1719'),
    roughness: 0.95,
    metalness: 0.1,
  });

  // --- 1. 混凝土地面 + 褪色演練邊界 + 積水面 ---
  const arena = createArenaFloorAndBoundary({
    outerRadius: 21.2,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 3.2,
    boundaryRepeats: 28,
    tracker,
  });
  root.add(arena.group);

  // 淺積水面（r = 0.05 鏡面火光反射，y = 0.0007 ∈ [-0.5, 0.001]）
  const puddleGeo = tracker.track(new CircleGeometry(1, 22));
  puddleGeo.rotateX(-Math.PI / 2);
  const puddleCount = 10;
  const puddleInst = new InstancedMesh(puddleGeo, puddleMat, puddleCount);
  puddleInst.name = 'warehouse_floor_puddles';
  setStageRole(puddleInst, 'floor');

  const tmpM = new Matrix4();
  const tmpP = new Vector3();
  const tmpQ = new Quaternion();
  const tmpE = new Euler();
  const tmpS = new Vector3();

  for (let i = 0; i < puddleCount; i++) {
    const a = (i / puddleCount) * Math.PI * 2 + rng.range(-0.2, 0.2);
    const r = rng.range(2.6, 10.2);
    tmpP.set(Math.cos(a) * r, 0.0007, Math.sin(a) * r);
    tmpE.set(0, rng.range(0, Math.PI * 2), 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(rng.range(0.9, 2.0), 1, rng.range(0.75, 1.75));
    tmpM.compose(tmpP, tmpQ, tmpS);
    puddleInst.setMatrixAt(i, tmpM);
  }
  puddleInst.instanceMatrix.needsUpdate = true;
  root.add(puddleInst);

  // --- 2. 低矮演練物件（12.8 ≤ r < 20，所有頂點 y ≤ 1.15m） ---
  // 4 座消防演練燃燒槽
  const troughGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(2.8, 0.62, 0.14, 1.5), 0, 0.31, -0.78),
      transformGeo(createScaledBox(2.8, 0.62, 0.14, 1.5), 0, 0.31, 0.78),
      transformGeo(createScaledBox(0.14, 0.62, 1.42, 1.5), -1.33, 0.31, 0),
      transformGeo(createScaledBox(0.14, 0.62, 1.42, 1.5), 1.33, 0.31, 0),
      transformGeo(createScaledBox(2.6, 0.12, 1.44, 1.5), 0, 0.06, 0),
    ],
    tracker,
  );
  const troughInst = new InstancedMesh(troughGeo, rustSteelMat, 4);
  troughInst.name = 'warehouse_burn_troughs';
  troughInst.receiveShadow = true;
  setStageRole(troughInst, 'prop');

  const emberGeo = tracker.track(createScaledBox(2.46, 0.22, 1.32, 1.2));
  const emberInst = new InstancedMesh(emberGeo, emberBedMat, 4);
  emberInst.name = 'warehouse_burn_embers';
  setStageRole(emberInst, 'prop');

  const emberOrigins: ParticleOrigin[] = [];
  const smokeOrigins: ParticleOrigin[] = [];
  const troughAngles = [0.22, Math.PI * 0.55, Math.PI * 1.15, Math.PI * 1.65];

  for (let i = 0; i < 4; i++) {
    const a = troughAngles[i]!;
    const r = 14.35;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    const yaw = Math.atan2(-x, -z);
    tmpE.set(0, yaw, 0);
    tmpQ.setFromEuler(tmpE);
    tmpP.set(x, 0, z);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    troughInst.setMatrixAt(i, tmpM);

    tmpP.set(x, 0.34, z);
    tmpM.compose(tmpP, tmpQ, tmpS);
    emberInst.setMatrixAt(i, tmpM);

    emberOrigins.push({ x, y: 0.55, z, spread: 1.0 });
    smokeOrigins.push({ x, y: 0.85, z, spread: 1.8 });
  }
  troughInst.instanceMatrix.needsUpdate = true;
  emberInst.instanceMatrix.needsUpdate = true;
  root.add(troughInst, emberInst);

  // 額外低空濃煙散布點沿外環均勻分布
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    smokeOrigins.push({ x: Math.cos(a) * 15.2, y: 0.65, z: Math.sin(a) * 15.2, spread: 2.2 });
    emberOrigins.push({ x: Math.cos(a) * 13.8, y: 0.4, z: Math.sin(a) * 13.8, spread: 2.4 });
  }

  // 燒焦木棧板與翻倒木箱（18 組，頂面 ≤ 1.05m）
  const palletGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(1.3, 0.05, 0.24, 1.2), 0, 0.14, -0.42),
      transformGeo(createScaledBox(1.3, 0.05, 0.24, 1.2), 0, 0.14, 0),
      transformGeo(createScaledBox(1.3, 0.05, 0.24, 1.2), 0, 0.14, 0.42),
      transformGeo(createScaledBox(0.14, 0.11, 1.1, 1.2), -0.54, 0.055, 0),
      transformGeo(createScaledBox(0.14, 0.11, 1.1, 1.2), 0, 0.055, 0),
      transformGeo(createScaledBox(0.14, 0.11, 1.1, 1.2), 0.54, 0.055, 0),
    ],
    tracker,
  );
  const palletCount = 18;
  const palletInst = new InstancedMesh(palletGeo, charredWoodMat, palletCount);
  palletInst.name = 'warehouse_charred_pallets';
  palletInst.receiveShadow = true;
  setStageRole(palletInst, 'prop');
  for (let i = 0; i < palletCount; i++) {
    const a = (i / palletCount) * Math.PI * 2 + 0.12;
    const r = 14.4 + (i % 3) * 1.15;
    const stackH = (i % 3) * 0.18;
    tmpP.set(Math.cos(a) * r, stackH, Math.sin(a) * r);
    tmpE.set(0, rng.range(0, Math.PI * 2), 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    palletInst.setMatrixAt(i, tmpM);
  }
  palletInst.instanceMatrix.needsUpdate = true;
  root.add(palletInst);

  // 紅色烤漆消防栓與水帶捲盤（6 組，頂面 y = 1.02m ≤ 1.2m）
  const hydrantGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.16, 0.19, 0.78, 12, 0.8), 0, 0.39, 0),
      transformGeo(createScaledCylinder(0.12, 0.17, 0.16, 12, 0.8), 0, 0.86, 0),
      transformGeo(createScaledCylinder(0.05, 0.05, 0.08, 8, 0.5), 0, 0.98, 0),
      transformGeo(createScaledCylinder(0.06, 0.06, 0.42, 8, 0.5), 0, 0.56, 0, 0, 0, Math.PI / 2),
      // 旁邊的水帶捲盤
      transformGeo(new TorusGeometry(0.24, 0.06, 8, 16), 0.55, 0.32, 0),
      transformGeo(createScaledBox(0.12, 0.55, 0.14, 0.8), 0.55, 0.275, -0.08),
    ],
    tracker,
  );
  const hydrantInst = new InstancedMesh(hydrantGeo, hydrantRedMat, 6);
  hydrantInst.name = 'warehouse_fire_hydrants';
  setStageRole(hydrantInst, 'prop');
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.42;
    const r = 13.75;
    tmpP.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    tmpE.set(0, Math.atan2(-Math.cos(a), -Math.sin(a)), 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    hydrantInst.setMatrixAt(i, tmpM);
  }
  hydrantInst.instanceMatrix.needsUpdate = true;
  root.add(hydrantInst);

  // 傾倒貨架（低矮金屬殘骸，y ≤ 0.95m）
  const fallenRackGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(3.1, 0.08, 0.08, 1.5), 0, 0.12, -0.45),
      transformGeo(createScaledBox(3.1, 0.08, 0.08, 1.5), 0, 0.12, 0.45),
      transformGeo(createScaledBox(3.1, 0.08, 0.08, 1.5), 0, 0.72, -0.42),
      transformGeo(createScaledBox(3.1, 0.08, 0.08, 1.5), 0, 0.72, 0.42),
      transformGeo(createScaledBox(0.08, 0.68, 0.96, 1.2), -1.45, 0.42, 0),
      transformGeo(createScaledBox(0.08, 0.68, 0.96, 1.2), 0, 0.42, 0),
      transformGeo(createScaledBox(0.08, 0.68, 0.96, 1.2), 1.45, 0.42, 0),
    ],
    tracker,
  );
  const fallenRackInst = new InstancedMesh(fallenRackGeo, rustSteelMat, 4);
  fallenRackInst.name = 'warehouse_toppled_racks';
  setStageRole(fallenRackInst, 'prop');
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.85;
    const r = 15.8;
    tmpP.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    tmpE.set(0, a + 0.4, 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    fallenRackInst.setMatrixAt(i, tmpM);
  }
  fallenRackInst.instanceMatrix.needsUpdate = true;
  root.add(fallenRackInst);

  // --- 3. 外環高建築（12.8–20m，8 扇區 cameraOccluder + 獨立材質）：紅磚壁柱、鏽蝕工字鋼柱、半開捲門、貨架、警示燈座 ---
  const occluders = new OccluderSectorBuilder('warehouse');

  for (let s = 0; s < 8; s++) {
    const theta = (s + 0.5) * (Math.PI / 4);
    const secIdx = sectorIndexForAngle(theta);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const yaw = Math.atan2(-cosT, -sinT);
    const tx = -sinT;
    const tz = cosT;

    // 鏽蝕工字鋼主柱（r = 15.6m，y = 0..10.2m）
    const colR = 15.6;
    const colParts = createIBeamParts(10.2, 0.46, 0.44, 0.06, 0.07, 2.0);
    for (const part of colParts) {
      transformGeo(part, cosT * colR, 5.1, sinT * colR, 0, yaw, Math.PI / 2);
      occluders.addGeometry(secIdx, 'rust', part, { role: 'structure' });
    }

    // 外環紅磚隔牆段與扶壁柱（r = 18.6m，y = 0..8.6m，分段弦中點 ≥ 18.1m）
    const brickR = 18.6;
    const buttress = transformGeo(
      createScaledBox(1.4, 9.4, 0.85, 2.2),
      cosT * (brickR - 0.35),
      4.7,
      sinT * (brickR - 0.35),
      0,
      yaw,
      0,
    );
    occluders.addGeometry(secIdx, 'brick', buttress, { role: 'structure' });

    if (s === 0 || s === 4) {
      // 半開捲門門框與半拉鐵捲門
      const doorFrameL = transformGeo(
        createScaledBox(0.55, 6.2, 0.55, 1.8),
        cosT * 18.2 - tx * 2.5,
        3.1,
        sinT * 18.2 - tz * 2.5,
        0,
        yaw,
        0,
      );
      const doorFrameR = transformGeo(
        createScaledBox(0.55, 6.2, 0.55, 1.8),
        cosT * 18.2 + tx * 2.5,
        3.1,
        sinT * 18.2 + tz * 2.5,
        0,
        yaw,
        0,
      );
      const shutter = transformGeo(
        createScaledBox(4.8, 2.8, 0.14, 1.8),
        cosT * 18.2,
        4.6,
        sinT * 18.2,
        0,
        yaw,
        0,
      );
      occluders.addGeometry(secIdx, 'rust', doorFrameL, { role: 'structure' });
      occluders.addGeometry(secIdx, 'rust', doorFrameR, { role: 'structure' });
      occluders.addGeometry(secIdx, 'rust', shutter, { role: 'structure' });

      // 緊急出口燈箱（綠色自發光）
      const exitSign = transformGeo(
        createScaledBox(0.75, 0.28, 0.1, 0.8),
        cosT * 17.85,
        6.55,
        sinT * 17.85,
        0,
        yaw,
        0,
      );
      occluders.addGeometry(secIdx, 'exit_sign', exitSign, { role: 'prop' });
    } else {
      // 倉庫高層鋼架貨架（r = 17.3m，y = 0..4.8m）
      const rackR = 17.3;
      for (const ox of [-1.7, 0, 1.7]) {
        const post = transformGeo(
          createScaledBox(0.14, 4.8, 0.95, 1.6),
          cosT * rackR + tx * ox,
          2.4,
          sinT * rackR + tz * ox,
          0,
          yaw,
          0,
        );
        occluders.addGeometry(secIdx, 'rust', post, { role: 'prop' });
      }
      for (const ry of [1.4, 2.8, 4.2]) {
        const shelf = transformGeo(
          createScaledBox(3.55, 0.1, 0.92, 1.6),
          cosT * rackR,
          ry,
          sinT * rackR,
          0,
          yaw,
          0,
        );
        occluders.addGeometry(secIdx, 'rust', shelf, { role: 'prop' });
      }
    }

    // 扇區 1 與 5 裝設旋轉警示燈燈座與發光罩
    if (s === 1 || s === 5) {
      const mount = transformGeo(
        createScaledBox(0.32, 0.24, 0.42, 0.8),
        cosT * 15.1,
        4.15,
        sinT * 15.1,
        0,
        yaw,
        0,
      );
      occluders.addGeometry(secIdx, 'rust', mount, { role: 'prop' });
      const beaconKey = s === 1 ? 'beacon_red' : 'beacon_amber';
      const dome = transformGeo(
        new CylinderGeometry(0.16, 0.18, 0.28, 12),
        cosT * 14.92,
        4.4,
        sinT * 14.92,
      );
      occluders.addGeometry(secIdx, beaconKey, dome, { role: 'prop' });
    }
  }

  const beaconMaterials: MeshStandardMaterial[] = [];

  occluders.build(
    root,
    (matKey) => {
      if (matKey === 'brick') {
        return mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#964B3A'),
              map: brickColor,
              normalMap: brickNormal,
              normalScale: normalScaleVec(0.95),
              roughnessMap: brickRough,
              roughness: 0.9,
              metalness: 0.02,
            }),
        );
      }
      if (matKey === 'exit_sign') {
        return mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#1D6B3C'),
              emissive: new Color('#2EE87B'),
              emissiveIntensity: 2.6,
              roughness: 0.3,
              metalness: 0.1,
            }),
        );
      }
      if (matKey === 'beacon_red' || matKey === 'beacon_amber') {
        const isRed = matKey === 'beacon_red';
        const mat = mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color(isRed ? '#8A1008' : '#8A5208'),
              emissive: new Color(isRed ? '#FF1F00' : '#FFAA00'),
              emissiveIntensity: 3.5,
              roughness: 0.2,
              metalness: 0.1,
            }),
        );
        beaconMaterials.push(mat);
        return mat;
      }
      return mats.createIndependent(
        () =>
          new MeshStandardMaterial({
            color: new Color('#856556'),
            map: rustColor,
            normalMap: rustNormal,
            normalScale: normalScaleVec(0.75),
            roughnessMap: rustRough,
            metalnessMap: rustMetal,
            roughness: 0.75,
            metalness: 0.7,
          }),
      );
    },
    tracker,
  );

  // --- 4. 外圍高紅磚牆（r = 21.1m，32 邊，弦中點 ≥ 20.9m） ---
  const outerWallGeo = tracker.track(createScaledCylinder(21.1, 21.1, 11.4, 32, 2.6, true));
  outerWallGeo.translate(0, 5.7, 0);
  const outerWallMesh = new Mesh(outerWallGeo, outerBrickMat);
  outerWallMesh.name = 'warehouse_outer_brick_wall';
  outerWallMesh.receiveShadow = true;
  setStageRole(outerWallMesh, 'structure');
  root.add(outerWallMesh);

  // --- 5. 高處鋼桁架屋頂與破損採光天窗（所有頂點 y ≥ 9.35m） ---
  const trussParts: BufferGeometry[] = [];
  for (const zPos of [-12, -6, 0, 6, 12]) {
    const chordLen = Math.sqrt(Math.max(16, 20.8 * 20.8 - zPos * zPos)) * 2;
    // 下弦鋼梁（底面 y = 9.45m ≥ 9.0m）
    for (const part of createIBeamParts(chordLen, 0.32, 0.28, 0.05, 0.05, 2.5)) {
      trussParts.push(transformGeo(part, 0, 9.65, zPos));
    }
    // 上弦鋼梁（y = 11.15m）
    trussParts.push(transformGeo(createScaledBox(chordLen, 0.24, 0.26, 2.5), 0, 11.15, zPos));
    // 桁架斜撐
    const bays = Math.max(4, Math.floor(chordLen / 4.2));
    const step = chordLen / bays;
    for (let b = 0; b < bays; b++) {
      const bx = -chordLen / 2 + (b + 0.5) * step;
      const tilt = b % 2 === 0 ? 0.52 : -0.52;
      trussParts.push(transformGeo(createScaledBox(0.14, 1.55, 0.14, 1.5), bx, 10.4, zPos, 0, 0, tilt));
    }
  }
  // 部分破損屋頂鋼板（中央保留大塊破損天窗透出暗紅夜空與月光）
  for (const sx of [-13.5, 13.5]) {
    trussParts.push(transformGeo(createScaledBox(8.5, 0.12, 34.0, 3.0), sx, 11.4, 0));
  }
  trussParts.push(transformGeo(createScaledBox(19.0, 0.12, 8.2, 3.0), 0, 11.4, -14.2));
  trussParts.push(transformGeo(createScaledBox(19.0, 0.12, 7.2, 3.0), 0, 11.4, 14.8));

  const roofMesh = new Mesh(mergeAndDispose(trussParts, tracker), rustSteelMat);
  roofMesh.name = 'warehouse_overhead_truss_roof';
  setStageRole(roofMesh, 'overhead');
  root.add(roofMesh);

  // --- 6. 遠景工業煙囪剪影（backdrop，3D 距離 ≥ 34m ≥ 25m） ---
  const chimneyGeo = tracker.track(new CylinderGeometry(1.1, 1.8, 22, 10));
  const chimneyInst = new InstancedMesh(chimneyGeo, chimneyBackdropMat, 6);
  chimneyInst.name = 'warehouse_backdrop_chimneys';
  setStageRole(chimneyInst, 'backdrop');
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.35;
    const r = 38 + (i % 2) * 9;
    tmpP.set(Math.cos(a) * r, 11, Math.sin(a) * r);
    tmpE.set(0, 0, 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 0.85 + (i % 3) * 0.2, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    chimneyInst.setMatrixAt(i, tmpM);
  }
  chimneyInst.instanceMatrix.needsUpdate = true;
  root.add(chimneyInst);

  // --- 7. 光影（1 斜射月光陰影主光 + 1 燃燒槽火光 + 2 旋轉警示聚光 = 4 動態光源） ---
  const hemi = new HemisphereLight('#5F738C', '#2B1912', 0.42);
  hemi.name = 'warehouse_hemisphere_fill';
  root.add(hemi);

  const keyLight = new DirectionalLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 2.3);
  keyLight.name = 'warehouse_key_moonlight';
  keyLight.position.set(-14, 22, -10);
  keyLight.target.position.set(0, 0, 0);
  configureDirectionalShadow(keyLight, opts.quality, 15);
  root.add(keyLight, keyLight.target);

  // low 畫質：只保留陰影主光 + 燃燒槽火光（核心氛圍光，強度補償）；雙旋轉警示聚光省略（警示燈發光材質仍脈動）
  const secondaryLights = buildsSecondaryLights(opts.quality);
  const fireGain = coreAccentGainForQuality(opts.quality);

  const burnPitLight = new PointLight('#FF4500', 165 * fireGain, 24, 2);
  burnPitLight.name = 'warehouse_burn_pit_light';
  burnPitLight.position.set(Math.cos(troughAngles[0]!) * 13.8, 1.45, Math.sin(troughAngles[0]!) * 13.8);
  root.add(burnPitLight);

  let beaconRedSpot: SpotLight | null = null;
  let beaconAmberSpot: SpotLight | null = null;
  if (secondaryLights) {
    const beacon1Angle = 1.5 * (Math.PI / 4);
    beaconRedSpot = new SpotLight('#FF1F00', 280, 32, Math.PI / 5.2, 0.65, 2);
    beaconRedSpot.name = 'warehouse_warning_spot_red';
    beaconRedSpot.position.set(Math.cos(beacon1Angle) * 14.7, 4.4, Math.sin(beacon1Angle) * 14.7);
    beaconRedSpot.target.position.set(0, 0.5, 0);
    root.add(beaconRedSpot, beaconRedSpot.target);

    const beacon2Angle = 5.5 * (Math.PI / 4);
    beaconAmberSpot = new SpotLight('#FFB000', 260, 32, Math.PI / 5.2, 0.65, 2);
    beaconAmberSpot.name = 'warehouse_warning_spot_amber';
    beaconAmberSpot.position.set(Math.cos(beacon2Angle) * 14.7, 4.4, Math.sin(beacon2Angle) * 14.7);
    beaconAmberSpot.target.position.set(0, 0.5, 0);
    root.add(beaconAmberSpot, beaconAmberSpot.target);
  }

  // --- 8. 環境動態粒子（high 合計 1100 ≤ 1500） ---
  const emberEmitter = new StageParticleEmitter({
    name: 'warehouse_embers',
    behavior: 'embers',
    baseCount: 520,
    quality: opts.quality,
    size: 0.24,
    opacity: 0.92,
    texture: particleTex,
    origins: emberOrigins,
    seed: 2021,
    tracker,
  });
  const smokeEmitter = new StageParticleEmitter({
    name: 'warehouse_low_smoke',
    behavior: 'smoke',
    baseCount: 580,
    quality: opts.quality,
    size: 2.1,
    opacity: 0.34,
    texture: particleTex,
    origins: smokeOrigins,
    seed: 2022,
    tracker,
  });
  root.add(emberEmitter.points, smokeEmitter.points);

  // --- 9. PMREM 環境場景（低照度冷灰 + 單側強烈橘紅火光面板） ---
  const envScene = createEnvScene({
    roomColor: '#1E232B',
    roomIntensity: 0.45,
    floorColor: '#1A1615',
    floorIntensity: 0.35,
    ceilingColor: '#1A202B',
    ceilingIntensity: 0.4,
    panels: [
      // 破損天窗冷色月光縫
      { position: [-2, 6.7, -1], rotation: [Math.PI / 2, 0, 0], size: [5, 11], color: kelvinToColor(5000), intensity: 2.0 },
      // 單側燃燒槽強烈橘紅火光
      { position: [9.6, -1.6, 2], rotation: [0, -Math.PI / 2, 0], size: [12, 4.2], color: '#FF4E0A', intensity: 3.4 },
      // 遠側微弱琥珀警示燈反光
      { position: [-9.6, 1.5, -3], rotation: [0, Math.PI / 2, 0], size: [6, 2.5], color: '#FF9814', intensity: 1.4 },
    ],
  });

  // --- 10. 執行動態與戰鬥事件反應 ---
  let elapsed = 0;
  let beaconPhase = 0;
  let puddleRipple = 0;
  let koAlert = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koAlert = Math.max(0, koAlert - dt * 0.9);
    puddleRipple = Math.max(0, puddleRipple - dt * 1.6);

    const spinRate = 2.1 + koAlert * 2.8;
    beaconPhase += dt * spinRate;

    // 雙旋轉警示燈光束掃過場地濃煙
    const rSweep = 11.5;
    if (beaconRedSpot) {
      beaconRedSpot.target.position.set(
        Math.cos(beaconPhase) * rSweep,
        0.8 + Math.sin(beaconPhase * 2) * 0.4,
        Math.sin(beaconPhase) * rSweep,
      );
    }
    if (beaconAmberSpot) {
      beaconAmberSpot.target.position.set(
        Math.cos(-beaconPhase + 1.8) * rSweep,
        0.8 + Math.cos(beaconPhase * 2) * 0.4,
        Math.sin(-beaconPhase + 1.8) * rSweep,
      );
    }

    const fireFlicker = 1 + Math.sin(elapsed * 11.7) * 0.18 + Math.cos(elapsed * 24.1) * 0.09;
    burnPitLight.intensity = 165 * fireFlicker * (1 + koAlert * 0.35) * fireGain;
    emberBedMat.emissiveIntensity = 4.0 * fireFlicker;

    const beaconPulse = 2.8 + 1.6 * Math.abs(Math.sin(beaconPhase * 1.5)) + koAlert * 2.0;
    for (const bm of beaconMaterials) {
      bm.emissiveIntensity = beaconPulse;
    }

    // 積水面隨重擊泛起微幅粗糙度／法線漣漪
    puddleMat.normalScale.setScalar(0.08 + puddleRipple * 0.38);

    emberEmitter.update(dt);
    smokeEmitter.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const s = e.feedback.strength === 'ultimate' ? 1.5 : e.feedback.strength === 'heavy' ? 1.0 : 0.35;
      puddleRipple = Math.min(1.0, puddleRipple + s * 0.65);
      emberEmitter.triggerBurst(s * 1.1);
      smokeEmitter.triggerBurst(s * 0.6);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      puddleRipple = 1.0;
      emberEmitter.triggerBurst(1.4);
      smokeEmitter.triggerBurst(1.0);
    } else if (e.type === 'ko') {
      koAlert = 2.5;
      puddleRipple = 1.0;
      emberEmitter.triggerBurst(2.2);
      smokeEmitter.triggerBurst(1.5);
    }
  };

  const fog = new FogExp2(spec.fog.color, spec.fog.density);

  return {
    root,
    envScene,
    background: skyTex,
    fog,
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
