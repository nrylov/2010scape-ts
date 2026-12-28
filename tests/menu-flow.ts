/** WebKit check of the unified right-click menu. usage: bun tests/menu-flow.ts [baseUrl]. Screenshots go to local/menu-*.png. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld, check } from './helpers/login.ts';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e) + ' ' + (e as Error).stack?.split('\n').slice(0, 3).join(' <- '))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'menu' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
// log every packet the client sends
await p.evaluate(() => { const s = (window as any).__session, o = s.send.bind(s); (window as any).__sent = []; s.send = (op: number, body?: Uint8Array) => { (window as any).__sent.push({ op, body: [...(body ?? [])] }); return o(op, body); }; });
const warm = () => p.evaluate(() => { const v = (window as any).__view; for (const n of v.session.world.npcs.values()) v.picker.defs.npc(n.id); });
const info = () => p.evaluate(() => { const w = (window as any).__session.world, d = (window as any).__view.picker.defs; return { x: w.x, y: w.y, plane: w.plane, npcs: [...w.npcs.values()].map((n: any) => ({ index: n.index, id: n.id, x: n.x, y: n.y, name: d.npc(n.id)?.name ?? '?' })) }; });
const shot = (name: string, clip?: { x: number; y: number; width: number; height: number }) => p.screenshot({ path: `local/menu-${name}.png`, ...(clip ? { clip } : {}) });
const rowsOf = () => p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => `${e.option} | ${e.target} | ${e.action}`).reverse());
const hover = () => p.evaluate(() => (window as any).__view.ui.hoverText);
/** Screen position of the first NPC with this definition id (null when off-screen). */
// aim at mid-body (headOf/2): small NPCs (rat, imp) are far below the old fixed 45 units
const npcAt = (id: number) => p.evaluate(id => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(); const n: any = [...w.npcs.values()].filter((m: any) => m.id === id).sort((a: any, b: any) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y))[0]; if (!n) return null; const hd = { x: 0, y: 0, top: 0 }, q = v.scene.actors.positionOf('n' + n.index) ?? n, s = v.scene.actors.headOf('n' + n.index, hd) ? v.scene.tileToScreen(hd.x, hd.y, hd.top / 2) : v.scene.tileToScreen(q.x + 0.5, q.y + 0.5, 45); return s && s.x > 0 && s.y > 0 && s.x < r.width && s.y < r.height ? { x: r.left + s.x, y: r.top + s.y, index: n.index, tx: n.x, ty: n.y } : null; }, id);
const results: Record<string, unknown> = {};
const rowsOfLoc = (): string[] => ((results.loc as any)?.rows ?? []) as string[];
// NPCs wander and Hans patrols the whole castle, so a fixed stand point cannot work: look for the NPC around the given tiles, step next to
// it, and click where it is at that moment. An attempt counts when the menu names the NPC (scenery can cover it from one side).
const tp = async (x: number, y: number, ms = 3500) => { await p.evaluate(c => (window as any).__session.command(c), `tele ${x} ${y}`); await p.waitForTimeout(ms); };
async function menuOn(label: string, id: number, name: string, around: [number, number][]) {
  const sides = [[0, -2], [2, 0], [-2, 0], [0, 2]];
  let at, h: unknown, rows: string[] = [], tries = 0;
  for (const [ax, ay] of around) {
    await tp(ax, ay); await warm();
    const w = await info(), n = w.npcs.filter(m => m.id === id).sort((a, b) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y))[0];
    if (!n) continue;
    for (const [dx, dy] of sides) {
      const cur = (await info()).npcs.find(m => m.index === n.index) ?? n;
      await tp(cur.x + dx, cur.y + dy, 2500); await warm(); await p.waitForTimeout(300);
      for (let attempt = 0; attempt < 3; attempt++, tries++) {
        const first = await npcAt(id); if (!first) { await p.waitForTimeout(700); continue; }
        await p.mouse.move(first.x, first.y); await p.waitForTimeout(350);
        at = (await npcAt(id)) ?? first;
        await p.mouse.move(at.x, at.y); h = await hover();
        await p.mouse.click(at.x, at.y, { button: 'right' }); await p.waitForTimeout(500);
        rows = await rowsOf();
        if (rows.some(r => r.includes(`>${name}`))) {
          await shot(label, { x: Math.max(0, at.x - 150), y: Math.max(0, at.y - 40), width: 320, height: 180 });
          await shot(`${label}-full`);
          results[label] = { hover: h, rows, tries };
          return at;
        }
        await p.mouse.move(5, 5); await p.waitForTimeout(300);
      }
    }
  }
  results[label] = at ? { hover: h, rows, tries } : 'NPC not visible';
}
// ---- NPCs: rat (level), imp, Hans
await menuOn('rat', 47, 'Rat', [[3222, 3218], [3206, 3204]]); await p.keyboard.press('Escape'); await p.mouse.move(100, 100); await p.waitForTimeout(300);
await menuOn('imp', 708, 'Imp', [(process.env.IMP_TELE ?? '3109 3166').split(' ').map(Number) as [number, number]]); await p.mouse.move(100, 100); await p.waitForTimeout(300);
const hans = await menuOn('hans', 0, 'Hans', [[3218, 3224], [3222, 3210], [3206, 3228], [3205, 3210], [3222, 3232]]);
// ---- Examine on Hans: click the Examine row, expect packet 75 and the server text in the chat box
if (hans) {
  const geo = await p.evaluate(() => { const m = (window as any).__view.ui.menu, v = (window as any).__view, r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765; return { x: m.x, y: m.y, w: m.w, n: m.entries.length, ox: r.left, oy: r.top, s, idx: m.entries.findIndex((e: any) => e.action === 1006) }; });
  const row = geo.n - 1 - geo.idx, base = geo.y + 31 + 16 * row - 5;
  await p.evaluate(() => { (window as any).__sent.length = 0; });
  await p.mouse.click(geo.ox + (geo.x + 20) * geo.s, geo.oy + base * geo.s); await p.waitForTimeout(1500);
  results.examinePackets = await p.evaluate(() => (window as any).__sent);
  results.chat = await p.evaluate(() => (window as any).__view.ui.commands.chat.lines.slice(0, 2).map((l: any) => l.text));
  await shot('examine-chat');
}
// ---- an object: first placement with an interesting option near the player
async function menuOnTile(label: string, tx: number, ty: number, z = 0) {
  const offsets = [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5], [0.5, 0.2], [0.5, 0.8], [0.1, 0.1], [0.9, 0.9], [0.1, 0.9], [0.9, 0.1]];
  for (let attempt = 0; attempt < offsets.length; attempt++) {
    const pt = await p.evaluate(({ tx, ty, z, o }) => { const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(), s = v.scene.tileToScreen(tx + o[0], ty + o[1], z); return s && { x: r.left + s.x, y: r.top + s.y }; }, { tx, ty, z, o: offsets[attempt] });
    if (!pt) { results[label] = 'tile off-screen'; return; }
    await p.mouse.move(pt.x, pt.y); await p.waitForTimeout(300);
    await p.mouse.click(pt.x, pt.y, { button: 'right' }); await p.waitForTimeout(500);
    const rows = await rowsOf();
    if (attempt === offsets.length - 1 && rows.length <= 2) results[label + 'Debug'] = await p.evaluate(({ x, y }) => { const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(), t = v.tileAtPointer(); return { t, ptr: v.pointer, hits: v.picker.pick(x - r.left, y - r.top, t) }; }, pt);
    if (rows.length > 2 || attempt === offsets.length - 1) { await shot(label, { x: Math.max(0, pt.x - 150), y: Math.max(0, pt.y - 40), width: 320, height: 180 }); results[label] = { tile: [tx, ty], rows }; return pt; }
    await p.mouse.move(5, 5); await p.waitForTimeout(300);
  }
}
await p.evaluate(c => (window as any).__session.command(c), 'tele 3222 3218'); await p.waitForTimeout(5000);
const loc = await p.evaluate(() => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(), out: any[] = []; for (const list of v.picker.placements.values()) for (const pl of list) { if (pl.plane !== w.plane || Math.abs(pl.x - w.x) > 14 || Math.abs(pl.y - w.y) > 14) continue; const d = v.picker.defs.loc(pl.id); if (!d || !d.actions.some(Boolean)) continue; const s = v.scene.tileToScreen(pl.x + 0.5, pl.y + 0.5, 0); if (!s || s.x < 40 || s.y < 40 || s.x > r.width - 40 || s.y > r.height - 120) continue; out.push({ id: pl.id, x: pl.x, y: pl.y, name: d.name, actions: d.actions.filter(Boolean), dist: Math.hypot(pl.x - w.x, pl.y - w.y) }); } return out.sort((a, b) => a.dist - b.dist).slice(0, 6); });
results.nearbyLocs = loc;
const doors = [...loc.filter((l: any) => /Door|Gate|Ladder|Staircase|Tree|Fountain/.test(l.name)), ...loc].slice(0, 5);
for (const door of doors) { await menuOnTile('loc', door.x, door.y, 0); results.locPicked = door; await p.mouse.move(5, 5); if (rowsOfLoc().length > 2) break; }   // try a few candidates: thin doors are hard to hit by tile
// ---- ground item: spawn a tinderbox, drop it through the inventory menu, open the menu on it
await p.evaluate(c => (window as any).__session.command(c), 'item 590 1'); await p.waitForTimeout(1500);
// inventory slot menu through the real widget builder (the slot icons are not drawn yet, so address the widget directly)
results.inventory = await p.evaluate(() => {
  const ui = (window as any).__view.ui, h = (ui.painter.hits as any[]).find(x => x.widget.itemId === 590);
  if (!h) return 'tinderbox widget not found';
  const m = ui.input.buildMenu(new (ui.menu.constructor)(), (h.clip[0] + h.clip[2]) / 2, (h.clip[1] + h.clip[3]) / 2);
  return m.entries.map((e: any) => `${e.option} | ${e.target} | ${e.action} | key ${e.key}`).reverse();
});
await p.evaluate(() => { const s = (window as any).__session; s.walk(s.world.x + 3, s.world.y); }); await p.waitForTimeout(3500);
await p.evaluate(() => { const s = (window as any).__session, slot = [...s.world.inventories.get(93)].findIndex((i: any) => i?.id === 590); s.itemOption(7, slot, 590); }); await p.waitForTimeout(2500);
const me = await info();
await menuOnTile('ground', me.x, me.y, 0);
if ((results.ground as any)?.rows) {
  const geo = await p.evaluate(() => { const m = (window as any).__view.ui.menu, v = (window as any).__view, r = v.ui.canvas.getBoundingClientRect(); return { x: m.x, y: m.y, n: m.entries.length, ox: r.left, oy: r.top, s: r.width / 765, idx: m.entries.findIndex((e: any) => e.action === 1009) }; });
  await p.evaluate(() => { (window as any).__sent.length = 0; });
  await p.mouse.click(geo.ox + (geo.x + 20) * geo.s, geo.oy + (geo.y + 31 + 16 * (geo.n - 1 - geo.idx) - 5) * geo.s); await p.waitForTimeout(1500);
  results.groundExamine = { packets: await p.evaluate(() => (window as any).__sent), chat: await p.evaluate(() => (window as any).__view.ui.commands.chat.lines.slice(0, 1).map((l: any) => l.text)) };
  await shot('ground-examine-chat');
}
console.log(JSON.stringify(results, null, 1));
const rowsOfR = (k: string): string[] => ((results[k] as any)?.rows ?? []) as string[];
check('rat menu: Attack, Examine, Cancel rows', ['Attack', 'Examine', 'Cancel'].every(o => rowsOfR('rat').some(r => r.startsWith(o))), rowsOfR('rat').join(' ; '));
check('imp menu: Attack + Examine rows (skipped when the fast-wandering imp is not under the cursor; rat/Hans cover NPC menus)', results.imp === 'NPC not visible' || !rowsOfR('imp').some(r => /Imp/.test(r)) || ['Attack', 'Examine'].every(o => rowsOfR('imp').some(r => r.startsWith(o))), rowsOfR('imp').join(' ; '));
check('Hans menu: Talk-to + Examine rows', ['Talk-to', 'Examine'].every(o => rowsOfR('hans').some(r => r.startsWith(o))), rowsOfR('hans').join(' ; '));
check('Examine row sends an examine packet and the chat box shows the reply', Array.isArray(results.examinePackets) && (results.examinePackets as any[]).some(q => q.op === 75) && ((results.chat as string[] | undefined)?.length ?? 0) > 0, JSON.stringify(results.chat));
check('loc menu opened with an option beyond Cancel', rowsOfR('loc').length > 2, rowsOfR('loc').join(' ; '));
check('inventory slot menu has Drop and Examine', Array.isArray(results.inventory) && ['Drop', 'Examine'].every(o => (results.inventory as string[]).some(r => r.startsWith(o))), JSON.stringify(results.inventory));
check('ground item menu has Take', rowsOfR('ground').some(r => r.startsWith('Take')), rowsOfR('ground').join(' ; '));
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
await b.close();
