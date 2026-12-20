/**
 * WebKit: text caret / name prefix checks for the native UI text inputs.
 * usage: bun tests/text-input.ts [baseUrl]   -> screenshots in local/text-input-*.png
 * Login fields: caret is the 596:60 rect toggled by the cache's blink script (varc clock, window-focus op 3340).
 * Chat: 137:55 text "Name<icon>: text" and 137:56 caret, blinked by the cache script (see chat section).
 */
import { webkit } from 'playwright-core';
import { homedir } from 'node:os';
import { enterWorld, frameOrigin } from './helpers/login.ts';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
let p = await b.newPage({ viewport: { width: 1024, height: 768 } });
const errors: string[] = [];
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && /rs623/.test(m.text()) && !/unhandled server/.test(m.text()) && errors.push(m.text()));
await p.goto(base + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 });
await p.waitForTimeout(500);
const caretHidden = (comp: number) => p.evaluate((c) => (window as any).__login.ui.runtime.state.all().find((w: any) => w.alive && (w.id >>> 16) === 596 && (w.id & 65535) === c)?.hidden, comp);
async function phase(comp: number, want: boolean, timeout = 3000) { const end = Date.now() + timeout; while (Date.now() < end) { if (await caretHidden(comp) === want) { await p.waitForTimeout(40); return true; } await p.waitForTimeout(15); } return false; }
const text = (comp: number) => p.evaluate((c) => (window as any).__login.ui.runtime.state.all().find((w: any) => w.alive && (w.id >>> 16) === 596 && (w.id & 65535) === c)?.text, comp);
let ok = true;
const check = (name: string, cond: boolean, info?: unknown) => { console.log(cond ? 'PASS' : 'FAIL', name, cond || info === undefined ? '' : JSON.stringify(info)); ok &&= cond; };
// username field
{ const o = await frameOrigin(p); await p.mouse.click(o.x + o.w / 2, o.y + o.h / 2 + 56); } await p.keyboard.type('abc'); await p.waitForTimeout(300); check('username text', await text(59) === 'abc');
check('username caret visible phase', await phase(60, false)); await p.screenshot({ path: 'local/text-input-login-user-on.png', clip: { x: 300, y: 248, width: 424, height: 200 } });
check('username caret hidden phase', await phase(60, true)); await p.screenshot({ path: 'local/text-input-login-user-off.png', clip: { x: 300, y: 248, width: 424, height: 200 } });
// password field
await p.keyboard.press('Tab'); await p.keyboard.type('secret'); await p.waitForTimeout(300); check('password masked text', await text(73) === '******');
check('password caret visible phase', await phase(74, false)); await p.screenshot({ path: 'local/text-input-login-pass-on.png', clip: { x: 300, y: 248, width: 424, height: 200 } });
check('password caret hidden phase', await phase(74, true)); await p.screenshot({ path: 'local/text-input-login-pass-off.png', clip: { x: 300, y: 248, width: 424, height: 200 } });
// ---- in game: chat input line (137:55 text, 137:56 caret line) ----
const user = 'ti' + Math.floor(Math.random() * 1e5);
await p.close(); p = await b.newPage({ viewport: { width: 1024, height: 768 } });
p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && /rs623/.test(m.text()) && !/unhandled server/.test(m.text()) && errors.push(m.text()));
await p.goto(base + '?debug');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
await p.waitForTimeout(1000);
await enterWorld(p, user);
await p.waitForTimeout(4000);
const chatW = (c: number) => p.evaluate((c) => { const w = (window as any).__view.ui.runtime.state.all().find((w: any) => w.alive && (w.id >>> 16) === 137 && (w.id & 65535) === c); return w && { hidden: w.hidden, text: w.text, x: w.layout.x, y: w.layout.y, w: w.layout.width, h: w.layout.height }; }, c);
const shot = (name: string) => p.screenshot({ path: `local/text-input-${name}.png`, clip: { x: 129, y: 440, width: 520, height: 60 } });
const idle = await chatW(55);
console.log('idle line', JSON.stringify(idle));
check('idle chat line shows the Press Enter to Chat placeholder', !!idle && idle.text.startsWith('Press Enter to Chat'), idle?.text);
await p.keyboard.press('Enter'); await p.waitForTimeout(400); await p.keyboard.type('hello'); await p.waitForTimeout(600);
const typed = await chatW(55);
const plain = (typed?.text ?? '').replace(/<[^>]*>/g, '');
check('chat line has name + typed text (colour/icon tags stripped)', plain.startsWith(user) && plain.endsWith('hello'), typed?.text);
async function chatPhase(want: boolean) { const end = Date.now() + 3000; while (Date.now() < end) { if ((await chatW(56))?.hidden === want) { await p.waitForTimeout(40); return true; } await p.waitForTimeout(15); } return false; }
check('chat caret visible phase', await chatPhase(false)); await shot('chat-caret-on'); console.log('caret', JSON.stringify(await chatW(56)));
check('chat caret hidden phase', await chatPhase(true)); await shot('chat-caret-off');
await p.screenshot({ path: 'local/text-input-chat-full.png', clip: { x: 129, y: 330, width: 700, height: 173 } });
check('no page errors', errors.length === 0);
await b.close();
process.exit(ok ? 0 : 1);
