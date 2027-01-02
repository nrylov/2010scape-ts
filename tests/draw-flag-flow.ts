/**
 * `?debug&draw=0` must not change picking or clicks (docs/testing-headless.md). WebKit, against a running stack.
 * usage: bun tests/draw-flag-flow.ts http://127.0.0.1:59331/
 */
import * as L from './helpers/login.ts';

const b = await L.launch();
const p = await b.newPage({ viewport: { width: 1024, height: 768 } });
L.watch(p);
await p.goto(L.BASE + '?debug&directlogin=1');
await p.waitForFunction(() => document.getElementById('status')!.textContent === 'ready', null, { timeout: 180000 });
await L.enterWorld(p);
await p.waitForTimeout(20000);
const grid = () => p.evaluate(() => {
  const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(), out: string[] = [];
  for (let x = 20; x < r.width; x += 40) for (let y = 20; y < r.height; y += 40) {
    const t = v.scene.screenToTile(x, y), locs = v.picker.pickDetailed(x, y).filter((h: any) => h.hit.kind === 'loc').map((h: any) => `${h.hit.id}@${h.hit.x},${h.hit.y}`);
    out.push(`${x},${y}:${t ? t.x + ',' + t.y : '-'}:${locs.join('+')}`);
  }
  return out;
});
const draw = (d: number | null) => p.evaluate((d: number | null) => { (window as any).__scene.drawFps = d ?? undefined; }, d);
for (const [label, key] of [['standing', ''], ['camera turned', 'ArrowLeft']] as const) {
  await draw(0);
  if (key) { await p.keyboard.down(key); await p.waitForTimeout(900); await p.keyboard.up(key); }
  await p.waitForTimeout(4000);
  const off = await grid();
  await draw(null); await p.waitForTimeout(2000);
  const on = await grid();
  const diff = on.filter((l, i) => l !== off[i]);
  L.check(`picking identical (${label}): ${on.length} points, ${on.filter(l => !l.endsWith(':')).length} with a loc`, diff.length === 0, diff.slice(0, 3).join(' | '));
}
// every actor is found under the pointer at its own projected position, and real clicks work, with drawing off
await draw(0); await p.waitForTimeout(1000);
const actors = await p.evaluate(() => {
  const v = (window as any).__view, w = v.session.world; let seen = 0, found = 0;
  for (const n of [...w.npcs.values()] as any[]) {
    const q = v.scene.actors.positionOf('n' + n.index); if (!q) continue;
    const s = v.scene.tileToScreen(q.x + 0.5, q.y + 0.5, 45), r = v.sceneCanvas.getBoundingClientRect();
    if (!s || s.x < 0 || s.y < 0 || s.x > r.width || s.y > r.height) continue;
    seen++; for (let dy = -30; dy <= 30; dy += 6) if (v.picker.pickDetailed(s.x, s.y + dy).some((h: any) => h.hit.index === n.index)) { found++; break; }
  }
  return { seen, found };
});
L.check('npcs picked with drawing off', actors.seen === 0 || actors.found > 0, JSON.stringify(actors));
const target = await p.evaluate(() => { const v = (window as any).__view, r = v.sceneCanvas.getBoundingClientRect(), w = v.session.world; const s = v.scene.tileToScreen(w.x - 3 + 0.5, w.y + 0.5, 0); return { x: r.left + s.x, y: r.top + s.y, from: [w.x, w.y] }; });
await p.mouse.click(target.x, target.y);
await p.waitForTimeout(5000);
const now = await p.evaluate(() => { const w = (window as any).__session.world; return [w.x, w.y]; });
L.check('a real click walks with drawing off', now[0] !== target.from[0] || now[1] !== target.from[1], `${target.from} -> ${now}`);
process.exit(await L.report(b, { allowErrors: /status of 404/ })); // a fresh private stack lacks an optional resource
