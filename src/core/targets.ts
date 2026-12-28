import type { FighterSlot, MultiCombatEvent } from '../types/combat';
import type { PlayerInputState } from '../types/input';
import { isOpponent, type InternalFighter } from './fighter';
import { CONCEALING_ZONE_KINDS, isFighterHiddenInOwnSmoke } from './movement';

function nearest(
  self: InternalFighter,
  candidates: readonly InternalFighter[],
): FighterSlot | null {
  let best: FighterSlot | null = null;
  let distance = Infinity;
  for (const { state } of candidates) {
    const dx = state.position.x - self.state.position.x;
    const dz = state.position.z - self.state.position.z;
    const squared = dx * dx + dz * dz;
    if (squared < distance) {
      best = state.slot;
      distance = squared;
    }
  }
  return best;
}

export function initializeTargets(fighters: readonly InternalFighter[]): void {
  for (const self of fighters) {
    self.state.targetSlot = fighters.length === 2
      ? self.state.slot === 0 ? 1 : 0
      : self.state.eliminated ? null : nearest(self, fighters.filter((other) => isOpponent(self, other)));
  }
}

function updateConcealment(fighters: readonly InternalFighter[]): void {
  for (const self of fighters) {
    const { state } = self;
    self.concealed = isFighterHiddenInOwnSmoke(state) || (state.teamId != null && fighters.some((ally) =>
      ally !== self && ally.state.teamId === state.teamId && ally.state.zones.some((zone) =>
        CONCEALING_ZONE_KINDS.includes(zone.kind) &&
        Math.hypot(state.position.x - zone.position.x, state.position.z - zone.position.z) <= zone.radius,
      ),
    ));
  }
}

export function updateTargets(
  fighters: readonly InternalFighter[],
  players: readonly PlayerInputState[] | undefined,
  tick: number,
  events: MultiCombatEvent[],
): void {
  updateConcealment(fighters);
  for (const self of fighters) {
    const { state } = self;
    if (state.eliminated) continue;
    const current = state.targetSlot ?? null;
    const previous = current === null ? undefined : fighters[current];
    const previousValid = previous !== undefined && isOpponent(self, previous);
    const input = players?.[state.slot];
    let target = current;
    let reason: 'auto' | 'manual' = 'auto';

    if (input?.targetSelect !== undefined) {
      const selected = fighters[input.targetSelect];
      if (selected && !selected.concealed && isOpponent(self, selected)) {
        target = selected.state.slot;
        reason = 'manual';
      }
    } else if (input?.targetCycle === 1 || input?.targetCycle === -1) {
      const n = fighters.length;
      const start = current ?? state.slot;
      for (let offset = 1; offset < n; offset++) {
        const candidate = fighters[(start + input.targetCycle * offset + n) % n]!;
        if (!candidate.concealed && isOpponent(self, candidate)) {
          target = candidate.state.slot;
          reason = 'manual';
          break;
        }
      }
    }

    if (reason === 'auto' && (!previousValid || previous.concealed)) {
      const candidates = fighters.filter((other) => isOpponent(self, other));
      const visible = candidates.filter((other) => !other.concealed);
      target = visible.length ? nearest(self, visible) : previousValid ? current : nearest(self, candidates);
    }

    if (target !== current) {
      state.targetSlot = target;
      events.push({ type: 'target_changed', tick, slot: state.slot, target, reason });
    }
  }
}
