/** Corner tiles of a run step (src/scene/walk-routes.ts, client dga.a / pe.a) and their use by the actor motion. */
import { describe, expect, test } from 'bun:test';
import { ActorMotion } from '../src/render/actors/motion.ts';
import { ActorSystem, type ActorInput } from '../src/render/actors/index.ts';
import { CollisionGrid } from '../src/scene/collision.ts';
import { tileIndex, type Placement } from '../src/scene/defs.ts';
import { WalkRoutes, routeCorners } from '../src/scene/walk-routes.ts';

const at = (x: number, y: number) => ({ x, y });
const type = (o = {}) => ({ solid: true, sizeX: 1, sizeY: 1, actions: [null, null, null, null, null], ...o });
/** The doorway of the bank upstairs in Lumbridge Castle: walls west of x 3208 with an opening at y 3218 and 3219. */
const DOORWAY: Placement[] = [3216, 3217, 3220, 3221].map(y => ({ id: 1, x: 3208, y, plane: 2, shape: 0, rotation: 0 }));
/** Scene data of one square; `live` holds server loc changes. */
function source(placements: Placement[], types: Record<number, object> = { 1: type() }) {
  const live: [string, any][] = [], settings = new Uint8Array(4 * 64 * 64);
  return { live, settings, terrain: async () => ({ settings }), placements: async () => placements, locType: async (id: number) => types[id], liveSignature: () => JSON.stringify(live) === '[]' ? '' : JSON.stringify(live), liveEntries: () => live,
    groundHeight: () => 0, varbitValue: () => 0, varpValue: () => 0 } as any;
}
async function routes(s: any) { const r = new WalkRoutes(s); await r.load(50, 50); return r; }

describe('run step corners', () => {
  test('open ground: straight and diagonal steps have none, a knight step turns at the straight tile', () => {
    const c = (x: number, y: number) => routeCorners(() => 0, at(10, 10), at(x, y));
    expect([c(12, 10), c(12, 12), c(11, 11), c(10, 10)]).toEqual([[], [], [], []]);
    expect([c(12, 11), c(11, 12), c(8, 9), c(9, 8)]).toEqual([[at(11, 10)], [at(10, 11)], [at(9, 10)], [at(10, 9)]]);
  });
  test('a door frame moves the corner into the opening, also for a one-tile diagonal', async () => {
    const r = await routes(source(DOORWAY));
    expect(r.corners(at(3208, 3220), at(3207, 3219), 2)).toEqual([at(3208, 3219)]);
    expect(r.corners(at(3207, 3219), at(3208, 3220), 2)).toEqual([at(3208, 3219)]);
    expect(r.corners(at(3207, 3219), at(3208, 3217), 2)).toEqual([at(3208, 3218)]); // straight tile first would cross the wall at 3217
    expect(r.corners(at(3208, 3220), at(3207, 3219), 1)).toEqual([]); // other floors are open
  });
  test('unknown squares give no answer; live changes and opcode 74 locs are honoured', async () => {
    const s = source(DOORWAY, { 1: type(), 2: type({ breaksRoutes: true }), 3: type({ lowClip: true }) }), r = await routes(s);
    expect(r.corners(at(3300, 3300), at(3301, 3302), 0)).toBeUndefined();
    s.live.push(['2:3208:3220:0', { x: 3208, y: 3220, plane: 2, id: -1, shape: 0, rotation: 0, removed: true }], ['2:3208:3221:0', { x: 3208, y: 3221, plane: 2, id: -1, shape: 0, rotation: 0, removed: true }]);
    expect(r.corners(at(3208, 3220), at(3207, 3219), 2)).toEqual([]);
    const all = (id: number, shape: number) => { const g = new CollisionGrid({ routes: true }); g.build({ sx: 50, sy: 50, placements: [{ id, x: 3210, y: 3210, plane: 0, shape, rotation: 0 }] }, () => ({ 1: type(), 2: type({ breaksRoutes: true }), 3: type({ lowClip: true }) } as any)[id], true); return g.canMove(3209, 3210, 0, 1, 0); };
    expect([all(1, 0), all(2, 0), all(2, 10), all(1, 22), all(3, 22), all(1, 13)]).toEqual([false, true, true, true, false, false]);
  });
  test('two-tile actors keep their whole footprint clear', async () => {
    const s = source([{ id: 1, x: 3212, y: 3211, plane: 0, shape: 10, rotation: 0 }]), r = await routes(s);
    expect(r.corners(at(3210, 3209), at(3211, 3211), 0, 1)).toEqual([at(3210, 3210)]);
    expect(r.corners(at(3209, 3211), at(3210, 3213), 0, 2)).toEqual([at(3209, 3212)]);
    expect(r.corners(at(3210, 3210), at(3211, 3209), 0, 2)).toEqual([]);
    s.settings[tileIndex(0, 3211 & 63, 3209 & 63)] = 1; const b = await routes(s);
    expect(b.corners(at(3209, 3208), at(3211, 3207), 0, 2)).toEqual([at(3210, 3207)]); // the straight tile 3210,3208 would overlap the blocked tile
  });
});

describe('drawn path', () => {
  test('motion queues the corners of run steps only', () => {
    const go = (type: number) => { const m = new ActorMotion(10, 10); m.move({ x: 9, y: 9, type, moved: true }, 0, () => null, () => [at(10, 9)]); return m.steps; };
    expect([go(2), go(1), go(0)]).toEqual([2, 1, 1]);
  });
  test('own character and other players run round the frame; an NPC follows the tiles it was sent', async () => {
    const sys = new ActorSystem({} as never, { files: async () => new Map(), table: async () => ({ names: new Map() }) } as never, source(DOORWAY), {} as never) as any;
    const players: ActorInput[] = ['self', 'p2'].map(id => ({ id, kind: 'player', x: 3208, y: 3220, plane: 2, moves: [] })), npc: ActorInput = { id: 'n1', kind: 'npc', npcId: 1, x: 3208, y: 3220, plane: 2, moves: [] };
    sys.setActors([...players, npc], 0); await Bun.sleep(5);
    for (const p of players) { p.x = 3207; p.y = 3219; p.moves = [{ seq: 1, x: 3207, y: 3219, type: 2, moved: true }]; }
    npc.x = 3207; npc.y = 3219; npc.moves = [{ seq: 1, x: 3208, y: 3219, type: 2 }, { seq: 2, x: 3207, y: 3219, type: 2 }];
    let now = 0; const seen: Record<string, string[]> = { self: [], p2: [], n1: [] };
    for (let i = 0; i < 80; i++) { sys.setActors([...players, npc], now += 20); for (const id of Object.keys(seen)) { const m = sys.entries.get(id).motion, t = `${Math.floor(m.r / 512)},${Math.floor(m.s / 512)}`; if (seen[id].at(-1) !== t) seen[id].push(t); } }
    const round = ['3208,3220', '3208,3219', '3207,3219']; expect(seen).toEqual({ self: round, p2: round, n1: round });
  });
});
