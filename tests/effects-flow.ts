/** W09 effects check in WebKit against the scratch stack. usage: bun tests/effects-flow.ts [baseUrl] [phase,...]  phases: spell, ground, locs. Shots: local/w09/ */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
mkdirSync('local/w09', { recursive: true });
const phases = (process.argv[3] ?? 'spell,ground,locs').split(',');
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => (m.type() === 'error') && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForFunction(() => (window as any).__titleScene?.ready, null, { timeout: 90000 }); await p.waitForTimeout(3000);
await p.mouse.click(512, 308); await p.keyboard.type('e' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 401);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const cmd = (c: string) => p.evaluate(c => (window as any).__session.command(c), c);
const shot = (n: string) => p.screenshot({ path: `local/w09/${n}.png` });
const fx = () => p.evaluate(() => { const e = (window as any).__effects; return e && { ...e.stats }; });
const results: Record<string, unknown> = {};
const tele = async (x: number, y: number, plane = 0) => { await cmd(`tele ${x} ${y} ${plane}`); await p.waitForTimeout(2500); await p.evaluate(() => (window as any).__stream.settled()); await p.waitForTimeout(500); };
const widgetPoint = (pred: string) => p.evaluate(pred => { const v = (window as any).__view, h = (v.ui.painter.hits as any[]).find(new Function('h', 'return ' + pred) as any); if (!h) return null; const r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765; return { x: r.left + (h.clip[0] + h.clip[2]) / 2 * s, y: r.top + (h.clip[1] + h.clip[3]) / 2 * s }; }, pred);
const rowsOf = () => p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => `${e.option} | ${e.target} | ${e.action}`).reverse());

