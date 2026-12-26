import { describe, expect, it } from 'vitest';
import { DEFAULT_KEYBOARD_LAYOUTS, INPUT_BUTTONS, neutralInput, type PlayerInputState } from '../../src/types/input';
import {
  combineProviders,
  createPadPauseWatcher,
  describeInputStatus,
  listConnectedGamepads,
  mergeInputStates,
  planInputs,
} from '../../src/game/input';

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
