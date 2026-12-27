/**
 * 行動橫向多點觸控覆層：左側 360° 虛擬類比搖桿（動態原點）＋右側 9 個戰鬥按鍵。
 *
 * 邊界規則：
 * - 不直接 import src/input/ 實作；僅呼叫經 GameUi.setTouchControls 注入的 TouchControlsSink。
 * - 只在對戰畫面、未暫停、觸控啟用、非直向引導且 WebGL 正常時顯示。
 * - 所有 pointerdown 均以 setPointerCapture 綁定指頭，並於 pointerup / pointercancel / lostpointercapture 釋放。
 */

import type { TouchUiBinding } from '../../game/contracts';
import type { InputButton, TouchControlsSnapshot } from '../../types/input';
import { el } from '../dom';
import { computeStickKnobOffset, getOrderedTouchButtons } from '../touchModel';

export interface TouchControlsOverlayHandle {
  readonly element: HTMLElement;
  setBinding(binding: TouchUiBinding | null): void;
  setVisible(visible: boolean): void;
  sync(p1MeterFull: boolean): void;
  dispose(): void;
}

function trySetPointerCapture(target: Element, pointerId: number): void {
  try {
    target.setPointerCapture?.(pointerId);
  } catch {
    // 合成 PointerEvent 或不支援 capture 時安全忽略，仍依賴 pointerup/cancel 釋放
  }
}

