/**
 * "Stay logged in" end to end (WebKit, scratch server with the token extension): unticked by default, issue on tick, one-press login after
 * a reload, lobby -> world -> reconnect with the token, no automatic login after a logout, expired token -> password entry, forget -> revoked.
 * usage: BASE=http://127.0.0.1:59331/ bun tests/remember-login-flow.ts [--mobile]   (shots land in local/remember-*.png)
 */
import type { Page } from 'playwright-core';
import { check, frameOrigin, launch, loginState, main, openGame, playFromLobby, status, waitLoginState } from './helpers/login.ts';

const mobile = process.argv.includes('--mobile'), tag = mobile ? 'mobile-' : '';
const KEY = 'rs623-remembered-logins';
const opts = { query: mobile ? '&mobile=1' : '', ...(mobile ? { viewport: { width: 844, height: 390 }, dsf: 2, touch: true } : {}) };
const shot = (p: Page, n: string) => p.screenshot({ path: `local/remember-${tag}${n}.png` });
const stored = (p: Page) => p.evaluate(k => localStorage.getItem(k), KEY);
const entry = async (p: Page) => Object.values(JSON.parse(await stored(p) ?? '{}'))[0] as { username: string; token: string } | undefined;
/** Clicks a position of the login box, relative to its contents layer (596:2). */
async function clickBox(p: Page, x: number, y: number) {
  const at = await p.evaluate(() => { const ui = (window as any).__login.ui, h = ui.painter.hits.find((q: any) => q.widget.id === ((596 << 16) | 48)); return { x: h.x, y: h.y - 2, w: ui.canvas.width, h: ui.canvas.height }; });
  const o = await frameOrigin(p);
  const px = o.x + (at.x + x) * o.w / at.w, py = o.y + (at.y + y) * o.h / at.h;
  if (mobile) await p.touchscreen.tap(px, py); else await p.mouse.click(px, py);
  await p.waitForTimeout(500);
}
const tick = (p: Page) => clickBox(p, 80, 240), forget = (p: Page) => clickBox(p, 205, 240), logIn = (p: Page) => clickBox(p, 132, 267);
/** Types into the two fields (loginUi's offsets assume an unscaled frame, which the mobile layout is not). */
async function typeLogin(p: Page, name: string, password: string) {
  await clickBox(p, 130, 163); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type(password); await p.waitForTimeout(300); await logIn(p);
}
const panel = (p: Page) => p.evaluate(() => { const l = (window as any).__login, v = l.ui.runtime; const t = (i: number) => v.state.peek((596 << 16) | i)?.text; return { ticked: l.remember.ticked, user: t(59), pass: t(73), link: !l.remember.link.hidden, dialog: t(15) }; });
const settled = async (p: Page) => { await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 }); await p.waitForFunction(() => (window as any).__login?.remember?.box?.alive && (window as any).__login.ui.runtime.settled, null, { timeout: 30000 }); await p.waitForTimeout(700); };
const inWorld = async (p: Page) => { await playFromLobby(p); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 }); await p.waitForTimeout(1500); };

