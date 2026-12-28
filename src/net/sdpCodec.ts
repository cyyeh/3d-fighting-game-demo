/**
 * 非 trickle WebRTC DataChannel SDP 精簡擷取、連線碼編解碼與跨瀏覽器 SDP 重建（src/net/SPEC.md §6）。
 * 純字串與位元組運算，零 WebRTC／DOM 依賴。
 */

import { crc32, decodeBase64UrlDetailed, encodeBase64Url } from './encoding';
import { NetError, err, ok } from './errors';
import type { NetResult } from './errors';

export type SdpKind = 'offer' | 'answer';
export type SdpSetup = 'actpass' | 'active' | 'passive';

export const CONNECTION_CODE_PREFIX: Readonly<Record<SdpKind, string>> = Object.freeze({
  offer: 'AR1O.',
  answer: 'AR1A.',
});

export type HostCandidate =
  | { readonly kind: 'ipv4'; readonly address: string; readonly port: number }
  | { readonly kind: 'ipv6'; readonly address: string; readonly port: number }
  | { readonly kind: 'mdns'; readonly address: string; readonly port: number };

export interface SdpEssentials {
  readonly kind: SdpKind;
  readonly ufrag: string;
  readonly pwd: string;
  readonly fingerprint: Uint8Array;
  readonly setup: SdpSetup;
  readonly sctpPort: number;
  readonly maxMessageSize: number | null;
  readonly candidates: readonly HostCandidate[];
}

const MAX_CODE_CHARS = 1024;
const MAX_CANDIDATES = 4;
const DEFAULT_SCTP_PORT = 5000;
const ICE_CHAR_RE = /^[A-Za-z0-9+/]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MDNS_STEM_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const DEC_INT_RE = /^(0|[1-9]\d*)$/;

const CAND_TYPE_IPV4 = 4;
const CAND_TYPE_IPV6 = 6;
const CAND_TYPE_MDNS_UUID = 0x55; // 'U'
const CAND_TYPE_MDNS_NAME = 0x4e; // 'N'

const CANDIDATE_KIND_ORDER: Readonly<Record<HostCandidate['kind'], number>> = {
  mdns: 0,
  ipv4: 1,
  ipv6: 2,
};

// ---------------------------------------------------------------------------
// IPv4 / IPv6 / mDNS / Fingerprint 位元組輔助函式
// ---------------------------------------------------------------------------

function parseIpv4Bytes(address: string): Uint8Array | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const out = new Uint8Array(4);
  for (let i = 0; i < 4; i++) {
    const p = parts[i]!;
    if (!DEC_INT_RE.test(p)) return null;
    const n = Number(p);
    if (n < 0 || n > 255) return null;
    out[i] = n;
  }
  return out;
}

function isDisallowedIpv4(bytes: Uint8Array): boolean {
  // 拒絕 loopback (127.0.0.0/8) 與未指定網路 (0.0.0.0/8)
  const first = bytes[0]!;
  return first === 127 || first === 0;
}

function formatIpv4Bytes(bytes: Uint8Array): string {
  return `${bytes[0]!}.${bytes[1]!}.${bytes[2]!}.${bytes[3]!}`;
}

function parseIpv6Bytes(address: string): Uint8Array | null {
  if (address.length === 0 || address.includes('%') || /\s/.test(address)) {
    return null;
  }
  const lower = address.toLowerCase();
  const doubleColonParts = lower.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseGroups = (part: string, allowIpv4Tail: boolean): number[] | null => {
    if (part.length === 0) return [];
    const tokens = part.split(':');
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i]!;
      if (allowIpv4Tail && i === tokens.length - 1 && tok.includes('.')) {
        const v4 = parseIpv4Bytes(tok);
        if (!v4) return null;
        groups.push(((v4[0]! << 8) | v4[1]!) >>> 0, ((v4[2]! << 8) | v4[3]!) >>> 0);
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(tok)) return null;
        groups.push(parseInt(tok, 16));
      }
    }
    return groups;
  };

  let groups: number[];
  if (doubleColonParts.length === 2) {
    const left = parseGroups(doubleColonParts[0]!, false);
    const right = parseGroups(doubleColonParts[1]!, true);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...new Array<number>(missing).fill(0), ...right];
  } else {
    const full = parseGroups(doubleColonParts[0]!, true);
    if (!full || full.length !== 8) return null;
    groups = full;
  }

  const out = new Uint8Array(16);
  for (let i = 0; i < 8; i++) {
    const g = groups[i]!;
    out[i * 2] = (g >>> 8) & 0xff;
    out[i * 2 + 1] = g & 0xff;
  }
  return out;
}

