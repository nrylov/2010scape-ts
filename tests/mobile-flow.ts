/** WebKit mobile-gameframe flow (docs/MOBILE-PLAN.md): emulated Android phone (Pixel 7, 412x915 @2.625) and iPhone 17 Pro Max
 *  (440x956 @3), portrait and landscape (isMobile, hasTouch, simulated safe areas). Touch login, then: full-screen game with the original
 *  623 interfaces placed by the mobile frame, side panel hidden until a stone is tapped (inventory, stats, prayer, magic, equipment) and
 *  closed by tapping the open stone again, chat toggle, inventory Use (knife on logs -> make-X), walk, camera drag, pinch zoom, long-press
 *  menu with a row selected by tapping, NPC dialogue, shop, bank. Screenshots: local/mobile-scorpia/<device>-<step>.png.
 *  usage: bun tests/mobile-flow.ts [baseUrl]   DEVICES=android-portrait,... picks devices (default: all four). HEADED=1 visible. */
import { webkit, type Page, type BrowserContext } from 'playwright-core';
import { WEBKIT, BASE, check, errors, main } from './helpers/login.ts';
import { mkdirSync } from 'node:fs';

type Pt = { x: number; y: number };
const OUT = 'local/mobile-scorpia'; mkdirSync(OUT, { recursive: true });
const wait = (p: Page, ms: number) => p.waitForTimeout(ms);
const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const DEVICES: Record<string, { w: number; h: number; dpr: number; ua: string; safe: string }> = {
  'android-portrait': { w: 412, h: 915, dpr: 2.625, ua: ANDROID_UA, safe: '24,0,16,0' },
  'android-landscape': { w: 915, h: 412, dpr: 2.625, ua: ANDROID_UA, safe: '0,24,16,0' },
  'iphone-portrait': { w: 440, h: 956, dpr: 3, ua: IOS_UA, safe: '62,0,34,0' },
  'iphone-landscape': { w: 956, h: 440, dpr: 3, ua: IOS_UA, safe: '0,62,21,62' },
  // small phones: only the stone rail checks (geometry per interface size, every stone opens its tab)
  'small-portrait': { w: 375, h: 667, dpr: 2, ua: IOS_UA, safe: '20,0,0,0' },
  'small-landscape': { w: 667, h: 375, dpr: 2, ua: IOS_UA, safe: '0,0,0,0' },
};

/** Synthetic touch pointers (WebKit has no multi-touch API in Playwright): pointerdown/move/up with pointerType 'touch'. */
async function touch(p: Page, steps: { t: 'down' | 'move' | 'up'; id: number; x: number; y: number; wait?: number }[]) {
  for (const s of steps) {
    await p.evaluate(s => { const el = document.elementFromPoint(s.x, s.y) ?? document.body;
      el.dispatchEvent(new PointerEvent('pointer' + s.t, { pointerId: s.id, pointerType: 'touch', isPrimary: s.id === 1, clientX: s.x, clientY: s.y, bubbles: true, cancelable: true, composed: true, buttons: s.t === 'up' ? 0 : 1 })); }, s);
    if (s.wait) await wait(p, s.wait);
  }
}
/** A tap in one page task (down, 50 ms, up): two round trips on a loaded machine can exceed the 450 ms hold and open a menu instead. */
const tap = (p: Page, a: Pt) => p.evaluate(async a => {
  const fire = (t: string) => (document.elementFromPoint(a.x, a.y) ?? document.body).dispatchEvent(new PointerEvent('pointer' + t, { pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: a.x, clientY: a.y, bubbles: true, cancelable: true, composed: true, buttons: t === 'up' ? 0 : 1 }));
  fire('down'); await new Promise(r => setTimeout(r, 50)); fire('up'); }, a);
const drag = (p: Page, a: Pt, b: Pt, n = 8) => touch(p, [{ t: 'down', id: 1, ...a, wait: 30 }, ...Array.from({ length: n }, (_, i) => ({ t: 'move' as const, id: 1, x: a.x + (b.x - a.x) * (i + 1) / n, y: a.y + (b.y - a.y) * (i + 1) / n, wait: 16 })), { t: 'up', id: 1, ...b }]);
const longPress = (p: Page, a: Pt) => touch(p, [{ t: 'down', id: 1, ...a, wait: 650 }, { t: 'up', id: 1, ...a }]);

