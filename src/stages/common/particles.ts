import {
  AdditiveBlending,
  BufferAttribute,
  BufferGeometry,
  NormalBlending,
  Points,
  PointsMaterial,
  type Texture,
} from 'three';
import type { QualityTier } from '../../types/assets';
import { setStageRole } from './geometry';
import type { ResourceTracker } from './resources';
import { createRng, type SeededRng } from './rng';

/** 畫質粒子倍率（low 下修至 0.25 以減輕行動裝置 fill-rate；須維持 low < medium < high）。 */
export const QUALITY_PARTICLE_SCALE: Readonly<Record<QualityTier, number>> = {
  low: 0.25,
  medium: 0.7,
  high: 1.0,
};

export interface ParticleOrigin {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** 水平生成半徑（公尺，預設 0.35）。 */
  readonly spread?: number;
  /** 垂直生成範圍（公尺，自 y 往上；預設 0.15）。'dust' 用來填滿光束體積。 */
  readonly height?: number;
}

/**
 * - flame／embers／sparks：加法混合（火焰、餘燼、電弧／焊接火花）。
 * - steam／smoke：上升白霧與濃煙。
 * - dust：光束中緩慢漂浮的細塵／木屑／烘焙粉塵（隨 origin.height 填滿體積，近乎不落下）。
 * - mist：貼地向外流淌的低溫白霧（液氮冷霧、氣動管排氣），高度維持在 0.02–0.6m。
 */
export type ParticleBehavior = 'flame' | 'steam' | 'smoke' | 'embers' | 'sparks' | 'dust' | 'mist';

export interface ParticleEmitterConfig {
  name: string;
  behavior: ParticleBehavior;
  /** high 畫質下的粒子上限（依 quality 倍率縮放）。 */
  baseCount: number;
  quality: QualityTier;
  size: number;
  opacity: number;
  texture: Texture;
  origins: readonly ParticleOrigin[];
  seed: number;
  tracker: ResourceTracker;
  /** 可選：線性 RGB 乘色（例：木屑金黃 [1, 0.78, 0.45]、電弧冰藍 [0.7, 0.9, 1.2]）。預設不變色。 */
  tint?: readonly [number, number, number];
}

/**
 * 固定容量 Points 粒子發射器：
 * - 單一 Draw Call、全程零 per-frame 物件配置。
 * - dt 夾於 [0, 0.1]，確保長跳幀與高幀數皆無 NaN。
 */
export class StageParticleEmitter {
  readonly points: Points;
  readonly capacity: number;

  private readonly behavior: ParticleBehavior;
  private readonly origins: readonly ParticleOrigin[];
  private readonly rng: SeededRng;
  private readonly positions: Float32Array;
  private readonly colors: Float32Array;
  private readonly velX: Float32Array;
  private readonly velY: Float32Array;
  private readonly velZ: Float32Array;
  private readonly age: Float32Array;
  private readonly life: Float32Array;
  private readonly phase: Float32Array;
  private readonly posAttr: BufferAttribute;
  private readonly colAttr: BufferAttribute;
  private readonly tintR: number;
  private readonly tintG: number;
  private readonly tintB: number;
  private burstEnergy = 0;

  constructor(config: ParticleEmitterConfig) {
    this.behavior = config.behavior;
    this.origins = config.origins;
    this.rng = createRng(config.seed);
    this.tintR = config.tint?.[0] ?? 1;
    this.tintG = config.tint?.[1] ?? 1;
    this.tintB = config.tint?.[2] ?? 1;

    const scale = QUALITY_PARTICLE_SCALE[config.quality];
    this.capacity = Math.max(1, Math.round(config.baseCount * scale));

    this.positions = new Float32Array(this.capacity * 3);
    this.colors = new Float32Array(this.capacity * 3);
    this.velX = new Float32Array(this.capacity);
    this.velY = new Float32Array(this.capacity);
    this.velZ = new Float32Array(this.capacity);
    this.age = new Float32Array(this.capacity);
    this.life = new Float32Array(this.capacity);
    this.phase = new Float32Array(this.capacity);

    for (let i = 0; i < this.capacity; i++) {
      this.respawn(i, true);
    }

    const geometry = new BufferGeometry();
    this.posAttr = new BufferAttribute(this.positions, 3);
    this.colAttr = new BufferAttribute(this.colors, 3);
    geometry.setAttribute('position', this.posAttr);
    geometry.setAttribute('color', this.colAttr);
    config.tracker.track(geometry);

    const additive =
      config.behavior === 'flame' || config.behavior === 'embers' || config.behavior === 'sparks';
    const material = new PointsMaterial({
      size: config.size,
      map: config.texture,
      vertexColors: true,
      transparent: true,
      opacity: config.opacity,
      depthWrite: false,
      sizeAttenuation: true,
      blending: additive ? AdditiveBlending : NormalBlending,
    });
    config.tracker.trackMaterial(material);

    this.points = new Points(geometry, material);
    this.points.name = config.name;
    this.points.frustumCulled = false;
    setStageRole(this.points, 'particles');
  }

