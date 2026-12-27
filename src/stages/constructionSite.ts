import {
  BoxGeometry,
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
  MeshBasicMaterial,
  MeshStandardMaterial,
  PointLight,
  Quaternion,
  RingGeometry,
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
  createCityWindowTexture,
  createHazardStripeTexture,
  createNightSkyEquirectTexture,
  createSafetyNetTexture,
  createSoftParticleTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

interface TrafficCar {
  radius: number;
  angle: number;
  speed: number;
  y: number;
  scaleX: number;
}

export function buildConstructionSiteStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.construction_site;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(4004);

  const root = new Group();
  root.name = 'stage:construction_site';

  // --- 離線 CC0 PBR 貼圖 ---
  const concreteColor = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/color.jpg', 'srgb');
  const concreteNormal = loadStageNormal(opts.textures, tracker, 'shared/concrete_industrial/normal.jpg', opts.quality);
  const concreteRough = loadStageTexture(opts.textures, tracker, 'shared/concrete_industrial/roughness.jpg', 'linear');

  const plateColor = loadStageTexture(opts.textures, tracker, 'construction_site/diamond_plate/color.jpg', 'srgb');
  const plateNormal = loadStageNormal(opts.textures, tracker, 'construction_site/diamond_plate/normal.jpg', opts.quality);
  const plateRough = loadStageTexture(opts.textures, tracker, 'construction_site/diamond_plate/roughness.jpg', 'linear');
  const plateMetal = loadStageTexture(opts.textures, tracker, 'construction_site/diamond_plate/metalness.jpg', 'linear');

  const redSteelColor = loadStageTexture(opts.textures, tracker, 'construction_site/painted_steel_red/color.jpg', 'srgb');
  const redSteelNormal = loadStageNormal(opts.textures, tracker, 'construction_site/painted_steel_red/normal.jpg', opts.quality);
  const redSteelRough = loadStageTexture(opts.textures, tracker, 'construction_site/painted_steel_red/roughness.jpg', 'linear');
  const redSteelMetal = loadStageTexture(opts.textures, tracker, 'construction_site/painted_steel_red/metalness.jpg', 'linear');

  const galvColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const galvNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const galvRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const galvMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  const rustColor = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/color.jpg', 'srgb');
  const rustNormal = loadStageNormal(opts.textures, tracker, 'shared/rust_steel/normal.jpg', opts.quality);
  const rustRough = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/roughness.jpg', 'linear');
  const rustMetal = loadStageTexture(opts.textures, tracker, 'shared/rust_steel/metalness.jpg', 'linear');

  // --- 程序化輔助貼圖 ---
  const hazardTex = createHazardStripeTexture(tracker, 401);
  const safetyNetTex = createSafetyNetTexture(tracker);
  const nightSkyTex = createNightSkyEquirectTexture(tracker, 404);
  const cityWindowTex = createCityWindowTexture(tracker, 409);
  const particleTex = createSoftParticleTexture(tracker);

  // --- 共用 PBR 材質 ---
  const concreteFloorMat = mats.standard('cs_concrete_floor', {
    color: new Color('#767B84'),
    map: concreteColor,
    normalMap: concreteNormal,
    normalScale: normalScaleVec(0.8),
    roughnessMap: concreteRough,
    roughness: 0.85,
    metalness: 0.05,
  });

  const boundaryMat = mats.standard('cs_boundary', {
    map: hazardTex,
    roughness: 0.55,
    metalness: 0.08,
  });

  const reflectiveStudMat = mats.standard('cs_boundary_studs', {
    color: new Color('#F2C200'),
    emissive: new Color('#FFB822'),
    emissiveIntensity: 1.8,
    roughness: 0.25,
    metalness: 0.6,
  });

  const diamondPlateMat = mats.standard('cs_diamond_plate', {
    color: new Color('#96A0AA'),
    map: plateColor,
    normalMap: plateNormal,
    normalScale: normalScaleVec(0.85),
    roughnessMap: plateRough,
    metalnessMap: plateMetal,
    roughness: 0.44,
    metalness: 0.86,
  });

  const redBeamMat = mats.standard('cs_red_ibeam', {
    color: new Color('#B84236'),
    map: redSteelColor,
    normalMap: redSteelNormal,
    normalScale: normalScaleVec(0.65),
    roughnessMap: redSteelRough,
    metalnessMap: redSteelMetal,
    roughness: 0.6,
    metalness: 0.62,
  });

  const galvMat = mats.standard('cs_galvanized', {
    color: new Color('#CFD6DF'),
    map: galvColor,
    normalMap: galvNormal,
    normalScale: normalScaleVec(0.45),
    roughnessMap: galvRough,
    metalnessMap: galvMetal,
    roughness: 0.45,
    metalness: 1.0,
  });

  const rustRebarMat = mats.standard('cs_rust_rebar', {
    color: new Color('#8C6352'),
    map: rustColor,
    normalMap: rustNormal,
    normalScale: normalScaleVec(0.75),
    roughnessMap: rustRough,
    metalnessMap: rustMetal,
    roughness: 0.74,
    metalness: 0.72,
  });

  const craneYellowMat = mats.standard('cs_crane_yellow', {
    color: new Color('#E5A817'),
    normalMap: redSteelNormal,
    normalScale: normalScaleVec(0.4),
    roughnessMap: redSteelRough,
    roughness: 0.52,
    metalness: 0.45,
  });

  const cementBagMat = mats.standard('cs_cement_bags', {
    color: new Color('#B7A894'),
    roughness: 0.94,
    metalness: 0.0,
  });

  const aviationBeaconMat = mats.standard('cs_aviation_beacon', {
    color: new Color('#8C1212'),
    emissive: new Color('#FF2020'),
    emissiveIntensity: 3.5,
    roughness: 0.25,
    metalness: 0.1,
  });

  const citySkylineMat = mats.standard('cs_city_skyline', {
    color: new Color('#1D2434'),
    map: cityWindowTex,
    emissive: new Color('#FFE4B8'),
    emissiveMap: cityWindowTex,
    emissiveIntensity: 1.45,
    roughness: 0.45,
    metalness: 0.3,
  });

  const trafficMat = mats.getOrCreate(
    'cs_traffic_lights',
    () =>
      new MeshBasicMaterial({
        color: new Color('#FFC15E'),
        toneMapped: false,
      }),
  );

  // --- 1. 混凝土鋼承樓板 + 黃黑警戒帶 + 反光地釘（y ≤ 0.05、r ≤ 12.8） ---
  const arena = createArenaFloorAndBoundary({
    outerRadius: 19.4,
    floorMaterial: concreteFloorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.8,
    boundaryRepeats: 40,
    slabThickness: 0.42,
    tracker,
  });
  root.add(arena.group);

  const tmpM = new Matrix4();
  const tmpP = new Vector3();
  const tmpQ = new Quaternion();
  const tmpE = new Euler();
  const tmpS = new Vector3(1, 1, 1);

  // 32 顆地面夜光反光釘（r = 12.4m，高 0.024m ≤ 0.05m，最大半徑 12.48m ≤ 12.8m）
  const studGeo = tracker.track(new BoxGeometry(0.11, 0.024, 0.11));
  const studInst = new InstancedMesh(studGeo, reflectiveStudMat, 32);
  studInst.name = 'cs_reflective_boundary_studs';
  setStageRole(studInst, 'boundaryMarker');
  for (let i = 0; i < 32; i++) {
    const a = (i / 32) * Math.PI * 2;
    tmpP.set(Math.cos(a) * 12.4, 0.012, Math.sin(a) * 12.4);
    tmpE.set(0, -a, 0);
    tmpQ.setFromEuler(tmpE);
    tmpM.compose(tmpP, tmpQ, tmpS);
    studInst.setMatrixAt(i, tmpM);
  }
  studInst.instanceMatrix.needsUpdate = true;
  root.add(studInst);

  // 外環防滑花紋鋼板走道（r = 13.0..19.2m，頂面 y = 0.016m ≤ 1.2m）
  const apronGeo = tracker.track(new RingGeometry(13.0, 19.2, 64, 1));
  apronGeo.rotateX(-Math.PI / 2);
  apronGeo.translate(0, 0.016, 0);
  const apronPos = apronGeo.attributes.position;
  const apronUv = apronGeo.attributes.uv;
  if (apronPos && apronUv) {
    for (let i = 0; i < apronPos.count; i++) {
      apronUv.setXY(i, apronPos.getX(i) / 1.8, apronPos.getZ(i) / 1.8);
    }
    apronUv.needsUpdate = true;
  }
  const apronMesh = new Mesh(apronGeo, diamondPlateMat);
  apronMesh.name = 'cs_diamond_plate_apron';
  apronMesh.receiveShadow = true;
  setStageRole(apronMesh, 'prop');
  root.add(apronMesh);

  // --- 2. 低矮工地安全護欄、堆放工字鋼、水泥袋與電焊機（12.8 ≤ r < 20，所有頂點 y ≤ 1.15m） ---
  // 24 段外圍鍍鋅護欄與黃黑踢腳板（r = 18.8m，高 1.08m ≤ 1.2m，弦中點 18.64m）
  const railParts: BufferGeometry[] = [];
  const railCount = 24;
  const railR = 18.85;
  const segLen = 2 * railR * Math.sin(Math.PI / railCount);
  for (let i = 0; i < railCount; i++) {
    const a = ((i + 0.5) / railCount) * Math.PI * 2;
    const yaw = Math.atan2(-Math.cos(a), -Math.sin(a));
    const cx = Math.cos(a) * railR;
    const cz = Math.sin(a) * railR;
    // 上下雙橫桿（頂面 y = 1.08m）
    railParts.push(transformGeo(createScaledBox(segLen, 0.055, 0.055, 1.5), cx, 1.04, cz, 0, yaw, 0));
    railParts.push(transformGeo(createScaledBox(segLen, 0.05, 0.05, 1.5), cx, 0.56, cz, 0, yaw, 0));
    // 欄杆立柱
    const pa = (i / railCount) * Math.PI * 2;
    railParts.push(
      transformGeo(createScaledCylinder(0.032, 0.032, 1.08, 8, 1), Math.cos(pa) * railR, 0.54, Math.sin(pa) * railR),
    );
  }
  const guardrailMesh = new Mesh(mergeAndDispose(railParts, tracker), galvMat);
  guardrailMesh.name = 'cs_perimeter_guardrails';
  setStageRole(guardrailMesh, 'prop');
  root.add(guardrailMesh);

  // 樓板外緣紅漆封邊工字鋼（r = 19.3m，y = -0.45..0.02m ≤ 1.2m）
  const fasciaParts: BufferGeometry[] = [];
  for (let i = 0; i < 24; i++) {
    const a = ((i + 0.5) / 24) * Math.PI * 2;
    const yaw = Math.atan2(-Math.cos(a), -Math.sin(a));
    const fLen = 2 * 19.35 * Math.sin(Math.PI / 24) + 0.08;
    for (const part of createIBeamParts(fLen, 0.44, 0.24, 0.04, 0.05, 2.0)) {
      fasciaParts.push(transformGeo(part, Math.cos(a) * 19.32, -0.22, Math.sin(a) * 19.32, 0, yaw, 0));
    }
  }
  const fasciaMesh = new Mesh(mergeAndDispose(fasciaParts, tracker), redBeamMat);
  fasciaMesh.name = 'cs_deck_edge_ibeams';
  setStageRole(fasciaMesh, 'structure');
  root.add(fasciaMesh);

  // 堆放的工字鋼材與鋼筋束（6 組，頂面 ≤ 0.72m）
  const beamStackGeo = mergeAndDispose(
    [
      ...createIBeamParts(3.4, 0.28, 0.22, 0.04, 0.04, 1.8).map((g) => transformGeo(g, 0, 0.16, -0.24)),
      ...createIBeamParts(3.4, 0.28, 0.22, 0.04, 0.04, 1.8).map((g) => transformGeo(g, 0, 0.16, 0.24)),
      ...createIBeamParts(3.2, 0.28, 0.22, 0.04, 0.04, 1.8).map((g) => transformGeo(g, 0, 0.46, 0)),
    ],
    tracker,
  );
  const beamStackInst = new InstancedMesh(beamStackGeo, rustRebarMat, 6);
  beamStackInst.name = 'cs_stacked_steel_beams';
  beamStackInst.receiveShadow = true;
  setStageRole(beamStackInst, 'prop');
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.35;
    const r = 14.35;
    tmpP.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    tmpE.set(0, Math.atan2(-Math.cos(a), -Math.sin(a)), 0);
    tmpQ.setFromEuler(tmpE);
    tmpM.compose(tmpP, tmpQ, tmpS);
    beamStackInst.setMatrixAt(i, tmpM);
  }
  beamStackInst.instanceMatrix.needsUpdate = true;
  root.add(beamStackInst);

  // 水泥袋棧板堆疊（6 組，頂面 ≤ 0.85m）
  const bagStackGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(1.15, 0.22, 0.88, 1.0), 0, 0.11, 0),
      transformGeo(createScaledBox(1.08, 0.22, 0.82, 1.0), 0.02, 0.33, -0.02),
      transformGeo(createScaledBox(1.02, 0.22, 0.78, 1.0), -0.03, 0.55, 0.02),
    ],
    tracker,
  );
  const bagInst = new InstancedMesh(bagStackGeo, cementBagMat, 6);
  bagInst.name = 'cs_cement_bag_stacks';
  setStageRole(bagInst, 'prop');
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.88;
    const r = 15.1;
    tmpP.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    tmpE.set(0, a + 0.3, 0);
    tmpQ.setFromEuler(tmpE);
    tmpM.compose(tmpP, tmpQ, tmpS);
    bagInst.setMatrixAt(i, tmpM);
  }
  bagInst.instanceMatrix.needsUpdate = true;
  root.add(bagInst);

  // 4 台工地電焊機（頂面 y = 0.86m ≤ 1.2m）
  const welderGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(0.82, 0.74, 0.58, 1.0), 0, 0.44, 0),
      transformGeo(createScaledCylinder(0.12, 0.12, 0.08, 10, 0.5), -0.32, 0.12, 0.32, Math.PI / 2, 0, 0),
      transformGeo(createScaledCylinder(0.12, 0.12, 0.08, 10, 0.5), 0.32, 0.12, 0.32, Math.PI / 2, 0, 0),
    ],
    tracker,
  );
  const welderInst = new InstancedMesh(welderGeo, craneYellowMat, 4);
  welderInst.name = 'cs_welding_machines';
  setStageRole(welderInst, 'prop');

  const sparkOrigins: ParticleOrigin[] = [];
  const welderAngles = [0.3, 2.55, 3.65, 5.45];
  for (let i = 0; i < 4; i++) {
    const a = welderAngles[i]!;
    const r = 14.15;
    const wx = Math.cos(a) * r;
    const wz = Math.sin(a) * r;
    tmpP.set(wx, 0, wz);
    tmpE.set(0, Math.atan2(-wx, -wz), 0);
    tmpQ.setFromEuler(tmpE);
    tmpM.compose(tmpP, tmpQ, tmpS);
    welderInst.setMatrixAt(i, tmpM);
    if (i < 2) {
      sparkOrigins.push({ x: wx, y: 0.92, z: wz, spread: 0.25 });
    }
  }
  welderInst.instanceMatrix.needsUpdate = true;
  root.add(welderInst);

  // --- 3. 外環工字鋼柱、鷹架、安全網與探照燈架（8 扇區 cameraOccluder + 獨立材質） ---
  const occluders = new OccluderSectorBuilder('construction_site');
  const netMeshes: Mesh[] = [];

  for (let s = 0; s < 8; s++) {
    const theta = (s + 0.5) * (Math.PI / 4);
    const secIdx = sectorIndexForAngle(theta);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const yaw = Math.atan2(-cosT, -sinT);
    const tx = -sinT;
    const tz = cosT;

    // 紅色防鏽漆主工字鋼柱（r = 16.6m，y = 0..10.2m）
    const colR = 16.6;
    for (const part of createIBeamParts(10.2, 0.54, 0.52, 0.06, 0.07, 2.0)) {
      transformGeo(part, cosT * colR, 5.1, sinT * colR, 0, yaw, Math.PI / 2);
      occluders.addGeometry(secIdx, 'red_beam', part, { role: 'structure' });
    }
    // 底座法蘭盤
    occluders.addGeometry(
      secIdx,
      'red_beam',
      transformGeo(createScaledBox(0.84, 0.14, 0.84, 1.0), cosT * colR, 0.07, sinT * colR, 0, yaw, 0),
      { role: 'structure' },
    );

    // 鍍鋅鷹架立管、水平桿與斜撐（r = 17.6..18.7m，y = 0..6.8m）
    const scafRInner = 17.6;
    const scafROuter = 18.65;
    for (const ox of [-2.4, 0, 2.4]) {
      occluders.addGeometry(
        secIdx,
        'galv',
        transformGeo(
          createScaledCylinder(0.045, 0.045, 6.8, 8, 1.5),
          cosT * scafRInner + tx * ox,
          3.4,
          sinT * scafRInner + tz * ox,
        ),
        { role: 'structure' },
      );
      occluders.addGeometry(
        secIdx,
        'galv',
        transformGeo(
          createScaledCylinder(0.045, 0.045, 6.8, 8, 1.5),
          cosT * scafROuter + tx * ox,
          3.4,
          sinT * scafROuter + tz * ox,
        ),
        { role: 'structure' },
      );
    }
    for (const sy of [2.1, 4.2, 6.3]) {
      // 水平鷹架鋼管
      occluders.addGeometry(
        secIdx,
        'galv',
        transformGeo(
          createScaledBox(5.1, 0.07, 0.07, 1.5),
          cosT * scafRInner,
          sy,
          sinT * scafRInner,
          0,
          yaw,
          0,
        ),
        { role: 'structure' },
      );
      occluders.addGeometry(
        secIdx,
        'galv',
        transformGeo(
          createScaledBox(5.1, 0.07, 0.07, 1.5),
          cosT * scafROuter,
          sy,
          sinT * scafROuter,
          0,
          yaw,
          0,
        ),
        { role: 'structure' },
      );
      // 鷹架花紋鋼板作業踏板
      if (sy < 5.0) {
        const midR = (scafRInner + scafROuter) / 2;
        occluders.addGeometry(
          secIdx,
          'diamond',
          transformGeo(
            createScaledBox(4.85, 0.07, 0.96, 1.6),
            cosT * midR,
            sy + 0.05,
            sinT * midR,
            0,
            yaw,
            0,
          ),
          { role: 'structure' },
        );
      }
    }
    // 交叉斜撐
    occluders.addGeometry(
      secIdx,
      'galv',
      transformGeo(createScaledBox(3.4, 0.05, 0.05, 1.5), cosT * scafROuter - tx * 1.2, 3.15, sinT * scafROuter - tz * 1.2, 0, yaw, 0.7),
      { role: 'structure' },
    );
    occluders.addGeometry(
      secIdx,
      'galv',
      transformGeo(createScaledBox(3.4, 0.05, 0.05, 1.5), cosT * scafROuter + tx * 1.2, 3.15, sinT * scafROuter + tz * 1.2, 0, yaw, -0.7),
      { role: 'structure' },
    );

    // 綠色尼龍安全網（掛於鷹架外側 r = 18.75m，偶數扇區獨立動畫微幅隨風擺動）
    const netGeo = tracker.track(createScaledBox(4.9, 5.2, 0.02, 2.4));
    const netMat = mats.createIndependent(
      () =>
        new MeshStandardMaterial({
          map: safetyNetTex,
          transparent: true,
          opacity: 0.85,
          roughness: 0.88,
          metalness: 0.0,
          side: DoubleSide,
          depthWrite: false,
        }),
    );
    const netMesh = new Mesh(netGeo, netMat);
    netMesh.name = `cs_safety_net_s${s}`;
    netMesh.position.set(cosT * 18.78, 3.8, sinT * 18.78);
    netMesh.rotation.y = yaw;
    setStageRole(netMesh, 'prop');
    occluders.addObject(secIdx, netMesh);
    netMeshes.push(netMesh);

    // 扇區 1 與 5 裝設工地探照燈燈塔架與發光燈頭（r = 15.6m，y = 0..5.2m）
    if (s === 1 || s === 5) {
      const mastR = 15.6;
      occluders.addGeometry(
        secIdx,
        'galv',
        transformGeo(createScaledCylinder(0.08, 0.11, 5.1, 10, 1.2), cosT * mastR, 2.55, sinT * mastR),
        { role: 'prop' },
      );
      occluders.addGeometry(
        secIdx,
        'flood_lens',
        transformGeo(createScaledBox(0.72, 0.42, 0.24, 0.8), cosT * mastR, 5.15, sinT * mastR, 0, yaw, 0),
        { role: 'prop' },
      );
    }
  }

  occluders.build(
    root,
    (matKey) => {
      if (matKey === 'red_beam') {
        return mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#B84236'),
              map: redSteelColor,
              normalMap: redSteelNormal,
              normalScale: normalScaleVec(0.65),
              roughnessMap: redSteelRough,
              metalnessMap: redSteelMetal,
              roughness: 0.6,
              metalness: 0.62,
            }),
        );
      }
      if (matKey === 'diamond') {
        return mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#96A0AA'),
              map: plateColor,
              normalMap: plateNormal,
              normalScale: normalScaleVec(0.85),
              roughnessMap: plateRough,
              metalnessMap: plateMetal,
              roughness: 0.44,
              metalness: 0.86,
            }),
        );
      }
      if (matKey === 'flood_lens') {
        return mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#FFF6E0'),
              emissive: kelvinToColor(4000),
              emissiveIntensity: 4.5,
              roughness: 0.15,
              metalness: 0.1,
            }),
        );
      }
      return mats.createIndependent(
        () =>
          new MeshStandardMaterial({
            color: new Color('#CFD6DF'),
            map: galvColor,
            normalMap: galvNormal,
            normalScale: normalScaleVec(0.45),
            roughnessMap: galvRough,
            metalnessMap: galvMetal,
            roughness: 0.45,
            metalness: 1.0,
          }),
      );
    },
    tracker,
  );

  // --- 4. 高空鋼構頂環梁、塔式起重機吊臂與擺盪吊鉤（所有頂點 y ≥ 9.2m） ---
  const upperBeamParts: BufferGeometry[] = [];
  for (let s = 0; s < 8; s++) {
    const a1 = (s + 0.5) * (Math.PI / 4);
    const a2 = (s + 1.5) * (Math.PI / 4);
    const x1 = Math.cos(a1) * 16.6;
    const z1 = Math.sin(a1) * 16.6;
    const x2 = Math.cos(a2) * 16.6;
    const z2 = Math.sin(a2) * 16.6;
    const mx = (x1 + x2) / 2;
    const mz = (z1 + z2) / 2;
    const span = Math.hypot(x2 - x1, z2 - z1);
    const beamYaw = Math.atan2(-(z2 - z1), x2 - x1);
    // 頂環主工字鋼梁（y = 9.9..10.42m ≥ 9.0m）
    for (const part of createIBeamParts(span, 0.52, 0.42, 0.06, 0.07, 2.2)) {
      upperBeamParts.push(transformGeo(part, mx, 10.16, mz, 0, beamYaw, 0));
    }
  }
  const upperPortalMesh = new Mesh(mergeAndDispose(upperBeamParts, tracker), redBeamMat);
  upperPortalMesh.name = 'cs_overhead_steel_portal';
  setStageRole(upperPortalMesh, 'overhead');
  root.add(upperPortalMesh);

  // 高空塔式起重機桁架吊臂（斜跨於 y = 11.7..13.2m）
  const craneParts: BufferGeometry[] = [];
  const boomLen = 36;
  const boomYaw = 0.58;
  const cosB = Math.cos(boomYaw);
  const sinB = Math.sin(boomYaw);
  // 下雙弦桿與上單弦桿（三角桁架）
  craneParts.push(transformGeo(createScaledBox(boomLen, 0.16, 0.16, 2), 0, 11.8, -0.65, 0, boomYaw, 0));
  craneParts.push(transformGeo(createScaledBox(boomLen, 0.16, 0.16, 2), 0, 11.8, 0.65, 0, boomYaw, 0));
  craneParts.push(transformGeo(createScaledBox(boomLen, 0.18, 0.18, 2), 0, 13.15, 0, 0, boomYaw, 0));
  for (let k = -8; k <= 8; k++) {
    const d = k * 2.0;
    const px = cosB * d;
    const pz = -sinB * d;
    craneParts.push(transformGeo(createScaledBox(0.12, 1.48, 0.12, 1.2), px, 12.48, pz, 0.35, boomYaw, 0));
    craneParts.push(transformGeo(createScaledBox(0.12, 1.48, 0.12, 1.2), px, 12.48, pz, -0.35, boomYaw, 0));
  }
  const craneBoomMesh = new Mesh(mergeAndDispose(craneParts, tracker), craneYellowMat);
  craneBoomMesh.name = 'cs_overhead_crane_boom';
  setStageRole(craneBoomMesh, 'overhead');
  root.add(craneBoomMesh);

  // 塔吊末端紅色航空警示燈
  const avBeaconGeo = tracker.track(new CylinderGeometry(0.18, 0.18, 0.32, 10));
  const avBeaconMesh = new Mesh(avBeaconGeo, aviationBeaconMat);
  avBeaconMesh.name = 'cs_crane_aviation_beacon';
  avBeaconMesh.position.set(cosB * 17.2, 13.45, -sinB * 17.2);
  setStageRole(avBeaconMesh, 'overhead');
  root.add(avBeaconMesh);

  // 擺盪塔吊吊鉤組（樞軸於 y = 11.75m，吊鉤最低點靜止 y = 9.48m；最大擺角 ±0.08 rad → 恆 ≥ 9.25m）
  const hookPivot = new Group();
  hookPivot.name = 'cs_overhead_crane_hook_pivot';
  hookPivot.position.set(cosB * 3.2, 11.75, -sinB * 3.2);

  const hookGeo = mergeAndDispose(
    [
      // 雙鋼索（local y = -1.65..0）
      transformGeo(createScaledCylinder(0.025, 0.025, 1.68, 8, 1), -0.14, -0.84, 0),
      transformGeo(createScaledCylinder(0.025, 0.025, 1.68, 8, 1), 0.14, -0.84, 0),
      // 滑輪配重塊（local y = -2.02..-1.58）
      transformGeo(createScaledBox(0.56, 0.44, 0.28, 0.8), 0, -1.8, 0),
      // 鋼鉤本體（local y = -2.26..-2.00 → world y = 9.49m ≥ 9.0m）
      transformGeo(createScaledBox(0.12, 0.24, 0.12, 0.5), 0, -2.14, 0),
      transformGeo(createScaledBox(0.32, 0.1, 0.12, 0.5), 0.1, -2.21, 0),
    ],
    tracker,
  );
  const hookMesh = new Mesh(hookGeo, craneYellowMat);
  hookMesh.name = 'cs_overhead_crane_hook';
  setStageRole(hookMesh, 'overhead');
  hookPivot.add(hookMesh);
  root.add(hookPivot);

  // --- 5. 遠景都市夜景燈海（backdrop，r = 65–190m，所有頂點 y < 0 且 3D 距離 ≥ 60m ≥ 25m） ---
  const bldgGeo = tracker.track(new BoxGeometry(1, 1, 1));
  const bldgCount = 96;
  const skylineInst = new InstancedMesh(bldgGeo, citySkylineMat, bldgCount);
  skylineInst.name = 'cs_backdrop_city_skyline';
  setStageRole(skylineInst, 'backdrop');
  for (let i = 0; i < bldgCount; i++) {
    const a = (i / bldgCount) * Math.PI * 2 + rng.range(-0.04, 0.04);
    const r = rng.range(68, 185);
    const bw = rng.range(8, 22);
    const bd = rng.range(8, 22);
    const bh = rng.range(45, 115);
    const topY = rng.range(-26, -3);
    tmpP.set(Math.cos(a) * r, topY - bh / 2, Math.sin(a) * r);
    tmpE.set(0, rng.range(0, Math.PI * 2), 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(bw, bh, bd);
    tmpM.compose(tmpP, tmpQ, tmpS);
    skylineInst.setMatrixAt(i, tmpM);
  }
  skylineInst.instanceMatrix.needsUpdate = true;
  root.add(skylineInst);

  // 遠方高架車流光點（r = 72..155m，y = -48m，backdrop）
  const trafficGeo = tracker.track(new BoxGeometry(1.8, 0.55, 0.65));
  const trafficCount = 48;
  const trafficInst = new InstancedMesh(trafficGeo, trafficMat, trafficCount);
  trafficInst.name = 'cs_backdrop_city_traffic';
  setStageRole(trafficInst, 'backdrop');

  const trafficCars: TrafficCar[] = [];
  for (let i = 0; i < trafficCount; i++) {
    const car: TrafficCar = {
      radius: rng.range(72, 155),
      angle: rng.range(0, Math.PI * 2),
      speed: (i % 2 === 0 ? 1 : -1) * rng.range(0.025, 0.065),
      y: rng.range(-56, -38),
      scaleX: rng.range(0.9, 1.8),
    };
    trafficCars.push(car);
    tmpP.set(Math.cos(car.angle) * car.radius, car.y, Math.sin(car.angle) * car.radius);
    tmpE.set(0, -car.angle, 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(car.scaleX, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    trafficInst.setMatrixAt(i, tmpM);
  }
  trafficInst.instanceMatrix.needsUpdate = true;
  root.add(trafficInst);

  // --- 6. 光影（1 冷藍月光陰影主光 + 2 暖色工地探照燈 + 1 焊接閃光 = 4 動態光源） ---
  const hemi = new HemisphereLight('#3B5682', '#644424', 0.55);
  hemi.name = 'cs_hemisphere_night_city';
  root.add(hemi);

  const keyLight = new DirectionalLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 2.65);
  keyLight.name = 'cs_key_moonlight';
  keyLight.position.set(16, 24, 14);
  keyLight.target.position.set(0, 0, 0);
  configureDirectionalShadow(keyLight, opts.quality, 16);
  root.add(keyLight, keyLight.target);

  // low 畫質：只保留陰影主光 + 焊接電弧閃光（核心氛圍光，強度補償）；雙工地探照聚光省略（燈頭發光材質保留）
  const secondaryLights = buildsSecondaryLights(opts.quality);
  const weldGain = coreAccentGainForQuality(opts.quality);

  let floodLightA: SpotLight | null = null;
  let floodLightB: SpotLight | null = null;
  if (secondaryLights) {
    const flood1Angle = 1.5 * (Math.PI / 4);
    floodLightA = new SpotLight(kelvinToColor(4000), 460, 40, Math.PI / 4.2, 0.52, 2);
    floodLightA.name = 'cs_floodlight_spot_a';
    floodLightA.position.set(Math.cos(flood1Angle) * 15.4, 5.15, Math.sin(flood1Angle) * 15.4);
    floodLightA.target.position.set(0, 0, 0);
    root.add(floodLightA, floodLightA.target);

    const flood2Angle = 5.5 * (Math.PI / 4);
    floodLightB = new SpotLight(kelvinToColor(4000), 460, 40, Math.PI / 4.2, 0.52, 2);
    floodLightB.name = 'cs_floodlight_spot_b';
    floodLightB.position.set(Math.cos(flood2Angle) * 15.4, 5.15, Math.sin(flood2Angle) * 15.4);
    floodLightB.target.position.set(0, 0, 0);
    root.add(floodLightB, floodLightB.target);
  }

  const weldLight = new PointLight('#9CE0FF', 90 * weldGain, 18, 2);
  weldLight.name = 'cs_welding_arc_light';
  weldLight.position.set(Math.cos(welderAngles[0]!) * 13.9, 1.15, Math.sin(welderAngles[0]!) * 13.9);
  root.add(weldLight);

  // --- 7. 焊接火花粒子（high 容量 520 ≤ 1500） ---
  const sparkEmitter = new StageParticleEmitter({
    name: 'cs_welding_sparks',
    behavior: 'sparks',
    baseCount: 520,
    quality: opts.quality,
    size: 0.22,
    opacity: 0.96,
    texture: particleTex,
    origins: sparkOrigins,
    seed: 4041,
    tracker,
  });
  root.add(sparkEmitter.points);

  // --- 8. PMREM 環境場景（深藍夜空上半球 + 地平線暖色城市光海 + 暖白探照燈高光） ---
  const envScene = createEnvScene({
    roomColor: '#121B2E',
    roomIntensity: 0.52,
    floorColor: '#2E2115',
    floorIntensity: 0.5,
    ceilingColor: '#0C1628',
    ceilingIntensity: 0.45,
    panels: [
      // 深藍夜空與冷月輪廓光
      { position: [5, 6.7, 4], rotation: [Math.PI / 2, 0, 0], size: [8, 8], color: kelvinToColor(7500), intensity: 1.9 },
      // 地平線四面暖色城市光帶（營造強烈冷暖高空對比）
      { position: [0, -3.2, -9.6], rotation: [0, 0, 0], size: [19, 3.2], color: '#FF9E3D', intensity: 2.1 },
      { position: [0, -3.2, 9.6], rotation: [0, Math.PI, 0], size: [19, 3.2], color: '#FF9E3D', intensity: 2.0 },
      { position: [9.6, -3.2, 0], rotation: [0, -Math.PI / 2, 0], size: [19, 3.2], color: '#FFB347', intensity: 2.2 },
      { position: [-9.6, -3.2, 0], rotation: [0, Math.PI / 2, 0], size: [19, 3.2], color: '#FFB347', intensity: 2.0 },
      // 兩處暖白工地探照燈反光點
      { position: [7, 2.5, -6], rotation: [0, -Math.PI / 4, 0], size: [3.5, 2.5], color: kelvinToColor(4000), intensity: 3.6 },
      { position: [-7, 2.5, 6], rotation: [0, (3 * Math.PI) / 4, 0], size: [3.5, 2.5], color: kelvinToColor(4000), intensity: 3.6 },
    ],
  });

  // --- 9. 執行動態與戰鬥事件反應（預配置暫存矩陣，update 零配置） ---
  const updM = new Matrix4();
  const updP = new Vector3();
  const updQ = new Quaternion();
  const updE = new Euler();
  const updS = new Vector3(1, 1, 1);

  let elapsed = 0;
  let hookAmp = 0.025;
  let koSurge = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 0.9);
    hookAmp = Math.max(0.025, hookAmp - dt * 0.02);

    // 雙工地探照燈緩慢掃動（KO 時加速掃射）
    const sweepSpeed = 0.42 + koSurge * 1.4;
    const swA = Math.sin(elapsed * sweepSpeed) * 7.5;
    const swB = Math.cos(elapsed * sweepSpeed * 0.85) * 7.5;
    if (floodLightA) floodLightA.target.position.set(swA, 0.4, -swB * 0.6);
    if (floodLightB) floodLightB.target.position.set(-swA * 0.8, 0.4, swB);

    // 間歇性焊接藍白閃光（決定性脈衝）
    const weldGate = Math.sin(elapsed * 1.9) > 0.35 || koSurge > 0.2;
    const arcStrobe = weldGate
      ? 0.35 + 0.65 * Math.abs(Math.sin(elapsed * 37.0) * Math.cos(elapsed * 19.3))
      : 0.05;
    weldLight.intensity = (140 * arcStrobe + koSurge * 120) * weldGain;

    // 航空警示燈規律閃爍
    aviationBeaconMat.emissiveIntensity = Math.sin(elapsed * 3.14) > 0 ? 4.2 : 0.4;

    // 塔吊吊鉤隨高空強風擺盪（最大傾角 ≤ 0.08 rad，底面恆 ≥ 9.2m）
    hookPivot.rotation.z = Math.sin(elapsed * 1.15) * hookAmp;
    hookPivot.rotation.x = Math.cos(elapsed * 0.9) * hookAmp * 0.65;

    // 綠色安全網隨風微幅鼓動
    for (let i = 0; i < netMeshes.length; i++) {
      const nm = netMeshes[i]!;
      nm.rotation.z = Math.sin(elapsed * 2.1 + i * 0.9) * 0.022;
    }

    // 遠方城市高架車流燈光流動
    for (let i = 0; i < trafficCars.length; i++) {
      const car = trafficCars[i]!;
      car.angle += car.speed * dt;
      updP.set(Math.cos(car.angle) * car.radius, car.y, Math.sin(car.angle) * car.radius);
      updE.set(0, -car.angle, 0);
      updQ.setFromEuler(updE);
      updS.set(car.scaleX, 1, 1);
      updM.compose(updP, updQ, updS);
      trafficInst.setMatrixAt(i, updM);
    }
    trafficInst.instanceMatrix.needsUpdate = true;

    sparkEmitter.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const s = e.feedback.strength === 'ultimate' ? 1.5 : e.feedback.strength === 'heavy' ? 0.95 : 0.35;
      hookAmp = Math.min(0.08, hookAmp + s * 0.03);
      sparkEmitter.triggerBurst(s * 1.1);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      hookAmp = Math.min(0.08, hookAmp + 0.04);
      sparkEmitter.triggerBurst(1.4);
    } else if (e.type === 'ko') {
      koSurge = 2.4;
      hookAmp = 0.08;
      sparkEmitter.triggerBurst(2.2);
    }
  };

  const fog = new FogExp2(spec.fog.color, spec.fog.density);

  return {
    root,
    envScene,
    background: nightSkyTex,
    fog,
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
