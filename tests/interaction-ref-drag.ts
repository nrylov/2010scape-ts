/** Reference client experiment: does a native inventory drag (slot 0 onto slot 1) survive the server's swap handler? usage: bun tests/interaction-ref-drag.ts */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
const name = 'refdrag' + Math.floor(Math.random() * 1e4);
const d = JSON.parse(readFileSync('local/data/players/menutgt.json', 'utf8')); d.name = name; d.rights = 2; d.x = 3222; d.y = 3218; d.plane = 0;
writeFileSync(`local/data/players/${name}.json`, JSON.stringify(d));
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms)), CX = 512, CY = 384;
await p.goto('http://127.0.0.1:59340/play?ip=127.0.0.1&port=59310'); await sleep(22000);
await p.mouse.click(CX, CY + 33); await sleep(3500);
await p.mouse.click(CX - 51, CY + 39); await sleep(10000);
await p.mouse.click(CX, CY + 55); await p.keyboard.type(name, { delay: 80 });
await p.keyboard.press('Tab'); await p.keyboard.type('secret12', { delay: 80 }); await sleep(300);
await p.keyboard.press('Enter'); await sleep(10000);
await p.mouse.click(CX - 60, CY + 210); await sleep(10000);
const tabsX = [559, 589, 618, 648, 679, 708, 738, 768, 798, 828, 858, 888, 918, 948, 977, 1008];
await sleep(500);
await p.screenshot({ path: 'local/interaction-ref-inv0.png' });
await p.mouse.move(862, 490); await p.mouse.down();
for (let i = 1; i <= 10; i++) { await p.mouse.move(862 + 41 * i / 10, 490); await sleep(60); }
await p.screenshot({ path: 'local/interaction-ref-inv1-dragging.png', clip: { x: 820, y: 455, width: 204, height: 270 } });
await p.mouse.up(); await sleep(300);
await p.screenshot({ path: 'local/interaction-ref-inv2-dropped.png', clip: { x: 820, y: 455, width: 204, height: 270 } });
await sleep(3000);
await p.screenshot({ path: 'local/interaction-ref-inv3-settled.png', clip: { x: 820, y: 455, width: 204, height: 270 } });
await b.close();
