import { expect, test } from 'bun:test';
import { CollisionGrid, Flag, findPath, placedCollision, type LocCollision } from '../src/scene/collision.ts';
import { tileIndex, type Terrain } from '../src/scene/defs.ts';

const terrain = (blocked: [number, number][] = [], bridge: [number, number][] = []): Terrain => {
  const settings = new Uint8Array(4 * 64 * 64);
  for (const [x, y] of blocked) settings[tileIndex(0, x, y)] |= 1;
  for (const [x, y] of bridge) { settings[tileIndex(1, x, y)] |= 2 | 1; }
  return { settings } as unknown as Terrain;
};
const wall = { solid: true, sizeX: 1, sizeY: 1, actions: [null, null, null, null, null] };
const door = { solid: true, sizeX: 1, sizeY: 1, actions: ['Open', null, null, null, null] };
const big = { solid: true, sizeX: 2, sizeY: 3, actions: [null, null, null, null, null] };
const bounds = { x0: 3200, y0: 3200, x1: 3263, y1: 3263 };

test('walls block tile edges in both directions (shape 0, rotation 0 = west edge)', () => {
  const g = new CollisionGrid();
  g.build({ sx: 50, sy: 50, terrain: terrain(), placements: [{ id: 1, x: 3210, y: 3210, plane: 0, shape: 0, rotation: 0 }] }, () => wall, true);
  expect(g.get(3210, 3210, 0) & Flag.WallW).toBeTruthy();
  expect(g.get(3209, 3210, 0) & Flag.WallE).toBeTruthy();
  expect(g.canMove(3209, 3210, 0, 1, 0)).toBe(false);
  expect(g.canMove(3210, 3210, 0, -1, 0)).toBe(false);
  expect(g.canMove(3210, 3210, 0, 0, 1)).toBe(true);
  expect(g.canMove(3209, 3209, 0, 1, 1)).toBe(false); // diagonal needs both orthogonal steps
});
test('scenery footprint follows rotation; non-solid locs and doors (when passable) add nothing', () => {
  const g = new CollisionGrid({ doorsPassable: true });
  g.build({ sx: 50, sy: 50, terrain: terrain(), placements: [{ id: 2, x: 3220, y: 3220, plane: 0, shape: 10, rotation: 1 }, { id: 3, x: 3230, y: 3230, plane: 0, shape: 0, rotation: 1 }, { id: 4, x: 3231, y: 3231, plane: 0, shape: 10, rotation: 0 }] },
    id => id === 2 ? big : id === 3 ? door : { ...wall, solid: false }, true);
  for (let dx = 0; dx < 3; dx++) for (let dy = 0; dy < 2; dy++) expect(g.get(3220 + dx, 3220 + dy, 0) & Flag.Object).toBeTruthy();
  expect(g.get(3220, 3222, 0)).toBe(0);
  expect(g.get(3230, 3230, 0)).toBe(0);
  expect(g.get(3231, 3231, 0)).toBe(0);
});
test('terrain blocking; a bridge column lowers its flags and locs by one plane', () => {
  const g = new CollisionGrid();
  g.build({ sx: 50, sy: 50, terrain: terrain([[5, 5]], [[7, 7]]), placements: [{ id: 1, x: 3207, y: 3207, plane: 1, shape: 10, rotation: 0 }] }, () => wall, true);
  expect(g.get(3205, 3205, 0) & Flag.Floor).toBeTruthy();
  expect(g.get(3207, 3207, 0) & (Flag.Floor | Flag.Object)).toBe(Flag.Floor | Flag.Object);
  expect(g.get(3207, 3207, 1)).toBe(0);
});
test('A* routes around a wall line through its gap with the fewest steps', () => {
  const g = new CollisionGrid();
  const placements = [];
  for (let y = 3200; y < 3240; y++) if (y !== 3230) placements.push({ id: 1, x: 3215, y, plane: 0, shape: 0, rotation: 0 });
  g.build({ sx: 50, sy: 50, terrain: terrain(), placements }, () => wall, true);
  const r = findPath(g, { x: 3210, y: 3210 }, { x: 3220, y: 3210 }, 0, bounds);
  expect(r.complete).toBe(true);
  expect(r.tiles.at(-1)).toEqual({ x: 3220, y: 3210 });
  expect(r.tiles.some(t => t.x === 3215 && t.y === 3230)).toBe(true); // through the gap
  for (let i = 1; i < r.tiles.length; i++) { const a = r.tiles[i - 1], b = r.tiles[i]; expect(g.canMove(a.x, a.y, 0, b.x - a.x, b.y - a.y)).toBe(true); }
  expect(r.tiles.length).toBe(41); // 20 steps to (3214,3230), the one east step through the gap, 20 steps down to the target
});
test('unreachable destination: the route ends at the closest reachable tile and reports incomplete', () => {
  const g = new CollisionGrid();
  const ring = [] as [number, number][];
  for (let d = -1; d <= 1; d++) for (let e = -1; e <= 1; e++) if (d || e) ring.push([40 + d, 40 + e]);
  g.build({ sx: 50, sy: 50, terrain: terrain(ring), placements: [] }, () => wall, true);
  const r = findPath(g, { x: 3210, y: 3210 }, { x: 3240, y: 3240 }, 0, bounds);
  expect(r.complete).toBe(false);
  const end = r.tiles.at(-1)!;
  expect(Math.max(Math.abs(end.x - 3240), Math.abs(end.y - 3240))).toBe(2);
});
test('a multi-state loc clips with the placed type, not the shown state', () => {
  const placed: LocCollision & { extra: number } = { ...big, extra: 1 }, shown = { ...door, solid: false };
  expect(placedCollision(placed, shown)).toEqual({ ...placed, actions: door.actions });
  expect(placedCollision(placed, undefined)).toBe(placed);
});
