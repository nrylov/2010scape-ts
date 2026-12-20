/**
 * WebKit: the AudioContext runs after the login click, the title music plays, and in-game audio produces non-silent PCM
 * (peak measured on the PCM handed to WebAudio and on an AnalyserNode tap of the graph).
 * usage: bun tests/audio-flow.ts [baseUrl]
 */
import { webkit } from 'playwright-core';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
const root = `${homedir()}/Library/Caches/ms-playwright`;
const dir = readdirSync(root).filter(d => d.startsWith('webkit-')).sort().pop()!;
const exe = ['pw_run.sh', 'Playwright.app/Contents/MacOS/Playwright'].map(p => `${root}/${dir}/${p}`).find(existsSync);
const b = await webkit.launch({ executablePath: exe });
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => (m.type() === 'error') && errors.push(m.text()));
await p.goto((process.argv[2] ?? 'http://127.0.0.1:59331/') + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 });
const stats = () => p.evaluate(() => (window as any).__audio?.stats());
console.log('before gesture', JSON.stringify(await stats()));
await p.mouse.click(512, 438);                       // first user gesture: username field
await p.waitForTimeout(6000);
console.log('title music', JSON.stringify(await stats()));
await p.keyboard.type('audio' + Math.floor(Math.random() * 1e4)); await p.keyboard.press('Tab'); await p.keyboard.type('secret12');
await p.mouse.click(512, 533);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 40000 });
await p.waitForTimeout(8000);
console.log('in world', JSON.stringify(await stats()));
console.log(JSON.stringify({ errors: [...new Set(errors)] }));
await b.close();
