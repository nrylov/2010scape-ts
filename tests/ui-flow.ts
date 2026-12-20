/** WebKit: chat input + every side tab through the native interfaces. usage: bun tests/ui-flow.ts [baseUrl] */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [], packets: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => (m.type() === 'error' || m.type() === 'warning') && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 438); await p.keyboard.type('chat' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(4000);
await p.keyboard.press('Enter'); await p.keyboard.type('hello world'); await p.waitForTimeout(300);
await p.screenshot({ path: 'local/ui-1-typing.png', clip: { x: 0, y: 500, width: 700, height: 200 } });
await p.keyboard.press('Enter'); await p.waitForTimeout(1500);
await p.screenshot({ path: 'local/ui-2-sent.png', clip: { x: 0, y: 500, width: 700, height: 200 } });
// side tabs: top row y=298, bottom row y=697
const tabsX = [718, 758, 798, 838, 878, 918, 958, 998];
for (const [row, y] of [['top', 298], ['bottom', 697]] as const) for (const [i, x] of tabsX.entries()) {
  await p.mouse.click(x, y); await p.waitForTimeout(500);
  await p.screenshot({ path: `local/ui-tab-${row}-${i}.png`, clip: { x: 696, y: 310, width: 328, height: 380 } });
}
console.log(JSON.stringify({ errors: [...new Set(errors)] }, null, 1));
await b.close();
