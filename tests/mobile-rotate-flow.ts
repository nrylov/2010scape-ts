/** WebKit regression: taps still land where the finger is after rotating both ways, with late metric updates and a page left scrolled
 *  (what iOS does in an installed web app). WebKit emulation cannot reproduce iOS's own hit-testing, so this checks the client's side.
 *  usage: bun tests/mobile-rotate-flow.ts [baseUrl] */
import { webkit, type Page } from 'playwright-core';
import { WEBKIT, BASE, check, errors, main } from './helpers/login.ts';
import { mkdirSync } from 'node:fs';

const OUT = 'local/mobile-hotkeys'; mkdirSync(OUT, { recursive: true });
const L = { width: 956, height: 440 }, P = { width: 440, height: 956 };
const wait = (p: Page, ms: number) => p.waitForTimeout(ms);
const ev = <T>(p: Page, js: string) => p.evaluate(js) as Promise<T>;
const tapAt = async (p: Page, x: number, y: number, ms = 800) => { await p.touchscreen.tap(x, y); await wait(p, ms); };
const stone = (p: Page, name: string) => ev<{ x: number; y: number; h: number } | null>(p, `(() => { const ui = window.__view.ui, h = ui.painter.hits.find(h => h.widget.id >>> 16 === 746 && h.widget.childIndex < 0 && h.widget.options[0] === ${JSON.stringify(name)}); if (!h) return null;
  const r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width; return { x: r.left + (h.clip[0] + h.clip[2]) / 2 * k, y: r.top + (h.clip[1] + h.clip[3]) / 2 * k, h: (h.clip[3] - h.clip[1]) * k }; })()`);
/** Geometry that decides where a tap lands. */
const geometry = (p: Page) => ev<{ W: number; H: number; sx: number; sy: number; stage: number[]; canvas: number[] }>(p, `(() => { const s = document.getElementById('stage').getBoundingClientRect(), r = window.__view.ui.canvas.getBoundingClientRect();
  return { W: innerWidth, H: innerHeight, sx: scrollX, sy: scrollY, stage: [s.left, s.top, s.width, s.height], canvas: [r.left, r.top, r.right, r.bottom] }; })()`);
/** Taps the top and bottom edges (25% / 75% of the height) of stones: a vertical offset of a quarter stone or more fails. */
async function aligned(p: Page, label: string) {
  const g = await geometry(p);
  check(`${label}: stage matches the window, not scrolled`, g.sx === 0 && g.sy === 0 && g.stage.join() === [0, 0, g.W, g.H].join(), JSON.stringify(g));
  check(`${label}: interface canvas inside the window`, g.canvas[0] >= -0.5 && g.canvas[1] >= -0.5 && g.canvas[2] <= g.W + 0.5 && g.canvas[3] <= g.H + 0.5, JSON.stringify(g.canvas));
  const bad: string[] = [];
  for (const [name, at] of [['Inventory', -0.25], ['Prayer List', 0.25], ['Music Player', -0.25], ['Stats', 0.25]] as const) {
    const s = await stone(p, name); if (!s) { bad.push(name + ' missing'); continue; }
    await tapAt(p, s.x, s.y + at * s.h, 700);
    const open = await ev<string[]>(p, `(() => { const ui = window.__view.ui, pr = ui.runtime.state.presentation; return window.__mobile.panelShown ? ui.painter.hits.filter(h => h.widget.parent === ((746 << 16) | 18) && h.widget.sprite === 1836 && !pr?.blankSprite?.(h.widget)).map(h => h.widget.options[0]) : []; })()`);
    if (open.join() !== name) bad.push(`${name} -> ${open.join() || 'nothing'}`);
    else await tapAt(p, s.x, s.y, 700);
  }
  check(`${label}: taps open the stone under the finger`, !bad.length, bad.join(', '));
}

main(async () => {
  const b = await webkit.launch({ executablePath: WEBKIT });
  const ctx = await b.newContext({ viewport: L, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto(`${BASE}?debug&directlogin=1&mobilesafe=0,62,21,62`);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
  await wait(p, 1500);
  const f = await ev<{ x: number; y: number; w: number; h: number; k: number }>(p, `(() => { const ui = window.__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / ui.canvas.width }; })()`);
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  await tapAt(p, cx, cy + 56 * f.k, 300);
  const k = (await p.locator('[data-hot="keyboard"]').boundingBox())!; await tapAt(p, k.x + k.width / 2, k.y + k.height / 2, 300);
  await p.keyboard.type('rot' + Math.floor(Math.random() * 1e6)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await ev(p, 'window.__mobile.keyboard.hide()'); await tapAt(p, cx, cy + 149 * f.k, 300);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
  await p.waitForFunction(() => { const ui = (window as any).__view?.ui; return !!ui && (ui.painter.hits as any[]).filter(h => h.widget.parent === ((746 << 16) | 18)).length >= 16; }, null, { timeout: 120000 });
  await p.waitForFunction(() => ![...document.querySelectorAll<HTMLElement>('.world-loading')].some(e => e.style.display !== 'none'), null, { timeout: 180000 }).catch(() => {});
  await wait(p, 3000);
  await ev(p, `for (const e of document.querySelectorAll('#stage pre')) e.style.visibility = 'hidden'`);
  await aligned(p, 'landscape');
  await p.setViewportSize(P); await wait(p, 2000); await aligned(p, 'rotated to portrait');
  await p.setViewportSize(L); await wait(p, 2000); await aligned(p, 'rotated back to landscape');

  // iOS: the resize event arrives while innerWidth/innerHeight still hold the old size, and no further event follows
  for (const [to, from, label] of [[P, L, 'late metrics to portrait'], [L, P, 'late metrics to landscape']] as const) {
    await ev(p, `for (const [n, v] of [['innerWidth', ${from.width}], ['innerHeight', ${from.height}]]) Object.defineProperty(window, n, { configurable: true, get: () => v })`);
    await p.setViewportSize(to); await wait(p, 600);
    await ev(p, `for (const [n, get] of [['innerWidth', () => document.documentElement.clientWidth], ['innerHeight', () => document.documentElement.clientHeight]]) Object.defineProperty(window, n, { configurable: true, get })`);
    await wait(p, 1200); await aligned(p, label);
  }

  // iOS leaves the page scrolled after a rotation or the keyboard: a real scroll, then the events it would (not) send
  await ev(p, `(() => { const d = document.createElement('div'); d.id = 'tall'; d.style.height = '300vh'; document.body.append(d); document.documentElement.style.overflow = document.body.style.overflow = 'visible'; scrollTo(0, 60); })()`);
  await wait(p, 1500);
  await aligned(p, 'scrolled page is put back');
  await p.screenshot({ path: `${OUT}/rotate-after.png`, scale: 'css' });
  return b;
}, 600000);
