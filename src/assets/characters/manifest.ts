/**
 * 四位職業角色完整資產清單（契約欄位 + 骨骼對照、服裝規格與道具擺放）。
 *
 * - `measured` 皆為實測數值（基礎 GLB + 蒙皮外殼 + 程序化道具 + 共享動畫與貼圖檔體積）。
 * - 所有素材網址皆相對於 `import.meta.env.BASE_URL`（不以 `/` 開頭），嚴禁外部 URL。
 */

import { ROSTER } from '../../data/roster';
import type {
  AnimationClipBinding,
  CharacterAssetContract,
  DirectionalClipSet,
  PropAttachment,
} from '../../types/assets';
import { CHARACTER_SCALE } from '../../types/assets';
import type { ActionState, AttackActionState, FighterId } from '../../types/combat';
import { impactMarkersOf } from './clips/timings';
import { OUTFIT_SPECS } from './outfits';
import { UBC_BONE_MAP, UBC_SOCKETS } from './rigBones';
import type { CharacterManifestEntry, PropPlacement } from './types';

const SHARED_ANIM_URLS = ['assets/characters/anims/ual_core.glb'] as const;

const DIRECTIONAL_MOVE: DirectionalClipSet = {
  forward: { clip: 'ual:Jog_Fwd_Loop', loop: true, rootMotion: 'in_place' },
  backward: { clip: 'kf:common/move_back', loop: true, rootMotion: 'in_place' },
  left: { clip: 'kf:common/move_left', loop: true, rootMotion: 'in_place' },
  right: { clip: 'kf:common/move_right', loop: true, rootMotion: 'in_place' },
};

const DIRECTIONAL_DASH: DirectionalClipSet = {
  forward: { clip: 'kf:common/dash_forward', loop: false, rootMotion: 'in_place' },
  backward: { clip: 'kf:common/dash_back', loop: false, rootMotion: 'in_place' },
  left: { clip: 'kf:common/dash_left', loop: false, rootMotion: 'in_place' },
  right: { clip: 'kf:common/dash_right', loop: false, rootMotion: 'in_place' },
};

/**
 * UAL Death01：倒地瞬間（pelvis 觸地）約在片段 42% 處；rig 以 knockdown 預設同步點
 * （KNOCKDOWN_FALL_FRAMES 20 / 60）把它對到核心「下落 → 躺地」的切換點。
 */
export const KNOCKDOWN_GROUND_MARKER = 0.42;

function makeClips(fighterId: FighterId): Readonly<Record<ActionState, AnimationClipBinding>> {
  const kf = (action: ActionState, loop = false): AnimationClipBinding => ({
    clip: `kf:${fighterId}/${action}`,
    loop,
    rootMotion: 'in_place',
  });
  const attack = (action: AttackActionState): AnimationClipBinding => ({
    ...kf(action),
    impactMarkers: impactMarkersOf(fighterId, action),
  });

  return {
    idle: kf('idle', true),
    move: { clip: 'ual:Jog_Fwd_Loop', loop: true, rootMotion: 'in_place' },
    dash: { clip: 'kf:common/dash_forward', loop: false, rootMotion: 'in_place' },
    jump: { clip: 'kf:common/jump', loop: false, rootMotion: 'in_place' },
    light_1: attack('light_1'),
    light_2: attack('light_2'),
    light_3: attack('light_3'),
    heavy: attack('heavy'),
    skill_1: attack('skill_1'),
    skill_2: attack('skill_2'),
    skill_3: attack('skill_3'),
    ultimate: attack('ultimate'),
    guard: kf('guard', true),
    guard_break: kf('guard_break'),
    hit_light: { clip: 'ual:Hit_Chest', loop: false, rootMotion: 'in_place' },
    hit_heavy: { clip: 'ual:Hit_Head', loop: false, rootMotion: 'in_place' },
    knockdown: { clip: 'ual:Death01', loop: false, rootMotion: 'in_place', impactMarkers: [KNOCKDOWN_GROUND_MARKER] },
    wakeup: kf('wakeup'),
    victory: kf('victory'),
    defeat: kf('defeat'),
  };
}

