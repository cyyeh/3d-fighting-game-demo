/**
 * AI 意圖 → PlayerInputState 合成器（SPEC §9.1, §9.4）。
 * 按鍵只在第 1 幀 pressed，下一幀放開；防禦使用 held；移動經 worldToScreenMove 轉換。
 */

import {
  REACTION_ACTION_STATES,
  moveIdOf,
} from '../types/combat';
import type {
  ActionState,
  AttackActionState,
  DeepReadonly,
  FighterState,
  PlayerSlot,
} from '../types/combat';
import { INPUT_BUTTONS } from '../types/input';
import type { ButtonState, InputButton, MoveAxes, PlayerInputState } from '../types/input';
import { canStartMove } from '../core/availability';
import { getMoveFrameData, scaleFrameDataForAdrenaline } from '../core/frameData';
import { normalizeXZ, worldToScreenMove } from '../core/math';
import type { AIObservation } from './perception';
import type { AIIntent } from './strategies';

function buttonForAttackSlot(slot: AttackActionState): InputButton {
  switch (slot) {
    case 'light_1':
    case 'light_2':
    case 'light_3':
      return 'light';
    case 'heavy':
      return 'heavy';
    case 'skill_1':
      return 'skill_1';
    case 'skill_2':
      return 'skill_2';
    case 'skill_3':
      return 'skill_3';
    case 'ultimate':
      return 'ultimate';
  }
}

function isReaction(state: ActionState): boolean {
  return (REACTION_ACTION_STATES as readonly ActionState[]).includes(state);
}

export interface InputSynthesizer {
  synthesize(
    intent: AIIntent,
    intentChanged: boolean,
    obs: AIObservation,
    liveSelf: DeepReadonly<FighterState>,
    liveOpp: DeepReadonly<FighterState>,
    tick: number,
    viewYaw: number,
  ): { input: PlayerInputState; completed: boolean };
  reset(): void;
}

