/** W09 reference capture in the ORIGINAL 623 client (tools/ref-client.sh start). usage: bun tests/effects-ref.ts [case,...]  cases: ground, gfx. Shots: local/w09/ref-*.png */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
mkdirSync('local/w09', { recursive: true });
const cases = (process.argv[2] ?? 'ground,gfx').split(',');
const REF_URL = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const W = 1024, H = 768, CX = W / 2, CY = H / 2, sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: W, height: H } });
p.on('pageerror', e => console.log('pageerror', String(e).slice(0, 160)));
const shot = (n: string) => p.screenshot({ path: `local/w09/ref-${n}.png` });
await p.goto(REF_URL); await sleep(22000);
await p.mouse.click(CX, CY + 33); await sleep(3500);
await p.mouse.click(CX - 51, CY + 39); await sleep(10000);
await p.mouse.click(CX, CY + 55); await p.keyboard.type('refw09' + Math.floor(Math.random() * 1e4), { delay: 80 });
await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
await p.keyboard.press('Enter'); await sleep(10000);
await p.mouse.click(CX - 60, CY + 210); await sleep(10000);
const con = async (c: string) => { await p.keyboard.press('Backquote'); await sleep(300); await p.keyboard.type(c, { delay: 30 }); await p.keyboard.press('Enter'); await sleep(300); await p.keyboard.press('Backquote'); await sleep(900); };
await shot('world');
if (cases.includes('ground')) {
  await con('tele 3224 3199'); await sleep(4000); await shot('ground-pile');
  await con('tele 3217 3221'); await sleep(3000); await shot('ground-pile2');
}
if (cases.includes('drop')) {
  await con('tele 3222 3218'); await sleep(3000); await con('item 526 1'); await sleep(1500);
  // right-click the first inventory item (bones appended at the end of the starter kit) and take the Drop row
  const slot = (i: number) => [861 + (i % 4) * 41, 489 + Math.floor(i / 4) * 36 - 0] as const;
  const [sx, sy] = slot(0);
  await p.mouse.click(sx, sy, { button: 'right' }); await sleep(600); await shot('drop-menu');
  await p.mouse.click(sx + 10, sy + 28); await sleep(1500);   // second row = Drop
  await p.mouse.move(520, 300); await sleep(500); await shot('drop-after');
}
if (cases.includes('gfx')) {
  await con('tele 3222 3218'); await sleep(3000);
  for (const [i, c] of ['gfx 457 0', 'gfx 85 100', 'gfx 463 60'].entries()) { await con(c); for (let k = 0; k < 4; k++) { await sleep(150); await shot(`gfx${i}-${k}`); } await sleep(1500); }
}
await b.close();
