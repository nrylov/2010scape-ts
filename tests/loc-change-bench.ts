/**
 * Scenery changes on screen (WebKit): time from an ObjectAdd / ObjectRemove reaching the client until the pixels around it show the new state,
 * read back from the frames the renderer really drew, so it does not depend on how the change is implemented. Every frame in between must show
 * either the old or the new picture ("mixed" frames = the old object gone without the new one, or both at once). Then the frame that follows the
 * background re-mesh must look the same as the quick one. First round: a loc the page has not drawn yet; later rounds: everything decoded.
 * usage: bun tests/loc-change-bench.ts --dist=<built client> --relay=127.0.0.1:59720 [--port=59730] [--rtt=20] [--shots=dir] [--query=&noworkers] [--at=3232,3226]
 * Needs only a scratch server + tools/relay.ts (never the owner's ports).
 */
import { webkit } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { WEBKIT } from './helpers/login.ts';
import { serveWithLatency } from './helpers/latency-server.ts';

const arg = (k: string, d?: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const port = Number(arg('port', '59730')), shots = arg('shots'), [ax, ay] = arg('at', '3232,3226')!.split(',').map(Number);
const srv = serveWithLatency({ dist: arg('dist', 'dist')!, relay: arg('relay', '127.0.0.1:59720')!, port, rtt: Number(arg('rtt', '20')) });
if (shots) mkdirSync(shots, { recursive: true });
setTimeout(() => { console.log('FAIL: benchmark did not finish'); process.exit(2); }, 300000);
const b = await webkit.launch({ executablePath: WEBKIT }), p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = []; p.on('pageerror', e => errors.push(String(e))); p.on('console', m => { if (m.type() === 'error' && !/favicon|manifest|404/.test(m.text())) errors.push(m.text()); });

await p.goto(`http://127.0.0.1:${port}/?debug&nosw${arg('query', '')}`);
await p.waitForFunction(() => document.getElementById('status')!.textContent!.startsWith('ready'), null, { timeout: 120000 });
await p.waitForTimeout(500);
await p.evaluate(n => (window as any).__login.onLoginRequest(n, 'secret12', 'lobby'), 'lc' + Math.floor(Math.random() * 1e8).toString(36));
await p.waitForFunction(() => (window as any).__login.session.state === 7, null, { timeout: 60000 });
await p.waitForTimeout(2000);
await p.evaluate(() => (window as any).__login.onEnterWorld());
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
await p.waitForTimeout(4000);
await p.evaluate(([x, y]) => (window as any).__session.command(`tele ${x} ${y}`), [ax, ay]);
await p.waitForTimeout(4000);
await p.evaluate(() => (window as any).__stream.settled());
await p.waitForTimeout(6000); // the lighting record fades over 5 s

await p.evaluate(() => {
  const w = window as any, s = w.__scene, gl = s.gl as WebGL2RenderingContext;
  s.setActorProvider(() => []); s.setOptions({ particles: false });
  s.cameraHook = undefined; s.freeCamera = undefined; s.setFollow(undefined); // a fixed camera over the changed tile
  const R = w.__loc = { region: [0, 0, 1, 1], frames: undefined as undefined | { t: number; px: Uint8Array }[], cpu: [] as number[], gaps: [] as number[], last: 0, run: undefined as unknown };
  const draw = s.render.bind(s);
  s.render = (t: number) => {
    const t0 = performance.now(); draw(t); const t1 = performance.now();
    if (R.last) R.gaps.push(t0 - R.last); R.last = t0; R.cpu.push(t1 - t0);
    if (!R.frames) return;
    const [x, y, ww, hh] = R.region, px = new Uint8Array(ww * hh * 4);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null); gl.readPixels(x, y, ww, hh, gl.RGBA, gl.UNSIGNED_BYTE, px);
    R.frames.push({ t: t1, px });
  };
  /** applies `changes` in one go and classifies the frames of the next `ms` against the picture before and the final one */
  R.run = async (changes: any[], ms: number, then: any[] = [], delay = 0) => {
    const o = changes[0], c = s.canvas, wait = (n: number) => new Promise(r => setTimeout(r, n));
    s.setCamera({ x: o.x + .5, y: o.y + .5, yaw: .5, pitch: .8, distance: 1000 }); await wait(400); // roofs settle
    const a = s.tileToScreen(o.x + .5, o.y + .5, 60), k = c.width / c.clientWidth, H = 110;
    R.region = [Math.max(0, Math.round((a.x - H) * k)), Math.max(0, Math.round(c.height - (a.y + H) * k)), Math.round(2 * H * k), Math.round(2 * H * k)];
    R.frames = []; await wait(120);
    R.cpu.length = R.gaps.length = 0;
    const before = R.frames[R.frames.length - 1].px, n0 = R.frames.length, t0 = performance.now();
    for (const x of changes) w.__session.world.onObject(x);
    const sync = performance.now() - t0;
    if (then.length) { await wait(delay); for (const x of then) w.__session.world.onObject(x); }
    await wait(ms);
    const fr = R.frames.slice(n0), after = fr[fr.length - 1].px; R.frames = undefined;
    const diff = (x: Uint8Array, y: Uint8Array) => { let d = 0; for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 24) d++; return d; };
    const total = diff(before, after), rows = fr.map((f: any) => ({ t: f.t - t0, a: diff(before, f.px), b: diff(f.px, after) }));
    const first = rows.find((r: any) => r.a > total * .05), done = rows.findIndex((r: any, i: number) => rows.slice(i).every((q: any) => q.b <= total * .02 + 2));
    return { total, first: first ? Math.round(first.t) : -1, frame: first ? rows.indexOf(first) + 1 : -1, done: done < 0 ? -1 : Math.round(rows[done].t), mixed: rows.filter((r: any) => r.a > total * .05 && r.b > total * .05).length, sync: +sync.toFixed(1),
      swap: done < 0 ? -1 : fr[fr.length - 1].px.reduce((n: number, v: number, i: number) => n + (v !== fr[done].px[i] ? 1 : 0), 0), gaps: R.gaps.slice(), maxGap: Math.round(Math.max(...R.gaps)), maxCpu: Math.round(Math.max(...R.cpu)) };
  };
});

