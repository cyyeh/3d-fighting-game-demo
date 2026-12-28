import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  BattleRoomInfo,
  LanErrorInfo,
  LanLobbyModel,
  LanRoomStatus,
  LanSeatView,
  MatchSummary,
} from '../../src/game/contracts';
import {
  BATTLE_FORMAT_OPTIONS,
  buildResultStandings,
  formatBattleFormatLabel,
  formatBattleSlotTag,
  formatEliminationReason,
  formatLanBadge,
  formatLanPausedBy,
  formatLanVoteSummary,
  formatLanWaitText,
  formatLineupIssue,
  formatQrScanState,
  formatRematchChoice,
  formatRoomPausedBy,
  formatRoomSyncModeLabel,
  formatSeatNotice,
  formatSeatStateLabel,
  LAN_TROUBLESHOOT_TIPS,
  resolveLanFailureTitle,
  resolveLanLobbyView,
  resolveRoomSelectRoster,
  resolveSeatViewModel,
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

  it('guards localSlot-driven battleHud return value and all 2–8P LAN E2E hooks', () => {
    const hudSrc = readFileSync(path.join(ROOT, 'src/ui/screens/battleHud.ts'), 'utf8');
    const lobbySrc = readFileSync(path.join(ROOT, 'src/ui/screens/lanLobby.ts'), 'utf8');
    const menuSrc = readFileSync(path.join(ROOT, 'src/ui/screens/menuScreens.ts'), 'utf8');
    const selectSrc = readFileSync(path.join(ROOT, 'src/ui/screens/characterSelect.ts'), 'utf8');
    const touchSrc = readFileSync(path.join(ROOT, 'src/ui/screens/touchControls.ts'), 'utf8');

    // battleHud.update MUST read local slot (roomLocalSlot / localSlot), never hardcoded fighters[0]
    expect(hudSrc).toContain('return (snap.fighters[roomLocalSlot] ?? snap.fighters[localSlot]).meterFull;');
    expect(hudSrc).not.toContain('return snap.fighters[0].meterFull;');

    // Required fixed E2E locators (existing + new 2–8P)
    for (const attr of [
      'data-lan-badge',
      'data-lan-wait',
      'data-lan-paused-by',
      'data-lan-hud-layout',
      'data-lan-local-panel',
      'data-lan-target-panel',
      'data-lan-minibar',
      'data-lan-spectator-bar',
      'spectate-overview',
      'spectate-follow',
      'spectate-prev',
      'spectate-next',
      'spectate-auto',
    ]) {
      expect(hudSrc, attr).toContain(attr);
    }
    for (const attr of [
      'data-lan-qr',
      'data-lan-local-code',
      'data-lan-code-input',
      'data-lan-scan-state',
      'data-lan-error',
      'data-lan-roster',
      'data-lan-seat',
      'data-lan-seat-state',
      'data-lan-role',
      'data-lan-team',
      'data-lan-self',
      'data-lan-seat-rtt',
      'data-lan-counts',
      'data-lan-lineup-issue',
      'data-lan-format',
      'data-lan-pairing-seat',
      'data-lan-seat-notice',
    ]) {
      expect(lobbySrc, attr).toContain(attr);
    }
    for (const action of [
      'create',
      'join',
      'copy',
      'paste',
      'scan',
      'scan-close',
      'submit',
      'regenerate',
      'reset',
      'back',
      'open-seat',
      'release-seat',
      'close-pairing',
      'role-fighter',
      'role-spectator',
      'team-a',
      'team-b',
      'start-select',
    ]) {
      expect(lobbySrc, action).toContain(`'${action}'`);
    }
    expect(touchSrc).toContain('target-cycle');

    for (const attr of ['data-lan-standings', 'data-lan-standing', 'data-lan-winner-team', 'return-room']) {
      expect(menuSrc, attr).toContain(attr);
    }
    expect(menuSrc).toContain('同區網雙人對戰');
    expect(menuSrc).not.toContain('Local PvP');

    // 選角畫面：RTT 更新僅就地改 lanPill，不得在名冊結構未變時重建整頁 DOM；名冊沿用 is-pvp 加寬樣式
    expect(selectSrc).toContain("ui-roster-cards${isLan ? ' is-pvp' : ''}");
    expect(selectSrc).toContain('syncLanPillInPlace(status)');
    expect(selectSrc).toContain('data-lan-select-roster');
    expect(selectSrc).toContain('data-lan-select-seat');
    expect(selectSrc).toMatch(/if\s*\(cursorChanged\s*\|\|\s*lockChanged\s*\|\|\s*roomChanged\)\s*\{[\s\S]*?renderAll\(\);[\s\S]*?\}/);
  });

  it('resolves 8-seat room lobby view, pairing controls, lineup issues, and room failure titles', () => {
    const makeSeat = (seat: LanSeatView['seat'], overrides: Partial<LanSeatView> = {}): LanSeatView => ({
      seat,
      state: 'empty',
      self: false,
      role: null,
      team: null,
      fighterId: null,
      locked: false,
      rttMs: null,
      fighterSlot: null,
      ...overrides,
    });

    const room: LanRoomStatus = {
      selfSeat: 0,
      isHost: true,
      phase: 'lobby',
      format: 'team_2v2',
      seats: [
        makeSeat(0, { state: 'open', self: true, role: 'fighter', team: 0 }),
        makeSeat(1, { state: 'open', role: 'fighter', team: 1, rttMs: 12.4 }),
        makeSeat(2, { state: 'offering', role: null }),
        makeSeat(3, { state: 'open', role: 'spectator', rttMs: 19 }),
        makeSeat(4, { state: 'closed', role: 'fighter', team: 0 }),
        makeSeat(5),
        makeSeat(6),
        makeSeat(7),
      ],
      memberCount: 3,
      fighterCount: 2,
      spectatorCount: 1,
      lineupIssue: 'too_few_fighters',
      canStart: false,
      syncMode: 'host_snapshot',
      localRole: 'fighter',
      localFighterSlot: null,
      pairingSeat: 2,
      notice: { seat: 3, event: 'joined' },
    };

    const roomView = resolveLanLobbyView(
      { step: 'room', role: 'host', localCode: null, expects: null, error: null },
      { ...room, pairingSeat: null },
    );
    expect(roomView.panel).toBe('room');
    expect(roomView.showRoomPanel).toBe(true);
    expect(roomView.resetLabel).toBe('解散房間');
    expect(roomView.roleBadge).toBe('房主 · 席 0');

    const pairingView = resolveLanLobbyView(
      { step: 'host_offer', role: 'host', localCode: 'AR1O.seat2', expects: 'answer', error: null },
      room,
    );
    expect(pairingView.panel).toBe('exchange');
    expect(pairingView.pairingSeat).toBe(2);
    expect(pairingView.showClosePairing).toBe(true);
    expect(pairingView.showRoomPanel).toBe(true);
    expect(pairingView.localCodeLabel).toContain('席 2');
    expect(pairingView.resetLabel).toBe('解散房間');

    // Seat action permissions
    const seat0 = resolveSeatViewModel(room.seats[0]!, room);
    expect(seat0.canToggleRole).toBe(true);
    expect(seat0.canAssignTeam).toBe(true);
    expect(seat0.canOpenSeat).toBe(false);
    expect(seat0.canReleaseSeat).toBe(false);

    const seat1 = resolveSeatViewModel(room.seats[1]!, room);
    expect(seat1.canToggleRole).toBe(false);
    expect(seat1.canAssignTeam).toBe(true); // host can assign guest's team
    expect(seat1.canReleaseSeat).toBe(true);
    expect(seat1.rttText).toBe('12 ms');

    const seat2 = resolveSeatViewModel(room.seats[2]!, room);
    expect(seat2.canOpenSeat).toBe(true);
    expect(seat2.openSeatLabel).toBe('檢視配對碼');
    expect(seat2.canReleaseSeat).toBe(true);
    expect(seat2.releaseSeatLabel).toBe('取消');

    const seat5 = resolveSeatViewModel(room.seats[5]!, room);
    expect(seat5.canOpenSeat).toBe(true);
    expect(seat5.openSeatLabel).toBe('產生配對碼');
    expect(seat5.canReleaseSeat).toBe(false);

    // Guest perspective cannot open/release seats or edit other seats' teams
    const guestRoom: LanRoomStatus = {
      ...room,
      selfSeat: 1,
      isHost: false,
      pairingSeat: null,
      seats: room.seats.map((s) => ({ ...s, self: s.seat === 1 })),
    };
    expect(resolveSeatViewModel(guestRoom.seats[5]!, guestRoom).canOpenSeat).toBe(false);
    expect(resolveSeatViewModel(guestRoom.seats[0]!, guestRoom).canAssignTeam).toBe(false);
    expect(resolveSeatViewModel(guestRoom.seats[1]!, guestRoom).canAssignTeam).toBe(true);
    expect(resolveSeatViewModel(guestRoom.seats[1]!, guestRoom).canToggleRole).toBe(true);

    // Failure titles for room events
    expect(
      resolveLanFailureTitle({
        code: 'room_host_left',
        category: 'network',
        message: '房主離開',
        recoverable: false,
        phase: 'match',
      }),
    ).toBe('房主已離開房間');
    expect(
      resolveLanFailureTitle({
        code: 'room_kicked',
        category: 'network',
        message: '已移出',
        recoverable: false,
        phase: 'lobby',
      }),
    ).toBe('已被房主移出房間');

    // Format, lineup issues, notices, badges & room pause
    expect(BATTLE_FORMAT_OPTIONS).toHaveLength(4);
    expect(formatBattleFormatLabel('team_3v3')).toContain('3v3');
    expect(formatRoomSyncModeLabel('lockstep')).toContain('鎖步');
    expect(formatRoomSyncModeLabel('host_snapshot')).toContain('快照');
    expect(formatSeatStateLabel('closed')).toBe('已斷線');
    expect(formatLineupIssue(null, 'ffa')).toBe('');
    expect(formatLineupIssue('too_few_fighters', 'ffa')).toContain('2');
    expect(formatLineupIssue('too_many_fighters', 'team_2v2')).toContain('4');
    expect(formatLineupIssue('teams_required', 'team_2v2')).toContain('A 隊');
    expect(formatLineupIssue('team_size_mismatch', 'team_3v3')).toContain('3');
    expect(formatSeatNotice({ seat: 3, event: 'joined' })).toContain('席 3');
    expect(formatSeatNotice({ seat: 0, event: 'left' })).toContain('房主');
    expect(formatSeatNotice(null)).toBe('');

    expect(formatLanBadge({ rttMs: 14, inputDelayFrames: 3, room })).toContain('房主權威');
    expect(formatLanBadge({ rttMs: 14, inputDelayFrames: 3, room: guestRoom })).toContain('快照同步');

    expect(formatRoomPausedBy(0, 0, room).canResume).toBe(true);
    expect(formatRoomPausedBy(0, 1, guestRoom).canResume).toBe(false);
    expect(formatRoomPausedBy(null, 1, guestRoom).canResume).toBe(true);
  });

  it('derives 2-rig character select preview pair and 2–8P result standings accurately', () => {
    const seats: LanSeatView[] = ([0, 1, 2, 3, 4, 5, 6, 7] as const).map((seat) => ({
      seat,
      state: seat < 5 ? 'open' : 'empty',
      self: seat === 0,
      role: seat < 4 ? 'fighter' : seat === 4 ? 'spectator' : null,
      team: null,
      fighterId: seat === 0 ? 'chef' : seat === 1 ? 'boxer' : seat === 2 ? 'police' : seat === 3 ? 'barista' : null,
      locked: seat === 0 || seat === 1,
      rttMs: seat === 0 ? null : 10,
      fighterSlot: null,
    }));
    const room: LanRoomStatus = {
      selfSeat: 0,
      isHost: true,
      phase: 'character_select',
      format: 'ffa',
      seats,
      memberCount: 5,
      fighterCount: 4,
      spectatorCount: 1,
      lineupIssue: null,
      canStart: true,
      syncMode: 'host_snapshot',
      localRole: 'fighter',
      localFighterSlot: null,
      pairingSeat: null,
      notice: null,
    };

    const fighterView = resolveRoomSelectRoster(room, 2);
    expect(fighterView.occupiedSeats).toHaveLength(5);
    expect(fighterView.fighterSeats).toHaveLength(4);
    expect(fighterView.spectatorSeats).toHaveLength(1);
    expect(fighterView.previewSeats).toHaveLength(2);
    expect(fighterView.previewSeats[0]?.seat).toBe(0);
    expect(fighterView.previewSeats[1]?.seat).toBe(2);
    expect(fighterView.lockedFighterCount).toBe(2);
    expect(fighterView.allFightersLocked).toBe(false);

    // Spectator view previews focused fighter + another fighter (still strictly 2 rigs)
    const specRoom: LanRoomStatus = {
      ...room,
      selfSeat: 4,
      isHost: false,
      localRole: 'spectator',
      seats: seats.map((s) => ({ ...s, self: s.seat === 4 })),
    };
    const specView = resolveRoomSelectRoster(specRoom, 3);
    expect(specView.previewSeats[0]?.seat).toBe(3);
    expect(specView.previewSeats[1]?.seat).toBe(0);

    // Standings for 4P FFA with disconnect elimination
    const summary: MatchSummary = {
      mode: 'pvp',
      aiDifficulty: null,
      stageId: 'kitchen',
      winner: 2,
      format: 'ffa',
      winnerTeam: null,
      players: [
        { fighterId: 'chef', controller: 'human', roundWins: 0, maxCombo: 3, damageDealt: 320, seat: 0, teamId: null, placement: 2, eliminated: 'ko' },
        { fighterId: 'boxer', controller: 'human', roundWins: 0, maxCombo: 1, damageDealt: 110, seat: 1, teamId: null, placement: 4, eliminated: 'disconnect' },
        { fighterId: 'police', controller: 'human', roundWins: 1, maxCombo: 6, damageDealt: 890, seat: 2, teamId: null, placement: 1, eliminated: null },
        { fighterId: 'barista', controller: 'human', roundWins: 0, maxCombo: 4, damageDealt: 450, seat: 3, teamId: null, placement: 3, eliminated: 'ko' },
      ],
      results: [{ round: 1, winner: 2, reason: 'ko', remainingHp: [0, 0, 560, 0], placements: [2, 4, 1, 3] }],
    };
    const battleRoom: BattleRoomInfo = {
      localSlot: 0,
      format: 'ffa',
      teams: null,
      slotSeats: [0, 1, 2, 3],
      syncMode: 'host_snapshot',
      isHost: true,
    };

    const standings = buildResultStandings(summary, battleRoom, 0);
    expect(standings.map((r) => [r.placement, r.slot, r.reasonAttr])).toEqual([
      [1, 2, ''],
      [2, 0, 'ko'],
      [3, 3, 'ko'],
      [4, 1, 'disconnect'],
    ]);
    expect(standings[0]?.isWinner).toBe(true);
    expect(standings[1]?.isLocal).toBe(true);
    expect(formatEliminationReason('disconnect')).toBe('斷線淘汰');
    expect(formatEliminationReason('ko')).toBe('K.O. 淘汰');
    expect(formatEliminationReason(null)).toBe('存活完賽');
  });
});
