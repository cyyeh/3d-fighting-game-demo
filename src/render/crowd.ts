import { crowdPerformanceProfile, type QualityTier } from '../types/assets';
import type { CombatEvent, DeepReadonly, FighterSlot, FighterState } from '../types/combat';
import { isInsideSmoke } from './fighterView';

export type CrowdFighters = readonly DeepReadonly<FighterState<FighterSlot>>[];

export function resolveCrowdProfile(count: number, quality: QualityTier, mobile: boolean) {
  return crowdPerformanceProfile(count, { quality, mobile });
}

export function isAlive(fighters: CrowdFighters, slot: FighterSlot | null | undefined): slot is FighterSlot {
  return slot != null && fighters[slot] !== undefined && !fighters[slot]!.eliminated;
}

export function nextAlive(fighters: CrowdFighters, current: FighterSlot | null, direction: 1 | -1): FighterSlot | null {
  const count = fighters.length;
  const start = current ?? (direction === 1 ? count - 1 : 0);
  for (let i = 1; i <= count; i += 1) {
    const slot = ((start + i * direction + count) % count) as FighterSlot;
    if (isAlive(fighters, slot)) return slot;
  }
  return null;
}

export function isConcealed(fighters: CrowdFighters, slot: FighterSlot): boolean {
  const position = fighters[slot]!.position;
  for (const fighter of fighters) {
    if (isInsideSmoke(position, fighter.zones)) return true;
  }
  return false;
}

export function cameraTarget(fighters: CrowdFighters, slot: FighterSlot): FighterSlot | null {
  const fighter = fighters[slot]!;
  if (fighter.targetSlot !== slot && isAlive(fighters, fighter.targetSlot)) return fighter.targetSlot;
  let nearest: FighterSlot | null = null;
  let minDistance = Infinity;
  for (let i = 0; i < fighters.length; i += 1) {
    const other = i as FighterSlot;
    if (other === slot || !isAlive(fighters, other)) continue;
    const candidate = fighters[other]!;
    if (fighter.teamId != null && candidate.teamId === fighter.teamId) continue;
    if (isConcealed(fighters, other)) continue;
    const dx = candidate.position.x - fighter.position.x;
    const dz = candidate.position.z - fighter.position.z;
    const distance = dx * dx + dz * dz;
    if (distance >= minDistance) continue;
    minDistance = distance;
    nearest = other;
  }
  return nearest;
}

/** 呼叫端保有 out，HUD、遮擋與 VFX 可共用同一組焦點。 */
export function resolveFocusSlots(
  fighters: CrowdFighters, first: FighterSlot | null, second: FighterSlot | null, out: FighterSlot[],
): void {
  let count = 0;
  if (isAlive(fighters, first)) out[count++] = first;
  if (second !== first && isAlive(fighters, second)) out[count++] = second;
  out.length = count;
}

/** 非焦點分配到不同 60 Hz 時槽；若掉幀，跨過的時槽也會補一次。 */
export function shouldStepSkeleton(previousFrame: number, frame: number, slot: FighterSlot, focus: boolean): boolean {
  if (focus) return frame > previousFrame;
  return Math.floor((frame + slot) / 2) > Math.floor((previousFrame + slot) / 2);
}

export function blobShadowShape(y: number, out: { radius: number; opacity: number }): void {
  const t = Math.min(1, Math.max(0, y / 2.5));
  out.radius = 0.55 * (1 - 0.45 * t);
  out.opacity = 0.5 * (1 - 0.8 * t);
}

/** 無欄位歸屬的流程音效／特效（開戰、時間到等）一直視為焦點。 */
export function eventInFocus(event: CombatEvent<FighterSlot>, focus: readonly FighterSlot[] | undefined): boolean {
  if (!focus) return true;
  if ('attacker' in event) return focus.includes(event.attacker) || focus.includes(event.defender);
  if (event.type === 'eliminated') return focus.includes(event.slot) || (event.by !== null && focus.includes(event.by));
  if ('slot' in event) return focus.includes(event.slot);
  if ('owner' in event) return focus.includes(event.owner);
  return true;
}