async function open(ctx: BrowserContext, safe: string) {
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && !/favicon|manifest/.test(m.text()) && errors.push(m.text()));
  await p.goto(BASE + `?debug&directlogin=1&mobilesafe=${safe}`);
  await p.evaluate(() => { localStorage.removeItem('rs623-mobile-ui'); localStorage.removeItem('rs623-mobile'); });
  await p.reload();
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
  await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
  await wait(p, 800);
  return p;
}
const hot = async (p: Page, k: string) => { const r = await p.locator(`[data-hot="${k}"]`).boundingBox(); if (!r) throw new Error('no button ' + k); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await wait(p, 300); };

/** Touch login: tap the username field, type with the keyboard bridge, Tab, password, tap Log In. */
async function touchLogin(p: Page, name: string, tag: string) {
  const f = await p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / ui.canvas.width }; });
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  await p.touchscreen.tap(cx, cy + 56 * f.k); await wait(p, 300);
  await hot(p, 'keyboard');
  check(`${tag}: Keyboard button focuses the keyboard bridge`, await p.evaluate(() => (window as any).__mobile.keyboard.open));
  await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.evaluate(() => (window as any).__mobile.keyboard.hide());
  await p.touchscreen.tap(cx, cy + 149 * f.k);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 75000 });
  await p.waitForFunction(() => !!(window as any).__mobile.frame?.current, null, { timeout: 15000 }).catch(() => {});
  // a loaded machine can take a while for the world: wait for the side-stone icons (746:20..35) and the tab interfaces
  await p.waitForFunction(() => { const ui = (window as any).__view.ui; return ui.runtime.state.attachments.size >= 20 && (ui.painter.hits as any[]).filter(h => h.widget.id >>> 16 === 746 && (h.widget.id & 0xffff) >= 20 && (h.widget.id & 0xffff) < 36 && h.widget.sprite > 0).length >= 16; }, null, { timeout: 120000 }).catch(() => {});
  await p.waitForFunction(() => ![...document.querySelectorAll<HTMLElement>('.world-loading')].some(d => d.style.display !== 'none'), null, { timeout: 180000 }).catch(() => {}); // the world is built: taps are not lost in a stalled frame
  await wait(p, 3000);
}
/** Client point (CSS px) of the centre of the first painted widget matching `pred` (a JS expression over h = PaintHit). */
const point = (p: Page, pred: string) => p.evaluate(pred => { const ui = (window as any).__view.ui, f = new Function('h', 'return ' + pred) as (h: any) => boolean;
  const h = (ui.painter.hits as any[]).find(f); if (!h) return null; const r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width;
  return { x: r.left + (h.clip[0] + h.clip[2]) / 2 * k, y: r.top + (h.clip[1] + h.clip[3]) / 2 * k }; }, pred);
