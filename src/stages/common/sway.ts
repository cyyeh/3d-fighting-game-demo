/**
 * 懸吊物擺盪（燈籠串、重沙包、吊鍊、銅罩吊燈、氣動捲管盤…）：零每幀配置的阻尼單擺。
 *
 * 幾何慣例：網格以「懸吊支點 = 原點、往 -Y 下垂」建模（例：BoxGeometry 先 translate(0, -h/2, 0)）。
 * 每個 instance 的矩陣 = T(pivot) · R_y(yaw) · R_x(swingX) · R_z(swingZ) · S(scale)。
 *
 * 空間安全（spatial.test 會在持續 KO 最大擺幅下逐幀檢查）：
 * - 擺角硬上限 maxAmplitude（rad），impulse 再多也不會超過。
 * - 下垂物體最低點最壞情況 = pivotY − √(L² + 2w²)（見 pendulumWorstLowestY），
 *   位於 r < 12.8m 的 overhead 吊掛物須保證此值 ≥ 9m。
 * - 水平最大偏移見 pendulumWorstReach；位於外環的擺盪物
 *   （r ≥ 12.8、跨 1.2–9m 須掛在 cameraOccluder 扇區內）其支點 r 應 ≥ 12.8 + pendulumWorstReach(...)。
 */

import { Euler, Matrix4, Quaternion, Vector3, type InstancedMesh, type Object3D } from 'three';
import { createRng } from './rng';

export interface PendulumPivot {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  /** 擺盪平面朝向（rad，預設 0）。 */
  readonly yaw?: number;
  /** 均勻縮放（預設 1）。 */
  readonly scale?: number;
}

export interface PendulumSwingOptions {
  /** 無事件時的微風擺幅（rad）。 */
  idleAmplitude: number;
  /** 擺角硬上限（rad）。 */
  maxAmplitude: number;
  /** 擺盪頻率（Hz，約 0.3–1.2）。 */
  frequency: number;
  /** impulse 能量每秒衰減比例（預設 0.9）。 */
  damping?: number;
  seed: number;
}

/**
 * 下垂物體在任意擺角下的最低點（保守估計 = 支點 − 物體上離支點最遠點的距離）。
 * halfWidth：物體水平半寬（x、z 取較大者）；最遠點為底角 √(L² + 2w²)。
 */
export function pendulumWorstLowestY(pivotY: number, hangLength: number, halfWidth: number): number {
  return pivotY - Math.hypot(hangLength, halfWidth, halfWidth);
}

/** 下垂物體在 maxAmplitude 下相對支點的最大水平偏移（保守估計）。 */
export function pendulumWorstReach(hangLength: number, halfWidth: number, maxAmplitude: number): number {
  const reach = Math.hypot(hangLength, halfWidth, halfWidth);
  return reach * Math.sin(Math.min(Math.PI / 2, Math.abs(maxAmplitude))) + halfWidth * Math.SQRT2;
}

const _pos = new Vector3();
const _scale = new Vector3();
const _quat = new Quaternion();
const _euler = new Euler(0, 0, 0, 'YXZ');
const _mat = new Matrix4();

/**
 * 阻尼單擺控制器。目標可以是 InstancedMesh（每個 instance 一個支點）或一組 Object3D
 * （直接改 rotation，物件本身的 position 即為支點）。建構時寫入靜止矩陣；update(dt) 零配置。
 */
export class PendulumSwing {
  private readonly phaseX: Float32Array;
  private readonly phaseZ: Float32Array;
  private readonly baseYaw: Float32Array;
  private elapsed = 0;
  private energy = 0;
  private readonly omega: number;
  private readonly damping: number;

  private constructor(
    private readonly instanced: InstancedMesh | null,
    private readonly objects: readonly Object3D[],
    private readonly pivots: readonly PendulumPivot[],
    private readonly opts: PendulumSwingOptions,
  ) {
    const count = instanced ? pivots.length : objects.length;
    const rng = createRng(opts.seed);
    this.phaseX = new Float32Array(count);
    this.phaseZ = new Float32Array(count);
    this.baseYaw = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      this.phaseX[i] = rng.range(0, Math.PI * 2);
      this.phaseZ[i] = rng.range(0, Math.PI * 2);
      this.baseYaw[i] = instanced ? (pivots[i]!.yaw ?? 0) : objects[i]!.rotation.y;
    }
    this.omega = Math.PI * 2 * Math.max(0.05, opts.frequency);
    this.damping = Math.max(0.05, Math.min(5, opts.damping ?? 0.9));
    this.apply();
  }

  /** InstancedMesh 版本：instance 數 = pivots.length（mesh.count 會被設為該值）。 */
  static forInstances(mesh: InstancedMesh, pivots: readonly PendulumPivot[], opts: PendulumSwingOptions): PendulumSwing {
    mesh.count = Math.min(mesh.instanceMatrix.count, pivots.length);
    return new PendulumSwing(mesh, [], pivots.slice(0, mesh.count), opts);
  }

  /** Object3D 版本：以物件現有 position 為支點、rotation.y 為擺盪平面朝向。 */
  static forObjects(objects: readonly Object3D[], opts: PendulumSwingOptions): PendulumSwing {
    return new PendulumSwing(null, objects.slice(), [], opts);
  }

  /** 重擊／KO 時注入擺盪能量（0–1 為一般重擊，總能量上限 1）。 */
  impulse(strength: number): void {
    if (!Number.isFinite(strength) || strength <= 0) return;
    this.energy = Math.min(1, this.energy + strength);
  }

  update(rawDt: number): void {
    if (!Number.isFinite(rawDt) || rawDt <= 0) return;
    const dt = Math.min(rawDt, 0.1);
    this.elapsed += dt;
    this.energy = Math.max(0, this.energy - this.energy * this.damping * dt);
    this.apply();
  }

  private apply(): void {
    const { idleAmplitude, maxAmplitude } = this.opts;
    const cap = Math.abs(maxAmplitude);
    const amp = Math.min(cap, Math.abs(idleAmplitude) + (cap - Math.abs(idleAmplitude)) * this.energy);
    const t = this.elapsed * this.omega;
    const count = this.phaseX.length;
    for (let i = 0; i < count; i++) {
      // 兩軸不同頻率 → 自然的橢圓擺動；各軸 |sin| ≤ 1 → 合成角度 ≤ amp·√2，再硬夾到 cap
      let sx = Math.sin(t + this.phaseX[i]!) * amp;
      let sz = Math.sin(t * 0.83 + this.phaseZ[i]!) * amp * 0.6;
      const mag = Math.hypot(sx, sz);
      if (mag > cap && mag > 0) {
        sx *= cap / mag;
        sz *= cap / mag;
      }
      if (this.instanced) {
        const p = this.pivots[i]!;
        const s = p.scale ?? 1;
        _pos.set(p.x, p.y, p.z);
        _euler.set(sx, this.baseYaw[i]!, sz, 'YXZ');
        _quat.setFromEuler(_euler);
        _scale.set(s, s, s);
        _mat.compose(_pos, _quat, _scale);
        this.instanced.setMatrixAt(i, _mat);
      } else {
        const o = this.objects[i]!;
        o.rotation.set(sx, this.baseYaw[i]!, sz, 'YXZ');
      }
    }
    if (this.instanced) this.instanced.instanceMatrix.needsUpdate = true;
  }
}
