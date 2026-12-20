/** WebKit check of the shift-drop plugin in a live world: panel entry + settings, hold Shift + left click drops the item (slot empties, ground item appears),
 *  plain click keeps the item's default action, hover text shows "Drop <item>" while Shift is held. usage: bun tests/plugins-shift-drop-flow.ts [baseUrl]. Shots: local/shift-drop-*.png */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld } from './helpers/login.ts';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'sdrop' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const cmd = (c: string) => p.evaluate(c => (window as any).__session.command(c), c);
const shot = (n: string) => p.screenshot({ path: `local/shift-drop-${n}.png` });
const fails: string[] = []; const results: Record<string, unknown> = {};
const check = (n: string, ok: boolean, d?: unknown) => { results[n] = d ?? ok; if (!ok) fails.push(n); };
const hover = () => p.evaluate(() => (window as any).__view.ui.hoverText);
const inv = () => p.evaluate(() => ((window as any).__session.world.inventories.get(93) ?? []).map((s: any) => s ? s.id : -1).filter((x: number) => x >= 0));
const ground = () => p.evaluate(() => (window as any).__session.world.groundItems.filter((g: any) => g.id === 1205 || g.itemId === 1205).length);
const widgetPoint = (id: number) => p.evaluate(id => { const v = (window as any).__view, h = (v.ui.painter.hits as any[]).find(h => h.widget.itemId === id); if (!h) return null; const r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765; return { x: r.left + (h.clip[0] + h.clip[2]) / 2 * s, y: r.top + (h.clip[1] + h.clip[3]) / 2 * s }; }, id);

// ---- panel: the plugin is listed (off by default) with its settings
await p.keyboard.press('Alt+KeyP'); await p.waitForTimeout(300);
check('listed in the plugin panel, off by default', await p.evaluate(() => /Shift-click drop/.test(document.querySelector('[data-plugin="shift-drop"]')?.textContent ?? '') && !(window as any).__plugins.isEnabled('shift-drop')));
await p.click('[data-plugin="shift-drop"] .pp-name'); await p.waitForTimeout(250);
check('settings page shows the config fields', await p.evaluate(() => ['modifier', 'mode', 'ignore', 'alsoBank'].every(k => !!document.querySelector(`[data-field="${k}"]`))));
await shot('panel');
await p.click('[data-plugin="shift-drop"] .pp-sw'); await p.waitForTimeout(200);
check('switch enables it', await p.evaluate(() => (window as any).__plugins.isEnabled('shift-drop')));
await p.keyboard.press('Escape'); await p.waitForTimeout(200);

// ---- Bronze dagger (1205): Wield default, Drop option
await cmd('empty'); await p.waitForTimeout(300); await cmd('item 1205 1'); await p.waitForTimeout(1500);
const at = await widgetPoint(1205); check('dagger visible in the inventory', !!at, at);
await p.mouse.move(at!.x, at!.y); await p.waitForTimeout(300);
check('hover without Shift shows the default (Wield)', /Wield/.test(await hover()), await hover());
await p.keyboard.down('Shift'); await p.waitForTimeout(300);
const held = await hover(); check('hover with Shift held shows Drop <item>', /Drop/.test(held) && /dagger/i.test(held), held);
await shot('hover');
await p.mouse.click(at!.x, at!.y); await p.waitForTimeout(1800);
await p.keyboard.up('Shift'); await p.waitForTimeout(300);
check('Shift + left click: item left the inventory', !(await inv()).includes(1205), await inv());
check('...and appears on the ground', (await ground()) >= 1, await ground());
await shot('dropped');

// ---- without Shift: the normal default action (Wield) runs, nothing is dropped
await cmd('empty'); await p.waitForTimeout(300); await cmd('item 1205 1'); await p.waitForTimeout(1500);
const at2 = await widgetPoint(1205); await p.mouse.move(at2!.x, at2!.y); await p.waitForTimeout(300);
await p.mouse.click(at2!.x, at2!.y); await p.waitForTimeout(1800);
const g2 = await ground();
check('plain click does not drop', g2 === 1 /* the earlier drop only */, g2);
check('Wield default ran (dagger moved to the worn slot)', !(await inv()).includes(1205), await inv());
check('no client errors', errors.length === 0, errors);
console.log(JSON.stringify(results, null, 1));
await b.close();
if (fails.length) { console.error('FAILED:', fails.join(', ')); process.exit(1); }
