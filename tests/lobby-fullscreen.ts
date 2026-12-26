/** WebKit flow: Fullscreen on the lobby's Options tab. The members-only popup's Ok and link work (account without member days), a member gets the
 *  "keep this setting?" countdown, fullscreen goes on into the world and back, and a browser without it (iPhone) lists "N/A".
 *  usage: BASE=http://127.0.0.1:<port>/ bun tests/lobby-fullscreen.ts [--headed]   (--headed uses the browser's real Fullscreen API) */
import { webkit, type Page } from 'playwright-core';
import { BASE, WEBKIT, check, loginUi, main, playFromLobby, watch } from './helpers/login.ts';

const headed = process.argv.includes('--headed');
/** Headless WebKit has no Fullscreen API: a stand-in that records the element and fires fullscreenchange. */
const FAKE = `let el = null; const fire = () => document.dispatchEvent(new Event('fullscreenchange'));
  Object.defineProperty(document, 'fullscreenEnabled', { get: () => true, configurable: true }); Object.defineProperty(document, 'fullscreenElement', { get: () => el });
  Element.prototype.requestFullscreen = function () { el = this; fire(); return Promise.resolve(); }; document.exitFullscreen = () => { el = null; fire(); return Promise.resolve(); };`;
const click = async (p: Page, text: string, wait = 1500) => {
  const at = await p.evaluate(text => {
    const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width;
    const h = ui.painter.hits.findLast((h: any) => (h.widget.text ?? '').replace(/<[^>]*>/g, '') === text); if (!h) return null;
    return [r.left + (h.clip[0] + h.clip[2]) / 2 * k, r.top + (h.clip[1] + h.clip[3]) / 2 * k] as [number, number];
  }, text);
  if (!at) throw new Error(`"${text}" is not on the screen`);
  await p.mouse.click(...at); await p.waitForTimeout(wait);
};
const shows = (p: Page, text: string) => p.evaluate(t => (window as any).__login.ui.painter.hits.some((h: any) => (h.widget.text ?? '').startsWith(t)), text);
const mode = (p: Page) => p.evaluate(() => [(window as any).__login.mode, !!document.fullscreenElement].join());
const shot = (p: Page, n: string) => p.screenshot({ path: `local/lobby-fullscreen-${n}.png` });

await main(async () => {
  const b = await webkit.launch({ executablePath: WEBKIT, headless: !headed });
  const c = await b.newContext({ viewport: { width: 1024, height: 768 } }); if (!headed) await c.addInitScript(FAKE);
  await c.route('https://www.runescape.com/**', r => r.fulfill({ body: 'website' }));
  const p = await c.newPage(); watch(p);
  await p.goto(BASE + '?debug');
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
  await loginUi(p, 'fs' + Math.floor(Math.random() * 1e6));
  await p.waitForFunction(() => (window as any).__login.session.state === 7, null, { timeout: 60000 }); await p.waitForTimeout(4000);
  await click(p, 'Options', 2500);

  const days = (n: number) => p.evaluate(n => { (window as any).__login.session.lobby.memberDays = n; }, n);
  // the popup's text stays on the Options page behind it, so its button tells whether it is open
  const POPUP = 'Ok', ACCEPT = 'Your display has been changed';
  await days(0); await click(p, 'FULLSCREEN');
  check('no member days: the original popup', await shows(p, POPUP)); await shot(p, 'popup');
  const [tab] = await Promise.all([p.waitForEvent('popup', { timeout: 8000 }).catch(() => null), click(p, "Members' benefits")]);
  check('its link opens the website', !!tab && /members\/members/.test(tab.url()), tab?.url()); await tab?.close();
  await click(p, 'Ok'); check('Ok closes it', !(await shows(p, POPUP)) && await mode(p) === '1,false', await mode(p));

  await days(1000); await click(p, 'FULLSCREEN', 2500);
  check('member: no popup, fullscreen with the countdown', !(await shows(p, POPUP)) && await shows(p, ACCEPT) && await mode(p) === '3,true', await mode(p)); await shot(p, 'accept');
  await click(p, 'No', 2500); check('No leaves fullscreen', await mode(p) === '1,false', await mode(p));
  await click(p, 'FULLSCREEN', 2500); await click(p, 'Yes', 2500);
  check('Yes keeps it', await mode(p) === '3,true' && !(await shows(p, ACCEPT)), await mode(p)); await shot(p, 'on');
  await p.evaluate(() => document.exitFullscreen()); await p.waitForTimeout(1500);
  check('Escape: back to the stored mode', await mode(p) === '1,false', await mode(p));

  await click(p, 'FULLSCREEN', 2500); await click(p, 'Yes', 2000);
  // "Click here to play" sits at the bottom of the lobby's first tab
  await click(p, 'PlayerInfo', 1500);
  const play = await p.evaluate(() => { const ui = (window as any).__login.ui, r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width; const h = ui.painter.hits.findLast((h: any) => /click here to play/i.test((h.widget.text ?? '') + (h.widget.options ?? []).join())); return h && [r.left + (h.clip[0] + h.clip[2]) / 2 * k, r.top + (h.clip[1] + h.clip[3]) / 2 * k]; });
  if (play) await p.mouse.click(play[0], play[1]); else await playFromLobby(p, 20000);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 }); await p.waitForTimeout(5000);
  const world = await p.evaluate(() => [(window as any).__view.mode, !!document.fullscreenElement, (window as any).__view.ui.runtime.state.top].join());
  check('the world opens in fullscreen', world === '3,true,746', world); await shot(p, 'world');
  await p.evaluate(() => document.exitFullscreen()); await p.waitForTimeout(3000);
  const left = await p.evaluate(() => [(window as any).__view.mode, (window as any).__view.ui.runtime.state.top].join());
  check('Escape in the world: back to Fixed', left === '1,548', left);
  await p.close();

  // iPhone: no element fullscreen
  const n = await b.newContext({ viewport: { width: 1024, height: 768 } });
  await n.addInitScript(`Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => undefined, configurable: true });`);
  const q = await n.newPage(); watch(q); await q.goto(BASE + '?debug');
  await q.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 90000 });
  await loginUi(q, 'fs' + Math.floor(Math.random() * 1e6));
  await q.waitForFunction(() => (window as any).__login.session.state === 7, null, { timeout: 60000 }); await q.waitForTimeout(4000);
  await click(q, 'Options', 2500);
  check('no Fullscreen API: "N/A" instead of a resolution', await shows(q, 'N/A')); await click(q, 'FULLSCREEN');
  check('and the button changes nothing', await mode(q) === '1,false' && !(await shows(q, POPUP)) && !(await shows(q, ACCEPT)), await mode(q)); await shot(q, 'none');
  return b;
}, 300000);
