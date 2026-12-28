/**
 * WebKit regression: cache gzip decoding (src/cache/container.ts) under garbage-collection pressure must never wedge the thread. WebKit's
 * ReadableStreamDefaultReader.releaseLock() deadlocks with the collector (docs/RENDERER.md, "WebKit hang"). Needs no server.
 * usage: bun tests/gzip-gc-hang.ts [--old] [--n=6] [--ms=15000]     --old runs the former code, to show that the test still catches the bug
 */
import { webkit } from 'playwright-core';
import { WEBKIT } from './helpers/login.ts';
const arg = (k: string, d: number) => Number(process.argv.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d);
const old = process.argv.includes('--old'), N = arg('n', 6), ms = arg('ms', 15000);
const built = await Bun.build({ entrypoints: [new URL('../src/cache/container.ts', import.meta.url).pathname], target: 'browser', format: 'esm' });
const worker = `${(await built.outputs[0].text()).replace(/export\s*\{[^}]*\};?/g, '')}
const former = async (raw, n) => { const s = new ReadableStream({ start(c) { c.enqueue(raw.slice(9)); c.close(); } }).pipeThrough(new DecompressionStream('gzip')), r = s.getReader(), out = new Uint8Array(n); let at = 0;
  try { for (;;) { const { value, done } = await r.read(); if (done) break; out.set(value, at); at += value.length; } } finally { r.releaseLock(); } return out; };
onmessage = async e => {
  const plain = new Uint8Array(6000).map((_, i) => (i * 7919) >> 5), z = new Uint8Array(await new Response(new Blob([plain]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  const raw = new Uint8Array(9 + z.length), v = new DataView(raw.buffer); raw[0] = 2; v.setUint32(1, z.length); v.setUint32(5, plain.length); raw.set(z, 9);
  const keep = []; let n = 0, last = 0;
  for (;;) {
    const list = await Promise.all(Array.from({ length: 16 }, () => e.data ? former(raw, plain.length) : decodeContainer(raw)));
    for (const out of list) if (out.length !== plain.length || out[4321] !== plain[4321]) throw new Error('wrong output');
    n += 16; keep.push(Array.from({ length: 3000 }, (_, i) => ({ i, a: [i] }))); if (keep.length > 20) keep.shift(); // objects for the collector to mark
    if (performance.now() - last > 100) { last = performance.now(); postMessage(n); await new Promise(r => setTimeout(r)); }
  }
};`;
interface Result { n: number; stuckAt?: number; error?: string }
const srv = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: q => q.url.endsWith('/w.js') ? new Response(worker, { headers: { 'content-type': 'text/javascript' } }) : new Response('<!doctype html><title>t</title>', { headers: { 'content-type': 'text/html' } }) });
let hung = 0, failed = 0, decodes = 0;
for (let i = 0; i < N; i++) {
  const b = await webkit.launch({ executablePath: WEBKIT }), p = await b.newPage(); await p.goto(srv.url.href);
  const run = p.evaluate(({ old, ms }) => new Promise<Result>(done => {
    const w = new Worker('/w.js'), t0 = performance.now(); let n = 0, seen = t0;
    w.onmessage = e => { n = e.data; seen = performance.now(); }; w.onerror = e => done({ n, error: e.message }); w.postMessage(old);
    const t = setInterval(() => { const now = performance.now(); if (now - seen > 5000) { clearInterval(t); done({ n, stuckAt: Math.round(seen - t0) }); } else if (now - t0 > ms) { clearInterval(t); done({ n }); } }, 200);
  }), { old, ms });
  const r: Result = await Promise.race<Result>([run.catch(e => ({ n: 0, error: String(e) })), new Promise<Result>(r => setTimeout(() => r({ n: 0, stuckAt: -1 }), ms + 10000))]);
  decodes += r.n; if (r.stuckAt !== undefined) hung++; if (r.error) failed++;
  console.log(`run ${i + 1}/${N}: ${r.error ? `ERROR ${r.error}` : r.stuckAt === undefined ? `ok, ${r.n} decodes` : `HUNG after ${r.stuckAt} ms, ${r.n} decodes`}`);
  await Promise.race([b.close().catch(() => {}), new Promise(r => setTimeout(r, 5000))]);
}
console.log(`${hung || failed ? 'FAIL' : 'PASS'} gzip under GC (${old ? 'former code' : 'current code'}): ${hung}/${N} hung, ${failed} errors, ${decodes} decodes`);
srv.stop(true); process.exit(hung || failed ? 1 : 0);
