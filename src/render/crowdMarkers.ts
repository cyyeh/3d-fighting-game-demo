import {
  Color, DataTexture, DynamicDrawUsage, Group, InstancedBufferAttribute, InstancedMesh,
  LinearFilter, Matrix4, MeshBasicMaterial, PlaneGeometry, RGBAFormat, RingGeometry,
} from 'three';
import type { FighterPose } from '../game/contracts';
import { fighterMarkerColor } from '../types/assets';
import type { FighterSlot } from '../types/combat';
import { blobShadowShape, type CrowdFighters } from './crowd';

const MAX_FIGHTERS = 8;

function softShadowTexture(): DataTexture {
  const size = 32;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const r = Math.hypot((x + 0.5) * 2 / size - 1, (y + 0.5) * 2 / size - 1);
      const weight = Math.max(0, 1 - r * r);
      const value = Math.round(255 * weight * weight);
      const offset = (y * size + x) * 4;
      data[offset] = data[offset + 1] = data[offset + 2] = value;
      data[offset + 3] = 255;
    }
  }
  const texture = new DataTexture(data, size, size, RGBAFormat);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createCrowdMarkers() {
  const root = new Group();
  const shadowGeo = new PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  const texture = softShadowTexture();
  const opacity = new InstancedBufferAttribute(new Float32Array(MAX_FIGHTERS), 1).setUsage(DynamicDrawUsage);
  shadowGeo.setAttribute('instanceOpacity', opacity);
  const shadowMat = new MeshBasicMaterial({
    color: 0x10101a, alphaMap: texture, transparent: true, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  shadowMat.onBeforeCompile = (shader) => {
    shader.vertexShader = `attribute float instanceOpacity; varying float shadowOpacity;\n${shader.vertexShader}`
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nshadowOpacity = instanceOpacity;');
    shader.fragmentShader = `varying float shadowOpacity;\n${shader.fragmentShader}`
      .replace('#include <alphamap_fragment>', '#include <alphamap_fragment>\ndiffuseColor.a *= shadowOpacity;');
  };
  shadowMat.customProgramCacheKey = () => 'crowd-foot-shadow';
  const ringGeo = new RingGeometry(0.57, 0.63, 28).rotateX(-Math.PI / 2);
  const ringMat = new MeshBasicMaterial({
    transparent: true, opacity: 0.85, depthWrite: false,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: false,
  });
  const shadows = new InstancedMesh(shadowGeo, shadowMat, MAX_FIGHTERS);
  const rings = new InstancedMesh(ringGeo, ringMat, MAX_FIGHTERS);
  shadows.name = 'crowd-foot-shadows';
  rings.name = 'crowd-fighter-rings';
  shadows.frustumCulled = rings.frustumCulled = false;
  shadows.instanceMatrix.setUsage(DynamicDrawUsage);
  rings.instanceMatrix.setUsage(DynamicDrawUsage);
  const slotColors = Array.from({ length: MAX_FIGHTERS }, (_, slot) => new Color(fighterMarkerColor(slot)));
  const teamColors = [new Color(fighterMarkerColor(0, 0)), new Color(fighterMarkerColor(0, 1))];
  rings.setColorAt(0, slotColors[0]!); // 建立實例色屬性，讓預熱可編譯正確變體。
  rings.instanceColor!.setUsage(DynamicDrawUsage);
  shadows.count = rings.count = 0;
  shadows.renderOrder = 1;
  rings.renderOrder = 2;
  root.add(shadows, rings);

  const shape = { radius: 0, opacity: 0 };
  const matrix = new Matrix4();
  let disposed = false;

  const refreshAttributes = (): void => {
    if (disposed) return;
    shadows.instanceMatrix.needsUpdate = true;
    rings.instanceMatrix.needsUpdate = true;
    rings.instanceColor!.needsUpdate = true;
    opacity.needsUpdate = true;
  };

  return {
    root, shadows, rings,
    update(fighters: CrowdFighters, poses: readonly FighterPose[], visible: Uint8Array, highlighted: FighterSlot | null, tick: number) {
      if (disposed) return;
      let count = 0;
      for (let slot = 0; slot < fighters.length; slot += 1) {
        const fighter = fighters[slot]!;
        if (!visible[slot] || fighter.eliminated) continue;
        const pose = poses[slot]!;
        blobShadowShape(pose.y, shape);
        matrix.makeScale(shape.radius, 1, shape.radius).setPosition(pose.x, 0.02, pose.z);
        shadows.setMatrixAt(count, matrix);
        opacity.setX(count, shape.opacity);
        const scale = slot === highlighted ? 1.15 + Math.sin(tick * 0.17) * 0.035 : 1;
        matrix.makeScale(scale, 1, scale).setPosition(pose.x, 0.031, pose.z);
        rings.setMatrixAt(count, matrix);
        const color = fighter.teamId != null ? teamColors[fighter.teamId]! : slotColors[slot]!;
        rings.setColorAt(count, color);
        count += 1;
      }
      shadows.count = rings.count = count;
      refreshAttributes();
    },
    handleContextRestored() {
      texture.needsUpdate = true;
      refreshAttributes();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      shadows.dispose();
      rings.dispose();
      shadowGeo.dispose();
      ringGeo.dispose();
      shadowMat.dispose();
      ringMat.dispose();
      texture.dispose();
      root.removeFromParent();
      root.clear();
    },
  };
}
