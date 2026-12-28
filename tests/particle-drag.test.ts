import { expect, test } from 'bun:test';
import { decodeEmitter } from '../src/render/particles/defs.ts';
import { ParticleSystem } from '../src/render/particles/system.ts';

test('op 4 decodes mode and signed coefficient; drag grows with distance', () => {
  expect(decodeEmitter(Uint8Array.of(4, 2, 0xfe, 0)).drag).toEqual({ mode: 2, k: -2 });
  expect(decodeEmitter(Uint8Array.of(0)).drag).toBeNull();
  const d1 = { mode: 1, k: 64 }, d2 = { mode: 2, k: 64 };
  expect(ParticleSystem.drag(d1, 1000, 128, 0, 0)).toBeCloseTo(1000 - 1000 * 64 * 128 / 262144, 9);
  expect(ParticleSystem.drag(d2, 1000, 0, 128, 0)).toBeCloseTo(1000 - 1000 * 64 * 16 * 16384 / 268435456, 9);
  expect(ParticleSystem.drag(d1, 1000, 0, 0, 0)).toBe(1000);
});
