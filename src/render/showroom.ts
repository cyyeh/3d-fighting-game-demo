/**
 * 選角展示台。與戰鬥共用同一個 WebGLRenderer，自己的場景與燈光。
 * 角色面向 +Z（yaw = 0 正對鏡頭）；雙人時 P1 在左、略朝中心。
 */

import {
  CircleGeometry,
  Color,
  DirectionalLight,
  HemisphereLight,
  InstancedMesh,
  Mesh,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PMREMGenerator,
  Scene,
  type Object3D,
  type WebGLRenderTarget,
} from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { MOVE_TIMINGS, loadCharacterRig, type CharacterRigInstanceExt } from '../assets/characters';
import type {
  CreateShowroomView,
  FighterPreview,
  NormalizedRect,
  ShowroomPose,
  ShowroomView,
} from '../game/contracts';
import { RENDER_CONVENTIONS, type QualityTier } from '../types/assets';
import type { FighterId, PlayerSlot } from '../types/combat';
import { shadowMapSizeForQuality } from './renderer';

/**
 * 對齊選角畫面 1280×720 安全區：水平 NDC ±0.56（22%–78%），
 * 腳底距視窗底邊 ≥ 20%，頭頂不超過底邊往上 84%。
 */
export const SHOWROOM_CAMERA = {
  fov: 28,
  position: { x: 0, y: 1.02, z: 5.8 },
  lookAt: { x: 0, y: 0.86, z: 0 },
} as const;

/**
 * 取景要容納的角色外框（公尺）。高度含頭頂上方的帽子與舉起的道具；
 * 半寬含出招時伸出的手腳與道具，雙人時為 ±0.7 的站位再加一個身位。
 */
export const SHOWROOM_SUBJECT = {
  minY: -0.03,
  maxY: 1.95,
  soloHalfWidth: 0.95,
  duoHalfWidth: 1.5,
  /** 外框佔可見區的比例上限（四周留邊）。 */
  fill: 0.92,
  /** 鏡頭高於取景中心的量，沿用 SHOWROOM_CAMERA 的微俯角。 */
  cameraRise: 0.16,
  minFov: 8,
  maxFov: 110,
} as const;

/** 小於此比例的矩形視為無效（版面尚未量到尺寸），退回全畫布取景。 */
const MIN_VIEWPORT_SPAN = 0.04;

