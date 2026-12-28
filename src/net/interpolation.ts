/**
 * 加入方／觀戰者快照插值緩衝與事件釋放排程器（docs/lan-8p-spec.md §4.7）。
 * 維持單調遞增 renderTick、連續欄位線性／最短弧插值、區域與投射物 id 配對、斷流最多外推 3 tick 與事件恰好一次釋放。
 */

import { SIMULATION_HZ } from '../types/combat';
import type {
  ActionProgress,
  DeepReadonly,
  FighterSlot,
  GroundZoneState,
  MultiCombatEvent,
  MultiFighterState,
  MultiMatchState,
  ProjectileState,
  RoundResult,
  Vec3,
} from '../types/combat';
import { ARENA_GEOMETRY } from '../types/stage';
import { NetError } from './errors';
import type { DecodedRoomSnapshot } from './snapshot';

export const MAX_SNAPSHOT_BUFFER_SIZE = 32;
export const MAX_EXTRAPOLATION_TICKS = 3;
export const MIN_DELAY_TICKS = 2;
export const MAX_DELAY_TICKS = 10;

const TWO_PI = Math.PI * 2;
const CLOCK_SMOOTH_GAIN = 0.25;
const CLOCK_SNAP_THRESHOLD_TICKS = 10;
const JITTER_EWMA_ALPHA = 0.25;

export interface SnapshotBufferOptions {
  /** 房主快照廣播頻率（20..30 Hz，預設 30）。 */
  readonly snapshotHz?: number;
  /** 緩衝延遲幀數（2..10）；省略時預設為 2 個快照間隔（30 Hz = 4、20 Hz = 6）並隨抖動自適應。 */
  readonly delayTicks?: number;
  /** 是否允許依到達抖動自動調整 delayTicks（省略 delayTicks 時預設 true，指定 delayTicks 時預設 false）。 */
  readonly adaptiveDelay?: boolean;
  /** 斷流時最多外推幀數（預設 3）。 */
  readonly maxExtrapolationTicks?: number;
}

export interface SampledSnapshot {
  readonly state: DeepReadonly<MultiMatchState>;
  readonly renderTick: number;
  readonly events: MultiCombatEvent[];
}

export interface SnapshotBuffer {
  readonly snapshotHz: number;
  readonly delayTicks: number;
  readonly size: number;
  /** 依 seq 排序去重推入快照（最多保留 32 筆）；重複或過舊 seq 回傳 false。 */
  push(decoded: DecodedRoomSnapshot, receivedAtMs?: number): boolean;
  /** 依目前時間（毫秒）取樣插值狀態與已越過 renderTick 的事件（每筆恰好一次）。尚無快照時回傳 null。 */
  sample(nowMs: number): SampledSnapshot | null;
  /** 清空緩衝、待放出事件與累計回合結果。 */
  reset(): void;
}

interface BufferedEntry {
  readonly seq: number;
  readonly state: MultiMatchState;
  receivedAtMs: number | null;
}

interface QueuedEvent {
  readonly seq: number;
  readonly order: number;
  readonly event: MultiCombatEvent;
}

function clamp(v: number, min: number, max: number): number {
  if (v <= min) return min;
  if (v >= max) return max;
  return v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: DeepReadonly<Vec3>, b: DeepReadonly<Vec3>, t: number): Vec3 {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
  };
}

function cloneVec3(v: DeepReadonly<Vec3>): Vec3 {
  return { x: v.x, y: v.y, z: v.z };
}

