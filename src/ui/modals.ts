/**
 * 共用彈窗元件：系統設定（音量／靜音／畫質／手把順序）與操作教學／出招表。
 * 主選單、模式選單、選角與戰鬥暫停皆可開啟，關閉後回到原畫面。
 * 狀態同步（syncSettings / syncInputStatus）一律就地更新既有 DOM，不重建元件以避免中斷滑桿拖曳。
 */

import { ROSTER, ROSTER_ORDER } from '../data/roster';
import type { GameSettings, InputStatus, UiIntent } from '../game/contracts';
import type { QualityTier } from '../types/assets';
import type { FighterId } from '../types/combat';
import { button, clearElement, el, setTextIfChanged } from './dom';
import { buildControlBindingRows, buildFighterMoveRows, FIGHTER_STAT_LABELS } from './format';

export interface ModalHostContext {
  emit(intent: UiIntent): void;
  getSettings(): Readonly<GameSettings>;
  getInputStatus(): InputStatus;
  getHighlightedFighters(): readonly FighterId[];
}

export interface ModalController {
  readonly element: HTMLElement;
  isOpen(): boolean;
  openSettings(): void;
  openGuide(initialTab?: 'controls' | 'moves' | 'rules', focusFighter?: FighterId): void;
  close(): void;
  syncSettings(settings: Readonly<GameSettings>): void;
  syncInputStatus(status: InputStatus): void;
}

const QUALITY_OPTIONS: readonly { readonly value: QualityTier; readonly label: string; readonly hint: string }[] = [
  { value: 'low', label: '低', hint: '優先流暢度・較低陰影與粒子數' },
  { value: 'medium', label: '中', hint: '筆電均衡建議配置' },
  { value: 'high', label: '高', hint: '高解析陰影與完整環境粒子' },
];

interface SettingsDomRefs {
  readonly volSlider: HTMLInputElement;
  readonly volValue: HTMLElement;
  readonly muteBtn: HTMLButtonElement;
  readonly qualitySub: HTMLElement;
  readonly qualityButtons: ReadonlyMap<QualityTier, HTMLButtonElement>;
  readonly gpSub: HTMLElement;
  readonly gpButtons: ReadonlyMap<'p1_first' | 'p2_first', HTMLButtonElement>;
}

interface GuideControlsDomRefs {
  readonly p1Span: HTMLElement;
  readonly p2Span: HTMLElement;
  readonly gpSpan: HTMLElement;
}

