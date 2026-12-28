import { describe, expect, it } from 'vitest';

import { DEFAULT_PVE_INPUT, DEFAULT_TOUCH_LAYOUT, INPUT_BUTTONS, type InputButton } from '../../src/types/input';
import {
  createInputProvider,
  createTouchController,
  createTouchProvider,
  stickAxesFromOffset,
  type InputEnv,
  type InputEventTarget,
} from '../../src/input';

class MockEventTarget implements InputEventTarget {
  hidden = false;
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
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event as unknown as Event);
  }

  count(type: string): number {
    return this.listeners.get(type)?.size ?? 0;
  }
}

const DEADZONE = DEFAULT_TOUCH_LAYOUT.deadzone;
const RADIUS = 60;
/** 搖桿中心（CSS px）。 */
const ORIGIN = { x: 120, y: 300 };

function heldButtons(state: { buttons: Readonly<Record<InputButton, { held: boolean }>> }): InputButton[] {
  return INPUT_BUTTONS.filter((button) => state.buttons[button].held);
}

function pressedButtons(state: { buttons: Readonly<Record<InputButton, { pressed: boolean }>> }): InputButton[] {
  return INPUT_BUTTONS.filter((button) => state.buttons[button].pressed);
}

describe('虛擬類比搖桿換算（stickAxesFromOffset）', () => {
  it('圓形死區內為 0，邊界上也是 0', () => {
    expect(stickAxesFromOffset(0, 0, RADIUS, DEADZONE)).toEqual({ x: 0, y: 0 });
    expect(stickAxesFromOffset(RADIUS * DEADZONE * 0.9, 0, RADIUS, DEADZONE)).toEqual({ x: 0, y: 0 });
    // 斜向：各軸都小於死區，但合成長度才是判斷依據。
    const inside = (RADIUS * DEADZONE * 0.99) / Math.SQRT2;
    expect(stickAxesFromOffset(inside, inside, RADIUS, DEADZONE)).toEqual({ x: 0, y: 0 });
    const outside = (RADIUS * DEADZONE * 1.2) / Math.SQRT2;
    expect(Math.hypot(...Object.values(stickAxesFromOffset(outside, outside, RADIUS, DEADZONE)))).toBeGreaterThan(0);
  });

  it('死區外把 [死區, 1] 線性重映射到 [0, 1]', () => {
    const half = stickAxesFromOffset(RADIUS * (DEADZONE + (1 - DEADZONE) * 0.5), 0, RADIUS, DEADZONE);
    expect(half.x).toBeCloseTo(0.5, 9);
    expect(half.y).toBe(0);
    expect(stickAxesFromOffset(RADIUS, 0, RADIUS, DEADZONE)).toEqual({ x: 1, y: 0 });
    // 剛出死區時接近 0，沒有跳階。
    expect(stickAxesFromOffset(RADIUS * (DEADZONE + 0.001), 0, RADIUS, DEADZONE).x).toBeLessThan(0.01);
  });

  it('超出半徑夾在 1，任何方向軸長都不超過 1', () => {
    expect(stickAxesFromOffset(RADIUS * 4, 0, RADIUS, DEADZONE)).toEqual({ x: 1, y: 0 });
    for (let degrees = 0; degrees < 360; degrees += 15) {
      const angle = (degrees * Math.PI) / 180;
      for (const reach of [0.5, 1, 1.7, 12]) {
        const axes = stickAxesFromOffset(Math.cos(angle) * RADIUS * reach, Math.sin(angle) * RADIUS * reach, RADIUS, DEADZONE);
        expect(Math.hypot(axes.x, axes.y)).toBeLessThanOrEqual(1 + 1e-12);
      }
    }
    const diagonal = stickAxesFromOffset(RADIUS * 3, -RADIUS * 3, RADIUS, DEADZONE);
    expect(Math.hypot(diagonal.x, diagonal.y)).toBeCloseTo(1, 9);
    expect(diagonal.x).toBeCloseTo(Math.SQRT1_2, 9);
    expect(diagonal.y).toBeCloseTo(Math.SQRT1_2, 9);
  });

  it('螢幕 y 向下：往上推（dy < 0）得到 y+，360° 方向保持', () => {
    expect(stickAxesFromOffset(0, -RADIUS, RADIUS, DEADZONE)).toEqual({ x: 0, y: 1 });
    expect(stickAxesFromOffset(0, RADIUS, RADIUS, DEADZONE)).toEqual({ x: 0, y: -1 });
    expect(stickAxesFromOffset(-RADIUS, 0, RADIUS, DEADZONE)).toEqual({ x: -1, y: 0 });
    for (let degrees = 0; degrees < 360; degrees += 30) {
      const angle = (degrees * Math.PI) / 180;
      const axes = stickAxesFromOffset(Math.cos(angle) * RADIUS, -Math.sin(angle) * RADIUS, RADIUS, DEADZONE);
      expect(Math.atan2(axes.y, axes.x)).toBeCloseTo(Math.atan2(Math.sin(angle), Math.cos(angle)), 9);
    }
  });

  it('半徑或座標無效時回傳 0，不產生 NaN', () => {
    for (const axes of [
      stickAxesFromOffset(Number.NaN, 10, RADIUS, DEADZONE),
      stickAxesFromOffset(10, Number.POSITIVE_INFINITY, RADIUS, DEADZONE),
      stickAxesFromOffset(0.1, 0.1, 0, DEADZONE),
      stickAxesFromOffset(10, 10, RADIUS, Number.NaN),
    ]) {
      expect(Number.isFinite(axes.x)).toBe(true);
      expect(Number.isFinite(axes.y)).toBe(true);
      expect(Math.hypot(axes.x, axes.y)).toBeLessThanOrEqual(1 + 1e-12);
    }
    expect(stickAxesFromOffset(Number.NaN, 10, RADIUS, DEADZONE)).toEqual({ x: 0, y: 0 });
  });
});

