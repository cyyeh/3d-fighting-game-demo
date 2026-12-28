/**
 * BattleSession：一場對戰（同角色＋同場地）期間的所有資源與 60 Hz 推進。
 *
 * 擁有場地、2–8 具 rig、BattleView、模擬與本機輸入。
 * - 雙人 Lockstep：每步使用 driver 收齊的雙方輸入。
 * - 房主權威：房主固定步進，加入方取樣快照。觀戰不建立戰鬥輸入來源。
 * - PvE 與同組合 Lockstep 再戰可沿用已載入資源。
 * - 換角／換場地／回標題：dispose()，順序 view → rigs → stage → inputs（BattleView 先清掉 scene 的
 *   environment / background / fog 再釋放場地，符合 src/stages 的釋放規則）。
 * 所有工廠以 deps 注入，test/game 以假物件驗證生命週期。
 */

import { createCombatSimulation } from '../core';
import { characterVariantForSlot, type CharacterLoadOptions, type QualityTier } from '../types/assets';
import type {
  AIDifficulty,
  FighterSlot,
  MultiCombatEvent,
  MultiCombatSimulation,
  MultiMatchConfig,
  MultiMatchState,
  MultiSimulationInput,
  CombatSimulation,
  DeepReadonly,
  FighterId,
  MatchConfig,
  MatchState,
  PlayerSlot,
  PveController,
  SimulationInput,
} from '../types/combat';
import { neutralInput, type PlayerInputState } from '../types/input';
import type { CreateStageScene, StageSceneInstance } from '../types/stage';
import type { CharacterRigInstanceExt } from '../assets/characters';
import type { BattleView, CreateBattleView, FighterPose, GameRenderer } from './contracts';
import { planRoomInput, type InputPlans, type SlotInput, type SlotInputPlan } from './input';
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
  step(pollLocal: (tick: number) => PlayerInputState, viewYaw: number, tick?: number): SimulationInput | 'wait' | 'halt';
  /** 每次 sim.step() 之後呼叫：到期時計算 MatchState 雜湊並送出比對。 */
  afterStep(state: DeepReadonly<MatchState>): void;
}

type PollLocal = (tick: number) => PlayerInputState;

export type RoomStepDriver =
  | {
      readonly kind: 'host';
      readonly localSlot: FighterSlot | null;
      step(tick: number, pollLocal: PollLocal | null, viewYaw: number): MultiSimulationInput | 'wait' | 'halt';
      afterStep(state: DeepReadonly<MultiMatchState>, events: readonly MultiCombatEvent[]): void;
    }
  | {
      readonly kind: 'replica';
      readonly localSlot: FighterSlot | null;
      sendInput(tick: number, pollLocal: PollLocal, viewYaw: number): void;
      sample(): { state: DeepReadonly<MultiMatchState>; events: readonly MultiCombatEvent[] } | null;
    };

export interface BattleSessionDeps {
  loadCharacterRig(fighterId: FighterId, options: CharacterLoadOptions): Promise<CharacterRigInstanceExt>;
  createStageScene: CreateStageScene;
  createBattleView: CreateBattleView;
  createCombatSimulation(config: MatchConfig): CombatSimulation;
  createRoomSimulation?(config: MultiMatchConfig): MultiCombatSimulation;
  createPveController(difficulty: AIDifficulty, seed: number): PveController;
  createSlotInput(plan: SlotInputPlan): SlotInput;
}

export interface BattleSessionOptions {
  config: MultiMatchConfig;
  quality: QualityTier;
  gameRenderer: GameRenderer;
  plans: InputPlans;
  deps: BattleSessionDeps;
  signal?: AbortSignal;
  /** 0–1。 */
  onProgress?(progress: number): void;
  /** 區網對戰必填：plans 內有 'remote' 欄位時由它供給雙方輸入。 */
  lockstep?: LanStepDriver;
  room?: RoomStepDriver;
}

export interface BattleSession {
  readonly config: MultiMatchConfig;
  readonly state: DeepReadonly<MultiMatchState>;
  readonly view: BattleView;
  /** 推進一個渲染幀（固定 60 Hz step + BattleView.update），回傳本幀事件。 */
  frame(dtSeconds: number, paused: boolean, blockInput?: boolean): readonly MultiCombatEvent[];
  render(): void;
  /** 同角色同場地再戰：reset 模擬、AI、時鐘與畫面暫態。區網對戰必須帶入新對局的 driver。 */
  rematch(seed: number, lockstep?: LanStepDriver): void;
  /** 可重複呼叫。 */
  dispose(): void;
}

const NO_EVENTS: readonly MultiCombatEvent[] = [];

