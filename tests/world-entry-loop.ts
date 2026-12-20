/**
 * World-entry regression: logs in N times (default 10), each in a fresh browser context (cold IndexedDB) or, with WARM=1, in one shared
 * context (warm store), and requires the 3D world to draw (drawCalls > 0) within DEADLINE_MS (default 25 s) of the Log In click every time,
 * with no 'Invalid ... container' diagnostics. On a failure it dumps the stream / scene-worker state. usage:
 *   bun tests/world-entry-loop.ts [url] [extra query]     env: N, WARM, DEADLINE_MS
 */
import { webkit, type BrowserContext } from 'playwright-core';
import { homedir } from 'node:os';
import { fillLogin } from './login-helper.ts';

const url = (process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1' + (process.argv[3] ?? '');
const N = Number(process.env.N ?? 10), DEADLINE = Number(process.env.DEADLINE_MS ?? 25000);
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
let shared: BrowserContext | undefined;
let fails = 0;
const times: number[] = [];
/** harness steps get their own wall-clock limits: a WebKit/driver stall is reported as such, not waited out */
const within = <T>(ms: number, what: string, p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${what}: no answer from WebKit in ${ms} ms`)), ms))]);
for (let i = 0; i < N; i++) {
  try {
  const ctx = await within(30000, 'new context', process.env.WARM ? Promise.resolve(shared ??= await b.newContext({ viewport: { width: 1024, height: 768 } })) : b.newContext({ viewport: { width: 1024, height: 768 } }));
  const p = await within(30000, 'new page', ctx.newPage());
  const errs: string[] = [];
  p.on('pageerror', e => errs.push(String(e).slice(0, 200)));
  p.on('console', m => { if (m.type() === 'error' || /scene worker|worker build/.test(m.text())) errs.push(m.text().slice(0, 200)); });
  await within(60000, 'goto', p.goto(url));
  await within(70000, 'title ready', p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 }));
  const click = await within(30000, 'fill login', fillLogin(p, 'loop' + Math.floor(Math.random() * 1e6)));
  const t0 = Date.now();
  await within(30000, 'click', click());
  const ok = await within(DEADLINE + 10000, 'world draw', p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: DEADLINE }).then(() => true, () => false));
  const ms = Date.now() - t0;
  const st = await within(20000, 'state', p.evaluate(() => { const w = window as any, s = w.__scene, pl = s?.pool;
    return { status: document.getElementById('status')?.textContent, stream: w.__stream?.stats && { ...w.__stream.stats, window: w.__stream.stats.window.length }, diag: s?.data?.diagnostics?.filter((d: string) => /container|Invalid/.test(d)),
      ws: s?.workerStats, pool: pl && { pending: pl.pending.length, waits: pl.waits.size, tex: pl.texWaits.size, slots: pl.slots.map((x: any) => `${x.busy}/${x.tex}/${x.broken ? 'X' : x.alive ? 'ok' : '?'}`).join(' ') }, js5: w.__js5?.stats }; }));
  const bad = !ok || (st.diag?.length ?? 0) > 0;
  if (bad) fails++; else times.push(ms);
  console.log(`entry ${i + 1}/${N}: ${ok ? `drawn after ${ms} ms` : `NOT DRAWN after ${ms} ms`}${bad ? ' ' + JSON.stringify(st) : ''}${errs.length ? ' errors: ' + [...errs.filter(e => /probe/.test(e)), ...errs.filter(e => !/probe/.test(e))].slice(0, 6).join(' | ') : ''}`);
  await within(20000, 'close', p.close()); if (!process.env.WARM) await within(20000, 'context close', ctx.close());
  } catch (e) {
    fails++; console.log(`entry ${i + 1}/${N}: HARNESS ${(e as Error).message}`);
    // SAMPLE=1: stack samples of the WebKit content processes while the page does not answer (macOS `sample`)
    if (process.env.SAMPLE) { const { execSync } = await import('node:child_process'); try { execSync(`mkdir -p local/hang; for p in $(pgrep -f WebContent.Development); do sample $p 3 -file local/hang/sample-${i}-$p.txt >/dev/null 2>&1; done`); console.log('  samples in local/hang/'); } catch { /* best effort */ } }
  }
}
await b.close();
times.sort((a, b) => a - b);
console.log(`${N - fails}/${N} entries drawn; median ${times[times.length >> 1] ?? -1} ms, max ${times[times.length - 1] ?? -1} ms ${fails ? 'FAIL' : 'PASS'}`);
process.exit(fails ? 1 : 0);
