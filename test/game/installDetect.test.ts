import { describe, expect, it } from 'vitest';
import {
  DESKTOP_INSTALL_PROBE,
  detectDeviceProfile,
  detectInstallEnvironment,
  readInstallProbe,
  resolveInstallGuide,
  type InstallProbe,
} from '../../src/game/device';
import type { InstallEnvironment } from '../../src/game/contracts';

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1',
  iphoneFirefox:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/125.0 Mobile/15E148 Safari/605.1.15',
  iphoneEdge:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/124.2478.71 Mobile/15E148 Safari/605.1.15',
  iphoneLine:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.6.0',
  iphoneFacebook:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [FBAN/FBIOS;FBAV/460.0.0.37.106;FBBV/600000000;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/17.4;FBSS/3;FBLC/zh_TW;FBOP/5]',
  iphoneInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0.3.12.235 (iPhone15,2; iOS 17_4; zh_TW; zh-Hant; scale=3.00; 1179x2556; 600000000)',
  iphoneWechat:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.49(0x18003127) NetType/WIFI Language/zh_TW',
  iphoneTiktok:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 musical_ly_34.5.0 JsSdk/2.0 NetType/WIFI Channel/App Store ByteLocale/zh-Hant Region/TW BytedanceWebview/d8a21c6',
  /** 無品牌標記且無 Safari/ 的 WKWebView（站內瀏覽器）；主畫面獨立啟動時 UA 也長這樣。 */
  iphoneWebview:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148',
  iphoneGoogleApp:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/312.0.623283066 Mobile/15E148 Safari/604.1',
  iphoneKakao:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.6.5',
  iphoneNaver:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 NAVER(inapp; search; 2000; 12.4.0; 15PRO)',
  iphoneSnapchat:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Snapchat/13.12.0.33 (like Safari/8617.2.4.10.8, panda)',
  androidWhale:
    'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.6261.105 Whale/3.25.1.4 Mobile Safari/537.36',
  ipadLegacy:
    'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1',
  ipadChrome:
    'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/124.0.6367.88 Mobile/15E148 Safari/604.1',
  /** iPadOS 13+ 預設桌面版 UA；Mac 桌機也送同一字串，只能靠 maxTouchPoints 區分。 */
  macintoshSafari:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  androidTabletChrome:
    'Mozilla/5.0 (Linux; Android 13; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  androidSamsung:
    'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:125.0) Gecko/125.0 Firefox/125.0',
  androidEdge:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 EdgA/124.0.2478.64',
  androidOpera:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36 OPR/82.0.4227.79',
  androidMiui:
    'Mozilla/5.0 (Linux; U; Android 13; zh-tw; 2201123G Build/TKQ1) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/112.0.5615.136 Mobile Safari/537.36 XiaoMi/MiuiBrowser/14.9.0',
  androidWebview:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A.240405.002; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36',
  androidFacebook:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/460.0.0.48.109;]',
  androidLine:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 Line/14.6.1/IAB',
  androidInstagram:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/124.0.6367.82 Mobile Safari/537.36 Instagram 330.0.0.40.92 Android (34/14; 420dpi; 1080x2400; Google; Pixel 8; shiba; shiba; zh_TW; 600000000)',
  windowsChrome:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
  windowsEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36 Edg/124.0.2478.67',
  windowsFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
  linuxHeadless:
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36',
  windowsPhone:
    'Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1; Microsoft; Lumia 950) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.116 Mobile Safari/537.36 Edge/15.15063',
  kindle:
    'Mozilla/5.0 (Linux; U; en-us; KFAPWI Build/JDQ39) AppleWebKit/535.19 (KHTML, like Gecko) Silk/3.13 Safari/535.19 Silk-Accelerated=true',
};

function probe(overrides: Partial<InstallProbe>): InstallProbe {
  return { userAgent: '', maxTouchPoints: 0, displayStandalone: false, ...overrides };
}

type Expect = Pick<InstallEnvironment, 'os' | 'formFactor' | 'browser' | 'inAppBrowser' | 'guide'>;

