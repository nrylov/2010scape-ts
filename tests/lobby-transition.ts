/**
 * Camera-pose recorder for the login/lobby/world transitions (WebKit, scratch server): samples every 50 ms the host state,
 * the cutscene camera mode, the renderer's freeCamera (undefined = the default overhead orbit camera) and the title canvas,
 * and fails on any visible frame without a scripted camera pose (the "crude top-down view" artefact).
 * usage: bun tests/lobby-transition.ts [baseUrl]
 */
import { webkit, type Page } from 'playwright-core';
import { homedir } from 'node:os';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e)));
await p.goto(base + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(2500);
await p.evaluate(() => {
  const w = window as any; w.__rec = [] as any[]; const t0 = performance.now();
  setInterval(() => {
    const ts = w.__titleScene, c = ts.canvas;
    w.__rec.push({ t: Math.round(performance.now() - t0), st: w.__login.session.state, mode: w.__login.camera.mode, free: !!ts.renderer.freeCamera,
      shown: c.style.display !== 'none' && parseFloat(getComputedStyle(c).opacity) > 0.05, stage: document.getElementById('status')!.textContent });
  }, 50);
});
const mark = (n: string) => p.evaluate(n2 => (window as any).__rec.push({ mark: n2 }), n);
const user = 'lt' + Math.floor(Math.random() * 1e5);
const waitState = (n: number, ms = 20000) => p.waitForFunction(s => (window as any).__login.session.state === s, n, { timeout: ms });
await mark('login-click');
await p.mouse.click(512, 308); await p.keyboard.type(user); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 401);
await waitState(7); await p.waitForTimeout(3000);
await mark('enter-world'); await p.mouse.click(450, 461);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(4000);
await mark('logout-lobby'); await p.evaluate(() => (window as any).__session.button(182, 6));
await waitState(7, 15000); await p.waitForTimeout(3000);
await mark('leave-lobby'); await p.mouse.click(817, 34); await waitState(3, 10000); await p.waitForTimeout(3000);
const rec: any[] = await p.evaluate(() => (window as any).__rec);
let phase = '', bad = 0;
const lines: string[] = [];
for (const r of rec) {
  if (r.mark) { phase = r.mark; continue; }
  // artefact: scene visible while the host is in a state that shows the scene, but no scripted camera pose
  const art = r.shown && !r.free && phase !== '';
  if (art) { bad++; lines.push(`${phase} t=${r.t} st=${r.st} mode=${r.mode} ARTEFACT`); }
}
console.log(lines.slice(0, 40).join('\n'));
console.log(`samples ${rec.length}, artefact frames ${bad}`, 'errors', errors);
console.log(bad === 0 ? 'PASS' : 'FAIL');
await b.close();
process.exit(bad === 0 ? 0 : 1);
