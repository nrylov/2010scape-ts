import { expect, test } from 'bun:test';
import { TAG_LOC, cutTiles, roofRanges, type MeshCell } from '../src/scene/mesh.ts';
import { hiddenRoofTiles, ROOF_PITCH_LIMIT, roofBitmap, roofRemovalFromPref, squareTiles, tileKey } from '../src/scene/roofs.ts';
import { SceneRenderer } from '../src/render/index.ts';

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

test('hidden tiles leave index ranges of the other triangles, only in the cells that hold them', () => {
  const cell = (first: number, count: number): MeshCell => ({ first: first * 3, count: count * 3, alpha: false, x0: 0, x1: 0, y0: 0, y1: 0, z0: 0, z1: 0 });
  const tags = Uint16Array.of(5, 6 | TAG_LOC, 5, 7, 6, 6), cells = [cell(0, 3), cell(3, 1), cell(4, 2)];
  const bits = squareTiles(new Set([tileKey(64 + 6, 128), tileKey(3, 3)]), 64, 128);
  expect([...roofRanges(cells, tags, bits)!]).toEqual([0, 1, 2, 6, 7, 8]);
  expect(cells.map(c => c.idx)).toEqual([{ first: 0, count: 6 }, undefined, { first: 6, count: 0 }]);
  expect(squareTiles(new Set([tileKey(3, 3)]), 64, 128)).toBeUndefined();
  expect(roofRanges(cells, tags, undefined)).toBeUndefined();
  expect(cells.every(c => !c.idx)).toBe(true);
});

test('the frame that follows a new level mesh or a plane change already draws with the right roof tiles', () => {
  const gl = new Proxy({}, { get: (_, k) => k === 'createBuffer' ? () => ({}) : () => {} });
  const batch = (level: number) => ({ level, mesh: { sx: 0, sy: 0, originX: 0, originY: 0 }, vao: {}, roofVersion: -1, triTags: Uint16Array.of(12 | 22 << 6, 40),
    cells: [{ first: 0, count: 6 }] as MeshCell[] });
  const b1 = batch(1), b2 = batch(2), batches = new Map<number, ReturnType<typeof batch>>([[1, b1], [2, b2]]);
  // the same flagged room on planes 0 and 1: the hidden tiles do not differ between them
  const s = Object.assign(Object.create(SceneRenderer.prototype), { gl, batches, patches: new Map(), cutKeys: new Set(), camera: { x: 12, y: 22, pitch: 1.2 }, plane: 0, roofRemoval: true, roofVersion: 0, roofDirty: true,
    data: { tileFlags: (p: number, x: number, y: number) => p < 2 ? flags(0, x, y) : 0, hasTerrain: () => true } });
  const frame = () => { s.updateRoofs([0, 0, 0]); return [...batches.values()].map(b => b.cells[0].idx?.count ?? 6); };
  expect(frame()).toEqual([3, 3]);
  batches.set(2, batch(2)); s.roofDirty = true;             // a level meshed again (uploadCells)
  expect(frame()).toEqual([3, 3]);
  s.plane = 1; expect(frame()).toEqual([6, 3]);             // up the stairs: this floor is whole at once
  s.plane = 0; expect(frame()).toEqual([3, 3]);             // and down again
  s.camera.x = 40; expect(frame()).toEqual([6, 6]);         // outdoors
});

test('a large object touching a hidden tile is hidden with its whole footprint, even with its origin outside the region', () => {
  // square at 64,0; a 10x10 roof with origin (2, 2), one hidden tile at its far corner, another object untouched
  const fp = Uint8Array.of(2, 2, 11, 11, 30, 30, 31, 31);
  const b = roofBitmap(new Set([tileKey(64 + 11, 11)]), 64, 0, fp)!;
  expect(b[2 | (2 << 6)]).toBe(1);
  expect(b.reduce((n, v) => n + v, 0)).toBe(100);
  // touched only by a tile of the neighbouring square (footprint spills past 63)
  const edge = roofBitmap(new Set([tileKey(128, 5)]), 64, 0, Uint8Array.of(60, 5, 65, 6))!;
  expect(edge[60 | (5 << 6)]).toBe(1);
  expect(roofBitmap(new Set([tileKey(0, 0)]), 64, 0, fp)).toBeUndefined();
});