describe('多點觸控控制器：獨立 pointerId 追蹤', () => {
  it('兩指並行：一指推搖桿、另一指按鍵，互不干擾', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);

    controller.stickStart(1, ORIGIN.x, ORIGIN.y, RADIUS);
    controller.stickMove(1, ORIGIN.x + RADIUS, ORIGIN.y);
    controller.buttonDown(2, 'light');

    const first = provider.poll(1);
    expect(first.source).toBe('touch');
    expect(first.tick).toBe(1);
    expect(first.move).toEqual({ x: 1, y: 0 });
    expect(first.buttons.light).toEqual({ held: true, pressed: true, released: false });

    // 按鍵指頭放開：搖桿維持。
    controller.release(2);
    const second = provider.poll(2);
    expect(second.move).toEqual({ x: 1, y: 0 });
    expect(second.buttons.light).toEqual({ held: false, pressed: false, released: true });

    // 搖桿指頭移動與放開：不影響之後才按下的按鍵。
    controller.buttonDown(3, 'guard');
    controller.stickMove(1, ORIGIN.x, ORIGIN.y - RADIUS);
    const third = provider.poll(3);
    expect(third.move).toEqual({ x: 0, y: 1 });
    expect(heldButtons(third)).toEqual(['guard']);
    controller.release(1);
    const fourth = provider.poll(4);
    expect(fourth.move).toEqual({ x: 0, y: 0 });
    expect(fourth.buttons.guard).toEqual({ held: true, pressed: false, released: false });
  });

  it('三指：搖桿＋兩個按鍵同時按住，各自獨立放開', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);

    controller.stickStart(10, ORIGIN.x, ORIGIN.y, RADIUS);
    controller.stickMove(10, ORIGIN.x - RADIUS, ORIGIN.y + RADIUS);
    controller.buttonDown(11, 'guard');
    controller.buttonDown(12, 'dash');

    const first = provider.poll(1);
    expect(Math.hypot(first.move.x, first.move.y)).toBeCloseTo(1, 9);
    expect(first.move.x).toBeLessThan(0);
    expect(first.move.y).toBeLessThan(0);
    expect(heldButtons(first)).toEqual(['guard', 'dash']);
    expect(pressedButtons(first)).toEqual(['guard', 'dash']);

    controller.release(11);
    const second = provider.poll(2);
    expect(heldButtons(second)).toEqual(['dash']);
    expect(second.buttons.guard.released).toBe(true);
    expect(second.buttons.dash).toEqual({ held: true, pressed: false, released: false });
    expect(second.move).toEqual(first.move);

    const snapshot = controller.snapshot();
    expect(snapshot.enabled).toBe(true);
    expect(snapshot.stick.active).toBe(true);
    expect(snapshot.stick.x).toBeCloseTo(first.move.x, 12);
    expect(snapshot.held.dash).toBe(true);
    expect(snapshot.held.guard).toBe(false);
  });

  it('搖桿只屬於一個 pointerId：第二指的 stickStart / stickMove 被忽略', () => {
    const controller = createTouchController();
    controller.stickStart(1, ORIGIN.x, ORIGIN.y, RADIUS);
    controller.stickMove(1, ORIGIN.x + RADIUS, ORIGIN.y);

    controller.stickStart(2, 500, 300, RADIUS);
    controller.stickMove(2, 500, 300 - RADIUS);
    expect(controller.readStick()).toEqual({ x: 1, y: 0 });

    // 非持有者放開不影響搖桿。
    controller.release(2);
    expect(controller.readStick()).toEqual({ x: 1, y: 0 });

    // 持有者放開後，其他指頭才能接手，且以新的中心為準。
    controller.release(1);
    expect(controller.snapshot().stick).toEqual({ active: false, x: 0, y: 0 });
    controller.stickStart(2, 500, 300, RADIUS);
    controller.stickMove(2, 500, 300 - RADIUS);
    expect(controller.readStick()).toEqual({ x: 0, y: 1 });
  });

  it('同一 pointerId 不能同時持有搖桿與按鍵（先持有者優先）', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);

    controller.stickStart(1, ORIGIN.x, ORIGIN.y, RADIUS);
    controller.stickMove(1, ORIGIN.x + RADIUS, ORIGIN.y);
    controller.buttonDown(1, 'heavy');
    const withStick = provider.poll(1);
    expect(heldButtons(withStick)).toEqual([]);
    expect(pressedButtons(withStick)).toEqual([]);
    expect(withStick.move).toEqual({ x: 1, y: 0 });

    controller.buttonDown(2, 'jump');
    controller.stickStart(2, 400, 300, RADIUS);
    controller.stickMove(2, 400, 300 - RADIUS);
    const withButton = provider.poll(2);
    expect(heldButtons(withButton)).toEqual(['jump']);
    expect(withButton.move).toEqual({ x: 1, y: 0 });
  });

  it('同一 pointerId 改按另一鍵時後者取代前者；兩指按同一鍵要都放開才算放開', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);

    controller.buttonDown(5, 'light');
    expect(heldButtons(provider.poll(1))).toEqual(['light']);
    controller.buttonDown(5, 'heavy');
    const slid = provider.poll(2);
    expect(slid.buttons.light).toEqual({ held: false, pressed: false, released: true });
    expect(slid.buttons.heavy).toEqual({ held: true, pressed: true, released: false });
    controller.release(5);
    expect(heldButtons(provider.poll(3))).toEqual([]);

    controller.buttonDown(6, 'skill_1');
    controller.buttonDown(7, 'skill_1');
    const both = provider.poll(4);
    expect(both.buttons.skill_1).toEqual({ held: true, pressed: true, released: false });
    controller.release(6);
    expect(provider.poll(5).buttons.skill_1).toEqual({ held: true, pressed: false, released: false });
    controller.release(7);
    expect(provider.poll(6).buttons.skill_1).toEqual({ held: false, pressed: false, released: true });
  });

  it('release 未知的 pointerId 與無效按鍵都被忽略', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);
    controller.buttonDown(1, 'ultimate');
    controller.release(99);
    controller.buttonDown(2, 'not_a_button' as InputButton);
    controller.stickMove(3, 0, 0);
    const state = provider.poll(1);
    expect(heldButtons(state)).toEqual(['ultimate']);
    expect(state.move).toEqual({ x: 0, y: 0 });
  });
});