  /** 戰鬥重擊／KO 時短暫增強粒子擾動。 */
  triggerBurst(intensity = 1): void {
    this.burstEnergy = Math.min(2.5, this.burstEnergy + Math.max(0, intensity));
  }

  private respawn(i: number, randomAge: boolean): void {
    const origin = this.origins[i % this.origins.length]!;
    const spread = origin.spread ?? 0.35;
    const angle = this.rng.range(0, Math.PI * 2);
    const rad = Math.sqrt(this.rng.next()) * spread;
    const px = origin.x + Math.cos(angle) * rad;
    const pz = origin.z + Math.sin(angle) * rad;
    const py = origin.y + this.rng.range(0, origin.height ?? 0.15);

    this.positions[i * 3] = px;
    this.positions[i * 3 + 1] = py;
    this.positions[i * 3 + 2] = pz;
    this.phase[i] = this.rng.range(0, Math.PI * 2);

    switch (this.behavior) {
      case 'flame': {
        this.life[i] = this.rng.range(0.35, 0.85);
        this.velX[i] = this.rng.range(-0.22, 0.22);
        this.velY[i] = this.rng.range(1.4, 2.8);
        this.velZ[i] = this.rng.range(-0.22, 0.22);
        break;
      }
      case 'steam': {
        this.life[i] = this.rng.range(1.6, 3.2);
        this.velX[i] = this.rng.range(-0.25, 0.25);
        this.velY[i] = this.rng.range(0.55, 1.15);
        this.velZ[i] = this.rng.range(-0.25, 0.25);
        break;
      }
      case 'smoke': {
        this.life[i] = this.rng.range(3.5, 6.5);
        this.velX[i] = this.rng.range(-0.45, 0.45);
        this.velY[i] = this.rng.range(0.18, 0.48);
        this.velZ[i] = this.rng.range(-0.45, 0.45);
        break;
      }
      case 'embers': {
        this.life[i] = this.rng.range(2.2, 5.2);
        this.velX[i] = this.rng.range(-0.7, 0.7);
        this.velY[i] = this.rng.range(0.6, 1.8);
        this.velZ[i] = this.rng.range(-0.7, 0.7);
        break;
      }
      case 'sparks': {
        const sparkAngle = this.rng.range(0, Math.PI * 2);
        const speed = this.rng.range(1.2, 4.2);
        this.life[i] = this.rng.range(0.45, 1.35);
        this.velX[i] = Math.cos(sparkAngle) * speed;
        this.velY[i] = this.rng.range(1.0, 4.0);
        this.velZ[i] = Math.sin(sparkAngle) * speed;
        break;
      }
      case 'dust': {
        this.life[i] = this.rng.range(5.0, 10.0);
        this.velX[i] = this.rng.range(-0.08, 0.08);
        this.velY[i] = this.rng.range(-0.03, 0.06);
        this.velZ[i] = this.rng.range(-0.08, 0.08);
        break;
      }
      case 'mist': {
        const flowAngle = this.rng.range(0, Math.PI * 2);
        const flow = this.rng.range(0.12, 0.42);
        this.life[i] = this.rng.range(3.0, 6.0);
        this.velX[i] = Math.cos(flowAngle) * flow;
        this.velY[i] = this.rng.range(0.0, 0.05);
        this.velZ[i] = Math.sin(flowAngle) * flow;
        break;
      }
    }

    this.age[i] = randomAge ? this.rng.range(0, this.life[i]!) : 0;
    this.writeColor(i, this.age[i]! / Math.max(0.001, this.life[i]!));
  }

