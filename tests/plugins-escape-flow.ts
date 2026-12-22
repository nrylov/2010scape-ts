/** WebKit check of the "Interface hotkeys" plugin in a live world (fixed, resizable and mobile frames): bank (with its side panel), shop,
 *  world map, skill guide, right-click menu and chat typing. usage: [FRAMES=fixed,resizable,mobile] bun tests/plugins-escape-flow.ts [baseUrl]. Shots: local/escape-*.png */
import type { Page } from 'playwright-core';
import { BASE, check, errors, main, launch, watch, enterWorld } from './helpers/login.ts';

const sent = (p: Page) => p.evaluate(() => (window as any).__view.ui.out.log.filter((e: any) => e.opcode === 42).length as number);
const state = (p: Page) => p.evaluate(() => {
  const s = (window as any).__view.ui.runtime.state;
  const modals = [...s.attachments].filter(([k]: [number, number]) => s.attachmentTypes.get(k) === 0).map(([, g]: [number, number]) => g);
  const host = [...s.attachments].find(([, g]: [number, number]) => g === 149)?.[0];
  const w = s.all().find((x: any) => x.childIndex < 0 && x.id === host);
  return { top: s.top as number, modals: modals as number[], side: (s.attachments.get((548 << 16) | 194) ?? s.attachments.get((746 << 16) | 83) ?? -1) as number, inventory: !!w && s.visible(w) as boolean };
});
/** Stone index -> whether that tab's host is visible. */
const shown = (p: Page, i: number) => p.evaluate(i => { const s = (window as any).__view.ui.runtime.state, id = (s.top << 16) | ((s.top === 548 ? 199 : 86) + i), w = s.all().find((x: any) => x.childIndex < 0 && x.id === id); return !!w && s.visible(w) as boolean; }, i);
const FKEYS = [['F1', 'Combat', 0], ['F2', 'Stats', 1], ['F3', 'Quests', 2], ['F4', 'Equipment', 5], ['F5', 'Prayer', 6], ['F6', 'Magic', 7], ['F7', 'Clan', 11], ['F8', 'Friends', 9], ['F9', 'Ignore', 10], ['F10', 'Settings', 12], ['F11', 'Emotes', 13], ['F12', 'Music', 14]] as const;
const press = async (p: Page) => { await p.keyboard.press('Escape'); await p.waitForTimeout(2500); };
const cmd = async (p: Page, c: string) => { await p.evaluate(c => (window as any).__session.command(c), c); await p.waitForTimeout(2000); };
/** Screen centre of the frame widget whose first option is `name`. */
const optionPoint = (p: Page, name: string) => p.evaluate(name => { const v = (window as any).__view, h = (v.ui.painter.hits as any[]).find(h => h.widget.options?.[0] === name); if (!h) return null; const c = v.ui.canvas, r = c.getBoundingClientRect(); return { x: r.left + (h.x + h.w / 2) * r.width / c.width, y: r.top + (h.y + h.h / 2) * r.height / c.height }; }, name);
const clickOption = async (p: Page, name: string) => { const at = await optionPoint(p, name); if (!at) return false; await p.mouse.click(at.x, at.y); await p.waitForTimeout(1500); return true; };

