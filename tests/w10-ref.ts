/** W10 reference captures of the ORIGINAL client: login, optional console teleport (backtick console, rights permitting), camera held up/down, screenshots.
 *  usage: bun tests/w10-ref.ts <outPrefix> [tele "x y"] [pitch=up|down:ms] ...  e.g. bun tests/w10-ref.ts local/w10/ref-a "tele 3222 3218" up:2500 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const REF = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const [out, ...steps] = process.argv.slice(2); const W = 1024, H = 768, CX = W / 2, CY = H / 2;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: W, height: H } });
await p.goto(REF); await sleep(22000);
await p.mouse.click(CX, CY + 33); await sleep(3500);
await p.mouse.click(CX - 51, CY + 39); await sleep(6000);
await p.mouse.click(CX, CY + 55); await p.keyboard.type('w10ref' + Math.floor(Math.random() * 1e4), { delay: 80 });
await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await p.keyboard.press('Enter'); await sleep(10000);
await p.mouse.click(CX - 60, CY + 210); await sleep(12000);
let n = 0;
await p.screenshot({ path: `${out}-${n++}.png` });
for (const s of steps) {
  if (s.startsWith('tele ')) { await p.keyboard.press('Backquote'); await sleep(500); await p.keyboard.type(s, { delay: 60 }); await p.keyboard.press('Enter'); await sleep(500); await p.keyboard.press('Backquote'); await sleep(9000); }
  else if (/^(up|down|left|right):\d+$/.test(s)) { const [k, ms] = s.split(':'); const key = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' }[k]!; await p.keyboard.down(key); await sleep(Number(ms)); await p.keyboard.up(key); await sleep(800); }
  else if (s.startsWith('wait:')) await sleep(Number(s.slice(5)));
  await p.screenshot({ path: `${out}-${n++}.png` });
}
await b.close();
