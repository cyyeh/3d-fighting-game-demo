import { describe, expect, it } from 'vitest';
import {
  CONTEXT_LOST_EVENT,
  CONTEXT_RESTORED_EVENT,
  createContextGuard,
  type ContextEventTarget,
} from '../../src/render/contextGuard';

class FakeCanvas implements ContextEventTarget {
  private listeners = new Map<string, Set<(event: Event) => void>>();

  addEventListener(type: string, listener: (event: Event) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  /** 回傳事件是否被 preventDefault。 */
  emit(type: string): boolean {
    let prevented = false;
    const event = {
      type,
      preventDefault() {
        prevented = true;
      },
    } as unknown as Event;
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
    return prevented;
  }

  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

describe('WebGL context 遺失／恢復防護', () => {
  it('遺失時 preventDefault（瀏覽器之後才會送 restored）並呼叫 onLost', () => {
    const canvas = new FakeCanvas();
    const calls: string[] = [];
    const guard = createContextGuard(canvas, {
      onLost: () => calls.push('lost'),
      onRestored: () => calls.push('restored'),
    });
    expect(guard.lost).toBe(false);
    expect(canvas.count(CONTEXT_LOST_EVENT)).toBe(1);
    expect(canvas.count(CONTEXT_RESTORED_EVENT)).toBe(1);

    expect(canvas.emit(CONTEXT_LOST_EVENT)).toBe(true);
    expect(guard.lost).toBe(true);
    expect(calls).toEqual(['lost']);
  });

  it('恢復時清除旗標並呼叫 onRestored；可反覆遺失與恢復', () => {
    const canvas = new FakeCanvas();
    const calls: string[] = [];
    const guard = createContextGuard(canvas, {
      onLost: () => calls.push('lost'),
      onRestored: () => calls.push('restored'),
    });
    canvas.emit(CONTEXT_LOST_EVENT);
    canvas.emit(CONTEXT_RESTORED_EVENT);
    expect(guard.lost).toBe(false);
    canvas.emit(CONTEXT_LOST_EVENT);
    expect(guard.lost).toBe(true);
    canvas.emit(CONTEXT_RESTORED_EVENT);
    expect(guard.lost).toBe(false);
    expect(calls).toEqual(['lost', 'restored', 'lost', 'restored']);
  });

  it('重複的 lost 只通知一次但每次都 preventDefault；沒遺失過的 restored 被忽略', () => {
    const canvas = new FakeCanvas();
    const calls: string[] = [];
    const guard = createContextGuard(canvas, {
      onLost: () => calls.push('lost'),
      onRestored: () => calls.push('restored'),
    });
    canvas.emit(CONTEXT_RESTORED_EVENT);
    expect(calls).toEqual([]);
    expect(canvas.emit(CONTEXT_LOST_EVENT)).toBe(true);
    expect(canvas.emit(CONTEXT_LOST_EVENT)).toBe(true);
    expect(calls).toEqual(['lost']);
    expect(guard.lost).toBe(true);
  });

  it('回呼可省略；回呼內讀到的 lost 旗標已更新', () => {
    const canvas = new FakeCanvas();
    const silent = createContextGuard(canvas);
    expect(() => canvas.emit(CONTEXT_LOST_EVENT)).not.toThrow();
    expect(silent.lost).toBe(true);
    silent.dispose();

    const seen: boolean[] = [];
    const guard = createContextGuard(canvas, {
      onLost: () => seen.push(guard.lost),
      onRestored: () => seen.push(guard.lost),
    });
    canvas.emit(CONTEXT_LOST_EVENT);
    canvas.emit(CONTEXT_RESTORED_EVENT);
    expect(seen).toEqual([true, false]);
  });

  it('dispose 後移除監聽、不再觸發回呼也不再 preventDefault；可重複呼叫', () => {
    const canvas = new FakeCanvas();
    const calls: string[] = [];
    const guard = createContextGuard(canvas, {
      onLost: () => calls.push('lost'),
      onRestored: () => calls.push('restored'),
    });
    guard.dispose();
    guard.dispose();
    expect(canvas.count(CONTEXT_LOST_EVENT)).toBe(0);
    expect(canvas.count(CONTEXT_RESTORED_EVENT)).toBe(0);
    expect(canvas.emit(CONTEXT_LOST_EVENT)).toBe(false);
    canvas.emit(CONTEXT_RESTORED_EVENT);
    expect(calls).toEqual([]);
    expect(guard.lost).toBe(false);
  });
});
