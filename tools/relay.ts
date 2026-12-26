/** WebSocket -> TCP byte relay for the 623 server. Fixed target only (no arbitrary destinations).
 *  PROXY_PROTOCOL=1 starts every connection with the client's address (tools/client-address.ts). Only for a server that lists this relay in its
 *  TRUSTED_PROXY_CIDRS: any other one closes the connection. PROXY_SECRET must equal the server's, if that has one. TRUSTED_PROXY_CIDRS here: the
 *  peers whose X-Forwarded-For counts (default loopback: the HTTPS proxy or Vite on this host).
 *  Several worlds: WORLDS=1=host:port,2=host:port; the client names one with /socket?world=id. The lobby, JS5 and a request without id use TARGET.
 *  WEBSITE_URL=https://...: the server's website, for the links the interfaces open (served in /config.json).
 *  env: TARGET=host:port (required), RSA_JSON=path (public JS5 key is served at /config.json), RELAY_PORT (default 59320) */
import { clientAddress, proxyPreface, trustedPeers } from './client-address.ts';
const address = (s: string) => { const [host, port] = s.split(':'); if (!host || !(Number(port) > 0)) throw new Error(`"${s}" is not host:port`); return { host, port: Number(port) }; };
if (!process.env.TARGET) throw new Error('Set TARGET=host:port');
const target = address(process.env.TARGET);
const worlds = new Map((process.env.WORLDS ?? '').split(',').filter(Boolean).map(e => { const [id, at] = e.trim().split('='); return [String(Number(id)), address(at ?? '')] as const; }));
/** /socket?world=2: that world. Without WORLDS there is one server for all. An id that is not listed is refused: nobody lands in another world than the chosen one. */
const serverFor = (id: string | null) => id === null || !worlds.size ? target : worlds.get(id);
const rsa = process.env.RSA_JSON ? JSON.parse(await Bun.file(process.env.RSA_JSON).text()) : undefined;
// Map XTEA keys for the login title scenes only (around tile 2398,4447 and the later scenes near 3423,3689 / 3423,3753): the client has no server packet to carry them before login.
const titleKeys: Record<number, number[]> = {};
if (process.env.XTEA_PATH) {
  for (const e of JSON.parse(await Bun.file(process.env.XTEA_PATH).text()) as { mapsquare: number; key: number[] }[]) {
    const sx = e.mapsquare >> 8, sy = e.mapsquare & 255;
    if ((sx >= 36 && sx <= 38 && sy >= 68 && sy <= 70) || (sx >= 51 && sx <= 56 && sy >= 55 && sy <= 60)) titleKeys[e.mapsquare] = e.key;
  }
}
const named = process.env.PROXY_PROTOCOL === '1', secret = process.env.PROXY_SECRET || undefined;
const trusted = trustedPeers(process.env.TRUSTED_PROXY_CIDRS, 'loopback');
const MAX_MESSAGE = 65536;
interface Data { host: string; port: number; client?: string; tcp?: Awaited<ReturnType<typeof Bun.connect>>; queue: Uint8Array[]; bytes: number }
const server = Bun.serve<Data>({
  hostname: '127.0.0.1',
  port: Number(process.env.RELAY_PORT ?? 59320),
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === '/config.json') {
      return Response.json({ js5: rsa ? { modulus: rsa.js5.modulus, exponent: rsa.js5.exponent } : null, titleKeys, website: process.env.WEBSITE_URL || undefined, login: rsa ? { modulus: rsa.login.modulus, exponent: rsa.login.exponent } : null });
    }
    const at = serverFor(url.searchParams.get('world'));
    if (url.pathname === '/socket' && at && srv.upgrade(req, { data: { ...at, client: clientAddress(srv.requestIP(req)?.address, req.headers.get('x-forwarded-for'), trusted), queue: [], bytes: 0 } })) return;
    return new Response('not found', { status: 404 });
  },
  websocket: {
    maxPayloadLength: MAX_MESSAGE,
    async open(ws) {
      const { host, port } = ws.data;
      // A server that is restarting may leave the connection hanging for minutes instead of refusing it.
      const patience = setTimeout(() => { console.warn(`no answer from ${host}:${port}`); ws.close(); }, 10_000);
      const tcp = await Bun.connect({
        hostname: host, port,
        socket: {
          data(_, d) { ws.sendBinary(new Uint8Array(d)); },
          close() { ws.close(); }, error() { ws.close(); },
        },
      }).catch((e: Error) => { console.warn(`cannot reach ${host}:${port}: ${e.message}`); }); // an unhandled rejection would end the process and every session
      clearTimeout(patience);
      if (!tcp) { ws.close(); return; }
      if (ws.readyState !== WebSocket.OPEN) { tcp.end(); return; } // gone while we were connecting
      if (named) tcp.write(proxyPreface(ws.data.client, secret));
      ws.data.tcp = tcp;
      for (const q of ws.data.queue) tcp.write(q);
      ws.data.queue.length = 0;
    },
    message(ws, msg) {
      const bytes = typeof msg === 'string' ? new TextEncoder().encode(msg) : new Uint8Array(msg);
      if (ws.data.tcp) ws.data.tcp.write(bytes);
      else if ((ws.data.bytes += bytes.length) < 1 << 20) ws.data.queue.push(bytes); else ws.close();
    },
    close(ws) { ws.data.tcp?.end(); },
  },
});
console.log(`relay on 127.0.0.1:${server.port} -> ${target.host}:${target.port}${worlds.size ? `, worlds ${[...worlds.keys()].join(', ')}` : ''}${named ? ', sends client addresses' : ''}`);
export {};
