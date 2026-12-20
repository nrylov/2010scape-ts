/** W14 WebKit flow: runtime display-mode switch and graphics presets through the real options interface, then reload persistence.
 *  usage: bun tests/layout-settings.ts [baseUrl]   (1024x768 coordinates of the 623 Options tab / Graphics Options dialog) */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } }); const p = await ctx.newPage();
const errors: string[] = []; p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
let name = 'lay' + Math.floor(Math.random() * 1e5);
let failures = 0; const check = (label: string, ok: boolean, info?: unknown) => { if (!ok) failures++; console.log(ok ? 'PASS' : 'FAIL', label, info === undefined ? '' : JSON.stringify(info)); };
async function enter(query: string) {
  await p.goto(`${base}?directlogin=1${query}`);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(800);
  await p.mouse.click(512, 438); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(512, 533);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 }); await p.waitForTimeout(4500);
}
const st = (pg: Page) => pg.evaluate(() => { const v = (window as any).__view, r = (e: HTMLElement) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map(n => Math.round(n)); };
  return { mode: v.mode, top: v.ui.runtime.state.top, quality: v.quality, sceneQuality: v.scene.quality, ui: r(v.ui.canvas), scene: r(v.sceneCanvas), prefs: JSON.parse(localStorage.getItem('rs623-prefs') ?? 'null') }; });
const click = async (x: number, y: number, wait = 3500) => { await p.mouse.click(x, y); await p.waitForTimeout(wait); };

await enter('&mode=fixed');
await p.evaluate(() => localStorage.removeItem('rs623-prefs'));
let s = await st(p); check('starts fixed on 548', s.mode === 1 && s.top === 548, s);
await click(787, 617); await click(741, 398); // Options tab -> Graphics Options
await click(237, 305, 1500); s = await st(p);
check('Min preset switches the renderer to safe (low detail) at runtime', s.quality === 'safe' && s.sceneQuality === 'safe' && s.prefs?.quality === 'safe', s);
await p.screenshot({ path: 'local/layout-settings-1-min.png' });
await click(441, 305, 1500); s = await st(p);
check('High preset switches back to high detail', s.quality === 'high' && s.sceneQuality === 'high' && s.prefs?.quality === 'high', s);
await click(237, 305, 1500);
await click(344, 392, 3500); s = await st(p); // Screen Sizing: Resizeable
check('Resizeable button re-opens the frame as 746 filling the window', s.mode === 2 && s.top === 746 && s.scene[2] === 1024 && s.scene[3] === 768, s);
check('screen-size preference stored (5308=2) with safe quality', s.prefs?.v?.['5308'] === 2 && s.prefs?.quality === 'safe', s.prefs);
await p.screenshot({ path: 'local/layout-settings-2-resizable-safe.png' });
await p.setViewportSize({ width: 1300, height: 800 }); await p.waitForTimeout(1500); s = await st(p);
check('window resize in resizable mode: scene follows without letterbox', s.scene[2] === 1300 && s.scene[3] === 800 && s.ui[2] === 1300, s);
await p.screenshot({ path: 'local/layout-settings-3-resized-1300.png' });
await p.setViewportSize({ width: 1024, height: 768 });
name = 'lay' + Math.floor(Math.random() * 1e5); await enter(''); s = await st(p); // reload (new account: the old session is still online), no query: stored prefs decide
check('reload keeps resizable mode and safe quality', s.mode === 2 && s.top === 746 && s.quality === 'safe' && s.sceneQuality === 'safe', s);
await p.screenshot({ path: 'local/layout-settings-4-reloaded.png' });
// back to fixed through the options interface (resizable coordinates), then reload
await click(918, 748); await click(893, 525); await click(338, 472, 3500); s = await st(p);
check('Fixed button returns to 548 at runtime', s.mode === 1 && s.top === 548 && s.prefs?.v?.['5308'] === 1, s);
console.log(JSON.stringify({ errors: [...new Set(errors)], failures }));
await b.close(); process.exit(failures ? 1 : 0);
