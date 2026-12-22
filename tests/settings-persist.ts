/** WebKit flow: the server-owned settings survive a logout and a new login of the same account (run, chat effects, mouse buttons, accept aid, private and
 *  clan chat colours, chat filters, auto retaliate).  usage: BASE=http://127.0.0.1:<port>/ bun tests/settings-persist.ts */
import { launch, desktopWorld, openOptions, click, hits, varp, check, until } from './helpers/settings.ts';
import { main } from './helpers/login.ts';
import type { Page } from 'playwright-core';

const name = `persist${Math.floor(Math.random() * 90000 + 10000)}`;
const VARPS = [173, 171, 170, 427, 287, 1438, 172];
const snapshot = async (p: Page) => { const o: Record<number, number> = {}; for (const v of VARPS) o[v] = await varp(p, v); return o; };
await main(async () => {
  const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } });
  let p = await desktopWorld(ctx, '&mode=fixed', undefined, name);
  await openOptions(p);
  for (const c of [3, 4, 6, 7]) await click(p, 261, c, 900);
  await click(p, 261, 5, 1200); await click(p, 982, 9, 600); await click(p, 982, 50, 700); await click(p, 982, 7, 600); await click(p, 982, 15, 700); await click(p, 982, 5, 700);
  const before = await snapshot(p);
  // Auto retaliate via the combat tab
  const stone = async (n: string) => { const id = await p.evaluate(n => ((window as any).__view.ui.painter.hits as any[]).find(h => (h.widget.id >>> 16) === 548 && h.widget.options?.[0] === n)?.widget.id, n); await click(p, id >>> 16, id & 0xffff, 1000); };
  await stone('Combat Styles'); const ar = (await hits(p, 884)).find(h => /Auto Retaliate/.test(h.text))!; await p.mouse.click(ar.x + ar.w / 2, ar.y + ar.h / 2); await p.waitForTimeout(900);
  const set = await snapshot(p);
  check('settings changed before logout', JSON.stringify(set) !== JSON.stringify(before) && set[287] !== 0 && (set[1438] & 31) === 2, JSON.stringify(set));
  // log out with the Exit tab's button, then sign in again with the same account
  await stone('Exit'); await p.waitForTimeout(1000);
  const out = (await hits(p, 182)).find(h => /logout/i.test(h.text) || h.ops.some(o => /log/i.test(String(o))));
  if (!out) { check('logout button found', false); await b.close(); return; }
  await p.mouse.click(out.x + out.w / 2, out.y + out.h / 2); await p.waitForTimeout(2500);
  await p.close();
  await new Promise(r => setTimeout(r, 4000));
  p = await desktopWorld(ctx, '&mode=fixed', undefined, name);
  const after = await snapshot(p);
  check('run, chat effects, mouse buttons, accept aid, chat colours and auto retaliate come back after a relogin', JSON.stringify(after) === JSON.stringify(set), JSON.stringify({ set, after }));
  await b.close();
}, 240000);
