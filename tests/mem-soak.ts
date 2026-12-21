/**
 * Long in-world soak for time-based memory growth (iPhone 17 Pro Max emulation, Playwright WebKit): logs in, then for SOAK_MIN minutes idles,
 * walks, turns the camera (touch drag), pinches and switches side-stone tabs, sampling every 10 s:
 *  - phys_footprint of this run's WebContent / GPU processes (`footprint`), and vmmap region totals at start / end;
 *  - page counters from an init script: live WebGL objects per kind, GL upload calls, canvases created / in the DOM, ImageBitmaps, object
 *    URLs, timers, rAF callbacks, DOM nodes, audio nodes, WebSocket messages, beacons; plus window.__memReport / the crumb sample.
 * usage: bun tests/mem-soak.ts [baseUrl] [--query=&lean=1] [--min=8] [--idle] [--json=local/soak.json]   env: WALK=east|west|north|south, EVERY=ms, VERBOSE=1
 * Not a device measurement (macOS has no jetsam); it shows what grows with time.
 */
import { webkit, devices, type Page } from 'playwright-core';
import { WEBKIT, BASE } from './helpers/login.ts';
import { writeFileSync } from 'node:fs';

const arg = (k: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const MIN = Number(arg('min') ?? 8), query = arg('query') ?? '', idle = process.argv.includes('--idle'), out = arg('json');
const sh = (cmd: string) => Bun.spawnSync(['sh', '-c', cmd]).stdout.toString();
const pids = () => { const m = new Map<number, string>(); for (const l of sh("ps -axo pid=,command= | grep 'ms-playwright/webkit-2388/com.apple.WebKit' | grep -v grep").split('\n')) { const r = /^\s*(\d+)\s+.*com\.apple\.WebKit\.(WebContent|GPU)\.xpc/.exec(l); if (r) m.set(Number(r[1]), r[2]); } return m; };
const fp = (pid: number) => { const r = /Footprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(sh(`footprint -p ${pid} 2>/dev/null | head -5`)); return r ? Number(r[1]) * (r[2] === 'GB' ? 1024 : r[2] === 'KB' ? 1 / 1024 : 1) : 0; };
const vm = (pid: number) => sh(`vmmap --summary ${pid} 2>/dev/null`).split('\n').filter(l => /^(IOAccelerator \(graphics\)|IOSurface|JS VM Reservations |WebKit Malloc |JS JIT|Physical footprint:|CoreAnimation|DefaultMallocZone)/.test(l)).map(l => l.replace(/\s+/g, ' ').slice(0, 100));

/** page instrumentation (runs before the app): counts, never changes behaviour */
function instrument() {
  const c: Record<string, number> = {}; const inc = (k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };
  (window as any).__soak = c;
  const G = WebGL2RenderingContext.prototype as any;
  for (const kind of ['Texture', 'Buffer', 'Framebuffer', 'Renderbuffer', 'VertexArray', 'Program', 'Shader', 'Query', 'Sampler']) {
    const cr = G['create' + kind], del = G['delete' + kind];
    if (cr) G['create' + kind] = function (...a: unknown[]) { inc('gl.' + kind); return cr.apply(this, a); };
    if (del) G['delete' + kind] = function (o: unknown, ...a: unknown[]) { if (o) inc('gl.' + kind, -1); return del.call(this, o, ...a); };
  }
  for (const f of ['bufferData', 'bufferSubData', 'texImage2D', 'texSubImage2D', 'texImage3D', 'texSubImage3D', 'texStorage2D', 'texStorage3D', 'generateMipmap', 'readPixels', 'drawArrays', 'drawElements']) {
    const o = G[f]; if (o) G[f] = function (...a: unknown[]) { inc('call.' + f); if (f === 'bufferData' && typeof a[1] === 'object' && a[1]) inc('bytes.bufferData', (a[1] as ArrayBufferView).byteLength ?? 0); if (f === 'bufferData' && typeof a[1] === 'number') inc('bytes.bufferData', a[1]); return o.apply(this, a); };
  }
  const ce = Document.prototype.createElement;
  Document.prototype.createElement = function (this: Document, tag: string, ...r: unknown[]) { if (String(tag).toLowerCase() === 'canvas') inc('canvas.created'); return (ce as any).call(this, tag, ...r); } as any;
  if ((window as any).OffscreenCanvas) { const O = (window as any).OffscreenCanvas; (window as any).OffscreenCanvas = function (w: number, h: number) { inc('offscreen.created'); return new O(w, h); }; (window as any).OffscreenCanvas.prototype = O.prototype; }
  const cib = window.createImageBitmap; (window as any).createImageBitmap = (...a: unknown[]) => { inc('imageBitmap.created'); return (cib as any)(...a); };
  const ibc = ImageBitmap.prototype.close; ImageBitmap.prototype.close = function () { inc('imageBitmap.closed'); return ibc.call(this); };
  const cou = URL.createObjectURL, rou = URL.revokeObjectURL; URL.createObjectURL = (o: Blob | MediaSource) => { inc('objectURL.live'); return cou(o); }; URL.revokeObjectURL = (u: string) => { inc('objectURL.live', -1); return rou(u); };
  const si = window.setInterval, ci = window.clearInterval, live = new Set<number>();
  (window as any).setInterval = (...a: any[]) => { const id = (si as any)(...a); live.add(id); return id; }; (window as any).clearInterval = (id: number) => { live.delete(id); return ci(id); };
  const st = window.setTimeout; (window as any).setTimeout = (...a: any[]) => { inc('timeout.calls'); return (st as any)(...a); };
  const raf = window.requestAnimationFrame; (window as any).requestAnimationFrame = (cb: FrameRequestCallback) => { inc('raf.calls'); return raf(cb); };
  const AC = (window as any).AudioContext; if (AC) { const P = AC.prototype; for (const f of ['createBufferSource', 'createGain', 'createBuffer', 'decodeAudioData']) { const o = P[f]; if (o) P[f] = function (...a: unknown[]) { inc('audio.' + f); return o.apply(this, a); }; } }
  const WS = WebSocket.prototype as any, add = WS.addEventListener; WS.addEventListener = function (t: string, l: any, ...r: unknown[]) { if (t === 'message') return add.call(this, t, (e: MessageEvent) => { inc('ws.messages'); inc('ws.bytes', (e.data as ArrayBuffer)?.byteLength ?? 0); return typeof l === 'function' ? l(e) : l.handleEvent(e); }, ...r); return add.call(this, t, l, ...r); };
  const sb = navigator.sendBeacon?.bind(navigator); if (sb) (navigator as any).sendBeacon = (u: string, d?: BodyInit) => { inc('beacons'); return sb(u, d); };
  const pm = Worker.prototype.postMessage; Worker.prototype.postMessage = function (this: Worker, m: unknown, t?: any) { inc('worker.posts'); return (pm as any).call(this, m, t); };
  (window as any).__soakSnap = () => ({ ...c, intervals: live.size, dom: document.getElementsByTagName('*').length, canvases: document.querySelectorAll('canvas').length,
    canvasPx: [...document.querySelectorAll('canvas')].reduce((s, x) => s + x.width * x.height, 0), images: document.images.length });
}

const before = pids();
const b = await webkit.launch({ executablePath: WEBKIT });
const ctx = await b.newContext({ ...devices['iPhone 17 Pro Max'], ignoreHTTPSErrors: true });
await ctx.addInitScript(instrument);
const p: Page = await ctx.newPage();
await p.goto('about:blank');
const mine = [...pids()].filter(([pid]) => !before.has(pid)), web = mine.find(x => x[1] === 'WebContent')?.[0] ?? 0, gpu = mine.find(x => x[1] === 'GPU')?.[0] ?? 0;
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/favicon|manifest/.test(m.text())) errors.push(m.text()); });
await p.goto(BASE + '?debug&directlogin=1' + query);
await p.waitForFunction(() => document.getElementById('status')!.textContent!.startsWith('ready'), null, { timeout: 120000 });
await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
await p.waitForTimeout(800);
const f = await p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / ui.canvas.width }; });
const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
await p.touchscreen.tap(cx, cy + 56 * f.k); await p.waitForTimeout(300);
const kb = await p.locator('[data-hot="keyboard"]').boundingBox(); if (kb) { await p.touchscreen.tap(kb.x + kb.width / 2, kb.y + kb.height / 2); await p.waitForTimeout(250); }
await p.keyboard.type('soak' + Math.floor(Math.random() * 1e6)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.evaluate(() => (window as any).__mobile?.keyboard?.hide());
await p.touchscreen.tap(cx, cy + 149 * f.k);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 120000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 120000 });
await p.waitForTimeout(8000);
const vm0 = { web: vm(web), gpu: vm(gpu) };

