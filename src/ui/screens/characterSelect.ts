/**
 * 4 職業 3D 選角預覽與出招說明畫面。
 * - 中央留出完全透明的 3D 展示台視窗（pointer-events: none），讓 ShowroomView 清楚顯示寫實角色與裝備。
 * - PvE：兩段式（先選自己獨秀預覽 → 鎖定後選 CPU 對手雙人同台，支援隨機對手）。
 * - Local PvP：雙人同時選角（P1 WASD + F/G，P2 方向鍵 + K/L，亦可滑鼠點選與鎖定）。
 * - 點擊任意招式列可即時透過 preview_fighters（pose = 招式槽位）在 3D 舞台試演動作。
 */

import { ROSTER, ROSTER_ORDER } from '../../data/roster';
import type { InputStatus, ShowroomPose, UiIntent } from '../../game/contracts';
import type { AIDifficulty, FighterId, GameMode, PlayerSlot } from '../../types/combat';
import type { KeyboardLayoutId } from '../../types/input';
import { button, clearElement, el } from '../dom';
import { buildFighterMoveRows, FIGHTER_STAT_LABELS } from '../format';
import type { GuideTabId } from '../modals';
import {
  buildPreviewSelection,
  cancelSelectSlot,
  confirmSelectSlot,
  createCharacterSelectState,
  getConfirmedFighters,
  moveSelectCursor,
  pickRandomFighter,
  pickSelectFighter,
} from '../selectState';

export interface CharacterSelectContext {
  emit(intent: UiIntent): void;
  openSettings(): void;
  openGuide(tab?: GuideTabId, fighter?: FighterId): void;
  getInputStatus(): InputStatus;
  onLayoutChange?: () => void;
}

export interface CharacterSelectHandle {
  readonly element: HTMLElement;
  handleKeyDown(event: KeyboardEvent): boolean;
  /** 處理 Esc 鍵：PvE 第 2 步先退回第 1 步（回傳 true），其餘交由外層返回模式選擇。 */
  handleEscape(): boolean;
  getHighlightedFighters(): readonly FighterId[];
}

