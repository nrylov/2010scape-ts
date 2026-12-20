/** Side-by-side minimap crops at several places: reference client (:59340) vs ours -> local/minimap/place-<n>-{ref,ours}.png. usage: bun tests/minimap-places.ts [which=both] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const W = 1024, H = 768, CX = W / 2, CY = H / 2, which = process.argv[2] ?? 'both';
const places: [string, number, number][] = [['lumb', 3238, 3226], ['draynor', 3093, 3248], ['varrock', 3213, 3424]];
mkdirSync('local/minimap', { recursive: true });
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const tele = async (p: any, x: number, y: number) => { await p.keyboard.press('Backquote'); await sleep(500); await p.keyboard.type(`tele ${x} ${y}`); await p.keyboard.press('Enter'); await sleep(500); await p.keyboard.press('Backquote'); await sleep(7000); };
if (which !== 'ours') {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  await p.goto('http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310'); await sleep(22000);
  await p.mouse.click(CX, CY + 33); await sleep(3500); await p.mouse.click(CX - 51, CY + 39); await sleep(10000);
  await p.mouse.click(CX, CY + 55); await p.keyboard.type('mmref' + Math.floor(Math.random() * 1e4), { delay: 80 });
  await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
  await p.keyboard.press('Enter'); await sleep(10000); await p.mouse.click(CX - 60, CY + 210); await sleep(12000);
  for (const [n, x, y] of places) { await tele(p, x, y); await p.screenshot({ path: `local/minimap/place-${n}-ref.png`, clip: { x: W - 172, y: 0, width: 172, height: 172 } }); }
  await p.close();
}
if (which !== 'ref') {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  await p.goto('http://127.0.0.1:59331/?debug&directlogin=1&quality=high'); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await sleep(6000);
  await p.mouse.click(CX, 308); await p.keyboard.type('mmours' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.mouse.click(CX, 401); await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 }); await sleep(6000);
  for (const [n, x, y] of places) { await tele(p, x, y); await p.screenshot({ path: `local/minimap/place-${n}-ours.png`, clip: { x: 672, y: 0, width: 172, height: 172 } }); }
  await p.close();
}
await b.close();
