import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAudioSystem } from '../../src/audio/system';
import { voiceForCue } from '../../src/audio/cues';
import { createCombatSimulation, createMultiMatchConfig } from '../../src/core';
import type { FighterSlot, MultiCombatEvent } from '../../src/types/combat';

class Param {
  value = 0;
  setValueAtTime() {}
  setTargetAtTime() {}
  cancelScheduledValues() {}
  exponentialRampToValueAtTime(value: number) { this.value = value; }
}

class Node {
  gain = new Param();
  frequency = new Param();
  Q = new Param();
  onended: (() => void) | null = null;
  connect() {}
  disconnect() {}
  start() {}
  stop() {}
}

function audioFixture(count: number) {
  const started: Node[] = [];
  const peaks: number[] = [];
  const sources = () => {
    const node = new Node();
    node.start = () => { started.push(node); };
    return node;
  };
  const context = {
    state: 'running', currentTime: 1, sampleRate: 8, destination: new Node(),
    createBiquadFilter: () => new Node(),
    createBuffer: () => ({ getChannelData: () => new Float32Array(8) }),
    createBufferSource: sources, createOscillator: sources,
    createGain() {
      const node = new Node();
      node.gain.exponentialRampToValueAtTime = (gain) => { if (gain > 0.0001) peaks.push(gain); };
      return node;
    },
    close: () => Promise.resolve(),
  };
  vi.stubGlobal('AudioContext', function () { return context; });
  const state = createCombatSimulation(createMultiMatchConfig({ fighters: Array.from({ length: count }, () => 'chef' as const) })).state;
  return { audio: createAudioSystem({ masterVolume: 0.8, muted: false }), state, started, peaks, context };
}

const land = (slot: FighterSlot): MultiCombatEvent => ({
  type: 'land', tick: 1, slot, hard: false, position: { x: 0, y: 0, z: 0 },
});

afterEach(() => vi.unstubAllGlobals());

describe('多人 Web Audio 節流', () => {
  it.each([[3, 0.05], [8, 0.08]])('%i 人合併同 cue，焦點優先，非焦點兩倍節流／六成音量', (size, interval) => {
    const { audio, state, started, peaks, context } = audioFixture(size);
    audio.handleEvents([land(2), land(0), land(1)], state, [0, 1]);
    expect(started).toHaveLength(1);
    expect(peaks[0]).toBeCloseTo(voiceForCue('land').gain);
    context.currentTime += interval - 0.001;
    audio.handleEvents([land(0)], state, [0]);
    expect(started).toHaveLength(1);
    context.currentTime += 0.001;
    audio.handleEvents([land(0)], state, [0]);
    expect(started).toHaveLength(2);
    context.currentTime += interval * 2 - 0.001;
    audio.handleEvents([land(2)], state, [0]);
    expect(started).toHaveLength(2);
    context.currentTime += 0.001;
    audio.handleEvents([land(2)], state, [0]);
    expect(started).toHaveLength(3);
    expect(peaks[2]).toBeCloseTo(voiceForCue('land').gain * 0.6);
    audio.dispose();
  });

  it('2P 保留既有重複 cue、總發聲硬上限 8，來源結束後空出一個名額', () => {
    const { audio, state, started } = audioFixture(2);
    const same = [land(0), land(1), land(0), land(1)];
    audio.handleEvents(same, state);
    audio.handleEvents(same, state);
    audio.handleEvents(same, state);
    audio.playUi('confirm');
    expect(started).toHaveLength(8);
    started[0]!.onended?.();
    audio.playUi('confirm');
    expect(started).toHaveLength(9);
    audio.dispose();
  });

  it('8P 的不同 cue 和 UI 共享最多 8 個聲部', () => {
    const { audio, state, started } = audioFixture(8);
    audio.handleEvents([
      land(7), { type: 'round_start', tick: 0, round: 1 }, { type: 'round_fight', tick: 0, round: 1 },
      { type: 'time_up', tick: 0, round: 1 }, { type: 'knockdown', tick: 0, slot: 7, position: { x: 0, y: 0, z: 0 } },
      { type: 'ultimate_start', tick: 0, slot: 7, moveId: 'chef:ultimate', cinematicFrames: 30 },
      { type: 'ko', tick: 0, round: 1, winner: 7, loser: 0, position: { x: 0, y: 0, z: 0 } },
      { type: 'meter_full', tick: 0, slot: 6 },
    ], state);
    expect(started).toHaveLength(8);
    audio.playUi('confirm');
    expect(started).toHaveLength(8);
    audio.dispose();
  });
});
