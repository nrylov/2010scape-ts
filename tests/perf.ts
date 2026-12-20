/**
 * WebKit frame-time profiler for the in-world client. usage: bun tests/perf.ts [url] [quality] [scenario,...]
 * Scenarios: load (login -> settled), settle, walk (cross a map-square border), rotate (hold camera key), ui (open tabs), npcs (20 extra NPCs).
 * Per scenario prints a frame-time histogram (rAF intervals), worst frames and a per-component breakdown (sync main-thread ms inside wrapped
 * functions: scene.render, ui paint, actors, minimap tile, texture generation, region mesh, packet handling) plus main-thread stalls seen by a
 * MessageChannel probe (WebKit has no longtask API). Numbers are for one machine / one run; compare before/after with the same script.
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { fillLogin } from './login-helper.ts';
const quality = process.argv[3] ?? 'high';
const only = (process.argv[4] ?? 'load,settle,walk,rotate,ui,npcs').split(',');
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const [vw, vh] = (process.env.VIEW ?? '1280x800').split('x').map(Number);
const p = await b.newPage({ viewport: { width: vw, height: vh }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
p.on('pageerror', e => console.log('pageerror', String(e).slice(0, 200)));
await p.addInitScript(`window.__exp = ${JSON.stringify(process.env.EXP ?? '')};`);
await p.addInitScript(() => {
  const P: any = (window as any).__perf = { cur: {} as Record<string, [number, number, number]>, frames: [] as { t: number; dt: number; c: Record<string, [number, number, number]> }[], stalls: [] as { t: number; ms: number }[], spans: [] as { name: string; t0: number; t1: number }[], on: false };
  P.add = (name: string, ms: number) => { const e = P.cur[name] ??= [0, 0, 0]; e[0] += ms; e[1]++; if (ms > e[2]) e[2] = ms; };
  P.wrap = (o: any, m: string, name: string) => { const f = o[m]; if (!f || f.__w) return; const w = function (this: any, ...a: any[]) { const t = performance.now(); try { return f.apply(this, a); } finally { P.add(name, performance.now() - t); } }; (w as any).__w = 1; o[m] = w; };
  P.span = (o: any, m: string, name: string) => { const f = o[m]; if (!f || f.__s) return; const w = function (this: any, ...a: any[]) { const t0 = performance.now(); const r = f.apply(this, a); if (r?.then) r.then(() => P.spans.push({ name, t0, t1: performance.now() })); return r; }; (w as any).__s = 1; o[m] = w; };
  // time every WebGL2 / Canvas2D call (sync cost on the main thread)
  for (const [proto, tag] of [[WebGL2RenderingContext.prototype, 'gl.'], [CanvasRenderingContext2D.prototype, 'c2d.']] as const) {
    for (const k of Object.getOwnPropertyNames(proto)) { const d = Object.getOwnPropertyDescriptor(proto, k); if (!d || typeof d.value !== 'function' || k === 'constructor') continue; const f = d.value; (proto as any)[k] = function (this: any, ...a: any[]) { if (!P.on) return f.apply(this, a); const t = performance.now(); try { return f.apply(this, a); } finally { const ms = performance.now() - t; if (ms >= 1 || tag === 'gl.' && /^(compile|link|get(Program|Shader|Parameter|Error)|finish|readPixels|texStorage|tex.*Image|generateMipmap|bufferData|renderbufferStorage|blit)/.test(k)) P.add(tag + k, ms); } }; }
  }
  if ((window as any).__exp === 'nomip') WebGL2RenderingContext.prototype.generateMipmap = function () {};
  let last = performance.now();
  const loop = (t: number) => { requestAnimationFrame(loop); if (P.on) { P.frames.push({ t, dt: t - last, c: P.cur }); } P.cur = {}; last = t; };
  requestAnimationFrame(loop);
  const mc = new MessageChannel(); let pl = performance.now();
  mc.port1.onmessage = () => { const n = performance.now(); if (P.on && n - pl > 40) P.stalls.push({ t: n, ms: n - pl }); pl = n; setTimeout(() => mc.port2.postMessage(0), 4); };
  mc.port2.postMessage(0);
  P.hook = () => {
    const w = window as any, s = w.__scene, v = w.__view; if (!s || !v || P.hooked === s) return; P.hooked = s;
    P.wrap(s, 'render', 'scene.render'); P.wrap(s, 'upload', 'scene.upload'); P.wrap(s.actors, 'update', 'actors.update'); P.wrap(s.actors, 'setActors', 'actors.setActors');
    P.wrap(s.actors, 'draw', 'actors.draw'); P.wrap(s.textures, 'remap', 'tex.remap'); P.wrap(v, 'actorList', 'view.actorList');
    P.wrap(v.ui, 'paint', 'ui.paint'); P.wrap(v.ui, 'packet', 'ui.packet(sync)'); P.wrap(v, 'minimapSnapshot', 'view.minimapSnapshot');
    P.wrap(s.data, 'buildSquare', 'data.buildSquare(sync)'); P.wrap(s.textures, 'prepare', 'tex.prepare(sync)'); P.wrap(s, 'renderMinimap', 'minimap(sync)');
    P.span(s, 'loadRegion', 'loadRegion'); P.span(s.data, 'buildSquare', 'buildSquare'); P.span(s.textures, 'prepare', 'tex.prepare'); P.span(s, 'renderMinimap', 'minimap');
    P.wrap(v.picker ?? {}, 'preload', 'picker.preload');
  };
  setInterval(() => P.hook(), 50);
});
await p.goto(`${process.argv[2] ?? 'http://127.0.0.1:59331/'}?debug&directlogin=1&quality=${quality}`);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(3000);
const mark = () => p.evaluate(() => { const P = (window as any).__perf; P.frames.length = 0; P.stalls.length = 0; P.spans.length = 0; P.on = true; return performance.now(); });
const report = async (name: string) => {
  const r = await p.evaluate(() => { const P = (window as any).__perf; P.on = false; return { frames: P.frames.map((f: any) => ({ t: f.t, dt: f.dt, c: f.c })), stalls: P.stalls, spans: P.spans }; });
  const f = r.frames as { t: number; dt: number; c: Record<string, number[]> }[];
  if (f.length < 3) { console.log(name, 'no frames'); return; }
  const dts = f.map(x => x.dt).sort((a, b) => a - b), span = f[f.length - 1].t - f[0].t;
  const pct = (q: number) => dts[Math.min(dts.length - 1, Math.floor(q * dts.length))];
  const bins = [17.5, 20, 25, 33, 50, 100, 1e9], hist = bins.map(() => 0); for (const d of dts) hist[bins.findIndex(x => d <= x)]++;
  console.log(`\n== ${name} (${quality}) ${f.length} frames/${(span / 1000).toFixed(1)}s fps=${(f.length / (span / 1000)).toFixed(1)} p50=${pct(.5).toFixed(1)} p95=${pct(.95).toFixed(1)} p99=${pct(.99).toFixed(1)} max=${dts[dts.length - 1].toFixed(1)}ms`);
  console.log('  hist <=17.5/20/25/33/50/100/>100ms:', hist.join(' '));
  const agg: Record<string, number[]> = {};
  for (const x of f) for (const [k, v] of Object.entries(x.c)) { const a = agg[k] ??= [0, 0, 0]; a[0] += v[0]; a[1] += v[1]; a[2] = Math.max(a[2], v[0]); }
  console.log('  component: total ms | calls | mean/frame ms | worst single frame ms');
  for (const [k, v] of Object.entries(agg).sort((a, b) => b[1][0] - a[1][0])) console.log(`    ${k.padEnd(26)} ${v[0].toFixed(0).padStart(7)} ${String(v[1]).padStart(6)} ${(v[0] / f.length).toFixed(2).padStart(7)} ${v[2].toFixed(1).padStart(7)}`);
  const spikes = f.filter(x => x.dt > 25); if (spikes.length) console.log(`  spikes>25ms (${spikes.length}): ` + spikes.map(x => `${(x.t - f[0].t).toFixed(0)}:${x.dt.toFixed(0)}`).join(' '));
  const worst = [...f].sort((a, b) => b.dt - a.dt).slice(0, 5);
  for (const w of worst) console.log(`  worst ${w.dt.toFixed(0)}ms @${(w.t - f[0].t).toFixed(0)}: ` + Object.entries(w.c).filter(([, v]) => v[0] >= 2).map(([k, v]) => `${k}=${v[0].toFixed(1)}`).join(' '));
  const st = r.stalls as { t: number; ms: number }[]; if (st.length) console.log(`  probe stalls>40ms: ${st.length} max=${Math.max(...st.map(s => s.ms)).toFixed(0)} total=${st.reduce((a, s) => a + s.ms, 0).toFixed(0)}`);
  const sp = r.spans as { name: string; t0: number; t1: number }[]; if (sp.length) { const by: Record<string, number[]> = {}; for (const s of sp) (by[s.name] ??= []).push(s.t1 - s.t0); console.log('  async spans (wall ms): ' + Object.entries(by).map(([k, v]) => `${k} n=${v.length} max=${Math.max(...v).toFixed(0)} sum=${v.reduce((a, b) => a + b, 0).toFixed(0)}`).join(' | ')); }
};
const clickLogin = await fillLogin(p, 'perf' + Math.floor(Math.random() * 1e4));
await mark();
await clickLogin();
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 }).catch(() => console.log('login did not complete'));
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(8000);
if (only.includes('load')) await report('world load (login click + 8s)');
if (only.includes('settle')) { await p.waitForTimeout(6000); await mark(); await p.waitForTimeout(6000); await report('settled idle'); }
if (only.includes('rotate')) { await mark(); await p.keyboard.down('d'); await p.waitForTimeout(Number(process.env.ROT_MS ?? 20000)); await p.keyboard.up('d'); await report('camera rotating (hold d)'); }
if (only.includes('ui')) {
  await mark();
  for (const [x, y] of [[640, 478], [670, 478], [700, 478], [575, 478], [545, 478], [610, 478], [520, 478]]) { await p.mouse.click(x, y); await p.waitForTimeout(700); }
  await report('open interface tabs');
}
if (only.includes('npcs')) {
  await p.evaluate(() => { const v = (window as any).__view, s = (window as any).__scene, orig = v.actorList.bind(v); const list = () => { const out = orig(); const w = v.session.world; for (let i = 0; i < 20; i++) out.push({ id: 'fake' + i, kind: 'npc', x: w.x - 4 + (i % 5) * 2, y: w.y + 2 + Math.floor(i / 5) * 2, plane: w.plane, npcId: [0, 1, 2, 3, 4, 5, 7, 278][i % 8], animation: null }); return out; }; v.actorList = list; });
  await p.waitForTimeout(2500); await mark(); await p.waitForTimeout(6000); await report('20 extra NPCs, idle');
  await mark(); await p.keyboard.down('d'); await p.waitForTimeout(4000); await p.keyboard.up('d'); await report('20 extra NPCs, rotating');
}
if (only.includes('gpu')) {
  // GPU cost per frame with vsync out of the picture: render + gl.finish + readPixels, same session, quality switched at runtime
  const r = await p.evaluate(() => { const s = (window as any).__scene; s.stop(); const out: Record<string, string> = {}; const run = (q: string) => { s.setQuality(q); for (let i = 0; i < 10; i++) s.measureFrame(); const t0 = performance.now(); for (let i = 0; i < 300; i++) s.measureFrame(); const t = [(performance.now() - t0) / 300]; return `mean=${t[0].toFixed(2)}ms canvas=${s.canvas.width}x${s.canvas.height} draws=${s.stats.drawCalls} verts=${s.stats.vertices}`; }; for (const q of ['high', 'safe', 'high', 'safe']) out[q + (out[q] ? '#2' : '')] = run(q); s.start(); return out; });
  console.log('\n== gpu frame cost (render+finish+readPixels, no vsync)'); for (const [k, v] of Object.entries(r)) console.log('  ' + k.padEnd(8) + v);
}
if (only.includes('equiv')) {
  // correctness of cell culling: pixels must match a draw of each square as two whole ranges (no cell culling), same frame
  const r = await p.evaluate(() => { const s = (window as any).__scene; s.stop(); const gl = s.gl, w = s.canvas.width, h = s.canvas.height; const grab = () => { s.render(5000); gl.bindFramebuffer(gl.FRAMEBUFFER, null); const a = new Uint8Array(w * h * 4); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, a); return a; };
    const q: string[] = []; const res: string[] = [];
    for (const quality of ['high', 'safe']) { s.setQuality(quality); const t = 5000; s.render(t); const a = grab(); const stats = { ...s.stats };
      const saved = [...s.batches.values()].map((b: any) => b.cells); for (const b of s.batches.values() as any) { const o = b.mesh.opaqueVertices, tot = b.mesh.totalVertices, big = { x0: -1e6, x1: 1e6, y0: -1e6, y1: 1e6, z0: -1e6, z1: 1e6 }; b.cells = [{ first: 0, count: o, alpha: false, ...big }, ...(tot > o ? [{ first: o, count: tot - o, alpha: true, ...big }] : [])]; }
      const bb = grab(); const stats2 = { ...s.stats }; [...s.batches.values()].forEach((b: any, i: number) => (b.cells = saved[i]));
      let diff = 0, maxd = 0; for (let i = 0; i < a.length; i += 4) { const d = Math.abs(a[i] - bb[i]) + Math.abs(a[i + 1] - bb[i + 1]) + Math.abs(a[i + 2] - bb[i + 2]); if (d > 6) diff++; if (d > maxd) maxd = d; }
      res.push(`${quality}: cells draws=${stats.drawCalls} verts=${stats.vertices} | whole-square draws=${stats2.drawCalls} verts=${stats2.vertices} | pixels differing(>6)=${diff}/${w * h} maxDelta=${maxd}`); }
    s.start(); return res; });
  console.log('\n== cell culling equivalence'); for (const l of r) console.log('  ' + l);
}
if (only.includes('stream')) {
  // region streaming: drop the western column of squares and load them again (what crossing a map-square border does; the scratch world has no data beyond the 3x3 so a real walk cannot stream)
  await mark();
  await p.evaluate(async () => { const s = (window as any).__scene; for (const [k, bt] of [...s.batches.entries()]) if ((k >> 8) === 49) { s.gl.deleteBuffer(bt.vbo); s.gl.deleteVertexArray(bt.vao); s.batches.delete(k); } await s.loadRegion(50, 50); });
  await p.waitForTimeout(1500); await report('region stream (reload 3 squares, textures cached)');
}
if (only.includes('walk')) {
  const pos = await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; });
  await mark();
  await p.evaluate(({ x, y }) => (window as any).__session.walk(x - 30, y), pos);
  await p.waitForTimeout(25000);
  const end = await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; });
  await report(`walk west 30 tiles (${pos.x},${pos.y} -> ${end.x},${end.y}; border at x=3200)`);
}
if (only.includes('soak')) {
  // memory soak (SOAK_MIN minutes, default 5): teleport loop over distant places + short walks; GPU batches / caches must stay bounded
  const places = [[3222, 3218], [3213, 3424], [3093, 3248], [2964, 3378], [3165, 3487], [2757, 3477], [3293, 3174]];
  const end = Date.now() + Number(process.env.SOAK_MIN ?? 5) * 60000, samples: string[] = [];
  for (let i = 0; Date.now() < end; i++) {
    const [x, y] = places[i % places.length];
    await p.evaluate(([x, y]) => (window as any).__session.command(`tele ${x} ${y}`), [x, y]);
    await p.waitForTimeout(6000);
    await p.evaluate(([x, y]) => (window as any).__session.walk(x + 12, y), [x, y]); await p.waitForTimeout(4000);
    const m = await p.evaluate(() => { const s = (window as any).__scene, m = s.memory(); return { ...m, vertexMB: Math.round(m.vertexBytes / 1e6), js5Groups: (window as any).__js5?.groups?.size, heapMB: (performance as any).memory ? Math.round((performance as any).memory.usedJSHeapSize / 1e6) : undefined }; });
    samples.push(`${i}: ${JSON.stringify(m)}`); console.log(`  soak ${i} @${places[i % places.length]}: ${JSON.stringify(m)}`);
  }
}
await b.close();