await main(async () => {
  const b = await launch();
  for (const [kind, query, viewport] of [['fixed', '', { width: 1024, height: 768 }], ['resizable', '&mode=resizable', { width: 1280, height: 800 }], ['mobile', '&mobile=on', { width: 1024, height: 768 }]] as const) {
    if (process.env.FRAMES && !process.env.FRAMES.includes(kind)) continue;
    const p = await b.newPage({ viewport }); watch(p);
    p.on('crash', () => console.log(`page crashed (${kind})`));
    await p.goto(BASE + '?debug' + query + (kind === 'fixed' ? '' : '&directlogin=1'));
    await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 });
    await p.waitForTimeout(800);
    await enterWorld(p, 'esc' + Math.floor(Math.random() * 1e5));
    if (kind === 'mobile') await p.waitForTimeout(3000);
    const top = (await state(p)).top; check(`${kind}: frame`, top === (kind === 'fixed' ? 548 : 746), String(top));
    const n = (s: string) => `${kind}: ${s}`;

    // nothing open, another tab selected: no packet, inventory comes back
    check(n('switched to Stats'), await clickOption(p, 'Stats') && !(await state(p)).inventory);
    let before = await sent(p); await press(p);
    check(n('nothing open: Escape selects the inventory, no close packet'), (await state(p)).inventory && await sent(p) === before);
    if (kind === 'mobile') check(n('the mobile side panel is drawn'), await p.evaluate(() => (window as any).__mobile.panelShown === true));
    await press(p);
    check(n('second press leaves the inventory open'), (await state(p)).inventory);

    // every default F-key opens its tab, and the browser does not see it
    await p.evaluate(() => window.addEventListener('keydown', e => { (window as any).__lastPrevented = e.defaultPrevented; }));
    for (const [code, tab, i] of FKEYS) {
      await p.keyboard.press(code); await p.waitForTimeout(700);
      check(n(`${code} shows ${tab}`), await shown(p, i), JSON.stringify(await state(p)));
    }
    await p.keyboard.press('F1'); await p.keyboard.press('F1'); await p.waitForTimeout(700);
    check(n('pressing the open tab\'s key again keeps it open'), await shown(p, 0));
    await press(p);
    check(n('Escape returns to the inventory'), (await state(p)).inventory);

    for (const [what, command] of [['bank', 'openbank'], ['shop', 'shop lumbridge_general_store'], ['skill guide', 'guide 0']]) {
      await clickOption(p, 'Stats'); await cmd(p, command);
      const open = await state(p); before = await sent(p);
      check(n(`${what} opened`), open.modals.length > 0, JSON.stringify(open));
      await p.screenshot({ path: `local/escape-${kind}-${what.replace(' ', '-')}.png` });
      await press(p);
      const after = await state(p);
      check(n(`${what} closed, close packet sent once`), after.modals.length === 0 && after.side === -1 && await sent(p) === before + 1, JSON.stringify(after));
      check(n(`${what}: the first press did not switch tabs`), !after.inventory && await shown(p, 1), JSON.stringify(after));
      await press(p);
      check(n(`${what}: second press shows the inventory`), (await state(p)).inventory && await sent(p) === before + 1);
    }

    // world map (replaces the frame)
    if (await clickOption(p, 'World Map')) {
      await p.waitForTimeout(4000); const open = await state(p); before = await sent(p);
      check(n('world map opened'), open.top === 755, JSON.stringify(open));
      await press(p); await p.waitForTimeout(2000);
      const after = await state(p);
      check(n('world map closed'), after.top === top && await sent(p) === before + 1, JSON.stringify(after));
    } else check(n('world map button found'), false);

    if (kind !== 'mobile') {
      // right-click menu: the first press only closes the menu
      await cmd(p, 'openbank'); before = await sent(p);
      const at = (await optionPoint(p, 'Face North'))!; await p.mouse.click(at.x, at.y, { button: 'right' }); await p.waitForTimeout(500);
      check(n('menu open'), await p.evaluate(() => (window as any).__view.ui.menu.open));
      await press(p);
      check(n('menu closed, bank stays'), await p.evaluate(() => !(window as any).__view.ui.menu.open) && (await state(p)).modals.length > 0 && await sent(p) === before);
      await press(p);
      // typing in chat: Escape leaves typing mode and leaves the bank; the next one closes it
      await cmd(p, 'openbank'); before = await sent(p);
      await p.keyboard.press('Enter'); await p.keyboard.type('hi'); await p.waitForTimeout(400);
      await press(p);
      check(n('typing keeps Escape'), (await state(p)).modals.length > 0 && await sent(p) === before);
      await press(p);
      check(n('next Escape closes the bank'), (await state(p)).modals.length === 0);
      // disabled in the plugin manager
      await p.evaluate(() => (window as any).__plugins.setEnabled('escape-close', false, false));
      await cmd(p, 'openbank'); before = await sent(p); await press(p);
      check(n('disabled: Escape does nothing'), (await state(p)).modals.length > 0 && await sent(p) === before);
    }
    // rebind through the plugin panel: Escape is capturable, and takes the key from the inventory
    if (kind === 'fixed') {
      await p.evaluate(() => (window as any).__plugins.setEnabled('escape-close', true, false));
      await p.keyboard.press('Alt+KeyP'); await p.waitForTimeout(300); await p.click('[data-plugin="escape-close"] .pp-name'); await p.waitForTimeout(300);
      await p.click('button.pp-key[data-key="stats"]'); await p.keyboard.press('Escape'); await p.waitForTimeout(500);
      const cfg = await p.evaluate(() => (window as any).__plugins.getConfig('escape-close'));
      check('panel captures Escape; the key moves to one tab', cfg.stats === 'Escape' && cfg.inventory === 'None', JSON.stringify([cfg.stats, cfg.inventory]));
    }
    await p.screenshot({ path: `local/escape-${kind}-end.png` });
    await p.close();
  }
  check('no client errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  return b;
}, 600000);
