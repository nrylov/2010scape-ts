/** WebKit check: inventory Examine sends the server's text to the chatbox. usage: bun tests/examine-flow.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForFunction(() => (window as any).__titleScene?.ready, null, { timeout: 90000 }); await p.waitForTimeout(3000);
await p.mouse.click(512, 308); await p.keyboard.type('ex' + Math.floor(Math.random() * 1e5)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 401);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(3000);
const cmd = (c: string) => p.evaluate(c => (window as any).__session.command(c), c);
await p.evaluate(() => { const s = (window as any).__session, o = s.send.bind(s); (window as any).__sent = []; s.send = (op: number, body?: Uint8Array) => { (window as any).__sent.push({ op, body: [...(body ?? [])] }); return o(op, body); }; });
for (const c of ['empty', 'item 892 50', 'item 893 1']) { await cmd(c); await p.waitForTimeout(400); }
await p.waitForTimeout(800); await p.mouse.click(707, 229); await p.waitForTimeout(900);
await p.screenshot({ path: 'local/examine-inv.png' });
const out: any = {};
for (const [name, x, y] of [['arrows', 580 + 0, 0]] as any) void name, void x, void y;
const slots = await p.evaluate(() => { const v = (window as any).__view; return v.ui.input.host.hits().filter((h: any) => h.widget.itemId > 0).map((h: any) => ({ id: h.widget.itemId, clip: h.clip, n: h.widget.itemCount })); });
out.slots = slots;
for (const s of slots.slice(0, 2)) {
  const r = await p.evaluate(() => { const b = (window as any).__view.sceneCanvas.getBoundingClientRect(); return [b.left, b.top]; }); const x = r[0] + (s.clip[0] + s.clip[2]) / 2, y = r[1] + (s.clip[1] + s.clip[3]) / 2;
  await p.mouse.move(x, y); await p.waitForTimeout(300);
  await p.mouse.click(x, y, { button: 'right' }); await p.waitForTimeout(400);
  const rows = await p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => `${e.option}|${e.action}|${e.key}|${e.item}`).reverse());
  (out.rows ??= []).push(rows);
  const ex = await p.evaluate(() => { const m = (window as any).__view.ui.menu.entries.find((e: any) => e.option === 'Examine'); return m ? m : null; });
  if (ex) {
    const pos = await p.evaluate(() => { const v = (window as any).__view; return v.ui.menu.hitRows?.() ?? null; });
    out.pos = pos;
  }
  await p.screenshot({ path: `local/examine-menu-${s.id}.png` });
  const mi = await p.evaluate(() => (window as any).__view.ui.menu.entries.length); const ei = rows.findIndex((r: string) => r.startsWith('Examine'));
  await p.mouse.click(x + 20, y + 16 + 16 * (ei + 1)); await p.waitForTimeout(800);
  await p.screenshot({ path: `local/examine-chat-${s.id}.png`, clip: { x: 130, y: 340, width: 515, height: 140 } });
}
// equipment tab: wield the pickaxe via the Wield entry, open the worn-equipment tab, examine it
await cmd('item 1265 1'); await p.waitForTimeout(600);
const pick = await p.evaluate(() => (window as any).__view.ui.input.host.hits().filter((h: any) => h.widget.itemId === 1265).map((h: any) => h.clip)[0]);
if (pick) {
  const px = 130 + (pick[0] + pick[2]) / 2, py = (pick[1] + pick[3]) / 2;
  await p.mouse.click(px, py); await p.waitForTimeout(1000); // left click = Wield
  await p.mouse.click(815, 186); await p.waitForTimeout(900);
  await p.screenshot({ path: 'local/examine-equip.png' });
  const eq = await p.evaluate(() => (window as any).__view.ui.input.host.hits().filter((h: any) => h.widget.itemId === 1265).map((h: any) => ({ clip: h.clip, id: h.widget.id })));
  out.equip = eq;
  if (eq[0]) {
    const ex = 130 + (eq[0].clip[0] + eq[0].clip[2]) / 2, ey = (eq[0].clip[1] + eq[0].clip[3]) / 2;
    await p.mouse.move(ex, ey); await p.waitForTimeout(300); await p.mouse.click(ex, ey, { button: 'right' }); await p.waitForTimeout(400);
    out.equipRows = await p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => `${e.option}|${e.action}|${e.key}|${e.item}|${(e.s >>> 16)}:${e.s & 65535}`).reverse());
    const ei = out.equipRows.findIndex((r: string) => r.startsWith('Examine'));
    await p.mouse.click(ex + 20, ey + 16 + 16 * (ei + 1)); await p.waitForTimeout(800);
    await p.screenshot({ path: 'local/examine-equip-chat.png' });
  }
}
out.sent = await p.evaluate(() => (window as any).__sent);
console.log(JSON.stringify(out), errors.join('|'));
await b.close();
