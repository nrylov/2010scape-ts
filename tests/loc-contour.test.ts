import { expect, test } from 'bun:test';
import { bilinearGround, boundsOf, contourVertices, makeContour, spec, type ContourHeights } from '../src/scene/contour.ts';

// Synthetic height maps (scene units, 1 tile = 128): floor = gentle slope in x, ceiling = floor - 240 (one plane above).
const slope = (x: number, z: number) => bilinearGround((tx, ty) => tx * 16 + ty * 4, x, z);
const heights = (ceil = true): ContourHeights => ({ floor: slope, ceiling: ceil ? (x, z) => slope(x, z) - 240 : null });
const lt = (contourType: number, contourParam = 0) => ({ contourType, contourParam });
const mv = (s: ReturnType<typeof spec>, b: ReturnType<typeof boundsOf>, v: number[]) => { const c = makeContour(s!, b)!; c(v); return v; };
const b = { minX: -50, maxX: 50, minY: -200, maxY: 0, minZ: -50, maxZ: 50 };

test('bilinear ground matches the client integer interpolation', () => {
  const h = (x: number, y: number) => [[0, 128], [256, 384]][x & 1][y & 1];
  expect(bilinearGround(h, 0, 0)).toBe(0);
  expect(bilinearGround(h, 64, 0)).toBe(128); // (0*64 + 128*64... x-lerp of row 0 -> 0..256)
  expect(bilinearGround(h, 64, 64)).toBe(192);
  expect(bilinearGround(h, 127, 127)).toBe(381); // ((382 * 127 + 254) >> 7) with the client's intermediate >> 7 floors
});

test('type 1 follows the ground by the own-plane heights', () => {
  const s = spec(lt(1), heights(), 1000, 100, 2000);
  const v = mv(s, b, [10, -60, 20]);
  expect(v[1]).toBe(-60 + slope(1010, 2020) - 100);
});

test('type 2 fades from the base up to V / 65536 of the height', () => {
  const s = spec(lt(2, 128 * 256), heights(), 1000, 100, 2000);
  const base = mv(s, b, [0, 0, 0]); // y = 0 -> f = 0 -> full ground offset
  expect(base[1]).toBe(Math.trunc((32768 * (slope(1000, 2000) - 100)) / 32768));
  expect(mv(s, b, [0, -200, 0])[1]).toBe(-200); // f = 65536 > V -> unchanged
});

test('type 4 hangs from the ceiling heightmap, none without a ceiling', () => {
  const s = spec(lt(4), heights(), 1000, 100, 2000);
  expect(mv(s, b, [0, -200, 0])[1]).toBe(-200 + 200 + (slope(1000, 2000) - 240) - 100);
  expect(makeContour(spec(lt(4), heights(false), 1000, 100, 2000)!, b)).toBeNull();
});

test('type 5 stretches the model between floor and ceiling', () => {
  const s = spec(lt(5, 16), heights(), 1000, 100, 2000);
  const fl = slope(1000, 2000), ce = fl - 240;
  const top = mv(s, b, [0, -200, 0])[1]; // y = minY -> (-256) * (fl - ce - V) >> 8 - (py - fl)
  expect(top).toBe(((-256 * (fl - ce - 16)) >> 8) - (100 - fl));
  expect(mv(s, b, [0, 0, 0])[1]).toBe(fl - 100); // base sits on the floor
});

test('type 3 tilts to the footprint slope and drops to the lower diagonal', () => {
  // footprint 128 x 128 (bytes 32, 32), unclamped: V = 32 | 32 << 8
  const s = spec(lt(3, 32 | (32 << 8)), heights(), 1000, 100, 2000)!;
  const c = makeContour(s, b)!;
  const v = [0, 0, 0]; c(v);
  const f = slope, h00 = f(936, 1936), h10 = f(1064, 1936), h01 = f(936, 2064), h11 = f(1064, 2064);
  const drop = (Math.min(h11 + h00, h01 + h10) >> 1) - 100;
  expect(v[1]).toBe(drop); // origin is rotation-invariant
  const w = [100, 0, 0]; c(w); // the slope rises along +x here, so +x moves up/down by the roll
  expect(w[1]).not.toBe(drop);
  expect(Math.abs(w[0] - 100)).toBeLessThan(20);
});

test('type 3 on flat ground only drops, and clamps the pitch/roll to the byte limits', () => {
  const flat: ContourHeights = { floor: () => 50, ceiling: null };
  const s = spec(lt(3, 32 | (32 << 8)), flat, 0, 20, 0)!;
  const v = [30, -40, 10]; makeContour(s, b)!(v);
  expect(v).toEqual([30, -40 + 30, 10]);
  const steep: ContourHeights = { floor: (x) => x * 2, ceiling: null };
  const limited = spec(lt(3, 32 | (32 << 8) | (2 << 24)), steep, 0, 0, 0)!; // max roll = 2 << 6 = 128 (~3 degrees)
  const free = spec(lt(3, 32 | (32 << 8)), steep, 0, 0, 0)!;
  const a = [100, 0, 0], u = [100, 0, 0]; makeContour(limited, b)!(a); makeContour(free, b)!(u);
  expect(Math.abs(a[1] - 0)).toBeLessThan(Math.abs(u[1]) + 1e-9);
});

test('contourVertices returns moved copies and null for untouched models', () => {
  const s = spec(lt(1), heights(), 1000, 100, 2000)!;
  const out = contourVertices(s, [0, 10], [0, -10], [0, 5])!;
  expect(out.y[1]).toBe(-10 + slope(1010, 2005) - 100);
  expect(contourVertices(spec(lt(4), heights(false), 0, 0, 0)!, [0], [0], [0])).toBeNull();
  expect(spec(lt(0), heights(), 0, 0, 0)).toBeNull();
});

test('stacked planes: each loc contours on its own plane', () => {
  const planes = [0, 1, 2].map(p => ({ floor: (x: number, z: number) => slope(x, z) - p * 240, ceiling: null }) as ContourHeights);
  const ys = planes.map(h => mv(spec(lt(1), h, 1000, 100 - 0, 2000), b, [0, 0, 0])[1]);
  expect(ys[1] - ys[0]).toBe(-240); expect(ys[2] - ys[1]).toBe(-240);
});
