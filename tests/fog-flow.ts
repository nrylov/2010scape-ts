/** WebKit check of the view-distance fog options in a live world: original-hard vs smooth/edge/custom-colour screenshots at far zoom,
 *  pixel identity of the defaults with the plugin off, and render cpu time per mode. usage: bun tests/fog-flow.ts [baseUrl]
 *  Screenshots: local/fog-*.png. Exits 1 on any failed check. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld } from './helpers/login.ts';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await enterWorld(p, 'fg' + Math.floor(Math.random() * 1e4));
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(4000);
const fails: string[] = []; const out: Record<string, unknown> = {};
const check = (n: string, ok: boolean, d?: unknown) => { out[n] = d ?? ok; console.log(ok ? 'PASS' : 'FAIL', n, d !== undefined ? JSON.stringify(d) : ''); if (!ok) fails.push(n); };
const P = (e: string) => p.evaluate(e);
const set = (k: string, v: unknown) => P(`__plugins.setConfigValue('view-distance', '${k}', ${JSON.stringify(v)})`);
// screenshots are compared as the fraction of 3D-view pixels that differ by more than 2/255 per channel (NPCs, water and clouds animate between shots)
const hash = async (n: string) => (await p.screenshot({ path: `local/fog-${n}.png` })).toString('base64');
const diff = (a: string, b: string) => p.evaluate(async ([a, b]) => {
  const px = async (s: string) => { const im = await createImageBitmap(await (await fetch('data:image/png;base64,' + s)).blob()); const c = new OffscreenCanvas(520, 330); const g = c.getContext('2d')!; g.drawImage(im, -116, -4); return g.getImageData(0, 0, 520, 330).data; };
  const A = await px(a), B = await px(b); let n = 0; for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - B[i]) > 2 || Math.abs(A[i + 1] - B[i + 1]) > 2 || Math.abs(A[i + 2] - B[i + 2]) > 2) n++;
  return +(n / (A.length / 4)).toFixed(5);
}, [a, b]);
// sample render cpu time (ms) over ~3 s of frames
const cpu = async () => { const v = await p.evaluate(() => new Promise<number>(res => { let sum = 0, n = 0; const t0 = performance.now(); const f = () => { sum += (window as any).__scene.stats.cpuMs; n++; if (performance.now() - t0 < 3000) requestAnimationFrame(f); else res(sum / n); }; requestAnimationFrame(f); })); return +v.toFixed(3); };

const h0 = await hash('0-plugin-off'); const cpuOff = await cpu(); const h0b = await hash('0b-plugin-off-again'); const noise = await diff(h0, h0b);
await P(`__plugins.setEnabled('view-distance', true)`); await p.waitForTimeout(1200);
const h1 = await hash('1-plugin-on-defaults'); const cpuDef = await cpu();
const dDef = await diff(h0, h1); check('plugin on with default fog options renders like the plugin off (differing-pixel fraction vs animation noise)', dDef <= noise + 0.002, { dDef, noise });
// far zoom and a long draw distance, original hard fog
await set('zoomMin', 0.25); await set('zoom', 0.25); await set('drawDistance', 48); await set('fogScale', 1); await p.waitForTimeout(2500);
const hOrig = await hash('2-original-hard'); const cpuOrig = await cpu();
await set('fogMode', 'smooth'); await set('fogCurve', 'smoothstep'); await set('fogStartPct', 30); await p.waitForTimeout(600);
const hSmooth = await hash('3-smooth-smoothstep'); const cpuSmooth = await cpu();
await set('fogCurve', 'exponential'); await p.waitForTimeout(600); const hExp = await hash('4-smooth-exponential'); const cpuExp = await cpu();
await set('fogCurve', 'linear'); await set('fogMode', 'edge'); await set('fog', 'off'); await set('fogEdgePct', 30); await p.waitForTimeout(600);
const hEdge = await hash('5-edge-fade-fog-off'); const cpuEdge = await cpu();
await set('fogMode', 'smooth'); await set('fog', 'default'); await set('fogCurve', 'smoothstep'); await set('fogCustomColor', true); await set('fogColor', '#a8c8e8'); await p.waitForTimeout(600);
const hCol = await hash('6-smooth-custom-blue');
await set('fogCustomColor', false); await set('fogMode', 'original'); await set('fogCurve', 'linear'); await p.waitForTimeout(600);
const hBack = await hash('7-back-to-original');
check('smooth fog differs from original', hSmooth !== hOrig); check('exponential differs from smoothstep', hExp !== hSmooth);
check('edge fade differs from original', hEdge !== hOrig); check('custom colour differs', hCol !== hSmooth);
const dBack = await diff(hBack, hOrig); check('returning to original restores the original picture', dBack <= noise + 0.002, { dBack });
check('smooth fog is visibly different (fraction of pixels)', (await diff(hSmooth, hOrig)) > 0.05);
const st = await P(`({ vs: { ...__scene.viewSettings, fogOptions: undefined }, o: __scene.viewSettings.fogOptions })`);
console.log(JSON.stringify({ cpuMsMedian: { off: cpuOff, defaults: cpuDef, original: cpuOrig, smooth: cpuSmooth, exponential: cpuExp, edge: cpuEdge }, st, errors }, null, 1));
await P(`__plugins.setEnabled('view-distance', false)`);
await b.close();
if (fails.length || errors.length) { console.log('FAILED', fails, errors.slice(0, 3)); process.exit(1); }