function propsFromRoster(fighterId: FighterId): readonly PropAttachment[] {
  return ROSTER[fighterId].visual.props.map((p) => {
    const base: PropAttachment = {
      propId: p.id,
      socket: p.socket,
      source: { nodeName: `Prop_${p.id}` },
    };
    if (p.stowedSocket && p.activeIn) {
      return { ...base, stowedSocket: p.stowedSocket, activeIn: p.activeIn };
    }
    if (p.stowedSocket) {
      return { ...base, stowedSocket: p.stowedSocket };
    }
    if (p.activeIn) {
      return { ...base, activeIn: p.activeIn };
    }
    return base;
  });
}

const CHEF_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'spatula',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.43, 0.015],
  },
  {
    propId: 'wok',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.36, 0.08],
  },
  {
    propId: 'chef_hat',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.3, 0],
  },
];

const FIREFIGHTER_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'fire_axe',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.78, 0.14],
  },
  {
    propId: 'water_nozzle',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    stowed: { position: [0.18, -0.04, 0.04], rotation: [0.3, 0.2, -1.4] },
    tip: [0, 0.075, 0.27],
  },
  {
    propId: 'water_tank',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.25, -0.07],
  },
  {
    propId: 'helmet',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.14, 0.12],
  },
];

const SURGEON_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'scalpel',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.16, 0.004],
  },
  {
    propId: 'aed_paddles',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    stowed: { position: [0.16, -0.05, 0.03], rotation: [0, Math.PI / 2, 0] },
    tip: [0, 0, 0.092],
    pairedSocket: 'hand_r',
    hidesProps: ['scalpel'],
  },
  {
    propId: 'adrenaline_pen',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    stowed: { position: [0.08, -0.02, 0.015], rotation: [0, 0, 0.12] },
    tip: [0, 0.105, 0],
  },
  {
    propId: 'stethoscope',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [-0.07, -0.11, 0.03],
  },
];

const WORKER_PLACEMENTS: readonly PropPlacement[] = [
  {
    propId: 'sledgehammer',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.85, 0.1],
  },
  {
    propId: 'impact_drill',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    stowed: { position: [0.2, -0.05, 0.03], rotation: [0.4, 0.15, -1.35] },
    tip: [0, 0.088, 0.34],
  },
  {
    propId: 'hard_hat',
    held: { position: [0, 0, 0], rotation: [0, 0, 0] },
    tip: [0, 0.07, 0.145],
  },
];

