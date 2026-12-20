/** mergeParts (chat-head / player-part merge, src/media/models.ts) keeps per-face materials, texture mappings and projected uvs. */
import { describe, expect, test } from 'bun:test';
import { mergeParts } from '../src/media/models.ts';
import type { DecodedModel } from '../src/scene/model.ts';

const part = (v: number, tex: number, withMap: boolean): DecodedModel => ({
  x: Int32Array.from([0, 10, 0].map(n => n + v)), y: new Int32Array(3), z: Int32Array.from([0, 0, 10]),
  a: Int32Array.of(0), b: Int32Array.of(1), c: Int32Array.of(2), colors: Uint16Array.of(100 + v),
  textures: Int16Array.of(tex), texCoords: Int8Array.of(withMap ? 0 : -1),
  ...(withMap ? { texP: Uint16Array.of(0), texM: Uint16Array.of(1), texN: Uint16Array.of(2) } : {}),
  ...(tex === 5 ? { faceUv: Float32Array.of(0, 0, 1, 0, 0, 1) } : {}),
});

describe('mergeParts', () => {
  test('face materials, texture mapping triangles (vertex-offset) and faceUv survive the merge', () => {
    const m = mergeParts([part(0, 228, true), part(50, 5, false), part(100, -1, true)]);
    expect(Array.from(m.textures!)).toEqual([228, 5, -1]);
    expect(Array.from(m.a)).toEqual([0, 3, 6]);
    // mapping entries of parts 0 and 2 are appended; part 2's face index is offset by the one entry of part 0 (part 1 has none)
    expect(Array.from(m.texP!)).toEqual([0, 6]);
    expect(Array.from(m.texM!)).toEqual([1, 7]);
    expect(Array.from(m.texCoords!)).toEqual([0, -1, 1]);
    expect(m.faceUv![6]).toBe(0); expect(m.faceUv![8]).toBe(1);
    expect(Number.isNaN(m.faceUv![0])).toBe(true); // faces of other parts keep NaN (triangle mapping)
  });
});
