import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  ACTION_STATES,
  ATTACK_ACTION_STATES,
  BASE_FIGHTER_IDS,
  BASE_STAGE_IDS,
  COMBAT_BASELINE,
  EXPANSION_FIGHTER_IDS,
  EXPANSION_STAGE_IDS,
  FIGHTER_IDS,
  FIGHTER_MECHANIC_KINDS,
  GROUND_ZONE_KINDS,
  LOOPING_ACTION_STATES,
  PLAYER_SLOTS,
  PROJECTILE_KINDS,
  STAGE_IDS,
  STATUS_EFFECT_KINDS,
  forwardFromYaw,
  moveIdOf,
  roomSyncModeFor,
  validateBattleLineup,
  yawFromDirection,
  type DeepReadonly,
  type FighterId,
  type MatchState,
  type MoveSpec,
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
import { CHARACTER_SCALE, CROWD_PERF_PROFILES, SOCKET_NAMES, crowdPerformanceProfile, type CharacterPalette } from '../src/types/assets';
import { ARENA_GEOMETRY, CAMERA_CLEARANCE, STAGE_PERF_BUDGET, arenaSpawnLayout, isInsideCombatArea } from '../src/types/stage';
import { ROSTER, ROSTER_ORDER } from '../src/data/roster';
import { STAGES, STAGE_ORDER } from '../src/data/stages';

const close = (a: number, b: number, eps = 1e-9): boolean => Math.abs(a - b) < eps;
const readRepoFile = (relative: string): string =>
  readFileSync(fileURLToPath(new URL(`../${relative}`, import.meta.url)), 'utf8');

/** WCAG 相對亮度對比度。 */
function contrastRatio(a: string, b: string): number {
  const lum = (hex: string): number => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r, g, bl] = c.map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

// ---------------------------------------------------------------------------
// docs/expansion-12-spec.md 機器可讀表（§0 名單、§2.1 64 招基準）
// ---------------------------------------------------------------------------

