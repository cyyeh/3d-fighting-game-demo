import { describe, expect, it, vi } from 'vitest';
import { BoxGeometry, Group, InstancedMesh, Mesh, MeshStandardMaterial, Object3D, Texture, Vector3, type Scene } from 'three';
import { createCombatSimulation, createMultiMatchConfig } from '../../src/core';
import { createBattleView, projectPointToCss } from '../../src/render/battleView';
import type { BattleFrame, BattleViewOptions, FighterPose, GameRenderer } from '../../src/game/contracts';
import type { CharacterRigInstanceExt } from '../../src/assets/characters';
import { yawFromDirection, type CombatEvent, type DeepReadonly, type FighterSlot, type MatchState, type MultiMatchState } from '../../src/types/combat';
import type { RigPlayState, RigVisualFlags } from '../../src/types/assets';
import { CAMERA_CLEARANCE, OCCLUDER_USERDATA_KEY } from '../../src/types/stage';

function fighter(slot: 0 | 1, patch: Record<string, unknown> = {}) {
  return {
    slot,
    fighterId: slot === 0 ? 'chef' : 'firefighter',
    position: { x: slot === 0 ? -3.5 : 3.5, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    facingYaw: slot === 0 ? Math.PI / 2 : -Math.PI + 0.2,
    grounded: true,
    hp: 1000,
    maxHp: 1000,
    meter: 100,
    maxMeter: 100,
    guard: 100,
    maxGuard: 100,
    action: {
      state: slot === 0 ? 'move' : 'idle',
      moveId: null,
      instanceId: 1,
      frame: 0,
      totalFrames: 0,
      normalized: 0,
      phase: 'none',
      loop: true,
    },
    hitstop: { remainingFrames: slot === 0 ? 4 : 0, isDefender: slot === 0 },
    stunFrames: 0,
    invulnerableFrames: 0,
    statusEffects: slot === 0 ? [{ kind: 'adrenaline', remainingFrames: 20, totalFrames: 40, magnitude: 0.2, source: 0 }] : [],
    mechanic: { kind: slot === 0 ? 'heat' : 'water_pressure', value: 0, max: 100, active: false, cooldownFrames: 0 },
    zones: slot === 1
      ? [{ id: 3, kind: 'smoke_screen', owner: 1, position: { x: -3.5, y: 0, z: 0 }, radius: 2, remainingFrames: 30, totalFrames: 90 }]
      : [],
    projectiles: [],
    combo: { hits: 0, damage: 0 },
    ...patch,
  };
}

function matchState(): DeepReadonly<MatchState> {
  return {
    tick: 12,
    phase: 'fighting',
    timeScale: 1,
    fighters: [fighter(0), fighter(1)],
  } as unknown as DeepReadonly<MatchState>;
}

describe('戰鬥畫面', () => {
  it('先設外觀再播動作，出生鏡頭朝向 π，釋放時不銷毀場地與骨架', () => {
    const log: string[] = [];
    const plays: RigPlayState[] = [];
    const flags: Array<Partial<RigVisualFlags>> = [];
    let stageDisposed = 0;
    let rigDisposed = 0;
    const stageUpdates: number[] = [];
    const stageEvents: string[] = [];
    let clearedStage: unknown = 'pending';

    const makeRig = (slot: 0 | 1): CharacterRigInstanceExt => {
      const root = new Object3D();
      return {
        root,
        playState(state: RigPlayState) {
          log.push(`play:${slot}`);
          plays[slot] = state;
        },
        setVisualFlags(next: Partial<RigVisualFlags>) {
          log.push(`flags:${slot}`);
          flags[slot] = next;
        },
        pulseReaction(kind: 'hit' | 'guard') {
          log.push(kind);
        },
        getPropAnchorWorldPosition(_id: string, _anchor: string, target?: { set: (x: number, y: number, z: number) => unknown }) {
          return target?.set(0, 1, 0) ?? { x: 0, y: 1, z: 0 };
        },
        getSocketWorldPosition(_socket: string, target?: { set: (x: number, y: number, z: number) => unknown }) {
          return target?.set(0, 1.2, 0) ?? { x: 0, y: 1.2, z: 0 };
        },
        dispose() {
          rigDisposed += 1;
        },
      } as unknown as CharacterRigInstanceExt;
    };

    const stageRoot = new Group();
    const rigs = [makeRig(0), makeRig(1)] as const;
    const stage = {
      stageId: 'kitchen',
      root: stageRoot,
      envMap: null,
      background: null,
      fog: null,
      exposure: 1.1,
      update(dt: number) {
        stageUpdates.push(dt);
      },
      onCombatEvent(event: CombatEvent) {
        stageEvents.push(event.type);
      },
      dispose() {
        stageDisposed += 1;
      },
    };

    const renderer = {
      aspect: 16 / 9,
      onResize: () => () => {},
      applyStage(_scene: unknown, next: unknown) {
        clearedStage = next;
      },
      render() {},
    } as unknown as GameRenderer;

    const initial = matchState();
    const view = createBattleView({
      gameRenderer: renderer,
      stage,
      rigs,
      quality: 'low',
      initialState: initial,
    } as unknown as BattleViewOptions);

    expect(view.inputYaw).toBeCloseTo(Math.PI, 2);
    expect(Math.hypot(view.camera.position.x, view.camera.position.z)).toBeLessThanOrEqual(CAMERA_CLEARANCE.orbitMaxRadius);
    expect(view.camera.position.y).toBeGreaterThanOrEqual(CAMERA_CLEARANCE.minHeight);
    expect(view.camera.position.y).toBeLessThanOrEqual(CAMERA_CLEARANCE.maxHeight);
    expect(view.camera.position.z).toBeGreaterThan(1);

    const prev: [FighterPose, FighterPose] = [
      { x: -4.5, y: 0, z: 0, yaw: Math.PI / 2 },
      { x: 3, y: 0, z: 0, yaw: Math.PI - 0.2 },
    ];
    const frame: BattleFrame = {
      state: initial,
      prevPoses: prev,
      alpha: 0.5,
      dt: 1 / 60,
      scaledDt: 1 / 60,
      paused: false,
      events: [{
        type: 'hit',
        tick: 12,
        attacker: 1,
        defender: 0,
        moveId: 'firefighter:heavy',
        source: 'melee',
        position: { x: -3.5, y: 1, z: 0 },
        direction: { x: -1, y: 0, z: 0 },
        damage: 16,
        counter: false,
        comboCount: 1,
        reaction: 'hit_heavy',
        feedback: { strength: 'heavy', hitstopFrames: 8, shake: { amplitude: 0.05, durationFrames: 10 } },
      }],
    };
    view.update(frame);

    expect(log[0]).toBe('hit');
    expect(log.indexOf('flags:0')).toBeLessThan(log.indexOf('play:0'));
    expect(log.indexOf('flags:1')).toBeLessThan(log.indexOf('play:1'));
    expect(plays[0]?.drive).toEqual({ mode: 'timestep', timeScale: 0 });
    expect(flags[0]?.adrenaline).toBe(true);
    expect(flags[0]?.opacity).toBeCloseTo(0.55);
    expect(flags[0]?.meterFull).toBe(true);
    expect(rigs[0].root.position.x).toBeCloseTo(-4);
    expect(Math.abs(rigs[1].root.rotation.y)).toBeGreaterThan(2.5);
    expect(stageUpdates).toEqual([1 / 60]);
    expect(stageEvents).toEqual(['hit']);
    expect(view.scene.children).toContain(stageRoot);

    view.resetRound(initial);
    view.render();
    view.dispose();
    view.dispose();
    expect(stageDisposed).toBe(0);
    expect(rigDisposed).toBe(0);
    expect(view.scene.children).not.toContain(stageRoot);
    expect(view.scene.children).not.toContain(rigs[0].root);
    expect(clearedStage).toBeNull();
  });
});

function simpleRig(): CharacterRigInstanceExt {
  return {
    root: new Object3D(),
    playState() {},
    setVisualFlags() {},
    pulseReaction() {},
    getPropAnchorWorldPosition(_id: string, _anchor: string, target?: { set: (x: number, y: number, z: number) => unknown }) {
      return target?.set(0, 1, 0) ?? { x: 0, y: 1, z: 0 };
    },
    getSocketWorldPosition(_socket: string, target?: { set: (x: number, y: number, z: number) => unknown }) {
      return target?.set(0, 1.2, 0) ?? { x: 0, y: 1.2, z: 0 };
    },
    dispose() {},
  } as unknown as CharacterRigInstanceExt;
}

interface FakeRendererHandle {
  renderer: GameRenderer;
  resize(width: number, height: number): void;
  log: string[];
  compiles: number;
  /** 每次 compile 的目標物件（驗證先整個場景、後遮擋扇區）。 */
  compileTargets: unknown[];
  lost: boolean;
}

function fakeGameRenderer(width: number, height: number): FakeRendererHandle {
  const listeners = new Set<(w: number, h: number, a: number) => void>();
  const handle: FakeRendererHandle = {
    log: [],
    compiles: 0,
    compileTargets: [],
    lost: false,
    resize(w, h) {
      for (const listener of listeners) listener(w, h, w / h);
    },
    renderer: undefined as unknown as GameRenderer,
  };
  handle.renderer = {
    get aspect() {
      return width / height;
    },
    get contextLost() {
      return handle.lost;
    },
    renderer: {
      compile(target: unknown) {
        handle.compiles += 1;
        handle.compileTargets.push(target);
        return new Set();
      },
    },
    onResize(listener: (w: number, h: number, a: number) => void) {
      listeners.add(listener);
      listener(width, height, width / height);
      return () => listeners.delete(listener);
    },
    applyStage(_scene: Scene, stage: unknown) {
      handle.log.push(stage ? 'applyStage' : 'clearStage');
    },
    render() {},
  } as unknown as GameRenderer;
  return handle;
}

function fakeStage(log: string[]) {
  const root = new Group();
  const sector = new Group();
  sector.userData[OCCLUDER_USERDATA_KEY] = true;
  const material = new MeshStandardMaterial();
  const wall = new Mesh(new BoxGeometry(6, 4, 0.4), material);
  wall.position.set(0, 2, 16);
  sector.add(wall);
  root.add(sector);
  let envMap = new Texture();
  return {
    material,
    stage: {
      stageId: 'kitchen',
      root,
      get envMap() {
        return envMap;
      },
      rebuildEnvironment() {
        log.push('rebuildEnvironment');
        envMap = new Texture();
        return envMap;
      },
      background: null,
      fog: null,
      exposure: 1,
      update() {},
      dispose() {},
    },
  };
}

function makeView(width: number, height: number) {
  const gl = fakeGameRenderer(width, height);
  const { stage, material } = fakeStage(gl.log);
  const view = createBattleView({
    gameRenderer: gl.renderer,
    stage,
    rigs: [simpleRig(), simpleRig()] as const,
    quality: 'low',
    initialState: matchState(),
  } as unknown as BattleViewOptions);
  return { view, gl, stage, material };
}

function idleFrame(): BattleFrame {
  return {
    state: matchState(),
    prevPoses: [
      { x: -3.5, y: 0, z: 0, yaw: Math.PI / 2 },
      { x: 3.5, y: 0, z: 0, yaw: -Math.PI / 2 },
    ],
    alpha: 1,
    dt: 1 / 60,
    scaledDt: 1 / 60,
    paused: false,
    events: [],
  };
}

describe('戰鬥畫面：觸控安全構圖、context 恢復與每幀矩陣更新', () => {
  it('桌機預設不做投影偏移；844×390 開啟觸控構圖只改投影，inputYaw 與淨空不變，關閉後回到原構圖', () => {
    const desktop = makeView(1366, 768);
    expect(desktop.view.camera.view?.enabled ?? false).toBe(false);
    desktop.view.setTouchFraming(true);
    // 桌機尺寸即使觸控也不套用（高度 > 500）。
    expect(desktop.view.camera.view?.enabled ?? false).toBe(false);
    desktop.view.dispose();

    const { view, gl } = makeView(844, 390);
    const reference = makeView(844, 390).view;
    view.setTouchFraming(true);
    view.setTouchFraming(true);
    expect(view.camera.view?.enabled).toBe(true);
    expect(view.camera.view?.offsetX).toBeGreaterThan(0);
    expect(view.camera.aspect).toBeCloseTo(844 / 390, 6);
    expect(reference.camera.view?.enabled ?? false).toBe(false);

    // round_intro 會立即對準；同一姿態下觸控構圖拉遠但仍在淨空內，inputYaw 與原構圖相同。
    const intro = { ...idleFrame(), state: { ...matchState(), phase: 'round_intro' } as unknown as DeepReadonly<MatchState> };
    view.update(intro);
    reference.update(intro);
    expect(Math.abs(view.inputYaw - reference.inputYaw)).toBeLessThan(1e-6);
    expect(view.camera.position.length()).toBeGreaterThan(reference.camera.position.length());
    expect(Math.hypot(view.camera.position.x, view.camera.position.z)).toBeLessThanOrEqual(CAMERA_CLEARANCE.orbitMaxRadius);
    expect(view.camera.position.y).toBeLessThanOrEqual(CAMERA_CLEARANCE.maxHeight);
    // 鏡頭朝向（matrixWorld）不受投影偏移影響。
    const forward = (camera: typeof view.camera) => {
      camera.updateMatrixWorld(true);
      const e = camera.matrixWorld.elements;
      return [-e[8]!, -e[10]!];
    };
    const [fx, fz] = forward(view.camera);
    const [rx, rz] = forward(reference.camera);
    expect(Math.atan2(fx!, fz!)).toBeCloseTo(Math.atan2(rx!, rz!), 6);

    // 旋轉成直向：自動取消偏移；轉回橫向恢復。
    gl.resize(390, 844);
    expect(view.camera.view?.enabled).toBe(false);
    gl.resize(844, 390);
    expect(view.camera.view?.enabled).toBe(true);

    view.setTouchFraming(false);
    expect(view.camera.view?.enabled).toBe(false);
    view.update(intro);
    expect(view.camera.position.length()).toBeCloseTo(reference.camera.position.length(), 6);
    expect(Math.abs(view.inputYaw - reference.inputYaw)).toBeLessThan(1e-6);
    reference.dispose();
    view.dispose();
    expect(() => view.setTouchFraming(true)).not.toThrow();
  });

  it('開戰預熱整個場景與遮擋透明 shader；context 恢復依序重烘 envMap → applyStage → 重新預熱；仍遺失或已 dispose 時 no-op', () => {
    const { view, gl, stage } = makeView(844, 390);
    // 1) 整個對戰場景（含隱藏 VFX 物件池）2) 遮擋扇區透明版；假 rig 無材質，不需透明預熱。
    expect(gl.compiles).toBe(2);
    expect(gl.compileTargets[0]).toBe(view.scene);
    expect(gl.compileTargets[1]).not.toBe(view.scene);
    const firstEnv = stage.envMap;
    gl.log.length = 0;

    gl.lost = true;
    view.handleContextRestored();
    expect(gl.log).toEqual([]);

    gl.lost = false;
    view.handleContextRestored();
    expect(gl.log).toEqual(['rebuildEnvironment', 'applyStage']);
    expect(stage.envMap).not.toBe(firstEnv);
    expect(gl.compiles).toBe(4);
    expect(gl.compileTargets[2]).toBe(view.scene);

    view.dispose();
    gl.log.length = 0;
    view.handleContextRestored();
    expect(gl.log).toEqual([]);
  });

  it('每幀不對整個場景 updateMatrixWorld(true)：場地只在建立時更新一次，骨架每幀更新', () => {
    const gl = fakeGameRenderer(1366, 768);
    const { stage } = fakeStage(gl.log);
    let stageForced = 0;
    const originalStage = stage.root.updateMatrixWorld.bind(stage.root);
    stage.root.updateMatrixWorld = (force?: boolean) => {
      if (force) stageForced += 1;
      originalStage(force);
    };
    const rigs = [simpleRig(), simpleRig()] as const;
    let rigForced = 0;
    for (const rig of rigs) {
      const original = rig.root.updateMatrixWorld.bind(rig.root);
      rig.root.updateMatrixWorld = (force?: boolean) => {
        if (force) rigForced += 1;
        original(force);
      };
    }
    const view = createBattleView({
      gameRenderer: gl.renderer,
      stage,
      rigs,
      quality: 'low',
      initialState: matchState(),
    } as unknown as BattleViewOptions);
    const afterCreate = stageForced;
    expect(afterCreate).toBeGreaterThanOrEqual(1);
    let sceneForced = 0;
    const originalScene = view.scene.updateMatrixWorld.bind(view.scene);
    view.scene.updateMatrixWorld = (force?: boolean) => {
      if (force) sceneForced += 1;
      originalScene(force);
    };
    for (let i = 0; i < 30; i += 1) view.update(idleFrame());
    expect(sceneForced).toBe(0);
    expect(stageForced).toBe(afterCreate);
    expect(rigForced).toBe(60);
    view.dispose();
  });

  it('projectPointToCss 在 844×390 與 780×320 觸控構圖下把右側開局對手胸口投至 9 鍵叢集左緣以左', () => {
    for (const [width, height, padLeft] of [
      [844, 390, 844 - 47 - 180],
      [780, 320, 780 - 47 - 164],
    ] as const) {
      const { view } = makeView(width, height);
      view.setTouchFraming(true);
      const intro = { ...idleFrame(), state: { ...matchState(), phase: 'round_intro' } as unknown as DeepReadonly<MatchState> };
      view.update(intro);
      const p1 = projectPointToCss(view.camera, { x: -3.5, y: 1.15, z: 0 }, width, height);
      const p2 = projectPointToCss(view.camera, { x: 3.5, y: 1.15, z: 0 }, width, height);
      expect(p1?.inFront).toBe(true);
      expect(p2?.inFront).toBe(true);
      expect(p1!.x).toBeGreaterThan(0);
      expect(p2!.x).toBeLessThan(padLeft);
      expect(projectPointToCss(view.camera, { x: 0, y: 1, z: 0 }, 0, height)).toBeNull();
      view.dispose();
    }
  });
});

describe('2–8 人 BattleView 整合', () => {
  function setup(count: number, localSlot: FighterSlot | null = 0) {
    const gl = fakeGameRenderer(844, 390);
    const { stage } = fakeStage(gl.log);
    const state = createCombatSimulation(createMultiMatchConfig({
      fighters: Array.from({ length: count }, () => 'chef' as const),
    })).state as MultiMatchState;
    state.phase = 'fighting';
    const spies = Array.from({ length: count }, () => {
      const rig = simpleRig();
      rig.root.add(new Mesh(new BoxGeometry(), new MeshStandardMaterial()));
      return {
        rig,
        play: vi.spyOn(rig, 'playState'),
        flags: vi.spyOn(rig, 'setVisualFlags'),
        forcedMatrix: vi.spyOn(rig.root, 'updateMatrixWorld'),
      };
    });
    const rigs = spies.map(({ rig }) => rig) as unknown as BattleViewOptions['rigs'];
    const prev = state.fighters.map((f) => ({ ...f.position, yaw: f.facingYaw })) as unknown as BattleFrame['prevPoses'];
    const view = createBattleView({
      gameRenderer: gl.renderer, stage: stage as BattleViewOptions['stage'],
      rigs, quality: 'low', initialState: state, localSlot,
    });
    const frame: BattleFrame = { state, dt: 1 / 60, scaledDt: 1 / 60, prevPoses: prev, alpha: 1, events: [], paused: false };
    return { view, frame, state, rigs, gl, stage, spies };
  }

  it('2P BattleView 低畫質保留各族 VFX 預算，合計可超過多人上限', () => {
    const { view, frame } = setup(2, 0);
    const events: CombatEvent<FighterSlot>[] = [];
    const position = { x: 0, y: 1, z: 0 };
    for (const kind of ['oil_splash', 'water_dragon', 'arc_bolt', 'steam_blast', 'cryo_beam'] as const) {
      for (const owner of [0, 1] as const) {
        events.push({ type: 'projectile_end', tick: 0, projectileId: events.length, kind, owner, position, reason: 'expired' });
      }
    }
    events.push({ type: 'projectile_end', tick: 0, projectileId: 10, kind: 'flashbang', owner: 1, position, reason: 'expired' });
    view.update({ ...frame, events });
    expect(view.perf.vfx.activeParticles).toBeGreaterThan(80);
    expect(view.perf.vfx.cappedEmissions).toBe(0);
    view.dispose();
  });

  it('2P 本機淘汰後，跟隨鏡頭從前一幀的鎖定構圖繼續移動', () => {
    const { view, frame, state } = setup(2, 0);
    state.fighters[0].position.z = 3;
    state.fighters[1].position.z = 3;
    for (let i = 0; i < 24; i += 1) view.update(frame);
    const previous = view.camera.position.clone();
    const yawBefore = view.inputYaw;
    expect(previous.length()).toBeGreaterThan(5);

    state.fighters[0].eliminated = true;
    state.fighters[0].elimination = { tick: state.tick, reason: 'ko', placement: 2, by: 1 };
    view.update(frame);
    expect(view.cameraStatus).toMatchObject({ role: 'spectator', spectatorMode: 'follow', followSlot: 1 });
    expect(view.camera.position.distanceTo(previous)).toBeLessThan(1);
    expect(view.inputYaw).toBe(yawBefore);
    view.dispose();
  });

  it('雙人鳥瞰逐幀呈現原鎖定構圖，與交戰中的鏡頭同步移動', () => {
    const duel = setup(2, 0);
    const spectator = setup(2, null);
    spectator.view.setSpectatorMode('overview');
    const initial = duel.view.camera.position.clone();
    for (const scene of [duel, spectator]) {
      scene.state.fighters[0].position.x = -6;
      scene.state.fighters[1].position.z = 4;
    }
    const forward = new Vector3();
    for (let i = 0; i < 12; i += 1) {
      duel.view.update(duel.frame);
      spectator.view.update(spectator.frame);
      expect(spectator.view.camera.position.distanceTo(duel.view.camera.position)).toBeCloseTo(0, 8);
      expect(spectator.view.camera.fov).toBe(duel.view.camera.fov);
      spectator.view.camera.getWorldDirection(forward);
      expect(spectator.view.inputYaw).toBeCloseTo(yawFromDirection(forward.x, forward.z), 8);
    }
    expect(duel.view.camera.position.distanceTo(initial)).toBeGreaterThan(1);
    duel.view.dispose();
    spectator.view.dispose();
  });

  it.each([2, 3, 4, 5, 6, 7, 8])('%i 人的預熱、恢復與 GPU 資源歸屬', (count) => {
    const { view, frame, rigs, gl, spies } = setup(count);
    expect(gl.compileTargets).toEqual([view.scene, ...rigs.map((rig) => rig.root), gl.compileTargets.at(-1)]);
    view.update(frame);
    const instanced = view.scene.getObjectByName('crowd-foot-shadows') as InstancedMesh | undefined;
    expect(view.perf.blobShadowInstances).toBe(count === 2 ? 0 : count);
    expect(view.perf.markerInstances).toBe(count === 2 ? 0 : count);
    expect(Boolean(instanced)).toBe(count > 2);
    expect(view.perf.occlusionRays).toBe(2);
    for (const { flags } of spies) expect(flags.mock.lastCall![0].castShadow).toBe(count === 2);

    const vfx = view.scene.getObjectByName('vfx')!;
    const vfxMesh = vfx.children.find((obj): obj is Mesh<BoxGeometry, MeshStandardMaterial> => obj instanceof Mesh)!;
    const vfxDisposals = [vi.spyOn(vfxMesh.geometry, 'dispose'), vi.spyOn(vfxMesh.material, 'dispose')];
    const instanceDisposal = instanced && vi.spyOn(instanced, 'dispose');
    const rigMesh = rigs[0].root.children[0] as Mesh;
    const ownedBySession = vi.spyOn(rigMesh.geometry, 'dispose');
    const programCount = gl.compiles;
    const version = instanced?.instanceMatrix.version;
    view.handleContextRestored();
    expect(gl.compiles - programCount).toBe(count + 2);
    if (instanced) expect(instanced.instanceMatrix.version).toBe(version! + 1);
    view.dispose();
    view.dispose();
    expect(view.scene.children).toHaveLength(0);
    for (const dispose of vfxDisposals) expect(dispose).toHaveBeenCalledOnce();
    if (instanceDisposal) expect(instanceDisposal).toHaveBeenCalledOnce();
    expect(ownedBySession).not.toHaveBeenCalled();
  });

  it.each([60, 120])('%i Hz 顯示器上非焦點以 30 Hz 更新，位置仍逐幀插值', (hz) => {
    const { view, frame, state, spies } = setup(8);
    state.fighters[0].targetSlot = 1;
    view.update(frame);
    for (const { play, forcedMatrix } of spies) {
      play.mockClear();
      forcedMatrix.mockClear();
    }
    const dt = 1 / hz;
    for (let frameIndex = 1; frameIndex <= hz; frameIndex += 1) {
      state.fighters[7]!.position.x = 1 + frameIndex / hz;
      view.update({ ...frame, dt, scaledDt: dt, alpha: 0.5 });
      expect(spies[7]!.rig.root.position.x).toBeCloseTo((frame.prevPoses[7]!.x + state.fighters[7]!.position.x) * 0.5);
      expect(view.perf.skeletonUpdates).toBeLessThanOrEqual(5);
      expect(view.perf.reducedDetailRigs).toBe(6);
    }
    for (const [slot, { play, forcedMatrix }] of spies.entries()) {
      expect(play).toHaveBeenCalledTimes(slot < 2 ? 60 : 30);
      expect(forcedMatrix).toHaveBeenCalledTimes(slot < 2 ? 60 : 30);
      expect(play.mock.calls.reduce((time, [, dt]) => time + dt, 0)).toBeCloseTo(1, 1);
    }
    view.update({ ...frame, paused: true, dt: 0, scaledDt: 0 });
    expect(view.perf.skeletonUpdates).toBe(0);
    state.fighters[7]!.action.instanceId += 1;
    view.update({ ...frame, paused: true, dt: 0, scaledDt: 0 });
    expect(view.perf.skeletonUpdates).toBe(1);
    expect(spies[7]!.play.mock.lastCall![1]).toBe(0);
    view.dispose();
  });

  it('淘汰立即移除標記，淡出 KO 並凍結本機 inputYaw，再戰恢復', () => {
    const { view, frame, state, spies } = setup(8);
    view.update(frame);
    const yaw = view.inputYaw;
    state.fighters[0].eliminated = true;
    state.fighters[0].elimination = { tick: state.tick, reason: 'ko', placement: 8, by: 7 };
    view.update(frame);
    expect(view.cameraStatus).toMatchObject({ role: 'spectator', spectatorMode: 'follow', followSlot: 7, localEliminated: true });
    expect(view.perf.blobShadowInstances).toBe(7);
    state.tick += 75;
    view.update(frame);
    expect(spies[0]!.flags.mock.lastCall![0].opacity).toBeCloseTo(0.5);
    state.tick += 15;
    view.update(frame);
    expect(spies[0]!.flags.mock.lastCall![0].visible).toBe(false);
    const calls = spies[0]!.play.mock.calls.length;
    view.update(frame);
    expect(spies[0]!.play).toHaveBeenCalledTimes(calls);
    expect(view.inputYaw).toBe(yaw);
    state.fighters[0].eliminated = false;
    state.fighters[0].elimination = null;
    view.resetRound(state);
    expect(view.cameraStatus.role).toBe('fighter');
    expect(view.perf.blobShadowInstances).toBe(8);
    expect(spies[0]!.flags.mock.lastCall![0].visible).toBe(true);
    view.dispose();
  });
});
