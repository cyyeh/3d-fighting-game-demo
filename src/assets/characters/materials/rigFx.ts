/**
 * 角色狀態視覺提示：把 `RigVisualFlags` 轉成所有 rig 材質共用的 uniform（不增加 draw call）。
 *
 * - hitFlash：白色 emissive 疊加（另有受擊／防禦脈衝 `pulse()`）。
 * - 邊緣光單一通道，優先序：防禦脈衝 ＞ superArmor 金 ＞ paralysis 青閃 ＞ burn 橘閃 ＞
 *   adrenaline 紅脈動 ＞ meterFull 主題色緩脈動。
 * - 霸體高光：帶 `RIG_FX_MASK` define 的材質（建築工人安全帽所在的道具材質）依頂點遮罩
 *   `aFxMask` 疊加金色高光，只有安全帽發亮。
 * - invulnerable：不透明度以 15 Hz 在 0.35 與 1 之間閃爍；opacity < 1 時切換 transparent。
 */

import * as THREE from 'three';
import type { RigVisualFlags } from '../../../types/assets';
import type { RigFxUniforms } from './bodyMaterial';

export const DEFAULT_VISUAL_FLAGS: Readonly<RigVisualFlags> = {
  visible: true,
  castShadow: true,
  hitFlash: 0,
  opacity: 1,
  superArmor: false,
  burn: false,
  paralysis: false,
  adrenaline: false,
  invulnerable: false,
  meterFull: false,
};

export const RIM_COLORS = {
  guard: '#A8DCFF',
  superArmor: '#FFC23A',
  paralysis: '#5FE8FF',
  burn: '#FF7A1A',
  adrenaline: '#FF2E3A',
} as const;

export type RimChannel = keyof typeof RIM_COLORS | 'meterFull' | 'none';

interface ArmorUniforms {
  uArmorGlow: { value: number };
  uArmorColor: { value: THREE.Color };
}