export function renderCharacterSelectScreen(
  ctx: CharacterSelectContext,
  data: {
    readonly mode: GameMode;
    readonly aiDifficulty: AIDifficulty | null;
    readonly selection: readonly [FighterId | null, FighterId | null];
  },
): CharacterSelectHandle {
  const state = createCharacterSelectState(data.mode, data.selection);
  const hover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });

  const root = el('section', { className: 'ui-screen ui-screen-select' });
  const headerBar = el('header', { className: 'ui-topbar ui-select-topbar' });
  const leftPanel = el('aside', { className: 'ui-dossier ui-dossier-left' });
  const centerStage = el('div', { className: 'ui-showroom-window' });
  const rightPanel = el('aside', { className: 'ui-dossier ui-dossier-right' });
  const bottomDock = el('div', { className: 'ui-select-dock' });

  const emitPreview = (poseOverride?: { readonly slot: PlayerSlot; readonly pose: ShowroomPose }): void => {
    ctx.emit({
      type: 'preview_fighters',
      selection: buildPreviewSelection(state, poseOverride),
    });
  };

  const confirmAndProceed = (): void => {
    const confirmed = getConfirmedFighters(state);
    if (!confirmed) return;
    ctx.emit({ type: 'confirm_fighters', fighters: confirmed });
  };

  const getSlotLayout = (slot: PlayerSlot): KeyboardLayoutId | null => {
    const info = ctx.getInputStatus().players[slot];
    if (info.keyboardLayoutId) return info.keyboardLayoutId;
    if (data.mode === 'pve') return slot === 0 ? 'solo' : null;
    return slot === 0 ? 'split_p1' : 'split_p2';
  };

  const renderStatBars = (fighterId: FighterId): HTMLElement => {
    const spec = ROSTER[fighterId];
    return el('div', {
      className: 'ui-stat-list',
      children: FIGHTER_STAT_LABELS.map((item) => {
        const val = spec.stats[item.key];
        return el('div', {
          className: 'ui-stat-row',
          children: [
            el('span', { className: 'ui-stat-name', text: item.label }),
            el('div', {
              className: 'ui-stat-pips',
              children: [1, 2, 3, 4, 5].map((n) =>
                el('span', { className: `ui-stat-pip ${n <= val ? 'is-filled' : ''}` }),
              ),
            }),
          ],
        });
      }),
    });
  };

  const renderMoveList = (
    fighterId: FighterId,
    slot: PlayerSlot,
    previewSlot: PlayerSlot,
    compact: boolean,
  ): HTMLElement => {
    const layout = getSlotLayout(slot);
    const slotInfo = ctx.getInputStatus().players[slot];
    const hasGp = slotInfo.gamepadIndex !== null;
    const hasTouch = Boolean(slotInfo.touch);
    const moves = buildFighterMoveRows(fighterId, layout, hasGp, hasTouch);
    const activePose = state.activePose[previewSlot];

    return el('div', {
      className: `ui-select-movelist ${compact ? 'is-compact' : ''}`,
      children: moves.map((m) => {
        const isPreviewing = activePose === m.slot;
        return button(
          m.name,
          `ui-select-move-row ${m.isUltimate ? 'is-ultimate' : ''} ${isPreviewing ? 'is-previewing' : ''}`,
          () => {
            state.activePose[previewSlot] = m.slot;
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            emitPreview({ slot: previewSlot, pose: m.slot });
            renderAll();
          },
          {
            onHover: hover,
            attrs: { title: '點擊於中央 3D 展示台試演此招式' },
            children: [
              el('div', {
                className: 'ui-move-row-head',
                children: [
                  el('span', { className: 'ui-move-row-name', text: m.name }),
                  el('span', {
                    className: 'ui-move-row-frame ui-mono-value',
                    text: `${m.startupFrames}f`,
                  }),
                ],
              }),
              el('div', {
                className: 'ui-move-row-sub',
                children: [
                  el('span', { className: 'ui-move-row-cmd', text: m.command }),
                  el('span', { className: 'ui-move-row-preview', text: isPreviewing ? '3D 試演中' : '▶ 試演' }),
                ],
              }),
              el('p', { className: 'ui-move-row-desc', text: m.description }),
            ],
          },
        );
      }),
    });
  };

  const renderFighterProfileBlock = (
    fighterId: FighterId,
    slot: PlayerSlot,
    label: string,
    includeMoves: boolean,
  ): DocumentFragment => {
    const frag = document.createDocumentFragment();
    const spec = ROSTER[fighterId];
    const isLocked = state.locked[slot];
    const isMirrorAlt =
      slot === 1 && !(data.mode === 'pve' && state.pveStep === 0) && state.cursors[0] === state.cursors[1];

    frag.append(
      el('div', {
        className: 'ui-dossier-head',
        attrs: { style: `--fighter-accent: ${spec.visual.palette.accent}` },
        children: [
          el('div', {
            className: 'ui-dossier-badges',
            children: [
              el('span', { className: `ui-slot-badge is-p${slot + 1}`, text: label }),
              el('span', { className: 'ui-badge', text: spec.role }),
              isLocked ? el('span', { className: 'ui-lock-badge', text: '已鎖定' }) : null,
              isMirrorAlt ? el('span', { className: 'ui-alt-badge', text: '異色塗裝' }) : null,
            ],
          }),
          el('h3', { className: 'ui-dossier-name', text: spec.name }),
          el('div', { className: 'ui-dossier-title', text: spec.title }),
        ],
      }),
      el('p', { className: 'ui-dossier-desc', text: spec.description }),
      renderStatBars(fighterId),
      el('div', {
        className: 'ui-mechanic-box',
        children: [
          el('div', { className: 'ui-mechanic-head', text: `專屬機制｜${spec.mechanic.name}` }),
          el('p', { text: spec.mechanic.description }),
        ],
      }),
    );

    if (includeMoves) {
      frag.append(
        el('div', { className: 'ui-section-caption', text: '招式表與滿氣必殺（點擊即時 3D 試演）' }),
        renderMoveList(fighterId, slot, slot, true),
      );
    }

    return frag;
  };

  const renderAll = (): void => {
    // 1. Header
    clearElement(headerBar);
    const modeDesc =
      data.mode === 'pvp'
        ? 'LOCAL PvP・雙方同時選角（P1: WASD+F/G｜P2: 方向鍵+K/L）'
        : state.pveStep === 0
          ? `PvE ${data.aiDifficulty === 'advanced' ? '進階 AI' : '基礎 AI'}・步驟 1/2：選擇你的職業`
          : `PvE ${data.aiDifficulty === 'advanced' ? '進階 AI' : '基礎 AI'}・步驟 2/2：選擇 CPU 對手`;

    headerBar.append(
      el('div', {
        className: 'ui-topbar-left',
        children: [
          button(
            data.mode === 'pve' && state.pveStep === 1 ? '← 重選自己' : '← 返回模式',
            'ui-btn ui-btn-ghost ui-btn-sm',
            () => {
              ctx.emit({ type: 'ui_sound', cue: 'back' });
              if (data.mode === 'pve' && state.pveStep === 1) {
                cancelSelectSlot(state, 1);
                emitPreview();
                renderAll();
              } else {
                ctx.emit({ type: 'back' });
              }
            },
            { onHover: hover },
          ),
          el('div', {
            children: [
              el('div', { className: 'ui-kicker', text: modeDesc }),
              el('h2', { className: 'ui-page-title', text: '選擇職業與 3D 裝備預覽' }),
            ],
          }),
        ],
      }),
      el('div', {
        className: 'ui-topbar-right',
        children: [
          button('完整出招表', 'ui-btn ui-btn-secondary ui-btn-sm', () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            ctx.openGuide('moves', state.cursors[state.focusedSlot]);
          }, { onHover: hover }),
          button('設定', 'ui-btn ui-btn-ghost ui-btn-sm', () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            ctx.openSettings();
          }, { onHover: hover }),
        ],
      }),
    );

    // 2. Left & Right Dossiers
    clearElement(leftPanel);
    clearElement(rightPanel);

    if (data.mode === 'pve' && state.pveStep === 0) {
      // PvE Step 1: Left shows P1 profile + stats + mechanic; Right shows full 8 moves with 3D pose preview
      leftPanel.appendChild(renderFighterProfileBlock(state.cursors[0], 0, 'P1 玩家', false));
      const p1Spec = ROSTER[state.cursors[0]];
      rightPanel.append(
        el('div', {
          className: 'ui-dossier-head',
          children: [
            el('div', { className: 'ui-kicker', text: 'INTERACTIVE 3D MOVE PREVIEW' }),
            el('h3', { className: 'ui-dossier-name', text: `${p1Spec.name}・招式與必殺技` }),
            el('div', { className: 'ui-dossier-title', text: '點擊任一招式即可在中央舞台播放 3D 動作' }),
          ],
        }),
        renderMoveList(state.cursors[0], 0, 0, false),
      );
    } else {
      // Dual display (PvE Step 2 or PvP)
      leftPanel.appendChild(renderFighterProfileBlock(state.cursors[0], 0, 'P1 玩家', true));
      rightPanel.appendChild(
        renderFighterProfileBlock(
          state.cursors[1],
          1,
          data.mode === 'pve' ? 'CPU 對手' : 'P2 玩家',
          true,
        ),
      );
    }

    // 3. Center Transparent 3D Showroom Window (nameplates anchored at bottom only)
    clearElement(centerStage);
    const p1Spec = ROSTER[state.cursors[0]];
    const p2Spec = ROSTER[state.cursors[1]];
    const soloView = data.mode === 'pve' && state.pveStep === 0;
    const mirrorMatch = !soloView && state.cursors[0] === state.cursors[1];

    const stagePlates = el('div', {
      className: `ui-showroom-plates ${soloView ? 'is-solo' : 'is-dual'}`,
      children: [
        el('div', {
          className: `ui-stage-plate is-p1 ${state.locked[0] ? 'is-locked' : ''}`,
          children: [
            el('span', { className: 'ui-plate-tag', text: state.locked[0] ? 'P1 · READY' : 'P1' }),
            el('strong', { text: p1Spec.name }),
          ],
        }),
        !soloView
          ? el('div', {
              className: `ui-stage-plate is-p2 ${state.locked[1] ? 'is-locked' : ''}`,
              children: [
                el('span', {
                  className: 'ui-plate-tag',
                  text: `${data.mode === 'pve' ? 'CPU' : 'P2'}${state.locked[1] ? ' · READY' : ''}${
                    mirrorMatch ? ' · 異色' : ''
                  }`,
                }),
                el('strong', { text: p2Spec.name }),
              ],
            })
          : null,
      ],
    });
    centerStage.appendChild(stagePlates);

    // 4. Bottom Roster Dock + Actions
    clearElement(bottomDock);
    const activeSlot: PlayerSlot =
      data.mode === 'pve' ? state.pveStep : !state.locked[0] ? 0 : 1;

    const cards = el('div', {
      className: 'ui-roster-cards',
      children: ROSTER_ORDER.map((id) => {
        const spec = ROSTER[id];
        const isP1 = state.cursors[0] === id;
        const isP2 = !soloView && state.cursors[1] === id;

        const card = el('div', {
          className: `ui-roster-card ${isP1 ? 'is-p1' : ''} ${isP2 ? 'is-p2' : ''}`,
          attrs: { style: `--card-accent: ${spec.visual.palette.accent}` },
          children: [
            el('div', {
              className: 'ui-roster-card-top',
              children: [
                el('strong', { text: spec.name }),
                el('div', {
                  className: 'ui-cursor-markers',
                  children: [
                    isP1
                      ? el('span', {
                          className: `ui-cursor-tag is-p1 ${state.locked[0] ? 'is-locked' : ''}`,
                          text: state.locked[0] ? 'P1 ✓' : 'P1',
                        })
                      : null,
                    isP2
                      ? el('span', {
                          className: `ui-cursor-tag is-p2 ${state.locked[1] ? 'is-locked' : ''}`,
                          text: `${data.mode === 'pve' ? 'CPU' : 'P2'}${state.locked[1] ? ' ✓' : ''}`,
                        })
                      : null,
                  ],
                }),
              ],
            }),
            el('div', {
              className: 'ui-roster-card-bottom',
              children: [
                el('span', { className: 'ui-roster-card-role', text: spec.role }),
                data.mode === 'pvp'
                  ? el('div', {
                      className: 'ui-pvp-pick-row',
                      children: [
                        button(
                          'P1',
                          `ui-mini-pick is-p1 ${isP1 ? 'is-active' : ''}`,
                          () => {
                            if (state.locked[0]) cancelSelectSlot(state, 0);
                            pickSelectFighter(state, 0, id);
                            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                            emitPreview();
                            renderAll();
                          },
                          { onHover: hover, attrs: { title: '設為 P1 角色' } },
                        ),
                        button(
                          'P2',
                          `ui-mini-pick is-p2 ${isP2 ? 'is-active' : ''}`,
                          () => {
                            if (state.locked[1]) cancelSelectSlot(state, 1);
                            pickSelectFighter(state, 1, id);
                            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
                            emitPreview();
                            renderAll();
                          },
                          { onHover: hover, attrs: { title: '設為 P2 角色' } },
                        ),
                      ],
                    })
                  : null,
              ],
            }),
          ],
        });

        card.addEventListener('click', (e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          if (pickSelectFighter(state, activeSlot, id)) {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            emitPreview();
            renderAll();
          }
        });
        card.addEventListener('mouseenter', hover);

        return card;
      }),
    });

    const dockActions = el('div', { className: 'ui-select-actions' });
    if (data.mode === 'pve' && state.pveStep === 0) {
      dockActions.append(
        button(
          '鎖定職業・選擇對手 →',
          'ui-btn ui-btn-primary',
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            confirmSelectSlot(state, 0);
            emitPreview({ slot: 0, pose: 'victory' });
            renderAll();
          },
          { onHover: hover },
        ),
      );
    } else if (data.mode === 'pve' && state.pveStep === 1) {
      dockActions.append(
        button(
          '隨機對手',
          'ui-btn ui-btn-secondary',
          () => {
            const picked = pickRandomFighter(state.cursors[1], Math.random());
            pickSelectFighter(state, 1, picked);
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            emitPreview();
            renderAll();
          },
          { onHover: hover },
        ),
        button(
          '確認陣容・前往選場地 →',
          'ui-btn ui-btn-primary',
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            confirmSelectSlot(state, 1);
            confirmAndProceed();
          },
          { onHover: hover },
        ),
      );
    } else {
      // PvP
      dockActions.append(
        button(
          state.locked[0] ? 'P1 解除鎖定 (G)' : 'P1 鎖定角色 (F)',
          `ui-btn ${state.locked[0] ? 'ui-btn-secondary' : 'ui-btn-accent'}`,
          () => {
            ctx.emit({ type: 'ui_sound', cue: state.locked[0] ? 'back' : 'confirm' });
            if (state.locked[0]) {
              cancelSelectSlot(state, 0);
              emitPreview();
            } else {
              const res = confirmSelectSlot(state, 0);
              if (res.ready) {
                confirmAndProceed();
                return;
              }
              emitPreview({ slot: 0, pose: 'victory' });
            }
            renderAll();
          },
          { onHover: hover },
        ),
        button(
          state.locked[1] ? 'P2 解除鎖定 (L)' : 'P2 鎖定角色 (K)',
          `ui-btn ${state.locked[1] ? 'ui-btn-secondary' : 'ui-btn-accent'}`,
          () => {
            ctx.emit({ type: 'ui_sound', cue: state.locked[1] ? 'back' : 'confirm' });
            if (state.locked[1]) {
              cancelSelectSlot(state, 1);
              emitPreview();
            } else {
              const res = confirmSelectSlot(state, 1);
              if (res.ready) {
                confirmAndProceed();
                return;
              }
              emitPreview({ slot: 1, pose: 'victory' });
            }
            renderAll();
          },
          { onHover: hover },
        ),
        button(
          '確認雙方並選場地 →',
          'ui-btn ui-btn-primary',
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            state.locked[0] = true;
            state.locked[1] = true;
            confirmAndProceed();
          },
          { onHover: hover },
        ),
      );
    }

    bottomDock.append(cards, dockActions);
    ctx.onLayoutChange?.();
  };

  const middle = el('div', {
    className: 'ui-select-middle',
    children: [leftPanel, centerStage, rightPanel],
  });
  root.append(headerBar, middle, bottomDock);

  // 初始化即送出 3D 展示台預覽
  emitPreview();
  renderAll();

  return {
    element: root,
    getHighlightedFighters: () =>
      data.mode === 'pve' && state.pveStep === 0
        ? [state.cursors[0]]
        : [state.cursors[0], state.cursors[1]],
    handleEscape() {
      if (data.mode === 'pve' && state.pveStep === 1) {
        ctx.emit({ type: 'ui_sound', cue: 'back' });
        cancelSelectSlot(state, 1);
        emitPreview();
        renderAll();
        return true;
      }
      return false;
    },
    handleKeyDown(event) {
      const code = event.code;
      if (data.mode === 'pve') {
        const slot: PlayerSlot = state.pveStep;
        if (code === 'ArrowRight' || code === 'KeyD') {
          if (moveSelectCursor(state, slot, 1)) {
            ctx.emit({ type: 'ui_sound', cue: 'hover' });
            emitPreview();
            renderAll();
          }
          return true;
        }
        if (code === 'ArrowLeft' || code === 'KeyA') {
          if (moveSelectCursor(state, slot, -1)) {
            ctx.emit({ type: 'ui_sound', cue: 'hover' });
            emitPreview();
            renderAll();
          }
          return true;
        }
        if (code === 'KeyR' && state.pveStep === 1) {
          if (event.repeat) return true;
          const picked = pickRandomFighter(state.cursors[1], Math.random());
          pickSelectFighter(state, 1, picked);
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          emitPreview();
          renderAll();
          return true;
        }
        if (code === 'Enter' || code === 'Space' || code === 'KeyF' || code === 'KeyJ') {
          if (event.repeat) return true;
          ctx.emit({ type: 'ui_sound', cue: 'confirm' });
          const res = confirmSelectSlot(state, slot);
          if (res.ready) {
            confirmAndProceed();
          } else {
            emitPreview({ slot, pose: 'victory' });
            renderAll();
          }
          return true;
        }
        if (code === 'KeyG' || code === 'Backspace') {
          if (event.repeat) return true;
          const res = cancelSelectSlot(state, slot);
          ctx.emit({ type: 'ui_sound', cue: 'back' });
          if (res.shouldBack) {
            ctx.emit({ type: 'back' });
          } else {
            emitPreview();
            renderAll();
          }
          return true;
        }
        return false;
      }

      // Local PvP: P1 WASD + F/G; P2 Arrow + K/L
      if (code === 'KeyA' || code === 'KeyW') {
        if (moveSelectCursor(state, 0, -1)) {
          ctx.emit({ type: 'ui_sound', cue: 'hover' });
          emitPreview();
          renderAll();
        }
        return true;
      }
      if (code === 'KeyD' || code === 'KeyS') {
        if (moveSelectCursor(state, 0, 1)) {
          ctx.emit({ type: 'ui_sound', cue: 'hover' });
          emitPreview();
          renderAll();
        }
        return true;
      }
      if (code === 'KeyF') {
        if (event.repeat) return true;
        const res = confirmSelectSlot(state, 0);
        if (res.changed) ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        if (res.ready) {
          confirmAndProceed();
        } else if (res.changed) {
          emitPreview({ slot: 0, pose: 'victory' });
          renderAll();
        }
        return true;
      }
      if (code === 'KeyG') {
        if (event.repeat) return true;
        const res = cancelSelectSlot(state, 0);
        if (res.changed) {
          ctx.emit({ type: 'ui_sound', cue: 'back' });
          emitPreview();
          renderAll();
        }
        return true;
      }

      if (code === 'ArrowLeft' || code === 'ArrowUp') {
        if (moveSelectCursor(state, 1, -1)) {
          ctx.emit({ type: 'ui_sound', cue: 'hover' });
          emitPreview();
          renderAll();
        }
        return true;
      }
      if (code === 'ArrowRight' || code === 'ArrowDown') {
        if (moveSelectCursor(state, 1, 1)) {
          ctx.emit({ type: 'ui_sound', cue: 'hover' });
          emitPreview();
          renderAll();
        }
        return true;
      }
      if (code === 'KeyK') {
        if (event.repeat) return true;
        const res = confirmSelectSlot(state, 1);
        if (res.changed) ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        if (res.ready) {
          confirmAndProceed();
        } else if (res.changed) {
          emitPreview({ slot: 1, pose: 'victory' });
          renderAll();
        }
        return true;
      }
      if (code === 'KeyL') {
        if (event.repeat) return true;
        const res = cancelSelectSlot(state, 1);
        if (res.changed) {
          ctx.emit({ type: 'ui_sound', cue: 'back' });
          emitPreview();
          renderAll();
        }
        return true;
      }

      return false;
    },
  };
}