export interface ShowroomViewOffset {
  fullWidth: number;
  fullHeight: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ShowroomFraming {
  /** 垂直視野（度），對應整張畫布的高度。 */
  fov: number;
  position: { x: number; y: number; z: number };
  lookAt: { x: number; y: number; z: number };
  /**
   * PerspectiveCamera.setViewOffset 的參數：把光軸從畫布中心平移到可見區中心（鏡頭不轉動，
   * 角色沒有透視歪斜）。null = 不平移。fullWidth / fullHeight = 畫布寬高比。
   */
  viewOffset: ShowroomViewOffset | null;
}

export interface ShowroomFramingInput {
  /** 畫布寬 / 高。 */
  aspect: number;
  /** true = 只有一位角色（置中）；false = 雙人左右分站。 */
  solo: boolean;
  /** 展示台可見區（畫布比例座標，原點左上）；null = 全畫布。 */
  viewport: NormalizedRect | null;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** 夾進畫布範圍；無效或過小時回傳 null。 */
export function normalizeShowroomViewport(rect: NormalizedRect | null | undefined): NormalizedRect | null {
  if (!rect) return null;
  const values = [rect.x, rect.y, rect.width, rect.height];
  if (!values.every((value) => typeof value === 'number' && Number.isFinite(value))) return null;
  const left = clamp01(rect.x);
  const top = clamp01(rect.y);
  const right = clamp01(rect.x + rect.width);
  const bottom = clamp01(rect.y + rect.height);
  const width = right - left;
  const height = bottom - top;
  if (width < MIN_VIEWPORT_SPAN || height < MIN_VIEWPORT_SPAN) return null;
  return { x: left, y: top, width, height };
}

function fovFromTan(tanHalf: number): number {
  const fov = (2 * Math.atan(tanHalf) * 180) / Math.PI;
  return Math.min(SHOWROOM_SUBJECT.maxFov, Math.max(SHOWROOM_SUBJECT.minFov, fov));
}

/**
 * 選角展示台取景。
 * - viewport = null：沿用 SHOWROOM_CAMERA（桌機 16:9 構圖不變）；畫布太窄、角色會被左右裁切時才放大視野。
 * - 有 viewport：光軸平移到可見區中心，視野放大或縮小到角色外框剛好完整落在可見區內
 *   （單人看 soloHalfWidth、雙人看 duoHalfWidth，高度看 minY–maxY）。
 */
export function solveShowroomFraming(input: ShowroomFramingInput): ShowroomFraming {
  const aspect = Number.isFinite(input.aspect) && input.aspect > 0 ? Math.max(input.aspect, 0.2) : 16 / 9;
  const halfWidth = input.solo ? SHOWROOM_SUBJECT.soloHalfWidth : SHOWROOM_SUBJECT.duoHalfWidth;
  const fill = SHOWROOM_SUBJECT.fill;
  const viewport = normalizeShowroomViewport(input.viewport);

  if (!viewport) {
    const distance = Math.hypot(
      SHOWROOM_CAMERA.position.z - SHOWROOM_CAMERA.lookAt.z,
      SHOWROOM_CAMERA.position.y - SHOWROOM_CAMERA.lookAt.y,
    );
    const tanBase = Math.tan((SHOWROOM_CAMERA.fov * Math.PI) / 360);
    const tanWidth = halfWidth / (distance * aspect * fill);
    return {
      fov: fovFromTan(Math.max(tanBase, tanWidth)),
      position: { ...SHOWROOM_CAMERA.position },
      lookAt: { ...SHOWROOM_CAMERA.lookAt },
      viewOffset: null,
    };
  }

  const centerY = (SHOWROOM_SUBJECT.minY + SHOWROOM_SUBJECT.maxY) * 0.5;
  const halfHeight = (SHOWROOM_SUBJECT.maxY - SHOWROOM_SUBJECT.minY) * 0.5;
  const position = { x: 0, y: centerY + SHOWROOM_SUBJECT.cameraRise, z: SHOWROOM_CAMERA.position.z };
  const lookAt = { x: 0, y: centerY, z: 0 };
  const distance = Math.hypot(position.z - lookAt.z, position.y - lookAt.y);
  // 可見區佔畫布高度 viewport.height、寬度 viewport.width：換算成整張畫布的半視角正切。
  const tanHeight = halfHeight / (distance * viewport.height * fill);
  const tanWidth = halfWidth / (distance * viewport.width * aspect * fill);
  const centerX = viewport.x + viewport.width * 0.5;
  const centerYNorm = viewport.y + viewport.height * 0.5;
  return {
    fov: fovFromTan(Math.max(tanHeight, tanWidth)),
    position,
    lookAt,
    viewOffset: {
      fullWidth: aspect,
      fullHeight: 1,
      x: (0.5 - centerX) * aspect,
      y: 0.5 - centerYNorm,
      width: aspect,
      height: 1,
    },
  };
}

const VICTORY_SECONDS = 2.2;
const POSE_HOLD = 0.15;
/** 單人↔雙人切換時視野的阻尼；版面或畫布尺寸改變時直接對齊。 */
const FOV_LAMBDA = 10;

export interface SlotTransform {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** solo 時置中；雙人時 P1（0）在 −X、P2 在 +X，yaw 朝場地中心微轉。 */
export function showroomSlotTransform(slot: PlayerSlot, solo: boolean): SlotTransform {
  if (solo) return { x: 0, y: 0, z: 0, yaw: 0 };
  return slot === 0 ? { x: -0.7, y: 0, z: 0, yaw: 0.16 } : { x: 0.7, y: 0, z: 0, yaw: -0.16 };
}

export function showroomPoseDuration(fighterId: FighterId, pose: ShowroomPose): number {
  if (pose === 'idle') return 0;
  if (pose === 'victory') return VICTORY_SECONDS;
  return MOVE_TIMINGS[fighterId][pose].total / 60;
}

/** 攻擊與 victory 播完後回到 idle。 */
export function stepShowroomClock(
  pose: ShowroomPose,
  elapsed: number,
  duration: number,
  dt: number,
): { pose: ShowroomPose; elapsed: number } {
  if (pose === 'idle') return { pose: 'idle', elapsed: 0 };
  const next = elapsed + Math.max(0, dt);
  if (next >= duration + POSE_HOLD) return { pose: 'idle', elapsed: 0 };
  return { pose, elapsed: next };
}

function samePreview(a: FighterPreview | null, b: FighterPreview | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.fighterId === b.fighterId && a.variant === b.variant;
}

/**
 * RoomEnvironment.dispose() 只釋放幾何與材質。6 個盒子是 InstancedMesh，
 * instanceMatrix 的 GL buffer 要等物件自己的 dispose 事件才會刪除。
 * 每次進入選角都烘焙一次，漏這一步就會每場多留 1 個 buffer。
 */
export function disposeRoomEnvironment(room: Object3D): void {
  const instances: InstancedMesh[] = [];
  room.traverse((obj) => {
    if (obj instanceof InstancedMesh) instances.push(obj);
  });
  for (const mesh of instances) mesh.dispose();
  if ('dispose' in room && typeof room.dispose === 'function') room.dispose();
}

function canBake(renderer: { getContext?: () => unknown }): boolean {
  try {
    return typeof renderer.getContext === 'function' && renderer.getContext() != null;
  } catch {
    return false;
  }
}

interface SlotRuntime {
  token: number;
  preview: FighterPreview | null;
  rig: CharacterRigInstanceExt | null;
  pose: ShowroomPose;
  elapsed: number;
  instance: number;
}

function emptySlot(): SlotRuntime {
  return { token: 0, preview: null, rig: null, pose: 'idle', elapsed: 0, instance: 1 };
}

export const createShowroomView: CreateShowroomView = (options): ShowroomView => {
  const scene = new Scene();
  scene.background = new Color(0x12161c);
  const camera = new PerspectiveCamera(SHOWROOM_CAMERA.fov, Math.max(options.gameRenderer.aspect, 0.2), 0.1, 40);
  camera.position.set(SHOWROOM_CAMERA.position.x, SHOWROOM_CAMERA.position.y, SHOWROOM_CAMERA.position.z);
  camera.lookAt(SHOWROOM_CAMERA.lookAt.x, SHOWROOM_CAMERA.lookAt.y, SHOWROOM_CAMERA.lookAt.z);

  const hemi = new HemisphereLight(0xd7e2ee, 0x3a332c, 0.72);
  const key = new DirectionalLight(0xfff1df, 3.2);
  key.position.set(2.4, 5.4, 3.4);
  key.castShadow = true;
  const shadowSize = shadowMapSizeForQuality(options.quality, options.gameRenderer.mobile === true);
  key.shadow.mapSize.set(shadowSize, shadowSize);
  key.shadow.camera.near = 0.4;
  key.shadow.camera.far = 16;
  key.shadow.camera.left = -4;
  key.shadow.camera.right = 4;
  key.shadow.camera.top = 4;
  key.shadow.camera.bottom = -4;
  key.shadow.bias = -0.0004;
  const fill = new DirectionalLight(0xc5d7ea, 1.15);
  fill.position.set(-3.2, 2.4, -1.5);
  scene.add(hemi, key, fill);

  const floorGeo = new CircleGeometry(3.6, 48);
  floorGeo.rotateX(-Math.PI / 2);
  const floorMat = new MeshStandardMaterial({ color: 0x2c3138, roughness: 0.88, metalness: 0.04 });
  const floor = new Mesh(floorGeo, floorMat);
  floor.receiveShadow = true;
  scene.add(floor);

  let envTarget: WebGLRenderTarget | null = null;
  if (canBake(options.gameRenderer.renderer)) {
    const room = new RoomEnvironment();
    const pmrem = new PMREMGenerator(options.gameRenderer.renderer);
    try {
      envTarget = pmrem.fromScene(room, 0.04);
      scene.environment = envTarget.texture;
    } catch {
      envTarget = null;
      scene.environment = null;
    } finally {
      pmrem.dispose();
      disposeRoomEnvironment(room);
    }
  }

  const slots: [SlotRuntime, SlotRuntime] = [emptySlot(), emptySlot()];
  let disposed = false;
  const quality: QualityTier = options.quality;
  let viewport: NormalizedRect | null = null;
  let framedLayout = '';
  let framedFov: number = SHOWROOM_CAMERA.fov;

  /** 依目前畫布比例、可見區與人數更新鏡頭。版面改變時直接對齊，只有人數改變時以阻尼過渡。 */
  const frameCamera = (dt: number): void => {
    const aspect = Math.max(options.gameRenderer.aspect, 0.2);
    const solo = (slots[0].preview ? 1 : 0) + (slots[1].preview ? 1 : 0) < 2;
    const framing = solveShowroomFraming({ aspect, solo, viewport });
    const layoutKey = viewport
      ? `${aspect}|${viewport.x}|${viewport.y}|${viewport.width}|${viewport.height}`
      : `${aspect}|full`;
    const snap = layoutKey !== framedLayout;
    framedLayout = layoutKey;
    if (snap || Math.abs(framing.fov - framedFov) < 0.02) framedFov = framing.fov;
    else if (dt > 0) framedFov += (framing.fov - framedFov) * (1 - Math.exp(-FOV_LAMBDA * dt));
    camera.fov = framedFov;
    camera.position.set(framing.position.x, framing.position.y, framing.position.z);
    camera.lookAt(framing.lookAt.x, framing.lookAt.y, framing.lookAt.z);
    const offset = framing.viewOffset;
    if (offset) {
      camera.setViewOffset(offset.fullWidth, offset.fullHeight, offset.x, offset.y, offset.width, offset.height);
    } else {
      camera.aspect = aspect;
      camera.clearViewOffset();
    }
  };

  const layout = (): void => {
    const count = (slots[0].preview ? 1 : 0) + (slots[1].preview ? 1 : 0);
    const solo = count < 2;
    for (const slot of [0, 1] as const) {
      const rig = slots[slot].rig;
      if (!rig) continue;
      const place = showroomSlotTransform(slot, solo);
      rig.root.position.set(place.x, place.y, place.z);
      rig.root.rotation.y = place.yaw;
    }
  };

  const releaseRig = (slot: SlotRuntime): void => {
    if (!slot.rig) return;
    scene.remove(slot.rig.root);
    slot.rig.dispose();
    slot.rig = null;
  };

  const beginLoad = (slotIndex: PlayerSlot, preview: FighterPreview): void => {
    const slot = slots[slotIndex];
    slot.token += 1;
    const token = slot.token;
    releaseRig(slot);
    slot.preview = preview;
    slot.pose = preview.pose ?? 'idle';
    slot.elapsed = 0;
    slot.instance += 1;
    void loadCharacterRig(preview.fighterId, { variant: preview.variant, quality })
      .then((rig) => {
        if (disposed || token !== slot.token) {
          rig.dispose();
          return;
        }
        slot.rig = rig;
        scene.add(rig.root);
        layout();
      })
      .catch(() => {
        if (token === slot.token) slot.rig = null;
      });
  };

  const playSlot = (slot: SlotRuntime, dt: number): void => {
    const rig = slot.rig;
    if (!rig) return;
    const duration = showroomPoseDuration(rig.fighterId, slot.pose);
    const stepped = stepShowroomClock(slot.pose, slot.elapsed, duration, dt);
    if (stepped.pose !== slot.pose) slot.instance += 1;
    slot.pose = stepped.pose;
    slot.elapsed = stepped.elapsed;
    rig.setVisualFlags({
      visible: true,
      castShadow: true,
      hitFlash: 0,
      opacity: 1,
      superArmor: false,
      burn: false,
      paralysis: false,
      adrenaline: false,
      invulnerable: false,
      meterFull: slot.pose === 'ultimate',
    });
    if (slot.pose === 'idle') {
      rig.playState(
        { action: 'idle', actionInstance: slot.instance, drive: { mode: 'timestep', timeScale: 1 } },
        dt,
      );
      return;
    }
    const span = showroomPoseDuration(rig.fighterId, slot.pose);
    const progress = span <= 1e-4 ? 1 : Math.min(1, slot.elapsed / span);
    rig.playState(
      {
        action: slot.pose,
        actionInstance: slot.instance,
        drive: { mode: 'normalized', progress },
      },
      dt,
    );
  };

  return {
    setFighters(selection) {
      if (disposed) return;
      for (const slotIndex of [0, 1] as const) {
        const next = selection[slotIndex];
        const slot = slots[slotIndex];
        if (samePreview(slot.preview, next)) {
          if (next?.pose && next.pose !== slot.pose) {
            slot.pose = next.pose;
            slot.elapsed = 0;
            slot.instance += 1;
          }
          continue;
        }
        if (!next) {
          slot.token += 1;
          releaseRig(slot);
          slot.preview = null;
          slot.pose = 'idle';
          slot.elapsed = 0;
          continue;
        }
        beginLoad(slotIndex, next);
      }
      layout();
    },
    setPose(slotIndex, pose) {
      if (disposed) return;
      const slot = slots[slotIndex];
      if (slot.pose === pose) return;
      slot.pose = pose;
      slot.elapsed = 0;
      slot.instance += 1;
    },
    setViewport(rect) {
      if (disposed) return;
      viewport = normalizeShowroomViewport(rect);
    },
    update(dt) {
      if (disposed) return;
      const step = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.1) : 0;
      layout();
      playSlot(slots[0], step);
      playSlot(slots[1], step);
      frameCamera(step);
    },
    render() {
      if (disposed) return;
      frameCamera(0);
      options.gameRenderer.renderer.toneMappingExposure = RENDER_CONVENTIONS.toneMappingExposure;
      options.gameRenderer.renderer.shadowMap.enabled = true;
      options.gameRenderer.renderer.shadowMap.type = PCFShadowMap;
      scene.environment = envTarget?.texture ?? null;
      options.gameRenderer.render(scene, camera);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      slots[0].token += 1;
      slots[1].token += 1;
      releaseRig(slots[0]);
      releaseRig(slots[1]);
      floorGeo.dispose();
      floorMat.dispose();
      key.shadow.dispose();
      envTarget?.dispose();
      envTarget = null;
      scene.environment = null;
      scene.clear();
    },
  };
};
