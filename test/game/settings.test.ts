import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_SETTINGS, TOUCH_CONTROLS_SETTINGS } from '../../src/game/contracts';
import {
  MOBILE_DEFAULT_QUALITY,
  SETTINGS_STORAGE_KEY,
  defaultSettingsFor,
  loadSettings,
  sanitizeSettings,
  saveSettings,
} from '../../src/game/settings';

function memoryStorage(initial?: unknown) {
  const map = new Map<string, string>();
  if (initial !== undefined) map.set(SETTINGS_STORAGE_KEY, JSON.stringify(initial));
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

describe('設定', () => {
  it('非法值退回預設、音量夾在 0–1', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_GAME_SETTINGS);
    expect(sanitizeSettings({ masterVolume: 3, muted: 'yes', quality: 'ultra', gamepadOrder: 'x', touchControls: 'maybe' })).toEqual({
      ...DEFAULT_GAME_SETTINGS,
      masterVolume: 1,
    });
    expect(
      sanitizeSettings({ masterVolume: 0.25, muted: true, quality: 'low', gamepadOrder: 'p2_first', touchControls: 'off' }),
    ).toEqual({
      masterVolume: 0.25,
      muted: true,
      quality: 'low',
      gamepadOrder: 'p2_first',
      touchControls: 'off',
    });
  });

  it('讀寫往返；儲存區壞掉或 JSON 毀損時不丟錯', () => {
    const storage = memoryStorage();
    saveSettings(storage, { ...DEFAULT_GAME_SETTINGS, muted: true });
    expect(loadSettings(storage).muted).toBe(true);
    storage.map.set(SETTINGS_STORAGE_KEY, '{broken');
    expect(loadSettings(storage)).toEqual(DEFAULT_GAME_SETTINGS);
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(loadSettings(throwing)).toEqual(DEFAULT_GAME_SETTINGS);
    expect(() => saveSettings(throwing, DEFAULT_GAME_SETTINGS)).not.toThrow();
    expect(loadSettings(null)).toEqual(DEFAULT_GAME_SETTINGS);
  });
});

describe('觸控介面設定（touchControls）', () => {
  it('預設 auto；只接受 auto / on / off', () => {
    expect(DEFAULT_GAME_SETTINGS.touchControls).toBe('auto');
    for (const value of TOUCH_CONTROLS_SETTINGS) {
      expect(sanitizeSettings({ touchControls: value }).touchControls).toBe(value);
    }
    for (const invalid of ['ON', '', 'true', true, 1, null, undefined, {}]) {
      expect(sanitizeSettings({ touchControls: invalid }).touchControls).toBe('auto');
    }
  });

  it('三種值都能經 localStorage 往返', () => {
    for (const value of TOUCH_CONTROLS_SETTINGS) {
      const storage = memoryStorage();
      saveSettings(storage, { ...DEFAULT_GAME_SETTINGS, touchControls: value });
      expect(JSON.parse(storage.map.get(SETTINGS_STORAGE_KEY) ?? '{}').touchControls).toBe(value);
      expect(loadSettings(storage).touchControls).toBe(value);
    }
  });

  it('舊版儲存（沒有 touchControls 欄位）讀回時補上 auto，其餘欄位保留', () => {
    const storage = memoryStorage({ masterVolume: 0.4, muted: true, quality: 'high', gamepadOrder: 'p2_first' });
    expect(loadSettings(storage)).toEqual({
      masterVolume: 0.4,
      muted: true,
      quality: 'high',
      gamepadOrder: 'p2_first',
      touchControls: 'auto',
    });
  });
});

describe('行動裝置預設畫質', () => {
  const mobileDefaults = defaultSettingsFor({ mobile: true });
  const desktopDefaults = defaultSettingsFor({ mobile: false });

  it('行動裝置預設 low，桌機維持 DEFAULT_GAME_SETTINGS', () => {
    expect(MOBILE_DEFAULT_QUALITY).toBe('low');
    expect(mobileDefaults).toEqual({ ...DEFAULT_GAME_SETTINGS, quality: 'low' });
    expect(desktopDefaults).toEqual(DEFAULT_GAME_SETTINGS);
    expect(desktopDefaults).not.toBe(DEFAULT_GAME_SETTINGS);
    // 回傳的是複本，改動不會汙染共用預設。
    mobileDefaults.masterVolume = 0.1;
    expect(defaultSettingsFor({ mobile: true }).masterVolume).toBe(DEFAULT_GAME_SETTINGS.masterVolume);
    expect(DEFAULT_GAME_SETTINGS.quality).toBe('medium');
  });

  it('行動裝置沒有儲存、儲存區不可用或 JSON 毀損時為 low', () => {
    const defaults = defaultSettingsFor({ mobile: true });
    expect(loadSettings(null, defaults).quality).toBe('low');
    expect(loadSettings(memoryStorage(), defaults).quality).toBe('low');
    const broken = memoryStorage();
    broken.map.set(SETTINGS_STORAGE_KEY, '{broken');
    expect(loadSettings(broken, defaults).quality).toBe('low');
    const throwing = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => undefined,
    };
    expect(loadSettings(throwing, defaults).quality).toBe('low');
  });

  it('行動裝置儲存的 quality 無效或缺漏時為 low，其餘有效欄位保留', () => {
    const defaults = defaultSettingsFor({ mobile: true });
    expect(loadSettings(memoryStorage({ quality: 'ultra', muted: true }), defaults)).toEqual({
      ...DEFAULT_GAME_SETTINGS,
      quality: 'low',
      muted: true,
    });
    expect(loadSettings(memoryStorage({ masterVolume: 0.3 }), defaults).quality).toBe('low');
  });

  it('使用者已儲存的畫質一律保留（行動裝置手動切到 medium / high 不會被蓋回 low）', () => {
    const defaults = defaultSettingsFor({ mobile: true });
    for (const quality of ['low', 'medium', 'high'] as const) {
      const storage = memoryStorage();
      saveSettings(storage, sanitizeSettings({ ...defaults, quality }, defaults));
      expect(loadSettings(storage, defaults).quality).toBe(quality);
    }
  });

  it('桌機沒有儲存時維持 medium；sanitizeSettings 未傳 defaults 時行為不變', () => {
    expect(loadSettings(memoryStorage(), desktopDefaults).quality).toBe('medium');
    expect(loadSettings(memoryStorage()).quality).toBe('medium');
    expect(sanitizeSettings({ quality: 'ultra' }).quality).toBe('medium');
  });
});
