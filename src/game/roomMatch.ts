import { createMultiMatchConfig } from '../core';
import {
  buildRoomInputMessage,
  createLockstepSession,
  createRoomInputMerger,
  createSnapshotBuffer,
  decodeRoomSnapshot,
  encodeRoomSnapshot,
  hashMatchState,
  type NetErrorCode,
  type RoomGuestMessage,
  type RoomHostMessage,
  type RoomLockstepMessage,
  type RoomMatchStartMessage,
  type RoomSnapshotMessage,
} from '../net';
import { SIMULATION_HZ, isFighterSlot, type FighterSlot, type MultiCombatEvent, type RoomSeatIndex } from '../types/combat';
import { neutralInput } from '../types/input';
import type { BattleRoomInfo } from './contracts';
import type { LanStepDriver, RoomStepDriver } from './session';

export const LAN_WAIT_HINT_STEPS = 12;

interface MatchLink {
  selfSeat: RoomSeatIndex;
  send(message: RoomGuestMessage | RoomHostMessage): void;
  now(): number;
  onWaitChanged(): void;
  fail(code: NetErrorCode): void;
}

export function createRoomMatch(start: RoomMatchStartMessage, link: MatchLink) {
  const slot = start.slotSeats.indexOf(link.selfSeat);
  const localSlot = isFighterSlot(slot) ? slot : null;
  const isHost = link.selfSeat === 0;
  const info: BattleRoomInfo = {
    localSlot, isHost, format: start.format, teams: start.teams,
    slotSeats: start.slotSeats, syncMode: start.syncMode,
  };
  const config = createMultiMatchConfig(start);
  const forfeits = new Set<FighterSlot>();
  const ready = new Set<RoomSeatIndex>();
  let started = false;
  let disposed = false;
  let localFinished = false;
  let stalled = 0;
  let snapshotSeq: number | null = null;
  let inputSeq = 0;
  let pendingHashFrame: number | null = null;
  let localHashFrame: number | null = null;
  let remoteHashFrame: number | null = null;
  let lastSyncedTick: number | null = null;
  let pendingEvents: MultiCombatEvent[] = [];

  const lockstep = start.syncMode === 'lockstep' && (localSlot === 0 || localSlot === 1)
    ? createLockstepSession({ ...start, localSlot })
    : null;
  const noteComparedHashes = (): void => {
    if (localHashFrame !== null && remoteHashFrame !== null) lastSyncedTick = Math.min(localHashFrame, remoteHashFrame);
  };
  const lockstepDriver: LanStepDriver | null = lockstep ? {
    localSlot: lockstep.localSlot,
    step(pollLocal, viewYaw, tick = lockstep.nextFrame) {
      if (disposed || localFinished) return 'halt';
      if (!started) return 'wait';
      if (forfeits.size) {
        return { tick, players: [neutralInput(tick), neutralInput(tick)], viewYaw, forfeits: [1] };
      }
      if (lockstep.canSubmitLocal()) {
        const frame = lockstep.submitLocal(pollLocal(lockstep.nextFrame + lockstep.inputDelayFrames), viewYaw);
        if (frame) link.send(frame);
        if (disposed) return 'halt';
      }
      const next = lockstep.advance();
      if (next.status === 'desync') {
        link.fail('desync');
        return 'halt';
      }
      const wasWaiting = stalled >= LAN_WAIT_HINT_STEPS;
      stalled = next.status === 'waitingRemote' ? next.stalledSteps : 0;
      if (wasWaiting !== (stalled >= LAN_WAIT_HINT_STEPS)) link.onWaitChanged();
      if (next.status === 'waitingRemote') return 'wait';
      pendingHashFrame = next.hashDue ? next.frame : null;
      return next.input;
    },
    afterStep(state) {
      if (pendingHashFrame === null || forfeits.size || disposed) return;
      const message = lockstep.commitLocalHash(pendingHashFrame, hashMatchState(state));
      localHashFrame = pendingHashFrame;
      pendingHashFrame = null;
      link.send(message);
      if (lockstep.desync) link.fail('desync');
      else noteComparedHashes();
    },
  } : null;
  const merger = !lockstep && isHost ? createRoomInputMerger(start) : null;
  const buffer = !lockstep && !isHost ? createSnapshotBuffer(start) : null;
  const interval = Math.round(SIMULATION_HZ / start.snapshotHz);
  const driver: RoomStepDriver | null = merger ? {
    kind: 'host',
    localSlot,
    step(tick, pollLocal, viewYaw) {
      if (disposed || localFinished) return 'halt';
      if (!started) return 'wait';
      const local = pollLocal ? { input: pollLocal(tick), viewYaw } : undefined;
      return merger.consume(tick, link.now(), local, forfeits.size ? [...forfeits] : undefined);
    },
    afterStep(state, events) {
      pendingEvents.push(...events);
      if (state.tick % interval !== 0 && !events.some((event) => event.type === 'match_end')) return;
      const seq: number = (snapshotSeq ?? -1) + 1;
      const encoded = encodeRoomSnapshot(state, pendingEvents, seq);
      snapshotSeq = seq;
      pendingEvents = pendingEvents.slice(pendingEvents.length - encoded.carried);
      link.send({ type: 'room_snapshot', matchId: start.matchId, seq, data: encoded.data });
    },
  } : buffer ? {
    kind: 'replica',
    localSlot,
    sendInput(tick, input, viewYaw) {
      if (disposed || !started || localFinished) return;
      link.send(buildRoomInputMessage(start.matchId, inputSeq++, input(tick), viewYaw));
    },
    sample() {
      return disposed || !started ? null : buffer.sample(link.now());
    },
  } : null;

  return {
    start, info, config, lockstepDriver, driver, ready,
    get started() { return started; },
    go() { started = true; },
    get localFinished() { return localFinished; },
    finish() { localFinished = true; },
    get waitingSteps() { return stalled; },
    get snapshotSeq() { return snapshotSeq; },
    get interpDelayTicks() { return buffer?.delayTicks ?? null; },
    get lastSyncedTick() { return lastSyncedTick; },
    drop(seat: RoomSeatIndex) {
      merger?.clearSeat(seat);
      const slot = start.slotSeats.indexOf(seat);
      if (isFighterSlot(slot)) forfeits.add(slot);
      stalled = 0;
    },
    receiveInput(seat: RoomSeatIndex, message: Extract<RoomGuestMessage, { type: 'room_input' }>) {
      if (started && !localFinished) merger?.push(seat, message, link.now());
    },
    receiveLockstep(message: RoomLockstepMessage) {
      if (!lockstep || !started || forfeits.size || message.matchId !== start.matchId) return;
      const result = lockstep.receive(message);
      if (!result.ok) link.fail(result.error.code);
      else if (lockstep.desync) link.fail('desync');
      else if (message.type === 'state_hash') {
        remoteHashFrame = message.frame;
        noteComparedHashes();
      }
    },
    receiveSnapshot(message: RoomSnapshotMessage) {
      if (!buffer || message.matchId !== start.matchId || localFinished) return;
      const decoded = decodeRoomSnapshot(message.data, config);
      if (!decoded.ok || decoded.value.seq !== message.seq) {
        link.fail('snapshot_invalid');
        return;
      }
      if (buffer.push(decoded.value, link.now())) snapshotSeq = Math.max(snapshotSeq ?? -1, message.seq);
    },
    dispose() {
      disposed = true;
      buffer?.reset();
      merger?.reset();
      pendingEvents = [];
    },
  };
}

export type RoomMatch = ReturnType<typeof createRoomMatch>;
