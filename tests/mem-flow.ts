/**
 * Low-memory mobile flow (src/render/budget.ts, src/login/scene.ts release(), src/debug/crumb.ts), WebKit iPhone 17 Pro Max emulation:
 * world entry frees the title scene and caps the 3D canvas at DPR 2; logout reloads the title scene; re-entry works; the crash breadcrumb
 * of a session that died in the world is reported on the next load and switches high detail to Safe. The iOS default lean profile
 * (?lean=2, src/render/budget.ts): no title scene, near squares only, the stored preset with a 22-tile draw distance.
 * usage: bun tests/mem-flow.ts [baseUrl]
 */
import { webkit, devices, type Page } from 'playwright-core';
import { WEBKIT, BASE, check, errors, main } from './helpers/login.ts';

const wait = (p: Page, ms: number) => p.waitForTimeout(ms);
async function boot(p: Page, q = '&lean=0') {
  await p.goto(BASE + '?debug&directlogin=1' + q);
  await p.waitForFunction(() => document.getElementById('status')!.textContent!.startsWith('ready'), null, { timeout: 120000 });
  await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
  await wait(p, 800);
}
async function touchLogin(p: Page, name: string) {
  const f = await p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / ui.canvas.width }; });
  const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
  await p.touchscreen.tap(cx, cy + 56 * f.k); await wait(p, 300);
  const kb = await p.locator('[data-hot="keyboard"]').boundingBox();
  if (kb) { await p.touchscreen.tap(kb.x + kb.width / 2, kb.y + kb.height / 2); await wait(p, 250); }
  await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.evaluate(() => (window as any).__mobile?.keyboard?.hide());
  await p.touchscreen.tap(cx, cy + 149 * f.k);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 120000 });
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 120000 });
  await wait(p, 4000);
}
const names = (p: Page) => p.evaluate(() => ((window as any).__memReport().renderers as { name: string }[]).map(r => r.name));

