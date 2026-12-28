/**
 * 各瀏覽器風格真實非 trickle DataChannel SDP 測試樣本（SPEC §11）。
 */

export const CHROME_FP =
  'AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99';

export const SAFARI_FP =
  '12:34:56:78:9A:BC:DE:F0:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:01:23:45:67:89:AB:CD:EF:00';

export const FIREFOX_FP =
  'fe:dc:ba:98:76:54:32:10:01:23:45:67:89:ab:cd:ef:fe:dc:ba:98:76:54:32:10:01:23:45:67:89:ab:cd:ef';

/** Chromium 風格 Offer：含 mDNS UUID、IPv4、IPv6、tcp、srflx、loopback、fe80 與超過 4 筆候選。 */
export const CHROME_OFFER_SDP = [
  'v=0',
  'o=- 4611731400430051336 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'a=extmap-allow-mixed',
  'a=msid-semantic: WMS',
  'm=application 54321 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=ice-ufrag:Ab12',
  'a=ice-pwd:0123456789abcdefGHIJKL+/mn',
  'a=ice-options:trickle',
  `a=fingerprint:sha-256 ${CHROME_FP}`,
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  // 應丟棄：loopback、fe80、zone id、tcp、srflx、component 2
  'a=candidate:1 1 udp 2122260223 127.0.0.1 51000 typ host generation 0',
  'a=candidate:2 1 udp 2122260222 ::1 51001 typ host generation 0',
  'a=candidate:3 1 udp 2122260221 fe80::1 51002 typ host generation 0',
  'a=candidate:4 1 udp 2122260220 fd12::1%en0 51003 typ host generation 0',
  'a=candidate:5 1 tcp 1518280447 192.168.1.10 9 typ host tcptype active generation 0',
  'a=candidate:6 1 udp 1686052607 203.0.113.5 60000 typ srflx raddr 192.168.1.10 rport 54321 generation 0',
  'a=candidate:7 2 udp 2122260219 192.168.1.10 54322 typ host generation 0',
  // 應保留（超過 4 筆，檢驗排序 mDNS → IPv4 → IPv6 與去重及上限 4）
  'a=candidate:8 1 udp 2122194687 fd12:3456:789a:0000:0000:0000:0000:0001 54325 typ host generation 0',
  'a=candidate:9 1 UDP 2122260223 192.168.1.10 54321 typ host generation 0',
  'a=candidate:10 1 udp 2122260222 192.168.1.10 54321 typ host generation 0',
  'a=candidate:11 1 udp 2122260221 a1b2c3d4-e5f6-4789-abcd-0123456789ef.local 54322 typ host generation 0',
  'a=candidate:12 1 udp 2122260220 10.0.0.15 54323 typ host generation 0',
  'a=candidate:13 1 udp 2122260219 11112222-3333-4444-5555-666677778888.local 54324 typ host generation 0',
  'a=end-of-candidates',
].join('\r\n') + '\r\n';

/** Safari / WebKit 風格 Answer：mDNS UUID、setup active、無 max-message-size。 */
export const SAFARI_ANSWER_SDP = [
  'v=0',
  'o=- 8123456789012345678 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'm=application 55110 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=ice-ufrag:Sf9+',
  'a=ice-pwd:ZyXwVuTsRqPoNmLkJiHgFeDc',
  `a=fingerprint:sha-256 ${SAFARI_FP}`,
  'a=setup:active',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=candidate:1 1 udp 2122252543 99887766-5544-4321-8765-abcdef012345.local 55110 typ host generation 0',
  'a=candidate:2 1 udp 2122187007 77665544-3322-4111-9999-fedcba987654.local 55111 typ host generation 0',
  'a=end-of-candidates',
].join('\r\n') + '\r\n';

/** Firefox 風格 Offer：LF 換行、session 層 fingerprint、非標準 mid 與自訂 sctp-port、一般 .local 與原始 IPv4/IPv6。 */
export const FIREFOX_OFFER_SDP = [
  'v=0',
  'o=mozilla...THIS_IS_SDPARTA-99 12345 0 IN IP4 0.0.0.0',
  's=-',
  't=0 0',
  `a=fingerprint:SHA-256 ${FIREFOX_FP}`,
  'a=group:BUNDLE data',
  'm=application 56789 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 0.0.0.0',
  'a=ice-ufrag:ffUfrag1',
  'a=ice-pwd:FirefoxIcePassword12345678',
  'a=setup:actpass',
  'a=mid:data',
  'a=sctp-port:5100',
  'a=max-message-size:1073741823',
  'a=candidate:0 1 UDP 2122252543 192.168.50.88 56789 typ host',
  'a=candidate:1 1 UDP 2122187007 2001:0DB8:0000:0000:0000:FF00:0042:8329 56790 typ host',
  'a=candidate:2 1 UDP 2122121471 dev-laptop.local 56791 typ host',
  'a=end-of-candidates',
].join('\n') + '\n';

/** 產生可自訂欄位的最小合法 SDP，供單元測試與 Mock RTC 使用。 */
export function makeMinimalSdp(opts: {
  kind: 'offer' | 'answer';
  ufrag?: string;
  pwd?: string;
  fingerprint?: string;
  setup?: string;
  mid?: string;
  sctpPort?: number;
  maxMessageSize?: number | null;
  candidates?: readonly string[];
}): string {
  const mid = opts.mid ?? '0';
  const setup = opts.setup ?? (opts.kind === 'offer' ? 'actpass' : 'active');
  const lines = [
    'v=0',
    'o=- 1 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    `a=group:BUNDLE ${mid}`,
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    `a=ice-ufrag:${opts.ufrag ?? 'TestUfrag'}`,
    `a=ice-pwd:${opts.pwd ?? 'TestIcePassword0123456789'}`,
    `a=fingerprint:sha-256 ${opts.fingerprint ?? CHROME_FP}`,
    `a=setup:${setup}`,
    `a=mid:${mid}`,
    `a=sctp-port:${opts.sctpPort ?? 5000}`,
  ];
  if (opts.maxMessageSize !== undefined && opts.maxMessageSize !== null) {
    lines.push(`a=max-message-size:${opts.maxMessageSize}`);
  }
  const cands = opts.candidates ?? ['1 1 udp 2122260223 192.168.1.42 50123 typ host generation 0'];
  for (const c of cands) {
    lines.push(`a=candidate:${c}`);
  }
  lines.push('a=end-of-candidates');
  return `${lines.join('\r\n')}\r\n`;
}
