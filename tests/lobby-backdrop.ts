/**
 * Lobby backdrop check (WebKit): the static 2D picture (sprite 1407) must not be drawn in the lobby with "Animated background" on
 * (the 3D title scene shows behind the panels), and follows the cache scripts in static mode. Shots of every lobby tab.
 * usage: bun tests/lobby-backdrop.ts [baseUrl] [outprefix]
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { loginUi, clickFrame } from './helpers/login.ts';
const pos = process.argv.slice(2).filter(a => !a.startsWith('--'));
const base = pos[0] ?? 'http://127.0.0.1:59331/', pre = pos[1] ?? 'local/lobby-backdrop';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
let fail = false;
const check = (n: string, ok: boolean, i = '') => { console.log(`${ok ? 'PASS' : 'FAIL'} ${n} ${i}`); if (!ok) fail = true; };
for (const staticBg of [false, true]) {
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } });
  await ctx.addInitScript((s: boolean) => { try { localStorage.setItem('rs623-login-static-bg', s ? '1' : '0'); } catch { /* */ } }, staticBg);
  const p = await ctx.newPage();
  const errors: string[] = [];
  p.on('pageerror', e => errors.push(String(e)));
  await p.goto(base + '?debug');
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
  await p.waitForTimeout(staticBg ? 2000 : 8000);
  await loginUi(p, 'lb' + Math.floor(Math.random() * 1e5), 'secret12');
  await p.waitForFunction(() => (window as any).__login.session.state === 7, null, { timeout: 20000 });
  await p.waitForTimeout(2500);
  console.log('state after lobby', await p.evaluate(() => (window as any).__login.session.state));
  const info = () => p.evaluate(() => (window as any).__login.backdropInfo());
  const mode = staticBg ? 'static' : 'anim';
  const tabs: [string, number][] = [['player', 133], ['world', 256], ['friends', 379], ['clan', 502], ['options', 625]];
  for (const [name, x] of tabs) {
    await clickFrame(p, x, 33); await p.waitForTimeout(1200);
    await p.screenshot({ path: `${pre}-${mode}-${name}.png` });
    const i = await info();
    if (!staticBg) check(`animated lobby ${name}: picture not drawn`, i.found ? !i.drawn : true, JSON.stringify(i));
    else console.log(`static lobby ${name}`, JSON.stringify(i));
  }
  if (errors.length) { console.log('errors', errors); fail = true; }
  await ctx.close();
}
await b.close();
console.log(fail ? 'FAIL lobby-backdrop' : 'PASS lobby-backdrop');
process.exit(fail ? 1 : 0);
