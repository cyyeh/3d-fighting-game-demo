/**
 * BattleSession：一場對戰（同角色＋同場地）期間的所有資源與 60 Hz 推進。
 *
 * 擁有：stage、rigs×2、BattleView、simulation、AI、輸入。
 * - 區網對戰：options.lockstep（src/game/lan.ts 的 LanStepDriver）接管每個固定步的雙方輸入；本檔只建立本機欄位的
 *   輸入來源，對手欄位永不 poll，也不直接接觸 src/net。
 * - 再戰：rematch(seed) 只 reset，不重新載入（區網另帶入新對局的 driver）。
 * - 換角／換場地／回標題：dispose()，順序 view → rigs → stage → inputs（BattleView 先清掉 scene 的
 *   environment / background / fog 再釋放場地，符合 src/stages 的釋放規則）。
 * 所有工廠以 deps 注入，test/game 以假物件驗證生命週期。
 */

import type { CharacterLoadOptions, QualityTier } from '../types/assets';
import type {
  AIDifficulty,
  CombatEvent,
  CombatSimulation,
  DeepReadonly,
  FighterId,
  MatchConfig,
  MatchState,
  PlayerSlot,
  PveController,
  SimulationInput,
} from '../types/combat';
import type { PlayerInputState } from '../types/input';
import type { CreateStageScene, StageSceneInstance } from '../types/stage';
import type { CharacterRigInstanceExt } from '../assets/characters';
import type { BattleView, CreateBattleView, FighterPose, GameRenderer } from './contracts';
import type { InputPlans, SlotInput, SlotInputPlan } from './input';
import { clampFrameSeconds, createFixedStepClock } from './loop';

/**
 * 區網固定輸入延遲 Lockstep 的推進介面（由 src/game/lan.ts 以 LockstepSession＋LanPeer 實作）。
 * 一場 match_start 對應一個 driver；再戰時 BattleSession.rematch(seed, driver) 換上新的。
 */
export interface LanStepDriver {
  /** 本機操控的欄位（房主 0、加入方 1）。 */
  readonly localSlot: PlayerSlot;
  /**
   * 每個固定步呼叫一次。driver 只在 Lockstep 可接受本機輸入時才呼叫 pollLocal（否則鎖存的輕點會被丟棄），
   * 連同 viewYaw 量化後送給對手，再回傳這一步的結果：
   * - SimulationInput：雙方輸入已收齊，直接交給 sim.step()。players／viewYaw／playerViewYaws 都是量化還原值，
   *   兩端逐位元相同，呼叫端不得改寫。
   * - 'wait'：對手輸入未到，或雙方尚未完成 match_ready：這一步不推進。
   * - 'halt'：對局已中止（desync、斷線、已釋放）：不得再推進。
   */
  step(pollLocal: (tick: number) => PlayerInputState, viewYaw: number): SimulationInput | 'wait' | 'halt';
  /** 每次 sim.step() 之後呼叫：到期時計算 MatchState 雜湊並送出比對。 */
  afterStep(state: DeepReadonly<MatchState>): void;
}

export interface BattleSessionDeps {
  loadCharacterRig(fighterId: FighterId, options: CharacterLoadOptions): Promise<CharacterRigInstanceExt>;
  createStageScene: CreateStageScene;
  createBattleView: CreateBattleView;
  createCombatSimulation(config: MatchConfig): CombatSimulation;
  createPveController(difficulty: AIDifficulty, seed: number): PveController;
  createSlotInput(plan: SlotInputPlan): SlotInput;
}

export interface BattleSessionOptions {
  config: MatchConfig;
  quality: QualityTier;
  gameRenderer: GameRenderer;
  plans: InputPlans;
  deps: BattleSessionDeps;
  signal?: AbortSignal;
  /** 0–1。 */
  onProgress?(progress: number): void;
  /** 區網對戰必填：plans 內有 'remote' 欄位時由它供給雙方輸入。 */
  lockstep?: LanStepDriver;
}

export interface BattleSession {
  readonly config: MatchConfig;
  readonly state: DeepReadonly<MatchState>;
  readonly view: BattleView;
  /** 推進一個渲染幀（固定 60 Hz step + BattleView.update），回傳本幀事件。 */
  frame(dtSeconds: number, paused: boolean): readonly CombatEvent[];
  render(): void;
  /** 同角色同場地再戰：reset 模擬、AI、時鐘與畫面暫態。區網對戰必須帶入新對局的 driver。 */
  rematch(seed: number, lockstep?: LanStepDriver): void;
  /** 可重複呼叫。 */
  dispose(): void;
}

const NO_EVENTS: readonly CombatEvent[] = [];

