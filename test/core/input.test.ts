import { describe, expect, it } from 'vitest';

import {
  DEFAULT_GAMEPAD_LAYOUT,
  DEFAULT_PVE_INPUT,
  DEFAULT_PVP_INPUT,
  DEFAULT_TARGET_SWITCH_BINDINGS,
  STANDARD_GAMEPAD_BUTTON,
} from '../../src/types/input';
import {
  createInputProvider,
  type GamepadButtonLike,
  type GamepadLike,
  type InputEnv,
  type InputEventTarget,
} from '../../src/input';

class MockEventTarget implements InputEventTarget {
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

  emit(type: string, event: Record<string, unknown> = {}): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const fn of set) {
      fn(event as unknown as Event);
    }
  }
}

function makeKeyEvent(code: string, repeat = false): {
  code: string;
  repeat: boolean;
  defaultPrevented: boolean;
  preventDefault(): void;
} {
  const ev = {
    code,
    repeat,
    defaultPrevented: false,
    preventDefault() {
      ev.defaultPrevented = true;
    },
  };
  return ev;
}

function makePad(overrides?: {
  connected?: boolean;
  mapping?: string;
  axes?: number[];
  buttons?: Record<number, Partial<GamepadButtonLike>>;
}): GamepadLike {
  const buttons: GamepadButtonLike[] = Array.from({ length: 17 }, (_, i) => ({
    pressed: overrides?.buttons?.[i]?.pressed ?? false,
    value: overrides?.buttons?.[i]?.value ?? (overrides?.buttons?.[i]?.pressed ? 1 : 0),
  }));
  return {
    connected: overrides?.connected ?? true,
    mapping: overrides?.mapping ?? 'standard',
    axes: overrides?.axes ?? [0, 0, 0, 0],
    buttons,
  };
}

