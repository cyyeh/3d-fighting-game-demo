import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYBOARD_LAYOUTS, INPUT_BUTTONS, neutralInput, type PlayerInputState } from '../../src/types/input';
import {
  combineProviders,
  createPadPauseWatcher,
  defaultInputConfig,
  describeInputStatus,
  listConnectedGamepads,
  mergeInputStates,
  planInputs,
  planSources,
} from '../../src/game/input';
import { DEFAULT_TOUCH_LAYOUT } from '../../src/types/input';
import {
  createInputProvider,
  createTouchController,
  type GamepadLike,
  type InputEnv,
  type InputEventTarget,
} from '../../src/input';

function withButton(base: PlayerInputState, button: (typeof INPUT_BUTTONS)[number], held: boolean, pressed = false): PlayerInputState {
  return { ...base, buttons: { ...base.buttons, [button]: { held, pressed, released: false } } };
}

describe('輸入規劃', () => {
  it('PvE：P1 單人鍵盤＋任一手把，P2 為 AI', () => {
    const plans = planInputs('pve', 'p1_first');
    expect(plans[0]).toEqual({ controller: 'human', keyboard: 'solo', gamepads: [0, 1] });
    expect(plans[1].controller).toBe('ai');
  });

  it('PvP：單鍵盤左右分區，手把依指派順序各給一支', () => {
    expect(planInputs('pvp', 'p1_first').map((p) => [p.keyboard, p.gamepads])).toEqual([
      ['split_p1', [0]],
      ['split_p2', [1]],
    ]);
    expect(planInputs('pvp', 'p2_first').map((p) => p.gamepads)).toEqual([[1], [0]]);
  });

  it('連線提示：只標示實際連線的手把', () => {
    const plans = planInputs('pvp', 'p1_first');
    const none = describeInputStatus(plans, [], null);
    expect(none.players[0].gamepadIndex).toBeNull();
    expect(none.players[0].label).toBe(DEFAULT_KEYBOARD_LAYOUTS.split_p1.label);
    const one = describeInputStatus(plans, [{ index: 1, id: 'pad' }], null);
    expect(one.players[0].gamepadIndex).toBeNull();
    expect(one.players[1].gamepadIndex).toBe(1);
    expect(one.players[1].label).toContain('手把 2');
    const pve = describeInputStatus(planInputs('pve', 'p1_first'), [], 'advanced');
    expect(pve.players[1]).toMatchObject({ controller: 'ai', label: 'CPU（進階）' });
  });

  it('listConnectedGamepads 略過 null 與已斷線', () => {
    expect(
      listConnectedGamepads([null, { index: 1, id: 'a', connected: true }, { index: 2, id: 'b', connected: false }]),
    ).toEqual([{ index: 1, id: 'a' }]);
  });
});

describe('輸入合併', () => {
  it('按鍵取聯集；released 只在所有來源都放開時成立', () => {
    const kb = withButton(neutralInput(5, 'keyboard'), 'light', true, true);
    const pad = { ...neutralInput(5, 'gamepad'), buttons: { ...neutralInput(5).buttons, light: { held: false, pressed: false, released: true } } };
    const merged = mergeInputStates(5, [kb, pad]);
    expect(merged.tick).toBe(5);
    expect(merged.buttons.light).toEqual({ held: true, pressed: true, released: false });
    const releasedOnly = mergeInputStates(6, [neutralInput(6), pad]);
    expect(releasedOnly.buttons.light.released).toBe(true);
  });

  it('移動軸取幅度最大的來源，不相加超過 1', () => {
    const kb = { ...neutralInput(1, 'keyboard'), move: { x: 1, y: 0 } };
    const pad = { ...neutralInput(1, 'gamepad'), move: { x: 0.3, y: 0.2 } };
    const merged = mergeInputStates(1, [pad, kb]);
    expect(merged.move).toEqual({ x: 1, y: 0 });
    expect(merged.source).toBe('keyboard');
  });

  it('combineProviders 逐一 poll 並只釋放一次', () => {
    let disposed = 0;
    const provider = { poll: (tick: number) => neutralInput(tick, 'keyboard'), dispose: () => (disposed += 1) };
    const combined = combineProviders([provider, provider]);
    expect(combined.poll(9).tick).toBe(9);
    combined.dispose();
    combined.dispose();
    expect(disposed).toBe(2);
  });

  it('手把 Start 只在按下邊緣觸發暫停', () => {
    const watcher = createPadPauseWatcher([9]);
    const pad = (down: boolean) => ({ connected: true, buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: i === 9 && down, value: 0 })) });
    expect(watcher.poll([pad(false)])).toBe(false);
    expect(watcher.poll([pad(true)])).toBe(true);
    expect(watcher.poll([pad(true)])).toBe(false);
    expect(watcher.poll([pad(false)])).toBe(false);
    expect(watcher.poll([null, pad(true)])).toBe(true);
  });
});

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
    for (const fn of [...(this.listeners.get(type) ?? [])]) fn(event as unknown as Event);
  }
}

