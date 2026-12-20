/**
 * World-entry and streaming smoothness. usage: bun tests/login-world-frames.ts [url] [extra query]
 *   env: NOGATE=1 hides the loading overlay (old behaviour), SCENARIO=0 stops after the login phase, VIEW=WxH, OUT=dir (default local/login-frames)
 * Phase 1 (login): from the Log In click, per animation frame: loading overlay shown?, 'hole' cells; screenshots every ~120 ms flag beige
 *   (default fog 0xc8c0a8) frames and clear-colour pixels in the lower half of the 3D view.
 * Phase 2 (streaming, ~60 s): runs across map-square borders (several region packets) and teleports with the dev command `tele`.
 * A hole cell = an 8x8-tile cell within the far plane of the eye and inside the frustum (ground-height box), whose map square is in the
 * server's region window and has decoded terrain but no ground-level mesh yet, while the loading overlay is NOT shown (what the player sees).
 * The metric is computed here from scene internals (viewProj, batches, stream window), independent of the streaming implementation.
 */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
import { inflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fillLogin } from './login-helper.ts';

function decodePng(png: Buffer) {
  let o = 8, w = 0, h = 0, ct = 0; const idat: Buffer[] = [];
  while (o < png.length) { const len = png.readUInt32BE(o), type = png.toString('ascii', o + 4, o + 8), d = png.subarray(o + 8, o + 8 + len); if (type === 'IHDR') { w = d.readUInt32BE(0); h = d.readUInt32BE(4); ct = d[9]; } else if (type === 'IDAT') idat.push(d); o += 12 + len; }
  const bpp = ct === 6 ? 4 : 3, raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) { const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x++) { const a = x >= bpp ? out[y * stride + x - bpp] : 0, b = y ? out[(y - 1) * stride + x] : 0, c = x >= bpp && y ? out[(y - 1) * stride + x - bpp] : 0; const v = raw[src + x];
      const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
      out[y * stride + x] = (v + (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; } }
  return { w, h, bpp, px: out };
}
/** mean rgb, and the number of lower-half pixels equal (+-3) to the clear colour */
function analyse(png: Buffer, clear: number) {
  const { w, h, bpp, px } = decodePng(png), s = [0, 0, 0]; let n = 0, clearPx = 0;
  const cr = (clear >> 16) & 255, cg = (clear >> 8) & 255, cb = clear & 255;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) { const i = y * w * bpp + x * bpp; for (let k = 0; k < 3; k++) s[k] += px[i + k]; n++;
    if (y >= h / 2 && Math.abs(px[i] - cr) <= 3 && Math.abs(px[i + 1] - cg) <= 3 && Math.abs(px[i + 2] - cb) <= 3) clearPx++; }
  return { rgb: s.map(v => Math.round(v / n)), clearPx: clearPx * 4, total: (w * h) / 2 };
}