const CASES: readonly (readonly [string, Partial<InstallProbe>, Expect])[] = [
  ['iPhone Safari', { userAgent: UA.iphoneSafari, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'safari', inAppBrowser: null, guide: 'ios_safari' }],
  ['iPhone Chrome（CriOS）', { userAgent: UA.iphoneChrome, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'chrome', inAppBrowser: null, guide: 'ios_other_browser' }],
  ['iPhone Firefox（FxiOS）', { userAgent: UA.iphoneFirefox, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'firefox', inAppBrowser: null, guide: 'ios_other_browser' }],
  ['iPhone Edge（EdgiOS）', { userAgent: UA.iphoneEdge, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'edge', inAppBrowser: null, guide: 'ios_other_browser' }],
  ['iPhone LINE', { userAgent: UA.iphoneLine, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'line', guide: 'ios_in_app' }],
  ['iPhone Facebook', { userAgent: UA.iphoneFacebook, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'facebook', guide: 'ios_in_app' }],
  ['iPhone Instagram', { userAgent: UA.iphoneInstagram, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'instagram', guide: 'ios_in_app' }],
  ['iPhone WeChat', { userAgent: UA.iphoneWechat, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'wechat', guide: 'ios_in_app' }],
  ['iPhone TikTok', { userAgent: UA.iphoneTiktok, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'tiktok', guide: 'ios_in_app' }],
  ['iPhone 無標記 WKWebView', { userAgent: UA.iphoneWebview, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'webview', guide: 'ios_in_app' }],
  ['iPhone Google App（GSA，UA 含 Safari/）', { userAgent: UA.iphoneGoogleApp, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'webview', guide: 'ios_in_app' }],
  ['iPhone KakaoTalk', { userAgent: UA.iphoneKakao, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'webview', guide: 'ios_in_app' }],
  ['iPhone NAVER App', { userAgent: UA.iphoneNaver, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'webview', guide: 'ios_in_app' }],
  ['iPhone Snapchat', { userAgent: UA.iphoneSnapchat, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'webview', guide: 'ios_in_app' }],
  ['Android NAVER Whale（一般瀏覽器，非站內）', { userAgent: UA.androidWhale, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'chrome', inAppBrowser: null, guide: 'android_menu' }],
  ['舊版 iPad UA', { userAgent: UA.ipadLegacy, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'tablet', browser: 'safari', inAppBrowser: null, guide: 'ios_safari' }],
  ['iPad Chrome', { userAgent: UA.ipadChrome, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'tablet', browser: 'chrome', inAppBrowser: null, guide: 'ios_other_browser' }],
  ['iPadOS 桌面版 UA（Macintosh＋5 觸控點）', { userAgent: UA.macintoshSafari, maxTouchPoints: 5 }, { os: 'ios', formFactor: 'tablet', browser: 'safari', inAppBrowser: null, guide: 'ios_safari' }],
  ['Mac 桌機 Safari（0 觸控點）', { userAgent: UA.macintoshSafari }, { os: 'other', formFactor: 'desktop', browser: 'safari', inAppBrowser: null, guide: 'unsupported' }],
  ['Mac（1 觸控點：非 iPad）', { userAgent: UA.macintoshSafari, maxTouchPoints: 1 }, { os: 'other', formFactor: 'desktop', browser: 'safari', inAppBrowser: null, guide: 'unsupported' }],
  ['Android 手機 Chrome', { userAgent: UA.androidChrome, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'chrome', inAppBrowser: null, guide: 'android_menu' }],
  ['Android 平板 Chrome', { userAgent: UA.androidTabletChrome, maxTouchPoints: 10 }, { os: 'android', formFactor: 'tablet', browser: 'chrome', inAppBrowser: null, guide: 'android_menu' }],
  ['Samsung Internet', { userAgent: UA.androidSamsung, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'samsung', inAppBrowser: null, guide: 'android_menu' }],
  ['Android Firefox', { userAgent: UA.androidFirefox, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'firefox', inAppBrowser: null, guide: 'android_menu' }],
  ['Android Edge（EdgA）', { userAgent: UA.androidEdge, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'edge', inAppBrowser: null, guide: 'android_menu' }],
  ['Android Opera（OPR）', { userAgent: UA.androidOpera, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'opera', inAppBrowser: null, guide: 'android_menu' }],
  ['Android MIUI 瀏覽器', { userAgent: UA.androidMiui, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'other', inAppBrowser: null, guide: 'android_menu' }],
  ['Android WebView（; wv）', { userAgent: UA.androidWebview, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'webview', guide: 'android_in_app' }],
  ['Android Facebook', { userAgent: UA.androidFacebook, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'facebook', guide: 'android_in_app' }],
  ['Android LINE', { userAgent: UA.androidLine, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'line', guide: 'android_in_app' }],
  ['Android Instagram', { userAgent: UA.androidInstagram, maxTouchPoints: 5 }, { os: 'android', formFactor: 'phone', browser: 'in_app', inAppBrowser: 'instagram', guide: 'android_in_app' }],
  ['Windows Chrome', { userAgent: UA.windowsChrome }, { os: 'other', formFactor: 'desktop', browser: 'chrome', inAppBrowser: null, guide: 'unsupported' }],
  ['Windows Edge', { userAgent: UA.windowsEdge }, { os: 'other', formFactor: 'desktop', browser: 'edge', inAppBrowser: null, guide: 'unsupported' }],
  ['Windows Firefox', { userAgent: UA.windowsFirefox }, { os: 'other', formFactor: 'desktop', browser: 'firefox', inAppBrowser: null, guide: 'unsupported' }],
  ['Windows 觸控筆電 Chrome', { userAgent: UA.windowsChrome, maxTouchPoints: 10 }, { os: 'other', formFactor: 'desktop', browser: 'chrome', inAppBrowser: null, guide: 'unsupported' }],
  ['無頭 Chromium（HeadlessChrome）', { userAgent: UA.linuxHeadless }, { os: 'other', formFactor: 'desktop', browser: 'chrome', inAppBrowser: null, guide: 'unsupported' }],
  ['Windows Phone（UA 含 Android）', { userAgent: UA.windowsPhone, maxTouchPoints: 5 }, { os: 'other', formFactor: 'phone', browser: 'edge', inAppBrowser: null, guide: 'unsupported' }],
  ['Kindle Silk', { userAgent: UA.kindle, maxTouchPoints: 5 }, { os: 'other', formFactor: 'tablet', browser: 'safari', inAppBrowser: null, guide: 'unsupported' }],
];

