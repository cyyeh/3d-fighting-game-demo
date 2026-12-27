/**
 * 12 位職業角色完整資產清單（契約欄位 + 骨骼對照、服裝規格與道具擺放）。
 *
 * - `measured` 皆為實測數值（`test/assets/helpers/measure.ts`）：high 畫質 rig 走訪 20 個 ActionState 的最大同時可見
 *   三角面／draw call、材質聯集、骨骼數、最大貼圖邊長，以及下載量（基礎 GLB + ual_core.glb + 貼圖庫 5 組 baseColor／ORM
 *   + 該角色 high 畫質取用的 normal）。
 * - 所有素材網址皆相對於 `import.meta.env.BASE_URL`（不以 `/` 開頭），嚴禁外部 URL。
 */

import { ROSTER } from '../../data/roster';
import type {
  AnimationClipBinding,
  CharacterAssetContract,
  CharacterAssetStats,
  CharacterVariant,
  DirectionalClipSet,
  PropAttachment,
} from '../../types/assets';
import { CHARACTER_SCALE } from '../../types/assets';
import { EXPANSION_FIGHTER_IDS, FIGHTER_IDS } from '../../types/combat';
import type { ActionState, AttackActionState, ExpansionFighterId, FighterId } from '../../types/combat';
import { impactMarkersOf } from './clips/timings';
import { OUTFIT_SPECS } from './outfits';
import { BARISTA_PLACEMENTS } from './props/baristaProps';
import { BOXER_PLACEMENTS } from './props/boxerProps';
import { COURIER_PLACEMENTS } from './props/courierProps';
import { ELECTRICIAN_PLACEMENTS } from './props/electricianProps';
import { LUMBERJACK_PLACEMENTS } from './props/lumberjackProps';
import { MECHANIC_PLACEMENTS } from './props/mechanicProps';
import { POLICE_PLACEMENTS } from './props/policeProps';
import { SCIENTIST_PLACEMENTS } from './props/scientistProps';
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

/** 新增職業 manifest 條目的私有輸入（契約其餘欄位由 roster、OUTFIT_SPECS 與共用常數產生）。 */
export interface ExpansionEntryInput {
  /** 每件 roster 道具一筆（`props/<id>Props.ts` 匯出的 `<ID>_PLACEMENTS`）。 */
  readonly placements: readonly PropPlacement[];
  /** 兩版配色的顯示名稱（繁體中文）；textureSet 自動為 `<id>_primary`／`<id>_alternate`。 */
  readonly variantLabels: Readonly<Record<CharacterVariant, string>>;
  /** 實測值（test/assets/helpers/measure.ts；measured.test.ts 逐欄比對）。 */
  readonly measured: CharacterAssetStats;
  /** licenses/characters.md 條目 ID（實際取用的貼圖組 + quaternius-ubc／quaternius-ual／project-procedural-props）。 */
  readonly licenseRefs: readonly string[];
}

function defineExpansionEntry(fighterId: FighterId, input: ExpansionEntryInput): CharacterManifestEntry {
  const outfit = OUTFIT_SPECS[fighterId];
  return {
    contract: {
      fighterId,
      modelUrl: `assets/characters/base/${outfit.baseBody}.glb`,
      animationUrls: SHARED_ANIM_URLS,
      heightMeters: ROSTER[fighterId].visual.heightMeters,
      collisionRadius: CHARACTER_SCALE.collisionRadius,
      sockets: UBC_SOCKETS,
      clips: makeClips(fighterId),
      directionalClips: { move: DIRECTIONAL_MOVE, dash: DIRECTIONAL_DASH },
      props: propsFromRoster(fighterId),
      variants: {
        primary: { label: input.variantLabels.primary, textureSet: `${fighterId}_primary` },
        alternate: { label: input.variantLabels.alternate, textureSet: `${fighterId}_alternate` },
      },
      measured: input.measured,
      licenseRefs: input.licenseRefs,
    },
    bones: UBC_BONE_MAP,
    outfit,
    placements: input.placements,
  };
}

