/**
 * In-world frame-cost benchmark in busy places. usage: bun tests/fps.ts [url] [--mobile] [--chromium] [--profile] [--places=ge,varrock]
 *   [--extra=40] [--seconds=8] [--teleports=0] [--label=x] [--json=file]
 * Per place (teleported to, plus `extra` fake walking actors cloned on the client) it prints, over `seconds` of wall clock:
 *  - frame interval p50 / p95 / max (vsync bound, so only shows misses),
 *  - main-thread busy time inside rAF callbacks per frame p50 / p95 / max (the number that moves with code changes),
 *  - the same broken down by scene render / actor update / interface paint,
 *  - GL uploads per second and KB per second.
 * --teleports=N then loops N teleports and prints worst frames and memory after each round.
 * --profile (with --chromium) writes a CPU profile per place to local/perf/<label>-<place>.cpuprofile and prints the top self-time functions.
 * Fresh account each run (directlogin); needs the scratch stack (tools/demo.sh). Numbers are machine / load dependent: repeat runs.
 */
import { webkit, chromium, devices, type Page } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { loadavg, homedir } from 'node:os';
import { BASE, WEBKIT, watch, errors, enterWorld } from './helpers/login.ts';

const arg = (k: string, d = '') => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const has = (k: string) => process.argv.includes(`--${k}`);
const mobile = has('mobile'), useChromium = has('chromium'), profile = has('profile') && useChromium;
const seconds = Number(arg('seconds', '8')), extra = Number(arg('extra', '40')), teleports = Number(arg('teleports', '0')), label = arg('label', 'run');
const PLACES: Record<string, [number, number]> = { ge: [3165, 3487], varrock: [3213, 3424], lumbridge: [3222, 3222], falador: [2964, 3378], camelot: [2757, 3477], edgeville: [3093, 3493], draynor: [3093, 3248] };
const places = arg('places', 'ge,varrock').split(',').filter(n => n in PLACES);

/** page side: rAF callback time per frame, a few methods timed, GL upload counter. Behaviour is unchanged. */
function instrument() {
  const P: any = (window as any).__fps = { on: false, frames: new Map<number, Record<string, number>>(), up: 0, upBytes: 0 };
  const raf = window.requestAnimationFrame.bind(window);
  let cur: Record<string, number> | undefined;
  window.requestAnimationFrame = (cb: FrameRequestCallback) => raf(t => {
    if (!P.on) return cb(t);
    let f = P.frames.get(t); if (!f) P.frames.set(t, f = { busy: 0 });
    cur = f; const a = performance.now(); try { cb(t); } finally { f.busy += performance.now() - a; cur = undefined; }
  });
  const G = WebGL2RenderingContext.prototype as any;
  for (const n of ['bufferData', 'bufferSubData']) { const o = G[n]; G[n] = function (...a: any[]) { if (P.on) { P.up++; const d = a[n === 'bufferData' ? 1 : 2]; P.upBytes += typeof d === 'number' ? d : a.length > 4 ? a[4] * d.BYTES_PER_ELEMENT : d?.byteLength ?? 0; } return o.apply(this, a); }; }
  const wrap = (o: any, m: string, k: string) => { const f = o?.[m]; if (!f || f.__w) return; const w: any = function (this: any, ...a: any[]) { if (!cur) return f.apply(this, a); const t = performance.now(); try { return f.apply(this, a); } finally { cur![k] = (cur![k] ?? 0) + performance.now() - t; } }; w.__w = 1; o[m] = w; };
  setInterval(() => { const w = window as any, s = w.__scene, v = w.__view; wrap(s, 'render', 'render'); wrap(s?.actors, 'setActors', 'actors.set'); wrap(s?.actors, 'draw', 'actors.draw'); wrap(v?.ui, 'paint', 'ui'); }, 200);
}

/** `n` extra players / NPCs around the local player, half of them pacing (client side only). */
const crowd = (p: Page, n: number) => p.evaluate(n => {
  const w = window as any, v = w.__view; v.__list ??= v.actorList.bind(v);
  const list = () => {
    const out = v.__list(), me = v.session.world, self = out.find((a: any) => a.id === 'self'), step = Math.floor(performance.now() / 600);
    for (let i = 0; i < n; i++) {
      const walking = i % 2 === 0, x = me.x - 7 + (i % 8) * 2 + (walking ? [0, 1, 2, 1][(step + i) % 4] : 0), y = me.y - 5 + Math.floor(i / 8) * 2;
      out.push(i % 4 === 3 && self ? { ...self, id: 'crowd' + i, x, y, local: false, moves: undefined, animation: null }
        : { id: 'crowd' + i, kind: 'npc', x, y, plane: me.plane, npcId: [0, 1, 2, 3, 4, 5, 7, 278][i % 8], animation: null });
    }
    return out;
  };
  v.actorList = list; v.scene.setActorProvider(list);
}, n);

