/** WebKit: drag every visible scrollbar thumb with the mouse (quest list, music, skill guide, chat) and with touch in the mobile frame
 *  (thumb and content flick), plus inventory / bank item drags. usage: bun tests/scroll-drag-flow.ts [baseUrl] */
import type { Page } from 'playwright-core';
import { launch, openGame, enterWorld, playFromLobby, watch, check, main, BASE } from './helpers/login.ts';

type Pt = { x: number; y: number };
const wait = (p: Page, ms: number) => p.waitForTimeout(ms);
/** Visible scrollbar thumbs (CS2 31) with scrollable content: client point of their centre and the scrolled component's id. */
const thumbs = (p: Page) => p.evaluate(() => {
  const ui = (window as any).__view.ui, r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width;
  return (ui.painter.hits as any[]).filter(h => h.widget.dragParent && h.widget.listeners.get(1405)?.[0] === 35).map(h => {
    const id = h.widget.listeners.get(1405)[2], t = ui.runtime.state.peek(id);
    return { id, max: t.scrollHeight - t.layout.height, x: r.left + (h.x + h.w / 2) * k, y: r.top + (h.y + h.h / 2) * k, k };
  }).filter(t => t.max > 0);
});
const scrollY = (p: Page, id: number) => p.evaluate(id => (window as any).__view.ui.runtime.state.peek(id).scrollY as number, id);
const setScroll = (p: Page, id: number, y: number) => p.evaluate(([id, y]) => { const ui = (window as any).__view.ui, t = ui.runtime.state.peek(id); t.scrollY = y; }, [id, y]);
async function mouseDrag(p: Page, a: Pt, dy: number) {
  await p.mouse.move(a.x, a.y); await p.mouse.down(); await wait(p, 60);
  for (let i = 1; i <= 6; i++) { await p.mouse.move(a.x + 3, a.y + dy * i / 6); await wait(p, 30); }
  await p.mouse.up(); await wait(p, 300);
}
const option = (p: Page, text: string) => p.evaluate(text => {
  const ui = (window as any).__view.ui, r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width;
  const h = (ui.painter.hits as any[]).find(h => h.widget.options.some((o: string) => o === text));
  return h ? { x: r.left + (h.x + h.w / 2) * k, y: r.top + (h.y + h.h / 2) * k } : null;
}, text);
async function click(p: Page, text: string) { const a = await option(p, text); if (!a) return false; await p.mouse.click(a.x, a.y); await wait(p, 1200); return true; }

async function every(p: Page, where: string, drag: (a: Pt, dy: number) => Promise<void>) {
  const list = await thumbs(p);
  check(`${where}: a scrollable scrollbar is shown`, list.length > 0, String(list.length));
  for (const t of list) {
    const before = await scrollY(p, t.id);
    await drag(t, before > t.max / 2 ? -600 : 600);
    const after = await scrollY(p, t.id);
    check(`${where}: thumb drag scrolls ${t.id >>> 16}:${t.id & 65535}`, Math.abs(after - before) > 0, `${before} -> ${after} of ${t.max}`);
  }
}

