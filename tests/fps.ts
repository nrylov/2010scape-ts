/**
 * WebKit rAF cadence + per-pass GPU cost at a chosen viewport/DPR. usage: VIEW=1728x1000 DSF=2 bun tests/fps.ts [url] [quality] [extra query]
 * Prints p50/p99/max frame interval for the login screen and the world, then (world) a vsync-free per-pass cost table
 * (render + gl.finish + 1px readPixels, scene paused) varying the 3D backbuffer scale.
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { fillLogin } from './login-helper.ts';
const quality = process.argv[3] ?? 'high';
const [vw, vh] = (process.env.VIEW ?? '1280x800').split('x').map(Number);
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: vw, height: vh }, deviceScaleFactor: Number(process.env.DSF ?? 1) });
await p.goto(`${process.argv[2] ?? 'http://127.0.0.1:59331/'}?debug&directlogin=1&quality=${quality}${process.argv[4] ?? ''}`);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
const measure = (ms: number) => p.evaluate(ms => new Promise<string>(res => { const dts: number[] = []; let last = performance.now(); const t0 = last; const f = (t: number) => { dts.push(t - last); last = t; if (t - t0 < ms) requestAnimationFrame(f); else { dts.shift(); const s = [...dts].sort((a, b) => a - b), q = (x: number) => s[Math.min(s.length - 1, Math.floor(x * s.length))]; res(`n=${s.length} fps=${(s.length / ((t - t0) / 1000)).toFixed(1)} p50=${q(.5).toFixed(1)} p99=${q(.99).toFixed(1)} max=${s[s.length - 1].toFixed(1)}`); } }; requestAnimationFrame(f); }), ms);
const sizes = () => p.evaluate(() => [...document.querySelectorAll('canvas')].map(c => `${c.width}x${c.height}`).join(' '));
console.log(`view ${vw}x${vh} dsf ${process.env.DSF ?? 1} canvases(login): ${await sizes()}`);
await p.waitForTimeout(6000);
console.log('login  ', await measure(5000));
// login field positions follow the login canvas (Fixed mode: 765x503 frame, horizontally centred, top-aligned; see login-helper.ts)
await (await fillLogin(p, 'fps' + Math.floor(Math.random() * 1e4)))();
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 }).catch(() => console.log('login did not complete'));
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 });
await p.waitForTimeout(12000);
console.log('world  ', await measure(6000), 'canvases', await sizes());
await p.keyboard.down('d'); console.log('rotate ', await measure(4000)); await p.keyboard.up('d');
if (!process.env.NOGPU) {
  const r = await p.evaluate(() => { const s = (window as any).__scene; s.stop(); const gl = s.gl; const px = new Uint8Array(4); const out: string[] = [];
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); out.push('timer query ext: ' + !!ext);
    const run = (label: string, setup: () => void) => { setup(); for (let i = 0; i < 6; i++) { s.render(5000 + i); } const n = 20, t0 = performance.now(); let cpu = 0; for (let i = 0; i < n; i++) { const a = performance.now(); s.render(6000 + i * 16); cpu += performance.now() - a; gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } out.push(`${label.padEnd(26)} gpu+cpu/frame=${((performance.now() - t0) / n).toFixed(2)}ms (cpu submit ${(cpu / n).toFixed(2)}ms) canvas=${s.canvas.width}x${s.canvas.height}`); };
    const [w, h, d] = s.lastSize; const q = s.quality;
    for (const k of [1, 0.75, 0.5, 0.35]) run(`scale ${k}`, () => { s.canvas.width = Math.floor(w * d * k); s.canvas.height = Math.floor(h * d * k); });
    s.resize(w, h, d); s.start(); return out; });
  console.log('\n-- per-frame cost, scene paused (vsync-free) --'); for (const l of r) console.log('  ' + l);
}
await b.close();