  private writeColor(i: number, t: number): void {
    const ci = i * 3;
    const fade = Math.sin(Math.min(1, Math.max(0, t)) * Math.PI);
    switch (this.behavior) {
      case 'flame': {
        // 亮黃心 → 橘紅 → 暗紅消散
        this.colors[ci] = Math.min(1, 1.0 * (1 - t * 0.3));
        this.colors[ci + 1] = Math.max(0, (0.85 - t * 0.72) * (0.5 + 0.5 * fade));
        this.colors[ci + 2] = Math.max(0, (0.28 - t * 0.28) * fade);
        break;
      }
      case 'steam': {
        const lum = 0.72 + 0.2 * fade;
        this.colors[ci] = lum;
        this.colors[ci + 1] = lum * 0.98;
        this.colors[ci + 2] = lum * 0.95;
        break;
      }
      case 'smoke': {
        const s = 0.22 + 0.16 * fade;
        this.colors[ci] = s * 1.18;
        this.colors[ci + 1] = s * 0.95;
        this.colors[ci + 2] = s * 0.85;
        break;
      }
      case 'embers': {
        const glow = 0.55 + 0.45 * fade;
        this.colors[ci] = glow;
        this.colors[ci + 1] = glow * (0.55 - t * 0.35);
        this.colors[ci + 2] = glow * 0.08;
        break;
      }
      case 'sparks': {
        // 焊接電弧：起初藍白熾熱 → 金橘餘燼
        const bright = 1 - t * 0.65;
        this.colors[ci] = bright;
        this.colors[ci + 1] = bright * (0.94 - t * 0.42);
        this.colors[ci + 2] = bright * Math.max(0.1, 1.0 - t * 1.35);
        break;
      }
      case 'dust': {
        // 光束中忽明忽暗的懸浮細塵
        const glint = 0.45 + 0.4 * fade;
        this.colors[ci] = glint;
        this.colors[ci + 1] = glint * 0.95;
        this.colors[ci + 2] = glint * 0.86;
        break;
      }
      case 'mist': {
        const lum = 0.55 + 0.35 * fade;
        this.colors[ci] = lum * 0.92;
        this.colors[ci + 1] = lum * 0.98;
        this.colors[ci + 2] = lum;
        break;
      }
    }
    this.colors[ci] = this.colors[ci]! * this.tintR;
    this.colors[ci + 1] = this.colors[ci + 1]! * this.tintG;
    this.colors[ci + 2] = this.colors[ci + 2]! * this.tintB;
  }

  update(rawDt: number): void {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    const boost = 1 + this.burstEnergy * 0.55;
    this.burstEnergy = Math.max(0, this.burstEnergy - dt * 1.8);

    for (let i = 0; i < this.capacity; i++) {
      const nextAge = this.age[i]! + dt;
      const maxLife = this.life[i]!;
      if (nextAge >= maxLife) {
        this.respawn(i, false);
        continue;
      }
      this.age[i] = nextAge;
      const t = nextAge / maxLife;
      const pi = i * 3;
      const ph = this.phase[i]! + nextAge * 2.4;

      if (this.behavior === 'sparks') {
        this.velY[i] = this.velY[i]! - 9.2 * dt;
      } else if (this.behavior === 'embers' || this.behavior === 'smoke') {
        this.positions[pi] = this.positions[pi]! + Math.sin(ph) * 0.25 * dt * boost;
        this.positions[pi + 2] = this.positions[pi + 2]! + Math.cos(ph * 0.8) * 0.25 * dt * boost;
      } else if (this.behavior === 'dust') {
        // 布朗式緩慢漂移；重擊 burst 時被震起擾動
        this.positions[pi] = this.positions[pi]! + Math.sin(ph * 0.35) * 0.06 * dt * boost;
        this.positions[pi + 1] = this.positions[pi + 1]! + Math.cos(ph * 0.27) * 0.03 * dt * boost;
        this.positions[pi + 2] = this.positions[pi + 2]! + Math.cos(ph * 0.31) * 0.06 * dt * boost;
      }

      let nx = this.positions[pi]! + this.velX[i]! * dt * boost;
      let ny = this.positions[pi + 1]! + this.velY[i]! * dt * boost;
      let nz = this.positions[pi + 2]! + this.velZ[i]! * dt * boost;

      if (this.behavior === 'mist') {
        // 貼地流淌：高度夾在 0.02–0.6m，流速隨壽命衰減
        if (ny > 0.6) ny = 0.6;
        if (ny < 0.02) ny = 0.02;
        this.velX[i] = this.velX[i]! * (1 - 0.35 * dt);
        this.velZ[i] = this.velZ[i]! * (1 - 0.35 * dt);
      }

      if (this.behavior === 'sparks' && ny < 0.04) {
        ny = 0.04;
        this.velY[i] = Math.abs(this.velY[i]!) * 0.35;
        this.velX[i] = this.velX[i]! * 0.7;
        this.velZ[i] = this.velZ[i]! * 0.7;
      }

      this.positions[pi] = nx;
      this.positions[pi + 1] = ny;
      this.positions[pi + 2] = nz;
      this.writeColor(i, t);
    }

    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
  }
}
