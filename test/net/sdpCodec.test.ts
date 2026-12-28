import { describe, expect, it } from 'vitest';

import { crc32, encodeBase64Url } from '../../src/net/encoding';
import {
  CONNECTION_CODE_PREFIX,
  buildSdp,
  decodeConnectionCode,
  encodeConnectionCode,
  extractConnectionCode,
  extractSdpEssentials,
  readSdpMid,
} from '../../src/net';
import {
  CHROME_FP,
  CHROME_OFFER_SDP,
  FIREFOX_OFFER_SDP,
  SAFARI_ANSWER_SDP,
  makeMinimalSdp,
} from './sdpFixtures';

describe('sdpCodec（非 trickle SDP 精簡連線碼編解碼與重建）', () => {
  it('Chrome Offer：過濾非法候選、去重、依 mDNS → IPv4 → IPv6 排序並限 4 筆，連線碼 ≤ 240 字元', () => {
    const res = extractSdpEssentials(CHROME_OFFER_SDP, 'offer');
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.value.kind).toBe('offer');
    expect(res.value.ufrag).toBe('Ab12');
    expect(res.value.pwd).toBe('0123456789abcdefGHIJKL+/mn');
    expect(res.value.setup).toBe('actpass');
    expect(res.value.sctpPort).toBe(5000);
    expect(res.value.maxMessageSize).toBe(262144);
    expect(res.value.candidates).toEqual([
      { kind: 'mdns', address: 'a1b2c3d4-e5f6-4789-abcd-0123456789ef.local', port: 54322 },
      { kind: 'mdns', address: '11112222-3333-4444-5555-666677778888.local', port: 54324 },
      { kind: 'ipv4', address: '192.168.1.10', port: 54321 },
      { kind: 'ipv4', address: '10.0.0.15', port: 54323 },
    ]);

    const code = encodeConnectionCode(res.value);
    expect(code.startsWith(CONNECTION_CODE_PREFIX.offer)).toBe(true);
    expect(code.length).toBeLessThanOrEqual(240);

    const decoded = decodeConnectionCode(code, 'offer');
    expect(decoded.ok).toBe(true);
    if (decoded.ok) {
      expect(decoded.value).toEqual(res.value);
    }
  });

  it('Safari Answer 與 Firefox Offer（LF、session 層 fingerprint、非標準 mid、一般 .local 與 IPv6 壓縮）皆無損往返且 ≤ 240 字元', () => {
    const safari = extractSdpEssentials(SAFARI_ANSWER_SDP, 'answer');
    expect(safari.ok).toBe(true);
    if (safari.ok) {
      expect(safari.value.maxMessageSize).toBeNull();
      expect(safari.value.setup).toBe('active');
      const code = encodeConnectionCode(safari.value);
      expect(code.startsWith('AR1A.')).toBe(true);
      expect(code.length).toBeLessThanOrEqual(240);
      const back = decodeConnectionCode(code, 'answer');
      expect(back.ok).toBe(true);
      if (back.ok) expect(back.value).toEqual(safari.value);
    }

    const firefox = extractSdpEssentials(FIREFOX_OFFER_SDP, 'offer');
    expect(firefox.ok).toBe(true);
    if (firefox.ok) {
      expect(firefox.value.sctpPort).toBe(5100);
      expect(firefox.value.maxMessageSize).toBe(1073741823);
      expect(firefox.value.candidates).toEqual([
        { kind: 'mdns', address: 'dev-laptop.local', port: 56791 },
        { kind: 'ipv4', address: '192.168.50.88', port: 56789 },
        { kind: 'ipv6', address: '2001:db8::ff00:42:8329', port: 56790 },
      ]);
      const code = encodeConnectionCode(firefox.value);
      expect(code.length).toBeLessThanOrEqual(240);
      const back = decodeConnectionCode(code, 'offer');
      expect(back.ok).toBe(true);
      if (back.ok) expect(back.value).toEqual(firefox.value);
    }

    expect(readSdpMid(CHROME_OFFER_SDP)).toBe('0');
    expect(readSdpMid(FIREFOX_OFFER_SDP)).toBe('data');
    expect(readSdpMid('v=0\r\n')).toBeNull();
  });

  it('IPv6 正規化遵循 RFC 5952（小寫、最長全零段壓縮、單零不壓縮、最左優先）', () => {
    const sdp = makeMinimalSdp({
      kind: 'offer',
      candidates: [
        '1 1 udp 2122260223 2001:0DB8:0000:0001:0000:0000:0000:0001 50001 typ host',
        '2 1 udp 2122260222 2001:0db8:0000:0001:0002:0003:0004:0005 50002 typ host',
        '3 1 udp 2122260221 fd00:0000:0000:0001:0000:0000:0002:0003 50003 typ host',
      ],
    });
    const res = extractSdpEssentials(sdp, 'offer');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.candidates).toEqual([
      { kind: 'ipv6', address: '2001:db8:0:1::1', port: 50001 },
      { kind: 'ipv6', address: '2001:db8:0:1:2:3:4:5', port: 50002 },
      { kind: 'ipv6', address: 'fd00::1:0:0:2:3', port: 50003 },
    ]);
  });

  it('buildSdp 逐行符合 SPEC §6.3（CRLF 結尾、指定 mid、大寫 fingerprint、無多餘行）且重建後再擷取相等', () => {
    const extracted = extractSdpEssentials(FIREFOX_OFFER_SDP, 'offer');
    expect(extracted.ok).toBe(true);
    if (!extracted.ok) return;

    const rebuilt = buildSdp(extracted.value, { mid: 'data' });
    expect(rebuilt.endsWith('\r\n')).toBe(true);
    // 所有換行皆為 CRLF，不含裸 LF
    expect(rebuilt.replace(/\r\n/g, '')).not.toContain('\n');

    const lines = rebuilt.slice(0, -2).split('\r\n');
    expect(lines).toEqual([
      'v=0',
      'o=- 1 2 IN IP4 127.0.0.1',
      's=-',
      't=0 0',
      'a=group:BUNDLE data',
      'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
      'c=IN IP4 0.0.0.0',
      'a=ice-ufrag:ffUfrag1',
      'a=ice-pwd:FirefoxIcePassword12345678',
      `a=fingerprint:sha-256 ${extracted.value.fingerprint.reduce((acc, b, idx) => `${acc}${idx ? ':' : ''}${b.toString(16).toUpperCase().padStart(2, '0')}`, '')}`,
      'a=setup:actpass',
      'a=mid:data',
      'a=sctp-port:5100',
      'a=max-message-size:1073741823',
      `a=candidate:1 1 udp ${2113929216 + 65535 * 256 + 255} dev-laptop.local 56791 typ host generation 0`,
      `a=candidate:2 1 udp ${2113929216 + 65534 * 256 + 255} 192.168.50.88 56789 typ host generation 0`,
      `a=candidate:3 1 udp ${2113929216 + 65533 * 256 + 255} 2001:db8::ff00:42:8329 56790 typ host generation 0`,
      'a=end-of-candidates',
    ]);
    expect(rebuilt).not.toContain('ice-options:trickle');
    expect(rebuilt).not.toContain('sctpmap');
    expect(rebuilt).not.toContain('msid');

    const reExtracted = extractSdpEssentials(rebuilt, 'offer');
    expect(reExtracted.ok).toBe(true);
    if (reExtracted.ok) {
      expect(reExtracted.value).toEqual(extracted.value);
    }

    // maxMessageSize 為 null 時不輸出 a=max-message-size
    const safari = extractSdpEssentials(SAFARI_ANSWER_SDP, 'answer');
    expect(safari.ok).toBe(true);
    if (safari.ok) {
      const rebuiltAnswer = buildSdp(safari.value, { mid: 'customMid' });
      expect(rebuiltAnswer).toContain('a=group:BUNDLE customMid\r\n');
      expect(rebuiltAnswer).toContain('a=mid:customMid\r\n');
      expect(rebuiltAnswer).not.toContain('a=max-message-size:');
    }
  });

  it('涵蓋全部 code_* 錯誤碼（含空白、過長、版本、改 1 字元校驗失敗、截斷、角色誤貼、0 候選）', () => {
    const offerExt = extractSdpEssentials(CHROME_OFFER_SDP, 'offer');
    const answerExt = extractSdpEssentials(SAFARI_ANSWER_SDP, 'answer');
    expect(offerExt.ok && answerExt.ok).toBe(true);
    if (!offerExt.ok || !answerExt.ok) return;

    const offerCode = encodeConnectionCode(offerExt.value);
    const answerCode = encodeConnectionCode(answerExt.value);

    // 允許空白與換行
    const spaced = `  ${offerCode.slice(0, 20)}\n  ${offerCode.slice(20)}  `;
    expect(decodeConnectionCode(spaced, 'offer').ok).toBe(true);

    // code_empty
    for (const empty of ['', '   ', '\n\t ']) {
      const r = decodeConnectionCode(empty, 'offer');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('code_empty');
    }

    // code_malformed
    for (const bad of ['NOTACODE', 'AR1X.AAAA', 'AR1O.', 'AR1O.!!!invalid!!!', `AR1O.${'A'.repeat(1025)}`]) {
      const r = decodeConnectionCode(bad, 'offer');
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe('code_malformed');
    }

    // code_version_unsupported（前綴版本 ≠ 1 與有效 CRC 的 payload 版本位元組 ≠ 1）
    const v2Prefix = decodeConnectionCode(`AR2O.${offerCode.slice(5)}`, 'offer');
    expect(v2Prefix.ok).toBe(false);
    if (!v2Prefix.ok) expect(v2Prefix.error.code).toBe('code_version_unsupported');

    const v2Payload = new Uint8Array([2, 0, 0, 0, 0, 0]);
    const v2Crc = crc32(v2Payload, 0, 2);
    v2Payload[2] = (v2Crc >>> 24) & 0xff;
    v2Payload[3] = (v2Crc >>> 16) & 0xff;
    v2Payload[4] = (v2Crc >>> 8) & 0xff;
    v2Payload[5] = v2Crc & 0xff;
    const v2Byte = decodeConnectionCode(`AR1O.${encodeBase64Url(v2Payload)}`, 'offer');
    expect(v2Byte.ok).toBe(false);
    if (!v2Byte.ok) expect(v2Byte.error.code).toBe('code_version_unsupported');

    // code_checksum_mismatch（修改 1 個字元與截斷）
    const midIdx = Math.floor(offerCode.length / 2);
    const flippedChar = offerCode[midIdx] === 'A' ? 'B' : 'A';
    const tampered = `${offerCode.slice(0, midIdx)}${flippedChar}${offerCode.slice(midIdx + 1)}`;
    const rTampered = decodeConnectionCode(tampered, 'offer');
    expect(rTampered.ok).toBe(false);
    if (!rTampered.ok) expect(rTampered.error.code).toBe('code_checksum_mismatch');

    const truncated = offerCode.slice(0, offerCode.length - 4);
    const rTrunc = decodeConnectionCode(truncated, 'offer');
    expect(rTrunc.ok).toBe(false);
    if (!rTrunc.ok) expect(rTrunc.error.code).toBe('code_checksum_mismatch');

    // code_wrong_role（Offer / Answer 互貼）
    const offerAsAnswer = decodeConnectionCode(offerCode, 'answer');
    expect(offerAsAnswer.ok).toBe(false);
    if (!offerAsAnswer.ok) expect(offerAsAnswer.error.code).toBe('code_wrong_role');

    const answerAsOffer = decodeConnectionCode(answerCode, 'offer');
    expect(answerAsOffer.ok).toBe(false);
    if (!answerAsOffer.ok) expect(answerAsOffer.error.code).toBe('code_wrong_role');

    // code_no_candidates（有效 CRC、合法結構，但 candidateCount = 0）
    const ufrag = 'Ab12';
    const pwd = '0123456789abcdefGHIJKL';
    const rawNoCand: number[] = [
      1, // version
      0, // flags: offer + actpass
      ufrag.length,
      ...[...ufrag].map((c) => c.charCodeAt(0)),
      pwd.length,
      ...[...pwd].map((c) => c.charCodeAt(0)),
      ...new Array<number>(32).fill(0xaa),
      0, // candidateCount = 0
    ];
    const bodyBytes = new Uint8Array(rawNoCand.length + 4);
    bodyBytes.set(rawNoCand, 0);
    const c = crc32(bodyBytes, 0, rawNoCand.length);
    bodyBytes[rawNoCand.length] = (c >>> 24) & 0xff;
    bodyBytes[rawNoCand.length + 1] = (c >>> 16) & 0xff;
    bodyBytes[rawNoCand.length + 2] = (c >>> 8) & 0xff;
    bodyBytes[rawNoCand.length + 3] = c & 0xff;
    const noCandRes = decodeConnectionCode(`AR1O.${encodeBase64Url(bodyBytes)}`, 'offer');
    expect(noCandRes.ok).toBe(false);
    if (!noCandRes.ok) expect(noCandRes.error.code).toBe('code_no_candidates');
  });

  it('涵蓋全部 sdp_* 與 ice_no_host_candidates 錯誤碼', () => {
    const cases: readonly { readonly name: string; readonly sdp: string; readonly kind: 'offer' | 'answer'; readonly code: string }[] = [
      { name: 'empty SDP', sdp: '', kind: 'offer', code: 'sdp_invalid' },
      { name: 'missing m=application', sdp: 'v=0\r\ns=-\r\n', kind: 'offer', code: 'sdp_invalid' },
      {
        name: 'missing a=mid',
        sdp: makeMinimalSdp({ kind: 'offer' }).replace(/^a=mid:.*\r\n/m, ''),
        kind: 'offer',
        code: 'sdp_invalid',
      },
      {
        name: 'missing ufrag',
        sdp: makeMinimalSdp({ kind: 'offer' }).replace(/^a=ice-ufrag:.*\r\n/m, ''),
        kind: 'offer',
        code: 'sdp_invalid',
      },
      {
        name: 'missing pwd',
        sdp: makeMinimalSdp({ kind: 'offer' }).replace(/^a=ice-pwd:.*\r\n/m, ''),
        kind: 'offer',
        code: 'sdp_invalid',
      },
      {
        name: 'missing fingerprint',
        sdp: makeMinimalSdp({ kind: 'offer' }).replace(/^a=fingerprint:.*\r\n/m, ''),
        kind: 'offer',
        code: 'sdp_invalid',
      },
      {
        name: 'missing setup',
        sdp: makeMinimalSdp({ kind: 'offer' }).replace(/^a=setup:.*\r\n/m, ''),
        kind: 'offer',
        code: 'sdp_invalid',
      },
      {
        name: 'offer with setup active',
        sdp: makeMinimalSdp({ kind: 'offer', setup: 'active' }),
        kind: 'offer',
        code: 'sdp_invalid',
      },
      {
        name: 'answer with setup actpass',
        sdp: makeMinimalSdp({ kind: 'answer', setup: 'actpass' }),
        kind: 'answer',
        code: 'sdp_invalid',
      },
      {
        name: 'bad sha-256 hex',
        sdp: makeMinimalSdp({ kind: 'offer', fingerprint: 'ZZ:11:22' }),
        kind: 'offer',
        code: 'sdp_invalid',
      },
      {
        name: 'non sha-256 fingerprint',
        sdp: makeMinimalSdp({ kind: 'offer' }).replace('a=fingerprint:sha-256', 'a=fingerprint:sha-1'),
        kind: 'offer',
        code: 'sdp_unsupported',
      },
      {
        name: 'ufrag > 255 chars',
        sdp: makeMinimalSdp({ kind: 'offer', ufrag: 'a'.repeat(256) }),
        kind: 'offer',
        code: 'sdp_unsupported',
      },
      {
        name: 'pwd with non ice-char',
        sdp: makeMinimalSdp({ kind: 'offer', pwd: 'invalid_underscore_pwd_1234' }),
        kind: 'offer',
        code: 'sdp_unsupported',
      },
      {
        name: 'no UDP host candidates',
        sdp: makeMinimalSdp({
          kind: 'offer',
          candidates: [
            '1 1 tcp 1518280447 192.168.1.10 9 typ host tcptype active',
            '2 1 udp 1686052607 203.0.113.9 50000 typ srflx',
            '3 1 udp 2122260223 127.0.0.1 50001 typ host',
            '4 1 udp 2122260222 fe80::abcd 50002 typ host',
          ],
        }),
        kind: 'offer',
        code: 'ice_no_host_candidates',
      },
    ];

    for (const tc of cases) {
      const r = extractSdpEssentials(tc.sdp, tc.kind);
      expect(r.ok, tc.name).toBe(false);
      if (!r.ok) expect(r.error.code, tc.name).toBe(tc.code);
    }
  });

  it('extractConnectionCode 可從網址與任意文字抽出連線碼', () => {
    const ext = extractSdpEssentials(makeMinimalSdp({ kind: 'offer', fingerprint: CHROME_FP }), 'offer');
    expect(ext.ok).toBe(true);
    if (!ext.ok) return;
    const code = encodeConnectionCode(ext.value);

    expect(extractConnectionCode(`https://example.invalid/arena/?join=${code}&v=1`)).toBe(code);
    expect(extractConnectionCode(`房間代碼：${code}（請貼到加入房）`)).toBe(code);
    expect(extractConnectionCode('no code here')).toBeNull();
  });
});
