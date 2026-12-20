/** Display-mode consistency (WebKit): login -> lobby -> world in fixed and resizable at two window sizes, then reload (persisted mode).
 *  Checks interface canvas rect equality across the transitions, title-scene rect, and live switching. usage: bun tests/layout-modes.ts [baseUrl] */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const errors: string[] = [], results: string[] = [];
const check = (n: string, ok: boolean, i = '') => { const l = `${ok ? 'PASS' : 'FAIL'} ${n} ${i}`; results.push(l); console.log(l); };
const r = (sel: string) => `(()=>{const e=${sel};if(!e)return null;const q=e.getBoundingClientRect();return [q.left,q.top,q.width,q.height].map(n=>Math.round(n*10)/10)})()`;
const rects = (p: Page) => p.evaluate(`(()=>{const w=window;const v=w.__view;return {ui:${r('(v&&v.ui.canvas.style.display!=="none"?v.ui.canvas:w.__login.ui.canvas)')},title:${r('w.__titleScene.canvas')},scene:${r('v&&v.sceneCanvas')},stage:${r('document.getElementById("stage")')},mode:v?v.mode:w.__login.mode,pref:JSON.parse(localStorage.getItem('rs623-prefs')||'{}').v}})()`) as Promise<any>;
const eq = (a: any, c: any) => JSON.stringify(a) === JSON.stringify(c);
for (const [w, h] of [[1024, 768], [1440, 900]]) for (const mode of ['fixed', 'resizable']) {
  const tag = `${w}x${h}-${mode}`, user = 'lm' + Math.floor(Math.random() * 1e6);
  const ctx = await b.newContext({ viewport: { width: w, height: h } }), p = await ctx.newPage();
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await p.goto(`${base}?mode=${mode}`);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(1500);
  const t = await rects(p), SW = t.stage[2], SH = t.stage[3]; // the plugin toolbar (30px) narrows the stage; resizable fills the stage, not the window
  const cx = t.ui[0] + t.ui[2] / 2, cy = t.ui[1] + t.ui[3] / 2;
  await p.screenshot({ path: `local/lmodes-${tag}-login.png` });
  const exp = mode === 'fixed' ? [t.ui[2] === 765 && t.ui[3] === 503 && Math.abs(t.ui[0] - (SW - 765) / 2) <= 1, eq(t.title, t.ui)] : [t.ui[2] === SW && t.ui[3] === SH && SW === w - 30, eq(t.title, [0, 0, SW, SH])];
  check(`${tag} login frame`, exp[0], JSON.stringify(t.ui)); check(`${tag} title scene matches frame`, exp[1], JSON.stringify(t.title));
  await p.mouse.click(cx, cy + 54); await p.keyboard.type(user); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(cx, cy + 149);
  await p.waitForFunction(() => (window as any).__login.session.state === 7, null, { timeout: 20000 }); await p.waitForTimeout(2500);
  const l = await rects(p); await p.screenshot({ path: `local/lmodes-${tag}-lobby.png` });
  check(`${tag} lobby rect == login rect`, eq(l.ui, t.ui) && eq(l.title, t.title));
  await p.mouse.click(cx - 62, cy + 209);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 }); await p.waitForTimeout(6000);
  const g = await rects(p); await p.screenshot({ path: `local/lmodes-${tag}-world.png` });
  check(`${tag} world ui rect == login rect`, eq(g.ui, t.ui), JSON.stringify(g.ui));
  check(`${tag} world mode`, g.mode === (mode === 'fixed' ? 1 : 2) && g.pref?.[5308] === g.mode);
  // live switch in game without reload
  const other = mode === 'fixed' ? 2 : 1;
  await p.evaluate(m => (window as any).__view.setDisplayMode(m), other); await p.waitForTimeout(2500);
  const s = await rects(p); await p.screenshot({ path: `local/lmodes-${tag}-switched.png` });
  check(`${tag} live switch`, other === 1 ? s.ui[2] === 765 && s.ui[3] === 503 : s.ui[2] === SW && s.ui[3] === SH, JSON.stringify(s.ui));
  if (other === 2) { // sidebar hidden: the stage (and resizable frame) takes the whole window; shown again: back to window - 30
    await p.keyboard.press('Alt+Shift+P'); await p.waitForTimeout(1200); const hs = await rects(p);
    check(`${tag} sidebar hidden -> frame fills window`, hs.ui[2] === w && hs.ui[3] === h && hs.stage[2] === w, JSON.stringify([hs.ui, hs.stage]));
    await p.keyboard.press('Alt+Shift+P'); await p.waitForTimeout(1200); const ss = await rects(p);
    check(`${tag} sidebar shown -> frame back to stage`, ss.ui[2] === SW && ss.ui[3] === SH, JSON.stringify(ss.ui));
  }
  const v = await p.evaluate(() => { const v = (window as any).__view; return [v.ui.viewportRect, v.sceneCanvas.getBoundingClientRect().width, v.session.windowWidth]; });
  check(`${tag} scene follows viewport`, !!v[0] && v[1] > 100, JSON.stringify(v));
  // reload without ?mode: the switched mode persists on title
  await p.goto(base); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(1500);
  const rl = await rects(p);
  check(`${tag} reload keeps switched mode`, rl.mode === other && (other === 1 ? rl.ui[2] === 765 : rl.ui[2] === SW), JSON.stringify(rl.ui));
  await p.screenshot({ path: `local/lmodes-${tag}-reload.png` });
  await ctx.close();
}
console.log(JSON.stringify({ errors: [...new Set(errors)] }));
await b.close();
