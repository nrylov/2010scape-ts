/**
 * Memory probe for world entry in iPhone emulation (Playwright WebKit, iPhone 17 Pro Max: 440x763 CSS px at DPR 3, portrait or landscape).
 * Samples the phys_footprint (`footprint`, what iOS jetsam limits) of this run's WebContent and GPU processes every ~0.5 s from boot through
 * login and world entry to a settled world, and reads the page's own breakdown (window.__memReport, src/debug/memory.ts) at each phase.
 * usage: bun tests/mem-probe.ts [baseUrl] [--landscape] [--warm] [--json=local/mem-*.json] [--query=&lean=0]
 *   --warm: boots once first (fills IndexedDB / derived stores) and measures the second page load, as a returning player would.
 * Not a device measurement: macOS WebKit has no jetsam and its GPU process accounts textures differently from iOS. Compare runs, not absolutes.
 */
import { webkit, devices, type Page } from 'playwright-core';
import { WEBKIT, BASE } from './helpers/login.ts';
import { writeFileSync } from 'node:fs';

const landscape = process.argv.includes('--landscape'), warm = process.argv.includes('--warm');
const out = process.argv.find(a => a.startsWith('--json='))?.slice(7);
const device = devices[landscape ? 'iPhone 17 Pro Max landscape' : 'iPhone 17 Pro Max'];

const sh = (cmd: string) => Bun.spawnSync(['sh', '-c', cmd]).stdout.toString();
/** WebKit-2388 WebContent / GPU process ids currently running */
const pids = () => {
  const m = new Map<number, string>();
  for (const l of sh("ps -axo pid=,command= | grep 'ms-playwright/webkit-2388/com.apple.WebKit' | grep -v grep").split('\n')) {
    const r = /^\s*(\d+)\s+.*com\.apple\.WebKit\.(WebContent|GPU)\.xpc/.exec(l); if (r) m.set(Number(r[1]), r[2]);
  }
  return m;
};
/** phys_footprint in MB (`footprint` text output), 0 when the process is gone */
const footprintMb = (pid: number) => {
  const t = sh(`footprint -p ${pid} 2>/dev/null | head -5`), r = /Footprint:\s*([\d.]+)\s*(KB|MB|GB)/.exec(t);
  if (!r) return 0; const v = Number(r[1]); return r[2] === 'GB' ? v * 1024 : r[2] === 'KB' ? v / 1024 : v;
};

const before = pids();
const b = await webkit.launch({ executablePath: WEBKIT });
const ctx = await b.newContext({ ...device, ignoreHTTPSErrors: true }); // the official instance uses the LAN CA (not in Playwright WebKit)
let p: Page = await ctx.newPage();
await p.goto('about:blank');
const mine = [...pids()].filter(([pid]) => !before.has(pid));
const web = mine.filter(x => x[1] === 'WebContent').map(x => x[0]), gpu = mine.filter(x => x[1] === 'GPU').map(x => x[0]);
if (web.length !== 1 || gpu.length !== 1) console.log(`warning: process attribution ambiguous (WebContent ${web}, GPU ${gpu}); another WebKit started concurrently`);
const errors: string[] = [];
const watch = (pg: Page) => { pg.on('pageerror', e => errors.push(String(e))); pg.on('console', m => { if (m.type() === 'error' && !/favicon|manifest/.test(m.text())) errors.push(m.text()); }); };
watch(p);

let phase = 'start';
const samples: { t: number; phase: string; web: number; gpu: number }[] = [];
const t0 = Date.now();
let sampling = true;
const sampler = (async () => {
  while (sampling) {
    // WebContent processes may be swapped by a navigation (process swap on cross-site): re-resolve the newest one
    const w = web.reduce((s, pid) => s + footprintMb(pid), 0), g = gpu.reduce((s, pid) => s + footprintMb(pid), 0);
    samples.push({ t: Date.now() - t0, phase, web: w, gpu: g });
    await new Promise(r => setTimeout(r, 400));
  }
})();
const reports: Record<string, unknown> = {};
const snap = async (name: string) => { reports[name] = await p.evaluate(() => (window as any).__memReportFull?.() ?? (window as any).__memReport?.() ?? null).catch(e => String(e)); };

async function boot(url: string) {
  await p.goto(url);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 120000 });
  await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
}
const url = BASE + '?debug&directlogin=1' + (process.argv.find(a => a.startsWith('--query='))?.slice(8) ?? ''); // e.g. --query=&lean=0
if (warm) {
  phase = 'warmup';
  await boot(url);
  await p.waitForTimeout(2000);
  const fresh = await ctx.newPage(); watch(fresh); await p.close(); p = fresh;
  const now = [...pids()].filter(([pid]) => !before.has(pid) && !web.includes(pid) && !gpu.includes(pid));
  for (const [pid, k] of now) if (k === 'WebContent') { web.length = 0; web.push(pid); }
}
phase = 'boot';
await boot(url);
await p.waitForTimeout(1500);
phase = 'login-screen'; await snap('login');
await p.waitForTimeout(1500);

