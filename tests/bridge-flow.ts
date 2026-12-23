/**
 * WebKit flow: everything that stands on a bridge is at deck height (client tda.a, SceneData.groundHeight): the player, an NPC, a dropped pile,
 * tile graphics, a projectile, the overlay projection (overhead text, hit splats, hint arrows, outlines), the walk-here pick and the camera focus. Lumbridge bridge (outer row y=3226) and the
 * Barbarian Village bridge (outer row y=3421). Effects are injected on the client side.
 * usage: bun tests/bridge-flow.ts [baseUrl] [tag] -> local/bridge-<tag>-<place>.png
 */
import { start } from './interaction-helpers.ts';
const tag = process.argv[3] ?? 'run';
const t = await start(`bridge${tag}`.slice(0, 12), process.argv[2], { x: 3240, y: 3226 }); const { p } = t; let failed = 0;
const check = (n: string, ok: boolean, i: unknown = '') => { console.log(ok ? 'PASS' : 'FAIL', n, typeof i === 'string' ? i : JSON.stringify(i)); if (!ok) failed++; };
await p.evaluate(() => { const pl = (window as any).__plugins; pl.setEnabled('tile-indicators', true, false); pl.setConfigValue('tile-indicators', 'current', true); pl.setConfigValue('tile-indicators', 'npcs', true); });
for (const [place, x, y, yaw] of [['lumbridge', 3243, 3226, 380], ['barbarian', 3105, 3421, 1100]] as const) {
  await t.cmd(`tele ${x} ${y}`); await p.waitForTimeout(6000);
  await t.cmd('npc 1'); await p.waitForTimeout(2000);
  await p.evaluate(yaw => (window as any).__view.gcam.setFromApi(yaw, 140), yaw); // along the deck / under the roof of the wooden bridge
  await p.waitForTimeout(1500);
  await p.screenshot({ path: `local/bridge-${tag}-${place}-low.png` });
  const r = await p.evaluate(async ([x, y]) => {
    const w = window as any, v = w.__view, sc = v.scene, d = sc.data, world = v.session.world, fx = w.__effects, wait = (ms: number) => new Promise(r => setTimeout(r, ms));
    // expected: bilinear on the plane-1 heightmap of the tile, computed here from raw heights
    const deck = (fx: number, fy: number) => { const X = Math.floor(fx), Y = Math.floor(fy), a = fx - X, b = fy - Y, h = (i: number, j: number) => d.height(1, X + i, Y + j); return -((h(0, 0) * (1 - a) + h(1, 0) * a) * (1 - b) + (h(0, 1) * (1 - a) + h(1, 1) * a) * b); };
    const c: [number, number] = [x + 0.5, y + 0.5], q = { x: 0, z: 0, ground: 0, yaw: 0 }, out: any = { me: [world.x, world.y, world.plane], bridged: d.bridged(x, y), deck: deck(...c), bed: -d.height(0, x + 1, y + 1) };
    sc.actors.placementOf('self', q); out.self = q.ground;
    out.npcs = [...world.npcs.values()].filter((n: any) => d.bridged(n.x, n.y)).map((n: any) => { sc.actors.placementOf('n' + n.index, q); return [n.id, q.x / 128, q.z / 128, q.ground, deck(q.x / 128, q.z / 128)]; });
    world.groundItems.push({ id: 1127, amount: 1, x: x + 1, y, plane: 0 }); world.groundRev++;
    await wait(2500);
    const pile = [...fx.piles.values()].find((g: any) => g.x === x + 1 && g.y === y); out.pile = pile?.place && [pile.place.y, deck(x + 1 + 0.5, y + 0.5)];
    fx.tileGraphic(74, x, y, 0, 0, 0, 0);
    fx.projectile({ id: 91, x: x - 2, y, plane: 0, dx: 4, dy: 0, target: 0, startHeight: 0, endHeight: 0, delay: 0, arrival: 100, slope: 0, offset: 0, flag: true });
    for (let i = 0; i < 60 && !(out.shot && out.graphic); i++) { await wait(30); const s = fx.shots.at(-1); if (s?.started && !out.shot && d.bridged(Math.floor(s.flight.x / 128), y)) out.shot = [s.flight.h, deck(s.flight.x / 128, s.flight.z / 128)]; if (!out.graphic) { const g = fx.placed.find((o: any) => /^t/.test(o.key ?? '')); if (g) out.graphic = [g.y, deck(...c)]; } }
    // the deck centre projected from raw heights must agree with the renderer's own projection, and the pick must return the tile
    const pv = sc.pickView(), m = pv.viewProj, X = c[0] * 128, Y = deck(...c) + 200, Z = -c[1] * 128, W = m[3] * X + m[7] * Y + m[11] * Z + m[15], head = sc.tileToScreen(...c, 200);
    out.overlay = Math.hypot(head.x - ((m[0] * X + m[4] * Y + m[8] * Z + m[12]) / W * 0.5 + 0.5) * pv.width, head.y - (0.5 - (m[1] * X + m[5] * Y + m[9] * Z + m[13]) / W * 0.5) * pv.height);
    const s = sc.tileToScreen(...c); const hit = s && sc.screenToTile(s.x, s.y); out.pick = hit && [hit.x, hit.y];
    out.camera = [sc.heightAt(...c), deck(...c)];
    const far = [sc.tileToScreen(x, y + 1, 0, { x, y }), sc.tileToScreen(x, y + 0.999, 0)]; out.corner = Math.hypot(far[0].x - far[1].x, far[0].y - far[1].y);
    return out;
  }, [x, y] as const);
  await p.waitForTimeout(400); await p.screenshot({ path: `local/bridge-${tag}-${place}.png` });
  const near = (a: number, b: number, e = 4) => Math.abs(a - b) <= e;
  check(`${place}: standing on a flagged deck tile`, r.bridged && r.me[0] === x && r.me[1] === y && r.me[2] === 0, r.me);
  check(`${place}: player`, near(r.self, r.deck), { got: r.self, deck: r.deck, bed: r.bed });
  check(`${place}: npcs on the deck`, r.npcs.length > 0 && r.npcs.every((n: number[]) => near(n[3], n[4])), r.npcs);
  check(`${place}: item pile`, !!r.pile && near(r.pile[0], r.pile[1], 12), r.pile);
  check(`${place}: tile graphic`, !!r.graphic && near(r.graphic[0], r.graphic[1]), r.graphic);
  check(`${place}: ground-following projectile`, !!r.shot && near(r.shot[0], r.shot[1], 12), r.shot);
  check(`${place}: overlay projection`, r.overlay < 1, r.overlay);
  check(`${place}: walk-here pick`, r.pick?.[0] === x && r.pick?.[1] === y, r.pick);
  check(`${place}: camera focus`, near(r.camera[0], r.camera[1]), r.camera);
  check(`${place}: outline corner`, r.corner < 3, r.corner);
}
const errs = t.errors.filter(e => !e.includes('404')); check('no page errors', !errs.length, errs.slice(0, 3));
await t.b.close(); process.exit(failed ? 1 : 0);
