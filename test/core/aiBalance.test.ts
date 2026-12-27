import { describe, expect, it } from 'vitest';

import { createCombatSimulation, createMatchConfig } from '../../src/core';
import { CORE_CONSTANTS } from '../../src/core/constants';
import { createRng } from '../../src/core/rng';
import { AI_PROFILES, FIGHTER_IDEAL_RANGES } from '../../src/ai/profiles';
import {
  createStrategyMemory,
  decideIntent,
  getUltimateEffectiveRange,
  type AIIntent,
} from '../../src/ai/strategies';
import { createPerceptionBuffer, type AIObservation } from '../../src/ai/perception';
import { createPveController } from '../../src/ai';
import { neutralInput } from '../../src/types/input';
import {
  FIGHTER_IDS,
  type AttackActionState,
  type GroundZoneKind,
  type MatchState,
  type ProjectileKind,
} from '../../src/types/combat';

const VIEW_YAW = Math.PI;

const ALL_AVAILABLE: Record<AttackActionState, boolean> = {
  light_1: true,
  light_2: true,
  light_3: true,
  heavy: true,
  skill_1: true,
  skill_2: true,
  skill_3: true,
  ultimate: false,
};

function observation(
  partial: Partial<Omit<AIObservation, 'available'>> & { available?: Partial<AIObservation['available']> } = {},
): AIObservation {
  const base: AIObservation = {
    tick: 120,
    phase: 'fighting',
    selfId: 'surgeon',
    oppId: 'worker',
    selfX: 0,
    selfZ: 0,
    oppX: 3,
    oppZ: 0,
    distance: 3,
    toOppX: 1,
    toOppZ: 0,
    relativeAngle: 0,
    selfAction: 'idle',
    selfActionPhase: 'startup',
    selfActionFrame: 0,
    selfActionInstance: 1,
    selfGrounded: true,
    selfHpRatio: 1,
    selfMeter: 0,
    selfGuard: 100,
    selfMechanicValue: 20,
    selfMechanicActive: false,
    selfMechanicCooldown: 0,
    selfHasAdrenaline: false,
    selfHasFortify: false,
    selfHasHotOilZone: false,
    selfZoneNearOpp: false,
    oppAction: 'idle',
    oppActionPhase: 'startup',
    oppActionFrame: 0,
    oppActionInstance: 4,
    oppGrounded: true,
    oppHpRatio: 1,
    oppMeter: 0,
    oppGuard: 100,
    oppHasSuperArmor: false,
    oppInCounterStance: false,
    oppInSmoke: false,
    oppMoveId: null,
    oppMoveReach: 0,
    oppMoveGuardBreak: false,
    oppMoveUnblockable: false,
    oppMoveGroundShockwave: false,
    oppMoveIsUltimate: false,
    incomingProjectile: null,
    inEnemyDangerZone: false,
    enemyDangerZoneKind: null,
    enemyArcCoilFramesToPulse: null,
    escapeZoneDirX: 0,
    escapeZoneDirZ: 0,
    available: ALL_AVAILABLE,
  };
  return {
    ...base,
    ...partial,
    available: { ...ALL_AVAILABLE, ...partial.available },
  };
}

function intentKey(intent: AIIntent): string {
  if (intent.kind === 'attack') return `attack:${intent.slot}`;
  if (intent.kind === 'combo') return `combo:${intent.slots.join('+')}`;
  return intent.kind;
}

