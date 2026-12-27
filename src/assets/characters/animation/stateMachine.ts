/**
 * AnimationMixer 狀態機：把每幀的 `RigPlayState` 轉成 mixer action 權重與播放時間。
 *
 * - normalized 驅動：`action.time = warp(progress) × duration`（timeScale 恆為 0）；頓幀時 progress
 *   不變 → 姿勢凍結。timestep 驅動：時間以 `dt × timeScale × 播放倍率` 推進，頓幀時 timeScale = 0。
 * - 淡入淡出以真實 dt 推進；權重每幀正規化到總和 1（避免混入 T-pose）。
 * - `actionInstance` 改變（含同動作重播）或同一實例 progress 不連續（安全帽硬抗跳幀、必殺揮空）
 *   → 以 A/B 兩份 action 交叉淡化，不硬切。
 * - move / dash 依 `locomotion` 混合前後左右四向權重，move 的播放倍率依速度 / 片段基準速度調整。
 */

import * as THREE from 'three';
import type { AnimationClipBinding, RigPlayState } from '../../../types/assets';
import type { ActionState } from '../../../types/combat';
import { REACTION_ACTION_STATES } from '../../../types/combat';
import { clamp01, warpProgress } from './sync';

export interface DirectionalClips {
  readonly forward: THREE.AnimationClip;
  readonly backward: THREE.AnimationClip;
  readonly left: THREE.AnimationClip;
  readonly right: THREE.AnimationClip;
}

export interface ActionClipEntry {
  readonly clip: THREE.AnimationClip;
  readonly binding: AnimationClipBinding;
  readonly directional?: DirectionalClips;
  /** 沒有外部 syncMarkers 時使用的預設同步點（例：knockdown 落地 = 20/60）。 */
  readonly defaultSync?: readonly number[];
  /** 腎上腺素時間軸的同步點（動作開始時若 adrenaline 旗標為真則採用）。 */
  readonly adrenalineSync?: readonly number[];
  /** 片段原生移動速度（m/s），供 move 播放倍率換算。 */
  readonly baseSpeed?: number;
}

export type ActionClipTable = Readonly<Record<ActionState, ActionClipEntry>>;

export interface AnimatorPlayState extends RigPlayState {
  readonly syncMarkers?: readonly number[];
}

const DEFAULT_FADE = 0.12;
const REACTION_FADE = 0.05;
const REPLAY_FADE = 0.06;
const DISCONTINUITY_FADE = 0.08;
const MAX_LAYERS = 4;
const REACTIONS = new Set<ActionState>(REACTION_ACTION_STATES);

type DirKey = 'forward' | 'backward' | 'left' | 'right';
const DIR_KEYS: readonly DirKey[] = ['forward', 'backward', 'left', 'right'];

interface Layer {
  readonly state: ActionState;
  readonly instance: number;
  readonly entry: ActionClipEntry;
  /** 主 action 或四向 action（順序同 DIR_KEYS）。 */
  readonly actions: readonly THREE.AnimationAction[];
  weight: number;
  target: number;
  fadeSeconds: number;
  /** normalized：最後的核心進度；timestep：已播放秒數（以 forward 片段為基準）。 */
  progress: number;
  timeSeconds: number;
  timeScale: number;
  mode: 'normalized' | 'timestep';
  dirWeights: [number, number, number, number];
  dirLatched: boolean;
  sync: readonly number[] | undefined;
  /** 動作開始當下是否處於腎上腺素（決定是否套用腎上腺素時間軸）。 */
  adrenaline: boolean;
}

export function directionalWeights(
  locomotion: { readonly forward: number; readonly right: number } | undefined,
): [number, number, number, number] {
  return directionalWeightsInto([0, 0, 0, 0], locomotion);
}

/** 同 directionalWeights，但寫入既有陣列（每幀熱路徑用，不配置）。 */
export function directionalWeightsInto(
  out: [number, number, number, number],
  locomotion: { readonly forward: number; readonly right: number } | undefined,
): [number, number, number, number] {
  const f = locomotion && Number.isFinite(locomotion.forward) ? locomotion.forward : 0;
  const r = locomotion && Number.isFinite(locomotion.right) ? locomotion.right : 0;
  const sum = Math.abs(f) + Math.abs(r);
  if (sum < 1e-4) {
    out[0] = 1;
    out[1] = 0;
    out[2] = 0;
    out[3] = 0;
    return out;
  }
  out[0] = Math.max(0, f) / sum;
  out[1] = Math.max(0, -f) / sum;
  out[2] = Math.max(0, -r) / sum;
  out[3] = Math.max(0, r) / sum;
  return out;
}

