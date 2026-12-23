/** WebKit check of the "XP globes" plugin in a live world (fixed, resizable, mobile landscape and portrait): globes appear on XP gain,
 *  keep clear of the interfaces, show figures on hover / tap without walking, redraw only when changed and disappear.
 *  usage: [FRAMES=fixed,resizable,mobile,portrait] bun tests/plugins-xp-globes-flow.ts [baseUrl]. Shots: local/xp-globes-*.png */
import type { Page } from 'playwright-core';
import { BASE, check, errors, main, launch, watch, enterWorld } from './helpers/login.ts';

const cmd = async (p: Page, c: string) => { await p.evaluate(c => (window as any).__session.command(c), c); await p.waitForTimeout(1500); };
const gain = async (p: Page) => { for (const c of ['xp attack 150', 'xp mining 900', 'xp cooking 40']) await p.evaluate(c => (window as any).__session.command(c), c); await p.waitForTimeout(1500); };
/** The globe row's page rectangle and whether it covers anything painted by the interfaces or a mobile shell button. */
const row = (p: Page) => p.evaluate(() => {
  const el = document.querySelector<HTMLElement>('[data-overlay="xp-globes:row"]'); if (!el) return null;
  const r = el.getBoundingClientRect(), v = (window as any).__view, c = v.ui.canvas as HTMLCanvasElement, cr = c.getBoundingClientRect(), s = cr.width / c.width, vp = v.ui.viewportRect;
  const rects = (v.ui.painter.hits as any[]).filter(h => h.widget.contentType !== 1337 && h.widget.type !== 0 && !(h.widget.type === 4 && !h.widget.text) && h.w * h.h < vp.width * vp.height / 2)
    .map(h => { const x = Math.max(h.x, h.clip[0]), y = Math.max(h.y, h.clip[1]); // what is really painted: the clipped rectangle
      return { id: `${h.widget.id >>> 16}:${h.widget.id & 0xffff}`, x: cr.left + x * s, y: cr.top + y * s, w: (Math.min(h.x + h.w, h.clip[2]) - x) * s, h: (Math.min(h.y + h.h, h.clip[3]) - y) * s }; }).filter(q => q.w > 0 && q.h > 0);
  for (const b of document.querySelectorAll('[data-mobile-shell]')) { const q = b.getBoundingClientRect(); if (q.width && q.width < 200) rects.push({ id: 'shell', x: q.left, y: q.top, w: q.width, h: q.height }); }
  const covers = rects.filter(q => q.x < r.right - 0.5 && q.x + q.w > r.left + 0.5 && q.y < r.bottom - 0.5 && q.y + q.h > r.top + 0.5).map(q => q.id);
  return { x: r.left, y: r.top, w: r.width, h: r.height, covers };
});
const tip = (p: Page) => p.evaluate(() => { const t = document.querySelector<HTMLElement>('.pso-tip'); return t && t.style.display !== 'none' ? t.textContent ?? '' : ''; });
const tile = (p: Page) => p.evaluate(() => { const w = (window as any).__session.world; return `${w.x},${w.y}`; });

/** Phone login: tap the username field, type through the keyboard bridge, tap Log In (as tests/mobile-flow.ts). */
async function touchLogin(p: Page, name: string) {
  await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
  const f = await p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, k: r.width / ui.canvas.width }; });
  await p.touchscreen.tap(f.x, f.y + 56 * f.k); await p.waitForTimeout(300);
  const kb = (await p.locator('[data-hot="keyboard"]').boundingBox())!;
  await p.touchscreen.tap(kb.x + kb.width / 2, kb.y + kb.height / 2); await p.waitForTimeout(300);
  await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.evaluate(() => (window as any).__mobile.keyboard.hide());
  await p.touchscreen.tap(f.x, f.y + 149 * f.k);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 75000 });
  await p.waitForTimeout(3000);
}

await main(async () => {
  const b = await launch();
  for (const [kind, query, viewport] of [['fixed', '', { width: 1024, height: 768 }], ['resizable', '&mode=resizable', { width: 1280, height: 800 }], ['mobile', '&mobile=on', { width: 844, height: 390 }], ['portrait', '&mobile=on', { width: 390, height: 844 }]] as const) {
    if (process.env.FRAMES && !process.env.FRAMES.includes(kind)) continue;
    const mobile = query.includes('mobile');
    const ctx = await b.newContext({ viewport, hasTouch: mobile, isMobile: mobile, deviceScaleFactor: mobile ? 3 : 1 });
    const p = await ctx.newPage(); watch(p);
    await p.goto(BASE + '?debug' + query + (kind === 'fixed' ? '' : '&directlogin=1'));
    await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
    await p.waitForTimeout(800);
    const name = 'xpg' + Math.floor(Math.random() * 1e5);
    if (mobile) await touchLogin(p, name); else await enterWorld(p, name);
    await p.waitForTimeout(3000);
    const n = (s: string) => `${kind}: ${s}`;
    check(n('no globes after login'), await row(p) === null);
    await gain(p);
    let r = await row(p);
    check(n('globes shown'), !!r && r.w > r.h * 2, JSON.stringify(r));
    check(n('clear of interfaces'), !!r && r.covers.length === 0, r?.covers.join(' ') ?? '');
    // unchanged globes are not redrawn
    await p.evaluate(() => { const c = document.querySelector<HTMLCanvasElement>('[data-overlay="xp-globes:row"]')!, w = window as any; w.__draws = 0; const ctx = c.getContext('2d')!, arc = ctx.arc.bind(ctx); ctx.arc = (...a: Parameters<typeof arc>) => { w.__draws++; arc(...a); }; });
    await p.waitForTimeout(1000);
    check(n('no redraw while unchanged'), await p.evaluate(() => (window as any).__draws === 0));
    r = (await row(p))!;
    const at = { x: r.x + r.h / 2, y: r.y + r.h / 2 }, before = await tile(p);
    if (mobile) await p.touchscreen.tap(at.x, at.y); else await p.mouse.move(at.x, at.y);
    await p.waitForTimeout(600);
    const text = await tip(p);
    check(n(mobile ? 'tap shows the figures' : 'hover shows the figures'), /Attack level \d/.test(text) && text.includes('XP/hour') && text.includes('To next level'), text);
    await p.screenshot({ path: `local/xp-globes-${kind}.png` });
    if (mobile) { await p.waitForTimeout(1500); check(n('tap did not walk'), await tile(p) === before); await p.touchscreen.tap(at.x, at.y); await p.waitForTimeout(400); check(n('second tap closes'), await tip(p) === ''); }
    else await p.mouse.move(5, 5);
    // a main modal: the globes move out of its way or hide
    await cmd(p, 'openbank'); await gain(p);
    r = await row(p);
    check(n('bank open: nothing covered'), !r || r.covers.length === 0, JSON.stringify(r));
    await p.screenshot({ path: `local/xp-globes-${kind}-bank.png` });
    await p.keyboard.press('Escape'); await p.waitForTimeout(1500);
    await p.evaluate(() => (window as any).__plugins.setConfigValue('xp-globes', 'durationSec', 3));
    await gain(p); await p.waitForTimeout(4000);
    check(n('globes disappear after the duration'), await row(p) === null);
    await p.evaluate(() => (window as any).__plugins.setConfigValue('xp-globes', 'durationSec', 10));
    await ctx.close();
  }
  check('no client errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  return b;
}, 600000);