// touch login (mobile mode): username field, keyboard bridge, Tab, password, Log In
const f = await p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, k: r.width / ui.canvas.width }; });
const cx = f.x + f.w / 2, cy = f.y + f.h / 2;
await p.touchscreen.tap(cx, cy + 56 * f.k); await p.waitForTimeout(300);
const kb = await p.locator('[data-hot="keyboard"]').boundingBox();
if (kb) { await p.touchscreen.tap(kb.x + kb.width / 2, kb.y + kb.height / 2); await p.waitForTimeout(250); }
await p.keyboard.type('mem' + Math.floor(Math.random() * 1e6)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.evaluate(() => (window as any).__mobile?.keyboard?.hide());
phase = 'world-load';
const tLogin = Date.now();
await p.touchscreen.tap(cx, cy + 149 * f.k);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 120000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 120000 });
phase = 'world-first-frame'; await snap('firstFrame');
const tFrame = Date.now();
// the streamer keeps loading the region's other squares after the first frame: wait until nothing is missing / building
await p.waitForFunction(() => { const s = (window as any).__view?.stream; return !s || (typeof s.missingNear === 'function' ? s.missingNear() === 0 : true); }, null, { timeout: 60000 }).catch(() => {});
phase = 'world-settle';
await p.waitForTimeout(8000);
await snap('settled');
phase = 'world-idle';
await p.waitForTimeout(3000);
sampling = false; await sampler;
// region breakdown of both processes (IOAccelerator = GPU resources, IOSurface = canvases / layers, JS / WebKit malloc = page heap)
const vm = (pid: number) => sh(`vmmap --summary ${pid} 2>/dev/null`).split('\n').filter(l => /^(IOAccelerator|IOSurface|JS |WebKit|MALLOC_|Gigacage|WebAssembly|VM_ALLOCATE|CG |CoreAnimation|Physical footprint|DefaultMallocZone|WebKit Using System Malloc|TOTAL, minus)/.test(l)).map(l => l.replace(/\s+/g, ' ').slice(0, 110));
const vmGpu = gpu.length ? vm(gpu[0]) : [], vmWeb = web.length ? vm(web[0]) : [];
await p.screenshot({ path: `local/mem-probe-${landscape ? 'landscape' : 'portrait'}.png` });
const breadcrumb = await p.evaluate(() => { try { return localStorage.getItem('rs623-crumb'); } catch { return null; } });

const peak = (ph?: (s: string) => boolean) => samples.filter(s => !ph || ph(s.phase)).reduce((m, s) => Math.max(m, s.web + s.gpu), 0);
const peakOf = (k: 'web' | 'gpu') => samples.reduce((m, s) => Math.max(m, s[k]), 0);
const at = (ph: string) => { const l = samples.filter(s => s.phase === ph); const s = l[l.length - 1]; return s ? `${(s.web + s.gpu).toFixed(0)} (web ${s.web.toFixed(0)} + gpu ${s.gpu.toFixed(0)})` : '-'; };
console.log(`device ${landscape ? 'iPhone 17 Pro Max landscape' : 'iPhone 17 Pro Max'} ${device.viewport.width}x${device.viewport.height}@${device.deviceScaleFactor} ${warm ? 'warm' : 'cold'} cache, ${BASE}`);
console.log(`login screen      MB ${at('login-screen')}`);
console.log(`world first frame MB ${at('world-first-frame')} (${((tFrame - tLogin) / 1000).toFixed(1)} s after Log In)`);
console.log(`world settled     MB ${at('world-idle')}`);
console.log(`peak total        MB ${peak().toFixed(0)}; peak during world load ${peak(s => s.startsWith('world')).toFixed(0)}; peak WebContent ${peakOf('web').toFixed(0)}, peak GPU ${peakOf('gpu').toFixed(0)}`);
console.log('page breakdown (settled):', JSON.stringify(reports.settled));
console.log('breadcrumb:', breadcrumb);
if (process.argv.includes('--vmmap')) console.log('GPU process regions:\n  ' + vmGpu.join('\n  ') + '\nWebContent regions:\n  ' + vmWeb.join('\n  '));
console.log(`${errors.length} page errors ${errors.slice(0, 3).join(' | ')}`);
if (out) writeFileSync(out, JSON.stringify({ landscape, warm, base: BASE, samples, reports, breadcrumb, errors, vmGpu, vmWeb }, null, 1));
await b.close();
process.exit(0);