export class RigAnimator {
  private readonly mixer: THREE.AnimationMixer;
  private readonly layers: Layer[] = [];
  private readonly pool = new Map<THREE.AnimationClip, THREE.AnimationAction[]>();
  private readonly busy = new Set<THREE.AnimationAction>();
  private readonly clones: THREE.AnimationClip[] = [];
  /** update() 每幀的四向權重暫存（不配置新陣列）。 */
  private readonly dirScratch: [number, number, number, number] = [1, 0, 0, 0];

  constructor(
    readonly root: THREE.Object3D,
    private readonly table: ActionClipTable,
    private readonly isAdrenaline: () => boolean = () => false,
  ) {
    this.mixer = new THREE.AnimationMixer(root);
  }

  get current(): { readonly state: ActionState; readonly instance: number; readonly progress: number } | null {
    const top = this.layers[this.layers.length - 1];
    return top ? { state: top.state, instance: top.instance, progress: top.progress } : null;
  }

  get layerCount(): number {
    return this.layers.length;
  }

  get animationMixer(): THREE.AnimationMixer {
    return this.mixer;
  }

  /** 目前每個作用中 action 的（片段名、有效權重、時間）。測試用。 */
  debugActions(): { clip: string; weight: number; time: number }[] {
    const out: { clip: string; weight: number; time: number }[] = [];
    for (const layer of this.layers) {
      for (const a of layer.actions) out.push({ clip: a.getClip().name, weight: a.getEffectiveWeight(), time: a.time });
    }
    return out;
  }

  private acquire(clip: THREE.AnimationClip): THREE.AnimationAction {
    let list = this.pool.get(clip);
    if (!list) {
      list = [];
      this.pool.set(clip, list);
    }
    let action = list.find((a) => !this.busy.has(a));
    if (!action) {
      const source = list.length === 0 ? clip : clip.clone();
      if (source !== clip) {
        source.name = `${clip.name}#${list.length}`;
        this.clones.push(source);
      }
      action = this.mixer.clipAction(source);
      action.setLoop(THREE.LoopRepeat, Infinity);
      action.clampWhenFinished = true;
      list.push(action);
    }
    this.busy.add(action);
    action.enabled = true;
    action.timeScale = 0;
    action.time = 0;
    action.setEffectiveWeight(0);
    action.play();
    return action;
  }

  private release(layer: Layer): void {
    for (const a of layer.actions) {
      a.stop();
      a.setEffectiveWeight(0);
      this.busy.delete(a);
    }
  }

  private pushLayer(state: AnimatorPlayState, fadeSeconds: number): Layer {
    const entry = this.table[state.action];
    const clips = entry.directional
      ? DIR_KEYS.map((k) => (entry.directional as DirectionalClips)[k])
      : [entry.clip];
    const actions = clips.map((c) => this.acquire(c));
    const layer: Layer = {
      state: state.action,
      instance: state.actionInstance,
      entry,
      actions,
      weight: this.layers.length === 0 ? 1 : 0,
      target: 1,
      fadeSeconds: Math.max(0, fadeSeconds),
      progress: 0,
      timeSeconds: 0,
      timeScale: 1,
      mode: state.drive.mode,
      dirWeights: directionalWeights(state.locomotion),
      dirLatched: false,
      sync: undefined,
      adrenaline: this.isAdrenaline(),
    };
    // 舊圖層以新圖層的淡入時間同步淡出（否則以 fadeSeconds 0 進入的圖層會瞬間消失，交叉淡化失效）
    for (const l of this.layers) {
      l.target = 0;
      l.fadeSeconds = layer.fadeSeconds;
    }
    this.layers.push(layer);
    while (this.layers.length > MAX_LAYERS) {
      const old = this.layers.shift();
      if (old) this.release(old);
    }
    return layer;
  }

