/** WebKit flow: the Options tab (interface 261) and the settings the server owns: run, chat effects, number of mouse buttons (incl. the client's
 *  one-button menu rule), accept aid, House options (398), Chat Setup (982: private/clan colours, split private chat), auto retaliate and the
 *  chat filter buttons. Varps are the server's answer (the client mirrors them into its CS2 state); visuals are the CS2 interface.
 *  usage: BASE=http://127.0.0.1:<port>/ bun tests/settings-options-tab.ts */
import { launch, desktopWorld, openOptions, click, hits, varp, interfaces, check, shot, until } from './helpers/settings.ts';
import { main } from './helpers/login.ts';
import type { Page } from 'playwright-core';

const tag = Math.floor(Math.random() * 9000 + 1000);
const text = async (p: Page, g: number, c: number) => { const hs = await hits(p, g, c); return hs.length ? hs[hs.length - 1].text : null; };
const stone = async (p: Page, name: string) => { const id = await p.evaluate(n => ((window as any).__view.ui.painter.hits as any[]).find(h => (h.widget.id >>> 16) === 548 && h.widget.options?.[0] === n)?.widget.id, name); await click(p, id >>> 16, id & 0xffff, 1200); };
const menuOpen = (p: Page) => p.evaluate(() => !!(window as any).__view.ui.menu.open);

await main(async () => {
  const b = await launch();
  const p = await desktopWorld(await b.newContext({ viewport: { width: 1024, height: 768 } }), '&mode=fixed', undefined, `optab${tag}`);
  await openOptions(p);
  await shot(p, 'options-tab');
  for (const [c, label, vp] of [[3, 'Toggle Run', 173], [4, 'Toggle Chat Effects', 171], [6, 'Toggle Number of Mouse Buttons', 170], [7, 'Toggle Accept Aid', 427]] as const) {
    const before = await varp(p, vp); await click(p, 261, c, 1100); const on = await varp(p, vp);
    check(`${label} (varp ${vp}) flips`, on !== before, `${before} -> ${on}`);
    if (vp !== 170) { await click(p, 261, c, 1100); check(`${label} flips back`, (await varp(p, vp)) === before); }
  }
  // one-button mouse: varp 170 is 1 now. Left click on an inventory item (several entries) opens the menu; with two buttons it runs the default
  check('one-button mouse is on (170 = 1)', (await varp(p, 170)) === 1);
  await stone(p, 'Inventory');
  const item = (await hits(p, 149)).find(h => h.type === 5 && h.w >= 30 && h.ops.length > 1) ?? (await hits(p, 149))[3];
  const slotPt = async () => { const hs = await hits(p, 149); const h = hs.filter(h => h.w > 20 && h.w < 50).find(h => h.ops.some(Boolean)); return h ?? item; };
  const it = await slotPt();
  if (it) { await p.mouse.click(it.x + it.w / 2, it.y + it.h / 2); await p.waitForTimeout(500); check('one button: left click on a multi-option item opens the menu', await menuOpen(p)); await p.keyboard.press('Escape'); await p.mouse.move(300, 200); await p.waitForTimeout(300); }
  await openOptions(p); await click(p, 261, 6, 900);
  check('two buttons again (170 = 0)', (await varp(p, 170)) === 0);
  await stone(p, 'Inventory');
  const it2 = await slotPt();
  if (it2) { await p.mouse.click(it2.x + it2.w / 2, it2.y + it2.h / 2); await p.waitForTimeout(500); check('two buttons: left click runs the default entry (no menu)', !(await menuOpen(p))); }
  // House options
  await openOptions(p); await click(p, 261, 8, 1500);
  check('House Options opens interface 398', (await interfaces(p)).includes(398));
  await shot(p, 'house-options');
  const bm = (await hits(p, 398, 15))[0]; if (bm) { await p.mouse.click(bm.x + 8, bm.y + 8); await p.waitForTimeout(1000); }
  console.log('INFO building mode texts', await text(p, 398, 2), await text(p, 398, 17));
  await click(p, 398, 19, 900);
  // Chat Setup
  await openOptions(p); await click(p, 261, 5, 1300);
  check('Chat display options open interface 982', (await interfaces(p)).includes(982));
  await click(p, 982, 9, 700);
  await click(p, 982, 50, 900);
  check('private colour (varp 287) set by a swatch', (await varp(p, 287)) === 50 - 45 + 1, String(await varp(p, 287)));
  await click(p, 982, 7, 700); // Clan tab? (7 = Clan label button)
  await click(p, 982, 15, 900);
  const clan = await p.evaluate(() => (window as any).__view.ui.runtime.varps.get(1438) ?? 0);
  check('clan colour (varbit 3612 = varp 1438 bits 0-4) set by a swatch', (clan & 31) === 15 - 13, String(clan));
  await shot(p, 'chat-setup');
  await click(p, 982, 5, 900);
  check('Chat Setup closes back to the Options tab', (await interfaces(p)).includes(261));
  // auto retaliate
  await stone(p, 'Combat Styles');
  const ar = (await hits(p, 884)).find(h => /Auto Retaliate/.test(h.text));
  if (ar) { const t0 = ar.text; const v0 = await varp(p, 172); await p.mouse.click(ar.x + ar.w / 2, ar.y + ar.h / 2); await p.waitForTimeout(1000); const t1 = (await hits(p, 884)).find(h => /Auto Retaliate/.test(h.text))?.text;
    check('Auto Retaliate toggles (varp 172) and its label follows', (await varp(p, 172)) !== v0 && t1 !== t0, `${t0} -> ${t1}, varp ${v0} -> ${await varp(p, 172)}`); }
  else check('Auto Retaliate button found', false);
  await shot(p, 'combat-options');
  // chat filter buttons (751): each right-click option is applied by the client (CS2 value text) and sent to the server
  for (const [c, name, options] of [[24, 'Public', ['Friends', 'Off', 'Hide', 'On']], [21, 'Private', ['Friends', 'Off', 'On']], [18, 'Clan', ['Friends', 'Off', 'On']], [15, 'Trade', ['Friends', 'Off', 'On']]] as const) {
    for (const opt of options) {
      const btn = (await hits(p, 751, c))[0];
      await p.mouse.click(btn.x + 10, btn.y + 10, { button: 'right' }); await p.waitForTimeout(400);
      const done = await p.evaluate(o => { const ui = (window as any).__view.ui, e = ui.menu.entries.find((e: any) => e.option === o); if (!e) return false; ui.menu.close(); ui.input.perform(e); return true; }, opt);
      await p.waitForTimeout(700);
      const shown = (await text(p, 751, c + 2))?.replace(/<[^>]*>/g, '');
      check(`${name} chat filter -> ${opt}`, done && shown === opt, `shows ${shown}`);
    }
  }
  await shot(p, 'chat-filters');
  await b.close();
}, 240000);
