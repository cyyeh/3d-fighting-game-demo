/**
 * 動作狀態機、取消規則與進度推進（SPEC §4）。
 */

import {
  COMBAT_BASELINE,
  REACTION_ACTION_STATES,
  forwardFromYaw,
  isAttackAction,
  isLoopingAction,
  moveIdOf,
} from '../types/combat';
import type {
  ActionState,
  AttackActionState,
  MultiCombatEvent as CombatEvent,
  MoveId,
  MovePhase,
} from '../types/combat';
import type { PlayerInputState } from '../types/input';
import { screenMoveToWorld } from '../types/input';
import { canStartMove } from './availability';
import { CORE_CONSTANTS } from './constants';
import type { InternalFighter } from './fighter';
import { FIGHTER_TUNING, getMoveFrameData, resolveMoveVariant, scaleFrameDataForAdrenaline } from './frameData';
import type { MoveFrameData } from './frameData';
import {
  BUFFER_BUTTON_PRIORITY,
  clearBufferedButton,
  isButtonBuffered,
} from './inputBuffer';
import type { BufferedButton } from './inputBuffer';
import { cloneVec3, normalizeXZ, rightFromYaw } from './math';
import {
  consumeChefHeatForSkill2,
  consumeExpansionMoveResources,
  consumeFirefighterWater,
  consumeSurgeonAedForSkill2,
} from './mechanics';
import { dashDistanceFactor, hasStatus, syncSuperArmorStatus, walkSpeedFactor } from './status';

export function isReactionAction(state: ActionState): boolean {
  return (REACTION_ACTION_STATES as readonly ActionState[]).includes(state);
}

/** 計算目前攻擊動作最後一個有效 active（或 spawn）幀。 */
export function getLastActiveFrame(move: MoveFrameData, heatEnhanced: boolean): number {
  let last = move.startup;
  let foundWindow = false;
  for (const w of move.windows) {
    if ((w.requiresHeatEnhanced || w.requiresEnhanced) && !heatEnhanced) continue;
    foundWindow = true;
    if (w.end > last) last = w.end;
  }
  if (!foundWindow && move.spawns) {
    for (const s of move.spawns) {
      if (s.frame > last) last = s.frame;
    }
  }
  return last;
}

/** 依招式與當前幀計算 MovePhase。 */
export function computeMovePhase(
  move: MoveFrameData | null,
  frame: number,
  heatEnhanced: boolean,
): MovePhase {
  if (!move) return 'none';
  if (frame < move.startup) return 'startup';
  const lastActive = getLastActiveFrame(move, heatEnhanced);
  if (frame <= lastActive) return 'active';
  return 'recovery';
}

/** 同步 ActionProgress.normalized、phase 與 invulnerableFrames。 */
export function syncActionProgress(internal: InternalFighter): void {
  const a = internal.state.action;
  if (a.loop) {
    a.totalFrames = 0;
    a.normalized = 0;
    a.phase = 'none';
  } else {
    a.normalized = a.totalFrames > 0 ? Math.min(1, a.frame / a.totalFrames) : 1;
    a.phase = isAttackAction(a.state)
      ? computeMovePhase(internal.activeMoveData, a.frame, internal.enhancedMove)
      : 'none';
  }
  syncInvulnerableFrames(internal);
}

export function syncInvulnerableFrames(internal: InternalFighter): void {
  const f = internal.state;
  let invuln = internal.wakeupInvulnFrames;
  const frame = f.action.frame;

  if (f.action.state === 'dash') {
    if (frame >= CORE_CONSTANTS.DASH_INVULN_START_FRAME && frame <= CORE_CONSTANTS.DASH_INVULN_END_FRAME) {
      invuln = Math.max(invuln, CORE_CONSTANTS.DASH_INVULN_END_FRAME - frame + 1);
    }
  } else if (internal.activeMoveData?.invulnerable) {
    const [start, end] = internal.activeMoveData.invulnerable;
    if (frame >= start && frame <= end) {
      invuln = Math.max(invuln, end - frame + 1);
    }
  }

  f.invulnerableFrames = invuln;
}