/** 在既有 onBeforeCompile（bodyMaterial / attachRigFxToMaterial）之後追加霸體遮罩高光。 */
export function installArmorMask(material: THREE.MeshStandardMaterial): ArmorUniforms {
  const uniforms: ArmorUniforms = {
    uArmorGlow: { value: 0 },
    uArmorColor: { value: new THREE.Color(RIM_COLORS.superArmor) },
  };
  const prev = material.onBeforeCompile.bind(material);
  const prevKey = material.customProgramCacheKey.bind(material);
  material.defines = { ...(material.defines ?? {}), RIG_FX_MASK: '' };
  material.onBeforeCompile = (shader, renderer) => {
    prev(shader, renderer);
    shader.uniforms.uArmorGlow = uniforms.uArmorGlow;
    shader.uniforms.uArmorColor = uniforms.uArmorColor;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aFxMask;\nvarying float vFxMask;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFxMask = aFxMask;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nvarying float vFxMask;\nuniform float uArmorGlow;\nuniform vec3 uArmorColor;',
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  vec3 vdA = normalize( vViewPosition );
  float fres = pow( 1.0 - clamp( abs( dot( normalize( normal ), vdA ) ), 0.0, 1.0 ), 1.6 );
  totalEmissiveRadiance += uArmorColor * ( uArmorGlow * vFxMask * ( 0.55 + 1.6 * fres ) );
}`,
      );
  };
  material.customProgramCacheKey = () => `${prevKey()}_armor_mask_v1`;
  material.needsUpdate = true;
  return uniforms;
}

/** 為道具幾何寫入霸體遮罩屬性（1 = 發亮）。 */
export function setFxMask(geometry: THREE.BufferGeometry, value: number): void {
  const count = geometry.getAttribute('position').count;
  geometry.setAttribute('aFxMask', new THREE.BufferAttribute(new Float32Array(count).fill(value), 1));
}

export interface RigFxTarget {
  readonly material: THREE.Material;
  readonly uniforms: RigFxUniforms | null;
  readonly baseOpacity: number;
}

/** 依旗標與時間計算單一邊緣光通道（純函式，便於測試）。 */
export function resolveRim(
  flags: Readonly<RigVisualFlags>,
  timeSeconds: number,
  guardPulse: number,
): { channel: RimChannel; intensity: number } {
  if (guardPulse > 0.02) return { channel: 'guard', intensity: 2.2 * guardPulse };
  if (flags.superArmor) return { channel: 'superArmor', intensity: 1.5 + 0.25 * Math.sin(timeSeconds * 9) };
  if (flags.paralysis) {
    const flicker = Math.sin(timeSeconds * 71.3) * Math.sin(timeSeconds * 23.1);
    return { channel: 'paralysis', intensity: 1.2 + 0.9 * Math.max(0, flicker) };
  }
  if (flags.burn) return { channel: 'burn', intensity: 0.9 + 0.5 * Math.abs(Math.sin(timeSeconds * 17.7)) };
  if (flags.adrenaline) return { channel: 'adrenaline', intensity: 0.55 + 0.6 * (0.5 + 0.5 * Math.sin(timeSeconds * 10)) };
  if (flags.meterFull) return { channel: 'meterFull', intensity: 0.35 + 0.4 * (0.5 + 0.5 * Math.sin(timeSeconds * 5)) };
  return { channel: 'none', intensity: 0 };
}

/** 依旗標計算不透明度（含無敵閃爍）。 */
export function resolveOpacity(flags: Readonly<RigVisualFlags>, timeSeconds: number): number {
  const base = THREE.MathUtils.clamp(flags.opacity, 0, 1);
  if (!flags.invulnerable) return base;
  const on = Math.floor(timeSeconds * 15 * 2) % 2 === 0;
  return base * (on ? 1 : 0.35);
}

export const RIG_OPACITY_VARIANTS = 'rigOpacityVariants';

export class RigFxController {
  readonly flags: RigVisualFlags = { ...DEFAULT_VISUAL_FLAGS };
  private time = 0;
  private hitPulse = 0;
  private guardPulse = 0;
  private readonly rimColor = new THREE.Color();
  private readonly meterColor: THREE.Color;
  private lastChannel: RimChannel = 'none';

  constructor(
    private readonly targets: readonly RigFxTarget[],
    meterGlowHex: string,
    private readonly armor: readonly ArmorUniforms[] = [],
  ) {
    this.meterColor = new THREE.Color(meterGlowHex);
    for (const target of targets) target.material.userData[RIG_OPACITY_VARIANTS] = true;
  }

  get rimChannel(): RimChannel {
    return this.lastChannel;
  }

  setFlags(partial: Partial<RigVisualFlags>): void {
    // for…in 不像 Object.keys 每次配置陣列（整合層每幀呼叫）。
    for (const key in partial) {
      const v = partial[key as keyof RigVisualFlags];
      if (v === undefined) continue;
      (this.flags as unknown as Record<string, unknown>)[key] = v;
    }
  }

  /** 受擊／防禦瞬間的短脈衝（整合層在 hit / guard 事件時呼叫）。 */
  pulse(kind: 'hit' | 'guard', strength = 1): void {
    const s = THREE.MathUtils.clamp(strength, 0, 1);
    if (kind === 'hit') this.hitPulse = Math.max(this.hitPulse, s);
    else this.guardPulse = Math.max(this.guardPulse, s);
  }

  update(dtSeconds: number): void {
    const dt = Math.max(0, Math.min(dtSeconds, 0.25));
    this.time += dt;
    this.hitPulse *= Math.exp(-dt / 0.07);
    this.guardPulse *= Math.exp(-dt / 0.1);
    const rim = resolveRim(this.flags, this.time, this.guardPulse);
    this.lastChannel = rim.channel;
    if (rim.channel === 'meterFull') this.rimColor.copy(this.meterColor);
    else if (rim.channel !== 'none') this.rimColor.set(RIM_COLORS[rim.channel]);
    const flash = THREE.MathUtils.clamp(Math.max(this.flags.hitFlash, this.hitPulse * 0.85), 0, 1);
    const opacity = resolveOpacity(this.flags, this.time);
    // 無敵閃爍期間維持 transparent，避免每次閃爍都切換 shader 變體
    const transparent = this.flags.invulnerable || opacity < 0.999;
    for (const t of this.targets) {
      if (t.uniforms) {
        t.uniforms.uHitFlash.value = flash;
        t.uniforms.uRimIntensity.value = rim.intensity;
        if (rim.channel !== 'none') t.uniforms.uRimColor.value.copy(this.rimColor);
      }
      const m = t.material;
      const op = t.baseOpacity * opacity;
      if (m.opacity !== op) m.opacity = op;
      if (m.transparent !== transparent) {
        m.transparent = transparent;
        m.depthWrite = true;
        m.needsUpdate = true;
      }
    }
    const armorGlow = this.flags.superArmor ? 1.1 + 0.35 * Math.sin(this.time * 12) : 0;
    for (const a of this.armor) a.uArmorGlow.value = armorGlow;
  }
}