export function createInputSynthesizer(): InputSynthesizer {
  const prevHeld: Record<InputButton, boolean> = {
    light: false,
    heavy: false,
    skill_1: false,
    skill_2: false,
    skill_3: false,
    ultimate: false,
    guard: false,
    jump: false,
    dash: false,
  };

  let comboIndex = 0;
  let comboStepPressed = false;
  let singleActionFired = false;

  const resetPrevHeld = (): void => {
    for (const btn of INPUT_BUTTONS) {
      prevHeld[btn] = false;
    }
  };

  const buildInput = (
    tick: number,
    move: MoveAxes,
    desiredHeld: Partial<Record<InputButton, boolean>>,
  ): PlayerInputState => {
    const buttons = {} as Record<InputButton, ButtonState>;
    for (const btn of INPUT_BUTTONS) {
      const nowHeld = desiredHeld[btn] === true;
      const wasHeld = prevHeld[btn];
      buttons[btn] = {
        held: nowHeld,
        pressed: !wasHeld && nowHeld,
        released: wasHeld && !nowHeld,
      };
      prevHeld[btn] = nowHeld;
    }
    return {
      tick,
      move,
      buttons,
      source: 'ai',
    };
  };

  const tryPressAttack = (
    slot: AttackActionState,
    liveSelf: DeepReadonly<FighterState>,
    desired: Partial<Record<InputButton, boolean>>,
  ): boolean => {
    // 嚴格檢查 live 狀態的 canStartMove，確保 AI 絕不出不可用招式（AC #11）
    if (!canStartMove(liveSelf, slot)) return false;
    const btn = buttonForAttackSlot(slot);
    if (prevHeld[btn]) {
      // 上一幀還按著，本幀先放開讓下一幀能觸發邊緣
      return false;
    }
    desired[btn] = true;
    return true;
  };

  return {
    synthesize(
      intent: AIIntent,
      intentChanged: boolean,
      obs: AIObservation,
      liveSelf: DeepReadonly<FighterState>,
      liveOpp: DeepReadonly<FighterState>,
      tick: number,
      viewYaw: number,
    ): { input: PlayerInputState; completed: boolean } {
      if (intentChanged) {
        comboIndex = 0;
        comboStepPressed = false;
        singleActionFired = false;
      }

      const desired: Partial<Record<InputButton, boolean>> = {};
      let worldX = 0;
      let worldZ = 0;
      let completed = false;

      switch (intent.kind) {
        case 'wait':
          break;

        case 'approach':
          worldX = obs.toOppX;
          worldZ = obs.toOppZ;
          break;

        case 'retreat':
          worldX = -obs.toOppX;
          worldZ = -obs.toOppZ;
          break;

        case 'move_dir':
          worldX = intent.dirX;
          worldZ = intent.dirZ;
          break;

        case 'strafe_l': {
          // 面向對手的左側（右手座標 forward × up = right，故左 = -right）
          const left = normalizeXZ(obs.toOppZ, -obs.toOppX, 1, 0);
          worldX = left.x;
          worldZ = left.z;
          break;
        }

        case 'strafe_r': {
          const right = normalizeXZ(-obs.toOppZ, obs.toOppX, -1, 0);
          worldX = right.x;
          worldZ = right.z;
          break;
        }

        case 'hold_guard':
          desired.guard = true;
          break;

        case 'evade_dash':
          worldX = intent.dirX;
          worldZ = intent.dirZ;
          if (!singleActionFired) {
            if (!prevHeld.dash) {
              desired.dash = true;
              singleActionFired = true;
            }
          } else {
            completed = true;
          }
          break;

        case 'jump':
          worldX = intent.dirX;
          worldZ = intent.dirZ;
          if (!singleActionFired) {
            if (!prevHeld.jump) {
              desired.jump = true;
              singleActionFired = true;
            }
          } else {
            completed = true;
          }
          break;

        case 'attack':
          if (!singleActionFired) {
            if (tryPressAttack(intent.slot, liveSelf, desired)) {
              singleActionFired = true;
            } else if (!canStartMove(liveSelf, intent.slot)) {
              completed = true;
            }
          } else {
            completed = true;
          }
          break;

        case 'combo': {
          const slots = intent.slots;
          if (slots.length === 0) {
            completed = true;
            break;
          }

          // 若自身被打斷進入受擊動作，結束連段意圖
          if (isReaction(liveSelf.action.state)) {
            completed = true;
            break;
          }

          // 命中確認接必殺技（進階 AI）
          if (
            intent.hitConfirmUltimate &&
            comboIndex > 0 &&
            isReaction(liveOpp.action.state) &&
            canStartMove(liveSelf, 'ultimate')
          ) {
            if (tryPressAttack('ultimate', liveSelf, desired)) {
              completed = true;
            }
            break;
          }

          if (comboIndex === 0) {
            const firstSlot = slots[0]!;
            if (!comboStepPressed) {
              if (tryPressAttack(firstSlot, liveSelf, desired)) {
                comboStepPressed = true;
              } else if (!canStartMove(liveSelf, firstSlot)) {
                completed = true;
              }
            } else if (liveSelf.action.state === firstSlot) {
              comboIndex = 1;
              comboStepPressed = false;
            } else if (liveSelf.action.state === 'idle' || liveSelf.action.state === 'move') {
              // 尚未進入動作，重試一次或結束
              comboStepPressed = false;
            }
          } else if (comboIndex < slots.length) {
            const prevSlot = slots[comboIndex - 1]!;
            const nextSlot = slots[comboIndex]!;

            if (liveSelf.action.state === nextSlot) {
              comboIndex += 1;
              comboStepPressed = false;
              if (comboIndex >= slots.length) completed = true;
            } else if (liveSelf.action.state === prevSlot && liveSelf.action.moveId) {
              const baseFd = getMoveFrameData(moveIdOf(liveSelf.fighterId, prevSlot));
              const hasAdren = liveSelf.statusEffects.some((s) => s.kind === 'adrenaline');
              const fd = hasAdren ? scaleFrameDataForAdrenaline(baseFd) : baseFd;
              const frame = liveSelf.action.frame;

              const isLightChain = nextSlot === 'light_2' || nextSlot === 'light_3';
              const isSkillCancel =
                nextSlot === 'skill_1' || nextSlot === 'skill_2' || nextSlot === 'skill_3';

              if (isLightChain) {
                const chainEnd = fd.chainWindowEnd ?? fd.totalFrames - 1;
                if (frame >= fd.startup && frame <= chainEnd && !comboStepPressed) {
                  if (tryPressAttack(nextSlot, liveSelf, desired)) {
                    comboStepPressed = true;
                  }
                }
              } else if (isSkillCancel) {
                const oppConnected =
                  isReaction(liveOpp.action.state) ||
                  (liveOpp.action.state === 'guard' && liveOpp.stunFrames > 0);
                const adrenCancel = hasAdren && frame >= fd.startup;
                if ((oppConnected || adrenCancel) && !comboStepPressed) {
                  if (tryPressAttack(nextSlot, liveSelf, desired)) {
                    comboStepPressed = true;
                  } else if (!canStartMove(liveSelf, nextSlot)) {
                    completed = true;
                  }
                }
              } else if (nextSlot === 'ultimate') {
                if (isReaction(liveOpp.action.state) && !comboStepPressed) {
                  if (tryPressAttack('ultimate', liveSelf, desired)) {
                    comboStepPressed = true;
                  } else if (!canStartMove(liveSelf, 'ultimate')) {
                    completed = true;
                  }
                }
              }
            } else {
              // 連段已脫出前一段招式，結束連段
              completed = true;
            }
          } else {
            completed = true;
          }
          break;
        }
      }

      const moveLen = Math.hypot(worldX, worldZ);
      let screenMove: MoveAxes = { x: 0, y: 0 };
      if (moveLen > 1e-6) {
        const ux = worldX / moveLen;
        const uz = worldZ / moveLen;
        screenMove = worldToScreenMove({ x: ux, z: uz }, viewYaw);
      }

      const input = buildInput(tick, screenMove, desired);
      return { input, completed };
    },
    reset(): void {
      resetPrevHeld();
      comboIndex = 0;
      comboStepPressed = false;
      singleActionFired = false;
    },
  };
}

export type { PlayerSlot };
