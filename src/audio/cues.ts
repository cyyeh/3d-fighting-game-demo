/**
 * 戰鬥／介面事件對應到程序化音色。沒有音檔；合成參數由 AudioSystem 讀這張表。
 */

import type { CombatEvent, FighterSlot, GroundZoneKind, ImpactStrength, ProjectileKind } from '../types/combat';
import type { UiSoundCue } from '../game/contracts';

export type CueId =
  | 'hit.light'
  | 'hit.heavy'
  | 'hit.ultimate'
  | 'guard'
  | 'guard_break'
  | 'whoosh'
  | 'land'
  | 'land.hard'
  | 'fire'
  | 'water'
  | 'shock'
  | 'metal'
  | 'shield'
  | 'wrench'
  | 'arc'
  | 'wind'
  | 'fist'
  | 'steam'
  | 'chop'
  | 'cryo'
  | 'slick'
  | 'flash'
  | 'ultimate'
  | 'ko'
  | 'announce.round'
  | 'announce.fight'
  | 'announce.time'
  | 'announce.end'
  | 'meter'
  | 'ui.hover'
  | 'ui.confirm'
  | 'ui.back'
  | 'ui.pause'
  | 'ui.resume'
  | 'ui.error';

export interface CueVoice {
  /** sine / square / sawtooth / noise。 */
  wave: 'sine' | 'square' | 'sawtooth' | 'noise';
  frequency: number;
  /** 秒。 */
  duration: number;
  /** 0–1，進 master 前的音量。 */
  gain: number;
  /** 結束頻率；省略則維持 frequency。 */
  slideTo?: number;
}

const VOICES: Record<CueId, CueVoice> = {
  'hit.light': { wave: 'sine', frequency: 210, slideTo: 90, duration: 0.07, gain: 0.28 },
  'hit.heavy': { wave: 'sine', frequency: 140, slideTo: 50, duration: 0.12, gain: 0.4 },
  'hit.ultimate': { wave: 'sawtooth', frequency: 180, slideTo: 40, duration: 0.28, gain: 0.34 },
  guard: { wave: 'square', frequency: 520, slideTo: 280, duration: 0.06, gain: 0.16 },
  guard_break: { wave: 'noise', frequency: 180, duration: 0.22, gain: 0.4 },
  whoosh: { wave: 'noise', frequency: 900, duration: 0.1, gain: 0.12 },
  land: { wave: 'sine', frequency: 90, slideTo: 50, duration: 0.08, gain: 0.22 },
  'land.hard': { wave: 'noise', frequency: 120, duration: 0.16, gain: 0.32 },
  fire: { wave: 'noise', frequency: 400, duration: 0.18, gain: 0.2 },
  water: { wave: 'noise', frequency: 1400, duration: 0.16, gain: 0.16 },
  shock: { wave: 'square', frequency: 90, duration: 0.14, gain: 0.18 },
  metal: { wave: 'sawtooth', frequency: 160, slideTo: 70, duration: 0.12, gain: 0.22 },
  shield: { wave: 'square', frequency: 180, slideTo: 90, duration: 0.09, gain: 0.2 },
  wrench: { wave: 'sawtooth', frequency: 240, slideTo: 80, duration: 0.08, gain: 0.22 },
  arc: { wave: 'square', frequency: 90, slideTo: 640, duration: 0.1, gain: 0.16 },
  wind: { wave: 'noise', frequency: 1600, duration: 0.08, gain: 0.1 },
  fist: { wave: 'sine', frequency: 95, slideTo: 48, duration: 0.06, gain: 0.34 },
  steam: { wave: 'noise', frequency: 2200, duration: 0.14, gain: 0.14 },
  chop: { wave: 'noise', frequency: 220, duration: 0.11, gain: 0.26 },
  cryo: { wave: 'sine', frequency: 1400, slideTo: 700, duration: 0.12, gain: 0.14 },
  slick: { wave: 'noise', frequency: 300, duration: 0.12, gain: 0.16 },
  flash: { wave: 'noise', frequency: 2400, duration: 0.09, gain: 0.22 },
  ultimate: { wave: 'sawtooth', frequency: 220, slideTo: 55, duration: 0.45, gain: 0.3 },
  ko: { wave: 'sine', frequency: 160, slideTo: 36, duration: 0.55, gain: 0.42 },
  'announce.round': { wave: 'sine', frequency: 523, duration: 0.12, gain: 0.18 },
  'announce.fight': { wave: 'square', frequency: 659, slideTo: 880, duration: 0.16, gain: 0.16 },
  'announce.time': { wave: 'sine', frequency: 392, slideTo: 262, duration: 0.22, gain: 0.18 },
  'announce.end': { wave: 'sine', frequency: 494, slideTo: 659, duration: 0.28, gain: 0.18 },
  meter: { wave: 'sine', frequency: 880, duration: 0.1, gain: 0.12 },
  'ui.hover': { wave: 'sine', frequency: 740, duration: 0.03, gain: 0.06 },
  'ui.confirm': { wave: 'sine', frequency: 660, slideTo: 880, duration: 0.07, gain: 0.12 },
  'ui.back': { wave: 'sine', frequency: 440, slideTo: 330, duration: 0.06, gain: 0.08 },
  'ui.pause': { wave: 'sine', frequency: 392, duration: 0.05, gain: 0.08 },
  'ui.resume': { wave: 'sine', frequency: 523, duration: 0.05, gain: 0.08 },
  'ui.error': { wave: 'square', frequency: 180, slideTo: 120, duration: 0.16, gain: 0.14 },
};