  /** 每個渲染幀呼叫一次。 */
  update(state: AnimatorPlayState, dtSeconds: number): void {
    const dt = Number.isFinite(dtSeconds) && dtSeconds > 0 ? Math.min(dtSeconds, 0.25) : 0;
    let top = this.layers[this.layers.length - 1];
    const progress = state.drive.mode === 'normalized' ? clamp01(state.drive.progress) : 0;

    if (!top || top.state !== state.action || top.instance !== state.actionInstance) {
      const sameAction = top !== undefined && top.state === state.action;
      const fade =
        state.fadeSeconds ??
        (REACTIONS.has(state.action) ? REACTION_FADE : sameAction ? REPLAY_FADE : DEFAULT_FADE);
      top = this.pushLayer(state, fade);
    } else if (
      state.drive.mode === 'normalized' &&
      top.mode === 'normalized' &&
      (progress < top.progress - 0.02 || progress > top.progress + 0.2)
    ) {
      // 同一實例的進度跳躍（安全帽硬抗吸收、必殺技揮空）→ 新 action 從新進度交叉淡化
      const prev = top;
      top = this.pushLayer(state, state.fadeSeconds ?? DISCONTINUITY_FADE);
      top.sync = prev.sync;
      top.adrenaline = prev.adrenaline;
    }

    // 目前圖層的驅動資訊
    top.mode = state.drive.mode;
    if (state.drive.mode === 'normalized') {
      top.progress = progress;
    } else {
      top.timeScale = Number.isFinite(state.drive.timeScale) ? Math.max(0, state.drive.timeScale) : 1;
    }
    const sync =
      state.syncMarkers ??
      (top.adrenaline && top.entry.adrenalineSync ? top.entry.adrenalineSync : top.entry.defaultSync);
    top.sync = sync;
    if (top.entry.directional) {
      const w = directionalWeightsInto(this.dirScratch, state.locomotion);
      const moving = state.locomotion !== undefined && Math.abs(state.locomotion.forward) + Math.abs(state.locomotion.right) > 1e-3;
      if (top.state === 'dash') {
        if (!top.dirLatched && moving) {
          for (let i = 0; i < 4; i++) top.dirWeights[i] = w[i] ?? 0;
          top.dirLatched = true;
        }
      } else {
        // move：平滑追蹤方向
        const k = 1 - Math.exp(-dt * 12);
        for (let i = 0; i < 4; i++) top.dirWeights[i] = (top.dirWeights[i] ?? 0) + ((w[i] ?? 0) - (top.dirWeights[i] ?? 0)) * k;
      }
    }

    // 推進時間（timestep 圖層含淡出中的舊圖層）
    for (const layer of this.layers) {
      if (layer.mode !== 'timestep') continue;
      let rate = 1;
      if (layer.entry.directional && layer.entry.baseSpeed && layer === top && state.locomotion) {
        const speed = Math.hypot(state.locomotion.forward, state.locomotion.right);
        rate = THREE.MathUtils.clamp(speed / layer.entry.baseSpeed, 0.55, 1.8);
      }
      layer.timeSeconds += dt * layer.timeScale * rate;
    }

    // 淡入淡出
    for (const layer of this.layers) {
      if (layer.weight === layer.target) continue;
      const step = layer.fadeSeconds <= 0 ? 1 : dt / layer.fadeSeconds;
      layer.weight =
        layer.target > layer.weight ? Math.min(layer.target, layer.weight + step) : Math.max(layer.target, layer.weight - step);
    }
    if (top.fadeSeconds <= 0) {
      top.weight = 1;
      for (const l of this.layers) if (l !== top) l.weight = 0;
    }
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const l = this.layers[i] as Layer;
      if (l !== top && l.target === 0 && l.weight <= 0) {
        this.release(l);
        this.layers.splice(i, 1);
      }
    }
    let total = 0;
    for (const l of this.layers) total += l.weight;
    if (total <= 1e-6) {
      top.weight = 1;
      total = 1;
    }

    // 套用
    for (const layer of this.layers) {
      const lw = layer.weight / total;
      for (let i = 0; i < layer.actions.length; i++) {
        const action = layer.actions[i] as THREE.AnimationAction;
        const sub = layer.entry.directional ? (layer.dirWeights[i] ?? 0) : 1;
        action.setEffectiveWeight(lw * sub);
        action.time = this.clipTime(layer, action.getClip(), i);
      }
    }
    this.mixer.update(0);
  }

  private clipTime(layer: Layer, clip: THREE.AnimationClip, index: number): number {
    const d = clip.duration;
    if (d <= 0) return 0;
    if (layer.mode === 'normalized') {
      return warpProgress(layer.progress, layer.entry.binding.impactMarkers, layer.sync) * d;
    }
    // timestep：四向片段以 forward 片段長度為相位基準
    const base = layer.entry.directional ? (layer.actions[0]?.getClip().duration ?? d) : d;
    const phase = layer.timeSeconds / base;
    if (layer.entry.binding.loop || layer.entry.directional) {
      const frac = phase - Math.floor(phase);
      return frac * d;
    }
    void index;
    return Math.min(layer.timeSeconds, d);
  }

  dispose(): void {
    for (const l of this.layers) this.release(l);
    this.layers.length = 0;
    this.mixer.stopAllAction();
    for (const [clip, actions] of this.pool) {
      for (const a of actions) this.mixer.uncacheAction(a.getClip(), this.root);
      this.mixer.uncacheClip(clip);
    }
    for (const c of this.clones) this.mixer.uncacheClip(c);
    this.mixer.uncacheRoot(this.root);
    this.pool.clear();
    this.busy.clear();
    this.clones.length = 0;
  }
}
