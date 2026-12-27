/**
 * 整合層公開入口（src/main.ts 使用）。
 */

export { startGameApp, RESULT_DELAY_SECONDS } from './app';
export type { GameApp, GameAppHosts, GameDebugSnapshot, GameDebugTouch } from './app';
export { reduceFlow, screenModelFor, INITIAL_FLOW } from './flow';
export type { FlowEvent, FlowState } from './flow';
export { loadBattleSession } from './session';
export type { BattleSession, BattleSessionDeps, BattleSessionOptions } from './session';
