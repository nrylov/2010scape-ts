import { expect, test } from 'bun:test';
import { TAG_LOC, cutTiles, type MeshCell } from '../src/scene/mesh.ts';
import { hiddenRoofTiles, ROOF_PITCH_LIMIT, roofRemovalFromPref, tileKey } from '../src/scene/roofs.ts';

// a 5x5 room of flagged tiles (x 10..14, y 20..24) on plane 0
const flags = (plane: number, x: number, y: number) => plane === 0 && x >= 10 && x <= 14 && y >= 20 && y <= 24 ? 4 : 0;
const base = { flags, loaded: () => true, pitch: 1.2 };

test('standing on a flagged tile hides the connected region plus a one tile fringe', () => {
  const h = hiddenRoofTiles({ ...base, plane: 0, player: { x: 12, y: 22 } })!;
  expect(h.has(tileKey(10, 20))).toBe(true);
  expect(h.has(tileKey(9, 19))).toBe(true);   // fringe
  expect(h.has(tileKey(8, 19))).toBe(false);
  expect(h.size).toBe(7 * 7);
});
test('outdoors and on the top plane nothing is hidden', () => {
  expect(hiddenRoofTiles({ ...base, plane: 0, player: { x: 3, y: 3 } })).toBeUndefined();
  expect(hiddenRoofTiles({ ...base, plane: 3, player: { x: 12, y: 22 }, flags: () => 4 })).toBeUndefined();
});
test('a low camera inside the room reveals the line to a player outdoors, a high camera does not', () => {
  const low = hiddenRoofTiles({ ...base, plane: 0, player: { x: 20, y: 22 }, camera: { x: 12, y: 22 }, pitch: ROOF_PITCH_LIMIT - 0.01 });
  expect(low?.has(tileKey(12, 22))).toBe(true);
  expect(hiddenRoofTiles({ ...base, plane: 0, player: { x: 20, y: 22 }, camera: { x: 12, y: 22 }, pitch: ROOF_PITCH_LIMIT + 0.1 })).toBeUndefined();
});
test('unloaded squares are never flood filled', () => {
  const h = hiddenRoofTiles({ ...base, plane: 0, player: { x: 12, y: 22 }, loaded: x => x <= 12 })!;
  expect(h.has(tileKey(14, 22))).toBe(false);
});

test("options 'Remove roofs' (6103): 1 Selectively and the unset default run the region logic, 0 Always removes nothing", () => {
  expect(roofRemovalFromPref(undefined)).toBe(true);
  expect(roofRemovalFromPref(1)).toBe(true);
  expect(roofRemovalFromPref(0)).toBe(false);
});

test('the locs of a changed tile are left out of the cells that hold them, with and without hidden roof tiles', () => {
  // tile 5: ground, two loc runs; tile 6: a loc; tile 7: hidden roof
  const tags = Uint16Array.of(5, 5 | TAG_LOC, 5 | TAG_LOC, 6 | TAG_LOC, 7 | TAG_LOC, 5 | TAG_LOC, 6, 6 | TAG_LOC, 5 | TAG_LOC);
  const cell = (first: number, count: number): MeshCell => ({ first: first * 3, count: count * 3, alpha: false, x0: 0, x1: 0, y0: 0, y1: 0, z0: 0, z1: 0 });
  const bits = (t: number) => { const b = new Uint8Array(4096); b[t] = 1; return b; };
  const cells = [cell(0, 7), cell(7, 1), cell(8, 1)];
  cutTiles(cells, tags, bits(5), undefined);
  expect(cells.map(c => c.seg)).toEqual([[0, 3, 9, 6, 18, 3], undefined, []]);
  // the cell drawn from an index range without tile 7: its triangles 0 1 2 3 5 6 at index 30
  cells[0].idx = { first: 30, count: 18 };
  cutTiles(cells, tags, bits(5), bits(7));
  expect(cells[0].seg).toEqual([30, 3, 39, 3, 45, 3]);
  cutTiles(cells, tags, undefined, bits(7));
  expect(cells.map(c => c.seg)).toEqual([undefined, undefined, undefined]);
});
