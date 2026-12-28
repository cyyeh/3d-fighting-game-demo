/**
 * 可注入之瀏覽器 WebRTC 與計時器結構介面（src/net/SPEC.md §9.1）。
 * 讓傳輸層與上層會話邏輯可在 Node（Vitest）無瀏覽器環境下完整測試。
 */

import { NetError } from './errors';

export interface RtcSessionDescriptionLike {
  readonly type: 'offer' | 'answer';
  readonly sdp: string;
}

export interface RtcDataChannelInitLike {
  readonly ordered?: boolean;
}

export interface RtcMessageEventLike {
  readonly data: unknown;
}

export interface RtcIceCandidateEventLike {
  readonly candidate: unknown;
}

export interface RtcDataChannelEventLike {
  readonly channel: RtcDataChannelLike;
}

export type RtcDataChannelReadyState = 'connecting' | 'open' | 'closing' | 'closed';
export type RtcIceGatheringState = 'new' | 'gathering' | 'complete';
export type RtcIceConnectionState =
  | 'new'
  | 'checking'
  | 'connected'
  | 'completed'
  | 'failed'
  | 'disconnected'
  | 'closed';
export type RtcPeerConnectionState =
  | 'new'
  | 'connecting'
  | 'connected'
  | 'disconnected'
  | 'failed'
  | 'closed';

export interface RtcDataChannelLike {
  readonly readyState: RtcDataChannelReadyState;
  send(data: string): void;
  close(): void;
  addEventListener(type: 'open' | 'close' | 'error', listener: (ev: unknown) => void): void;
  addEventListener(type: 'message', listener: (ev: RtcMessageEventLike) => void): void;
  removeEventListener(type: 'open' | 'close' | 'error', listener: (ev: unknown) => void): void;
  removeEventListener(type: 'message', listener: (ev: RtcMessageEventLike) => void): void;
}

export interface RtcPeerConnectionLike {
  readonly localDescription: RtcSessionDescriptionLike | null;
  readonly iceGatheringState: RtcIceGatheringState;
  readonly iceConnectionState: RtcIceConnectionState;
  readonly connectionState?: RtcPeerConnectionState;
  createDataChannel(label: string, init?: RtcDataChannelInitLike): RtcDataChannelLike;
  createOffer(): Promise<RtcSessionDescriptionLike>;
  createAnswer(): Promise<RtcSessionDescriptionLike>;
  setLocalDescription(description: RtcSessionDescriptionLike): Promise<void>;
  setRemoteDescription(description: RtcSessionDescriptionLike): Promise<void>;
  addEventListener(
    type: 'icegatheringstatechange' | 'iceconnectionstatechange' | 'connectionstatechange',
    listener: (ev: unknown) => void,
  ): void;
  addEventListener(type: 'icecandidate', listener: (ev: RtcIceCandidateEventLike) => void): void;
  addEventListener(type: 'datachannel', listener: (ev: RtcDataChannelEventLike) => void): void;
  removeEventListener(
    type: 'icegatheringstatechange' | 'iceconnectionstatechange' | 'connectionstatechange',
    listener: (ev: unknown) => void,
  ): void;
  removeEventListener(type: 'icecandidate', listener: (ev: RtcIceCandidateEventLike) => void): void;
  removeEventListener(type: 'datachannel', listener: (ev: RtcDataChannelEventLike) => void): void;
  close(): void;
}

export interface RtcPeerFactory {
  create(config: { iceServers: [] }): RtcPeerConnectionLike;
}

export interface NetTimers {
  now(): number;
  setTimeout(callback: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

type RtcPeerConnectionCtor = new (config: { iceServers: [] }) => RtcPeerConnectionLike;

/** 建立使用瀏覽器原生 RTCPeerConnection 的預設工廠；不支援時拋出 webrtc_unsupported。 */
export function createBrowserRtcPeerFactory(): RtcPeerFactory {
  const ctor = (globalThis as { RTCPeerConnection?: unknown }).RTCPeerConnection;
  if (typeof ctor !== 'function') {
    throw new NetError('webrtc_unsupported');
  }
  const PeerCtor = ctor as RtcPeerConnectionCtor;
  return {
    create(config: { iceServers: [] }): RtcPeerConnectionLike {
      return new PeerCtor(config);
    },
  };
}

/** 預設使用 globalThis.performance.now 與 globalThis.setTimeout/clearTimeout 的計時器實作。 */
export function createDefaultNetTimers(): NetTimers {
  return {
    now(): number {
      return globalThis.performance.now();
    },
    setTimeout(callback: () => void, ms: number): unknown {
      return globalThis.setTimeout(callback, ms);
    },
    clearTimeout(handle: unknown): void {
      globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>);
    },
  };
}
