/**
 * Serial WebKit flow runner. usage: bun tools/run-flows.ts [--set core|full] [name...]
 * Each flow (tests/<name>.ts) runs as its own process with a timeout; verdict = exit code 0, at least one PASS line, no FAIL line.
 * Never starts the demo stack; fails fast if the preview (BASE, default http://127.0.0.1:59331/) is down.
 */
import { CORE, FULL } from './flow-sets.ts';
const args = process.argv.slice(2);
const si = args.indexOf('--set'); const set = si >= 0 ? args.splice(si, 2)[1] : 'core';
const names = args.length ? args : set === 'full' ? FULL : CORE;
const base = process.env.BASE ?? 'http://127.0.0.1:59331/';
try { const r = await fetch(base); if (!r.ok) throw new Error(String(r.status)); } catch (e) { console.log(`FAIL stack not reachable at ${base} (${e}); start it with tools/demo.sh`); process.exit(2); }
const rows: { name: string; verdict: string; secs: number; note: string }[] = [];
for (const spec of names) {
  const [head, ...extra] = spec.split(' '); const [name, tmo] = head.split(':'); const limit = Number(tmo ?? 240);
  let attempt = 0, verdict = '', note = '', t0 = Date.now(), out = '';
  while (attempt++ < 2) {   // one retry: another worker may be rebuilding dist mid-run
    t0 = Date.now(); out = '';
    const proc = Bun.spawn(['bun', `tests/${name}.ts`, base, ...extra], { stdout: 'pipe', stderr: 'pipe', env: process.env });
    const timer = setTimeout(() => proc.kill(), limit * 1000);
    const [o, e] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    const code = await proc.exited; clearTimeout(timer);
    out = o + e;
    const fails = out.split('\n').filter(l => /^FAIL/.test(l)), passes = out.split('\n').filter(l => /^PASS/.test(l)).length;
    if (code === 0 && !fails.length && passes) { verdict = 'PASS'; note = `${passes} checks`; break; }
    verdict = !passes && !fails.length && code === 0 ? 'NOCHECK' : 'FAIL';
    note = fails.filter(f => !f.includes('summary')).slice(0, 2).join(' / ') || out.trim().split('\n').slice(-2).join(' / ');
    note = `exit ${code}: ${note}`.slice(0, 220);
  }
  rows.push({ name: spec, verdict, secs: Math.round((Date.now() - t0) / 1000), note });
  console.log(`${verdict === 'PASS' ? 'PASS' : 'FAIL'} flow ${name} [${verdict}] ${rows.at(-1)!.secs}s ${note}`);
}
const bad = rows.filter(r => r.verdict !== 'PASS');
console.log(`\n${bad.length ? 'FAIL' : 'PASS'} ${rows.length - bad.length}/${rows.length} flows passed${bad.length ? ': failing = ' + bad.map(r => r.name).join(', ') : ''}`);
process.exit(bad.length ? 1 : 0);
