/** Minimap parity: log into the reference client (:59340) and ours at 1024x768, save the minimap area crops -> local/minimap/{ref,ours}.png */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const W = 1024, H = 768, CX = W / 2, CY = H / 2, which = process.argv[2] ?? 'both';
mkdirSync('local/minimap', { recursive: true });
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const clip = { x: W - 220, y: 0, width: 220, height: 200 };
if (which !== 'ours') {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  await p.goto('http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310'); await sleep(22000);
  await p.mouse.click(CX, CY + 33); await sleep(3500); await p.mouse.click(CX - 51, CY + 39); await sleep(10000);
  await p.mouse.click(CX, CY + 55); await p.keyboard.type('mmref' + Math.floor(Math.random() * 1e4), { delay: 80 });
  await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
  await p.keyboard.press('Enter'); await sleep(10000); await p.mouse.click(CX - 60, CY + 210); await sleep(12000);
  await p.screenshot({ path: 'local/minimap/ref-full.png' }); await p.screenshot({ path: 'local/minimap/ref.png', clip }); await p.close();
}
if (which !== 'ref') {
  const p = await b.newPage({ viewport: { width: W, height: H } });
  await p.goto('http://127.0.0.1:59331/?debug&directlogin=1&quality=high'); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await sleep(3000);
  await p.mouse.click(CX, 454 * H / 800); await p.keyboard.type('mmours' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
  await p.mouse.click(CX, 549 * H / 800); await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 60000 }); await sleep(8000);
  await p.screenshot({ path: 'local/minimap/ours-full.png' }); await p.screenshot({ path: 'local/minimap/ours.png', clip }); await p.close();
}
await b.close();