const OUT = process.env.OUT ?? 'local/login-frames';
const [vw, vh] = (process.env.VIEW ?? '1024x768').split('x').map(Number);
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: vw, height: vh } });
p.on('pageerror', e => console.log('pageerror', String(e).slice(0, 200)));
if (process.env.NOGATE) await p.addInitScript(() => { new MutationObserver(() => document.querySelectorAll('div').forEach(d => { if (d.children.length === 2 && (d.textContent ?? '').startsWith('Loading - please wait.')) d.style.setProperty('display', 'none', 'important'); })).observe(document, { childList: true, subtree: true, attributes: true }); });
// EXP=noprefetch: A/B switch for the stream's next-square prefetch
if (process.env.EXP === 'noprefetch') await p.addInitScript(() => { const iv = setInterval(() => { const st = (window as any).__stream; if (st && !st.__x) { st.__x = 1; st.prefetchNext = () => {}; } }, 1); void iv; });
await p.addInitScript(() => {
  const H: any = (window as any).__holes = { frames: [] as any[], on: false, rebuilds: 0 };
  let last = performance.now(), overlay: HTMLElement | undefined, lastRb: unknown;
  const visible = (vp: Float32Array, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    let ox = 0, oX = 0, oy = 0, oY = 0, oz = 0, oZ = 0;
    for (let i = 0; i < 8; i++) { const x = i & 1 ? x1 : x0, y = i & 2 ? y1 : y0, z = i & 4 ? z1 : z0;
      const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12], cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13], cz = vp[2] * x + vp[6] * y + vp[10] * z + vp[14], cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
      if (cx < -cw) ox++; if (cx > cw) oX++; if (cy < -cw) oy++; if (cy > cw) oY++; if (cz < -cw) oz++; if (cz > cw) oZ++; }
    return !(ox === 8 || oX === 8 || oy === 8 || oY === 8 || oz === 8 || oZ === 8);
  };
  H.count = () => {
    const s = (window as any).__scene, st = (window as any).__stream; if (!s || !st || !s.viewProj) return -1;
    const v = s.view as Float32Array, pr = s.proj as Float32Array, vp = s.viewProj as Float32Array;
    const ex = -(v[0] * v[12] + v[1] * v[13] + v[2] * v[14]), ez = -(v[8] * v[12] + v[9] * v[13] + v[10] * v[14]);
    const reach = pr[14] / (pr[10] + 1); // far plane distance
    const win: ReadonlySet<number> = st.window; let holes = 0;
    const tx0 = Math.floor((ex - reach) / 1024), tx1 = Math.floor((ex + reach) / 1024), ty0 = Math.floor((-ez - reach) / 1024), ty1 = Math.floor((-ez + reach) / 1024);
    for (let cx = tx0; cx <= tx1; cx++) for (let cy = ty0; cy <= ty1; cy++) {
      const sx = cx >> 3, sy = cy >> 3; if (!win.has((sx << 8) | sy) || s.hasSquare(sx, sy, 0)) continue;
      const x0 = cx * 1024, x1 = x0 + 1024, z1 = -cy * 1024, z0 = z1 - 1024;
      const dx = Math.max(x0 - ex, 0, ex - x1), dz = Math.max(z0 - ez, 0, ez - z1); if (dx * dx + dz * dz > reach * reach) continue;
      if (!s.data.hasTerrain(cx * 8 + 4, cy * 8 + 4)) continue;
      let lo = 1e9, hi = -1e9; for (const [a, c] of [[0, 0], [8, 0], [0, 8], [8, 8], [4, 4]]) { const g = s.heightAt(cx * 8 + a, cy * 8 + c); lo = Math.min(lo, g); hi = Math.max(hi, g); }
      if (visible(vp, x0, lo - 64, z0, x1, hi + 64, z1)) holes++;
    }
    return holes;
  };
  const loop = (t: number) => {
    requestAnimationFrame(loop);
    const dt = t - last; last = t;
    if (!H.on) return;
    overlay ??= [...document.querySelectorAll('div')].find(d => d.children.length === 2 && (d.textContent ?? '').startsWith('Loading - please wait.')) as HTMLElement | undefined;
    const loading = !overlay || getComputedStyle(overlay).display !== 'none';
    const w = (window as any).__session?.world; if (w && w.lastRebuild !== lastRb) { lastRb = w.lastRebuild; if (lastRb) H.rebuilds++; }
    const st = (window as any).__stream;
    const rect = (e?: Element | null) => { if (!e || getComputedStyle(e).display === 'none') return ''; const q = e.getBoundingClientRect(); return q.width ? `${Math.round(q.left)},${Math.round(q.top)},${Math.round(q.width)}x${Math.round(q.height)}` : ''; };
    const sc: HTMLCanvasElement | undefined = (window as any).__view?.sceneCanvas;
    H.frames.push({ t, dt, loading, holes: H.count(), scene: rect(sc), overlay: rect(overlay), buf: sc ? `${sc.width}x${sc.height}` : '', q: st ? st.stats.queue + (st.running ? 1 : 0) : -1, x: w?.x ?? 0, y: w?.y ?? 0, rb: H.rebuilds });
  };
  requestAnimationFrame(loop);
});
const url = (process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1' + (process.argv[3] ?? '');
if (process.env.WARM) {
  // prime the persistent JS5 store (IndexedDB survives a reload within this browser context) with one login, then measure a fresh page
  await p.goto(url); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
  await (await fillLogin(p, 'warm' + Math.floor(Math.random() * 1e5)))();
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
  await p.waitForTimeout(Number(process.env.WARM_MS ?? 15000));
  console.log('primed', JSON.stringify(await p.evaluate(() => ({ js5: (window as any).__js5?.stats, store: (window as any).__js5?.storeStats }))));
}
await p.goto(url);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(1000);
const clickLogin = await fillLogin(p, 'hole' + Math.floor(Math.random() * 1e5));
mkdirSync(OUT, { recursive: true });
const t0 = await p.evaluate(() => { const H = (window as any).__holes; H.on = true; H.frames.length = 0; return performance.now(); });
await clickLogin();

const viewClip = () => p.evaluate(() => { const v = (window as any).__view, c: HTMLCanvasElement | undefined = v?.sceneCanvas; if (!c || c.style.display === 'none') return undefined; const r = c.getBoundingClientRect(); return r.width > 10 ? { x: r.left, y: r.top, width: r.width, height: r.height } : undefined; });
const shots: { t: number; beige: boolean; clearPx: number; holes: number }[] = [];
async function shoot(tag: string) {
  const clip = await viewClip(); if (!clip) return;
  const info = await p.evaluate(() => { const s = (window as any).__scene, H = (window as any).__holes, f = H.frames[H.frames.length - 1]; return { t: performance.now(), clear: s?.environment?.fogColor ?? 0xc8c0a8, loading: f?.loading ?? true, holes: f?.holes ?? -1 }; });
  if (info.loading) return;
  const buf = await p.screenshot({ clip });
  const a = analyse(buf, info.clear), [r, g, bl] = a.rgb, beige = Math.abs(r - 200) < 20 && Math.abs(g - 192) < 20 && Math.abs(bl - 168) < 20;
  const t = Math.round(info.t - t0);
  shots.push({ t, beige, clearPx: a.clearPx, holes: info.holes });
  if (beige || a.clearPx > a.total * 0.02 || info.holes > 0) writeFileSync(`${OUT}/${tag}-${t}ms-holes${info.holes}-clear${a.clearPx}.png`, buf);
}
// ---- phase 1: login -> world -> all visible cells built
let worldAt = -1, completeAt = -1;
while (true) {
  const st = await p.evaluate(() => { const H = (window as any).__holes, f = H.frames[H.frames.length - 1]; return f ? { t: f.t, loading: f.loading, holes: f.holes, q: f.q } : undefined; });
  const now = await p.evaluate(() => performance.now()) - t0;
  if (st && worldAt < 0 && !st.loading && st.holes >= 0 && await p.evaluate(() => !!(window as any).__scene)) worldAt = now;
  if (worldAt >= 0) await shoot('login');
  if (worldAt >= 0 && now - worldAt > 4000) break;
  if (now > 45000) break;
  await p.waitForTimeout(80);
}
const summarise = async (from: number, to: number) => p.evaluate(({ from, to }) => {
  const H = (window as any).__holes; const f = H.frames.filter((x: any) => x.t >= from && x.t <= to);
  const vis = f.filter((x: any) => !x.loading), holeFrames = vis.filter((x: any) => x.holes > 0);
  const dts = vis.map((x: any) => x.dt).sort((a: number, b: number) => a - b), q = (k: number) => dts.length ? dts[Math.min(dts.length - 1, Math.floor(k * dts.length))] : 0;
  const firstVisible = f.find((x: any) => !x.loading), complete = vis.find((x: any) => x.holes === 0 && x.t >= (firstVisible?.t ?? 0));
  let lastHole = -1; for (const x of holeFrames) lastHole = x.t;
  return { frames: f.length, visible: vis.length, loadingFrames: f.length - vis.length, holeFrames: holeFrames.length, holeCellFrames: holeFrames.reduce((a: number, x: any) => a + x.holes, 0), maxHoles: Math.max(0, ...vis.map((x: any) => x.holes)),
    firstVisible: firstVisible?.t, complete: complete?.t, lastHole, p50: q(0.5), p99: q(0.99), max: dts[dts.length - 1] ?? 0, rebuilds: f.length ? f[f.length - 1].rb : 0 };
}, { from, to });
const now0 = await p.evaluate(() => performance.now());
// layout sequence: from the Log In click the 3D canvas must only ever be visible at its final rect, and the loading screen must cover exactly
// that rect (no default-sized canvas at the stage corner, no layout jump when the world appears)
{
  const fr = await p.evaluate(t0 => (window as any).__holes.frames.filter((x: any) => x.t >= t0).map((x: any) => ({ t: Math.round(x.t - t0), scene: x.scene, overlay: x.overlay, loading: x.loading, buf: x.buf })), t0);
  const last = fr[fr.length - 1], finalRect = last?.scene, bad = fr.filter((x: any) => (x.scene && x.scene !== finalRect) || (x.overlay && x.overlay !== finalRect));
  const firstScene = fr.find((x: any) => x.scene), firstOverlay = fr.find((x: any) => x.overlay);
  console.log(`LAYOUT final3D=${finalRect} buffer=${last?.buf} first3DVisible=${firstScene?.t}ms firstOverlay=${firstOverlay?.t}ms@${firstOverlay?.overlay} wrongRectFrames=${bad.length}/${fr.length}${bad.length ? ' e.g. ' + JSON.stringify(bad.slice(0, 3)) : ''} ${bad.length || !finalRect ? 'FAIL' : 'PASS'}`);
  if (bad.length || !finalRect) process.exitCode = 1;
}
const s1 = await summarise(t0, now0);
const lastHoleRel = s1.lastHole >= 0 ? Math.round(s1.lastHole - t0) : -1;
completeAt = s1.lastHole >= 0 ? lastHoleRel : (s1.firstVisible ? Math.round(s1.firstVisible - t0) : -1);
const beige = shots.filter(s => s.beige).length;
console.log('  js5', JSON.stringify(await p.evaluate(() => ({ js5: (window as any).__js5?.stats, store: (window as any).__js5?.storeStats }))));
console.log(`LOGIN  worldVisible=${s1.firstVisible ? Math.round(s1.firstVisible - t0) : -1}ms allVisibleCellsBuilt=${completeAt}ms holeFrames=${s1.holeFrames}/${s1.visible} holeCellFrames=${s1.holeCellFrames} maxHoleCells=${s1.maxHoles} beigeShots=${beige}/${shots.length} clearPxShots>2%=${shots.filter(s => s.clearPx > 0).length} frame p50=${s1.p50.toFixed(1)} p99=${s1.p99.toFixed(1)} max=${s1.max.toFixed(1)}`);
if (process.env.SCENARIO === '0') { await b.close(); process.exit(0); }

// ---- phase 2: streaming (~60 s): run across map-square borders and teleport
const sess = () => p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y, plane: w.plane, rights: w.rights }; });
const start = await sess();
console.log('start', JSON.stringify(start));
const shotsBefore = shots.length;
const tA = await p.evaluate(() => performance.now());
async function go(tx: number, ty: number, maxMs = 16000) {
  const tEnd = Date.now() + maxMs; let lastSend = 0;
  while (Date.now() < tEnd) {
    const pos = await sess(); if (Math.abs(pos.x - tx) <= 1 && Math.abs(pos.y - ty) <= 1) return true;
    if (Date.now() - lastSend > 2500) { lastSend = Date.now(); const step = (a: number, b: number) => a + Math.max(-20, Math.min(20, b - a)); await p.evaluate(([x, y]) => (window as any).__session.walk(x, y, true), [step(pos.x, tx), step(pos.y, ty)]); }
    await shoot('walk'); await p.waitForTimeout(150);
  }
  return false;
}
async function tele(x: number, y: number) {
  await p.evaluate(([x, y]) => (window as any).__session.command(`tele ${x} ${y}`), [x, y]);
  const tEnd = Date.now() + 15000;
  while (Date.now() < tEnd) { const pos = await sess(); if (Math.abs(pos.x - x) <= 1 && Math.abs(pos.y - y) <= 1) break; await p.waitForTimeout(100); }
  for (let i = 0; i < 25; i++) { await shoot('tele'); await p.waitForTimeout(150); }
}
const legs: [string, () => Promise<unknown>][] = [
  ['run west 40', () => go(start.x - 40, start.y)],
  ['run north 40', () => go(start.x - 40, start.y + 40)],
  ['tele Varrock 3213,3424', () => tele(3213, 3424)],
  ['run north to 3470', () => go(3213, 3470)],
  ['tele Draynor 3093,3248', () => tele(3093, 3248)],
  ['run east 40', () => go(3133, 3248)],
];
for (const [name, f] of legs) { const ok = await f(); console.log(`  leg ${name}: ${ok === false ? 'not reached' : 'ok'} at ${JSON.stringify(await sess())}`); }
const tB = await p.evaluate(() => performance.now());
const s2 = await summarise(tA, tB), sh = shots.slice(shotsBefore);
console.log(`STREAM ${((tB - tA) / 1000).toFixed(0)}s regionPackets=${s2.rebuilds - s1.rebuilds} loadingFrames=${s2.loadingFrames} holeFrames=${s2.holeFrames}/${s2.visible} holeCellFrames=${s2.holeCellFrames} maxHoleCells=${s2.maxHoles} shots=${sh.length} clearPxShots=${sh.filter(s => s.clearPx > 0).length} clearPxSum=${sh.reduce((a, s) => a + s.clearPx, 0)} frame p50=${s2.p50.toFixed(1)} p99=${s2.p99.toFixed(1)} max=${s2.max.toFixed(1)}`);
const loadingSpans = await p.evaluate(({ tA, tB }) => { const f = (window as any).__holes.frames.filter((x: any) => x.t >= tA && x.t <= tB); const out: number[] = []; let s = -1; for (const x of f) { if (x.loading && s < 0) s = x.t; if (!x.loading && s >= 0) { out.push(Math.round(x.t - s)); s = -1; } } return out; }, { tA, tB });
console.log(`  loading screens (ms): ${loadingSpans.join(' ') || 'none'}`);
console.log('  memory', JSON.stringify(await p.evaluate(() => (window as any).__scene.memory())));
await b.close();