describe('加入主畫面：作業系統／裝置形態／瀏覽器情境偵測', () => {
  for (const [label, overrides, expected] of CASES) {
    it(label, () => {
      const env = detectInstallEnvironment(probe(overrides));
      expect({ os: env.os, formFactor: env.formFactor, browser: env.browser, inAppBrowser: env.inAppBrowser, guide: env.guide }).toEqual(
        expected,
      );
      expect(env.standalone).toBe(false);
      expect(env.guidePlatform).toBe(expected.os === 'android' ? 'android' : 'ios');
    });
  }

  it('裝置形態與 detectDeviceProfile().mobile 一致（formFactor !== desktop ⇔ mobile）', () => {
    for (const [label, overrides] of CASES) {
      const p = probe(overrides);
      const env = detectInstallEnvironment(p);
      const profile = detectDeviceProfile({ userAgent: p.userAgent, maxTouchPoints: p.maxTouchPoints, coarsePointer: false, finePointer: true });
      expect(env.formFactor !== 'desktop', label).toBe(profile.mobile);
    }
  });

  it('detectDeviceProfile 維持只回傳 { touch, mobile } 兩個欄位（既有測試相容）', () => {
    const profile = detectDeviceProfile({ userAgent: UA.iphoneSafari, maxTouchPoints: 5, coarsePointer: true, finePointer: false });
    expect(Object.keys(profile).sort()).toEqual(['mobile', 'touch']);
  });
});

describe('standalone 獨立啟動', () => {
  it('display-mode: standalone 或 navigator.standalone === true 任一成立', () => {
    expect(detectInstallEnvironment(probe({ userAgent: UA.androidChrome, displayStandalone: true })).standalone).toBe(true);
    expect(detectInstallEnvironment(probe({ userAgent: UA.iphoneSafari, navigatorStandalone: true })).standalone).toBe(true);
    expect(detectInstallEnvironment(probe({ userAgent: UA.iphoneSafari, navigatorStandalone: false })).standalone).toBe(false);
    expect(detectInstallEnvironment(probe({ userAgent: UA.iphoneSafari })).standalone).toBe(false);
  });

  it('iOS 主畫面啟動（UA 無 Safari/、navigator.standalone）視為 Safari，不誤判為站內瀏覽器', () => {
    const env = detectInstallEnvironment(probe({ userAgent: UA.iphoneWebview, maxTouchPoints: 5, navigatorStandalone: true }));
    expect(env).toMatchObject({ os: 'ios', browser: 'safari', inAppBrowser: null, guide: 'ios_safari', standalone: true });
  });

  it('iPadOS 桌面版 UA 從主畫面啟動', () => {
    const env = detectInstallEnvironment(probe({ userAgent: UA.macintoshSafari, maxTouchPoints: 5, displayStandalone: true }));
    expect(env).toMatchObject({ os: 'ios', formFactor: 'tablet', standalone: true });
  });
});

describe('引導變體與安全預設', () => {
  it('resolveInstallGuide 對照表', () => {
    expect(resolveInstallGuide('ios', 'safari')).toBe('ios_safari');
    expect(resolveInstallGuide('ios', 'chrome')).toBe('ios_other_browser');
    expect(resolveInstallGuide('ios', 'other')).toBe('ios_other_browser');
    expect(resolveInstallGuide('ios', 'in_app')).toBe('ios_in_app');
    expect(resolveInstallGuide('android', 'chrome')).toBe('android_menu');
    expect(resolveInstallGuide('android', 'samsung')).toBe('android_menu');
    expect(resolveInstallGuide('android', 'in_app')).toBe('android_in_app');
    expect(resolveInstallGuide('other', 'chrome')).toBe('unsupported');
  });

  it('異常輸入不丟錯並視為桌機', () => {
    const odd = { userAgent: undefined, maxTouchPoints: Number.NaN, displayStandalone: undefined } as unknown as InstallProbe;
    expect(detectInstallEnvironment(odd)).toEqual({
      os: 'other',
      formFactor: 'desktop',
      browser: 'other',
      inAppBrowser: null,
      standalone: false,
      guidePlatform: 'ios',
      guide: 'unsupported',
    });
  });

  it('Node 環境 readInstallProbe 回傳桌機、非 standalone', () => {
    const read = readInstallProbe();
    expect(read.displayStandalone).toBe(false);
    expect(read.navigatorStandalone).toBeUndefined();
    expect(detectInstallEnvironment(read).standalone).toBe(false);
    expect(detectInstallEnvironment(DESKTOP_INSTALL_PROBE).formFactor).toBe('desktop');
  });
});