/** 進入任一動作：遞增 instanceId（含重播同一動作）並重置動作期私有狀態。 */
export function enterAction(
  internal: InternalFighter,
  nextState: ActionState,
  moveId: MoveId | null,
  totalFrames: number,
  moveData: MoveFrameData | null = null,
): void {
  const a = internal.state.action;
  const loop = isLoopingAction(nextState);

  a.state = nextState;
  a.moveId = moveId;
  a.instanceId += 1;
  a.frame = 0;
  a.totalFrames = loop ? 0 : totalFrames;
  a.loop = loop;

  internal.activeMoveData = moveData;
  internal.hitRecords.clear();
  internal.activeEmittedWindows.clear();
  internal.executedSpawns.clear();
  internal.hasConnected = false;
  internal.hasHit = false;
  internal.enhancedMove = false;
  internal.moveWeak = false;
  internal.ultimateLockedTarget = null;
  internal.counterTriggered = false;
  internal.counterArmed = false;
  internal.moveTargetPos = null;
  internal.moveSideBackDir = null;

  syncActionProgress(internal);
}

/** 推進單一角色動作 1 幀（頓幀期間不呼叫）。 */
function resetIncomingCombos(
  defender: InternalFighter,
  fighters: readonly InternalFighter[],
): void {
  if (fighters.length === 2) {
    const opponent = fighters[defender.state.slot === 0 ? 1 : 0]!;
    opponent.state.combo.hits = 0;
    opponent.state.combo.damage = 0;
    return;
  }
  for (const attacker of fighters) {
    if (attacker.comboTarget !== defender.state.slot) continue;
    attacker.state.combo.hits = 0;
    attacker.state.combo.damage = 0;
  }
}

export function advanceAction(
  internal: InternalFighter,
  locked: boolean,
  comboAttackers: readonly InternalFighter[],
  tick: number,
  events: CombatEvent[],
): void {
  const f = internal.state;
  const a = f.action;

  if (a.loop) {
    a.frame += 1;
    syncActionProgress(internal);
    syncSuperArmorStatus(internal, tick, events);
    return;
  }

  // victory / defeat 結束後停留在 normalized = 1
  if (a.state === 'victory' || a.state === 'defeat') {
    if (a.frame < a.totalFrames) {
      a.frame += 1;
    }
    syncActionProgress(internal);
    syncSuperArmorStatus(internal, tick, events);
    return;
  }

  // 若正被對手必殺技鎖定，維持受擊硬直直到最終段釋放鎖定
  if (locked) {
    if (a.frame < Math.max(0, a.totalFrames - 2)) {
      a.frame += 1;
    }
    f.stunFrames = Math.max(f.stunFrames, 2);
    syncActionProgress(internal);
    syncSuperArmorStatus(internal, tick, events);
    return;
  }

  // knockdown 特殊時間軸：0-19 下落（仍在空中停在 19），20-59 躺地，60 進 wakeup（若未 KO）
  if (a.state === 'knockdown') {
    if (!f.grounded) {
      if (a.frame < CORE_CONSTANTS.KNOCKDOWN_FALL_FRAMES - 1) {
        a.frame += 1;
      }
      syncActionProgress(internal);
      syncSuperArmorStatus(internal, tick, events);
      return;
    }
    a.frame += 1;
    if (a.frame >= a.totalFrames) {
      if (f.hp <= 0 || f.eliminated) {
        a.frame = a.totalFrames;
      } else {
        enterAction(internal, 'wakeup', null, CORE_CONSTANTS.WAKEUP_FRAMES);
        internal.wakeupInvulnFrames = CORE_CONSTANTS.WAKEUP_INVULNERABLE_FRAMES;
        syncInvulnerableFrames(internal);
        events.push({
          type: 'wakeup',
          tick,
          slot: f.slot,
          invulnerableFrames: CORE_CONSTANTS.WAKEUP_INVULNERABLE_FRAMES,
        });
      }
    }
    syncActionProgress(internal);
    syncSuperArmorStatus(internal, tick, events);
    return;
  }

  // jump：空中結束時停在最後一幀等待落地
  if (a.state === 'jump') {
    if (a.frame < a.totalFrames) {
      a.frame += 1;
    }
    syncActionProgress(internal);
    syncSuperArmorStatus(internal, tick, events);
    return;
  }

  a.frame += 1;

  // 必殺技 lockTrigger 揮空檢查：超出鎖定判定窗且未鎖定對手 → 跳到 whiffJumpTo
  if (
    a.state === 'ultimate' &&
    internal.activeMoveData?.whiffJumpTo !== undefined &&
    internal.ultimateLockedTarget === null
  ) {
    const lockWin = internal.activeMoveData.windows.find((w) => w.lockTrigger);
    if (lockWin && a.frame === lockWin.end + 1 && a.frame < internal.activeMoveData.whiffJumpTo) {
      a.frame = internal.activeMoveData.whiffJumpTo;
    }
  }

  if (a.frame >= a.totalFrames) {
    const finishedState = a.state;
    if (finishedState === 'guard_break') {
      f.guard = f.maxGuard;
    }

    // 若原本為受擊／硬直類動作結束並回到可行動，歸零對手的連段計數
    if (isReactionAction(finishedState)) {
      resetIncomingCombos(internal, comboAttackers);
    }

    if (!f.grounded) {
      // 空中攻擊結束後保持下落並以 jump 收尾
      enterAction(internal, 'jump', null, CORE_CONSTANTS.JUMP_TOTAL_FRAMES);
      f.action.frame = Math.min(CORE_CONSTANTS.JUMP_TOTAL_FRAMES, 20);
      syncActionProgress(internal);
    } else {
      enterAction(internal, 'idle', null, 0);
    }
  } else {
    syncActionProgress(internal);
  }

  syncSuperArmorStatus(internal, tick, events);
}

