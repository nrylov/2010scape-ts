import { expect, test } from 'bun:test';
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