await main(async () => {
  const b = await launch();
  const p = await openGame(b);
  await enterWorld(p);
  await wait(p, 3000);
  const desk = (a: Pt, dy: number) => mouseDrag(p, a, dy);
  for (let i = 0; i < 12; i++) { await p.keyboard.type(`line ${i}`); await p.keyboard.press('Enter'); await wait(p, 700); }
  await every(p, 'chat', desk);
  for (const [name, stone] of [['quest list', 'Quest List'], ['music', 'Music Player']]) {
    check(`${name}: tab opens`, await click(p, stone));
    await every(p, name, desk);
  }
  const stats = await click(p, 'Stats');
  const icon = await p.evaluate(() => { const ui = (window as any).__view.ui, r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width; const h = ui.painter.hits.find((h: any) => h.widget.id >>> 16 === 320 && h.widget.options.includes('View')); return h ? { x: r.left + (h.x + h.w / 2) * k, y: r.top + (h.y + h.h / 2) * k } : null; });
  if (stats && icon) { await p.mouse.click(icon.x, icon.y); await wait(p, 2000); await every(p, 'skill guide', desk); await p.screenshot({ path: 'local/scroll-drag-guide.png' }); }
  else check('skill guide: opens', false);
  // item drag inside its drag depth (inventory 149, then the bank's side inventory 763)
  const items = () => p.evaluate(() => ((window as any).__view.ui.painter.hits as any[]).filter(h => h.widget.itemId >= 0 && [149, 763].includes(h.widget.id >>> 16)).map(h => ({ slot: h.widget.childIndex, item: h.widget.itemId, x: h.x + h.w / 2, y: h.y + h.h / 2 })));
  const itemDrag = async (where: string) => {
    const list = await items(), from = list[0];
    if (!from) { check(`${where}: has an item`, false); return; }
    const r = await p.evaluate(() => { const c = (window as any).__view.ui.canvas as HTMLCanvasElement, b = c.getBoundingClientRect(); return { l: b.left, t: b.top, k: b.width / c.width }; });
    const at = { x: r.l + from.x * r.k, y: r.t + from.y * r.k };
    await p.mouse.move(at.x, at.y); await p.mouse.down(); await wait(p, 150);
    await p.mouse.move(at.x, at.y + 108 * r.k, { steps: 6 }); await wait(p, 100);
    await p.evaluate(() => { const ui = (window as any).__view.ui; (window as any).__sent = []; ui.onOutgoing = (op: number, body: Uint8Array) => (window as any).__sent.push([op, [...body]]); });
    await p.mouse.up(); await wait(p, 1500);
    const sent = await p.evaluate(() => (window as any).__sent as [number, number[]][]);
    check(`${where}: item drag sends the drag packet (46)`, sent.some(x => x[0] === 46), JSON.stringify(sent.map(x => x[0])));
  };
  check('inventory: tab opens', await click(p, 'Inventory'));
  await itemDrag('inventory');
  await p.keyboard.press('Backquote'); await wait(p, 300); await p.keyboard.type('bank'); await p.keyboard.press('Enter'); await wait(p, 200); await p.keyboard.press('Backquote'); await wait(p, 2000);
  await itemDrag('bank side inventory');
  await p.screenshot({ path: 'local/scroll-drag-desktop.png' });

  // mobile frame, synthetic touch pointers
  const ctx = await b.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
  const m = await ctx.newPage(); watch(m);
  await m.goto(BASE + '?debug&directlogin=1&mobile=1');
  await m.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
  await m.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
  check('mobile: mobile frame active', await m.evaluate(() => !!(window as any).__mobile));
  const f = await m.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / ui.canvas.width }; });
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  await m.touchscreen.tap(cx, cy + 56 * f.k); await wait(m, 300);
  await m.evaluate(() => (window as any).__mobile.keyboard.show());
  await m.keyboard.type('mdrag' + Math.floor(Math.random() * 1e5)); await m.keyboard.press('Tab'); await m.keyboard.type('secret12');
  await m.evaluate(() => (window as any).__mobile.keyboard.hide());
  await m.touchscreen.tap(cx, cy + 149 * f.k);
  await playFromLobby(m);
  await m.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
  await wait(m, 8000);
  const pointer = (t: string, a: Pt) => m.evaluate(([t, x, y]) => { (document.elementFromPoint(x as number, y as number) ?? document.body).dispatchEvent(new PointerEvent('pointer' + t, { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x as number, clientY: y as number, bubbles: true, cancelable: true, composed: true, buttons: t === 'up' ? 0 : 1 })); }, [t, a.x, a.y] as const);
  const touch = async (a: Pt, dy: number) => {
    await pointer('down', a); await wait(m, 40);
    for (let i = 1; i <= 8; i++) { await pointer('move', { x: a.x, y: a.y + dy * i / 8 }); await wait(m, 30); }
    await pointer('up', { x: a.x, y: a.y + dy }); await wait(m, 500);
  };
  const quest = await option(m, 'Quest List');
  check('mobile: quest stone found', !!quest);
  if (quest) { await pointer('down', quest); await wait(m, 50); await pointer('up', quest); await wait(m, 1500); }
  await every(m, 'mobile quest list', (a, dy) => touch(a, Math.sign(dy) * 150));
  const t = (await thumbs(m)).find(t => t.id >>> 16 !== 137);
  if (t) {
    await setScroll(m, t.id, 0); await wait(m, 300);
    await touch({ x: t.x - 80 * t.k, y: t.y - 30 * t.k }, -80);
    const y = await scrollY(m, t.id);
    check('mobile: flicking the list content still scrolls', y > 0, String(y));
  }
  await m.screenshot({ path: 'local/scroll-drag-mobile.png' });
  return b;
}, 420000);