describe('9 鍵邊緣觸發與短觸鎖存', () => {
  it('每個戰鬥鍵都有 pressed → held → released 的完整邊緣', () => {
    expect([...DEFAULT_TOUCH_LAYOUT.buttons].sort()).toEqual([...INPUT_BUTTONS].sort());
    expect(DEFAULT_TOUCH_LAYOUT.buttons).toHaveLength(9);

    const controller = createTouchController();
    const provider = createTouchProvider(controller);
    let tick = 0;
    for (const [index, button] of DEFAULT_TOUCH_LAYOUT.buttons.entries()) {
      const pointerId = 100 + index;
      controller.buttonDown(pointerId, button);
      const down = provider.poll((tick += 1));
      expect(down.buttons[button]).toEqual({ held: true, pressed: true, released: false });
      expect(heldButtons(down)).toEqual([button]);

      const hold = provider.poll((tick += 1));
      expect(hold.buttons[button]).toEqual({ held: true, pressed: false, released: false });

      controller.release(pointerId);
      const up = provider.poll((tick += 1));
      expect(up.buttons[button]).toEqual({ held: false, pressed: false, released: true });

      const idle = provider.poll((tick += 1));
      expect(idle.buttons[button]).toEqual({ held: false, pressed: false, released: false });
    }
  });

  it('兩次 poll 之間按下又放開的短觸不漏幀，且只回報一次', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);
    provider.poll(1);

    for (const [index, button] of INPUT_BUTTONS.entries()) {
      controller.buttonDown(200 + index, button);
      controller.release(200 + index);
    }
    const tapped = provider.poll(2);
    for (const button of INPUT_BUTTONS) {
      expect(tapped.buttons[button]).toEqual({ held: false, pressed: true, released: false });
    }
    const after = provider.poll(3);
    for (const button of INPUT_BUTTONS) {
      expect(after.buttons[button]).toEqual({ held: false, pressed: false, released: false });
    }
  });

  it('按住期間放開再按（同一 tick 內連點）仍會再次回報 pressed', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);
    controller.buttonDown(1, 'light');
    expect(provider.poll(1).buttons.light.pressed).toBe(true);
    controller.release(1);
    controller.buttonDown(1, 'light');
    expect(provider.poll(2).buttons.light).toEqual({ held: true, pressed: true, released: false });
    // 同一指頭對同一鍵重複 buttonDown 不重複觸發。
    controller.buttonDown(1, 'light');
    expect(provider.poll(3).buttons.light).toEqual({ held: true, pressed: false, released: false });
  });

  it('consumeLatched 取走後即清空', () => {
    const controller = createTouchController();
    controller.buttonDown(1, 'jump');
    expect([...controller.consumeLatched()]).toEqual(['jump']);
    expect(controller.consumeLatched().size).toBe(0);
    expect(controller.readHeld().jump).toBe(true);
  });
});

