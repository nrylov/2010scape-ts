/** WebSocket -> TCP byte relay for the 623 server. Fixed target only (no arbitrary destinations).
 *  env: TARGET=host:port (required), RSA_JSON=path (public JS5 key is served at /config.json), RELAY_PORT (default 59320) */
const [host, port] = (process.env.TARGET ?? '').split(':');
if (!host || !port) throw new Error('Set TARGET=host:port');
const rsa = process.env.RSA_JSON ? JSON.parse(await Bun.file(process.env.RSA_JSON).text()) : undefined;
// Map XTEA keys for the login title scenes only (around tile 2398,4447 and the later scenes near 3423,3689 / 3423,3753): the client has no server packet to carry them before login.
const titleKeys: Record<number, number[]> = {};
if (process.env.XTEA_PATH) {
  for (const e of JSON.parse(await Bun.file(process.env.XTEA_PATH).text()) as { mapsquare: number; key: number[] }[]) {
    const sx = e.mapsquare >> 8, sy = e.mapsquare & 255;
    if ((sx >= 36 && sx <= 38 && sy >= 68 && sy <= 70) || (sx >= 51 && sx <= 56 && sy >= 55 && sy <= 60)) titleKeys[e.mapsquare] = e.key;
  }
}
const MAX_MESSAGE = 65536;
interface Data { tcp?: Awaited<ReturnType<typeof Bun.connect>>; queue: Uint8Array[]; bytes: number }
const server = Bun.serve<Data>({
  hostname: '127.0.0.1',
  port: Number(process.env.RELAY_PORT ?? 59320),
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === '/config.json') {
      return Response.json({ js5: rsa ? { modulus: rsa.js5.modulus, exponent: rsa.js5.exponent } : null, titleKeys, login: rsa ? { modulus: rsa.login.modulus, exponent: rsa.login.exponent } : null });
    }
    if (url.pathname === '/socket' && srv.upgrade(req, { data: { queue: [], bytes: 0 } })) return;
    return new Response('not found', { status: 404 });
  },
  websocket: {
    maxPayloadLength: MAX_MESSAGE,
    async open(ws) {
      ws.data.tcp = await Bun.connect({
        hostname: host, port: Number(port),
        socket: {
          data(_, d) { ws.sendBinary(new Uint8Array(d)); },
          close() { ws.close(); }, error() { ws.close(); },
        },
      });
      for (const q of ws.data.queue) ws.data.tcp.write(q);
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
console.log(`relay on 127.0.0.1:${server.port} -> ${host}:${port}`);
export {};
