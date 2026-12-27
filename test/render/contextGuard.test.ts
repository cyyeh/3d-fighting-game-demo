import { describe, expect, it } from 'vitest';
import {
  CONTEXT_LOST_EVENT,
  CONTEXT_RESTORED_EVENT,
  GL_HANDLE_PAIRS,
  createContextGuard,
  installGlHandleGuard,
  type ContextEventTarget,
  type GlContextLike,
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

interface FakeGlState {
  lost: boolean;
  created: Array<{ op: string; handle: object }>;
  deleted: Array<{ op: string; handle: unknown }>;
  gl: GlContextLike;
}

function makeFakeGl(onPrototype = false): FakeGlState {
  const state: FakeGlState = {
    lost: false,
    created: [],
    deleted: [],
    gl: {},
  };
  let seq = 0;
  const methods: Record<string, unknown> = {
    isContextLost: () => state.lost,
  };
  for (const [createName, deleteName] of GL_HANDLE_PAIRS) {
    methods[createName] = function () {
      const handle = { id: ++seq, op: createName };
      state.created.push({ op: createName, handle });
      return handle;
    };
    methods[deleteName] = function (handle: unknown) {
      state.deleted.push({ op: deleteName, handle });
    };
  }
  state.gl = onPrototype ? Object.assign(Object.create(methods) as GlContextLike, {}) : methods;
  return state;
}

describe('WebGL handle 世代守門（installGlHandleGuard）', () => {
  it('尚未遺失（generation 0）時所有 create/delete 原樣透傳，含安裝前建立的 handle', () => {
    const fake = makeFakeGl(true);
    const preExisting = (fake.gl.createFramebuffer as () => object)();
    const guard = installGlHandleGuard(fake.gl);
    expect(guard.generation).toBe(0);

    const buf = (fake.gl.createBuffer as () => object)();
    (fake.gl.deleteFramebuffer as (h: unknown) => void)(preExisting);
    (fake.gl.deleteBuffer as (h: unknown) => void)(buf);
    expect(fake.deleted).toEqual([
      { op: 'deleteFramebuffer', handle: preExisting },
      { op: 'deleteBuffer', handle: buf },
    ]);
    guard.dispose();
  });

  it('context 遺失後（invalidate）跳過全部舊世代 handle 的 delete*，只放行新世代 handle 且防止重複刪除', () => {
    const fake = makeFakeGl(true);
    const guard = installGlHandleGuard(fake.gl);

    const oldHandles = GL_HANDLE_PAIRS.map(([createName, deleteName]) => ({
      deleteName,
      handle: (fake.gl[createName] as () => object)(),
    }));

    // 模擬 webglcontextlost → webglcontextrestored
    fake.lost = true;
    guard.invalidate();
    expect(guard.generation).toBe(1);

    // 遺失期間就算驅動回傳假物件也不得加入有效集合
    const duringLost = (fake.gl.createTexture as () => object)();
    fake.lost = false;

    // 恢復後新建立的 handle 屬於 generation 1
    const newHandles = GL_HANDLE_PAIRS.map(([createName, deleteName]) => ({
      deleteName,
      handle: (fake.gl[createName] as () => object)(),
    }));

    // 舊世代與遺失期間 handle 全部被擋下（零 INVALID_OPERATION）
    for (const { deleteName, handle } of oldHandles) {
      (fake.gl[deleteName] as (h: unknown) => void)(handle);
    }
    (fake.gl.deleteTexture as (h: unknown) => void)(duringLost);
    expect(fake.deleted).toEqual([]);

    // 新世代 handle 正常釋放一次；二次釋放跳過
    for (const { deleteName, handle } of newHandles) {
      (fake.gl[deleteName] as (h: unknown) => void)(handle);
      (fake.gl[deleteName] as (h: unknown) => void)(handle);
    }
    expect(fake.deleted).toHaveLength(GL_HANDLE_PAIRS.length);
    for (let i = 0; i < GL_HANDLE_PAIRS.length; i += 1) {
      expect(fake.deleted[i]).toEqual({ op: newHandles[i]!.deleteName, handle: newHandles[i]!.handle });
    }

    // null／undefined 仍安全透傳
    (fake.gl.deleteTexture as (h: unknown) => void)(null);
    expect(fake.deleted.at(-1)).toEqual({ op: 'deleteTexture', handle: null });

    guard.dispose();
  });

  it('支援連續多次 context 遺失／恢復，且 dispose 後還原原型與自有方法', () => {
    const fake = makeFakeGl(true);
    const protoCreate = Object.getPrototypeOf(fake.gl).createVertexArray;
    const guard = installGlHandleGuard(fake.gl);

    guard.invalidate();
    const vao1 = (fake.gl.createVertexArray as () => object)();
    guard.invalidate();
    expect(guard.generation).toBe(2);
    const vao2 = (fake.gl.createVertexArray as () => object)();

    (fake.gl.deleteVertexArray as (h: unknown) => void)(vao1);
    (fake.gl.deleteVertexArray as (h: unknown) => void)(vao2);
    expect(fake.deleted).toEqual([{ op: 'deleteVertexArray', handle: vao2 }]);

    guard.dispose();
    guard.dispose();
    expect(Object.prototype.hasOwnProperty.call(fake.gl, 'createVertexArray')).toBe(false);
    expect(fake.gl.createVertexArray).toBe(protoCreate);

    // 允許 null／undefined 或缺少 WebGL2 方法的簡易 context
    const emptyGuard = installGlHandleGuard(null);
    emptyGuard.invalidate();
    emptyGuard.dispose();
    expect(emptyGuard.generation).toBe(1);
  });
});
