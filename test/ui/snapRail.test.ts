import { describe, expect, it } from 'vitest';
import { computeSnapRevealScroll, revealInSnapRail, type SnapRailGeometry } from '../../src/ui/dom';

/** 780×320 含瀏海安全區實測幾何：軌道 47–733、卡片寬 119 + 間距 6（每 125px 一個吸附點）、12 張卡。 */
function rail(scrollLeft: number, cardIndex: number): SnapRailGeometry {
  const viewStart = 47;
  const starts = Array.from({ length: 12 }, (_, i) => viewStart + i * 125 - scrollLeft);
  return {
    viewStart,
    viewEnd: 733,
    scrollLeft,
    maxScrollLeft: 12 * 125 - 6 - 686,
    cardLeft: starts[cardIndex]!,
    cardRight: starts[cardIndex]! + 119,
    snapStarts: starts,
  };
}

describe('選角列吸附軌道捲入（scroll-snap 不把半露的選中卡片吸回原位）', () => {
  it('完整可見時不捲動', () => {
    expect(computeSnapRevealScroll(rail(0, 0))).toBeNull();
    expect(computeSnapRevealScroll(rail(0, 4))).toBeNull();
    expect(computeSnapRevealScroll(rail(625, 9))).toBeNull();
  });

  it('右側半露（實測：汽修技師 scrollLeft 0 時右緣超出 59px）→ 捲到第一個能完整顯示的吸附點 125', () => {
    const g = rail(0, 5);
    expect(g.cardRight - g.viewEnd).toBeGreaterThan(50);
    expect(g.cardRight - g.viewEnd).toBeLessThan(65);
    const next = computeSnapRevealScroll(g)!;
    expect(next).toBe(125);
    // 捲動後卡片完整可見，且新位置正好是某張卡片的左緣（吸附點），不會再被吸回
    const after = rail(next, 5);
    expect(after.cardRight).toBeLessThanOrEqual(after.viewEnd);
    expect(after.snapStarts.some((x) => Math.abs(x - after.viewStart) < 0.01)).toBe(true);
  });

  it('精品咖啡師（scrollLeft 500 時半露）→ 625；左側被裁時對齊左緣；末端以最大捲動量為上限', () => {
    expect(computeSnapRevealScroll(rail(500, 9))).toBe(625);
    expect(computeSnapRevealScroll(rail(375, 9))).toBe(625);
    expect(computeSnapRevealScroll(rail(600, 4))).toBe(500);
    const max = rail(0, 11).maxScrollLeft;
    expect(computeSnapRevealScroll(rail(0, 11))).toBe(max);
    expect(computeSnapRevealScroll(rail(9999, 0))).toBe(0);
  });

  it('非瀏覽器或軌道不可橫向捲動時回傳 false（呼叫端改用一般 scrollIntoView）', () => {
    expect(revealInSnapRail(null, null)).toBe(false);
    const grid = { getBoundingClientRect: () => ({}), scrollWidth: 800, clientWidth: 800 } as unknown as HTMLElement;
    expect(revealInSnapRail(grid, {} as HTMLElement)).toBe(false);
  });
});
