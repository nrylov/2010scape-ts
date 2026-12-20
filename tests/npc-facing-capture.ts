/** Captures the NPC info packets the scratch server sends right after login (Lumbridge) into local/npc-info-capture.json. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
await p.addInitScript(() => { (window as any).__cap = []; });
await p.goto('http://127.0.0.1:59331/?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(800);
await p.mouse.click(512, 308); await p.keyboard.type('face' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.waitForFunction(() => (window as any).__session, null, { timeout: 5000 }).catch(() => {});
await p.evaluate(() => { const hook = () => { const s = (window as any).__session; if (!s) return setTimeout(hook, 5); const w = s.world, o = w.apply.bind(w); w.apply = (op: number, body: Uint8Array) => { if (op === 112) (window as any).__cap.push({ op, x: w.x, y: w.y, hex: Array.from(body) }); return o(op, body); }; }; hook(); });
await p.mouse.click(512, 401);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 }).catch(async e => { console.log('status', await p.evaluate(() => document.getElementById('status')!.textContent)); await p.screenshot({ path: 'local/npc-cap-fail.png' }); throw e; });
await p.waitForTimeout(4000);
const cap = await p.evaluate(() => (window as any).__cap);
await Bun.write('local/npc-info-capture.json', JSON.stringify(cap));
console.log(cap.length, 'packets', cap.slice(0, 2).map((c: any) => [c.x, c.y, c.hex.length]));
await b.close();
