/** WebKit check of the animated login scene: 3 shots >10 s apart. usage: bun tests/login-scene.ts [url] [outPrefix] */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';

const url = process.argv[2] ?? 'http://127.0.0.1:59331/';
const prefix = process.argv[3] ?? 'local/login-scene';
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const browser = await webkit.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
page.on('pageerror', e => errors.push(String(e))); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
await page.goto(url + '?debug');
await page.waitForFunction(() => (document.getElementById('status')!.textContent ?? '') === 'ready' || (window as any).__bootError, null, { timeout: 60000 });
for (let i = 0; i < 3; i++) {
  await page.waitForTimeout(i === 0 ? 3000 : 12500);
  await page.screenshot({ path: `${prefix}-${i}.png` });
  console.log('shot', `${prefix}-${i}.png`);
}
console.log('errors', errors);
await browser.close();
if (errors.length) process.exit(1);
