/** WebKit flow for the OSRS Mobile hotkeys (docs/MOBILE-PLAN.md 9a) on an emulated iPhone 17 Pro Max, landscape and portrait, plus the
 *  two side-panel regressions: Logout works straight after login (panel still hidden), and every open tab's stone closes the panel again.
 *  Screenshots: local/mobile-hotkeys/. usage: bun tests/mobile-hotkeys-flow.ts [baseUrl]   DEVICES=landscape,portrait */
import { webkit, type Page } from 'playwright-core';
import { WEBKIT, BASE, check, errors, main } from './helpers/login.ts';
import { mkdirSync } from 'node:fs';

const OUT = 'local/mobile-hotkeys'; mkdirSync(OUT, { recursive: true });
const DEVICES = { landscape: { w: 956, h: 440, safe: '0,62,21,62' }, portrait: { w: 440, h: 956, safe: '62,0,34,0' } } as const;
const wait = (p: Page, ms: number) => p.waitForTimeout(ms);
const ev = <T>(p: Page, js: string) => p.evaluate(js) as Promise<T>;
const tapAt = async (p: Page, x: number, y: number, ms = 800) => { await p.touchscreen.tap(x, y); await wait(p, ms); };
async function box(p: Page, k: string) { return p.locator(`[data-hot="${k}"]`).boundingBox(); }
async function hot(p: Page, k: string, ms = 900) { const r = await box(p, k); if (!r) throw new Error('no button ' + k); await tapAt(p, r.x + r.width / 2, r.y + r.height / 2, ms); }
/** A held finger on the element at (x, y). */
const hold = async (p: Page, x: number, y: number, ms = 700) => {
  await p.evaluate(async a => { const el = document.elementFromPoint(a.x, a.y)!; const fire = (t: string) => el.dispatchEvent(new PointerEvent('pointer' + t, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: a.x, clientY: a.y, bubbles: true, cancelable: true, composed: true, buttons: t === 'up' ? 0 : 1 }));
    fire('down'); await new Promise(r => setTimeout(r, a.ms)); fire('up'); }, { x, y, ms });
  await wait(p, 700);
};
/** Client centre of the first painted widget matching the JS expression over h (a PaintHit). */
const point = (p: Page, pred: string) => ev<{ x: number; y: number } | null>(p, `(() => { const ui = window.__view.ui, h = ui.painter.hits.find(h => ${pred}); if (!h) return null;
  const r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width; return { x: r.left + (h.clip[0] + h.clip[2]) / 2 * k, y: r.top + (h.clip[1] + h.clip[3]) / 2 * k }; })()`);
const stone = (p: Page, name: string) => point(p, `h.widget.id >>> 16 === 746 && h.widget.childIndex < 0 && h.widget.options[0] === ${JSON.stringify(name)}`);
const state = (p: Page) => ev<{ shown: boolean; open: string[]; groups: number[] }>(p, `(() => { const ui = window.__view.ui, pr = ui.runtime.state.presentation;
  return { shown: window.__mobile.panelShown, open: ui.painter.hits.filter(h => h.widget.parent === ((746 << 16) | 18) && h.widget.sprite === 1836 && !pr?.blankSprite?.(h.widget)).map(h => h.widget.options[0]), groups: [...new Set(ui.painter.hits.map(h => h.widget.id >>> 16))] }; })()`);
