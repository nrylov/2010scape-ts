/**
 * Take a ground item from a distance in WebKit: the server walks to it (the 623 client sends only the action packet; its path-finder
 * `pea.a`/`bm.a` just sets the destination flag). Asserts the pickup, the final tile and the flag. usage: bun tests/ground-item-flow.ts [baseUrl]
 */
import { start } from './interaction-helpers.ts';
const t = await start('gitem' + Math.floor(Math.random() * 1e5));
const { p } = t;
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(detail)}`); if (!ok) failed++; };
const pos = () => p.evaluate(() => { const w = (window as any).__session.world; return { x: w.x, y: w.y }; });
const flag = () => p.evaluate(() => (window as any).__view.flag ?? null);
const cases: [string, number, number, boolean][] = [['2 south', 0, -2, true], ['5 south', 1, -5, true], ['9 south', -1, -9, true], ['diagonal 3', 3, -3, true], ['diagonal 6 NE', 6, 6, false], ['other side of wall', 0, 12, false]];
for (const [name, dx, dy, click] of cases) {
  await t.cmd('empty'); await p.waitForTimeout(500); await t.cmd('item 1511 1'); await p.waitForTimeout(1200);
  const lg = (await t.widgetPoint('h.widget.itemId === 1511'))!;
  await t.menuPick(lg.x, lg.y, 'Drop'); await p.waitForTimeout(1500);
  const me0 = await pos();
  const g = await p.evaluate(m => (window as any).__session.world.groundItems.find((q: any) => q.id === 1511 && q.x === m.x && q.y === m.y), me0);
  check(`${name}: item dropped`, !!g, g); if (!g) continue;
  await t.cmd(`tele ${g.x + dx} ${g.y + dy}`); await p.waitForTimeout(4500);
  const s1 = await pos();
  const sp = await p.evaluate(({ x, y }) => { const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(), s = v.scene.tileToScreen(x + 0.5, y + 0.5, 10); return s && s.y < 330 && s.x > 0 && s.x < 515 ? { x: r.left + s.x, y: r.top + s.y } : null; }, g);
  await t.sent(true);
  if (sp && click) { await p.mouse.move(sp.x, sp.y); await p.waitForTimeout(300); await p.mouse.click(sp.x, sp.y); }
  else await p.evaluate(({ x, y }) => (window as any).__session.send(55, new Uint8Array([y & 255, y >> 8, 1511 & 255, 1511 >> 8, 0, x & 255, x >> 8])), g);
  await p.waitForTimeout(150); const flagNow = await flag(); const frames: string[] = [];
  for (let i = 0; i < 20; i++) { await p.waitForTimeout(500); const q = await pos(); frames.push(`${q.x},${q.y}`); if (i === 2) await t.shot(`ground-walking-${name.replace(/\W+/g, '-')}`); }
  const sent = await t.sent(true);
  const end = await pos(); const got = (await t.widgetPoint('h.widget.itemId === 1511')) !== null;
  console.log(`${name}: ${s1.x},${s1.y} -> item ${g.x},${g.y} ends ${end.x},${end.y} picked=${got} flag=${flagNow ? `${flagNow.x},${flagNow.y}` : null} ops ${[...new Set(sent.map(x => x.op))].join()} path ${[...new Set(frames)].join(' ')}`);
  check(`${name}: picked up`, got);
  check(`${name}: ended on/next to the item`, Math.max(Math.abs(end.x - g.x), Math.abs(end.y - g.y)) <= 1, end);
  if (click && sp) check(`${name}: flag set on click, cleared after`, flagNow?.x === g.x && flagNow?.y === g.y && (await flag()) === null, flagNow);
}
await t.b.close(); process.exit(failed ? 1 : 0);
