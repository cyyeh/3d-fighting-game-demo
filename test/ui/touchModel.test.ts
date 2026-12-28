import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ScreenId } from '../../src/game/contracts';
import { STATUS_EFFECT_KINDS } from '../../src/types/combat';
import { DEFAULT_TOUCH_LAYOUT, INPUT_BUTTONS } from '../../src/types/input';
import { STATUS_META } from '../../src/ui/format';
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
      'lan_lobby',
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
    // Spectators (or eliminated fighters switched to spectator) MUST hide touch overlay
    expect(
      shouldShowTouchOverlay({
        active: true,
        screen: 'battle',
        paused: false,
        portraitBlocked: false,
        contextLost: false,
        spectating: true,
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
  it('index.html 啟用防縮放 viewport meta、visualViewport 變數、100dvh 與行動防誤觸樣式', () => {
    const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('viewport-fit=cover');
    expect(html).toContain('minimum-scale=1');
    expect(html).toContain('maximum-scale=1');
    expect(html).toContain('user-scalable=no');
    expect(html).toContain('--app-vv-width');
    expect(html).toContain('--app-vv-height');
    expect(html).toContain('--app-vv-left');
    expect(html).toContain('--app-vv-top');
    expect(html).toContain('100dvh');
    expect(html).toContain('overscroll-behavior: none');
    expect(html).toContain('-webkit-touch-callout: none');
    expect(html).toContain('touch-action: manipulation');
    expect(html).toContain('safe-area-inset');
  });

  it('ui.css 不得隱藏 .ui-showroom-window、對戰套用 touch-action: none、保留選單捲動、支援 360px 斷點並停用行動模糊', () => {
    const css = readFileSync(path.join(ROOT, 'src/styles/ui.css'), 'utf8');
    expect(css).not.toMatch(/\.ui-showroom-window\s*\{[^}]*display\s*:\s*none/i);
    expect(css).toContain('safe-area-inset-left');
    expect(css).toContain('safe-area-inset-bottom');
    expect(css).toMatch(/\.ui-screen-battle\s*\{[^}]*touch-action\s*:\s*none/s);
    expect(css).toMatch(/\.ui-touch-overlay\s*\{[^}]*touch-action\s*:\s*none/s);
    expect(css).toMatch(/\.ui-modal-body\s*\{[^}]*touch-action\s*:\s*pan-y/s);
    expect(css).toMatch(/\.ui-dossier\s*\{[^}]*touch-action\s*:\s*pan-y/s);
    expect(css).toMatch(/@media\s*\(max-height:\s*360px\)\s*and\s*\(orientation:\s*landscape\)/);
    expect(css).toContain('.ui-root.is-touch-device .ui-topbar');
    expect(css).toContain('.ui-root.is-touch-device .ui-pause-overlay');
    expect(css).toContain('.ui-root.is-touch-device .ui-modal-backdrop');
    expect(css).toContain('.ui-root.is-touch-device .ui-screen-lan');
    expect(css).toContain('.ui-root.is-touch-device .ui-lan-room-panel');
    expect(css).toContain('.ui-root.is-touch-device .hud-spectator-bar');
    expect(css).toContain('.ui-root.is-touch-device .ui-touch-target-btn');
    expect(css).toMatch(/\.ui-title-sub\s*\{[^}]*text-wrap:\s*balance;/s);
    // 標準寫法必須先寫 -webkit-backdrop-filter 再寫 backdrop-filter，避免 LightningCSS 壓縮時移除標準屬性
    expect(css).toMatch(/-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/);
  });

  it('D2/D3/D4 版面回歸保護：結算畫面不向上裁切、選場地操作列不透明獨立分區、直向場地卡自然高度不攔腰截斷', () => {
    const css = readFileSync(path.join(ROOT, 'src/styles/ui.css'), 'utf8');
    const menuSrc = readFileSync(path.join(ROOT, 'src/ui/screens/menuScreens.ts'), 'utf8');

    // D2: 結算畫面（flex column + overflow-y: auto）必須用 justify-content: flex-start + 面板 margin-block: auto
    expect(css).toMatch(/\.ui-screen-result\s*\{[^}]*justify-content:\s*flex-start/s);
    expect(css).not.toMatch(/\.ui-screen-result\s*\{[^}]*justify-content:\s*center/s);
    expect(css).toMatch(/\.ui-result-panel\s*\{[^}]*margin-block:\s*auto/s);

    // D3: 選場地詳情文字置於 .ui-stage-detail-body 獨立捲動，操作列獨立置底且為實色不透字
    expect(menuSrc).toContain('ui-stage-detail-body');
    expect(css).toMatch(/\.ui-stage-detail-body\s*\{[^}]*overflow-y:\s*auto/s);
    expect(css).toMatch(/\.ui-stage-actions\s*\{[^}]*background:\s*#0c1017/s);
    expect(css).not.toMatch(/\.ui-stage-actions\s*\{[^}]*linear-gradient\([^)]*rgba\([^)]*,\s*0\)/s);

    // D4: 直向（max-width: 900px）12 場地網格具獨立捲動高度預算且 banner／卡片列高不壓縮（避免卡片被壓扁裁切）
    expect(css).toMatch(/\.ui-stage-banner\s*\{[^}]*flex-shrink:\s*0/s);
    expect(css).toMatch(/\.ui-stage-grid\s*\{[^}]*grid-auto-rows:\s*max-content[^}]*min-height:\s*0[^}]*overflow-y:\s*auto/s);
    expect(css).toMatch(/@media\s*\(max-width:\s*900px\)\s*\{[\s\S]*?\.ui-stage-layout\s*\{[^}]*grid-template-rows:\s*minmax\(/);
  });

  it('12 職業 × 12 場地 UI 升級保護：無寫死四職業文案、補齊全部狀態膠囊樣式、保留捲動與自動捲入視區', () => {
    const css = readFileSync(path.join(ROOT, 'src/styles/ui.css'), 'utf8');
    const uiFiles = walkTsFiles(path.join(ROOT, 'src/ui'));

    for (const file of uiFiles) {
      const content = readFileSync(file, 'utf8');
      const rel = path.relative(ROOT, file);
      expect(content, rel).not.toContain('TODO(12-expansion)');
      expect(content, rel).not.toContain('四位現實職業');
      expect(content, rel).not.toContain('4 職業出招表');
    }

    // 全部 6 種狀態（含 chill_slow / fortify）都在 ui.css 具備專屬 .hud-status-pill.is-<tone> 樣式
    for (const kind of STATUS_EFFECT_KINDS) {
      const tone = STATUS_META[kind].tone;
      expect(css, `missing .hud-status-pill.is-${tone} for ${kind}`).toMatch(
        new RegExp(`\\.hud-status-pill\\.is-${tone}\\s*\\{`),
      );
    }

    // 桌機 6×2 選角列與 3 欄場地網格；行動端橫滑軌道保留 touch-action: pan-x pan-y 與 zoomGuard 相容
    expect(css).toMatch(/\.ui-title-roster-strip\s*\{[^}]*grid-template-columns:\s*repeat\(6,/s);
    expect(css).toMatch(/\.ui-roster-cards\s*\{[^}]*grid-template-columns:\s*repeat\(6,/s);
    expect(css).toMatch(/\.ui-stage-grid\s*\{[^}]*grid-template-columns:\s*repeat\(3,/s);
    expect(css).toMatch(/@media\s*\(max-height:\s*520px\)\s*and\s*\(orientation:\s*landscape\)[\s\S]*?\.ui-roster-cards\s*\{[^}]*overflow-x:\s*auto[^}]*touch-action:\s*pan-x pan-y/s);
    expect(css).toMatch(/@media\s*\(max-height:\s*520px\)\s*and\s*\(orientation:\s*landscape\)[\s\S]*?\.ui-title-roster-strip\s*\{[^}]*overflow-x:\s*auto[^}]*touch-action:\s*pan-x pan-y/s);
    expect(css).toMatch(/@media\s*\(max-height:\s*520px\)\s*and\s*\(orientation:\s*landscape\)[\s\S]*?\.ui-fighter-tabs\s*\{[^}]*overflow-x:\s*auto[^}]*touch-action:\s*pan-x pan-y/s);

    // 選角、選場地與出招表皆使用 scrollElementIntoView，且選場地不再寫死 ±2 步進
    const selectSrc = readFileSync(path.join(ROOT, 'src/ui/screens/characterSelect.ts'), 'utf8');
    const menuSrc = readFileSync(path.join(ROOT, 'src/ui/screens/menuScreens.ts'), 'utf8');
    const modalSrc = readFileSync(path.join(ROOT, 'src/ui/modals.ts'), 'utf8');
    expect(selectSrc).toContain('scrollElementIntoView');
    expect(selectSrc).toContain('measureGridColumns');
    expect(menuSrc).toContain('scrollElementIntoView');
    expect(menuSrc).toContain('measureGridColumns');
    expect(menuSrc).not.toContain('idx + 2');
    expect(menuSrc).not.toContain('idx - 2');
    expect(modalSrc).toContain('scrollElementIntoView');
    expect(modalSrc).toContain('formatMoveListTabLabel');
  });

  it('src/ui/ 不直接匯入 render / audio / game / input / net 執行期實作，且不含僅限桌機字樣', () => {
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
        if (/^(?:\.\.\/)+(?:render|audio|game|input|net)(?:\/|$)/.test(specifier)) {
          violations.push(`${specifier} (${clause})`);
        }
      }
      expect(violations, path.relative(ROOT, file)).toEqual([]);
      expect(content, path.relative(ROOT, file)).not.toContain('僅限桌機');
    }
  });
});
