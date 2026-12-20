/** WebKit check of target modes (M4/M5): item on item, item on loc/ground, spell on NPC. usage: bun tests/menu-target-flow.ts [baseUrl]. Shots: local/menu-target-*.png */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 438); await p.keyboard.type('menutgt'); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
await p.evaluate(() => { const s = (window as any).__session, o = s.send.bind(s); (window as any).__sent = []; s.send = (op: number, body?: Uint8Array) => { (window as any).__sent.push({ op, body: [...(body ?? [])] }); return o(op, body); }; });
const cmd = (c: string) => p.evaluate(c => (window as any).__session.command(c), c);
const results: Record<string, unknown> = {};
const sent = (clear = false) => p.evaluate(c => { const w = window as any, r = [...w.__sent]; if (c) w.__sent.length = 0; return r; }, clear);
const chat = () => p.evaluate(() => (window as any).__view.ui.commands.chat.lines.slice(0, 4).map((l: any) => l.text));
const hover = () => p.evaluate(() => (window as any).__view.ui.hoverText);
const rowsOf = () => p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => `${e.option} | ${e.target} | ${e.action}`).reverse());
const target = () => p.evaluate(() => { const t = (window as any).__view.ui.input.target; return t && { verb: t.verb, name: t.name, mask: t.mask }; });
/** Page coordinates of the centre of the first visible widget matching `pred` (evaluated in the page). */
const widgetPoint = (pred: string) => p.evaluate(pred => { const v = (window as any).__view, h = (v.ui.painter.hits as any[]).find(new Function('h', 'return ' + pred) as any); if (!h) return null; const r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765; return { x: r.left + (h.clip[0] + h.clip[2]) / 2 * s, y: r.top + (h.clip[1] + h.clip[3]) / 2 * s }; }, pred);
const shot = (n: string) => p.screenshot({ path: `local/menu-target-${n}.png` });
for (const c of ['empty', 'item 590 1', 'item 1511 2', 'item 556 50', 'item 558 50']) { await cmd(c); await p.waitForTimeout(400); }
await p.waitForTimeout(1500);
results.cmdChat = await chat();
// ---- item on item: right-click the tinderbox -> Use; pick Use; hover text; click the logs
const tb = await widgetPoint('h.widget.itemId === 590'); results.tinderboxAt = tb;
await p.mouse.move(tb!.x, tb!.y); await p.waitForTimeout(300);
results.hoverTinderbox = await hover();
await p.mouse.click(tb!.x, tb!.y, { button: 'right' }); await p.waitForTimeout(400);
results.inventoryRows = await rowsOf(); await shot('inv-menu');
const use = await p.evaluate(() => { const v = (window as any).__view, m = v.ui.menu, r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765, i = m.entries.findIndex((e: any) => e.action === 19); return i < 0 ? null : { x: r.left + (m.x + 20) * s, y: r.top + (m.baseline(i) - 5) * s }; });
if (use) {
  await p.mouse.click(use.x, use.y); await p.waitForTimeout(300);
  results.target = await target();
  results.invItems = await p.evaluate(() => ((window as any).__view.ui.painter.hits as any[]).filter(h => h.widget.itemId > 0).map(h => h.widget.itemId));
  const logs = await widgetPoint('h.widget.itemId === 1511');
  if (!logs) { console.log(JSON.stringify(results)); await b.close(); process.exit(1); }
  await p.mouse.move(logs!.x + 2, logs!.y); await p.waitForTimeout(300);
  results.hoverOverLogs = await hover();
  await p.mouse.move(5, 5); await p.waitForTimeout(300); // nothing under the pointer outside the game window? keep over empty frame
  await p.mouse.move(logs!.x, logs!.y); await p.waitForTimeout(300); await shot('use-hover');
  await sent(true);
  await p.mouse.click(logs!.x, logs!.y); await p.waitForTimeout(2500);
  results.itemOnItemPackets = await sent(true); results.targetAfter = await target(); results.chat1 = await chat();
}
// ---- item on item with a second selection, cancelled through the menu's Cancel
// ---- spell on NPC: Wind Strike (spellbook tab), cast on a rat/Hans
await cmd('tele 3218 3224'); await p.waitForTimeout(5000);
// open the magic tab (top row, 7th icon) and look for the Wind Strike component
await p.mouse.click(998, 298); await p.waitForTimeout(800); await shot('magic-tab');
const ws = await widgetPoint('h.widget.id >>> 16 === 192 && h.widget.opBase.includes("Wind Strike")');
results.windStrikeAt = ws;
results.wsWidget = await p.evaluate(() => { const v = (window as any).__view, h = (v.ui.painter.hits as any[]).find(h => h.widget.id >>> 16 === 192 && h.widget.opBase.includes('Wind Strike')); const w = h?.widget; return w && { c: w.id & 0xffff, opBase: w.opBase, options: w.options, targetVerb: w.targetVerb, pauseText: w.pauseText, settings: v.ui.input.host.runtime.settings(w).toString(2), cursors: [...w.cursors] }; });
if (ws) {
  await p.mouse.click(ws.x, ws.y, { button: 'right' }); await p.waitForTimeout(400);
  results.spellWidgetRows = await rowsOf();
  const cast = await p.evaluate(() => { const v = (window as any).__view, m = v.ui.menu, r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765, i = m.entries.findIndex((e: any) => e.action === 19); return i < 0 ? null : { x: r.left + (m.x + 20) * s, y: r.top + (m.baseline(i) - 5) * s }; });
  await p.mouse.click(cast!.x, cast!.y); await p.waitForTimeout(400);
  results.spellTarget = await target(); results.hoverSpell = await hover();
  const npc = await p.evaluate(() => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(); for (const n of w.npcs.values()) { v.picker.defs.npc(n.id); const q = v.scene.actors.positionOf('n' + n.index) ?? n, s = v.scene.tileToScreen(q.x + 0.5, q.y + 0.5, 45); if (s && s.x > 20 && s.y > 20 && s.x < r.width - 20 && s.y < r.height - 20) return { x: r.left + s.x, y: r.top + s.y, index: n.index, id: n.id }; } return null; });
  results.npc = npc;
  if (npc) {
    await p.mouse.move(npc.x, npc.y); await p.waitForTimeout(500);
    results.hoverNpc = await hover();
    await p.mouse.click(npc.x, npc.y, { button: 'right' }); await p.waitForTimeout(500);
    results.spellRows = await rowsOf(); await shot('spell-menu'); await p.mouse.move(5, 5); await p.waitForTimeout(200);
    // right-click menu left open then dismissed by moving away; target mode must survive (R74)
    results.targetAfterRightClick = await target();
    await p.mouse.move(npc.x, npc.y); await p.waitForTimeout(300);
    await sent(true); await p.mouse.click(npc.x, npc.y); await p.waitForTimeout(2500);
    results.spellPackets = await sent(true); results.targetAfterSpell = await target(); results.chat2 = await chat(); await shot('spell-cast');
  }
}
console.log(JSON.stringify(results, null, 1));
console.log(JSON.stringify({ errors }));
await b.close();
