import { expect, test } from 'bun:test';
import { waterLumVolume, waterLumVolume2, waterLumVolumeSliced } from '../src/render/waterNoise';

function stats(a: Uint8Array, off: number) {
  let min = 255, max = 0, sum = 0, n = 0;
  for (let i = off; i < a.length; i += 2) { const v = a[i]; if (v < min) min = v; if (v > max) max = v; sum += v; n++; }
  return { min, max, mean: sum / n };
}

test('waterLumVolume shape, determinism, range', () => {
  const a = waterLumVolume();
  expect(a.length).toBe(128 * 128 * 16 * 2);
  expect(Buffer.from(waterLumVolume()).equals(Buffer.from(a))).toBe(true);
  const l = stats(a, 0);
  expect(l.max).toBeLessThanOrEqual(23); // (255*3)>>5
  expect(l.max).toBeGreaterThan(l.min);
  for (let i = 0; i < a.length; i += 2) expect(a[i]).toBe(a[i + 1]);
  console.log('water1 lum', l);
});

test('the time-sliced volume has the same bytes and is computed once', async () => {
  const a = await waterLumVolumeSliced();
  expect(Buffer.from(a).equals(Buffer.from(waterLumVolume()))).toBe(true);
  expect(await waterLumVolumeSliced()).toBe(a);
});

test('waterLumVolume2 shape, determinism, range', () => {
  const a = waterLumVolume2();
  expect(a.length).toBe(128 * 128 * 16 * 2);
  expect(Buffer.from(waterLumVolume2()).equals(Buffer.from(a))).toBe(true);
  const l = stats(a, 0);
  expect(l.min).toBeGreaterThanOrEqual(127);
  expect(l.max).toBeLessThanOrEqual(127 + 127);
  expect(l.max).toBeGreaterThan(l.min);
  for (let i = 0; i < a.length; i += 2) expect(a[i]).toBe(a[i + 1]);
  console.log('water2 lum', l);
});