describe('防卡鍵：取消、失焦、隱藏與停用', () => {
  function pressEverything(controller: ReturnType<typeof createTouchController>): void {
    controller.stickStart(1, ORIGIN.x, ORIGIN.y, RADIUS);
    controller.stickMove(1, ORIGIN.x + RADIUS, ORIGIN.y - RADIUS);
    controller.buttonDown(2, 'guard');
    controller.buttonDown(3, 'light');
  }

  function expectAllReleased(provider: ReturnType<typeof createTouchProvider>, tick: number): void {
    const cleared = provider.poll(tick);
    expect(cleared.move).toEqual({ x: 0, y: 0 });
    expect(heldButtons(cleared)).toEqual([]);
    // 清空不得殘留 pressed，否則恢復後第一個 tick 會自己出招。
    expect(pressedButtons(cleared)).toEqual([]);
    expect(cleared.buttons.guard.released).toBe(true);
    const settled = provider.poll(tick + 1);
    for (const button of INPUT_BUTTONS) {
      expect(settled.buttons[button]).toEqual({ held: false, pressed: false, released: false });
    }
  }

  it('pointercancel / lostpointercapture（release）逐指釋放', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);
    pressEverything(controller);
    expect(heldButtons(provider.poll(1))).toEqual(['light', 'guard']);
    controller.release(1);
    controller.release(2);
    controller.release(3);
    expectAllReleased(provider, 2);
    expect(controller.snapshot().stick.active).toBe(false);
  });

  it('clearAll 立即清空搖桿、按壓與尚未取走的鎖存', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);
    pressEverything(controller);
    provider.poll(1);
    controller.buttonDown(4, 'ultimate');
    controller.clearAll();
    expectAllReleased(provider, 2);
    // 清空後仍在啟用狀態，可以立刻重新操作。
    controller.buttonDown(5, 'heavy');
    expect(provider.poll(4).buttons.heavy).toEqual({ held: true, pressed: true, released: false });
  });

  it('setEnabled(false)：清空並忽略之後所有輸入，輸出中立；重新啟用後才恢復', () => {
    const controller = createTouchController();
    const provider = createTouchProvider(controller);
    pressEverything(controller);
    provider.poll(1);

    controller.setEnabled(false);
    expect(controller.enabled).toBe(false);
    expect(controller.snapshot().enabled).toBe(false);
    expectAllReleased(provider, 2);

    controller.stickStart(7, ORIGIN.x, ORIGIN.y, RADIUS);
    controller.stickMove(7, ORIGIN.x + RADIUS, ORIGIN.y);
    controller.buttonDown(8, 'heavy');
    const ignored = provider.poll(4);
    expect(ignored.source).toBe('touch');
    expect(ignored.move).toEqual({ x: 0, y: 0 });
    for (const button of INPUT_BUTTONS) {
      expect(ignored.buttons[button]).toEqual({ held: false, pressed: false, released: false });
    }
    expect(controller.snapshot().stick.active).toBe(false);

    // 停用期間按下的指頭不會在重新啟用後突然生效。
    controller.setEnabled(true);
    expect(heldButtons(provider.poll(5))).toEqual([]);
    controller.buttonDown(9, 'heavy');
    expect(provider.poll(6).buttons.heavy.pressed).toBe(true);
  });

  it('可以一開始就停用（app 啟動時在標題畫面）', () => {
    const controller = createTouchController({ enabled: false });
    controller.buttonDown(1, 'light');
    expect(controller.readHeld().light).toBe(false);
    expect(controller.consumeLatched().size).toBe(0);
  });

  it('視窗 blur、pagehide 與頁面隱藏（visibilitychange）都會清空；回到前景不清', () => {
    const target = new MockEventTarget();
    const doc = new MockEventTarget();
    const controller = createTouchController({ env: { target, document: doc } });
    const provider = createTouchProvider(controller);

    pressEverything(controller);
    provider.poll(1);
    target.emit('blur');
    expectAllReleased(provider, 2);

    pressEverything(controller);
    provider.poll(4);
    doc.hidden = true;
    doc.emit('visibilitychange', { target: doc });
    expectAllReleased(provider, 5);

    pressEverything(controller);
    provider.poll(7);
    target.emit('pagehide');
    expectAllReleased(provider, 8);

    // 回到前景（hidden = false）不應清掉正在按住的指頭。
    doc.hidden = false;
    pressEverything(controller);
    provider.poll(10);
    doc.emit('visibilitychange', { target: doc });
    expect(heldButtons(provider.poll(11))).toEqual(['light', 'guard']);
  });

  it('dispose 移除監聽並清空；provider 的 dispose 不釋放共用控制器', () => {
    const target = new MockEventTarget();
    const doc = new MockEventTarget();
    const controller = createTouchController({ env: { target, document: doc } });
    expect(target.count('blur')).toBe(1);
    expect(doc.count('visibilitychange')).toBe(1);

    const provider = createTouchProvider(controller);
    controller.buttonDown(1, 'light');
    provider.dispose();
    expect(controller.readHeld().light).toBe(true);
    expect(controller.enabled).toBe(true);

    controller.dispose();
    controller.dispose();
    expect(target.count('blur')).toBe(0);
    expect(target.count('pagehide')).toBe(0);
    expect(doc.count('visibilitychange')).toBe(0);
    expect(controller.readHeld().light).toBe(false);
    controller.buttonDown(2, 'heavy');
    expect(controller.readHeld().heavy).toBe(false);
  });
});

