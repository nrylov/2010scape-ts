/**
 * WebKit frame-sequence check: skilling animations are continuous. Chops a tree and fishes at spots (net/bait, cage, harpoon) while sampling
 * every rendered frame of the local player's animation (seq id, frame, hand override); the stand pose must not appear between chops and a
 * re-sent fishing animation must not restart at frame 0. usage: bun tests/skilling-anim-flow.ts [baseUrl] [chop|fish]
 */
import { start } from './interaction-helpers.ts';
const mode = process.argv[3] ?? 'chop';
const SPOTS: Record<string, { item: number; at: { x: number; y: number }; option: string }> = {
  net: { item: 303, at: { x: 3087, y: 3228 }, option: 'Net' }, bait: { item: 307, at: { x: 3087, y: 3228 }, option: 'Bait' },
  cage: { item: 301, at: { x: 2837, y: 3431 }, option: 'Cage' }, harpoon: { item: 311, at: { x: 2837, y: 3431 }, option: 'Harpoon' } };
const spot = SPOTS[mode];
const t = await start('sk' + mode[0] + Math.floor(Math.random() * 1e5), undefined, spot ? spot.at : { x: 3222, y: 3218 });
const { p } = t; let failed = 0;
const check = (n: string, ok: boolean, i = '') => { console.log(ok ? 'PASS' : 'FAIL', n, i); if (!ok) failed++; };
await t.cmd('empty');
await p.evaluate(() => { const w: any = window, v = w.__view, scene = w.__scene, world = w.__session.world;
  w.__rec = []; w.__find = (re: string) => { const rx = new RegExp(re), out: any[] = []; for (const l of scene.data.pickLocs.values()) for (const r of l) { const d = v.picker.defs.loc(r.p.id); if (d && rx.test(d.name ?? '') && r.level === world.plane) out.push({ id: r.p.id, x: r.p.x, y: r.p.y, d: Math.hypot(r.p.x - world.x, r.p.y - world.y) }); } return out.sort((a, b) => a.d - b.d); };
  const loop = () => { const d = scene.actors.debugOf('self'); if (d) w.__rec.push({ t: performance.now(), key: d.seqKey, frame: d.frame, hands: d.hands, act: d.action && d.action.id, n: d.action && scene.actors.anims.seqIfLoaded(d.action.id)?.frameIds.length }); requestAnimationFrame(loop); }; requestAnimationFrame(loop); });
const rec = async (ms: number) => { await p.evaluate(() => { (window as any).__rec.length = 0; }); await p.waitForTimeout(ms); return p.evaluate(() => (window as any).__rec as { t: number; key: string; frame: number; hands: boolean; act?: number; n?: number }[]); };
const analyse = (label: string, r: Awaited<ReturnType<typeof rec>>) => {
  const first = r.findIndex(x => x.act != null && x.act >= 0);
  check(`${label}: action seq played`, first >= 0, `samples ${r.length}`);
  if (first < 0) return;
  const rest = r.slice(first), id = String(rest[0].act);
  let last = rest.length - 1; while (last > 0 && !rest[last].key.startsWith(id + ':')) last--;   // the skilling may legitimately end (tree depleted, spot moved)
  const gaps = rest.slice(0, last).filter(x => !x.key.startsWith(id + ':')).length;
  check(`${label}: no stand-pose frames while skilling`, gaps === 0, `${gaps} of ${rest.length}`);
  let resets = 0, prev = -1, n = 0; for (const x of rest) { const f = x.frame % 1000; n = x.n ?? n; if (prev > 2 && f < prev && f <= 1 && prev < n - 2) resets++; prev = f; }
  check(`${label}: no mid-sequence restarts`, resets === 0, `${resets} (seq ${id}, ${n} frames)`);
  const hands = new Set(rest.map(x => x.hands)); console.log(label, 'hand-override states', [...hands].join(','));
};
if (mode === 'chop') {
  await t.cmd('item 1351 1'); await p.waitForTimeout(800);
  const tree = (await p.evaluate(() => (window as any).__find('^Tree$')))[0];
  await t.cmd(`tele ${tree.x + 1} ${tree.y - 2}`); await p.waitForTimeout(3500);
  const pt = await p.evaluate(([x, y]) => { const w: any = window, s = w.__scene.tileToScreen(x + 0.5, y + 0.5, 60), r = w.__view.sceneCanvas.getBoundingClientRect(); return { x: r.left + s.x, y: r.top + s.y }; }, [tree.x, tree.y]);
  await t.menuPick(pt.x, pt.y, 'Chop down');
  await p.waitForTimeout(1500);
  analyse('chop', await rec(15000));
  await p.screenshot({ path: 'local/skilling-chop.png' });
} else if (spot) {
  await t.cmd(`item ${spot.item} 1`); if (mode === 'bait') await t.cmd('item 313 100'); await t.cmd('setlevel fishing 60'); await p.waitForTimeout(800);
  const n = await p.evaluate(si => { const v = (window as any).__view, w = v.session.world; return [...w.npcs.values()].map((n: any) => ({ id: n.id, x: n.x, y: n.y, name: v.picker.defs.npc(n.id)?.name })).filter((n: any) => /ishing/.test(n.name ?? ''))[si]; }, Number(process.env.SPOT ?? 0));
  console.log('spot', JSON.stringify(n));
  if (!n) throw new Error('no fishing spot in view');
  await t.cmd(`tele ${n.x + (process.env.DX ? Number(process.env.DX) : 1)} ${n.y + (process.env.DY ? Number(process.env.DY) : 0)}`); await p.waitForTimeout(3500);
  const h = await t.npcAt(n.id); if (!h) throw new Error('spot not on screen');
  await t.menuPick(h.x, h.y, spot.option, 'Fishing spot');
  await p.waitForTimeout(2500);
  analyse(mode, await rec(Number(process.env.MS ?? 25000)));
  console.log('chat', JSON.stringify(await t.chat(4)));
  await p.screenshot({ path: `local/skilling-${mode}.png` });
}
console.log(failed ? 'FAILED' : 'OK'); await t.b.close(); process.exit(failed ? 1 : 0);
