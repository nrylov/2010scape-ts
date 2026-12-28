/** Two accounts in one WebKit browser, plus small UI drivers: player right-click menu, widget clicks, chat lines, packet log. */
import type { Browser, Page } from 'playwright-core';
import { openGame, enterWorld, frameOrigin } from './login.ts';

export async function join(b: Browser, name: string): Promise<Page> {
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } });
  const shim = { newPage: () => ctx.newPage() } as unknown as Browser;
  const p = await openGame(shim);
  await enterWorld(p, name);
  await p.evaluate(() => {
    const s = (window as any).__session, o = s.send.bind(s); (window as any).__sent = [];
    s.send = (op: number, body?: Uint8Array) => { (window as any).__sent.push({ op, body: [...(body ?? [])] }); return o(op, body); };
  });
  return p;
}
export const cmd = async (p: Page, c: string, wait = 1500) => { await p.evaluate(c => (window as any).__session.command(c), c); await p.waitForTimeout(wait); };
export const pos = (p: Page) => p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y, plane: w.plane, index: w.index }; });
export const chat = (p: Page, n = 6): Promise<string[]> => p.evaluate(n => (window as any).__view.ui.commands.chat.lines.slice(0, n).map((l: any) => `${l.type}|${l.display ? l.display + ': ' : ''}${l.text}`), n);
export const rows = (p: Page): Promise<string[]> => p.evaluate(() => { const m = (window as any).__view.ui.menu; return m.open === false ? [] : m.entries.map((e: any) => `${e.option} | ${e.target}`).reverse(); });
/** Click the row of the open menu whose "option | target" matches. */
export async function pick(p: Page, match: RegExp): Promise<boolean> {
  const g = await p.evaluate(src => { const m = (window as any).__view.ui.menu; const i = m.entries.findIndex((e: any) => new RegExp(src, 'i').test(`${e.option} | ${e.target}`)); return { i, n: m.entries.length, x: m.x, y: m.y }; }, match.source);
  if (g.i < 0) return false;
  const o = await frameOrigin(p), row = g.n - 1 - g.i;
  await p.mouse.click(o.x + (g.x + 20) * o.w / 765, o.y + (g.y + 31 + 16 * row - 5) * o.h / 503);
  await p.waitForTimeout(800);
  return true;
}
/** Right-click the other player in the 3D scene and return the menu rows (retries while the actor is not yet drawn). */
export async function playerMenu(p: Page, other: Page): Promise<string[]> {
  const { index } = await pos(other);
  for (let i = 0; i < 6; i++) {
    const at = await p.evaluate(index => {
      const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect(), n = w.players.get(index);
      if (!n) return null;
      const hd = { x: 0, y: 0, top: 0 }, s = v.scene.actors.headOf('p' + index, hd) ? v.scene.tileToScreen(hd.x, hd.y, hd.top / 2) : v.scene.tileToScreen(n.x + 0.5, n.y + 0.5, 45);
      return s && { x: r.left + s.x, y: r.top + s.y };
    }, index);
    if (at) {
      await p.mouse.move(at.x, at.y); await p.waitForTimeout(350);
      await p.mouse.click(at.x, at.y, { button: 'right' }); await p.waitForTimeout(500);
      const r = await rows(p);
      if (r.length > 2) return r;
      await p.mouse.move(5, 5);
    }
    await p.waitForTimeout(700);
  }
  return [];
}
/** Visible widgets of an open interface: "comp/sub text [ops] @x,y" in frame coordinates. */
export const widgets = (p: Page, group: number): Promise<string[]> => p.evaluate(group => (window as any).__view.ui.painter.hits.filter((h: any) => (h.widget.id >>> 16) === group).map((h: any) => {
  const w = h.widget, t = String(w.text ?? '').slice(0, 60), ops = (w.ops ?? w.options ?? []).filter(Boolean).join(',');
  return `${w.id & 65535}${w.childIndex >= 0 ? '/' + w.childIndex : ''}${w.itemId >= 0 ? ' item ' + w.itemId + 'x' + (w.itemCount ?? w.itemAmount ?? '') : ''}${t ? ' "' + t + '"' : ''}${ops ? ' [' + ops + ']' : ''} @${Math.round((h.clip[0] + h.clip[2]) / 2)},${Math.round((h.clip[1] + h.clip[3]) / 2)}`;
}), group);
/** Mouse click at the centre of component[/child] of an interface; option picks a right-click row instead. */
export async function click(p: Page, group: number, comp: number, child = -1, option?: RegExp): Promise<boolean> {
  const at = await p.evaluate(({ group, comp, child }) => {
    const h = (window as any).__view.ui.painter.hits.filter((h: any) => h.widget.id === ((group << 16) | comp) && (child < 0 || h.widget.childIndex === child)).pop();
    return h && { x: (h.clip[0] + h.clip[2]) / 2, y: (h.clip[1] + h.clip[3]) / 2 };
  }, { group, comp, child });
  if (!at) return false;
  const o = await frameOrigin(p), x = o.x + at.x * o.w / 765, y = o.y + at.y * o.h / 503;
  await p.mouse.move(x, y); await p.waitForTimeout(200);
  if (!option) { await p.mouse.click(x, y); await p.waitForTimeout(800); return true; }
  await p.mouse.click(x, y, { button: 'right' }); await p.waitForTimeout(500);
  return pick(p, option);
}
/** Left-click the newest chat-box line that offers "Accept trade / challenge / assist". */
export async function acceptChatLink(p: Page, option: RegExp = /Accept/): Promise<boolean> {
  const at = await p.evaluate(src => {
    const hs = (window as any).__view.ui.painter.hits.filter((h: any) => (h.widget.id >>> 16) === 137 && (h.widget.options ?? []).some((o: string) => new RegExp(src).test(o)));
    const h = hs.sort((a: any, b: any) => b.clip[1] - a.clip[1])[0];
    return h && { x: h.clip[0] + 60, y: (h.clip[1] + h.clip[3]) / 2 };
  }, option.source);
  if (!at) return false;
  const o = await frameOrigin(p), x = o.x + at.x * o.w / 765, y = o.y + at.y * o.h / 503;
  await p.mouse.move(x, y); await p.waitForTimeout(400); await p.mouse.click(x, y); await p.waitForTimeout(1800);
  return true;
}
/** Right-click the nearest NPC of the given ids and pick an option. */
export async function npcOption(p: Page, ids: number[], option: RegExp): Promise<boolean> {
  const at = await p.evaluate(ids => {
    const v = (window as any).__view, w = v.session.world, r = v.sceneCanvas.getBoundingClientRect();
    const n: any = [...w.npcs.values()].filter((n: any) => ids.includes(n.id)).sort((a: any, b: any) => Math.hypot(a.x - w.x, a.y - w.y) - Math.hypot(b.x - w.x, b.y - w.y))[0];
    if (!n) return null;
    const hd = { x: 0, y: 0, top: 0 }, s = v.scene.actors.headOf('n' + n.index, hd) ? v.scene.tileToScreen(hd.x, hd.y, hd.top / 2) : v.scene.tileToScreen(n.x + 0.5, n.y + 0.5, 45);
    return { x: r.left + s.x, y: r.top + s.y };
  }, ids);
  if (!at) return false;
  await p.mouse.move(at.x, at.y); await p.waitForTimeout(300); await p.mouse.click(at.x, at.y, { button: 'right' }); await p.waitForTimeout(500);
  const ok = await pick(p, option);
  await p.waitForTimeout(3000);
  return ok;
}
export const inv = (p: Page): Promise<({ id: number; amount: number } | null)[]> => p.evaluate(() => (window as any).__view.ui.inventories.get(93) ?? []);
export const count = async (p: Page, id: number) => (await inv(p)).reduce((n, i) => n + (i?.id === id ? i.amount : 0), 0);
export const slotOf = async (p: Page, id: number) => (await inv(p)).findIndex(i => i?.id === id);
export const sideTab = async (p: Page, x: number, y: number) => { const o = await frameOrigin(p); await p.mouse.click(o.x + x * o.w / 765, o.y + y * o.h / 503); await p.waitForTimeout(900); };
