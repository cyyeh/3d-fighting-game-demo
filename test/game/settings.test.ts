import { describe, expect, it } from 'vitest';
import { DEFAULT_GAME_SETTINGS } from '../../src/game/contracts';
import { SETTINGS_STORAGE_KEY, loadSettings, sanitizeSettings, saveSettings } from '../../src/game/settings';

describe('設定', () => {
  it('非法值退回預設、音量夾在 0–1', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_GAME_SETTINGS);
    expect(sanitizeSettings({ masterVolume: 3, muted: 'yes', quality: 'ultra', gamepadOrder: 'x' })).toEqual({
      ...DEFAULT_GAME_SETTINGS,
      masterVolume: 1,
    });
    expect(sanitizeSettings({ masterVolume: 0.25, muted: true, quality: 'low', gamepadOrder: 'p2_first' })).toEqual({
      masterVolume: 0.25,
      muted: true,
      quality: 'low',
      gamepadOrder: 'p2_first',
    });
  });

  it('讀寫往返；儲存區壞掉或 JSON 毀損時不丟錯', () => {
    const map = new Map<string, string>();
    const storage = { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v) };
    saveSettings(storage, { ...DEFAULT_GAME_SETTINGS, muted: true });
    expect(loadSettings(storage).muted).toBe(true);
    map.set(SETTINGS_STORAGE_KEY, '{broken');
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