function pad(axes: number[], pressed: number[] = []): GamepadLike {
  return {
    connected: true,
    mapping: 'standard',
    axes,
    buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: pressed.includes(index), value: pressed.includes(index) ? 1 : 0 })),
  };
}

describe('觸控輸入規劃', () => {
  it('未傳 options 時規劃物件形狀不變，沒有 touch 欄位', () => {
    for (const mode of ['pve', 'pvp'] as const) {
      for (const plan of planInputs(mode, 'p1_first')) expect('touch' in plan).toBe(false);
      for (const plan of planInputs(mode, 'p1_first', { touch: false })) expect('touch' in plan).toBe(false);
    }
  });

  it('只有 P1 真人合併觸控；P2 與 AI 沒有', () => {
    const pve = planInputs('pve', 'p1_first', { touch: true });
    expect(pve[0]).toEqual({ controller: 'human', keyboard: 'solo', gamepads: [0, 1], touch: true });
    expect(pve[1]).toEqual({ controller: 'ai', keyboard: null, gamepads: [] });
    const pvp = planInputs('pvp', 'p2_first', { touch: true });
    expect(pvp[0]).toEqual({ controller: 'human', keyboard: 'split_p1', gamepads: [1], touch: true });
    expect(pvp[1]).toEqual({ controller: 'human', keyboard: 'split_p2', gamepads: [0] });
  });

  it('planSources：鍵盤 → 手把 → 觸控，觸控固定排最後；AI 沒有來源', () => {
    const [p1, p2] = planInputs('pve', 'p1_first', { touch: true });
    expect(planSources(p1)).toEqual([
      { kind: 'keyboard', layoutId: 'solo' },
      { kind: 'gamepad', gamepadIndex: 0 },
      { kind: 'gamepad', gamepadIndex: 1 },
      { kind: 'touch' },
    ]);
    expect(planSources(p2)).toEqual([]);
    expect(planSources(planInputs('pvp', 'p1_first')[0])).toEqual([
      { kind: 'keyboard', layoutId: 'split_p1' },
      { kind: 'gamepad', gamepadIndex: 0 },
    ]);
  });

  it('輸入狀態：觸控啟用時只在 P1 標示「觸控」，未啟用時與桌機輸出相同', () => {
    const plans = planInputs('pvp', 'p1_first', { touch: true });
    const desktop = describeInputStatus(planInputs('pvp', 'p1_first'), [{ index: 0, id: 'pad' }], null);
    expect(describeInputStatus(plans, [{ index: 0, id: 'pad' }], null)).toEqual(desktop);
    expect(describeInputStatus(plans, [{ index: 0, id: 'pad' }], null, false)).toEqual(desktop);
    expect('touch' in desktop.players[0]).toBe(false);

    const active = describeInputStatus(plans, [{ index: 0, id: 'pad' }], null, true);
    expect(active.players[0].touch).toBe(true);
    expect(active.players[0].label).toBe(`觸控＋${DEFAULT_KEYBOARD_LAYOUTS.split_p1.label}＋手把 1`);
    expect(active.players[1].touch).toBeUndefined();
    expect(active.players[1].label).toBe(DEFAULT_KEYBOARD_LAYOUTS.split_p2.label);

    const pve = describeInputStatus(planInputs('pve', 'p1_first', { touch: true }), [], 'basic', true);
    expect(pve.players[0].label).toBe(`觸控＋${DEFAULT_KEYBOARD_LAYOUTS.solo.label}`);
    expect(pve.players[1]).toEqual({ controller: 'ai', keyboardLayoutId: null, gamepadIndex: null, label: 'CPU（基礎）' });
  });

  it('defaultInputConfig 帶觸控配置', () => {
    expect(defaultInputConfig().touch).toEqual(DEFAULT_TOUCH_LAYOUT);
  });
});

