import { describe, expect, it } from 'vitest';
import { createCombatSimulation, createMatchConfig, createMultiMatchConfig } from '../../src/core/index';
import { createPveController } from '../../src/ai/index';
import { FIXED_TIMESTEP_SECONDS, type FighterId, type PlayerSlot, type SimulationInput } from '../../src/types/combat';
import { neutralInput, type PlayerInputState } from '../../src/types/input';
import type { StageSceneInstance } from '../../src/types/stage';
import type { CharacterRigInstanceExt } from '../../src/assets/characters';
import type { BattleFrame, BattleView, GameRenderer } from '../../src/game/contracts';
import { planInputs } from '../../src/game/input';
import {
  aiSeedFor,
  isAbortError,
  loadBattleSession,
  variantsFor,
  type BattleSessionDeps,
  type LanStepDriver,
  type RoomStepDriver,
} from '../../src/game/session';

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

interface FakeDriver extends LanStepDriver {
  /** 下一次 step() 的結果：'go' = 讀本機輸入並回傳雙方輸入。 */
  mode: 'go' | 'wait' | 'halt' | 'go_without_poll';
  stepCalls: number;
  polledTicks: number[];
  viewYaws: number[];
  afterStepTicks: number[];
  /** 最近一次交給模擬的輸入（測試檢查 session 沒有改寫）。 */
  lastInput: SimulationInput | null;
  /** step() 內要同步執行的動作（模擬 driver 偵測到 desync 而釋放 session）。 */
  onStep: (() => void) | null;
}

/** 測試用 Lockstep driver：對手輸入恆為中立、沒有網路延遲。 */
function fakeDriver(localSlot: PlayerSlot, playerViewYaws: readonly [number, number] = [0.25, -1.5]): FakeDriver {
  let frame = 0;
  const driver: FakeDriver = {
    localSlot,
    mode: 'go',
    stepCalls: 0,
    polledTicks: [],
    viewYaws: [],
    afterStepTicks: [],
    lastInput: null,
    onStep: null,
    step(pollLocal, viewYaw) {
      driver.stepCalls += 1;
      driver.viewYaws.push(viewYaw);
      driver.onStep?.();
      if (driver.mode === 'wait' || driver.mode === 'halt') return driver.mode;
      frame += 1;
      let local: PlayerInputState = neutralInput(frame, 'keyboard');
      if (driver.mode === 'go') {
        local = pollLocal(frame);
        driver.polledTicks.push(frame);
      }
      const remote = neutralInput(frame);
      const input: SimulationInput = {
        tick: frame,
        players: localSlot === 0 ? [local, remote] : [remote, local],
        viewYaw: playerViewYaws[0],
        playerViewYaws,
      };
      driver.lastInput = input;
      return input;
    },
    afterStep(state) {
      driver.afterStepTicks.push(state.tick);
    },
  };
  return driver;
}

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
      plans: planInputs('pvp', 'p1_first', { localSlot: 0 }),
      deps: makeDeps(ledger),
      onProgress: (p) => progress.push(p),
      lockstep: fakeDriver(0),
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

    session.rematch(99, fakeDriver(0));
    expect(session.state.tick).toBe(0);
    expect(session.config.seed).toBe(99);

    session.dispose();
    session.dispose();
    expect(ledger.log).toEqual(['view', 'rig:surgeon:primary', 'rig:surgeon:alternate', 'stage:operating_room']);
    // 區網對戰只建立（並釋放）本機欄位的輸入來源。
    expect(ledger.inputDisposes).toBe(1);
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
      config: createMatchConfig({ mode: 'pve', fighters: ['chef', 'worker'], stageId: 'kitchen', seed: 1 }),
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pve', 'p1_first'),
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

