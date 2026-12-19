/** WebKit check of the login screen. usage: bun tests/login-screen.ts [url] [out.png]
 *  Uses the locally installed Playwright WebKit build (no download). */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';

const url = process.argv[2] ?? 'http://127.0.0.1:59330/';
const out = process.argv[3] ?? 'local/login-webkit.png';
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const browser = await webkit.launch({ executablePath: exe });
const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
page.on('pageerror', e => errors.push(String(e))); page.on('console', m => m.type() === 'error' && errors.push(m.text()));
await page.goto(url + '?debug');
await page.waitForFunction(() => (document.getElementById('status')!.textContent ?? '') === 'ready' || (window as any).__bootError, null, { timeout: 60000 });
if (await page.evaluate(() => (window as any).__bootError)) throw new Error('boot error ' + await page.evaluate(() => (window as any).__bootError));
await page.waitForTimeout(1500);
await page.mouse.click(512, 438); await page.keyboard.type('demo'); await page.keyboard.press('Tab'); await page.keyboard.type('secret12');
await page.waitForTimeout(500);
await page.screenshot({ path: out });
console.log('screenshot', out, 'errors', errors);
await browser.close();
if (errors.length) process.exit(1);
