import { describe, expect, it } from 'vitest';

import { INPUT_BUTTONS, neutralInput } from '../../src/types/input';
import type { ButtonState, InputButton, PlayerInputState } from '../../src/types/input';
import {
  DEFAULT_INPUT_STALE_MS,
  buildRoomInputMessage,
  createRoomInputMerger,
  dequantizeViewYaw,
  quantizeViewYaw,
} from '../../src/net';

function makeInput(
  tick: number,
  opts?: {
    move?: { x: number; y: number };
    held?: readonly InputButton[];
    pressed?: readonly InputButton[];
    released?: readonly InputButton[];
    targetCycle?: 1 | -1;
    targetSelect?: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;
  },
): PlayerInputState {
  const buttons = {} as Record<InputButton, ButtonState>;
  const heldSet = new Set(opts?.held ?? []);
  const pressedSet = new Set(opts?.pressed ?? []);
  const releasedSet = new Set(opts?.released ?? []);
  for (const b of INPUT_BUTTONS) {
    buttons[b] = {
      held: heldSet.has(b),
      pressed: pressedSet.has(b),
      released: releasedSet.has(b),
    };
  }
  return {
    tick,
    move: opts?.move ?? { x: 0, y: 0 },
    buttons,
    source: 'keyboard',
    ...(opts?.targetCycle !== undefined ? { targetCycle: opts.targetCycle } : {}),
    ...(opts?.targetSelect !== undefined ? { targetSelect: opts.targetSelect } : {}),
  };
}

describe('roomInput（加入方上行編碼與房主端多席位輸入合併）', () => {
  it('單一 tick 內收到多筆訊息：held/move/viewYaw 取最後一筆、pressed/released 做 OR、target/select 取首個有效值（含 select=0）', () => {
    const merger = createRoomInputMerger({
      matchId: 5,
      slotSeats: [0, 2, 5],
      inputStaleMs: DEFAULT_INPUT_STALE_MS,
    });

    // 席位 2 在同一 tick 內先後送兩筆：第一筆按下 light + targetCycle +1 + select=0，第二筆放開 light 並按住 heavy + targetCycle -1 + select=2
    const m1 = buildRoomInputMessage(
      5,
      1,
      makeInput(1, {
        move: { x: 1, y: 0 },
        held: ['light'],
        pressed: ['light'],
        targetCycle: 1,
        targetSelect: 0,
      }),
      0.5,
    );
    const m2 = buildRoomInputMessage(
      5,
      2,
      makeInput(2, {
        move: { x: 0, y: -1 },
        held: ['heavy'],
        pressed: ['heavy'],
        released: ['light'],
        targetCycle: -1,
        targetSelect: 2,
      }),
      -1.25,
    );

    expect(merger.push(2, m1, 1000)).toBe(true);
    expect(merger.push(2, m2, 1010)).toBe(true);

    // 過舊 seq 或錯誤 matchId 或觀戰席位（seat 3）一律忽略
    expect(merger.push(2, m1, 1012)).toBe(false);
    expect(merger.push(2, { ...m2, matchId: 99, seq: 3 }, 1012)).toBe(false);
    expect(merger.push(3, { ...m2, seq: 3 }, 1012)).toBe(false);

    const hostLocal = makeInput(10, { move: { x: 0.5, y: 0.5 }, held: ['guard'], pressed: ['jump'] });
    const merged = merger.consume(10, 1016, { input: hostLocal, viewYaw: Math.PI / 4 });

    expect(merged.tick).toBe(10);
    expect(merged.players).toHaveLength(3);
    // slot 0 = host seat 0，直接使用本機輸入
    expect(merged.players[0]).toBe(hostLocal);
    expect(merged.viewYaw).toBe(dequantizeViewYaw(quantizeViewYaw(Math.PI / 4)));
    expect(merged.playerViewYaws?.[0]).toBe(merged.viewYaw);

    // slot 1 = seat 2：move/held/viewYaw 取最後一筆 (m2)，pressed/released 取 OR (m1 | m2)
    const p1 = merged.players[1];
    expect(p1.move.x).toBe(0);
    expect(p1.move.y).toBe(-1);
    expect(p1.buttons.light.held).toBe(false);
    expect(p1.buttons.light.pressed).toBe(true); // 輕點鎖存未遺失！
    expect(p1.buttons.light.released).toBe(true);
    expect(p1.buttons.heavy.held).toBe(true);
    expect(p1.buttons.heavy.pressed).toBe(true);
    expect(p1.targetCycle).toBe(1); // 首個有效值 (+1)
    expect(p1.targetSelect).toBe(0); // 首個有效值 (slot 0 不可誤判為 falsy)
    expect(merged.playerViewYaws?.[1]).toBe(dequantizeViewYaw(quantizeViewYaw(-1.25)));

    // slot 2 = seat 5 尚未收到訊息 → neutralInput
    expect(merged.players[2]).toEqual(neutralInput(10));

    // 下一個 tick（1032 ms，在 250 ms 內）沒有新訊息：沿用 held 與 move，但 pressed/released/target/select 清空
    const nextMerged = merger.consume(11, 1032, { input: neutralInput(11), viewYaw: 0 });
    const p1Next = nextMerged.players[1];
    expect(p1Next.move.y).toBe(-1);
    expect(p1Next.buttons.heavy.held).toBe(true);
    expect(p1Next.buttons.heavy.pressed).toBe(false);
    expect(p1Next.buttons.light.pressed).toBe(false);
    expect(p1Next.buttons.light.released).toBe(false);
    expect(p1Next.targetCycle).toBeUndefined();
    expect(p1Next.targetSelect).toBeUndefined();

    // 超過 inputStaleMs（1010 + 251 = 1261 ms）→ 退回 neutralInput
    const staleMerged = merger.consume(25, 1261, { input: neutralInput(25), viewYaw: 0 });
    expect(staleMerged.players[1]).toEqual(neutralInput(25));
  });

  it('targetCycle = -1 與未指定 targetSelect 對應正確，且 clearSeat 立即歸零', () => {
    const merger = createRoomInputMerger({ matchId: 1, slotSeats: [1, 4] });
    const m = buildRoomInputMessage(
      1,
      1,
      makeInput(1, { held: ['dash'], targetCycle: -1 }),
      0,
    );
    expect(m.target).toBe(2);
    expect(m.select).toBe(-1);

    merger.push(1, m, 500);
    const out = merger.consume(1, 510);
    expect(out.players[0].targetCycle).toBe(-1);
    expect(out.players[0].targetSelect).toBeUndefined();
    expect(out.players[0].buttons.dash.held).toBe(true);

    merger.clearSeat(1);
    const afterClear = merger.consume(2, 520);
    expect(afterClear.players[0]).toEqual(neutralInput(2));
  });
});