function abortError(): Error {
  const error = new Error('Battle loading aborted');
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

function writePoses(target: FighterPose[], state: DeepReadonly<MultiMatchState>): void {
  for (const fighter of state.fighters) {
    const pose = target[fighter.slot]!;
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

  const { room } = options;
  let done = 0;
  const total = config.fighters.length + 1;
  const track = <T extends { dispose(): void }>(load: () => Promise<T>): Promise<T> =>
    Promise.resolve().then(load).then((value) => {
      try {
        options.onProgress?.(++done / total);
        return value;
      } catch (error) {
        value.dispose();
        throw error;
      }
    });

  options.onProgress?.(0);
  const [stageResult, ...rigResults] = await Promise.allSettled([
    track(() => deps.createStageScene(config.stageId, { renderer: options.gameRenderer.renderer, quality, signal })),
    ...config.fighters.map((id, slot) => track(() => deps.loadCharacterRig(id, {
      variant: characterVariantForSlot(config.fighters, slot), quality, signal,
    }))),
  ] as const);
  const rigs = rigResults.flatMap((result) => result.status === 'fulfilled' ? [result.value] : []);
  const releaseLoaded = (): void => {
    for (const rig of rigs) rig.dispose();
    if (stageResult.status === 'fulfilled') stageResult.value.dispose();
  };

  if (signal?.aborted) {
    releaseLoaded();
    throw abortError();
  }
  const failedRig = rigResults.find((result) => result.status === 'rejected');
  if (stageResult.status === 'rejected' || failedRig) {
    releaseLoaded();
    const reason = stageResult.status === 'rejected' ? stageResult.reason : failedRig?.reason;
    throw reason instanceof Error ? reason : new Error(String(reason));
  }

  const stage: StageSceneInstance = stageResult.value;
  const inputs: (SlotInput | null)[] = [null, null];
  const ais: (PveController | null)[] = [null, null];
  let duel: CombatSimulation | null = null;
  let multi: MultiCombatSimulation | null = null;
  let state: DeepReadonly<MultiMatchState>;
  let roomInput: SlotInput | null = null;
  let view: BattleView;
  let lockstep: LanStepDriver | null = options.lockstep ?? null;
  try {
    if (room) {
      multi = (deps.createRoomSimulation ?? createCombatSimulation)(config);
      state = multi.state;
      if (room.localSlot !== null) roomInput = deps.createSlotInput(planRoomInput(room.localSlot, true));
    } else {
      // Legacy PvE and lockstep always use exactly two slots.
      if (config.fighters.length !== 2) throw new RangeError('A room driver is required for more than two fighters');
      duel = deps.createCombatSimulation(config as MatchConfig);
      state = duel.state;
      for (const slot of [0, 1] as const) {
        const plan = options.plans[slot];
        if (config.controllers[slot] === 'ai') {
          ais[slot] = deps.createPveController(config.aiDifficulty ?? 'basic', aiSeedFor(config.seed, slot));
        } else if (plan.controller === 'remote') {
          if (!lockstep) throw new Error(`玩家 ${slot + 1} 是區網對手，但沒有提供 Lockstep driver`);
        } else {
          inputs[slot] = deps.createSlotInput(plan);
        }
      }
      if (lockstep && !inputs[lockstep.localSlot]) {
        throw new Error(`區網對戰的本機欄位（玩家 ${lockstep.localSlot + 1}）沒有輸入來源`);
      }
    }
    view = deps.createBattleView({
      gameRenderer: options.gameRenderer,
      stage,
      rigs: [rigs[0]!, rigs[1]!, ...rigs.slice(2)],
      quality,
      initialState: state,
      ...(room ? { localSlot: room.localSlot, mobile: options.gameRenderer.mobile } : {}),
    });
  } catch (error) {
    roomInput?.dispose();
    for (const input of inputs) input?.dispose();
    releaseLoaded();
    throw error;
  }

  let currentConfig = config;
  const clock = createFixedStepClock();
  const pose = (): FighterPose => ({ x: 0, y: 0, z: 0, yaw: 0 });
  const prevPoses: [FighterPose, FighterPose, ...FighterPose[]] = [pose(), pose(), ...config.fighters.slice(2).map(pose)];
  writePoses(prevPoses, state);
  let disposed = false;
  let wasPaused = false;

  /** 丟棄暫停期間鎖存的按鍵（暫停選單的 Enter／J／手把 A 等），避免恢復後第一個 tick 直接出招。 */
  const flushInputs = (): void => {
    const tick = state.tick;
    roomInput?.poll(tick);
    inputs[0]?.poll(tick);
    inputs[1]?.poll(tick);
  };

  const inputFor = (slot: PlayerSlot, tick: number, viewYaw: number): PlayerInputState => {
    const ai = ais[slot];
    if (ai && duel) return ai.decide(duel.state, slot, viewYaw);
    const input = inputs[slot];
    if (!input) throw new Error(`玩家 ${slot + 1} 沒有輸入來源`);
    return input.poll(tick);
  };

  /** 區網：只讀本機欄位的輸入來源（由 driver 在可提交時呼叫）。 */
  let inputBlocked = false;
  const localRoomInput = roomInput;
  const localRoomSlot = room?.localSlot ?? null;
  const pollRoom = localRoomInput && localRoomSlot !== null ? (tick: number): PlayerInputState => {
    const input = localRoomInput.poll(tick);
    return inputBlocked || state.fighters[localRoomSlot]?.eliminated ? neutralInput(tick) : input;
  } : null;

  const pollLocal = (tick: number): PlayerInputState => {
    const input = lockstep ? inputs[lockstep.localSlot] : null;
    if (!input) throw new Error('區網對戰的本機欄位沒有輸入來源');
    const polled = input.poll(tick);
    return inputBlocked ? neutralInput(tick) : polled;
  };

  return {
    get config() {
      return currentConfig;
    },
    get state() {
      return state;
    },
    view,
    frame(dtSeconds, paused, blockInput = false) {
      if (disposed) return NO_EVENTS;
      inputBlocked = blockInput;
      const dt = paused ? 0 : clampFrameSeconds(dtSeconds);
      if (!paused && wasPaused) flushInputs();
      wasPaused = paused;
      if (paused) {
        view.update({
          state,
          prevPoses,
          alpha: clock.alpha,
          dt: 0,
          scaledDt: 0,
          events: NO_EVENTS,
          paused: true,
        });
        return NO_EVENTS;
      }
      if (room?.kind === 'replica') {
        const steps = clock.advance(dt);
        if (pollRoom && state.phase !== 'match_end' && !state.fighters[room.localSlot!]?.eliminated) {
          for (let i = 0; i < steps; i += 1) {
            room.sendInput(state.tick, pollRoom, view.inputYaw);
            if (disposed) return NO_EVENTS;
          }
        }
        const sample = room.sample();
        if (sample) {
          const newRound = state.round !== sample.state.round || sample.events.some((event) => event.type === 'round_start');
          state = sample.state;
          writePoses(prevPoses, state);
          if (newRound) view.resetRound(state);
        }
        const events = sample?.events ?? NO_EVENTS;
        view.update({ state, prevPoses, alpha: 1, dt, scaledDt: sample ? dt * state.timeScale : 0, events, paused: false });
        return events;
      }
      const timeScale = state.timeScale;
      const steps = clock.advance(room ? dt : dt * timeScale);
      const events: MultiCombatEvent[] = [];
      let roundStarted = false;
      let executed = 0;
      let stalled = false;
      for (let i = 0; i < steps; i += 1) {
        writePoses(prevPoses, state);
        const tick = state.tick + 1;
        const viewYaw = view.inputYaw;
        let stepEvents: readonly MultiCombatEvent[];
        const driver = lockstep;
        if (room?.kind === 'host' && multi) {
          const next = room.step(tick, pollRoom, viewYaw);
          if (disposed) return NO_EVENTS;
          if (next === 'wait' || next === 'halt') {
            clock.reset();
            stalled = true;
            break;
          }
          stepEvents = multi.step(next);
          state = multi.state;
          room.afterStep(state, stepEvents);
        } else if (duel) {
          const next = driver
            ? driver.step(pollLocal, viewYaw, tick)
            : { tick, players: [inputFor(0, tick, viewYaw), inputFor(1, tick, viewYaw)] as const, viewYaw };
          if (disposed) return NO_EVENTS;
          if (next === 'wait' || next === 'halt') {
            clock.reset();
            stalled = true;
            break;
          }
          stepEvents = duel.step(next);
          state = duel.state;
          driver?.afterStep(duel.state);
        } else {
          break;
        }
        if (disposed) return NO_EVENTS;
        for (const event of stepEvents) {
          events.push(event);
          if (event.type === 'round_start') roundStarted = true;
        }
        executed += 1;
      }
      if (roundStarted) {
        // 回合重置會把角色瞬移回出生點：不跨越瞬移插值，畫面暫態一併清除。
        writePoses(prevPoses, state);
        view.resetRound(state);
      }
      view.update({
        state,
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
      if (disposed || !duel) return;
      if (lockstep) {
        // 舊 driver 的幀號已對不上重置後的模擬：區網再戰一定要換新對局的 driver。
        if (!nextLockstep) throw new Error('區網再戰需要新對局的 Lockstep driver');
        if (!inputs[nextLockstep.localSlot]) throw new Error('區網再戰的本機欄位不可改變');
        lockstep = nextLockstep;
      }
      currentConfig = { ...currentConfig, seed };
      duel.reset(currentConfig as MatchConfig);
      state = duel.state;
      for (const slot of [0, 1] as const) ais[slot]?.reset(aiSeedFor(seed, slot));
      clock.reset();
      flushInputs();
      wasPaused = false;
      writePoses(prevPoses, state);
      view.resetRound(state);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      view.dispose();
      releaseLoaded();
      roomInput?.dispose();
      inputs[0]?.dispose();
      inputs[1]?.dispose();
    },
  };
}
