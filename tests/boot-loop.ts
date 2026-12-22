/**
 * WebKit hang regression: boots the client N times in fresh persistent profiles (OPFS store active, unlike ephemeral contexts) and enters the
 * world, requiring every page to keep answering. Two worker VMs beside the page can deadlock JavaScriptCore's garbage collector for good
 * (JITWorklist::suspendAllThreads, see src/workers/pool.ts), so on WebKit the storage and scene work must share one worker.
 * usage: bun tests/boot-loop.ts --dist=<built client> --relay=127.0.0.1:59820 [--port=59840] [--n=10] [--rtt=20] [--query=]
 */
import { webkit } from 'playwright-core';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WEBKIT } from './helpers/login.ts';
import { serveWithLatency } from './helpers/latency-server.ts';

const arg = (k: string, d: string) => process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const N = Number(arg('n', '10')), port = Number(arg('port', '59840'));
const srv = serveWithLatency({ dist: arg('dist', 'dist'), relay: arg('relay', '127.0.0.1:59820'), port, rtt: Number(arg('rtt', '20')) });
const within = <T>(ms: number, what: string, p: Promise<T>) => Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${what}: no answer in ${ms} ms`)), ms))]);
let hung = 0;
for (let i = 0; i < N; i++) {
  const profile = mkdtempSync(join(tmpdir(), 'boot-loop-')), t0 = Date.now(); let phase = 'launch';
  const ctx = await webkit.launchPersistentContext(profile, { executablePath: WEBKIT, viewport: { width: 1024, height: 768 } });
  try {
    const p = await ctx.newPage(); let failed = ''; p.on('console', m => { if (/worker (build )?(timed out|did not start|failed)|scene worker build/.test(m.text())) failed ||= m.text(); });
    phase = 'boot'; await p.goto(`http://127.0.0.1:${port}/?debug&nosw&clearcache=1${arg('query', '')}`);
    // polled from here, so a wedged page is a missing answer rather than a page-side timeout
    const poll = async (what: string, f: () => unknown, ms: number) => { const end = Date.now() + ms; for (;;) { if (await within(12000, what, p.evaluate(f))) return; if (Date.now() > end) throw new Error(`${what}: not reached in ${ms} ms`); await new Promise(r => setTimeout(r, 200)); } };
    await poll('boot', () => document.getElementById('status')?.textContent?.startsWith('ready'), 40000);
    const ready = Date.now() - t0; phase = 'world';
    await within(12000, 'login', p.evaluate(n => (window as any).__login.onLoginRequest(n, 'secret12', 'world'), 'bl' + Math.floor(Math.random() * 1e8).toString(36)));
    await poll('world', () => (window as any).__scene?.stats?.drawCalls > 0 && (window as any).__stream?.missingNear() === 0, 40000);
    await p.waitForTimeout(3000); await within(12000, 'idle', p.evaluate(() => 1));
    if (failed) throw new Error(failed);
    console.log(`boot ${i + 1}/${N}: ready ${ready} ms, world ${Date.now() - t0 - 3000} ms`);
  } catch (e) { hung++; console.log(`boot ${i + 1}/${N}: HUNG in ${phase}: ${(e as Error).message.split('\n')[0]}`); }
  await Promise.race([ctx.close().catch(() => {}), new Promise(r => setTimeout(r, 5000))]);
  Bun.spawnSync(['pkill', '-f', `user-data-dir=${profile}`]); try { rmSync(profile, { recursive: true, force: true }); } catch { /* still open */ }
}
console.log(`${hung ? 'FAIL' : 'PASS'} ${N - hung}/${N} boots completed`);
srv.stop(true); process.exit(hung ? 1 : 0);
