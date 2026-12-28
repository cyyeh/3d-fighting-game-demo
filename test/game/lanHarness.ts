/**
 * 區網對戰整合測試用的「迷你 app」：每一端都有自己的流程 reducer、LanController 與（真實模擬的）BattleSession，
 * 接線方式與 src/game/app.ts 相同；各端透過 src/net 的星狀房間與 test/net 的 Mock WebRTC 對接。
 */

import { createCombatSimulation } from '../../src/core/index';
import { createPveController } from '../../src/ai/index';
import { createLanRoomHost, type LanRoomOptions } from '../../src/net/index';
import { FIXED_TIMESTEP_SECONDS, type FighterId, type GuestSeatIndex } from '../../src/types/combat';
import { neutralInput, type InputButton, type PlayerInputState } from '../../src/types/input';
import type { StageSceneInstance } from '../../src/types/stage';
import type { CharacterRigInstanceExt } from '../../src/assets/characters';
import type { BattleView, GameRenderer, LanLobbyModel, LanStatus, UiIntent } from '../../src/game/contracts';
import { INITIAL_FLOW, isBattleScreen, reduceFlow, type FlowEvent, type FlowState } from '../../src/game/flow';
import { planInputs } from '../../src/game/input';
import { createLanController, type LanController } from '../../src/game/lan';
import { loadBattleSession, type BattleSession, type BattleSessionDeps } from '../../src/game/session';
import { makeMinimalSdp } from '../net/sdpFixtures';
import { createMockRtcHarness, type MockDataChannel, type MockPeerConnection, type MockRtcHarness } from '../net/mockRtc';

export type InputScript = (tick: number) => PlayerInputState;

export function scriptedInput(
  tick: number,
  move: { x: number; y: number },
  pressed: readonly InputButton[] = [],
): PlayerInputState {
  const base = neutralInput(tick, 'keyboard');
  const buttons = { ...base.buttons };
  for (const button of pressed) buttons[button] = { held: true, pressed: true, released: false };
  return { ...base, move, buttons };
}

export interface SideOptions {
  build?: string;
  /** 這一端鏡頭的 inputYaw（兩端畫面比例不同時不會相同）。 */
  inputYaw?: number;
  createHost?: (options?: LanRoomOptions) => ReturnType<typeof createLanRoomHost>;
}

export interface Side {
  readonly name: 'host' | 'guest';
  readonly lan: LanController;
  flow: FlowState;
  session: BattleSession | null;
  readonly lobbies: LanLobbyModel[];
  readonly statuses: (LanStatus | null)[];
  readonly flowEvents: FlowEvent[];
  readonly pcs: MockPeerConnection[];
  /** 釋放紀錄（view／rig／stage／input）。 */
  readonly released: string[];
  readonly inputsCreated: number;
  readonly events: string[];
  canPause: boolean;
  script: InputScript;
  /** 非 null 時載入停在這個閘門，resolve 後才完成。 */
  loadGate: Promise<void> | null;
  failNextLoad: boolean;
  readonly lobby: LanLobbyModel;
  readonly status: LanStatus | null;
  /** 與 app.handleIntent 相同：先交給 lan，未處理才交給流程。 */
  intent(intent: UiIntent): void;
  dispatch(event: FlowEvent): void;
  /** 推進一個渲染幀（剛好一個固定步的時間）。 */
  frame(dtSeconds?: number): void;
}

export interface LanRig {
  readonly rtc: MockRtcHarness;
  readonly host: Side;
  readonly guest: Side;
  readonly guests: Side[];
  openLobby(side: Side): void;
  pair(seat: GuestSeatIndex, side?: Side): Promise<Side>;
  startSelect(): void;
  /** 訊息單程延遲（ms）；0 = 同步送達。 */
  delayMs: number;
  /** false = 房主套用 Answer 後不接通（測連線逾時）。 */
  autoLink: boolean;
  readonly channels: { hostDc: MockDataChannel; guestDc: MockDataChannel }[];
  /** 讓 Promise 鏈跑完（createLanHost／joinLanHost／loadBattleSession 都是非同步）。 */
  settle(): Promise<void>;
  /** 前進時鐘並送達延遲中的訊息。 */
  advance(ms: number): void;
  /** 兩端各推進 frames 個渲染幀，每幀之間前進 msPerFrame。 */
  run(frames: number, msPerFrame?: number): void;
  /** 模式選擇 → 大廳 → 交換連線碼 → 雙方進房。 */
  connect(): Promise<void>;
  /** connect() 之後：雙方鎖定角色進選場地。 */
  lockFighters(hostFighter?: FighterId, guestFighter?: FighterId): void;
  /** lockFighters() 之後：房主確認場地，雙方載入完成並開打。 */
  startBattle(): Promise<void>;
  dispose(): void;
}

