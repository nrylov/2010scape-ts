/**
 * Model pop-in benchmark (WebKit): time from an entity first being announced to the client until it has a drawable model, for actors, animated
 * locs, ground items, spot graphics and worn-equipment changes; cold cache, then a second page on the same profile (warm).
 * usage: bun tests/popin-bench.ts --dist=<built client> --relay=127.0.0.1:59620 [--port=59630] [--rtt=20] [--label=x] [--json=file]
 * Needs only a scratch server + tools/relay.ts (never the owner's ports); the client is served here with an artificial round trip.
 */
import { webkit, type Page } from 'playwright-core';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WEBKIT } from './helpers/login.ts';
import { serveWithLatency } from './helpers/latency-server.ts';

const arg = (k: string, d?: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const port = Number(arg('port', '59630')), rtt = Number(arg('rtt', '20'));
const srv = serveWithLatency({ dist: arg('dist', 'dist')!, relay: arg('relay', '127.0.0.1:59620')!, port, rtt });
const profile = mkdtempSync(join(tmpdir(), 'popin-'));
const ctx = await webkit.launchPersistentContext(profile, { executablePath: WEBKIT, viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
setTimeout(() => { console.log('FAIL: benchmark did not finish'); process.exit(2); }, 400000);

/** page side: every animation frame, notes when each thing was first seen and when it first had a model */
function recorder() {
  const w = window as any, R = w.__pop = { phase: '', rows: [] as any[], seen: new Map<string, any>(), maxGap: 0, long: [] as number[], patched: false, stages: {} as Record<string, number[]>, hitches: [] as string[] };
  let last = 0, slow: Record<string, number> = {};
  w.__perf = { add(name: string, ms: number) { slow[name] = (slow[name] ?? 0) + ms; } }; // src/scene/prof.ts buckets, per frame
  const note = (cat: string, key: string, ready: boolean, now: number, covered: boolean) => {
    const k = `${cat}:${key}`; let r = R.seen.get(k);
    if (!r) { R.seen.set(k, r = { cat, key, phase: R.phase, t0: now, ready: -1, shown: -1 }); R.rows.push(r); }
    if (ready && r.ready < 0) r.ready = now - r.t0;
    if (!covered && r.shown < 0) r.shown = now - r.t0; // first moment the 3D view was uncovered after the announce
  };
  const stages = R.stages as Record<string, number[]>;
  const timed = (o: any, fn: string, label: string) => { const f = o[fn].bind(o); o[fn] = (...a: any[]) => { const t = performance.now(), r = f(...a), done = () => { if (R.phase) (stages[`${R.phase.split(' ')[0]} ${label}`] ??= []).push(performance.now() - t); }; if (r?.then) r.then(done, done); else done(); return r; }; };
  const patch = (scene: any) => { R.patched = true; const a = scene.actors; timed(a.models, 'resolveNpcId', 'npcType'); timed(a.models, 'npc', 'npcModel'); timed(a.models, 'player', 'playerModel'); timed(a.anims, 'basFor', 'bas'); timed(a.anims, 'ensure', 'seq'); timed(a, 'build', 'gpuBuild'); timed(a.textures, 'prepare', 'texPrepare'); timed(a, 'load', 'actorTotal'); };
  const tick = () => {
    requestAnimationFrame(tick);
    const now = performance.now(), v = w.__view, fx = w.__effects;
    if (last && R.phase) { const g = now - last; if (g > 50) { R.long.push(Math.round(g)); R.hitches.push(`${R.phase} ${Math.round(g)} ms: ${Object.entries(slow).filter(([, ms]) => ms >= 3).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([n, ms]) => `${n} ${Math.round(ms)}`).join(', ') || 'nothing timed'}`); } }
    slow = {};
    last = now;
    if (v?.scene && !R.patched) patch(v.scene);
    if (!R.phase || !v?.scene || !fx) return;
    const el = v.loadingEl as HTMLElement | undefined, covered = !!el && el.style.display !== 'none';
    for (const [id, e] of v.scene.actors.entries) if (!e.failed) note(e.input.kind === 'npc' ? 'npc' : 'player', `${id}:${e.input.npcId ?? ''}`, !!e.ready && !!e.gpu, now, covered);
    for (const [k, e] of fx.locs.entities) if (e.state !== 'failed') note('animloc', k, e.state === 'ready', now, covered);
    for (const [k, p] of fx.piles) note('item', k, p.models.some(Boolean), now, covered);
    for (const g of fx.tileGraphics) note('spot', `${g.id}@${g.x},${g.y}`, !!g.model, now, covered);
  };
  requestAnimationFrame(tick);
}
const phase = (p: Page, n: string) => p.evaluate(n => { const R = (window as any).__pop; R.phase = n; R.seen.clear(); }, n);
const cmd = (p: Page, c: string) => p.evaluate(c => (window as any).__session.command(c), c);

const TELES: [string, number, number][] = [['varrock', 3213, 3424], ['falador', 2965, 3380], ['draynor', 3093, 3244], ['alkharid', 3293, 3180], ['lumbridge', 3222, 3222]];
async function scenario(name: string, run: string, clear: boolean) {
  const p = await ctx.newPage(); p.on('pageerror', e => errors.push(String(e)));
  p.on('console', m => { if (m.type() === 'error' && !/favicon|manifest|404/.test(m.text())) errors.push(m.text()); });
  await p.addInitScript(recorder);
  await p.goto(`http://127.0.0.1:${port}/?debug&nosw${clear ? '&clearcache=1' : ''}`);
  await p.waitForFunction(() => document.getElementById('status')!.textContent!.startsWith('ready'), null, { timeout: 120000 });
  await p.waitForTimeout(500);
  await p.evaluate(n => (window as any).__login.onLoginRequest(n, 'secret12', 'lobby'), name);
  await p.waitForFunction(() => (window as any).__login.session.state === 7, null, { timeout: 60000 });
  await p.waitForTimeout(3000);
  await phase(p, 'login'); await p.evaluate(() => (window as any).__login.onEnterWorld());
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
  await p.waitForTimeout(9000);
  for (const [n, x, y] of TELES) { await phase(p, `tele ${n}`); await cmd(p, `tele ${x} ${y}`); await p.waitForTimeout(7000); }
  // NPCs that were not near any place visited, spawned beside the player
  await phase(p, 'spawn');
  for (const id of [50, 941, 1615, 82, 1158, 2881, 3200, 6260]) { await cmd(p, `npc ${id}`); await p.waitForTimeout(700); }
  await p.waitForTimeout(3000);
  // ground items and tile graphics announced straight into the client world (same code path as the packets)
  await phase(p, 'items');
  await p.evaluate(() => { const w = (window as any).__session.world; [4151, 1333, 11694, 995, 1042, 6570].forEach((id, i) => w.groundItems.push({ id, amount: 1, x: w.x + i - 3, y: w.y - 2, plane: w.plane })); w.groundRev++; [199, 369, 1062, 436].forEach((id, i) => w.onSpotGraphic(id, w.x + i - 2, w.y + 2, w.plane, 0, 0, 0)); });
  await p.waitForTimeout(4000);
  // equipment changes of the local player: a new appearance has to be assembled
  const gear: number[] = [];
  for (const id of [1277, 1117, 1155, 1205, 1007, 1075]) { await cmd(p, `item ${id}`); }
  await p.waitForTimeout(2500);
  for (const id of [1277, 1117, 1155, 1007, 1075, 1205]) {
    const slot = await p.evaluate(id => (window as any).__session.world.inventory.findIndex((x: any) => x?.id === id), id);
    if (slot < 0) continue;
    const before = await p.evaluate(() => { const w = window as any, e = w.__view.scene.actors.entries.get('self'); w.__gpu = e.baseGpu; w.__ap = String(w.__session.world.appearance); return 0; });
    void before;
    await p.evaluate(([s, id]) => (window as any).__session.button(149, 0, 1, s, id), [slot, id]);
    const ms = await p.evaluate(() => new Promise<number>(res => { const w = window as any; let t0 = 0; const t = () => { const now = performance.now(), e = w.__view.scene.actors.entries.get('self'); if (!t0 && String(w.__session.world.appearance) !== w.__ap) t0 = now; if (t0 && e.baseGpu !== w.__gpu) return res(Math.round(now - t0)); if (t0 && now - t0 > 10000 || !t0 && (w.__n = (w.__n ?? 0) + 1) > 600) { w.__n = 0; return res(-1); } requestAnimationFrame(t); }; t(); }));
    if (ms >= 0) gear.push(ms); await p.waitForTimeout(800);
  }
  // a loc change (a fire lit, a stump, an opened door) re-meshes the level it is on: time until that mesh is swapped in
  const locs: number[] = [];
  for (let i = 0; i < 5; i++) {
    const ws0 = await p.evaluate(() => ({ ...(window as any).__scene.workerStats }));
    locs.push(await p.evaluate(i => new Promise<number>(res => { const w = window as any, s = w.__session.world, st = w.__stream, n = st.stats.rebuilt, t0 = performance.now(); s.onObject({ id: 2732, x: s.x + 1 + i, y: s.y + 1, plane: s.plane, shape: 10, rotation: 0, removed: false }); const t = () => st.stats.rebuilt > n ? res(Math.round(performance.now() - t0)) : performance.now() - t0 > 10000 ? res(-1) : requestAnimationFrame(t); requestAnimationFrame(t); }), i));
    if (process.argv.includes('--stages')) console.log('loc build', JSON.stringify(await p.evaluate(ws0 => { const w = (window as any).__scene.workerStats, prof = (window as any).__scene.pool?.prof; return { d: Object.fromEntries(Object.entries(w).map(([k, v]) => [k, Math.round((v as number) - ws0[k])])) , prof: prof?.[0] && Object.fromEntries(Object.entries(prof[0]).map(([k, v]) => [k, Math.round(v as number)])) }; }, ws0)));
    await p.waitForTimeout(700);
  }
  const out = await p.evaluate(() => { const R = (window as any).__pop; return { rows: R.rows, stages: R.stages, long: R.long, hitches: R.hitches as string[], js5: { ...(window as any).__js5.stats } }; });
  await p.close();
  return { run, gear, locs, ...out };
}

const pct = (a: number[], q: number) => a.length ? Math.round(a[Math.min(a.length - 1, Math.floor(q * a.length))]) : 0;
function summarise(r: Awaited<ReturnType<typeof scenario>>) {
  const lines: string[] = [`== ${r.run}: gear changes ms ${r.gear.join(',')} | loc change ms ${r.locs.join(',')} | frames >50 ms: ${r.long.length} (total ${r.long.reduce((a: number, b: number) => a + b, 0)}, max ${Math.max(0, ...r.long)}) | js5 ${JSON.stringify(r.js5)}`];
  const groups = new Map<string, any[]>();
  for (const row of r.rows) { const k = `${row.phase} ${row.cat}`; (groups.get(k) ?? groups.set(k, []).get(k)!).push(row); }
  for (const [k, rows] of groups) {
    const ready = rows.filter(x => x.ready >= 0).map(x => x.ready).sort((a, b) => a - b);
    // visible pop-in: how long after the view showed (and the thing was announced) the model still was missing
    const late = rows.map(x => x.ready >= 0 && x.shown >= 0 ? Math.max(0, x.ready - x.shown) : 0).filter(v => v > 30).sort((a, b) => a - b);
    lines.push(`${k.padEnd(26)} n=${String(rows.length).padStart(3)} never=${rows.length - ready.length} ready p50 ${pct(ready, .5)} p90 ${pct(ready, .9)} max ${pct(ready, 1)} | popped in ${late.length} (p50 ${pct(late, .5)} max ${pct(late, 1)})`);
  }
  if (process.argv.includes('--stages')) for (const [k, v] of Object.entries(r.stages as Record<string, number[]>)) { v.sort((a, b) => a - b); lines.push(`  stage ${k.padEnd(24)} n=${v.length} p50 ${pct(v, .5)} p90 ${pct(v, .9)} max ${pct(v, 1)}`); }
  if (process.argv.includes('--hitches')) lines.push(...r.hitches.map(h => `  hitch ${h}`));
  console.log(lines.join('\n'));
}
const results = [];
const user = 'pp' + Math.floor(Math.random() * 1e8).toString(36);
results.push(await scenario(user, 'cold', true)); summarise(results[0]);
results.push(await scenario(user + 'w', 'warm', false)); summarise(results[1]);
await ctx.close(); rmSync(profile, { recursive: true, force: true }); srv.stop(true);
if (errors.length) console.log('page errors:', errors.slice(0, 5));
const json = arg('json'); if (json) writeFileSync(json, JSON.stringify(results));
process.exit(0);
