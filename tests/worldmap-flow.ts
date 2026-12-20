/** World map / minimap / shortest-path flow (WebKit, local build on :59331): `bun tests/worldmap-flow.ts`.
 *  1. Regression: the world map's Close button (755:44) closes on LEFT click (the map view used to take every press first).
 *  2. Map elements: hover shows the element op ("Open Map"), a left click runs its script (the dungeon area opens).
 *  3. Minimap: left click still walks (Walk here is now a menu entry of the walk); the compass button above it keeps its own click.
 *  4. Double-click on the map sets the server marker -> hint arrow slot on the minimap (hint_mapmarkers / hint_mapedge).
 *  5. Shortest-path plugin: typed destination -> route; one "Walk path" click sends one walk; route on minimap and world map.
 *  Screenshots: local/audit/ours/wmflow-*.png */
import { openClient, sleep } from './interfaces-audit-lib.ts';

let failed = 0;
const check = (name: string, ok: boolean, info?: unknown) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok || info === undefined ? '' : ' ' + JSON.stringify(info)}`); if (!ok) failed++; };
const c = await openClient('ours', 'wmflow' + (process.env.SUFFIX ?? Math.floor(Math.random() * 1e5)));
const p = c.page;
const ev = <T>(f: () => T) => p.evaluate(f);
const hit = (group: number, comp: number) => p.evaluate(([g, k]) => { const h = (window as any).__view.ui.painter.hits.find((h: any) => (h.widget.id >>> 16) === g && (h.widget.id & 0xffff) === k); return h ? { x: h.x + (h.w >> 1), y: h.y + (h.h >> 1) } : null; }, [group, comp]);
const mapOpen = () => ev(() => (window as any).__view.ui.painter.hits.some((h: any) => (h.widget.id >>> 16) === 755));
const openMap = async () => {
  const globe = await ev(() => { const h = (window as any).__view.ui.painter.hits.find((h: any) => h.widget.options?.includes('World Map')); return h ? { x: h.x + (h.w >> 1), y: h.y + (h.h >> 1) } : null; });
  if (globe) await p.mouse.click(globe.x, globe.y);
  for (let i = 0; i < 40 && !(await ev(() => (window as any).__view.ui.worldMap.progress === 100)); i++) await sleep(500);
  await sleep(800);
};

// 1. Close on left click
await openMap();
check('world map opened by the globe', await mapOpen());
const close = await hit(755, 44);
if (close) { await p.mouse.move(close.x, close.y); await sleep(300); }
check('hover text over Close', (await ev(() => (window as any).__view.ui.hoverState()?.option)) === 'Close');
if (close) await p.mouse.click(close.x, close.y);
await sleep(1500);
check('LEFT click on Close closes the world map', !(await mapOpen()));

// 2. Element hover + op
await openMap();
const el = await ev(() => { const b = (window as any).__view.ui.worldMap.boxes.find((b: any) => b.def.actions[0] === 'Open' && b.ix0 > 60 && b.ix1 < 900 && b.iy0 > 60 && b.iy1 < 650); return b ? { x: (b.ix0 + b.ix1) >> 1, y: (b.iy0 + b.iy1) >> 1, n: b.e.n } : null; });
check('an "Open Map" element is on screen', !!el, el);
if (el) {
  await p.mouse.move(el.x, el.y); await sleep(500);
  const hv = await ev(() => (window as any).__view.ui.hoverState());
  check('element hover text is the element op, no scene "Walk here"', hv?.text === 'Open Map', hv);
  await p.mouse.click(el.x, el.y, { button: 'right' }); await sleep(400);
  const rows = await ev(() => (window as any).__view.ui.menu.entries.map((e: any) => `${e.option} ${e.target}`.trim()).reverse());
  check('element right-click menu: Open Map, Cancel', JSON.stringify(rows) === JSON.stringify(['Open Map', 'Cancel']), rows);
  await c.shot('wmflow-element-menu');
  await p.keyboard.press('Escape'); await p.mouse.move(el.x + 150, el.y + 40); await sleep(300);
  const before = await ev(() => (window as any).__view.ui.worldMap.area?.id);
  await p.mouse.move(el.x, el.y); await sleep(300); await p.mouse.click(el.x, el.y); await sleep(5000);
  const after = await ev(() => ({ id: (window as any).__view.ui.worldMap.area?.id, name: (window as any).__view.ui.worldMap.area?.name }));
  check('left click on the element runs its op script (another area opens)', after.id !== undefined && after.id !== before, after);
  await c.shot('wmflow-element-opened');
}
// 4. double-click marker -> minimap hint (server varp 1159 + hint slot 7)
const view = await hit(755, 28);
if (view) { await p.mouse.dblclick(view.x - 120, view.y - 60); await sleep(2500); }
const hints = await ev(() => [...(window as any).__view.session.world.hints.values()]);
check('double-click on the map sets the marker hint (server hint arrow)', hints.length > 0, hints);
await c.shot('wmflow-marker');
if (close) await p.mouse.click(close.x, close.y);
await sleep(1500);
check('closed again', !(await mapOpen()));
await c.shot('wmflow-minimap-hint');

// 3. minimap walk and the compass
const mm = await ev(() => { const h = (window as any).__view.ui.painter.hits.find((h: any) => h.widget.contentType === 1338); return h ? { x: h.x + (h.w >> 1), y: h.y + (h.h >> 1) } : null; });
if (mm) { await p.mouse.move(mm.x + 20, mm.y + 10); await sleep(300); }
check('minimap hover text is Walk here', (await ev(() => (window as any).__view.ui.hoverState()?.option)) === 'Walk here');
if (mm) await p.mouse.click(mm.x + 20, mm.y + 10);
await sleep(300);
check('minimap left click walks (destination flag set)', !!(await ev(() => (window as any).__view.flag)));
await sleep(3000);
const compass = await ev(() => { const h = (window as any).__view.ui.painter.hits.find((h: any) => h.widget.options?.includes('Face North')); return h ? { x: h.x + (h.w >> 1), y: h.y + (h.h >> 1) } : null; });
await ev(() => { (window as any).__plugins.camera.yaw = 600; });
if (compass) { await p.mouse.move(compass.x, compass.y); await sleep(200); await p.mouse.click(compass.x, compass.y); await sleep(1500); }
check('compass "Face North" works on left click', !!compass && (await ev(() => (window as any).__plugins.camera.yaw)) % 2048 < 40, await ev(() => (window as any).__plugins.camera.yaw));

// 5. shortest path plugin
await ev(() => { const pl = (window as any).__plugins; pl.setEnabled('shortest-path', true, false); });
const me = await ev(() => { const w = (window as any).__view.session.world; return { x: w.x, y: w.y }; });
const dest = `${me.x + 60},${me.y + 25}`;
await p.evaluate((d: string) => (window as any).__plugins.setConfigValue('shortest-path', 'destination', d), dest);
for (let i = 0; i < 30 && !(await ev(() => (window as any).__plugins.get('shortest-path').route)); i++) await sleep(300);
const route = await ev(() => { const pl = (window as any).__plugins.get('shortest-path'), r = pl?.route; return { dest: pl?.dest, info: (window as any).__plugins.list().find((x: any) => x.id === 'shortest-path'), n: r?.tiles.length ?? 0, complete: !!r?.complete, end: r?.tiles.at(-1), exact: r ? r.exact.filter(Boolean).length : 0 }; });
check('route computed to the typed destination', !!route.n && route.n > 30 && route.complete, route);
await sleep(800);
await c.shot('wmflow-route-scene');
const vp = await ev(() => { const r = (window as any).__view.ui.painter.hits.find((h: any) => h.widget.contentType === 1337); return r ? { x: r.x + (r.w >> 1), y: r.y + (r.h >> 1) } : null; });
const sent0 = await ev(() => (window as any).__view.flag ? `${(window as any).__view.flag.x},${(window as any).__view.flag.y}` : '');
if (vp) { await p.mouse.click(vp.x - 120, vp.y + 60, { button: 'right' }); await sleep(500); }
const opts = await ev(() => (window as any).__view.ui.menu.entries.map((e: any) => e.option).reverse());
check('3D view menu has Walk path / Clear path', opts.includes('Walk path') && opts.includes('Clear path'), opts);
await c.shot('wmflow-route-menu');
const row = opts.indexOf('Walk path');
if (row >= 0) {
  const pos = await p.evaluate((i: number) => { const m = (window as any).__view.ui.menu; return { x: m.x + 10, y: m.y + 19 + 16 * i + 8 }; }, row);
  await p.mouse.click(pos.x, pos.y); await sleep(400);
}
const sent1 = await ev(() => (window as any).__view.flag ? `${(window as any).__view.flag.x},${(window as any).__view.flag.y}` : '');
check('"Walk path" sent one walk to a route tile', !!sent1 && sent1 !== sent0, { sent0, sent1 });
await sleep(4000);
await c.shot('wmflow-route-walking');
await openMap();
await c.shot('wmflow-route-worldmap');
check('route still present for the world map line', !!(await ev(() => (window as any).__plugins.get('shortest-path').route?.tiles.length)));
const errs = await ev(() => (window as any).__view.ui.worldMap.errors.slice(0, 3));
check('no world-map errors', errs.length === 0, errs);
await c.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