const renderer = { renderer: {} } as unknown as GameRenderer;

function fakeSessionDeps(side: { released: string[]; inputYaw: number; script: () => InputScript; inputsCreated: number }, gate: () => Promise<void> | null, shouldFail: () => boolean): BattleSessionDeps {
  return {
    loadCharacterRig: async (id, options) =>
      ({ fighterId: id, dispose: () => side.released.push(`rig:${id}:${options.variant}`) }) as unknown as CharacterRigInstanceExt,
    createStageScene: async (id) => {
      const pending = gate();
      if (pending) await pending;
      if (shouldFail()) throw new Error('stage 404');
      return { stageId: id, dispose: () => side.released.push(`stage:${id}`) } as unknown as StageSceneInstance;
    },
    createBattleView: (): BattleView =>
      ({
        inputYaw: side.inputYaw,
        update: () => undefined,
        render: () => undefined,
        resetRound: () => undefined,
        dispose: () => side.released.push('view'),
      }) as unknown as BattleView,
    createCombatSimulation,
    createPveController,
    createSlotInput: () => {
      side.inputsCreated++;
      return {
        poll: (tick) => side.script()(tick),
        dispose: () => side.released.push('input'),
      };
    },
  };
}

export function createLanRig(options: { host?: SideOptions; guest?: SideOptions; delayMs?: number } = {}): LanRig {
  const rtc = createMockRtcHarness();
  const channels: LanRig['channels'] = [];
  let seedCounter = 1000;
  let rtcCounter = 0;
  let pairing: Side | null = null;

  const rig = {
    rtc,
    delayMs: options.delayMs ?? 0,
    autoLink: true,
    channels,
  } as unknown as { -readonly [K in keyof LanRig]: LanRig[K] };

  const makeSide = (name: 'host' | 'guest', sideOptions: SideOptions = {}): Side => {
    const pcs: MockPeerConnection[] = [];
    const factory = rtc.createFactory(() => {
      const tag = ++rtcCounter;
      return {
        offerSdp: makeMinimalSdp({ kind: 'offer', ufrag: `host${tag}`, pwd: `HostPassword0123456789${tag}` }),
        answerSdp: makeMinimalSdp({ kind: 'answer', ufrag: `guest${tag}`, pwd: `GuestPassword0123456789${tag}` }),
        ...(name === 'host' ? {
          onSetRemoteDescription: (pc: MockPeerConnection) => {
            const guestPc = (pairing ?? rig.guest).pcs.at(-1);
            if (!rig.autoLink || !guestPc) return;
            channels.push(rtc.linkPeers(pc, guestPc, { delayMs: rig.delayMs }));
          },
        } : {}),
      };
    });
    const trackedFactory = {
      create(config: { iceServers: [] }) {
        const pc = factory.create(config) as MockPeerConnection;
        pcs.push(pc);
        return pc;
      },
    };
    const peerOptions: LanRoomOptions = { factory: trackedFactory, timers: rtc.clock };
    const state = { released: [] as string[], inputYaw: sideOptions.inputYaw ?? Math.PI, script: () => side.script, inputsCreated: 0 };
    let loadToken = 0;

    const side: Side = {
      name,
      lan: null as unknown as LanController,
      flow: INITIAL_FLOW,
      session: null,
      lobbies: [],
      statuses: [],
      flowEvents: [],
      pcs,
      released: state.released,
      get inputsCreated() { return state.inputsCreated; },
      events: [],
      canPause: true,
      script: (tick) => neutralInput(tick, 'keyboard'),
      loadGate: null,
      failNextLoad: false,
      get lobby() {
        return side.lan.lobby;
      },
      get status() {
        return side.lan.status;
      },
      intent(intent) {
        if (!side.lan.handleIntent(intent)) side.dispatch(intent);
      },
      dispatch(event) {
        const prev = side.flow;
        const next = reduceFlow(prev, event);
        if (next === prev) return;
        side.flow = next;
        side.flowEvents.push(event);
        applyTransition(prev, next);
      },
      frame(dtSeconds = FIXED_TIMESTEP_SECONDS) {
        if (!side.session) return;
        if (side.flow.screen !== 'battle' && side.flow.screen !== 'result') return;
        side.events.push(...side.session.frame(dtSeconds, side.flow.paused).map((event) => event.type));
      },
    };

    const sessionDeps = fakeSessionDeps(
      state,
      () => side.loadGate,
      () => {
        const fail = side.failNextLoad;
        side.failNextLoad = false;
        return fail;
      },
    );

    const disposeSession = (): void => {
      loadToken += 1;
      side.session?.dispose();
      side.session = null;
    };

    const startLoading = (): void => {
      disposeSession();
      const token = loadToken;
      const lockstep = side.lan.driver;
      const room = side.lan.roomDriver;
      const config = side.lan.matchConfig;
      if (!config || (!lockstep && !room)) {
        side.lan.notifyLoadFailed();
        return;
      }
      loadBattleSession({
        config,
        quality: 'low',
        gameRenderer: renderer,
        plans: planInputs('pvp', 'p1_first', { touch: true, localSlot: side.flow.localSlot }),
        deps: sessionDeps,
        ...(lockstep ? { lockstep } : {}),
        ...(room ? { room } : {}),
      }).then(
        (loaded) => {
          if (token !== loadToken) {
            loaded.dispose();
            return;
          }
          side.session = loaded;
          side.lan.notifyLocalReady();
        },
        () => {
          if (token === loadToken) side.lan.notifyLoadFailed();
        },
      );
    };

    function applyTransition(prev: FlowState, next: FlowState): void {
      side.lan.onFlowChanged(prev, next);
      if (!isBattleScreen(next.screen)) disposeSession();
      if (next.battleId !== prev.battleId) startLoading();
      if (next.rematchId !== prev.rematchId && side.session && side.lan.driver) {
        side.session.rematch(next.matchSeed ?? 0, side.lan.driver);
        side.lan.notifyLocalReady();
      }
      if (next.screen === 'battle' && prev.screen !== 'battle') side.lan.syncPause();
    }

    (side as { lan: LanController }).lan = createLanController(
      {
        createHost: sideOptions.createHost,
        random: () => (seedCounter += 7919),
        now: () => rtc.clock.now(),
        build: sideOptions.build ?? 'test-build',
        timers: rtc.clock,
        peerOptions,
      },
      {
        getFlow: () => side.flow,
        dispatch: (event) => side.dispatch(event),
        onLobby: (lobby) => side.lobbies.push(lobby),
        onStatus: (status) => side.statuses.push(status),
        canPause: () => side.canPause && side.flow.screen === 'battle' && side.session !== null,
      },
    );
    return side;
  };

  rig.host = makeSide('host', options.host);
  rig.guest = makeSide('guest', options.guest);
  rig.guests = [rig.guest];

  rig.settle = async () => {
    for (let i = 0; i < 40; i += 1) await Promise.resolve();
  };
  rig.advance = (ms) => rtc.clock.advance(ms);
  rig.run = (frames, msPerFrame = 16) => {
    for (let i = 0; i < frames; i += 1) {
      rig.host.frame();
      for (const guest of rig.guests) guest.frame();
      rtc.clock.advance(msPerFrame);
    }
  };
  rig.openLobby = (side) => {
    side.intent({ type: 'open_mode_select' });
    side.intent({ type: 'select_mode', mode: 'pvp', aiDifficulty: null });
  };
  rig.pair = async (seat, side) => {
    const guest = side ?? makeSide('guest');
    if (!rig.guests.includes(guest)) rig.guests.push(guest);
    if (guest.flow.screen === 'title') rig.openLobby(guest);
    rig.host.intent({ type: 'lan_open_seat', seat });
    await rig.settle();
    guest.intent({ type: 'lan_join' });
    guest.intent({ type: 'lan_submit_code', text: rig.host.lobby.localCode ?? '' });
    await rig.settle();
    pairing = guest;
    rig.host.intent({ type: 'lan_submit_code', text: guest.lobby.localCode ?? '' });
    await rig.settle();
    pairing = null;
    rig.advance(rig.delayMs * 4 + 1);
    await rig.settle();
    return guest;
  };
  rig.startSelect = () => {
    rig.host.intent({ type: 'lan_start_select' });
    rig.advance(rig.delayMs + 1);
  };
  rig.connect = async () => {
    rig.openLobby(rig.host);
    rig.host.intent({ type: 'lan_create' });
    await rig.pair(1, rig.guest);
  };
  rig.lockFighters = (hostFighter = 'chef', guestFighter = 'police') => {
    rig.guest.intent({ type: 'lan_select_lock', fighterId: guestFighter, locked: true });
    rig.advance(rig.delayMs + 1);
    rig.host.intent({ type: 'lan_select_lock', fighterId: hostFighter, locked: true });
    rig.advance(rig.delayMs + 1);
  };
  rig.startBattle = async () => {
    rig.host.intent({ type: 'confirm_stage', stageId: 'kitchen' });
    rig.advance(rig.delayMs + 1);
    await rig.settle();
    rig.advance(rig.delayMs * 2 + 1);
    await rig.settle();
  };
  rig.dispose = () => {
    rig.host.lan.dispose();
    rig.host.session?.dispose();
    for (const guest of rig.guests) {
      guest.lan.dispose();
      guest.session?.dispose();
    }
  };
  return rig as LanRig;
}