function isDisallowedIpv6(bytes: Uint8Array): boolean {
  // fe80::/10 連結本地位址
  if (bytes[0] === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true;
  // ::（全零）與 ::1（loopback）
  let leadingZero = true;
  for (let i = 0; i < 15; i++) {
    if (bytes[i] !== 0) {
      leadingZero = false;
      break;
    }
  }
  if (leadingZero && (bytes[15] === 0 || bytes[15] === 1)) return true;
  // ::ffff:127.0.0.0/104（IPv4-mapped loopback）或 ::ffff:0.0.0.0/104
  let isV4Mapped = true;
  for (let i = 0; i < 10; i++) {
    if (bytes[i] !== 0) {
      isV4Mapped = false;
      break;
    }
  }
  if (isV4Mapped && bytes[10] === 0xff && bytes[11] === 0xff && (bytes[12] === 127 || bytes[12] === 0)) {
    return true;
  }
  return false;
}

/** RFC 5952 正規化小寫壓縮形式 IPv6 字串。 */
function formatIpv6Bytes(bytes: Uint8Array): string {
  const groups = new Array<number>(8);
  for (let i = 0; i < 8; i++) {
    groups[i] = (bytes[i * 2]! << 8) | bytes[i * 2 + 1]!;
  }

  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;
  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (curStart === -1) curStart = i;
      curLen += 1;
      if (curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestLen < 2) {
    return groups.map((g) => g.toString(16)).join(':');
  }

  const left = groups
    .slice(0, bestStart)
    .map((g) => g.toString(16))
    .join(':');
  const right = groups
    .slice(bestStart + bestLen)
    .map((g) => g.toString(16))
    .join(':');
  return `${left}::${right}`;
}

function isValidMdnsStem(stem: string): boolean {
  if (stem.length < 1 || stem.length > 63) return false;
  if (!MDNS_STEM_RE.test(stem)) return false;
  if (stem.includes('..')) return false;
  const labels = stem.split('.');
  for (const label of labels) {
    if (label.length === 0 || label.startsWith('-') || label.endsWith('-')) return false;
  }
  return true;
}

function parseUuidHex(uuid: string): Uint8Array | null {
  if (!UUID_RE.test(uuid)) return null;
  const hex = uuid.replace(/-/g, '');
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function formatUuidBytes(bytes: Uint8Array): string {
  let hex = '';
  for (let i = 0; i < 16; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function parseFingerprintHex(hexStr: string): Uint8Array | null {
  const parts = hexStr.trim().split(':');
  if (parts.length !== 32) return null;
  const out = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    const p = parts[i]!;
    if (!/^[0-9a-fA-F]{2}$/.test(p)) return null;
    out[i] = parseInt(p, 16);
  }
  return out;
}

function formatFingerprintHex(bytes: Uint8Array): string {
  const parts = new Array<string>(32);
  for (let i = 0; i < 32; i++) {
    parts[i] = bytes[i]!.toString(16).toUpperCase().padStart(2, '0');
  }
  return parts.join(':');
}

function parsePort(raw: string): number | null {
  if (!DEC_INT_RE.test(raw)) return null;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  return port;
}

function parseHostCandidateLine(value: string): HostCandidate | null {
  const tokens = value.trim().split(/\s+/);
  if (tokens.length < 8) return null;
  if (tokens[1] !== '1') return null;
  if (tokens[2]!.toLowerCase() !== 'udp') return null;
  if (tokens[6]!.toLowerCase() !== 'typ') return null;
  if (tokens[7]!.toLowerCase() !== 'host') return null;

  const port = parsePort(tokens[5]!);
  if (port === null) return null;

  const rawAddr = tokens[4]!;
  const lowerAddr = rawAddr.toLowerCase();

  if (lowerAddr.endsWith('.local')) {
    const stem = lowerAddr.slice(0, -'.local'.length);
    if (!isValidMdnsStem(stem)) return null;
    return { kind: 'mdns', address: `${stem}.local`, port };
  }

  if (rawAddr.includes(':')) {
    const v6 = parseIpv6Bytes(rawAddr);
    if (!v6 || isDisallowedIpv6(v6)) return null;
    return { kind: 'ipv6', address: formatIpv6Bytes(v6), port };
  }

  const v4 = parseIpv4Bytes(rawAddr);
  if (!v4 || isDisallowedIpv4(v4)) return null;
  return { kind: 'ipv4', address: formatIpv4Bytes(v4), port };
}

function validateSetupForKind(setup: string, kind: SdpKind): setup is SdpSetup {
  if (kind === 'offer') return setup === 'actpass';
  return setup === 'active' || setup === 'passive';
}

function validateIceCredential(value: string, minLen: number, name: string): NetResult<string> {
  if (value.length === 0) {
    return err('sdp_invalid', undefined, `empty ${name}`);
  }
  if (value.length > 255 || !ICE_CHAR_RE.test(value)) {
    return err('sdp_unsupported', undefined, `${name} contains unsupported characters or exceeds 255 chars`);
  }
  if (value.length < minLen) {
    return err('sdp_invalid', undefined, `${name} shorter than ${minLen} chars`);
  }
  return ok(value);
}

// ---------------------------------------------------------------------------
// 公開函式：readSdpMid / extractSdpEssentials / encode & decode / buildSdp
// ---------------------------------------------------------------------------

/** 讀取 SDP 中 m=application 區段的 a=mid 值；不存在時回傳 null。 */
export function readSdpMid(sdp: string): string | null {
  if (typeof sdp !== 'string' || sdp.length === 0) return null;
  const lines = sdp.split(/\r?\n/);
  let inApp = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.startsWith('m=')) {
      inApp = /^m=application\s/.test(line);
      continue;
    }
    if (inApp && line.startsWith('a=mid:')) {
      const mid = line.slice('a=mid:'.length).trim();
      return mid.length > 0 ? mid : null;
    }
  }
  return null;
}

/** 從原生 SDP 擷取 DataChannel 必要欄位與區網 UDP host 候選（純字串解析）。 */
export function extractSdpEssentials(sdp: string, kind: SdpKind): NetResult<SdpEssentials> {
  if (typeof sdp !== 'string' || sdp.trim().length === 0) {
    return err('sdp_invalid', undefined, 'empty SDP');
  }

  const lines = sdp.split(/\r?\n/);

  let sessionUfrag: string | null = null;
  let sessionPwd: string | null = null;
  const sessionFingerprints: Array<{ alg: string; value: string }> = [];
  let sessionSetup: string | null = null;

  let foundAppMedia = false;
  let inAppMedia = false;
  let inSession = true;

  let mediaUfrag: string | null = null;
  let mediaPwd: string | null = null;
  const mediaFingerprints: Array<{ alg: string; value: string }> = [];
  let mediaSetup: string | null = null;
  let mediaMid: string | null = null;
  let sctpPortRaw: string | null = null;
  let maxMessageSizeRaw: string | null = null;
  const rawCandidates: HostCandidate[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0) continue;

    if (line.startsWith('m=')) {
      inSession = false;
      if (!foundAppMedia && /^m=application\s/.test(line)) {
        const mTokens = line.split(/\s+/);
        if (mTokens.length < 4) {
          return err('sdp_invalid', undefined, 'malformed m=application line');
        }
        foundAppMedia = true;
        inAppMedia = true;
      } else {
        inAppMedia = false;
      }
      continue;
    }

    if (inSession) {
      if (line.startsWith('a=ice-ufrag:')) {
        sessionUfrag = line.slice('a=ice-ufrag:'.length).trim();
      } else if (line.startsWith('a=ice-pwd:')) {
        sessionPwd = line.slice('a=ice-pwd:'.length).trim();
      } else if (line.startsWith('a=fingerprint:')) {
        const rest = line.slice('a=fingerprint:'.length).trim();
        const sp = rest.indexOf(' ');
        if (sp <= 0) return err('sdp_invalid', undefined, 'malformed session fingerprint line');
        sessionFingerprints.push({ alg: rest.slice(0, sp).toLowerCase(), value: rest.slice(sp + 1).trim() });
      } else if (line.startsWith('a=setup:')) {
        sessionSetup = line.slice('a=setup:'.length).trim().toLowerCase();
      }
      continue;
    }

    if (!inAppMedia) continue;

    if (line.startsWith('a=ice-ufrag:')) {
      mediaUfrag = line.slice('a=ice-ufrag:'.length).trim();
    } else if (line.startsWith('a=ice-pwd:')) {
      mediaPwd = line.slice('a=ice-pwd:'.length).trim();
    } else if (line.startsWith('a=fingerprint:')) {
      const rest = line.slice('a=fingerprint:'.length).trim();
      const sp = rest.indexOf(' ');
      if (sp <= 0) return err('sdp_invalid', undefined, 'malformed media fingerprint line');
      mediaFingerprints.push({ alg: rest.slice(0, sp).toLowerCase(), value: rest.slice(sp + 1).trim() });
    } else if (line.startsWith('a=setup:')) {
      mediaSetup = line.slice('a=setup:'.length).trim().toLowerCase();
    } else if (line.startsWith('a=mid:')) {
      mediaMid = line.slice('a=mid:'.length).trim();
    } else if (line.startsWith('a=sctp-port:')) {
      sctpPortRaw = line.slice('a=sctp-port:'.length).trim();
    } else if (line.startsWith('a=max-message-size:')) {
      maxMessageSizeRaw = line.slice('a=max-message-size:'.length).trim();
    } else if (line.startsWith('a=candidate:')) {
      const cand = parseHostCandidateLine(line.slice('a=candidate:'.length));
      if (cand) rawCandidates.push(cand);
    }
  }

  if (!foundAppMedia) {
    return err('sdp_invalid', undefined, 'missing m=application section');
  }
  if (mediaMid === null || mediaMid.length === 0) {
    return err('sdp_invalid', undefined, 'missing a=mid in m=application');
  }

  const ufrag = mediaUfrag ?? sessionUfrag;
  if (ufrag === null) return err('sdp_invalid', undefined, 'missing a=ice-ufrag');
  const ufragCheck = validateIceCredential(ufrag, 4, 'ice-ufrag');
  if (!ufragCheck.ok) return ufragCheck;

  const pwd = mediaPwd ?? sessionPwd;
  if (pwd === null) return err('sdp_invalid', undefined, 'missing a=ice-pwd');
  const pwdCheck = validateIceCredential(pwd, 22, 'ice-pwd');
  if (!pwdCheck.ok) return pwdCheck;

  const fingerprints = mediaFingerprints.length > 0 ? mediaFingerprints : sessionFingerprints;
  if (fingerprints.length === 0) {
    return err('sdp_invalid', undefined, 'missing a=fingerprint');
  }
  const sha256Entry = fingerprints.find((fp) => fp.alg === 'sha-256');
  if (!sha256Entry) {
    return err('sdp_unsupported', undefined, 'no sha-256 fingerprint found');
  }
  const fingerprint = parseFingerprintHex(sha256Entry.value);
  if (!fingerprint) {
    return err('sdp_invalid', undefined, 'invalid sha-256 fingerprint hex');
  }

  const setup = mediaSetup ?? sessionSetup;
  if (setup === null || !validateSetupForKind(setup, kind)) {
    return err('sdp_invalid', undefined, `invalid or mismatched a=setup for ${kind}`);
  }

  let sctpPort = DEFAULT_SCTP_PORT;
  if (sctpPortRaw !== null) {
    const parsedPort = parsePort(sctpPortRaw);
    if (parsedPort === null) {
      return err('sdp_invalid', undefined, 'invalid a=sctp-port');
    }
    sctpPort = parsedPort;
  }

  let maxMessageSize: number | null = null;
  if (maxMessageSizeRaw !== null) {
    if (!DEC_INT_RE.test(maxMessageSizeRaw)) {
      return err('sdp_invalid', undefined, 'invalid a=max-message-size');
    }
    const parsedSize = Number(maxMessageSizeRaw);
    if (!Number.isInteger(parsedSize) || parsedSize < 0 || parsedSize > 0xffffffff) {
      return err('sdp_invalid', undefined, 'a=max-message-size out of uint32 range');
    }
    maxMessageSize = parsedSize;
  }

  // 去重並依 mDNS → IPv4 → IPv6 穩定排序，最多保留 4 筆
  const seen = new Set<string>();
  const deduped: HostCandidate[] = [];
  for (const cand of rawCandidates) {
    const key = `${cand.kind}|${cand.address}|${cand.port}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(cand);
    }
  }
  deduped.sort((a, b) => CANDIDATE_KIND_ORDER[a.kind] - CANDIDATE_KIND_ORDER[b.kind]);
  const candidates = deduped.slice(0, MAX_CANDIDATES);

  if (candidates.length === 0) {
    return err('ice_no_host_candidates');
  }

  return ok({
    kind,
    ufrag,
    pwd,
    fingerprint,
    setup,
    sctpPort,
    maxMessageSize,
    candidates,
  });
}

/** 將精簡 SDP 資訊編碼為帶前綴與 CRC-32 的精簡連線碼。 */
export function encodeConnectionCode(essentials: SdpEssentials): string {
  const ufragCheck = validateIceCredential(essentials.ufrag, 4, 'ice-ufrag');
  if (!ufragCheck.ok) throw ufragCheck.error;
  const pwdCheck = validateIceCredential(essentials.pwd, 22, 'ice-pwd');
  if (!pwdCheck.ok) throw pwdCheck.error;
  if (essentials.fingerprint.length !== 32) {
    throw new NetError('sdp_invalid', undefined, 'fingerprint must be 32 bytes');
  }
  if (!validateSetupForKind(essentials.setup, essentials.kind)) {
    throw new NetError('sdp_invalid', undefined, 'setup does not match kind');
  }
  if (!Number.isInteger(essentials.sctpPort) || essentials.sctpPort < 1 || essentials.sctpPort > 65535) {
    throw new NetError('sdp_invalid', undefined, 'sctpPort out of range');
  }
  if (
    essentials.maxMessageSize !== null &&
    (!Number.isInteger(essentials.maxMessageSize) ||
      essentials.maxMessageSize < 0 ||
      essentials.maxMessageSize > 0xffffffff)
  ) {
    throw new NetError('sdp_invalid', undefined, 'maxMessageSize out of range');
  }
  if (essentials.candidates.length < 1 || essentials.candidates.length > MAX_CANDIDATES) {
    throw new NetError('code_no_candidates', undefined, 'candidates count must be 1..4');
  }

  const bytes: number[] = [];
  const pushU16BE = (v: number): void => {
    bytes.push((v >>> 8) & 0xff, v & 0xff);
  };
  const pushU32BE = (v: number): void => {
    bytes.push((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  };
  const pushAscii = (s: string): void => {
    for (let i = 0; i < s.length; i++) {
      bytes.push(s.charCodeAt(i) & 0x7f);
    }
  };

  // version
  bytes.push(1);

  // flags
  let flags = essentials.kind === 'answer' ? 0x01 : 0x00;
  const setupBits = essentials.setup === 'actpass' ? 0 : essentials.setup === 'active' ? 1 : 2;
  flags |= setupBits << 1;
  const hasCustomPort = essentials.sctpPort !== DEFAULT_SCTP_PORT;
  if (hasCustomPort) flags |= 0x08;
  const hasMaxMsgSize = essentials.maxMessageSize !== null;
  if (hasMaxMsgSize) flags |= 0x10;
  bytes.push(flags);

  // ufrag / pwd / fingerprint
  bytes.push(essentials.ufrag.length);
  pushAscii(essentials.ufrag);
  bytes.push(essentials.pwd.length);
  pushAscii(essentials.pwd);
  for (let i = 0; i < 32; i++) {
    bytes.push(essentials.fingerprint[i]!);
  }

  if (hasCustomPort) {
    pushU16BE(essentials.sctpPort);
  }
  if (hasMaxMsgSize) {
    pushU32BE(essentials.maxMessageSize!);
  }

  // candidates
  bytes.push(essentials.candidates.length);
  for (const cand of essentials.candidates) {
    if (!Number.isInteger(cand.port) || cand.port < 1 || cand.port > 65535) {
      throw new NetError('sdp_invalid', undefined, 'candidate port out of range');
    }
    if (cand.kind === 'ipv4') {
      const v4 = parseIpv4Bytes(cand.address);
      if (!v4 || isDisallowedIpv4(v4)) {
        throw new NetError('sdp_invalid', undefined, 'invalid ipv4 candidate');
      }
      bytes.push(CAND_TYPE_IPV4, v4[0]!, v4[1]!, v4[2]!, v4[3]!);
      pushU16BE(cand.port);
    } else if (cand.kind === 'ipv6') {
      const v6 = parseIpv6Bytes(cand.address);
      if (!v6 || isDisallowedIpv6(v6)) {
        throw new NetError('sdp_invalid', undefined, 'invalid ipv6 candidate');
      }
      bytes.push(CAND_TYPE_IPV6);
      for (let i = 0; i < 16; i++) bytes.push(v6[i]!);
      pushU16BE(cand.port);
    } else {
      const lower = cand.address.toLowerCase();
      if (!lower.endsWith('.local')) {
        throw new NetError('sdp_invalid', undefined, 'mdns candidate must end with .local');
      }
      const stem = lower.slice(0, -'.local'.length);
      const uuidBytes = parseUuidHex(stem);
      if (uuidBytes) {
        bytes.push(CAND_TYPE_MDNS_UUID);
        for (let i = 0; i < 16; i++) bytes.push(uuidBytes[i]!);
      } else {
        if (!isValidMdnsStem(stem)) {
          throw new NetError('sdp_invalid', undefined, 'invalid mdns hostname');
        }
        bytes.push(CAND_TYPE_MDNS_NAME, stem.length);
        pushAscii(stem);
      }
      pushU16BE(cand.port);
    }
  }

  const payloadWithoutCrc = new Uint8Array(bytes);
  const checksum = crc32(payloadWithoutCrc);
  const full = new Uint8Array(payloadWithoutCrc.length + 4);
  full.set(payloadWithoutCrc, 0);
  full[payloadWithoutCrc.length] = (checksum >>> 24) & 0xff;
  full[payloadWithoutCrc.length + 1] = (checksum >>> 16) & 0xff;
  full[payloadWithoutCrc.length + 2] = (checksum >>> 8) & 0xff;
  full[payloadWithoutCrc.length + 3] = checksum & 0xff;

  return `${CONNECTION_CODE_PREFIX[essentials.kind]}${encodeBase64Url(full)}`;
}

/** 從任意文字或 URL 中擷取第一個 AR1O.* / AR1A.* 連線碼；找不到時回傳 null。 */
export function extractConnectionCode(text: string): string | null {
  if (typeof text !== 'string') return null;
  const match = text.match(/AR1[OA]\.[A-Za-z0-9_-]+/);
  return match ? match[0] : null;
}

/**
 * 解碼精簡連線碼，依序檢查：
 * 空 → 前綴/版本 → base64url → CRC → 結構 → 角色 → 候選數。
 */
export function decodeConnectionCode(text: string, expected: SdpKind): NetResult<SdpEssentials> {
  if (typeof text !== 'string') {
    return err('code_malformed', undefined, 'connection code must be a string');
  }
  const cleaned = text.replace(/\s+/g, '');
  if (cleaned.length === 0) {
    return err('code_empty');
  }
  if (cleaned.length > MAX_CODE_CHARS) {
    return err('code_malformed', undefined, `connection code exceeds ${MAX_CODE_CHARS} chars`);
  }

  const prefixMatch = cleaned.match(/^AR(\d+)([OA])\.(.*)$/);
  if (!prefixMatch) {
    return err('code_malformed', undefined, 'invalid connection code prefix');
  }
  const prefixVersion = prefixMatch[1]!;
  if (prefixVersion !== '1') {
    return err('code_version_unsupported', undefined, `unsupported prefix version ${prefixVersion}`);
  }
  const prefixKind: SdpKind = prefixMatch[2] === 'O' ? 'offer' : 'answer';
  const body = prefixMatch[3]!;
  if (body.length === 0) {
    return err('code_malformed', undefined, 'empty connection code body');
  }

  const decodedB64 = decodeBase64UrlDetailed(body);
  if (!decodedB64 || decodedB64.bytes.length < 5) {
    return err('code_malformed', undefined, 'invalid base64url body');
  }
  const bytes = decodedB64.bytes;

  // CRC-32 校驗（先於尾端填充位元檢查，確保截斷連線碼優先回報 code_checksum_mismatch）
  const payloadEnd = bytes.length - 4;
  const expectedCrc =
    ((bytes[payloadEnd]! << 24) |
      (bytes[payloadEnd + 1]! << 16) |
      (bytes[payloadEnd + 2]! << 8) |
      bytes[payloadEnd + 3]!) >>>
    0;
  const actualCrc = crc32(bytes, 0, payloadEnd);
  if (actualCrc !== expectedCrc) {
    return err('code_checksum_mismatch');
  }
  if (decodedB64.nonCanonicalPadding) {
    return err('code_malformed', undefined, 'non-canonical base64url trailing bits');
  }

  // 版本位元組
  const version = bytes[0]!;
  if (version !== 1) {
    return err('code_version_unsupported', undefined, `unsupported payload version ${version}`);
  }

  // 結構解析
  let offset = 1;
  const need = (n: number): boolean => offset + n <= payloadEnd;
  const readU8 = (): number => bytes[offset++]!;
  const readU16BE = (): number => {
    const v = (bytes[offset]! << 8) | bytes[offset + 1]!;
    offset += 2;
    return v;
  };
  const readU32BE = (): number => {
    const v =
      ((bytes[offset]! << 24) |
        (bytes[offset + 1]! << 16) |
        (bytes[offset + 2]! << 8) |
        bytes[offset + 3]!) >>>
      0;
    offset += 4;
    return v;
  };
  const readAscii = (len: number): string => {
    let out = '';
    for (let i = 0; i < len; i++) {
      out += String.fromCharCode(bytes[offset++]!);
    }
    return out;
  };

  if (!need(1)) return err('code_malformed', undefined, 'missing flags');
  const flags = readU8();
  if ((flags & 0xe0) !== 0) {
    return err('code_malformed', undefined, 'reserved flag bits set');
  }
  const kind: SdpKind = (flags & 0x01) === 0 ? 'offer' : 'answer';
  if (kind !== prefixKind) {
    return err('code_malformed', undefined, 'prefix kind disagrees with flags kind');
  }
  const setupBits = (flags >>> 1) & 0x03;
  const setup: SdpSetup | null =
    setupBits === 0 ? 'actpass' : setupBits === 1 ? 'active' : setupBits === 2 ? 'passive' : null;
  if (setup === null || !validateSetupForKind(setup, kind)) {
    return err('code_malformed', undefined, 'invalid setup for kind');
  }
  const hasCustomPort = (flags & 0x08) !== 0;
  const hasMaxMsgSize = (flags & 0x10) !== 0;

  if (!need(1)) return err('code_malformed', undefined, 'missing ufrag length');
  const ufragLen = readU8();
  if (ufragLen < 4 || !need(ufragLen)) {
    return err('code_malformed', undefined, 'invalid ufrag length');
  }
  const ufrag = readAscii(ufragLen);
  if (!ICE_CHAR_RE.test(ufrag)) {
    return err('code_malformed', undefined, 'invalid ufrag chars');
  }

  if (!need(1)) return err('code_malformed', undefined, 'missing pwd length');
  const pwdLen = readU8();
  if (pwdLen < 22 || !need(pwdLen)) {
    return err('code_malformed', undefined, 'invalid pwd length');
  }
  const pwd = readAscii(pwdLen);
  if (!ICE_CHAR_RE.test(pwd)) {
    return err('code_malformed', undefined, 'invalid pwd chars');
  }

  if (!need(32)) return err('code_malformed', undefined, 'missing fingerprint');
  const fingerprint = bytes.slice(offset, offset + 32);
  offset += 32;

  let sctpPort = DEFAULT_SCTP_PORT;
  if (hasCustomPort) {
    if (!need(2)) return err('code_malformed', undefined, 'missing sctpPort');
    sctpPort = readU16BE();
    if (sctpPort < 1) return err('code_malformed', undefined, 'invalid sctpPort 0');
  }

  let maxMessageSize: number | null = null;
  if (hasMaxMsgSize) {
    if (!need(4)) return err('code_malformed', undefined, 'missing maxMessageSize');
    maxMessageSize = readU32BE();
  }

  if (!need(1)) return err('code_malformed', undefined, 'missing candidate count');
  const candidateCount = readU8();
  if (candidateCount > MAX_CANDIDATES) {
    return err('code_malformed', undefined, `candidate count ${candidateCount} exceeds max ${MAX_CANDIDATES}`);
  }

  const candidates: HostCandidate[] = [];
  for (let i = 0; i < candidateCount; i++) {
    if (!need(1)) return err('code_malformed', undefined, 'truncated candidate type');
    const cType = readU8();
    if (cType === CAND_TYPE_IPV4) {
      if (!need(6)) return err('code_malformed', undefined, 'truncated ipv4 candidate');
      const v4 = bytes.slice(offset, offset + 4);
      offset += 4;
      const port = readU16BE();
      if (port < 1 || isDisallowedIpv4(v4)) {
        return err('code_malformed', undefined, 'invalid ipv4 candidate');
      }
      candidates.push({ kind: 'ipv4', address: formatIpv4Bytes(v4), port });
    } else if (cType === CAND_TYPE_IPV6) {
      if (!need(18)) return err('code_malformed', undefined, 'truncated ipv6 candidate');
      const v6 = bytes.slice(offset, offset + 16);
      offset += 16;
      const port = readU16BE();
      if (port < 1 || isDisallowedIpv6(v6)) {
        return err('code_malformed', undefined, 'invalid ipv6 candidate');
      }
      candidates.push({ kind: 'ipv6', address: formatIpv6Bytes(v6), port });
    } else if (cType === CAND_TYPE_MDNS_UUID) {
      if (!need(18)) return err('code_malformed', undefined, 'truncated uuid mdns candidate');
      const uuidBytes = bytes.slice(offset, offset + 16);
      offset += 16;
      const port = readU16BE();
      if (port < 1) return err('code_malformed', undefined, 'invalid mdns port');
      candidates.push({ kind: 'mdns', address: `${formatUuidBytes(uuidBytes)}.local`, port });
    } else if (cType === CAND_TYPE_MDNS_NAME) {
      if (!need(1)) return err('code_malformed', undefined, 'truncated mdns name length');
      const nameLen = readU8();
      if (nameLen < 1 || nameLen > 63 || !need(nameLen + 2)) {
        return err('code_malformed', undefined, 'invalid mdns name length');
      }
      const stem = readAscii(nameLen);
      const port = readU16BE();
      if (port < 1 || !isValidMdnsStem(stem)) {
        return err('code_malformed', undefined, 'invalid mdns name');
      }
      candidates.push({ kind: 'mdns', address: `${stem}.local`, port });
    } else {
      return err('code_malformed', undefined, `unknown candidate type ${cType}`);
    }
  }

  if (offset !== payloadEnd) {
    return err('code_malformed', undefined, 'unexpected trailing bytes in payload');
  }

  // 角色檢查
  if (kind !== expected) {
    return err('code_wrong_role', undefined, `expected ${expected}, got ${kind}`);
  }

  // 候選數檢查
  if (candidates.length === 0) {
    return err('code_no_candidates');
  }

  return ok({
    kind,
    ufrag,
    pwd,
    fingerprint,
    setup,
    sctpPort,
    maxMessageSize,
    candidates,
  });
}

/** 依精簡欄位重建相容 Chromium 與 WebKit 的合法非 trickle SDP（CRLF 換行與結尾）。 */
export function buildSdp(essentials: SdpEssentials, options: { readonly mid: string }): string {
  const mid = options.mid;
  const lines: string[] = [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    `a=group:BUNDLE ${mid}`,
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${essentials.ufrag}`,
    `a=ice-pwd:${essentials.pwd}`,
    `a=fingerprint:sha-256 ${formatFingerprintHex(essentials.fingerprint)}`,
    `a=setup:${essentials.setup}`,
    `a=mid:${mid}`,
    `a=sctp-port:${essentials.sctpPort}`,
  ];

  if (essentials.maxMessageSize !== null) {
    lines.push(`a=max-message-size:${essentials.maxMessageSize}`);
  }

  for (let i = 0; i < essentials.candidates.length; i++) {
    const cand = essentials.candidates[i]!;
    const priority = 2113929216 + (65535 - i) * 256 + 255;
    lines.push(`a=candidate:${i + 1} 1 udp ${priority} ${cand.address} ${cand.port} typ host generation 0`);
  }

  lines.push('a=end-of-candidates');
  return `${lines.join('\r\n')}\r\n`;
}
