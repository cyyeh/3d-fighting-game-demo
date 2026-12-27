/**
 * 12 職業 PBR 配色票與共享 CC0 貼圖組登錄表。
 * 配色主值一律取自 `src/data/roster.ts`，鏡像戰 alternate 僅切換色票不額外載入貼圖檔。
 */

import { ROSTER } from '../../../data/roster';
import type { CharacterPalette, CharacterVariant } from '../../../types/assets';
import type { ExpansionFighterId, FighterId } from '../../../types/combat';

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

/** 皮膚／毛髮／鞋靴／手套／滿氣光暈調色（primary 與 alternate 各一組；主副點綴色來自 roster palette）。 */
export type FighterExtraTints = Readonly<
  Record<CharacterVariant, Pick<ResolvedFighterPalette, 'skinTint' | 'hairTint' | 'shoeTint' | 'gloveTint' | 'meterGlow'>>
>;

/**
 * 新增 8 職業調色（批次 A：police／mechanic／electrician／courier；批次 B：boxer／barista／lumberjack／scientist）。
 * 規則見 EXPANSION.md §4：meterGlow 兩版不同、alternate 與 primary 可分辨。
 */
const EXPANSION_EXTRA_TINTS: Readonly<Record<ExpansionFighterId, FighterExtraTints>> = {
  // --- 批次 A ---
  police: {
    primary: { skinTint: '#C9956A', hairTint: '#1A120C', shoeTint: '#1A1C22', gloveTint: '#2A2E36', meterGlow: '#FFB020' },
    alternate: { skinTint: '#B8845A', hairTint: '#24160F', shoeTint: '#12161C', gloveTint: '#3A4048', meterGlow: '#2EC4F1' },
  },
  mechanic: {
    primary: { skinTint: '#E4C2A4', hairTint: '#3B2417', shoeTint: '#2A1C16', gloveTint: '#3A1A1A', meterGlow: '#FF6A3D' },
    alternate: { skinTint: '#D9B496', hairTint: '#2A1812', shoeTint: '#1C1412', gloveTint: '#1A1A1A', meterGlow: '#3EC6E0' },
  },
  electrician: {
    primary: { skinTint: '#C48A62', hairTint: '#1C140E', shoeTint: '#1A1C22', gloveTint: '#1B2838', meterGlow: '#2EC4F1' },
    alternate: { skinTint: '#B87A52', hairTint: '#16120E', shoeTint: '#12141A', gloveTint: '#D7E2EC', meterGlow: '#FF8C00' },
  },
  courier: {
    primary: { skinTint: '#F0C8A8', hairTint: '#2C1A12', shoeTint: '#1B1F24', gloveTint: '#2A2E34', meterGlow: '#FF3B7F' },
    alternate: { skinTint: '#E4B898', hairTint: '#1A1210', shoeTint: '#12151A', gloveTint: '#1D222B', meterGlow: '#38E8FF' },
  },
  // --- 批次 B ---
  boxer: {
    primary: { skinTint: '#B97E56', hairTint: '#17120E', shoeTint: '#261418', gloveTint: '#F5F1E6', meterGlow: '#FFD147' },
    alternate: { skinTint: '#C89268', hairTint: '#241812', shoeTint: '#162038', gloveTint: '#F2F4F8', meterGlow: '#38D9FF' },
  },
  barista: {
    primary: { skinTint: '#ECC4A4', hairTint: '#2E1A12', shoeTint: '#3A2116', gloveTint: '#ECC4A4', meterGlow: '#F5A623' },
    alternate: { skinTint: '#E2B696', hairTint: '#1F1410', shoeTint: '#261D18', gloveTint: '#E2B696', meterGlow: '#3CE8B5' },
  },
  lumberjack: {
    primary: { skinTint: '#DFB08C', hairTint: '#3A2314', shoeTint: '#3D2618', gloveTint: '#6B4829', meterGlow: '#FFB703' },
    alternate: { skinTint: '#CFA07E', hairTint: '#231811', shoeTint: '#2A1E16', gloveTint: '#4A3828', meterGlow: '#7AE582' },
  },
  scientist: {
    primary: { skinTint: '#F5DCC8', hairTint: '#2A2230', shoeTint: '#E6EEF5', gloveTint: '#143A52', meterGlow: '#00D2FF' },
    alternate: { skinTint: '#EBCFB8', hairTint: '#3B2822', shoeTint: '#1B2430', gloveTint: '#DFF6FF', meterGlow: '#7CFFCB' },
  },
};

const FIGHTER_EXTRA_TINTS: Readonly<Record<FighterId, FighterExtraTints>> = {
  ...EXPANSION_EXTRA_TINTS,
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
