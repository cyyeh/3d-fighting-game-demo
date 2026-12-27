import { describe, expect, it, vi } from 'vitest';
import {
  ORIENTATION_SETTLE_MS,
  createViewportWatcher,
  resolveViewportBox,
  viewportBoxesEqual,
  viewportCssVars,
  type ViewportWatcherEnv,
  type VisualViewportLike,
} from '../../src/render/viewport';

type Listener = () => void;

class FakeTarget {
  readonly listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, listener: Listener): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(listener);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener();
  }
  count(): number {
    let total = 0;
    for (const set of this.listeners.values()) total += set.size;
    return total;
  }
}

class FakeVisual extends FakeTarget implements VisualViewportLike {
  width = 844;
  height = 390;
  offsetLeft = 0;
  offsetTop = 0;
  scale = 1;
}

class FakeEnv extends FakeTarget implements ViewportWatcherEnv {
  innerWidth = 844;
  innerHeight = 390;
  visualViewport: FakeVisual | null = new FakeVisual();
  now = 0;
  private nextId = 1;
  readonly timers = new Map<number, { at: number; fn: () => void }>();
  readonly frames = new Map<number, (time: number) => void>();

  setTimeout(handler: () => void, ms: number): unknown {
    const id = this.nextId++;
    this.timers.set(id, { at: this.now + ms, fn: handler });
    return id;
  }
  clearTimeout(handle: unknown): void {
    this.timers.delete(handle as number);
  }
  requestAnimationFrame(callback: (time: number) => void): unknown {
    const id = this.nextId++;
    this.frames.set(id, callback);
    return id;
  }
  cancelAnimationFrame(handle: unknown): void {
    this.frames.delete(handle as number);
  }
  flushFrame(): void {
    const pending = [...this.frames.values()];
    this.frames.clear();
    for (const fn of pending) fn(this.now);
  }
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      let nextId = -1;
      let nextAt = Infinity;
      for (const [id, timer] of this.timers) {
        if (timer.at <= target && timer.at < nextAt) {
          nextAt = timer.at;
          nextId = id;
        }
      }
      if (nextId < 0) break;
      const timer = this.timers.get(nextId)!;
      this.timers.delete(nextId);
      this.now = timer.at;
      timer.fn();
    }
    this.now = target;
  }
}

describe('resolveViewportBox', () => {
  it('無 visualViewport 時用 layout 尺寸', () => {
    const box = resolveViewportBox({ innerWidth: 1366, innerHeight: 768, visual: null });
    expect(box).toEqual({ width: 1366, height: 768, offsetLeft: 0, offsetTop: 0, scale: 1, zoomed: false, landscape: true });
  });

  it('iOS 網址列伸縮：取 visualViewport 寬高與位移', () => {
    const box = resolveViewportBox({
      innerWidth: 844,
      innerHeight: 390,
      visual: { width: 844, height: 320, offsetLeft: 0, offsetTop: 12, scale: 1 },
    });
    expect(box.width).toBe(844);
    expect(box.height).toBe(320);
    expect(box.offsetTop).toBe(12);
    expect(box.zoomed).toBe(false);
    expect(box.landscape).toBe(true);
  });

  it('縮放失守（scale > 1.01）時維持 layout 尺寸、位移歸零', () => {
    const box = resolveViewportBox({
      innerWidth: 844,
      innerHeight: 390,
      visual: { width: 422, height: 195, offsetLeft: 100, offsetTop: 50, scale: 2 },
    });
    expect(box).toMatchObject({ width: 844, height: 390, offsetLeft: 0, offsetTop: 0, scale: 2, zoomed: true });
  });

  it('直向與非有限值防護', () => {
    const portrait = resolveViewportBox({ innerWidth: 390, innerHeight: 844, visual: null });
    expect(portrait.landscape).toBe(false);
    const broken = resolveViewportBox({
      innerWidth: Number.NaN,
      innerHeight: 0,
      visual: { width: Number.NaN, height: -1, offsetLeft: Number.NaN, offsetTop: -5, scale: Number.NaN },
    });
    expect(broken).toMatchObject({ width: 1, height: 1, offsetLeft: 0, offsetTop: 0, scale: 1, zoomed: false });
  });
});

describe('viewportBoxesEqual / viewportCssVars', () => {
  const base = resolveViewportBox({ innerWidth: 844, innerHeight: 390, visual: null });
  it('0.5px 內視為相等，旗標不同即不等', () => {
    expect(viewportBoxesEqual(base, { ...base, width: 844.4 })).toBe(true);
    expect(viewportBoxesEqual(base, { ...base, width: 845 })).toBe(false);
    expect(viewportBoxesEqual(base, { ...base, zoomed: true })).toBe(false);
    expect(viewportBoxesEqual(base, null)).toBe(false);
    expect(viewportBoxesEqual(null, null)).toBe(true);
  });
  it('輸出四個 px 變數', () => {
    expect(viewportCssVars({ ...base, offsetTop: 12.345 })).toEqual({
      '--app-vv-width': '844px',
      '--app-vv-height': '390px',
      '--app-vv-left': '0px',
      '--app-vv-top': '12.35px',
    });
  });
});

