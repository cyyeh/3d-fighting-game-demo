/**
 * Web Audio 程序化合成。環境沒有 AudioContext 時回傳 no-op，不丟錯。
 * 不載入外部音檔。
 */

import type { AudioSettings, AudioSystem, CreateAudioSystem } from '../game/contracts';
import { CROWD_PERF_PROFILES, crowdTierFor } from '../types/assets';
import type { StageId } from '../types/combat';
import { eventInFocus } from '../render/crowd';
import { createCueTimes, cueForUi, cuesForCombatEvent, lowpassHzForTimeScale, voiceForCue, type CueId } from './cues';
import { createAudioUnlocker } from './unlock';

const MAX_VOICES = 8;

interface AudioGlobal {
  AudioContext?: typeof AudioContext;
  webkitAudioContext?: typeof AudioContext;
}

function audioConstructor(): (new () => AudioContext) | null {
  const host = globalThis as AudioGlobal;
  return host.AudioContext ?? host.webkitAudioContext ?? null;
}

function clamp01(value: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

function createNoop(initial: AudioSettings): AudioSystem {
  const settings: AudioSettings = {
    masterVolume: clamp01(initial.masterVolume, 0.8),
    muted: initial.muted,
  };
  return {
    unlock() {},
    state: 'unavailable',
    get settings() {
      return settings;
    },
    setSettings(partial) {
      if (partial.masterVolume !== undefined) settings.masterVolume = clamp01(partial.masterVolume, settings.masterVolume);
      if (partial.muted !== undefined) settings.muted = partial.muted;
    },
    playUi() {},
    handleEvents() {},
    setTimeScale() {},
    setAmbience() {},
    setPaused() {},
    dispose() {},
  };
}

export interface AmbienceProfile {
  frequency: number;
  type: BiquadFilterType;
  gain: number;
}

/**
 * 12 張場地各一組底噪。數值對齊 src/stages/STAGE_AMBIENCE.md 的環境音描述：
 * 低通＝轟鳴／燃燒／人聲，帶通＝工具與鋸片，高通＝蒸氣、空調與層流。
 */
const AMBIENCE: Record<StageId, AmbienceProfile> = {
  kitchen: { frequency: 320, type: 'lowpass', gain: 0.038 },
  warehouse: { frequency: 140, type: 'lowpass', gain: 0.048 },
  operating_room: { frequency: 2200, type: 'highpass', gain: 0.012 },
  construction_site: { frequency: 480, type: 'bandpass', gain: 0.032 },
  subway_station: { frequency: 90, type: 'lowpass', gain: 0.05 },
  auto_garage: { frequency: 240, type: 'bandpass', gain: 0.036 },
  substation: { frequency: 70, type: 'lowpass', gain: 0.046 },
  night_market: { frequency: 780, type: 'bandpass', gain: 0.034 },
  boxing_gym: { frequency: 180, type: 'lowpass', gain: 0.03 },
  coffee_roastery: { frequency: 1600, type: 'highpass', gain: 0.02 },
  lumber_mill: { frequency: 1100, type: 'bandpass', gain: 0.028 },
  chemistry_lab: { frequency: 2600, type: 'highpass', gain: 0.011 },
};

export function ambienceFor(stageId: StageId): AmbienceProfile {
  return AMBIENCE[stageId];
}

function createLive(context: AudioContext, initial: AudioSettings): AudioSystem {
  const settings: AudioSettings = {
    masterVolume: clamp01(initial.masterVolume, 0.8),
    muted: initial.muted,
  };
  const master = context.createGain();
  const lowpass = context.createBiquadFilter();
  lowpass.type = 'lowpass';
  lowpass.frequency.value = 18000;
  lowpass.Q.value = 0.7;
  master.connect(lowpass);
  lowpass.connect(context.destination);

  const ambienceGain = context.createGain();
  ambienceGain.gain.value = 0;
  const ambienceFilter = context.createBiquadFilter();
  ambienceFilter.type = 'lowpass';
  ambienceFilter.frequency.value = 400;
  const noiseBuffer = context.createBuffer(1, context.sampleRate, context.sampleRate);
  const channel = noiseBuffer.getChannelData(0);
  for (let index = 0; index < channel.length; index += 1) {
    channel[index] = Math.random() * 2 - 1;
  }
  const ambienceSource = context.createBufferSource();
  ambienceSource.buffer = noiseBuffer;
  ambienceSource.loop = true;
  ambienceSource.connect(ambienceFilter);
  ambienceFilter.connect(ambienceGain);
  ambienceGain.connect(master);
  let ambienceStarted = false;
  let ambienceStage: StageId | null = null;
  let paused = false;
  let battleEnabled = true;
  let voices = 0;
  const lastCueTime = createCueTimes();
  let disposed = false;
  const unlocker = createAudioUnlocker(context);

  const applyMaster = (): void => {
    master.gain.value = settings.muted ? 0 : settings.masterVolume;
  };
  applyMaster();

  const applyAmbience = (): void => {
    const spec = ambienceStage && !paused ? AMBIENCE[ambienceStage] : null;
    const now = context.currentTime;
    ambienceGain.gain.cancelScheduledValues(now);
    ambienceGain.gain.setTargetAtTime(spec ? spec.gain : 0, now, 0.08);
    if (spec) {
      ambienceFilter.type = spec.type;
      ambienceFilter.frequency.setTargetAtTime(spec.frequency, now, 0.05);
      if (!ambienceStarted) {
        ambienceSource.start();
        ambienceStarted = true;
      }
    }
  };

  const play = (id: CueId, volume = 1, limit = MAX_VOICES): boolean => {
    if (disposed || context.state !== 'running' || voices >= limit) return false;
    const voice = voiceForCue(id);
    const now = context.currentTime;
    const gain = context.createGain();
    gain.connect(master);
    const peak = Math.max(0.0001, voice.gain * volume);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + Math.max(voice.duration, 0.03));
    voices += 1;
    const done = (): void => {
      voices = Math.max(0, voices - 1);
      gain.disconnect();
    };
    if (voice.wave === 'noise') {
      const source = context.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = voice.frequency;
      filter.Q.value = 0.8;
      source.connect(filter);
      filter.connect(gain);
      source.start(now);
      source.stop(now + voice.duration + 0.02);
      source.onended = () => {
        source.disconnect();
        filter.disconnect();
        done();
      };
      return true;
    }
    const osc = context.createOscillator();
    osc.type = voice.wave;
    osc.frequency.setValueAtTime(voice.frequency, now);
    if (voice.slideTo !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(30, voice.slideTo), now + voice.duration);
    osc.connect(gain);
    osc.start(now);
    osc.stop(now + voice.duration + 0.02);
    osc.onended = () => {
      osc.disconnect();
      done();
    };
    return true;
  };

  return {
    unlock() {
      if (disposed) return;
      // 'suspended' 與 iOS 'interrupted' 都要 resume，並在手勢內播極短靜音緩衝區。
      unlocker.unlock();
    },
    get state() {
      // iOS Safari 會回報標準型別以外的 'interrupted'。
      return disposed ? 'closed' : String(context.state);
    },
    get settings() {
      return settings;
    },
    setSettings(partial) {
      if (partial.masterVolume !== undefined) settings.masterVolume = clamp01(partial.masterVolume, settings.masterVolume);
      if (partial.muted !== undefined) settings.muted = partial.muted;
      applyMaster();
    },
    playUi(cue) {
      if (disposed) return;
      play(cueForUi(cue));
    },
    handleEvents(events, state, focusSlots) {
      if (disposed || !battleEnabled || state.tick < 0) return;
      const count = state.fighters.length;
      if (count === 2) {
        let played = 0;
        for (const event of events) {
          if (played >= 4) break;
          for (const cue of cuesForCombatEvent(event)) {
            play(cue);
            played += 1;
          }
        }
        return;
      }
      const profile = CROWD_PERF_PROFILES[crowdTierFor(count)];
      const now = context.currentTime * 1000;
      // 同一批次先處理焦點。成功發聲便寫入 now，同 cue 在本批後續會合併。
      for (let pass = 0; pass < (focusSlots ? 2 : 1); pass += 1) {
        const focused = pass === 0;
        const interval = profile.sameCueMinIntervalMs * (focused ? 1 : 2);
        const volume = focused ? 1 : 0.6;
        for (const event of events) {
          if (voices >= profile.maxConcurrentVoices) return;
          if (eventInFocus(event, focusSlots) !== focused) continue;
          for (const cue of cuesForCombatEvent(event)) {
            if (now - lastCueTime[cue] + 1e-6 < interval) continue;
            if (play(cue, volume, profile.maxConcurrentVoices)) lastCueTime[cue] = now;
          }
        }
      }
    },
    setTimeScale(scale: number) {
      if (disposed) return;
      lowpass.frequency.setTargetAtTime(lowpassHzForTimeScale(scale), context.currentTime, 0.05);
    },
    setAmbience(stageId: StageId | null) {
      if (disposed) return;
      ambienceStage = stageId;
      applyAmbience();
    },
    setPaused(next: boolean) {
      if (disposed) return;
      paused = next;
      battleEnabled = !next;
      applyAmbience();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      try {
        if (ambienceStarted) ambienceSource.stop();
      } catch {
        // 已停止時忽略。
      }
      ambienceSource.disconnect();
      ambienceFilter.disconnect();
      ambienceGain.disconnect();
      master.disconnect();
      lowpass.disconnect();
      try {
        void context.close().catch(() => undefined);
      } catch {
        // 已關閉時忽略。
      }
    },
  };
}

export const createAudioSystem: CreateAudioSystem = (initial) => {
  const Ctor = audioConstructor();
  if (!Ctor) return createNoop(initial);
  try {
    return createLive(new Ctor(), initial);
  } catch {
    return createNoop(initial);
  }
};
