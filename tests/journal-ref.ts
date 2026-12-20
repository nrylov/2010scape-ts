/** Reference (ORIGINAL 623 client, tools/ref-client.sh, :59340): quest list / quest journal / achievement diary / skill guide.
 *  usage: bun tests/journal-ref.ts  (steps from env STEPS="x,y,wait,name;..." after login, canvas = page pixels) -> local/journal-ref/*.png */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { mkdirSync } from 'node:fs';
const OUT = 'local/journal-ref'; mkdirSync(OUT, { recursive: true });
const URL = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const W = 1024, H = 768, CX = W / 2, CY = H / 2, sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: W, height: H } });
await p.goto(URL); await sleep(22000);
await p.mouse.click(CX, CY + 33); await sleep(3500);             // Auto Setup
await p.mouse.click(CX - 51, CY + 39); await sleep(10000);       // keep display setting
await p.mouse.click(CX, CY + 55); await p.keyboard.type(process.env.REF_USER ?? 'refj' + Math.floor(Math.random() * 1e4), { delay: 80 });
await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
await p.keyboard.press('Enter'); await sleep(10000);
await p.mouse.click(CX - 60, CY + 210); await sleep(10000);      // Click Here To Play
await p.screenshot({ path: `${OUT}/00-world.png` });
for (const step of (process.env.STEPS ?? '618,748,1500,01-questtab').split(';')) {
  const [x, y, wait, name] = step.split(',');
  await p.mouse.click(Number(x), Number(y)); await sleep(Number(wait));
  if (name) await p.screenshot({ path: `${OUT}/${name}.png` });
}
await b.close();
