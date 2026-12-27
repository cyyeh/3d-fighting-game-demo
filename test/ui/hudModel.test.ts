import { describe, expect, it } from 'vitest';
import { createCombatSimulation, createMatchConfig } from '../../src/core';
import { ROSTER, ROSTER_ORDER } from '../../src/data/roster';
import { STAGE_ORDER } from '../../src/data/stages';
import {
  COMBO_HOLD_SECONDS,
  DAMAGE_TRAIL_DECAY_PER_SECOND,
  DAMAGE_TRAIL_HOLD_SECONDS,
  createActiveAnnouncement,
  createHudTracker,
  stepAnnouncement,
  stepComboDisplay,
  stepHudTracker,
  updateDamageTrailForFighter,
} from '../../src/ui/hudModel';

describe('ui/hudModel', () => {
  it('holds delayed damage trail after hit, then smoothly decays toward current HP', () => {
    const start = { ratio: 1, holdSeconds: 0 };
    // Hit drops HP from 1.0 to 0.7 with small dt
    const hit = updateDamageTrailForFighter(0.7, start, 1.0, 0.1);
    expect(hit.ratio).toBeCloseTo(1.0, 5);
    expect(hit.holdSeconds).toBeCloseTo(DAMAGE_TRAIL_HOLD_SECONDS - 0.1, 5);

    // Finish hold window + decay by 0.2s
    const decayed = updateDamageTrailForFighter(0.7, hit, 0.7, hit.holdSeconds + 0.2);
    expect(decayed.holdSeconds).toBe(0);
    expect(decayed.ratio).toBeCloseTo(1.0 - DAMAGE_TRAIL_DECAY_PER_SECOND * 0.2, 5);

    // Enough time passes -> clamps exactly to current HP
    const settled = updateDamageTrailForFighter(0.7, decayed, 0.7, 2.0);
    expect(settled.ratio).toBeCloseTo(0.7, 5);
  });

  it('snaps delayed damage trail immediately up on HP reset / new round', () => {
    const trail = { ratio: 0.4, holdSeconds: 0.2 };
    const reset = updateDamageTrailForFighter(1.0, trail, 0.4, 0.016);
    expect(reset.ratio).toBe(1.0);
    expect(reset.holdSeconds).toBe(0);
  });

  it('displays combo counter at >= 2 hits and fades out smoothly after combo ends', () => {
    const empty = { hits: 0, damage: 0, visible: false, opacity: 0, holdSeconds: 0 };
    // 1 hit is hidden
    const oneHit = stepComboDisplay({ hits: 1, damage: 45 }, empty, 0.016);
    expect(oneHit.visible).toBe(false);

    // 3 hits shows at full opacity
    const threeHits = stepComboDisplay({ hits: 3, damage: 180.4 }, oneHit, 0.016);
    expect(threeHits.visible).toBe(true);
    expect(threeHits.hits).toBe(3);
    expect(threeHits.damage).toBe(180);
    expect(threeHits.opacity).toBe(1);
    expect(threeHits.holdSeconds).toBeCloseTo(COMBO_HOLD_SECONDS, 5);

    // Combo resets -> lingers then fades
    const lingering = stepComboDisplay({ hits: 0, damage: 0 }, threeHits, 0.5);
    expect(lingering.visible).toBe(true);
    expect(lingering.hits).toBe(3);

    const fading = stepComboDisplay({ hits: 0, damage: 0 }, lingering, 0.55);
    expect(fading.visible).toBe(true);
    expect(fading.opacity).toBeGreaterThan(0);
    expect(fading.opacity).toBeLessThan(1);

    const gone = stepComboDisplay({ hits: 0, damage: 0 }, fading, 0.5);
    expect(gone.visible).toBe(false);
    expect(gone.opacity).toBe(0);
  });

  it('formats and steps announcements through lifetime to completion', () => {
    const ann = createActiveAnnouncement(
      { kind: 'ko', winner: 0 },
      ['chef', 'firefighter'],
      ['human', 'ai'],
    );
    expect(ann.headline).toBe('K.O.!');
    expect(ann.subtext).toContain('中華主廚');

    const mid = stepAnnouncement(ann, 0.5);
    expect(mid.snapshot?.letterbox).toBe(true);
    expect(mid.snapshot?.opacity).toBe(1);

    const end = stepAnnouncement(mid.next, 3.0);
    expect(end.next).toBeNull();
    expect(end.snapshot).toBeNull();

    const finalRound = createActiveAnnouncement(
      { kind: 'round', round: 3, final: true },
      ['surgeon', 'worker'],
    );
    expect(finalRound.headline).toBe('FINAL ROUND');

    const doubleKo = createActiveAnnouncement(
      { kind: 'ko', winner: null },
      ['surgeon', 'worker'],
    );
    expect(doubleKo.headline).toBe('DOUBLE K.O.!');
  });

  it('produces accurate HudSnapshot from CombatSimulation state and pauses trail updates', () => {
    const sim = createCombatSimulation(
      createMatchConfig({
        mode: 'pve',
        aiDifficulty: 'basic',
        fighters: ['chef', 'worker'],
        stageId: 'kitchen',
        seed: 7,
      }),
    );

    const tracker = createHudTracker();
    const prevHp: [number, number] = [1, 1];
    const snap = stepHudTracker(tracker, { state: sim.state, dt: 1 / 60, paused: false }, prevHp);

    expect(snap.round).toBe(1);
    expect(snap.roundsToWin).toBe(2);
    expect(snap.timer.text).toBe('60');
    expect(snap.fighters[0].name).toBe('中華主廚');
    expect(snap.fighters[0].mechanicName).toBe('火候');
    expect(snap.fighters[1].name).toBe('建築工人');
    expect(snap.fighters[1].mechanicName).toBe('安全帽耐久');
    expect(snap.fighters[0].hpPct).toBeCloseTo(100, 4);
    expect(snap.fighters[0].trailPct).toBeCloseTo(100, 4);

    // Paused frame must not advance announcement timer
    tracker.announcement = createActiveAnnouncement({ kind: 'fight' }, ['chef', 'worker']);
    const pausedSnap = stepHudTracker(tracker, { state: sim.state, dt: 5.0, paused: true }, prevHp);
    expect(pausedSnap.announcement?.headline).toBe('FIGHT!');
    expect(tracker.announcement?.elapsedSeconds).toBe(0);
  });

  it('latches isFinalRound at round start so Round 3 KO keeps FINAL ROUND label', () => {
    const sim = createCombatSimulation(
      createMatchConfig({
        mode: 'pve',
        aiDifficulty: 'basic',
        fighters: ['chef', 'worker'],
        stageId: 'kitchen',
        seed: 11,
      }),
    );

    const tracker = createHudTracker();
    const prevHp: [number, number] = [1, 1];

    // Simulate entering Round 3 at 1-1
    const round3Start = {
      ...sim.state,
      round: 3,
      roundWins: [1, 1] as const,
    };
    const startSnap = stepHudTracker(tracker, { state: round3Start, dt: 1 / 60, paused: false }, prevHp);
    expect(startSnap.isFinalRound).toBe(true);

    // After KO, roundWins becomes 2-1 within Round 3 -> isFinalRound must stay true
    const round3Ko = {
      ...round3Start,
      phase: 'ko' as const,
      roundWins: [2, 1] as const,
    };
    const koSnap = stepHudTracker(tracker, { state: round3Ko, dt: 1 / 60, paused: false }, prevHp);
    expect(koSnap.isFinalRound).toBe(true);
  });

  it('renders HUD snapshots for all 12 fighters/stages and emits distinct chill_slow & fortify status pills', () => {
    for (let i = 0; i < ROSTER_ORDER.length; i += 2) {
      const f0 = ROSTER_ORDER[i]!;
      const f1 = ROSTER_ORDER[i + 1]!;
      const stageId = STAGE_ORDER[i]!;
      const sim = createCombatSimulation(
        createMatchConfig({
          mode: 'pve',
          aiDifficulty: 'basic',
          fighters: [f0, f1],
          stageId,
          seed: 100 + i,
        }),
      );
      const tracker = createHudTracker();
      const prevHp: [number, number] = [1, 1];
      const snap = stepHudTracker(tracker, { state: sim.state, dt: 1 / 60, paused: false }, prevHp);

      expect(snap.fighters[0].name).toBe(ROSTER[f0].name);
      expect(snap.fighters[0].mechanicName).toBe(ROSTER[f0].mechanic.name);
      expect(snap.fighters[1].name).toBe(ROSTER[f1].name);
      expect(snap.fighters[1].mechanicName).toBe(ROSTER[f1].mechanic.name);
    }

    // Verify new chill_slow and fortify status pill mapping + expansion announcement
    const sim = createCombatSimulation(
      createMatchConfig({
        mode: 'pve',
        aiDifficulty: 'advanced',
        fighters: ['police', 'scientist'],
        stageId: 'chemistry_lab',
        seed: 21,
      }),
    );
    const stateWithStatuses = {
      ...sim.state,
      fighters: [
        {
          ...sim.state.fighters[0],
          statusEffects: [
            { kind: 'fortify' as const, remainingFrames: 240, totalFrames: 300, magnitude: 0.3, source: 0 as const },
            { kind: 'chill_slow' as const, remainingFrames: 45, totalFrames: 60, magnitude: 0.35, source: 1 as const },
          ],
        },
        sim.state.fighters[1],
      ] as const,
    };

    const tracker = createHudTracker();
    const snap = stepHudTracker(tracker, { state: stateWithStatuses, dt: 1 / 60, paused: false }, [1, 1]);
    expect(snap.fighters[0].statuses).toEqual([
      {
        kind: 'fortify',
        label: '防禦強化',
        short: '減傷',
        tone: 'fortify',
        ratio: 0.8,
        remainingText: '4.0s',
      },
      {
        kind: 'chill_slow',
        label: '低溫緩速',
        short: '緩速',
        tone: 'chill',
        ratio: 0.75,
        remainingText: '0.8s',
      },
    ]);

    const winAnn = createActiveAnnouncement(
      { kind: 'match_winner', winner: 1 },
      ['police', 'scientist'],
      ['human', 'ai'],
    );
    expect(winAnn.headline).toContain('化學研究員');
  });
});
