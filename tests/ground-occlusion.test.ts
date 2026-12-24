/** Ground occlusion (sm.a / sm.BA): one grid for the whole scene, so both squares of a shared edge darken it by the same amount. */
import { expect, test } from 'bun:test';
import { SceneData } from '../src/scene/region.ts';
import { RegionStreamer } from '../src/scene/stream.ts';
import type { Placement } from '../src/scene/defs.ts';

const key = (sx: number, sy: number) => (sx << 8) | sy;
const at = (x: number, y: number, shape: number, rotation = 0, id = 1): Placement => ({ id, x, y, plane: 0, shape, rotation });
function scene(locs: Placement[], window = [key(47, 50), key(48, 50)]) {
  const d = new SceneData({} as never) as any;
  d.window = new Set(window);
  d.placements = async (sx: number, sy: number) => locs.filter(p => p.x >> 6 === sx && p.y >> 6 === sy);
  // id 1: wall; id 2: a 3x2 animated object (no model needed, value 15); id 3: does not darken
  d.locType = async (id: number) => ({ id, clipped: id !== 3, sizeX: id === 2 ? 3 : 1, sizeY: id === 2 ? 2 : 1, seqId: 5, transforms: null, models: [] });
  return d;
}

test('locs on either side of a square edge darken the shared corners alike', async () => {
  const d = scene([at(3071, 3256, 0, 2), at(3069, 3240, 10, 0, 2), at(3072, 3230, 0, 0), at(3071, 3220, 10, 1, 2), at(3071, 3210, 0, 2, 3)]);
  const west = await d.locOcclusion(47, 50, 0), east = await d.locOcclusion(48, 50, 0);
  // the light of a corner on x = 3072 reads one corner around it
  for (let x = 3071; x <= 3073; x++) for (let y = 3200; y <= 3264; y++) expect([x, y, west(x, y)]).toEqual([x, y, east(x, y)]);
  expect([east(3072, 3256), east(3072, 3257), east(3072, 3241), west(3072, 3230), east(3073, 3222), east(3072, 3210)]).toEqual([50, 50, 15, 50, 15, 0]);
});

test('neighbours outside the loaded window are not read', async () => {
  const east = await scene([at(3071, 3256, 0, 2)], [key(48, 50)]).locOcclusion(48, 50, 0);
  expect(east(3072, 3256)).toBe(0);
});

test('a square meshed before its neighbour entered the window is meshed again, others are not', async () => {
  const built: string[] = [], has = new Set<number>(), locs = [at(3073, 3256, 0)];
  const data = { options: {}, dynamicMode: false, terrainSync: new Map(), locDeps: new Map(), window: undefined as ReadonlySet<number> | undefined,
    placements: async () => [], terrain: async () => ({}), cachedSquareKeys: () => [], liveSignature: () => '', levelOf: (p: number) => p,
    borderOccluders: async (sx: number, sy: number) => (sy === 50 && sx === 47 && data.window!.has(key(48, 50)) ? locs : []) };
  const s = { data, reachTiles: 22, setPlane() {}, setEnvironment() {}, prepare: async () => {}, loadedSquares: () => [], removeSquare() {},
    hasSquare: (sx: number, sy: number, l: number) => has.has((l << 16) | key(sx, sy)),
    async buildLevel(sx: number, sy: number, l: number, replace: boolean) { if (l === 0) has.add(key(sx, sy)); if (replace) built.push(`${sx}_${sy}/${l}`); return true; } };
  const rebuild = (...sq: number[]) => ({ keys: new Map(sq.map(k => [k, []])), baseX: 0, baseY: 0 });
  const src = { x: 3000, y: 3230, plane: 0, lastRebuild: rebuild(key(46, 50), key(47, 50)), varps: new Map(), varbits: new Map() };
  const stream = new RegionStreamer(s as never, src);
  stream.sync(); await stream.settled(); expect(built).toEqual([]);
  src.lastRebuild = rebuild(key(46, 50), key(47, 50), key(48, 50));
  stream.sync(); await stream.settled(); expect(built).toEqual(['47_50/0']);
});
