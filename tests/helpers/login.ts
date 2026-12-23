/**
 * Shared WebKit harness: browser launch, PASS/FAIL reporting, login through the real UI flow and robust waits on game state.
 * All screen positions are relative to the 765x503 Fixed-mode frame (centred horizontally, top-aligned since 244c1d1; the frame is the
 * visible canvas rect), never to the window size. usage: import { launch, openGame, loginUi, enterWorld, report } from './helpers/login.ts'
 */
import { webkit, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { homedir } from 'node:os';

export const BASE = process.argv.find(a => /^https?:\/\//.test(a)) ?? process.env.BASE ?? 'http://127.0.0.1:59331/';
export const WEBKIT = process.env.WEBKIT ?? `${homedir()}/Library/Caches/ms-playwright/webkit-2388/pw_run.sh`;

export const errors: string[] = [];
const results: { ok: boolean; name: string; info: string }[] = [];
/** Records one assertion and prints it immediately as PASS/FAIL. */
let implicit = true;
export function check(name: string, ok: boolean, info = ''): boolean {
  implicit = false; results.push({ ok, name, info });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${info ? ' ' + info : ''}`);
  return ok;
}
/** Prints the summary and returns the exit code (non-zero when any check failed or `fatal` page errors were seen). Call `process.exit(await report(b))`. */
export async function report(b?: Browser, opts: { allowErrors?: RegExp } = {}): Promise<number> {
  const errs = errors.filter(e => !(opts.allowErrors && opts.allowErrors.test(e)));
  if (errs.length) check('no page errors', false, errs.slice(0, 3).join(' | '));
  const failed = results.filter(r => !r.ok).length;
  console.log(`${failed ? 'FAIL' : 'PASS'} summary: ${results.length - failed}/${results.length} checks passed`);
  await b?.close().catch(() => {});
  return failed ? 1 : 0;
}
/** Wraps a flow body: any exception or hang becomes a FAIL line and a non-zero exit. */
export async function main(body: () => Promise<Browser | void>, timeoutMs = 240000): Promise<never> {
  const timer = setTimeout(() => { console.log(`FAIL timeout after ${timeoutMs / 1000}s`); process.exit(2); }, timeoutMs);
  let b: Browser | void = undefined, code = 0;
  try { b = await body(); } catch (e) { check('flow completed', false, String((e as Error)?.message ?? e).split('\n')[0]); code = 1; }
  clearTimeout(timer);
  process.exit((await report(b || undefined)) || code);
}

// Flows written as plain top-level scripts get an implicit verdict: uncaught errors -> FAIL + exit 1; clean end without any explicit check -> a smoke PASS
// (or FAIL when page errors were captured by watch()).
const watched = new WeakSet<Page>();
/** Collects page errors / console errors of `p` into `errors` (done automatically by openGame, loginUi and enterWorld). */
export function watch(p: Page) { if (watched.has(p)) return; watched.add(p); p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text())); }
const die = (e: unknown) => { console.log(`FAIL uncaught ${String((e as Error)?.stack ?? e).split('\n').slice(0, 3).join(' | ')}`); process.exit(1); };
process.on('uncaughtException', die); process.on('unhandledRejection', die);
process.on('beforeExit', () => {
  if (!implicit || (globalThis as any).__smokeDone) return; (globalThis as any).__smokeDone = true;
  if (errors.length) { console.log(`FAIL smoke: page errors: ${errors.slice(0, 3).join(' | ')}`); process.exitCode = 1; } else console.log('PASS smoke: flow completed without exception or page error (no explicit checks)');
});

export async function launch(): Promise<Browser> { return webkit.launch({ executablePath: WEBKIT }); }

/** Opens the client (debug on) and waits until the host reports ready and the login interface has settled. */
export async function openGame(b: Browser, opts: { query?: string; viewport?: { width: number; height: number }; dsf?: number; waitSettled?: boolean; touch?: boolean; storageState?: Awaited<ReturnType<BrowserContext['storageState']>> } = {}): Promise<Page> {
  const p = await b.newPage({ viewport: opts.viewport ?? { width: 1024, height: 768 }, deviceScaleFactor: opts.dsf ?? 1, hasTouch: opts.touch, storageState: opts.storageState });
  watch(p);
  await p.goto(BASE + '?debug' + (opts.query ?? '&directlogin=1'));
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 60000 });
  if (opts.waitSettled !== false) await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
  return p;
}

/** Top-left of the visible game frame in page coordinates (last visible canvas = the one the UI is drawn on). */
export async function frameOrigin(p: Page): Promise<{ x: number; y: number; w: number; h: number }> {
  return p.evaluate(() => {
    // the interface canvas itself (game view when shown, else the login layer); small plugin / sidebar icon canvases come later in the DOM
    const w = window as any, vis = (c?: HTMLCanvasElement) => !!c && c.style.display !== 'none' && c.getBoundingClientRect().width > 0;
    const ui: HTMLCanvasElement | undefined = vis(w.__view?.ui?.canvas) ? w.__view.ui.canvas : vis(w.__login?.ui?.canvas) ? w.__login.ui.canvas : undefined;
    const cs = [...document.querySelectorAll('canvas')].filter(c => c.getBoundingClientRect().width > 0);
    const r = (ui ?? cs[cs.length - 1] ?? document.body).getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
}
/** Click at frame-relative coordinates (fx, fy in 765x503 space). */
export async function clickFrame(p: Page, fx: number, fy: number, opts?: { button?: 'left' | 'right' }) {
  const o = await frameOrigin(p); await p.mouse.click(o.x + fx * o.w / 765, o.y + fy * o.h / 503, opts);
}

export const status = (p: Page) => p.evaluate(() => document.getElementById('status')!.textContent);
export const loginState = (p: Page) => p.evaluate(() => (window as any).__login?.session?.state as number);
export const waitLoginState = (p: Page, n: number, ms = 30000) => p.waitForFunction(s => (window as any).__login.session.state === s, n, { timeout: ms });
export const inWorld = (p: Page) => p.evaluate(() => (window as any).__session?.status === 'playing' && (window as any).__login?.session?.state === 10);

/** Types a name/password on the login screen (frame centre +56 / +149 px, see login-helper.ts) and clicks Log In. */
export async function loginUi(p: Page, name: string, password = 'secret12') {
  watch(p);
  await p.waitForFunction(() => !!(window as any).__login?.ui?.runtime?.settled, null, { timeout: 30000 }).catch(() => {});
  const o = await frameOrigin(p), cx = o.x + o.w / 2, cy = o.y + o.h / 2;
  await p.mouse.click(cx, cy + 56); await p.keyboard.type(name); await p.keyboard.press('Tab'); await p.keyboard.type(password);
  await p.mouse.click(cx, cy + 149);
}
/** With `directlogin=1` the lobby is skipped (state 10 at once); otherwise waits for the lobby (state 7) and clicks "Click here to play" (frame ~ (321, 461)) until the world is entered. */
export async function playFromLobby(p: Page, ms = 90000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await status(p) === 'in world') return;
    if (await loginState(p) === 7) { await p.waitForTimeout(1500); await clickFrame(p, 321, 461); }
    await p.waitForTimeout(1000);
  }
}
/** Full UI login: title -> lobby -> world; resolves once the first world frame was drawn. Returns the account name. */
export async function enterWorld(p: Page, name = 'w' + Math.floor(Math.random() * 1e6)): Promise<string> {
  await loginUi(p, name);
  await playFromLobby(p);
  await p.waitForFunction(() => document.getElementById('status')!.textContent === 'in world', null, { timeout: 90000 });
  await p.waitForFunction(() => (window as any).__scene?.stats?.drawCalls > 0, null, { timeout: 75000 });   // generous for a loaded shared machine; a world that never draws is a regression (scene streaming stuck: queue>0, built=0)
  await p.waitForFunction(() => !!(window as any).__view?.ui?.runtime?.settled || true, null, { timeout: 5000 }).catch(() => {});
  await p.waitForTimeout(1500);
  return name;
}
