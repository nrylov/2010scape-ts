/** WebKit flow: Min / Low / Mid / High presets (each assigns the original's preference bundle, src/ui/graphicsPresets.ts), brightness steps and the
 *  Screen Sizing buttons of the Graphics Options dialog; reload keeps the choices.  usage: BASE=http://127.0.0.1:<port>/ bun tests/settings-presets.ts */
import { launch, desktopWorld, openOptions, openCustomGraphics, click, hits, pref, sceneQ, stored, check, shot, rowValue } from './helpers/settings.ts';
import { main } from './helpers/login.ts';
import { PRESET_FIELDS } from '../src/ui/graphicsPresets.ts';

const PRESETS = [['Min', 'safe'], ['Low', 'safe'], ['Mid', 'high'], ['High', 'high']] as const;
await main(async () => {
  const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } });
  const p = await desktopWorld(ctx, '&mode=fixed');
  await openOptions(p); await click(p, 261, 16, 1500);
  const slot = (name: string) => hits(p, 978).then(hs => hs.find(h => h.type === 4 && h.text === name)!);
  for (let level = 1; level <= 4; level++) {
    const [name, quality] = PRESETS[level - 1];
    const b0 = await slot(name); await p.mouse.click(b0.x + b0.w / 2, b0.y + b0.h / 2); await p.waitForTimeout(1500);
    const q = await sceneQ(p); let bad: string[] = [];
    for (const [getter, values] of PRESET_FIELDS) { const v = await pref(p, getter); if (v !== values[level - 1]) bad.push(`${getter}=${v} want ${values[level - 1]}`); }
    check(`${name} preset assigns its preference bundle`, bad.length === 0, bad.join(', '));
    check(`${name} preset renderer is ${quality}`, q.quality === quality, JSON.stringify(q));
    if (quality === 'high') check(`${name} preset options reach the renderer`, q.fog === (level >= 3) && q.water === (level === 4) && q.msaa === (level === 4 ? 4 : 2), JSON.stringify(q));
    await shot(p, `preset-${name.toLowerCase()}`);
  }
  // after High, the Custom page shows the High bundle
  await p.mouse.click(619, 19); await p.waitForTimeout(500);
  await openCustomGraphics(p);
  check('Custom page after High: fog On, water High, shadows Dynamic', (await rowValue(p, 'Fog')) === 'On' && (await rowValue(p, 'Water detail')) === 'High' && (await rowValue(p, 'Scenery shadows')) === 'Dynamic');
  // brightness: the slider track maps the click position to 1..4 (6001/6101) and the scene's ambient light follows
  const tr = (await hits(p, 977)).find(h => h.c === 49)!;
  for (const [f, want] of [[0.02, 1], [0.4, 2], [0.6, 3], [0.98, 4], [0.02, 1]] as const) {
    await p.mouse.click(tr.x + tr.w * f, tr.y + tr.h / 2); await p.waitForTimeout(500);
    check(`brightness click at ${Math.round(f * 100)}% of the track = ${want}`, (await pref(p, 6101)) === want && (await sceneQ(p)).brightness === want);
  }
  check('brightness stored', (await stored(p))?.v?.[6101] === 1);
  // Screen Sizing buttons (the display-mode switch itself is covered by tests/layout-settings.ts)
  await p.mouse.click(619, 19); await p.waitForTimeout(500);
  await openOptions(p); await click(p, 261, 16, 1500);
  const resizable = (await hits(p, 978)).find(h => h.type === 4 && h.text === 'RESIZEABLE')!;
  await p.mouse.click(resizable.x + 20, resizable.y + 4); await p.waitForTimeout(3500);
  check('Resizeable switches the frame', await p.evaluate(() => (window as any).__view.mode) === 2 && (await pref(p, 5308)) === 2);
  // reload (same browser context): preset bundle, brightness and screen size come back
  await p.close();
  const p2 = await desktopWorld(ctx, '');
  check('reload keeps brightness, fog and resizable mode', (await pref(p2, 6101)) === 1 && (await pref(p2, 6115)) === 1 && await p2.evaluate(() => (window as any).__view.mode) === 2);
  check('reload applies the stored options to the renderer', (await sceneQ(p2)).brightness === 1 && (await sceneQ(p2)).msaa === 4);
  await b.close();
}, 300000);