const stone = (p: Page, name: string) => point(p, `h.widget.id >>> 16 === 746 && h.widget.childIndex < 0 && h.widget.options[0] === ${JSON.stringify(name)}`);
const groups = (p: Page) => p.evaluate(() => [...new Set(((window as any).__view.ui.painter.hits as any[]).map(h => h.widget.id >>> 16))] as number[]);
const frameInfo = (p: Page) => p.evaluate(() => { const m = (window as any).__mobile, v = (window as any).__view, c = v.ui.canvas.getBoundingClientRect(); return { B: m.frame?.current, cfg: m.frame?.cfg, ui: { x: c.left, y: c.top, w: c.width, h: c.height }, logical: [v.ui.logicalWidth, v.ui.logicalHeight], win: [innerWidth, innerHeight] }; });
const cam = (p: Page) => p.evaluate(() => ({ ...(window as any).__plugins.camera }));
const pos = (p: Page) => p.evaluate(() => { const w = (window as any).__view.session.world; return { x: w.x, y: w.y }; });
async function cmd(p: Page, text: string) { await p.keyboard.press('Backquote'); await wait(p, 300); await p.keyboard.type(text); await p.keyboard.press('Enter'); await wait(p, 200); await p.keyboard.press('Backquote'); await wait(p, 900); }
/** Opens the long-press menu at `a` and taps the row whose option starts with `option` (and target contains `target`). */
async function pickMenu(p: Page, a: Pt, option: string, target = ''): Promise<boolean> {
  await longPress(p, a); await wait(p, 300);
  const row = await p.evaluate(([o, t]) => { const ui = (window as any).__view.ui, m = ui.menu; if (!m.open) return null;
    const i = m.entries.findIndex((e: any) => String(e.option).startsWith(o) && String(e.target ?? '').includes(t)); if (i < 0) return null;
    const r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width; return { x: r.left + (m.x + m.w / 2) * k, y: r.top + (m.baseline(i) - 4) * k }; }, [option, target]);
  if (!row) { console.log('menu:', JSON.stringify(await p.evaluate(() => (window as any).__view.ui.menu.entries.map((e: any) => `${e.option} ${e.target ?? ''}`)))); await tap(p, { x: 5, y: 5 }); return false; }
  await tap(p, row); await wait(p, 300); return true;
}
/** Hover scan of the 3D view for a top entry starting with `prefix` (mouse moves; the frame keeps the centre of the screen free). */
async function scan(p: Page, prefix: string, contains: string): Promise<Pt | null> {
  const { win } = await frameInfo(p);
  for (let y = Math.round(win[1] * 0.1); y < win[1] * 0.9; y += 16) for (let x = Math.round(win[0] * 0.08); x < win[0] * 0.92; x += 14) {
    await p.mouse.move(x, y); await wait(p, 15);
    const h: string = await p.evaluate(() => (window as any).__view.ui.hoverText ?? '');
    if (h.startsWith(prefix) && h.includes(contains)) { await p.mouse.move(1, 1); return { x, y }; }
  }
  return null;
}
const inside = (r: { x: number; y: number; w: number; h: number }, W: number, H: number, ins: { top: number; right: number; bottom: number; left: number }) => r.x >= ins.left && r.y >= ins.top && r.x + r.w <= W - ins.right && r.y + r.h <= H - ins.bottom;