describe('P1 觸控與鍵盤／手把合併', () => {
  function setup() {
    const target = new MockEventTarget();
    let pads: (GamepadLike | null)[] = [];
    const touch = createTouchController();
    const env: InputEnv = { target, getGamepads: () => pads, touch };
    const config = defaultInputConfig();
    const build = (withTouch: boolean) =>
      combineProviders(
        planSources(planInputs('pve', 'p1_first', withTouch ? { touch: true } : undefined)[0]).map((source) =>
          createInputProvider(source, config, env),
        ),
      );
    return { target, touch, setPads: (next: (GamepadLike | null)[]) => (pads = next), build };
  }

  it('按鍵取聯集：觸控、鍵盤、手把各按一鍵都生效', () => {
    const { target, touch, setPads, build } = setup();
    const input = build(true);
    target.emit('keydown', { code: 'KeyJ' });
    setPads([pad([0, 0, 0, 0], [3])]);
    touch.buttonDown(1, 'guard');
    const merged = input.poll(1);
    expect(merged.buttons.light).toEqual({ held: true, pressed: true, released: false });
    expect(merged.buttons.heavy).toEqual({ held: true, pressed: true, released: false });
    expect(merged.buttons.guard).toEqual({ held: true, pressed: true, released: false });

    // 觸控放開、鍵盤還按著同一鍵時不算放開。
    touch.buttonDown(2, 'light');
    input.poll(2);
    touch.release(2);
    const stillHeld = input.poll(3);
    expect(stillHeld.buttons.light).toEqual({ held: true, pressed: false, released: false });
    input.dispose();
  });

  it('移動軸取幅度最大的來源，不相加超過 1', () => {
    const { target, touch, setPads, build } = setup();
    const input = build(true);

    // 觸控滿推、鍵盤沒按：採用觸控。
    touch.stickStart(1, 100, 100, 50);
    touch.stickMove(1, 100, 50);
    const touchOnly = input.poll(1);
    expect(touchOnly.move).toEqual({ x: 0, y: 1 });
    expect(touchOnly.source).toBe('touch');

    // 觸控輕推、鍵盤全速：採用鍵盤。
    touch.stickMove(1, 100 + 50 * (DEFAULT_TOUCH_LAYOUT.deadzone + 0.2), 100);
    target.emit('keydown', { code: 'KeyA' });
    const keyboardWins = input.poll(2);
    expect(keyboardWins.move).toEqual({ x: -1, y: 0 });
    expect(keyboardWins.source).toBe('keyboard');
    expect(Math.hypot(keyboardWins.move.x, keyboardWins.move.y)).toBeLessThanOrEqual(1);

    // 手把半推、觸控滿推：採用觸控。
    target.emit('keyup', { code: 'KeyA' });
    setPads([pad([0.6, 0, 0, 0])]);
    touch.stickMove(1, 150, 100);
    const touchWins = input.poll(3);
    expect(touchWins.move).toEqual({ x: 1, y: 0 });
    expect(touchWins.source).toBe('touch');
    input.dispose();
  });

  it('觸控停用時合併結果與只有鍵盤／手把完全相同（含 source）', () => {
    const { target, touch, setPads, build } = setup();
    const withTouch = build(true);
    const withoutTouch = build(false);
    touch.setEnabled(false);

    // 停用後的觸控操作不得滲入。
    touch.stickStart(1, 100, 100, 50);
    touch.stickMove(1, 150, 100);
    touch.buttonDown(2, 'ultimate');

    // 全部中立：source 維持第一個來源（鍵盤）。
    const idleA = withTouch.poll(1);
    const idleB = withoutTouch.poll(1);
    expect(idleA).toEqual(idleB);
    expect(idleA.source).toBe('keyboard');
    expect(idleA).toEqual(neutralInput(1, 'keyboard'));

    target.emit('keydown', { code: 'KeyW' });
    target.emit('keydown', { code: 'KeyJ' });
    expect(withTouch.poll(2)).toEqual(withoutTouch.poll(2));

    target.emit('keyup', { code: 'KeyW' });
    target.emit('keyup', { code: 'KeyJ' });
    setPads([pad([0, -1, 0, 0], [0])]);
    const padA = withTouch.poll(3);
    const padB = withoutTouch.poll(3);
    expect(padA).toEqual(padB);
    expect(padA.source).toBe('gamepad');
    expect(padA.move).toEqual({ x: 0, y: 1 });
    withTouch.dispose();
    withoutTouch.dispose();
  });

  it('對戰中途停用（暫停）：下一個 tick 全部放開且沒有殘留的 pressed', () => {
    const { touch, build } = setup();
    const input = build(true);
    touch.stickStart(1, 100, 100, 50);
    touch.stickMove(1, 150, 100);
    touch.buttonDown(2, 'light');
    expect(input.poll(1).buttons.light.pressed).toBe(true);

    touch.buttonDown(3, 'heavy');
    touch.setEnabled(false);
    const paused = input.poll(2);
    expect(paused.move).toEqual({ x: 0, y: 0 });
    expect(INPUT_BUTTONS.filter((button) => paused.buttons[button].held || paused.buttons[button].pressed)).toEqual([]);
    expect(paused.buttons.light.released).toBe(true);
    expect(paused.source).toBe('keyboard');
    input.dispose();
  });
});