export const CHARACTER_MANIFEST: Readonly<Record<FighterId, CharacterManifestEntry>> = {
  chef: {
    contract: {
      fighterId: 'chef',
      modelUrl: 'assets/characters/base/ubc_male.glb',
      animationUrls: SHARED_ANIM_URLS,
      heightMeters: ROSTER.chef.visual.heightMeters,
      collisionRadius: CHARACTER_SCALE.collisionRadius,
      sockets: UBC_SOCKETS,
      clips: makeClips('chef'),
      directionalClips: { move: DIRECTIONAL_MOVE, dash: DIRECTIONAL_DASH },
      props: propsFromRoster('chef'),
      variants: {
        primary: { label: '經典白袍主廚', textureSet: 'chef_primary' },
        alternate: { label: '黑金鐵廚', textureSet: 'chef_alternate' },
      },
      measured: {
        triangles: 16_836,
        drawCalls: 7,
        materials: 6,
        bones: 65,
        maxTextureSize: 1024,
        fileBytes: 3_958_072,
      },
      licenseRefs: [
        'quaternius-ubc',
        'quaternius-ual',
        'ph-cotton-jersey',
        'ph-denim-fabric',
        'ph-leather-white',
        'ph-metal-plate-02',
        'project-procedural-props',
      ],
    },
    bones: UBC_BONE_MAP,
    outfit: OUTFIT_SPECS.chef,
    placements: CHEF_PLACEMENTS,
  },

  firefighter: {
    contract: {
      fighterId: 'firefighter',
      modelUrl: 'assets/characters/base/ubc_male.glb',
      animationUrls: SHARED_ANIM_URLS,
      heightMeters: ROSTER.firefighter.visual.heightMeters,
      collisionRadius: CHARACTER_SCALE.collisionRadius,
      sockets: UBC_SOCKETS,
      clips: makeClips('firefighter'),
      directionalClips: { move: DIRECTIONAL_MOVE, dash: DIRECTIONAL_DASH },
      props: propsFromRoster('firefighter'),
      variants: {
        primary: { label: '黃褐搶救隊員', textureSet: 'firefighter_primary' },
        alternate: { label: '深藍夜勤分隊', textureSet: 'firefighter_alternate' },
      },
      measured: {
        triangles: 19_162,
        drawCalls: 8,
        materials: 6,
        bones: 65,
        maxTextureSize: 1024,
        fileBytes: 4_127_380,
      },
      licenseRefs: [
        'quaternius-ubc',
        'quaternius-ual',
        'ph-cotton-jersey',
        'ph-denim-fabric',
        'ph-leather-white',
        'ph-metal-plate-02',
        'ph-weathered-pvc-tank',
        'project-procedural-props',
      ],
    },
    bones: UBC_BONE_MAP,
    outfit: OUTFIT_SPECS.firefighter,
    placements: FIREFIGHTER_PLACEMENTS,
  },

  surgeon: {
    contract: {
      fighterId: 'surgeon',
      modelUrl: 'assets/characters/base/ubc_female.glb',
      animationUrls: SHARED_ANIM_URLS,
      heightMeters: ROSTER.surgeon.visual.heightMeters,
      collisionRadius: CHARACTER_SCALE.collisionRadius,
      sockets: UBC_SOCKETS,
      clips: makeClips('surgeon'),
      directionalClips: { move: DIRECTIONAL_MOVE, dash: DIRECTIONAL_DASH },
      props: propsFromRoster('surgeon'),
      variants: {
        primary: { label: '急診青綠刷手服', textureSet: 'surgeon_primary' },
        alternate: { label: '深紫專科刷手服', textureSet: 'surgeon_alternate' },
      },
      measured: {
        triangles: 17_539,
        drawCalls: 8,
        materials: 6,
        bones: 65,
        maxTextureSize: 1024,
        fileBytes: 3_091_209,
      },
      licenseRefs: [
        'quaternius-ubc',
        'quaternius-ual',
        'ph-cotton-jersey',
        'ph-metal-plate-02',
        'ph-weathered-pvc-tank',
        'project-procedural-props',
      ],
    },
    bones: UBC_BONE_MAP,
    outfit: OUTFIT_SPECS.surgeon,
    placements: SURGEON_PLACEMENTS,
  },

  worker: {
    contract: {
      fighterId: 'worker',
      modelUrl: 'assets/characters/base/ubc_male.glb',
      animationUrls: SHARED_ANIM_URLS,
      heightMeters: ROSTER.worker.visual.heightMeters,
      collisionRadius: CHARACTER_SCALE.collisionRadius,
      sockets: UBC_SOCKETS,
      clips: makeClips('worker'),
      directionalClips: { move: DIRECTIONAL_MOVE, dash: DIRECTIONAL_DASH },
      props: propsFromRoster('worker'),
      variants: {
        primary: { label: '螢光橘高空鐵工', textureSet: 'worker_primary' },
        alternate: { label: '螢光綠夜間施工班', textureSet: 'worker_alternate' },
      },
      measured: {
        triangles: 17_172,
        drawCalls: 7,
        materials: 6,
        bones: 65,
        maxTextureSize: 1024,
        fileBytes: 4_127_380,
      },
      licenseRefs: [
        'quaternius-ubc',
        'quaternius-ual',
        'ph-cotton-jersey',
        'ph-denim-fabric',
        'ph-leather-white',
        'ph-metal-plate-02',
        'ph-weathered-pvc-tank',
        'project-procedural-props',
      ],
    },
    bones: UBC_BONE_MAP,
    outfit: OUTFIT_SPECS.worker,
    placements: WORKER_PLACEMENTS,
  },
};

/** 契約對外版清單（`Record<FighterId, CharacterAssetContract>`）。 */
export const CHARACTER_ASSETS: Readonly<Record<FighterId, CharacterAssetContract>> = {
  chef: CHARACTER_MANIFEST.chef.contract,
  firefighter: CHARACTER_MANIFEST.firefighter.contract,
  surgeon: CHARACTER_MANIFEST.surgeon.contract,
  worker: CHARACTER_MANIFEST.worker.contract,
};
