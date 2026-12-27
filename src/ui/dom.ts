/**
 * 輕量安全的 DOM 建立輔助（統一使用 textContent，避免 innerHTML 拼接風險）。
 */

export interface ElOptions {
  readonly className?: string;
  readonly text?: string;
  readonly attrs?: Readonly<Record<string, string>>;
  readonly dataset?: Readonly<Record<string, string>>;
  readonly children?: readonly (Node | string | null | undefined)[];
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  options?: ElOptions,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (!options) return node;
  if (options.className) node.className = options.className;
  if (options.text !== undefined) node.textContent = options.text;
  if (options.attrs) {
    for (const [key, value] of Object.entries(options.attrs)) {
      node.setAttribute(key, value);
    }
  }
  if (options.dataset) {
    for (const [key, value] of Object.entries(options.dataset)) {
      node.dataset[key] = value;
    }
  }
  if (options.children) {
    for (const child of options.children) {
      if (child === null || child === undefined) continue;
      if (typeof child === 'string') {
        node.appendChild(document.createTextNode(child));
      } else {
        node.appendChild(child);
      }
    }
  }
  return node;
}

export function button(
  label: string,
  className: string,
  onClick: () => void,
  options?: {
    readonly onHover?: () => void;
    readonly disabled?: boolean;
    readonly attrs?: Readonly<Record<string, string>>;
    readonly children?: readonly (Node | string | null | undefined)[];
  },
): HTMLButtonElement {
  const btn = el('button', {
    className,
    text: options?.children ? undefined : label,
    attrs: { type: 'button', ...options?.attrs },
    children: options?.children,
  });
  if (options?.disabled) btn.disabled = true;
  btn.addEventListener('click', onClick);
  if (options?.onHover) {
    btn.addEventListener('mouseenter', options.onHover);
  }
  return btn;
}

export function clearElement(node: HTMLElement): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export function setTextIfChanged(node: HTMLElement, text: string): void {
  if (node.textContent !== text) {
    node.textContent = text;
  }
}

/**
 * 量測容器當下實際排版欄數（支援 CSS Grid 與單列 Flex 橫向軌道）。
 * 供鍵盤上下步進精準對齊目前斷點的實際欄數。
 */
export function measureGridColumns(container: HTMLElement): number {
  const children = container.children;
  if (children.length <= 1) return Math.max(1, children.length);

  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const style = window.getComputedStyle(container);
    if (style.display.includes('grid')) {
      const tpl = style.gridTemplateColumns.trim();
      if (tpl && tpl !== 'none' && !tpl.includes('(')) {
        const tracks = tpl.split(/\s+/).filter(Boolean);
        if (tracks.length >= 1) return tracks.length;
      }
    }
  }

  const first = children[0] as HTMLElement | undefined;
  const firstRect = first?.getBoundingClientRect?.();
  if (!firstRect || (firstRect.width === 0 && firstRect.height === 0)) {
    return 1;
  }
  let count = 1;
  for (let i = 1; i < children.length; i += 1) {
    const rect = (children[i] as HTMLElement).getBoundingClientRect?.();
    if (!rect) break;
    if (Math.abs(rect.top - firstRect.top) <= 4) {
      count += 1;
    } else {
      break;
    }
  }
  return count;
}

/** 將選中項目立即捲入所屬捲動容器的可視範圍，確保快速鍵盤切換與行動 WebKit 下不中斷、不落後。 */
export function scrollElementIntoView(
  node: HTMLElement | null | undefined,
  options?: {
    readonly block?: ScrollLogicalPosition;
    readonly inline?: ScrollLogicalPosition;
    readonly instant?: boolean;
  },
): void {
  if (!node || typeof node.scrollIntoView !== 'function') return;
  try {
    node.scrollIntoView({
      behavior: 'auto',
      block: options?.block ?? 'nearest',
      inline: options?.inline ?? 'nearest',
    });
  } catch {
    try {
      node.scrollIntoView(false);
    } catch {
      // 非瀏覽器測試環境忽略
    }
  }
}

