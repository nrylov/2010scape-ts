/** TLS front for the official instance: serves the built client (static dir) over HTTPS and proxies /socket (WSS -> relay WS) and
 *  /config.json (-> relay HTTP) on the same origin. Fixed upstream only. Not a general proxy.
 *  Device diagnostics: POST /__diag (src/debug/remote.ts beacons, <= 16 KB each) appends one JSON line per beacon to LOG_DIR/diag.log, and
 *  page / bundle / socket requests are logged to LOG_DIR/access.log; both are capped at 4 MB (the previous file is kept as .1).
 *  The relay gets the client's address in X-Forwarded-For. A value from outside is replaced, unless the peer is in TRUSTED_PROXY_CIDRS (default none):
 *  list the load balancer there when one is in front, and its last entry is used (tools/client-address.ts).
 *  env: GAME_HTTP (host:port of the game's HTTP server, for photo-booth uploads), LOG_ALL=1 (log every request), WWW_DIR, RELAY (host:port), PORT, TLS_CERT, TLS_KEY, MOBILE_ASSETS_DIR (optional), LOG_DIR (default local/official/logs) */
import { existsSync, statSync, appendFileSync, renameSync, mkdirSync } from 'node:fs';
import { resolve, join, extname } from 'node:path';
import { clientAddress, trustedPeers } from './client-address.ts';

const www = resolve(process.env.WWW_DIR ?? 'local/official/www');
const relay = process.env.RELAY ?? '127.0.0.1:8463';
/** The game's HTTP port, for photo-booth uploads only. Unset: the booth cannot save. */
const gameHttp = process.env.GAME_HTTP;
const mobileDir = resolve(process.env.MOBILE_ASSETS_DIR ?? 'local/mobile-assets');
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

/** Hashed files under /assets/ never change (immutable, one year); everything else revalidates with a weak ETag (304 = a few hundred bytes). */
function serveFile(root: string, rel: string, immutable: boolean, req?: Request): Response {
  const file = resolve(join(root, rel));
  if (!file.startsWith(root + '/') || !existsSync(file) || !statSync(file).isFile()) return new Response('not found', { status: 404 });
  const type = MIME[extname(file)] ?? 'application/octet-stream';
  const hashed = immutable && /\/assets\/[^/]+-[A-Za-z0-9_-]{6,}\.[a-z0-9]+$/.test(file);
  if (hashed) return new Response(Bun.file(file), { headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' } });
  const st = statSync(file), etag = `W/"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const headers = { 'content-type': type, 'cache-control': 'no-cache', etag };
  if (req?.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(Bun.file(file), { headers });
}

const logDir = resolve(process.env.LOG_DIR ?? 'local/official/logs');
const LOG_CAP = 4 << 20;
function logLine(name: string, line: string) {
  try {
    mkdirSync(logDir, { recursive: true });
    const f = join(logDir, name);
    if (existsSync(f) && statSync(f).size > LOG_CAP) renameSync(f, f + '.1');
    appendFileSync(f, line + '\n');
  } catch { /* logging must never break serving */ }
}
const trusted = trustedPeers(process.env.TRUSTED_PROXY_CIDRS, 'none');
type Peers = { requestIP(r: Request): { address: string } | null };
const addressOf = (req: Request, srv: Peers) => clientAddress(srv.requestIP(req)?.address, req.headers.get('x-forwarded-for'), trusted);
const clientOf = (req: Request, srv: Peers) => addressOf(req, srv) ?? srv.requestIP(req)?.address ?? '?';
/** page loads, bundles, workers, config and socket upgrades (not every asset) */
const logAll = process.env.LOG_ALL === '1'; // every request (cache audits)
const logged = (p: string) => logAll || p === '/' || p.endsWith('.html') || /^\/assets\/(main|scene-worker|index)-[^/]+\.js$/.test(p) || p === '/config.json' || p === '/socket';

interface WsData { world?: string; client?: string; up?: WebSocket; queue: (string | ArrayBuffer | Uint8Array)[] }
const server = Bun.serve<WsData>({
  hostname: '0.0.0.0',
  port: Number(process.env.PORT ?? 8460),
  tls: { cert: Bun.file(process.env.TLS_CERT ?? 'local/official/tls/leaf.crt'), key: Bun.file(process.env.TLS_KEY ?? 'local/official/tls/leaf.key') },
  maxRequestBodySize: 1 << 20,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (logged(url.pathname)) logLine('access.log', `${new Date().toISOString()} ${clientOf(req, srv)} ${req.method} ${url.pathname}${url.search.length < 80 ? url.search : ''} ${(req.headers.get('user-agent') ?? '').slice(0, 160)}`);
    if (url.pathname === '/__diag' && req.method === 'POST') {
      const body = (await req.text()).slice(0, 16384).replace(/[\r\n]+/g, ' ');
      logLine('diag.log', `{"ts":"${new Date().toISOString()}","ip":"${clientOf(req, srv)}","d":${(() => { try { JSON.parse(body); return body; } catch { return JSON.stringify(body); } })()}}`);
      return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    }
    if (url.pathname === '/socket') return srv.upgrade(req, { data: { world: /^\d{1,5}$/.exec(url.searchParams.get('world') ?? '')?.[0], client: addressOf(req, srv), queue: [] } }) ? undefined : new Response('upgrade required', { status: 426 });
    if (url.pathname === '/config.json') {
      try {
        const body = await (await fetch(`http://${relay}/config.json`)).arrayBuffer(), etag = `W/"${Bun.hash(new Uint8Array(body)).toString(36)}"`;
        const headers = { 'content-type': 'application/json', 'cache-control': 'no-cache', etag };
        return req.headers.get('if-none-match') === etag ? new Response(null, { status: 304, headers }) : new Response(body, { headers });
      }
      catch { return new Response('relay unavailable', { status: 502 }); }
    }
    // Only the one-use photo-booth path is passed on; the game checks the token and the picture.
    if (gameHttp && /^\/photos\/capture\/[a-f0-9]{48}$/.test(url.pathname) && (req.method === 'GET' || req.method === 'POST')) {
      if (Number(req.headers.get('content-length') ?? 0) > 256 * 1024) return new Response('too large', { status: 413 });
      try {
        const upstream = await fetch(`http://${gameHttp}${url.pathname}`, { method: req.method, redirect: 'error', signal: AbortSignal.timeout(10_000),
          headers: req.method === 'POST' ? { 'content-type': req.headers.get('content-type') ?? '' } : {}, body: req.method === 'POST' ? await req.arrayBuffer() : undefined });
        return new Response(await upstream.arrayBuffer(), { status: upstream.status, headers: { 'content-type': upstream.headers.get('content-type') ?? 'text/plain', 'cache-control': 'no-store' } });
      } catch { return new Response('game unavailable', { status: 502 }); }
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('method not allowed', { status: 405 });
    let path = decodeURIComponent(url.pathname);
    if (path.startsWith('/mobile-assets/')) return serveFile(mobileDir, path.slice('/mobile-assets/'.length).split('/').pop() ?? '', false, req);
    if (path.endsWith('/')) path += 'index.html';
    return serveFile(www, path.slice(1), true, req);
  },
  websocket: {
    maxPayloadLength: 65536,
    open(ws) {
      const up = new WebSocket(`ws://${relay}/socket${ws.data.world ? `?world=${ws.data.world}` : ''}`, { headers: ws.data.client ? { 'x-forwarded-for': ws.data.client } : {} } as Bun.WebSocketOptions as never);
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
