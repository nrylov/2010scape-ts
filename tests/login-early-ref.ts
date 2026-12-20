/** Early frames of the ORIGINAL 623 client (ref host 59340, read-only). usage: bun tests/login-early-ref.ts [outprefix] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const pre = process.argv[2] ?? 'local/shots/ref-early';
const t0 = Date.now();
p.goto('http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310').catch(() => {});
for (let t = 1000; t <= 40000; t += t < 10000 ? 1000 : 3000) {
  const wait = t - (Date.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  await p.screenshot({ path: `${pre}-${String(t).padStart(5, '0')}.png` }).catch(() => {});
}
await b.close();
