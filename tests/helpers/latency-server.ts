/**
 * Static server for a built client plus a /socket proxy that delays every WebSocket message by half a round trip each way (order kept),
 * so loading measurements on a loopback stack show the request waterfalls a phone on Wi-Fi sees. Fixed upstream (a local relay) only.
 */
import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function serveWithLatency(o: { dist: string; relay: string; port: number; rtt: number }) {
  const root = resolve(o.dist), half = o.rtt / 2;
  interface Data { up?: WebSocket; queue: (string | Uint8Array)[] }
  // one FIFO per direction and socket: timers of equal delay fire in order, zero delay sends at once
  const later = (f: () => void) => { if (half > 0) setTimeout(f, half); else f(); };
  return Bun.serve<Data>({
    hostname: '127.0.0.1', port: o.port,
    async fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname === '/socket') return srv.upgrade(req, { data: { queue: [] } }) ? undefined : new Response('upgrade required', { status: 426 });
      if (url.pathname === '/config.json') return new Response(await (await fetch(`http://${o.relay}/config.json`)).arrayBuffer(), { headers: { 'content-type': 'application/json' } });
      const file = join(root, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname));
      if (!file.startsWith(root + '/') || !existsSync(file) || !statSync(file).isFile()) return new Response(Bun.file(join(root, 'index.html'))); // like vite preview
      return new Response(Bun.file(file));
    },
    websocket: {
      maxPayloadLength: 1 << 20,
      open(ws) {
        const up = ws.data.up = new WebSocket(`ws://${o.relay}/socket`); up.binaryType = 'arraybuffer';
        up.onopen = () => { for (const q of ws.data.queue.splice(0)) up.send(q); };
        up.onmessage = e => { const b = new Uint8Array(e.data as ArrayBuffer); later(() => { try { ws.sendBinary(b); } catch { /* client gone */ } }); };
        up.onclose = up.onerror = () => later(() => { try { ws.close(); } catch { /* closed */ } });
      },
      message(ws, m) {
        const b = typeof m === 'string' ? m : new Uint8Array(m);
        later(() => { const up = ws.data.up!; if (up.readyState === WebSocket.OPEN) up.send(b); else if (up.readyState === WebSocket.CONNECTING) ws.data.queue.push(b); });
      },
      close(ws) { try { ws.data.up?.close(); } catch { /* closed */ } },
    },
  });
}
