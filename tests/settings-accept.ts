/** WebKit flow: the original "Accept this setting?" countdown (interface 883, scripts 2700-2705): anti-aliasing, renderer and fullscreen
 *  switches revert on Cancel, after 15 s and on reload, and stay after Confirm; Fixed/Resizeable asks nothing.
 *  usage: BASE=http://127.0.0.1:<port>/ bun tests/settings-accept.ts */
import { launch, desktopWorld, openOptions, openCustomGraphics, click, hits, pref, stored, sceneQ, check, shot, rowValue, scrollToRow, acceptSetting, until } from './helpers/settings.ts';
import { main } from './helpers/login.ts';
import type { Page } from 'playwright-core';

const open = async (p: Page) => (await hits(p, 883)).some(h => h.text === 'Accept this setting?');
const countdown = async (p: Page) => (await hits(p, 883, 16))[0]?.text ?? '';
/** Picks `option` in the Custom page dropdown of `label` without answering the dialog. */
async function pick(p: Page, label: string, option: string) {
  const l = (await scrollToRow(p, label))!;
  const arrow = (await hits(p, 977)).find(h => h.type === 5 && h.w === 16 && Math.abs(h.y - l.y) < 4 && h.x > l.x + 190 && h.x < l.x + 260)!;
  await p.mouse.click(arrow.x + 8, arrow.y + 8); await p.waitForTimeout(500);
  const e = (await hits(p, 742)).find(h => h.c >= 16 && h.type === 4 && h.text === option)!;
  await p.mouse.click(e.x + e.w / 2, e.y + e.h / 2); await p.waitForTimeout(1000);
}
const graphics = async (p: Page) => { if ((await hits(p, 978)).some(h => h.text === 'RESIZEABLE')) return; await openOptions(p).catch(() => {}); if (!(await hits(p, 261)).length) await openOptions(p); await click(p, 261, 16, 1500); };
const press = async (p: Page, name: string) => { await graphics(p); const h = (await hits(p, 978)).find(h => h.text.toUpperCase() === name)!; await p.mouse.click(h.x + h.w / 2, h.y + h.h / 2); await p.waitForTimeout(2000); };
/** Headless WebKit has no Fullscreen API: a stand-in that records the element and fires fullscreenchange. */
const FAKE_FULLSCREEN = `let el = null; const fire = () => document.dispatchEvent(new Event('fullscreenchange'));
  Object.defineProperty(document, 'fullscreenEnabled', { get: () => true }); Object.defineProperty(document, 'fullscreenElement', { get: () => el });
  Element.prototype.requestFullscreen = function () { el = this; fire(); return Promise.resolve(); }; document.exitFullscreen = () => { el = null; fire(); return Promise.resolve(); };`;

await main(async () => {
  const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } });
  await ctx.addInitScript(FAKE_FULLSCREEN);
  const name = 'ac' + Math.floor(Math.random() * 1e6);
  let p = await desktopWorld(ctx, '', undefined, name);
  await openCustomGraphics(p);
  const before = await rowValue(p, 'Anti-aliasing'), msaa = (await sceneQ(p)).msaa;
  const want = before === '2x' ? '4x' : '2x';
  console.log('anti-aliasing is', before);
  await pick(p, 'Anti-aliasing', want);
  const t0 = await countdown(p); await shot(p, 'accept-dialog');
  check('anti-aliasing opens the countdown', await open(p), t0);
  await p.waitForTimeout(2000);
  check('the countdown runs', (await countdown(p)) !== t0, `${t0} -> ${await countdown(p)}`);
  check('Cancel restores anti-aliasing', await acceptSetting(p, false) && !(await open(p)) && (await sceneQ(p)).msaa === msaa, JSON.stringify(await sceneQ(p)));
  await openCustomGraphics(p).catch(() => {});
  await pick(p, 'Anti-aliasing', want); await p.waitForTimeout(16000);
  check('no answer for 15 s restores anti-aliasing', !(await open(p)) && (await sceneQ(p)).msaa === msaa, JSON.stringify(await sceneQ(p)));
  await openCustomGraphics(p).catch(() => {});
  await pick(p, 'Anti-aliasing', want); check('dialog open before reload', await open(p));
  await p.close(); p = await desktopWorld(ctx, '', undefined, name + 'b');
  check('reload during the countdown does not keep the change', (await sceneQ(p)).msaa === msaa, JSON.stringify(await sceneQ(p)));
  await openCustomGraphics(p); await pick(p, 'Anti-aliasing', want); await acceptSetting(p, true);
  const kept = (await sceneQ(p)).msaa;
  await p.close(); p = await desktopWorld(ctx, '', undefined, name + 'c');
  check('Confirm keeps it over a reload', kept !== msaa && (await sceneQ(p)).msaa === kept, `${msaa} ${kept} ${(await sceneQ(p)).msaa}`);

  // Screen Sizing: Fixed / Resizeable asks nothing; Fullscreen asks and Cancel / timeout / Esc leave it again
  await graphics(p);
  const texts = (await hits(p, 978)).filter(h => h.text.trim()).map(h => h.text); console.log('page 978:', JSON.stringify(texts));
  const full = async () => p.evaluate(() => [(window as any).__view.mode, !!document.fullscreenElement]);
  await press(p, 'RESIZEABLE'); check('Resizeable asks nothing', !(await open(p)) && (await pref(p, 5308)) === 2);
  await press(p, 'FIXED'); check('Fixed asks nothing', !(await open(p)) && (await pref(p, 5308)) === 1);
  const goFull = async () => { await press(p, 'FULLSCREEN'); };
  await goFull();
  check('Fullscreen asks to accept', await open(p), JSON.stringify(await full()));
  await acceptSetting(p, false); await p.waitForTimeout(1500);
  check('Cancel leaves fullscreen', JSON.stringify(await full()) === '[1,false]', JSON.stringify(await full()));
  await goFull(); await p.evaluate(() => document.exitFullscreen()); await p.waitForTimeout(1500);
  check('leaving fullscreen (Esc) closes the dialog', !(await open(p)) && (await full())[0] === 1, JSON.stringify(await full()));
  await b.close();
}, 300000);