/** 新增 8 職業 manifest 輸入（measured 為 test/assets/helpers/measure.ts 實測值，measured.test.ts 逐欄比對）。 */
const EXPANSION_ENTRY_INPUTS: Readonly<Record<ExpansionFighterId, ExpansionEntryInput>> = {
  police: {
    placements: POLICE_PLACEMENTS,
    variantLabels: { primary: '藏青鎮暴勤務', alternate: '淺灰鏡像特勤' },
    measured: { triangles: 17_260, drawCalls: 8, materials: 6, bones: 65, maxTextureSize: 1024, fileBytes: 4_154_258 },
    licenseRefs: ['quaternius-ubc', 'quaternius-ual', 'ph-cotton-jersey', 'ph-denim-fabric', 'ph-leather-white', 'ph-metal-plate-02', 'ph-weathered-pvc-tank', 'project-procedural-props'],
  },
  mechanic: {
    placements: MECHANIC_PLACEMENTS,
    variantLabels: { primary: '靛藍工坊連身服', alternate: '赤紅鏡像改裝班' },
    measured: { triangles: 18_654, drawCalls: 8, materials: 6, bones: 65, maxTextureSize: 1024, fileBytes: 4_179_502 },
    licenseRefs: ['quaternius-ubc', 'quaternius-ual', 'ph-cotton-jersey', 'ph-denim-fabric', 'ph-leather-white', 'ph-metal-plate-02', 'ph-weathered-pvc-tank', 'project-procedural-props'],
  },
  electrician: {
    placements: ELECTRICIAN_PLACEMENTS,
    variantLabels: { primary: '亮黃防電弧工裝', alternate: '深藍鏡像巡線班' },
    measured: { triangles: 18_554, drawCalls: 8, materials: 6, bones: 65, maxTextureSize: 1024, fileBytes: 4_154_258 },
    licenseRefs: ['quaternius-ubc', 'quaternius-ual', 'ph-cotton-jersey', 'ph-denim-fabric', 'ph-metal-plate-02', 'ph-weathered-pvc-tank', 'project-procedural-props'],
  },
  courier: {
    placements: COURIER_PLACEMENTS,
    variantLabels: { primary: '薄荷綠夜騎外套', alternate: '洋紅鏡像急送班' },
    measured: { triangles: 19_896, drawCalls: 7, materials: 6, bones: 65, maxTextureSize: 1024, fileBytes: 4_052_315 },
    licenseRefs: ['quaternius-ubc', 'quaternius-ual', 'ph-cotton-jersey', 'ph-metal-plate-02', 'ph-weathered-pvc-tank', 'project-procedural-props'],
  },
  boxer: {
    placements: BOXER_PLACEMENTS,
    variantLabels: { primary: '緋紅金腰帶拳王', alternate: '寶藍鏡像挑戰者' },
    measured: { triangles: 18_642, drawCalls: 7, materials: 6, bones: 65, maxTextureSize: 1024, fileBytes: 4_135_779 },
    licenseRefs: ['quaternius-ubc', 'quaternius-ual', 'ph-cotton-jersey', 'ph-leather-white', 'ph-metal-plate-02', 'ph-weathered-pvc-tank', 'project-procedural-props'],
  },
  barista: {
    placements: BARISTA_PLACEMENTS,
    variantLabels: { primary: '濃縮棕帆布圍裙', alternate: '森綠鏡像烘焙師' },
    measured: { triangles: 19_494, drawCalls: 7, materials: 5, bones: 65, maxTextureSize: 1024, fileBytes: 4_125_033 },
    licenseRefs: ['quaternius-ubc', 'quaternius-ual', 'ph-cotton-jersey', 'ph-denim-fabric', 'ph-leather-white', 'ph-metal-plate-02', 'project-procedural-props'],
  },
  lumberjack: {
    placements: LUMBERJACK_PLACEMENTS,
    variantLabels: { primary: '紅黑格紋伐木裝', alternate: '森綠鏡像林場班' },
    measured: { triangles: 18_304, drawCalls: 7, materials: 6, bones: 65, maxTextureSize: 1024, fileBytes: 4_154_258 },
    licenseRefs: ['quaternius-ubc', 'quaternius-ual', 'ph-cotton-jersey', 'ph-denim-fabric', 'ph-leather-white', 'ph-metal-plate-02', 'ph-weathered-pvc-tank', 'project-procedural-props'],
  },
  scientist: {
    placements: SCIENTIST_PLACEMENTS,
    variantLabels: { primary: '潔白低溫實驗袍', alternate: '深灰鏡像極寒班' },
    measured: { triangles: 22_214, drawCalls: 8, materials: 6, bones: 65, maxTextureSize: 1024, fileBytes: 4_161_023 },
    licenseRefs: ['quaternius-ubc', 'quaternius-ual', 'ph-cotton-jersey', 'ph-metal-plate-02', 'ph-weathered-pvc-tank', 'project-procedural-props'],
  },
};

const EXPANSION_ENTRIES = Object.fromEntries(
  EXPANSION_FIGHTER_IDS.map((id) => [id, defineExpansionEntry(id, EXPANSION_ENTRY_INPUTS[id])]),
) as Record<ExpansionFighterId, CharacterManifestEntry>;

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
        fileBytes: 4_208_497,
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
        fileBytes: 4_154_258,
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
        triangles: 17_555,
        drawCalls: 8,
        materials: 6,
        bones: 65,
        maxTextureSize: 1024,
        fileBytes: 4_161_023,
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
        fileBytes: 4_154_258,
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
  ...EXPANSION_ENTRIES,
};

/** 契約對外版清單（`Record<FighterId, CharacterAssetContract>`）。 */
export const CHARACTER_ASSETS: Readonly<Record<FighterId, CharacterAssetContract>> = Object.fromEntries(
  FIGHTER_IDS.map((id) => [id, CHARACTER_MANIFEST[id].contract]),
) as Record<FighterId, CharacterAssetContract>;
