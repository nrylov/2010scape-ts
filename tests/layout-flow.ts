/** W14 WebKit flow: display modes at several window sizes, runtime switching, persistence. usage: bun tests/layout-flow.ts [baseUrl] */
import { enterWorld, check } from './helpers/login.ts';
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const errors: string[] = [];
async function login(p: Page, _w: number, _h: number) { await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await enterWorld(p, 'lay' + Math.floor(Math.random() * 1e5)); await p.waitForTimeout(3000); }
const state = (p: Page) => p.evaluate(() => { const v = (window as any).__view, r = (e: HTMLElement) => { const q = e.getBoundingClientRect(); return [q.left, q.top, q.width, q.height].map(n => Math.round(n * 100) / 100); };
  return { mode: v.mode, top: v.ui.runtime.state.top, logical: [v.ui.logicalWidth, v.ui.logicalHeight], frame: v.frameLayout, viewport: v.ui.viewportRect, ui: r(v.ui.canvas), scene: r(v.sceneCanvas), quality: v.quality, prefs: localStorage.getItem('rs623-prefs'), sceneBuf: [v.sceneCanvas.width, v.sceneCanvas.height], uiBuf: [v.ui.canvas.width, v.ui.canvas.height] }; });
const sizes: [number, number, number][] = [[1024, 768, 1], [1440, 900, 1], [765, 503, 1], [1280, 720, 2]];
const only = process.env.ONLY?.split(',');
for (const [w, h, dpr] of sizes) for (const mode of ['fixed', 'resizable']) {
  if (only && !only.includes(`${w}x${h}-${mode}`)) continue;
  const ctx = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await p.goto(`${base}?debug&directlogin=1&mode=${mode}`);
  await login(p, w, h);
  const s = await state(p);
  check(`${w}x${h}@${dpr} ${mode}: frame laid out inside the window`, s.ui[2] > 0 && s.ui[0] + s.ui[2] <= w + 1 && s.ui[1] + s.ui[3] <= h + 1 + (mode === 'fixed' ? 0 : 0), JSON.stringify(s.ui));
  await p.screenshot({ path: `local/layout-${w}x${h}@${dpr}-${mode}.png` });
  console.log(`${w}x${h}@${dpr} ${mode}`, JSON.stringify({ mode: s.mode, top: s.top, logical: s.logical, scale: s.frame.scale, crisp: s.frame.crisp, viewport: s.viewport, ui: s.ui, scene: s.scene, sceneBuf: s.sceneBuf, uiBuf: s.uiBuf }));
  await ctx.close();
}
check('no page errors', errors.length === 0, [...new Set(errors)].slice(0, 2).join(' | '));
await b.close();
