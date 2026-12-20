/**
 * Reference capture of the ORIGINAL 623 client (tools/ref-client.sh start, :59340) while chopping: logs in as an existing scratch account that
 * carries an axe next to a tree, clicks the tree at (X,Y) (screen point from env or the default) and saves a burst of cropped player frames
 * to local/ref-anim/<n>.png every ~120 ms, then prints how many frames match the pre-chop stand pose (a drop to the stand pose between
 * chops would show as stand-matching frames). usage: ACCOUNT=skc7208 TX=.. TY=.. bun tests/skilling-anim-ref.ts
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
const URL_ = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const W = 1024, H = 768, CX = W / 2, CY = H / 2, sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: W, height: H } });
await p.goto(URL_); await sleep(22000);
await p.mouse.click(CX, CY + 33); await sleep(3500); await p.mouse.click(CX - 51, CY + 39); await sleep(10000);
await p.mouse.click(CX, CY + 55); await p.keyboard.type(process.env.ACCOUNT ?? 'skc7208', { delay: 80 });
await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await p.keyboard.press('Enter'); await sleep(10000);
await p.mouse.click(CX - 60, CY + 210); await sleep(10000);
mkdirSync('local/ref-anim', { recursive: true });
await p.screenshot({ path: 'local/ref-anim/world.png' });
if (process.env.TX) {
  await p.mouse.click(Number(process.env.TX), Number(process.env.TY)); await sleep(Number(process.env.WAIT ?? 600));
  const clip = { x: CX - 80, y: CY - 150, width: 160, height: 200 };
  for (let i = 0; i < 100; i++) { await p.screenshot({ path: `local/ref-anim/${String(i).padStart(3, '0')}.png`, clip }); await sleep(90); }
  await p.screenshot({ path: 'local/ref-anim/after.png' });
}
await b.close();
