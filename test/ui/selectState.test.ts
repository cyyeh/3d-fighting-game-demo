import { describe, expect, it } from 'vitest';
import {
  buildPreviewSelection,
  cancelSelectSlot,
  confirmSelectSlot,
  createCharacterSelectState,
  getConfirmedFighters,
  moveSelectCursor,
  pickRandomFighter,
  pickSelectFighter,
} from '../../src/ui/selectState';

describe('ui/selectState', () => {
  it('handles PvE 2-step flow: solo preview -> dual preview -> cancel back -> confirm', () => {
    const state = createCharacterSelectState('pve', [null, null]);
    expect(state.pveStep).toBe(0);

    // Step 0 shows solo P1 in center
    const soloPreview = buildPreviewSelection(state);
    expect(soloPreview[0]?.fighterId).toBe('chef');
    expect(soloPreview[1]).toBeNull();

    // Move P1 cursor
    expect(moveSelectCursor(state, 0, 1)).toBe(true);
    expect(state.cursors[0]).toBe('firefighter');

    // Confirm P1 -> moves to step 1 (CPU selection)
    const step1 = confirmSelectSlot(state, 0);
    expect(step1).toEqual({ changed: true, ready: false });
    expect(state.pveStep).toBe(1);
    expect(state.locked[0]).toBe(true);

    // Dual preview now active; same fighter gets alternate variant on P2
    pickSelectFighter(state, 1, 'firefighter');
    const mirrorPreview = buildPreviewSelection(state);
    expect(mirrorPreview[0]?.variant).toBe('primary');
    expect(mirrorPreview[1]?.fighterId).toBe('firefighter');
    expect(mirrorPreview[1]?.variant).toBe('alternate');

    // Cancel on step 1 unlocks P1 and goes back to step 0 without leaving screen
    const backToStep0 = cancelSelectSlot(state, 1);
    expect(backToStep0).toEqual({ changed: true, shouldBack: false });
    expect(state.pveStep).toBe(0);
    expect(state.locked[0]).toBe(false);

    // Cancel on step 0 signals returning to mode_select
    expect(cancelSelectSlot(state, 0)).toEqual({ changed: false, shouldBack: true });

    // Confirm both steps
    confirmSelectSlot(state, 0);
    pickSelectFighter(state, 1, 'surgeon');
    const done = confirmSelectSlot(state, 1);
    expect(done).toEqual({ changed: true, ready: true });
    expect(getConfirmedFighters(state)).toEqual(['firefighter', 'surgeon']);
  });

  it('handles PvP simultaneous selection, mirror alternate variant, and pose preview override', () => {
    const state = createCharacterSelectState('pvp', ['chef', 'worker']);
    expect(getConfirmedFighters(state)).toBeNull();

    const initial = buildPreviewSelection(state);
    expect(initial[0]?.fighterId).toBe('chef');
    expect(initial[1]?.fighterId).toBe('worker');
    expect(initial[1]?.variant).toBe('primary');

    // Pose override for P2 ultimate preview only attaches pose to slot 1
    const posed = buildPreviewSelection(state, { slot: 1, pose: 'ultimate' });
    expect(posed[0]?.pose).toBeUndefined();
    expect(posed[1]?.pose).toBe('ultimate');

    // P1 locks while P2 can still change cursor; subsequent preview does not re-trigger P1 victory
    expect(confirmSelectSlot(state, 0)).toEqual({ changed: true, ready: false });
    expect(moveSelectCursor(state, 0, 1)).toBe(false);
    expect(pickSelectFighter(state, 1, 'chef')).toBe(true);

    // Mirror match automatically assigns alternate variant to P2, with no stale pose on P1
    const mirror = buildPreviewSelection(state);
    expect(mirror[0]?.variant).toBe('primary');
    expect(mirror[0]?.pose).toBeUndefined();
    expect(mirror[1]?.variant).toBe('alternate');
    expect(mirror[1]?.pose).toBeUndefined();

    // P2 locks -> match ready
    expect(confirmSelectSlot(state, 1)).toEqual({ changed: true, ready: true });
    expect(getConfirmedFighters(state)).toEqual(['chef', 'chef']);
  });

  it('picks a deterministic random fighter distinct from the current selection', () => {
    const pickedA = pickRandomFighter('chef', 0.0);
    const pickedB = pickRandomFighter('chef', 0.99);
    expect(pickedA).not.toBe('chef');
    expect(pickedB).not.toBe('chef');
    expect(pickedA).not.toBe(pickedB);
  });
});
