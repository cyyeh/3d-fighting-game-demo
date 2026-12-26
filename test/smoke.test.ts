import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  ACTION_STATES,
  ATTACK_ACTION_STATES,
  COMBAT_BASELINE,
  FIGHTER_IDS,
  LOOPING_ACTION_STATES,
  PLAYER_SLOTS,
  STAGE_IDS,
  forwardFromYaw,
  moveIdOf,
  yawFromDirection,
  type DeepReadonly,
  type MatchState,
} from '../src/types/combat';
import {
  DEFAULT_GAMEPAD_LAYOUT,
  DEFAULT_KEYBOARD_LAYOUTS,
  INPUT_BUTTONS,
  KEYBOARD_LAYOUT_IDS,
  neutralInput,
  screenMoveToWorld,
  type KeyboardLayout,
} from '../src/types/input';
import { CHARACTER_SCALE, SOCKET_NAMES } from '../src/types/assets';
import { ARENA_GEOMETRY, CAMERA_CLEARANCE, STAGE_PERF_BUDGET, isInsideCombatArea } from '../src/types/stage';
import { ROSTER, ROSTER_ORDER } from '../src/data/roster';
import { STAGES, STAGE_ORDER } from '../src/data/stages';

const close = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) < eps;

describe('識別碼與列舉', () => {
  it('職業、場地與動作狀態完整且不重複', () => {
    expect(FIGHTER_IDS).toEqual(['chef', 'firefighter', 'surgeon', 'worker']);
    expect(STAGE_IDS).toEqual(['kitchen', 'warehouse', 'operating_room', 'construction_site']);
    expect(ACTION_STATES).toHaveLength(20);
    expect(new Set(ACTION_STATES).size).toBe(ACTION_STATES.length);
    for (const s of [...ATTACK_ACTION_STATES, ...LOOPING_ACTION_STATES]) expect(ACTION_STATES).toContain(s);
    expect(moveIdOf('chef', 'skill_1')).toBe('chef:skill_1');
  });

  it('可變 MatchState 可直接指派為 DeepReadonly 快照（型別層檢查）', () => {
    const mutable = null as unknown as MatchState;
    const snapshot: DeepReadonly<MatchState> = mutable;
    expect(snapshot).toBeNull();
  });
});

describe('職業陣容資料', () => {
  it('四位職業皆有完整 8 招與一致的主場', () => {
    expect(ROSTER_ORDER).toEqual(FIGHTER_IDS);
    const homeStages = new Set<string>();
    for (const id of FIGHTER_IDS) {
      const spec = ROSTER[id];
      expect(spec.id).toBe(id);
      expect(spec.name.length).toBeGreaterThan(0);
      expect(STAGE_IDS).toContain(spec.homeStage);
      expect(STAGES[spec.homeStage].homeFighter).toBe(id);
      homeStages.add(spec.homeStage);

      const weaponIds = new Set(spec.weapons.map((w) => w.id));
      for (const slot of ATTACK_ACTION_STATES) {
        const move = spec.moves[slot];
        expect(move.slot).toBe(slot);
        expect(move.name.length).toBeGreaterThan(0);
        expect(move.description.length).toBeGreaterThan(0);
        expect(move.reachMeters).toBeGreaterThanOrEqual(0);
        if (move.weaponId !== null) expect(weaponIds).toContain(move.weaponId);
        expect(move.meterCost).toBe(slot === 'ultimate' ? COMBAT_BASELINE.ultimateMeterCost : 0);
      }
    }
    expect(homeStages.size).toBe(4);
  });

  it('外觀規格符合比例尺與掛載點契約', () => {
    for (const id of FIGHTER_IDS) {
      const { visual, weapons } = ROSTER[id];
      expect(Math.abs(visual.heightMeters - CHARACTER_SCALE.standingHeight)).toBeLessThanOrEqual(
        CHARACTER_SCALE.heightTolerance,
      );
      const weaponIds = new Set(weapons.map((w) => w.id));
      for (const prop of visual.props) {
        expect(SOCKET_NAMES).toContain(prop.socket);
        if (prop.stowedSocket) expect(SOCKET_NAMES).toContain(prop.stowedSocket);
        if (prop.weaponId !== null) expect(weaponIds).toContain(prop.weaponId);
      }
      // 每把戰鬥武器都要有對應的綁定道具。
      for (const weaponId of weaponIds) expect(visual.props.some((p) => p.weaponId === weaponId)).toBe(true);
    }
  });
});

