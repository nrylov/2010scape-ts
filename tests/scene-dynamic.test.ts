import { expect, test } from 'bun:test';
import { composeSquare, decodeDescriptor, destinationSquares, rotateTile, squareSignature } from '../src/scene/dynamic.ts';
import { SceneData } from '../src/scene/region.ts';
import { tileIndex, type Placement, type Terrain } from '../src/scene/defs.ts';

const desc = (plane: number, cx: number, cy: number, rot: number) => (plane << 24) | (cx << 14) | (cy << 3) | (rot << 1);

test('descriptor fields round trip', () => {
  expect(decodeDescriptor(desc(2, 402, 1608, 3))).toEqual({ plane: 2, chunkX: 402, chunkY: 1608, rotation: 3 });
});
test('rotateTile is a clockwise quarter turn per step and 4 turns are identity', () => {
  expect(rotateTile(1, 2, 1)).toEqual({ x: 2, y: 6 });
  expect(rotateTile(1, 2, 2)).toEqual({ x: 6, y: 5 });
  expect(rotateTile(1, 2, 3)).toEqual({ x: 5, y: 1 });
  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) { let t = { x, y }; for (let i = 0; i < 4; i++) t = rotateTile(t.x, t.y, 1); expect(t).toEqual({ x, y }); }
  expect(rotateTile(0, 0, 1, 2, 3)).toEqual({ x: 0, y: 6 }); // a 2-wide footprint turns 2 tall, ending at the chunk edge
});
test('template list index is (plane * 13 + cx) * 13 + cy and groups by destination square', () => {
  const templates: (number | null)[] = Array(4 * 169).fill(null);
  templates[(1 * 13 + 2) * 13 + 3] = desc(0, 50, 60, 1);
  templates[(0 * 13 + 12) * 13 + 12] = desc(0, 51, 61, 0);
  const dest = destinationSquares(templates, 6400, 6400); // 6400 = square 100
  const first = dest.get((100 << 8) | 100)!;
  expect(first.length).toBe(1);
  expect(first[0]).toMatchObject({ plane: 1, x: 6400 + 16, y: 6400 + 24 });
  expect(dest.get((101 << 8) | 101)!.length).toBe(1); // 6400 + 96 crosses into square 101
  expect(squareSignature(first)).toContain('0,50,60,1');
});
test('composeSquare copies rotated terrain tiles and moves/turns locs with their footprint', async () => {
  const n = 4 * 4096, t: Terrain = { heights: new Int32Array(n), explicit: new Uint8Array(n), underlays: new Uint8Array(n), overlays: new Uint8Array(n), shapes: new Uint8Array(n), rotations: new Uint8Array(n), settings: new Uint8Array(n) };
  // source chunk (chunkX 8, chunkY 8) = tiles 64..71 of square (1,1), local (1,2) gets underlay 7 and overlay rotation 1
  t.underlays[tileIndex(0, 1, 2)] = 7 + 0; t.overlays[tileIndex(0, 1, 2)] = 3; t.rotations[tileIndex(0, 1, 2)] = 1; t.heights[tileIndex(0, 1, 2)] = 99;
  const placements: Placement[] = [{ id: 5, x: 65, y: 66, plane: 0, shape: 10, rotation: 0 }, { id: 6, x: 64, y: 64, plane: 0, shape: 10, rotation: 1 }];
  const data: any = { realTerrain: async () => t, realPlacements: async () => placements, locType: async (id: number) => ({ sizeX: id === 6 ? 2 : 1, sizeY: id === 6 ? 3 : 1 }) };
  const out = await composeSquare(data, 100, 100, [{ plane: 1, x: 6400, y: 6400, src: { plane: 0, chunkX: 8, chunkY: 8, rotation: 1 } }]);
  const d = rotateTile(1, 2, 1); // local (1,2) -> (2,6)
  const di = tileIndex(1, 6400 + d.x & 63, 6400 + d.y & 63);
  expect(out.terrain.underlays[di]).toBe(7); expect(out.terrain.rotations[di]).toBe(2); expect(out.terrain.heights[di]).toBe(99);
  const a = out.placements.find(p => p.id === 5)!;
  expect([a.x, a.y, a.plane, a.rotation]).toEqual([6400 + 2, 6400 + 6, 1, 1]);
  const b = out.placements.find(p => p.id === 6)!; // rotation 1 swaps the 2x3 footprint to 3x2 before it turns
  expect(b.rotation).toBe(2); expect(b.x).toBe(6400 + rotateTile(0, 0, 1, 3, 2).x);
  expect(out.found).toBe(true);
  expect((await composeSquare({ ...data, realTerrain: async () => undefined }, 100, 100, [{ plane: 0, x: 6400, y: 6400, src: { plane: 0, chunkX: 8, chunkY: 8, rotation: 0 } }])).found).toBe(false);
});
test('the underwater scene of an instanced square travels with the worker build inputs and leaves with the instance', async () => {
  const main = new SceneData({} as any), worker = new SceneData({} as any);
  const t = {} as Terrain, bed = {} as Terrain;
  main.dynamicMode = true; main.setDynamicSquare(100, 100, t, []);
  main.bedScene().dynamicMode = true; main.bedScene().setDynamicSquare(100, 100, bed, []);
  worker.setDynamicInputs(main.dynamicInputs(100, 100), 100, 100);
  expect(await worker.terrain(100, 100)).toBe(t);
  expect(await worker.bedScene().terrain(100, 100)).toBe(bed);
  expect(await worker.bedScene().terrain(100, 101)).toBeUndefined(); // instanced: nothing outside the composed squares
  worker.setDynamicInputs(undefined, 100, 100);
  expect(worker.bedScene().dynamicMode).toBe(false);
  expect(worker.bedScene().dynamicInputs(100, 100)).toBeUndefined();
});
