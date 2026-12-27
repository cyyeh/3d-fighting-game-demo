import { describe, expect, it } from 'vitest';
import { BoxGeometry, InstancedMesh, Matrix4, MeshStandardMaterial, Texture, Vector3 } from 'three';
import { ResourceTracker } from '../../src/stages/common/resources';
import {
  createBoundaryBandTexture,
  createDigitDisplayTexture,
  createSignPanelTexture,
  type BoundaryBandPattern,
  type SignPanelLayout,
} from '../../src/stages/common/proceduralTextures';
import { PendulumSwing, pendulumWorstLowestY, pendulumWorstReach } from '../../src/stages/common/sway';
import { minRingRadiusForSegments, ringPose, sectorCenterAngle, sectorIndexForAngle } from '../../src/stages/common/occluders';
import { MaterialLibrary } from '../../src/stages/common/materials';
import { StageParticleEmitter } from '../../src/stages/common/particles';

const BAND_PATTERNS: BoundaryBandPattern[] = ['tactile', 'hazard', 'dualLine', 'inlay', 'chalk', 'ticks', 'dashedBulbs'];
const SIGN_LAYOUTS: SignPanelLayout[] = ['glyphRows', 'routeMap', 'gauges', 'waveform', 'neonFrame'];

describe('共用程序化貼圖（proceduralTextures）', () => {
  it('邊界標示環 7 種樣式皆為決定性、邊長 ≤ 512 且受 tracker 追蹤', () => {
    const tracker = new ResourceTracker();
    for (const pattern of BAND_PATTERNS) {
      const a = createBoundaryBandTexture(tracker, { pattern, base: '#3A3F44', primary: '#F2C94C', secondary: '#1B1F23', seed: 9 });
      const b = createBoundaryBandTexture(tracker, { pattern, base: '#3A3F44', primary: '#F2C94C', secondary: '#1B1F23', seed: 9 });
      expect(a.image.width).toBeLessThanOrEqual(512);
      expect(Array.from(a.image.data as Uint8Array)).toEqual(Array.from(b.image.data as Uint8Array));
      // 標示色確實寫入（不是整張底色）
      const data = a.image.data as Uint8Array;
      let differs = 0;
      for (let i = 0; i < data.length; i += 4) if (data[i] !== data[0]) differs++;
      expect(differs, pattern).toBeGreaterThan(0);
    }
    let disposed = 0;
    const probe = createSignPanelTexture(tracker, { layout: 'glyphRows', background: '#000000', ink: ['#FFFFFF'] });
    probe.addEventListener('dispose', () => disposed++);
    tracker.disposeAll();
    expect(disposed).toBe(1);
  });

  it('招牌面板 5 種版型皆可產生且尺寸夾在 512 以內', () => {
    const tracker = new ResourceTracker();
    for (const layout of SIGN_LAYOUTS) {
      const tex = createSignPanelTexture(tracker, {
        layout,
        width: 900,
        height: 200,
        background: '#101820',
        ink: ['#38C6B6', '#F2C94C', '#FF4F8B'],
        border: '#C0C4C8',
        seed: 3,
      });
      expect(tex.image.width).toBe(512);
      expect(tex.image.height).toBe(200);
    }
    tracker.disposeAll();
  });

  it('七段數字顯示：setText 改字才重繪、同字略過（零配置覆寫同一緩衝）', () => {
    const tracker = new ResourceTracker();
    const display = createDigitDisplayTexture(tracker, { maxChars: 5, text: '02:59', background: '#050505', lit: '#FF3B1F' });
    const buf = display.texture.image.data as Uint8Array;
    const before = Array.from(buf);
    const version = display.texture.version;
    display.setText('02:59');
    expect(display.texture.version).toBe(version);
    display.setText('01:08');
    expect(display.texture.image.data).toBe(buf);
    expect(display.texture.version).toBeGreaterThan(version);
    expect(Array.from(buf)).not.toEqual(before);
    tracker.disposeAll();
  });
});

