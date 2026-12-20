/** Login-screen frame-time trace (WebKit, rAF cadence + long-task spikes). usage: bun tests/login-frames.ts [url] [seconds] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(3000);
const secs = Number(process.argv[3] ?? 40);
await p.evaluate(() => { const w = window as any; w.__work = { paint: [] as [number, number][], render: [] as [number, number][], update: [] as [number, number][] }; const t0 = performance.now();
  const wrap = (o: any, k: string, name: string) => { const f = o[k].bind(o); o[k] = (...a: any[]) => { const s = performance.now(); try { return f(...a); } finally { w.__work[name].push([s - t0, performance.now() - s]); } }; };
  wrap(w.__login.ui, 'paint', 'paint'); wrap(w.__titleScene.renderer, 'render', 'render'); wrap(w.__login, 'update', 'update'); });
const r = await p.evaluate((ms) => new Promise<{ dts: number[]; ts: number[]; scenes: number[] }>(res => {
  const dts: number[] = [], ts: number[] = []; let last = performance.now(); const t0 = last;
  const cam = (window as any).__login?.camera; const scenes: number[] = []; let lp = { ...cam.pose };
  const f = (t: number) => { dts.push(t - last); ts.push(t - t0); last = t; const q = cam.pose; if (Math.abs(q.x - lp.x) + Math.abs(q.z - lp.z) > 3000) scenes.push(t - t0); lp = { ...q };
    if (t - t0 < ms) requestAnimationFrame(f); else res({ dts, ts, scenes }); };
  requestAnimationFrame(f);
}), secs * 1000);
const s = [...r.dts].sort((a, c) => a - c), q = (x: number) => s[Math.min(s.length - 1, Math.floor(s.length * x))];
console.log(`frames ${s.length} fps ${(s.length / secs).toFixed(1)} p50 ${q(.5).toFixed(1)} p95 ${q(.95).toFixed(1)} p99 ${q(.99).toFixed(1)} max ${s[s.length - 1].toFixed(1)}`);
console.log('spikes >25ms:', r.dts.map((d, i) => [d, r.ts[i]]).filter(([d]) => d > 25).map(([d, t]) => `${(t / 1000).toFixed(1)}s:${d.toFixed(0)}ms`).join(' '));
console.log('scene changes at', r.scenes.map(t => (t / 1000).toFixed(1) + 's').join(' '));
const work = await p.evaluate(() => (window as any).__work as Record<string, [number, number][]>);
for (const [k, v] of Object.entries(work)) { const d = v.map(x => x[1]).sort((a, c) => a - c); if (!d.length) { console.log(k, 'n/a'); continue; } console.log(`${k}: n ${d.length} p50 ${d[d.length >> 1].toFixed(2)} p99 ${d[Math.floor(d.length * .99)].toFixed(2)} max ${d[d.length - 1].toFixed(1)} ms; >8ms: ${v.filter(x => x[1] > 8).map(x => `${(x[0] / 1000).toFixed(1)}s:${x[1].toFixed(0)}`).join(' ')}`); }
await b.close();