const STONES = ['Inventory', 'Stats', 'Worn Equipment', 'Emotes', 'Prayer List', 'Music Player', 'Magic Spellbook', 'Clan Chat', 'Combat Styles', 'Friends List', 'Quest List', 'Ignore List', 'Achievements', 'Options', 'Objectives', 'Notes'];
const varp = (p: Page, id: number) => ev<number>(p, `window.__plugins.services.world.varps.get(${id}) ?? 0`);
/** Every visible shell button must be inside the safe area and overlap neither another one, a stone, the chat, the minimap/orbs or the side panel. */
const overlaps = (p: Page) => ev<{ n: number; bad: string[]; min: number }>(p, `(() => { const ui = window.__view.ui, m = window.__mobile, B = m.frame.current, cr = ui.canvas.getBoundingClientRect(), k = cr.width / ui.canvas.width, ins = m.safeInsets;
  const css = c => [cr.left + c[0] * k, cr.top + c[1] * k, cr.left + c[2] * k, cr.top + c[3] * k];
  const btns = [...document.querySelectorAll('.rsm-btn')].filter(e => e.style.display !== 'none').map(e => { const r = e.getBoundingClientRect(); return [e.dataset.hot, [r.left, r.top, r.right, r.bottom]]; });
  const meet = (a, b) => a[0] < b[2] - 0.5 && b[0] < a[2] - 0.5 && a[1] < b[3] - 0.5 && b[1] < a[3] - 0.5, bad = [];
  const others = [];
  for (const h of ui.painter.hits) { const g = h.widget.id >>> 16; if ((g >= 747 && g <= 752) || (g === 746 && h.widget.parent === ((746 << 16) | 18))) others.push(['w' + g, css(h.clip)]); }
  const mm = ui.runtime.state.all().find(w => w.id === ((746 << 16) | 9) && w.childIndex < 0).layout; others.push(['minimap', css([mm.x, mm.y, mm.x + mm.width, mm.y + mm.height])]);
  if (B.panelShown) others.push(['panel', css([B.panel.x, B.panel.y, B.panel.x + B.panel.w, B.panel.y + B.panel.h])]);
  for (const [n, r] of btns) { for (const [o, s] of others) if (meet(r, s)) bad.push(n + '/' + o); for (const [n2, r2] of btns) if (n < n2 && meet(r, r2)) bad.push(n + '/' + n2);
    if (r[0] < 0 || r[1] < 0 || r[2] > innerWidth || r[3] > innerHeight) bad.push(n + ' off screen'); }
  return { n: btns.length, bad: [...new Set(bad)], min: Math.min(...btns.filter(b => b[0] !== 'stones').map(b => Math.min(b[1][2] - b[1][0], b[1][3] - b[1][1]))) }; })()`);

