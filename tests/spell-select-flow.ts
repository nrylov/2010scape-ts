/** WebKit: selecting a spell (Cast) / inventory item (Use) draws the selected outline (script if_setoutline 2); cleared on cast/cancel. usage: bun tests/spell-select-flow.ts [baseUrl] */
import { start } from './interaction-helpers.ts';
const t = await start('ssf' + Math.floor(Math.random() * 1e5));
const { p } = t;
let failed = 0; const check = (n: string, ok: boolean, d?: unknown) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n}${ok ? '' : ' ' + JSON.stringify(d)}`); if (!ok) failed++; };
await t.cmd('empty'); await p.waitForTimeout(500);
for (const c of ['item 556 100', 'item 558 100', 'item 995 5']) { await t.cmd(c); await p.waitForTimeout(400); }
const outlineOf = (id: number) => p.evaluate((id) => { const h = ((window as any).__view.ui.painter.hits as any[]).find(h => h.widget.id === id); return h ? { outline: h.widget.outline, target: !!(window as any).__view.ui.input.target } : null; }, id);
const targetOn = () => p.evaluate(() => !!(window as any).__view.ui.input.target);
const clip = { x: 640, y: 190, width: 250, height: 120 };
// inventory item: Use
await p.mouse.click(785, 186); await p.waitForTimeout(800);
const inv = await p.evaluate(() => { const h = ((window as any).__view.ui.painter.hits as any[]).find(h => h.widget.itemId === 556); return h && { id: h.widget.id, before: h.widget.outline }; });
await t.menuPick(707, 229, 'Use'); await p.waitForTimeout(300);
const invAfter = await p.evaluate((id) => { const h = ((window as any).__view.ui.painter.hits as any[]).find(h => h.widget.id === id && h.widget.itemId === 556); return h && h.widget.outline; }, inv!.id);
console.log('inventory item', JSON.stringify(inv), 'selected outline', invAfter);
await p.mouse.move(400, 250); await p.waitForTimeout(300); await p.screenshot({ path: 'local/spellsel-item.png', clip });
check('item selected -> target mode', await targetOn());
// cancel through the right-click menu "Cancel"
await t.menuPick(500, 250, 'Cancel'); await p.waitForTimeout(300);
check('item cancel clears target', !(await targetOn()));
await p.screenshot({ path: 'local/spellsel-item-cleared.png', clip });
// standard book spell: Wind-Strike-like first targeted spell (192:25)
await p.mouse.click(875, 186); await p.waitForTimeout(1000);
const id = 192 << 16 | 25;
check('spell unselected outline 0', (await outlineOf(id))?.outline === 0, await outlineOf(id));
await t.menuPick(751, 229, 'Cast'); await p.waitForTimeout(400);
await p.mouse.move(400, 250); await p.waitForTimeout(300);
const sel = await outlineOf(id); check('spell selected outline 2 + target', sel?.outline === 2 && sel.target, sel);
await p.screenshot({ path: 'local/spellsel-spell.png', clip });
await t.menuPick(500, 250, 'Cancel'); await p.waitForTimeout(400);
const cl = await outlineOf(id); check('spell cancel clears outline+target', cl?.outline === 0 && !cl.target, cl);
await p.screenshot({ path: 'local/spellsel-spell-cleared.png', clip });
// select again, then switch tab: any non-Use action leaves target mode
await t.menuPick(751, 229, 'Cast'); await p.waitForTimeout(300);
await p.mouse.click(785, 186); await p.waitForTimeout(600);
check('tab change clears target', !(await targetOn()));
console.log('errors', JSON.stringify(t.errors.slice(0, 3)));
await t.b.close(); process.exit(failed ? 1 : 0);