/** Painted stones against the painted minimap/orbs, side panel, chat, shell buttons and safe area; returns the overlaps and the smallest stone (CSS px). */
const stoneRects = (p: Page) => p.evaluate(() => {
  const ui = (window as any).__view.ui, m = (window as any).__mobile, B = m.frame.current, ins = m.frame.cfg.insets, k = ui.canvas.getBoundingClientRect().width / ui.canvas.width;
  type R = [number, number, number, number];
  const hits = ui.painter.hits as any[];
  const stones: R[] = hits.filter(h => h.widget.id >>> 16 === 746 && h.widget.childIndex < 0 && h.widget.parent === ((746 << 16) | 18)).map(h => h.clip);
  const rect = (r: { x: number; y: number; w: number; h: number }): R => [r.x, r.y, r.x + r.w, r.y + r.h];
  const others: [string, R][] = [];
  const mm = ui.runtime.state.all().find((w: any) => w.id === ((746 << 16) | 9) && w.childIndex < 0).layout; others.push(['minimap', [mm.x, mm.y, mm.x + mm.width, mm.y + mm.height]]);
  for (const h of hits) { const g = h.widget.id >>> 16; if (g >= 747 && g <= 750) others.push([`orb ${g}`, h.clip]); else if (g === 751 || g === 752) others.push([`chat ${g}`, h.clip]); }
  if (B.panelShown) others.push(['panel', rect(B.panel)]);
  const cr = ui.canvas.getBoundingClientRect();
  for (const el of document.querySelectorAll<HTMLElement>('.rsm-btn')) if (el.offsetParent !== null || el.style.display !== 'none') { const r = el.getBoundingClientRect(); if (r.width) others.push([el.dataset.hot!, [(r.left - cr.left) / k, (r.top - cr.top) / k, (r.right - cr.left) / k, (r.bottom - cr.top) / k]]); }
  const meet = (a: R, b: R) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
  const bad = new Set<string>();
  for (const s of stones) {
    for (const [n, o] of others) if (meet(s, o)) bad.add(n);
    if (s[0] < ins.left || s[1] < ins.top || s[2] > ui.logicalWidth - ins.right || s[3] > ui.logicalHeight - ins.bottom) bad.add('safe area');
  }
  if (B.panelShown && meet(rect(B.panel), [mm.x, mm.y, mm.x + mm.width, mm.y + mm.height])) bad.add('panel over minimap');
  return { n: stones.length, bad: [...bad], w: Math.min(...stones.map(s => (s[2] - s[0]) * k)), h: Math.min(...stones.map(s => (s[3] - s[1]) * k)), cols: B.rail.cols };
});
/** Every interface size (More > Interface size cycles Normal, Small, Large): no stone overlaps anything, panel open; prints the stone size. */
async function stoneSizes(p: Page, dev: string, shot: (s: string) => Promise<unknown>) {
  await tap(p, (await stone(p, 'Inventory'))!); await wait(p, 600);
  if (!(await frameInfo(p)).B.panelShown) { await tap(p, (await stone(p, 'Inventory'))!); await wait(p, 600); }
  check(`${dev}: side panel open for the stone checks`, (await frameInfo(p)).B.panelShown);
  for (const size of ['Normal', 'Small', 'Large']) {
    const r = await stoneRects(p);
    check(`${dev}: ${size}: 16 stones, no overlap with minimap/orbs/panel/chat/buttons/safe area`, r.n === 16 && !r.bad.length, JSON.stringify(r));
    check(`${dev}: ${size}: stone touch target at least 34 CSS px`, r.w >= 34 && r.h >= 34, `${r.w.toFixed(1)}x${r.h.toFixed(1)} ${r.cols} columns`);
    await shot(`stones-${size.toLowerCase()}`);
    // More lives in the popout panel's toolbar; a second tap on the popout button closes it again
    await hot(p, 'plugins'); await hot(p, 'drawer-more'); await p.locator('.rsm-more button', { hasText: 'Interface size' }).tap(); await wait(p, 300); await hot(p, 'plugins'); await hot(p, 'plugins'); await wait(p, 700);
  }
}
/** Stones painted as selected: raw sprite 1836 and not blanked by the frame; must be none exactly while the panel is closed. */
const highlighted = (p: Page): Promise<string[]> => p.evaluate(() => { const ui = (window as any).__view.ui, pr = ui.runtime.state.presentation;
  return (ui.painter.hits as any[]).filter(h => h.widget.parent === ((746 << 16) | 18) && h.widget.sprite === 1836 && !pr?.blankSprite?.(h.widget)).map(h => h.widget.options[0]); });
const STONES = ['Inventory', 'Stats', 'Worn Equipment', 'Emotes', 'Prayer List', 'Music Player', 'Magic Spellbook', 'Clan Chat', 'Combat Styles', 'Friends List', 'Quest List', 'Ignore List', 'Achievements', 'Options', 'Objectives', 'Notes'];
/** Each stone opens its own tab (the open-tab highlight, sprite 1836, moves to the tapped stone). */
async function everyStone(p: Page, dev: string) {
  const names: string[] = await p.evaluate(() => ((window as any).__view.ui.painter.hits as any[]).filter(h => h.widget.parent === ((746 << 16) | 18)).map(h => h.widget.options[0]));
  const failed: string[] = [];
  for (const name of names) {
    const s = await stone(p, name); if (!s) { failed.push(name); continue; }
    await tap(p, s); await wait(p, 500);
    const open: string[] = await p.evaluate(() => ((window as any).__view.ui.painter.hits as any[]).filter(h => h.widget.parent === ((746 << 16) | 18) && h.widget.sprite === 1836).map(h => h.widget.options[0]));
    if (open.join() !== name) failed.push(`${name} -> ${open.join()}`);
  }
  check(`${dev}: each of the ${names.length} stones opens its own tab`, names.length === 16 && !failed.length, JSON.stringify(failed));
  if (failed.length) console.log('stone names:', JSON.stringify(names));
}