describe('驗收 10：輸入系統（鍵盤雙人分區與 Gamepad API）', () => {
  it('鍵盤邊緣觸發、輕點鎖存、repeat 忽略、preventDefault、斜向正規化與 blur 清空', () => {
    const target = new MockEventTarget();
    const env: InputEnv = { target, getGamepads: () => [] };
    const provider = createInputProvider(DEFAULT_PVE_INPUT.players[0], DEFAULT_PVE_INPUT, env);

    // 綁定鍵呼叫 preventDefault，未綁定鍵不呼叫
    const bound = makeKeyEvent('KeyJ');
    const unbound = makeKeyEvent('KeyZ');
    target.emit('keydown', bound);
    target.emit('keydown', unbound);
    expect(bound.defaultPrevented).toBe(true);
    expect(unbound.defaultPrevented).toBe(false);

    // Tick 1：pressed = true, held = true
    const s1 = provider.poll(1);
    expect(s1.source).toBe('keyboard');
    expect(s1.buttons.light).toEqual({ held: true, pressed: true, released: false });

    // Repeat 事件不重觸發 pressed
    target.emit('keydown', makeKeyEvent('KeyJ', true));
    const s2 = provider.poll(2);
    expect(s2.buttons.light).toEqual({ held: true, pressed: false, released: false });

    // 放開：released = true
    target.emit('keyup', makeKeyEvent('KeyJ'));
    const s3 = provider.poll(3);
    expect(s3.buttons.light).toEqual({ held: false, pressed: false, released: true });

    // 輕點鎖存：兩次 poll 之間按下又放開，下一次 poll 仍回報 pressed = true
    target.emit('keydown', makeKeyEvent('KeyK'));
    target.emit('keyup', makeKeyEvent('KeyK'));
    const s4 = provider.poll(4);
    expect(s4.buttons.heavy).toEqual({ held: false, pressed: true, released: false });
    const s5 = provider.poll(5);
    expect(s5.buttons.heavy).toEqual({ held: false, pressed: false, released: false });

    // 斜向移動正規化（長度 1）
    target.emit('keydown', makeKeyEvent('KeyW'));
    target.emit('keydown', makeKeyEvent('KeyD'));
    const sDiag = provider.poll(6);
    expect(Math.hypot(sDiag.move.x, sDiag.move.y)).toBeCloseTo(1, 9);
    expect(sDiag.move.x).toBeGreaterThan(0);
    expect(sDiag.move.y).toBeGreaterThan(0);

    // blur 清空按住狀態
    target.emit('blur');
    const sBlur = provider.poll(7);
    expect(sBlur.move).toEqual({ x: 0, y: 0 });

    // visibilitychange (hidden) 清空
    target.emit('keydown', makeKeyEvent('KeyL'));
    provider.poll(8);
    target.emit('visibilitychange', { target: { hidden: true } });
    const sVis = provider.poll(9);
    expect(sVis.buttons.guard.held).toBe(false);

    provider.dispose();
  });

  it('單鍵盤雙人分區（split_p1 / split_p2）共用同一 target 互不干擾', () => {
    const target = new MockEventTarget();
    const env: InputEnv = { target, getGamepads: () => [] };
    const p1 = createInputProvider(DEFAULT_PVP_INPUT.players[0], DEFAULT_PVP_INPUT, env);
    const p2 = createInputProvider(DEFAULT_PVP_INPUT.players[1], DEFAULT_PVP_INPUT, env);

    // P1 按 W + F（輕），P2 按 ArrowLeft + KeyK（輕）
    target.emit('keydown', makeKeyEvent('KeyW'));
    target.emit('keydown', makeKeyEvent('KeyF'));
    target.emit('keydown', makeKeyEvent('ArrowLeft'));
    target.emit('keydown', makeKeyEvent('KeyK'));

    const i1 = p1.poll(1);
    const i2 = p2.poll(1);

    expect(i1.move).toEqual({ x: 0, y: 1 });
    expect(i1.buttons.light.pressed).toBe(true);
    expect(i1.buttons.heavy.pressed).toBe(false);

    expect(i2.move).toEqual({ x: -1, y: 0 });
    expect(i2.buttons.light.pressed).toBe(true);
    expect(i2.buttons.heavy.pressed).toBe(false);

    p1.dispose();
    p2.dispose();
  });

  it('手把死區、軸符號（上推 raw y=-1 → move.y=+1）、十字鍵、扳機門檻與斷線中立輸入', () => {
    const target = new MockEventTarget();
    let currentPads: (GamepadLike | null)[] = [];
    const env: InputEnv = { target, getGamepads: () => currentPads };
    const padProvider = createInputProvider({ kind: 'gamepad', gamepadIndex: 0 }, DEFAULT_PVP_INPUT, env);

    // 1. 斷線 / 無手把 → neutralInput
    const sNone = padProvider.poll(1);
    expect(sNone.source).toBe('gamepad');
    expect(sNone.move).toEqual({ x: 0, y: 0 });
    expect(sNone.buttons.light.held).toBe(false);

    // 2. 非 standard mapping → neutralInput
    currentPads = [makePad({ mapping: 'non-standard', axes: [1, -1, 0, 0] })];
    expect(padProvider.poll(2).move).toEqual({ x: 0, y: 0 });

    // 3. 死區內（<= 0.2）回傳 0
    currentPads = [makePad({ axes: [0.1, -0.15, 0, 0] })];
    expect(padProvider.poll(3).move).toEqual({ x: 0, y: 0 });

    // 4. 搖桿上推 raw y = -1 → move.y = +1；半推 raw y = -0.6 → 重映射 (0.6 - 0.2) / 0.8 = 0.5
    currentPads = [makePad({ axes: [0, -1, 0, 0] })];
    expect(padProvider.poll(4).move).toEqual({ x: 0, y: 1 });

    currentPads = [makePad({ axes: [0, -0.6, 0, 0] })];
    expect(padProvider.poll(5).move.y).toBeCloseTo(0.5, 6);

    // 5. 十字鍵斜向移動長度上限 1
    currentPads = [
      makePad({
        buttons: {
          [STANDARD_GAMEPAD_BUTTON.DPAD_UP]: { pressed: true, value: 1 },
          [STANDARD_GAMEPAD_BUTTON.DPAD_RIGHT]: { pressed: true, value: 1 },
        },
      }),
    ];
    const sDpad = padProvider.poll(6);
    expect(Math.hypot(sDpad.move.x, sDpad.move.y)).toBeCloseTo(1, 6);
    expect(sDpad.move.x).toBeGreaterThan(0);
    expect(sDpad.move.y).toBeGreaterThan(0);

    // 6. LT / RT 類比扳機門檻（0.49 不觸發、0.50 觸發）
    currentPads = [
      makePad({
        buttons: {
          [STANDARD_GAMEPAD_BUTTON.LT]: { pressed: true, value: DEFAULT_GAMEPAD_LAYOUT.triggerThreshold - 0.01 },
          [STANDARD_GAMEPAD_BUTTON.RT]: { pressed: true, value: DEFAULT_GAMEPAD_LAYOUT.triggerThreshold },
        },
      }),
    ];
    const sTrig = padProvider.poll(7);
    expect(sTrig.buttons.skill_2.held).toBe(false);
    expect(sTrig.buttons.skill_3.held).toBe(true);
    expect(sTrig.buttons.skill_3.pressed).toBe(true);

    // 7. 斷線重回中立
    currentPads = [makePad({ connected: false, axes: [1, -1, 0, 0] })];
    const sDisc = padProvider.poll(8);
    expect(sDisc.move).toEqual({ x: 0, y: 0 });
    expect(sDisc.buttons.skill_3.held).toBe(false);

    padProvider.dispose();
  });

  it('createInputProvider 對 ai / none 擲錯', () => {
    const env: InputEnv = { target: new MockEventTarget(), getGamepads: () => [] };
    expect(() => createInputProvider({ kind: 'ai' }, DEFAULT_PVE_INPUT, env)).toThrow();
    expect(() => createInputProvider({ kind: 'none' }, DEFAULT_PVE_INPUT, env)).toThrow();
  });
});

