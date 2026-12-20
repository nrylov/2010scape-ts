/**
 * W07 scene completeness check in WebKit against the scratch stack. usage: bun tests/scene-world.ts [baseUrl] [phase,...]
 * Phases: load (window + planes), stairs (Lumbridge castle ladders/stairs, roofs), walk (cross squares, eviction counters), door (live loc change).
 * Screenshots go to local/w07/.
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld, check } from './helpers/login.ts';
const phases = (process.argv[3] ?? 'load,stairs,walk,door').split(',');
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text()));
await p.addInitScript(() => {
  const w: any = window; w.__long = [];
  w.__perf = { add: (name: string, ms: number) => { if (ms >= 6) w.__long.push({ t: Math.round(performance.now()), name, ms: Math.round(ms) }); } };
  for (const k of Object.getOwnPropertyNames(WebGL2RenderingContext.prototype)) { const d = Object.getOwnPropertyDescriptor(WebGL2RenderingContext.prototype, k); if (!d || typeof d.value !== 'function' || k === 'constructor') continue; const f = d.value; (WebGL2RenderingContext.prototype as any)[k] = function (this: any, ...a: any[]) { const t = performance.now(); try { return f.apply(this, a); } finally { const ms = performance.now() - t; if (ms >= 6) w.__long.push({ t: Math.round(t), name: 'gl.' + k, ms: Math.round(ms) }); } }; }
  setInterval(() => { const s = w.__scene, v = w.__view; if (!s || s.__w) return; s.__w = 1; for (const [o, m] of [[s, 'upload'], [s, 'render'], [s, 'removeSquare'], [s, 'applyBatchRoof'], [s, 'updateRoofs'], [s.textures, 'remap'], [s.shadows, 'add'], [v, 'buildMinimapSquare'], [v.picker, 'prepareSquare']] as any) { const f = o?.[m]; if (!f) continue; o[m] = function (this: any, ...a: any[]) { const t = performance.now(); const r = f.apply(this, a); const ms = performance.now() - t; if (ms >= 6) w.__long.push({ t: Math.round(t), name: m + '(sync)', ms: Math.round(ms) }); return r; }; } }, 50);
});
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'w07' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
const settle = () => p.evaluate(() => (window as any).__stream.settled());
const shot = (n: string) => p.screenshot({ path: `local/w07/${n}.png` });
const state = () => p.evaluate(() => { const w = (window as any).__session.world, s = (window as any).__scene, st = (window as any).__stream; return { pos: [w.x, w.y, w.plane], batches: s.batches.size, mem: s.memory(), roof: s.stats.hiddenRoofTiles, stream: { ...st.stats, window: st.stats.window.length }, errors: s.data.diagnostics.slice(-3) }; });
const tele = async (x: number, y: number, plane = 0) => { await p.evaluate(c => (window as any).__session.command(c), `tele ${x} ${y} ${plane}`); await p.waitForTimeout(2500); await settle(); await p.waitForTimeout(500); };
const log = async (label: string) => { const st = await state(); console.log(label, JSON.stringify(st)); check(`${label}: scene built (batches) without diagnostics`, st.batches > 0 && st.errors.length === 0, JSON.stringify({ batches: st.batches, errors: st.errors })); };
await settle();
if (phases.includes('load')) { await log('load'); await shot('w07-load'); }
if (phases.includes('stairs')) {
  // Lumbridge castle: ground floor, then up the stairs
  await tele(3210, 3216, 0); await shot('w07-castle-0'); await log('castle-0');
  await tele(3206, 3228, 1); await shot('w07-castle-1'); await log('castle-1');
  await tele(3206, 3228, 2); await shot('w07-castle-2'); await log('castle-2');
  await tele(3222, 3218, 0); await shot('w07-outside'); await log('outside');
}
if (phases.includes('walk')) {
  await tele(3200, 3218, 0); await log('border-before');
  for (const [x, y] of [[3150, 3218], [3100, 3218], [3300, 3218]]) { await tele(x, y, 0); await log(`at ${x},${y}`); }
  await shot('w07-walk-end');
}
if (phases.includes('door')) {
  // find a door in the loaded squares near spawn, open it through the server and watch the scene update live
  await tele(3222, 3218, 0);
  const door = await p.evaluate(() => {
    const w: any = window, s = w.__scene, v = w.__view, world = w.__session.world; const out: any[] = [];
    for (const list of s.data.pickLocs.values()) for (const r of list) { if (r.level !== 0 || r.p.plane !== 0) continue; const t = v.picker.defs.loc(r.p.id); if (t && /^(Door|Large door|Gate)$/.test(t.name ?? '') && ![...world.objects.values()].some((o: any) => Math.abs(o.x - r.p.x) <= 1 && Math.abs(o.y - r.p.y) <= 1) && (t.actions ?? t.options ?? []).some((a: any) => /open/i.test(a ?? ''))) out.push({ id: r.p.id, x: r.p.x, y: r.p.y, d: Math.hypot(r.p.x - world.x, r.p.y - world.y), name: t.name }); }
    return out.sort((a, b) => a.d - b.d)[0];
  });
  console.log('door', JSON.stringify(door));
  if (door) {
    await tele(door.x, door.y - 1, 0);
    await p.evaluate(yaw => { const c = (window as any).__view.plugins.camera; c.yaw = yaw; c.pitch = 380; c.zoom = 0.9; }, Number(process.env.YAW ?? 1024));
    await p.waitForTimeout(700);
    const at = await p.evaluate(d => { const s = (window as any).__scene, r = s.canvas.getBoundingClientRect(), t = s.tileToScreen(d.x + 0.5, d.y + 0.5, 40); return t && { x: r.left + t.x, y: r.top + t.y }; }, door);
    console.log('door on screen', JSON.stringify(at));
    const clip = at ? { x: Math.max(0, Math.min(1024 - 240, at.x - 120)), y: Math.max(0, Math.min(768 - 240, at.y - 120)), width: 240, height: 240 } : undefined;
    await p.screenshot({ path: 'local/w07/w07-door-closed.png', clip });
    const before = await p.evaluate(() => ({ ...(window as any).__stream.stats }));
    const t0 = Date.now();
    await p.evaluate(d => (window as any).__session.objectOption(0, d.id, d.x, d.y), door);
    await p.waitForFunction(n => (window as any).__stream.stats.rebuilt > n, before.rebuilt, { timeout: 15000 }).catch(() => console.log('no rebuild observed'));
    console.log('door rebuild latency ms', Date.now() - t0);
    await settle(); await p.waitForTimeout(800); await p.screenshot({ path: 'local/w07/w07-door-open.png', clip });
    await log('door-after');
    console.log('objects', JSON.stringify(await p.evaluate(() => [...(window as any).__session.world.objects.values()].slice(0, 6))));
  }
}
if (phases.includes('dynamic')) {
  // synthetic RebuildDynamic: copy the 13x13 chunks around Lumbridge (chunk 402,402) to instance chunk 800,800, plane for plane, rotation 0 then 1
  await tele(3222, 3218, 0); await shot('w07-dyn-source');
  for (const rot of [0, 1]) {
    await p.evaluate(rot => {
      const w: any = (window as any).__session.world, tpl: number[] = [];
      for (let plane = 0; plane < 4; plane++) for (let cx = 0; cx < 13; cx++) for (let cy = 0; cy < 13; cy++) tpl.push((plane << 24) | ((396 + cx) << 14) | ((396 + cy) << 3) | (rot << 1));
      w.lastRebuild = { chunkX: 800, chunkY: 800, baseX: 6352, baseY: 6352, force: true, dynamic: true, templates: tpl, keys: new Map(w.lastRebuild.keys) };
      w.x = 6406; w.y = 6402; w.plane = 0; w.baseX = 6352; w.baseY = 6352;
      (window as any).__stream.sync();
    }, rot);
    await p.waitForTimeout(500); await settle(); await p.waitForTimeout(800);
    await shot(`w07-dyn-rot${rot}`); await log(`dynamic rot ${rot}`);
  }
}
if (phases.includes('longwalk')) {
  // walk ~130 tiles west through two region rebuilds, recording frame times and main-thread stalls
  await tele(3233, 3235, 0);
  await p.evaluate(() => {
    const w: any = window; w.__fr = { dts: [] as number[], last: performance.now(), stop: false };
    w.__fr.ts = []; const loop = (t: number) => { if (w.__fr.stop) return; w.__fr.dts.push(t - w.__fr.last); if (t - w.__fr.last > 33) w.__fr.ts.push({ t: Math.round(t), dt: Math.round(t - w.__fr.last) }); w.__fr.last = t; requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  });
  const t0 = Date.now(), samples: string[] = [];
  for (;;) {
    await p.evaluate(() => { const w = (window as any).__session; w.walk(w.world.x, w.world.y + 22); });
    await p.waitForTimeout(4000);
    const st = await state(); samples.push(`${st.pos[0]},${st.pos[1]} sq=${st.mem.squares} built=${st.stream.built} evicted=${st.stream.evicted} q=${st.stream.queue} gpuMB=${(st.mem.vertexBytes / 1048576).toFixed(0)}`);
    if (st.pos[1] >= 3235 + 125 || Date.now() - t0 > 110000) break;
  }
  const fr = await p.evaluate(() => { const f = (window as any).__fr; f.stop = true; (window as any).__bad = f.ts.filter((x: any) => x.dt > 33); const d = f.dts.slice(2).sort((a: number, b: number) => a - b); return { n: d.length, p50: d[Math.floor(d.length * .5)], p99: d[Math.floor(d.length * .99)], max: d[d.length - 1], over33: d.filter((x: number) => x > 33).length, over50: d.filter((x: number) => x > 50).length }; });
  console.log('longwalk samples\n  ' + samples.join('\n  ')); console.log('longwalk frames', JSON.stringify(fr)); console.log('bad frames', JSON.stringify(await p.evaluate(() => (window as any).__bad))); console.log('long sync pieces', JSON.stringify(await p.evaluate(() => (window as any).__long.slice(-40)))); await log('longwalk-end'); await shot('w07-longwalk-end');
}
console.log('errors', JSON.stringify(errors.slice(0, 10)));
await b.close();