if (phases.includes('spell')) {
  for (const c of ['empty', 'item 1381 1', 'item 556 200', 'item 558 200']) {await cmd(c); await p.waitForTimeout(300);} await p.waitForTimeout(800); await p.mouse.click(785,186); await p.waitForTimeout(500); await p.mouse.click(707,229); await p.waitForTimeout(900); for (const c of []) { await cmd(c); await p.waitForTimeout(300); }
  await tele(3222, 3218); await shot('pre');
  await p.mouse.click(875, 186); await p.waitForTimeout(800);
  const ws = await widgetPoint('h.widget.id >>> 16 === 192 && h.widget.opBase.includes("Wind Strike")');
  results.ws = ws;
  if (ws) {
    await p.mouse.click(ws.x, ws.y, { button: 'right' }); await p.waitForTimeout(400);
    const cast = await p.evaluate(() => { const v = (window as any).__view, m = v.ui.menu, r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765, i = m.entries.findIndex((e: any) => e.action === 19); return i < 0 ? null : { x: r.left + (m.x + 20) * s, y: r.top + (m.baseline(i) - 5) * s }; });
    await p.mouse.click(cast!.x, cast!.y); await p.waitForTimeout(400);
    const findNpc = () => p.evaluate(() => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(); for (const n of w.npcs.values()) { const d = v.picker.defs.npc(n.id); if (!d || !d.options.includes('Attack')) continue; const q = v.scene.actors.positionOf('n' + n.index) ?? n, s = v.scene.tileToScreen(q.x + 0.5, q.y + 0.5, 45); if (s && s.x > 20 && s.y > 20 && s.x < r.width - 20 && s.y < r.height - 20) return { x: r.left + s.x, y: r.top + s.y, index: n.index, id: n.id }; } return null; });
    await p.evaluate(() => { const w = (window as any).__session.world; (window as any).__ev = []; const op = w.onProjectile, og = w.onGraphic; w.onProjectile = (e: any) => { (window as any).__ev.push({ proj: e }); op?.(e); }; w.onGraphic = (...a: any[]) => { (window as any).__ev.push({ gfx: a }); og?.(...a); }; });
    await p.evaluate(() => { const v = (window as any).__view; for (const n of v.session.world.npcs.values()) v.picker.defs.npc(n.id); }); await p.waitForTimeout(900);
    await p.evaluate(() => { const l = (window as any).__effects.lib, o = l.spot.bind(l); (window as any).__spots = []; l.spot = (id: number) => { (window as any).__spots.push(id); return o(id); }; });
    if (process.env.HIDE) await p.evaluate(() => { (window as any).__effects.draw = () => {}; });
    for (let attempt = 0; attempt < 4; attempt++) {
      const npc = await findNpc(); results.npc = npc; if (!npc) break;
      await p.mouse.move(npc.x, npc.y); await p.waitForTimeout(400);
      const npc2 = await findNpc() ?? npc; await p.mouse.move(npc2.x, npc2.y); await p.waitForTimeout(150);
      await p.mouse.click(npc2.x, npc2.y);
      await p.waitForTimeout(300);
      if ((await p.evaluate(() => (window as any).__ev.length)) > 0) break;
      if (attempt < 3) { await p.mouse.click(875, 186); await p.waitForTimeout(500); const ws2 = await widgetPoint('h.widget.id >>> 16 === 192 && h.widget.opBase.includes("Wind Strike")'); if (ws2) { await p.mouse.click(ws2.x, ws2.y, { button: 'right' }); await p.waitForTimeout(400); const c2 = await p.evaluate(() => { const v = (window as any).__view, m = v.ui.menu, r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765, i = m.entries.findIndex((e: any) => e.action === 19); return i < 0 ? null : { x: r.left + (m.x + 20) * s, y: r.top + (m.baseline(i) - 5) * s }; }); if (c2) { await p.mouse.click(c2.x, c2.y); await p.waitForTimeout(400); } } }
    }
    for (let i = 0; i < 40; i++) { await p.waitForTimeout(30); const s = await fx(); await p.screenshot({ path: `local/w09/${process.env.HIDE ? 'hid' : 'spell'}-${String(i).padStart(2, '0')}.png`, clip: { x: 330, y: 60, width: 200, height: 170 } }); (results.series ??= [] as any[]); (results.series as any[]).push(s && [s.projectiles, s.actorGraphics, s.drawn]); (results.tg ??= [] as any[]); (results.tg as any[]).push(await p.evaluate(() => { const e = (window as any).__effects; return JSON.stringify({ piles: [...e.piles.keys()], locsDrawn: e.locs.draws.length, placed: e.placed.length, t: e.tileGraphics.map((g: any) => [g.id, g.x, g.y, g.height, !!g.model, !!g.inst]), a: [...e.actorGraphics.values()].map((g: any) => [g.key, g.id, g.height, !!g.inst, g.failed]), s: e.shots.map((x: any) => [x.id, !!x.inst, x.failed]) }); }));(results.anim ??= [] as any[]); (results.anim as any[]).push(await p.evaluate(() => (window as any).__session.world.playerAnimation));(results.dbg ??= [] as any[]); (results.dbg as any[]).push(await p.evaluate(() => { const d = (window as any).__effects.debug(); return { placed: d.placed.length, shots: d.shots, graphics: d.graphics }; })); }
    results.spots = await p.evaluate(() => (window as any).__spots); results.events = await p.evaluate(() => (window as any).__ev);
  }
}
if (phases.includes('ground')) {
  await tele(3222, 3218); await p.mouse.click(878, 298); await p.waitForTimeout(500);
  if (process.env.TOPDOWN) { await p.evaluate(() => { const g = (window as any).__view.gcam; g.setFromApi(g.apiYaw, 330); (window as any).__view.plugins.camera.zoom = 2.2; }); await p.waitForTimeout(1200); }
  results.pile = await p.evaluate(() => (window as any).__effects.pileAt(3217, 3224));
  await shot('ground-pile');
  results.pileScreen = await p.evaluate(() => { const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(), s = v.scene.tileToScreen(3217.5, 3224.5, 0); return s && { x: r.left + s.x, y: r.top + s.y }; });
  // drop the first inventory item through its menu and watch the pile appear / disappear on pick-up
  const first = await widgetPoint('h.widget.itemId > 0 && h.widget.itemId !== 995');
  if (first) {
    const id = await p.evaluate(() => { const h = ((window as any).__view.ui.painter.hits as any[]).find(h => h.widget.itemId > 0 && h.widget.itemId !== 995); return h.widget.itemId; });
    results.dropId = id;
    await p.mouse.click(first.x, first.y, { button: 'right' }); await p.waitForTimeout(300);
    const drop = await p.evaluate(() => { const v = (window as any).__view, m = v.ui.menu, r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765, i = m.entries.findIndex((e: any) => /^Drop/.test(e.option)); return i < 0 ? null : { x: r.left + (m.x + 20) * s, y: r.top + (m.baseline(i) - 5) * s }; });
    if (drop) { await p.mouse.click(drop.x, drop.y); await p.waitForTimeout(1500); }
    results.afterDrop = await p.evaluate((id) => { const w = (window as any).__session.world; const g = w.groundItems.find((g: any) => g.id === id && g.x === w.x && g.y === w.y); return g && { g, pile: (window as any).__effects.pileAt(g.x, g.y) }; }, id);
    await shot('ground-dropped');
  }
  results.fxGround = await fx();
}
if (phases.includes('locs')) {
  // Lumbridge castle kitchen range / fountain: look for animated locs near the spawn, fire via logs + tinderbox
  results.locs0 = await fx();
  await tele(3222, 3218); await p.waitForTimeout(500);
  results.animLocs = await p.evaluate(() => { const d = (window as any).__scene.data; let n = 0; const ids = new Set<number>(); for (const l of d.animLocs.values()) for (const a of l) { n++; ids.add(a.lt.id); } return { n, ids: [...ids].slice(0, 20), rev: d.animRev }; });
  results.fxLocs = await fx(); await shot('locs-spawn');
}
if (phases.includes('gfx')) {
  await tele(3222, 3218); await p.waitForTimeout(500);
  const at = await p.evaluate(() => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(), s = v.scene.tileToScreen(w.x + 0.5, w.y + 0.5, 40); return s && { x: r.left + s.x, y: r.top + s.y }; });
  for (const [i, c] of (process.env.GFX ? process.env.GFX.split(',') : ['gfx 457 0', 'gfx 85 100', 'gfx 463 60']).entries()) { await cmd(c); await p.waitForTimeout(2500); await cmd(c); for (let k = 0; k < (process.env.FRAMES ? Number(process.env.FRAMES) : 4); k++) { await p.waitForTimeout(process.env.GAP ? Number(process.env.GAP) : 100); await p.screenshot({ path: `local/w09/gfx${i}-${k}.png`, clip: { x: at!.x - 130, y: at!.y - 130, width: 260, height: 260 } }); } await p.waitForTimeout(1500); }
}
if (phases.includes('hint')) {
  await tele(3222, 3218); await p.waitForTimeout(800);
  results.hint = await p.evaluate(() => {
    const v = (window as any).__view, w = v.session.world;
    const u16 = (n: number) => [n >> 8 & 255, n & 255];
    // slot 0 type 2: tile hint 3 tiles north of us (sprite 0, plane, x, y, height 20, radius 0, no model); slot 1 type 1: first NPC (sprite 1)
    w.apply(69, Uint8Array.from([0 << 5 | 2, 0, w.plane, ...u16(w.x), ...u16(w.y + 3), 20, 0, 0, 255, 255]));
    const npc = [...w.npcs.values()][0];
    if (npc) w.apply(69, Uint8Array.from([1 << 5 | 1, 1, ...u16(npc.index), 0, 0, 0, 0, 0, 0, 255, 255]));
    return { hints: [...w.hints.entries()], npc: npc && npc.index };
  });
  await p.waitForTimeout(150);
  const seen: unknown[] = [];
  for (let i = 0; i < 6; i++) { seen.push(await p.evaluate(() => (window as any).__view.hints.shown.map((s: any) => [s.slot, s.type, s.x, s.y]))); if (i === 0 || i === 3) await shot(`hint-${i}`); await p.waitForTimeout(110); }
  results.shown = seen;
}
if (phases.includes('fire')) {
  await tele(3222, 3224); await p.waitForTimeout(500);
  await cmd('obj 2732'); await p.waitForTimeout(1800);
  const before = await p.evaluate(() => { const e = (window as any).__effects; return e.stats.locs; });
  results.fireLocs = before;
  // the fire is the loc 1 tile north of us; frame it and capture a few frames
  const at = await p.evaluate(() => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(), s = v.scene.tileToScreen(w.x + 0.5, w.y + 1.5, 30); return s && { x: r.left + s.x, y: r.top + s.y }; });
  results.fireAt = at;
  for (let i = 0; i < 6; i++) { await p.screenshot({ path: `local/w09/fire-${i}.png`, clip: { x: Math.max(0, at!.x - 70), y: Math.max(0, at!.y - 70), width: 140, height: 120 } }); await p.waitForTimeout(110); }
  // ObjectAnim of a static loc: spawn a crate and animate it with the fire sequence
  await cmd('obj 357'); await p.waitForTimeout(1500);
  const rows = await p.evaluate(() => (window as any).__scene.data.animLocs.size);
  await cmd(`objanim 475 ${await p.evaluate(() => (window as any).__session.world.x)} ${await p.evaluate(() => (window as any).__session.world.y + 1)}`); await p.waitForTimeout(2500);
  results.objanim = { rowsBefore: rows, force: await p.evaluate(() => [...(window as any).__scene.data.animForce]), locs: await p.evaluate(() => (window as any).__effects.stats.locs) };
  await shot('objanim');
}
console.log(JSON.stringify(results, null, 1));
console.log(JSON.stringify({ errors }));
await b.close();
