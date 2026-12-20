/** W04: original 623 client screenshots of an account for icon comparison. usage: bun tests/media-ref.ts <user-with-prepared-save> [tab=4] -> local/w04/ref-<tab>.png */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const REF_URL = process.env.REF_URL ?? 'http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310';
const user = process.argv[2]!, tab = Number(process.argv[3] ?? 4);
const W = 1024, H = 768, CX = W / 2, CY = H / 2, sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: W, height: H } });
await p.goto(REF_URL); await sleep(22000);
await p.mouse.click(CX, CY + 33); await sleep(3500);
await p.mouse.click(CX - 51, CY + 39); await sleep(10000);
await p.mouse.click(CX, CY + 55); await p.keyboard.type(user, { delay: 80 });
await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
await p.keyboard.press('Enter'); await sleep(10000);
await p.mouse.click(CX - 60, CY + 210); await sleep(10000);
const tabsX = [559, 589, 618, 648, 679, 708, 738, 768, 798, 828, 858, 888, 918, 948, 977, 1008];
if (tab >= 0) { await p.mouse.click(tabsX[tab], 748); await sleep(3000); }
await p.screenshot({ path: `local/w04/ref-${tab}.png` });
await b.close();
