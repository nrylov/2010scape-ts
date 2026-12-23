/**
 * "Stay logged in" end to end (WebKit, scratch server with the token extension): unticked by default, issue on tick, one-press login after
 * a reload, lobby -> world -> reconnect with the token, no automatic login after a logout, expired token -> password entry, forget -> revoked.
 * usage: BASE=http://127.0.0.1:59331/ bun tests/remember-login-flow.ts [--mobile [--portrait]]   (shots land in local/remember-*.png)
 */
import type { Page } from 'playwright-core';
import { check, frameOrigin, launch, loginState, main, openGame, playFromLobby, status, waitLoginState } from './helpers/login.ts';

const mobile = process.argv.includes('--mobile'), portrait = process.argv.includes('--portrait'), tag = mobile ? portrait ? 'mobile-portrait-' : 'mobile-' : '';
const KEY = 'rs623-remembered-logins';
const opts = { query: mobile ? '&mobile=1' : '', ...(mobile ? { viewport: portrait ? { width: 390, height: 844 } : { width: 844, height: 390 }, dsf: 2, touch: true } : {}) };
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
/**
 * Touch taps on the centre, edges and corners of Log In and of the two fields reach that widget, not a neighbour (hit-slop). The press is
 * swallowed before the client sees it. `lobby` does the same for the lobby's "Click here to play" area and every small button.
 */
async function edgeTaps(p: Page, name: string, ids: number[] | 'all') {
  const targets: { id: string; x: number; y: number; w: number; h: number }[] = await p.evaluate(ids => { const ui = (window as any).__login.ui, W = ui.canvas.width, H = ui.canvas.height;
    return (ui.painter.hits as any[]).filter(q => ids === 'all' ? q.w * q.h < W * H / 4 && [1400, 1401, 1402, 1409, 1411].some(l => q.widget.listeners.get(l)) : ids.includes(q.widget.id))
      .map(q => ({ id: `${q.widget.id >>> 16}:${q.widget.id & 0xffff}`, x: q.clip[0], y: q.clip[1], w: q.clip[2] - q.clip[0], h: q.clip[3] - q.clip[1] })).filter(q => q.w > 4 && q.h > 4); }, ids);
  await p.evaluate(() => { const w = window as any; w.__presses = []; w.__swallow = (e: MouseEvent) => { if (e.type === 'mousedown') w.__presses.push([e.clientX, e.clientY]); e.stopImmediatePropagation(); };
    for (const t of ['mousedown', 'mouseup']) window.addEventListener(t, w.__swallow, true); });
  const view = await p.evaluate(() => { const c = (window as any).__login.ui.canvas, r = c.getBoundingClientRect(); return { x: r.left, y: r.top, k: r.width / c.width }; });
  const bad: string[] = [];
  let n = 0;
  for (const t of targets) for (const fx of [0, 0.5, 1]) for (const fy of [0, 0.5, 1]) {
    // edges are taken 1.2 CSS px inside: touch coordinates are whole CSS px
    const m = 1.2 / view.k, x = t.x + m + fx * (t.w - 2 * m), y = t.y + m + fy * (t.h - 2 * m);
    await p.touchscreen.tap(view.x + x * view.k, view.y + y * view.k); n++;
    await p.waitForFunction(n => (window as any).__presses.length >= n, n, { timeout: 3000 }).catch(() => {});
    const at = await p.evaluate(n => (window as any).__presses[n - 1] as [number, number] | undefined, n);
    const lx = at ? (at[0] - view.x) / view.k : -1, ly = at ? (at[1] - view.y) / view.k : -1;
    if (lx < t.x || ly < t.y || lx >= t.x + t.w || ly >= t.y + t.h) bad.push(`${t.id} ${Math.round(x)},${Math.round(y)} -> ${Math.round(lx)},${Math.round(ly)}`);
  }
  await p.evaluate(() => { for (const t of ['mousedown', 'mouseup']) window.removeEventListener(t, (window as any).__swallow, true); });
  check(`${name}: taps at the centre and edges stay on their widget`, targets.length > 0 && !bad.length, `${targets.length} widgets, ${n} taps ${bad.slice(0, 4).join('; ')}`);
}
/** Types into the two fields (loginUi's offsets assume an unscaled frame, which the mobile layout is not). */
async function typeLogin(p: Page, name: string, password: string) {
  await clickBox(p, 130, 163); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type(password); await p.waitForTimeout(300); await logIn(p);
}
const panel = (p: Page) => p.evaluate(() => { const l = (window as any).__login, v = l.ui.runtime; const t = (i: number) => v.state.peek((596 << 16) | i)?.text; return { ticked: l.remember.ticked, user: t(59), pass: t(73), link: !l.remember.link.hidden, dialog: t(15) }; });
const settled = async (p: Page) => { await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 }); await p.waitForFunction(() => (window as any).__login?.remember?.box?.alive && (window as any).__login.ui.runtime.settled, null, { timeout: 30000 }); await p.waitForTimeout(700); };
/** Portrait lobbies are not 765x503, so playFromLobby's frame position misses: tap "Click here to play" (906:170) itself. */
async function playByTouch(p: Page) {
  await waitLoginState(p, 7); await p.waitForTimeout(2500);
  const at = await p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width, q = ui.painter.hits.find((q: any) => q.widget.id === ((906 << 16) | 170)); return { x: r.left + (q.clip[0] + q.clip[2]) / 2 * k, y: r.top + (q.clip[1] + q.clip[3]) / 2 * k }; });
  await p.touchscreen.tap(at.x, at.y);
}
const inWorld = async (p: Page) => { await (mobile ? playByTouch(p) : playFromLobby(p)); await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 }); await p.waitForTimeout(1500); };

await main(async () => {
  const b = await launch(), user = 'rl' + Math.floor(Math.random() * 1e6), password = 'secret12';
  let p = await openGame(b, opts);
  await settled(p); await shot(p, '1-title');
  let s = await panel(p);
  check('the box is empty by default and there is nothing to forget', !s.ticked && !s.link && !s.user, JSON.stringify(s));

  const W596 = (n: number) => (596 << 16) | n;
  if (mobile) await edgeTaps(p, 'login screen (Log In, username, password)', [W596(63), W596(55), W596(62)]);
  await typeLogin(p, user, password); await waitLoginState(p, 7);
  if (mobile) { await p.waitForTimeout(2500); await shot(p, '1-lobby'); await edgeTaps(p, 'lobby', 'all'); }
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

  // A new page instead of a reload from here on: the portrait run reliably hits that deadlock on a third reload.
  const fresh = async () => { const storageState = await p.context().storageState(); await p.close(); p = await openGame(b, { ...opts, storageState }); await settled(p); };
  // Editing the filled-in password replaces it as a whole.
  await fresh(); await clickBox(p, 130, 211); await p.keyboard.type('x'); await p.waitForTimeout(400);
  check('typing replaces the stand-in password', (await panel(p)).pass === '*', JSON.stringify(await panel(p)));

  await fresh(); await forget(p); await p.waitForTimeout(1000); await shot(p, '6-forgotten'); s = await panel(p);
  check('Forget me clears the device', await stored(p) === null && !s.ticked && !s.link && !s.user && !s.pass, JSON.stringify(s));
  await p.evaluate(([k, u, t]) => localStorage.setItem(k, JSON.stringify({ [`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/socket`]: { username: u, token: t } })), [KEY, user, again!.token]);
  await fresh(); await logIn(p); await p.waitForTimeout(2500);
  check('and revokes the token on the server', await stored(p) === null && await loginState(p) === 3);
  return b;
}, 600000);
