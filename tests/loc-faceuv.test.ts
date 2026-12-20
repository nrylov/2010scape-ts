import { expect, test } from 'bun:test';
import { litMesh } from '../src/scene/region.ts';

test('litMesh uses exact faceUv for projected faces and the triangle mapping for NaN faces', () => {
  const x = [0, 100, 0, 0, 100, 0], y = [0, 0, 0, 0, 0, 0], z = [0, 0, 100, 0, 0, 100];
  const faceUv = new Float32Array([0.1, 0.2, 0.3, 0.4, 0.5, 0.6, NaN, NaN, NaN, NaN, NaN, NaN]);
  const tex = new Int16Array([5, 5]);
  const m = litMesh({ x, y, z, a: new Int32Array([0, 3]), b: new Int32Array([1, 4]), c: new Int32Array([2, 5]), colors: new Uint16Array(2), alphas: new Uint8Array(2), tex, texCoord: new Int8Array([-1, -1]), render: new Int8Array(2), texP: [], texM: [], texN: [], faceUv }, 64, 768, [-50, -10, -50]);
  const f0 = [...m.u.slice(0, 3)].map((u, k) => [u, m.v[k]]);
  expect(f0.map(p => p.map(n => Math.round(n * 10) / 10))).toEqual([[0.1, 0.2], [0.3, 0.4], [0.5, 0.6]]);
  expect(Number.isFinite(m.u[3]) && Number.isFinite(m.v[5])).toBe(true);
});
