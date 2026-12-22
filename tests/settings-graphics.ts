/** WebKit flow: every row of the Custom Graphics Options page (interface 977), the Min/Low/Mid/High presets, brightness and persistence.
 *  Each row is changed through the real dropdown; the CS2 getter value, the page's displayed value, the stored preference and the renderer
 *  setting that must follow (SceneRenderer.q) are checked. docs/SETTINGS.md lists what has no renderer effect.
 *  usage: BASE=http://127.0.0.1:<port>/ bun tests/settings-graphics.ts   (needs the scratch stack, see docs/SETTINGS.md) */
import { launch, desktopWorld, openCustomGraphics, openOptions, rowValue, chooseRow, pref, sceneQ, stored, click, hits, check, shot, until } from './helpers/settings.ts';
import { main } from './helpers/login.ts';

type Q = Awaited<ReturnType<typeof sceneQ>>;
/** label, [option text, preference value, optional renderer assertion]. */
const ROWS: { label: string; getter: number; options: [string, number, ((q: Q) => boolean)?][] }[] = [
  { label: 'Fog', getter: 6115, options: [['Off', 0, q => !q.fog], ['On', 1, q => q.fog]] },
  { label: 'Water detail', getter: 6114, options: [['Low', 0, q => !q.water], ['High', 1, q => q.water]] },
  { label: 'Lighting detail', getter: 6112, options: [['Low', 0, q => q.lighting === 'baked'], ['High', 1, q => q.lighting === 'environment']] },
  { label: 'Scenery shadows', getter: 6111, options: [['None', 0, q => !q.shadows], ['Static', 1, q => q.shadows], ['Dynamic', 2, q => q.shadows]] },
  { label: 'Anti-aliasing', getter: 6116, options: [['None', 0, q => q.msaa === 0], ['2x', 1, q => q.msaa === 2], ['4x', 2, q => q.msaa === 4]] },
  { label: 'CPU usage', getter: 6135, options: [['Very low', 0, q => q.frameCap === 20], ['Low', 1, q => q.frameCap === 30], ['Normal', 2, q => q.frameCap === 60], ['High', 3, q => q.frameCap === 0], ['Maximum', 4, q => q.frameCap === 0]] },
  { label: 'Remove roofs', getter: 6103, options: [['Always', 0, q => !q.roofRemoval], ['Selectively', 1, q => q.roofRemoval]] },
  { label: 'Ground decoration', getter: 6105, options: [['Off', 0], ['On', 1]] },
  { label: 'Idle animations', getter: 6129, options: [['Few', 0], ['Many', 1], ['All', 2]] },
  { label: 'Flickering effects', getter: 6108, options: [['Off', 0], ['On', 1]] },
  { label: 'Character shadows', getter: 6110, options: [['Off', 0], ['On', 1]] },
  { label: 'Particles', getter: 6123, options: [['Low', 0, q => q.particleDetail === 0], ['Medium', 1, q => q.particleDetail === 1], ['High', 2, q => q.particleDetail === 2]] },
  { label: 'Custom cursors', getter: 6128, options: [['Off', 0], ['On', 1]] },
];

await main(async () => {
  const b = await launch();
  const ctx = await b.newContext({ viewport: { width: 1024, height: 768 } });
  const p = await desktopWorld(ctx, '&mode=fixed');
  await openCustomGraphics(p);
  await shot(p, 'graphics-custom-default');
  const initial: Record<number, number | undefined> = {}; for (const r of ROWS) initial[r.getter] = await pref(p, r.getter);
  for (const row of ROWS) {
    for (const [text, value, effect] of row.options) {
      const ok = await chooseRow(p, row.label, text);
      if (!ok) { check(`${row.label}: ${text} selectable`, false); continue; }
      const v = await pref(p, row.getter), shown = await rowValue(p, row.label), q = await sceneQ(p);
      check(`${row.label} = ${text}: getter ${row.getter} = ${value}, row shows it`, v === value && shown === text, JSON.stringify({ v, shown }));
      if (effect) check(`${row.label} = ${text}: renderer follows`, effect(q), JSON.stringify(q));
      if (value !== initial[row.getter]) check(`${row.label} = ${text}: stored for the next visit`, (await stored(p))?.v?.[row.getter] === value);
    }
  }
  // Custom cursors On: the cursor of the hovered menu entry becomes a css cursor from the cache sprite; Off clears it
  await chooseRow(p, 'Custom cursors', 'On');
  const css = await p.evaluate(async () => { const v = (window as any).__view; v.ui.hoverCursor = 3; v.ui.onHoverCursor(3); await new Promise(r => setTimeout(r, 400)); return v.stage.style.cursor as string; });
  check('Custom cursors On: a hovered entry cursor is drawn from the cache sprite', /^url\(data:image\/png/.test(css) && / auto$/.test(css), css.slice(0, 60));
  await chooseRow(p, 'Custom cursors', 'Off');
  check('Custom cursors Off: the system cursor is back', await p.evaluate(() => { const v = (window as any).__view; v.ui.onHoverCursor(3); return v.stage.style.cursor === ''; }));
  // reload keeps the last choice of every row (new account: the old session is still online)
  const last = ROWS.map(r => [r.label, r.getter, r.options[r.options.length - 1]] as const);
  await p.close();
  const p2 = await desktopWorld(ctx, '&mode=fixed');
  for (const [label, getter, [text, value, effect]] of last) {
    check(`after reload ${label} = ${text}`, (await pref(p2, getter)) === value);
    if (effect) check(`after reload ${label}: renderer follows`, effect(await sceneQ(p2)));
  }
  await b.close();
}, 540000);