export function createCueTimes(): Record<CueId, number> {
  const out = {} as Record<CueId, number>;
  for (const key of Object.keys(VOICES) as CueId[]) out[key] = -Infinity;
  return out;
}

export function voiceForCue(id: CueId): CueVoice {
  return VOICES[id];
}

export function cueForUi(cue: UiSoundCue): CueId {
  return `ui.${cue}`;
}

const SIGNATURE_SLOTS = new Set(['heavy', 'skill_1', 'skill_2', 'skill_3', 'ultimate']);

function fighterOf(moveId: string | null): string {
  if (!moveId) return '';
  const index = moveId.indexOf(':');
  return index < 0 ? '' : moveId.slice(0, index);
}

function slotOf(moveId: string | null): string {
  if (!moveId) return '';
  const index = moveId.indexOf(':');
  return index < 0 ? '' : moveId.slice(index + 1);
}

function themeCue(fighter: string): CueId | null {
  switch (fighter) {
    case 'chef':
      return 'fire';
    case 'firefighter':
      return 'water';
    case 'surgeon':
      return 'shock';
    case 'worker':
      return 'metal';
    case 'police':
      return 'shield';
    case 'mechanic':
      return 'wrench';
    case 'electrician':
      return 'arc';
    case 'courier':
      return 'wind';
    case 'boxer':
      return 'fist';
    case 'barista':
      return 'steam';
    case 'lumberjack':
      return 'chop';
    case 'scientist':
      return 'cryo';
    default:
      return null;
  }
}

/** 重擊、技能與必殺才疊職業音色；輕擊只留通用打擊聲。 */
function skillCue(moveId: string | null): CueId | null {
  if (!SIGNATURE_SLOTS.has(slotOf(moveId))) return null;
  return themeCue(fighterOf(moveId));
}

function projectileCue(kind: ProjectileKind): CueId {
  switch (kind) {
    case 'oil_splash':
      return 'fire';
    case 'water_jet':
    case 'water_dragon':
      return 'water';
    case 'flashbang':
      return 'whoosh';
    case 'arc_bolt':
      return 'arc';
    case 'steam_blast':
      return 'steam';
    case 'cryo_flask':
    case 'cryo_beam':
      return 'cryo';
  }
}

function zoneCue(kind: GroundZoneKind): CueId {
  switch (kind) {
    case 'hot_oil':
      return 'fire';
    case 'smoke_screen':
      return 'whoosh';
    case 'oil_slick':
      return 'slick';
    case 'arc_coil':
      return 'arc';
    case 'steam_cloud':
      return 'steam';
    case 'cryo_field':
      return 'cryo';
  }
}

function hitCue(strength: ImpactStrength): CueId {
  if (strength === 'ultimate') return 'hit.ultimate';
  if (strength === 'heavy') return 'hit.heavy';
  return 'hit.light';
}

/** 一則戰鬥事件要播放的音色（可多個）。回合流程音也在這裡。 */
export function cuesForCombatEvent(event: CombatEvent<FighterSlot>): readonly CueId[] {
  switch (event.type) {
    case 'hit': {
      const cues: CueId[] = [hitCue(event.feedback.strength)];
      const themed = themeCue(fighterOf(event.moveId));
      if (themed && event.feedback.strength !== 'light') cues.push(themed);
      return cues;
    }
    case 'guard':
      return ['guard'];
    case 'guard_break':
      return ['guard_break'];
    case 'super_armor_absorb':
      return ['metal'];
    case 'dash':
    case 'jump':
    case 'move_start':
      return ['whoosh'];
    case 'land':
      return [event.hard ? 'land.hard' : 'land'];
    case 'boundary_impact':
      return ['land.hard'];
    case 'attack_active': {
      const cue = skillCue(event.moveId);
      return cue ? [cue] : [];
    }
    case 'ultimate_start':
      return ['ultimate', skillCue(event.moveId) ?? 'hit.ultimate'];
    case 'projectile_spawn':
      return [projectileCue(event.kind)];
    case 'projectile_end':
      return event.kind === 'flashbang' ? ['flash'] : [];
    case 'zone_spawn':
      return [zoneCue(event.kind)];
    case 'status_applied':
      if (event.status === 'paralysis') return ['shock'];
      if (event.status === 'adrenaline') return ['meter'];
      if (event.status === 'burn_slow') return ['fire'];
      if (event.status === 'chill_slow') return ['cryo'];
      if (event.status === 'fortify') return ['shield'];
      return [];
    case 'meter_full':
      return ['meter'];
    case 'ko':
      return ['ko'];
    case 'round_start':
      return ['announce.round'];
    case 'round_fight':
      return ['announce.fight'];
    case 'time_up':
      return ['announce.time'];
    case 'round_end':
    case 'match_end':
      return ['announce.end'];
    default:
      return [];
  }
}

/** KO 慢動作時壓低的低通截止頻率（Hz）。1 = 幾乎不濾。 */
export function lowpassHzForTimeScale(scale: number): number {
  if (!Number.isFinite(scale) || scale >= 0.98) return 18000;
  const clamped = Math.min(1, Math.max(0.2, scale));
  return 500 + ((clamped - 0.2) / 0.8) * 4500;
}