function formatGamepadSummary(status: InputStatus): string {
  return status.gamepads.length > 0
    ? `目前偵測到 ${status.gamepads.length} 支手把：${status.gamepads
        .map((g) => `#${g.index + 1} ${g.id}`)
        .join('；')}`
    : '目前未偵測到遊戲手把（插入後按任意鍵即可自動識別）。';
}

export function createModalController(ctx: ModalHostContext): ModalController {
  const backdrop = el('div', {
    className: 'ui-modal-backdrop is-hidden',
    attrs: { role: 'dialog', 'aria-modal': 'true' },
  });
  const dialog = el('div', { className: 'ui-modal-dialog' });
  backdrop.appendChild(dialog);

  let mode: 'none' | 'settings' | 'guide' = 'none';
  let guideTab: 'controls' | 'moves' | 'rules' = 'controls';
  let guideFighter: FighterId = 'chef';
  let settingsRefs: SettingsDomRefs | null = null;
  let guideControlsRefs: GuideControlsDomRefs | null = null;

  const playHover = (): void => ctx.emit({ type: 'ui_sound', cue: 'hover' });

  const close = (): void => {
    if (mode === 'none') return;
    mode = 'none';
    settingsRefs = null;
    guideControlsRefs = null;
    backdrop.classList.add('is-hidden');
    clearElement(dialog);
  };

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) {
      ctx.emit({ type: 'ui_sound', cue: 'back' });
      close();
    }
  });

  const applySettingsInPlace = (settings: Readonly<GameSettings>): void => {
    if (!settingsRefs) return;
    const volPct = Math.round(settings.masterVolume * 100);
    if (typeof document === 'undefined' || document.activeElement !== settingsRefs.volSlider) {
      if (settingsRefs.volSlider.value !== String(volPct)) {
        settingsRefs.volSlider.value = String(volPct);
      }
    }
    setTextIfChanged(settingsRefs.volValue, settings.muted ? '已靜音' : `${volPct}%`);
    setTextIfChanged(settingsRefs.muteBtn, settings.muted ? '取消靜音' : '靜音');
    settingsRefs.muteBtn.classList.toggle('ui-btn-accent', settings.muted);
    settingsRefs.muteBtn.classList.toggle('ui-btn-secondary', !settings.muted);

    for (const [tier, btn] of settingsRefs.qualityButtons) {
      btn.classList.toggle('is-active', settings.quality === tier);
    }
    const hint = QUALITY_OPTIONS.find((q) => q.value === settings.quality)?.hint ?? '';
    setTextIfChanged(settingsRefs.qualitySub, `${hint}（下一場戰鬥載入時生效）`);

    for (const [order, btn] of settingsRefs.gpButtons) {
      btn.classList.toggle('is-active', settings.gamepadOrder === order);
    }
  };

  const applyInputStatusInPlace = (status: InputStatus): void => {
    if (settingsRefs) {
      setTextIfChanged(settingsRefs.gpSub, formatGamepadSummary(status));
    }
    if (guideControlsRefs) {
      setTextIfChanged(guideControlsRefs.p1Span, `P1 來源：${status.players[0].label}`);
      setTextIfChanged(guideControlsRefs.p2Span, `P2 來源：${status.players[1].label}`);
      setTextIfChanged(
        guideControlsRefs.gpSpan,
        status.gamepads.length > 0
          ? `手把已連線：${status.gamepads.length} 支`
          : '手把：未連線',
      );
    }
  };

  const mountSettings = (): void => {
    clearElement(dialog);
    guideControlsRefs = null;
    const settings = ctx.getSettings();
    const volPct = Math.round(settings.masterVolume * 100);

    const header = el('div', {
      className: 'ui-modal-header',
      children: [
        el('div', {
          children: [
            el('div', { className: 'ui-kicker', text: 'SYSTEM SETTINGS' }),
            el('h2', { className: 'ui-modal-title', text: '系統設定' }),
          ],
        }),
        button('關閉', 'ui-btn ui-btn-ghost ui-btn-sm', () => {
          ctx.emit({ type: 'ui_sound', cue: 'back' });
          close();
        }, { onHover: playHover }),
      ],
    });

    const volValue = el('span', {
      className: 'ui-mono-value',
      text: settings.muted ? '已靜音' : `${volPct}%`,
    });
    const volSlider = el('input', {
      className: 'ui-range',
      attrs: {
        type: 'range',
        min: '0',
        max: '100',
        step: '1',
        value: String(volPct),
        'aria-label': '主音量',
      },
    });
    volSlider.addEventListener('input', () => {
      const nextVol = Number(volSlider.value) / 100;
      setTextIfChanged(volValue, `${Math.round(nextVol * 100)}%`);
      ctx.emit({
        type: 'update_settings',
        settings: { masterVolume: nextVol, muted: false },
      });
    });

    const muteBtn = button(
      settings.muted ? '取消靜音' : '靜音',
      `ui-btn ui-btn-sm ${settings.muted ? 'ui-btn-accent' : 'ui-btn-secondary'}`,
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        ctx.emit({
          type: 'update_settings',
          settings: { muted: !ctx.getSettings().muted },
        });
      },
      { onHover: playHover },
    );

    const qualityButtons = new Map<QualityTier, HTMLButtonElement>();
    const qualityGroup = el('div', {
      className: 'ui-segmented',
      children: QUALITY_OPTIONS.map((opt) => {
        const btn = button(
          opt.label,
          `ui-seg-btn ${settings.quality === opt.value ? 'is-active' : ''}`,
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            ctx.emit({ type: 'update_settings', settings: { quality: opt.value } });
          },
          { onHover: playHover, attrs: { title: opt.hint } },
        );
        qualityButtons.set(opt.value, btn);
        return btn;
      }),
    });

    const selectedQualityHint =
      QUALITY_OPTIONS.find((q) => q.value === settings.quality)?.hint ?? '';
    const qualitySub = el('div', {
      className: 'ui-setting-sub',
      text: `${selectedQualityHint}（下一場戰鬥載入時生效）`,
    });

    const gpButtons = new Map<'p1_first' | 'p2_first', HTMLButtonElement>();
    const gpP1Btn = button(
      '第 1 支手把 → P1',
      `ui-seg-btn ${settings.gamepadOrder === 'p1_first' ? 'is-active' : ''}`,
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        ctx.emit({ type: 'update_settings', settings: { gamepadOrder: 'p1_first' } });
      },
      { onHover: playHover },
    );
    const gpP2Btn = button(
      '第 1 支手把 → P2',
      `ui-seg-btn ${settings.gamepadOrder === 'p2_first' ? 'is-active' : ''}`,
      () => {
        ctx.emit({ type: 'ui_sound', cue: 'confirm' });
        ctx.emit({ type: 'update_settings', settings: { gamepadOrder: 'p2_first' } });
      },
      { onHover: playHover },
    );
    gpButtons.set('p1_first', gpP1Btn);
    gpButtons.set('p2_first', gpP2Btn);
    const gamepadGroup = el('div', {
      className: 'ui-segmented',
      children: [gpP1Btn, gpP2Btn],
    });

    const gpSub = el('div', {
      className: 'ui-setting-sub',
      text: formatGamepadSummary(ctx.getInputStatus()),
    });

    const body = el('div', {
      className: 'ui-modal-body ui-settings-body',
      children: [
        el('div', {
          className: 'ui-setting-row',
          children: [
            el('div', {
              className: 'ui-setting-label-group',
              children: [
                el('div', { className: 'ui-setting-label', text: '主音量與靜音' }),
                el('div', { className: 'ui-setting-sub', text: '離線 Web Audio 合成音效音量' }),
              ],
            }),
            el('div', {
              className: 'ui-setting-control ui-volume-control',
              children: [volSlider, volValue, muteBtn],
            }),
          ],
        }),
        el('div', {
          className: 'ui-setting-row',
          children: [
            el('div', {
              className: 'ui-setting-label-group',
              children: [
                el('div', { className: 'ui-setting-label', text: '3D 畫質等級' }),
                qualitySub,
              ],
            }),
            el('div', { className: 'ui-setting-control', children: [qualityGroup] }),
          ],
        }),
        el('div', {
          className: 'ui-setting-row',
          children: [
            el('div', {
              className: 'ui-setting-label-group',
              children: [
                el('div', { className: 'ui-setting-label', text: '手把指派順序' }),
                gpSub,
              ],
            }),
            el('div', { className: 'ui-setting-control', children: [gamepadGroup] }),
          ],
        }),
      ],
    });

    settingsRefs = {
      volSlider,
      volValue,
      muteBtn,
      qualitySub,
      qualityButtons,
      gpSub,
      gpButtons,
    };

    dialog.append(header, body);
  };

  const renderGuideControlsTab = (): HTMLElement => {
    const rows = buildControlBindingRows();
    const inputStatus = ctx.getInputStatus();

    const p1Span = el('span', { text: `P1 來源：${inputStatus.players[0].label}` });
    const p2Span = el('span', { text: `P2 來源：${inputStatus.players[1].label}` });
    const gpSpan = el('span', {
      text:
        inputStatus.gamepads.length > 0
          ? `手把已連線：${inputStatus.gamepads.length} 支`
          : '手把：未連線',
    });
    guideControlsRefs = { p1Span, p2Span, gpSpan };

    const table = el('table', {
      className: 'ui-binding-table',
      children: [
        el('thead', {
          children: [
            el('tr', {
              children: [
                el('th', { text: '指令動作' }),
                el('th', { text: '單人鍵盤 (PvE)' }),
                el('th', { text: '雙人 P1（左區）' }),
                el('th', { text: '雙人 P2（右區）' }),
                el('th', { text: '手把（標準配置）' }),
              ],
            }),
          ],
        }),
        el('tbody', {
          children: rows.map((row) =>
            el('tr', {
              children: [
                el('td', { className: 'is-action', text: row.action }),
                el('td', { children: [el('kbd', { className: 'ui-kbd', text: row.solo })] }),
                el('td', { children: [el('kbd', { className: 'ui-kbd', text: row.splitP1 })] }),
                el('td', { children: [el('kbd', { className: 'ui-kbd', text: row.splitP2 })] }),
                el('td', { children: [el('kbd', { className: 'ui-kbd is-gp', text: row.gamepad })] }),
              ],
            }),
          ),
        }),
      ],
    });

    return el('div', {
      className: 'ui-guide-section',
      children: [
        el('div', {
          className: 'ui-info-strip',
          children: [p1Span, p2Span, gpSpan],
        }),
        el('div', { className: 'ui-table-scroll', children: [table] }),
        el('p', {
          className: 'ui-tip-note',
          text: '提示：單鍵盤雙人分區以 U / J / M 欄分隔互不重疊；若筆電鍵盤同時按多鍵出現鬼鍵漏觸發，建議 Local PvP 時至少一方連接瀏覽器支援的標準手把。',
        }),
      ],
    });
  };

  const renderGuideMovesTab = (): HTMLElement => {
    guideControlsRefs = null;
    const highlighted = ctx.getHighlightedFighters();
    const spec = ROSTER[guideFighter];
    const inputStatus = ctx.getInputStatus();
    const layout = inputStatus.players[0].keyboardLayoutId ?? 'solo';
    const hasGp = inputStatus.gamepads.length > 0;
    const moves = buildFighterMoveRows(guideFighter, layout, hasGp);

    const fighterTabs = el('div', {
      className: 'ui-fighter-tabs',
      children: ROSTER_ORDER.map((id) => {
        const f = ROSTER[id];
        const inMatch = highlighted.includes(id);
        return button(
          `${f.name}${inMatch ? ' ★' : ''}`,
          `ui-pill-tab ${guideFighter === id ? 'is-active' : ''}`,
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            guideFighter = id;
            renderGuide();
          },
          { onHover: playHover },
        );
      }),
    });

    const mechanicBox = el('div', {
      className: 'ui-guide-mechanic',
      children: [
        el('div', {
          className: 'ui-guide-fighter-head',
          children: [
            el('div', {
              children: [
                el('strong', { text: `${spec.name}・${spec.title}` }),
                el('span', { className: 'ui-badge', text: spec.role }),
              ],
            }),
            el('div', {
              className: 'ui-mini-stats',
              children: FIGHTER_STAT_LABELS.map((s) =>
                el('span', { text: `${s.label} ${spec.stats[s.key]}/5` }),
              ),
            }),
          ],
        }),
        el('div', {
          className: 'ui-mechanic-callout',
          children: [
            el('span', { className: 'ui-mechanic-tag', text: `專屬機制｜${spec.mechanic.name}` }),
            el('span', { text: spec.mechanic.description }),
          ],
        }),
      ],
    });

    const moveList = el('div', {
      className: 'ui-guide-move-list',
      children: moves.map((m) =>
        el('div', {
          className: `ui-guide-move-card ${m.isUltimate ? 'is-ultimate' : ''}`,
          children: [
            el('div', {
              className: 'ui-move-top',
              children: [
                el('div', {
                  className: 'ui-move-title-group',
                  children: [
                    el('span', { className: 'ui-move-name', text: m.name }),
                    el('span', { className: 'ui-move-cmd', text: m.command }),
                  ],
                }),
                el('div', {
                  className: 'ui-move-meta',
                  children: [
                    el('kbd', { className: 'ui-kbd', text: m.keyHint }),
                    el('span', {
                      className: 'ui-frame-pill',
                      text: `發生 ${m.startupFrames}f / 總幀 ${m.totalFrames}f`,
                    }),
                    m.meterCost > 0
                      ? el('span', { className: 'ui-meter-pill', text: `消耗滿氣 ${m.meterCost}` })
                      : null,
                  ],
                }),
              ],
            }),
            el('p', { className: 'ui-move-desc', text: m.description }),
            el('div', {
              className: 'ui-move-tags',
              children: [
                el('span', { className: 'ui-tag', text: `段數 ${m.hitCount}` }),
                m.reachMeters > 0
                  ? el('span', { className: 'ui-tag', text: `距離 ${m.reachMeters.toFixed(1)}m` })
                  : null,
                ...m.tagLabels.map((t) => el('span', { className: 'ui-tag is-accent', text: t })),
              ],
            }),
          ],
        }),
      ),
    });

    return el('div', {
      className: 'ui-guide-section',
      children: [fighterTabs, mechanicBox, moveList],
    });
  };

  const renderGuideRulesTab = (): HTMLElement => {
    guideControlsRefs = null;
    const cards: readonly { readonly title: string; readonly body: string }[] = [
      {
        title: '三戰兩勝（BO3）與倒數計時',
        body: '每回合限時 60 秒，先贏得 2 回合者獲勝。體力歸零即 K.O.；時間歸零時由剩餘血量較高者勝出。',
      },
      {
        title: '360° 自由走位與單一鎖定鏡頭',
        body: '移動方向以目前鏡頭視角為基準，角色自動鎖定面向對手。競技場為半徑 12m 平坦圓形，被擊飛撞擊邊界會觸發彈牆硬直。',
      },
      {
        title: '防禦耐久與破防',
        body: '按住防禦鍵可擋下正面攻擊並減少傷害，但會消耗防禦值；防禦值歸零將進入「破防」硬直，防禦值會在未受壓迫時緩慢恢復。',
      },
      {
        title: '起身保護與連段系統',
        body: '倒地起身的瞬間附帶短暫無敵保護，避免無限壓起身。連續命中 2 段以上會顯示連段數與累計傷害。',
      },
      {
        title: '氣量與滿氣必殺技',
        body: '攻擊命中、成功防禦與受擊皆會累積下方氣條；氣量達 100% 滿氣時可按下必殺技鍵施放專屬高張力終結技。',
      },
    ];

    return el('div', {
      className: 'ui-guide-section ui-rules-grid',
      children: cards.map((card) =>
        el('div', {
          className: 'ui-rule-card',
          children: [
            el('h3', { text: card.title }),
            el('p', { text: card.body }),
          ],
        }),
      ),
    });
  };

  const renderGuide = (): void => {
    clearElement(dialog);
    settingsRefs = null;
    const header = el('div', {
      className: 'ui-modal-header',
      children: [
        el('div', {
          children: [
            el('div', { className: 'ui-kicker', text: 'COMBAT MANUAL & MOVE LIST' }),
            el('h2', { className: 'ui-modal-title', text: '操作教學與出招表' }),
          ],
        }),
        button('關閉', 'ui-btn ui-btn-ghost ui-btn-sm', () => {
          ctx.emit({ type: 'ui_sound', cue: 'back' });
          close();
        }, { onHover: playHover }),
      ],
    });

    const tabs = el('div', {
      className: 'ui-modal-tabs',
      children: [
        button(
          '鍵位與手把配置',
          `ui-tab-btn ${guideTab === 'controls' ? 'is-active' : ''}`,
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            guideTab = 'controls';
            renderGuide();
          },
          { onHover: playHover },
        ),
        button(
          '4 職業出招表與機制',
          `ui-tab-btn ${guideTab === 'moves' ? 'is-active' : ''}`,
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            guideTab = 'moves';
            renderGuide();
          },
          { onHover: playHover },
        ),
        button(
          '核心戰鬥規則',
          `ui-tab-btn ${guideTab === 'rules' ? 'is-active' : ''}`,
          () => {
            ctx.emit({ type: 'ui_sound', cue: 'confirm' });
            guideTab = 'rules';
            renderGuide();
          },
          { onHover: playHover },
        ),
      ],
    });

    const content =
      guideTab === 'controls'
        ? renderGuideControlsTab()
        : guideTab === 'moves'
          ? renderGuideMovesTab()
          : renderGuideRulesTab();

    const body = el('div', {
      className: 'ui-modal-body ui-guide-body',
      children: [tabs, content],
    });

    dialog.append(header, body);
  };

  return {
    element: backdrop,
    isOpen: () => mode !== 'none',
    openSettings() {
      mode = 'settings';
      backdrop.classList.remove('is-hidden');
      mountSettings();
    },
    openGuide(initialTab = 'controls', focusFighter) {
      mode = 'guide';
      guideTab = initialTab;
      const highlighted = ctx.getHighlightedFighters();
      guideFighter = focusFighter ?? highlighted[0] ?? 'chef';
      backdrop.classList.remove('is-hidden');
      renderGuide();
    },
    close,
    syncSettings(next) {
      if (mode === 'settings') applySettingsInPlace(next);
    },
    syncInputStatus(status) {
      applyInputStatusInPlace(status);
    },
  };
}