const touch = (steps: { t: string; id: number; x: number; y: number }[]) => p.evaluate(async steps => { for (const s of steps) { (document.elementFromPoint(s.x, s.y) ?? document.body).dispatchEvent(new PointerEvent('pointer' + s.t, { pointerId: s.id, pointerType: 'touch', isPrimary: s.id === 1, clientX: s.x, clientY: s.y, bubbles: true, cancelable: true, composed: true, buttons: s.t === 'up' ? 0 : 1 })); await new Promise(r => setTimeout(r, 20)); } }, steps);
const vp = p.viewportSize()!, c = { x: vp.width / 2, y: vp.height * 0.42 };
let step = 0;
async function act() {
  if (process.env.WALK) { step++; const [dx, dy] = process.env.WALK === 'north' ? [0, 4] : process.env.WALK === 'west' ? [-4, 0] : process.env.WALK === 'south' ? [0, -4] : [4, 0]; await p.evaluate(([dx, dy]) => { const s = (window as any).__session, w = s.world; s.walk(w.x + dx, w.y + dy); }, [dx, dy]); return; } // WALK=east|west|north|south: cross squares steadily
  const k = step++ % 6;
  if (k === 0) await p.evaluate(() => { const s = (window as any).__session, w = s.world; s.walk(w.x + (Math.random() < 0.5 ? -3 : 3), w.y + (Math.random() < 0.5 ? -3 : 3)); });
  if (k === 1) await touch([{ t: 'down', id: 1, x: c.x - 60, y: c.y }, ...[1, 2, 3, 4, 5, 6].map(i => ({ t: 'move', id: 1, x: c.x - 60 + i * 20, y: c.y + i * 4 })), { t: 'up', id: 1, x: c.x + 60, y: c.y + 24 }]);
  if (k === 2) await touch([{ t: 'down', id: 1, x: c.x - 30, y: c.y }, { t: 'down', id: 2, x: c.x + 30, y: c.y }, { t: 'move', id: 1, x: c.x - 80, y: c.y }, { t: 'move', id: 2, x: c.x + 80, y: c.y }, { t: 'up', id: 1, x: c.x - 80, y: c.y }, { t: 'up', id: 2, x: c.x + 80, y: c.y }]);
  if (k === 3 || k === 5) { const stones = await p.locator('[data-stone]').all(); const s = stones[(step * 7) % Math.max(1, stones.length)]; const r = await s?.boundingBox().catch(() => null); if (r) await touch([{ t: 'down', id: 1, x: r.x + r.width / 2, y: r.y + r.height / 2 }, { t: 'up', id: 1, x: r.x + r.width / 2, y: r.y + r.height / 2 }]); }
  if (k === 4) await touch([{ t: 'down', id: 1, x: c.x + 50, y: c.y }, ...[1, 2, 3, 4].map(i => ({ t: 'move', id: 1, x: c.x + 50 - i * 25, y: c.y - i * 6 })), { t: 'up', id: 1, x: c.x - 50, y: c.y - 24 }]);
}
const samples: Record<string, unknown>[] = [];
const t0 = Date.now(), end = t0 + MIN * 60000;
let lastRaf = 0;
while (Date.now() < end) {
  const tick = Date.now();
  if (!idle) for (let i = 0; i < 3; i++) { await act().catch(() => {}); await p.waitForTimeout(800); }
  const page = await p.evaluate(async () => { const w = window as any, full = await w.__memReportFull?.().catch(() => null), a = w.__audio; return { soak: w.__soakSnap(), mem: w.__memReport?.().mb, sq: w.__scene?.loadedSquares?.().length, workers: full?.workers?.map((x: any) => x && { pool: Math.round((x.vertexPool?.bytes ?? 0) / 1048576), caches: x.caches, groups: x.groups }), audio: a ? { state: a.output?.state, chunks: a.output?.chunks, music: a.music?.current ?? a.currentTrack ?? null } : null, pos: w.__session ? [w.__session.world.x, w.__session.world.y] : null, stream: w.__view?.stream?.stats?.lastEvent }; }).catch(e => ({ err: String(e) }));
  const s = { t: Math.round((Date.now() - t0) / 1000), web: Math.round(fp(web)), gpu: Math.round(fp(gpu)), ...page } as Record<string, any>;
  const raf = s.soak?.['raf.calls'] ?? 0; s.rafPerSec = Math.round((raf - lastRaf) / 10); lastRaf = raf;
  samples.push(s);
  const g = s.soak ?? {};
  if (process.env.VERBOSE) console.log(`   detail pos ${JSON.stringify(s.pos)} workers ${JSON.stringify(s.workers)} audio ${JSON.stringify(s.audio)} stream ${s.stream}`);
  console.log(`t=${s.t}s web ${s.web} gpu ${s.gpu} MB | est ${s.mem?.gpu} | sq ${s.sq} | gl tex ${g['gl.Texture']} buf ${g['gl.Buffer']} vao ${g['gl.VertexArray']} fbo ${g['gl.Framebuffer']} | bufferData ${g['call.bufferData']} (${Math.round((g['bytes.bufferData'] ?? 0) / 1048576)} MB) texSub2D ${g['call.texSubImage2D']} texImg2D ${g['call.texImage2D']} | canvas ${g.canvases}/${g['canvas.created']} px ${(g.canvasPx / 1e6).toFixed(1)}M | dom ${g.dom} | ib ${g['imageBitmap.created'] ?? 0}/${g['imageBitmap.closed'] ?? 0} | url ${g['objectURL.live'] ?? 0} | int ${g.intervals} | raf/s ${s.rafPerSec} | audio src ${g['audio.createBufferSource'] ?? 0} | ws ${g['ws.messages'] ?? 0} | beacons ${g.beacons ?? 0}`);
  await p.waitForTimeout(Math.max(0, Number(process.env.EVERY ?? 10000) - (Date.now() - tick)));
}
const vm1 = { web: vm(web), gpu: vm(gpu) };
console.log('vmmap start WebContent:\n  ' + vm0.web.join('\n  ') + '\nvmmap end WebContent:\n  ' + vm1.web.join('\n  '));
console.log('vmmap start GPU:\n  ' + vm0.gpu.join('\n  ') + '\nvmmap end GPU:\n  ' + vm1.gpu.join('\n  '));
const first = samples[0] as any, last = samples[samples.length - 1] as any;
console.log(`growth over ${last.t - first.t}s: WebContent ${first.web} -> ${last.web} MB, GPU ${first.gpu} -> ${last.gpu} MB; ${errors.length} page errors ${errors.slice(0, 3).join(' | ')}`);
if (out) writeFileSync(out, JSON.stringify({ query, idle, samples, vm0, vm1, errors }, null, 1));
await p.screenshot({ path: 'local/mem-soak.png' });
await b.close();
process.exit(0);
