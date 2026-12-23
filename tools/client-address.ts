/** Who is behind a connection: used by the HTTPS proxy and the relay to tell the game server each player's address.
 *  Every hop replaces X-Forwarded-For with the one address it resolved, so a value sent by a browser never gets past the first hop.
 *  The relay then starts its TCP connection with a PROXY protocol v2 preface (server: packages/server/src/proxy-protocol.ts). */
import { BlockList, isIP } from 'node:net';

const LOOPBACK = ['127.0.0.0/8', '::1'];
const family = (a: string) => (isIP(a) === 6 ? 'ipv6' : 'ipv4');
const plain = (a: string) => a.trim().replace(/^::ffff:(?=\d+\.)/i, '').split('%')[0];

/** Comma-separated addresses and CIDR ranges (TRUSTED_PROXY_CIDRS); an invalid one throws. */
export function trustedPeers(ranges: string | undefined, fallback: 'loopback' | 'none') {
  const list = new BlockList(), entries = ranges === undefined ? (fallback === 'loopback' ? LOOPBACK : []) : ranges.split(',').map(s => s.trim()).filter(Boolean);
  for (const e of entries) {
    const [address, bits] = e.split('/'), version = isIP(address), max = version === 6 ? 128 : 32, prefix = bits === undefined ? max : /^\d+$/.test(bits) ? Number(bits) : NaN;
    if (!version || !(prefix >= 1 && prefix <= max)) throw new Error(`Invalid address range "${e}" in TRUSTED_PROXY_CIDRS`);
    list.addSubnet(address, prefix, family(address));
  }
  return (address: string) => isIP(address) > 0 && list.check(address, family(address));
}

/** The player's address, or undefined when it is not known. An untrusted peer is the player. A trusted one names it in the last entry of
 *  X-Forwarded-For; the entries before that one may come from the browser and are never read, also when the last is a shared address (NAT). */
export function clientAddress(peer: string | undefined, forwardedFor: string | null, trusted: (address: string) => boolean): string | undefined {
  if (!peer) return undefined;
  const direct = plain(peer);
  if (!trusted(direct)) return direct;
  const named = plain(forwardedFor?.split(',').at(-1) ?? '');
  return isIP(named) && !trusted(named) ? named : undefined;
}

/** First bytes of a relay connection: PROXY v2 with the client's address (source; the destination stays zero), or LOCAL without one.
 *  `secret` goes into a custom TLV (0xE0) that the server compares with its own. */
export function proxyPreface(client: string | undefined, secret?: string): Uint8Array {
  const head = [0x0d, 0x0a, 0x0d, 0x0a, 0x00, 0x0d, 0x0a, 0x51, 0x55, 0x49, 0x54, 0x0a];
  if (!client || !isIP(client)) return Uint8Array.of(...head, 0x20, 0, 0, 0);
  const v6 = isIP(client) === 6, address = v6 ? groups(client).flatMap(g => [g >> 8, g & 255]) : client.split('.').map(Number);
  const key = secret ? new TextEncoder().encode(secret) : new Uint8Array(0);
  const body = [...address, ...address.map(() => 0), 0, 0, 0, 0, ...(key.length ? [0xe0, key.length >> 8, key.length & 255, ...key] : [])];
  return Uint8Array.of(...head, 0x21, v6 ? 0x21 : 0x11, body.length >> 8, body.length & 255, ...body);
}

function groups(address: string): number[] {
  // URL parsing turns every spelling, including a dotted tail, into hexadecimal groups.
  const [left, right] = new URL(`http://[${address}]`).hostname.slice(1, -1).split('::').map(s => (s ? s.split(':') : []));
  return (right ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left).map(g => parseInt(g, 16));
}
