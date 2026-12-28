import { describe, expect, it } from 'vitest';
import { ROSTER, ROSTER_ORDER } from '../../src/data/roster';
import { STAGE_ORDER } from '../../src/data/stages';
import {
  ATTACK_ACTION_STATES,
  COMBAT_BASELINE,
  FIGHTER_IDS,
  STATUS_EFFECT_KINDS,
} from '../../src/types/combat';
import {
  DEFAULT_GAMEPAD_LAYOUT,
  DEFAULT_KEYBOARD_LAYOUTS,
  INPUT_BUTTONS,
  STANDARD_GAMEPAD_BUTTON,
} from '../../src/types/input';
import {
  buildControlBindingRows,
  buildFighterMoveRows,
  buildLoadingTips,
  formatCooldownSeconds,
  formatGamepadButton,
  formatKeyCode,
  formatKeyList,
  formatMoveListTabLabel,
  formatRoundEndReason,
  formatRoundTimer,
  formatTitleSubtitle,
  formatUltimateReadyLabel,
  getKeyHintForButton,
  LOADING_TIPS,
  STATUS_META,
  TOUCH_BUTTON_SHORT_LABELS,
} from '../../src/ui/format';

describe('ui/format', () => {
  it('formats KeyboardEvent.code into concise readable labels', () => {
    expect(formatKeyCode('KeyW')).toBe('W');
    expect(formatKeyCode('Digit1')).toBe('1');
    expect(formatKeyCode('ArrowUp')).toBe('↑');
    expect(formatKeyCode('Space')).toBe('空白鍵');
    expect(formatKeyCode('ShiftLeft')).toBe('左 Shift');
    expect(formatKeyCode('Semicolon')).toBe(';');
    expect(formatKeyCode('Comma')).toBe(',');
    expect(formatKeyCode('Period')).toBe('.');
    expect(formatKeyCode('Slash')).toBe('/');
    expect(formatKeyList(['KeyF', 'KeyJ'])).toBe('F / J');
    expect(formatKeyList([])).toBe('—');
  });

  it('formats standard gamepad button indices consistently with contract', () => {
    expect(formatGamepadButton(STANDARD_GAMEPAD_BUTTON.X)).toContain('X');
    expect(formatGamepadButton(STANDARD_GAMEPAD_BUTTON.RS)).toBe('R3');
    expect(formatGamepadButton(STANDARD_GAMEPAD_BUTTON.START)).toBe('Start');
    expect(formatGamepadButton(99)).toBe('Btn 99');
  });

  it('builds complete control rows aligned with DEFAULT_KEYBOARD_LAYOUTS and DEFAULT_GAMEPAD_LAYOUT', () => {
    const rows = buildControlBindingRows();
    // 1 movement + 9 combat buttons + 1 pause = 11 rows
    expect(rows.length).toBe(11);

    const ultimateRow = rows.find((r) => r.action.includes('必殺技'));
    expect(ultimateRow).toBeDefined();
    expect(ultimateRow?.solo).toBe(formatKeyList(DEFAULT_KEYBOARD_LAYOUTS.solo.buttons.ultimate));
    expect(ultimateRow?.splitP1).toBe(formatKeyList(DEFAULT_KEYBOARD_LAYOUTS.split_p1.buttons.ultimate));
    expect(ultimateRow?.splitP2).toBe(formatKeyList(DEFAULT_KEYBOARD_LAYOUTS.split_p2.buttons.ultimate));
    expect(ultimateRow?.gamepad).toBe(formatGamepadButton(DEFAULT_GAMEPAD_LAYOUT.buttons.ultimate[0] ?? 11));
  });

  it('produces keyboard, gamepad, and touch hints for combat buttons', () => {
    expect(getKeyHintForButton('ultimate', 'solo', false)).toBe(';');
    expect(getKeyHintForButton('ultimate', 'split_p1', false)).toBe('B');
    expect(getKeyHintForButton('ultimate', 'split_p2', false)).toBe(',');
    expect(getKeyHintForButton('ultimate', 'solo', true)).toBe('; · R3');
    expect(getKeyHintForButton('ultimate', null, true)).toBe('R3');
    expect(getKeyHintForButton('ultimate', null, false, true)).toBe('觸控「必殺」');
    expect(getKeyHintForButton('ultimate', 'solo', false, true)).toBe('觸控「必殺」 · ;');
    expect(getKeyHintForButton('light', 'solo', true, true)).toContain('觸控「輕攻」');
  });

  it('provides concise non-empty touch short labels for every combat button and formats ultimate HUD hint', () => {
    const labels = INPUT_BUTTONS.map((btn) => TOUCH_BUTTON_SHORT_LABELS[btn]);
    expect(labels.every((label) => label.length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(INPUT_BUTTONS.length);

    expect(
      formatUltimateReadyLabel({ controller: 'ai', keyboardLayoutId: null, gamepadIndex: null }),
    ).toBe('必殺就緒 MAX');
    expect(
      formatUltimateReadyLabel({ controller: 'remote', keyboardLayoutId: null, gamepadIndex: null }),
    ).toBe('必殺就緒 MAX');
    expect(
      formatUltimateReadyLabel({
        controller: 'human',
        keyboardLayoutId: 'solo',
        gamepadIndex: null,
        touch: false,
      }),
    ).toBe('必殺就緒 · ;');
    expect(
      formatUltimateReadyLabel({
        controller: 'human',
        keyboardLayoutId: 'solo',
        gamepadIndex: null,
        touch: true,
      }),
    ).toBe('必殺就緒 · 必殺鍵');
    expect(
      formatUltimateReadyLabel({
        controller: 'human',
        keyboardLayoutId: 'solo',
        gamepadIndex: 0,
        touch: true,
      }),
    ).toBe('必殺就緒 · 必殺鍵 / R3');
  });

  it('formats round timer frames with ceil rounding and urgent threshold at 10s', () => {
    expect(formatRoundTimer(3600)).toEqual({ seconds: 60, text: '60', urgent: false });
    expect(formatRoundTimer(601)).toEqual({ seconds: 11, text: '11', urgent: false });
    expect(formatRoundTimer(600)).toEqual({ seconds: 10, text: '10', urgent: true });
    expect(formatRoundTimer(1)).toEqual({ seconds: 1, text: '01', urgent: true });
    expect(formatRoundTimer(0)).toEqual({ seconds: 0, text: '00', urgent: true });
    expect(formatRoundTimer(-12)).toEqual({ seconds: 0, text: '00', urgent: true });
    expect(formatRoundTimer(Number.NaN)).toEqual({ seconds: 0, text: '00', urgent: true });
  });

  it('formats cooldown seconds and round end reasons', () => {
    expect(formatCooldownSeconds(300)).toBe('5.0s');
    expect(formatCooldownSeconds(90)).toBe('1.5s');
    expect(formatCooldownSeconds(-10)).toBe('0.0s');
    expect(formatRoundEndReason('ko')).toBe('K.O.');
    expect(formatRoundEndReason('double_ko')).toContain('K.O.');
    expect(formatRoundEndReason('timeout')).toContain('時間');
  });

  it('builds 8 move rows with core frame data for all 12 fighters (including optional touch hint)', () => {
    expect(FIGHTER_IDS.length).toBe(12);
    for (const fighterId of FIGHTER_IDS) {
      const rows = buildFighterMoveRows(fighterId, 'solo', false);
      expect(rows.length).toBe(ATTACK_ACTION_STATES.length);
      for (const row of rows) {
        expect(row.name.length).toBeGreaterThan(0);
        expect(row.startupFrames).toBeGreaterThan(0);
        expect(row.totalFrames).toBeGreaterThanOrEqual(row.startupFrames);
        if (row.isUltimate) {
          expect(row.meterCost).toBe(COMBAT_BASELINE.ultimateMeterCost);
        }
      }
      const touchRows = buildFighterMoveRows(fighterId, 'solo', false, true);
      expect(touchRows.every((row) => row.keyHint.includes('觸控'))).toBe(true);
    }
  });

  it('defines distinct tones and labels in STATUS_META for all 6 combat status effects', () => {
    expect(STATUS_EFFECT_KINDS.length).toBe(6);
    const tones = new Set<string>();
    for (const kind of STATUS_EFFECT_KINDS) {
      const meta = STATUS_META[kind];
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.short.length).toBeGreaterThan(0);
      tones.add(meta.tone);
    }
    expect(tones.size).toBe(STATUS_EFFECT_KINDS.length);
    expect(STATUS_META.chill_slow).toEqual({ label: '低溫緩速', short: '緩速', tone: 'chill' });
    expect(STATUS_META.fortify).toEqual({ label: '防禦強化', short: '減傷', tone: 'fortify' });
  });

  it('generates data-driven title subtitle, move-list tab label, and loading tips covering all 12 fighters & 12 stages', () => {
    const sub = formatTitleSubtitle();
    expect(sub).toContain(`${ROSTER_ORDER.length} 位`);
    expect(sub).toContain(`${STAGE_ORDER.length} 張`);
    expect(sub).not.toContain('四位');
    expect(formatTitleSubtitle(16, 14)).toContain('16 位');
    expect(formatTitleSubtitle(16, 14)).toContain('14 張');

    const tabLabel = formatMoveListTabLabel();
    expect(tabLabel).toBe(`${ROSTER_ORDER.length} 職業出招表與機制`);
    expect(formatMoveListTabLabel(16)).toBe('16 職業出招表與機制');

    expect(LOADING_TIPS.length).toBeGreaterThanOrEqual(ROSTER_ORDER.length + 2);
    expect(LOADING_TIPS.some((tip) => tip.includes(`${ROSTER_ORDER.length} 位`) && tip.includes(`${STAGE_ORDER.length} 張`))).toBe(true);
    for (const fighterId of ROSTER_ORDER) {
      const name = ROSTER[fighterId].name;
      expect(
        LOADING_TIPS.some((tip) => tip.includes(name)),
        `LOADING_TIPS should include tip for ${name} (${fighterId})`,
      ).toBe(true);
    }

    const customTips = buildLoadingTips(20, 18);
    expect(customTips[0]).toContain('20 位');
    expect(customTips[0]).toContain('18 張');
  });
});
