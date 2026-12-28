/**
 * 區網 P2P 與 2–8 人星狀 WebRTC 網路層唯一公開入口（src/net/SPEC.md §10、docs/lan-8p-spec.md §4）。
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

// 2P 協議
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
  PeerRole,
} from './protocol';

// 2–8 人房間協議
export {
  ROOM_PROTOCOL_VERSION,
  ROOM_MAX_MESSAGE_CHARS,
  ROOM_PHASES,
  ROOM_SEAT_EVENT_KINDS,
  ROOM_HOST_ONLY_MESSAGE_TYPES,
  ROOM_GUEST_ONLY_MESSAGE_TYPES,
  ROOM_LOCKSTEP_MESSAGE_TYPES,
  validateRoomMessage,
  validateOutgoingRoomMessage,
  encodeRoomMessage,
  decodeRoomMessage,
} from './roomProtocol';
export type {
  RoomPhase,
  RoomSeatEventKind,
  RoomTargetAction,
  RoomRosterSeat,
  RoomRosterSeats,
  RoomHelloMessage,
  RoomRosterMessage,
  RoomSetRoleMessage,
  RoomSetTeamMessage,
  RoomSelectMessage,
  RoomStageMessage,
  RoomMatchRulesPayload,
  RoomMatchStartMessage,
  RoomReadyMessage,
  RoomGoMessage,
  RoomInputMessage,
  RoomSnapshotMessage,
  RoomPauseMessage,
  RoomSeatEventMessage,
  RoomReturnToMessage,
  RoomInternalMessage,
  RoomLockstepMessage,
  RoomHostMessage,
  RoomGuestMessage,
  RoomAppMessage,
  RoomMessage,
  RoomMessageType,
  RoomMessageOf,
  RoomProtocolContext,
} from './roomProtocol';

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

// 2P 同步與狀態雜湊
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

// 2–8 人房主權威輸入、快照與插值
export {
  DEFAULT_INPUT_STALE_MS,
  encodeTargetAction,
  decodeTargetAction,
  buildRoomInputMessage,
  createRoomInputMerger,
} from './roomInput';
export type {
  RoomInputMergerOptions,
  LocalHostSlotInput,
  RoomInputMerger,
} from './roomInput';

export {
  SNAPSHOT_VERSION,
  DEFAULT_SNAPSHOT_MAX_DATA_CHARS,
  encodeRoomSnapshot,
  decodeRoomSnapshot,
} from './snapshot';
export type {
  EncodeRoomSnapshotOptions,
  EncodedRoomSnapshot,
  DecodedRoomSnapshot,
} from './snapshot';

export {
  MAX_SNAPSHOT_BUFFER_SIZE,
  MAX_EXTRAPOLATION_TICKS,
  MIN_DELAY_TICKS,
  MAX_DELAY_TICKS,
  lerpAngleShortest,
  createSnapshotBuffer,
} from './interpolation';
export type {
  SnapshotBufferOptions,
  SampledSnapshot,
  SnapshotBuffer,
} from './interpolation';

// 傳輸（2P 與 2–8 人星狀房間）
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
export { createLanRoomHost, joinLanRoom } from './roomPeer';
export type {
  LanRoomOptions,
  RoomSeatState,
  RoomSeatReleaseReason,
  LanRoomHostEventMap,
  LanRoomHost,
  LanRoomGuestEventMap,
  LanRoomGuest,
} from './roomPeer';
