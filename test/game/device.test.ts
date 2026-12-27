import { describe, expect, it } from 'vitest';
import {
  DESKTOP_PROBE,
  detectDeviceProfile,
  isTouchLive,
  readDeviceProbe,
  resolveTouchActive,
  shouldAutoPause,
  type DeviceProbe,
} from '../../src/game/device';
import type { ScreenId } from '../../src/game/contracts';

const UA = {
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  androidPhone:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  androidTablet:
    'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  ipadLegacy:
    'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1',
  /** iPadOS 13+ 預設送桌面版 UA。 */
  macintosh:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
};

function probe(overrides: Partial<DeviceProbe>): DeviceProbe {
  return { userAgent: '', maxTouchPoints: 0, coarsePointer: false, finePointer: false, ...overrides };
}

describe('裝置判定', () => {
  it('iPhone 與 Android 手機：觸控＋行動', () => {
    expect(detectDeviceProfile(probe({ userAgent: UA.iphone, maxTouchPoints: 5, coarsePointer: true }))).toEqual({
      touch: true,
      mobile: true,
    });
    expect(detectDeviceProfile(probe({ userAgent: UA.androidPhone, maxTouchPoints: 5, coarsePointer: true }))).toEqual({
      touch: true,
      mobile: true,
    });
  });

  it('平板：Android 平板、舊版 iPad UA 與 iPadOS 桌面版 UA（Macintosh＋多點觸控）都算行動', () => {
    expect(detectDeviceProfile(probe({ userAgent: UA.androidTablet, maxTouchPoints: 10, coarsePointer: true }))).toEqual({
      touch: true,
      mobile: true,
    });
    expect(detectDeviceProfile(probe({ userAgent: UA.ipadLegacy, maxTouchPoints: 5, coarsePointer: true }))).toEqual({
      touch: true,
      mobile: true,
    });
    expect(detectDeviceProfile(probe({ userAgent: UA.macintosh, maxTouchPoints: 5, coarsePointer: true }))).toEqual({
      touch: true,
      mobile: true,
    });
    // 接了鍵盤觸控板的 iPad：主要指標回報 fine，仍是行動觸控裝置。
    expect(detectDeviceProfile(probe({ userAgent: UA.macintosh, maxTouchPoints: 5, finePointer: true }))).toEqual({
      touch: true,
      mobile: true,
    });
  });

  it('桌機（Mac／Windows／Linux，滑鼠）：非觸控、非行動', () => {
    for (const userAgent of [UA.macintosh, UA.windows, UA.linux]) {
      expect(detectDeviceProfile(probe({ userAgent, finePointer: true }))).toEqual({ touch: false, mobile: false });
    }
    expect(detectDeviceProfile(DESKTOP_PROBE)).toEqual({ touch: false, mobile: false });
  });

  it('觸控筆電（有觸控點、主要指標是觸控板）：不自動開觸控介面，也不降畫質', () => {
    expect(detectDeviceProfile(probe({ userAgent: UA.windows, maxTouchPoints: 10, finePointer: true }))).toEqual({
      touch: false,
      mobile: false,
    });
  });

  it('不支援 pointer 媒體查詢的觸控裝置：有觸控點且沒有精細指標即視為觸控', () => {
    expect(detectDeviceProfile(probe({ userAgent: UA.windows, maxTouchPoints: 2 }))).toEqual({ touch: true, mobile: false });
    // 行動 UA 但回報沒有觸控點（桌機瀏覽器切換 UA）：行動預設畫質，但不開觸控介面。
    expect(detectDeviceProfile(probe({ userAgent: UA.androidPhone, finePointer: true }))).toEqual({
      touch: false,
      mobile: true,
    });
  });

  it('異常輸入不丟錯', () => {
    const odd = { userAgent: undefined, maxTouchPoints: Number.NaN, coarsePointer: undefined, finePointer: undefined };
    expect(detectDeviceProfile(odd as unknown as DeviceProbe)).toEqual({ touch: false, mobile: false });
  });

  it('Node 環境 readDeviceProbe 回傳安全的桌機預設', () => {
    const read = readDeviceProbe();
    expect(typeof read.userAgent).toBe('string');
    expect(read.coarsePointer).toBe(false);
    expect(detectDeviceProfile(read).touch).toBe(false);
  });
});

describe('觸控介面啟用規則', () => {
  const touchDevice = { touch: true, mobile: true };
  const desktop = { touch: false, mobile: false };

  it('auto 依裝置；on / off 強制', () => {
    expect(resolveTouchActive('auto', touchDevice)).toBe(true);
    expect(resolveTouchActive('auto', desktop)).toBe(false);
    expect(resolveTouchActive('on', desktop)).toBe(true);
    expect(resolveTouchActive('on', touchDevice)).toBe(true);
    expect(resolveTouchActive('off', touchDevice)).toBe(false);
    expect(resolveTouchActive('off', desktop)).toBe(false);
  });

  it('只在對戰中、未暫停、非直向引導且 WebGL 正常時接受觸控輸入', () => {
    const live = { active: true, screen: 'battle' as ScreenId, paused: false, portrait: false, contextLost: false };
    expect(isTouchLive(live)).toBe(true);
    expect(isTouchLive({ ...live, active: false })).toBe(false);
    expect(isTouchLive({ ...live, paused: true })).toBe(false);
    expect(isTouchLive({ ...live, portrait: true })).toBe(false);
    expect(isTouchLive({ ...live, contextLost: true })).toBe(false);
    const others: ScreenId[] = ['title', 'mode_select', 'character_select', 'stage_select', 'loading', 'result'];
    for (const screen of others) expect(isTouchLive({ ...live, screen })).toBe(false);
  });

  it('對戰中遇到直向引導或 context 遺失要強制暫停；已暫停、不可暫停或非對戰時不動作', () => {
    const base = { screen: 'battle' as ScreenId, paused: false, portrait: false, contextLost: false, canPause: true };
    expect(shouldAutoPause(base)).toBe(false);
    expect(shouldAutoPause({ ...base, portrait: true })).toBe(true);
    expect(shouldAutoPause({ ...base, contextLost: true })).toBe(true);
    expect(shouldAutoPause({ ...base, portrait: true, paused: true })).toBe(false);
    expect(shouldAutoPause({ ...base, portrait: true, canPause: false })).toBe(false);
    expect(shouldAutoPause({ ...base, contextLost: true, screen: 'character_select' })).toBe(false);
  });
});
