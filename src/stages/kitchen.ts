import {
  BackSide,
  CircleGeometry,
  Color,
  CylinderGeometry,
  FogExp2,
  Group,
  HemisphereLight,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshStandardMaterial,
  PointLight,
  SpotLight,
  TorusGeometry,
  Vector3,
  Quaternion,
  Euler,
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
import { createRng } from './common/rng';
import {
  createHazardStripeTexture,
  createOrderScreenTexture,
  createPuddleRoughnessTexture,
  createSoftParticleTexture,
  loadStageNormal,
  loadStageTexture,
} from './common/textures';

const ISLAND_COUNT = 16;
const ISLAND_RADIUS = 14.3;

export function buildKitchenStage(opts: StageBuildOptions): StageBuild {
  const spec = STAGES.kitchen;
  const tracker = new ResourceTracker();
  const mats = new MaterialLibrary(tracker);
  const rng = createRng(1001);

  const root = new Group();
  root.name = 'stage:kitchen';

  // --- 離線 CC0 PBR 貼圖 ---
  const floorColor = loadStageTexture(opts.textures, tracker, 'kitchen/floor_tile/color.jpg', 'srgb');
  const floorNormal = loadStageNormal(opts.textures, tracker, 'kitchen/floor_tile/normal.jpg', opts.quality);
  const floorRough = loadStageTexture(opts.textures, tracker, 'kitchen/floor_tile/roughness.jpg', 'linear');

  const subwayColor = loadStageTexture(opts.textures, tracker, 'kitchen/subway_tile/color.jpg', 'srgb');
  const subwayNormal = loadStageNormal(opts.textures, tracker, 'kitchen/subway_tile/normal.jpg', opts.quality);
  const subwayRough = loadStageTexture(opts.textures, tracker, 'kitchen/subway_tile/roughness.jpg', 'linear');

  const steelColor = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/color.jpg', 'srgb');
  const steelNormal = loadStageNormal(opts.textures, tracker, 'shared/metal_brushed/normal.jpg', opts.quality);
  const steelRough = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/roughness.jpg', 'linear');
  const steelMetal = loadStageTexture(opts.textures, tracker, 'shared/metal_brushed/metalness.jpg', 'linear');

  const copperColor = loadStageTexture(opts.textures, tracker, 'kitchen/copper_oxidized/color.jpg', 'srgb');
  const copperNormal = loadStageNormal(opts.textures, tracker, 'kitchen/copper_oxidized/normal.jpg', opts.quality);
  const copperRough = loadStageTexture(opts.textures, tracker, 'kitchen/copper_oxidized/roughness.jpg', 'linear');
  const copperMetal = loadStageTexture(opts.textures, tracker, 'kitchen/copper_oxidized/metalness.jpg', 'linear');

  const woodColor = loadStageTexture(opts.textures, tracker, 'kitchen/wood_oak/color.jpg', 'srgb');
  const woodNormal = loadStageNormal(opts.textures, tracker, 'kitchen/wood_oak/normal.jpg', opts.quality);
  const woodRough = loadStageTexture(opts.textures, tracker, 'kitchen/wood_oak/roughness.jpg', 'linear');

  // --- 程序化輔助貼圖 ---
  const hazardTex = createHazardStripeTexture(tracker, 101);
  const oilRoughTex = createPuddleRoughnessTexture(tracker, 107, {
    dryRoughness: 0.72,
    wetRoughness: 0.12,
    threshold: 0.56,
  });
  const orderScreenTex = createOrderScreenTexture(tracker);
  const particleTex = createSoftParticleTexture(tracker);

  // --- 共用 PBR 材質 ---
  const floorMat = mats.standard('kitchen_floor', {
    color: new Color('#7D8287'),
    map: floorColor,
    normalMap: floorNormal,
    normalScale: normalScaleVec(0.7),
    roughnessMap: floorRough,
    roughness: 0.72,
    metalness: 0.08,
  });

  const boundaryMat = mats.standard('kitchen_boundary', {
    map: hazardTex,
    roughness: 0.58,
    metalness: 0.05,
  });

  const oilSheenMat = mats.standard('kitchen_oil_sheen', {
    color: new Color('#3B3630'),
    roughnessMap: oilRoughTex,
    roughness: 1.0,
    metalness: 0.12,
    transparent: true,
    opacity: 0.26,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const steelMat = mats.standard('kitchen_steel', {
    color: new Color('#DCE0E4'),
    map: steelColor,
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.45),
    roughnessMap: steelRough,
    metalnessMap: steelMetal,
    roughness: 0.3,
    metalness: 0.95,
  });

  const castIronMat = mats.standard('kitchen_cast_iron', {
    color: new Color('#262629'),
    normalMap: steelNormal,
    normalScale: normalScaleVec(0.65),
    roughnessMap: steelRough,
    roughness: 0.78,
    metalness: 0.72,
  });

  const burnerGlowMat = mats.standard('kitchen_burner_glow', {
    color: new Color('#2B140A'),
    emissive: new Color('#FF6514'),
    emissiveIntensity: 3.4,
    roughness: 0.4,
    metalness: 0.2,
  });

  const copperMat = mats.standard('kitchen_copper', {
    color: new Color('#E49B63'),
    map: copperColor,
    normalMap: copperNormal,
    normalScale: normalScaleVec(0.55),
    roughnessMap: copperRough,
    metalnessMap: copperMetal,
    roughness: 0.32,
    metalness: 1.0,
  });

  const woodMat = mats.standard('kitchen_wood', {
    color: new Color('#CFA272'),
    map: woodColor,
    normalMap: woodNormal,
    normalScale: normalScaleVec(0.6),
    roughnessMap: woodRough,
    roughness: 0.68,
    metalness: 0.02,
  });

  const subwayWallMat = mats.standard('kitchen_subway_wall', {
    color: new Color('#F2EFE8'),
    map: subwayColor,
    normalMap: subwayNormal,
    normalScale: normalScaleVec(0.55),
    roughnessMap: subwayRough,
    roughness: 0.18,
    metalness: 0.04,
    side: BackSide,
  });

  const ceilingSteelMat = mats.standard('kitchen_ceiling', {
    color: new Color('#44484D'),
    map: steelColor,
    roughnessMap: steelRough,
    roughness: 0.55,
    metalness: 0.65,
  });

  const warmLampMat = mats.standard('kitchen_warm_lamp', {
    color: new Color('#FFF5E0'),
    emissive: kelvinToColor(3500),
    emissiveIntensity: 2.8,
    roughness: 0.2,
    metalness: 0.0,
  });

  // --- 1. 戰鬥地板 + 12–12.8m 黃黑邊界 ---
  const arena = createArenaFloorAndBoundary({
    outerRadius: 21.1,
    floorMaterial: floorMat,
    boundaryMaterial: boundaryMat,
    floorTileMeters: 2.4,
    boundaryRepeats: 36,
    tracker,
  });
  root.add(arena.group);

  // 局部油漬／水漬低粗糙度反光斑（y = 0.0008 ∈ [-0.5, 0.001]）
  const oilGeo = tracker.track(new CircleGeometry(1, 20));
  oilGeo.rotateX(-Math.PI / 2);
  const oilCount = 14;
  const oilMesh = new InstancedMesh(oilGeo, oilSheenMat, oilCount);
  oilMesh.name = 'kitchen_floor_oil_patches';
  setStageRole(oilMesh, 'floor');
  const tmpM = new Matrix4();
  const tmpP = new Vector3();
  const tmpQ = new Quaternion();
  const tmpE = new Euler();
  const tmpS = new Vector3();
  for (let i = 0; i < oilCount; i++) {
    const a = rng.range(0, Math.PI * 2);
    const r = rng.range(2.2, 10.6);
    const sx = rng.range(0.65, 1.65);
    const sz = rng.range(0.55, 1.45);
    tmpP.set(Math.cos(a) * r, 0.0008, Math.sin(a) * r);
    tmpE.set(0, rng.range(0, Math.PI * 2), 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(sx, 1, sz);
    tmpM.compose(tmpP, tmpQ, tmpS);
    oilMesh.setMatrixAt(i, tmpM);
  }
  oilMesh.instanceMatrix.needsUpdate = true;
  root.add(oilMesh);

  // --- 2. 外環低矮物件（r ≥ 12.8m，y ≤ 1.2m）：16 座不鏽鋼灶台島、猛火爐頭、砧板、蒸籠與鍋具 ---
  const islandGeo = mergeAndDispose(
    [
      // 主體櫃身（高 0.84m，底部內縮腳座）
      transformGeo(createScaledBox(3.4, 0.74, 1.12, 1.8), 0, 0.45, 0),
      // 不鏽鋼檯面（頂面 y = 0.90m）
      transformGeo(createScaledBox(3.52, 0.08, 1.24, 1.8), 0, 0.86, 0),
      // 4 支不鏽鋼角柱
      transformGeo(createScaledBox(0.08, 0.08, 0.08, 1), -1.55, 0.04, -0.45),
      transformGeo(createScaledBox(0.08, 0.08, 0.08, 1), 1.55, 0.04, -0.45),
      transformGeo(createScaledBox(0.08, 0.08, 0.08, 1), -1.55, 0.04, 0.45),
      transformGeo(createScaledBox(0.08, 0.08, 0.08, 1), 1.55, 0.04, 0.45),
      // 低背擋板（頂面 y = 1.06m ≤ 1.2m）
      transformGeo(createScaledBox(3.52, 0.16, 0.06, 1.8), 0, 0.98, 0.58),
    ],
    tracker,
  );
  const islandInst = new InstancedMesh(islandGeo, steelMat, ISLAND_COUNT);
  islandInst.name = 'kitchen_stainless_islands';
  islandInst.receiveShadow = true;
  setStageRole(islandInst, 'prop');

  // 鑄鐵猛火爐架（偶數島每座雙爐頭 = 16 組）
  const grateGeo = mergeAndDispose(
    [
      transformGeo(new TorusGeometry(0.24, 0.032, 8, 16), 0, 0.055, 0, Math.PI / 2, 0, 0),
      transformGeo(createScaledBox(0.54, 0.05, 0.04, 0.6), 0, 0.04, 0),
      transformGeo(createScaledBox(0.04, 0.05, 0.54, 0.6), 0, 0.04, 0),
    ],
    tracker,
  );
  const burnerRingGeo = tracker.track(new CylinderGeometry(0.16, 0.18, 0.04, 14));
  const burnerInst = new InstancedMesh(grateGeo, castIronMat, 16);
  burnerInst.name = 'kitchen_wok_grates';
  setStageRole(burnerInst, 'prop');

  const burnerGlowInst = new InstancedMesh(burnerRingGeo, burnerGlowMat, 16);
  burnerGlowInst.name = 'kitchen_burner_glows';
  setStageRole(burnerGlowInst, 'prop');

  // 銅湯鍋置於部分爐頭與備料島（高 0.22m → 頂面 y = 1.15m ≤ 1.2m）
  const potGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.2, 0.18, 0.22, 16, 0.8), 0, 0.11, 0),
      transformGeo(new TorusGeometry(0.2, 0.015, 6, 16), 0, 0.21, 0, Math.PI / 2, 0, 0),
    ],
    tracker,
  );
  const counterPotInst = new InstancedMesh(potGeo, copperMat, 8);
  counterPotInst.name = 'kitchen_counter_pots';
  setStageRole(counterPotInst, 'prop');

  // 木砧板（奇數備料島 × 8）
  const boardGeo = tracker.track(createScaledBox(0.85, 0.055, 0.55, 0.8));
  const boardInst = new InstancedMesh(boardGeo, woodMat, 8);
  boardInst.name = 'kitchen_chopping_boards';
  setStageRole(boardInst, 'prop');

  // 竹製蒸籠（8 疊 × 雙層，高 0.24m → 頂面 y = 1.14m ≤ 1.2m）
  const steamerGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.23, 0.23, 0.11, 16, 0.8), 0, 0.055, 0),
      transformGeo(createScaledCylinder(0.235, 0.235, 0.11, 16, 0.8), 0, 0.165, 0),
      transformGeo(createScaledCylinder(0.21, 0.235, 0.035, 16, 0.8), 0, 0.235, 0),
    ],
    tracker,
  );
  const steamerInst = new InstancedMesh(steamerGeo, woodMat, 8);
  steamerInst.name = 'kitchen_bamboo_steamers';
  setStageRole(steamerInst, 'prop');

  const flameOrigins: ParticleOrigin[] = [];
  const steamOrigins: ParticleOrigin[] = [];

  let burnerIdx = 0;
  let prepIdx = 0;

  for (let i = 0; i < ISLAND_COUNT; i++) {
    const theta = (i / ISLAND_COUNT) * Math.PI * 2 + Math.PI / ISLAND_COUNT;
    const cx = Math.cos(theta) * ISLAND_RADIUS;
    const cz = Math.sin(theta) * ISLAND_RADIUS;
    // 島正面朝向場地中心
    const yaw = Math.atan2(-cx, -cz);
    tmpE.set(0, yaw, 0);
    tmpQ.setFromEuler(tmpE);
    tmpP.set(cx, 0, cz);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    islandInst.setMatrixAt(i, tmpM);

    // 切線方向（沿灶台長邊）
    const tx = -Math.sin(theta);
    const tz = Math.cos(theta);

    if (i % 2 === 0) {
      // 猛火雙爐灶島
      for (const offset of [-0.85, 0.85]) {
        const bx = cx + tx * offset;
        const bz = cz + tz * offset;
        tmpP.set(bx, 0.9, bz);
        tmpM.compose(tmpP, tmpQ, tmpS);
        burnerInst.setMatrixAt(burnerIdx, tmpM);

        tmpP.set(bx, 0.92, bz);
        tmpM.compose(tmpP, tmpQ, tmpS);
        burnerGlowInst.setMatrixAt(burnerIdx, tmpM);

        flameOrigins.push({ x: bx, y: 0.98, z: bz, spread: 0.16 });
        burnerIdx++;
      }
      // 每座爐灶旁放一隻銅湯鍋
      const px = cx - Math.cos(theta) * 0.12;
      const pz = cz - Math.sin(theta) * 0.12;
      tmpP.set(px, 0.9, pz);
      tmpM.compose(tmpP, tmpQ, tmpS);
      counterPotInst.setMatrixAt(Math.floor(i / 2), tmpM);
      steamOrigins.push({ x: px, y: 1.14, z: pz, spread: 0.18 });
    } else {
      // 備料台島：木砧板 + 竹蒸籠
      const bx = cx - tx * 0.72;
      const bz = cz - tz * 0.72;
      tmpP.set(bx, 0.928, bz);
      tmpM.compose(tmpP, tmpQ, tmpS);
      boardInst.setMatrixAt(prepIdx, tmpM);

      const sx = cx + tx * 0.82;
      const sz = cz + tz * 0.82;
      tmpP.set(sx, 0.9, sz);
      tmpM.compose(tmpP, tmpQ, tmpS);
      steamerInst.setMatrixAt(prepIdx, tmpM);

      steamOrigins.push({ x: sx, y: 1.16, z: sz, spread: 0.22 });
      prepIdx++;
    }
  }
  islandInst.instanceMatrix.needsUpdate = true;
  burnerInst.instanceMatrix.needsUpdate = true;
  burnerGlowInst.instanceMatrix.needsUpdate = true;
  counterPotInst.instanceMatrix.needsUpdate = true;
  boardInst.instanceMatrix.needsUpdate = true;
  steamerInst.instanceMatrix.needsUpdate = true;

  root.add(islandInst, burnerInst, burnerGlowInst, counterPotInst, boardInst, steamerInst);

  // --- 3. 外環高結構（12.8–20m，8 扇區 cameraOccluder + 獨立材質）：排油煙罩、立柱、冷藏櫃、點單螢幕 ---
  const occluders = new OccluderSectorBuilder('kitchen');

  for (let s = 0; s < 8; s++) {
    const theta = (s + 0.5) * (Math.PI / 4);
    const secIdx = sectorIndexForAngle(theta);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    const yaw = Math.atan2(-cosT, -sinT);

    // 不鏽鋼立柱（r = 16.4m，y = 0..10.4m）
    const colR = 16.4;
    const colGeo = transformGeo(
      createScaledBox(0.52, 10.4, 0.52, 2.0),
      cosT * colR,
      5.2,
      sinT * colR,
      0,
      yaw,
      0,
    );
    occluders.addGeometry(secIdx, 'steel', colGeo, { role: 'structure' });

    // 大型抽油煙罩罩體與風管（位於灶台上方 r = 14.8m，y = 2.85..10.2m）
    const hoodR = 14.85;
    const hoodBody = transformGeo(
      createScaledBox(4.8, 0.9, 1.85, 2.0),
      cosT * hoodR,
      3.3,
      sinT * hoodR,
      0,
      yaw,
      0,
    );
    const hoodLip = transformGeo(
      createScaledBox(4.95, 0.14, 1.98, 2.0),
      cosT * hoodR,
      2.82,
      sinT * hoodR,
      0,
      yaw,
      0,
    );
    const duct = transformGeo(
      createScaledBox(1.1, 6.4, 0.9, 2.0),
      cosT * (hoodR + 0.35),
      6.95,
      sinT * (hoodR + 0.35),
      0,
      yaw,
      0,
    );
    occluders.addGeometry(secIdx, 'steel', hoodBody, { role: 'structure' });
    occluders.addGeometry(secIdx, 'steel', hoodLip, { role: 'structure' });
    occluders.addGeometry(secIdx, 'steel', duct, { role: 'structure' });

    // 抽油煙機暗色格柵濾網
    const baffle = transformGeo(
      createScaledBox(4.4, 0.08, 1.35, 1.5),
      cosT * hoodR,
      2.8,
      sinT * hoodR,
      0,
      yaw,
      0,
    );
    occluders.addGeometry(secIdx, 'dark_metal', baffle, { role: 'structure' });
    steamOrigins.push({ x: cosT * hoodR, y: 2.35, z: sinT * hoodR, spread: 1.4 });

    // 商用不鏽鋼雙門冷藏櫃與層架（r = 18.2m，y = 0..2.55m）
    const fridgeR = 18.2;
    const tx = -sinT;
    const tz = cosT;
    const fridge = transformGeo(
      createScaledBox(1.75, 2.55, 0.95, 1.8),
      cosT * fridgeR + tx * 2.1,
      1.275,
      sinT * fridgeR + tz * 2.1,
      0,
      yaw,
      0,
    );
    occluders.addGeometry(secIdx, 'steel', fridge, { role: 'prop' });

    // 備料架與出餐口層板（r = 18.0m）
    const shelfL = transformGeo(
      createScaledBox(0.08, 2.3, 0.72, 1.2),
      cosT * fridgeR - tx * 2.8,
      1.15,
      sinT * fridgeR - tz * 2.8,
      0,
      yaw,
      0,
    );
    const shelfR = transformGeo(
      createScaledBox(0.08, 2.3, 0.72, 1.2),
      cosT * fridgeR - tx * 1.1,
      1.15,
      sinT * fridgeR - tz * 1.1,
      0,
      yaw,
      0,
    );
    occluders.addGeometry(secIdx, 'dark_metal', shelfL, { role: 'prop' });
    occluders.addGeometry(secIdx, 'dark_metal', shelfR, { role: 'prop' });
    for (const sy of [0.55, 1.25, 1.95]) {
      const board = transformGeo(
        createScaledBox(1.78, 0.06, 0.7, 1.4),
        cosT * fridgeR - tx * 1.95,
        sy,
        sinT * fridgeR - tz * 1.95,
        0,
        yaw,
        0,
      );
      occluders.addGeometry(secIdx, 'steel', board, { role: 'prop' });
    }

    // 奇數扇區加裝點單螢幕（POS KDS），獨立發光螢幕材質
    if (s % 2 === 0) {
      const screenR = 14.3;
      const screenFrame = transformGeo(
        createScaledBox(0.95, 0.56, 0.08, 1),
        cosT * screenR,
        2.35,
        sinT * screenR,
        0,
        yaw,
        0,
      );
      occluders.addGeometry(secIdx, 'dark_metal', screenFrame, { role: 'prop' });
      const screenFace = transformGeo(
        createScaledBox(0.84, 0.46, 0.02, 0.84),
        cosT * (screenR - 0.05),
        2.35,
        sinT * (screenR - 0.05),
        0,
        yaw,
        0,
      );
      occluders.addGeometry(secIdx, 'order_screen', screenFace, { role: 'prop' });
    }
  }

  // 每扇區建立獨立材質實例，支援整合層逐扇區淡出
  occluders.build(
    root,
    (matKey) => {
      if (matKey === 'dark_metal') {
        return mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#2D3035'),
              normalMap: steelNormal,
              normalScale: normalScaleVec(0.5),
              roughnessMap: steelRough,
              roughness: 0.62,
              metalness: 0.8,
            }),
        );
      }
      if (matKey === 'order_screen') {
        return mats.createIndependent(
          () =>
            new MeshStandardMaterial({
              color: new Color('#FFFFFF'),
              map: orderScreenTex,
              emissive: new Color('#FFFFFF'),
              emissiveMap: orderScreenTex,
              emissiveIntensity: 1.25,
              roughness: 0.22,
              metalness: 0.1,
            }),
        );
      }
      return mats.createIndependent(
        () =>
          new MeshStandardMaterial({
            color: new Color('#D9DEE3'),
            map: steelColor,
            normalMap: steelNormal,
            normalScale: normalScaleVec(0.45),
            roughnessMap: steelRough,
            metalnessMap: steelMetal,
            roughness: 0.28,
            metalness: 0.94,
          }),
      );
    },
    tracker,
  );

  // --- 4. 遠處圍牆（r = 21.0m，32 邊，弦中點 r = 20.9m ≥ 20m，不屬鏡頭遮擋環帶）：白色亮面地鐵磚牆 ---
  const wallGeo = tracker.track(createScaledCylinder(21.0, 21.0, 11.2, 32, 2.2, true));
  wallGeo.translate(0, 5.6, 0);
  const wallMesh = new Mesh(wallGeo, subwayWallMat);
  wallMesh.name = 'kitchen_subway_tile_wall';
  wallMesh.receiveShadow = true;
  setStageRole(wallMesh, 'structure');
  root.add(wallMesh);

  // --- 5. 高空天花板、管線與吊掛銅鍋架（所有頂點 y ≥ 9.25m） ---
  const ceilingParts: BufferGeometry[] = [
    transformGeo(new CylinderGeometry(21.2, 21.2, 0.35, 32), 0, 11.2, 0),
  ];
  // 十字主通風管線與鋼樑（底面 y ≥ 10.1m）
  for (let b = -1; b <= 1; b++) {
    ceilingParts.push(transformGeo(createScaledBox(39.0, 0.45, 0.55, 2.5), 0, 10.75, b * 6.5));
    ceilingParts.push(transformGeo(createScaledBox(0.55, 0.45, 39.0, 2.5), b * 6.5, 10.35, 0));
  }
  const ceilingGeo = mergeAndDispose(ceilingParts, tracker);
  const ceilingMesh = new Mesh(ceilingGeo, ceilingSteelMat);
  ceilingMesh.name = 'kitchen_overhead_ceiling_ducts';
  setStageRole(ceilingMesh, 'overhead');
  root.add(ceilingMesh);

  // 暖色商用線型吸頂燈條（y = 9.95m）
  const lampParts: BufferGeometry[] = [];
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    lampParts.push(
      transformGeo(
        createScaledBox(4.2, 0.12, 0.32, 2),
        Math.cos(a) * 8.5,
        9.98,
        Math.sin(a) * 8.5,
        0,
        -a + Math.PI / 2,
        0,
      ),
    );
  }
  lampParts.push(transformGeo(new TorusGeometry(2.6, 0.12, 8, 24), 0, 10.05, 0, Math.PI / 2, 0, 0));
  const lampMesh = new Mesh(mergeAndDispose(lampParts, tracker), warmLampMat);
  lampMesh.name = 'kitchen_overhead_lamps';
  setStageRole(lampMesh, 'overhead');
  root.add(lampMesh);

  // 吊掛銅鍋架（靜止底面 y = 9.60m；最大擺幅全相位下底面仍 ≥ 9.35m > 9.0m）
  const potRackGroup = new Group();
  potRackGroup.name = 'kitchen_hanging_pot_rack';
  potRackGroup.position.set(0, 10.76, 0);

  const rackFrameGeo = mergeAndDispose(
    [
      transformGeo(new TorusGeometry(6.8, 0.08, 8, 32), 0, -0.68, 0, Math.PI / 2, 0, 0),
      transformGeo(createScaledCylinder(0.04, 0.04, 0.94, 8, 1), 6.8, -0.21, 0),
      transformGeo(createScaledCylinder(0.04, 0.04, 0.94, 8, 1), -6.8, -0.21, 0),
      transformGeo(createScaledCylinder(0.04, 0.04, 0.94, 8, 1), 0, -0.21, 6.8),
      transformGeo(createScaledCylinder(0.04, 0.04, 0.94, 8, 1), 0, -0.21, -6.8),
    ],
    tracker,
  );
  const rackFrameMesh = new Mesh(rackFrameGeo, castIronMat);
  rackFrameMesh.name = 'kitchen_pot_rack_frame';
  setStageRole(rackFrameMesh, 'overhead');
  potRackGroup.add(rackFrameMesh);

  // 16 隻吊掛銅鍋（掛於架下 y_local = -0.74 → 靜止底面 world y = 9.60m，全相位最大擺幅恆 ≥ 9.35m）
  const hangPanGeo = mergeAndDispose(
    [
      transformGeo(createScaledCylinder(0.24, 0.21, 0.1, 14, 0.8), 0, -0.18, 0, Math.PI / 2, 0, 0),
      transformGeo(createScaledBox(0.04, 0.24, 0.03, 0.5), 0, -0.02, 0),
    ],
    tracker,
  );
  const hangPans = new InstancedMesh(hangPanGeo, copperMat, 16);
  hangPans.name = 'kitchen_hanging_copper_pans';
  setStageRole(hangPans, 'overhead');
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    tmpP.set(Math.cos(a) * 6.8, -0.74, Math.sin(a) * 6.8);
    tmpE.set(0, -a, 0);
    tmpQ.setFromEuler(tmpE);
    tmpS.set(1, 1, 1);
    tmpM.compose(tmpP, tmpQ, tmpS);
    hangPans.setMatrixAt(i, tmpM);
  }
  hangPans.instanceMatrix.needsUpdate = true;
  potRackGroup.add(hangPans);
  root.add(potRackGroup);

  // --- 6. 光影（1 陰影主光 + 3 補光 = 4 動態光源） ---
  const hemi = new HemisphereLight('#FFF1DC', '#3E2F24', 0.58);
  hemi.name = 'kitchen_hemisphere_fill';
  root.add(hemi);

  const keyLight = new SpotLight(kelvinToColor(spec.lighting.key.colorTemperatureK), 1050, 38, Math.PI / 2.3, 0.55, 2);
  keyLight.name = 'kitchen_key_spot';
  keyLight.position.set(0, 14.2, 0);
  keyLight.target.position.set(0, 0, 0);
  configureSpotShadow(keyLight, opts.quality, 2.5, 32);
  root.add(keyLight, keyLight.target);

  // low 畫質：只保留陰影主光 + 猛火爐火光 A（核心氛圍光，強度補償）；火光 B 與出餐口暖光省略
  const secondaryLights = buildsSecondaryLights(opts.quality);
  const flameGain = coreAccentGainForQuality(opts.quality);

  const flameLightA = new PointLight('#FF6A1A', 95 * flameGain, 19, 2);
  flameLightA.name = 'kitchen_burner_fire_light_a';
  flameLightA.position.set(13.5, 1.55, 0);
  root.add(flameLightA);

  let flameLightB: PointLight | null = null;
  let passWarmLight: PointLight | null = null;
  if (secondaryLights) {
    flameLightB = new PointLight('#FF7824', 95, 19, 2);
    flameLightB.name = 'kitchen_burner_fire_light_b';
    flameLightB.position.set(-13.5, 1.55, 0);
    root.add(flameLightB);

    passWarmLight = new PointLight(kelvinToColor(3200), 110, 22, 2);
    passWarmLight.name = 'kitchen_pass_warm_light';
    passWarmLight.position.set(0, 3.6, -15.2);
    root.add(passWarmLight);
  }

  // --- 7. 環境動態粒子（high 合計 680 ≤ 1500） ---
  const flameEmitter = new StageParticleEmitter({
    name: 'kitchen_burner_flames',
    behavior: 'flame',
    baseCount: 420,
    quality: opts.quality,
    size: 0.42,
    opacity: 0.88,
    texture: particleTex,
    origins: flameOrigins,
    seed: 1011,
    tracker,
  });
  const steamEmitter = new StageParticleEmitter({
    name: 'kitchen_cooking_steam',
    behavior: 'steam',
    baseCount: 260,
    quality: opts.quality,
    size: 0.92,
    opacity: 0.28,
    texture: particleTex,
    origins: steamOrigins,
    seed: 1012,
    tracker,
  });
  root.add(flameEmitter.points, steamEmitter.points);

  // --- 8. PMREM 環境場景（暖白高亮面板，強化不鏽鋼與銅鍋反射） ---
  const envScene = createEnvScene({
    roomColor: '#4A3B30',
    roomIntensity: 0.75,
    floorColor: '#2B2520',
    floorIntensity: 0.6,
    ceilingColor: '#5C4A3A',
    ceilingIntensity: 0.85,
    panels: [
      { position: [0, 6.6, 0], rotation: [Math.PI / 2, 0, 0], size: [12, 12], color: kelvinToColor(3500), intensity: 3.4 },
      { position: [0, 3.0, -9.6], rotation: [0, 0, 0], size: [14, 3.5], color: '#FFE6C4', intensity: 2.2 },
      { position: [9.6, -1.5, 0], rotation: [0, -Math.PI / 2, 0], size: [14, 2.2], color: '#FF7824', intensity: 2.8 },
      { position: [-9.6, -1.5, 0], rotation: [0, Math.PI / 2, 0], size: [14, 2.2], color: '#FF7824', intensity: 2.8 },
      { position: [0, 2.5, 9.6], rotation: [0, Math.PI, 0], size: [12, 3.0], color: '#FFF0D8', intensity: 1.8 },
    ],
  });

  // --- 9. 執行動態與戰鬥事件反應（零 per-frame 物件配置） ---
  let elapsed = 0;
  let rackSwayAmp = 0.008;
  let rackSwayPhase = 0;
  let koSurge = 0;

  const update = (rawDt: number): void => {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    elapsed += dt;
    koSurge = Math.max(0, koSurge - dt * 1.1);
    rackSwayAmp = Math.max(0.008, rackSwayAmp - dt * 0.025);
    rackSwayPhase += dt * 2.4;

    const flickerA = 1 + Math.sin(elapsed * 14.3) * 0.14 + Math.sin(elapsed * 29.7) * 0.08;
    const flickerB = 1 + Math.cos(elapsed * 13.1 + 1.2) * 0.14 + Math.sin(elapsed * 25.4) * 0.08;
    const koBoost = 1 + koSurge * 0.65;

    flameLightA.intensity = 95 * flickerA * koBoost * flameGain;
    if (flameLightB) flameLightB.intensity = 95 * flickerB * koBoost;
    if (passWarmLight) passWarmLight.intensity = 110 * (1 + koSurge * 0.25 * Math.sin(elapsed * 22));
    burnerGlowMat.emissiveIntensity = 3.2 * (0.9 + 0.15 * flickerA) * koBoost;

    // 吊掛銅鍋架微幅擺盪（最大單軸擺幅 ≤ 0.025 rad，全相位下底面恆 ≥ 9.35m）
    potRackGroup.rotation.x = Math.sin(rackSwayPhase) * rackSwayAmp;
    potRackGroup.rotation.z = Math.cos(rackSwayPhase * 0.85) * rackSwayAmp * 0.7;

    flameEmitter.update(dt);
    steamEmitter.update(dt);
  };

  const onCombatEvent = (e: CombatEvent): void => {
    if (e.type === 'hit') {
      const strength = e.feedback.strength === 'ultimate' ? 1.4 : e.feedback.strength === 'heavy' ? 0.9 : 0.35;
      rackSwayAmp = Math.min(0.025, rackSwayAmp + strength * 0.011);
      flameEmitter.triggerBurst(strength * 0.8);
      steamEmitter.triggerBurst(strength * 0.5);
    } else if (e.type === 'guard_break' || e.type === 'boundary_impact') {
      rackSwayAmp = Math.min(0.025, rackSwayAmp + 0.014);
      flameEmitter.triggerBurst(1.0);
      steamEmitter.triggerBurst(0.8);
    } else if (e.type === 'ko') {
      koSurge = 2.0;
      rackSwayAmp = 0.025;
      flameEmitter.triggerBurst(2.0);
      steamEmitter.triggerBurst(1.5);
    }
  };

  const fog = new FogExp2(spec.fog.color, spec.fog.density);
  const background = new Color('#241A14');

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
