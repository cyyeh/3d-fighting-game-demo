import { describe, expect, it } from 'vitest';
import {
  installZoomGuard,
  shouldPreventTouchZoom,
  ZOOM_GUARD_GESTURE_EVENTS,
  ZOOM_GUARD_TOUCH_EVENTS,
  type ZoomGuardEventLike,
  type ZoomGuardTarget,
} from '../../src/ui/zoomGuard';

interface RecordedRegistration {
  readonly type: string;
  readonly listener: (event: ZoomGuardEventLike) => void;
  readonly options?: boolean | AddEventListenerOptions;
}

function createFakeTarget() {
  const listeners = new Map<string, Set<(event: ZoomGuardEventLike) => void>>();
  const added: RecordedRegistration[] = [];
  const removed: RecordedRegistration[] = [];

  const target: ZoomGuardTarget = {
    addEventListener(type, listener, options) {
      added.push({ type, listener, options });
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type, listener, options) {
      removed.push({ type, listener, options });
      listeners.get(type)?.delete(listener);
    },
  };

  const dispatch = (
    type: string,
    opts?: { touches?: number; cancelable?: boolean },
  ): { prevented: number } => {
    let prevented = 0;
    const event: ZoomGuardEventLike = {
      touches: opts?.touches !== undefined ? { length: opts.touches } : undefined,
      cancelable: opts?.cancelable,
      preventDefault() {
        prevented += 1;
      },
    };
    for (const fn of [...(listeners.get(type) ?? [])]) {
      fn(event);
    }
    return { prevented };
  };

  return { target, added, removed, dispatch };
}

describe('ui/zoomGuard', () => {
  it('shouldPreventTouchZoom allows 0 or 1 touch and blocks >= 2 touches', () => {
    const noop = () => undefined;
    expect(shouldPreventTouchZoom({ preventDefault: noop })).toBe(false);
    expect(shouldPreventTouchZoom({ touches: { length: 0 }, preventDefault: noop })).toBe(false);
    expect(shouldPreventTouchZoom({ touches: { length: 1 }, preventDefault: noop })).toBe(false);
    expect(shouldPreventTouchZoom({ touches: { length: 2 }, preventDefault: noop })).toBe(true);
    expect(shouldPreventTouchZoom({ touches: { length: 3 }, preventDefault: noop })).toBe(true);
  });

  it('registers gesture* and touchstart/touchmove as non-passive capture listeners without touching PointerEvents', () => {
    const fake = createFakeTarget();
    const dispose = installZoomGuard(fake.target);

    const registeredTypes = fake.added.map((entry) => entry.type);
    expect(registeredTypes).toEqual([
      ...ZOOM_GUARD_GESTURE_EVENTS,
      ...ZOOM_GUARD_TOUCH_EVENTS,
    ]);
    expect(registeredTypes.some((type) => type.startsWith('pointer'))).toBe(false);

    for (const entry of fake.added) {
      expect(entry.options).toEqual({ passive: false, capture: true });
    }

    dispose();
    expect(fake.removed.map((entry) => entry.type)).toEqual(registeredTypes);
    for (const entry of fake.removed) {
      expect(entry.options).toEqual({ capture: true });
    }
  });

  it('lets single-finger touchstart/touchmove pass through so menus and modals stay scrollable', () => {
    const fake = createFakeTarget();
    const dispose = installZoomGuard(fake.target);

    expect(fake.dispatch('touchstart', { touches: 1 }).prevented).toBe(0);
    expect(fake.dispatch('touchmove', { touches: 1 }).prevented).toBe(0);
    expect(fake.dispatch('touchstart', { touches: 0 }).prevented).toBe(0);

    dispose();
  });

  it('intercepts multi-finger touchstart/touchmove and WebKit gesture* events', () => {
    const fake = createFakeTarget();
    const dispose = installZoomGuard(fake.target);

    expect(fake.dispatch('touchstart', { touches: 2 }).prevented).toBe(1);
    expect(fake.dispatch('touchmove', { touches: 2 }).prevented).toBe(1);
    expect(fake.dispatch('touchmove', { touches: 3 }).prevented).toBe(1);

    for (const gesture of ZOOM_GUARD_GESTURE_EVENTS) {
      expect(fake.dispatch(gesture).prevented, gesture).toBe(1);
    }

    // Non-cancelable browser events must not trigger preventDefault warnings
    expect(fake.dispatch('touchmove', { touches: 2, cancelable: false }).prevented).toBe(0);
    expect(fake.dispatch('gesturechange', { cancelable: false }).prevented).toBe(0);

    dispose();
  });

  it('stops intercepting after dispose and is safe to dispose multiple times', () => {
    const fake = createFakeTarget();
    const dispose = installZoomGuard(fake.target);

    expect(fake.dispatch('gesturestart').prevented).toBe(1);
    expect(fake.dispatch('touchstart', { touches: 2 }).prevented).toBe(1);

    dispose();
    const removedAfterFirst = fake.removed.length;
    dispose();
    expect(fake.removed.length).toBe(removedAfterFirst);

    expect(fake.dispatch('gesturestart').prevented).toBe(0);
    expect(fake.dispatch('gesturechange').prevented).toBe(0);
    expect(fake.dispatch('gestureend').prevented).toBe(0);
    expect(fake.dispatch('touchstart', { touches: 2 }).prevented).toBe(0);
    expect(fake.dispatch('touchmove', { touches: 2 }).prevented).toBe(0);
  });
});
