/* Minimap contents against the 623 client: wall lines (gw.a), level visibility (vi.a), map-scene sprites and icons (g.a, eu.a). */
import { expect, test } from 'bun:test';
import { decodeLocType, type LocType, type Placement } from '../src/scene/defs.ts';
import { minimapVisible, squareMapIcons, wallPixels } from '../src/scene/minimap.ts';

const draw = (shape: number, rotation: number) => { const g = Array.from({ length: 4 }, () => [...'....']); for (const [x, y] of wallPixels(shape, rotation)) g[y][x] = '#'; return g.map(r => r.join('')).join('/'); };

test('wall lines per shape and rotation (north up)', () => {
  expect([0, 1, 2, 3].map(r => draw(0, r))).toEqual(['#.../#.../#.../#...', '####/..../..../....', '...#/...#/...#/...#', '..../..../..../####']);
  expect([0, 1, 2, 3].map(r => draw(2, r))).toEqual(['####/#.../#.../#...', '####/...#/...#/...#', '...#/...#/...#/####', '#.../#.../#.../####']);
  expect([0, 1, 2, 3].map(r => draw(3, r))).toEqual(['#.../..../..../....', '...#/..../..../....', '..../..../..../...#', '..../..../..../#...']);
  expect(wallPixels(1, 0)).toEqual([]);
});
test('diagonal walls: rotations 0 and 2 rise to the north-east, 1 and 3 fall to the south-east', () => {
  expect([0, 1, 2, 3].map(r => draw(9, r))).toEqual(['...#/..#./.#../#...', '#.../.#../..#./...#', '...#/..#./.#../#...', '#.../.#../..#./...#']);
});

/** One square's worth of flags and locs; `flags` = plane:x:y -> byte. */
function scene(flags: Record<string, number>, placements: Placement[], types: Record<number, Partial<LocType>>, varbit = 0) {
  const tileFlags = (p: number, x: number, y: number) => flags[`${p}:${x}:${y}`] ?? 0;
  const none = decodeLocType(1, Uint8Array.of(0));
  return {
    tileFlags, levelOf: (p: number, x: number, y: number) => (p && tileFlags(p, x, y) & 8 ? 0 : p && tileFlags(1, x, y) & 2 ? p - 1 : p),
    dynamicMode: false, options: {}, effectivePlacements: async (sx: number, sy: number) => (sx || sy ? [] : placements),
    locType: async (id: number) => ({ ...none, ...types[id] }), resolveLoc: async (id: number) => { const t = types[id]?.transforms; return { ...none, ...types[t ? t[varbit] : id] }; },
    varpValue: () => 0, varbitValue: async () => varbit,
    // elements: 5 = sprite 50 on the minimap, 6 = world map only, 7 = sprite 70 while varbit 9 is 1; map scenes: 1 = sprite 100, 2 = none
    cache: { files: async (_a: number, g: number) => new Map(g === 34 ? [[1, Uint8Array.of(1, 0, 100, 0)], [2, Uint8Array.of(4, 0)]] : [[5, Uint8Array.of(1, 0, 50, 7, 3, 0)], [6, Uint8Array.of(1, 0, 60, 7, 1, 0)], [7, Uint8Array.of(1, 0, 70, 7, 3, 9, 0, 9, 255, 255, 0, 0, 0, 1, 0, 0, 0, 1, 0)]]) },
  } as any;
}
const at = (id: number, shape: number, x: number, y: number, plane = 0): Placement => ({ id, shape, x, y, plane, rotation: 0 });

test('levels: bridge decks and ground-level tiles belong to the player\'s plane, flag 0x10 hides, plane-0 flag 2 shows all', () => {
  const d = scene({ '1:1:1': 2, '1:2:2': 8, '0:3:3': 0x10, '0:4:4': 2 }, [], {});
  const seen = (x: number) => [0, 1, 2, 3].filter(l => minimapVisible(d, 0, l, x, x));
  expect([seen(0), seen(1), seen(2), seen(3), seen(4)]).toEqual([[0], [0, 1], [0, 1], [], [0, 1, 2, 3]]);
});
test('map-scene sprites: ground decorations too, none below a bridge deck', async () => {
  const d = scene({ '1:1:1': 2 }, [at(1, 22, 0, 0), at(1, 10, 1, 1), at(1, 10, 1, 1, 1), at(2, 0, 3, 3)], { 1: { mapScene: 1 }, 2: { mapScene: 2 } });
  expect((await squareMapIcons(d, 0, 0, 0)).icons.map(i => [i.x, i.y, i.spriteId])).toEqual([[0, 0, 100], [1, 1, 100]]);
});
test('icons: minimap elements only, on the south-west tile, by loc rank, current form and variable range', async () => {
  const types = { 1: { mapFunction: 5, sizeX: 3 }, 2: { mapFunction: 6 }, 3: { mapFunction: 7 }, 4: { transforms: [2, 1, -1] }, 5: {} };
  const locs = [at(1, 10, 0, 0), at(2, 10, 1, 1), at(3, 22, 2, 2), at(4, 10, 3, 3), at(1, 0, 4, 4), at(5, 22, 4, 4)];
  const icons = async (v: number) => { const r = await squareMapIcons(scene({}, locs, types, v), 0, 0, 0); return [r.variable, r.icons.map(i => [i.x, i.y, i.spriteId])]; };
  expect(await icons(0)).toEqual([true, [[0.5, 0.5, 50]]]);
  expect(await icons(1)).toEqual([true, [[0.5, 0.5, 50], [2.5, 2.5, 70], [3.5, 3.5, 50]]]);
});
test('multi-state locs take their map-scene sprite and footprint from the placed type, not from the shown form', async () => {
  const d = scene({}, [at(1, 10, 0, 0)], { 1: { mapScene: 1, sizeX: 2, sizeY: 3, transforms: [2] }, 2: { mapScene: 2, sizeX: 5, sizeY: 5 } });
  expect((await squareMapIcons(d, 0, 0, 0)).icons.map(i => [i.spriteId, i.scene!.tilesW, i.scene!.tilesH])).toEqual([[100, 2, 3]]);
});
