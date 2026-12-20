/** WebKit check of the zoom / view-distance plugin in a live world: default vs zoomed-out + far fog screenshots, picking while zoomed
 *  (the tile under the pointer is the tile the player walks to), wheel gating over interfaces, persistence, and fps at max distance.
 *  usage: bun tests/view-distance-flow.ts [baseUrl]. Screenshots: local/view-distance-*.png. Exits 1 on any failed check. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 308); await p.keyboard.type('vd' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 401);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const fails: string[] = []; const results: Record<string, unknown> = {};
const check = (name: string, ok: boolean, detail?: unknown) => { results[name] = detail ?? ok; if (!ok) fails.push(name); };
const shot = (n: string) => p.screenshot({ path: `local/view-distance-${n}.png` });
const measure = (ms: number) => p.evaluate(ms => new Promise<number>(res => { let n = 0; const t0 = performance.now(); const f = (t: number) => { n++; if (t - t0 < ms) requestAnimationFrame(f); else res(n / ((t - t0) / 1000)); }; requestAnimationFrame(f); }), ms);
const P = (e: string) => p.evaluate(e);
// capture the overlay projection helper through a probe plugin
await p.evaluate(() => (window as any).__plugins.register({ id: 'vd-probe', name: 'probe', enabledByDefault: true, onRender(g: any) { (window as any).__g = g; } }, 'dynamic'));
await p.waitForTimeout(500);

await shot('default');
check('plugin is off by default', !!await P(`!__plugins.list().find(x => x.id === 'view-distance').enabled`));
const baseline = await P(`({ eyeDist: Math.hypot(...['x','y','z'].map(k => __scene.freeCamera[k] - 0)), fc: __scene.freeCamera, vs: { ...__scene.viewSettings } })`) as any;
const fpsDefault = await measure(4000);

await P(`__plugins.setEnabled('view-distance', true)`);
await P(`__plugins.setConfigValue('view-distance', 'zoomMin', 0.3)`); await P(`__plugins.setConfigValue('view-distance', 'zoom', 0.35)`);
await P(`__plugins.setConfigValue('view-distance', 'drawDistance', 100)`); await P(`__plugins.setConfigValue('view-distance', 'fogScale', 3)`);
await p.waitForTimeout(1500);
const st = await P(`({ zoom: __plugins.camera.zoom, vs: { ...__scene.viewSettings }, limits: { ...__plugins.cameraLimits } })`) as any;
check('zoom reached 0.35 (distance x2.9), below the original 0.45 limit', Math.abs(st.zoom - 0.35) < 0.02, st);
check('scene received draw/fog settings', st.vs.drawDistanceTiles === 100 && st.vs.fogScale === 3, st.vs);
await shot('zoomed-out-far-fog');
const fpsFar = await measure(4000);
// the same view with default draw distance/fog but zoomed out, for the visual comparison
await P(`__plugins.setConfigValue('view-distance', 'drawDistance', 0)`); await P(`__plugins.setConfigValue('view-distance', 'fogScale', 1)`); await p.waitForTimeout(500);
await shot('zoomed-out-default-fog');
await P(`__plugins.setConfigValue('view-distance', 'drawDistance', 100)`); await P(`__plugins.setConfigValue('view-distance', 'fogScale', 3)`); await p.waitForTimeout(500);

// ---- picking while zoomed: click a tile, the player must walk to exactly the tile screenToTile reported under the cursor
const rect = await P(`(r => ({ l: r.left, t: r.top, w: r.width, h: r.height }))(__scene.canvas.getBoundingClientRect())`) as any;
const me0 = await P(`({ x: __session.world.x, y: __session.world.y })`) as any;
let picked: any;
for (const [fx, fy] of [[0.5, 0.62], [0.42, 0.66], [0.58, 0.64], [0.5, 0.7], [0.36, 0.6], [0.5, 0.55], [0.6, 0.55], [0.4, 0.55], [0.5, 0.8]]) {
  const px = rect.l + rect.w * fx, py = rect.t + rect.h * fy;
  const t = await p.evaluate(([x, y]) => { const s = (window as any).__scene, r = (window as any).__scene.canvas.getBoundingClientRect(); const t = s.screenToTile(x - r.left, y - r.top); return t ? { x: t.x, y: t.y } : null; }, [px, py]) as any;
  if (t && Math.abs(t.x - me0.x) <= 8 && Math.abs(t.y - me0.y) <= 8 && (t.x !== me0.x || t.y !== me0.y)) { picked = { px, py, ...t }; break; }
}
check('found a pickable tile near the player', !!picked, picked);
if (picked) {
  // independent reprojection: the overlay projects the tile centre back; the cursor must fall inside that tile's screen polygon
  const poly = await p.evaluate(([x, y]) => (window as any).__g.tilePolygon(x, y), [picked.x, picked.y]) as any[] | undefined;
  const g = await p.evaluate(() => { const g = (window as any).__g; return { w: g.width, h: g.height }; }) as any;
  const sx = (picked.px - rect.l) * g.w / rect.w, sy = (picked.py - rect.t) * g.h / rect.h;
  const inside = !!poly && (() => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if ((poly[i].y > sy) !== (poly[j].y > sy) && sx < (poly[j].x - poly[i].x) * (sy - poly[i].y) / (poly[j].y - poly[i].y) + poly[i].x) c = !c; return c; })();
  check('cursor lies inside the reprojected tile polygon (projection and picking agree)', inside, { picked, poly });
  await p.mouse.move(picked.px, picked.py); await p.waitForTimeout(300); await shot('zoomed-pick');
  await p.mouse.click(picked.px, picked.py);
  let end: any; for (let i = 0; i < 40; i++) { await p.waitForTimeout(500); end = await P(`({ x: __session.world.x, y: __session.world.y })`); if (end.x === picked.x && end.y === picked.y) break; }
  check('player walked to the tile that was under the cursor', end.x === picked.x && end.y === picked.y, { from: me0, picked: [picked.x, picked.y], end });
}

await P(`__plugins.setConfigValue('view-distance', 'zoom', 0.7)`); await p.waitForTimeout(800);
// ---- wheel: zooms over the 3D view, not over an interface (inventory) ----
const z0 = await P(`__plugins.camera.zoom`) as number;
await p.mouse.move(rect.l + rect.w * 0.4, rect.t + rect.h * 0.4); await p.mouse.wheel(0, 300); await p.waitForTimeout(800);
const z1 = await P(`__plugins.camera.zoom`) as number;
check('wheel down over the scene zooms out', z1 < z0 - 0.02, { z0, z1 });
const ov = await p.evaluate(() => { const c = [...document.querySelectorAll('canvas')].pop()!.getBoundingClientRect(); return { x: c.right - 90, y: c.top + 330 }; }) as any;
if (ov) { await p.mouse.move(ov.x, ov.y); await p.mouse.wheel(0, -300); await p.waitForTimeout(800); const z2 = await P(`__plugins.camera.zoom`) as number; check('wheel over the interface panel does not zoom', Math.abs(z2 - z1) < 0.02, { z1, z2, at: ov }); }
// ---- persistence and off switch ----
check('config persisted in localStorage', !!await P(`(c => c.drawDistance === 100 && c.fogScale === 3 && c.zoom < 1)(JSON.parse(localStorage.getItem('rs623-plugin:view-distance:config')))`));
await P(`__plugins.setEnabled('view-distance', false)`); await p.waitForTimeout(1200);
const off = await P(`({ vs: { ...__scene.viewSettings }, zoom: __plugins.camera.zoom, lim: { ...__plugins.cameraLimits } })`) as any;
check('disabled: renderer and camera are back to the original', off.vs.drawDistanceTiles === undefined && off.vs.fogScale === 1 && off.vs.fog === undefined && off.zoom <= 1.6 && off.lim.zoomMax === 1.6, off);
await shot('off-again');
console.log(JSON.stringify({ fpsDefault: +fpsDefault.toFixed(1), fpsFarMax: +fpsFar.toFixed(1), baselineVs: baseline.vs, results, errors }, null, 1));
await b.close();
if (fails.length || errors.length) { console.log('FAILED:', fails, errors.slice(0, 3)); process.exit(1); }