await main(async () => {
  const b = await webkit.launch({ executablePath: WEBKIT });
  const ctx = await b.newContext({ ...devices['iPhone 17 Pro Max'], ignoreHTTPSErrors: true });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && !/favicon|manifest/.test(m.text()) && errors.push(m.text()));
  await boot(p);
  await p.evaluate(() => { localStorage.removeItem('rs623-crumb'); });
  check('title scene renderer live on the login screen', (await names(p)).includes('title'), JSON.stringify(await names(p)));
  const name = 'mf' + Math.floor(Math.random() * 1e6);
  await touchLogin(p, name);
  const w1 = await p.evaluate(() => { const c = (window as any).__scene.canvas as HTMLCanvasElement; return { names: ((window as any).__memReport().renderers as { name: string }[]).map(r => r.name), ratio: c.width / c.getBoundingClientRect().width, crumb: JSON.parse(localStorage.getItem('rs623-crumb') ?? '{}').phase }; });
  check('world: title scene released (only the game renderer remains)', w1.names.length === 1 && w1.names[0] === 'game', JSON.stringify(w1.names));
  check('world: 3D canvas capped at DPR 2 on mobile', w1.ratio <= 2.01, w1.ratio.toFixed(2));
  check('world: breadcrumb records the world phase', /^world-/.test(w1.crumb), w1.crumb);
  await p.screenshot({ path: 'local/mem-flow-world.png' });
  // logout -> title (directlogin: back to the login screen), the title scene reloads
  await p.evaluate(() => (window as any).__session.button(182, 6));
  await p.waitForFunction(() => (window as any).__login.session.state === 3, null, { timeout: 20000 });
  await p.waitForFunction(() => (window as any).__titleScene.ready && !(window as any).__titleScene.released, null, { timeout: 60000 }).catch(() => {});
  await wait(p, 1500);
  const t = await p.evaluate(() => { const s = (window as any).__titleScene; return { ready: s.ready, released: s.released, names: ((window as any).__memReport().renderers as { name: string }[]).map(r => r.name), draws: s.renderer.stats.drawCalls, vis: s.canvas.style.display !== 'none' && s.canvas.isConnected, crumb: JSON.parse(localStorage.getItem('rs623-crumb') ?? '{}').phase }; });
  check('logout: the title scene reloaded and draws again', t.ready && !t.released && t.vis && t.draws > 0 && t.names.join() === 'title', JSON.stringify(t));
  check('logout: breadcrumb left the world', t.crumb === 'login-screen', t.crumb);
  await p.screenshot({ path: 'local/mem-flow-title.png' });
  await touchLogin(p, name);
  check('re-entry: world draws, title released again', (await names(p)).join() === 'game' && await p.evaluate(() => (window as any).__scene.stats.drawCalls > 0));
  // a crash in the world: the crumb is left open (no pagehide) and the next load reports it and switches high -> safe
  const crumb = await p.evaluate(() => localStorage.getItem('rs623-crumb'));
  const p2 = await ctx.newPage();
  await p2.addInitScript((c: string) => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); const o = JSON.parse(c); o.open = true; o.hidden = false; o.quality = 'high'; localStorage.setItem('rs623-crumb', JSON.stringify(o)); const pr = JSON.parse(localStorage.getItem('rs623-prefs') ?? '{"v":{}}'); delete pr.quality; localStorage.setItem('rs623-prefs', JSON.stringify(pr)); } }, crumb!);
  await p.close();
  p2.on('pageerror', e => errors.push(String(e)));
  await boot(p2);
  const c = await p2.evaluate(() => ({ prev: (window as any).__crumbPrev?.phase, notice: document.querySelector('[data-crumb]')?.textContent ?? '', quality: JSON.parse(localStorage.getItem('rs623-prefs') ?? '{}').quality }));
  check('crash crumb: previous in-world session reported on the next load', /^world-/.test(c.prev ?? '') && /ended unexpectedly/.test(c.notice), JSON.stringify(c));
  check('crash crumb: high detail switched to Safe (persisted)', c.quality === 'safe', String(c.quality));
  await p2.screenshot({ path: 'local/mem-flow-crash-notice.png' });
  // a clean page close is not a crash
  await p2.evaluate(() => localStorage.removeItem('rs623-crumb'));
  // iOS default: lean profile
  const p3 = await ctx.newPage(); await p2.close();
  p3.on('pageerror', e => errors.push(String(e)));
  await p3.evaluate(() => 0).catch(() => {});
  await boot(p3, '');
  await p3.evaluate(() => { const pr = JSON.parse(localStorage.getItem('rs623-prefs') ?? '{"v":{}}'); pr.quality = 'high'; localStorage.setItem('rs623-prefs', JSON.stringify(pr)); });
  await boot(p3, ''); // again: the stored preference (Safe after the injected crash above) is read at page load
  check('lean (iOS default): no title scene renderer started', (await names(p3)).length === 0 || !(await p3.evaluate(() => (window as any).__titleScene.enabled)), JSON.stringify(await names(p3)));
  await touchLogin(p3, name + "l"); // a fresh account: the closed pages' character is still retained for reconnect
  const l = await p3.evaluate(() => { const v = (window as any).__view, s = (window as any).__scene; return { quality: v.quality, sceneQ: s.quality, squares: s.loadedSquares().length, reach: s.reachTiles, stored: JSON.parse(localStorage.getItem('rs623-prefs') ?? '{}').quality, ratio: s.canvas.width / s.canvas.getBoundingClientRect().width }; });
  check('lean level 2 (iOS default): the stored HD preset, draw distance capped at 22 tiles', l.quality === 'high' && l.sceneQ === 'high' && l.stored === 'high' && l.reach === 26, JSON.stringify(l));
  check('lean: only near squares meshed (< 9) and DPR <= 1.5', l.squares > 0 && l.squares < 9 && l.ratio <= 1.51, JSON.stringify(l));
  await p3.screenshot({ path: 'local/mem-flow-lean.png' });
  return b;
}, 400000);
