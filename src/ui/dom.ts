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
