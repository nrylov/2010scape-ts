/**
 * Login boot order check (WebKit): frames at 0.3/1/3/8/20 s plus state probes.
 * usage: bun tests/login-boot.ts [url] [outprefix] [--static] [--fault]
 *   --static  "Animated background" off (persisted pref) -> static 2D picture only
 *   --fault   ?titlefault=1: the 3D title scene load throws -> static picture + login box must remain
 * Exit code 1 when the login interface is missing, the scene shows when it must not, or console errors occurred.
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const args = process.argv.slice(2);
const flags = new Set(args.filter(a => a.startsWith('--')));
const pos = args.filter(a => !a.startsWith('--'));
let url = pos[0] ?? 'http://127.0.0.1:59331/';
const pre = pos[1] ?? 'local/shots/login-boot';
if (flags.has('--fault')) url += (url.includes('?') ? '&' : '?') + 'titlefault=1';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
const staticBg = flags.has('--static');
await ctx.addInitScript((s: boolean) => { try { localStorage.setItem('rs623-login-static-bg', s ? '1' : '0'); } catch { /* */ } }, staticBg);
const p = await ctx.newPage();
const errors: string[] = [];
p.on('console', m => { if (m.type() === 'error' || /underflow|error/i.test(m.text())) errors.push(m.text()); });
p.on('pageerror', e => errors.push(String(e)));
const t0 = Date.now();
p.goto(url).catch(() => {});
const probe = () => p.evaluate(() => {
  const w = window as any, l = w.__login, sc = w.__titleScene;
  if (!l) return null;
  const all = [...l.ui.runtime.state.all()];
  const count = (x: any): number => 1 + x.children.reduce((n: number, c: any) => n + (c ? count(c) : 0), 0);
  return { roots: all.length, widgets: all.reduce((n: number, r: any) => n + count(r), 0), backdrop: l.backdropInfo?.(), scene: sc?.canvas ? (getComputedStyle(sc.canvas).display === 'none' || getComputedStyle(sc.canvas).visibility === 'hidden' ? '0' : getComputedStyle(sc.canvas).opacity) : '0', sceneReady: !!sc?.ready };
}).catch(e => ({ err: String(e) }));
let fail = false;
const samples: any[] = [];
for (const t of [300, 1000, 3000, 8000, 20000]) {
  const wait = t - (Date.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  await p.screenshot({ path: `${pre}-${t}.png` }).catch(() => {});
  const s = await probe(); samples.push({ t, ...s });
  console.log(t, JSON.stringify(s));
}
const last = samples[samples.length - 1];
if (!last || !(last.widgets > 10)) { console.log('FAIL: login interface not built'); fail = true; }
if (last?.backdrop && !last.backdrop.found) { console.log('FAIL: static backdrop missing'); fail = true; }
if ((staticBg || flags.has('--fault')) && Number(last?.scene) > 0) { console.log('FAIL: 3D scene visible'); fail = true; }
if ((staticBg || flags.has('--fault')) && last?.backdrop?.transparency === 255) { console.log('FAIL: static picture transparent'); fail = true; }
if (!staticBg && !flags.has('--fault') && !(Number(last?.scene) > 0.9)) { console.log('FAIL: animated scene not shown'); fail = true; }
const unexpected = errors.filter(e => !(flags.has('--fault') && /titlefault/.test(e)));
if (unexpected.length) { console.log('console errors:', unexpected); fail = true; }
await b.close();
console.log(fail ? 'FAIL login-boot' : `PASS login-boot${staticBg ? ' (static background)' : flags.has('--fault') ? ' (title scene fault -> static picture + panel)' : ' (animated scene loaded behind the boot loading screen)'}`);
process.exit(fail ? 1 : 0);
