/** Multi-state locs (farming patches ...): the placed type's footprint fixes the position, the shown state only supplies the model (js.a / lq). */
import { expect, test } from 'bun:test';
import { SceneData } from '../src/scene/region.ts';
import { decodeLocType, tileIndex, type Terrain } from '../src/scene/defs.ts';

const X = 3192, Y = 3230, MULTI = 1, STATE = 2, TALL = 3, WALL = 4, OPEN = 5, DECOR = 6, LONG = 7;
const varbitTransform = (...ids: number[]) => [77, 0, 9, 255, 255, ids.length - 1, ...ids.flatMap(i => [i >> 8, i & 255])];
const DEFS: Record<number, number[]> = {
  [MULTI]: [14, 3, 15, 3, ...varbitTransform(STATE, TALL), 0], // 3x3, like the tree patches (8388-8391)
  [STATE]: [0], // 1x1, like every tree patch state
  [TALL]: [14, 2, 15, 1, 0],
  [WALL]: [28, 40, ...varbitTransform(OPEN), 0], [OPEN]: [28, 8, 0], [DECOR]: [0],
  [LONG]: [14, 3, 15, 1, ...varbitTransform(STATE), 0],
};
/** Placed models of `placements` with the state varbit at `value`; heights rise by 8 per tile to the east. */
async function draws(value: number, placements: { id: number; shape: number; rotation: number }[]) {
  const files = new Map(Object.entries(DEFS).map(([k, v]) => [Number(k), Uint8Array.from(v)]));
  const d = new SceneData({ files: async () => files } as never, { varbit: () => value }) as any;
  const n = 4 * 64 * 64, heights = new Int32Array(n);
  for (let x = 0; x < 64; x++) for (let y = 0; y < 64; y++) heights[tileIndex(0, x, y)] = -8 * x;
  d.terrainSync.set(((X >> 6) << 8) | (Y >> 6), { heights, settings: new Uint8Array(n), explicit: new Uint8Array(n).fill(1) } as unknown as Terrain);
  const locs = await d.resolveLocs(placements.map(p => ({ ...p, x: X, y: Y, plane: 0 })), []);
  const wall = locs.find((q: any) => q.p.shape <= 3)?.base;
  return locs.flatMap((q: any) => d.locDraws(q.p, q.lt, q.base, 0, wall)).map((l: any) => ({ id: l.lt.id, dx: l.px - X * 128, dz: l.pz - Y * 128, py: l.py }));
}

test('every state of a 3x3 patch is centred on the placed 3x3 footprint, at its height', async () => {
  expect(decodeLocType(STATE, Uint8Array.from(DEFS[STATE])).sizeX).toBe(1);
  const py = -8 * (X & 63) - 12; // mean of the centre tile's corners
  for (let rotation = 0; rotation < 4; rotation++) for (const [value, id] of [[0, STATE], [1, TALL]])
    expect(await draws(value, [{ id: MULTI, shape: 10, rotation }])).toEqual([{ id, dx: 192, dz: 192, py }]);
});

test('rotation swaps the placed footprint', async () => {
  const at = async (rotation: number) => (await draws(0, [{ id: LONG, shape: 10, rotation }]))[0];
  expect(await at(0)).toMatchObject({ dx: 192, dz: 64 });
  expect(await at(1)).toMatchObject({ dx: 64, dz: 192 });
});

test('a wall decoration is displaced by the placed wall, not by the state it shows', async () => {
  const l = (await draws(0, [{ id: WALL, shape: 0, rotation: 0 }, { id: DECOR, shape: 5, rotation: 0 }])).find((l: any) => l.id === DECOR);
  expect(l).toMatchObject({ dx: 64 + 40, dz: 64 });
});
