/** Shared helpers for the settings flows (tests/settings-*.ts): login to the world, find/click painted widgets by interface:component, read client state. */
import type { Page, Browser, BrowserContext } from 'playwright-core';
import { launch, loginUi, check, watch, BASE } from './login.ts';

export { launch, check };
export type Hit = { g: number; c: number; type: number; op: string; ops: string[]; text: string; x: number; y: number; w: number; h: number };
/** Waits (polling in Node: page rAF is unreliable in headless WebKit) until `fn` is truthy. */
export async function until(p: Page, fn: () => unknown, ms = 30000, step = 300): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await p.evaluate(fn)) return true; await p.waitForTimeout(step); }
  return false;
}
/** Desktop login straight to the world (directlogin). `query` is appended to the URL (e.g. `&mode=resizable`). */
export async function desktopWorld(b: Browser | BrowserContext, query = '&mode=fixed', viewport = { width: 1024, height: 768 }, name = 'st' + Math.floor(Math.random() * 1e6)): Promise<Page> {
  // pass a BrowserContext to keep localStorage (the client preferences) across page loads; a Browser gets a fresh context per call
  const p = 'newContext' in b ? await (await b.newContext({ viewport, deviceScaleFactor: 1 })).newPage() : await b.newPage(); watch(p);
  await p.goto(BASE + '?debug&directlogin=1' + query);
  if (!await until(p, () => document.getElementById('status')!.textContent === 'ready', 60000)) throw new Error('client never became ready');
  await until(p, () => !!(window as any).__login?.ui?.runtime?.settled, 30000);
  await p.waitForTimeout(800); await loginUi(p, name);
  if (!await until(p, () => document.getElementById('status')!.textContent === 'in world', 60000)) throw new Error('never reached the world');
  await until(p, () => (window as any).__view?.ui?.runtime?.state?.attachments?.size >= 20, 30000);
  await p.waitForTimeout(3500);
  return p;
}
/** Painted widgets of interface `g` (all if c undefined) with page-space rectangles (CSS px). */
export const hits = (p: Page, g: number, c?: number): Promise<Hit[]> => p.evaluate(([g, c]) => {
  const ui = (window as any).__view.ui, r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width;
  return (ui.painter.hits as any[]).filter(h => h.widget.id >>> 16 === g && (c === undefined || (h.widget.id & 0xffff) === c)).map(h => ({
    g, c: h.widget.id & 0xffff, type: h.widget.type, op: h.widget.options?.[0] ?? '', ops: h.widget.options ?? [], text: h.widget.text ?? '',
    x: r.left + h.clip[0] * k, y: r.top + h.clip[1] * k, w: (h.clip[2] - h.clip[0]) * k, h: (h.clip[3] - h.clip[1]) * k }));
}, [g, c] as [number, number | undefined]);
/** Centre (page px) of the topmost painted hit of g:c, or null. */
export async function centre(p: Page, g: number, c: number): Promise<{ x: number; y: number } | null> {
  const hs = await hits(p, g, c); const h = hs[hs.length - 1]; return h ? { x: h.x + h.w / 2, y: h.y + h.h / 2 } : null;
}
/** Clicks the painted widget g:c (mouse, as a player would). `child` clicks within a sub-rectangle fraction. */
export async function click(p: Page, g: number, c: number, wait = 700, at: { fx?: number; fy?: number } = {}): Promise<void> {
  const hs = await hits(p, g, c); const h = hs[hs.length - 1]; if (!h) throw new Error(`widget ${g}:${c} is not painted`);
  await p.mouse.click(h.x + h.w * (at.fx ?? 0.5), h.y + h.h * (at.fy ?? 0.5)); await p.waitForTimeout(wait);
}
export const varp = (p: Page, id: number) => p.evaluate(id => (window as any).__view.ui.runtime.varps.get(id) ?? 0, id);
export const pref = (p: Page, getter: number) => p.evaluate(g => (window as any).__view.ui.commands.client.preference(g), getter) as Promise<number | undefined>;
export const stored = (p: Page) => p.evaluate(() => JSON.parse(localStorage.getItem('rs623-prefs') ?? 'null'));
export const interfaces = (p: Page) => p.evaluate(() => [...new Set(((window as any).__view.ui.painter.hits as any[]).map(h => h.widget.id >>> 16))].sort((a, b) => a - b));
export const shot = (p: Page, name: string) => p.screenshot({ path: `local/settings/${name}.png` });
/** Opens the Options stone on the fixed/resizable (548/746) frame. */
export async function openOptions(p: Page) {
  const hs = await p.evaluate(() => ((window as any).__view.ui.painter.hits as any[]).filter(h => ((h.widget.id >>> 16) === 548 || (h.widget.id >>> 16) === 746) && h.widget.options?.[0] === 'Options').map(h => h.widget.id));
  if (!hs.length) throw new Error('no Options stone');
  await click(p, hs[0] >>> 16, hs[0] & 0xffff, 900);
}
/** Text dump of the interactive/text widgets painted for the given interface groups (exploration and docs). */
export async function dump(p: Page, groups: number[]) {
  for (const g of groups) { const hs = await hits(p, g); if (!hs.length) continue; console.log('== interface', g, hs.length);
    for (const h of hs) if (h.type !== 0 && (h.ops.some(o => o && String(o).trim()) || h.text.trim())) console.log('  ', h.c, 't' + h.type, JSON.stringify(h.ops.filter(o => o && String(o).trim())), JSON.stringify(h.text).slice(0, 60), Math.round(h.x), Math.round(h.y), Math.round(h.w), Math.round(h.h)); }
}

