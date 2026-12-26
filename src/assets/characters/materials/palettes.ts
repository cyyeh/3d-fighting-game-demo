/**
 * 四職業 PBR 配色票與共享 CC0 貼圖組登錄表。
 * 配色主值一律取自 `src/data/roster.ts`，鏡像戰 alternate 僅切換色票不額外載入貼圖檔。
 */

import { ROSTER } from '../../../data/roster';
import type { CharacterPalette, CharacterVariant } from '../../../types/assets';
import type { FighterId } from '../../../types/combat';

export const TEXTURE_SET_IDS = [
  'cotton_fabric',
  'heavy_canvas',
  'leather',
  'brushed_metal',
  'rubber_plastic',
] as const;
export type TextureSetId = (typeof TEXTURE_SET_IDS)[number];

export interface TextureSetEntry {
  readonly id: TextureSetId;
  /** 相對 `import.meta.env.BASE_URL`（不得以 `/` 開頭）。 */
  readonly baseColorUrl: string;
  readonly normalUrl: string;
  readonly ormUrl: string;
  /** 對應 `licenses/characters.md` 條目 ID。 */
  readonly licenseRef: string;
}

function makeTextureSet(id: TextureSetId, licenseRef: string): TextureSetEntry {
  const dir = `assets/characters/textures/${id}`;
  return {
    id,
    baseColorUrl: `${dir}/${id}_basecolor_1k.jpg`,
    normalUrl: `${dir}/${id}_normal_1k.jpg`,
    ormUrl: `${dir}/${id}_orm_1k.jpg`,
    licenseRef,
  };
}

export const TEXTURE_SETS: Readonly<Record<TextureSetId, TextureSetEntry>> = {
  cotton_fabric: makeTextureSet('cotton_fabric', 'ph-cotton-jersey'),
  heavy_canvas: makeTextureSet('heavy_canvas', 'ph-denim-fabric'),
  leather: makeTextureSet('leather', 'ph-leather-white'),
  brushed_metal: makeTextureSet('brushed_metal', 'ph-metal-plate-02'),
  rubber_plastic: makeTextureSet('rubber_plastic', 'ph-weathered-pvc-tank'),
} as const;

export interface ResolvedFighterPalette extends CharacterPalette {
  /** 皮膚微調色（乘於 UBC 基礎皮膚貼圖，呈現角色自然膚色差異）。 */
  readonly skinTint: string;
  /** 眉髮染色。 */
  readonly hairTint: string;
  /** 鞋靴暗部色（若該區以皮革／橡膠表現）。 */
  readonly shoeTint: string;
  /** 手套色（若該職業穿戴手套；主廚赤手則不使用）。 */
  readonly gloveTint: string;
  /** 滿氣等主題邊緣光色。 */
  readonly meterGlow: string;
}

const FIGHTER_EXTRA_TINTS: Readonly<
  Record<
    FighterId,
    Record<
      CharacterVariant,
      Pick<ResolvedFighterPalette, 'skinTint' | 'hairTint' | 'shoeTint' | 'gloveTint' | 'meterGlow'>
    >
  >
> = {
  chef: {
    primary: {
      skinTint: '#F4DFC8',
      hairTint: '#1E1A17',
      shoeTint: '#1A1A1D',
      gloveTint: '#F4DFC8',
      meterGlow: '#FF5A1F',
    },
    alternate: {
      skinTint: '#F0D8BE',
      hairTint: '#2A221B',
      shoeTint: '#1B1818',
      gloveTint: '#F0D8BE',
      meterGlow: '#E8B04A',
    },
  },
  firefighter: {
    primary: {
      skinTint: '#E9CBB0',
      hairTint: '#2E231C',
      shoeTint: '#18181A',
      gloveTint: '#1C1C1F',
      meterGlow: '#3DA9FC',
    },
    alternate: {
      skinTint: '#E3C3A6',
      hairTint: '#231D1A',
      shoeTint: '#1A1E26',
      gloveTint: '#1D222B',
      meterGlow: '#FF8C1A',
    },
  },
  surgeon: {
    primary: {
      skinTint: '#F6E2D2',
      hairTint: '#201C22',
      shoeTint: '#ECEFF1',
      gloveTint: '#3DA9FC',
      meterGlow: '#3DA9FC',
    },
    alternate: {
      skinTint: '#F2DCCB',
      hairTint: '#261C2B',
      shoeTint: '#E4DFEC',
      gloveTint: '#FF5A7A',
      meterGlow: '#FF5A7A',
    },
  },
  worker: {
    primary: {
      skinTint: '#DFB691',
      hairTint: '#2B2118',
      shoeTint: '#2D241C',
      gloveTint: '#4A3828',
      meterGlow: '#F2C200',
    },
    alternate: {
      skinTint: '#D8AE89',
      hairTint: '#211E1B',
      shoeTint: '#262628',
      gloveTint: '#3A3A3D',
      meterGlow: '#C6E83A',
    },
  },
};

export function resolveFighterPalette(
  fighterId: FighterId,
  variant: CharacterVariant,
): ResolvedFighterPalette {
  const visual = ROSTER[fighterId].visual;
  const base = variant === 'primary' ? visual.palette : visual.alternatePalette;
  const extra = FIGHTER_EXTRA_TINTS[fighterId][variant];
  return {
    ...base,
    ...extra,
  };
}

export function resolveTintColor(
  tint: 'primary' | 'secondary' | 'accent' | 'none',
  palette: CharacterPalette,
): string {
  switch (tint) {
    case 'primary':
      return palette.primary;
    case 'secondary':
      return palette.secondary;
    case 'accent':
      return palette.accent;
    case 'none':
      return '#FFFFFF';
  }
}
