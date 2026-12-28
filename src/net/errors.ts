/**
 * 區網 P2P 網路層結構化錯誤碼與結果型別（src/net/SPEC.md §3）。
 */

export type NetErrorCategory =
  | 'code'
  | 'sdp'
  | 'environment'
  | 'network'
  | 'protocol'
  | 'sync'
  | 'local';

export const NET_ERROR_CODES = [
  // code（連線碼）
  'code_empty',
  'code_malformed',
  'code_version_unsupported',
  'code_checksum_mismatch',
  'code_wrong_role',
  'code_no_candidates',
  // sdp
  'sdp_invalid',
  'sdp_unsupported',
  // environment
  'webrtc_unsupported',
  'webrtc_failed',
  // network
  'ice_no_host_candidates',
  'connect_timeout',
  'peer_timeout',
  'peer_left',
  'channel_closed',
  'channel_error',
  'ice_disconnected',
  'ice_failed',
  'room_host_left',
  'room_kicked',
  // protocol
  'protocol_invalid_message',
  'protocol_version_mismatch',
  'build_mismatch',
  'role_conflict',
  'room_protocol_mismatch',
  // sync
  'lockstep_frame_out_of_window',
  'lockstep_input_conflict',
  'desync',
  'snapshot_invalid',
  'snapshot_too_large',
  // local
  'invalid_state',
  'disposed',
  'room_seat_busy',
  'room_seat_invalid',
] as const;

export type NetErrorCode = (typeof NET_ERROR_CODES)[number];

export const NET_ERROR_CATEGORY: Readonly<Record<NetErrorCode, NetErrorCategory>> = Object.freeze({
  code_empty: 'code',
  code_malformed: 'code',
  code_version_unsupported: 'code',
  code_checksum_mismatch: 'code',
  code_wrong_role: 'code',
  code_no_candidates: 'code',
  sdp_invalid: 'sdp',
  sdp_unsupported: 'sdp',
  webrtc_unsupported: 'environment',
  webrtc_failed: 'environment',
  ice_no_host_candidates: 'network',
  connect_timeout: 'network',
  peer_timeout: 'network',
  peer_left: 'network',
  channel_closed: 'network',
  channel_error: 'network',
  ice_disconnected: 'network',
  ice_failed: 'network',
  room_host_left: 'network',
  room_kicked: 'network',
  protocol_invalid_message: 'protocol',
  protocol_version_mismatch: 'protocol',
  build_mismatch: 'protocol',
  role_conflict: 'protocol',
  room_protocol_mismatch: 'protocol',
  lockstep_frame_out_of_window: 'sync',
  lockstep_input_conflict: 'sync',
  desync: 'sync',
  snapshot_invalid: 'sync',
  snapshot_too_large: 'sync',
  invalid_state: 'local',
  disposed: 'local',
  room_seat_busy: 'local',
  room_seat_invalid: 'local',
});

const DEFAULT_ERROR_MESSAGES: Readonly<Record<NetErrorCode, string>> = {
  code_empty: '連線碼為空',
  code_malformed: '連線碼格式無效',
  code_version_unsupported: '不支援的連線碼版本',
  code_checksum_mismatch: '連線碼校驗失敗（可能抄錯或截斷）',
  code_wrong_role: '連線碼角色錯誤（Offer 與 Answer 誤貼）',
  code_no_candidates: '連線碼未包含任何區網候選位址',
  sdp_invalid: 'SDP 缺少必要欄位或格式無效',
  sdp_unsupported: 'SDP 包含不支援的參數格式',
  webrtc_unsupported: '目前環境不支援 WebRTC',
  webrtc_failed: 'WebRTC 執行失敗',
  ice_no_host_candidates: '未收集到任何區網 UDP host 候選位址',
  connect_timeout: '連線逾時',
  peer_timeout: '對手連線心跳逾時',
  peer_left: '對手已離開房間',
  channel_closed: '資料通道已關閉',
  channel_error: '資料通道發生錯誤',
  ice_disconnected: 'ICE 連線中斷且未於寬限期內恢復',
  ice_failed: 'ICE 連線失敗',
  room_host_left: '房主已離開房間',
  room_kicked: '已被房主移出房間',
  protocol_invalid_message: '協定訊息格式無效或無權發送',
  protocol_version_mismatch: '雙方網路協定版本不一致',
  build_mismatch: '雙方遊戲版本不一致',
  role_conflict: '雙方連線角色衝突',
  room_protocol_mismatch: '2P 與多人房間協定不相容',
  lockstep_frame_out_of_window: '同步幀號超出視窗或待比對雜湊溢位',
  lockstep_input_conflict: '同幀重複輸入與既有內容衝突',
  desync: '雙端戰鬥狀態雜湊不一致',
  snapshot_invalid: '狀態快照格式無效或已損毀',
  snapshot_too_large: '狀態快照超過單一訊息大小上限',
  invalid_state: '目前狀態或參數不允許此操作',
  disposed: '連線已釋放',
  room_seat_busy: '該房間席位已被佔用或連線中',
  room_seat_invalid: '無效的房間席位索引（須為 1–7）',
};

export class NetError extends Error {
  readonly code: NetErrorCode;
  readonly detail?: string;

  constructor(code: NetErrorCode, message?: string, detail?: string) {
    super(message ?? DEFAULT_ERROR_MESSAGES[code]);
    this.name = 'NetError';
    this.code = code;
    if (detail !== undefined) {
      this.detail = detail;
    }
  }
}

export type NetResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: NetError };

export function isNetError(e: unknown): e is NetError {
  return e instanceof NetError;
}

export function ok<T>(value: T): NetResult<T> {
  return { ok: true, value };
}

export function err(code: NetErrorCode, message?: string, detail?: string): NetResult<never> {
  return { ok: false, error: new NetError(code, message, detail) };
}
