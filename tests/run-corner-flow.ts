/**
 * WebKit flow: runs between the bank booths upstairs in Lumbridge Castle and the hallway, and checks every drawn frame of the runner against the
 * server's collision map: the drawn position may only pass from tile to tile where a step is possible. A second client watches the same run.
 * usage: SERVER_REPO=<2010scape checkout> CACHE_PATH=... XTEA_PATH=... bun tests/run-corner-flow.ts [baseUrl] (fixtures runcornera / runcornerb: rights 2, running, full run energy)
 */
import { check, enterWorld, errors, launch, main, openGame } from './helpers/login.ts';
import type { Page } from 'playwright-core';

const repo = process.env.SERVER_REPO!;
const { FileStore } = await import(`${repo}/packages/cache/src/store.ts`), { CollisionMap } = await import(`${repo}/packages/engine/src/game/collision.ts`);
const map = new CollisionMap(new FileStore(process.env.CACHE_PATH, process.env.XTEA_PATH));
/** [from, to] tiles on plane 2: round the frame of the bank doorway, and through it, both ways. */
const ROUTES = [[3208, 3220, 3206, 3214], [3208, 3220, 3206, 3224], [3209, 3220, 3206, 3216], [3210, 3220, 3206, 3213], [3209, 3217, 3206, 3223], [3208, 3217, 3206, 3222], [3210, 3217, 3206, 3226]];

const record = (p: Page, id: string) => p.evaluate(id => { const w = window as any, out: number[][] = w.__path = []; const f = () => { if (w.__path !== out) return; const d = w.__scene.actors.debugOf(id); if (d) out.push([d.x + 0.5, d.y + 0.5]); requestAnimationFrame(f); }; f(); }, id);
const recorded = (p: Page) => p.evaluate(() => { const w = window as any, r = w.__path as number[][]; w.__path = null; return r; });
/** Tile steps of the drawn path. Positions within 0.03 of a tile edge are skipped, so passing exactly over a corner counts as one diagonal step. */
function crossings(path: number[][]) {
  const bad: string[] = []; let moved = 0, x = Math.floor(path[0][0]), y = Math.floor(path[0][1]);
  const inside = (v: number) => { const f = v - Math.floor(v); return f > 0.03 && f < 0.97; };
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = path[i - 1], [bx, by] = path[i], n = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / 0.01));
    for (let k = 1; k <= n; k++) {
      const px = ax + (bx - ax) * k / n, py = ay + (by - ay) * k / n, nx = Math.floor(px), ny = Math.floor(py);
      if (!inside(px) || !inside(py) || (nx === x && ny === y)) continue;
      moved++; if (!map.canMove(x, y, 2, nx - x, ny - y)) bad.push(`${x},${y}->${nx},${ny}`);
      x = nx; y = ny;
    }
  }
  return { bad, moved };
}

await main(async () => {
  const b = await launch(), a = await openGame(b), c = await openGame(b);
  await enterWorld(a, 'runcornera'); await enterWorld(c, 'runcornerb');
  const at = () => a.evaluate(() => { const w = (window as any).__session.world; return [w.x, w.y, w.plane, w.index]; });
  const settle = async (x: number, y: number) => { for (let i = 0; i < 60; i++) { const q = await at(); if (q[0] === x && q[1] === y) break; await a.waitForTimeout(200); } await a.waitForTimeout(700); };
  await c.evaluate(() => (window as any).__session.command('tele 3206 3219 2')); await a.waitForTimeout(2500);
  const index = (await at())[3];
  for (const [x0, y0, x1, y1] of ROUTES) {
    await a.evaluate(([x, y]) => (window as any).__session.command(`tele ${x} ${y} 2`), [x0, y0]); await settle(x0, y0); await a.waitForTimeout(1200);
    for (const [tx, ty, dir] of [[x1, y1, 'out'], [x0, y0, 'in']] as const) {
      await record(a, 'self'); await record(c, `p${index}`);
      await a.evaluate(([x, y]) => (window as any).__session.walk(x, y), [tx, ty] as const); await settle(tx, ty);
      const q = await at(), own = crossings(await recorded(a)), seen = crossings(await recorded(c)), name = `${x0},${y0} ${dir} ${x1},${y1}`;
      check(`${name}: arrives`, q[0] === tx && q[1] === ty && q[2] === 2, q.join());
      check(`${name}: own character stays out of the walls`, own.moved > 0 && !own.bad.length, `${own.moved} tiles ${own.bad.join(' ')}`);
      check(`${name}: as another player sees it`, seen.moved > 0 && !seen.bad.length, `${seen.moved} tiles ${seen.bad.join(' ')}`);
    }
  }
  for (let i = errors.length - 1; i >= 0; i--) if (/status of 404/.test(errors[i])) errors.splice(i, 1); // optional files
  return b;
});
