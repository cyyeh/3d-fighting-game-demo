import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ScreenId } from '../../src/game/contracts';
import { DEFAULT_TOUCH_LAYOUT, INPUT_BUTTONS } from '../../src/types/input';
import {
  areNormalizedRectsEqual,
  buildTouchControlRows,
  computeShowroomViewportRect,
  computeStickKnobOffset,
  formatRenderNotice,
  formatTouchControlsSetting,
  getOrderedTouchButtons,
  resolvePortraitPromptState,
  shouldShowTouchOverlay,
  TOUCH_BUTTON_META,
} from '../../src/ui/touchModel';

const ROOT = path.resolve(__dirname, '../..');

function walkTsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return walkTsFiles(full);
    return full.endsWith('.ts') ? [full] : [];
  });
}

describe('ui/touchModel', () => {
  it('aligns touch button order and metadata strictly with DEFAULT_TOUCH_LAYOUT and INPUT_BUTTONS', () => {
    const ordered = getOrderedTouchButtons();
    expect(ordered.map((m) => m.button)).toEqual([...DEFAULT_TOUCH_LAYOUT.buttons]);
    expect(new Set(ordered.map((m) => m.button))).toEqual(new Set(INPUT_BUTTONS));

    const shortLabels = ordered.map((m) => m.shortLabel);
    expect(new Set(shortLabels).size).toBe(INPUT_BUTTONS.length);
    for (const meta of ordered) {
      expect(meta.shortLabel.length).toBeGreaterThan(0);
      expect(meta.label.length).toBeGreaterThan(0);
      expect(meta.zone.length).toBeGreaterThan(0);
      expect(meta.hint.length).toBeGreaterThan(0);
      expect(TOUCH_BUTTON_META[meta.button]).toEqual(meta);
    }
  });

  it('builds complete touch tutorial rows (360° stick + 9 combat buttons + pause)', () => {
    const rows = buildTouchControlRows();
    expect(rows.length).toBe(11);
    expect(rows[0]?.action).toContain('360°');
    expect(rows[rows.length - 1]?.action).toContain('暫停');
    for (let i = 0; i < DEFAULT_TOUCH_LAYOUT.buttons.length; i += 1) {
      const btn = DEFAULT_TOUCH_LAYOUT.buttons[i]!;
      expect(rows[i + 1]?.control).toBe(TOUCH_BUTTON_META[btn].shortLabel);
    }
  });

  it('formats touchControls setting values', () => {
    expect(formatTouchControlsSetting('auto')).toBe('自動');
    expect(formatTouchControlsSetting('on')).toBe('開啟');
    expect(formatTouchControlsSetting('off')).toBe('關閉');
  });

  it('shows touch overlay strictly during unpaused live battle when active and unobstructed', () => {
    expect(
      shouldShowTouchOverlay({
        active: true,
        screen: 'battle',
        paused: false,
        portraitBlocked: false,
        contextLost: false,
      }),
    ).toBe(true);

    const nonBattleScreens: readonly (ScreenId | null)[] = [
      null,
      'title',
      'mode_select',
      'character_select',
      'stage_select',
      'loading',
      'result',
    ];
    for (const screen of nonBattleScreens) {
      expect(
        shouldShowTouchOverlay({
          active: true,
          screen,
          paused: false,
          portraitBlocked: false,
          contextLost: false,
        }),
      ).toBe(false);
    }

    expect(
      shouldShowTouchOverlay({
        active: false,
        screen: 'battle',
        paused: false,
        portraitBlocked: false,
        contextLost: false,
      }),
    ).toBe(false);
    expect(
      shouldShowTouchOverlay({
        active: true,
        screen: 'battle',
        paused: true,
        portraitBlocked: false,
        contextLost: false,
      }),
    ).toBe(false);
    expect(
      shouldShowTouchOverlay({
        active: true,
        screen: 'battle',
        paused: false,
        portraitBlocked: true,
        contextLost: false,
      }),
    ).toBe(false);
    expect(
      shouldShowTouchOverlay({
        active: true,
        screen: 'battle',
        paused: false,
        portraitBlocked: false,
        contextLost: true,
      }),
    ).toBe(false);
  });

  it('computes portrait orientation prompt visibility and non-deadlocking menu dismissal', () => {
    // Desktop never shows portrait prompt
    expect(
      resolvePortraitPromptState({
        touchDevice: false,
        portrait: true,
        screen: 'battle',
        dismissedForMenu: false,
      }),
    ).toEqual({ visible: false, blocking: false, canDismiss: false });

    // Touch device in landscape automatically hides prompt
    expect(
      resolvePortraitPromptState({
        touchDevice: true,
        portrait: false,
        screen: 'battle',
        dismissedForMenu: false,
      }),
    ).toEqual({ visible: false, blocking: false, canDismiss: false });

    // Touch device in portrait during menu: visible & dismissible
    expect(
      resolvePortraitPromptState({
        touchDevice: true,
        portrait: true,
        screen: 'character_select',
        dismissedForMenu: false,
      }),
    ).toEqual({ visible: true, blocking: false, canDismiss: true });

    // Once dismissed in menu: hides so non-battle flow never deadlocks
    expect(
      resolvePortraitPromptState({
        touchDevice: true,
        portrait: true,
        screen: 'character_select',
        dismissedForMenu: true,
      }),
    ).toEqual({ visible: false, blocking: false, canDismiss: false });

    // Entering battle in portrait ALWAYS blocks regardless of prior menu dismissal
    expect(
      resolvePortraitPromptState({
        touchDevice: true,
        portrait: true,
        screen: 'battle',
        dismissedForMenu: true,
      }),
    ).toEqual({ visible: true, blocking: true, canDismiss: false });
  });

  it('converts MoveAxes to DOM knob pixel offsets with inverted y and radius clamp', () => {
    expect(computeStickKnobOffset({ active: false, x: 1, y: 1 }, 40)).toEqual({ dx: 0, dy: 0 });
    expect(computeStickKnobOffset({ active: true, x: 1, y: 0 }, 40)).toEqual({ dx: 40, dy: 0 });
    // y+ = screen up -> dy negative (CSS upward)
    expect(computeStickKnobOffset({ active: true, x: 0, y: 1 }, 40)).toEqual({ dx: 0, dy: -40 });
    expect(computeStickKnobOffset({ active: true, x: 0, y: -0.5 }, 40)).toEqual({ dx: 0, dy: 20 });

    // Vector > 1 clamps cleanly to maxTravelPx
    const clamped = computeStickKnobOffset({ active: true, x: 2, y: 2 }, 40);
    expect(Math.hypot(clamped.dx, clamped.dy)).toBeCloseTo(40, 5);
    expect(clamped.dx).toBeGreaterThan(0);
    expect(clamped.dy).toBeLessThan(0);

    expect(computeStickKnobOffset({ active: true, x: Number.NaN, y: 0 }, 40)).toEqual({ dx: 0, dy: 0 });
    expect(computeStickKnobOffset({ active: true, x: 0.5, y: 0.5 }, 0)).toEqual({ dx: 0, dy: 0 });
  });

  it('normalizes showroom window rect across desktop, 844x390, 915x412 and portrait tablet viewports', () => {
    // 844x390 low-height phone landscape (center column between dossiers, below nameplates)
    const phoneRect = computeShowroomViewportRect(
      { left: 0, top: 0, width: 844, height: 390 },
      { left: 210, top: 40, width: 420, height: 266 },
      70,
    );
    expect(phoneRect).not.toBeNull();
    expect(phoneRect!.x).toBeCloseTo(210 / 844, 3);
    expect(phoneRect!.y).toBeCloseTo(70 / 390, 3);
    expect(phoneRect!.width).toBeCloseTo(420 / 844, 3);
    expect(phoneRect!.height).toBeCloseTo(236 / 390, 3);

    // 768x1024 portrait tablet (top full-width showroom row)
    const tabletPortrait = computeShowroomViewportRect(
      { left: 0, top: 0, width: 768, height: 1024 },
      { left: 10, top: 64, width: 748, height: 360 },
      104,
    );
    expect(tabletPortrait).not.toBeNull();
    expect(tabletPortrait!.width).toBeGreaterThan(0.9);
    expect(tabletPortrait!.height).toBeGreaterThan(0.3);

    // Sub-threshold (< 4%) or invalid rects return null
    expect(
      computeShowroomViewportRect(
        { left: 0, top: 0, width: 844, height: 390 },
        { left: 100, top: 40, width: 20, height: 200 },
      ),
    ).toBeNull();
    expect(
      computeShowroomViewportRect(
        { left: 0, top: 0, width: 0, height: 390 },
        { left: 100, top: 40, width: 300, height: 200 },
      ),
    ).toBeNull();
    expect(
      computeShowroomViewportRect(
        { left: 0, top: 0, width: 844, height: 390 },
        { left: 200, top: 40, width: 400, height: 260 },
        310, // plates exclusion consumes whole height
      ),
    ).toBeNull();

    expect(areNormalizedRectsEqual(phoneRect, { ...phoneRect!, x: phoneRect!.x + 0.0005 })).toBe(true);
    expect(areNormalizedRectsEqual(phoneRect, { ...phoneRect!, x: phoneRect!.x + 0.02 })).toBe(false);
    expect(areNormalizedRectsEqual(null, null)).toBe(true);
    expect(areNormalizedRectsEqual(phoneRect, null)).toBe(false);
  });

  it('formats WebGL render notices consistently', () => {
    const lost = formatRenderNotice('context_lost');
    expect(lost?.tone).toBe('warn');
    expect(lost?.autoHideMs).toBeNull();
    expect(lost?.detail).toContain('WebGL');

    const restored = formatRenderNotice('context_restored');
    expect(restored?.tone).toBe('ok');
    expect(restored?.autoHideMs).toBeGreaterThan(0);

    expect(formatRenderNotice(null)).toBeNull();
  });
});

