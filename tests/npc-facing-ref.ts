/** Reference (original 623 client :59340) screenshot of the Lumbridge Sage / Doomsayer. usage: bun tests/npc-facing-ref.ts -> local/npc-facing/ref-*.png */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
const OUT = 'local/npc-facing'; mkdirSync(OUT, { recursive: true });
const URL = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const W = 1024, H = 768, CX = W / 2, CY = H / 2, sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: W, height: H } });
await p.goto(URL); await sleep(22000);
await p.mouse.click(CX, CY + 33); await sleep(3500);
await p.mouse.click(CX - 51, CY + 39); await sleep(10000);
await p.mouse.click(CX, CY + 55); await p.keyboard.type('reff' + Math.floor(Math.random() * 1e4), { delay: 80 });
await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
await p.keyboard.press('Enter'); await sleep(10000);
await p.mouse.click(CX - 60, CY + 210); await sleep(10000);
const cmd = async (c: string) => { await p.keyboard.press('Backquote'); await sleep(500); await p.keyboard.type(c, { delay: 60 }); await p.keyboard.press('Enter'); await sleep(800); await p.keyboard.press('Backquote'); await sleep(500); };
for (const [name, x, y] of [['sage', 3238, 3216], ['doom', 3237, 3224]] as const) {
  await cmd(`tele ${x} ${y}`); await sleep(5000);
  for (let i = 0; i < 6; i++) { await p.mouse.move(CX, CY); await p.mouse.wheel(0, 200); await sleep(100); }
  await p.screenshot({ path: `${OUT}/ref-${name}.png` });
}
await b.close();
