/**
 * Teleport hang / stall regression (WebKit): N sessions, each logs in and loops `--teleports` teleports back to back. Everything is polled from
 * outside, so a wedged page is a missing answer. For each session it reports ready times, scene-worker failures and whether worker builds
 * still run at the end. When the page or worker stops answering it saves macOS `sample`s of the content process to local/hang/.
 * usage: bun tests/teleport-loop.ts [url] [--sessions=5] [--teleports=20] [--query=&workers=1] [--mobile] [--label=x] [--extra=40]
 */
import { webkit, devices } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { loadavg } from 'node:os';
import { BASE, WEBKIT } from './helpers/login.ts';

const arg = (k: string, d: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const N = Number(arg('sessions', '5')), T = Number(arg('teleports', '20')), label = arg('label', 'run'), mobile = process.argv.includes('--mobile');
const TOUR: [string, number, number][] = [['lumbridge', 3222, 3222], ['varrock', 3213, 3424], ['camelot', 2757, 3477], ['edgeville', 3093, 3493], ['draynor', 3093, 3248], ['falador', 2964, 3378], ['ardougne', 2662, 3305], ['ge', 3165, 3487], ['canifis', 3493, 3485], ['alkharid', 3293, 3174]];
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const pids = () => Bun.spawnSync(['ps', '-axo', 'pid=,command=']).stdout.toString().split('\n').flatMap(l => { const r = /^\s*(\d+)\s+.*ms-playwright\/webkit.*com\.apple\.WebKit\.WebContent/.exec(l); return r ? [Number(r[1])] : []; });
class Hang extends Error {}
const within = <T>(ms: number, what: string, p: Promise<T>) => { let t: ReturnType<typeof setTimeout>; return Promise.race([p, new Promise<never>((_, rej) => { t = setTimeout(() => rej(new Hang(`${what}: no answer in ${ms} ms`)), ms); })]).finally(() => clearTimeout(t)); };
const all: number[] = []; let hangs = 0, workerFails = 0, dead = 0;
for (let i = 0; i < N; i++) {
  const others = new Set(pids()), b = await webkit.launch({ executablePath: WEBKIT }); let where = 'boot', fails: string[] = []; const times: number[] = [];
  const sample = (tag: string) => { mkdirSync('local/hang', { recursive: true }); for (const pid of pids().filter(p => !others.has(p))) Bun.spawnSync(['sample', String(pid), '2', '-file', `local/hang/${label}-${i}-${tag}-${pid}.txt`]); };
  try {
    const ctx = await b.newContext(mobile ? { ...devices['iPhone 17 Pro Max'] } : { viewport: { width: 1280, height: 800 } }), p = await ctx.newPage();
    p.on('console', m => { if (/scene worker|worker build|timed out|failed/.test(m.text())) fails.push(`${where}: ${m.text().slice(0, 300)}`); });
    const poll = async (what: string, f: (a: any) => unknown, a: unknown, ms: number, onWait?: (waited: number) => Promise<void>) => { const t0 = Date.now(); for (;;) { if (await within(15000, what, p.evaluate(f as any, a))) return Date.now() - t0; if (Date.now() - t0 > ms) return -1; await onWait?.(Date.now() - t0); await sleep(30); } };
    await within(60000, 'goto', p.goto(BASE + '?debug&directlogin=1&nosw' + arg('query', '')));
    if (await poll('boot', () => document.getElementById('status')?.textContent === 'ready' && !!(window as any).__login, 0, 60000) < 0) throw new Error('boot not reached');
    where = 'login'; await p.evaluate(n => (window as any).__login.onLoginRequest(n, 'secret12', 'world'), 'tl' + Math.floor(Math.random() * 1e8).toString(36));
    if (await poll('world', () => { const w = window as any; return w.__scene?.stats?.drawCalls > 0 && w.__stream?.missingNear(16) === 0; }, 0, 60000) < 0) throw new Error('world not reached');
    for (let k = 0; k < T; k++) {
      const [name, x, y] = TOUR[k % TOUR.length]; where = `tele ${k} ${name}`;
      const t0 = Date.now(); await within(15000, where, p.evaluate(([x, y]) => (window as any).__session.command(`tele ${x} ${y}`), [x, y] as const));
      await poll(where, ([x, y]) => { const me = (window as any).__session.world; return Math.abs(me.x - x) + Math.abs(me.y - y) < 4; }, [x, y], 20000); await sleep(50);
      let looked = false;
      const took = await poll(where, () => { const w = window as any; return !w.__view.scene.frozen && !w.__stream.missingNear(16); }, 0, 90000, async waited => {
        if (looked || waited < 6000) return; looked = true; // is the worker thread stuck, or waiting for data?
        const probe = await within(15000, 'probe', p.evaluate(async () => { const s = (window as any).__scene, t = performance.now(); const m = await s.pool?.memory(); return JSON.stringify({ answered: Math.round(performance.now() - t), slots: s.pool?.slots.map((x: any) => ({ busy: x.busy, tex: x.tex, broken: x.broken })), stream: (window as any).__stream.stats, worker: m?.map((x: any) => x && { raw: x.rawWaiting, own: x.own, store: x.store, stage: x.stage }) }); }));
        console.log(`  slow: ${where} ${waited} ms ${probe}`); sample(`slow${k}`);
      });
      const total = Date.now() - t0; times.push(took < 0 ? Infinity : total);
    }
    // one more place: do worker builds still happen?
    where = 'end'; const before = await p.evaluate(() => (window as any).__scene.workerStats.builds); await p.evaluate(() => (window as any).__session.command('tele 3222 3222')); await sleep(6000);
    const after = await within(15000, 'end', p.evaluate(() => (window as any).__scene.workerStats.builds)); if (after === before) { dead++; fails.push('no worker builds at the end'); }
  } catch (e) { if (e instanceof Hang) { hangs++; sample('hang'); } fails.push(`${e instanceof Hang ? 'HUNG' : 'ERROR'} in ${where}: ${(e as Error).message.split('\n')[0]}`); }
  workerFails += fails.filter(f => /scene worker/.test(f)).length; all.push(...times);
  const s = [...times].sort((a, b) => a - b);
  console.log(`session ${i + 1}/${N} (load ${loadavg()[0].toFixed(0)}): ${times.length}/${T} teleports, ready median ${s[s.length >> 1]} max ${s[s.length - 1]} ms${fails.length ? '\n  ' + fails.slice(0, 6).join('\n  ') : ''}`);
  const mine = pids().filter(p => !others.has(p)); await Promise.race([b.close().catch(() => {}), sleep(5000)]); for (const pid of mine) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
}
const s = all.sort((a, b) => a - b);
console.log(`${hangs || dead || workerFails ? 'FAIL' : 'PASS'} ${label}: hangs ${hangs}/${N}, worker failures ${workerFails}, sessions without worker at the end ${dead}; ${s.length} teleports median ${s[s.length >> 1]} p95 ${s[Math.floor(s.length * .95)]} max ${s[s.length - 1]} ms`);
process.exit(hangs || dead || workerFails ? 1 : 0);
