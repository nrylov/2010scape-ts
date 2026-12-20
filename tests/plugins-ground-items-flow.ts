/** WebKit check of the ground-items plugin in a live world: drop items (shift-drop), labels/colours/timer on the pile, Shift+right-click menu entries.
 *  usage: bun tests/plugins-ground-items-flow.ts [baseUrl]. Shots: local/ground-items-*.png */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld } from './helpers/login.ts';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1200, height: 800 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'gitem' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const cmd = (c: string) => p.evaluate(c => (window as any).__session.command(c), c);
const shot = (n: string) => p.screenshot({ path: `local/ground-items-${n}.png` });
const fails: string[] = []; const results: Record<string, unknown> = {};
const check = (n: string, ok: boolean, d?: unknown) => { results[n] = d ?? ok; if (!ok) fails.push(n); };
const widgetPoint = (id: number) => p.evaluate(id => { const v = (window as any).__view, h = (v.ui.painter.hits as any[]).find(h => h.widget.itemId === id); if (!h) return null; const r = v.ui.canvas.getBoundingClientRect(), s = r.width / 765; return { x: r.left + (h.clip[0] + h.clip[2]) / 2 * s, y: r.top + (h.clip[1] + h.clip[3]) / 2 * s }; }, id);
const ground = () => p.evaluate(() => (window as any).__session.world.groundItems.map((g: any) => g.id));
await p.evaluate(() => { const m = (window as any).__plugins; m.setEnabled('shift-drop', true); m.setEnabled('ground-items', true); });
await cmd('empty'); await p.waitForTimeout(300);
const drop = async (id: number, n = 1) => { await cmd(`item ${id} ${n}`); await p.waitForTimeout(1200); const at = await widgetPoint(id); if (!at) throw new Error('no item ' + id);
  await p.mouse.move(at.x, at.y); await p.keyboard.down('Shift'); await p.mouse.click(at.x, at.y); await p.keyboard.up('Shift'); await p.waitForTimeout(1500); };
await drop(4151); await drop(1513, 3); await drop(526); await drop(995, 25000); await drop(1333);
check('items on the ground', (await ground()).length >= 5, await ground());
await p.waitForTimeout(800); await shot('pile');
const pile = await p.evaluate(() => { const pl = (window as any).__plugins; const plug = pl.entries.find((e: any) => e.plugin.id === 'ground-items').plugin; plug.tick; const me = plug.ctx.world.player(); return plug.piles(19, false).filter((q: any) => q.x === me.x && q.y === me.y).flatMap((q: any) => q.stacks.map((s: any) => `${s.s.name} x${s.s.amount} ${s.color}${s.own ? ' own' : ''}`)); });
check('pile model has own timers + hidden coins/bones', pile.length === 3 && pile.every((x: string) => x.endsWith('own')), pile);
// Shift + right-click the pile in the 3D view
const centre = await p.evaluate(() => { const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
await p.keyboard.down('Shift'); await p.mouse.click(centre.x, centre.y + 20, { button: 'right' }); await p.waitForTimeout(500); await shot('menu'); await p.keyboard.up('Shift');
check('no client errors', errors.length === 0, errors);
console.log(JSON.stringify(results, null, 1));
await b.close();
if (fails.length) { console.error('FAILED:', fails.join(', ')); process.exit(1); }