describe('場地資料與競技場幾何', () => {
  it('四張場地完整，動態光源數不超過預算', () => {
    expect(STAGE_ORDER).toEqual(STAGE_IDS);
    for (const id of STAGE_IDS) {
      const stage = STAGES[id];
      expect(stage.id).toBe(id);
      expect(stage.name.length).toBeGreaterThan(0);
      const lights = 1 + stage.lighting.accents.reduce((sum, a) => sum + a.count, 0);
      expect(lights).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxDynamicLights);
    }
  });

  it('出生點在戰鬥區內、互相面對，裝飾線留有角色半徑緩衝', () => {
    expect(ARENA_GEOMETRY.decorationMinRadius).toBeGreaterThan(
      ARENA_GEOMETRY.combatRadius + CHARACTER_SCALE.collisionRadius,
    );
    expect(CAMERA_CLEARANCE.orbitMaxRadius).toBeGreaterThan(ARENA_GEOMETRY.decorationMinRadius);
    const [p1, p2] = ARENA_GEOMETRY.spawnPoints;
    expect(p1).toEqual({ x: -3.5, y: 0, z: 0 });
    expect(p2).toEqual({ x: 3.5, y: 0, z: 0 });
    for (const slot of PLAYER_SLOTS) {
      const self = ARENA_GEOMETRY.spawnPoints[slot];
      const other = ARENA_GEOMETRY.spawnPoints[slot === 0 ? 1 : 0];
      expect(isInsideCombatArea(self)).toBe(true);
      const facing = forwardFromYaw(ARENA_GEOMETRY.spawnFacingYaw[slot]);
      const toOther = { x: other.x - self.x, z: other.z - self.z };
      const len = Math.hypot(toOther.x, toOther.z);
      expect(close(facing.x, toOther.x / len) && close(facing.z, toOther.z / len)).toBe(true);
    }
  });
});

describe('座標與輸入慣例', () => {
  it('yaw = 0 面向 +Z，與 yawFromDirection 互逆', () => {
    const f = forwardFromYaw(0);
    expect(close(f.x, 0) && close(f.z, 1)).toBe(true);
    expect(close(yawFromDirection(1, 0), Math.PI / 2)).toBe(true);
  });

  it('螢幕相對移動：viewYaw = π 時螢幕右 = +X、螢幕上 = -Z', () => {
    const right = screenMoveToWorld({ x: 1, y: 0 }, Math.PI);
    const up = screenMoveToWorld({ x: 0, y: 1 }, Math.PI);
    expect(close(right.x, 1) && close(right.z, 0)).toBe(true);
    expect(close(up.x, 0) && close(up.z, -1)).toBe(true);
  });

  it('每個鍵位配置都綁定全部邏輯按鍵，且雙人分區互不重疊', () => {
    const keysOf = (layout: KeyboardLayout): string[] => [
      ...Object.values(layout.move).flat(),
      ...INPUT_BUTTONS.flatMap((b) => layout.buttons[b]),
    ];
    for (const id of KEYBOARD_LAYOUT_IDS) {
      const layout = DEFAULT_KEYBOARD_LAYOUTS[id];
      expect(layout.id).toBe(id);
      for (const b of INPUT_BUTTONS) expect(layout.buttons[b].length).toBeGreaterThan(0);
      const keys = keysOf(layout);
      expect(new Set(keys).size).toBe(keys.length);
    }
    const p1 = new Set(keysOf(DEFAULT_KEYBOARD_LAYOUTS.split_p1));
    const overlap = keysOf(DEFAULT_KEYBOARD_LAYOUTS.split_p2).filter((k) => p1.has(k));
    expect(overlap).toEqual([]);

    const pad = INPUT_BUTTONS.flatMap((b) => DEFAULT_GAMEPAD_LAYOUT.buttons[b]);
    expect(new Set(pad).size).toBe(pad.length);
    // standard mapping 搖桿上推為負：上推（raw y = -1）必須得到 MoveAxes.y = +1。
    expect(-1 * DEFAULT_GAMEPAD_LAYOUT.moveAxisSign.y).toBe(1);
    expect(DEFAULT_GAMEPAD_LAYOUT.moveAxisSign.x).toBe(1);

    const neutral = neutralInput(0);
    expect(INPUT_BUTTONS.every((b) => !neutral.buttons[b].held)).toBe(true);
  });
});

describe('契約檔不得在執行期依賴 three', () => {
  const read = (name: string): string =>
    readFileSync(fileURLToPath(new URL(`../src/types/${name}`, import.meta.url)), 'utf8');

  it('combat.ts / input.ts 完全不引用 three；assets.ts / stage.ts 僅 import type', () => {
    for (const file of ['combat.ts', 'input.ts']) expect(read(file)).not.toMatch(/from\s+['"]three['"]/);
    for (const file of ['assets.ts', 'stage.ts']) {
      const imports = read(file).match(/^import .* from ['"]three['"];?$/gm) ?? [];
      expect(imports.length).toBeGreaterThan(0);
      for (const line of imports) expect(line.startsWith('import type ')).toBe(true);
    }
  });
});
