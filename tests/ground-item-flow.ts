/**
 * Take a ground item from a distance in WebKit: the character must walk to the tile and pick it up (server walks; client sets the
 * destination flag like the original pea.a). usage: bun tests/ground-item-flow.ts [baseUrl]
 */
import { start } from './interaction-helpers.ts';
const t = await start('gitem' + Math.floor(Math.random() * 1e5));
const { p } = t;
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`); if (!ok) failed++; };
const pos = () => p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; });
const flag = () => p.evaluate(() => (window as any).__view.flag ?? null);
let target = { x: 0, y: 0 };
const groundCount = () => p.evaluate(t => (window as any).__session.world.groundItems.filter((q: any) => q.id === 1511 && q.x === t.x && q.y === t.y).length, target);
for (const [mode, dist] of [['menu', 4], ['left-click', 4], ['left-click', 9]] as const) {
  await t.cmd('empty'); await p.waitForTimeout(500); await t.cmd('item 1511 1'); await p.waitForTimeout(1200);
  const lg = (await t.widgetPoint('h.widget.itemId === 1511'))!;
  await t.menuPick(lg.x, lg.y, 'Drop'); await p.waitForTimeout(1500);
  const me0 = await pos();
  const g = await p.evaluate(m => (window as any).__session.world.groundItems.find((q: any) => q.id === 1511 && q.x === m.x && q.y === m.y), me0);
  check(`${mode}/${dist}: item dropped`, !!g, g); target = { x: g.x, y: g.y };
  await t.cmd(`tele ${g.x + 1} ${g.y - dist}`); await p.waitForTimeout(4500);
  const s1 = await pos();
  const sp = await p.evaluate(({ x, y }) => { const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(), s = v.scene.tileToScreen(x + 0.5, y + 0.5, 10); return s && { x: r.left + s.x, y: r.top + s.y }; }, g);
  check(`${mode}/${dist}: item on screen`, !!sp, sp);
  await t.sent(true);
  if (mode === 'menu') await t.menuPick(sp!.x, sp!.y, 'Take'); else { await p.mouse.move(sp!.x, sp!.y); await p.waitForTimeout(300); await p.mouse.click(sp!.x, sp!.y); }
  await p.waitForTimeout(100); const flagNow = await flag(); const frames: string[] = [];
  for (let i = 0; i < 14; i++) { await p.waitForTimeout(500); const q = await pos(); frames.push(`${q.x},${q.y}`); if (i === 2) await t.shot(`ground-walking-${mode}-${dist}`); }
  const sent = await t.sent(true);// console.log("op55", JSON.stringify(sent.filter(x => x.op === 55).map(x => x.body)), "remaining", await groundCount(), JSON.stringify(await p.evaluate(() => (window as any).__session.world.groundItems.map((q: any) => [q.id, q.x, q.y]))), JSON.stringify(await t.chat(6)), "inv", JSON.stringify(await p.evaluate(() => (window as any).__view.ui.commands ? 1 : 0)));
  console.log(`${mode}/${dist}: start ${JSON.stringify(s1)} item ${g.x},${g.y} flag-after-click ${JSON.stringify(flagNow)} frames ${frames.join(' ')} ops ${sent.map(x => x.op).join()}`);
  check(`${mode}/${dist}: walked and took it`, (await t.widgetPoint('h.widget.itemId === 1511')) !== null && frames.some(f => f !== `${s1.x},${s1.y}`), frames);
  if (mode !== 'menu') check(`${mode}/${dist}: destination flag set to the item tile on click`, flagNow?.x === g.x && flagNow?.y === g.y, flagNow);
  check(`${mode}/${dist}: flag cleared once the walk ended`, (await flag()) === null, await flag());
}
await t.shot('ground-after');
await t.b.close(); process.exit(failed ? 1 : 0);
