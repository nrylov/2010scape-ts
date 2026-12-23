/** Ground height on bridges: client tda.a picks one heightmap from the flag of the tile the point is on; see SceneData.groundHeight. */
import { expect, test } from 'bun:test';
import { SceneData } from '../src/scene/region.ts';
import { tileIndex, type Terrain } from '../src/scene/defs.ts';
import { makeGraphics } from '../src/plugins/overlay.ts';
import { drawTile } from '../src/plugins/samples/tiles.ts';

const DECK = -240, BED = 0, BANK = -240, X0 = 3240, X1 = 3245, Y0 = 3225, Y1 = 3226;
/** Like the Lumbridge bridge: a deck two tiles wide on plane 1 over a river bed on plane 0, banks at deck height to the west and east. */
function scene(): SceneData {
  const n = 4 * 64 * 64, heights = new Int32Array(n), settings = new Uint8Array(n), explicit = new Uint8Array(n).fill(1);
  for (let x = 0; x < 64; x++) for (let y = 0; y < 64; y++) {
    const wx = 3200 + x, river = wx > X0 && wx <= X1;
    heights[tileIndex(0, x, y)] = river ? BED : BANK;
    heights[tileIndex(1, x, y)] = DECK; heights[tileIndex(2, x, y)] = -700; heights[tileIndex(3, x, y)] = -900;
    if (wx >= X0 && wx <= X1 && 3200 + y >= Y0 && 3200 + y <= Y1) settings[tileIndex(1, x, y)] = 2;
  }
  const d = new SceneData({} as never);
  d.terrainSync.set((50 << 8) | 50, { heights, settings, explicit } as unknown as Terrain);
  return d;
}

test('every point of a deck tile is on the deck, also on its outer row and at its far edges', () => {
  const d = scene();
  for (let x = X0; x <= X1; x++) for (let y = Y0; y <= Y1; y++) for (const f of [0, 0.25, 0.5, 0.99]) for (const g of [0, 0.5, 0.99])
    expect(d.groundHeight((x + f) * 128, (y + g) * 128)).toBe(DECK);
});

test('tiles beside the deck keep their own ground: the river bed is not pulled up, the bank is level', () => {
  const d = scene();
  expect(d.groundHeight(3243.5 * 128, 3227.01 * 128)).toBe(BED);
  expect(d.groundHeight(3243.5 * 128, 3224.99 * 128)).toBe(BED);
  expect(d.groundHeight(3239.5 * 128, 3226.5 * 128)).toBe(BANK);
});

test('the rule follows the view plane and stops at plane 3', () => {
  const d = scene(), at = () => d.groundHeight(3243.5 * 128, 3226.5 * 128);
  d.viewPlane = 1; expect(at()).toBe(-700);
  d.viewPlane = 3; expect(at()).toBe(-900);
  expect(d.surfacePlane(3243, 3226)).toBe(3);
  d.viewPlane = 0; expect([d.surfacePlane(3243, 3226), d.surfacePlane(3243, 3227)]).toEqual([1, 0]);
});

test('a named tile decides at shared edges (outlines), and surfaceHeight ignores the flags (item pile footprints)', () => {
  const d = scene();
  expect(d.groundHeight(3243 * 128, 3227 * 128)).toBe(BED);
  expect(d.groundHeight(3243 * 128, 3227 * 128, 3242, 3226)).toBe(DECK);
  expect(d.surfaceHeight(1, 3243.5 * 128, 3227.3 * 128)).toBe(DECK);
  expect(d.surfaceHeight(0, 3243.5 * 128, 3226.5 * 128)).toBe(BED);
});

test('tile outlines project all corners on the ground of the outlined tile', () => {
  const d = scene(), ys: number[] = [];
  const view = { tileToScreen: (x: number, y: number, h = 0, t?: { x: number; y: number }) => ({ x: 0, y: -d.groundHeight(x * 128, y * 128, t?.x, t?.y) + h }), actors: { headOf: () => false } };
  const ctx = { beginPath() {}, closePath() {}, stroke() {}, fill() {}, moveTo: (_: number, y: number) => ys.push(y), lineTo: (_: number, y: number) => ys.push(y) };
  const g = makeGraphics(ctx as never, 512, 334, view, 1);
  expect(g.tilePolygon(3243, 3226)!.map(p => p.y)).toEqual([240, 240, 240, 240]);
  drawTile(g, 3242, 3225, '#ffffff', 1, 0, 2); // 2x2 actor covering the whole width of the deck
  expect(ys).toEqual([240, 240, 240, 240]);
});
