/** WebKit: spellbook Autocast flow (staff of air, Wind Strike on a chicken). usage: bun tests/autocast-flow.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { readFileSync, writeFileSync } from 'node:fs';
const name = 'acq' + Math.floor(Math.random() * 1e5);
{ const d = JSON.parse(readFileSync('local/data/players/menutgt.json', 'utf8')); d.name = name; d.rights = 2; d.x = 3231; d.y = 3292; d.plane = 0; writeFileSync(`local/data/players/${name}.json`, JSON.stringify(d)); }
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = []; p.on('pageerror', e => errors.push(String(e)));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(800);
await p.mouse.click(512, 308); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 401);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(4000);
await p.evaluate(() => { const s = (window as any).__session, o = s.send.bind(s); (window as any).__sent = []; s.send = (op: number, body?: Uint8Array) => { (window as any).__sent.push({ op, body: [...(body ?? [])] }); return o(op, body); }; });
const cmd = (c: string) => p.evaluate(c => (window as any).__session.command(c), c);
const sent = (clear = true) => p.evaluate(c => { const w = window as any, r = [...w.__sent]; if (c) w.__sent.length = 0; return r; }, clear);
const chat = () => p.evaluate(() => (window as any).__view.ui.commands.chat.lines.slice(0, 6).map((l: any) => l.text));
await cmd('empty'); await p.waitForTimeout(500);
for (const c of ['item 1381 1', 'item 556 100', 'item 558 100']) { await cmd(c); await p.waitForTimeout(400); }
await cmd('tele 3231 3292'); await p.waitForTimeout(3000);
await p.screenshot({ path: 'local/autocast-0.png' });
await p.mouse.click(707, 229); await p.waitForTimeout(1200);
await p.mouse.click(875, 186); await p.waitForTimeout(1200);
await p.screenshot({ path: 'local/autocast-1.png' });
for (let i = 0; i < 6; i++) { await p.mouse.move(703 + i * 24, 229); await p.waitForTimeout(250); console.log(i, await p.evaluate(() => (window as any).__view.ui.hoverText)); }
const eq = () => p.evaluate(() => { const r = (window as any).__view.ui.runtime; return [...(r.varps?.entries?.() ?? [])].filter(([k]: any) => k === 108 || k === 43 || k === 439); });
console.log('equip/varps before', JSON.stringify(await eq()));
await sent();
await p.mouse.click(751, 229); await p.waitForTimeout(1200);
console.log('sent', JSON.stringify(await sent()), 'chat', JSON.stringify(await chat()), 'varps', JSON.stringify(await eq()));
await p.screenshot({ path: 'local/autocast-2.png' });
await p.mouse.click(665, 186); await p.waitForTimeout(800);
await p.screenshot({ path: 'local/autocast-3.png' });
const chick = () => p.evaluate(() => { const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(); for (const n of w.npcs.values() as any) { if (n.id !== 41 && n.id !== 951) continue; const q = v.scene.actors.positionOf('n' + n.index) ?? n, s = v.scene.tileToScreen(q.x + 0.5, q.y + 0.5, 25); if (s && s.x > 0 && s.y > 0 && s.x < 510 && s.y < 330) return { x: r.left + s.x, y: r.top + s.y, id: n.id }; } return null; });
let c = await chick(); console.log('chicken', c);
if (c) {
  await p.mouse.move(c.x, c.y); await p.waitForTimeout(400);
  await p.mouse.click(c.x, c.y); await p.waitForTimeout(1000);
  await p.mouse.move(5, 5);
  await sent(); await p.evaluate(() => { const w = window as any; w.__recv = []; w.__session.onPacket((op: number) => { if (op !== 4 && op !== 5) w.__recv.push(op); }); });
  const recv: any[] = []; 
  for (let i = 0; i < 12; i++) { await p.waitForTimeout(700); }
  console.log('recv ops', JSON.stringify(await p.evaluate(() => (window as any).__recv)), 'magic xp', await p.evaluate(() => { const w = (window as any).__view.session.world; return JSON.stringify([w.skills?.[6], w.stats?.[6]]); }));
  console.log('varps', JSON.stringify(await eq()));
  await p.mouse.click(785, 186); await p.waitForTimeout(600); await p.screenshot({ path: 'local/autocast-5.png' });
  console.log('xp/chat', JSON.stringify(await chat()));
  await p.screenshot({ path: 'local/autocast-4.png' });
  console.log('sent', JSON.stringify((await sent()).slice(0, 6)));
}
// cancel via the same option
await p.mouse.click(875, 186); await p.waitForTimeout(800); await p.mouse.click(751, 229); await p.waitForTimeout(1200);
console.log('after 2nd click: sent', JSON.stringify(await sent()), 'varps', JSON.stringify(await eq()));
const pickAuto = async (x: number, y: number) => { await p.mouse.click(x, y, { button: 'right' }); await p.waitForTimeout(500);
  const pt = await p.evaluate(() => { const v = (window as any).__view, m = v.ui.menu, r = v.ui.canvas.getBoundingClientRect(), sc = r.width / 765, i = m.entries.findIndex((e: any) => e.option.startsWith('Autocast')); return { rows: m.entries.map((e: any) => e.option + '|' + e.target), x: i < 0 ? 0 : r.left + (m.x + 20) * sc, y: i < 0 ? 0 : r.top + (m.baseline(i) - 5) * sc }; });
  console.log('menu', JSON.stringify(pt.rows)); if (pt.x) await p.mouse.click(pt.x, pt.y); else await p.mouse.move(5, 5); await p.waitForTimeout(1200); };
// ancient book with ordinary staff, then ancient staff
await cmd('setlevel magic 99'); await cmd('setlevel attack 99'); await cmd('varp 439 1'); await p.waitForTimeout(1200);
await p.screenshot({ path: 'local/autocast-6.png' });
for (let i = 0; i < 4; i++) { await p.mouse.move(703 + i * 24, 229); await p.waitForTimeout(250); console.log('anc', i, await p.evaluate(() => (window as any).__view.ui.hoverText)); }
await sent(); await pickAuto(727, 229);
console.log('ancient+staff of air: sent', JSON.stringify(await sent()), 'chat', JSON.stringify((await chat()).slice(0, 2)), 'varps', JSON.stringify(await eq()));
await cmd('item 4675 1'); await p.waitForTimeout(600); await p.mouse.click(785, 186); await p.waitForTimeout(500); await p.mouse.click(707, 229); await p.waitForTimeout(800);
await p.mouse.click(875, 186); await p.waitForTimeout(800); await sent(); await pickAuto(727, 229);
console.log('ancient staff: sent', JSON.stringify(await sent()));
console.log('ancient staff: chat', JSON.stringify((await chat()).slice(0, 2)), 'varps', JSON.stringify(await eq()));
await p.screenshot({ path: 'local/autocast-7.png' });
console.log(errors);
await b.close();
