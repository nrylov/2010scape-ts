/** WebKit mobile-mode flow (docs/MOBILE-PLAN.md): iPhone landscape/portrait and iPad emulation (Playwright devices: isMobile, hasTouch),
 *  touch login with the keyboard bridge, side-stone rail, panel magnifier, long-press menu, camera drag, pinch zoom, chat, plugin drawer.
 *  usage: bun tests/mobile-flow.ts [baseUrl] (HEADED=1 for a visible window). Screenshots: local/mobile-*.png. Exit code 1 on any failed check. */
import { webkit, devices, type Page, type BrowserContext } from 'playwright-core';
import { WEBKIT, BASE, check, errors, main } from './helpers/login.ts';

type Pt = { x: number; y: number };
/** HEADED=1 runs a visible WebKit window (same checks, screenshots local/mobile-headed-*.png). */
const PFX = process.env.HEADED ? 'mobile-headed-' : 'mobile-';
const wait = (p: Page, ms: number) => p.waitForTimeout(ms);

/** Synthetic touch pointers (WebKit has no multi-touch API in Playwright): pointerdown/move/up with pointerType 'touch'. */
async function touch(p: Page, steps: { t: 'down' | 'move' | 'up'; id: number; x: number; y: number; wait?: number }[]) {
  for (const s of steps) {
    await p.evaluate(s => { const el = document.elementFromPoint(s.x, s.y) ?? document.body;
      el.dispatchEvent(new PointerEvent('pointer' + s.t, { pointerId: s.id, pointerType: 'touch', isPrimary: s.id === 1, clientX: s.x, clientY: s.y, bubbles: true, cancelable: true, composed: true, buttons: s.t === 'up' ? 0 : 1 })); }, s);
    if (s.wait) await wait(p, s.wait);
  }
}
const drag = (p: Page, a: Pt, b: Pt, n = 8, id = 1) => touch(p, [{ t: 'down', id, ...a, wait: 30 }, ...Array.from({ length: n }, (_, i) => ({ t: 'move' as const, id, x: a.x + (b.x - a.x) * (i + 1) / n, y: a.y + (b.y - a.y) * (i + 1) / n, wait: 16 })), { t: 'up', id, ...b }]);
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
const frame = (p: Page) => p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / ui.canvas.width }; });
const hot = async (p: Page, k: string) => { const r = await p.locator(`[data-hot="${k}"]`).boundingBox(); if (!r) throw new Error('no hotkey ' + k); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await wait(p, 250); };

