/**
 * W11 end-to-end (WebKit, scratch server): title -> lobby -> world select -> enter world -> logout to lobby ->
 * leave lobby -> wrong password dialog -> already-online dialog -> forced disconnect + reconnect -> logout to login.
 * usage: bun tests/lobby-flow.ts [baseUrl]   (shots land in local/lobby-*.png)
 */
import { webkit, type Page } from 'playwright-core';
import { loginUi, clickFrame } from './helpers/login.ts';
import { homedir } from 'node:os';
const base = process.argv[2] ?? 'http://127.0.0.1:59331/';
const b = await webkit.launch({ executablePath: `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh` });
const errors: string[] = [];
const results: string[] = [];
const check = (name: string, ok: boolean, info = '') => { const l = `${ok ? 'PASS' : 'FAIL'} ${name}${info ? ' ' + info : ''}`; results.push(l); console.log(l); };
const hook = (p: Page) => p.evaluate(() => { const s = (window as any).__login.session; (window as any).__codes = []; const f = s.receiveResponse.bind(s); s.receiveResponse = (c: number, e?: number) => { (window as any).__codes.push(c); f(c, e); }; });
async function open(query = '') {
  const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
  await p.goto(base + '?debug' + query);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready');
  await p.waitForTimeout(1500);
  // Record every login response the host publishes (the scripts reset them after showing the dialog with 5602).
  await hook(p);
  return p;
}
const state = (p: Page) => p.evaluate(() => (window as any).__login.session.state as number);
const waitState = (p: Page, n: number, ms = 20000) => p.waitForFunction(s => (window as any).__login.session.state === s, n, { timeout: ms });
async function typeLogin(p: Page, user: string, pass: string) {
  await loginUi(p, user, pass);
}
const shot = (p: Page, name: string) => p.screenshot({ path: `local/lobby-${name}.png` });
const user = 'lb' + Math.floor(Math.random() * 1e5);

// 1. title -> lobby
const p = await open();
await shot(p, '0-title');
await typeLogin(p, user, 'secret12');
await waitState(p, 7);
await p.waitForTimeout(2500);
await shot(p, '1-lobby');
const lobby = await p.evaluate(() => { const s = (window as any).__login.session; return { memberDays: s.lobby.memberDays, name: s.lobby.displayName, worlds: s.worlds.worlds.length }; });
check('lobby login reaches state 7 with details', lobby.memberDays === 1000 && lobby.name.toLowerCase() === user, JSON.stringify(lobby));

// 2. world select tab (the world list arrives through packet 76)
await clickFrame(p, 256, 33); await p.waitForTimeout(3000);
await shot(p, '2-worldselect');
const wl = await p.evaluate(() => (window as any).__login.session.worlds.worlds);
check('world list received', wl.length >= 1 && wl[0].players >= 0, JSON.stringify(wl[0]));
await clickFrame(p, 133, 33); await p.waitForTimeout(1200);

// 3. enter the world
await clickFrame(p, 321, 461);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.waitForTimeout(6000);
await shot(p, '3-world');
check('entered world from lobby', (await p.evaluate(() => (window as any).__session.status)) === 'playing' && (await state(p)) === 10);

// 4. forced disconnect + reconnect (type 18)
const before = await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y, index: w.index }; });
await p.evaluate(() => (window as any).__session.transport.socket.close());
await p.waitForFunction(() => (window as any).__flow.overlay.visible, null, { timeout: 5000 }).catch(() => {});
const sawOverlay = await p.evaluate(() => (window as any).__flow.overlay.visible || (window as any).__session.status !== 'playing');
await shot(p, '4-connection-lost');
await p.waitForFunction(() => (window as any).__session.status === 'playing' && !(window as any).__flow.overlay.visible, null, { timeout: 40000 });
await p.waitForTimeout(3000);
await shot(p, '5-reconnected');
const after = await p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y, index: w.index }; });
check('connection-lost overlay shown / session suspended', sawOverlay);
check('reconnected with the same player/index/position', after.index === before.index && after.x === before.x && after.y === before.y, JSON.stringify({ before, after }));
await p.evaluate(() => (window as any).__session.walk((window as any).__session.world.x + 2, (window as any).__session.world.y));
await p.waitForTimeout(3500);
check('game input works after reconnect (walked 2 tiles)', (await p.evaluate(() => (window as any).__session.world.x)) === before.x + 2);

// 5. logout through the logout tab (182:6, LogoutToLobby 45), then leave the lobby with its close button (5616)
await shot(p, '5b-logout-tab');
await p.evaluate(() => (window as any).__session.button(182, 6)); // "Click here to log out" (182:6 -> LogoutToLobby), sent as the widget click the tab button emits
await waitState(p, 7, 15000);
await p.waitForTimeout(3000);
await shot(p, '6-back-in-lobby');
check('LogoutToLobby returns to the lobby', (await state(p)) === 7 && (await p.evaluate(() => (window as any).__view !== undefined)));
await clickFrame(p, 689, 35); await waitState(p, 3, 10000); await p.waitForTimeout(2500);
await shot(p, '7-title-again');
check('lobby X returns to the title screen', (await state(p)) === 3);

// 6. wrong password
await typeLogin(p, user, 'wrongpass');
await p.waitForTimeout(4000);
await shot(p, '8-wrong-password');
check('wrong password: response code 3 and login screen kept', (await p.evaluate(() => (window as any).__codes as number[])).includes(3) && (await state(p)) === 3);

// 7. already online: a second page enters the world directly, then this page tries lobby -> play
const p2 = await open('&directlogin=1');
await typeLogin(p2, user, 'secret12');
await p2.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 });
await p.keyboard.press('Escape'); await p.waitForTimeout(500);
await p.reload(); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready'); await p.waitForTimeout(1500); await hook(p);
await typeLogin(p, user, 'secret12');
await waitState(p, 7); await p.waitForTimeout(2000);
await clickFrame(p, 321, 461);
await p.waitForTimeout(5000);
await shot(p, '9-already-online');
check('already online: world response 5, back in the lobby', (await p.evaluate(() => (window as any).__codes as number[])).includes(5) && (await state(p)) === 7);
await p2.evaluate(() => (window as any).__session.button(182, 7));
await p2.waitForFunction(() => (window as any).__login.session.state === 3, null, { timeout: 15000 });
check('Logout 19 returns to the title (direct login page)', (await p2.evaluate(() => (window as any).__login.session.state)) === 3);
await shot(p2, 'a-logout-login');
// after the other session left, entering works again from the lobby page
await clickFrame(p, 382, 329); await p.waitForTimeout(1500); // Back: the refusal's dialog covers the lobby and takes the clicks
await clickFrame(p, 321, 461);
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 30000 }).catch(() => {});
check('lobby entry succeeds once the account is free', (await p.evaluate(() => document.getElementById('status')!.textContent)) === 'in world');
check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | '));
if (results.some(r => r.startsWith('FAIL'))) process.exitCode = 1;
await b.close();