describe('multiplayer target input', () => {
  it('latches a short keyboard tap and ignores OS repeats until keyup', () => {
    const target = new MockEventTarget();
    const provider = createInputProvider({ kind: 'keyboard', layoutId: 'solo' }, DEFAULT_PVE_INPUT, {
      target, getGamepads: () => [],
    });
    target.emit('keydown', makeKeyEvent('KeyE'));
    target.emit('keyup', makeKeyEvent('KeyE'));
    expect(provider.poll(1).targetCycle).toBe(1);
    expect(provider.poll(2).targetCycle).toBeUndefined();
    target.emit('keydown', makeKeyEvent('KeyQ'));
    expect(provider.poll(3).targetCycle).toBe(-1);
    target.emit('keydown', makeKeyEvent('KeyQ', true));
    expect(provider.poll(4).targetCycle).toBeUndefined();
    target.emit('keyup', makeKeyEvent('KeyQ'));
    target.emit('keydown', makeKeyEvent('KeyQ'));
    target.emit('blur');
    expect(provider.poll(5).targetCycle).toBeUndefined();
    provider.dispose();
  });

  it('supports custom keyboard bindings routed through the provider factory', () => {
    const target = new MockEventTarget();
    const provider = createInputProvider({ kind: 'keyboard', layoutId: 'solo' }, {
      ...DEFAULT_PVE_INPUT,
      targetSwitch: {
        ...DEFAULT_TARGET_SWITCH_BINDINGS,
        keyboard: { next: ['KeyC'], prev: ['KeyV'] },
      },
    }, { target, getGamepads: () => [] });
    target.emit('keydown', makeKeyEvent('KeyE'));
    target.emit('keydown', makeKeyEvent('KeyV'));
    expect(provider.poll(1).targetCycle).toBe(-1);
    provider.dispose();
  });

  it('requires stick recentering and emits one edge for each L3 or Back press', () => {
    let pad = makePad();
    const provider = createInputProvider({ kind: 'gamepad', gamepadIndex: 0 }, DEFAULT_PVE_INPUT, {
      target: new MockEventTarget(), getGamepads: () => [pad],
    });
    const seq = [0.59, 0.6, 0.8, 0.31, -0.8, 0.3, -0.6];
    expect(seq.map((value, tick) => {
      pad = makePad({ axes: [0, 0, value, 0] });
      return provider.poll(tick).targetCycle;
    })).toEqual([undefined, 1, undefined, undefined, undefined, undefined, -1]);

    pad = makePad({ buttons: { [STANDARD_GAMEPAD_BUTTON.LS]: { pressed: true } } });
    expect(provider.poll(10).targetCycle).toBe(1);
    expect(provider.poll(11).targetCycle).toBeUndefined();
    pad = makePad({ buttons: { [STANDARD_GAMEPAD_BUTTON.BACK]: { pressed: true } } });
    expect(provider.poll(12).targetCycle).toBe(-1);
    pad = makePad({ connected: false });
    expect(provider.poll(13).targetCycle).toBeUndefined();
    provider.dispose();
  });
});