async function device(name: keyof typeof DEVICES) {
  const d = DEVICES[name], b = await webkit.launch({ executablePath: WEBKIT });
  const ctx = await b.newContext({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const p = await ctx.newPage(), c = (n: string, ok: boolean, info = '') => check(`${name}: ${n}`, ok, info), shot = (s: string) => p.screenshot({ path: `${OUT}/${name}-${s}.png`, scale: 'css' });
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && !/favicon|manifest/.test(m.text()) && errors.push(m.text()));
  await p.goto(`${BASE}?debug&directlogin=1&mobilesafe=${d.safe}`);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
  await wait(p, 1500);
  const login = async (user: string) => {
    const f = await ev<{ x: number; y: number; w: number; h: number; k: number }>(p, `(() => { const ui = window.__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / ui.canvas.width }; })()`);
    const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
    await tapAt(p, cx, cy + 56 * f.k, 300); await hot(p, 'keyboard', 300);
    await p.keyboard.type(user); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
    await ev(p, 'window.__mobile.keyboard.hide()'); await tapAt(p, cx, cy + 149 * f.k, 300);
    await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
    await p.waitForFunction(() => { const ui = (window as any).__view?.ui; return !!ui && ui.runtime.state.attachments.size >= 20 && (ui.painter.hits as any[]).filter(h => h.widget.parent === ((746 << 16) | 18)).length >= 16; }, null, { timeout: 120000 });
    await p.waitForFunction(() => ![...document.querySelectorAll<HTMLElement>('.world-loading')].some(e => e.style.display !== 'none'), null, { timeout: 180000 }).catch(() => {});
    await wait(p, 3000);
    await ev(p, `for (const e of document.querySelectorAll('#stage pre')) if (e.textContent?.startsWith('tile ')) e.style.visibility = 'hidden'`);
  };
  const user = 'hk' + Math.floor(Math.random() * 1e6);
  await login(user);

  // ---- logout straight after login, before any tab was opened ----
  c('side panel hidden right after login', !(await state(p)).shown);
  await shot('idle');
  await hot(p, 'logout', 1500);
  let s = await state(p);
  c('Logout button right after login shows the Exit panel', s.shown && s.groups.includes(182), JSON.stringify({ shown: s.shown, g: s.groups }));
  await shot('logout');
  let o = await overlaps(p);
  c('no overlap with the Exit panel open', !o.bad.length, JSON.stringify(o));
  await tapAt(p, (await stone(p, 'Inventory'))!.x, (await stone(p, 'Inventory'))!.y);

  // ---- every open tab closes from its own stone ----
  for (let i = 0; i < 2 && (await state(p)).shown; i++) { const q = await state(p), a = await stone(p, q.open[0] ?? 'Inventory'); await tapAt(p, a!.x, a!.y); }
  const failed: string[] = [];
  for (const n of STONES) {
    const a = await stone(p, n); if (!a) { failed.push(n + ' missing'); continue; }
    await tapAt(p, a.x, a.y, 600); const up = await state(p);
    await tapAt(p, a.x, a.y, 800); const down = await state(p);
    if (!up.shown || up.open.join() !== n || down.shown || down.open.length) failed.push(`${n}: ${JSON.stringify([up.shown, up.open, down.shown, down.open])}`);
    await tapAt(p, a.x, a.y, 600); if (!(await state(p)).shown) failed.push(n + ' did not reopen'); await tapAt(p, a.x, a.y, 800);
  }
  c('all 16 tabs open, close from the same stone and reopen', !failed.length, failed.join(' | '));
  s = await state(p);
  c('closed panel: nothing highlighted', !s.shown && !s.open.length, JSON.stringify(s.open));

  // ---- layout ----
  o = await overlaps(p);
  c('left column + toggle: no overlaps, on screen', !o.bad.length && o.n >= 11, JSON.stringify(o));
  c('touch targets: the original\'s sizes (the Hotkeys button is 28 CSS px high)', o.min >= 27.9, String(o.min));
  const hk = await ev<string[]>(p, `[0,1,2,3,4].map(i => document.querySelector('[data-hot="hk' + i + '"]').dataset.hotkey)`);
  c('default hotkeys', hk.join() === 'run,tapdrop,npc,ground-edit,tiles', hk.join());
  await shot('rail');

  // ---- run ----
  const before = await varp(p, 173);
  await hot(p, 'hk0', 1800);
  const after = await varp(p, 173);
  c('Run hotkey toggles the movement mode', (before === 1) !== (after === 1), `${before} -> ${after}`);
  if (after !== 1) await hot(p, 'hk0', 1800);
  c('Run hotkey is lit while running', (await varp(p, 173)) === 1 && await ev<boolean>(p, `document.querySelector('[data-hot="hk0"]').classList.contains('lit')`));
  await shot('run-lit');

  // ---- tap to drop ----
  await hot(p, 'hk1', 1200);
  s = await state(p);
  c('Tap to drop lights up and shows the inventory', s.shown && s.groups.includes(149) && await ev<boolean>(p, `document.querySelector('[data-hot="hk1"]').classList.contains('lit') && document.querySelector('.rsm-tint').style.display === 'block'`), JSON.stringify(s));
  await shot('tapdrop');
  o = await overlaps(p); c('no overlap with the inventory open', !o.bad.length, JSON.stringify(o));
  const item = `h.widget.id >>> 16 === 149 && h.widget.childIndex >= 0 && h.widget.itemId > 0`;
  const items = () => ev<number>(p, `window.__view.ui.painter.hits.filter(h => ${item}).length`);
  const n0 = await items(), at = await point(p, item);
  if (c('inventory has items to drop', !!at && n0 > 0, String(n0))) {
    await tapAt(p, at!.x, at!.y, 2500);
    c('a tap on an item drops it', await items() === n0 - 1, `${n0} -> ${await items()}`);
  }
  await hot(p, 'hk1');
  c('Tap to drop off: tint gone, shift-drop left disabled', await ev<boolean>(p, `document.querySelector('.rsm-tint').style.display === 'none' && !window.__plugins.isEnabled('shift-drop')`));
  await tapAt(p, (await stone(p, 'Inventory'))!.x, (await stone(p, 'Inventory'))!.y);

  // ---- edit ground items (the dropped item lies under the player) ----
  await hot(p, 'hk3', 1500);
  c('Edit ground items lights up and enables the plugin', await ev<boolean>(p, `document.querySelector('[data-hot="hk3"]').classList.contains('lit') && window.__plugins.isEnabled('ground-items')`));
  const btn = (list: string) => ev<{ x: number; y: number; name: string } | null>(p, `(() => { const g = window.__plugins.get('ground-items'), b = g.buttons.find(b => b.list === '${list}'), c = g.canvas; if (!b) return null;
    const r = c.getBoundingClientRect(), k = r.width / c.width; return { x: r.left + (b.x + b.size / 2) * k, y: r.top + (b.y + b.size / 2) * k, name: b.name }; })()`);
  const plus = await btn('highlighted');
  await shot('ground-edit');
  if (c('+ / - buttons drawn beside the dropped item', !!plus && !!await btn('hidden'))) {
    await tapAt(p, plus!.x, plus!.y, 1000);
    const cfg = await ev<{ highlighted: string; hidden: string }>(p, `window.__plugins.getConfig('ground-items')`);
    c('+ adds the item to the highlighted list', cfg.highlighted.toLowerCase().includes(plus!.name.toLowerCase()), JSON.stringify(cfg.highlighted));
    const minus = await btn('hidden'); await tapAt(p, minus!.x, minus!.y, 1000);
    const cfg2 = await ev<{ highlighted: string; hidden: string }>(p, `window.__plugins.getConfig('ground-items')`);
    c('- moves it to the hidden list', cfg2.hidden.toLowerCase().includes(plus!.name.toLowerCase()), JSON.stringify(cfg2.hidden));
    await shot('ground-edited');
  }

  // ---- tile markers (switches ground edit off) ----
  // the button's own tap must not act on the tile drawn under it, switching the mode on or off
  const marks = () => ev<number>(p, `[...window.__plugins.get('ground-markers').regions.values()].reduce((n, l) => n + l.length, 0)`);
  const me = () => ev<{ x: number; y: number }>(p, `(({ x, y }) => ({ x, y }))(window.__view.session.world)`);
  const still = async () => [await marks(), await me()] as const;
  const b0 = await still();
  await hot(p, 'hk4', 1200); const on = await still();
  await hot(p, 'hk4', 2000); const off = await still();
  c('switching Tile markers on and off marks no tile and does not walk', JSON.stringify([on, off]) === JSON.stringify([b0, b0]), JSON.stringify([b0, on, off]));
  await hot(p, 'hk4', 1200);
  c('Tile markers lights up, ground edit off (exclusive)', await ev<boolean>(p, `document.querySelector('[data-hot="hk4"]').classList.contains('lit') && !document.querySelector('[data-hot="hk3"]').classList.contains('lit') && window.__plugins.isEnabled('ground-markers')`));
  const m0 = JSON.stringify(await ev(p, `({ ...localStorage })`)), p0 = await me();
  const spot = { x: d.w * 0.5 + 70, y: d.h * (name === 'portrait' ? 0.38 : 0.45) };
  await tapAt(p, spot.x, spot.y, 2500);
  const m1 = JSON.stringify(await ev(p, `({ ...localStorage })`)), p1 = await me();
  const k1 = await marks();
  c('a tap on a tile marks it instead of walking', m0 !== m1 && k1 === 1 && p0.x === p1.x && p0.y === p1.y, JSON.stringify([p0, p1, k1]));
  await shot('tiles');
  await tapAt(p, spot.x, spot.y, 1200);
  c('a second tap unmarks it', await marks() === 0, String(await marks()));
  await hot(p, 'hk4');

  // ---- NPC highlight (the general store's keepers stay behind their counter) ----
  await p.keyboard.press('Backquote'); await wait(p, 300); await p.keyboard.type('tele 3211 3247'); await p.keyboard.press('Enter'); await wait(p, 300); await p.keyboard.press('Backquote'); await wait(p, 5000);
  await hot(p, 'hk2', 1200);
  c('NPC highlight lights up', await ev<boolean>(p, `document.querySelector('[data-hot="hk2"]').classList.contains('lit') && window.__plugins.get('npc-info').highlighting`));
  // candidates come from the scene picker; each is confirmed by hovering it (that also rules out points covered by the interface)
  const npcSpot = async () => {
    const list = await ev<{ x: number; y: number }[]>(p, `(() => { const v = window.__view, r = v.sceneCanvas.getBoundingClientRect(), out = [];
      for (let y = innerHeight * 0.22; y < innerHeight * ${name === 'portrait' ? 0.55 : 0.8}; y += 8) for (let x = innerWidth * 0.14; x < innerWidth * 0.72; x += 8) {
        v.pointer.x = x; v.pointer.y = y; if ((v.sceneEntries() ?? []).some(e => e.action % 2000 === 1006)) out.push({ x, y }); }
      return out; })()`);
    for (const a of list.filter((_, i) => i % 3 === 0).slice(0, 25)) {
      await p.mouse.move(a.x, a.y); await wait(p, 60);
      const h = await ev<string>(p, `window.__view.ui.hoverText ?? ''`); await p.mouse.move(1, 1);
      if (/^(Talk-to|Attack|Pickpocket|Trade)/.test(h)) return a;
    }
    console.log('npc candidates', list.length); return null;
  };
  let found = false;
  for (let i = 0; i < 4 && !found; i++) {
    const a = await npcSpot(); if (!a) { console.log('no npc'); await wait(p, 1500); continue; }
    await hold(p, a.x, a.y);
    const row = await ev<{ x: number; y: number; t: string } | null>(p, `(() => { const ui = window.__view.ui, m = ui.menu; if (!m.open) return null; const i = m.entries.findIndex(e => e.option === 'Tag-All'); if (i < 0) return null;
      const r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width; return { x: r.left + (m.x + m.w / 2) * k, y: r.top + (m.baseline(i) - 4) * k, t: m.entries[i].target }; })()`);
    if (!row) { console.log('npc', JSON.stringify([a, await ev(p, `[window.__view.ui.menu.open, window.__view.ui.menu.entries.map(e => e.option), window.__mobile.touch.log.slice(-5)]`)])); await shot('npc-debug'); await ev(p, 'window.__view.ui.menu.close()'); continue; }
    await shot('npc-menu'); await tapAt(p, row.x, row.y, 1200); found = true;
  }
  c('long press on an NPC offers Tag-All and tags it', found && await ev<boolean>(p, `window.__plugins.get('npc-info').taggedNames.size > 0`));
  await shot('npc-tagged');
  await hot(p, 'hk2');
  c('NPC highlight off', await ev<boolean>(p, `!window.__plugins.get('npc-info').highlighting && !window.__plugins.isEnabled('npc-info')`));

  // ---- chat, keyboard, Hotkeys collapse, layouts, popout, More ----
  await hot(p, 'chat'); c('chat button collapses the chat', !(await state(p)).groups.includes(752));
  o = await overlaps(p); c('no overlap with the chat collapsed', !o.bad.length, JSON.stringify(o));
  await hot(p, 'chat'); c('chat button shows it again', (await state(p)).groups.includes(752));
  await hot(p, 'keyboard'); c('keyboard button opens the keyboard', await ev<boolean>(p, 'window.__mobile.keyboard.open'));
  await ev(p, 'window.__mobile.keyboard.hide()'); await wait(p, 500);
  await hot(p, 'hotkeys');
  c('Hotkeys button collapses the rail', !await box(p, 'hk0') && !!await box(p, 'hotkeys'));
  await shot('rail-collapsed');
  await hot(p, 'hotkeys'); c('...and expands it', !!await box(p, 'hk0'));
  const h = (await box(p, 'hotkeys'))!;
  await hold(p, h.x + h.width / 2, h.y + h.height / 2);
  c('holding Hotkeys switches to layout 2', await ev<boolean>(p, `document.querySelector('[data-hot="hk1"]').dataset.hotkey === 'special' && !!document.querySelector('[data-hot="hk0"]')`));
  await shot('layout2');
  await hot(p, 'hk2', 1200);
  s = await state(p); c('a side-panel hotkey opens its tab', s.shown && s.open.join() === 'Prayer List', JSON.stringify(s.open));
  await hot(p, 'hk2', 1200);
  c('...and closes it again', !(await state(p)).shown);
  await hold(p, h.x + h.width / 2, h.y + h.height / 2); await hold(p, h.x + h.width / 2, h.y + h.height / 2);
  c('two more holds return to layout 1', await ev<boolean>(p, `document.querySelector('[data-hot="hk1"]').dataset.hotkey === 'tapdrop'`));
  await hot(p, 'plugins', 900);
  c('popout button opens the plugin drawer', await ev<boolean>(p, `!!document.querySelector('.rsb .rsb-host') && window.__mobile && document.querySelector('.rsb-host').offsetParent !== null`));
  await shot('popout');
  await p.locator('[data-hot="drawer-more"]').tap(); await wait(p, 700);
  c('More is reachable from the popout, with five slot pickers', await p.locator('.rsm-more.open select').count() === 5);
  await p.locator('.rsm-more select').first().selectOption('tab:Stats'); await wait(p, 500);
  c('a slot can be reassigned', await ev<boolean>(p, `document.querySelector('[data-hot="hk0"]').dataset.hotkey === 'tab:Stats'`));
  await shot('more');
  await p.locator('.rsm-more select').first().selectOption('run'); await wait(p, 300);
  await tapAt(p, d.w * 0.6, d.h * 0.3, 800);

  // ---- collapse the second stone column ----
  const count = async () => (await state(p), ev<number>(p, `window.__view.ui.painter.hits.filter(h => h.widget.parent === ((746 << 16) | 18)).length`));
  await hot(p, 'stones', 1200);
  c('collapse button hides the second stone column', await count() === 8, String(await count()));
  o = await overlaps(p); c('no overlap with the stones collapsed', !o.bad.length, JSON.stringify(o));
  await shot('stones-collapsed');
  const inv = await stone(p, 'Inventory'), shown = inv ? 'Inventory' : STONES[0];
  const first = await ev<string>(p, `window.__view.ui.painter.hits.find(h => h.widget.parent === ((746 << 16) | 18)).widget.options[0]`);
  const a = (await stone(p, first))!; await tapAt(p, a.x, a.y, 900);
  c('a remaining stone still opens its tab', (await state(p)).shown, first + ' ' + shown);
  await shot('stones-collapsed-open');
  o = await overlaps(p); c('no overlap with a panel open and stones collapsed', !o.bad.length, JSON.stringify(o));
  await tapAt(p, a.x, a.y, 900);
  await hot(p, 'stones', 1200); c('expanding brings all 16 back', await count() === 16, String(await count()));

  // ---- modal: the bank covers or clears the left edge, never overlaps it ----
  await p.keyboard.press('Backquote'); await wait(p, 300); await p.keyboard.type('bank'); await p.keyboard.press('Enter'); await wait(p, 300); await p.keyboard.press('Backquote'); await wait(p, 2500);
  const bank = (await state(p)).groups.includes(762);
  await shot('bank');
  if (bank) { o = await overlaps(p); c('no overlap with the bank open', !o.bad.length, JSON.stringify(o));
    const covered = await ev<string[]>(p, `(() => { const ui = window.__view.ui, cr = ui.canvas.getBoundingClientRect(), k = cr.width / ui.canvas.width;
      const hits = ui.painter.hits.filter(h => h.widget.id >>> 16 === 762 && h.w > 0);
      return [...document.querySelectorAll('.rsm-btn')].filter(e => e.style.display !== 'none').filter(e => { const r = e.getBoundingClientRect(); return hits.some(h => r.left < cr.left + h.clip[2] * k && r.right > cr.left + h.clip[0] * k && r.top < cr.top + h.clip[3] * k && r.bottom > cr.top + h.clip[1] * k); }).map(e => e.dataset.hot); })()`);
    c('no button over the bank', !covered.length, covered.join());
    const x = (await point(p, `h.widget.id >>> 16 === 762 && h.widget.options.some(o => o === 'Close')`))!; await tapAt(p, x.x, x.y, 1500);
    c('bank closed', !(await state(p)).groups.includes(762));
  } else console.log(`SKIP ${name}: the bank console command did not open the bank`);

  // ---- modes reset on leaving the world; the collapse state persists ----
  await hot(p, 'hk4'); await hot(p, 'hotkeys'); await hot(p, 'logout', 1500);
  const out = await point(p, `h.widget.id >>> 16 === 182 && h.widget.options.some(o => /exit to login|log ?out/i.test(o ?? ''))`);
  if (out) { await tapAt(p, out.x, out.y, 4000); }
  const left = await p.evaluate(() => (window as any).__login?.session?.state !== 10);
  if (c('logged out through the Exit panel', left)) {
    c('left the world: modes off, hotkeys hidden', await ev<boolean>(p, `!window.__plugins.get('ground-markers').tapMode`) && !await box(p, 'hk0'));
    await wait(p, 2000); await p.reload();
    await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 }); await wait(p, 1500);
    await login(user);
    c('Hotkeys collapse persists', !await box(p, 'hk0') && !!await box(p, 'hotkeys'));
    await hot(p, 'hotkeys');
  }
  await b.close();
}

main(async () => { for (const n of (process.env.DEVICES?.split(',') ?? Object.keys(DEVICES)) as (keyof typeof DEVICES)[]) await device(n); }, 900000);
