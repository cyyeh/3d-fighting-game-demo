/**
 * 區網 P2P WebRTC 網路層唯一公開入口（src/net/SPEC.md §10）。
 * 下游模組（如 src/game/）一律從本檔匯入；src/ui/ 僅限 import type。
 */

// 錯誤
export { NetError, isNetError, NET_ERROR_CODES, NET_ERROR_CATEGORY } from './errors';
export type { NetErrorCode, NetErrorCategory, NetResult } from './errors';

// 量化
export {
  quantizeMoveAxes,
  dequantizeMoveAxes,
  quantizeViewYaw,
  dequantizeViewYaw,
  VIEW_YAW_STEPS,
  encodeButtons,
  decodeButtons,
  INPUT_SOURCE_CODES,
  quantizePlayerInput,
  dequantizePlayerInput,
} from './quantize';
export type { QuantizedPlayerInput } from './quantize';

// 協議
export {
  NET_PROTOCOL_VERSION,
  MAX_MESSAGE_CHARS,
  HOST_ONLY_MESSAGE_TYPES,
  encodeMessage,
  decodeMessage,
} from './protocol';
export type {
  NetMessage,
  AppMessage,
  NetMessageOf,
  NetMessageType,
  InputFrameMessage,
  StateHashMessage,
  MatchStartMessage,
  PauseReason,
  RematchChoice,
  ReturnScreen,
  LeaveReason,
} from './protocol';

// 連線碼
export {
  extractSdpEssentials,
  encodeConnectionCode,
  decodeConnectionCode,
  extractConnectionCode,
  buildSdp,
  readSdpMid,
  CONNECTION_CODE_PREFIX,
} from './sdpCodec';
export type { SdpEssentials, HostCandidate, SdpKind } from './sdpCodec';

// 同步
export {
  hashMatchState,
  HASH_FLOAT_SCALE,
  HASHED_MATCH_STATE_KEYS,
  HASHED_FIGHTER_STATE_KEYS,
} from './stateHash';
export {
  createLockstepSession,
  DEFAULT_INPUT_DELAY_FRAMES,
  DEFAULT_HASH_INTERVAL_FRAMES,
} from './lockstep';
export type { LockstepSession, LockstepStep, LockstepDesync } from './lockstep';

// 傳輸
export { createBrowserRtcPeerFactory } from './rtc';
export type {
  RtcPeerFactory,
  RtcPeerConnectionLike,
  RtcDataChannelLike,
  NetTimers,
} from './rtc';
export { createLanHost, joinLanHost, DEFAULT_LAN_PEER_OPTIONS } from './peer';
export type {
  LanPeer,
  LanHostPeer,
  LanGuestPeer,
  LanPeerOptions,
  LanCloseInfo,
  LanPeerState,
} from './peer';
