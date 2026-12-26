import { describe, expect, it } from 'vitest';
import { createCombatSimulation, createMatchConfig } from '../../src/core/index';
import { createPveController } from '../../src/ai/index';
import { FIXED_TIMESTEP_SECONDS, type FighterId } from '../../src/types/combat';
import { neutralInput } from '../../src/types/input';
import type { StageSceneInstance } from '../../src/types/stage';
import type { CharacterRigInstanceExt } from '../../src/assets/characters';
import type { BattleFrame, BattleView, GameRenderer } from '../../src/game/contracts';
import { planInputs } from '../../src/game/input';
import { aiSeedFor, isAbortError, loadBattleSession, variantsFor, type BattleSessionDeps } from '../../src/game/session';

interface Ledger {
  log: string[];
  frames: BattleFrame[];
  resets: number;
  inputDisposes: number;
}

function makeDeps(ledger: Ledger, overrides: Partial<BattleSessionDeps> = {}): BattleSessionDeps {
  const fakeRig = (id: FighterId, variant: string): CharacterRigInstanceExt =>
    ({
      fighterId: id,
      variant,
      dispose: () => ledger.log.push(`rig:${id}:${variant}`),
    }) as unknown as CharacterRigInstanceExt;
  const fakeStage = (id: string): StageSceneInstance =>
    ({ stageId: id, dispose: () => ledger.log.push(`stage:${id}`) }) as unknown as StageSceneInstance;
  return {
    loadCharacterRig: async (id, options) => fakeRig(id, options.variant),
    createStageScene: async (id) => fakeStage(id),
    createBattleView: (): BattleView =>
      ({
        inputYaw: Math.PI,
        update: (frame: BattleFrame) => ledger.frames.push(frame),
        render: () => undefined,
        resetRound: () => {
          ledger.resets += 1;
        },
        dispose: () => ledger.log.push('view'),
      }) as unknown as BattleView,
    createCombatSimulation,
    createPveController,
    createSlotInput: () => ({
      poll: (tick) => neutralInput(tick, 'keyboard'),
      dispose: () => {
        ledger.inputDisposes += 1;
      },
    }),
    ...overrides,
  };
}

const renderer = { renderer: {} } as unknown as GameRenderer;
const newLedger = (): Ledger => ({ log: [], frames: [], resets: 0, inputDisposes: 0 });