function abortError(): Error {
  const error = new Error('Battle loading aborted');
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function writePoses(target: [FighterPose, FighterPose], state: DeepReadonly<MatchState>): void {
  for (const slot of [0, 1] as const) {
    const fighter = state.fighters[slot];
    const pose = target[slot];
    pose.x = fighter.position.x;
    pose.y = fighter.position.y;
    pose.z = fighter.position.z;
    pose.yaw = fighter.facingYaw;
  }
}

/** 鏡像戰 P2 使用 alternate 變體。 */
export function variantsFor(fighters: readonly [FighterId, FighterId]): readonly ['primary', 'primary' | 'alternate'] {
  return ['primary', fighters[0] === fighters[1] ? 'alternate' : 'primary'];
}

/** AI 各欄位使用不同種子，避免雙 AI 完全同步。 */
export function aiSeedFor(seed: number, slot: PlayerSlot): number {
  return (seed ^ (slot === 0 ? 0x2545f491 : 0x9e3779b9)) >>> 0;
}

export async function loadBattleSession(options: BattleSessionOptions): Promise<BattleSession> {
  const { config, deps, signal, quality } = options;
  if (signal?.aborted) throw abortError();

  const variants = variantsFor(config.fighters);
  let done = 0;
  const track = <T>(promise: Promise<T>): Promise<T> =>
    promise.then((value) => {
      done += 1;
      options.onProgress?.(done / 3);
      return value;
    });

  options.onProgress?.(0);
  const [stageResult, rig0Result, rig1Result] = await Promise.allSettled([
    track(deps.createStageScene(config.stageId, { renderer: options.gameRenderer.renderer, quality, signal })),
    track(deps.loadCharacterRig(config.fighters[0], { variant: variants[0], quality, signal })),
    track(deps.loadCharacterRig(config.fighters[1], { variant: variants[1], quality, signal })),
  ]);

  const loaded = {
    stage: stageResult.status === 'fulfilled' ? stageResult.value : null,
    rigs: [
      rig0Result.status === 'fulfilled' ? rig0Result.value : null,
      rig1Result.status === 'fulfilled' ? rig1Result.value : null,
    ] as const,
  };
  const releaseLoaded = (): void => {
    loaded.rigs[0]?.dispose();
    loaded.rigs[1]?.dispose();
    loaded.stage?.dispose();
  };

  if (signal?.aborted) {
    releaseLoaded();
    throw abortError();
  }
  const failure = [stageResult, rig0Result, rig1Result].find((result) => result.status === 'rejected');
  if (failure && failure.status === 'rejected') {
    releaseLoaded();
    throw failure.reason instanceof Error ? failure.reason : new Error(String(failure.reason));
  }

  const stage = loaded.stage as StageSceneInstance;
  const rigs = [loaded.rigs[0], loaded.rigs[1]] as [CharacterRigInstanceExt, CharacterRigInstanceExt];

  const inputs: (SlotInput | null)[] = [null, null];
  const ais: (PveController | null)[] = [null, null];
  let sim: CombatSimulation;
  let view: BattleView;
  let lockstep: LanStepDriver | null = options.lockstep ?? null;
  try {
    sim = deps.createCombatSimulation(config);
    for (const slot of [0, 1] as const) {
      const plan = options.plans[slot];
      if (config.controllers[slot] === 'ai') {
        ais[slot] = deps.createPveController(config.aiDifficulty ?? 'basic', aiSeedFor(config.seed, slot));
      } else if (plan.controller === 'remote') {
        // 區網對手：輸入只會來自 Lockstep，本機不建立任何來源。
        if (!lockstep) throw new Error(`玩家 ${slot + 1} 是區網對手，但沒有提供 Lockstep driver`);
      } else {
        inputs[slot] = deps.createSlotInput(plan);
      }
    }
    if (lockstep && !inputs[lockstep.localSlot]) {
      throw new Error(`區網對戰的本機欄位（玩家 ${lockstep.localSlot + 1}）沒有輸入來源`);
    }
    view = deps.createBattleView({
      gameRenderer: options.gameRenderer,
      stage,
      rigs,
      quality,
      initialState: sim.state,
    });
  } catch (error) {
    inputs[0]?.dispose();
    inputs[1]?.dispose();
    releaseLoaded();
    throw error;
  }

  let currentConfig = config;
  const clock = createFixedStepClock();
  const prevPoses: [FighterPose, FighterPose] = [
    { x: 0, y: 0, z: 0, yaw: 0 },
    { x: 0, y: 0, z: 0, yaw: 0 },
  ];
  writePoses(prevPoses, sim.state);
  let disposed = false;
  let wasPaused = false;

  /** 丟棄暫停期間鎖存的按鍵（暫停選單的 Enter／J／手把 A 等），避免恢復後第一個 tick 直接出招。 */
  const flushInputs = (): void => {
    const tick = sim.state.tick;
    inputs[0]?.poll(tick);
    inputs[1]?.poll(tick);
  };

  const inputFor = (slot: PlayerSlot, tick: number, viewYaw: number): PlayerInputState => {
    const ai = ais[slot];
    if (ai) return ai.decide(sim.state, slot, viewYaw);
    const input = inputs[slot];
    if (!input) throw new Error(`玩家 ${slot + 1} 沒有輸入來源`);
    return input.poll(tick);
  };

  /** 區網：只讀本機欄位的輸入來源（由 driver 在可提交時呼叫）。 */
  const pollLocal = (tick: number): PlayerInputState => {
    const input = lockstep ? inputs[lockstep.localSlot] : null;
    if (!input) throw new Error('區網對戰的本機欄位沒有輸入來源');
    return input.poll(tick);
  };

  return {
    get config() {
      return currentConfig;
    },
    get state() {
      return sim.state;
    },
    view,
    frame(dtSeconds, paused) {
      if (disposed) return NO_EVENTS;
      const dt = paused ? 0 : clampFrameSeconds(dtSeconds);
      if (!paused && wasPaused) flushInputs();
      wasPaused = paused;
      if (paused) {
        view.update({
          state: sim.state,
          prevPoses,
          alpha: clock.alpha,
          dt: 0,
          scaledDt: 0,
          events: NO_EVENTS,
          paused: true,
        });
        return NO_EVENTS;
      }
      const timeScale = sim.state.timeScale;
      const steps = clock.advance(dt * timeScale);
      const events: CombatEvent[] = [];
      let roundStarted = false;
      let executed = 0;
      let stalled = false;
      for (let i = 0; i < steps; i += 1) {
        writePoses(prevPoses, sim.state);
        const tick = sim.state.tick + 1;
        const viewYaw = view.inputYaw;
        let input: SimulationInput;
        const driver = lockstep;
        if (driver) {
          const next = driver.step(pollLocal, viewYaw);
          // driver 可能因送出失敗或 desync 同步觸發離場而釋放本 session：之後不得再碰 view。
          if (disposed) return NO_EVENTS;
          if (next === 'wait' || next === 'halt') {
            // 對手輸入未到：這一幀剩下的步全部放棄並清空累積時間，恢復後不暴衝追幀。
            // prevPoses 已等於目前狀態、alpha 歸零，畫面停在最新一步而不回退。
            clock.reset();
            stalled = true;
            break;
          }
          input = next;
        } else {
          input = { tick, players: [inputFor(0, tick, viewYaw), inputFor(1, tick, viewYaw)], viewYaw };
        }
        for (const event of sim.step(input)) {
          events.push(event);
          if (event.type === 'round_start') roundStarted = true;
        }
        executed += 1;
        if (driver) {
          driver.afterStep(sim.state);
          if (disposed) return NO_EVENTS;
        }
      }
      if (roundStarted) {
        // 回合重置會把角色瞬移回出生點：不跨越瞬移插值，畫面暫態一併清除。
        writePoses(prevPoses, sim.state);
        view.resetRound(sim.state);
      }
      view.update({
        state: sim.state,
        prevPoses,
        alpha: clock.alpha,
        dt,
        // 整幀都在等對手時模擬沒有前進：粒子與場地動態跟著凍結（鏡頭平滑仍用真實 dt）。
        scaledDt: stalled && executed === 0 ? 0 : dt * timeScale,
        events,
        paused: false,
      });
      return events;
    },
    render() {
      if (!disposed) view.render();
    },
    rematch(seed, nextLockstep) {
      if (disposed) return;
      if (lockstep) {
        // 舊 driver 的幀號已對不上重置後的模擬：區網再戰一定要換新對局的 driver。
        if (!nextLockstep) throw new Error('區網再戰需要新對局的 Lockstep driver');
        if (!inputs[nextLockstep.localSlot]) throw new Error('區網再戰的本機欄位不可改變');
        lockstep = nextLockstep;
      }
      currentConfig = { ...currentConfig, seed };
      sim.reset(currentConfig);
      for (const slot of [0, 1] as const) ais[slot]?.reset(aiSeedFor(seed, slot));
      clock.reset();
      flushInputs();
      wasPaused = false;
      writePoses(prevPoses, sim.state);
      view.resetRound(sim.state);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      view.dispose();
      rigs[0].dispose();
      rigs[1].dispose();
      stage.dispose();
      inputs[0]?.dispose();
      inputs[1]?.dispose();
    },
  };
}
