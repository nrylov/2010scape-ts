/**
 * Screenshot parity of worker meshing: the renderer harness (render.html, dev server) loads the same 3x3 squares with the scene workers
 * and with `?noworkers` (main-thread meshing), renders one frame at a fixed time and compares every pixel. usage:
 *   bun tests/worker-pixels.ts [renderUrl]   (default http://127.0.0.1:59343/render.html; a vite dev server, it serves the map keys)
 * Writes local/worker-pixels/<place>-{workers,main}.png. Prints differing pixels per place; exit code 1 on any difference.
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync, writeFileSync } from 'node:fs';

const base = process.argv[2] ?? 'http://127.0.0.1:59343/render.html';
const places = [
  { name: 'lumbridge', rx: 50, ry: 50, x: 3222.5, y: 3218.5, yaw: 0.6, pitch: 0.75, dist: 1300 },
  { name: 'varrock', rx: 50, ry: 53, x: 3213.5, y: 3424.5, yaw: 2.2, pitch: 0.6, dist: 1500 },
  { name: 'draynor-water', rx: 48, ry: 50, x: 3093.5, y: 3248.5, yaw: 4.0, pitch: 0.7, dist: 1400 },
];
const OUT = 'local/worker-pixels'; mkdirSync(OUT, { recursive: true });
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
let bad = 0;
for (const pl of places.filter(x => !process.env.PLACES || process.env.PLACES.split(',').includes(x.name))) {
  const grab = async (extra: string) => {
    const ctx = await b.newContext({ viewport: { width: 960, height: 640 }, deviceScaleFactor: 1 }), p = await ctx.newPage(); // isolated per load
    p.setDefaultTimeout(120000);
    p.on('pageerror', e => console.log('pageerror', String(e).slice(0, 200)));
    p.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') console.log('  console', m.type(), m.text().slice(0, 200)); });
    await p.goto(`${base}?still&dpr=1&quality=high&radius=1&rx=${pl.rx}&ry=${pl.ry}&x=${pl.x}&y=${pl.y}&yaw=${pl.yaw}&pitch=${pl.pitch}&dist=${pl.dist}${extra}`);
    for (let i = 0; ; i++) {
      const st = await p.evaluate(() => ({ ready: !!(window as any).__ready, status: document.getElementById('status')?.textContent ?? '', ws: (window as any).__scene?.workerStats, q: (window as any).__scene?.pool?.pending?.length, tex: (window as any).__scene?.pool?.texWaits?.size, slots: (window as any).__scene?.pool?.slots?.map((x: any) => `${x.busy}/${x.tex}/${x.broken ? 'X' : x.alive ? 'ok' : '?'}`).join(' ') }));
      if (st.ready || st.status.startsWith('error')) break;
      if (i && i % 10 === 0) console.log(`  ${pl.name}${extra}: waiting ${i}s ${JSON.stringify(st)}`);
      if (i > 240) throw new Error('load timed out');
      await p.waitForTimeout(1000);
    }
    const err = await p.evaluate(() => (window as any).__ready ? '' : document.getElementById('status')?.textContent); if (err) throw new Error(err);
    await p.waitForTimeout(1500); // particle / texture settles
    const r = await p.evaluate(() => {
      // particles (simulated on the wall clock since their square loaded) and animated locs (sequence phase from the time they were
      // installed) differ between any two loads: not drawn here; everything baked into the meshes is
      const s = (window as any).__scene, gl = s.gl as WebGL2RenderingContext; s.stop(); s.particles.draw = () => {}; s.particles.update = () => {}; s.fx = () => undefined; s.render(5000);
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, px = new Uint8Array(w * h * 4);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let bin = ''; for (let i = 0; i < px.length; i += 0x8000) bin += String.fromCharCode(...px.subarray(i, i + 0x8000));
      return { w, h, b64: btoa(bin), workers: s.pool?.size ?? 0, built: s.workerStats?.builds ?? 0, mem: s.memory() };
    });
    console.log(`  ${pl.name}${extra || ' (workers)'}: ${r.mem.batches} batches, ${r.mem.vertices} vertices`);
    writeFileSync(`${OUT}/${pl.name}-${extra ? 'main' : 'workers'}.png`, await p.screenshot());
    await ctx.close();
    return r;
  };
  // a second worker load shows any remaining load-to-load variation (must be 0 as well)
  const a = await grab(''), a2 = await grab('&again'), m = await grab('&noworkers');
  const px = (r: typeof a) => Buffer.from(r.b64, 'base64');
  const diff = (x: Buffer, y: Buffer) => { let n = 0; const cells = new Map<string, number>(); for (let i = 0; i < x.length; i += 4) if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2]) { n++; const p = i / 4, k = `${Math.floor((p % a.w) / 64)},${Math.floor(Math.floor(p / a.w) / 64)}`; cells.set(k, (cells.get(k) ?? 0) + 1); } return { n, cells: [...cells].sort((u, v) => v[1] - u[1]).slice(0, 6).map(([k, c]) => `${k}:${c}`).join(' ') }; };
  const d = diff(px(a), px(m)), noise = diff(px(a), px(a2)), dm = diff(px(a2), px(m));
  console.log(`${pl.name}: workers=${a.workers} (worker builds ${a.built}) vs main=${m.workers}; ${a.w}x${a.h}; vertices ${a.mem.vertices} vs ${m.mem.vertices}; ` +
    `differing pixels workers/main ${d.n} [${d.cells}], workers#2/main ${dm.n}, workers/workers#2 (noise) ${noise.n} [${noise.cells}]`);
  if (a.mem.vertices !== m.mem.vertices || !a.built || m.workers || d.n || dm.n) bad++;
}
await b.close();
console.log(bad ? 'FAIL' : 'PASS');
process.exit(bad ? 1 : 0);