/** 該角色目前是否處於自由可行動狀態（idle、move 或無防禦硬直之 guard）。 */
export function isFreelyActionable(internal: InternalFighter): boolean {
  const f = internal.state;
  if (hasStatus(f, 'paralysis')) return false;
  if (f.action.state === 'idle' || f.action.state === 'move') return true;
  if (f.action.state === 'guard' && f.stunFrames === 0) return true;
  return false;
}

/** 將緩衝按鍵對映為目標動作；若目前狀態不允許轉移則回傳 null。 */
function resolveBufferedTransition(
  internal: InternalFighter,
  button: BufferedButton,
): { kind: 'attack'; slot: AttackActionState } | { kind: 'dash' } | { kind: 'jump' } | null {
  const f = internal.state;
  const state = f.action.state;

  if (hasStatus(f, 'paralysis')) return null;
  if (isReactionAction(state) || state === 'victory' || state === 'defeat') return null;
  if (state === 'guard' && f.stunFrames > 0) return null;

  // 空中僅允許從 jump 發動 light_1 / heavy
  if (!f.grounded) {
    if (state !== 'jump') return null;
    if (button === 'light') return { kind: 'attack', slot: 'light_1' };
    if (button === 'heavy') return { kind: 'attack', slot: 'heavy' };
    return null;
  }

  // 地面自由可行動
  if (isFreelyActionable(internal)) {
    if (button === 'dash') return { kind: 'dash' };
    if (button === 'jump') return { kind: 'jump' };
    if (button === 'light') return { kind: 'attack', slot: 'light_1' };
    return { kind: 'attack', slot: button };
  }

  // dash 取消：frame >= 12 可接任一攻擊
  if (state === 'dash') {
    if (f.action.frame < CORE_CONSTANTS.DASH_CANCEL_MIN_FRAME) return null;
    if (button === 'dash' || button === 'jump') return null;
    if (button === 'light') return { kind: 'attack', slot: 'light_1' };
    return { kind: 'attack', slot: button };
  }

  // 攻擊取消規則（SPEC §4.3）
  if (isAttackAction(state) && internal.activeMoveData) {
    const move = internal.activeMoveData;
    const frame = f.action.frame;

    // 輕攻擊連段：light_1 -> light_2 -> light_3（從第一個 active 幀完成後到 chainWindowEnd，揮空亦可）
    if (button === 'light') {
      if (
        (state === 'light_1' || state === 'light_2') &&
        move.chainWindowEnd !== undefined &&
        (frame > move.startup || internal.hasConnected) &&
        frame <= move.chainWindowEnd
      ) {
        return { kind: 'attack', slot: state === 'light_1' ? 'light_2' : 'light_3' };
      }
      return null;
    }

    // 輕攻擊或重攻擊取消至 skill_1~3
    if (button === 'skill_1' || button === 'skill_2' || button === 'skill_3') {
      const isLight = state === 'light_1' || state === 'light_2' || state === 'light_3';
      const isLightOrHeavy = isLight || state === 'heavy';
      if (!isLightOrHeavy) return null;
      if (internal.hasConnected && frame < move.totalFrames) {
        return { kind: 'attack', slot: button };
      }
      if (isLight && hasStatus(f, 'adrenaline') && frame > move.startup && frame < move.totalFrames) {
        return { kind: 'attack', slot: button };
      }
      return null;
    }

    // 任何招式命中後取消至 ultimate
    if (button === 'ultimate') {
      if (internal.hasHit && frame < move.totalFrames) {
        return { kind: 'attack', slot: 'ultimate' };
      }
      return null;
    }
  }

  return null;
}

