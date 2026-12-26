/**
 * BattleSession：一場對戰（同角色＋同場地）期間的所有資源與 60 Hz 推進。
 *
 * 擁有：stage、rigs×2、BattleView、simulation、AI、輸入。
 * - 再戰：rematch(seed) 只 reset，不重新載入。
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
} from '../types/combat';
import type { PlayerInputState } from '../types/input';
import type { CreateStageScene, StageSceneInstance } from '../types/stage';
import type { CharacterRigInstanceExt } from '../assets/characters';
import type { BattleView, CreateBattleView, FighterPose, GameRenderer } from './contracts';
import type { InputPlans, SlotInput, SlotInputPlan } from './input';
import { clampFrameSeconds, createFixedStepClock } from './loop';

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
}

export interface BattleSession {
  readonly config: MatchConfig;
  readonly state: DeepReadonly<MatchState>;
  readonly view: BattleView;
  /** 推進一個渲染幀（固定 60 Hz step + BattleView.update），回傳本幀事件。 */
  frame(dtSeconds: number, paused: boolean): readonly CombatEvent[];
  render(): void;
  /** 同角色同場地再戰：reset 模擬、AI、時鐘與畫面暫態。 */
  rematch(seed: number): void;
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
  try {
    sim = deps.createCombatSimulation(config);
    for (const slot of [0, 1] as const) {
      if (config.controllers[slot] === 'ai') {
        ais[slot] = deps.createPveController(config.aiDifficulty ?? 'basic', aiSeedFor(config.seed, slot));
      } else {
        inputs[slot] = deps.createSlotInput(options.plans[slot]);
      }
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
      for (let i = 0; i < steps; i += 1) {
        writePoses(prevPoses, sim.state);
        const tick = sim.state.tick + 1;
        const viewYaw = view.inputYaw;
        const players = [inputFor(0, tick, viewYaw), inputFor(1, tick, viewYaw)] as const;
        for (const event of sim.step({ tick, players, viewYaw })) {
          events.push(event);
          if (event.type === 'round_start') roundStarted = true;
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
        scaledDt: dt * timeScale,
        events,
        paused: false,
      });
      return events;
    },
    render() {
      if (!disposed) view.render();
    },
    rematch(seed) {
      if (disposed) return;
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
