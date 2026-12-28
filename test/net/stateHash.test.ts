import { describe, expect, it } from 'vitest';

import type { FighterId, MatchState, MultiMatchState } from '../../src/types/combat';
import { neutralInput } from '../../src/types/input';
import {
  createCombatSimulation,
  createMatchConfig,
  createMultiMatchConfig,
} from '../../src/core';
import {
  HASHED_FIGHTER_STATE_KEYS,
  HASHED_MATCH_STATE_KEYS,
  HASH_FLOAT_SCALE,
  hashMatchState,
} from '../../src/net';

function makeRichState(): MatchState {
  const sim = createCombatSimulation(
    createMatchConfig({ mode: 'pvp', fighters: ['chef', 'scientist'], stageId: 'kitchen', seed: 99 }),
  );
  // 推一幀取得真實結構後深複製，再塞入完整陣列元素測試每個欄位
  sim.step({ tick: 1, players: [neutralInput(1), neutralInput(1)], viewYaw: Math.PI });
  const cloned = structuredClone(sim.state) as MatchState;
  cloned.results.push({
    round: 1,
    winner: 0,
    reason: 'ko',
    remainingHp: [650, 0],
    placements: [1, 2],
    winnerTeam: null,
  });
  cloned.fighters[0].action.moveId = 'chef:skill_1';
  cloned.fighters[0].statusEffects.push({
    kind: 'burn_slow',
    remainingFrames: 120,
    totalFrames: 180,
    magnitude: 0.25,
    source: 1,
  });
  cloned.fighters[0].zones.push({
    id: 1,
    kind: 'hot_oil',
    owner: 0,
    position: { x: 1.5, y: 0, z: -2.25 },
    radius: 1.75,
    remainingFrames: 200,
    totalFrames: 300,
  });
  cloned.fighters[1].projectiles.push({
    id: 2,
    kind: 'cryo_flask',
    owner: 1,
    position: { x: -1, y: 1.25, z: 0.5 },
    velocity: { x: 4, y: 2.5, z: -1 },
    radius: 0.375,
    remainingFrames: 45,
    hitsRemaining: 1,
  });
  return cloned;
}

