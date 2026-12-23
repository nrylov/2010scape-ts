/**
 * The countdown before a redeploy as players see it (WebKit): "System update in: 0:12" in the world and in the lobby, response 14 for a new login,
 * then the login screen for everybody without any reconnect attempts. Needs a server with packages/server/src/system-update-cli.ts.
 * usage: BASE=http://127.0.0.1:PORT/ UPDATE="cd <server> && PORT=<game port> bun packages/server/src/system-update-cli.ts" bun tests/system-update-flow.ts
 */
import type { Page } from 'playwright-core';
import { check, enterWorld, launch, loginState, loginUi, main, openGame, waitLoginState } from './helpers/login.ts';

const command = process.env.UPDATE; if (!command) throw new Error('set UPDATE to the system-update command line of the scratch server');
const update = (...args: string[]) => { const p = Bun.spawn(['sh', '-c', `${command} ${args.join(' ')}`], { stdout: 'pipe', stderr: 'pipe' }); return p.exited; };
/** Every countdown text on the page that is shown. */
const text = (p: Page) => p.evaluate(() => {
  const w = window as any, view = w.__flow.active()?.view, state = (view?.ui ?? w.__login.ui).runtime.state, out: string[] = [];
  const walk = (x: any) => { if (/System update/.test(x?.text ?? '') && state.visible(x)) out.push(x.text.replace(/<[^>]*>/g, '')); for (const c of x?.children ?? []) if (c) walk(c); };
  for (const r of state.all()) walk(r);
  return out.join('|');
});
const sockets = (p: Page) => p.evaluate(() => (window as any).__sockets as number);
const shot = (p: Page, name: string) => p.screenshot({ path: `local/system-update-${name}.png` });
const n = Math.floor(Math.random() * 1e5);

await main(async () => {
  const b = await launch();
  const open = async (query: string, viewport?: { width: number; height: number }, touch = false) => {
    const p = await openGame(b, { query, viewport, touch });
    await p.waitForTimeout(1500);
    await p.evaluate(() => {
      const w = window as any, Real = window.WebSocket; w.__sockets = 0; w.__codes = [];
      window.WebSocket = class extends Real { constructor(u: string | URL) { super(u); w.__sockets++; } } as any;
      const s = w.__login.session, f = s.receiveResponse.bind(s); s.receiveResponse = (c: number, e?: number) => { w.__codes.push(c); f(c, e); };
    });
    return p;
  };
  const world = await open('&directlogin=1'), phone = await open('&directlogin=1&mobile=1', { width: 844, height: 390 }, true), lobby = await open(''), late = await open('');
  await enterWorld(world, `sua${n}`); 
  // The login box is scaled in the mobile layout; its input is covered by remember-login-flow --mobile.
  await phone.evaluate(name => (window as any).__login.onLoginRequest(name, 'secret12', 'world'), `sub${n}`);
  await phone.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 60000 }); await phone.waitForTimeout(3000);
  await loginUi(lobby, `suc${n}`); await waitLoginState(lobby, 7); await lobby.waitForTimeout(2500);
  check('no text before the update', await text(world) === '' && await text(lobby) === '');

  // Cancelled: the text goes away and nobody is disconnected.
  const cancelled = update('start', '30');
  await world.waitForFunction(() => true); await world.waitForTimeout(1500);
  check('world shows the countdown', /^System update in: 0:(29|28)$/.test(await text(world)), await text(world));
  check('the lobby shows it too', /^System update in: 0:(29|28)$/.test(await text(lobby)), await text(lobby));
  await update('cancel'); await cancelled; await world.waitForTimeout(1500);
  check('cancel removes the text', await text(world) === '' && await text(lobby) === '', `${await text(world)}/${await text(lobby)}`);

  const finished = update('start', '12'), seen = { world: new Set<string>(), phone: new Set<string>(), lobby: new Set<string>() };
  const began = Date.now();
  let shots = false;
  const refused = (async () => { await late.waitForTimeout(1000); await loginUi(late, `sud${n}`); await late.waitForFunction(() => (window as any).__codes.length > 0, null, { timeout: 10000 }); })();
  while (Date.now() - began < 11000) {
    for (const [k, p] of [['world', world], ['phone', phone], ['lobby', lobby]] as const) { const t = await text(p); if (t) seen[k].add(t); }
    if (!shots && Date.now() - began > 4000) { shots = true; await Promise.all([shot(world, 'world'), shot(phone, 'phone'), shot(lobby, 'lobby')]); }
    await world.waitForTimeout(150);
  }
  for (const [k, s] of Object.entries(seen)) {
    const seconds = [...s].map(t => Number(/^System update in: 0:(\d\d)$/.exec(t)?.[1] ?? NaN));
    check(`${k}: counts every second down`, seconds.length >= 10 && seconds.every((v, i) => !i || v === seconds[i - 1] - 1), seconds.join());
  }
  await refused; await late.waitForTimeout(800); await shot(late, 'refused');
  check('a new login is refused with 14', (await late.evaluate(() => (window as any).__codes.at(-1))) === 14);

  await Promise.all([world, phone, lobby].map(p => waitLoginState(p, 3, 20000)));
  check('the command ends after the logout', await finished === 0);
  const before = await Promise.all([world, phone, lobby].map(sockets));
  await world.waitForTimeout(6000);
  const after = await Promise.all([world, phone, lobby].map(sockets));
  check('everybody is on the login screen', (await Promise.all([world, phone, lobby].map(loginState))).every(s => s === 3));
  check('no reconnect attempts afterwards', after.every((v, i) => v - before[i] <= 1), `${before} -> ${after}`);
  check('no "connection lost" box', !(await world.evaluate(() => (window as any).__flow.overlay.visible)));
  await Promise.all([shot(world, 'after-world'), shot(phone, 'after-phone'), shot(lobby, 'after-lobby')]);
  await update('cancel');
  await enterWorld(world, `sua${n}`);
  check('the player gets back in after the update', true);
  return b;
}, 300000);