function tally(make: (index: number) => AIObservation, trials = 120): Record<string, number> {
  const counts: Record<string, number> = {};
  for (let i = 0; i < trials; i += 1) {
    const intent = decideIntent(
      make(i),
      { kind: 'wait' },
      AI_PROFILES.advanced,
      createStrategyMemory(),
      createRng(4000 + i * 17),
      0,
    );
    const key = intentKey(intent);
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

describe('進階外科醫師：精準突刺不佔用中立，觸及內仍格擋', () => {
  it('理想距離且對手發呆時不放 skill_1，低頻逼近、其餘走位', () => {
    const counts = tally(() => observation({ distance: 3 }));
    expect(counts['attack:skill_1'] ?? 0).toBe(0);
    const approach = counts.approach ?? 0;
    const strafe = (counts.strafe_l ?? 0) + (counts.strafe_r ?? 0);
    expect(approach / 120).toBeGreaterThanOrEqual(0.05);
    expect(approach / 120).toBeLessThanOrEqual(0.3);
    expect(strafe + approach).toBe(120);
  });

  it('對手起手但打不到時，多數決策是精準突刺', () => {
    const counts = tally(() =>
      observation({
        distance: 3.1,
        oppAction: 'heavy',
        oppActionPhase: 'startup',
        oppMoveId: 'worker:heavy',
        oppMoveReach: 1.1,
      }),
    );
    expect((counts['attack:skill_1'] ?? 0) / 120).toBeGreaterThanOrEqual(0.55);
  });

  it('對手起手且招式已進入觸及內時，格擋率接近 guardChance，skill_1 不是主反應', () => {
    const counts = tally(() =>
      observation({
        distance: 2,
        oppAction: 'heavy',
        oppActionPhase: 'startup',
        oppMoveId: 'worker:heavy',
        oppMoveReach: 2.4,
      }),
    );
    expect((counts.hold_guard ?? 0) / 120).toBeGreaterThanOrEqual(0.65);
    expect((counts['attack:skill_1'] ?? 0) / 120).toBeLessThanOrEqual(0.2);
  });

  it('4m 內的觸及外突刺只記 poke 實例，不覆寫威脅記憶', () => {
    const memory = createStrategyMemory();
    decideIntent(
      observation({
        distance: 3.1,
        oppAction: 'heavy',
        oppActionPhase: 'startup',
        oppActionInstance: 42,
        oppMoveId: 'worker:heavy',
        oppMoveReach: 1.1,
      }),
      { kind: 'wait' },
      AI_PROFILES.advanced,
      memory,
      createRng(1),
      0,
    );
    expect(memory.lastEvaluatedThreatInstance).toBe(-1);
    expect(memory.lastEvaluatedPokeInstance).toBe(42);
  });

  it('遠於 4m 的起手不寫入任何去重記憶，突進進觸及後仍格擋或側閃', () => {
    let defended = 0;
    const trials = 80;
    for (let i = 0; i < trials; i += 1) {
      const memory = createStrategyMemory();
      const rng = createRng(7000 + i * 13);
      const first = decideIntent(
        observation({
          distance: 4.5,
          oppAction: 'skill_1',
          oppActionPhase: 'startup',
          oppActionInstance: 99,
          oppMoveId: 'worker:skill_1',
          oppMoveReach: 2.0,
          oppMoveUnblockable: true,
        }),
        { kind: 'wait' },
        AI_PROFILES.advanced,
        memory,
        rng,
        0,
      );
      expect(memory.lastEvaluatedThreatInstance).toBe(-1);
      expect(memory.lastEvaluatedPokeInstance).toBe(-1);
      const second = decideIntent(
        observation({
          tick: 124,
          distance: 1.8,
          oppAction: 'skill_1',
          oppActionPhase: 'startup',
          oppActionInstance: 99,
          oppMoveId: 'worker:skill_1',
          oppMoveReach: 2.0,
          oppMoveUnblockable: true,
        }),
        first,
        AI_PROFILES.advanced,
        memory,
        rng,
        0,
      );
      if (second.kind === 'hold_guard' || second.kind === 'evade_dash') defended += 1;
    }
    expect(defended / trials).toBeGreaterThanOrEqual(0.75);
  });

  it('滿氣面對破防時，懲罰優先必殺而不是 skill_1', () => {
    const counts = tally(
      () =>
        observation({
          distance: 2.5,
          oppAction: 'guard_break',
          available: { ultimate: true },
        }),
      100,
    );
    expect((counts['attack:ultimate'] ?? 0) / 100).toBeGreaterThanOrEqual(0.7);
    expect((counts['attack:skill_1'] ?? 0) / 100).toBe(0);
  });

  it('貼身揮空仍走輕連段，不滿氣必殺或突刺把連段吃掉', () => {
    const counts = tally(() =>
      observation({
        distance: 1.3,
        oppAction: 'heavy',
        oppActionPhase: 'recovery',
        oppMoveId: 'worker:heavy',
        oppMoveReach: 2.2,
        available: { ultimate: true },
      }),
    );
    const combos = Object.entries(counts)
      .filter(([key]) => key.startsWith('combo:'))
      .reduce((sum, [, n]) => sum + n, 0);
    expect(combos / 120).toBeGreaterThanOrEqual(0.9);
    expect(counts['attack:ultimate'] ?? 0).toBe(0);
    expect(counts['attack:skill_1'] ?? 0).toBe(0);
  });

  it('對手揮空且距離在突刺範圍時，懲罰優先 skill_1', () => {
    const counts = tally(() =>
      observation({
        distance: 2.8,
        oppAction: 'heavy',
        oppActionPhase: 'recovery',
        oppMoveId: 'worker:heavy',
        oppMoveReach: 2.2,
      }),
    );
    expect((counts['attack:skill_1'] ?? 0) / 120).toBeGreaterThanOrEqual(0.6);
  });

  it('對發呆對手不會 0 攻擊僵持，且 skill_1 佔時仍低於一成', () => {
    const sim = createCombatSimulation(
      createMatchConfig({
        mode: 'pve',
        aiDifficulty: 'advanced',
        fighters: ['worker', 'surgeon'],
        seed: 42,
      }),
    );
    const ai = createPveController('advanced', 42);
    let fighting = 0;
    let skill1 = 0;
    let offense = 0;
    let minHp = sim.state.fighters[0].hp;
    const offenseStates = new Set(['light_1', 'light_2', 'light_3', 'heavy', 'skill_1', 'skill_2', 'ultimate']);
    for (let t = 1; t <= 1800; t += 1) {
      const aiIn = ai.decide(sim.state, 1, VIEW_YAW);
      sim.step({ tick: t, players: [neutralInput(t), aiIn], viewYaw: VIEW_YAW });
      if (sim.state.phase !== 'fighting') continue;
      fighting += 1;
      const action = sim.state.fighters[1].action.state;
      if (action === 'skill_1') skill1 += 1;
      if (offenseStates.has(action)) offense += 1;
      minHp = Math.min(minHp, sim.state.fighters[0].hp);
    }
    expect(fighting).toBeGreaterThan(800);
    expect(offense).toBeGreaterThan(0);
    expect(minHp).toBeLessThan(1100);
    expect(skill1 / fighting).toBeLessThan(0.1);
  });
});

describe('12 職業 AI 感知與進階策略擴充驗證', () => {
  it('FIGHTER_IDEAL_RANGES 涵蓋全部 12 職業且 getUltimateEffectiveRange 使用正式幀數據', () => {
    for (const id of FIGHTER_IDS) {
      const r = FIGHTER_IDEAL_RANGES[id];
      expect(r.min).toBeGreaterThan(0);
      expect(r.max).toBeGreaterThan(r.min);
      expect(getUltimateEffectiveRange({ selfId: id, selfMechanicValue: 100 })).toBeGreaterThan(2.5);
    }
    expect(getUltimateEffectiveRange({ selfId: 'police', selfMechanicValue: 50 })).toBeCloseTo(3.8, 2);
    expect(getUltimateEffectiveRange({ selfId: 'mechanic', selfMechanicValue: 0 })).toBeCloseTo(3.2, 2);
    expect(getUltimateEffectiveRange({ selfId: 'courier', selfMechanicValue: 0 })).toBeCloseTo(4.4, 2);
    expect(getUltimateEffectiveRange({ selfId: 'boxer', selfMechanicValue: 0 })).toBeCloseTo(3.4, 2);
    expect(getUltimateEffectiveRange({ selfId: 'lumberjack', selfMechanicValue: 0 })).toBeCloseTo(3.4, 2);
    expect(getUltimateEffectiveRange({ selfId: 'electrician', selfMechanicValue: 80 })).toBeCloseTo(4.5, 2);
    expect(getUltimateEffectiveRange({ selfId: 'electrician', selfMechanicValue: 20 })).toBeCloseTo(
      CORE_CONSTANTS.ELECTRICIAN_ULT_WEAK_RADIUS,
      2,
    );
    expect(getUltimateEffectiveRange({ selfId: 'scientist', selfMechanicValue: 80 })).toBeCloseTo(4.0, 2);
    expect(getUltimateEffectiveRange({ selfId: 'scientist', selfMechanicValue: 20 })).toBeCloseTo(
      CORE_CONSTANTS.SCIENTIST_ULT_WEAK_RADIUS,
      2,
    );
    expect(getUltimateEffectiveRange({ selfId: 'barista', selfMechanicValue: 80 })).toBeGreaterThan(
      getUltimateEffectiveRange({ selfId: 'barista', selfMechanicValue: 20 }),
    );
  });

  it('perception 偵測全部 5 種敵方危險區域、計算安全撤離向量與 arc_coil 脈衝倒數', () => {
    const dangerKinds: readonly GroundZoneKind[] = ['hot_oil', 'oil_slick', 'arc_coil', 'steam_cloud', 'cryo_field'];
    for (const kind of dangerKinds) {
      const sim = createCombatSimulation(createMatchConfig({ fighters: ['police', 'scientist'], seed: 101 }));
      const ms = sim.state as unknown as MatchState;
      ms.fighters[0].position = { x: 1.0, y: 0, z: 0 };
      ms.fighters[1].zones = [
        {
          id: 1,
          kind,
          owner: 1,
          position: { x: 0.2, y: 0, z: 0 },
          radius: 2.0,
          remainingFrames: 285,
          totalFrames: 300,
        },
      ];
      const buf = createPerceptionBuffer(0);
      const obs = buf.observe(sim.state, 0);
      expect(obs.inEnemyDangerZone).toBe(true);
      expect(obs.enemyDangerZoneKind).toBe(kind);
      expect(obs.escapeZoneDirX).toBeGreaterThan(0.9);
      if (kind === 'arc_coil') {
        expect(obs.enemyArcCoilFramesToPulse).toBe(5); // elapsed=15 -> pulse at 20 -> 5 frames left
      } else {
        expect(obs.enemyArcCoilFramesToPulse).toBeNull();
      }
    }

    // 貼近競技場邊界（r = 12m）時，撤離向量應改走切線而非直撞邊界
    const simWall = createCombatSimulation(createMatchConfig({ fighters: ['police', 'scientist'], seed: 102 }));
    const msWall = simWall.state as unknown as MatchState;
    msWall.fighters[0].position = { x: 11.2, y: 0, z: 0 };
    msWall.fighters[1].zones = [
      {
        id: 2,
        kind: 'cryo_field',
        owner: 1,
        position: { x: 10.0, y: 0, z: 0 },
        radius: 2.0,
        remainingFrames: 200,
        totalFrames: 300,
      },
    ];
    const obsWall = createPerceptionBuffer(0).observe(simWall.state, 0);
    expect(obsWall.inEnemyDangerZone).toBe(true);
    expect(Math.abs(obsWall.escapeZoneDirZ)).toBeGreaterThan(0.8);
  });

  it('perception 偵測全部 5 種新增投射物（含爆閃停滯中 flashbang）並支援 steam_cloud 鎖定記憶', () => {
    const newProjectiles: readonly ProjectileKind[] = [
      'flashbang',
      'arc_bolt',
      'steam_blast',
      'cryo_flask',
      'cryo_beam',
    ];
    for (const kind of newProjectiles) {
      const sim = createCombatSimulation(createMatchConfig({ fighters: ['boxer', 'barista'], seed: 201 }));
      const ms = sim.state as unknown as MatchState;
      ms.fighters[0].position = { x: 4.0, y: 0, z: 0 };
      ms.fighters[1].position = { x: 0, y: 0, z: 0 };
      ms.fighters[1].projectiles = [
        {
          id: 10,
          kind,
          owner: 1,
          position: { x: 1.5, y: 1.0, z: 0 },
          velocity: { x: 15, y: 0, z: 0 },
          radius: kind === 'steam_blast' ? 1.0 : 0.45,
          remainingFrames: 20,
          hitsRemaining: kind === 'steam_blast' || kind === 'cryo_beam' ? 3 : 1,
        },
      ];
      const obs = createPerceptionBuffer(0).observe(sim.state, 0);
      expect(obs.incomingProjectile, `${kind} should be detected`).not.toBeNull();
      expect(obs.incomingProjectile?.kind).toBe(kind);
    }

    // 爆閃中速度歸零的 flashbang 在 1.2m 爆閃半徑內仍被偵測
    const simFlash = createCombatSimulation(createMatchConfig({ fighters: ['boxer', 'police'], seed: 202 }));
    const msFlash = simFlash.state as unknown as MatchState;
    msFlash.fighters[0].position = { x: 1.0, y: 0, z: 0 };
    msFlash.fighters[1].projectiles = [
      {
        id: 11,
        kind: 'flashbang',
        owner: 1,
        position: { x: 0, y: 0, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        radius: CORE_CONSTANTS.FLASHBANG_BLAST_RADIUS,
        remainingFrames: 0,
        hitsRemaining: 1,
      },
    ];
    const obsFlash = createPerceptionBuffer(0).observe(simFlash.state, 0);
    expect(obsFlash.incomingProjectile?.kind).toBe('flashbang');
    expect(obsFlash.incomingProjectile?.etaFrames).toBe(0);

    // 蒸氣幕（steam_cloud）遮蔽對手時維持最後鎖定位置記憶
    const simSteam = createCombatSimulation(createMatchConfig({ fighters: ['police', 'barista'], seed: 203 }));
    const msSteam = simSteam.state as unknown as MatchState;
    const buf = createPerceptionBuffer(0);
    msSteam.fighters[0].position = { x: -3, y: 0, z: 0 };
    msSteam.fighters[1].position = { x: 2, y: 0, z: 1 };
    const first = buf.observe(simSteam.state, 0);
    expect(first.oppInSmoke).toBe(false);
    expect(first.oppX).toBe(2);

    msSteam.fighters[1].zones = [
      {
        id: 7,
        kind: 'steam_cloud',
        owner: 1,
        position: { x: 2, y: 0, z: 1 },
        radius: 2.2,
        remainingFrames: 180,
        totalFrames: 210,
      },
    ];
    msSteam.fighters[1].position = { x: 3.5, y: 0, z: 2.2 }; // 仍在 steam_cloud 內移動
    const hidden = buf.observe(simSteam.state, 0);
    expect(hidden.oppInSmoke).toBe(true);
    expect(hidden.oppX).toBe(2);
    expect(hidden.oppZ).toBe(1);
  });

  it('進階 AI 面對敵方危險區、來襲新投射物與對手反制架式能正確應對', () => {
    // 離開敵方 cryo_field
    const cryoCounts = tally(() =>
      observation({
        selfId: 'boxer',
        inEnemyDangerZone: true,
        enemyDangerZoneKind: 'cryo_field',
        escapeZoneDirX: -1,
        escapeZoneDirZ: 0,
      }),
    );
    expect((cryoCounts.move_dir ?? 0) + (cryoCounts.evade_dash ?? 0)).toBe(120);

    // arc_coil 脈衝即將觸發 → 全數選擇閃避或格擋
    const coilCounts = tally(() =>
      observation({
        selfId: 'mechanic',
        inEnemyDangerZone: true,
        enemyDangerZoneKind: 'arc_coil',
        enemyArcCoilFramesToPulse: 6,
        escapeZoneDirX: -1,
        escapeZoneDirZ: 0,
      }),
    );
    expect((coilCounts.evade_dash ?? 0) + (coilCounts.hold_guard ?? 0)).toBe(120);

    // 對手在反制架式時（police:skill_3 / barista:skill_3），advanced 不主動揮近戰送反擊
    const counterCounts = tally(() =>
      observation({
        selfId: 'boxer',
        oppId: 'police',
        distance: 1.5,
        oppAction: 'skill_3',
        oppActionPhase: 'startup',
        oppMoveId: 'police:skill_3',
        oppMoveReach: 0,
        oppInCounterStance: true,
      }),
    );
    const meleeSwings = Object.entries(counterCounts)
      .filter(([k]) => k.startsWith('attack:') || k.startsWith('combo:'))
      .reduce((s, [, n]) => s + n, 0);
    expect(meleeSwings).toBe(0);
  });

  it('8 位新職業進階策略符合 §5 專屬特色與資源門檻', () => {
    // police：滿防線韌性面對格擋優先 skill_1 破防
    const policeCounts = tally(() =>
      observation({
        selfId: 'police',
        distance: 2.8,
        oppAction: 'guard',
        selfMechanicValue: 100,
        selfMechanicActive: true,
      }),
    );
    expect((policeCounts['attack:skill_1'] ?? 0) / 120).toBeGreaterThanOrEqual(0.7);

    // mechanic：對手防禦優先 skill_1 削防，對空優先 skill_3
    const mechGuard = tally(() =>
      observation({
        selfId: 'mechanic',
        distance: 2.5,
        oppAction: 'guard',
        selfMechanicValue: 100,
        selfMechanicActive: true,
      }),
    );
    expect((mechGuard['attack:skill_1'] ?? 0) / 120).toBeGreaterThanOrEqual(0.7);
    const mechAntiAir = tally(() =>
      observation({
        selfId: 'mechanic',
        distance: 1.6,
        oppGrounded: false,
        oppAction: 'jump',
      }),
    );
    expect((mechAntiAir['attack:skill_3'] ?? 0) / 120).toBeGreaterThanOrEqual(0.55);

    // electrician：電容不足 25 時不浪費弱化 skill_2，電容充足時於中遠距積極放 skill_1／skill_2
    const elecLow = tally(() =>
      observation({
        selfId: 'electrician',
        distance: 4.5,
        selfMechanicValue: 10,
        available: { skill_1: false },
      }),
    );
    expect(elecLow['attack:skill_2'] ?? 0).toBe(0);
    const elecFull = tally(() =>
      observation({
        selfId: 'electrician',
        distance: 4.2,
        selfMechanicValue: 60,
        selfZoneNearOpp: false,
      }),
    );
    expect(((elecFull['attack:skill_1'] ?? 0) + (elecFull['attack:skill_2'] ?? 0)) / 120).toBeGreaterThanOrEqual(0.75);

    // courier：對手防禦優先 skill_2 破防；強化滿值優先 skill_1
    const courierGuard = tally(() =>
      observation({
        selfId: 'courier',
        distance: 2.0,
        oppAction: 'guard',
      }),
    );
    expect((courierGuard['attack:skill_2'] ?? 0) / 120).toBeGreaterThanOrEqual(0.65);

    // boxer：節奏 ≥ 30 且未加速時空檔開 skill_3 巔峰步法
    const boxerBuff = tally(() =>
      observation({
        selfId: 'boxer',
        distance: 2.4,
        selfMechanicValue: 40,
        selfHasAdrenaline: false,
      }),
    );
    expect((boxerBuff['attack:skill_3'] ?? 0) / 120).toBeGreaterThanOrEqual(0.6);

    // barista：蒸氣壓不足 35 時不浪費弱化 skill_1
    const baristaLow = tally(() =>
      observation({
        selfId: 'barista',
        distance: 3.0,
        selfMechanicValue: 20,
      }),
    );
    expect(baristaLow['attack:skill_1'] ?? 0).toBe(0);

    // lumberjack：對手防禦近距優先 skill_1 鏈鋸破防；滿慣性中遠距優先強化 skill_2 震波
    const lumberGuard = tally(() =>
      observation({
        selfId: 'lumberjack',
        distance: 1.8,
        oppAction: 'guard',
      }),
    );
    expect((lumberGuard['attack:skill_1'] ?? 0) / 120).toBeGreaterThanOrEqual(0.65);
    const lumberShock = tally(() =>
      observation({
        selfId: 'lumberjack',
        distance: 5.0,
        selfMechanicValue: 100,
        selfMechanicActive: true,
      }),
    );
    expect((lumberShock['attack:skill_2'] ?? 0) / 120).toBeGreaterThanOrEqual(0.55);

    // scientist：先鋪 skill_1 低溫場，場上已有低溫場後轉打 skill_2 急凍噴流，低液氮不放弱化噴流
    const sciLow = tally(() =>
      observation({
        selfId: 'scientist',
        distance: 4.0,
        selfMechanicValue: 10,
        available: { skill_1: false, skill_3: false },
      }),
    );
    expect(sciLow['attack:skill_2'] ?? 0).toBe(0);
    const sciFollow = tally(() =>
      observation({
        selfId: 'scientist',
        distance: 4.2,
        selfMechanicValue: 60,
        selfZoneNearOpp: true,
      }),
    );
    expect((sciFollow['attack:skill_2'] ?? 0) / 120).toBeGreaterThanOrEqual(0.55);
  });
});