await main(async () => {
  const b = await launch(), user = 'rl' + Math.floor(Math.random() * 1e6), password = 'secret12';
  let p = await openGame(b, opts);
  await settled(p); await shot(p, '1-title');
  let s = await panel(p);
  check('the box is empty by default and there is nothing to forget', !s.ticked && !s.link && !s.user, JSON.stringify(s));

  await typeLogin(p, user, password); await waitLoginState(p, 7);
  check('an ordinary login stores nothing', await stored(p) === null);
  await p.reload(); await settled(p);
  check('a reload after an ordinary login shows empty fields', !(await panel(p)).user && await loginState(p) === 3);

  await tick(p); check('a click ticks the box', (await panel(p)).ticked); await shot(p, '2-ticked');
  await typeLogin(p, user, password); await waitLoginState(p, 7);
  const first = await entry(p);
  check('a ticked login stores the username and a 256-bit token, not the password', first?.username === user && /^[0-9a-f]{64}$/.test(first.token) && !(await p.evaluate(() => JSON.stringify(localStorage))).includes(password));

  await p.reload(); await settled(p); s = await panel(p); await shot(p, '3-saved');
  check('the saved login is filled in and waits for the player', s.ticked && s.link && s.user === user && s.pass === '********' && await loginState(p) === 3, JSON.stringify(s));
  await p.waitForTimeout(2500); check('nothing logs in by itself', await loginState(p) === 3);
  await logIn(p); await waitLoginState(p, 7);
  const second = await entry(p);
  check('one press logs in with the token, which is replaced', !!second && second.token !== first!.token);
  await inWorld(p);
  const third = await entry(p);
  check('the lobby enters the world with the token', third!.token !== second!.token && await status(p) === 'in world');

  await p.evaluate(() => (window as any).__session.transport.socket.close());
  await p.waitForFunction(() => (window as any).__session.status !== 'playing', null, { timeout: 5000 }).catch(() => {});
  await p.waitForFunction(() => (window as any).__session.status === 'playing' && !(window as any).__flow.overlay.visible, null, { timeout: 40000 });
  check('a lost connection resumes with the token', (await entry(p))!.token === third!.token);

  await p.waitForTimeout(1500);
  await p.evaluate(() => (window as any).__session.button(182, 7)); // log out to the title screen
  await waitLoginState(p, 3); await settled(p); await p.waitForTimeout(3000);
  s = await panel(p);
  check('a logout stays on the title screen with the login filled in', await loginState(p) === 3 && s.user === user && s.pass === '********', JSON.stringify(s));

  // Same storage in a fresh page. (webkit-2388 sometimes deadlocks after many reloads: its garbage collector waits for the JIT threads,
  // seen with `sample`; an idle timeout of this flow is that, and run-flows.ts retries once.)
  const storageState = await p.context().storageState(); await p.close(); p = await openGame(b, { ...opts, storageState }); await settled(p);
  check('a new page of the same browser has the saved login', (await panel(p)).user === user);

  // An invalid token: password entry with an explanation, then a normal login.
  await p.evaluate(k => { const v = JSON.parse(localStorage.getItem(k)!); for (const e of Object.values(v) as any[]) e.token = '0'.repeat(64); localStorage.setItem(k, JSON.stringify(v)); }, KEY);
  await logIn(p);
  await p.waitForFunction(() => /SAVED LOGIN/.test((window as any).__login.ui.runtime.state.peek((596 << 16) | 15)?.text ?? ''), null, { timeout: 10000 }).catch(() => {});
  await p.waitForTimeout(2500); await shot(p, '4-expired'); s = await panel(p);
  check('an invalid token asks for the password', /EXPIRED/.test(s.dialog ?? '') && s.user === user && !s.pass && !s.link && await stored(p) === null && await loginState(p) === 3, JSON.stringify(s));
  await clickBox(p, 132, 245); await p.waitForTimeout(500); await shot(p, '5-after-expired'); // Close
  await clickBox(p, 130, 211); await p.keyboard.type(password); await p.waitForTimeout(300); await logIn(p); await waitLoginState(p, 7);
  const again = await entry(p);
  check('the password brings the saved login back', !!again);

  // Editing the filled-in password replaces it as a whole.
  await p.reload(); await settled(p); await clickBox(p, 130, 211); await p.keyboard.type('x'); await p.waitForTimeout(400);
  check('typing replaces the stand-in password', (await panel(p)).pass === '*', JSON.stringify(await panel(p)));

  await p.reload(); await settled(p); await forget(p); await p.waitForTimeout(1000); await shot(p, '6-forgotten'); s = await panel(p);
  check('Forget me clears the device', await stored(p) === null && !s.ticked && !s.link && !s.user && !s.pass, JSON.stringify(s));
  await p.evaluate(([k, u, t]) => localStorage.setItem(k, JSON.stringify({ [`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/socket`]: { username: u, token: t } })), [KEY, user, again!.token]);
  await p.reload(); await settled(p); await logIn(p); await p.waitForTimeout(2500);
  check('and revokes the token on the server', await stored(p) === null && await loginState(p) === 3);
  return b;
}, 420000);
