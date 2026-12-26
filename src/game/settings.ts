/**
 * 設定讀寫（localStorage；不可用時退回預設值，不丟錯）。
 */

import { QUALITY_TIERS, type QualityTier } from '../types/assets';
import { DEFAULT_GAME_SETTINGS, type GameSettings } from './contracts';

export const SETTINGS_STORAGE_KEY = 'pro-arena-fighter.settings.v1';

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function sanitizeSettings(raw: unknown): GameSettings {
  const base: GameSettings = { ...DEFAULT_GAME_SETTINGS };
  if (!raw || typeof raw !== 'object') return base;
  const value = raw as Record<string, unknown>;
  if (typeof value.masterVolume === 'number' && Number.isFinite(value.masterVolume)) {
    base.masterVolume = Math.min(Math.max(value.masterVolume, 0), 1);
  }
  if (typeof value.muted === 'boolean') base.muted = value.muted;
  if (typeof value.quality === 'string' && (QUALITY_TIERS as readonly string[]).includes(value.quality)) {
    base.quality = value.quality as QualityTier;
  }
  if (value.gamepadOrder === 'p1_first' || value.gamepadOrder === 'p2_first') base.gamepadOrder = value.gamepadOrder;
  return base;
}

export function loadSettings(storage: SettingsStorage | null): GameSettings {
  if (!storage) return { ...DEFAULT_GAME_SETTINGS };
  try {
    const text = storage.getItem(SETTINGS_STORAGE_KEY);
    return sanitizeSettings(text ? JSON.parse(text) : null);
  } catch {
    return { ...DEFAULT_GAME_SETTINGS };
  }
}

export function saveSettings(storage: SettingsStorage | null, settings: GameSettings): void {
  if (!storage) return;
  try {
    storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // 隱私模式或配額不足：只在記憶體保留設定。
  }
}
