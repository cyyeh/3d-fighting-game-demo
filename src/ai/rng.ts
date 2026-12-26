/**
 * AI 專用決定性亂數（SPEC §0：seed ^ 0x9e3779b9 ^ slot）。
 */

import type { PlayerSlot } from '../types/combat';
import { createRng } from '../core/rng';
import type { SeededRng } from '../core/rng';

export function createAiRng(seed: number, slot: PlayerSlot): SeededRng {
  return createRng((seed ^ 0x9e3779b9 ^ slot) >>> 0);
}