describe('區網 Lockstep driver 整合', () => {
  const lanConfig = (seed = 11) =>
    createMatchConfig({ mode: 'pvp', fighters: ['chef', 'police'], stageId: 'kitchen', seed });

  /** 記錄每個欄位建立了幾個輸入來源、各被 poll 幾次。 */
  function trackedDeps(ledger: Ledger) {
    const created: string[] = [];
    const polls: number[] = [];
    const deps = makeDeps(ledger, {
      createSlotInput: (plan) => {
        created.push(plan.controller);
        return {
          poll: (tick) => {
            polls.push(tick);
            return neutralInput(tick, 'keyboard');
          },
          dispose: () => {
            ledger.inputDisposes += 1;
          },
        };
      },
    });
    return { deps, created, polls };
  }

  it('只建立本機欄位的輸入來源（房主 P1／加入方 P2）；對手欄位永不建立、永不 poll', async () => {
    for (const localSlot of [0, 1] as const) {
      const ledger = newLedger();
      const { deps, created, polls } = trackedDeps(ledger);
      const driver = fakeDriver(localSlot);
      const session = await loadBattleSession({
        config: lanConfig(),
        quality: 'low',
        gameRenderer: renderer,
        plans: planInputs('pvp', 'p1_first', { touch: true, localSlot }),
        deps,
        lockstep: driver,
      });
      expect(created).toEqual(['human']);
      for (let i = 0; i < 30; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
      expect(session.state.tick).toBe(30);
      // 本機輸入只經由 driver 的 pollLocal 讀取，每步一次。
      expect(polls).toEqual(driver.polledTicks);
      expect(driver.polledTicks).toHaveLength(30);
      session.dispose();
      expect(ledger.inputDisposes).toBe(1);
    }
  });

  it('driver 不要求時（Lockstep 提交視窗已滿）不讀本機輸入，鎖存的輕點留到下一次可提交', async () => {
    const ledger = newLedger();
    const { deps, polls } = trackedDeps(ledger);
    const driver = fakeDriver(1);
    const session = await loadBattleSession({
      config: lanConfig(),
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pvp', 'p1_first', { localSlot: 1 }),
      deps,
      lockstep: driver,
    });
    driver.mode = 'go_without_poll';
    for (let i = 0; i < 5; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(5);
    expect(polls).toEqual([]);
    driver.mode = 'go';
    session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(polls).toHaveLength(1);
    session.dispose();
  });

  it('模擬只套用 driver 回傳的輸入（含各玩家 playerViewYaws），並把本機鏡頭 inputYaw 交給 driver', async () => {
    const ledger = newLedger();
    const captured: SimulationInput[] = [];
    const deps = makeDeps(ledger, {
      createCombatSimulation: (config) => {
        const sim = createCombatSimulation(config);
        return {
          get state() {
            return sim.state;
          },
          step(input) {
            captured.push(input);
            return sim.step(input);
          },
          reset: (next) => sim.reset(next),
        } as ReturnType<typeof createCombatSimulation>;
      },
    });
    const driver = fakeDriver(1, [0.5, -2]);
    const session = await loadBattleSession({
      config: lanConfig(),
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pvp', 'p1_first', { localSlot: 1 }),
      deps,
      lockstep: driver,
    });
    session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(captured).toHaveLength(1);
    expect(captured[0]).toBe(driver.lastInput); // 原物件直接交給 sim.step，未改寫
    expect(captured[0]?.playerViewYaws).toEqual([0.5, -2]);
    expect(captured[0]?.viewYaw).toBe(0.5);
    expect(driver.viewYaws).toEqual([Math.PI]); // BattleView.inputYaw（假 view 固定為 π）
    expect(driver.afterStepTicks).toEqual([1]);
    session.dispose();
  });

  it("'wait'：不推進、不讀本機輸入、清空累積時間（恢復後不追幀），畫面停在最新一步且呈現時間凍結", async () => {
    const ledger = newLedger();
    const { deps, polls } = trackedDeps(ledger);
    const driver = fakeDriver(0);
    const session = await loadBattleSession({
      config: lanConfig(),
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pvp', 'p1_first', { localSlot: 0 }),
      deps,
      lockstep: driver,
    });
    for (let i = 0; i < 10; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(10);
    const pollsBefore = polls.length;

    driver.mode = 'wait';
    // 一幀累積 3 步的時間：第一步就等待 → 其餘放棄，不重複呼叫 driver。
    const callsBefore = driver.stepCalls;
    expect(session.frame(FIXED_TIMESTEP_SECONDS * 3, false)).toEqual([]);
    expect(driver.stepCalls).toBe(callsBefore + 1);
    expect(session.state.tick).toBe(10);
    expect(polls.length).toBe(pollsBefore);
    const stalled = ledger.frames.at(-1);
    expect(stalled).toMatchObject({ paused: false, alpha: 0, scaledDt: 0 });
    expect(stalled?.dt).toBeCloseTo(FIXED_TIMESTEP_SECONDS * 3);
    // 插值起點已對齊目前狀態：等待期間畫面不回退到上一步。
    expect(stalled?.prevPoses[0].x).toBe(session.state.fighters[0].position.x);
    expect(stalled?.prevPoses[1].x).toBe(session.state.fighters[1].position.x);

    for (let i = 0; i < 20; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(10);

    // 對手輸入到齊：每幀照常只走 1 步，等待期間的時間沒有被累積成暴衝。
    driver.mode = 'go';
    session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(11);
    expect(ledger.frames.at(-1)?.scaledDt).toBeGreaterThan(0);
    session.dispose();
  });

  it("同一渲染幀先走幾步再遇到 'wait'：已走的步保留、事件照常回報", async () => {
    const ledger = newLedger();
    const { deps } = trackedDeps(ledger);
    const driver = fakeDriver(0);
    const session = await loadBattleSession({
      config: lanConfig(),
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pvp', 'p1_first', { localSlot: 0 }),
      deps,
      lockstep: driver,
    });
    let calls = 0;
    driver.onStep = () => {
      calls += 1;
      driver.mode = calls >= 3 ? 'wait' : 'go';
    };
    const events = session.frame(FIXED_TIMESTEP_SECONDS * 4, false);
    expect(session.state.tick).toBe(2);
    expect(events.some((event) => event.type === 'round_start')).toBe(true);
    expect(ledger.frames.at(-1)?.scaledDt).toBeGreaterThan(0);
    session.dispose();
  });

  it("'halt' 或 driver 在 step／afterStep 中同步釋放 session（desync、斷線）：立即停止，不再碰 view", async () => {
    for (const where of ['halt', 'dispose_in_step', 'dispose_in_after_step'] as const) {
      const ledger = newLedger();
      const { deps } = trackedDeps(ledger);
      const driver = fakeDriver(0);
      const session = await loadBattleSession({
        config: lanConfig(),
        quality: 'low',
        gameRenderer: renderer,
        plans: planInputs('pvp', 'p1_first', { localSlot: 0 }),
        deps,
        lockstep: driver,
      });
      session.frame(FIXED_TIMESTEP_SECONDS, false);
      const framesBefore = ledger.frames.length;
      const tickBefore = session.state.tick;
      if (where === 'halt') {
        driver.mode = 'halt';
        expect(session.frame(FIXED_TIMESTEP_SECONDS * 2, false)).toEqual([]);
        expect(session.state.tick).toBe(tickBefore);
        expect(ledger.frames.length).toBe(framesBefore + 1);
        session.dispose();
        continue;
      }
      if (where === 'dispose_in_step') {
        driver.onStep = () => {
          driver.mode = 'halt';
          session.dispose();
        };
      } else {
        driver.afterStep = () => session.dispose();
      }
      expect(session.frame(FIXED_TIMESTEP_SECONDS * 2, false)).toEqual([]);
      expect(ledger.log).toContain('view');
      expect(ledger.frames.length).toBe(framesBefore); // 釋放後沒有再 update view
      expect(session.frame(FIXED_TIMESTEP_SECONDS, false)).toEqual([]);
    }
  });

  it('再戰：rematch(seed, driver) 重置模擬並換上新對局的 driver；舊 driver 不再被呼叫', async () => {
    const ledger = newLedger();
    const { deps } = trackedDeps(ledger);
    const first = fakeDriver(1);
    const session = await loadBattleSession({
      config: lanConfig(1),
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pvp', 'p1_first', { localSlot: 1 }),
      deps,
      lockstep: first,
    });
    for (let i = 0; i < 40; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(40);

    const second = fakeDriver(1);
    second.mode = 'wait'; // 新對局尚未雙方 match_ready
    session.rematch(4242, second);
    expect(session.state.tick).toBe(0);
    expect(session.config.seed).toBe(4242);
    const firstCalls = first.stepCalls;
    for (let i = 0; i < 5; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(0);
    expect(first.stepCalls).toBe(firstCalls);
    expect(second.stepCalls).toBe(5);

    second.mode = 'go';
    for (let i = 0; i < 3; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(3);
    expect(second.afterStepTicks).toEqual([1, 2, 3]);

    // 區網再戰一定要帶新 driver（舊 driver 的幀號對不上重置後的模擬）。
    expect(() => session.rematch(1)).toThrow();
    session.dispose();
  });

  it('區網設定缺 driver 或本機欄位沒有輸入來源：載入失敗並釋放已載入資源', async () => {
    const ledger = newLedger();
    await expect(
      loadBattleSession({
        config: lanConfig(),
        quality: 'low',
        gameRenderer: renderer,
        plans: planInputs('pvp', 'p1_first', { localSlot: 1 }),
        deps: makeDeps(ledger),
      }),
    ).rejects.toThrow('Lockstep');
    expect(ledger.log.sort()).toEqual(['rig:chef:primary', 'rig:police:primary', 'stage:kitchen']);

    const mismatch = newLedger();
    await expect(
      loadBattleSession({
        config: lanConfig(),
        quality: 'low',
        gameRenderer: renderer,
        plans: planInputs('pvp', 'p1_first', { localSlot: 1 }),
        deps: makeDeps(mismatch),
        lockstep: fakeDriver(0),
      }),
    ).rejects.toThrow('本機欄位');
    expect(mismatch.log.sort()).toEqual(['rig:chef:primary', 'rig:police:primary', 'stage:kitchen']);
    expect(mismatch.inputDisposes).toBe(1);
  });

  it('PvE 不受影響：沒有 driver 時仍由本機輸入與 AI 推進，rematch(seed) 不需 driver', async () => {
    const ledger = newLedger();
    const session = await loadBattleSession({
      config: createMatchConfig({ mode: 'pve', aiDifficulty: 'basic', fighters: ['chef', 'worker'], stageId: 'kitchen', seed: 5 }),
      quality: 'low',
      gameRenderer: renderer,
      plans: planInputs('pve', 'p1_first', { touch: true }),
      deps: makeDeps(ledger),
    });
    for (let i = 0; i < 20; i += 1) session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(20);
    session.rematch(6);
    expect(session.state.tick).toBe(0);
    session.dispose();
  });
});

describe('多人 BattleSession', () => {
  it('以欄位順序載入並釋放所有 8 具 rig，觀戰逐幀取樣且零模擬步進', async () => {
    const ledger = newLedger();
    const progress: number[] = [];
    const config = createMultiMatchConfig({
      fighters: ['chef', 'chef', 'police', 'chef', 'boxer', 'boxer', 'chef', 'worker'],
    });
    const source = createCombatSimulation(config);
    const state = { ...source.state, tick: 42 };
    const room: RoomStepDriver = {
      kind: 'replica',
      localSlot: null,
      sendInput() { throw new Error('spectator input'); },
      sample: () => ({ state, events: [] }),
    };
    const deps = makeDeps(ledger);
    const session = await loadBattleSession({
      config, room, quality: 'low', gameRenderer: renderer,
      plans: planInputs('pvp', 'p1_first'),
      onProgress: (fraction) => progress.push(fraction),
      deps: {
        ...deps,
        createRoomSimulation: () => ({
          state: source.state,
          step() { throw new Error('replica simulated'); },
          reset() { throw new Error('replica reset'); },
        }),
        createSlotInput() { throw new Error('spectator created combat controls'); },
        createBattleView(options) {
          expect(options.localSlot).toBeNull();
          expect(options.rigs.map((rig) => rig.fighterId)).toEqual(config.fighters);
          return deps.createBattleView(options);
        },
      },
    });
    expect(progress).toHaveLength(10);
    expect(progress.at(-1)).toBe(1);
    session.frame(FIXED_TIMESTEP_SECONDS, false);
    expect(session.state.tick).toBe(42);
    expect(ledger.frames.at(-1)?.prevPoses).toHaveLength(8);
    expect(ledger.frames.at(-1)?.alpha).toBe(1);
    session.dispose();
    session.dispose();
    expect(ledger.log).toEqual([
      'view', 'rig:chef:primary', 'rig:chef:alternate', 'rig:police:primary', 'rig:chef:primary',
      'rig:boxer:primary', 'rig:boxer:alternate', 'rig:chef:alternate', 'rig:worker:primary', 'stage:kitchen',
    ]);
  });
});