describe('createInputProvider：觸控來源', () => {
  it('經 env.touch 建立，輸出與控制器一致', () => {
    const controller = createTouchController();
    const env: InputEnv = { target: new MockEventTarget(), getGamepads: () => [], touch: controller };
    const provider = createInputProvider({ kind: 'touch' }, DEFAULT_PVE_INPUT, env);
    expect(provider.source).toEqual({ kind: 'touch' });
    controller.buttonDown(1, 'skill_2');
    expect(provider.poll(1).buttons.skill_2.pressed).toBe(true);
    provider.dispose();
  });

  it('缺少控制器時丟錯', () => {
    const env: InputEnv = { target: new MockEventTarget(), getGamepads: () => [] };
    expect(() => createInputProvider({ kind: 'touch' }, DEFAULT_PVE_INPUT, env)).toThrow(/touch/);
  });

  it('自訂死區經控制器套用', () => {
    const controller = createTouchController({ deadzone: 0.5 });
    controller.stickStart(1, 0, 0, 100);
    controller.stickMove(1, 40, 0);
    expect(controller.readStick()).toEqual({ x: 0, y: 0 });
    controller.stickMove(1, 75, 0);
    expect(controller.readStick().x).toBeCloseTo(0.5, 9);
  });
});

it('latches touch target selection and cycling until poll, and clears them when disabled', () => {
  const controller = createTouchController();
  const provider = createTouchProvider(controller);
  controller.targetCycle(-1);
  controller.targetSelect(0);
  expect(provider.poll(1)).toMatchObject({ targetSelect: 0 });
  expect(provider.poll(2).targetCycle).toBeUndefined();
  controller.targetCycle(1);
  expect(provider.poll(3).targetCycle).toBe(1);
  expect(provider.poll(4).targetCycle).toBeUndefined();
  controller.targetSelect(7);
  controller.setEnabled(false);
  controller.targetCycle(-1);
  controller.setEnabled(true);
  const afterResume = provider.poll(5);
  expect(afterResume.targetSelect).toBeUndefined();
  expect(afterResume.targetCycle).toBeUndefined();
  provider.dispose();
  controller.dispose();
});
