/** TLS front for the official instance: serves the built client (static dir) over HTTPS and proxies /socket (WSS -> relay WS) and
 *  /config.json (-> relay HTTP) on the same origin. Fixed upstream only. Not a general proxy.
 *  env: WWW_DIR, RELAY (host:port), PORT, TLS_CERT, TLS_KEY, MOBILE_ASSETS_DIR (optional) */
import { existsSync, statSync } from 'node:fs';
import { resolve, join, extname } from 'node:path';

const www = resolve(process.env.WWW_DIR ?? 'local/official/www');
const relay = process.env.RELAY ?? '127.0.0.1:8463';
const mobileDir = resolve(process.env.MOBILE_ASSETS_DIR ?? 'local/mobile-assets');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

function serveFile(root: string, rel: string, immutable: boolean): Response {
  const file = resolve(join(root, rel));
  if (!file.startsWith(root + '/') || !existsSync(file) || !statSync(file).isFile()) return new Response('not found', { status: 404 });
  const type = MIME[extname(file)] ?? 'application/octet-stream';
  const hashed = immutable && /\/assets\//.test(file);
  return new Response(Bun.file(file), { headers: { 'content-type': type, 'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache' } });
}

interface WsData { up?: WebSocket; queue: (string | ArrayBuffer | Uint8Array)[] }
const server = Bun.serve<WsData>({
  hostname: '0.0.0.0',
  port: Number(process.env.PORT ?? 8460),
  tls: { cert: Bun.file(process.env.TLS_CERT ?? 'local/official/tls/leaf.crt'), key: Bun.file(process.env.TLS_KEY ?? 'local/official/tls/leaf.key') },
  maxRequestBodySize: 1 << 20,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (url.pathname === '/socket') return srv.upgrade(req, { data: { queue: [] } }) ? undefined : new Response('upgrade required', { status: 426 });
    if (url.pathname === '/config.json') {
      try { return new Response(await (await fetch(`http://${relay}/config.json`)).arrayBuffer(), { headers: { 'content-type': 'application/json', 'cache-control': 'no-cache' } }); }
      catch { return new Response('relay unavailable', { status: 502 }); }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
    let path = decodeURIComponent(url.pathname);
    if (path.startsWith('/mobile-assets/')) return serveFile(mobileDir, path.slice('/mobile-assets/'.length).split('/').pop() ?? '', false);
    if (path.endsWith('/')) path += 'index.html';
    return serveFile(www, path.slice(1), true);
  },
  websocket: {
    maxPayloadLength: 65536,
    open(ws) {
      const up = new WebSocket(`ws://${relay}/socket`);
      up.binaryType = 'arraybuffer';
      ws.data.up = up;
      up.onopen = () => { for (const q of ws.data.queue) up.send(q); ws.data.queue.length = 0; };
      up.onmessage = e => { try { ws.sendBinary(new Uint8Array(e.data as ArrayBuffer)); } catch { /* client gone */ } };
      up.onclose = up.onerror = () => { try { ws.close(); } catch { /* already closed */ } };
    },
    message(ws, msg) {
      const up = ws.data.up!;
      if (up.readyState === WebSocket.OPEN) up.send(msg); else if (up.readyState === WebSocket.CONNECTING) ws.data.queue.push(typeof msg === 'string' ? msg : new Uint8Array(msg)); else ws.close();
    },
    close(ws) { try { ws.data.up?.close(); } catch { /* already closed */ } },
  },
});
console.log(`official proxy https://0.0.0.0:${server.port} www=${www} relay=${relay}`);
