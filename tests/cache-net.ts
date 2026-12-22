/**
 * Network audit of the persistent cache (docs/CACHE.md): bytes and request counts of a cold load, a warm reload and optionally a reload
 * after one group's CRC changed, in one browser context (IndexedDB persists across its pages).
 * usage: bun tests/cache-net.ts [baseUrl] [--mobile] [--world] [--json]   BASE=https://127.0.0.1:59853/
 * HTTP: every request of the page and its workers with its transfer size (headers + body, from Playwright's request.sizes()), its URL and
 * whether it came from the HTTP cache (not requested at all = not counted). WebSocket: JS5 sockets (first frame = handshake 15) vs game
 * sockets, frames and bytes each way. Prints one table row per phase; with --json also a machine-readable summary (used by the flows).
 */
import { webkit, type BrowserContext, type Page } from 'playwright-core';
import { homedir, tmpdir } from 'node:os';
import { mkdtempSync, rmSync, existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const WEBKIT = process.env.WEBKIT ?? `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh`;
export interface Net { http: { url: string; bytes: number; status: number }[]; js5: { frames: number; rx: number; tx: number; sockets: number; requests: number; list: string[] }; game: { rx: number; tx: number }; stats?: any }
export const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

/** Attaches network accounting to `p`; `done()` returns the totals (call after the page settled). */
export function track(p: Page): () => Net {
  const net: Net = { http: [], js5: { frames: 0, rx: 0, tx: 0, sockets: 0, requests: 0, list: [] }, game: { rx: 0, tx: 0 } };
  const pending: Promise<void>[] = [];
  p.on('requestfinished', req => {
    pending.push((async () => {
      let bytes = 0; try { const s = await req.sizes(); bytes = s.requestHeadersSize + s.requestBodySize + s.responseHeadersSize + s.responseBodySize; } catch { /* closed */ }
      const res = await req.response().catch(() => null);
      net.http.push({ url: req.url().replace(/^https?:\/\/[^/]+/, ''), bytes, status: res?.status() ?? 0 });
    })());
  });
  p.on('websocket', ws => {
    let kind: 'js5' | 'game' | undefined;
    const kindOf = (data: string | Buffer) => { if (kind) return; const b = typeof data === 'string' ? Buffer.from(data) : data; kind = b.length === 5 && b[0] === 15 ? 'js5' : 'game'; if (kind === 'js5') net.js5.sockets++; };
    ws.on('framesent', f => { kindOf(f.payload); const n = (typeof f.payload === 'string' ? Buffer.byteLength(f.payload) : f.payload.length); if (kind === 'js5') { net.js5.tx += n; if (n === 4) { net.js5.requests++; const b = Buffer.from(f.payload as Buffer); net.js5.list.push(`${b[1]}:${(b[2] << 8) | b[3]}`); } } else net.game.tx += n; });
    ws.on('framereceived', f => { kindOf(f.payload); const n = (typeof f.payload === 'string' ? Buffer.byteLength(f.payload) : f.payload.length); if (kind === 'js5') { net.js5.rx += n; net.js5.frames++; } else net.game.rx += n; });
  });
  return () => net;
}
/** Server-side truth (the proxy run with LOG_ALL=1 writes every request to ACCESS_LOG): requests the server answered since `offset`, sizes from WWW_DIR. */
export function serverSince(offset: number): { next: number; requests: number; bytes: number; paths: string[] } {
  const log = process.env.ACCESS_LOG, www = process.env.WWW_DIR;
  if (!log || !existsSync(log)) return { next: 0, requests: 0, bytes: 0, paths: [] };
  const text = readFileSync(log, 'utf8'), lines = text.slice(offset).split('\n').filter(Boolean); let bytes = 0; const paths: string[] = [];
  for (const l of lines) {
    const m = / (GET|HEAD) (\S+) /.exec(l); if (!m || m[2] === '/socket') continue;
    const path = m[2].split('?')[0]; paths.push(path); const f = www ? join(www, path === '/' ? 'index.html' : path.slice(1)) : ''; bytes += f && existsSync(f) && statSync(f).isFile() ? statSync(f).size : path === '/config.json' ? 3400 : 0;
  }
  return { next: text.length, requests: paths.length, bytes, paths };
}
export const httpBytes = (n: Net) => n.http.reduce((a, r) => a + r.bytes, 0);

export interface Phase { name: string; net: Net; ms: number; server?: ReturnType<typeof serverSince> }
let logOffset = -1;
/** Opens `url` in a new page of `ctx`, waits for the login screen (and optionally a world), returns the accounted traffic. */
export async function loadPhase(ctx: BrowserContext, url: string, name: string, opts: { world?: boolean; settleMs?: number } = {}): Promise<Phase> {
  const p = await ctx.newPage();
  const done = track(p);
  if (logOffset < 0) logOffset = serverSince(0).next; const before = logOffset;
  const t0 = Date.now();
  await p.goto(url);
  await p.waitForFunction(() => document.getElementById('status')?.textContent === 'ready', null, { timeout: 120000 });
  await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
  if (opts.world) {
    await p.waitForTimeout(1500); // the login box accepts input a moment after the first frame
    // the game frame is the widest canvas (tools/official-check.ts: other overlay canvases exist on https pages)
    const r = await p.evaluate(() => { const cs = [...document.querySelectorAll('canvas')].map(c => c.getBoundingClientRect()).filter(x => x.width > 400); const x = cs[cs.length - 1]; return { x: x.left, y: x.top, w: x.width, h: x.height }; });
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    await p.mouse.click(cx, cy + 56); await p.keyboard.type('c' + Math.floor(Math.random() * 1e6)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(cx, cy + 149);
    await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 120000 });
    await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 120000 });
  }
  await p.waitForTimeout(opts.settleMs ?? 2500); // the store's batched writes (200 ms) and trailing responses
  const net = done();
  await Promise.allSettled([p.waitForTimeout(300)]);
  net.stats = await p.evaluate(() => { const r = (window as any).__js5; return { repo: r?.stats, store: r?.storeStats }; }).catch(() => undefined);
  const ms = Date.now() - t0;
  await p.close();
  const server = serverSince(before); logOffset = server.next;
  return { name, net, ms, server };
}
export const fmt = (n: number) => n >= 1048576 ? (n / 1048576).toFixed(2) + ' MB' : n >= 1024 ? (n / 1024).toFixed(1) + ' kB' : n + ' B';
export function row(ph: Phase) {
  const n = ph.net;
  return `${ph.name.padEnd(18)} http ${String(n.http.length).padStart(3)} req ${fmt(httpBytes(n)).padStart(9)} | js5 ${String(n.js5.requests).padStart(5)} req ${fmt(n.js5.rx).padStart(9)} rx ${fmt(n.js5.tx).padStart(8)} tx | game ${fmt(n.game.rx)} rx | server ${ph.server?.requests ?? '?'} req ${fmt(ph.server?.bytes ?? 0)} | ${(ph.ms / 1000).toFixed(1)}s | store ${JSON.stringify(n.stats?.store ?? {})} repo ${JSON.stringify(n.stats?.repo ?? {})}`;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const base = args.find(a => /^https?:\/\//.test(a)) ?? process.env.BASE ?? 'https://127.0.0.1:59853/';
  const mobile = args.includes('--mobile'), world = args.includes('--world');
  // a persistent profile: ephemeral WebKit contexts have no OPFS (like Safari Private Browsing), so they exercise the IndexedDB fallback
  const profile = args.includes('--ephemeral') ? undefined : mkdtempSync(join(tmpdir(), 'cache-net-'));
  const opts = mobile
    ? { ignoreHTTPSErrors: true, viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true, userAgent: MOBILE_UA }
    : { ignoreHTTPSErrors: true, viewport: { width: 1024, height: 768 } };
  const b = profile ? undefined : await webkit.launch({ executablePath: WEBKIT });
  const ctx = profile ? await webkit.launchPersistentContext(profile, { executablePath: WEBKIT, ...opts }) : await b!.newContext(opts);
  const url = base + (base.includes('?') ? '&' : '?') + 'debug' + (world ? '&directlogin=1' : '') + (mobile ? '&mobile=1' : ''), coldUrl = url + '&clearcache=1';
  const phases: Phase[] = [];
  for (const name of ['cold', 'warm reload', 'warm reload 2']) {
    const ph = await loadPhase(ctx, name === 'cold' ? coldUrl : url, name, { world });
    phases.push(ph); console.log(row(ph));
    if (args.includes('--js5') && ph.net.js5.requests < 200) console.log('    js5 requests', ph.net.js5.list.join(' '));
    if (args.includes('--urls')) for (const r of ph.net.http) console.log('   ', r.status, fmt(r.bytes).padStart(9), r.url);
  }
  if (args.includes('--json')) console.log(JSON.stringify(phases.map(p => ({ name: p.name, http: p.net.http.length, httpBytes: httpBytes(p.net), js5: p.net.js5, game: p.net.game }))));
  await (b ?? ctx).close();
  if (profile) rmSync(profile, { recursive: true, force: true });
}
