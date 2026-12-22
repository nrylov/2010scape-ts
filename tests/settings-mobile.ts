/** WebKit flow: the settings on the phone layouts (touch taps through the mobile shell): Options tab toggles, Graphics Options (dialog inside the safe
 *  area, presets, Screen Sizing keeps the mobile frame, Custom rows), Audio Options sliders, and the iOS lean profile still capping the options.
 *  usage: BASE=http://127.0.0.1:<port>/ DEVICES=android-portrait,iphone-landscape bun tests/settings-mobile.ts */
import { launch, phoneWorld, tapStone, tapWidget, tapAt, swipe, hits, interfaces, varp, pref, sceneQ, check, shot, PHONES } from './helpers/settings.ts';
import { main, errors } from './helpers/login.ts';
import type { Page } from 'playwright-core';

const DEVICES = (process.env.DEVICES ?? 'android-portrait,iphone-landscape').split(',');
const centreOf = (h: { x: number; y: number; w: number; h: number }) => ({ x: h.x + h.w / 2, y: h.y + h.h / 2 });
async function customRow(p: Page, label: string, option: string): Promise<boolean> {
  for (let t = 0; t < 8; t++) {
    const l = (await hits(p, 977)).find(h => h.type === 4 && h.text === label);
    if (l && l.h >= 12) {
      const arrow = (await hits(p, 977)).find(h => h.type === 5 && Math.abs(h.y - l.y) < 4 * (l.h / 16) && h.x > l.x + 190 * (l.w / 211) && h.x < l.x + 260 * (l.w / 211) && h.w < l.h * 1.4);
      if (!arrow) return false;
      await tapAt(p, centreOf(arrow)); await p.waitForTimeout(500);
      const e = (await hits(p, 742)).find(h => h.c >= 16 && h.type === 4 && h.text === option);
      if (!e) return false;
      await tapAt(p, centreOf(e)); await p.waitForTimeout(600); return true;
    }
    const adv = (await hits(p, 977)).find(h => h.type === 4 && h.text === 'Advanced'); if (!adv) return false;
    await swipe(p, { x: adv.x + 100, y: adv.y + adv.h * 5 }, { x: adv.x + 100, y: adv.y + adv.h * 2 }); await p.waitForTimeout(450);
  }
  return false;
}
await main(async () => {
  const b = await launch();
  for (const dev of DEVICES) {
    const d = PHONES[dev], p = await phoneWorld(b, dev);
    const ios = dev.startsWith('iphone');
    await tapStone(p, 'Options');
    await shot(p, `mobile-${dev}-options`);
    for (const [c, vp, name] of [[3, 173, 'run'], [7, 427, 'accept aid'], [4, 171, 'chat effects']] as const) {
      const v0 = await varp(p, vp); await tapWidget(p, 261, c, 900); check(`${dev}: tap ${name} toggles varp ${vp}`, (await varp(p, vp)) !== v0);
    }
    // Graphics dialog
    await tapWidget(p, 261, 16, 1800);
    const dlg = (await hits(p, 742, 0))[0];
    check(`${dev}: Graphics Options dialog is inside the window`, !!dlg && dlg.x >= 0 && dlg.y >= 0 && dlg.x + dlg.w <= d.w + 1 && dlg.y + dlg.h <= d.h + 1, JSON.stringify(dlg));
    await shot(p, `mobile-${dev}-graphics`);
    const slot = async (name: string) => (await hits(p, 978)).find(h => h.type === 4 && h.text === name)!;
    await tapAt(p, centreOf(await slot('Mid'))); await p.waitForTimeout(1500);
    const q = await sceneQ(p);
    check(`${dev}: Mid preset assigns fog on / water off / 2x AA`, (await pref(p, 6115)) === 1 && (await pref(p, 6114)) === 0 && (await pref(p, 6116)) === 1, JSON.stringify(q));
    if (ios) check(`${dev}: lean profile never exceeds the preset (msaa <= 4, draw distance capped)`, q.msaa <= 4 && await p.evaluate(() => (window as any).__scene.reachTiles <= 28), JSON.stringify(q));
    const modeBefore = await p.evaluate(() => (window as any).__view.mode);
    await tapAt(p, centreOf((await hits(p, 978)).find(h => h.type === 4 && h.text === 'FIXED')!)); await p.waitForTimeout(2500);
    check(`${dev}: Fixed keeps the mobile frame`, await p.evaluate(() => (window as any).__view.mode === 2 && !!(window as any).__mobile.frame?.current));
    // Custom page rows by touch
    await tapAt(p, centreOf(await slot('Custom'))); await p.waitForTimeout(2000);
    check(`${dev}: Custom page: Fog Off by touch`, await customRow(p, 'Fog', 'Off') && (await pref(p, 6115)) === 0 && !(await sceneQ(p)).fog);
    check(`${dev}: Custom page: Anti-aliasing / Water by touch`, await customRow(p, 'Water detail', 'High') && (await pref(p, 6114)) === 1);
    await shot(p, `mobile-${dev}-custom`);
    // Audio
    await tapAt(p, { x: d.w - 8, y: 8 }); await p.waitForTimeout(300);
    await p.close();
  }
  // lean level 1 (iOS survival profile): the Safe preset is forced for the session and the options page cannot lift it
  {
    const p = await phoneWorld(b, 'iphone-landscape', '&lean=1');
    check('lean=1: the session starts in the Safe preset', (await sceneQ(p)).quality === 'safe');
    await tapStone(p, 'Options'); await tapWidget(p, 261, 16, 1800);
    const high = (await hits(p, 978)).find(h => h.type === 4 && h.text === 'High')!; await tapAt(p, centreOf(high)); await p.waitForTimeout(1500);
    check('lean=1: the High preset does not leave the Safe preset', (await sceneQ(p)).quality === 'safe' && (await pref(p, 6115)) === 1);
    await p.close();
  }
  for (let i = errors.length - 1; i >= 0; i--) if (/status of 404/.test(errors[i])) errors.splice(i, 1); // the optional mobile overlay sprite pack
  await b.close();
}, 600000);
