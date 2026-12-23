/**
 * Login limits as a player sees them (WebKit; needs a server with packages/server/src/login-limits.ts): five wrong passwords, then the original
 * "too many incorrect logins" text, also for the right password. usage: BASE=http://127.0.0.1:PORT/ bun tests/login-limit-flow.ts
 */
import { check, launch, loginUi, main, openGame } from './helpers/login.ts';

await main(async () => {
  const b = await launch(), user = 'lim' + Math.floor(Math.random() * 1e6);
  const p = await openGame(b, { query: '' });
  /** One login on a fresh title screen: the response code and every text the interfaces then hold. */
  const attempt = async (password: string, reload = true) => {
    if (reload) await p.reload();
    await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready' && (window as any).__login?.ui?.runtime?.settled, null, { timeout: 60000 });
    await p.waitForTimeout(1000);
    // The scripts reset the stored code as soon as they show it, so record it on arrival.
    await p.evaluate(() => { const s = (window as any).__login.session, f = s.receiveResponse.bind(s); s.receiveResponse = (c: number, e?: number) => { (window as any).__code = c; f(c, e); }; });
    await loginUi(p, user, password);
    await p.waitForFunction(() => (window as any).__code !== undefined, null, { timeout: 30000 });
    await p.waitForTimeout(800);
    return p.evaluate(() => { const l = (window as any).__login, out: string[] = []; const walk = (w: any) => { if (w?.text) out.push(w.text); for (const c of w?.children ?? []) if (c) walk(c); }; for (const r of l.ui.runtime.state.all()) walk(r); return { code: (window as any).__code as number, text: out.join('|') }; });
  };
  check('the account can log in', (await attempt('right88', false)).code === 2);
  const codes: number[] = [];
  for (let i = 0; i < 5; i++) codes.push((await attempt('wrong99')).code);
  check('five wrong passwords answer 3', codes.every(c => c === 3), codes.join());
  const last = await attempt('right88');
  await p.screenshot({ path: 'local/login-limit.png' });
  check('then the client shows the original message', last.code === 16 && /TOO MANY INCORRECT LOGINS FROM YOUR ADDRESS. PLEASE WAIT 5 MINUTES/i.test(last.text), `${last.code}`);
  return b;
});
