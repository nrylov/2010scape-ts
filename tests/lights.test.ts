import { describe, expect, test } from 'bun:test';
import { decodeTerrain } from '../src/scene/defs.ts';
import { decodeLightConfig, lightIntensity, lightNoise, lightRadius, lightTiles, lightWave } from '../src/scene/lights.ts';
import { SquareLights, bakeLights, GROUND_LIGHT_STRIDE, type LightWorld } from '../src/render/lights.ts';
import { FLAG_GROUND, VertexWriter } from '../src/scene/mesh.ts';

const u16 = (v: number) => [v >> 8, v & 255];
/** one light record: plane 0, in the middle of tile (10, 10), `lift` above the ground, reach 1 */
const record = (lift: number, type = 0, flags = 0) => [flags, ...u16(10 * 128 + 64), ...u16(10 * 128 + 64), ...u16(lift), 1, ...u16(3), ...u16(3), ...u16(3), ...u16(6032), type, ...(type === 31 ? u16(0) : [])];
const terrain = (...records: number[][]) => {
  const tiles = new Array(4 * 64 * 64).fill(0);
  // lighting record with only the sun colour, then lights, then an environment scale record
  return decodeTerrain(Uint8Array.from([...tiles, 0, 1, 0, 0, 0, 7, 1, records.length, ...records.flat(), 2, 1, 2, 3]));
};
const world = (t = terrain(record(64))): LightWorld => ({ height: () => 0, lights: (x, y) => (x === 0 && y === 0 ? t.lights : undefined) });

describe('map point lights', () => {
  test('records are read after the lighting record, with waveform, phase, level range and span table', () => {
    const t = terrain(record(64, 0x40 | 7, 1 | 8), record(20, 31, 2 | 0x10));
    expect(t.env!.sunColor).toBe(7);
    const [a, b] = t.lights!;
    expect(a).toMatchObject({ x: 1344, z: 1344, lift: 64, plane: 1, from: 1, to: 3, reach: 1, hsl: 6032, phase: 0x200 });
    expect(a.wave).toEqual({ wave: 3, speed: 4096, amplitude: 768, offset: 1280 });
    expect(b).toMatchObject({ plane: 2, from: 0, to: 2, config: 0 });
    expect(lightRadius(a)).toBe(192);
    const tiles: string[] = []; lightTiles(a, 64, 0, (x, y) => tiles.push(`${x},${y}`));
    expect(tiles).toHaveLength(9); expect(tiles[0]).toBe('73,9'); expect(tiles[8]).toBe('75,11');
  });
  test('waveforms (jq.a)', () => {
    expect(lightIntensity(lightWave(0), 0, 123, true)).toBe(1);
    const square = lightWave(4);
    expect(lightIntensity(square, 0, 0, true)).toBe(0);
    expect(lightIntensity(square, 0, 25, true)).toBe(1); // half of the 50 cycle period
    expect(lightIntensity(square, 0, 0, false)).toBe(1);
    expect(lightIntensity(lightWave(6), 0, 7, false)).toBe((1280 + 768) / 2048);
    for (const type of [2, 6, 8, 10, 12, 14]) for (let c = 0; c < 100; c++) {
      const v = lightIntensity(lightWave(type), 0, c, true);
      expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThanOrEqual(1);
    }
    const n = lightNoise();
    expect(n).toHaveLength(2048); expect(Math.min(...n)).toBeGreaterThanOrEqual(0); expect(Math.max(...n)).toBeLessThan(4096);
    expect(new Set(n).size).toBeGreaterThan(200);
  });
  test('light config (gf)', () => {
    expect(decodeLightConfig(Uint8Array.from([1, 3, 2, 6, 0x66, 3, 2, 0x66, 4, 0, 0, 1, 3, 0]))).toEqual({ wave: 3, speed: 1638, amplitude: 614, offset: 259 });
  });
  test('bake: ground gets a pass per light with distance fall-off, a wall vertex an attribute slot', () => {
    const set = SquareLights.build(world(), 0, 0, undefined)!;
    expect(set.at(0, 10 | (10 << 6))).toEqual([0]);
    expect(set.at(0, 12 | (10 << 6))).toBeUndefined();
    const w = new VertexWriter();
    const vert = (x: number, up: number, north: number, nx: number, ny: number, flags: number) => w.vertex(x, up, -north, nx, ny, 0, 0xffffff, 0, 255, 0, 0, 0, 0, flags);
    w.tag = 10 | (10 << 6);
    for (const [x, n] of [[1344, 1344], [1472, 1344], [1344, 1472]]) vert(x, 0, n, 0, 1, FLAG_GROUND); // ground below the light
    for (const up of [64, 0, 128]) vert(1280, up, 1344, 1, 0, 0); // a wall 64 units west, facing it
    const job = bakeLights(set, world(), w.finish(), Uint16Array.from([w.tag, w.tag]), 0, 0, 0);
    let step = job.next(); while (!step.done) step = job.next();
    const { ground, groundVertices, models, slots } = step.value;
    expect(groundVertices).toBe(3);
    const colour = (v: number) => ground[v * GROUND_LIGHT_STRIDE + 12];
    expect(colour(0)).toBeGreaterThan(colour(1)); // nearer the light is brighter
    expect(ground[GROUND_LIGHT_STRIDE * 0 + 15]).toBe(1);
    expect(slots).toBe(1);
    expect(models![3] >> 10).toBe(1);
    expect((models![3] & 1023) / 64).toBeCloseTo((192 / 64) ** 2, 1); // straight in front: r^2 / d^2
    expect([...models!.subarray(0, 3)]).toEqual([0, 0, 0]);
  });
  test('a light higher than its radius does not reach the ground', () => {
    const set = SquareLights.build(world(terrain(record(220))), 0, 0, undefined)!;
    const w = new VertexWriter(); w.tag = 10 | (10 << 6);
    for (const [x, n] of [[1344, 1344], [1408, 1344], [1344, 1408]]) w.vertex(x, 0, -n, 0, 1, 0, 0, 0, 255, 0, 0, 0, 0, FLAG_GROUND);
    const step = bakeLights(set, world(), w.finish(), Uint16Array.from([w.tag]), 0, 0, 0).next();
    expect(step.done && step.value.groundVertices).toBe(0);
  });
});
