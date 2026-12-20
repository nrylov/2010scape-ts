/** WebKit login check for the official instance: boots the client over HTTPS, logs in through the real UI and waits for the first world frame.
 *  usage: bun tools/official-check.ts https://<ip>:8460/ [ignore]
 *  Playwright's WebKit does not use the macOS keychain, so the local CA is not trusted there: pass `ignore` (ignoreHTTPSErrors). Validate TLS itself with
 *  `curl --cacert ~/.lan-tls/ca.pem`. */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
const base = process.argv[2]; const ignore = process.argv[3] === 'ignore';
if (!base) throw new Error('usage: bun tools/official-check.ts https://host:port/ [ignore]');
const b = await webkit.launch({ executablePath: process.env.WEBKIT ?? `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const p = await (await b.newContext({ viewport: { width: 1024, height: 768 }, ignoreHTTPSErrors: ignore })).newPage();
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
await p.goto(base + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
console.log('secure context', await p.evaluate(() => isSecureContext), await p.evaluate(() => location.origin));
await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 60000 });
// The game frame is the widest canvas (plugin sidebar icon canvases appear later and are tiny).
const r = await p.evaluate(() => { const cs = [...document.querySelectorAll('canvas')].map(c => c.getBoundingClientRect()).filter(x => x.width > 400); const x = cs[cs.length - 1]; return { x: x.left, y: x.top, w: x.width, h: x.height }; });
const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
await p.mouse.click(cx, cy + 56); await p.keyboard.type('off' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12'); await p.mouse.click(cx, cy + 149);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 120000 });
await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 120000 });
await p.waitForTimeout(2000);
await p.screenshot({ path: 'local/official-world.png' });
console.log(`${errors.length ? 'FAIL' : 'PASS'} in world, drawCalls ${await p.evaluate(() => (window as any).__scene?.stats?.drawCalls)}, ${errors.length} console/page errors ${errors.slice(0, 3).join(' | ')}`);
await b.close();
process.exit(errors.length ? 1 : 0);