export function createTouchControlsOverlay(): TouchControlsOverlayHandle {
  let binding: TouchUiBinding | null = null;
  let visible = false;
  let activeStickPointerId: number | null = null;
  let stickTravelPx = 38;
  let lastMeterFull = false;

  const stickKnob = el('div', { className: 'ui-touch-stick-knob' });
  const stickBase = el('div', {
    className: 'ui-touch-stick-base',
    children: [
      el('div', { className: 'ui-touch-stick-ring' }),
      stickKnob,
    ],
  });
  const stickZone = el('div', {
    className: 'ui-touch-stick-zone',
    attrs: {
      role: 'group',
      'aria-label': '360 度移動虛擬搖桿',
    },
    children: [stickBase],
  });

  const buttonMap = new Map<InputButton, HTMLButtonElement>();
  const padButtons: HTMLButtonElement[] = [];

  const resetStickVisual = (): void => {
    activeStickPointerId = null;
    stickBase.classList.remove('is-active');
    stickBase.style.left = '';
    stickBase.style.top = '';
    stickKnob.style.transform = 'translate3d(0px, 0px, 0)';
  };

  const applySnapshot = (snapshot: TouchControlsSnapshot | null, p1MeterFull: boolean): void => {
    lastMeterFull = p1MeterFull;
    if (!snapshot || !snapshot.enabled) {
      resetStickVisual();
      for (const [, btnNode] of buttonMap) {
        btnNode.classList.remove('is-held');
        btnNode.setAttribute('aria-pressed', 'false');
      }
      const ultBtn = buttonMap.get('ultimate');
      if (ultBtn) ultBtn.classList.toggle('is-ready', p1MeterFull);
      return;
    }

    if (snapshot.stick.active) {
      stickBase.classList.add('is-active');
      const { dx, dy } = computeStickKnobOffset(snapshot.stick, stickTravelPx);
      stickKnob.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
    } else {
      resetStickVisual();
    }

    for (const [btn, btnNode] of buttonMap) {
      const held = snapshot.held[btn] === true;
      btnNode.classList.toggle('is-held', held);
      btnNode.setAttribute('aria-pressed', String(held));
    }
    const ultBtn = buttonMap.get('ultimate');
    if (ultBtn) {
      ultBtn.classList.toggle('is-ready', p1MeterFull);
    }
  };

  const syncFromController = (): void => {
    if (!binding || !visible) return;
    applySnapshot(binding.controls.snapshot(), lastMeterFull);
  };

  for (const meta of getOrderedTouchButtons()) {
    const btnNode = el('button', {
      className: `ui-touch-btn is-btn-${meta.button} is-group-${meta.group}`,
      attrs: {
        type: 'button',
        'aria-label': meta.label,
        'aria-pressed': 'false',
      },
      dataset: { touchButton: meta.button },
      children: [el('span', { className: 'ui-touch-btn-label', text: meta.shortLabel })],
    });

    btnNode.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      if (!visible || !binding) return;
      trySetPointerCapture(btnNode, event.pointerId);
      binding.controls.buttonDown(event.pointerId, meta.button);
      syncFromController();
    });

    const releaseButton = (event: PointerEvent): void => {
      if (!binding) return;
      binding.controls.release(event.pointerId);
      syncFromController();
    };

    btnNode.addEventListener('pointerup', releaseButton);
    btnNode.addEventListener('pointercancel', releaseButton);
    btnNode.addEventListener('lostpointercapture', releaseButton);

    buttonMap.set(meta.button, btnNode);
    padButtons.push(btnNode);
  }

  const actionPad = el('div', {
    className: 'ui-touch-pad',
    attrs: {
      role: 'group',
      'aria-label': '戰鬥按鍵區',
    },
    children: padButtons,
  });

  // 左側虛擬搖桿：動態原點追蹤
  stickZone.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    if (!visible || !binding) return;
    if (activeStickPointerId !== null && activeStickPointerId !== event.pointerId) return;

    const snap = binding.controls.snapshot();
    if (!snap.enabled) return;

    trySetPointerCapture(stickZone, event.pointerId);
    const zoneRect = stickZone.getBoundingClientRect();
    const baseRect = stickBase.getBoundingClientRect();
    const radiusPx = Math.max(
      34,
      baseRect.width > 0 ? baseRect.width * 0.48 : Math.min(zoneRect.width, zoneRect.height) * 0.36,
    );
    stickTravelPx = Math.max(22, radiusPx * 0.72);

    activeStickPointerId = event.pointerId;
    if (zoneRect.width > 0 && zoneRect.height > 0) {
      stickBase.style.left = `${(event.clientX - zoneRect.left).toFixed(1)}px`;
      stickBase.style.top = `${(event.clientY - zoneRect.top).toFixed(1)}px`;
    }
    stickBase.classList.add('is-active');
    binding.controls.stickStart(event.pointerId, event.clientX, event.clientY, radiusPx);
    syncFromController();
  });

  stickZone.addEventListener('pointermove', (event) => {
    if (!visible || !binding || activeStickPointerId !== event.pointerId) return;
    event.preventDefault();
    binding.controls.stickMove(event.pointerId, event.clientX, event.clientY);
    syncFromController();
  });

  const releaseStick = (event: PointerEvent): void => {
    if (!binding) return;
    binding.controls.release(event.pointerId);
    if (activeStickPointerId === event.pointerId) {
      resetStickVisual();
    }
    syncFromController();
  };

  stickZone.addEventListener('pointerup', releaseStick);
  stickZone.addEventListener('pointercancel', releaseStick);
  stickZone.addEventListener('lostpointercapture', releaseStick);

  const root = el('div', {
    className: 'ui-touch-overlay is-hidden',
    attrs: {
      role: 'region',
      'aria-label': '行動觸控控制器',
    },
    children: [stickZone, actionPad],
  });

  const preventContextMenu = (event: Event): void => {
    event.preventDefault();
  };
  root.addEventListener('contextmenu', preventContextMenu);

  const handleWindowMove = (event: PointerEvent): void => {
    if (!visible || !binding || activeStickPointerId !== event.pointerId) return;
    binding.controls.stickMove(event.pointerId, event.clientX, event.clientY);
    syncFromController();
  };
  const handleWindowRelease = (event: PointerEvent): void => {
    if (!binding) return;
    binding.controls.release(event.pointerId);
    if (activeStickPointerId === event.pointerId) {
      resetStickVisual();
    }
    syncFromController();
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('pointermove', handleWindowMove);
    window.addEventListener('pointerup', handleWindowRelease);
    window.addEventListener('pointercancel', handleWindowRelease);
  }

  return {
    element: root,
    setBinding(next) {
      binding = next;
      if (!next) {
        applySnapshot(null, false);
      } else if (visible) {
        applySnapshot(next.controls.snapshot(), lastMeterFull);
      }
    },
    setVisible(nextVisible) {
      visible = nextVisible;
      root.classList.toggle('is-hidden', !visible);
      if (!visible) {
        applySnapshot(null, lastMeterFull);
      } else if (binding) {
        applySnapshot(binding.controls.snapshot(), lastMeterFull);
      }
    },
    sync(p1MeterFull) {
      lastMeterFull = p1MeterFull;
      if (!visible || !binding) return;
      applySnapshot(binding.controls.snapshot(), p1MeterFull);
    },
    dispose() {
      root.removeEventListener('contextmenu', preventContextMenu);
      if (typeof window !== 'undefined') {
        window.removeEventListener('pointermove', handleWindowMove);
        window.removeEventListener('pointerup', handleWindowRelease);
        window.removeEventListener('pointercancel', handleWindowRelease);
      }
      binding = null;
      visible = false;
      resetStickVisual();
    },
  };
}
