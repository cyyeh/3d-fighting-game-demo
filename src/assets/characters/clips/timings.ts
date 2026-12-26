/**
 * 32 招的核心時間軸（60 Hz 幀），抄錄自 `src/core/SPEC.md` §5.2，作為自製 keyframe 片段的時間基準：
 * - 片段長度 = total 幀；`impactMarkers = hits / total`，命中姿勢精準落在 active 起始幀。
 * - 腎上腺素：startup 與 recovery 以 round(x / 1.2) 縮短、active 不變（`adrenalineSyncMarkers`）。
 * 若核心幀數據調整，只需更新此表（test/assets 會檢查標記與 manifest 一致）。
 */

import type { AttackActionState, FighterId } from '../../../types/combat';

export interface MoveTiming {
  readonly total: number;
  /** 命中／生成／上狀態的事件幀（第一個為 startup）。 */
  readonly hits: readonly number[];
  /** active 區間（含首尾）：從第一個 active 幀到最後 active 幀。 */
  readonly activeStart: number;
  readonly activeEnd: number;
  /** 必殺技揮空時核心跳到的幀。 */
  readonly whiffJumpTo?: number;
  /** 其他由核心造成的跳幀（建築工人安全帽硬抗吸收 → 72）。 */
  readonly jumpTo?: number;
}

const t = (
  total: number,
  hits: readonly number[],
  activeEnd: number,
  extra: Partial<Pick<MoveTiming, 'whiffJumpTo' | 'jumpTo'>> = {},
): MoveTiming => ({ total, hits, activeStart: hits[0] ?? 0, activeEnd, ...extra });

export const MOVE_TIMINGS: Readonly<Record<FighterId, Readonly<Record<AttackActionState, MoveTiming>>>> = {
  chef: {
    light_1: t(18, [6], 7),
    light_2: t(22, [7], 9),
    light_3: t(32, [7, 14], 15),
    heavy: t(41, [16], 18),
    skill_1: t(34, [14], 14),
    skill_2: t(70, [12, 26, 40, 52], 55),
    skill_3: t(37, [8], 12),
    ultimate: t(150, [10, 32, 42, 52, 62, 72, 82, 96], 96, { whiffJumpTo: 126 }),
  },
  firefighter: {
    light_1: t(22, [8], 9),
    light_2: t(26, [9], 11),
    light_3: t(32, [10], 13),
    heavy: t(46, [18], 21),
    skill_1: t(42, [12], 12),
    skill_2: t(55, [26], 28),
    skill_3: t(30, [4], 4),
    ultimate: t(80, [30], 30),
  },
  surgeon: {
    light_1: t(16, [5], 6),
    light_2: t(19, [6], 7),
    light_3: t(28, [9], 11),
    heavy: t(37, [14], 16),
    skill_1: t(28, [7], 10),
    skill_2: t(39, [12], 14),
    skill_3: t(24, [10], 10),
    ultimate: t(140, [25, 50, 66, 82, 104], 104, { whiffJumpTo: 120 }),
  },
  worker: {
    light_1: t(25, [9], 10),
    light_2: t(30, [11], 13),
    light_3: t(37, [12], 14),
    heavy: t(51, [22], 24),
    skill_1: t(61, [14, 32], 36),
    skill_2: t(68, [12, 18, 24, 30, 36, 42], 47),
    skill_3: t(100, [78], 81, { jumpTo: 72 }),
    ultimate: t(98, [50, 54], 58),
  },
};

/** 片段標準化命中時間（= hits / total），manifest 的 impactMarkers 由此產生。 */
export function impactMarkersOf(fighterId: FighterId, slot: AttackActionState): readonly number[] {
  const m = MOVE_TIMINGS[fighterId][slot];
  return m.hits.map((h) => h / m.total);
}

/**
 * 腎上腺素時間軸下（startup、recovery ÷1.2 四捨五入，active 不變）的命中標準化時間，
 * 供 rig 以 syncMarkers 扭曲片段，讓命中仍落在核心 active 幀。
 */
export function adrenalineSyncMarkers(fighterId: FighterId, slot: AttackActionState): readonly number[] {
  const m = MOVE_TIMINGS[fighterId][slot];
  const startup = Math.round(m.activeStart / 1.2);
  const recovery = Math.round((m.total - (m.activeEnd + 1)) / 1.2);
  const span = m.activeEnd + 1 - m.activeStart;
  const total = startup + span + recovery;
  return m.hits.map((h) => (h - m.activeStart + startup) / total);
}

/** 受擊／倒地等非攻擊動作的核心時間軸節點（標準化）。 */
export const REACTION_SYNC = {
  /** knockdown：0–0.33 下落、0.33–1 躺地（KNOCKDOWN_FALL_FRAMES 20 / 60）。 */
  knockdownLand: 20 / 60,
} as const;
