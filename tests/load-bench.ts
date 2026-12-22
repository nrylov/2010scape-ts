/**
 * Loading benchmark: how often / how long the player sees a loading screen while running a scripted route and teleporting, and how long the
 * game interface takes to be complete after "Click here to play" (cold cache, then warm).
 * usage: bun tests/load-bench.ts --dist=<built client> --relay=127.0.0.1:59820 [--port=59830] [--rtt=40] [--mobile] [--route=walk|short|none] [--json=file] [--label=x]
 * Needs only the scratch server + tools/relay.ts; the client is served here with an artificial round-trip time (tests/helpers/latency-server.ts).
 */
import { webkit, devices, type Page } from 'playwright-core';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WEBKIT } from './helpers/login.ts';
import { serveWithLatency } from './helpers/latency-server.ts';

const arg = (k: string, d?: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const mobile = process.argv.includes('--mobile'), rtt = Number(arg('rtt', '40')), port = Number(arg('port', '59830')), route = arg('route', 'walk')!;
const srv = serveWithLatency({ dist: arg('dist', 'dist')!, relay: arg('relay', '127.0.0.1:59820')!, port, rtt });
const profile = mkdtempSync(join(tmpdir(), 'load-bench-'));
const opts = mobile ? { ...devices['iPhone 17 Pro Max'] } : { viewport: { width: 1280, height: 800 } };
const ctx = await webkit.launchPersistentContext(profile, { executablePath: WEBKIT, ...opts });
const errors: string[] = [];
setTimeout(() => { console.log('FAIL: benchmark did not finish (page hung?)'); process.exit(2); }, Number(arg('limit', '420')) * 1000);

/** page side: samples every animation frame */
function recorder() {
  const w = window as any, R = w.__rec = { on: false, t0: 0, frames: 0, gaps: 0, gapMs: 0, maxGap: 0, covers: [] as any[], holes: [] as any[], maxSquares: 0, maxGpu: 0, ui: { inWorld: 0, first: 0, stable: 0, lastChange: 0, hits: 0, scene: 0 } };
  let cover: any, hole: any, last = 0;
  const tick = (t: number) => {
    requestAnimationFrame(tick); const now = performance.now(), v = w.__view, s = w.__stream; if (!R.on || !v) { last = now; return; }
    R.frames++; const g = now - last; last = now; if (g > 50) { R.gaps++; R.gapMs += g; } R.maxGap = Math.max(R.maxGap, g);
    const p = w.__session.world, at = `${p.x},${p.y},${p.plane}`;
    const el = v.loadingEl as HTMLElement | undefined, kind = el && el.style.display !== 'none' ? el.dataset.kind ?? 'full' : '';
    if (cover && cover.kind !== kind) { cover.ms = Math.round(now - cover.t); cover.to = at; cover = undefined; }
    if (kind && !cover) R.covers.push(cover = { kind, t: now, at: Math.round(now - R.t0), from: at, missing: s?.missingNear(), ev: s?.stats.lastEvent });
    // squares the camera can reach that are not drawn while the view is uncovered: visible pop-in
    const miss = !kind && s ? s.missingNear(v.scene.reachTiles) : 0;
    if (hole && !miss) { hole.ms = Math.round(now - hole.t); hole = undefined; }
    if (miss && !hole) R.holes.push(hole = { t: now, at: Math.round(now - R.t0), from: at, miss, near: 99 });
    if (miss) for (let r = 0; r < hole.near; r++) if (s.missingNear(r)) { hole.near = r; break; } // tiles to the nearest missing ground
    if (R.frames % 15 === 0 && w.__memReport) { const m = w.__memReport(); R.maxGpu = Math.max(R.maxGpu, m.mb.gpu); R.maxSquares = Math.max(R.maxSquares, v.scene?.loadedSquares().length ?? 0); }
    const u = R.ui, el2 = now - R.t0;
    if (!u.inWorld && document.getElementById('status')!.textContent === 'in world') u.inWorld = el2;
    const hits = v.ui.painter.hits.length;
    if (u.inWorld && !u.stable) {
      if (!u.first && hits > 20) u.first = el2;
      if (hits !== u.hits || v.ui.painter.loading || !hits || v.ui.runtime.hasPendingLoads) { u.hits = hits; u.lastChange = el2; }
      else if (el2 - u.lastChange > 1500) u.stable = u.lastChange;
    }
    if (!u.scene && u.inWorld && !kind && v.scene?.stats.drawCalls > 0) u.scene = el2;
  };
  requestAnimationFrame(tick);
}
const start = (p: Page) => p.evaluate(() => { const R = (window as any).__rec; Object.assign(R, { on: true, t0: performance.now(), frames: 0, gaps: 0, gapMs: 0, maxGap: 0, covers: [], holes: [] }); });
const read = (p: Page) => p.evaluate(() => { const R = (window as any).__rec, js = (window as any).__js5; const c = R.covers.map((x: any) => ({ kind: x.kind, at: x.at, ms: x.ms ?? -1, from: x.from, to: x.to, missing: x.missing, ev: x.ev })), by = (k: string) => c.filter((x: any) => x.kind === k); return { frames: R.frames, gaps: R.gaps, gapMs: Math.round(R.gapMs), maxGap: Math.round(R.maxGap), covers: c, full: { n: by('full').length, ms: by('full').reduce((a: number, x: any) => a + x.ms, 0) }, box: { n: by('box').length, ms: by('box').reduce((a: number, x: any) => a + x.ms, 0) }, nearestHole: Math.min(...R.holes.map((h: any) => h.near), 99), reach: (window as any).__view?.scene?.reachTiles, holes: { n: R.holes.length, ms: R.holes.reduce((a: number, x: any) => a + (x.ms ?? 0), 0) }, maxSquares: R.maxSquares, maxGpu: Math.round(R.maxGpu), net: { ...js.stats }, gate: { ...(window as any).__view?.gate?.stats }, evicted: (window as any).__stream?.stats.evicted, ws: Object.fromEntries(Object.entries((window as any).__scene?.workerStats ?? {}).map(([k, v]) => [k, Math.round(v as number)])) }; });

async function enter(name: string, label: string, clear = false) {
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/favicon|manifest|404/.test(m.text())) errors.push(m.text()); });
  await p.addInitScript(recorder);
  await p.goto(`http://127.0.0.1:${port}/?debug&nosw${clear ? '&clearcache=1' : ''}${arg('query', '')}`);
  await p.waitForFunction(() => document.getElementById('status')!.textContent!.startsWith('ready'), null, { timeout: 120000 });
  await p.waitForTimeout(500);
  await p.evaluate(n => (window as any).__login.onLoginRequest(n, 'secret12', 'lobby'), name);
  await p.waitForFunction(() => (window as any).__login.session.state === 7, null, { timeout: 60000 });
  await p.waitForTimeout(Number(arg('lobby', '4000')));
  const net0 = await p.evaluate(() => ({ ...(window as any).__js5.stats }));
  if (process.argv.includes('--trace')) await p.evaluate(() => { const w = window as any, c = w.__cache, f = c.files, t = w.__trace = {} as Record<string, number[]>; c.files = (a: number, g: number, k?: unknown) => { if (!k && ![0, 1, 5, 7, 16].includes(a) && !w.__js5.groups.has(`${a}:${g}:`)) (t[a] ??= []).push(g); return f(a, g, k); }; });
  await start(p); await p.evaluate(() => (window as any).__login.onEnterWorld());
  await p.waitForFunction(() => (window as any).__rec.ui.stable > 0 && (window as any).__rec.ui.scene > 0, null, { timeout: 90000 });
  const ui = await p.evaluate(() => Object.fromEntries(Object.entries((window as any).__rec.ui).map(([k, v]) => [k, Math.round(v as number)])));
  const r = await read(p), net = Object.fromEntries(Object.entries(r.net).map(([k, v]) => [k, (v as number) - (net0 as any)[k]]));
  if (process.argv.includes('--trace')) console.log('late groups', JSON.stringify(await p.evaluate(() => (window as any).__trace)), 'preload', JSON.stringify(await p.evaluate(() => (window as any).__uiPreload?.stats)));
  const mem = await p.evaluate(() => (window as any).__memReport?.().mb);
  console.log(`${label}: in world ${ui.inWorld} ms, first interface ${ui.first} ms, interface complete ${ui.stable} ms (${ui.hits} widgets), scene ${ui.scene} ms | long frames ${r.gaps} / ${r.gapMs} ms, max ${r.maxGap} | js5 ${JSON.stringify(net)}`);
  return { p, ui, net, mem, long: { n: r.gaps, ms: r.gapMs, max: r.maxGap } };
}
const pos = (p: Page) => p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x as number, y: w.y as number }; });
const cmd = (p: Page, c: string) => p.evaluate(c => (window as any).__session.command(c), c);
/** Lumbridge castle -> Draynor -> Port Sarim road -> Falador, along the roads. */
const WALK: [number, number][] = [[3235, 3220], [3231, 3234], [3218, 3246], [3196, 3240], [3172, 3238], [3150, 3230], [3128, 3222], [3108, 3232], [3104, 3250], [3104, 3275], [3090, 3292], [3072, 3277], [3050, 3272], [3028, 3277], [3007, 3296], [3007, 3318], [3006, 3336], [2996, 3364], [2970, 3380]];
const TELES: [number, number][] = [[3222, 3222], [3213, 3424], [2757, 3477], [3093, 3493], [3222, 3222]];
async function walk(p: Page) {
  await cmd(p, 'tele 3222 3218'); await p.waitForTimeout(4000); if (!await p.evaluate(() => (window as any).__session.world.varps.get(173))) await cmd(p, 'run'); await start(p);
  const t0 = Date.now(); const stops: string[] = [];
  for (const [x, y] of route === 'short' ? WALK.slice(0, 8) : WALK) {
    let prev = '', still = 0;
    for (let i = 0; i < 80; i++) {
      const c = await pos(p), key = `${c.x},${c.y}`;
      if (Math.max(Math.abs(c.x - x), Math.abs(c.y - y)) <= 4) break;
      if (key === prev) { still++; if (still % 5 === 1) await p.evaluate(([x, y]) => (window as any).__session.walk(x, y), [x, y]); if (still > 14) { stops.push(`stuck at ${key} for ${x},${y}`); await cmd(p, `tele ${x} ${y}`); await p.waitForTimeout(1500); break; } } else still = 0;
      prev = key; await p.waitForTimeout(300);
    }
  }
  await p.waitForTimeout(1000); const r = await read(p), end = await pos(p);
  return { ...r, seconds: Math.round((Date.now() - t0) / 1000), end, stops };
}
async function teles(p: Page) {
  await start(p);
  for (const [x, y] of TELES) { await cmd(p, `tele ${x} ${y}`); await p.waitForTimeout(7000); }
  return read(p);
}
const out: any = { label: arg('label'), mobile, rtt };
const watchdog = setTimeout(() => { console.log('FAIL: no world within 100 s (page hung?)'); process.exit(2); }, 100000);
const user = 'lb' + Math.floor(Math.random() * 1e8).toString(36);
const cold = await enter(user, 'cold entry', true); clearTimeout(watchdog); out.cold = { ui: cold.ui, net: cold.net, mem: cold.mem, long: cold.long };
if (route !== 'none') {
  const show = (n: string, r: any) => { console.log(`${n}: ${r.seconds ?? ''}s full screens ${r.full.n} (${r.full.ms} ms), boxes ${r.box.n} (${r.box.ms} ms), uncovered with squares missing ${r.holes.n} (${r.holes.ms} ms, nearest ${r.nearestHole} of ${r.reach} tiles), long frames ${r.gaps} / ${r.gapMs} ms (max ${r.maxGap}), max squares ${r.maxSquares}, gpu ${r.maxGpu} MB ${r.stops?.join('; ') ?? ''}`); console.log('   gate', JSON.stringify(r.gate), 'evicted', r.evicted, 'builds', JSON.stringify(r.ws), 'js5', JSON.stringify(r.net)); for (const c of r.covers) console.log(`   ${c.kind} +${(c.at / 1000).toFixed(1)}s ${c.ms} ms at ${c.from} missing ${c.missing} | ${c.ev}`); };
  out.walkCold = await walk(cold.p); show('walk (cold)', out.walkCold);
  if (process.argv.includes('--again')) { out.walkWarm = await walk(cold.p); show('walk (warm)', out.walkWarm); }
  out.teles = await teles(cold.p); show('teleports', out.teles);
  await cold.p.screenshot({ path: `local/loadperf/${arg('label', 'bench')}${mobile ? '-m' : ''}.png` }).catch(() => {});
}
await cold.p.close();
const warm = await enter(user + 'w', 'warm entry'); out.warm = { ui: warm.ui, net: warm.net, mem: warm.mem, long: warm.long };
await warm.p.close(); await ctx.close(); rmSync(profile, { recursive: true, force: true }); srv.stop(true);
if (errors.length) console.log('page errors:', errors.slice(0, 5)); out.errors = errors.slice(0, 20);
const json = arg('json'); if (json) writeFileSync(json, JSON.stringify(out, null, 1));
process.exit(errors.length ? 1 : 0);