describe('stateHash（2–8 人 MatchState 決定性 32-bit FNV-1a 雜湊）', () => {
  it('HASHED_*_KEYS 與真實 CombatSimulation（2P 與 8P）產出之 Object.keys 集合完全相等', () => {
    const sim2 = createCombatSimulation(
      createMatchConfig({ mode: 'pvp', fighters: ['chef', 'firefighter'], seed: 1 }),
    );
    expect([...HASHED_MATCH_STATE_KEYS].sort()).toEqual(Object.keys(sim2.state).sort());
    expect([...HASHED_FIGHTER_STATE_KEYS].sort()).toEqual(Object.keys(sim2.state.fighters[0]).sort());
    expect([...HASHED_FIGHTER_STATE_KEYS].sort()).toEqual(Object.keys(sim2.state.fighters[1]).sort());

    const roster8: FighterId[] = [
      'chef',
      'firefighter',
      'surgeon',
      'worker',
      'police',
      'mechanic',
      'electrician',
      'courier',
    ];
    const sim8 = createCombatSimulation(
      createMultiMatchConfig({
        fighters: roster8,
        format: 'team_4v4',
        teams: [0, 0, 0, 0, 1, 1, 1, 1],
        seed: 42,
      }),
    );
    expect([...HASHED_MATCH_STATE_KEYS].sort()).toEqual(Object.keys(sim8.state).sort());
    for (let i = 0; i < 8; i++) {
      expect([...HASHED_FIGHTER_STATE_KEYS].sort()).toEqual(Object.keys(sim8.state.fighters[i]!).sort());
    }
  });

  it('相同狀態回傳相同 uint32 雜湊、不修改輸入、兩個相同模擬（2P 與 8P）逐幀雜湊相等', () => {
    const cfg = createMatchConfig({ mode: 'pvp', fighters: ['boxer', 'barista'], seed: 555 });
    const simA = createCombatSimulation(cfg);
    const simB = createCombatSimulation(cfg);

    for (let t = 1; t <= 120; t++) {
      const inp = { tick: t, players: [neutralInput(t), neutralInput(t)] as const, viewYaw: Math.PI };
      simA.step(inp);
      simB.step(inp);
      const before = JSON.stringify(simA.state);
      const hA = hashMatchState(simA.state);
      const hB = hashMatchState(simB.state);
      expect(JSON.stringify(simA.state)).toBe(before);
      expect(Number.isInteger(hA)).toBe(true);
      expect(hA).toBeGreaterThanOrEqual(0);
      expect(hA).toBeLessThanOrEqual(0xffffffff);
      expect(hA).toBe(hB);
    }

    const cfg8 = createMultiMatchConfig({
      fighters: ['chef', 'firefighter', 'surgeon', 'worker', 'police', 'mechanic', 'boxer', 'scientist'],
      format: 'ffa',
      seed: 777,
    });
    const mA = createCombatSimulation(cfg8);
    const mB = createCombatSimulation(cfg8);
    for (let t = 1; t <= 60; t++) {
      const players = Array.from({ length: 8 }, () => neutralInput(t)) as [
        ReturnType<typeof neutralInput>,
        ReturnType<typeof neutralInput>,
        ...ReturnType<typeof neutralInput>[],
      ];
      mA.step({ tick: t, players, viewYaw: Math.PI });
      mB.step({ tick: t, players, viewYaw: Math.PI });
      expect(hashMatchState(mA.state)).toBe(hashMatchState(mB.state));
    }
  });

  it('小於 1/8192 的浮點雜訊不改變雜湊，+1/4096（1 量子）必然改變雜湊', () => {
    const base = makeRichState();
    base.fighters[0].position.x = 1.25; // 精確為 k / 4096
    const hBase = hashMatchState(base);

    const noisy = structuredClone(base);
    noisy.fighters[0].position.x = 1.25 + 1 / 16384; // < 1/8192
    expect(hashMatchState(noisy)).toBe(hBase);

    const shifted = structuredClone(base);
    shifted.fighters[0].position.x = 1.25 + 1 / HASH_FLOAT_SCALE;
    expect(hashMatchState(shifted)).not.toBe(hBase);
  });

  it('表格驅動逐欄擾動：MatchState 與 FighterState 全部欄位（含 2–8 人新增欄位）任一變動皆改變雜湊', () => {
    const q = 1 / HASH_FLOAT_SCALE;
    const base = makeRichState();
    const baseHash = hashMatchState(base);

    const mutations: readonly [string, (s: MatchState) => void][] = [
      // config
      ['config.mode', (s) => (s.config.mode = 'pve')],
      ['config.aiDifficulty', (s) => (s.config.aiDifficulty = 'advanced')],
      ['config.controllers[1]', (s) => (s.config.controllers = ['human', 'ai'])],
      ['config.fighters[0]', (s) => (s.config.fighters = ['worker', 'scientist'])],
      ['config.stageId', (s) => (s.config.stageId = 'warehouse')],
      ['config.rules.roundsToWin', (s) => (s.config.rules.roundsToWin = 3)],
      ['config.rules.roundTimeSeconds', (s) => (s.config.rules.roundTimeSeconds = 99)],
      ['config.seed', (s) => (s.config.seed += 1)],
      ['config.format', (s) => (s.config.format = 'team_2v2')],
      ['config.teams', (s) => (s.config.teams = [0, 1])],
      // match top-level
      ['tick', (s) => (s.tick += 1)],
      ['phase', (s) => (s.phase = 'fighting')],
      ['phaseFrame', (s) => (s.phaseFrame += 1)],
      ['round', (s) => (s.round += 1)],
      ['roundTimerFrames', (s) => (s.roundTimerFrames -= 1)],
      ['roundWins[0]', (s) => (s.roundWins[0] += 1)],
      ['roundWins[1]', (s) => (s.roundWins[1] += 1)],
      ['results[0].round', (s) => (s.results[0]!.round += 1)],
      ['results[0].winner', (s) => (s.results[0]!.winner = 1)],
      ['results[0].reason', (s) => (s.results[0]!.reason = 'timeout')],
      ['results[0].remainingHp[0]', (s) => (s.results[0]!.remainingHp = [649, 0])],
      ['results[0].placements', (s) => (s.results[0]!.placements = [2, 1])],
      ['results[0].winnerTeam', (s) => (s.results[0]!.winnerTeam = 0)],
      ['winner', (s) => (s.winner = 0)],
      ['timeScale', (s) => (s.timeScale = 0.25)],
      ['placements', (s) => (s.placements = [1, 2])],
      ['teamRoundWins', (s) => (s.teamRoundWins = [1, 0])],
      ['winnerTeam', (s) => (s.winnerTeam = 1)],
      // fighter[0] 全部欄位
      ['f0.slot', (s) => (s.fighters[0].slot = 1)],
      ['f0.fighterId', (s) => (s.fighters[0].fighterId = 'boxer')],
      ['f0.position.x', (s) => (s.fighters[0].position.x += q)],
      ['f0.position.y', (s) => (s.fighters[0].position.y += q)],
      ['f0.position.z', (s) => (s.fighters[0].position.z += q)],
      ['f0.velocity.x', (s) => (s.fighters[0].velocity.x += q)],
      ['f0.velocity.y', (s) => (s.fighters[0].velocity.y += q)],
      ['f0.velocity.z', (s) => (s.fighters[0].velocity.z += q)],
      ['f0.facingYaw', (s) => (s.fighters[0].facingYaw += q)],
      ['f0.grounded', (s) => (s.fighters[0].grounded = !s.fighters[0].grounded)],
      ['f0.hp', (s) => (s.fighters[0].hp -= 1)],
      ['f0.maxHp', (s) => (s.fighters[0].maxHp += 1)],
      ['f0.meter', (s) => (s.fighters[0].meter += 1)],
      ['f0.maxMeter', (s) => (s.fighters[0].maxMeter += 1)],
      ['f0.guard', (s) => (s.fighters[0].guard -= 1)],
      ['f0.maxGuard', (s) => (s.fighters[0].maxGuard += 1)],
      ['f0.action.state', (s) => (s.fighters[0].action.state = 'move')],
      ['f0.action.moveId', (s) => (s.fighters[0].action.moveId = null)],
      ['f0.action.instanceId', (s) => (s.fighters[0].action.instanceId += 1)],
      ['f0.action.frame', (s) => (s.fighters[0].action.frame += 1)],
      ['f0.action.totalFrames', (s) => (s.fighters[0].action.totalFrames += 1)],
      ['f0.action.normalized', (s) => (s.fighters[0].action.normalized += q)],
      ['f0.action.phase', (s) => (s.fighters[0].action.phase = 'active')],
      ['f0.action.loop', (s) => (s.fighters[0].action.loop = !s.fighters[0].action.loop)],
      ['f0.hitstop.remainingFrames', (s) => (s.fighters[0].hitstop.remainingFrames += 1)],
      ['f0.hitstop.totalFrames', (s) => (s.fighters[0].hitstop.totalFrames += 1)],
      ['f0.hitstop.isDefender', (s) => (s.fighters[0].hitstop.isDefender = true)],
      ['f0.stunFrames', (s) => (s.fighters[0].stunFrames += 1)],
      ['f0.invulnerableFrames', (s) => (s.fighters[0].invulnerableFrames += 1)],
      ['f0.statusEffects[0].kind', (s) => (s.fighters[0].statusEffects[0]!.kind = 'chill_slow')],
      ['f0.statusEffects[0].remainingFrames', (s) => (s.fighters[0].statusEffects[0]!.remainingFrames -= 1)],
      ['f0.statusEffects[0].totalFrames', (s) => (s.fighters[0].statusEffects[0]!.totalFrames += 1)],
      ['f0.statusEffects[0].magnitude', (s) => (s.fighters[0].statusEffects[0]!.magnitude += q)],
      ['f0.statusEffects[0].source', (s) => (s.fighters[0].statusEffects[0]!.source = 0)],
      ['f0.mechanic.kind', (s) => (s.fighters[0].mechanic.kind = 'water_pressure')],
      ['f0.mechanic.value', (s) => (s.fighters[0].mechanic.value += 1)],
      ['f0.mechanic.max', (s) => (s.fighters[0].mechanic.max += 1)],
      ['f0.mechanic.active', (s) => (s.fighters[0].mechanic.active = !s.fighters[0].mechanic.active)],
      ['f0.mechanic.cooldownFrames', (s) => (s.fighters[0].mechanic.cooldownFrames += 1)],
      ['f0.zones[0].id', (s) => (s.fighters[0].zones[0]!.id += 1)],
      ['f0.zones[0].kind', (s) => (s.fighters[0].zones[0]!.kind = 'cryo_field')],
      ['f0.zones[0].owner', (s) => (s.fighters[0].zones[0]!.owner = 1)],
      ['f0.zones[0].position.x', (s) => (s.fighters[0].zones[0]!.position.x += q)],
      ['f0.zones[0].position.y', (s) => (s.fighters[0].zones[0]!.position.y += q)],
      ['f0.zones[0].position.z', (s) => (s.fighters[0].zones[0]!.position.z += q)],
      ['f0.zones[0].radius', (s) => (s.fighters[0].zones[0]!.radius += q)],
      ['f0.zones[0].remainingFrames', (s) => (s.fighters[0].zones[0]!.remainingFrames -= 1)],
      ['f0.zones[0].totalFrames', (s) => (s.fighters[0].zones[0]!.totalFrames += 1)],
      // f0 2–8 人擴充欄位
      ['f0.targetSlot', (s) => (s.fighters[0].targetSlot = null)],
      ['f0.teamId', (s) => (s.fighters[0].teamId = 0)],
      ['f0.eliminated', (s) => (s.fighters[0].eliminated = true)],
      [
        'f0.elimination',
        (s) =>
          (s.fighters[0].elimination = { tick: 10, reason: 'ko', placement: 2, by: 1 }),
      ],
      // fighter[1] 含 projectiles 與 combo
      ['f1.hp', (s) => (s.fighters[1].hp -= 1)],
      ['f1.projectiles[0].id', (s) => (s.fighters[1].projectiles[0]!.id += 1)],
      ['f1.projectiles[0].kind', (s) => (s.fighters[1].projectiles[0]!.kind = 'cryo_beam')],
      ['f1.projectiles[0].owner', (s) => (s.fighters[1].projectiles[0]!.owner = 0)],
      ['f1.projectiles[0].position.x', (s) => (s.fighters[1].projectiles[0]!.position.x += q)],
      ['f1.projectiles[0].position.y', (s) => (s.fighters[1].projectiles[0]!.position.y += q)],
      ['f1.projectiles[0].position.z', (s) => (s.fighters[1].projectiles[0]!.position.z += q)],
      ['f1.projectiles[0].velocity.x', (s) => (s.fighters[1].projectiles[0]!.velocity.x += q)],
      ['f1.projectiles[0].velocity.y', (s) => (s.fighters[1].projectiles[0]!.velocity.y += q)],
      ['f1.projectiles[0].velocity.z', (s) => (s.fighters[1].projectiles[0]!.velocity.z += q)],
      ['f1.projectiles[0].radius', (s) => (s.fighters[1].projectiles[0]!.radius += q)],
      ['f1.projectiles[0].remainingFrames', (s) => (s.fighters[1].projectiles[0]!.remainingFrames -= 1)],
      ['f1.projectiles[0].hitsRemaining', (s) => (s.fighters[1].projectiles[0]!.hitsRemaining += 1)],
      ['f1.combo.hits', (s) => (s.fighters[1].combo.hits += 1)],
      ['f1.combo.damage', (s) => (s.fighters[1].combo.damage += 1)],
    ];

    for (const [label, mutate] of mutations) {
      const copy = structuredClone(base);
      mutate(copy);
      expect(hashMatchState(copy), `mutating ${label} should change hash`).not.toBe(baseHash);
    }

    // 確認 8 人狀態第 7 號角色任一欄位變動亦會改變雜湊
    const sim8 = createCombatSimulation(
      createMultiMatchConfig({
        fighters: ['chef', 'firefighter', 'surgeon', 'worker', 'police', 'mechanic', 'boxer', 'scientist'],
        format: 'team_4v4',
        teams: [0, 0, 0, 0, 1, 1, 1, 1],
        seed: 7,
      }),
    );
    const s8 = structuredClone(sim8.state) as MultiMatchState;
    const h8 = hashMatchState(s8);
    s8.fighters[7]!.hp -= 1;
    expect(hashMatchState(s8)).not.toBe(h8);
  });

  it('NaN 與 ±Infinity 使用固定哨兵且彼此不碰撞', () => {
    const sNan = makeRichState();
    sNan.fighters[0].position.x = Number.NaN;
    const sPosInf = makeRichState();
    sPosInf.fighters[0].position.x = Number.POSITIVE_INFINITY;
    const sNegInf = makeRichState();
    sNegInf.fighters[0].position.x = Number.NEGATIVE_INFINITY;

    const hashes = [hashMatchState(sNan), hashMatchState(sPosInf), hashMatchState(sNegInf)];
    expect(new Set(hashes).size).toBe(3);
    expect(hashMatchState(sNan)).toBe(hashes[0]);
  });
});