/** 最短弧角度插值（跨 ±π 不繞遠路），結果歸一化至 [-π, π)。 */
export function lerpAngleShortest(a: number, b: number, t: number): number {
  const diff = ((((b - a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
  const raw = a + diff * t;
  return ((((raw + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
}

function clampArenaPosition(x: number, y: number, z: number): Vec3 {
  const r = Math.hypot(x, z);
  const maxR = ARENA_GEOMETRY.combatRadius;
  let cx = x;
  let cz = z;
  if (r > maxR && r > 0) {
    const scale = maxR / r;
    cx *= scale;
    cz *= scale;
  }
  return { x: cx, y: Math.max(0, y), z: cz };
}

function cloneRoundResult(r: RoundResult<FighterSlot>): RoundResult<FighterSlot> {
  return {
    round: r.round,
    winner: r.winner,
    reason: r.reason,
    remainingHp: [r.remainingHp[0], r.remainingHp[1], ...r.remainingHp.slice(2)],
    ...(r.placements !== undefined
      ? { placements: [r.placements[0], r.placements[1], ...r.placements.slice(2)] as [number, number, ...number[]] }
      : {}),
    ...(r.winnerTeam !== undefined ? { winnerTeam: r.winnerTeam } : {}),
  };
}

function cloneFighter(f: MultiFighterState): MultiFighterState {
  return {
    ...f,
    position: cloneVec3(f.position),
    velocity: cloneVec3(f.velocity),
    action: { ...f.action },
    hitstop: { ...f.hitstop },
    statusEffects: f.statusEffects.map((s) => ({ ...s })),
    mechanic: { ...f.mechanic },
    zones: f.zones.map((z) => ({ ...z, position: cloneVec3(z.position) })),
    projectiles: f.projectiles.map((p) => ({
      ...p,
      position: cloneVec3(p.position),
      velocity: cloneVec3(p.velocity),
    })),
    combo: { ...f.combo },
    elimination: f.elimination ? { ...f.elimination } : null,
  };
}

function interpolateFighter(
  prev: MultiFighterState,
  next: MultiFighterState,
  alpha: number,
): MultiFighterState {
  let action: ActionProgress;
  if (prev.action.state === next.action.state && prev.action.instanceId === next.action.instanceId) {
    action = {
      ...prev.action,
      frame: lerp(prev.action.frame, next.action.frame, alpha),
      normalized: prev.action.loop ? 0 : clamp(lerp(prev.action.normalized, next.action.normalized, alpha), 0, 1),
    };
  } else {
    action = { ...prev.action };
  }

  // 區域依 id 配對插值位置；僅存在於較舊快照者保留至 renderTick 抵達較新快照才消失
  const nextZonesById = new Map<number, GroundZoneState<FighterSlot>>();
  for (let i = 0; i < next.zones.length; i++) {
    const z = next.zones[i]!;
    nextZonesById.set(z.id, z);
  }
  const zones: GroundZoneState<FighterSlot>[] = prev.zones.map((pz) => {
    const nz = nextZonesById.get(pz.id);
    if (!nz) return { ...pz, position: cloneVec3(pz.position) };
    return {
      ...pz,
      position: lerpVec3(pz.position, nz.position, alpha),
    };
  });

  // 投射物依 id 配對插值位置與速度
  const nextProjById = new Map<number, ProjectileState<FighterSlot>>();
  for (let i = 0; i < next.projectiles.length; i++) {
    const p = next.projectiles[i]!;
    nextProjById.set(p.id, p);
  }
  const projectiles: ProjectileState<FighterSlot>[] = prev.projectiles.map((pp) => {
    const np = nextProjById.get(pp.id);
    if (!np) {
      return {
        ...pp,
        position: cloneVec3(pp.position),
        velocity: cloneVec3(pp.velocity),
      };
    }
    return {
      ...pp,
      position: lerpVec3(pp.position, np.position, alpha),
      velocity: lerpVec3(pp.velocity, np.velocity, alpha),
    };
  });

  return {
    ...prev,
    position: lerpVec3(prev.position, next.position, alpha),
    velocity: lerpVec3(prev.velocity, next.velocity, alpha),
    facingYaw: lerpAngleShortest(prev.facingYaw, next.facingYaw, alpha),
    action,
    hitstop: { ...prev.hitstop },
    statusEffects: prev.statusEffects.map((s) => ({ ...s })),
    mechanic: { ...prev.mechanic },
    zones,
    projectiles,
    combo: { ...prev.combo },
    elimination: prev.elimination ? { ...prev.elimination } : null,
  };
}

function extrapolateFighter(latest: MultiFighterState, dtSeconds: number, allowMove: boolean): MultiFighterState {
  const cloned = cloneFighter(latest);
  if (!allowMove || dtSeconds <= 0) return cloned;

  if (!cloned.eliminated && cloned.hitstop.remainingFrames === 0) {
    cloned.position = clampArenaPosition(
      cloned.position.x + cloned.velocity.x * dtSeconds,
      cloned.position.y + cloned.velocity.y * dtSeconds,
      cloned.position.z + cloned.velocity.z * dtSeconds,
    );
  }
  for (let i = 0; i < cloned.projectiles.length; i++) {
    const p = cloned.projectiles[i]!;
    p.position = {
      x: p.position.x + p.velocity.x * dtSeconds,
      y: p.position.y + p.velocity.y * dtSeconds,
      z: p.position.z + p.velocity.z * dtSeconds,
    };
  }
  return cloned;
}

function cloneMatchStateWithFighters(
  base: MultiMatchState,
  fighters: [MultiFighterState, MultiFighterState, ...MultiFighterState[]],
  results: RoundResult<FighterSlot>[],
): MultiMatchState {
  return {
    config: base.config,
    tick: base.tick,
    phase: base.phase,
    phaseFrame: base.phaseFrame,
    round: base.round,
    roundTimerFrames: base.roundTimerFrames,
    roundWins: [base.roundWins[0], base.roundWins[1], ...base.roundWins.slice(2)],
    results,
    fighters,
    winner: base.winner,
    timeScale: base.timeScale,
    placements: base.placements
      ? [base.placements[0], base.placements[1], ...base.placements.slice(2)]
      : null,
    teamRoundWins: base.teamRoundWins ? [base.teamRoundWins[0], base.teamRoundWins[1]] : null,
    winnerTeam: base.winnerTeam ?? null,
  };
}

/** 建立加入方／觀戰者快照插值緩衝器（docs/lan-8p-spec.md §4.7）。 */
export function createSnapshotBuffer(options?: SnapshotBufferOptions): SnapshotBuffer {
  const snapshotHz = options?.snapshotHz ?? 30;
  if (typeof snapshotHz !== 'number' || !Number.isFinite(snapshotHz) || snapshotHz < 20 || snapshotHz > 30) {
    throw new NetError('invalid_state', undefined, `snapshotHz must be within 20..30, got ${String(snapshotHz)}`);
  }

  const intervalTicks = Math.round(SIMULATION_HZ / snapshotHz);
  const defaultDelay = clamp(intervalTicks * 2, MIN_DELAY_TICKS, MAX_DELAY_TICKS);

  let baseDelayTicks = defaultDelay;
  if (options?.delayTicks !== undefined) {
    if (typeof options.delayTicks !== 'number' || !Number.isFinite(options.delayTicks)) {
      throw new NetError('invalid_state', undefined, 'delayTicks must be a finite number');
    }
    baseDelayTicks = clamp(options.delayTicks, MIN_DELAY_TICKS, MAX_DELAY_TICKS);
  }

  const adaptiveDelay = options?.adaptiveDelay ?? options?.delayTicks === undefined;
  const maxExtrapolationTicks = options?.maxExtrapolationTicks ?? MAX_EXTRAPOLATION_TICKS;
  if (typeof maxExtrapolationTicks !== 'number' || !Number.isFinite(maxExtrapolationTicks) || maxExtrapolationTicks < 0) {
    throw new NetError('invalid_state', undefined, 'maxExtrapolationTicks must be a non-negative finite number');
  }

  const entries: BufferedEntry[] = [];
  const pendingEvents: QueuedEvent[] = [];
  const resultsByRound = new Map<number, RoundResult<FighterSlot>>();

  let evictedMaxSeq = -1;
  let currentDelayTicks = baseDelayTicks;
  let jitterEwmaMs = 0;
  let lastArrivalSeq = -1;
  let lastArrivalTick = 0;
  let lastArrivalMs: number | null = null;
  let lastRenderTick: number | null = null;
  let lastSampleMs: number | null = null;

  const currentResults = (): RoundResult<FighterSlot>[] => {
    return [...resultsByRound.values()]
      .sort((a, b) => a.round - b.round)
      .map(cloneRoundResult);
  };

  const push = (decoded: DecodedRoomSnapshot, receivedAtMs?: number): boolean => {
    const seq = decoded.seq;
    if (seq <= evictedMaxSeq) return false;
    for (let i = 0; i < entries.length; i++) {
      if (entries[i]!.seq === seq) return false;
    }

    const arrival = receivedAtMs !== undefined && Number.isFinite(receivedAtMs) ? receivedAtMs : null;

    // 依到達抖動自適應調整 delayTicks（2..10）
    if (adaptiveDelay && arrival !== null) {
      if (lastArrivalMs !== null && seq > lastArrivalSeq && decoded.state.tick >= lastArrivalTick) {
        const expectedMs = ((decoded.state.tick - lastArrivalTick) / SIMULATION_HZ) * 1000;
        const actualMs = Math.max(0, arrival - lastArrivalMs);
        const jitterMs = Math.abs(actualMs - expectedMs);
        jitterEwmaMs = jitterEwmaMs * (1 - JITTER_EWMA_ALPHA) + jitterMs * JITTER_EWMA_ALPHA;
        const extraTicks = Math.round((jitterEwmaMs / 1000) * SIMULATION_HZ);
        currentDelayTicks = clamp(baseDelayTicks + extraTicks, MIN_DELAY_TICKS, MAX_DELAY_TICKS);
      }
      if (seq > lastArrivalSeq) {
        lastArrivalSeq = seq;
        lastArrivalTick = decoded.state.tick;
        lastArrivalMs = arrival;
      }
    }

    // 依 seq 升冪插入
    const newEntry: BufferedEntry = {
      seq,
      state: decoded.state,
      receivedAtMs: arrival,
    };
    let insertIdx = entries.length;
    while (insertIdx > 0 && entries[insertIdx - 1]!.seq > seq) {
      insertIdx -= 1;
    }
    entries.splice(insertIdx, 0, newEntry);

    while (entries.length > MAX_SNAPSHOT_BUFFER_SIZE) {
      const removed = entries.shift()!;
      if (removed.seq > evictedMaxSeq) evictedMaxSeq = removed.seq;
    }

    // 依 (seq, order) 排序排入待放出事件佇列（不重排原順序）
    if (decoded.events.length > 0) {
      let evInsert = pendingEvents.length;
      while (evInsert > 0 && pendingEvents[evInsert - 1]!.seq > seq) {
        evInsert -= 1;
      }
      const batch: QueuedEvent[] = decoded.events.map((event, order) => ({ seq, order, event }));
      pendingEvents.splice(evInsert, 0, ...batch);
    }

    return true;
  };

  const sample = (nowMs: number): SampledSnapshot | null => {
    if (entries.length === 0) return null;

    // 補齊未指定到達時間的快照時間戳
    for (let i = 0; i < entries.length; i++) {
      if (entries[i]!.receivedAtMs === null) {
        entries[i]!.receivedAtMs = nowMs;
      }
    }

    const oldest = entries[0]!;
    const latest = entries[entries.length - 1]!;
    const elapsedTicks = Math.max(0, ((nowMs - latest.receivedAtMs!) / 1000) * SIMULATION_HZ);
    const maxTick = latest.state.tick + maxExtrapolationTicks;
    const rawTarget = latest.state.tick + elapsedTicks - currentDelayTicks;
    const clampedTarget = clamp(rawTarget, oldest.state.tick, maxTick);

    let renderTick: number;
    if (lastRenderTick === null || lastSampleMs === null) {
      renderTick = clampedTarget;
    } else {
      const dtTicks = Math.max(0, ((nowMs - lastSampleMs) / 1000) * SIMULATION_HZ);
      const naturalTick = lastRenderTick + dtTicks;
      const drift = clampedTarget - naturalTick;
      const candidate =
        Math.abs(drift) > CLOCK_SNAP_THRESHOLD_TICKS ? clampedTarget : naturalTick + drift * CLOCK_SMOOTH_GAIN;
      renderTick = Math.max(lastRenderTick, Math.min(candidate, maxTick));
    }
    lastRenderTick = renderTick;
    lastSampleMs = nowMs;

    // 放出所有 tick <= renderTick 的事件（恰好一次，保持原順序）
    const releasedEvents: MultiCombatEvent[] = [];
    let writeIdx = 0;
    for (let i = 0; i < pendingEvents.length; i++) {
      const item = pendingEvents[i]!;
      if (item.event.tick <= renderTick) {
        releasedEvents.push(item.event);
        if (item.event.type === 'round_end') {
          resultsByRound.set(item.event.result.round, cloneRoundResult(item.event.result));
        }
      } else {
        pendingEvents[writeIdx++] = item;
      }
    }
    pendingEvents.length = writeIdx;

    const results = currentResults();

    // 情境 1：尚未超過最早快照
    if (renderTick <= oldest.state.tick) {
      const fighters = oldest.state.fighters.map(cloneFighter) as [
        MultiFighterState,
        MultiFighterState,
        ...MultiFighterState[],
      ];
      return {
        state: cloneMatchStateWithFighters(oldest.state, fighters, results),
        renderTick,
        events: releasedEvents,
      };
    }

    // 情境 2：超過最新快照 → 最多外推 maxExtrapolationTicks（預設 3 tick），之後凍結
    if (renderTick >= latest.state.tick) {
      const dtSec = Math.min(renderTick - latest.state.tick, maxExtrapolationTicks) / SIMULATION_HZ;
      const allowMove = latest.state.phase !== 'match_end';
      const fighters = latest.state.fighters.map((f) => extrapolateFighter(f, dtSec, allowMove)) as [
        MultiFighterState,
        MultiFighterState,
        ...MultiFighterState[],
      ];
      return {
        state: cloneMatchStateWithFighters(latest.state, fighters, results),
        renderTick,
        events: releasedEvents,
      };
    }

    // 情境 3：介於 prev 與 next 之間進行插值
    let prevIdx = 0;
    for (let i = 0; i < entries.length - 1; i++) {
      if (entries[i]!.state.tick <= renderTick) {
        prevIdx = i;
      } else {
        break;
      }
    }
    const prev = entries[prevIdx]!;
    const next = entries[prevIdx + 1]!;
    const span = next.state.tick - prev.state.tick;

    if (span <= 0 || renderTick <= prev.state.tick) {
      const fighters = prev.state.fighters.map(cloneFighter) as [
        MultiFighterState,
        MultiFighterState,
        ...MultiFighterState[],
      ];
      return {
        state: cloneMatchStateWithFighters(prev.state, fighters, results),
        renderTick,
        events: releasedEvents,
      };
    }

    const alpha = clamp((renderTick - prev.state.tick) / span, 0, 1);
    const fighters = prev.state.fighters.map((pf, idx) =>
      interpolateFighter(pf, next.state.fighters[idx]!, alpha),
    ) as [MultiFighterState, MultiFighterState, ...MultiFighterState[]];

    return {
      state: cloneMatchStateWithFighters(prev.state, fighters, results),
      renderTick,
      events: releasedEvents,
    };
  };

  const reset = (): void => {
    entries.length = 0;
    pendingEvents.length = 0;
    resultsByRound.clear();
    evictedMaxSeq = -1;
    currentDelayTicks = baseDelayTicks;
    jitterEwmaMs = 0;
    lastArrivalSeq = -1;
    lastArrivalTick = 0;
    lastArrivalMs = null;
    lastRenderTick = null;
    lastSampleMs = null;
  };

  return {
    snapshotHz,
    get delayTicks(): number {
      return currentDelayTicks;
    },
    get size(): number {
      return entries.length;
    },
    push,
    sample,
    reset,
  };
}
