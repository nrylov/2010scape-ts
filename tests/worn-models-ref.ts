/**
 * Reference capture of worn items in the ORIGINAL 623 client (tools/ref-client.sh start, :59340): master, spawn each item, wield it
 * from inventory slot 0, crop the player. usage: bun tests/worn-models-ref.ts name:itemId ...   -> local/worn/ref-<name>.png
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
mkdirSync('local/worn', { recursive: true });
const items = process.argv.slice(2).map(a => a.split(':'));
const REF_URL = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const W = 1024, H = 768, CX = W / 2, CY = H / 2, sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: W, height: H } });
await p.goto(REF_URL); await sleep(22000);
await p.mouse.click(CX, CY + 33); await sleep(3500);
await p.mouse.click(CX - 51, CY + 39); await sleep(10000);
await p.mouse.click(CX, CY + 55); await p.keyboard.type('refwm' + Math.floor(Math.random() * 1e4), { delay: 80 });
await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
await p.keyboard.press('Enter'); await sleep(10000);
await p.mouse.click(CX - 60, CY + 210); await sleep(10000);
const con = async (c: string) => { await p.keyboard.press('Backquote'); await sleep(300); await p.keyboard.type(c, { delay: 30 }); await p.keyboard.press('Enter'); await sleep(300); await p.keyboard.press('Backquote'); await sleep(900); };
await con('master'); await con('empty');
await con('tele 3235 3222'); await sleep(4000);
await p.screenshot({ path: 'local/worn/ref-setup.png' });
for (const [name, id] of items) {
  await con('empty'); await con(`item ${id} 1`); await sleep(800);
  await p.mouse.click(861, 489); await sleep(2500);
  await p.mouse.move(100, 100); await sleep(300);
  await p.screenshot({ path: `local/worn/ref-${name}.png` });
  console.log('ref', name, id);
}
await b.close();
