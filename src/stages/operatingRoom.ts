import {
  BackSide,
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
import { OccluderSectorBuilder, sectorIndexForAngle } from './common/occluders';
import { StageParticleEmitter, type ParticleOrigin } from './common/particles';
import { ResourceTracker } from './common/resources';
import {
  createEcgScreenTexture,
  createSoftParticleTexture,
  createSterileBoundaryTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

export function buildOperatingRoomStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.operating_room;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);

  const root = new Group();
  root.name = 'stage:operating_room';

  // --- 離線 CC0 PBR 貼圖 ---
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

  // --- 程序化輔助貼圖 ---
  const sterileBoundaryTex = createSterileBoundaryTexture(tracker);
  const ecgTex = createEcgScreenTexture(tracker);
  const particleTex = createSoftParticleTexture(tracker);

  // --- 共用 PBR 材質 ---
  const floorMat = mats.standard('or_epoxy_floor', {
    color: new Color('#E4EFF1'),
    map: epoxyColor,
    normalMap: epoxyNormal,
    normalScale: normalScaleVec(0.22),
    roughnessMap: epoxyRough,
    roughness: 0.2,
    metalness: 0.05,
  });

  const centerHaloMat = mats.standard('or_floor_halo', {
    color: new Color('#D5EEF3'),
    emissive: new Color('#9ADBE8'),
    emissiveIntensity: 0.14,
    roughness: 0.12,
    metalness: 0.08,
    transparent: true,
    opacity: 0.25,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const boundaryMat = mats.standard('or_boundary', {
    map: sterileBoundaryTex,
    roughness: 0.28,
    metalness: 0.04,
  });

  const medSteelMat = mats.standard('or_medical_steel', {
    color: new Color('#E3EAED'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.25),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.2,
    metalness: 1.0,
  });

  const hplCleanMat = mats.standard('or_hpl_clean', {
    color: new Color('#E8F1F2'),
    map: hplColor,
    normalMap: hplNormal,
    normalScale: normalScaleVec(0.25),
    roughnessMap: hplRough,
    roughness: 0.48,
    metalness: 0.02,
  });

  const corridorWallMat = mats.standard('or_corridor_wall', {
    color: new Color('#9BB0B6'),
    map: hplColor,
    normalMap: hplNormal,
    normalScale: normalScaleVec(0.35),
    roughnessMap: hplRough,
    roughness: 0.56,
    metalness: 0.04,
    side: BackSide,
  });

  const tealTrimMat = mats.standard('or_teal_trim', {
    color: new Color('#5FB3B3'),
    roughness: 0.36,
    metalness: 0.15,
  });

  const surgicalLampLensMat = mats.standard('or_surgical_lamp_lens', {
    color: new Color('#FFFFFF'),
    emissive: kelvinToColor(5800),
    emissiveIntensity: 4.0,
    roughness: 0.1,
    metalness: 0.0,
  });

  const ceilingPanelLedMat = mats.standard('or_ceiling_led', {
    color: new Color('#F2FAFC'),
    emissive: kelvinToColor(6000),
    emissiveIntensity: 2.0,
    roughness: 0.18,
    metalness: 0.0,
  });

  // --- 1. 淺灰白環氧無縫地坪 + 淺藍無菌界線 ---
  const arena = createArenaFloorAndBoundary({
    outerRadius: 21.1,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 3.6,
    boundaryRepeats: 32,
    tracker,
  });
  root.add(arena.group);

  // 中央無影燈地板光暈（y = 0.0007 ∈ [-0.5, 0.001]）
  const haloGeo = tracker.track(new CircleGeometry(4.6, 48));
  haloGeo.rotateX(-Math.PI / 2);
  haloGeo.translate(0, 0.0007, 0);
  const haloMesh = new Mesh(haloGeo, centerHaloMat);
  haloMesh.name = 'or_surgical_light_floor_halo';
  setStageRole(haloMesh, 'floor');
  root.add(haloMesh);

  // --- 2. 外環低矮醫療設備（12.8 ≤ r < 20，所有頂點 y ≤ 1.15m） ---
  const tmpM = new Matrix4();
  const tmpP = new Vector3();
  const tmpQ = new Quaternion();
  const tmpE = new Euler();
  const tmpS = new Vector3(1, 1, 1);

  // 8 台醫療不鏽鋼器械推車（放入獨立 group，重擊時器械震動）
  const cartGroup = new Group();
  cartGroup.name = 'or_instrument_carts_group';
  const cartGeo = mergeAndDispose(
    [
      // 推車上下雙層托盤（頂面 y = 0.94m）
      transformGeo(createScaledBox(1.05, 0.05, 0.65, 1.2), 0, 0.9, 0),
      transformGeo(createScaledBox(1.05, 0.05, 0.65, 1.2), 0, 0.42, 0),
      // 4 根腳柱
      transformGeo(createScaledCylinder(0.025, 0.025, 0.92, 8, 1), -0.48, 0.46, -0.28),
      transformGeo(createScaledCylinder(0.025, 0.025, 0.92, 8, 1), 0.48, 0.46, -0.28),
      transformGeo(createScaledCylinder(0.025, 0.025, 0.92, 8, 1), -0.48, 0.46, 0.28),
      transformGeo(createScaledCylinder(0.025, 0.025, 0.92, 8, 1), 0.48, 0.46, 0.28),
      // 醫療器械盤與托盤邊框（頂面 y = 1.03m ≤ 1.2m）
      transformGeo(createScaledBox(0.45, 0.06, 0.34, 0.8), -0.22, 0.96, 0),
      transformGeo(createScaledBox(0.32, 0.08, 0.28, 0.8), 0.26, 0.97, 0.04),
    ],
    tracker,
  );
  const cartInst = new InstancedMesh(cartGeo, medSteelMat, 8);
  cartInst.name = 'or_instrument_carts';
  cartInst.receiveShadow = true;
  setStageRole(cartInst, 'prop');
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.16;
    const r = 13.85;
    tmpP.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    tmpE.set(0, Math.atan2(-Math.cos(a), -Math.sin(a)), 0);
    tmpQ.setFromEuler(tmpE);
    tmpM.compose(tmpP, tmpQ, tmpS);
    cartInst.setMatrixAt(i, tmpM);
  }
  cartInst.instanceMatrix.needsUpdate = true;
  cartGroup.add(cartInst);
  root.add(cartGroup);

  // 4 張低矮醫療病床／推床（頂面 y = 0.98m ≤ 1.2m）
  const bedFrameGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(2.05, 0.12, 0.92, 1.5), 0, 0.62, 0),
      transformGeo(createScaledBox(0.18, 0.56, 0.72, 1.2), -0.7, 0.28, 0),
      transformGeo(createScaledBox(0.18, 0.56, 0.72, 1.2), 0.7, 0.28, 0),
      // 不鏽鋼側護欄（頂面 y = 0.98m）
      transformGeo(createScaledBox(1.5, 0.05, 0.04, 1.0), 0, 0.95, 0.45),
      transformGeo(createScaledBox(1.5, 0.05, 0.04, 1.0), 0, 0.95, -0.45),
    ],
    tracker,
  );
  const mattressGeo = tracker.track(createScaledBox(1.96, 0.16, 0.84, 1.5));
  const bedFrameInst = new InstancedMesh(bedFrameGeo, medSteelMat, 4);
  bedFrameInst.name = 'or_gurney_frames';
  setStageRole(bedFrameInst, 'prop');

  const mattressInst = new InstancedMesh(mattressGeo, tealTrimMat, 4);
  mattressInst.name = 'or_gurney_mattresses';
  setStageRole(mattressInst, 'prop');

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 0.52;
    const r = 14.7;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    tmpE.set(0, Math.atan2(-x, -z), 0);
    tmpQ.setFromEuler(tmpE);
    tmpP.set(x, 0, z);
    tmpM.compose(tmpP, tmpQ, tmpS);
    bedFrameInst.setMatrixAt(i, tmpM);

    tmpP.set(x, 0.76, z);
    tmpM.compose(tmpP, tmpQ, tmpS);
    mattressInst.setMatrixAt(i, tmpM);
  }
  bedFrameInst.instanceMatrix.needsUpdate = true;
  mattressInst.instanceMatrix.needsUpdate = true;
  root.add(bedFrameInst, mattressInst);

  // 4 座麻醉工作站底座與刷手槽（頂面 y = 1.12m ≤ 1.2m）
  const consoleGeo = mergeAndDispose(
    [
      transformGeo(createScaledBox(1.35, 1.04, 0.78, 1.4), 0, 0.52, 0),
      transformGeo(createScaledBox(1.42, 0.08, 0.84, 1.4), 0, 1.08, 0),
    ],
    tracker,
  );
  const consoleInst = new InstancedMesh(consoleGeo, hplCleanMat, 4);
  consoleInst.name = 'or_anesthesia_and_scrub_consoles';
  consoleInst.receiveShadow = true;
  setStageRole(consoleInst, 'prop');
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + 1.15;
    const r = 14.35;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r;
    tmpE.set(0, Math.atan2(-x, -z), 0);
    tmpQ.setFromEuler(tmpE);
    tmpP.set(x, 0, z);
    tmpM.compose(tmpP, tmpQ, tmpS);
    consoleInst.setMatrixAt(i, tmpM);
  }
  consoleInst.instanceMatrix.needsUpdate = true;
  root.add(consoleInst);

  // --- 3. 外環玻璃隔間、不鏽鋼框、生命監視器與醫療吊塔（8 扇區 cameraOccluder + 獨立材質） ---
  const occluders = new OccluderSectorBuilder('operating_room');
  const slidingDoors: { mesh: Mesh; baseX: number; baseZ: number; tx: number; tz: number; sign: number }[] = [];
  const curtainMeshes: Mesh[] = [];
  const ecgMaterials: MeshStandardMaterial[] = [];

  for (let s = 0; s < 8; s++) {
    const theta = (s + 0.5) * (Math.PI / 4);
    const secIdx = sectorIndexForAngle(theta);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const yaw = Math.atan2(-cosT, -sinT);
    const tx = -sinT;
    const tz = cosT;

    // 玻璃隔間不鏽鋼立柱與上下框（r = 16.5m，扇區弦寬 ~12.4m 分兩段確保弧度平滑、中點 r ≥ 15.8m）
    const glassR = 16.5;
    const subAngles = [theta - Math.PI / 16, theta + Math.PI / 16];
    for (let k = 0; k < subAngles.length; k++) {
      const sa = subAngles[k]!;
      const sc = Math.cos(sa);
      const ss = Math.sin(sa);
      const sYaw = Math.atan2(-sc, -ss);

      // 不鏽鋼垂直立框與頂部橫樑
      occluders.addGeometry(
        secIdx,
        'steel',
        transformGeo(createScaledBox(0.18, 9.6, 0.18, 1.5), sc * glassR, 4.8, ss * glassR, 0, sYaw, 0),
        { role: 'structure' },
      );
      occluders.addGeometry(
        secIdx,
        'steel',
        transformGeo(createScaledBox(6.4, 0.24, 0.22, 2.0), sc * glassR, 3.85, ss * glassR, 0, sYaw, 0),
        { role: 'structure' },
      );
      occluders.addGeometry(
        secIdx,
        'steel',
        transformGeo(createScaledBox(6.4, 0.28, 0.24, 2.0), sc * glassR, 9.45, ss * glassR, 0, sYaw, 0),
        { role: 'structure' },
      );

      // 底部抗菌 HPL 矮牆基座（y = 0..0.95m）
      if (!((s === 0 || s === 4) && k === 0)) {
        occluders.addGeometry(
          secIdx,
          'hpl',
          transformGeo(createScaledBox(6.35, 0.95, 0.16, 2.0), sc * glassR, 0.475, ss * glassR, 0, sYaw, 0),
          { role: 'structure' },
        );
        // 清玻璃隔間板（y = 0.95..9.35m，不使用昂貴 transmission，以 transparent + envMap 反射呈現）
        occluders.addGeometry(
          secIdx,
          'glass',
          transformGeo(createScaledBox(6.2, 8.3, 0.04, 3.0), sc * glassR, 5.12, ss * glassR, 0, sYaw, 0),
          { role: 'structure', receiveShadow: false },
        );
      } else {
        // 扇區 0 / 4 左半側為自動感應玻璃門（上方固定玻璃 + 下方動態滑動門片）
        occluders.addGeometry(
          secIdx,
          'glass',
          transformGeo(createScaledBox(6.2, 5.4, 0.04, 3.0), sc * glassR, 6.65, ss * glassR, 0, sYaw, 0),
          { role: 'structure', receiveShadow: false },
        );
      }
    }

    // 扇區 0 與 4 的動態自動感應門片（獨立材質，掛在所屬 occluder 扇區內）
    if (s === 0 || s === 4) {
      const doorAngle = theta - Math.PI / 16;
      const dc = Math.cos(doorAngle);
      const ds = Math.sin(doorAngle);
      const dYaw = Math.atan2(-dc, -ds);
      const dtx = -ds;
      const dtz = dc;
      for (const sideSign of [-1, 1]) {
        const doorGeo = tracker.track(createScaledBox(1.45, 2.7, 0.06, 1.5));
        const doorMat = mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#C5E6ED'),
              roughness: 0.08,
              metalness: 0.15,
              transparent: true,
              opacity: 0.34,
              depthWrite: false,
            }),
        );
        const doorMesh = new Mesh(doorGeo, doorMat);
        doorMesh.name = `or_auto_door_s${s}_${sideSign > 0 ? 'r' : 'l'}`;
        const bx = dc * (glassR - 0.12) + dtx * sideSign * 0.78;
        const bz = ds * (glassR - 0.12) + dtz * sideSign * 0.78;
        doorMesh.position.set(bx, 1.38, bz);
        doorMesh.rotation.y = dYaw;
        setStageRole(doorMesh, 'structure');
        occluders.addObject(secIdx, doorMesh);
        slidingDoors.push({ mesh: doorMesh, baseX: bx, baseZ: bz, tx: dtx, tz: dtz, sign: sideSign });
      }
    }

    // 生命徵象監視器立架與發光心電圖螢幕（奇偶交替配置於 r = 15.1m）
    if (s % 2 === 1) {
      const monR = 15.1;
      occluders.addGeometry(
        secIdx,
        'steel',
        transformGeo(createScaledCylinder(0.04, 0.05, 1.75, 10, 1), cosT * monR, 0.875, sinT * monR),
        { role: 'prop' },
      );
      occluders.addGeometry(
        secIdx,
        'steel',
        transformGeo(createScaledBox(0.56, 0.42, 0.12, 0.8), cosT * monR, 1.78, sinT * monR, 0, yaw, 0),
        { role: 'prop' },
      );
      occluders.addGeometry(
        secIdx,
        'ecg_screen',
        transformGeo(createScaledBox(0.48, 0.34, 0.02, 0.48), cosT * (monR - 0.07), 1.78, sinT * (monR - 0.07), 0, yaw, 0),
        { role: 'prop' },
      );
    }

    // 醫療吊塔（r = 15.0m，y = 2.6..9.6m）
    if (s % 2 === 0) {
      const boomR = 15.0;
      occluders.addGeometry(
        secIdx,
        'steel',
        transformGeo(createScaledCylinder(0.14, 0.14, 6.2, 12, 1.5), cosT * boomR, 6.5, sinT * boomR),
        { role: 'prop' },
      );
      occluders.addGeometry(
        secIdx,
        'hpl',
        transformGeo(createScaledBox(0.68, 1.35, 0.54, 1.2), cosT * boomR, 3.15, sinT * boomR, 0, yaw, 0),
        { role: 'prop' },
      );
    }

    // 扇區 2 與 6 的層流輕拂醫療布簾（獨立材質，掛在 occluder 扇區內）
    if (s === 2 || s === 6) {
      const curtainGeo = tracker.track(createScaledBox(2.8, 2.35, 0.04, 1.5));
      curtainGeo.translate(0, -1.175, 0);
      const curtainMat = mats.createIndependent(
        () =>
          new MeshStandardMaterial({
            color: new Color('#77BFBF'),
            roughness: 0.72,
            metalness: 0.0,
            // 不透明布簾：常態走 opaque pass（Early-Z、免雙面透明兩趟繪製），鏡頭遮擋時才由 occlusion 切透明。
            side: DoubleSide,
          }),
      );
      const curtainMesh = new Mesh(curtainGeo, curtainMat);
      curtainMesh.name = `or_laminar_curtain_s${s}`;
      curtainMesh.position.set(cosT * 15.55 + tx * 1.4, 3.8, sinT * 15.55 + tz * 1.4);
      curtainMesh.rotation.y = yaw;
      setStageRole(curtainMesh, 'prop');
      occluders.addObject(secIdx, curtainMesh);
      curtainMeshes.push(curtainMesh);
    }
  }

  occluders.build(
    root,
    (matKey) => {
      if (matKey === 'glass') {
        return mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#C7E9F0'),
              roughness: 0.06,
              metalness: 0.18,
              transparent: true,
              opacity: 0.26,
              depthWrite: false,
            }),
        );
      }
      if (matKey === 'hpl') {
        return mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#E6F0F2'),
              map: hplColor,
              normalMap: hplNormal,
              normalScale: normalScaleVec(0.25),
              roughnessMap: hplRough,
              roughness: 0.48,
              metalness: 0.02,
            }),
        );
      }
      if (matKey === 'ecg_screen') {
        const mat = mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#FFFFFF'),
              map: ecgTex,
              emissive: new Color('#2FD27A'),
              emissiveMap: ecgTex,
              emissiveIntensity: 2.1,
              roughness: 0.18,
              metalness: 0.05,
            }),
        );
        ecgMaterials.push(mat);
        return mat;
      }
      return mats.createIndependent(
        () =>
          new MeshStandardMaterial({
            color: new Color('#E0E8EC'),
            map: steelColor,
            normalMap: steelNormal,
            normalScale: normalScaleVec(0.22),
            roughnessMap: steelRough,
            metalnessMap: steelMetal,
            roughness: 0.2,
            metalness: 1.0,
          }),
      );
    },
    tracker,
  );

  // --- 4. 玻璃隔間外觀察走廊牆（r = 21.0m，弦中點 ≥ 20.9m） ---
  const corridorGeo = tracker.track(createScaledCylinder(21.0, 21.0, 11.2, 32, 2.5, true));
  corridorGeo.translate(0, 5.6, 0);
  const corridorMesh = new Mesh(corridorGeo, corridorWallMat);
  corridorMesh.name = 'or_outer_corridor_wall';
  setStageRole(corridorMesh, 'structure');
  root.add(corridorMesh);

  // 走廊青色裝飾帶（r = 20.85m）
  const stripGeo = tracker.track(createScaledCylinder(20.85, 20.85, 0.32, 32, 3.0, true));
  stripGeo.translate(0, 1.3, 0);
  const stripMat = mats.standard('or_corridor_strip', {
    color: new Color('#5FB3B3'),
    roughness: 0.35,
    metalness: 0.1,
    side: BackSide,
  });
  const stripMesh = new Mesh(stripGeo, stripMat);
  stripMesh.name = 'or_corridor_teal_band';
  setStageRole(stripMesh, 'structure');
  root.add(stripMesh);

  // --- 5. 高空層流送風天花板與中央多頭無影燈陣列（所有頂點 y ≥ 9.2m） ---
  const ceilParts: BufferGeometry[] = [
    transformGeo(new CylinderGeometry(21.1, 21.1, 0.3, 32), 0, 11.05, 0),
    // 中央層流送風口不鏽鋼框（y = 10.7..10.9m）
    transformGeo(createScaledBox(6.8, 0.22, 6.8, 2.0), 0, 10.8, 0),
  ];
  const ceilMesh = new Mesh(mergeAndDispose(ceilParts, tracker), hplCleanMat);
  ceilMesh.name = 'or_overhead_laminar_ceiling';
  setStageRole(ceilMesh, 'overhead');
  root.add(ceilMesh);

  // 天花板冷白 LED 面板陣列（y = 10.6m）
  const ledParts: BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    ledParts.push(
      transformGeo(
        createScaledBox(3.4, 0.08, 1.1, 2.0),
        Math.cos(a) * 9.5,
        10.72,
        Math.sin(a) * 9.5,
        0,
        -a + Math.PI / 2,
        0,
      ),
    );
  }
  const ledMesh = new Mesh(mergeAndDispose(ledParts, tracker), ceilingPanelLedMat);
  ledMesh.name = 'or_overhead_led_panels';
  setStageRole(ledMesh, 'overhead');
  root.add(ledMesh);

  // 多頭無影燈組（不鏽鋼懸臂與燈殼 + 4 顆發光無影燈盤，底面嚴格於 y = 9.28m ≥ 9.0m）
  const lampHousingParts: BufferGeometry[] = [
    // 中央旋轉吊柱（y = 9.7..10.75m）
    transformGeo(createScaledCylinder(0.28, 0.24, 1.05, 16, 1), 0, 10.22, 0),
    transformGeo(new TorusGeometry(2.15, 0.08, 8, 28), 0, 9.75, 0, Math.PI / 2, 0, 0),
  ];
  const lampLensParts: BufferGeometry[] = [];
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const lx = Math.cos(a) * 2.15;
    const lz = Math.sin(a) * 2.15;
    // 懸臂連桿
    lampHousingParts.push(
      transformGeo(createScaledBox(2.15, 0.12, 0.14, 1.2), Math.cos(a) * 1.08, 9.95, Math.sin(a) * 1.08, 0, -a, 0),
    );
    // 無影燈頭外殼（y = 9.35..9.72m）
    lampHousingParts.push(transformGeo(createScaledCylinder(0.82, 0.92, 0.26, 20, 1.2), lx, 9.54, lz));
    // 發光燈盤底面（y = 9.30..9.41m ≥ 9.0m）
    lampLensParts.push(transformGeo(new CylinderGeometry(0.84, 0.84, 0.1, 20), lx, 9.36, lz));
  }
  const lampHousingMesh = new Mesh(mergeAndDispose(lampHousingParts, tracker), medSteelMat);
  lampHousingMesh.name = 'or_shadowless_lamp_housing';
  setStageRole(lampHousingMesh, 'overhead');

  const lampLensMesh = new Mesh(mergeAndDispose(lampLensParts, tracker), surgicalLampLensMat);
  lampLensMesh.name = 'or_shadowless_lamp_lenses';
  setStageRole(lampLensMesh, 'overhead');
  root.add(lampHousingMesh, lampLensMesh);

  // --- 6. 光影（1 陰影無影燈主光 + 2 補光 = 3 動態光源，精確對齊 STAGES.operating_room.lighting） ---
  const hemi = new HemisphereLight('#F2FAFC', '#B6CBD0', 0.88);
  hemi.name = 'or_hemisphere_fill';
  root.add(hemi);

  const keyLight = new SpotLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 1200, 38, Math.PI / 2.2, 0.65, 2);
  keyLight.name = 'or_key_shadowless_spot';
  keyLight.position.set(0, 13.8, 0);
  keyLight.target.position.set(0, 0, 0);
  configureSpotShadow(keyLight, opts.quality, 2.5, 32);
  root.add(keyLight, keyLight.target);

  // low 畫質：只保留陰影主光 + 監視器心跳綠光（核心氛圍光，強度補償）；走廊冷白補光省略
  const secondaryLights = buildsSecondaryLights(opts.quality);
  const monitorGain = coreAccentGainForQuality(opts.quality);

  let corridorLight: PointLight | null = null;
  if (secondaryLights) {
    corridorLight = new PointLight(kelvinToColor(6400), 115, 26, 2);
    corridorLight.name = 'or_corridor_cool_light';
    corridorLight.position.set(0, 4.2, -18.4);
    root.add(corridorLight);
  }

  const monitorGlowLight = new PointLight('#2FD27A', 32 * monitorGain, 14, 2);
  monitorGlowLight.name = 'or_monitor_cyan_green_light';
  monitorGlowLight.position.set(14.1, 2.0, 3.2);
  root.add(monitorGlowLight);

  // --- 7. 極輕量層流微粒（high 容量 140 ≤ 1500） ---
  const laminarOrigins: ParticleOrigin[] = [
    { x: 0, y: 6.5, z: 0, spread: 8.5 },
    { x: 6, y: 5.5, z: -6, spread: 4.5 },
    { x: -6, y: 5.5, z: 6, spread: 4.5 },
  ];
  const laminarEmitter = new StageParticleEmitter({
    name: 'or_laminar_air_motes',
    behavior: 'steam',
    baseCount: 140,
    quality: opts.quality,
    size: 0.16,
    opacity: 0.16,
    texture: particleTex,
    origins: laminarOrigins,
    seed: 3031,
    tracker,
  });
  root.add(laminarEmitter.points);

  // --- 8. PMREM 環境場景（明亮均勻冷白醫療面板，玻璃與醫療鋼材潔淨高光） ---
  const envScene = createEnvScene({
    roomColor: '#CFE2E6',
    roomIntensity: 0.95,
    floorColor: '#BDD4D8',
    floorIntensity: 0.85,
    ceilingColor: '#E4F3F6',
    ceilingIntensity: 1.1,
    panels: [
      { position: [0, 6.7, 0], rotation: [Math.PI / 2, 0, 0], size: [11, 11], color: kelvinToColor(5800), intensity: 3.3 },
      { position: [9.6, 1.5, 0], rotation: [0, -Math.PI / 2, 0], size: [16, 4.5], color: '#E8F7FA', intensity: 1.8 },
      { position: [-9.6, 1.5, 0], rotation: [0, Math.PI / 2, 0], size: [16, 4.5], color: '#E8F7FA', intensity: 1.8 },
      { position: [0, 2.0, -9.6], rotation: [0, 0, 0], size: [14, 3.5], color: '#9ADBE8', intensity: 1.4 },
      { position: [0, 2.0, 9.6], rotation: [0, Math.PI, 0], size: [14, 3.5], color: '#D8EEF2', intensity: 1.5 },
    ],
  });

  // --- 9. 執行動態與戰鬥事件反應 ---
  let elapsed = 0;
  let cartShake = 0;
  let koStrobe = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    cartShake = Math.max(0, cartShake - dt * 2.4);
    koStrobe = Math.max(0, koStrobe - dt * 1.0);

    // 監視器心電圖規律心跳脈動（~72 BPM）
    const beatCycle = (elapsed * 1.2) % 1;
    const heartbeat = beatCycle < 0.14 ? Math.sin((beatCycle / 0.14) * Math.PI) : 0;
    const ecgIntensity = 1.85 + heartbeat * 0.95 + koStrobe * 1.2;
    for (const em of ecgMaterials) {
      em.emissiveIntensity = ecgIntensity;
    }
    monitorGlowLight.intensity = (28 + heartbeat * 18 + koStrobe * 24) * monitorGain;

    // 走廊燈管偶發微閃 + KO 急診閃爍
    const flickerWave = Math.sin(elapsed * 0.45);
    const tubeJitter = flickerWave > 0.94 ? 0.55 + 0.45 * Math.sin(elapsed * 48) : 1.0;
    const koFlicker = koStrobe > 0 ? 0.45 + 0.55 * Math.abs(Math.sin(elapsed * 16)) : 1.0;
    if (corridorLight) corridorLight.intensity = 115 * tubeJitter * koFlicker;

    // 自動感應門緩慢開合（週期 14s）
    const doorOpen = Math.max(0, Math.sin(elapsed * 0.45) - 0.55) / 0.45;
    const slideDist = doorOpen * 0.85;
    for (const d of slidingDoors) {
      d.mesh.position.x = d.baseX + d.tx * d.sign * slideDist;
      d.mesh.position.z = d.baseZ + d.tz * d.sign * slideDist;
    }

    // 層流送風輕拂醫療布簾
    for (let i = 0; i < curtainMeshes.length; i++) {
      const c = curtainMeshes[i]!;
      c.rotation.z = Math.sin(elapsed * 1.3 + i * 1.7) * 0.045;
    }

    // 重擊時器械推車微震
    cartGroup.position.y = cartShake > 0 ? Math.abs(Math.sin(elapsed * 52)) * cartShake * 0.025 : 0;

    laminarEmitter.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const s = e.feedback.strength === 'ultimate' ? 1.0 : e.feedback.strength === 'heavy' ? 0.7 : 0.25;
      cartShake = Math.min(1.0, cartShake + s * 0.6);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      cartShake = 1.0;
    } else if (e.type === 'ko') {
      cartShake = 1.0;
      koStrobe = 2.4;
    }
  };

  const fog = new FogExp2(spec.fog.color, spec.fog.density);
  const background = new Color('#C8D9DC');

  return {
    root,
    envScene,
    background,
    fog,
    exposure: spec.exposure,
    update,
    onCombatEvent,
    tracker,
  };
}