function startAttackMove(
  internal: InternalFighter,
  opponent: InternalFighter | undefined,
  slot: AttackActionState,
  inputWorldMove: { x: number; z: number },
  tick: number,
  events: CombatEvent[],
): void {
  const f = internal.state;
  const moveId = moveIdOf(f.fighterId, slot);
  // 機制驅動變體依「扣資源前」的狀態挑選（docs/expansion-12-spec.md §2.3、§3），再套用腎上腺素縮放
  const baseData = resolveMoveVariant(getMoveFrameData(moveId), f);
  const moveData = hasStatus(f, 'adrenaline') ? scaleFrameDataForAdrenaline(baseData) : baseData;

  // 扣減資源與記錄招式執行旗標
  let enhanced = false;
  let weak = false;

  if (slot === 'ultimate') {
    f.meter = Math.max(0, f.meter - COMBAT_BASELINE.ultimateMeterCost);
    if (f.fighterId === 'firefighter') {
      weak = consumeFirefighterWater(internal, 'water_dragon', tick, events);
    }
  } else if (moveId === 'chef:skill_2') {
    enhanced = consumeChefHeatForSkill2(internal, tick, events);
  } else if (moveId === 'firefighter:skill_1') {
    weak = consumeFirefighterWater(internal, 'water_jet', tick, events);
  } else if (moveId === 'surgeon:skill_2') {
    consumeSurgeonAedForSkill2(internal, tick, events);
  }
  const expansion = consumeExpansionMoveResources(internal, moveId, tick, events);
  enhanced = enhanced || expansion.enhanced;
  weak = weak || expansion.weak;

  enterAction(internal, slot, moveId, moveData.totalFrames, moveData);
  internal.enhancedMove = enhanced;
  internal.moveWeak = weak;

  // 若為建築工人必殺，鎖定起手時對手位置
  if (moveId === 'worker:ultimate' && opponent) {
    internal.moveTargetPos = { x: opponent.state.position.x, z: opponent.state.position.z };
  }

  // 側後位移招式（消防員濃煙掩護、電工絕緣閃步、研究員中和氣幕）：計算側後位移方向
  if (moveData.motion.some((m) => m.direction === 'side_back')) {
    const fwd = forwardFromYaw(f.facingYaw);
    const right = rightFromYaw(f.facingYaw);
    // 依移動輸入決定偏左或偏右，無輸入預設偏右後
    const sideDot = inputWorldMove.x * right.x + inputWorldMove.z * right.z;
    const sideSign = sideDot < -0.1 ? -1 : 1;
    internal.moveSideBackDir = normalizeXZ(
      -fwd.x + sideSign * right.x,
      -fwd.z + sideSign * right.z,
      -fwd.x,
      -fwd.z,
    );
  }

  // 進入攻擊時清空水平走速（保留空中速度）
  if (f.grounded) {
    f.velocity.x = 0;
    f.velocity.z = 0;
  }

  // 同步霸體與無敵
  syncActionProgress(internal);
  syncSuperArmorStatus(internal, tick, events);

  events.push({
    type: 'move_start',
    tick,
    slot: f.slot,
    moveId,
  });

  if (slot === 'ultimate') {
    events.push({
      type: 'ultimate_start',
      tick,
      slot: f.slot,
      moveId,
      cinematicFrames: moveData.totalFrames,
    });
  }
}

function startDash(
  internal: InternalFighter,
  inputWorldMove: { x: number; z: number },
  tick: number,
  events: CombatEvent[],
): void {
  const f = internal.state;
  const tuning = FIGHTER_TUNING[f.fighterId];
  const fwd = forwardFromYaw(f.facingYaw);
  const moveLen = Math.hypot(inputWorldMove.x, inputWorldMove.z);
  const dir =
    moveLen > 1e-4
      ? { x: inputWorldMove.x / moveLen, z: inputWorldMove.z / moveLen }
      : { x: -fwd.x, z: -fwd.z }; // 無輸入時後退（SPEC §5.1）

  enterAction(internal, 'dash', null, tuning.dashFrames);
  internal.dashDir.x = dir.x;
  internal.dashDir.z = dir.z;
  // chill_slow 於衝刺開始時鎖定衝刺距離倍率（§4.1）
  internal.dashScale = dashDistanceFactor(f);
  f.velocity.x = 0;
  f.velocity.z = 0;
  syncActionProgress(internal);

  events.push({
    type: 'dash',
    tick,
    slot: f.slot,
    position: cloneVec3(f.position),
    direction: { x: dir.x, y: 0, z: dir.z },
  });
}