/** Touch login: tap the username field, type with the keyboard bridge, Tab, password, tap Log In. */
async function touchLogin(p: Page, name: string, tag: string) {
  const f = await frame(p), cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  await p.touchscreen.tap(cx, cy + 56 * f.k); await wait(p, 300);
  const tapLogged = await p.evaluate(() => (window as any).__mobile.touch.log.includes('click'));
  check(`${tag}: a real touchscreen tap on the stage becomes a click`, tapLogged);
  await hot(p, 'keyboard');
  check(`${tag}: Keyboard hotkey focuses the keyboard bridge`, await p.evaluate(() => (window as any).__mobile.keyboard.open));
  await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  const kb = await p.evaluate(() => { const k = (window as any).__mobile.keyboard; return { log: k.log.join(','), value: k.input.value, open: k.open }; });
  check(`${tag}: typed keys reached the bridge and the field stays empty`, kb.log.replace(/,/g, '').includes(name) && kb.value === '', JSON.stringify(kb));
  await p.evaluate(() => (window as any).__mobile.keyboard.hide());
  await p.touchscreen.tap(cx, cy + 149 * f.k);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 75000 });
  await wait(p, 3000);
  await p.waitForFunction(() => document.querySelectorAll('[data-stone]:not([style*="visibility: hidden"])').length >= 8, null, { timeout: 15000 }).catch(() => {});
  await wait(p, 500);
}
const geo = (p: Page) => p.evaluate(() => {
  const m = (window as any).__mobile, v = (window as any).__view, st = document.getElementById('stage')!.getBoundingClientRect(), c = v.ui.canvas.getBoundingClientRect();
  return { L: m.layout, stage: { x: st.left, y: st.top, w: st.width, h: st.height }, ui: { x: c.left, y: c.top, w: c.width, h: c.height }, logical: [v.ui.logicalWidth, v.ui.logicalHeight], stones: [...document.querySelectorAll<HTMLElement>('[data-stone]')].filter(b => b.offsetParent && b.style.visibility !== 'hidden').length, mode: v.mode };
});
/** A rail stone canvas has real (non-transparent) original pixels. */
const stonePixels = (p: Page, name: string) => p.evaluate(n => { const c = document.querySelector<HTMLCanvasElement>(`[data-stone="${n}"] canvas`)!; const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let k = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 0) k++; return k / (d.length / 4); }, name);
const tapStone = async (p: Page, name: string) => { const r = await p.locator(`[data-stone="${name}"]`).boundingBox(); if (!r) throw new Error('no stone ' + name); await p.touchscreen.tap(r.x + r.width / 2, r.y + r.height / 2); await wait(p, 600); };
const magRect = (p: Page) => p.evaluate(() => { const c = document.querySelectorAll<HTMLCanvasElement>('.rsm-mag')[0]; if (!c || c.style.display === 'none') return null; const r = c.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
const cam = (p: Page) => p.evaluate(() => ({ ...(window as any).__plugins.camera }));

await main(async () => {
  const b = await webkit.launch({ executablePath: WEBKIT, headless: !process.env.HEADED, slowMo: process.env.HEADED ? 30 : 0 });

  // ================= iPhone landscape (simulated notch insets 0/47/21/47) =================
  {
    const ctx = await b.newContext({ ...devices['iPhone 14 Pro landscape'] });
    const p = await open(ctx, '0,47,21,47');
    check('landscape: mobile mode active on a touch device (auto)', await p.evaluate(() => !!(window as any).__mobile));
    const lf = await frame(p);
    const L0 = await p.evaluate(() => (window as any).__mobile.layout);
    check('landscape login: frame fills the stage between the safe areas and the hotkey rail', Math.abs(lf.x - L0.stage.x) < 1.5 && Math.abs(lf.w - L0.stage.w) < 1.5 && Math.abs(lf.h - L0.stage.h) < 1.5 && L0.stage.x >= 47 + 52, JSON.stringify({ lf, s: L0.stage }));
    await p.screenshot({ path: `local/${PFX}iphone-landscape-login.png` });
    await touchLogin(p, 'mob' + Math.floor(Math.random() * 1e5), 'landscape');
    const g = await geo(p);
    check('landscape world: resizable top level, frame fills the stage, logical >= 765x503', g.mode === 2 && Math.abs(g.ui.w - g.stage.w) < 1.5 && Math.abs(g.ui.h - g.stage.h) < 1.5 && g.logical[0] >= 765 && g.logical[1] >= 503, JSON.stringify(g));
    check('landscape world: 16 original stones in the right rail, inside the right inset', g.stones === 16 && g.L.stones.x + g.L.stones.w <= 734 - 47 && g.L.stoneCols === 2, JSON.stringify(g.L.stones));
    const px = await stonePixels(p, 'Inventory');
    check('stone buttons show the original stone pixels', px > 0.5, `opaque ${px.toFixed(2)}`);
    await p.screenshot({ path: `local/${PFX}iphone-landscape-world.png` });

    // panel: the Inventory stone opens (or keeps) the inventory; the magnifier shows it enlarged
    const invOpen = () => p.evaluate(() => [...(window as any).__view.ui.runtime.state.attachments.entries()].some(([k, g]: any) => g === 149 && (window as any).__view.ui.painter.hits.some((h: any) => h.widget.id === k)));
    if (!(await invOpen())) await tapStone(p, 'Inventory');
    let mr = await magRect(p);
    check('Inventory stone: inventory panel open and enlarged by the magnifier', (await invOpen()) && !!mr && mr.h > g.ui.h * 0.6, JSON.stringify(mr));
    await p.screenshot({ path: `local/${PFX}iphone-landscape-panel.png` });
    await tapStone(p, 'Worn Equipment');
    const worn = await p.evaluate(() => [...(window as any).__view.ui.runtime.state.attachments.entries()].some(([k, g]: any) => g === 387 && (window as any).__view.ui.painter.hits.some((h: any) => h.widget.id === k)));
    check('Worn Equipment stone switches the original panel', worn);
    await tapStone(p, 'Inventory');

    // long press on the first inventory slot inside the magnifier: the original item menu
    mr = await magRect(p);
    if (mr) {
      await p.evaluate(() => (window as any).__session.command('item 1351 1')).catch(() => {}); await wait(p, 1200);
      const slot = { x: mr.x + mr.w * 0.14, y: mr.y + mr.h * 0.1 };
      await longPress(p, slot); await wait(p, 300);
      const menu = await p.evaluate(() => { const m = (window as any).__view.ui.menu; return m.open ? m.entries.map((e: any) => e.option).join('|') : ''; });
      check('long press in the magnified inventory opens the original menu', !!menu, menu);
      await p.screenshot({ path: `local/${PFX}iphone-landscape-menu.png` });
      // tap far outside the menu: dismissed, no world click
      const before = await p.evaluate(() => (window as any).__view.flag ?? null);
      const s0 = await geo(p);
      await p.touchscreen.tap(s0.stage.x + 30, s0.stage.y + 30); await wait(p, 300);
      const after = await p.evaluate(() => ({ open: (window as any).__view.ui.menu.open, flag: (window as any).__view.flag ?? null, log: (window as any).__mobile.touch.log.slice(-6).join(',') }));
      check('tap outside an open menu only closes it', !after.open && JSON.stringify(before) === JSON.stringify(after.flag), JSON.stringify({ before, after }));
    }

    // close the panel so the 3D view is free, then camera drag on the scene
    await tapStone(p, 'Inventory');
    const gs = await geo(p), mid = { x: gs.stage.x + gs.stage.w * 0.35, y: gs.stage.y + gs.stage.h * 0.4 };
    const c0 = await cam(p);
    await drag(p, mid, { x: mid.x + 120, y: mid.y + 40 }); await wait(p, 200);
    const c1 = await cam(p);
    check('one-finger drag on the 3D view turns the camera (yaw + pitch)', c1.yaw !== c0.yaw && c1.pitch !== c0.pitch, JSON.stringify({ c0, c1 }));
    // pinch spread: zoom in
    await touch(p, [{ t: 'down', id: 1, x: mid.x - 20, y: mid.y, wait: 20 }, { t: 'down', id: 2, x: mid.x + 20, y: mid.y, wait: 20 },
      ...Array.from({ length: 6 }, (_, i) => [{ t: 'move' as const, id: 1, x: mid.x - 20 - (i + 1) * 12, y: mid.y, wait: 10 }, { t: 'move' as const, id: 2, x: mid.x + 20 + (i + 1) * 12, y: mid.y, wait: 16 }]).flat(),
      { t: 'up', id: 1, x: mid.x - 92, y: mid.y }, { t: 'up', id: 2, x: mid.x + 92, y: mid.y }]);
    await wait(p, 200);
    const c2 = await cam(p);
    check('two-finger pinch spread zooms in (clamped)', c2.zoom > c1.zoom, JSON.stringify({ before: c1.zoom, after: c2.zoom }));

    // tap on the ground: the original left click (Walk here) moves the player
    const pos0 = await p.evaluate(() => { const w = (window as any).__session.world; return [w.x, w.y]; });
    await p.touchscreen.tap(mid.x, mid.y + 50); await wait(p, 2500);
    const pos1 = await p.evaluate(() => { const w = (window as any).__session.world; return [w.x, w.y]; });
    check('tap on the ground walks (original left click)', pos0.join() !== pos1.join(), `${pos0} -> ${pos1}`);

    // chat: enters typing mode, enlarged chat, keyboard; Enter sends public chat
    await hot(p, 'chat');
    check('Chat hotkey: keyboard open and chat magnified', await p.evaluate(() => (window as any).__mobile.keyboard.open && [...document.querySelectorAll<HTMLElement>('.rsm-mag')].some(c => c.style.display === 'block')));
    await p.keyboard.type('hello mobile'); await p.keyboard.press('Enter'); await wait(p, 1500);
    const chatLines = await p.evaluate(() => (window as any).__view.ui.commands.chat.lines.slice(0, 4).map((l: any) => l.text).join(' | '));
    check('chat typed on the keyboard bridge is sent', /hello mobile/i.test(chatLines), chatLines + ' kb=' + await p.evaluate(() => (window as any).__mobile.keyboard.log.slice(-15).join(',')));
    await p.screenshot({ path: `local/${PFX}iphone-landscape-chat.png` });
    await hot(p, 'chat');

    // plugin drawer
    await hot(p, 'plugins');
    const dr = await p.evaluate(() => { const r = document.querySelector('.rsb')!; const b = r.getBoundingClientRect(); return { open: r.classList.contains('rsb-drawer-open'), w: b.width, stageRight: document.getElementById('stage')!.style.right }; });
    check('Plugins hotkey opens the sidebar as an overlay drawer (no stage width taken)', dr.open && dr.w >= 48 && dr.stageRight === 'auto', JSON.stringify(dr));
    await p.screenshot({ path: `local/${PFX}iphone-landscape-plugins.png` });
    await p.touchscreen.tap(gs.stage.x + 40, gs.stage.y + gs.stage.h / 2); await wait(p, 300);
    check('touching the game closes the drawer', await p.evaluate(() => !document.querySelector('.rsb')!.classList.contains('rsb-drawer-open')));
    // collapse the second stone column
    await hot(p, 'collapse');
    const gc = await geo(p);
    check('collapse hides stone column 2 and widens the stage', gc.L.stoneCols === 1 && gc.stones === 8 && gc.stage.w > gs.stage.w, `${gs.stage.w} -> ${gc.stage.w}`);
    await hot(p, 'collapse');
    await ctx.close();
  }

  // ================= iPhone portrait (insets 47/0/34/0) =================
  {
    const ctx = await b.newContext({ ...devices['iPhone 14 Pro'] });
    const p = await open(ctx, '47,0,34,0');
    await p.screenshot({ path: `local/${PFX}iphone-portrait-login.png` });
    await touchLogin(p, 'mop' + Math.floor(Math.random() * 1e5), 'portrait');
    const g = await geo(p);
    check('portrait: stage on top under the inset, stones grid 2x8 at the bottom, dock between', g.L.orientation === 'portrait' && g.stage.y === 47 && g.L.stoneRows === 2 && g.stones === 16 && g.L.stones.y + g.L.stones.h <= 852 - 34 + 1, JSON.stringify(g.L));
    const inv = await p.evaluate(() => [...(window as any).__view.ui.runtime.state.attachments.values()].includes(149));
    if (inv) { const mr = await magRect(p); check('portrait: open panel enlarged (dock when there is room, else over the stage)', !!mr && (g.L.dock ? mr.y >= g.L.dock.y - 3 : mr.y >= g.stage.y) && mr.w > 200 * g.L.uiScale * 1.2, JSON.stringify({ mr, dock: g.L.dock })); }
    await p.screenshot({ path: `local/${PFX}iphone-portrait-world.png` });
    await hot(p, 'chat'); await p.evaluate(() => (window as any).__mobile.keyboard.hide()); await wait(p, 400);
    await p.screenshot({ path: `local/${PFX}iphone-portrait-chat.png` });
    await ctx.close();
  }

  // ================= iPad landscape =================
  {
    const ctx = await b.newContext({ ...devices['iPad Pro 11 landscape'] });
    const p = await open(ctx, '0,0,0,0');
    await touchLogin(p, 'mip' + Math.floor(Math.random() * 1e5), 'ipad');
    const g = await geo(p);
    check('iPad: frame at full scale (no magnifier by default), stones rail beside it', g.L.uiScale === 1 && !g.L.magnify && g.stones === 16, JSON.stringify(g.L));
    await p.screenshot({ path: `local/${PFX}ipad-landscape-world.png` });
    await ctx.close();
  }
  return b;
}, 720000);
