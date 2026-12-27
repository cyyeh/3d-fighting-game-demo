/**
 * 行動觸控裝置直向橫屏引導覆層：
 * - 對戰中處於直向時全屏顯示且不可手動略過（app 已自動暫停並清空觸控狀態）；旋轉回橫向自動消失。
 * - 非對戰選單處於直向時顯示建議橫向提示，並提供「仍以直向繼續」避免卡死流程。
 */

import { button, el, setTextIfChanged } from '../dom';
import type { PortraitPromptState } from '../touchModel';

export interface PortraitPromptHandle {
  readonly element: HTMLElement;
  update(state: PortraitPromptState): void;
}

export function createPortraitPrompt(onDismissForMenu: () => void): PortraitPromptHandle {
  const titleNode = el('h2', {
    className: 'ui-portrait-title',
    text: '請旋轉為橫向畫面遊玩',
  });
  const descNode = el('p', {
    className: 'ui-portrait-desc',
  });
  const dismissBtn = button(
    '仍以直向繼續',
    'ui-btn ui-btn-secondary ui-portrait-dismiss',
    onDismissForMenu,
  );

  const icon = el('div', {
    className: 'ui-portrait-icon',
    attrs: { 'aria-hidden': 'true' },
    children: [
      el('div', { className: 'ui-portrait-device' }),
      el('div', { className: 'ui-portrait-arrow', text: '↻' }),
    ],
  });

  const card = el('div', {
    className: 'ui-portrait-card',
    children: [
      icon,
      el('div', { className: 'ui-kicker', text: 'LANDSCAPE RECOMMENDED' }),
      titleNode,
      descNode,
      dismissBtn,
    ],
  });

  const root = el('div', {
    className: 'ui-portrait-overlay is-hidden',
    attrs: {
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': '橫向畫面引導',
    },
    children: [card],
  });

  return {
    element: root,
    update(state) {
      root.classList.toggle('is-hidden', !state.visible);
      root.classList.toggle('is-blocking', state.blocking);
      if (!state.visible) return;

      if (state.blocking) {
        setTextIfChanged(
          descNode,
          '對戰模式採橫向雙手操作（左側虛擬搖桿＋右側 9 鍵），目前對戰已自動暫停並清空觸控狀態。轉回橫向後此提示將自動關閉。',
        );
      } else {
        setTextIfChanged(
          descNode,
          '橫向畫面可完整呈現中央 3D 角色展示台與寬視野競技場；旋轉至橫向後此提示將自動消失。',
        );
      }
      dismissBtn.classList.toggle('is-hidden', !state.canDismiss);
    },
  };
}