describe('BattleSession 生命週期與 60 Hz 同步', () => {
  it('鏡像戰 P2 使用 alternate；AI 兩欄種子不同', () => {
    expect(variantsFor(['chef', 'chef'])).toEqual(['primary', 'alternate']);
    expect(variantsFor(['chef', 'worker'])).toEqual(['primary', 'primary']);
    expect(aiSeedFor(1, 0)).not.toBe(aiSeedFor(1, 1));
  });

  it('逐幀推進 tick、回報進度，dispose 依 view → rigs → stage → inputs 順序且只一次', async () => {
    const ledger = newLedger();
    const progress: number[] = [];
    const config = createMatchConfig({ mode: 'pvp', fighters: ['surgeon', 'surgeon'], stageId: 'operating_room', seed: 3 });
    const session = await loadBattleSession({
      config,
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pvp', 'p1_first'),
      deps: makeDeps(ledger),
      onProgress: (p) => progress.push(p),
    });
    expect(progress[0]).toBe(0);
    expect(progress.at(-1)).toBe(1);

    for (let i = 0; i < 120; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(120);
    expect(session.state.phase).toBe('fighting');
    expect(ledger.frames.at(-1)?.paused).toBe(false);
    expect(ledger.resets).toBeGreaterThanOrEqual(1);

    const before = session.state.tick;
    session.frame(0.05, true);
    expect(session.state.tick).toBe(before);
    expect(ledger.frames.at(-1)).toMatchObject({ paused: true, dt: 0, scaledDt: 0, events: [] });

    session.rematch(99);
    expect(session.state.tick).toBe(0);
    expect(session.config.seed).toBe(99);

    session.dispose();
    session.dispose();
    expect(ledger.log).toEqual(['view', 'rig:surgeon:primary', 'rig:surgeon:alternate', 'stage:operating_room']);
    expect(ledger.inputDisposes).toBe(2);
    expect(session.frame(1 / 60, false)).toEqual([]);
  });

  it('PvE 由 AI 產生 P2 輸入，只建立 1 個真人輸入', async () => {
    const ledger = newLedger();
    const session = await loadBattleSession({
      config: createMatchConfig({ mode: 'pve', aiDifficulty: 'advanced', fighters: ['chef', 'worker'], stageId: 'kitchen', seed: 5 }),
      quality: 'medium',
      gameRenderer: renderer,
      plans: planInputs('pve', 'p1_first'),
      deps: makeDeps(ledger),
    });
    for (let i = 0; i < 300; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(300);
    session.dispose();
    expect(ledger.inputDisposes).toBe(1);
  });

  it('任一素材載入失敗：已載入的資源全部釋放並拋出原錯誤', async () => {
    const ledger = newLedger();
    const deps = makeDeps(ledger, {
      loadCharacterRig: async (id, options) => {
        if (options.variant === 'alternate') throw new Error('rig 404');
        return { dispose: () => ledger.log.push(`rig:${id}`) } as unknown as CharacterRigInstanceExt;
      },
    });
    await expect(
      loadBattleSession({
        config: createMatchConfig({ fighters: ['worker', 'worker'], stageId: 'construction_site' }),
        quality: 'low',
        gameRenderer: renderer,
        plans: planInputs('pve', 'p1_first'),
        deps,
      }),
    ).rejects.toThrow('rig 404');
    expect(ledger.log.sort()).toEqual(['rig:worker', 'stage:construction_site']);
  });

  it('載入中被取消：釋放已載入資源並丟 AbortError', async () => {
    const ledger = newLedger();
    const controller = new AbortController();
    const deps = makeDeps(ledger, {
      createStageScene: async (id) => {
        controller.abort();
        return { dispose: () => ledger.log.push(`stage:${id}`) } as unknown as StageSceneInstance;
      },
    });
    const error = await loadBattleSession({
      config: createMatchConfig({ fighters: ['chef', 'surgeon'], stageId: 'kitchen' }),
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pve', 'p1_first'),
      deps,
      signal: controller.signal,
    }).catch((e: unknown) => e);
    expect(isAbortError(error)).toBe(true);
    expect(ledger.log.sort()).toEqual(['rig:chef:primary', 'rig:surgeon:primary', 'stage:kitchen']);
  });
});

describe('暫停期間鎖存的按鍵', () => {
  it('恢復與再戰時先 poll 一次丟棄，不會在第一個 tick 出招', async () => {
    const ledger = newLedger();
    let latched = false;
    const polls: { tick: number; pressed: boolean }[] = [];
    const deps = makeDeps(ledger, {
      createSlotInput: () => ({
        poll: (tick) => {
          const base = neutralInput(tick, 'keyboard');
          const pressed = latched;
          latched = false;
          polls.push({ tick, pressed });
          return pressed ? { ...base, buttons: { ...base.buttons, light: { held: false, pressed: true, released: false } } } : base;
        },
        dispose: () => undefined,
      }),
    });
    const session = await loadBattleSession({
      config: createMatchConfig({ mode: 'pvp', fighters: ['chef', 'worker'], stageId: 'kitchen', seed: 1 }),
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pvp', 'p1_first'),
      deps,
    });
    for (let i = 0; i < 100; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    session.frame(FIXED_TIMESTEP_SECONDS, true);
    latched = true; // 暫停選單中按了攻擊鍵
    session.frame(FIXED_TIMESTEP_SECONDS, true);
    const tickBefore = session.state.tick;
    polls.length = 0;
    session.frame(FIXED_TIMESTEP_SECONDS, false);
    const consumed = polls.find((p) => p.pressed);
    expect(consumed?.tick).toBe(tickBefore); // 由 flush（目前 tick）吃掉，而非 step（tick + 1）
    expect(polls.filter((p) => p.tick === tickBefore + 1).every((p) => !p.pressed)).toBe(true);

    latched = true;
    polls.length = 0;
    session.rematch(2);
    expect(polls.some((p) => p.pressed)).toBe(true);
    polls.length = 0;
    session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(polls.every((p) => !p.pressed)).toBe(true);
    session.dispose();
  });
});