const pct = (s: number[], q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0;
const summary = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return { p50: +pct(s, .5).toFixed(2), p95: +pct(s, .95).toFixed(2), max: +pct(s, 1).toFixed(1), mean: +(s.reduce((a, b) => a + b, 0) / (s.length || 1)).toFixed(2) }; };

async function sample(p: Page, ms: number) {
  await p.evaluate(() => { const P = (window as any).__fps; P.frames.clear(); P.up = P.upBytes = 0; P.on = true; });
  await p.waitForTimeout(ms);
  const r = await p.evaluate(() => { const P = (window as any).__fps; P.on = false; return { frames: [...P.frames] as [number, Record<string, number>][], up: P.up, upBytes: P.upBytes }; });
  const f = r.frames, dts = f.slice(1).map((x, i) => x[0] - f[i][0]), span = f.length > 1 ? f[f.length - 1][0] - f[0][0] : 1;
  const part = (k: string) => summary(f.map(x => x[1][k] ?? 0));
  return { fps: +(dts.length / span * 1000).toFixed(1), dt: summary(dts), busy: part('busy'), render: part('render'), actorsSet: part('actors.set'), actorsDraw: part('actors.draw'), ui: part('ui'), upS: Math.round(r.up / span * 1000), upKBs: Math.round(r.upBytes / span) };
}
const fmt = (x: { p50: number; p95: number; max: number; mean: number }) => `${x.mean}/${x.p50}/${x.p95}/${x.max}`;
const show = (name: string, r: Awaited<ReturnType<typeof sample>>) => console.log(`${name.padEnd(18)} fps=${r.fps} dt p95=${r.dt.p95} max=${r.dt.max} | ms mean/p50/p95/max: busy ${fmt(r.busy)} render ${fmt(r.render)} actors.set ${fmt(r.actorsSet)} actors.draw ${fmt(r.actorsDraw)} ui ${fmt(r.ui)} | up ${r.upS}/s ${r.upKBs} KB/s`);
const tele = (p: Page, x: number, y: number) => p.evaluate(([x, y]) => (window as any).__session.command(`tele ${x} ${y}`), [x, y]);
const settle = async (p: Page) => { await p.waitForFunction(() => { const w = window as any; return w.__stream && !w.__view.scene.frozen && !w.__stream.missingNear?.(16); }, null, { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(5000); };

// macOS: physical footprint of this run's WebKit content / GPU processes (memory growth over teleports)
const webkitPids = () => new Map(Bun.spawnSync(['ps', '-axo', 'pid=,command=']).stdout.toString().split('\n').flatMap(l => { const r = /^\s*(\d+)\s+.*ms-playwright\/webkit.*com\.apple\.WebKit\.(WebContent|GPU)/.exec(l); return r ? [[Number(r[1]), r[2]] as const] : []; }));
const others = webkitPids();
const footprint = () => [...webkitPids()].filter(([pid]) => !others.has(pid)).map(([pid, kind]) => { const r = /Footprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(Bun.spawnSync(['footprint', '-p', String(pid)]).stdout.toString()); return r ? `${kind} ${Math.round(Number(r[1]) * (r[2] === 'GB' ? 1024 : r[2] === 'KB' ? 1 / 1024 : 1))}` : ''; }).filter(Boolean).join(' ');
const b = useChromium ? await chromium.launch({ executablePath: process.env.CHROMIUM ?? `${homedir()}/Library/Caches/ms-playwright/chromium-1255/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }) : await webkit.launch({ executablePath: WEBKIT });
const ctx = await b.newContext(mobile ? { ...devices['iPhone 17 Pro Max'] } : { viewport: { width: 1280, height: 800 } });
await ctx.addInitScript(instrument);
const p = await ctx.newPage(); watch(p);
p.on('console', m => { if (/scene worker|square .* failed|timed out/.test(m.text())) console.log('console:', m.text().slice(0, 600)); });
await p.goto(BASE + '?debug&directlogin=1&nosw');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
if (mobile) {
  await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 60000 }).catch(() => {});
  await p.evaluate(n => (window as any).__login.onLoginRequest(n, 'secret12', 'world'), 'f' + Math.floor(Math.random() * 1e7).toString(36));
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 90000 });
} else await enterWorld(p, 'f' + Math.floor(Math.random() * 1e7).toString(36));
const out: any = { label, mobile, browser: useChromium ? 'chromium' : 'webkit', load: loadavg()[0], places: {} };
console.log(`${label}: ${out.browser}${mobile ? ' phone' : ' desktop'} load ${loadavg()[0].toFixed(1)}`, await p.evaluate(() => [...document.querySelectorAll('canvas')].filter(c => c.style.display !== 'none').map(c => `${c.width}x${c.height}`).slice(0, 2).join(' ')));
for (const name of places) {
  await tele(p, ...PLACES[name]); await settle(p); await crowd(p, extra); await p.waitForTimeout(6000);
  let cdp: any;
  if (profile) { cdp = await ctx.newCDPSession(p); await cdp.send('Profiler.enable'); await cdp.send('Profiler.setSamplingInterval', { interval: 200 }); await cdp.send('Profiler.start'); }
  const r = await sample(p, seconds * 1000);
  if (cdp) {
    const { profile: prof } = await cdp.send('Profiler.stop'); mkdirSync('local/perf', { recursive: true }); writeFileSync(`local/perf/${label}-${name}.cpuprofile`, JSON.stringify(prof));
    const byId = new Map<number, any>(prof.nodes.map((n: any) => [n.id, n])), self = new Map<string, number>(); let total = 0;
    prof.samples.forEach((id: number, i: number) => { const f = byId.get(id).callFrame, k = `${f.functionName || '(anon)'} ${f.url.split('/').pop()}:${f.lineNumber}:${f.columnNumber}`, dt = prof.timeDeltas[i]; self.set(k, (self.get(k) ?? 0) + dt); total += dt; });
    console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `   ${(100 * v / total).toFixed(1).padStart(5)}% ${k}`).join('\n'));
  }
  show(name, r); out.places[name] = r;
  await p.screenshot({ path: `local/perf/${label}-${name}${mobile ? '-m' : ''}.png` }).catch(() => {});
}
if (teleports) {
  await crowd(p, 0);
  const tour = ['lumbridge', 'varrock', 'camelot', 'edgeville', 'draynor', 'falador'];
  for (let i = 0; i < teleports; i++) {
    const name = tour[i % tour.length];
    await p.evaluate(() => { const P = (window as any).__fps; P.frames.clear(); P.on = true; });
    const ws = () => p.evaluate(() => ({ ...(window as any).__scene.workerStats }) as Record<string, number>), before = await ws(), [x, y] = PLACES[name];
    // ready = the player has arrived, the held picture is released and no ground within 16 tiles is missing
    const t0 = Date.now(); await tele(p, x, y);
    await p.waitForFunction(([x, y]) => { const w = window as any, me = w.__session.world; return Math.abs(me.x - x) + Math.abs(me.y - y) < 4; }, [x, y]);
    await p.waitForTimeout(50); await p.waitForFunction(() => { const w = window as any; return !w.__view.scene.frozen && !w.__stream.missingNear(16); }, null, { timeout: 60000, polling: 'raf' }).catch(async () => console.log('NOT READY', name, await p.evaluate(() => { const w = window as any; return JSON.stringify({ frozen: w.__view.scene.frozen, missing: w.__stream.missingNear(16), at: [w.__session.world.x, w.__session.world.y], gate: w.__view.gate.stats, stream: w.__stream.stats, squares: w.__view.scene.loadedSquares() }); }))); const took = Date.now() - t0;
    await p.waitForTimeout(3000); const after = await ws(), work = Object.fromEntries(Object.entries(after).map(([k, v]) => [k, Math.round(v - (before[k] ?? 0))]).filter(([, v]) => v));
    const r = await p.evaluate(() => { const P = (window as any).__fps; P.on = false; const t = [...P.frames.keys()] as number[], busy = [...P.frames.values()].map((f: any) => f.busy); const w = window as any, m = w.__memReport?.(), s = w.__scene.memory(); return { gap: Math.max(0, ...t.slice(1).map((x, i) => x - t[i])), busy: Math.max(0, ...busy), gpu: m?.mb.gpu, batches: s.batches, squares: s.squares, vertexMB: Math.round(s.vertexBytes / 1e6) }; });
    console.log(`tele ${i} ${name.padEnd(10)} ready ${took} ms, worst gap ${r.gap.toFixed(0)} ms, worst busy ${r.busy.toFixed(0)} ms, gpu ${r.gpu} MB squares ${r.squares} vertex ${r.vertexMB} MB ${JSON.stringify(work)}${useChromium ? '' : ` | footprint MB: ${footprint()}`}`);
    (out.teleports ??= []).push({ name, took, ...r });
  }
}
if (errors.length) console.log('page errors:', errors.slice(0, 3));
if (arg('json')) writeFileSync(arg('json'), JSON.stringify(out, null, 1));
await b.close();
process.exit(0);
