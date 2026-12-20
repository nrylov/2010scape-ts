/** First-seconds screenshots of the login screen. usage: bun tests/login-early.ts [url] [outprefix] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
const pre = process.argv[3] ?? 'local/shots/login-early';
const t0 = Date.now();
p.goto(process.argv[2] ?? 'http://127.0.0.1:59331/').catch(() => {});
for (const t of [200, 400, 700, 1000, 1500, 2000, 3000, 5000]) {
  const wait = t - (Date.now() - t0); if (wait > 0) await new Promise(r => setTimeout(r, wait));
  await p.screenshot({ path: `${pre}-${t}.png` }).catch(() => {});
}
await b.close();