describe('行動前端邊界與樣式回歸保護', () => {
  it('index.html 啟用 viewport-fit=cover、100dvh 與行動防誤觸樣式', () => {
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('100dvh');
    expect(html).toContain('overscroll-behavior: none');
    expect(html).toContain('-webkit-touch-callout: none');
    expect(html).toContain('touch-action: manipulation');
    expect(html).toContain('safe-area-inset');
  });

  it('ui.css 不得隱藏 .ui-showroom-window，且支援 safe-area-inset', () => {
    const css = readFileSync(path.join(ROOT, 'src/styles/ui.css'), 'utf8');
    expect(css).not.toMatch(/\.ui-showroom-window\s*\{[^}]*display\s*:\s*none/i);
    expect(css).toContain('safe-area-inset-left');
    expect(css).toContain('safe-area-inset-bottom');
  });

  it('src/ui/ 不直接匯入 render / audio / game / input 執行期實作，且不含僅限桌機字樣', () => {
    const uiFiles = walkTsFiles(path.join(ROOT, 'src/ui'));
    expect(uiFiles.length).toBeGreaterThan(0);
    const importRe = /^\s*import\s+([^;]*?)\s+from\s+['"]([^'"]+)['"]\s*;/gm;
    for (const file of uiFiles) {
      const content = readFileSync(file, 'utf8');
      const violations: string[] = [];
      for (const match of content.matchAll(importRe)) {
        const clause = match[1]?.trim() ?? '';
        const specifier = match[2] ?? '';
        if (clause.startsWith('type ')) continue;
        if (/^(?:\.\.\/)+(?:render|audio|game|input)(?:\/|$)/.test(specifier)) {
          violations.push(`${specifier} (${clause})`);
        }
      }
      expect(violations, path.relative(ROOT, file)).toEqual([]);
      expect(content, path.relative(ROOT, file)).not.toContain('僅限桌機');
    }
  });
});