async function device(b: import('playwright-core').Browser, dev: string) {
  const d = DEVICES[dev], shot = (step: string) => p.screenshot({ path: `${OUT}/${dev}-${step}.png`, scale: 'css' });
  const ctx = await b.newContext({ viewport: { width: d.w, height: d.h }, deviceScaleFactor: d.dpr, userAgent: d.ua, isMobile: true, hasTouch: true });
  const p = await open(ctx, d.safe);
  check(`${dev}: mobile mode active on a touch device (auto)`, await p.evaluate(() => !!(window as any).__mobile));
  await shot('login');
  await touchLogin(p, 'mob' + Math.floor(Math.random() * 1e5), dev);
  await p.evaluate(() => { for (const e of document.querySelectorAll<HTMLElement>('#stage pre')) if (e.textContent?.startsWith('tile ')) e.style.visibility = 'hidden'; }); // ?debug tile readout
  let F = await frameInfo(p);
  check(`${dev}: game fills the window (no rails), mobile frame installed`, !!F.B && Math.abs(F.ui.w - F.win[0]) < 2 && Math.abs(F.ui.h - F.win[1]) < 2 && F.ui.x === 0 && F.ui.y === 0, JSON.stringify(F));
  const W = F.logical[0], H = F.logical[1], ins = F.cfg.insets;
  check(`${dev}: stones, chat and minimap inside the safe area; side panel hidden`, inside(F.B.stones, W, H, ins) && inside(F.B.bar, W, H, ins) && !F.B.panelShown && !(await groups(p)).includes(149), JSON.stringify(F.B));
  const px = await p.evaluate(() => (window as any).__view.ui.canvas.getBoundingClientRect().width / (window as any).__view.ui.canvas.width);
  check(`${dev}: interface drawn at a phone size (Scorpia 0.74-0.9 CSS px per interface px)`, px >= 0.7 && px <= 1.01, String(px));
  check(`${dev}: after login no stone is highlighted (panel closed)`, !(await highlighted(p)).length, JSON.stringify(await highlighted(p)));
  await shot('idle');
  const turned = { width: d.h, height: d.w };
  await p.setViewportSize(turned); await wait(p, 1500);
  check(`${dev}: after rotation still closed and nothing highlighted`, !(await frameInfo(p)).B.panelShown && !(await highlighted(p)).length);
  await p.setViewportSize({ width: d.w, height: d.h }); await wait(p, 1500);
  await cmd(p, 'tele 3222 3218'); await wait(p, 2500);
  check(`${dev}: after a teleport still closed and nothing highlighted`, !(await frameInfo(p)).B.panelShown && !(await highlighted(p)).length);
  if (dev.startsWith('small')) { await stoneSizes(p, dev, shot); await everyStone(p, dev); await ctx.close(); return; }

  // side panel: hidden until a stone is tapped; each main tab
  for (const [name, group, step] of [['Inventory', 149, 'inventory'], ['Stats', 320, 'stats'], ['Prayer List', 271, 'prayer'], ['Magic Spellbook', 192, 'magic'], ['Worn Equipment', 387, 'equipment']] as const) {
    const s = await stone(p, name); if (!s) { check(`${dev}: stone ${name} painted`, false); continue; }
    await tap(p, s); await wait(p, 700);
    F = await frameInfo(p);
    check(`${dev}: tap ${name} opens the side panel with ${group}`, F.B.panelShown && (await groups(p)).includes(group), JSON.stringify({ shown: F.B.panelShown, g: await groups(p) }));
    await shot(step);
  }
  await tap(p, (await stone(p, 'Worn Equipment'))!); await wait(p, 500);
  check(`${dev}: tapping the open tab's stone again closes the panel (original 623 script behaviour)`, !(await groups(p)).includes(387));
  check(`${dev}: closed panel leaves no stone highlighted`, !(await highlighted(p)).length, JSON.stringify(await highlighted(p)));
  await p.keyboard.press('Escape'); await wait(p, 700);
  check(`${dev}: Escape opens the inventory, panel and highlight together`, (await frameInfo(p)).B.panelShown && (await groups(p)).includes(149) && (await highlighted(p)).join() === 'Inventory');
  await tap(p, (await stone(p, 'Inventory'))!); await wait(p, 500);

  // chat toggle
  await hot(p, 'chat'); F = await frameInfo(p);
  check(`${dev}: chat button collapses the chat`, !F.B.chatShown && !(await groups(p)).includes(752));
  await shot('chat-collapsed');
  await hot(p, 'chat'); F = await frameInfo(p);
  check(`${dev}: chat button shows it again`, F.B.chatShown && (await groups(p)).includes(752));
  await shot('chat-open');

  // walk + camera + pinch
  const p0 = await pos(p), c = { x: d.w / 2, y: d.h * 0.42 };
  await tap(p, { x: d.w * 0.3, y: d.h * 0.62 }); await wait(p, 3000);
  const p1 = await pos(p); check(`${dev}: tap on the ground walks`, p1.x !== p0.x || p1.y !== p0.y, JSON.stringify([p0, p1]));
  const cam0 = await cam(p); await drag(p, { x: c.x - 60, y: c.y }, { x: c.x + 60, y: c.y + 30 }); await wait(p, 400);
  const cam1 = await cam(p); check(`${dev}: one-finger drag on the 3D view turns the camera`, cam1.yaw !== cam0.yaw || cam1.pitch !== cam0.pitch, JSON.stringify([cam0, cam1]));
  const z0 = (await cam(p)).zoom;
  await touch(p, [{ t: 'down', id: 1, x: c.x - 30, y: c.y }, { t: 'down', id: 2, x: c.x + 30, y: c.y, wait: 30 }, { t: 'move', id: 1, x: c.x - 90, y: c.y, wait: 20 }, { t: 'move', id: 2, x: c.x + 90, y: c.y, wait: 20 }, { t: 'up', id: 1, x: c.x - 90, y: c.y }, { t: 'up', id: 2, x: c.x + 90, y: c.y }]);
  await wait(p, 400); check(`${dev}: pinch zooms the camera`, (await cam(p)).zoom !== z0);

  // inventory Use: knife on logs -> make-X (chat-modal 905)
  for (const k of ['empty', 'item 946 1', 'item 1511 5']) await cmd(p, k);
  if (!(await groups(p)).includes(149)) { await tap(p, (await stone(p, 'Inventory'))!); await wait(p, 600); }
  const knife = await point(p, 'h.widget.id >>> 16 === 149 && h.widget.itemId === 946'), logs = await point(p, 'h.widget.id >>> 16 === 149 && h.widget.itemId === 1511');
  check(`${dev}: knife and logs painted in the inventory`, !!knife && !!logs);
  if (knife && logs) {
    const ok = await pickMenu(p, knife, 'Use'); check(`${dev}: long-press the knife, tap Use in the original menu`, ok);
    await tap(p, logs); await wait(p, 2500);
    check(`${dev}: tap the logs: make-X (905) opens`, (await groups(p)).includes(905), JSON.stringify(await groups(p)));
    await shot('makex');
    await p.keyboard.press('Escape'); await wait(p, 300);
    await tap(p, { x: c.x, y: c.y + 40 }); await wait(p, 1500); // walking away closes the chat modal
  }
  if ((await groups(p)).includes(149)) { await tap(p, (await stone(p, 'Inventory'))!); await wait(p, 400); }

  // long-press menu on the world
  await longPress(p, { x: c.x + 20, y: c.y + 20 }); await wait(p, 300);
  check(`${dev}: long press opens the original menu`, await p.evaluate(() => (window as any).__view.ui.menu.open));
  await shot('longpress-menu');
  await tap(p, { x: 8, y: d.h / 2 }); await wait(p, 300);
  check(`${dev}: a tap outside dismisses it`, !(await p.evaluate(() => (window as any).__view.ui.menu.open)));

  // shop + dialogue (Lumbridge general store)
  await cmd(p, 'item 995 500'); await cmd(p, 'tele 3214 3243');
  await p.evaluate(() => { const m = (window as any).__plugins, c = m.camera; c.yaw = 0; c.pitch = 128; c.zoom = 1; m.cameraDirty = true; }).catch(() => {}); await wait(p, 3500);
  let sk = await scan(p, 'Talk-to', 'Shop assistant');
  for (let i = 0; i < 3 && !sk; i++) { // it wanders (out of view, behind the counter): turn the camera a quarter and look again
    await p.evaluate(() => { const m = (window as any).__plugins; m.camera.yaw = (m.camera.yaw + 512) % 2048; m.cameraDirty = true; }); await wait(p, 1500);
    sk = await scan(p, 'Talk-to', 'Shop assistant');
  }
  check(`${dev}: found the shop assistant`, !!sk); if (!sk) await shot('shop-scan-failed');
  if (sk) {
    // Trade first (the player then stands at the counter), Talk-to afterwards
    let traded = await pickMenu(p, sk, 'Trade', 'Shop assistant');
    for (let i = 0; i < 2 && !traded; i++) { const s2 = await scan(p, 'Talk-to', 'Shop assistant'); if (s2) traded = await pickMenu(p, s2, 'Trade', 'Shop assistant'); }
    check(`${dev}: long-press the shop assistant, tap Trade`, traded);
    // the player walks round the counter first
    await p.waitForFunction(() => ((window as any).__view.ui.painter.hits as any[]).some(h => h.widget.id >>> 16 === 620), null, { timeout: 15000 }).catch(() => {}); await wait(p, 800);
    const g = await groups(p);
    check(`${dev}: shop (620) opens fitted inside the screen, with its inventory (621) in the side panel`, g.includes(620) && g.includes(621), JSON.stringify(g));
    const box = await p.evaluate(() => { const hs = ((window as any).__view.ui.painter.hits as any[]).filter(h => h.widget.id >>> 16 === 620); return { x0: Math.min(...hs.map(h => h.clip[0])), x1: Math.max(...hs.map(h => h.clip[2])), y0: Math.min(...hs.map(h => h.clip[1])), y1: Math.max(...hs.map(h => h.clip[3])) }; });
    check(`${dev}: shop not cut off`, Number.isFinite(box.x0) && box.x0 >= 0 && box.y0 >= 0 && box.x1 <= W && box.y1 <= H, JSON.stringify(box));
    await shot('shop');
    const close = await point(p, 'h.widget.id >>> 16 === 620 && h.widget.options.some(o => o === "Close")');
    if (close) { await tap(p, close); await wait(p, 1200); }
    check(`${dev}: shop Close works by touch`, !(await groups(p)).includes(620));
    let talked = false;
    for (let i = 0; i < 3 && !talked; i++) { const s2 = await scan(p, 'Talk-to', 'Shop assistant'); if (s2) talked = await pickMenu(p, s2, 'Talk-to', 'Shop assistant'); }
    check(`${dev}: long-press the shop assistant, tap Talk-to`, talked);
    await p.waitForFunction(() => (window as any).__view.ui.runtime.state.attachments.has((752 << 16) | 13), null, { timeout: 15000 }).catch(() => {}); await wait(p, 800);
    const dlg = await p.evaluate(() => { const st = (window as any).__view.ui.runtime.state; return st.attachments.get((752 << 16) | 13) ?? -1; });
    check(`${dev}: NPC dialogue opens in the chat`, dlg > 0, String(dlg));
    await shot('dialogue');
    await tap(p, { x: d.w * 0.3, y: d.h * 0.62 }); await wait(p, 1500); // walking away closes the dialogue
  }

  // bank
  await cmd(p, 'bank'); await wait(p, 1500);
  F = await frameInfo(p);
  check(`${dev}: bank (762) opens with the side panel inventory (763)`, (await groups(p)).includes(762) && (await groups(p)).includes(763));
  await shot('bank');
  const br = await stoneRects(p);
  check(`${dev}: bank open: stones overlap nothing (chat, panel, minimap)`, !br.bad.length, JSON.stringify(br));
  const bclose = await point(p, 'h.widget.id >>> 16 === 762 && h.widget.options.some(o => o === "Close")');
  if (bclose) { await tap(p, bclose); await wait(p, 1200); }
  check(`${dev}: bank Close works by touch`, !(await groups(p)).includes(762));
  await stoneSizes(p, dev, shot);
  await everyStone(p, dev);
  await ctx.close();
}

await main(async () => {
  const b = await webkit.launch({ executablePath: WEBKIT, headless: !process.env.HEADED });
  for (const dev of (process.env.DEVICES ?? Object.keys(DEVICES).join(',')).split(',')) await device(b, dev);
  return b;
}, 2700000);
