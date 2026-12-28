/**
 * 純 TypeScript Base64url（無 padding）與 IEEE CRC-32 編解碼（src/net/SPEC.md §2、§6.2）。
 * 不依賴 Node Buffer、atob 或 btoa。
 */

const B64URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

const B64URL_DECODE = new Int16Array(128).fill(-1);
for (let i = 0; i < B64URL_ALPHABET.length; i++) {
  B64URL_DECODE[B64URL_ALPHABET.charCodeAt(i)] = i;
}

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

/** 將位元組陣列編碼為無 padding 的 Base64url 字串。 */
export function encodeBase64Url(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return '';

  const parts: string[] = [];
  let i = 0;
  for (; i + 2 < len; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1]!;
    const b2 = bytes[i + 2]!;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    parts.push(
      B64URL_ALPHABET[(triple >>> 18) & 0x3f]!,
      B64URL_ALPHABET[(triple >>> 12) & 0x3f]!,
      B64URL_ALPHABET[(triple >>> 6) & 0x3f]!,
      B64URL_ALPHABET[triple & 0x3f]!,
    );
  }

  const rem = len - i;
  if (rem === 1) {
    const b0 = bytes[i]!;
    parts.push(B64URL_ALPHABET[(b0 >>> 2) & 0x3f]!, B64URL_ALPHABET[(b0 & 0x03) << 4]!);
  } else if (rem === 2) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1]!;
    parts.push(
      B64URL_ALPHABET[(b0 >>> 2) & 0x3f]!,
      B64URL_ALPHABET[((b0 & 0x03) << 4) | (b1 >>> 4)]!,
      B64URL_ALPHABET[(b1 & 0x0f) << 2]!,
    );
  }

  return parts.join('');
}

export interface Base64UrlDecodeResult {
  readonly bytes: Uint8Array;
  readonly nonCanonicalPadding: boolean;
}

/**
 * 解碼無 padding Base64url；字元或長度（rem === 1）非法時回傳 null。
 * 同時回報尾端填充位元是否非零，讓呼叫端先做 CRC 校驗（截斷報 checksum_mismatch）再拒收非正規編碼。
 */
export function decodeBase64UrlDetailed(input: string): Base64UrlDecodeResult | null {
  const len = input.length;
  if (len === 0) return { bytes: new Uint8Array(0), nonCanonicalPadding: false };
  const rem = len % 4;
  if (rem === 1) return null;

  const fullGroups = Math.floor(len / 4);
  const outLen = fullGroups * 3 + (rem === 2 ? 1 : rem === 3 ? 2 : 0);
  const out = new Uint8Array(outLen);

  let inPos = 0;
  let outPos = 0;
  let nonCanonicalPadding = false;

  for (let g = 0; g < fullGroups; g++) {
    const c0 = charToSextet(input, inPos++);
    const c1 = charToSextet(input, inPos++);
    const c2 = charToSextet(input, inPos++);
    const c3 = charToSextet(input, inPos++);
    if ((c0 | c1 | c2 | c3) < 0) return null;
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    out[outPos++] = (triple >>> 16) & 0xff;
    out[outPos++] = (triple >>> 8) & 0xff;
    out[outPos++] = triple & 0xff;
  }

  if (rem === 2) {
    const c0 = charToSextet(input, inPos++);
    const c1 = charToSextet(input, inPos++);
    if ((c0 | c1) < 0) return null;
    if ((c1 & 0x0f) !== 0) nonCanonicalPadding = true;
    out[outPos++] = ((c0 << 2) | (c1 >>> 4)) & 0xff;
  } else if (rem === 3) {
    const c0 = charToSextet(input, inPos++);
    const c1 = charToSextet(input, inPos++);
    const c2 = charToSextet(input, inPos++);
    if ((c0 | c1 | c2) < 0) return null;
    if ((c2 & 0x03) !== 0) nonCanonicalPadding = true;
    out[outPos++] = ((c0 << 2) | (c1 >>> 4)) & 0xff;
    out[outPos++] = (((c1 & 0x0f) << 4) | (c2 >>> 2)) & 0xff;
  }

  return { bytes: out, nonCanonicalPadding };
}

/** 嚴格解碼無 padding Base64url；字元、長度或尾端填充位元非法時回傳 null。 */
export function decodeBase64Url(input: string): Uint8Array | null {
  const res = decodeBase64UrlDetailed(input);
  if (!res || res.nonCanonicalPadding) return null;
  return res.bytes;
}

function charToSextet(str: string, index: number): number {
  const code = str.charCodeAt(index);
  if (code >= 128) return -1;
  return B64URL_DECODE[code]!;
}

/** 計算 IEEE 802.3 CRC-32（無號 32 位元整數）。 */
export function crc32(bytes: Uint8Array, start = 0, end = bytes.length): number {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
