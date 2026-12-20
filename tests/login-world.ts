/** WebKit: log in through the real login screen and wait for the world HUD. usage: bun tests/login-world.ts */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(1000);
const user = 'demo' + Math.floor(Math.random() * 1e4);
await p.mouse.click(512, 438); await p.keyboard.type(user); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world' || /error|failed/i.test((window as any).__session?.error ?? ''), null, { timeout: 30000 }).catch(() => {});
await p.waitForTimeout(9000);
await p.screenshot({ path: 'local/world-webkit.png' });
console.log('status', await p.evaluate(() => document.getElementById('status')!.textContent), 'session', await p.evaluate(() => { const s = (window as any).__session; return s && { status: s.status, error: s.error, x: s.world.x, y: s.world.y }; }), 'errors', errors);
await b.close();