const found = await p.evaluate(async () => {
  const w = window as any, s = w.__scene, me = w.__session.world, out: Record<string, any> = {}, used = new Set<string>(), near = 14; let wall = 1e9, thing = 1e9;
  for (const [key, list] of s.data.pickLocs) if (key >> 16 === 0) for (const l of list) {
    const d = Math.hypot(l.p.x - me.x, l.p.y - me.y); if (d > near + 4) continue;
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) used.add(`${l.p.x + i},${l.p.y + j}`);
    const lt = await s.data.locType(l.p.id); if (!lt || lt.seqId >= 0 || lt.transforms || l.p.plane) continue;
    if (l.p.shape === 0 && lt.actions?.some((a: string) => a === 'Open') && d < wall) { wall = d; out.door = { ...l.p, name: lt.name }; }
    if (l.p.shape === 10 && lt.castsShadow && lt.name && lt.name !== 'null' && d < thing) { thing = d; out.scenery = { ...l.p, name: lt.name }; }
  }
  let best = 1e9;
  for (let i = -near; i <= near; i++) for (let j = -near; j <= near; j++) { const d = Math.hypot(i, j); if (d < best && !used.has(`${me.x + i},${me.y + j}`) && !(s.data.tileFlags(0, me.x + i, me.y + j) & 1)) { best = d; out.free = { x: me.x + i, y: me.y + j }; } }
  return { ...out, plane: me.plane };
});
console.log('at', JSON.stringify(found));
const { free, plane } = found as any, T = { ...free, plane, rotation: 0, shape: 10 };
type Op = [string, any[], boolean?];
const ops: Op[] = [
  ['add tree', [{ ...T, id: 1276, removed: false }]],
  ['tree -> stump', [{ ...T, id: 1342, removed: false }]],
  ['remove stump', [{ ...T, id: 1342, removed: true }]],
  ['light fire', [{ ...T, id: 2732, removed: false }], true],
  ['fire goes out', [{ ...T, id: 2732, removed: true }], true],
];
const { scenery: sc, door: dr } = found as any;
if (sc) ops.push([`remove ${sc.name}`, [{ ...sc, removed: true }]], [`restore ${sc.name}`, [{ ...sc, removed: false }]]);
if (dr) { const open = { ...dr, rotation: (dr.rotation + 1) & 3 }; ops.push(['open door', [{ ...dr, removed: true }, { ...open, removed: false }]], ['close door', [{ ...open, removed: true }, { ...dr, removed: false }]]); }
const firsts: number[] = [], gaps: number[] = [], swaps: number[] = []; let mixed = 0;
for (let round = 0; round < 3; round++) for (const [name, changes, animated] of ops) {
  const r = await p.evaluate(c => (window as any).__loc.run(c, 900), changes);
  console.log(`round ${round + 1} ${name.padEnd(18)} shown ${String(r.first).padStart(4)} ms (frame ${r.frame}) | final picture from ${animated ? '  - ' : String(r.done).padStart(4)} ms | mixed frames ${animated ? '-' : r.mixed} | changed px ${r.total}, later ${animated ? '-' : r.swap} | sync ${r.sync} ms, max frame gap ${r.maxGap} ms, max render ${r.maxCpu} ms`);
  gaps.push(...r.gaps); if (!animated && r.swap >= 0) swaps.push(r.swap);
  if (round && r.first >= 0) firsts.push(r.first); if (!animated) mixed += r.mixed;
  if (shots && round === 1) await p.screenshot({ path: `${shots}/${name.replace(/\W+/g, '-')}.png` });
}
const idle = await p.evaluate(async () => { const R = (window as any).__loc; R.cpu.length = R.gaps.length = 0; await new Promise(r => setTimeout(r, 4000)); const q = (a: number[], f: number) => +a.slice().sort((x, y) => x - y)[Math.floor(a.length * f)].toFixed(2); return { frames: R.cpu.length, cpu50: q(R.cpu, .5), cpu95: q(R.cpu, .95), gap95: q(R.gaps, .95), draws: (window as any).__scene.stats.drawCalls }; });
// a second change while the level is still being meshed for the first one: the older mesh must not bring the first state back
for (const delay of [40, 90, 150, 220]) {
  const r = await p.evaluate(([a, b, d]) => (window as any).__loc.run(a, 900, b, d), [[{ ...T, id: 1276, removed: false }], [{ ...T, id: 1342, removed: false }], delay] as any);
  console.log(`tree, then stump after ${delay} ms: final picture from ${r.done} ms (${r.done - delay} ms after the second change)`);
  await p.evaluate(c => (window as any).__loc.run(c, 500), [{ ...T, id: 1342, removed: true }]);
}
gaps.sort((m, n) => m - n); swaps.sort((m, n) => m - n);
console.log(`frame gaps during changes: p50 ${gaps[gaps.length >> 1].toFixed(0)} p95 ${gaps[Math.floor(gaps.length * .95)].toFixed(0)} p99 ${gaps[Math.floor(gaps.length * .99)].toFixed(0)} max ${gaps[gaps.length - 1].toFixed(0)} ms, over 33 ms: ${gaps.filter(g => g > 33).length} of ${gaps.length} | colour values that still changed after the new picture first showed: median ${swaps[swaps.length >> 1]}`);
firsts.sort((m, n) => m - n);
console.log(`warm: shown p50 ${firsts[firsts.length >> 1]} ms, max ${firsts[firsts.length - 1]} ms | mixed frames ${mixed} | idle frames ${JSON.stringify(idle)}`);
if (errors.length) console.log('page errors:', errors.slice(0, 5));
await b.close(); srv.stop(true); process.exit(0);