/** 捲動軌道的幾何（皆為視口座標；snapStarts 為各卡片左緣，對應 scroll-snap-align: start 的吸附點）。 */
export interface SnapRailGeometry {
  /** 吸附視窗左緣（rail 左緣 + 邊框 + scroll-padding-left）。 */
  readonly viewStart: number;
  /** 吸附視窗右緣。 */
  readonly viewEnd: number;
  readonly scrollLeft: number;
  readonly maxScrollLeft: number;
  readonly cardLeft: number;
  readonly cardRight: number;
  readonly snapStarts: readonly number[];
}

/**
 * 「最近」捲入且落在吸附點上的 scrollLeft；已完整可見時回傳 null。
 *
 * 單排橫滑選角列使用 `scroll-snap-type: x proximity` + `scroll-snap-align: start`。
 * 原生 scrollIntoView({ inline: 'nearest' }) 會把卡片右緣對齊視窗右緣（不在吸附點上），
 * 瀏覽器隨即吸回最近的吸附點；半露的卡片常被吸回原位（實測 iPhone 780×320 含瀏海安全區：
 * 捲 59px 後吸回 0，選中的卡片仍被裁掉一半）。這裡直接挑「能讓卡片完整可見的第一個吸附點」。
 */
export function computeSnapRevealScroll(g: SnapRailGeometry): number | null {
  const eps = 0.5;
  if (g.cardLeft >= g.viewStart - eps && g.cardRight <= g.viewEnd + eps) return null;
  let delta: number;
  if (g.cardLeft < g.viewStart) {
    delta = g.cardLeft - g.viewStart;
  } else {
    const need = g.cardRight - g.viewEnd;
    const candidates = g.snapStarts.map((x) => x - g.viewStart).filter((d) => d >= need - eps);
    delta = candidates.length ? Math.min(...candidates) : g.maxScrollLeft - g.scrollLeft;
  }
  const target = Math.min(Math.max(0, g.scrollLeft + delta), Math.max(0, g.maxScrollLeft));
  return Math.round(target * 100) / 100;
}

/**
 * 將卡片捲入可橫向捲動的吸附軌道（見 computeSnapRevealScroll）。
 * 軌道不可橫向捲動（例如桌機 6×2 網格）時回傳 false，由呼叫端改用一般 scrollIntoView。
 */
export function revealInSnapRail(rail: HTMLElement | null | undefined, card: HTMLElement | null | undefined): boolean {
  if (!rail || !card || typeof rail.getBoundingClientRect !== 'function') return false;
  if (rail.scrollWidth <= rail.clientWidth + 1) return false;
  try {
    const style = getComputedStyle(rail);
    const padLeft = Number.parseFloat(style.scrollPaddingLeft) || 0;
    const padRight = Number.parseFloat(style.scrollPaddingRight) || 0;
    const rr = rail.getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    const viewStart = rr.left + rail.clientLeft + padLeft;
    const next = computeSnapRevealScroll({
      viewStart,
      viewEnd: rr.left + rail.clientLeft + rail.clientWidth - padRight,
      scrollLeft: rail.scrollLeft,
      maxScrollLeft: rail.scrollWidth - rail.clientWidth,
      cardLeft: cr.left,
      cardRight: cr.right,
      snapStarts: Array.from(rail.children, (child) => (child as HTMLElement).getBoundingClientRect().left),
    });
    if (next !== null && Math.abs(next - rail.scrollLeft) > 0.5) rail.scrollTo({ left: next, behavior: 'auto' });
    // 軌道本身（含外層容器）垂直方向捲入可視範圍；不動軌道自己的橫向捲動。
    scrollElementIntoView(rail, { block: 'nearest', inline: 'nearest' });
    return true;
  } catch {
    return false;
  }
}
