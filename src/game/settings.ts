/**
 * 設定讀寫（localStorage；不可用時退回預設值，不丟錯）。
 */

import { QUALITY_TIERS, type QualityTier } from '../types/assets';
import {
  DEFAULT_GAME_SETTINGS,
  TOUCH_CONTROLS_SETTINGS,
  type DeviceProfile,
  type GameSettings,
  type TouchControlsSetting,
} from './contracts';

export const SETTINGS_STORAGE_KEY = 'pro-arena-fighter.settings.v1';

/** 行動裝置（手機／平板）尚無使用者儲存的畫質時採用的低負載預設。 */
export const MOBILE_DEFAULT_QUALITY: QualityTier = 'low';

export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * 依裝置決定「沒有儲存值時」的預設：行動裝置畫質為 low，其餘同 DEFAULT_GAME_SETTINGS。
 * 已儲存的有效值一律優先（使用者在設定手動切換後不會被蓋回）。
 */
export function defaultSettingsFor(device: Pick<DeviceProfile, 'mobile'>): GameSettings {
  return device.mobile ? { ...DEFAULT_GAME_SETTINGS, quality: MOBILE_DEFAULT_QUALITY } : { ...DEFAULT_GAME_SETTINGS };
}

/** 逐欄驗證；缺漏或非法的欄位退回 defaults 的值。 */
export function sanitizeSettings(raw: unknown, defaults: Readonly<GameSettings> = DEFAULT_GAME_SETTINGS): GameSettings {
  const base: GameSettings = { ...defaults };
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
  if (typeof value.touchControls === 'string' && (TOUCH_CONTROLS_SETTINGS as readonly string[]).includes(value.touchControls)) {
    base.touchControls = value.touchControls as TouchControlsSetting;
  }
  return base;
}

export function loadSettings(
  storage: SettingsStorage | null,
  defaults: Readonly<GameSettings> = DEFAULT_GAME_SETTINGS,
): GameSettings {
  if (!storage) return { ...defaults };
  try {
    const text = storage.getItem(SETTINGS_STORAGE_KEY);
    return sanitizeSettings(text ? JSON.parse(text) : null, defaults);
  } catch {
    return { ...defaults };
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
