import { describe, expect, it } from 'vitest';
import { ROSTER_ORDER } from '../../src/data/roster';
import { STAGE_ORDER } from '../../src/data/stages';
import {
  buildPreviewSelection,
  cancelSelectSlot,
  confirmSelectSlot,
  createCharacterSelectState,
  getConfirmedFighters,
  moveSelectCursor,
  moveSelectCursorInGrid,
  pickRandomFighter,
  pickRandomStage,
  pickSelectFighter,
  stepGridIndex,
  stepStageSelection,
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

  it('picks a deterministic random fighter distinct from the current selection across all 12 fighters', () => {
    expect(ROSTER_ORDER.length).toBe(12);
    const pickedA = pickRandomFighter('chef', 0.0);
    const pickedB = pickRandomFighter('chef', 0.99);
    expect(pickedA).not.toBe('chef');
    expect(pickedB).not.toBe('chef');
    expect(pickedA).not.toBe(pickedB);
    expect(pickedB).toBe('scientist');

    for (const id of ROSTER_ORDER) {
      expect(pickRandomFighter(id, 0.5)).not.toBe(id);
    }
  });

  it('steps grid indices accurately for 1-row rails, 2/3/6-column 12-item grids, and uneven last rows', () => {
    // 6x2 desktop character grid (12 items, 6 cols)
    expect(stepGridIndex(0, 12, 6, 'right')).toBe(1);
    expect(stepGridIndex(0, 12, 6, 'left')).toBe(11);
    expect(stepGridIndex(0, 12, 6, 'down')).toBe(6);
    expect(stepGridIndex(6, 12, 6, 'down')).toBe(0);
    expect(stepGridIndex(2, 12, 6, 'up')).toBe(8);
    expect(stepGridIndex(8, 12, 6, 'up')).toBe(2);

    // 3x4 desktop stage grid (12 items, 3 cols)
    expect(stepGridIndex(1, 12, 3, 'down')).toBe(4);
    expect(stepGridIndex(10, 12, 3, 'down')).toBe(1);
    expect(stepGridIndex(1, 12, 3, 'up')).toBe(10);

    // Single-row horizontal mobile rail (cols === total) treats up/down as -1/+1
    expect(stepGridIndex(0, 12, 12, 'down')).toBe(1);
    expect(stepGridIndex(0, 12, 12, 'up')).toBe(11);

    // Non-divisor column count (12 items, 5 cols -> rows [0..4], [5..9], [10..11])
    expect(stepGridIndex(3, 12, 5, 'down')).toBe(8);
    expect(stepGridIndex(8, 12, 5, 'down')).toBe(3);
    expect(stepGridIndex(3, 12, 5, 'up')).toBe(8);
    expect(stepGridIndex(1, 12, 5, 'up')).toBe(11);
  });

  it('navigates all 12 fighters in both 6x2 desktop grid and 1-row mobile rail while respecting locks', () => {
    const state = createCharacterSelectState('pvp', ['chef', 'police']);

    // 6-column desktop grid: chef(0) down -> electrician(6) -> down -> chef(0)
    expect(moveSelectCursorInGrid(state, 0, 'down', 6)).toBe(true);
    expect(state.cursors[0]).toBe(ROSTER_ORDER[6]); // electrician
    expect(moveSelectCursorInGrid(state, 0, 'right', 6)).toBe(true);
    expect(state.cursors[0]).toBe(ROSTER_ORDER[7]); // courier
    expect(moveSelectCursorInGrid(state, 0, 'up', 6)).toBe(true);
    expect(state.cursors[0]).toBe(ROSTER_ORDER[1]); // firefighter

    // 1-row mobile rail (columns = 12): police(4) down -> mechanic(5), up -> police(4)
    expect(moveSelectCursorInGrid(state, 1, 'down', 12)).toBe(true);
    expect(state.cursors[1]).toBe(ROSTER_ORDER[5]); // mechanic
    expect(moveSelectCursorInGrid(state, 1, 'up', 12)).toBe(true);
    expect(state.cursors[1]).toBe(ROSTER_ORDER[4]); // police

    // Locked slot ignores grid navigation
    confirmSelectSlot(state, 0);
    expect(moveSelectCursorInGrid(state, 0, 'down', 6)).toBe(false);
    expect(state.cursors[0]).toBe(ROSTER_ORDER[1]);
  });

  it('navigates all 12 stages aligned to rendered column count and picks distinct random stages', () => {
    expect(STAGE_ORDER.length).toBe(12);

    // Desktop 3-column grid: kitchen(0) -> down -> construction_site(3) -> down -> substation(6) -> down -> coffee_roastery(9) -> down -> kitchen(0)
    let cur = STAGE_ORDER[0]!;
    cur = stepStageSelection(cur, 'down', 3);
    expect(cur).toBe(STAGE_ORDER[3]);
    cur = stepStageSelection(cur, 'down', 3);
    expect(cur).toBe(STAGE_ORDER[6]);
    cur = stepStageSelection(cur, 'down', 3);
    expect(cur).toBe(STAGE_ORDER[9]);
    cur = stepStageSelection(cur, 'down', 3);
    expect(cur).toBe(STAGE_ORDER[0]);

    // Mobile 2-column grid: kitchen(0) -> down -> operating_room(2) -> up -> kitchen(0) -> up -> lumber_mill(10)
    expect(stepStageSelection(STAGE_ORDER[0]!, 'down', 2)).toBe(STAGE_ORDER[2]);
    expect(stepStageSelection(STAGE_ORDER[0]!, 'up', 2)).toBe(STAGE_ORDER[10]);
    expect(stepStageSelection(STAGE_ORDER[0]!, 'left', 2)).toBe(STAGE_ORDER[11]); // chemistry_lab

    // Deterministic random stage across all 12 stages
    expect(pickRandomStage('kitchen', 0.0)).toBe('warehouse');
    expect(pickRandomStage('kitchen', 0.99)).toBe('chemistry_lab');
    for (const id of STAGE_ORDER) {
      expect(pickRandomStage(id, 0.42)).not.toBe(id);
    }
  });
});