const SPEC = readRepoFile('docs/expansion-12-spec.md');
const cells = (line: string): string[] =>
  line
    .split('|')
    .slice(1, -1)
    .map((c) => c.trim().replace(/`/g, ''));
const listCell = (c: string): string[] => (c === '—' ? [] : c.split(',').map((x) => x.trim()));
const optCell = (c: string): string | undefined => (c === '—' ? undefined : c);

interface SpecFighterRow {
  id: string;
  mechanic: string;
  weapons: string[];
  stage: string;
}
const SPEC_FIGHTERS: SpecFighterRow[] = SPEC.split('\n')
  .filter((l) => /^\| \d+ \| `\w+` \|/.test(l))
  .map((l) => {
    const c = cells(l);
    return { id: c[1]!, mechanic: c[5]!, weapons: listCell(c[6]!), stage: c[7]! };
  });

interface SpecMoveRow {
  moveId: string;
  name: string;
  total: number;
  hits: number[];
  activeEnd: number;
  whiffJumpTo?: number;
  jumpTo?: number;
  hitCount: number;
  reach: number;
  weaponId: string | null;
  tags: string[];
  status?: string;
  zone?: string;
  projectile?: string;
}
const SPEC_MOVES: SpecMoveRow[] = SPEC.split('\n')
  .filter((l) => /^\| `\w+:\w+` \|/.test(l))
  .map((l) => {
    const c = cells(l);
    const num = (v: string): number | undefined => (v === '—' ? undefined : Number(v));
    return {
      moveId: c[0]!,
      name: c[1]!,
      total: Number(c[2]),
      hits: listCell(c[3]!).map(Number),
      activeEnd: Number(c[4]),
      whiffJumpTo: num(c[5]!),
      jumpTo: num(c[6]!),
      hitCount: Number(c[7]),
      reach: Number(c[8]),
      weaponId: optCell(c[9]!) ?? null,
      tags: listCell(c[10]!),
      status: optCell(c[11]!),
      zone: optCell(c[12]!),
      projectile: optCell(c[13]!),
    };
  });

describe('識別碼與列舉（12 × 12）', () => {
  it('職業、場地、機制同索引一對一，首版 4 組順序不變', () => {
    expect(BASE_FIGHTER_IDS).toEqual(['chef', 'firefighter', 'surgeon', 'worker']);
    expect(EXPANSION_FIGHTER_IDS).toEqual([
      'police',
      'mechanic',
      'electrician',
      'courier',
      'boxer',
      'barista',
      'lumberjack',
      'scientist',
    ]);
    expect(FIGHTER_IDS).toEqual([...BASE_FIGHTER_IDS, ...EXPANSION_FIGHTER_IDS]);
    expect(BASE_STAGE_IDS).toEqual(['kitchen', 'warehouse', 'operating_room', 'construction_site']);
    expect(EXPANSION_STAGE_IDS).toEqual([
      'subway_station',
      'auto_garage',
      'substation',
      'night_market',
      'boxing_gym',
      'coffee_roastery',
      'lumber_mill',
      'chemistry_lab',
    ]);
    expect(STAGE_IDS).toEqual([...BASE_STAGE_IDS, ...EXPANSION_STAGE_IDS]);
    expect(FIGHTER_MECHANIC_KINDS).toEqual([
      'heat',
      'water_pressure',
      'defib_charge',
      'helmet_integrity',
      'riot_stance',
      'torque_charge',
      'voltage_grid',
      'delivery_combo',
      'ring_rhythm',
      'steam_bar',
      'timber_momentum',
      'cryo_gauge',
    ]);
    for (const list of [FIGHTER_IDS, STAGE_IDS, FIGHTER_MECHANIC_KINDS]) {
      expect(list).toHaveLength(12);
      expect(new Set(list).size).toBe(12);
    }
  });

  it('狀態、地面區域與投射物包含 12-expansion 新成員且保留既有成員', () => {
    expect(STATUS_EFFECT_KINDS).toEqual(['burn_slow', 'paralysis', 'adrenaline', 'super_armor', 'chill_slow', 'fortify']);
    expect(GROUND_ZONE_KINDS).toEqual(['hot_oil', 'smoke_screen', 'oil_slick', 'arc_coil', 'steam_cloud', 'cryo_field']);
    expect(PROJECTILE_KINDS).toEqual([
      'oil_splash',
      'water_jet',
      'water_dragon',
      'flashbang',
      'arc_bolt',
      'steam_blast',
      'cryo_flask',
      'cryo_beam',
    ]);
  });

  it('動作狀態完整且不重複', () => {
    expect(ACTION_STATES).toHaveLength(20);
    expect(new Set(ACTION_STATES).size).toBe(ACTION_STATES.length);
    for (const s of [...ATTACK_ACTION_STATES, ...LOOPING_ACTION_STATES]) expect(ACTION_STATES).toContain(s);
    expect(moveIdOf('chef', 'skill_1')).toBe('chef:skill_1');
    expect(moveIdOf('scientist', 'ultimate')).toBe('scientist:ultimate');
  });

  it('可變 MatchState 可直接指派為 DeepReadonly 快照（型別層檢查）', () => {
    const mutable = null as unknown as MatchState;
    const snapshot: DeepReadonly<MatchState> = mutable;
    expect(snapshot).toBeNull();
  });
});

describe('職業陣容資料（12 職業 × 8 招 = 96 招）', () => {
  it('12 位職業皆有完整 8 招，主場與機制和 ID 同索引一對一', () => {
    expect(ROSTER_ORDER).toEqual(FIGHTER_IDS);
    expect(Object.keys(ROSTER).sort()).toEqual([...FIGHTER_IDS].sort());
    const homeStages = new Set<string>();
    let moveCount = 0;
    FIGHTER_IDS.forEach((id, i) => {
      const spec = ROSTER[id];
      expect(spec.id).toBe(id);
      expect(spec.name.length).toBeGreaterThan(0);
      expect(spec.title.length).toBeGreaterThan(0);
      expect(spec.homeStage).toBe(STAGE_IDS[i]);
      expect(STAGES[spec.homeStage].homeFighter).toBe(id);
      expect(spec.mechanic.kind).toBe(FIGHTER_MECHANIC_KINDS[i]);
      expect(spec.mechanic.max).toBe(100);
      homeStages.add(spec.homeStage);
      for (const v of Object.values(spec.stats)) expect(v >= 1 && v <= 5).toBe(true);

      const weaponIds = new Set(spec.weapons.map((w) => w.id));
      expect(weaponIds.size).toBe(spec.weapons.length);
      expect(Object.keys(spec.moves).sort()).toEqual([...ATTACK_ACTION_STATES].sort());
      for (const slot of ATTACK_ACTION_STATES) {
        const move = spec.moves[slot];
        moveCount += 1;
        expect(move.slot).toBe(slot);
        expect(move.name.length).toBeGreaterThan(0);
        expect(move.command.length).toBeGreaterThan(0);
        expect(move.description.length).toBeGreaterThan(0);
        expect(move.reachMeters).toBeGreaterThanOrEqual(0);
        expect(move.hitCount).toBeGreaterThanOrEqual(0);
        if (move.weaponId !== null) expect(weaponIds).toContain(move.weaponId);
        expect(move.meterCost).toBe(slot === 'ultimate' ? COMBAT_BASELINE.ultimateMeterCost : 0);
        if (move.appliesStatus) expect(STATUS_EFFECT_KINDS).toContain(move.appliesStatus);
        if (move.spawnsZone) expect(GROUND_ZONE_KINDS).toContain(move.spawnsZone);
        if (move.spawnsProjectile) expect(PROJECTILE_KINDS).toContain(move.spawnsProjectile);
      }
    });
    expect(moveCount).toBe(96);
    expect(homeStages.size).toBe(12);
  });

  it('外觀規格符合比例尺與掛載點契約，每把武器都有綁定道具', () => {
    for (const id of FIGHTER_IDS) {
      const { visual, weapons } = ROSTER[id];
      expect(Math.abs(visual.heightMeters - CHARACTER_SCALE.standingHeight)).toBeLessThanOrEqual(
        CHARACTER_SCALE.heightTolerance,
      );
      expect(visual.outfit.length).toBeGreaterThan(0);
      expect(visual.silhouette.length).toBeGreaterThan(0);
      const weaponIds = new Set(weapons.map((w) => w.id));
      const propIds = visual.props.map((p) => p.id);
      expect(new Set(propIds).size).toBe(propIds.length);
      for (const prop of visual.props) {
        expect(SOCKET_NAMES).toContain(prop.socket);
        if (prop.stowedSocket) expect(SOCKET_NAMES).toContain(prop.stowedSocket);
        for (const slot of prop.activeIn ?? []) expect(ATTACK_ACTION_STATES).toContain(slot);
        if (prop.weaponId !== null) expect(weaponIds).toContain(prop.weaponId);
        expect(prop.approxLengthMeters).toBeGreaterThan(0);
        expect(prop.materials.length).toBeGreaterThan(0);
      }
      for (const weaponId of weaponIds) expect(visual.props.some((p) => p.weaponId === weaponId)).toBe(true);
      for (const pal of [visual.palette, visual.alternatePalette] as CharacterPalette[]) {
        for (const c of [pal.primary, pal.secondary, pal.accent]) expect(c).toMatch(/^#[0-9A-Fa-f]{6}$/);
      }
    }
  });

  it('新增 8 職業主副色高對比（≥ 2.0），且鏡像戰主色可分辨', () => {
    for (const id of EXPANSION_FIGHTER_IDS) {
      const { palette, alternatePalette } = ROSTER[id].visual;
      for (const pal of [palette, alternatePalette]) {
        expect(contrastRatio(pal.primary, pal.secondary), `${id} ${pal.primary}/${pal.secondary}`).toBeGreaterThanOrEqual(2);
      }
      expect(palette.primary.toLowerCase()).not.toBe(alternatePalette.primary.toLowerCase());
    }
  });
});

describe('docs/expansion-12-spec.md 與靜態資料一致', () => {
  it('§0 名單：12 列，順序、機制、武器與主場和契約／ROSTER 一致', () => {
    expect(SPEC_FIGHTERS.map((r) => r.id)).toEqual([...FIGHTER_IDS]);
    SPEC_FIGHTERS.forEach((row, i) => {
      const spec = ROSTER[row.id as FighterId];
      expect(row.mechanic).toBe(FIGHTER_MECHANIC_KINDS[i]);
      expect(row.stage).toBe(STAGE_IDS[i]);
      expect(spec.weapons.map((w) => w.id).sort()).toEqual([...row.weapons].sort());
    });
  });

  it('§2.1：新增 64 招逐欄與 ROSTER 一致，時間軸自洽', () => {
    const expected = EXPANSION_FIGHTER_IDS.flatMap((id) => ATTACK_ACTION_STATES.map((slot) => moveIdOf(id, slot)));
    expect(SPEC_MOVES.map((m) => m.moveId)).toEqual(expected);
    for (const row of SPEC_MOVES) {
      const [fighterId, slot] = row.moveId.split(':') as [FighterId, MoveSpec['slot']];
      const move = ROSTER[fighterId].moves[slot];
      const ctx = row.moveId;
      expect(move.name, ctx).toBe(row.name);
      expect(move.hitCount, ctx).toBe(row.hitCount);
      expect(move.reachMeters, ctx).toBeCloseTo(row.reach, 6);
      expect(move.weaponId, ctx).toBe(row.weaponId);
      expect([...move.tags].sort(), ctx).toEqual([...row.tags].sort());
      expect(move.appliesStatus, ctx).toBe(row.status);
      expect(move.spawnsZone, ctx).toBe(row.zone);
      expect(move.spawnsProjectile, ctx).toBe(row.projectile);
      if (row.status) expect(STATUS_EFFECT_KINDS, ctx).toContain(row.status);
      if (row.zone) expect(GROUND_ZONE_KINDS, ctx).toContain(row.zone);
      if (row.projectile) expect(PROJECTILE_KINDS, ctx).toContain(row.projectile);

      // 時間軸：hits 遞增、皆在總幀內；activeEnd 不早於最後事件；跳幀落在合理區間。
      expect(row.hits.length, ctx).toBeGreaterThan(0);
      for (let i = 1; i < row.hits.length; i++) expect(row.hits[i]!, ctx).toBeGreaterThan(row.hits[i - 1]!);
      expect(row.hits[0]!, ctx).toBeGreaterThanOrEqual(1);
      expect(row.activeEnd, ctx).toBeGreaterThanOrEqual(row.hits[row.hits.length - 1]!);
      expect(row.activeEnd, ctx).toBeLessThan(row.total);
      if (row.whiffJumpTo !== undefined) {
        expect(slot, ctx).toBe('ultimate');
        expect(row.whiffJumpTo > row.activeEnd && row.whiffJumpTo < row.total, ctx).toBe(true);
      }
      if (row.jumpTo !== undefined) expect(row.jumpTo, ctx).toBeLessThan(row.hits[0]!);
      expect(row.tags.includes('cinematic'), ctx).toBe(slot === 'ultimate');
    }
  });
});

describe('場地資料（12 場地）與競技場幾何', () => {
  it('12 張場地完整，主場一對一，光源與鏡頭淨空標註符合契約', () => {
    expect(STAGE_ORDER).toEqual(STAGE_IDS);
    expect(Object.keys(STAGES).sort()).toEqual([...STAGE_IDS].sort());
    const homeFighters = new Set<string>();
    STAGE_IDS.forEach((id, i) => {
      const stage = STAGES[id];
      expect(stage.id).toBe(id);
      expect(stage.name.length).toBeGreaterThan(0);
      expect(stage.homeFighter).toBe(FIGHTER_IDS[i]);
      expect(ROSTER[stage.homeFighter].homeStage).toBe(id);
      homeFighters.add(stage.homeFighter);

      const lights = 1 + stage.lighting.accents.reduce((sum, a) => sum + a.count, 0);
      expect(lights).toBeLessThanOrEqual(STAGE_PERF_BUDGET.maxDynamicLights);
      for (const a of stage.lighting.accents) expect(Number.isInteger(a.count) && a.count >= 1).toBe(true);
      expect(['directional', 'spot']).toContain(stage.lighting.key.type);

      const structures = stage.structures.join('\n');
      expect(structures, id).toContain('cameraOccluder');
      expect(structures, id).toMatch(/≥\s*9\s*m/);
      expect(stage.materials.length).toBeGreaterThan(0);
      expect(stage.dynamicDetails.length).toBeGreaterThan(0);
      expect(stage.ambientAudio.length).toBeGreaterThan(0);
      for (const c of [...stage.palette, stage.fog.color]) expect(c).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(stage.fog.density).toBeGreaterThanOrEqual(0);
      expect(stage.exposure).toBeGreaterThan(0);
    });
    expect(homeFighters.size).toBe(12);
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

describe('契約與靜態資料不得在執行期依賴 three 或 DOM', () => {
  const DOM_GLOBALS = /\b(window|document|navigator|HTMLElement|requestAnimationFrame|localStorage)\b/;
  const stripComments = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  it('combat.ts / input.ts 完全不引用 three；assets.ts / stage.ts 僅 import type', () => {
    for (const file of ['combat.ts', 'input.ts']) {
      expect(readRepoFile(`src/types/${file}`)).not.toMatch(/from\s+['"]three['"]/);
    }
    for (const file of ['assets.ts', 'stage.ts']) {
      const src = readRepoFile(`src/types/${file}`);
      const imports = src.match(/^import .* from ['"]three(?:\/[^'"]*)?['"];?$/gm) ?? [];
      expect(imports.length).toBeGreaterThan(0);
      for (const line of imports) expect(line.startsWith('import type ')).toBe(true);
    }
  });

  it('src/types 與 src/data 不引用 three 執行期、DOM 全域或其他工作緒目錄', () => {
    const files = [
      'src/types/combat.ts',
      'src/types/input.ts',
      'src/types/assets.ts',
      'src/types/stage.ts',
      'src/types/index.ts',
      'src/data/roster.ts',
      'src/data/stages.ts',
    ];
    for (const file of files) {
      const src = stripComments(readRepoFile(file));
      for (const line of src.match(/^import .*$/gm) ?? []) {
        if (/from ['"]three/.test(line)) expect(line.startsWith('import type '), `${file}: ${line}`).toBe(true);
        expect(line, file).not.toMatch(/\/(core|ai|assets\/characters|stages|game|render|ui|audio|vfx|input)\//);
      }
      expect(src, file).not.toMatch(DOM_GLOBALS);
    }
  });
});

describe('LAN room contract', () => {
  it('checks lineup size and team balance before enabling a match', () => {
    expect(validateBattleLineup('ffa', 2)).toBeNull();
    expect(validateBattleLineup('ffa', 8)).toBeNull();
    expect(validateBattleLineup('ffa', 1)).toBe('too_few_fighters');
    expect(validateBattleLineup('ffa', 9)).toBe('too_many_fighters');
    expect(validateBattleLineup('ffa', 2, [0, 1])).toBe('teams_unexpected');
    expect(validateBattleLineup('team_2v2', 4)).toBe('teams_required');
    expect(validateBattleLineup('team_2v2', 4, [0, 1, 0, 0])).toBe('team_size_mismatch');
    expect(validateBattleLineup('team_2v2', 4, [0, 1, 0, 1])).toBeNull();
    expect(validateBattleLineup('team_3v3', 6, [0, 0, 0, 1, 1, 1])).toBeNull();
    expect(validateBattleLineup('team_4v4', 8, [0, 0, 0, 0, 1, 1, 1, 1])).toBeNull();
  });

  it('keeps the 2P poses and spreads eight ring spawns across the arena', () => {
    const duel = arenaSpawnLayout(2);
    expect(duel.map((pose) => pose.position)).toEqual(ARENA_GEOMETRY.spawnPoints);
    expect(duel.map((pose) => pose.facingYaw)).toEqual(ARENA_GEOMETRY.spawnFacingYaw);
    const crowd = arenaSpawnLayout(8);
    expect(crowd).toHaveLength(8);
    for (let i = 0; i < crowd.length; i++) {
      const a = crowd[i]!.position;
      const b = crowd[(i + 1) % crowd.length]!.position;
      expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(4.59);
    }
    expect(() => arenaSpawnLayout(9)).toThrow(RangeError);
  });

  it('selects lockstep only for a host and one guest who both fight', () => {
    expect(roomSyncModeFor(2, [0, 5])).toBe('lockstep');
    expect(roomSyncModeFor(3, [0, 1])).toBe('host_snapshot');
    expect(roomSyncModeFor(3, [1, 2])).toBe('host_snapshot');
    expect(roomSyncModeFor(8, [0, 1, 2, 3, 4, 5, 6, 7])).toBe('host_snapshot');
  });

  it('keeps the duel profile and scales VFX for mobile and low quality multiplayer', () => {
    expect(crowdPerformanceProfile(2, { mobile: true, quality: 'low' })).toEqual(CROWD_PERF_PROFILES.duel);
    expect(crowdPerformanceProfile(4, { mobile: false, quality: 'high' })).toEqual(CROWD_PERF_PROFILES.squad);
    expect(crowdPerformanceProfile(8, { mobile: true, quality: 'high' })).toMatchObject({
      tier: 'crowd', blobShadows: true, nonFocusSkeletonHz: 30,
      vfxEmissionScale: CROWD_PERF_PROFILES.crowd.vfxEmissionScale * 0.7,
    });
    expect(crowdPerformanceProfile(3, { mobile: false, quality: 'low' }).reduceSecondaryMeshes).toBe(true);
  });
});