function startJump(
  internal: InternalFighter,
  inputWorldMove: { x: number; z: number },
  tick: number,
  events: CombatEvent[],
): void {
  const f = internal.state;
  const tuning = FIGHTER_TUNING[f.fighterId];
  const speed = tuning.walkSpeed * walkSpeedFactor(f);

  enterAction(internal, 'jump', null, CORE_CONSTANTS.JUMP_TOTAL_FRAMES);
  f.grounded = false;
  f.velocity.x = inputWorldMove.x * speed;
  f.velocity.y = CORE_CONSTANTS.JUMP_VELOCITY;
  f.velocity.z = inputWorldMove.z * speed;
  syncActionProgress(internal);

  events.push({
    type: 'jump',
    tick,
    slot: f.slot,
    position: cloneVec3(f.position),
  });
}

/**
 * 依輸入緩衝與按住狀態嘗試轉移動作（SPEC §2 步驟 3、§4）。
 * 若非 fighting 階段，呼叫端傳入 allowInput = false。
 */
export function processActionInput(
  internal: InternalFighter,
  opponent: InternalFighter | undefined,
  comboAttackers: readonly InternalFighter[],
  input: PlayerInputState,
  viewYaw: number,
  allowInput: boolean,
  tick: number,
  events: CombatEvent[],
): void {
  const f = internal.state;
  const worldMove = allowInput ? screenMoveToWorld(input.move, viewYaw) : { x: 0, z: 0 };
  internal.lastMoveWorld.x = worldMove.x;
  internal.lastMoveWorld.z = worldMove.z;

  if (!allowInput) {
    // 非 fighting 階段不接受移動／防禦輸入，若在 move 或 guard（無硬直）則回 idle
    if (f.action.state === 'move' || (f.action.state === 'guard' && f.stunFrames === 0)) {
      if (f.action.state === 'move') {
        f.velocity.x = 0;
        f.velocity.z = 0;
      }
      enterAction(internal, 'idle', null, 0);
    }
    return;
  }

  // 檢查高優先序指令緩衝
  for (const btn of BUFFER_BUTTON_PRIORITY) {
    if (!isButtonBuffered(internal.inputBuffer, btn, tick)) continue;
    const transition = resolveBufferedTransition(internal, btn);
    if (!transition) continue;

    if (transition.kind === 'attack') {
      clearBufferedButton(internal.inputBuffer, btn);
      if (!canStartMove(f, transition.slot)) {
        // 資源不足等：直接丟棄該緩衝，不改走其他招（SPEC §4.2）
        return;
      }
      // 回到可行動並出招時，若對方原本連段已結束（本方原本可行動），保險歸零
      resetIncomingCombos(internal, comboAttackers);
      startAttackMove(internal, opponent, transition.slot, worldMove, tick, events);
      return;
    }

    if (transition.kind === 'dash') {
      clearBufferedButton(internal.inputBuffer, btn);
      startDash(internal, worldMove, tick, events);
      return;
    }

    if (transition.kind === 'jump') {
      clearBufferedButton(internal.inputBuffer, btn);
      startJump(internal, worldMove, tick, events);
      return;
    }
  }

  // 若為地面自由可行動狀態，處理 guard / move / idle 持續切換
  if (f.grounded && isFreelyActionable(internal)) {
    if (input.buttons.guard.held) {
      if (f.action.state === 'move') {
        f.velocity.x = 0;
        f.velocity.z = 0;
      }
      if (f.action.state !== 'guard') {
        enterAction(internal, 'guard', null, 0);
      }
      return;
    }

    const moveMag = Math.hypot(worldMove.x, worldMove.z);
    if (moveMag > 1e-4) {
      if (f.action.state !== 'move') {
        enterAction(internal, 'move', null, 0);
      }
    } else if (f.action.state !== 'idle') {
      if (f.action.state === 'move') {
        f.velocity.x = 0;
        f.velocity.z = 0;
      }
      enterAction(internal, 'idle', null, 0);
    }
  }
}