describe('createViewportWatcher', () => {
  it('同一 rAF 內多次事件只取樣通知一次，未變不通知', () => {
    const env = new FakeEnv();
    const onChange = vi.fn();
    const watcher = createViewportWatcher(env, onChange);
    expect(watcher.box.height).toBe(390);

    env.visualViewport!.height = 330;
    env.visualViewport!.emit('resize');
    env.visualViewport!.emit('scroll');
    env.emit('resize');
    expect(env.frames.size).toBe(1);
    env.flushFrame();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange.mock.calls[0]![0]).toMatchObject({ height: 330 });

    env.emit('resize');
    env.flushFrame();
    expect(onChange).toHaveBeenCalledTimes(1);
    watcher.dispose();
  });

  it('orientationchange 依回穩時間重取樣，最後一拍強制通知', () => {
    const env = new FakeEnv();
    const onChange = vi.fn();
    const watcher = createViewportWatcher(env, onChange);
    env.emit('orientationchange');
    // 旋轉動畫進行中：120ms 時尺寸才變
    env.advance(100);
    expect(onChange).not.toHaveBeenCalled();
    env.innerWidth = 390;
    env.innerHeight = 844;
    env.visualViewport!.width = 390;
    env.visualViewport!.height = 844;
    env.advance(30);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(watcher.box.landscape).toBe(false);
    env.advance(ORIENTATION_SETTLE_MS[ORIENTATION_SETTLE_MS.length - 1]!);
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(env.timers.size).toBe(0);
    watcher.dispose();
  });

  it('連續旋轉會取消前一輪回穩排程', () => {
    const env = new FakeEnv();
    const onChange = vi.fn();
    const watcher = createViewportWatcher(env, onChange);
    env.emit('orientationchange');
    env.advance(50);
    env.emit('orientationchange');
    expect(env.timers.size).toBe(ORIENTATION_SETTLE_MS.length);
    env.advance(1000);
    expect(onChange).toHaveBeenCalledTimes(1);
    watcher.dispose();
  });

  it('縮放失守時不追隨可視區', () => {
    const env = new FakeEnv();
    const onChange = vi.fn();
    const watcher = createViewportWatcher(env, onChange);
    env.visualViewport!.scale = 2;
    env.visualViewport!.width = 422;
    env.visualViewport!.height = 195;
    env.visualViewport!.offsetLeft = 200;
    env.visualViewport!.emit('resize');
    env.flushFrame();
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(watcher.box).toMatchObject({ width: 844, height: 390, offsetLeft: 0, zoomed: true });
    watcher.dispose();
  });

  it('無 rAF 時改用 setTimeout 合併；無 visualViewport 也可運作', () => {
    const env = new FakeEnv();
    env.visualViewport = null;
    const plain: ViewportWatcherEnv = {
      get innerWidth() {
        return env.innerWidth;
      },
      get innerHeight() {
        return env.innerHeight;
      },
      visualViewport: null,
      addEventListener: env.addEventListener.bind(env),
      removeEventListener: env.removeEventListener.bind(env),
      setTimeout: env.setTimeout.bind(env),
      clearTimeout: env.clearTimeout.bind(env),
    };
    const onChange = vi.fn();
    const watcher = createViewportWatcher(plain, onChange);
    env.innerHeight = 360;
    env.emit('resize');
    env.emit('resize');
    expect(env.timers.size).toBe(1);
    env.advance(0);
    expect(onChange).toHaveBeenCalledTimes(1);
    watcher.dispose();
  });

  it('refresh 立即取樣；dispose 移除所有監聽與計時器且之後 no-op', () => {
    const env = new FakeEnv();
    const onChange = vi.fn();
    const watcher = createViewportWatcher(env, onChange);
    expect(env.count()).toBe(2);
    expect(env.visualViewport!.count()).toBe(2);
    env.visualViewport!.height = 300;
    watcher.refresh();
    expect(onChange).toHaveBeenCalledTimes(1);

    env.emit('resize');
    env.emit('orientationchange');
    watcher.dispose();
    expect(env.count()).toBe(0);
    expect(env.visualViewport!.count()).toBe(0);
    expect(env.frames.size).toBe(0);
    expect(env.timers.size).toBe(0);
    env.visualViewport!.height = 200;
    watcher.refresh();
    env.advance(1000);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(() => watcher.dispose()).not.toThrow();
  });
});
