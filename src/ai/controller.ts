/**
 * PvE AI 控制器（實作共用契約 PveController，SPEC §9）。
 */

import type {
  AIDifficulty,
  DeepReadonly,
  MatchState,
  PlayerSlot,
  PveController,
} from '../types/combat';
import type { PlayerInputState } from '../types/input';
import type { SeededRng } from '../core/rng';
import { createPerceptionBuffer } from './perception';
import { AI_PROFILES } from './profiles';
import { createAiRng } from './rng';
import { createStrategyMemory, decideIntent } from './strategies';
import type { AIIntent } from './strategies';
import { createInputSynthesizer } from './synth';

export function createPveController(difficulty: AIDifficulty, initialSeed: number): PveController {
  const profile = AI_PROFILES[difficulty];
  const perception = createPerceptionBuffer(profile.reactionDelay);
  const synth = createInputSynthesizer();

  let baseSeed = initialSeed;
  let boundSlot: PlayerSlot | null = null;
  let rng: SeededRng | null = null;
  let memory = createStrategyMemory();
  let currentIntent: AIIntent = { kind: 'wait' };
  let intentFramesElapsed = 0;

  const ensureRng = (slot: PlayerSlot): SeededRng => {
    if (!rng || boundSlot !== slot) {
      boundSlot = slot;
      rng = createAiRng(baseSeed, slot);
    }
    return rng;
  };

  return {
    difficulty,
    decide(state: DeepReadonly<MatchState>, self: PlayerSlot, viewYaw: number): PlayerInputState {
      const oppSlot: PlayerSlot = self === 0 ? 1 : 0;
      const aiRng = ensureRng(self);
      const obs = perception.observe(state, self);

      const nextIntent = decideIntent(
        obs,
        currentIntent,
        profile,
        memory,
        aiRng,
        intentFramesElapsed,
      );

      const intentChanged = nextIntent !== currentIntent;
      if (intentChanged) {
        currentIntent = nextIntent;
        intentFramesElapsed = 0;
      } else {
        intentFramesElapsed += 1;
      }

      const { input, completed } = synth.synthesize(
        currentIntent,
        intentChanged,
        obs,
        state.fighters[self],
        state.fighters[oppSlot],
        state.tick,
        viewYaw,
      );

      if (completed) {
        currentIntent = { kind: 'wait' };
        intentFramesElapsed = 0;
      }

      return input;
    },
    reset(seed: number): void {
      baseSeed = seed;
      boundSlot = null;
      rng = null;
      perception.reset();
      synth.reset();
      memory = createStrategyMemory();
      currentIntent = { kind: 'wait' };
      intentFramesElapsed = 0;
    },
  };
}
