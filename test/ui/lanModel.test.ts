import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LanErrorInfo, LanLobbyModel } from '../../src/game/contracts';
import {
  formatBattleSlotTag,
  formatLanBadge,
  formatLanPausedBy,
  formatLanVoteSummary,
  formatLanWaitText,
  formatQrScanState,
  formatRematchChoice,
  LAN_TROUBLESHOOT_TIPS,
  resolveLanFailureTitle,
  resolveLanLobbyView,
} from '../../src/ui/lanModel';
import type { QrScanState } from '../../src/ui/qr/scanner';

const ROOT = path.resolve(__dirname, '../..');

describe('ui/lanModel', () => {
  it('resolves all 9 LanLobbyStep views accurately', () => {
    const base: LanLobbyModel = {
      step: 'choose',
      role: null,
      localCode: null,
      expects: null,
      error: null,
    };

    const choose = resolveLanLobbyView(base);
    expect(choose.panel).toBe('choose');
    expect(choose.showLocalCode).toBe(false);
    expect(choose.showRemoteInput).toBe(false);
    expect(choose.showReset).toBe(false);

    const hostGather = resolveLanLobbyView({ ...base, step: 'host_gathering', role: 'host' });
    expect(hostGather.panel).toBe('progress');
    expect(hostGather.roleBadge).toBe('房主 P1');
    expect(hostGather.showReset).toBe(true);

    const recoverableErr: LanErrorInfo = {
      code: 'code_wrong_role',
      category: 'code',
      message: '連線碼貼反了',
      recoverable: true,
      phase: 'lobby',
    };
    const hostOffer = resolveLanLobbyView({
      step: 'host_offer',
      role: 'host',
      localCode: 'AR1O.testcode',
      expects: 'answer',
      error: recoverableErr,
    });
    expect(hostOffer.panel).toBe('exchange');
    expect(hostOffer.showLocalCode).toBe(true);
    expect(hostOffer.showRemoteInput).toBe(true);
    expect(hostOffer.showRegenerate).toBe(true);
    expect(hostOffer.recoverableError).toBe('連線碼貼反了');
    expect(hostOffer.inputPlaceholder).toContain('AR1A.');

    const hostConn = resolveLanLobbyView({ ...base, step: 'host_connecting', role: 'host' });
    expect(hostConn.panel).toBe('progress');
    expect(hostConn.showRegenerate).toBe(true);

    const guestScan = resolveLanLobbyView({
      step: 'guest_scan',
      role: 'guest',
      localCode: null,
      expects: 'offer',
      error: null,
    });
    expect(guestScan.panel).toBe('exchange');
    expect(guestScan.roleBadge).toBe('加入方 P2');
    expect(guestScan.showLocalCode).toBe(false);
    expect(guestScan.showRemoteInput).toBe(true);
    expect(guestScan.inputPlaceholder).toContain('AR1O.');

    const guestGather = resolveLanLobbyView({ ...base, step: 'guest_gathering', role: 'guest' });
    expect(guestGather.panel).toBe('progress');

    const guestAnswer = resolveLanLobbyView({
      step: 'guest_answer',
      role: 'guest',
      localCode: 'AR1A.answercode',
      expects: null,
      error: null,
    });
    expect(guestAnswer.panel).toBe('exchange');
    expect(guestAnswer.showLocalCode).toBe(true);
    expect(guestAnswer.showRemoteInput).toBe(false);
    expect(guestAnswer.showRegenerate).toBe(true);

    const connected = resolveLanLobbyView({ ...base, step: 'connected', role: 'host' });
    expect(connected.panel).toBe('progress');
    expect(connected.showReset).toBe(false);

    const failed = resolveLanLobbyView({
      step: 'failed',
      role: 'guest',
      localCode: null,
      expects: null,
      error: {
        code: 'desync',
        category: 'sync',
        message: '雙方的對戰狀態不同步，已安全停止對戰。',
        recoverable: false,
        phase: 'match',
      },
    });
    expect(failed.panel).toBe('failed');
    expect(failed.failureTitle).toBe('對戰不同步');
    expect(failed.failureDetail).toContain('不同步');
    expect(failed.resetLabel).toBe('返回大廳');
  });

  it('derives failure titles by phase and error code', () => {
    expect(resolveLanFailureTitle(null)).toBe('無法連線');
    expect(
      resolveLanFailureTitle({
        code: 'connect_timeout',
        category: 'network',
        message: '逾時',
        recoverable: false,
        phase: 'lobby',
      }),
    ).toBe('無法連線');
    expect(
      resolveLanFailureTitle({
        code: 'peer_left',
        category: 'network',
        message: '離開',
        recoverable: false,
        phase: 'match',
      }),
    ).toBe('連線已中斷');
    expect(
      resolveLanFailureTitle({
        code: 'desync',
        category: 'sync',
        message: '不同步',
        recoverable: false,
        phase: 'match',
      }),
    ).toBe('對戰不同步');
  });

  it('provides all 6 LAN troubleshooting tips covering Wi-Fi, AP isolation, mDNS, UDP firewall, HTTPS and 30s Answer', () => {
    expect(LAN_TROUBLESHOOT_TIPS.length).toBe(6);
    const combined = LAN_TROUBLESHOOT_TIPS.map((t) => `${t.title} ${t.detail}`).join(' ');
    expect(combined).toContain('Wi-Fi');
    expect(combined).toContain('AP 隔離');
    expect(combined).toContain('mDNS');
    expect(combined).toContain('UDP');
    expect(combined).toContain('HTTPS');
    expect(combined).toContain('30 秒');
  });

  it('formats all QR scanner states and marks fallback degradation states cleanly', () => {
    const allStates: readonly QrScanState[] = [
      'idle',
      'requesting',
      'scanning',
      'insecure',
      'unsupported',
      'denied',
      'no_camera',
      'error',
    ];
    for (const state of allStates) {
      const view = formatQrScanState(state);
      expect(view.state).toBe(state);
      expect(view.text.length).toBeGreaterThan(0);
    }
    expect(formatQrScanState('idle').degraded).toBe(false);
    expect(formatQrScanState('requesting').degraded).toBe(false);
    expect(formatQrScanState('scanning').degraded).toBe(false);
    for (const degradedState of ['insecure', 'unsupported', 'denied', 'no_camera', 'error'] as const) {
      const view = formatQrScanState(degradedState);
      expect(view.degraded).toBe(true);
      expect(view.tone).toBe('warn');
      expect(view.text).toContain('連線碼');
    }
  });

  it('formats LAN HUD badge, wait hints, pausedBy permissions, slot labels, and result votes', () => {
    expect(formatLanBadge({ rttMs: 7.6, inputDelayFrames: 3 })).toBe('區網 · 8 ms · 延遲 3 幀');
    expect(formatLanBadge({ rttMs: null, inputDelayFrames: 4 })).toBe('區網 · 測速中 · 延遲 4 幀');

    expect(formatLanWaitText('none')).toBe('');
    expect(formatLanWaitText('input')).toContain('等待對手');
    expect(formatLanWaitText('loading')).toContain('載入');

    // Pause ownership: only the pausing side can resume
    expect(formatLanPausedBy(null, 0)).toEqual({ label: '', canResume: true });
    expect(formatLanPausedBy(0, 0).canResume).toBe(true);
    expect(formatLanPausedBy(0, 1).canResume).toBe(false);
    expect(formatLanPausedBy(1, 0).canResume).toBe(false);
    expect(formatLanPausedBy(1, 1).canResume).toBe(true);
    expect(formatLanPausedBy('both', 0).canResume).toBe(true);
    expect(formatLanPausedBy('both', 1).canResume).toBe(true);

    // Slot tags
    expect(formatBattleSlotTag(0, 'pve', 'basic', 0)).toBe('P1');
    expect(formatBattleSlotTag(1, 'pve', 'advanced', 0)).toBe('CPU 進階');
    expect(formatBattleSlotTag(0, 'pvp', null, 0)).toBe('你 (P1)');
    expect(formatBattleSlotTag(1, 'pvp', null, 0)).toBe('對手 (P2)');
    expect(formatBattleSlotTag(0, 'pvp', null, 1)).toBe('對手 (P1)');
    expect(formatBattleSlotTag(1, 'pvp', null, 1)).toBe('你 (P2)');

    // Result votes
    expect(formatRematchChoice('rematch')).toBe('再戰一場');
    expect(formatRematchChoice(null)).toBe('尚未選擇');
    expect(formatLanVoteSummary([null, null], 0)).toContain('雙方'.replace('雙方', '雙端'));
    expect(formatLanVoteSummary(['rematch', null], 0)).toContain('你已確認');
    expect(formatLanVoteSummary(['rematch', null], 1)).toContain('對手已確認');
    expect(formatLanVoteSummary(['character_select', 'rematch'], 1)).toContain('重新選角');
  });

  it('guards localSlot-driven battleHud return value and LAN E2E hooks', () => {
    const hudSrc = readFileSync(path.join(ROOT, 'src/ui/screens/battleHud.ts'), 'utf8');
    const lobbySrc = readFileSync(path.join(ROOT, 'src/ui/screens/lanLobby.ts'), 'utf8');
    const menuSrc = readFileSync(path.join(ROOT, 'src/ui/screens/menuScreens.ts'), 'utf8');

    // battleHud.update MUST return snap.fighters[localSlot].meterFull (never hardcoded fighters[0])
    expect(hudSrc).toContain('return snap.fighters[localSlot].meterFull;');
    expect(hudSrc).not.toContain('return snap.fighters[0].meterFull;');

    // Required fixed E2E locators
    for (const attr of ['data-lan-badge', 'data-lan-wait', 'data-lan-paused-by']) {
      expect(hudSrc, attr).toContain(attr);
    }
    for (const attr of [
      'data-lan-qr',
      'data-lan-local-code',
      'data-lan-code-input',
      'data-lan-scan-state',
      'data-lan-error',
    ]) {
      expect(lobbySrc, attr).toContain(attr);
    }
    for (const action of ['create', 'join', 'copy', 'paste', 'scan', 'submit', 'regenerate', 'reset', 'back']) {
      expect(lobbySrc, action).toContain(`'${action}'`);
    }
    expect(menuSrc).toContain('同區網雙人對戰');
    expect(menuSrc).not.toContain('Local PvP');

    // 選角畫面：RTT 更新僅就地改 lanPill，不得在 cursor/lock 未變時重建整頁 DOM；名冊沿用 is-pvp 加寬樣式
    const selectSrc = readFileSync(path.join(ROOT, 'src/ui/screens/characterSelect.ts'), 'utf8');
    expect(selectSrc).toContain("ui-roster-cards${isLan ? ' is-pvp' : ''}");
    expect(selectSrc).toContain('syncLanPillInPlace(status)');
    expect(selectSrc).toMatch(/if\s*\(cursorChanged\s*\|\|\s*lockChanged\)\s*\{[\s\S]*?renderAll\(\);[\s\S]*?\}/);
  });
});