/** Opens Options -> Graphics Settings -> Custom (the Custom Graphics Options page, interface 977 inside 742). */
export async function openCustomGraphics(p: Page) {
  await openOptions(p); await click(p, 261, 16, 1500); await click(p, 978, 43, 2000);
}
/** Scrolls the Custom page until the row `label` is fully visible; returns its label rectangle (null if there is no such row). */
export async function scrollToRow(p: Page, label: string): Promise<Hit | null> {
  for (let t = 0; t < 8; t++) {
    const l = (await hits(p, 977)).find(h => h.type === 4 && h.text === label);
    if (l && l.h >= 15) return l;
    const box = (await hits(p, 977)).find(h => h.type === 4 && h.text === 'Advanced');
    const x = box ? box.x + 100 : 300, y = box ? box.y + 40 : 250;
    await p.mouse.move(x, y); await p.mouse.wheel(0, l && l.y < (box?.y ?? 0) ? -60 : 60); await p.waitForTimeout(350);
  }
  return null;
}
/** The value text currently shown on the Custom page row `label` (the cell right of the label on the same line). */
export async function rowValue(p: Page, label: string): Promise<string | null> {
  const l = await scrollToRow(p, label); if (!l) return null;
  const cell = (await hits(p, 977)).filter(h => h.type === 4 && Math.abs(h.y - l.y) < 4 && h.x > l.x + 100 && h.x < l.x + 230 && h.text.trim());
  return cell.length ? cell[cell.length - 1].text : null;
}
/** Picks `option` in the dropdown of row `label` (opens it with its arrow, clicks the entry). Returns false when the row or option is missing/disabled. */
export async function chooseRow(p: Page, label: string, option: string): Promise<boolean> {
  const l = await scrollToRow(p, label); if (!l) return false;
  if (await rowValue(p, label) === option) return true; // the open list never repeats the selected entry
  const arrow = (await hits(p, 977)).find(h => h.type === 5 && h.w === 16 && Math.abs(h.y - l.y) < 4 && h.x > l.x + 190 && h.x < l.x + 260);
  if (!arrow) return false;
  await p.mouse.click(arrow.x + 8, arrow.y + 8); await p.waitForTimeout(500);
  const entry = (await hits(p, 742)).find(h => h.c >= 16 && h.type === 4 && h.text === option);
  if (!entry) { await p.mouse.click(arrow.x + 8, arrow.y + 8); await p.waitForTimeout(300); return false; }
  await p.mouse.click(entry.x + entry.w / 2, entry.y + entry.h / 2); await p.waitForTimeout(600);
  await acceptSetting(p);
  return true;
}
/** Some rows (anti-aliasing, renderer) open the original "Accept this setting?" countdown dialog: Confirm keeps the change. Returns true when it was shown. */
export async function acceptSetting(p: Page, confirm = true): Promise<boolean> {
  const want = confirm ? 'Confirm' : 'Cancel';
  const hit = await p.evaluate(want => { const ui = (window as any).__view.ui, r = ui.canvas.getBoundingClientRect(), k = r.width / ui.canvas.width;
    const hs = (ui.painter.hits as any[]).filter(h => h.widget.type === 4 && h.widget.text === want); const h = hs[hs.length - 1]; return h ? { x: r.left + (h.clip[0] + h.clip[2]) / 2 * k, y: r.top + (h.clip[1] + h.clip[3]) / 2 * k } : null; }, want);
  if (!hit) return false; await p.mouse.click(hit.x, hit.y); await p.waitForTimeout(700); return true;
}
/** Option texts offered by the dropdown of row `label` (opened and closed again). */
export async function rowOptions(p: Page, label: string): Promise<string[]> {
  const l = await scrollToRow(p, label); if (!l) return [];
  const arrow = (await hits(p, 977)).find(h => h.type === 5 && h.w === 16 && Math.abs(h.y - l.y) < 4 && h.x > l.x + 190 && h.x < l.x + 260);
  if (!arrow) return [];
  await p.mouse.click(arrow.x + 8, arrow.y + 8); await p.waitForTimeout(500);
  const texts = (await hits(p, 742)).filter(h => h.c >= 16 && h.type === 4 && h.text.trim()).map(h => h.text);
  await p.mouse.click(arrow.x + 8, arrow.y + 8); await p.waitForTimeout(300);
  return texts;
}
export const sceneQ = (p: Page) => p.evaluate(() => { const s = (window as any).__scene; return { ...s.q, frameCap: s.frameCap, brightness: s.brightness, roofRemoval: s.roofRemoval, quality: s.quality }; });