describe('懸吊擺盪（PendulumSwing）', () => {
  it('持續注入 impulse 時擺角硬夾在上限內，最低點不低於保守估計', () => {
    const hang = 1.6;
    const half = 0.35;
    const geo = new BoxGeometry(half * 2, hang, half * 2).translate(0, -hang / 2, 0);
    const mesh = new InstancedMesh(geo, new MeshStandardMaterial(), 6);
    const pivots = Array.from({ length: 6 }, (_, i) => ({ x: i * 2 - 5, y: 11.2, z: 0, yaw: i * 0.4 }));
    const swing = PendulumSwing.forInstances(mesh, pivots, { idleAmplitude: 0.03, maxAmplitude: 0.22, frequency: 0.7, seed: 4 });
    const worst = pendulumWorstLowestY(11.2, hang, half);
    const m = new Matrix4();
    const v = new Vector3();
    const pos = geo.attributes.position!;
    let minY = Infinity;
    for (let f = 0; f < 600; f++) {
      swing.impulse(1);
      swing.update(1 / 60);
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, m);
        for (let k = 0; k < pos.count; k++) {
          v.fromBufferAttribute(pos, k).applyMatrix4(m);
          minY = Math.min(minY, v.y);
          expect(Number.isFinite(v.x + v.y + v.z)).toBe(true);
        }
      }
    }
    expect(minY).toBeGreaterThanOrEqual(worst - 1e-6);
    expect(pendulumWorstReach(hang, half, 0.22)).toBeGreaterThan(half);
    swing.update(Number.NaN);
    swing.update(-1);
    geo.dispose();
  });
});

describe('扇區與材質輔助', () => {
  it('ringPose 朝心 yaw、扇區索引與弦長安全半徑', () => {
    for (let s = 0; s < 8; s++) {
      const theta = sectorCenterAngle(s);
      const pose = ringPose(theta, 16);
      expect(pose.sector).toBe(s);
      expect(sectorIndexForAngle(theta)).toBe(s);
      // 本地 +Z 經 yaw 旋轉後指向原點
      const fx = Math.sin(pose.yaw);
      const fz = Math.cos(pose.yaw);
      expect(fx * -pose.x + fz * -pose.z).toBeCloseTo(16, 6);
    }
    const r = minRingRadiusForSegments(16);
    expect(r * Math.cos(Math.PI / 16)).toBeCloseTo(12.8, 9);
  });

  it('MaterialLibrary.sectorOpaque 每次回傳獨立且常態不透明的材質', () => {
    const tracker = new ResourceTracker();
    const mats = new MaterialLibrary(tracker);
    const a = mats.sectorOpaque({ color: '#888888', transparent: true, opacity: 0.4, depthWrite: false });
    const b = mats.sectorOpaque({ color: '#888888' });
    expect(a).not.toBe(b);
    expect(a.transparent).toBe(false);
    expect(a.depthWrite).toBe(true);
    expect(a.opacity).toBe(1);
    tracker.disposeAll();
  });
});

describe('粒子新行為 dust／mist 與 tint', () => {
  it('固定容量、無 NaN，mist 高度維持貼地', () => {
    const tracker = new ResourceTracker();
    for (const behavior of ['dust', 'mist'] as const) {
      const emitter = new StageParticleEmitter({
        name: `probe_${behavior}`,
        behavior,
        baseCount: 200,
        quality: 'high',
        size: 0.1,
        opacity: 0.5,
        texture: new Texture(),
        origins: [{ x: 0, y: behavior === 'dust' ? 1 : 0.05, z: 0, spread: 6, height: behavior === 'dust' ? 6 : 0.05 }],
        seed: 7,
        tracker,
        tint: [1, 0.8, 0.5],
      });
      const cap = emitter.capacity;
      for (let f = 0; f < 900; f++) {
        if (f % 60 === 0) emitter.triggerBurst(2);
        emitter.update(1 / 60);
      }
      emitter.update(5);
      const arr = emitter.points.geometry.attributes.position!.array as Float32Array;
      expect(arr.length).toBe(cap * 3);
      for (let i = 0; i < arr.length; i++) expect(Number.isFinite(arr[i])).toBe(true);
      if (behavior === 'mist') {
        for (let i = 1; i < arr.length; i += 3) {
          expect(arr[i]!).toBeGreaterThanOrEqual(0.02 - 1e-6);
          expect(arr[i]!).toBeLessThanOrEqual(0.6 + 1e-6);
        }
      }
    }
    tracker.disposeAll();
  });
});
